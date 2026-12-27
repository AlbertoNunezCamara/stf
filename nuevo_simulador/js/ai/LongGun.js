// ===================== ¿FUSIL O PISTOLA? (bots) =====================
// Un bot lleva una sola arma de media y larga distancia, en inventory.rifle: fusil de asalto (RIFLE) o
// pistola (PISTOL; gasta balas de fusil). Cuál prefiere sale de cuatro cosas:
//  1. Lo que hace cada una: daño por segundo contando el cargador y la recarga, con los datos de WEAPONS. El
//     fusil mejora mucho con la rareza; la pistola casi no, así que gana a los fusiles malos y pierde con los buenos.
//  2. Sus manos: la pistola son pocas balas y fallar sale caro. Con puntería y compostura la aprovecha; si no, fusil.
//  3. Lo demás que lleva: con escopeta, la pistola remata bien de un tiro; sin ella, de cerca hace falta
//     cargador. Con pocas balas en la reserva, la pistola les saca más.
//  4. La partida: en las zonas finales, con todo lleno de construcciones, se tira al fusil. En dúos, si su
//     compañero ya lleva una, tiende a la otra. Y cada uno tiene su gusto, siempre el mismo.
// Todo son datos suyos o de su compañero.
import { WEAPONS } from '../constants_utils.js';
import { MAGS } from '../ballistics.js';

// (sin importar Builds ni Human: lo usa Loot.js, que se carga antes que ellos)
const stat = (p, k) => Math.max(0, Math.min(1, ((p.stats && typeof p.stats[k] === 'number' ? p.stats[k] : 50)) / 100));

export const isLong = (type) => type === 'RIFLE' || type === 'PISTOL';
export const isGun = (type) => isLong(type) || type === 'SHOTGUN';
export const slotOf = (type) => type === 'SHOTGUN' ? 'shotgun' : 'rifle';
export const ammoOf = (type) => type === 'PISTOL' ? 'RIFLE' : type;          // de qué reserva tira
// Tipo del arma larga que lleva
export const typeOf = (p) => (p.inventory && p.inventory.rifle && p.inventory.rifle.type) || 'RIFLE';
export const reloadMs = (w) => WEAPONS[w.type]?.stats[w.rarity]?.reload || MAGS[w.type].reload;

const TRADE = 5;      // s que dura un intercambio de tiros
// Daño que puede hacer en un intercambio (a medio cargador vaciado, recarga)
function output(w) {
    const cfg = WEAPONS[w.type], mag = MAGS[w.type].size, empty = mag / cfg.fireRate, cycle = empty + reloadMs(w) / 1000;
    const shots = Math.floor(TRADE / cycle) * mag + Math.min(mag, (TRADE % cycle) * cfg.fireRate);
    return cfg.stats[w.rarity].dmg * shots / TRADE;
}
const taste = (p) => { const x = Math.sin((Number(p.id) || 1) * 78.233) * 43758.5453; return (x - Math.floor(x) - 0.5) * 0.3; };

// Lo que le vale a p llevar w = { type, rarity } (más es mejor)
export function value(p, w) {
    let v = Math.log(output(w));
    if (w.type !== 'PISTOL') return v;
    const st = (k) => stat(p, k);
    v += (st('aim') - 0.6) * 0.9 + (st('composure') - 0.5) * 0.35 + taste(p);
    v += p.inventory && p.inventory.shotgun ? 0.08 : -0.3;
    if (((p.ammoReserve || {}).RIFLE || 0) < 40) v += 0.12;
    if (((p.brain && p.brain.ctx && p.brain.ctx.phase) || 0) >= 5) v -= 0.12;
    const m = p.teammate;
    if (m && m.alive && m.inventory && m.inventory.rifle) v += typeOf(m) === 'PISTOL' ? -0.15 : 0.15;
    return v;
}

// ¿Cambia la que lleva (cur) por w? Entre dos iguales, la de mejor rareza. De una clase a otra, solo si gana claro
// (que no ande cogiendo y soltando las dos)
export function better(p, w, cur) {
    if (!cur) return true;
    if (w.type === cur.type) return p.isBetterRarity(w.rarity, cur.rarity);
    return value(p, w) > value(p, cur) + 0.15;
}

// Con la pistola, los que saben esperan a tener la mira encima (on: Aim.onTarget) en vez de tirar una de sus cinco balas
export function holdShot(p, on, since) {
    const care = stat(p, 'composure') * 0.5 + stat(p, 'aim') * 0.5;
    return since < 1000 + care * 500 && on < 0.15 + care * 0.45;
}
