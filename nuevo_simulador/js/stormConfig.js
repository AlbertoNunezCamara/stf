// Tormenta y Storm Surge editables (editor de mundo › Ajustes; mundo.json: "config").
//   config.storm: [{ wait, close, radius, dmg, moveDist?, kind? }]   (ms, ms, unidades de mapa —1 u. = 8 m—, vida/s)
//     kind: cómo se elige el centro de la fase: 'start' (la primera), 'inside' (dentro de la anterior),
//     'edge' (en el borde de la anterior: el 50/50) o 'moving' (se desplaza moveDist). Se pueden añadir y quitar.
//   config.surge: { pct: [parte de los jugadores que puede seguir vivo en cada fase, 0..1] }
//     (los mismos porcentajes para cualquier tamaño de lobby; los mundos antiguos traían { caps, lobby })
// Match.js usa estas fases en vez de las suyas (buildStorm) y los límites con surgeCaps.

import { getMapType, getMapChar } from './constants_utils.js';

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

// Una partida al azar con estas fases (misma lógica que Match.updateStormTargets): centro y radio en que
// acaba cada fase, en unidades de mapa. Para verla en el editor.
export function simulateStorm(storm, margin = 12) {
    const land = (x, y) => getMapType(x, y) !== 'WATER' && getMapChar(x, y) !== '0';
    const nearEdge = (x, y) => x < 10 || x > 90 || y < 10 || y > 90;
    const out = [];
    let px = 50, py = 50, pr = 0;
    storm.forEach((ph, i) => {
        const R = ph.radius;
        let tx, ty;
        if (i === 0) {
            const minC = Math.max(margin, R), maxC = Math.min(100 - margin, 100 - R);
            tx = minC + Math.random() * Math.max(0, maxC - minC);
            ty = minC + Math.random() * Math.max(0, maxC - minC);
        } else {
            const kind = phaseKind(ph, i);
            if (kind === 'inside') {
                const ang = Math.random() * Math.PI * 2, dist = Math.random() * Math.max(0, pr - R);
                tx = px + Math.cos(ang) * dist; ty = py + Math.sin(ang) * dist;
            } else if (kind === 'edge') {
                const ang = Math.random() * Math.PI * 2;
                tx = px + Math.cos(ang) * pr; ty = py + Math.sin(ang) * pr;
            } else {
                const dist = ph.moveDist || 4, a0 = Math.random() * Math.PI * 2;
                for (let k = 0; k < 24; k++) {
                    const ang = a0 + k * Math.PI * 2 / 24;
                    tx = px + Math.cos(ang) * dist; ty = py + Math.sin(ang) * dist;
                    if (land(tx, ty) && !nearEdge(tx, ty)) break;
                }
            }
            tx = Math.max(R + 5, Math.min(100 - (R + 5), tx));
            ty = Math.max(R + 5, Math.min(100 - (R + 5), ty));
            if (kind !== 'moving' && (!land(tx, ty) || nearEdge(tx, ty))) {
                search: for (let r = 2; r < 25; r += 2) for (let a = 0; a < 12; a++) {
                    const ang = a / 12 * Math.PI * 2, nx = tx + Math.cos(ang) * r, ny = ty + Math.sin(ang) * r;
                    if (land(nx, ny) && nx > R && nx < 100 - R && ny > R && ny < 100 - R) { tx = nx; ty = ny; break search; }
                }
            }
        }
        out.push({ x: tx, y: ty, r: R });
        px = tx; py = ty; pr = R;
    });
    return out;
}
