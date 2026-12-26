// Recorrido del autocar volador: de dónde sale, por dónde pasa y dónde se puede saltar (todos los modos).
//
// Sale de más atrás que el borde del mapa (BUS_LEAD_MS de vuelo antes de llegar): así da tiempo a
// reaccionar aunque tu spot sea el primero. Solo se puede saltar con tierra, río o lago justo debajo,
// nunca sobre el mar (World.dropAt); en el último trozo de tierra, el que quede dentro sale solo.
import { World } from './World.js';
import { BUS_LEAD_MS } from './matchRules.js';

const STEP = 1 / 250;                       // de borde a borde del mapa: 250 ticks de 50 ms (12,5 s)
const LEAD = BUS_LEAD_MS / 50;               // ticks de más al principio
const BACK = LEAD * STEP;                   // fracción del recorrido que se añade por detrás
const SPEED = 1 / (1 / STEP + LEAD);        // la velocidad sobre el mapa no cambia
const MIN_LAND = 0.45;                      // de lo que pasa por el mapa, cuánto tiene que ser tierra

function route() {
    const r = () => Math.random() * 100;
    const side = Math.floor(Math.random() * 4);
    const [a, b] = side === 0 ? [{ x: r(), y: -5 }, { x: r(), y: 105 }]
        : side === 1 ? [{ x: r(), y: 105 }, { x: r(), y: -5 }]
            : side === 2 ? [{ x: -5, y: r() }, { x: 105, y: r() }]
                : [{ x: 105, y: r() }, { x: -5, y: r() }];
    a.x -= (b.x - a.x) * BACK; a.y -= (b.y - a.y) * BACK;
    return { startX: a.x, startY: a.y, endX: b.x, endY: b.y, x: a.x, y: a.y, progress: 0, speed: SPEED, q0: 0, q1: 1 };
}

const at = (bus, q) => World.dropAt(bus.startX + (bus.endX - bus.startX) * q, bus.startY + (bus.endY - bus.startY) * q);

// q0 y q1: primer y último punto del recorrido en el que se puede saltar. Un recorrido casi todo sobre
// el mar se descarta: no habría dónde saltar.
export function makeBus() {
    let best = null, bl = -1;
    for (let i = 0; i < 25 && bl < MIN_LAND; i++) {
        const bus = route();
        let q0 = -1, q1 = -1, n = 0;
        for (let q = SPEED; q < 1; q += SPEED) if (at(bus, q)) { if (q0 < 0) q0 = q; q1 = q; n++; }
        if (n) { bus.q0 = q0; bus.q1 = q1; }
        if (n * STEP > bl) { bl = n * STEP; best = bus; }
    }
    return best;
}

export const LOADING_MS = 10000;            // pantalla de carga de los torneos (Match.startLoading)

export const canDrop = (bus) => World.dropAt(bus.x, bus.y);
export const mustDrop = (bus) => bus.progress >= (bus.q1 ?? 0.97) - 1e-6;   // (?? : partidas guardadas de antes)
// Ese punto del recorrido o, si ahí debajo hay mar, el siguiente con tierra
export function dropFrom(bus, q) {
    const end = bus.q1 ?? 0.97;
    q = Math.max(bus.q0 ?? 0.05, q);
    while (q < end && !at(bus, q)) q += bus.speed;
    return Math.min(q, end);
}
export const dropOk = (bus, q) => q >= (bus.q0 ?? 0.05) - 1e-6 && q <= (bus.q1 ?? 0.97) + 1e-6 && at(bus, q);
