// Cambios del editor de mundo en las armas, curas y probabilidades del botín (mundo.json: "items").
// Formato: { "ruta": valor }, con rutas como
//   weapons.RIFLE.name · weapons.RIFLE.fireRate · weapons.RIFLE.stats.EPICO.dmg (dmg, dps, hs)
//   mag.RIFLE (balas del cargador) · items.MEDKIT.healAmount (name, healAmount, maxCap, maxStack, timeToUse, radius)
//   rarities.EPICO.chance · pool.MEDKIT (probabilidad de que el consumible de un cofre sea ese)
// Se aplican sobre los valores originales (cambian los objetos de constants_utils y Loot en su sitio, así
// los ven bots, jugador y simulador sin tocar nada más).
import { WEAPONS, ITEMS, RARITIES, ITEM_POOL } from './constants_utils.js';
import { MAG_SIZE } from './Loot.js';

const ROOTS = { weapons: WEAPONS, items: ITEMS, rarities: RARITIES, mag: MAG_SIZE };
const clone = (o) => JSON.parse(JSON.stringify(o));
const ORIG = { weapons: clone(WEAPONS), items: clone(ITEMS), rarities: clone(RARITIES), mag: clone(MAG_SIZE), pool: clone(ITEM_POOL) };

function restore(target, orig) {
    for (const k of Object.keys(orig)) {
        if (orig[k] && typeof orig[k] === 'object' && target[k] && typeof target[k] === 'object') restore(target[k], orig[k]);
        else target[k] = orig[k];
    }
}

// Valor original (sin cambios) de una ruta
export function originalValue(path) {
    const [root, ...rest] = path.split('.');
    if (root === 'pool') return ORIG.pool.find(e => e.name === rest[0])?.chance;
    let o = ORIG[root];
    for (const k of rest) o = o?.[k];
    return o;
}

// Valor actual
export function itemValue(path) {
    const [root, ...rest] = path.split('.');
    if (root === 'pool') return ITEM_POOL.find(e => e.name === rest[0])?.chance;
    let o = ROOTS[root];
    for (const k of rest) o = o?.[k];
    return o;
}

function setValue(path, v) {
    const [root, ...rest] = path.split('.');
    if (root === 'pool') { const e = ITEM_POOL.find(x => x.name === rest[0]); if (e && Number.isFinite(v)) e.chance = Math.max(0, v); return; }
    let o = ROOTS[root];
    if (!o) return;
    for (let i = 0; i < rest.length - 1; i++) { o = o[rest[i]]; if (!o || typeof o !== 'object') return; }
    const k = rest[rest.length - 1];
    if (!(k in o)) return;                                         // (solo campos que ya existen)
    if (typeof o[k] === 'number') { if (Number.isFinite(+v)) o[k] = Math.max(0, +v); }
    else if (typeof o[k] === 'string' && typeof v === 'string' && v.trim()) o[k] = v.trim().slice(0, 40);
}

// Deja todo como en el original y aplica los cambios (null: ninguno)
export function applyItemEdits(edits) {
    restore(WEAPONS, ORIG.weapons); restore(ITEMS, ORIG.items); restore(RARITIES, ORIG.rarities); restore(MAG_SIZE, ORIG.mag);
    ORIG.pool.forEach((e, i) => { if (ITEM_POOL[i]) ITEM_POOL[i].chance = e.chance; });
    for (const [path, v] of Object.entries(edits || {})) {
        try { setValue(path, v); } catch (e) { /* ruta rara: se ignora */ }
    }
}
