// ===================== ROMPER COSAS DEL MAPA (BOTS) =====================
// Como el humano, los bots rompen árboles, rocas, coches, vallas y paredes de los edificios:
//  · Farmear: pican un objeto concreto (o una pared de casa) y le quitan vida a golpes hasta
//    romperlo; entonces buscan otro. El material sale de lo que pican.
//  · Disparar a lo que tapa al rival: si saben que está justo detrás (lo acaban de ver) de algo
//    que compensa romper, le disparan a eso. Los que eligen bien las peleas no gastan balas en
//    una roca enorme; los malos a veces sí. Romper una pared de casa saca al que se esconde dentro.

import * as Hands from './Hands.js';
import * as Gaze from './Gaze.js';
import { World } from '../World.js';
import * as Builds from '../Builds.js';
import * as LongGun from './LongGun.js';
import { WEAPONS } from '../constants_utils.js';
import { BODY, shotGap, shotDone } from '../ballistics.js';
import { rangeOf } from './Range.js';
import { PICKAXE_R } from '../reach.js';

const S = 8;                     // metros por unidad de mapa
const PICK_DMG = 50;             // daño de un golpe de pico (como el humano)
const PICK_GAIN = { wood: 21, stone: 15, metal: 12 }; // material por golpe (como el humano)
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
const rnd = Math.random;

// ---------- farmear ----------
// Qué hay que picar junto al recurso r (de World.nearestResource): un objeto o una pared de casa
export function farmTarget(p, r) {
    if (!r) return null;
    const ob = World.objectNear && World.objectNear(r.rx, r.ry, 0.35);
    if (ob) return { obj: ob, mat: ob.mat || r.mat };
    const z = zOf(p);
    const h = Builds.mapHit(r.x, r.y, z + 1.2, r.rx + (r.rx - r.x) * 0.5, r.ry + (r.ry - r.y) * 0.5, z + 1.2);
    if (h && h.piece && h.piece.static && h.piece.hp > 0) return { piece: h.piece, mat: h.piece.mat || r.mat, hx: r.x + (r.rx - r.x) * 1.5 * h.t, hy: r.y + (r.ry - r.y) * 1.5 * h.t };
    return null;
}
// ¿Le llega el pico a la pared? (al jugador, 2,8 m; los objetos sueltos ya los tiene pegados)
export function inReach(p, f) {
    const q = f.piece;
    if (!q || !q.ax) return true;
    const T = Builds.TILE, h = q.ax === 'h', a = h ? q.ex * T : q.ey * T, along = h ? p.x : p.y;
    const off = Math.max(a - along, 0, along - a - T), side = h ? q.ey * T - p.y : q.ex * T - p.x;
    return Math.hypot(off, side) <= PICKAXE_R;
}

const targetAlive = (f) => f.obj ? f.obj.alive : f.piece ? f.piece.hp > 0 : true;

// Cada tick que está picando: un golpe cada SWING_MS, con lo mismo que saca el jugador (play/Human.js, swing).
// Al primer golpe a algo le sale el punto débil; acertarlo en los siguientes da el doble de daño y de material:
// los que gestionan bien los recursos casi siempre, los demás a ratos. Devuelve el material ganado
const SWING_MS = 420;
export function farmTick(p, f, mat, dt = 50) {
    const on = f && (f.obj || f.piece);
    if (on && !targetAlive(f)) { f.until = 0; return 0; }
    p._swingT = (p._swingT || 0) + dt; p._toolAt = Date.now();
    if (p._swingT < SWING_MS) return 0;
    p._swingT -= SWING_MS;
    const crit = on && f.hits > 0 && rnd() < 0.2 + stat(p, 'resources') * 0.5 + stat(p, 'aim') * 0.2, k = crit ? 2 : 1;
    if (on) {
        f.hits = (f.hits || 0) + 1;
        const broke = f.obj ? World.damageObject(f.obj, PICK_DMG * k) : Builds.damageMap(f.piece, PICK_DMG * k);
        if (broke) { f.until = 0; p.buildAction = f.obj ? `Rompe ${f.obj.name || 'un objeto'}` : 'Rompe una pared'; p.buildActionAt = Date.now(); }
    }
    return (PICK_GAIN[mat] || 12) * k;
}

// ---------- lo que tapa al rival ----------
// Primer obstáculo del mapa entre p y e a la altura del pecho: { obj } o { piece }, con t (0..1)
export function obstacleBetween(p, e) {
    const pz = zOf(p) + BODY.eye, ez = zOf(e) + BODY.chest;
    const dx = (e.x - p.x) * S, dy = ez - pz, dz = (e.y - p.y) * S;
    const L = Math.hypot(dx, dy, dz) || 1;
    let best = null;
    if (World.objectAlong) {
        const h = World.objectAlong([p.x * S, pz, p.y * S], [dx / L, dy / L, dz / L], 0.4, L - 0.3);
        if (h) best = { obj: h.obj, t: h.t / L };
    }
    const m = Builds.mapHit(p.x, p.y, pz, e.x, e.y, ez);
    if (m && m.piece && m.piece.hp > 0 && (!best || m.t < best.t)) best = { piece: m.piece, t: m.t };
    return best;
}
const obHp = (o) => o.obj ? o.obj.hp : o.piece.hp;
const obPos = (p, e, o) => o.obj ? { x: o.obj.x, y: o.obj.y, z: o.obj.g + 1.3 }
    : { x: p.x + (e.x - p.x) * o.t, y: p.y + (e.y - p.y) * o.t, z: zOf(p) + 1.4 };

const stat = (p, k) => Builds.stat(p, k);
function weaponFor(p, dist) {
    return LongGun.wrecker(p, dist < rangeOf('SHOTGUN'));
}

// El cerebro (fightMove): ¿dispara a lo que tapa a e? Decide cada ~1,5 s. true = le apunta.
export function wantCoverShot(match, p, e, mem, now) {
    const c = p._coverShot;
    if (c && c.e === e && now < c.until) { if (c.yes && targetAlive(c.ob)) { p.shootTarget = e; p.shootMode = 'commit'; } return c.yes; }
    p._coverShot = null;
    if (!mem || now - (mem.seenT || 0) > 2200) return false;      // tiene que saber que está ahí
    const d = Math.hypot(e.x - p.x, e.y - p.y);
    const w = weaponFor(p, d);
    if (!w || d > rangeOf(w.type)) return false;
    const ob = obstacleBetween(p, e);
    if (!ob || (ob.obj && ob.obj.fixed)) return false;            // (nada, o algo indestructible, como un Vigía)
    // Lo que le tapa a él (cerca del rival), no la cobertura propia
    let yes = ob.t > 0.45;
    if (yes) {
        const cfg = WEAPONS[w.type], dps = (cfg.stats[w.rarity].build ?? cfg.stats[w.rarity].dmg) * cfg.fireRate;
        const pick = stat(p, 'fightPick'), agr = stat(p, 'aggression');
        const budget = dps * (2 + agr * 3);                       // lo que está dispuesto a gastar
        if (obHp(ob) > budget) yes = rnd() < (1 - pick) * 0.3;     // los malos a veces se ponen a ello igual
        else yes = rnd() < 0.55 + agr * 0.35 + pick * 0.1;
    }
    p._coverShot = { e, ob: { obj: ob.obj, piece: ob.piece, t: ob.t }, yes, until: now + 1500 };
    if (yes) { p.shootTarget = e; p.shootMode = 'commit'; }
    return yes;
}
const targetAliveOb = (o) => o.obj ? o.obj.alive : o.piece.hp > 0;

// Match: el tiro de p a su objetivo no se ve (algo en medio). Si ha decidido romperlo, dispara ahí.
export function fireAtCover(match, p, e, now) {
    const c = p._coverShot;
    if (!c || c.e !== e || !c.yes || now > c.until + 500 || !targetAliveOb(c.ob)) return false;
    const pos = obPos(p, e, c.ob);
    const dist = Math.hypot(pos.x - p.x, pos.y - p.y);
    const w = weaponFor(p, dist);
    if (!w) return false;
    const cfg = WEAPONS[w.type];
    if (dist > rangeOf(w.type) || p.weaponSwitchCooldown > now) return true;
    if (p.lastWeaponUsed && p.lastWeaponUsed !== w.type) { p.weaponSwitchCooldown = now + LongGun.switchMs(w.type, 500); p.lastWeaponUsed = w.type; return true; }
    if (!Hands.armed(p, w.type, now)) return true;
    if (now - (p.lastShotTime || 0) < shotGap(p, w.type, cfg.fireRate)) return true;
    if (!Gaze.at(p, pos.x, pos.y, now)) return true;
    const dmg = LongGun.wreck(p, w, now);
    if (!dmg) return true;                                        // (recargando)
    const broke = c.ob.obj ? World.damageObject(c.ob.obj, dmg) : Builds.damageMap(c.ob.piece, dmg);
    match.bullets.push({
        x: p.x, y: p.y, targetX: pos.x, targetY: pos.y, za: p.z ?? undefined, zb: pos.z - 1.3,
        progress: 0, speed: w.type === 'SHOTGUN' ? 0.15 : 0.25, type: w.type, hit: false, build: true
    });
    shotDone(p, w.type, cfg.fireRate, p.lastShotTime, now);
    p.lastShotTime = now; p.lastWeaponUsed = w.type;
    p.aimAngle = Math.atan2(pos.y - p.y, pos.x - p.x); p.aimUntil = now + 2500;
    p.buildAction = broke ? 'Rompe la cobertura del rival' : 'Dispara a la cobertura del rival'; p.buildActionAt = now;
    match.noises.push({ x: p.x, y: p.y, t: now, id: p.id, team: p.team, kind: 'shot', ...LongGun.shotNoise(p, w) });
    if (broke) p._coverShot = null;
    return true;
}
