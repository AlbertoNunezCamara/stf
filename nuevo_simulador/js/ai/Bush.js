// =============================================================================
// Bush.js — los arbustos grandes en manos de un bot
// -----------------------------------------------------------------------------
// Dentro de un arbusto no se ve a nadie desde fuera (World.bushOf y World.hasLineOfSight): ni al jugador ni a los bots.
//  · DELATARSE: disparar delata a cualquier distancia; picar, construir, curarse, abrir un cofre o andar, solo a quien
//    esté lo bastante cerca para oírlo (reveals, lo usa Match.sightBetween).
//  · BUSCARLE: si le vio meterse o le ha oído dentro, el que tiene cabeza tira a ciegas donde cree que está. Si acierta,
//    le tiene localizado un momento; si no, gasta unas balas y lo deja.
//  · ESCONDERSE: World.findCover ya los ofrece como cobertura (curarse, emboscadas, huir sin materiales). Una vez dentro:
//    agachado, quieto y sin construir, que delata.
// Estado (se guarda con la partida): p._bushHit = { id, until }, b.bush = { id, n, max, next, yes, t }
// =============================================================================
import * as Builds from '../Builds.js';
import * as LongGun from './LongGun.js';
import * as Hands from './Hands.js';
import { BODY, cooling, shotDone, rifleFalloff, pistolFalloff } from '../ballistics.js';
import { WEAPONS } from '../constants_utils.js';
import { rangeOf } from './Range.js';
import { World } from '../World.js';

const rnd = Math.random;
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const dbg = (k) => { const D = globalThis.__bfDbg; if (D) D[k] = (D[k] || 0) + 1; };
export const inside = (p) => World.ready ? World.bushOf(p.x, p.y, typeof p.z === 'number' ? p.z : undefined) : null;

// ¿Sabe a dónde está b aunque vaya metido en un arbusto? Por lo que acaba de hacer y lo lejos que está
export function reveals(a, b, now) {
    if (now - (b.lastShotTime || 0) < 1500) return true;
    if (a._bushHit && a._bushHit.id === b.id && now < a._bushHit.until) return true;
    const d = hyp(a.x, a.y, b.x, b.y);
    if (d > 6) return false;
    if (now - (b._lastBuildNoise || 0) < 1000) return true;
    if (d < 4 && (b.isFarming || now - (b._swingAt || 0) < 700)) return true;
    if (d < 2 && (b.isHealing || b.isOpeningChest)) return true;
    const v = Math.hypot(b.vx || 0, b.vy || 0) * 20;
    return v > 0.15 && !b.crouch && !b.crouched && d < (b.sprint || v > 0.88 ? 2.2 : 1.1);
}

// Brain.act (al final)
export function tick(match, p, b, now) {
    if (!World.ready || !World.bushes?.length || p.isHuman || p.isKnocked || p.airborne) return;
    const own = inside(p);
    if (own && !p.shootTarget && !p.inStorm && (p.isHealing || (b.goal && /AMBUSH|HOLD|COVER|HEAL|HIDE/.test(b.goal.type)))) {
        p.isBoxed = false; p.boxTimer = 0; p._boxWant = 0;
        p.crouch = true; p.sprint = false; b.crouchHold = now + 400;
        dbg('ARBUSTO escondido');
    }
    if (p.shootTarget || p.isHealing || p.inStorm || p.sprint || p._slide) return;
    // El último que vio u oyó con bastante precisión y que estaría dentro de un arbusto
    let m = null, bd = rangeOf('RIFLE') * 0.5;
    for (const q of b.mem.values()) {
        if (q.by === 'intuición' || q.by === 'compañero' || !q.ref.alive || q.ref.isKnocked || (q.err || 0) > 0.9 || now - q.t > 5000 || now - q.t < 350) continue;
        const d = hyp(p.x, p.y, q.x, q.y);
        if (d < bd && d > 0.3 && World.bushOf(q.x, q.y) && World.bushOf(q.x, q.y) !== own) { bd = d; m = q; }
    }
    if (!m) return;
    const st = Builds.stat, gs = st(p, 'gameSense') * 0.6 + st(p, 'aggression') * 0.4;
    let B = b.bush;
    if (!B || B.id !== m.ref.id || now - B.t > 9000) B = b.bush = { id: m.ref.id, t: now, n: 0, max: 4 + Math.round(gs * 8), next: now + 250 + (1 - gs) * 500, yes: rnd() < 0.25 + gs * 0.65 };
    if (!B.yes || B.n >= B.max) return;
    p._lookAt = { x: m.x, y: m.y, until: now + 200 };
    if (now < B.next) return;
    const w = p.inventory && (bd < 1.2 && p.inventory.shotgun || p.inventory.rifle || p.inventory.shotgun);
    if (!w || bd > rangeOf(w.type)) return;
    const t = w.type;
    if (!((p._ammo && p._ammo[t]) > 0) || p._ammo[t + '_r'] > now || (p.weaponSwitchCooldown || 0) > now || !Hands.armed(p, t, now)) return;
    if (p.lastWeaponUsed && p.lastWeaponUsed !== t) { p.weaponSwitchCooldown = now + LongGun.switchMs(t, 400); p.lastWeaponUsed = t; return; }
    if (cooling(p, t, WEAPONS[t].fireRate, now)) return;
    // Tira dentro del arbusto, alrededor de donde cree que está
    const bush = World.bushOf(m.x, m.y), wide = 0.05 + Math.min(0.3, B.n * 0.03);
    let x = m.x + (rnd() - 0.5) * 2 * wide, y = m.y + (rnd() - 0.5) * 2 * wide;
    const off = hyp(x, y, bush.x, bush.y), R = bush.r / 8 * 0.9;
    if (off > R) { x = bush.x + (x - bush.x) / off * R; y = bush.y + (y - bush.y) / off * R; }
    const gz = World.heightAt(x, y), z0 = (typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y)) + BODY.eye;
    if (Builds.segmentHit(match, p.x, p.y, z0, x, y, gz + BODY.chestLow, now)) return;
    if (!World.hasLineOfSight(p.x, p.y, x, y, undefined, undefined, true) || !LongGun.wreck(p, w, now)) return;
    B.n++;
    if (t !== 'PISTOL' && --p._ammo[t] <= 0 && ((p.ammoReserve || {})[LongGun.ammoOf(t)] || 0) > 0) p._ammo[t + '_r'] = now + LongGun.reloadFor(p, w);   // (la pistola ya la descuenta wreck)
    match.bullets.push({ x: p.x, y: p.y, targetX: x, targetY: y, za: p.z ?? undefined, zb: gz, progress: 0, speed: 0.25, type: t, hit: false });
    shotDone(p, t, now);
    p.lastShotTime = now; p.lastWeaponUsed = t;
    p.aimAngle = Math.atan2(y - p.y, x - p.x); p.aimUntil = now + 1500;
    match.noises.push({ x: p.x, y: p.y, t: now, id: p.id, team: p.team, kind: 'shot', ...LongGun.shotNoise(p, w) });
    dbg('ARBUSTO bala a ciegas');
    // ¿Pasaba por ahí? (a un palmo de la línea de tiro): le ha dado y ya sabe dónde está
    const e = m.ref, dx = x - p.x, dy = y - p.y, L = Math.hypot(dx, dy) || 1, ex = e.x - p.x, ey = e.y - p.y, along = (ex * dx + ey * dy) / L;
    if (along > 0 && along < L + bush.r / 4 && Math.abs(ex * dy - ey * dx) / L < 0.045 && inside(e) === bush) {
        p._bushHit = { id: e.id, until: now + 700 + gs * 900 };
        m.x = e.x; m.y = e.y; m.t = now; m.err = 0.1;
        const base = WEAPONS[t].stats[w.rarity].dmg;
        const dmg = Math.max(1, Math.round(t === 'SHOTGUN' ? base * 0.4 : t === 'PISTOL' ? base * pistolFalloff(L * 8) : base * rifleFalloff(L * 8)));
        p.damageDealt = (p.damageDealt || 0) + dmg; p.matchDamageDealt = (p.matchDamageDealt || 0) + dmg;
        e.lastThreat = p; e.lastThreatTime = now;
        match.applyHit(p, e, dmg, L, match.getPhaseName(), now, false);
        dbg('ARBUSTO le da');
    }
}
