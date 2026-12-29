// ===================== HACIA DÓNDE MIRA =====================
// Cada bot mira a un solo sitio, y girarse lleva tiempo, como mover el ratón: el cuerpo que se ve, lo que
// percibe y a quién puede disparar salen de aquí. Reglas:
//  · solo dispara a lo que tiene delante: si le pillan de lado o de espaldas, primero se da cuenta (lag),
//    luego se gira (los buenos, ~0,35 s media vuelta; los flojos, ~0,8 s) y luego ajusta la mira
//  · o corre o dispara: si va en dirección contraria al rival, o le da la espalda y corre, o se encara
//    y retrocede despacio (pace)
//  · al construir o editar mira a la pieza
//  · le disparan y se tapa: ahí sí se gira de golpe hacia el tirador para poner la pieza (es un gesto
//    aprendido, no hay que apuntar), pero eso no le ahorra nada para devolver el tiro
//
// Estado: p.yaw (rad, plano del mapa; null si no aplica: volando, derribado...), p._lookAt = { x, y, until }
// (la pieza o el sitio que está mirando), p._gz = { t, w, mode: 'run' | 'fight' | null, until, flick, done, snap }

import * as Builds from '../Builds.js';

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const lerp = (a, b, t) => a + (b - a) * t;
const SNAP_MS = 260;                 // lo que se queda encarado tras ponerse la pared de golpe
const BACK = 1.9;                    // más de ~110° respecto a donde va: va de espaldas
const FLEE = new Set(['STORM', 'DISENGAGE', 'REGROUP', 'REBOOT', 'REVIVE', 'COVER', 'HEAL', 'VIGIA']);

const skill = (p) => Builds.stat(p, 'reflexes') * 0.5 + Builds.stat(p, 'aim') * 0.5;
const speedOf = (p) => Math.hypot(p.vx || 0, p.vy || 0) * 20;      // unidades/s

// Va hacia el lado contrario de (x, y): ¿sigue corriendo o se encara? Lo decide y lo mantiene un rato
function choose(p, G, away, now) {
    if (!away) { if (now >= G.until) G.mode = 'fight'; return; }
    const g = p.brain && p.brain.goal, type = g && g.type;
    if (p._ninety || p._slide || p.sprint || p.inStorm || p._zoneRush) {   // (_zoneRush: la zona se está cerrando y va hacia ella)
        G.mode = 'run'; G.until = now + 300; return; }
    if (now < G.until) return;
    let run = FLEE.has(type) || now - (p._handsAt || 0) < 500;
    if (type === 'ROTATE') run = ((p.brain.ctx && p.brain.ctx.rotUrgency) || 0) > 0.25 || Math.random() > 0.25 + Builds.stat(p, 'aggression') * 0.5;
    G.mode = run ? 'run' : 'fight';
    G.until = now + 700 + Math.random() * 600;
}

// Match: una vez por tick, después de moverse y antes de los disparos
export function tick(p, now) {
    if (p.isHuman) return;
    if (!p.alive || p.inBus || p.isFlying || p.isKnocked || p.carrying != null || p.carriedBy != null) { p.yaw = null; return; }
    const G = p._gz || (p._gz = { t: now, w: 0, mode: null, until: 0, flick: 0 });
    const dt = Math.min(0.1, Math.max(0, (now - G.t) / 1000)); G.t = now;
    const v = speedOf(p), dir = v > 0.12 ? Math.atan2(p.vy, p.vx) : null;
    if (typeof p.yaw !== 'number') p.yaw = dir ?? (typeof p.rotation === 'number' ? p.rotation : 0);

    // A quién atiende: su blanco (ya ha reaccionado), quien le acaba de dar o el rival de su plan
    const b = p.brain, seen = (e) => { const m = b && b.mem && b.mem.get(e.id); return m || e; };
    let e = p.shootTarget && p.shootTarget.alive ? p.shootTarget : null, at = null;
    if (e) { if (p._aimAt === e && now >= (p._reactAt || 0)) at = p._aim && p._aim.id === e.id && now - p._aim.t < 400 ? e : seen(e); }
    else if (!p.isHealing && !p.isFarming && !p.isOpeningChest) {
        const t = p.lastThreat, g = b && b.goal;
        if (t && t.alive && now - (p.lastThreatTime || 0) < 2500 && now - (p.lastThreatTime || 0) > lag(p)) at = seen(t);
        else if (g && g.target && g.target.alive && g.type !== 'FOLLOW' && b.mem && b.mem.has(g.target.id) && Math.hypot(g.target.x - p.x, g.target.y - p.y) < 6) at = b.mem.get(g.target.id);
    }
    let want = null;
    if (at && Math.hypot(at.x - p.x, at.y - p.y) > 0.03) {
        const th = Math.atan2(at.y - p.y, at.x - p.x);
        choose(p, G, dir != null && v > 0.45 && Math.abs(wrap(dir - th)) > BACK, now);
        if (G.mode === 'fight') want = th;
    } else G.mode = null;
    const L = p._lookAt;
    if (L && now < L.until && Math.hypot(L.x - p.x, L.y - p.y) > 0.12) want = Math.atan2(L.y - p.y, L.x - p.x);
    if (want == null) want = dir;
    if (want == null) { G.w = 0; return; }

    // Girar: arranca, corre y frena al llegar
    const s = skill(p), d = wrap(want - p.yaw), a = Math.abs(d);
    if (a > 0.6 && a > G.flick) G.flick = a;
    const top = Math.min(lerp(6.5, 14, s), 1 + a * lerp(9, 16, s));
    G.w = Math.min(top, G.w + dt * lerp(60, 160, s));
    const step = Math.min(a, G.w * dt);
    p.yaw = Math.round(wrap(p.yaw + Math.sign(d) * step) * 1000) / 1000;
    if (a - step < 0.03) {
        // Acaba un giro grande: la mira cae cerca, no clavada (ai/Aim.js la corrige)
        if (G.flick && p._aim) p._aim.err += (Math.random() < 0.5 ? -1 : 1) * G.flick * lerp(0.07, 0.018, s) * (0.5 + Math.random());
        if (G.flick) G.done = now;
        G.flick = 0; G.w = 0;
    }
}

// Cuánto le falta por girar hasta mirar a (x, y)
export const off = (p, x, y) => typeof p.yaw === 'number' ? Math.abs(wrap(Math.atan2(y - p.y, x - p.x) - p.yaw)) : 0;
// ¿Acaba de girarse? (aún tiene que asentar la mira)
export const flicked = (p, now) => !!p._gz && now - (p._gz.done || 0) < 450;
// ¿Tiene la mira en el blanco? (de cerca ocupa más; al que corre de lado se le sigue con algo de margen)
export function onFoe(p, e) {
    if (p.isHuman) return true;
    const G = p._gz;
    if (G && (G.mode === 'run' || G.t - (G.snap || 0) < lag(p) + 200)) return false;   // (tras girarse a taparse, tiene que buscarle y sacar el arma)
    if (Math.hypot(e.x - p.x, e.y - p.y) < 0.12 && Math.abs((e.z || 0) - (p.z || 0)) > 2) return true;   // (justo encima o debajo)
    return off(p, e.x, e.y) < 0.12 + Math.atan2(0.05, Math.hypot(e.x - p.x, e.y - p.y));
}
// ¿Puede disparar a ese sitio (una pared, la cobertura)? Si no lo mira, se gira hacia él y ya disparará
export function at(p, x, y, now) {
    if (p.isHuman || off(p, x, y) < 0.3) return true;
    if (p._gz && p._gz.mode === 'run') return false;
    if (Math.hypot(x - p.x, y - p.y) < 0.2) return true;   // (lo tiene justo encima o debajo: no hay lado hacia el que girarse)
    const v = speedOf(p);
    if (v > 0.6 && Math.abs(wrap(Math.atan2(y - p.y, x - p.x) - Math.atan2(p.vy, p.vx))) > BACK) return false;   // (corriendo hacia el otro lado: no)
    if (!p._lookAt || now >= p._lookAt.until || p._lookAt.shot) p._lookAt = { x, y, until: now + 250, shot: true };
    return false;
}
// Mira a la pieza que coloca o edita
// (si cae casi delante del rival al que mira, no aparta la vista)
export function hands(p, x, y, now) {
    if (p.isHuman) return;
    const G = p._gz, t = p.lastThreat;
    if (G && now - (G.snap || 0) < SNAP_MS) return;      // (ya encarado al tirador: las demás piezas no le mueven la vista)
    if (G && typeof p.yaw === 'number' && t && now - (p.lastThreatTime || 0) < 900 && Math.hypot(x - p.x, y - p.y) > 0.12) {
        const th = Math.atan2(y - p.y, x - p.x);
        if (Math.abs(wrap(Math.atan2(t.y - p.y, t.x - p.x) - th)) < 1 && Math.abs(wrap(th - p.yaw)) > 0.6) {
            p.yaw = Math.round(wrap(th) * 1000) / 1000;
            G.snap = G.done = now; G.flick = 0; G.w = 0;
            p._lookAt = { x, y, until: now + SNAP_MS };
            return;
        }
    }
    if (G && G.mode === 'fight' && off(p, x, y) < 0.9) return;
    p._lookAt = { x, y, until: now + 130 };
}

// Lo que tarda en darse cuenta de algo que no tenía delante (ms)
export const lag = (p) => 190 + (1 - Builds.stat(p, 'reflexes')) * 200;
export const reaction = (p, e, ms) => off(p, e.x, e.y) > 0.9 ? Math.max(ms, lag(p) + Math.random() * 60) : ms;

// Encarado y yendo hacia atrás se anda más despacio (como el jugador, que solo corre hacia delante)
export function pace(p, angle) {
    if (!p._gz || p._gz.mode !== 'fight' || typeof p.yaw !== 'number') return 1;
    return Math.abs(wrap(angle - p.yaw)) > BACK ? 0.7 : 1;
}
