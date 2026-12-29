// Tormenta y Storm Surge editables (editor de mundo › Ajustes; mundo.json: "config").
//   config.storm: [{ wait, close, radius, dmg, moveDist?, kind? }]   (ms, ms, unidades de mapa —1 u. = 8 m—, vida/s)
//     kind: cómo se elige el centro de la fase: 'start' (la primera), 'inside' (dentro de la anterior),
//     'edge' (en el borde de la anterior: el 50/50) o 'moving' (se desplaza moveDist). Se pueden añadir y quitar.
//   config.surge: { pct: [parte de los jugadores que puede seguir vivo en cada fase, 0..1] }
//     (los mismos porcentajes para cualquier tamaño de lobby; los mundos antiguos traían { caps, lobby })
// Match.js usa estas fases en vez de las suyas (buildStorm) y los límites con surgeCaps.

import { getMapChar } from './constants_utils.js';

// Radio de la tormenta cerrada del todo: menor que 0, para que ni el centro exacto quede a salvo
export const CLOSED_R = -0.01;
export const stormClosed = (st) => !!st && st.radius <= 0;

// Fases de serie (= Match.js)
export const DEFAULT_STORM = [
    { wait: 35000, close: 0, radius: 44, dmg: 1, kind: 'start' },
    { wait: 30000, close: 40000, radius: 32, dmg: 1, kind: 'inside' },
    { wait: 25000, close: 25000, radius: 20, dmg: 2, kind: 'inside' },
    { wait: 25000, close: 25000, radius: 12, dmg: 5, kind: 'inside' },
    { wait: 10000, close: 30000, radius: 6, dmg: 8, kind: 'edge' },
    { wait: 1, close: 35000, radius: 2, moveDist: 4, dmg: 10, kind: 'moving' },
    { wait: 1, close: 45000, radius: 0, moveDist: 4, dmg: 10, kind: 'moving' },
];
export const KINDS = { inside: 'Dentro', edge: 'En el borde', moving: 'Se mueve' };
// Tipo de una fase (las de mundos antiguos no lo llevan: el de su sitio en las de serie)
export const phaseKind = (ph, i) => i === 0 ? 'start' : KINDS[ph?.kind] ? ph.kind : i <= 3 ? 'inside' : i === 4 ? 'edge' : 'moving';
// Límites de serie: los del lobby de 16 del torneo, en porcentaje
export const DEFAULT_SURGE = [1, 1, 0.875, 0.75, 0.625, 0.5, 0.25];

const FIELDS = ['wait', 'close', 'radius', 'dmg', 'moveDist'];

// Las fases de la partida: las del editor si las hay (con su número de fases), si no las de serie
export function buildStorm(base, storm) {
    if (!Array.isArray(storm) || !storm.length) return base.map((ph, i) => ({ ...ph, kind: phaseKind(ph, i) }));
    return storm.map((e, i) => {
        const ph = { ...(base[Math.min(i, base.length - 1)] || base[0]) };
        for (const f of FIELDS) if (Number.isFinite(e[f])) ph[f] = Math.max(0, e[f]);
        if (!ph.moveDist) delete ph.moveDist;
        ph.kind = phaseKind(e, i);
        if (ph.kind === 'moving' && !ph.moveDist) ph.moveDist = 4;
        return ph;
    });
}
// (compatibilidad: igual que antes, encima de la tormenta que se pasa)
export function applyStormEdits(stormConfig, storm) {
    const out = buildStorm(stormConfig, storm);
    stormConfig.length = 0;
    stormConfig.push(...out);
    return stormConfig;
}

// Porcentajes del surge del editor (null: no hay, se usan los del torneo)
export function surgePct(surge, nPhases) {
    if (!surge) return null;
    let pct = Array.isArray(surge.pct) ? surge.pct.slice() : Array.isArray(surge.caps) ? surge.caps.map(c => c / (surge.lobby || surge.caps[0] || 16)) : null;
    if (!pct || !pct.length) return null;
    while (pct.length < nPhases) pct.push(pct[pct.length - 1]);
    return pct.slice(0, nPhases).map(v => Math.max(0, Math.min(1, +v || 0)));
}
// Jugadores que pueden seguir vivos en cada fase con n jugadores (nunca suben de una fase a otra)
export function surgeCaps(pct, n, duos = false) {
    const minCap = duos ? 4 : 2;
    let prev = n;
    return pct.map((p) => { const cap = Math.max(Math.min(minCap, n), Math.min(prev, Math.round(p * n))); prev = cap; return cap; });
}
// Porcentajes equilibrados para estas fases: cada fase deja vivos según lo que queda de zona al acabarla
// (el radio, con una curva suave: al principio hay sitio de sobra, al final casi nada). Son porcentajes,
// así que valen igual para un lobby de 16 que para uno de 100.
export function balanceSurge(storm) {
    const r0 = Math.max(1, storm[0]?.radius || 44);
    let prev = 1;
    return storm.map((ph, i) => {
        const frac = i === 0 ? 1 : Math.pow(Math.max(0, ph.radius) / r0, 0.75);
        const p = Math.min(prev, Math.max(0.04, frac, 0.12 / (i + 1)));
        prev = p;
        return Math.round(p * 100) / 100;
    });
}

// ---------- Dónde caen las zonas ----------
// land(x, y): ¿es tierra? La del mundo 3D si está listo (Match, editor); si no, la del mapa de letras.
const charLand = (x, y) => x > 0 && x < 100 && y > 0 && y < 100 && getMapChar(x, y) !== '0';

// El círculo más pequeño en el que cabe la isla: así empieza la tormenta, casi pegada a la costa
export function coastCircle(land = charLand) {
    const N = 96, far = Array.from({ length: N }, () => ({ v: -Infinity })), pts = [];
    for (let y = 0.5; y < 100; y++) for (let x = 0.5; x < 100; x++) if (land(x, y)) pts.push([x, y]);
    if (pts.length < 50) return { x: 50, y: 50, r: 60 };
    // (basta con las puntas: la casilla de tierra más lejana en cada dirección)
    for (let k = 0; k < N; k++) {
        const c = Math.cos(k * 2 * Math.PI / N), d = Math.sin(k * 2 * Math.PI / N);
        for (const p of pts) { const v = p[0] * c + p[1] * d; if (v > far[k].v) far[k] = { v, p }; }
    }
    let x = 50, y = 50;
    const last = () => far.reduce((b, q) => Math.hypot(q.p[0] - x, q.p[1] - y) > Math.hypot(b.p[0] - x, b.p[1] - y) ? q : b).p;
    for (let k = 1; k < 1500; k++) { const p = last(); x += (p[0] - x) / (k + 1); y += (p[1] - y) / (k + 1); }
    const p = last();
    return { x, y, r: Math.hypot(p[0] - x, p[1] - y) + 1 };
}
let charCoast = null;
export const startCircle = () => charCoast || (charCoast = coastCircle());

// Hacia dónde va la partida: un punto cualquiera de la isla, sorteado al empezar y que no se enseña a nadie (tampoco
// a los bots). Las zonas «dentro» caen al azar pero siempre lo contienen: sin esto cada fase tira para un lado, se
// compensan y casi todas las partidas acaban en medio del mapa.
export function stormEnd(land = charLand, c = startCircle()) {
    for (let t = 0; t < 500; t++) {
        const a = Math.random() * Math.PI * 2, d = c.r * Math.sqrt(Math.random()), x = c.x + Math.cos(a) * d, y = c.y + Math.sin(a) * d;
        if (land(x, y)) return { x, y };
    }
    return { x: c.x, y: c.y };
}

// Centro de la fase i (>= 1) si la anterior acaba en (px, py) con radio pr. El centro cae en tierra (y cerca del
// final, con tierra alrededor), pero el círculo puede salirse del mapa: así hay partidas que acaban en la costa.
export function pickZone(storm, i, px, py, pr, end = null, land = charLand) {
    const ph = storm[i], R = ph.radius, kind = phaseKind(ph, i), inside = kind === 'inside', room = Math.max(1, Math.min(4, R));
    const good = (x, y) => {
        if (!land(x, y)) return false;
        for (let k = 0; k < 8; k++) if (!land(x + Math.cos(k * Math.PI / 4) * room, y + Math.sin(k * Math.PI / 4) * room)) return false;
        return true;
    };
    const most = inside ? Math.max(0, pr - R) : kind === 'edge' ? pr : ph.moveDist || 4;
    if (inside && end) for (let t = 0; t < 300; t++) {
        const a = Math.random() * Math.PI * 2, d = most * Math.sqrt(Math.random()), x = px + Math.cos(a) * d, y = py + Math.sin(a) * d;
        if (Math.hypot(x - end.x, y - end.y) <= R && good(x, y)) return { x, y };
    }
    // (queda muy al borde y al azar no sale: derecho hacia allí, abriendo el ángulo hasta dar con tierra)
    if (inside && end) {
        const L = Math.hypot(end.x - px, end.y - py), to = Math.atan2(end.y - py, end.x - px), min = Math.min(most, Math.max(0, L - R));
        for (let t = 0; t < 200; t++) {
            const a = to + (Math.random() - 0.5) * t * 0.012, d = min + Math.random() * (most - min), x = px + Math.cos(a) * d, y = py + Math.sin(a) * d;
            if (good(x, y)) return { x, y };
        }
    }
    for (let cut = 1; cut > 0.05; cut *= 0.7) {   // (si no hay sitio a esa distancia, algo más cerca)
        for (let t = 0; t < 40; t++) {
            const a = Math.random() * Math.PI * 2, d = most * cut * (inside ? Math.sqrt(Math.random()) : 1);
            const x = px + Math.cos(a) * d, y = py + Math.sin(a) * d;
            if (good(x, y)) return { x, y };
        }
    }
    return { x: px, y: py };
}

// Una partida al azar con estas fases: centro y radio en que acaba cada una, en unidades de mapa (la salida, el
// círculo de la costa). Para verla en el editor y para la simulación rápida.
export function simulateStorm(storm, land = charLand, coast = startCircle()) {
    const out = [{ ...coast }], end = stormEnd(land, coast);
    for (let i = 1; i < storm.length; i++) {
        const p = out[i - 1];
        out.push({ ...pickZone(storm, i, p.x, p.y, p.r, end, land), r: storm[i].radius });
    }
    return out;
}
