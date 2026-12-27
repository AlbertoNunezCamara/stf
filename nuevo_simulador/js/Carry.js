// Derribados (dúos): arrastrarse por el suelo, y cogerlos a cuestas para llevarlos a otro sitio.
// Vale para el jugador, los bots y el online. El que carga lleva p.carrying (id del derribado) y el
// derribado p.carriedBy (id de quien le lleva): son ids y no referencias para que viajen por la red y
// quepan en los guardados. Las posturas están en Downed3D.js; aquí solo está la mecánica.
import { World } from './World.js';
import * as Builds from './Builds.js';

export const CRAWL = 0.24;        // u/s arrastrándose (1,9 m/s)
export const CARRY_MULT = 0.72;   // cargando se anda a este tanto por uno de lo normal
export const CARRY_BLEED = 0.5;   // a cuestas se desangra a la mitad
const REACH = 0.3;                // unidades de mapa (2,4 m) para cogerlo
const PICK_MS = 450;              // lo que tarda en echárselo al hombro (no lo suelta antes)

const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const zOf = (p) => typeof p.z === 'number' ? p.z : (World.ready ? World.heightAt(p.x, p.y) : 0);
export const byId = (match, id) => (id == null || !match ? null : match.participants.find(q => q.id === id) || null);
export const carrierOf = (match, p) => byId(match, p.carriedBy);
export const carriedOf = (match, p) => byId(match, p.carrying);

const hands = (p) => p.alive && !p.isKnocked && !p.pendingDeath && !p.inBus && !p.isFlying && !p._mantle
    && !p.isHealing && !p.isOpeningChest && !p.isReviving && !p.isRebooting && !p.vigia;
const loose = (c) => c.alive && c.isKnocked && c.carriedBy == null && !c.isShockwaving;

// El derribado (compañero o rival) más cercano que puede coger. sees(x, y, d): si hay que mirarlo
export function target(match, p, sees = null) {
    if (!match || !p || p.carrying != null || p.isShockwaving || !hands(p)) return null;
    let best = null, bd = REACH;
    for (const c of match.alivePlayers) {
        if (c === p || !loose(c) || Math.abs(zOf(c) - zOf(p)) > 1.5) continue;
        const d = hyp(c.x, c.y, p.x, p.y);
        if (d < bd && (!sees || sees(c.x, c.y, d)) && !wallBetween(match, p, c)) { bd = d; best = c; }
    }
    return best;
}
function wallBetween(match, p, c) {
    const z = zOf(p) + 0.5, notWall = (q) => q.kind !== 'wall';
    return !!(Builds.segmentHit(match, p.x, p.y, z, c.x, c.y, z, Date.now(), notWall)
        || (World.mapMatch && Builds.segmentHit(World.mapMatch, p.x, p.y, z, c.x, c.y, z, 0, notWall)));
}

export function pick(match, p, c) {
    if (!c || p.carrying != null || !loose(c) || !hands(p)) return false;
    p.carrying = c.id; c.carriedBy = p.id;
    p._carryAt = Date.now();
    p.crouched = p.sliding = p.crouch = p.sprint = p.sprinting = false;
    p._slide = null; p.shootTarget = null;
    // Le estaban reanimando: al levantarlo del suelo, se corta
    if (c.teammate && c.teammate.isReviving) { c.teammate.isReviving = false; c.teammate.reviveTimer = 0; }
    c._fall = null; c.airborne = false; c.vz = 0;
    follow(p, c);
    return true;
}

// Lo deja en el suelo, un paso por delante (o a sus pies si ahí no cabe)
export function drop(match, p) {
    const c = carriedOf(match, p);
    p.carrying = null;
    if (!c || c.carriedBy !== p.id) return false;
    c.carriedBy = null;
    c.x = p.x; c.y = p.y; c.z = zOf(p); c.vz = 0; c._vel = [0, 0];
    const a = p.isHuman && typeof p.lookYaw === 'number' ? [-Math.sin(p.lookYaw), -Math.cos(p.lookYaw)] : [Math.cos(p.rotation || 0), Math.sin(p.rotation || 0)];
    const x = p.x + a[0] * 0.1, y = p.y + a[1] * 0.1;
    if (World.ready && canStep(match, c, x, y)) { c.x = x; c.y = y; }
    return true;
}
export const canDrop = (p, now = Date.now()) => now - (p._carryAt || 0) > PICK_MS;

function follow(p, c) {
    c.x = p.x; c.y = p.y;
    c.z = p.isShockwaving && typeof p._swZ === 'number' ? p._swZ : zOf(p);
}

// Cada tick de la partida: el derribado va con quien le lleva; si algo lo impide, lo suelta
export function tick(match) {
    for (const p of match.participants) {
        if (p.carrying != null) {
            const c = carriedOf(match, p);
            if (!c || !c.alive || !c.isKnocked || c.carriedBy !== p.id || !hands(p)) drop(match, p);
            else {
                if (c.isShockwaving) { c.isShockwaving = false; c.sw = null; }   // (una granada: vuela quien le lleva)
                follow(p, c);
            }
        }
        if (p.carriedBy != null) {
            const q = carrierOf(match, p);
            if (!q || q.carrying !== p.id) p.carriedBy = null;
        }
    }
}

// ---------- Bots ----------
// ¿Puede arrastrarse hasta (x, y)? Sin cruzar paredes, sin tirarse por un borde y por donde se puede andar
function canStep(match, p, x, y) {
    if (x < 0.3 || y < 0.3 || x > 99.7 || y > 99.7) return false;
    const z = zOf(p), g = World.heightAt(x, y);
    const on = Math.max(Builds.surfaceAt(match, x, y, z), Builds.mapSurfaceAt(x, y, z));
    if (Math.max(g, on) < z - 0.9) return false;
    if (!World.isWalkable(x, y) && !World.isIndoor(x, y) && !(on > g + 0.3) || World.vegBlocked?.(p.x, p.y, x, y, z)) return false;
    return !Builds.moveBlocked(match, p, p.x, p.y, x, y) && !Builds.mapMoveBlocked(p, p.x, p.y, x, y);
}
const reviving = (p) => !!(p.teammate && p.teammate.isReviving && hyp(p.x, p.y, p.teammate.x, p.teammate.y) < 1.4);
export const heldStill = (p) => p.carriedBy != null || reviving(p);   // le llevan o le están reanimando: no se mueve

// Bot derribado: sale de la tormenta, se aparta de quien le ha tumbado o va hacia su compañero
export function crawl(match, p, dt, now, storm) {
    if (!World.ready || !match || heldStill(p) || p.isShockwaving || p._fall || p.airborne) return;
    const m = p.teammate, foe = p.lastAttacker;
    const up = m && m.alive && !m.isKnocked && !m.inBus && !m.isFlying, dm = up ? hyp(p.x, p.y, m.x, m.y) : Infinity;
    let to = null;
    if (storm && hyp(p.x, p.y, storm.x, storm.y) > storm.radius - 0.3) to = { x: storm.x, y: storm.y };
    else if (dm < 0.8) return;
    else if (foe && foe.alive && !foe.isKnocked && hyp(p.x, p.y, foe.x, foe.y) < Math.min(3, dm)) to = { x: p.x * 2 - foe.x, y: p.y * 2 - foe.y };
    else if (up && dm < 15) to = { x: m.x, y: m.y, z: m.z };
    if (!to) return;
    const s = World.steer(p, to.x, to.y, now, to.z) || to, d = hyp(s.x, s.y, p.x, p.y);
    if (d < 0.02) return;
    const k = Math.min(d, CRAWL * dt) / d, sx = (s.x - p.x) * k, sy = (s.y - p.y) * k;
    if (canStep(match, p, p.x + sx, p.y + sy)) { p.x += sx; p.y += sy; }
    else if (canStep(match, p, p.x + sx, p.y)) p.x += sx;
    else if (canStep(match, p, p.x, p.y + sy)) p.y += sy;
    else return;
    p.rotation = Math.atan2(sy, sx);
}

// Bot en pie con el compañero derribado en la tormenta: lo saca a cuestas y lo reanima dentro. Devuelve a
// dónde ir (o undefined: que siga con lo suyo). Los más flojos no caen en ello, y si le disparan lo suelta
export function haul(match, p, now, storm) {
    const m = p.teammate;
    if (!World.ready || !storm) return undefined;
    if (p.carrying != null) {
        const shot = now - (p.lastThreatTime || 0) < 700 && p.lastThreat && p.lastThreat.alive;
        const safe = hyp(p.x, p.y, storm.x, storm.y) < Math.max(storm.radius * 0.5, storm.radius - 1.2);
        if ((safe || shot || !m || p.carrying !== m.id) && canDrop(p, now)) { drop(match, p); return undefined; }
        p.shootTarget = null; p.sprint = p.crouch = false;
        return { x: storm.x, y: storm.y };
    }
    const g = p.brain && p.brain.goal && p.brain.goal.type;
    if (!m || (g !== 'REVIVE' && g !== 'STORM') || !loose(m) || Builds.rawStat(p, 'gameSense') < 0.35) return undefined;
    if (hyp(m.x, m.y, storm.x, storm.y) < storm.radius - 0.1 || now - (p.lastThreatTime || 0) < 2500) return undefined;
    const d = hyp(p.x, p.y, m.x, m.y);
    if (d > (g === 'REVIVE' ? 1.3 : 0.8) || Math.abs(zOf(m) - zOf(p)) > 1.5) return undefined;
    p.isReviving = false; p.reviveTimer = 0;
    if (d < REACH && !wallBetween(match, p, m)) pick(match, p, m);
    return p.carrying != null ? { x: storm.x, y: storm.y } : { x: m.x, y: m.y };
}
