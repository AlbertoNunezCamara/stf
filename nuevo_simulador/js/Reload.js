// =============================================================================
// Reload.js — modo Reload: morir y volver a caer del cielo
// -----------------------------------------------------------------------------
// Match.js llama aquí solo si la partida se creó con { reload: true } (match.reload). Reglas y valores en
// reloadRules.js; guía para el resto de archivos (campos, avisos, HUD, bots, red) en docs/RELOAD.md.
//
// Estado:
//   match.reload = { rules, cutPhase, off }     off: ya no se reaparece
//   p.lives        vidas que le quedan (solos)
//   p.lifeGain     { at, lives } al recuperar una vida con una baja (para el HUD y el sonido)
//   p.extraShield  escudo extra, no se cura (solos, desde el corte)
//   p.respawn      null, o la espera: { left, total (ms), x, y (donde murió), killer (id), cuts: [{ s, why, at }] }
//   p.reloadDeaths veces que ha muerto y vuelto
//   p.reloadCut    { lives, shield, at } al convertirse las vidas en escudo (para la animación)
// Quien espera tiene alive = false y no está en alivePlayers NI en deadPlayers.
// =============================================================================
import { World } from './World.js';
import { getMapChar } from './constants_utils.js';
import { reloadRules, cutPhaseOf, cutReached, lootFor } from './reloadRules.js';
import * as Loot from './Loot.js';
import * as Stamina from './Stamina.js';
import { BUS_ALT, FALL } from './play/Human.js';
import * as Landing from './ai/Landing.js';

const S = 8;                 // m por unidad de mapa
const ALIVE_HP = 100;

export function setup(match) {
    const rules = reloadRules(World.worldConfig?.reload);
    match.reload = { rules, cutPhase: cutPhaseOf(rules, match.STORM_CONFIG), off: false };
    match.rebootVans = [];
    for (const p of match.participants) {
        p.gliderAt = rules.glider;
        p.lives = match.teamsInMatch ? 0 : rules.solo.lives;
    }
}

export const waiting = (match) => match.reload ? match.participants.filter(p => p.respawn) : [];

// ¿Volverá si muere ahora? En dúos hace falta el compañero en pie
export function canReturn(match, p) {
    const R = match.reload;
    if (!R || R.off) return false;
    if (!p.team) return p.lives > 0;
    const m = p.teammate;
    return !!(m && m.alive && !m.isKnocked && !m.pendingDeath);
}

// Muere pero va a volver: Match ya ha dado la baja y soltado su botín
export function startWait(match, p, killer) {
    const r = match.reload.rules, ms = (p.team ? r.duo.wait : r.solo.wait) * 1000;
    // (dropAll no suelta los materiales; con baja, ya se los ha llevado el rival)
    for (const mat of ['wood', 'stone', 'metal']) {
        const n = Math.floor(p.materials?.[mat] || 0);
        if (n > 0) Loot.drop(match, p.x, p.y, p.z, { type: 'MAT', mat, count: n }, 0.4);
        if (p.materials) p.materials[mat] = 0;
    }
    if (!p.team) p.lives--;
    p.reloadDeaths = (p.reloadDeaths || 0) + 1;
    p.respawn = { left: ms, total: ms, x: p.x, y: p.y, killer: killer ? killer.id : null, cuts: [] };
    p.alive = p.isKnocked = p.pendingDeath = false;
    p.hp = p.shield = 0;
    match.alivePlayers = match.alivePlayers.filter(o => o !== p);
    match.clearCombatTargets(p);
}

// Solos: cada eliminación devuelve una vida, sin pasar de las del principio (tras el corte ya no hay vidas)
export function gainLife(match, p) {
    const R = match.reload;
    if (!R || R.off || !p || p.team || !(p.alive || p.respawn)) return;
    const n = Math.min(R.rules.solo.lives, p.lives + R.rules.solo.killLives);
    if (n <= p.lives) return;
    p.lives = n;
    p.lifeGain = { at: Date.now(), lives: n };
    match.log(`${p.nombre} recupera una vida`, 'success');
}

// Algo que ha hecho "by" le quita segundos a su compañero que espera. why: 'knock' | 'kill' | 'wipe' | 'chest'
export function credit(match, by, why) {
    const w = match.reload && by && by.team && by.teammate && by.teammate.respawn;
    const s = w && match.reload.rules.duo[why];
    if (!s) return;
    w.left -= s * 1000;
    w.cuts.push({ s, why, at: Date.now() });
}

// Rematarse uno mismo estando derribado, para que la cuenta atrás empiece ya (la baja, de quien le derribó)
export const canFinishSelf = (match, p) => !!(match.reload && p && p.alive && p.isKnocked && canReturn(match, p));
export function finishSelf(match, p) {
    if (!canFinishSelf(match, p)) return false;
    p.knockedHp = 0;
    match.processStormDeath(p, 'se remata');
    return true;
}

// Ya no vuelve: pasa a eliminado
export function giveUp(match, p) {
    if (!p.respawn) return;
    p.respawn = null;
    p._teamDeathSnapshot = { kills: p.kills || 0, timeAlive: p.timeAlive || 0 };
    p.hp = p.shield = 100;   // (como cualquier eliminado: Match.processKill)
    if (!match.deadPlayers.includes(p)) match.deadPlayers.push(p);
    match.closeStats(p);
}

// Cada tick: cuentas atrás
export function tick(match, dtSec) {
    for (const p of match.participants) {
        if (!p.respawn) continue;
        p.respawn.left -= dtSec * 1000;
        if (p.respawn.left <= 0) comeBack(match, p);
    }
}

// Empieza una fase, o su zona empieza a cerrarse: ¿se acaban las reapariciones?
export function onPhase(match) {
    const R = match.reload;
    if (R.off || !cutReached(R, match.phaseIndex, match.phaseState === 'CLOSING')) return;
    R.off = true;
    match.log('Se acabaron las reapariciones', 'system');
    for (const p of match.participants) {
        if (p.team) {
            if (p.respawn) { match.log(`${p.nombre} ya no puede volver`, 'kill'); giveUp(match, p); }
            continue;
        }
        if (!p.alive && !p.respawn) continue;
        // (quien espera ya ha gastado esa vida: vuelve igual, con lo que le quede hecho escudo)
        p.extraShield = Math.min(100, p.lives * R.rules.solo.shield);
        p.reloadCut = { lives: p.lives, shield: p.extraShield, at: Date.now() };
        p.lives = 0;
    }
}

// ---------- dónde vuelve ----------
const land = (x, y) => x > 1 && x < 99 && y > 1 && y < 99
    && (World.ready ? World.isWalkable(x, y) && !World.isWater(x, y) : getMapChar(x, y) !== '0');

// Lo que tarda en llegar al suelo (s), picando
export const fallSeconds = (gliderAt) => (BUS_ALT - gliderAt) / FALL.DIVE_V + gliderAt / FALL.GLIDE_V;

// La zona segura dentro de "sec" segundos (sin pasar del final de la fase en curso)
export function zoneIn(match, sec, now = Date.now()) {
    const st = match.storm, cfg = match.STORM_CONFIG[match.phaseIndex];
    if (!cfg) return { x: st.x, y: st.y, r: st.radius };
    const t = now - match.lastPhaseChange + sec * 1000 - (match.phaseState === 'WAITING' ? cfg.wait : 0);
    const k = cfg.close > 0 ? Math.max(0, Math.min(1, t / cfg.close)) : 0;
    const mix = (a, b) => a + (b - a) * k;
    return { x: mix(st.prevX, st.targetX), y: mix(st.prevY, st.targetY), r: mix(st.prevRadius, st.targetRadius) };
}

// Punto del cielo por el que cae: sobre tierra y dentro de la zona, tanto la de ahora como la que habrá cuando toque el
// suelo (la tormenta también quita vida en el aire, y con la zona moviéndose las dos no son la misma)
export function spawnPoint(match, p) {
    const r = match.reload.rules, z = zoneIn(match, fallSeconds(r.glider) + 2), edge = r.solo.edge / S;
    const inside = Math.max(0, z.r - edge / 2), D = { x: p.respawn?.x ?? p.x, y: p.respawn?.y ?? p.y };
    const z0 = zoneIn(match, 0), inside0 = Math.max(0, z0.r - edge / 2);
    const inZone = (x, y) => Math.hypot(x - z.x, y - z.y) <= inside && Math.hypot(x - z0.x, y - z0.y) <= inside0;
    if (p.team && p.teammate) {
        // Cerca del compañero; si él está fuera de la zona, en la parte de dentro que le quede más a mano
        const m = p.teammate, d = Math.hypot(m.x - z.x, m.y - z.y), k = d > inside ? inside / d : 1;
        const cx = z.x + (m.x - z.x) * k, cy = z.y + (m.y - z.y) * k, R = r.duo.mateDist / S;
        for (let i = 0; i < 60; i++) {
            const a = Math.random() * Math.PI * 2, q = R * Math.sqrt(Math.random()), x = cx + Math.cos(a) * q, y = cy + Math.sin(a) * q;
            if (inZone(x, y) && land(x, y)) return { x, y };
        }
        return nearestLand(cx, cy, z, inside, inZone);
    }
    const min = r.solo.minDist / S;
    for (let i = 0; i < 120; i++) {
        const a = Math.random() * Math.PI * 2, q = inside * Math.sqrt(Math.random()), x = z.x + Math.cos(a) * q, y = z.y + Math.sin(a) * q;
        if (inZone(x, y) && Math.hypot(x - D.x, y - D.y) >= min && land(x, y)) return { x, y };
    }
    // La zona no da para tanto: lo más lejos que se pueda de donde murió, sin salirse
    let far = null, fd = -1;
    for (let i = 0; i <= 12; i++) for (let k = 0; k < 36; k++) {
        const a = k * Math.PI / 18, q = inside * i / 12, x = z.x + Math.cos(a) * q, y = z.y + Math.sin(a) * q, d = Math.hypot(x - D.x, y - D.y);
        if (d > fd && inZone(x, y) && land(x, y)) { fd = d; far = { x, y }; }
    }
    return far || nearestLand(z0.x, z0.y, z, inside, inZone);
}
// La tierra de dentro de la zona más cercana a un punto (si no hay en las dos zonas, la de cuando llegue al suelo)
function nearestLand(x, y, z, inside, ok = null) {
    let best = null, bd = Infinity;
    for (let i = 0; i <= 12; i++) for (let k = 0; k < 24; k++) {
        const a = k * Math.PI / 12, q = inside * i / 12, nx = z.x + Math.cos(a) * q, ny = z.y + Math.sin(a) * q, d = Math.hypot(nx - x, ny - y);
        if (d < bd && (!ok || ok(nx, ny)) && land(nx, ny)) { bd = d; best = { x: nx, y: ny }; }
    }
    if (best) return best;
    if (ok) return nearestLand(x, y, z, inside);
    const w = World.ready && World.nearestWalkable(z.x, z.y, 12);
    return w ? { x: w.x, y: w.y } : { x: z.x, y: z.y };
}

// ---------- vuelve ----------
function giveLoot(match, p) {
    const L = lootFor(match.reload.rules, match.phaseIndex);
    p.materials = { wood: L.wood || 0, stone: L.stone || 0, metal: L.metal || 0 };
    p.inventory = { rifle: null, shotgun: null, slot3: null, slot4: null, slot5: null };
    p.ammoReserve = { RIFLE: 0, SHOTGUN: 0 };
    p._ammo = p.isHuman ? { RIFLE: 0, SHOTGUN: 0, PISTOL: 0 } : {};
    for (const [slot, type] of [['rifle', 'RIFLE'], ['shotgun', 'SHOTGUN']]) {
        const g = L[slot];
        if (!g) continue;
        const mag = Math.min(Loot.MAG_SIZE[type], g.ammo);
        p.inventory[slot] = { type, rarity: g.rarity, mag };
        p._ammo[type] = mag;
        p.ammoReserve[type] = Math.max(0, g.ammo - mag);
    }
    (L.items || []).slice(0, 3).forEach((it, i) => { if (it.count > 0) p.inventory['slot' + (3 + i)] = { key: it.key, count: it.count }; });
}

export function comeBack(match, p) {
    const at = spawnPoint(match, p), now = Date.now(), died = { x: p.respawn?.x ?? p.x, y: p.respawn?.y ?? p.y };
    p.respawn = null;
    p.alive = true;
    p.hp = p.visualHp = ALIVE_HP;
    p.shield = p.visualShield = 0;
    p.knockedHp = 100;
    p.knockedBy = p._shot = p.lastAttacker = p.lastThreat = p._teamDeathSnapshot = p.deathBy = null;
    p.carrying = p.carriedBy = null;
    p.hasHealedSinceDamage = false;
    p.damageEvents = []; p._dmgLog = undefined;
    p.stormDamageTimer = 1; p.lastStormDamageTime = 0; p.inStorm = false;
    match.clearPendingDeath(p);
    p._lootDropped = false;
    // Nada de lo que estuviera haciendo
    p.isHealing = p.isOpeningChest = p.isReviving = p.isRebooting = p.isBoxed = p.isShockwaving = p.isFarming = false;
    p.crouched = p.sliding = p.sprinting = p.crouch = p.sprint = p.airborne = false;
    p.waitTime = p.chestTimer = p.reviveTimer = p._jumpUntil = p._hop = p.vx = p.vy = p.vz = 0;
    p.activeHealItem = p.targetChest = p.shootTarget = p._fight = p._aimAt = p._fall = p._mantle = p._slide = p._farm = p._roofIn = p._nav = p._bf = p._ninety = null;
    p._swZ = undefined;
    // En el cielo
    p.inBus = false; p.isFlying = true;
    p.airZ = BUS_ALT; p._airV = null; p.z = null;
    p.glider = p.wantGlider = false;
    p.x = p.finalTargetX = p.targetX = at.x;
    p.y = p.finalTargetY = p.targetY = at.y;
    p._land = null; p._landChest = null; p._landingSnapped = false;
    giveLoot(match, p);
    Stamina.reset(p); p.cloakAt = 0;
    if (p.isHuman) {
        p.held = 'PICKAXE'; p._switchAt = now;
        p._drop = null; p._manualFly = true; p._landingSnapped = true;
        p._reloadUntil = {}; p._fallFrom = null; p._lastTotal = undefined;
        if (p.input) p.input.jump = false;
    } else {
        // Cabeza limpia: lo que sabía es de antes de morir (se conserva lo que recuerda de otras partidas)
        const b = p.brain;
        if (b) { b.mem.clear(); b.goal = null; b.rot = null; b.nextThink = 0; b.lastHpT = ALIVE_HP + (p.extraShield || 0); }
        Landing.comeBack(match, p, died);   // a dónde va, visto desde el cielo
    }
    p._lastHealthTotal = ALIVE_HP + (p.extraShield || 0);
    p.respawnedAt = now;
    if (!match.alivePlayers.includes(p)) match.alivePlayers.push(p);
    match.log(`${p.nombre} reaparece`, 'success');
}

// Fin de la partida: si el último es alguien que esperaba (solos), gana él; en dúos se cierra al que esperaba
export function beforeEnd(match) {
    for (const p of waiting(match)) {
        if (p.team || match.alivePlayers.length) { giveUp(match, p); continue; }
        p.respawn = null; p.alive = true; p.hp = ALIVE_HP;
        match.alivePlayers.push(p);
    }
}
