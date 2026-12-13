// Tormenta y Storm Surge editables (editor de mundo › Ajustes; mundo.json: "config").
//   config.storm: [{ wait, close, radius, dmg, moveDist? }]   (ms, ms, unidades de mapa —1 u. = 8 m—, vida/s)
//   config.surge: { caps: [jugadores por fase], lobby: tamaño del lobby para el que están pensados }
// Match.js copia la tormenta encima de la suya (applyStormEdits) y usa los caps en vez de los del torneo
// (se siguen adaptando a los jugadores reales de cada partida, como los del torneo).

import { getMapType, getMapChar } from './constants_utils.js';

// Fases de serie (= Match.js)
export const DEFAULT_STORM = [
    { wait: 35000, close: 0, radius: 44, dmg: 1 },
    { wait: 30000, close: 40000, radius: 32, dmg: 1 },
    { wait: 25000, close: 25000, radius: 20, dmg: 2 },
    { wait: 25000, close: 25000, radius: 12, dmg: 5 },
    { wait: 10000, close: 30000, radius: 6, dmg: 8 },
    { wait: 1, close: 35000, radius: 2, moveDist: 4, dmg: 10 },
    { wait: 1, close: 45000, radius: 0, moveDist: 4, dmg: 10 },
];
export const DEFAULT_SURGE = [16, 16, 14, 12, 10, 8, 4];

const FIELDS = ['wait', 'close', 'radius', 'dmg', 'moveDist'];

// Sobre la tormenta de la partida (misma cantidad de fases: cada fase lleva su sitio en el surge)
export function applyStormEdits(stormConfig, storm) {
    if (!Array.isArray(storm)) return stormConfig;
    stormConfig.forEach((ph, i) => {
        const e = storm[i];
        if (!e) return;
        for (const f of FIELDS) if (Number.isFinite(e[f])) ph[f] = Math.max(0, e[f]);
        if (ph.moveDist === 0) delete ph.moveDist;
    });
    return stormConfig;
}

// Caps equilibrados para un lobby de n jugadores con estas fases: cada fase deja pasar una parte de los
// jugadores según lo que queda de zona al acabarla (el radio, con una curva suave: al principio hay
// sitio de sobra, al final casi nada) y nunca sube de una fase a la siguiente.
export function balanceSurge(storm, n, duos = false) {
    const r0 = Math.max(1, storm[0]?.radius || 44), minCap = duos ? 4 : 2;
    let prev = n;
    return storm.map((ph, i) => {
        const frac = i === 0 ? 1 : Math.pow(Math.max(0, ph.radius) / r0, 0.75);   // (radius: a lo que cierra la fase)
        const cap = Math.max(minCap, Math.min(prev, Math.round(n * Math.max(frac, 0.12 / (i + 1)))));
        prev = cap;
        return cap;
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
            if (i <= 3) {
                const ang = Math.random() * Math.PI * 2, dist = Math.random() * Math.max(0, pr - R);
                tx = px + Math.cos(ang) * dist; ty = py + Math.sin(ang) * dist;
            } else if (i === 4) {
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
            if (i < 5 && (!land(tx, ty) || nearEdge(tx, ty))) {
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
