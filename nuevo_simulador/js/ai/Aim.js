// ===================== LA MIRA DE LOS BOTS =====================
// Cada bot lleva una mira que persigue al blanco, como la de una persona: tarda en darse cuenta de que
// ha cambiado de dirección, se pasa, corrige y, si le sigue un rato, se afina. Lo lejos que va del cuerpo
// en el momento de disparar (missOf, metros) es lo que hace que el tiro sea bueno o malo:
//  · ir recto o quieto: la mira se pega y acierta más que antes
//  · cambiar de dirección o asomarse: los primeros tiros se van (hacia donde ibas) y luego corrige
//  · el bueno corrige enseguida; el flojo va siempre por detrás
// De media aciertan lo mismo que con la fórmula anterior (NORM, medido en partidas): cambia cuándo fallan.
//
// p._aim = { id, t, x, y, bx, by, v, err, n, fresh } (solo números: va en el guardado de la partida)
//   err: ángulo (rad) entre la mira y el blanco; v: giro que cree que lleva el blanco; n: pulso; q: s que lleva apuntándole parado (Expose.js)

import * as Read from './Read.js';
import * as Nerves from './Nerves.js';

const rnd = Math.random;
const lerp = (a, b, t) => a + (b - a) * t;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const LOST_MS = 400;          // sin verle este rato, al volver tiene que buscarle otra vez

// Un paso de la mira de a sobre b (cada tick que le tiene a tiro y le ve). tr: 0..1 (Brain.trackSkill)
export function track(a, b, tr, now, reacting = false) {
    const th = Math.atan2(b.y - a.y, b.x - a.x), d = Math.hypot(b.x - a.x, b.y - a.y) || 1e-3;
    let s = a._aim;
    const flick = () => (rnd() < 0.5 ? -1 : 1) * (0.5 + rnd()) * lerp(0.06, 0.014, tr) * (1 + Nerves.of(a) * 0.8);
    if (!s || s.id !== b.id) s = a._aim = { id: b.id, t: now, x: a.x, y: a.y, bx: b.x, by: b.y, v: 0, err: flick(), n: 0 };
    const dt = (now - s.t) / 1000;
    if (dt <= 0) return s;
    // (si ha leído por dónde se asoma y sale por ahí, ya le esperaba: la mira sale más cerca; ai/Read.js)
    if (dt > LOST_MS / 1000) { s.q = 0; s.err = flick() * 0.7 * Read.preaim(a, b, s.bx, s.by); s.v = 0; }
    else {
        // Giro del blanco visto desde el tirador; lo que se mueve uno mismo lo compensa casi todo
        const px = -Math.sin(th), py = Math.cos(th);
        const lat = ((b.x - s.bx) - (a.x - s.x) * 0.4) * px + ((b.y - s.by) - (a.y - s.y) * 0.4) * py;
        const w = Math.max(-6, Math.min(6, lat / Math.max(0.3, d) / dt));
        s.q = !reacting && !b.airborne && Math.hypot(b.x - s.bx, b.y - s.by) / dt < 0.12 ? (s.q || 0) + dt : 0;
        if (reacting) s.err += w * dt;                 // (aún no ha reaccionado: no le sigue)
        else {
            s.v += (w - s.v) * (1 - Math.exp(-dt / lerp(0.42, 0.18, tr)));
            s.err = (s.err + (w - s.v) * dt) * Math.exp(-dt / lerp(0.55, 0.24, tr));
        }
        s.err = Math.max(-0.7, Math.min(0.7, wrap(s.err)));
        const k = Math.exp(-dt / 0.35);
        s.n = s.n * k + (rnd() + rnd() + rnd() - 1.5) * 2 * lerp(0.006, 0.0018, tr) * (1 + Nerves.of(a)) * Math.sqrt(1 - k * k);
    }
    s.t = now; s.x = a.x; s.y = a.y; s.bx = b.x; s.by = b.y;
    return s;
}

// Retroceso (pistola): el tiro levanta y desvía la mira, y hay que volver a llevarla; los buenos la controlan más
export function kick(a, tr, k) {
    const s = a._aim;
    if (s) s.err = Math.max(-0.7, Math.min(0.7, s.err + (rnd() < 0.5 ? -1 : 1) * k * (0.6 + rnd() * 0.8) * (1.3 - 0.8 * tr)));
}

// A cuántos metros del centro del cuerpo va la mira (con signo: a la izquierda o a la derecha)
export function missOf(a, b, dist) {
    const s = a._aim;
    return s && s.id === b.id ? (s.err + s.n) * dist * 8 : 0;
}

// Lo buena que es la mira ahora mismo: 1 = en el centro del cuerpo
export function onTarget(a, b, dist, type) {
    const m = Math.abs(missOf(a, b, dist)) / (type === 'SHOTGUN' ? 0.6 : 0.4 + dist * 0.055);   // (lo que cuesta la distancia ya va en el arma)
    return 0.05 + 0.95 / (1 + m * m * m);
}

// Probabilidad de acertar con la mira donde la lleva. NORM iguala la media a la de antes, por arma, nivel
// y distancia (contra el jugador humano aparte: se mueve más de lado que un bot).
const NORM = {
    RIFLE: (tr, d) => (3.6 - 2.3 * tr) * (0.61 + 0.052 * d),
    SHOTGUN: (tr) => 1.42 - 0.7 * tr,
};
NORM.PISTOL = NORM.RIFLE;
const HUMAN = { RIFLE: (d) => 0.74 - 0.027 * d, SHOTGUN: () => 0.88 };
HUMAN.PISTOL = HUMAN.RIFLE;
export function hitChance(base, a, b, dist, type, tr) {
    const o = base / (1 - base) * onTarget(a, b, dist, type) * NORM[type](tr, dist) * (b.isHuman ? HUMAN[type](dist) : 1);
    return o / (1 + o);
}

// Por dónde pasa una bala fallada: unidades de mapa a un lado del blanco (al menos 0,7 m, para que no le
// atraviese; como mucho 4)
export function missShift(a, b, dist) {
    const m = missOf(a, b, dist), k = Math.max(0.7, Math.min(4, Math.abs(m)));
    return (m < 0 || (m === 0 && rnd() < 0.5) ? -k : k) / 8;
}
