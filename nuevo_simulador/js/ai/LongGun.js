// ===================== ¿FUSIL O PISTOLA? (bots) =====================
// Un bot lleva una sola arma de media y larga distancia, en inventory.rifle: fusil de asalto (RIFLE) o
// pistola (PISTOL; gasta balas de fusil). Cuál prefiere sale de cuatro cosas:
//  1. Lo que hace cada una: daño por segundo contando el cargador y la recarga, con los datos de WEAPONS. El
//     fusil mejora mucho con la rareza; la pistola casi no; pega fuerte, pero son cinco balas y a recargar.
//     Al fusil se le descuentan las balas que se van en ráfaga (SPRAY).
//     También lo que tarda en sacarse, que se paga después de cada pieza o edición.
//  2. Sus manos: la pistola son pocas balas y fallar sale caro. Con puntería y compostura la aprovecha más; si no, tira algo al fusil.
//  3. Lo demás que lleva: con escopeta, la pistola remata bien de un tiro; sin ella, de cerca hace falta
//     cargador. Con pocas balas en la reserva, la pistola les saca más.
//  4. La partida: en las zonas finales se construye más, y el arma se saca más veces. En dúos, si su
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
// (el jugador lleva cualquier cosa en cualquier hueco: se mira en todos)
export const held = (p) => Object.values((p && p.inventory) || {}).find(e => e && isLong(e.type)) || null;
export const typeOf = (p) => held(p)?.type || 'RIFLE';
export const reloadMs = (w) => { const s = WEAPONS[w.type]?.stats[w.rarity]; return s && s.reload ? s.reload * 1000 : MAGS[w.type].reload; };   // (= Human.reloadMs)
// Lo que tarda un bot en recargar: el rápido, algo menos
export const reloadFor = (p, w) => reloadMs(w) * (1.25 - stat(p, 'reflexes') * 0.45);

// Lo que se tarda en sacar un arma y poder disparar (ms), igual que Human.equipMs
const EQUIP_MS = { RIFLE: 250, SHOTGUN: 350 };
export const equipMs = (t) => WEAPONS[t]?.equip ? WEAPONS[t].equip * 1000 : EQUIP_MS[t] || 250;
// Al cambiar de un arma a otra: lo de siempre (ms), y nunca menos de lo que pide la que saca si es lenta
export const switchMs = (t, ms) => WEAPONS[t].equip ? Math.max(ms, equipMs(t)) : ms;
// Lo que espera de más por llevar un arma lenta de sacar, frente al fusil (ms)
export const extraDraw = (p) => Math.max(0, equipMs(typeOf(p)) - EQUIP_MS.RIFLE);
// Retroceso de un tiro, en lo que desvía la mira (rad; 0 si el arma no lo tiene)
export const recoilOf = (w) => (WEAPONS[w.type].stats[w.rarity].recoil || 0) * Math.PI / 180 * 0.7;

// Acaba la recarga de w: el cargador entero o, si va cartucho a cartucho, uno y a por el siguiente
export function load(p, w, now) {
    const A = p._ammo, t = w.type, { size, shell } = MAGS[t], R = p.ammoReserve || (p.ammoReserve = { RIFLE: 0, SHOTGUN: 0 }), bag = ammoOf(t);
    const k = Math.min(shell ? 1 : size, size - (A[t] || 0), R[bag] || 0);
    if (k > 0) { A[t] = (A[t] || 0) + k; R[bag] -= k; }
    A[t + '_r'] = shell && A[t] < size && R[bag] > 0 ? now + reloadFor(p, w) : 0;
}

const SPRAY = 0.72;    // del daño que promete el fusil, lo que llega: en ráfaga la mira se abre y muchas balas se van (medido en partidas)
const TRADE = 5;      // s que dura un intercambio de tiros
// Daño que puede hacer en un intercambio (vaciado el cargador, recarga), sacando el arma `draws` veces: tras cada pieza o edición
function output(w, draws) {
    const cfg = WEAPONS[w.type], mag = MAGS[w.type].size, empty = mag / cfg.fireRate, cycle = empty + reloadMs(w) / 1000;
    const time = TRADE - draws * equipMs(w.type) / 1000, shots = Math.floor(time / cycle) * mag + Math.min(mag, 1 + (time % cycle) * cfg.fireRate);   // (el primero sale sin esperar)
    return cfg.stats[w.rarity].dmg * shots / TRADE;
}
const taste = (p) => { const x = Math.sin((Number(p.id) || 1) * 78.233) * 43758.5453; return (x - Math.floor(x) - 0.5) * 0.3; };

// Lo que le vale a p llevar w = { type, rarity } (más es mejor)
export function value(p, w) {
    const st = (k) => stat(p, k), late = ((p.brain && p.brain.ctx && p.brain.ctx.phase) || 0) >= 5;
    let v = Math.log(output(w, 0.5 + st('build') + (late ? 0.5 : 0)));   // (el que más construye, más veces la saca; y al final, todos)
    v += Math.log(1 + (0.1 + st('aim') * 0.2) * (WEAPONS[w.type].stats[w.rarity].hs - 1));   // (a la cabeza, la pistola hace bastante más)
    if (w.type !== 'PISTOL') return v + Math.log(SPRAY);
    v += (st('aim') - 0.6) * 0.15 + (st('composure') - 0.5) * 0.1 + taste(p);
    v += Object.values(p.inventory || {}).some(e => e && e.type === 'SHOTGUN') ? 0.02 : -0.3;
    if (((p.ammoReserve || {}).RIFLE || 0) < 40) v += 0.12;
    const m = p.teammate;
    if (m && m.alive && held(m)) v += typeOf(m) === 'PISTOL' ? -0.15 : 0.15;
    return v;
}

// ¿Cambia la que lleva (cur) por w? Entre dos iguales, la de mejor rareza. De una clase a otra, solo si gana claro
// (que no ande cogiendo y soltando las dos)
export function better(p, w, cur) {
    if (!cur) return true;
    if (w.type === cur.type) return p.isBetterRarity(w.rarity, cur.rarity);
    return value(p, w) > value(p, cur) + 0.15;
}

// Daño de un tiro a una construcción o a un objeto del mapa (0: no puede, recargando). La pistola gasta sus balas también
// aquí: sin contarlas rompía paredes sin recargar nunca
const spamming = (p, now) => { const K = !p.isHuman && p.brain && p.brain.siege; return !!(K && K.id != null && now < K.until); };
export function wreck(p, w, now) {
    const s = WEAPONS[w.type].stats[w.rarity], dmg = s.build ?? s.dmg;
    // (spamear con el fusil gasta su cargador y su reserva, y hay que recargar: ai/Siege.js)
    if (w.type === 'RIFLE' && spamming(p, now)) {
        const A = p._ammo || (p._ammo = {}), R = p.ammoReserve || {}, size = MAGS.RIFLE.size;
        if (A.RIFLE == null) A.RIFLE = w.mag ?? size;
        if (A.RIFLE_r && now >= A.RIFLE_r) { const k = Math.min(size - A.RIFLE, R.RIFLE || 0); A.RIFLE += k; R.RIFLE -= k; A.RIFLE_r = 0; }
        if (A.RIFLE_r) return 0;
        if (A.RIFLE <= 0) { if (R.RIFLE > 0) A.RIFLE_r = now + reloadFor(p, w); return 0; }
        if (--A.RIFLE <= 0 && R.RIFLE > 0) A.RIFLE_r = now + reloadFor(p, w);
        return dmg;
    }
    if (w.type !== 'PISTOL') return dmg;
    const A = p._ammo || (p._ammo = {}), R = p.ammoReserve || {};
    if (A.PISTOL == null) A.PISTOL = w.mag ?? MAGS.PISTOL.size;
    if (A.PISTOL_r && now >= A.PISTOL_r) { const k = Math.min(MAGS.PISTOL.size - A.PISTOL, R.RIFLE || 0); A.PISTOL += k; R.RIFLE -= k; A.PISTOL_r = 0; }
    if (A.PISTOL_r || A.PISTOL <= 0) { if (!A.PISTOL_r && R.RIFLE > 0) A.PISTOL_r = now + reloadFor(p, w); return 0; }
    if (--A.PISTOL <= 0 && R.RIFLE > 0) A.PISTOL_r = now + reloadFor(p, w);
    return dmg;
}
// Con qué rompe cosas: de cerca la escopeta, de lejos el arma larga (la pistola sin una sola bala no cuenta)
export const WRECK_NEAR = 1.4;   // (más lejos, a una pared se le tira con el fusil)
export function wrecker(p, close) {
    const inv = p.inventory || {}, A = p._ammo || {};
    const dry = inv.rifle && inv.rifle.type === 'PISTOL' && A.PISTOL === 0 && !((p.ammoReserve || {}).RIFLE > 0);
    const long = dry ? null : inv.rifle;
    return (close ? inv.shotgun || long : long || inv.shotgun) || null;
}
// Lo que se oye de su tiro (match.noises): con qué arma y si era la última bala (suena distinta)
export const shotNoise = (p, w) => ({ weapon: w.type, last: w.type === 'PISTOL' && (p._ammo || {}).PISTOL === 0 });

// Con la pistola, los que saben esperan a tener la mira encima (on: Aim.onTarget) en vez de tirar una de sus cinco balas
export function holdShot(p, on, since) {
    const care = stat(p, 'composure') * 0.5 + stat(p, 'aim') * 0.5;
    return since < 600 + care * 350 && on < 0.15 + care * 0.45;
}
