// ===================== CARGADORES =====================
// Recargar como una persona:
//  · la recarga acaba cuando acaba (antes, hasta que no volvía a tener a alguien a tiro seguía "sin balas":
//    se escondía a recargar algo ya recargado y los demás le entraban por una recarga que no había)
//  · en cuanto se queda sin nadie delante, recarga: a los que saben no les pilla nadie con medio cargador
//  · si le sale alguien a medio recargar y le quedan balas, lo deja y dispara
//  · la escopeta no se tira de lejos: a más de ~12 m quita poco, da menos y le deja vendido
//
// Usa p._ammo = { [arma]: balas, [arma + '_r']: cuándo acaba de recargar } (Match.worldShot)
import * as Builds from '../Builds.js';
import * as Loot from '../Loot.js';
import * as LongGun from './LongGun.js';
import * as Pulse from './Pulse.js';
import { MAGS } from '../ballistics.js';

const st = Builds.stat;
const life = (p) => (p.hp || 0) + (p.shield || 0) + (p.extraShield || 0);

// Brain.act: cada tick
export function tick(p, b, now) {
    const A = p._ammo, inv = p.inventory;
    if (!A || p.isHuman || !inv) return;
    const L = p._line, facing = p.shootTarget && L && L.id === p.shootTarget.id && now - L.t < 150;
    let busy = false;
    for (const w of [inv.rifle, inv.shotgun]) {
        if (!w) continue;
        const t = w.type, size = MAGS[t].size, r = A[t + '_r'];
        if (!r) {
            // (vacía y con balas en la mochila: a recargar, haya quien haya)
            if (A[t] === 0 && (Loot.ammoOf(p)[LongGun.ammoOf(t)] || 0) > 0) { A[t + '_r'] = now + LongGun.reloadFor(p, w); busy = true; }
            continue;
        }
        if (now >= r) {
            const res = Loot.ammoOf(p), bag = LongGun.ammoOf(t), k = Math.min(size - (A[t] || 0), res[bag] || 0);
            if (k > 0) { A[t] = (A[t] || 0) + k; res[bag] -= k; }
            A[t + '_r'] = 0;
        } else if (facing && (A[t] || 0) >= (t === 'RIFLE' ? 6 : 1)) A[t + '_r'] = 0;     // (le sale uno: con las que tiene)
        else busy = true;
    }
    if (busy || p.shootTarget || p.isHealing || p.isFarming || p.isOpeningChest || p.isReviving || p.isKnocked || (p._edits || []).length) return;
    const wit = st(p, 'gameSense') * 0.5 + st(p, 'composure') * 0.5;
    if (now - (p.lastShotTime || 0) < 900 + (1 - wit) * 2500 || now - (p.lastThreatTime || 0) < 700) return;
    if (!Pulse.held(p, 'load', 0.35 + wit * 0.65, 4000, now)) return;                       // (al que no está a lo que está se le olvida)
    let near = false;
    for (const m of b.mem.values()) if (m.seenT && now - m.seenT < 700 && Math.hypot(m.x - p.x, m.y - p.y) < 1.6) { near = true; break; }
    for (const w of [inv.rifle, inv.shotgun]) {
        if (!w) continue;
        const t = w.type, size = MAGS[t].size, n = A[t];
        if (n == null || n > size * (near ? 0.2 : t === 'RIFLE' ? 0.75 : 0.85) || !((Loot.ammoOf(p)[LongGun.ammoOf(t)] || 0) > 0)) continue;
        A[t + '_r'] = now + LongGun.reloadFor(p, w);
        return;                                                                            // (de una en una)
    }
}

// ¿Está recargando o sin balas? (también el jugador, que lleva la recarga aparte)
export function reloading(e, now) {
    const A = e._ammo, w = e.lastWeaponUsed || (Loot.gunOf(e, 'SHOTGUN') ? 'SHOTGUN' : LongGun.typeOf(e));
    if (((e._reloadUntil || {})[w] || 0) > now) return true;
    return !!A && ((A[w + '_r'] || 0) > now || A[w] === 0);
}

// Hasta dónde usa la escopeta (unidades). El que no sabe, casi hasta donde llega
export const sgReach = (p) => 1.4 + (1 - (st(p, 'aim') + st(p, 'fightPick')) / 2) * 0.8;
// Match.worldShot: con la escopeta en la mano y el otro lejos, se la guarda (rematar, sí)
export const hold = (a, b, w, dist) => w.type === 'SHOTGUN' && !a.isHuman && dist > sgReach(a) && (life(b) > 40 || dist > 2);
