// ===================== COPIA DEL MUNDO PARA LOS HILOS =====================
// Los hilos de la simulación a cámara rápida (worker.js) no pueden generar el mapa (Three.js, canvas), así
// que la página les manda una copia de los datos de World ya generado: sin vistas, funciones ni mallas.
import { World, initWorld } from '../World.js';
import { kerbField } from '../Sidewalks.js';
import * as CU from '../constants_utils.js';

const SKIP = new Set(['vis', '_vis', '_setVis']);
const SKIP_WORLD = new Set(['doors', 'doorThin', '_curMatch', '_heap']);   // (solo los de World: los edificios también tienen «doors»)
const plain = (v) => { const p = Object.getPrototypeOf(v); return p === Object.prototype || p === null; };

// Copia en profundidad conservando las referencias repetidas (y los ciclos). Sin recursión: el mapa es grande.
function clean(root) {
    const seen = new Map(), todo = [];
    const copy = (v) => {
        if (v === null || typeof v !== 'object') return typeof v === 'function' ? undefined : v;
        if (ArrayBuffer.isView(v)) return v;
        let c = seen.get(v);
        if (c) return c;
        if (Array.isArray(v)) c = [];
        else if (v instanceof Map) c = new Map();
        else if (v instanceof Set) c = new Set();
        else if (plain(v)) c = {};
        else return undefined;               // (Three.js, DOM...)
        seen.set(v, c);
        todo.push(v, c);
        return c;
    };
    const out = copy(root);
    while (todo.length) {
        const c = todo.pop(), v = todo.pop();
        if (Array.isArray(v)) for (let i = 0; i < v.length; i++) c.push(copy(v[i]));
        else if (v instanceof Map) v.forEach((b, a) => c.set(copy(a), copy(b)));
        else if (v instanceof Set) v.forEach(a => c.add(copy(a)));
        else for (const k of Object.keys(v)) {
            if (SKIP.has(k) || (v === World && SKIP_WORLD.has(k))) continue;
            const x = copy(v[k]);
            if (x !== undefined) c[k] = x;
        }
    }
    return out;
}

// Alturas con las que se calcula el suelo (las mismas que Terrain3D.groundAt)
export function groundFrom({ heights, water, inland, NV, sea, kerbs }) {
    const kerb = kerbField(kerbs), RES = NV - 1, K = RES / 100;
    return (mx, my) => {
        const x = Math.max(0, Math.min(99.999, mx)) * K, y = Math.max(0, Math.min(99.999, my)) * K;
        const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, o = j * NV + i;
        const h = (heights[o] * (1 - fx) + heights[o + 1] * fx) * (1 - fy) + (heights[o + NV] * (1 - fx) + heights[o + NV + 1] * fx) * fy;
        let ws = NaN;
        if (water) {
            const k = Math.max(0, Math.min(RES, Math.round(my * K))) * NV + Math.max(0, Math.min(RES, Math.round(mx * K)));
            if (inland[k]) ws = water[k];
        }
        return Math.max(h, sea + 0.1, ws === ws ? ws - 1.0 : -Infinity) + (kerb ? kerb.at(mx, my) : 0);
    };
}

// Lo que el editor de mundo puede haber cambiado en las constantes (armas, objetos, sitios)
const TABLES = ['WEAPONS', 'ITEMS', 'RARITIES', 'ITEM_POOL', 'CITY_AREAS', 'SPOT_COORDS'];
export function applyTables(target, tables) {
    for (const t of TABLES) {
        const to = target[t], from = tables[t];
        for (const k of Object.keys(to)) if (!(k in from)) delete to[k];
        Object.assign(to, from);
    }
}

export async function worldCopy() {
    if (!World.ready) await initWorld();
    if (!World.ready) throw new Error('No se ha podido generar el mapa');
    const T3 = await import('../Terrain3D.js');
    const data = await T3.generateWorldData();
    const { MAG_SIZE } = await import('../Loot.js');
    return {
        world: clean(World),
        ground: { heights: data.heights, water: data.waterSurf || null, inland: data.waterSurf ? data.waterSurf.inland : null, NV: data.NV, sea: T3.SEA_LEVEL, kerbs: data.kerbFigs },
        tables: clean(Object.fromEntries(TABLES.map(t => [t, CU[t]]))),
        mag: { ...MAG_SIZE },
    };
}
