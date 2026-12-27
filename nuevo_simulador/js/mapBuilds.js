// Construcciones que ya están puestas en el mapa al empezar cada partida: la silla gigante de Silla
// Madera, hecha con las mismas piezas de madera que construyen los jugadores. No son de nadie
// (owner null) y las puede editar cualquiera (free: true, ver Builds.canEdit). Van en match.builds como
// las demás: se rompen, se caen si se quedan sin apoyo y se mandan igual por la red.
import { World } from './World.js';
import { BUILD_MATS, LEVEL_H, TILE, bottomOf } from './Builds.js';

const LOW_BAR = 504;      // pared baja: queda la fila de abajo
const SLATS = 40;         // doble ventana
const CHAIR = { gx: 64, gy: 147, n: 4, seat: 3, back: 4 };   // casilla de la esquina, lado (casillas), pisos hasta el asiento y del respaldo

// Piezas de la silla: { kind, gx, gy, lvl, dir, edit }
function chair(ground) {
    const { gx, gy, n, seat, back } = CHAIR, out = [];
    let lo = Infinity, hi = -Infinity;
    for (let j = 0; j <= n * 2; j++) for (let i = 0; i <= n * 2; i++) {
        const g = ground((gx + i / 2) * TILE, (gy + j / 2) * TILE);
        lo = Math.min(lo, g); hi = Math.max(hi, g);
    }
    const L0 = Math.floor(lo / LEVEL_H), base = Math.round(hi / LEVEL_H), top = base + seat;
    const wall = (x, y, lvl, dir, edit) => out.push({ kind: 'wall', gx: gx + x, gy: gy + y, lvl, dir, edit });
    const e = n - 1;
    // Patas: una casilla cada una, cerradas por los cuatro lados
    for (const [x, y] of [[0, 0], [e, 0], [0, e], [e, e]]) for (let l = L0; l < top; l++) for (let d = 0; d < 4; d++) wall(x, y, l, d);
    // Travesaños entre las patas (a los lados y detrás)
    for (let k = 1; k < e; k++) { wall(0, k, base + 1, 3, LOW_BAR); wall(e, k, base + 1, 1, LOW_BAR); wall(k, 0, base + 1, 0, LOW_BAR); }
    // Asiento y respaldo (con listones en el centro)
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) out.push({ kind: 'floor', gx: gx + x, gy: gy + y, lvl: top, dir: 0 });
    for (let l = 0; l < back; l++) for (let x = 0; x < n; x++) wall(x, 0, top + l, 0, x > 0 && x < e && l < back - 1 ? SLATS : undefined);
    return out;
}

// Las piezas, listas para match.builds (seq: contador de ids de la partida)
// ground: altura del terreno en un punto del mapa (el editor no monta World y pasa la suya)
export function mapBuilds(seq = { n: 0 }, ground = (x, y) => World.heightAt(x, y)) {
    const def = BUILD_MATS.wood;
    return chair(ground).filter(q => bottomOf({ ...q, base: 0 }) + LEVEL_H > ground((q.gx + 0.5) * TILE, (q.gy + 0.5) * TILE) - 1).map((o) => {
        const q = { id: ++seq.n, ...o, base: 0, mat: 'wood', owner: null, team: null, free: true, tight: true, hp: def.hp, max: def.hp, t0: 0, born: 0, done: true, phased: false };
        if (q.edit === undefined) delete q.edit;
        if (q.kind === 'wall') {
            // (el mismo borde que Builds.wallEdge)
            q.ax = q.dir % 2 ? 'v' : 'h';
            q.ex = q.gx + (q.dir === 1 ? 1 : 0); q.ey = q.gy + (q.dir === 2 ? 1 : 0);
        }
        return q;
    }).filter((q, i, all) => q.kind !== 'wall' || all.findIndex(o => o.kind === 'wall' && o.lvl === q.lvl && o.ax === q.ax && o.ex === q.ex && o.ey === q.ey) === i);
}

// Al empezar la partida
export function placeMapBuilds(match) {
    const seq = { n: match._buildSeq || 0 };
    match.builds = [...mapBuilds(seq), ...(match.builds || [])];   // (array nuevo: Builds reindexa)
    match._buildSeq = seq.n;
}
