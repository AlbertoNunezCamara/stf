// =============================================================================
// Respawn.js — cómo juegan los bots el modo Reload (morir y volver: ../Reload.js, docs/RELOAD.md)
// -----------------------------------------------------------------------------
// Todo depende de match.reload: en el modo normal ninguna de estas funciones cambia nada.
//  · Solos: con vidas de sobra y lejos del corte, morir cuesta poco y las bajas puntúan: se pelea más.
//    Cuando el corte se acerca, cada vida sin gastar son 50 de escudo extra: se guarda. Sin vidas, como
//    en una partida normal. Cada eliminación devuelve una vida (hasta las del principio): a quien le
//    faltan le valen más las bajas que ve ganables, y más aún sin ninguna.
//  · Dúos: con el compañero esperando, lo primero es no morir (caen los dos). Los cofres y las bajas
//    seguras le traen antes, y más si si no no llega al corte.
//  · Derribado: rematarse uno mismo si nadie le va a levantar a tiempo y le da tiempo a volver.
// Lo bien que echa la cuenta depende de gameSense y fightPick. A dónde cae al volver: Landing.comeBack.
// =============================================================================
import * as Builds from '../Builds.js';
import * as Cloak from '../Cloak.js';
import * as Reload from '../Reload.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const st = (p, k) => Builds.stat(p, k);
const up = (q) => !!(q && q.alive && !q.isKnocked && !q.pendingDeath);
const eye = (p) => 0.4 + 0.6 * (st(p, 'gameSense') * 0.6 + st(p, 'fightPick') * 0.4);

// Segundos hasta el corte (0: ya no se vuelve)
export function toCut(match, now = Date.now()) {
    const R = match.reload, S = match.STORM_CONFIG, i = match.phaseIndex;
    if (!R || R.off) return 0;
    if (i < 0) return Infinity;
    const el = now - (match.lastPhaseChange || now), ph = S[i];
    let ms = match.phaseState === 'CLOSING' ? (ph.close || 0) - el : (ph.wait || 0) - el + (ph.close || 0);
    for (let k = i + 1; k < R.cutPhase; k++) ms += (S[k].wait || 0) + (S[k].close || 0);
    return Math.max(0, ms / 1000);
}

// Solos: cuánto le sobra la vida que se juega (0: nada, o ya sin vidas · 1: mucho), y lo que perdería
// gastándola justo antes del corte
function spare(match, p, now) {
    if (!match.reload || match.reload.off || p.team || !(p.lives > 0)) return { ease: 0, keep: 0 };
    const k = clamp((toCut(match, now) - 30) / 70), full = Math.max(1, match.reload.rules.solo.lives);
    return { ease: k * (0.5 + 0.5 * Math.min(1, p.lives / full)) * eye(p), keep: (1 - k) * eye(p) };
}
// Solos: lo que vale recuperar una vida con una baja (0: las tiene todas, o ya no da tiempo antes del corte · 1: mucho)
export function lifeWorth(match, p, now = Date.now()) {
    const R = match.reload;
    if (!R || R.off || p.team || !R.rules.solo.killLives || p.lives >= R.rules.solo.lives) return 0;
    return clamp((toCut(match, now) - 4) / 12) * (p.lives > 0 ? 0.6 : 1) * eye(p);
}
// Dúos con los dos en pie y tiempo de sobra: si cae uno, vuelve (0..1)
function backup(match, p, now) {
    if (!match.reload || match.reload.off || !p.team || !up(p.teammate)) return 0;
    return clamp((toCut(match, now) - match.reload.rules.duo.wait - 15) / 40) * eye(p);
}
// Lo que baja la prudencia de torneo (Brain.caution): por delante de las vidas no hay puesto que perder
export const calm = (match, p, now = Date.now()) => match.reload ? 1 - spare(match, p, now).ease * 0.5 - backup(match, p, now) * 0.3 : 1;

// Compañero esperando para volver: { left, short } (s que le quedan, y los que le faltan para llegar al corte)
export function mateBack(match, p, now = Date.now()) {
    const w = match.reload && p.team && p.teammate && p.teammate.respawn;
    if (!w) return null;
    const left = Math.max(0, w.left / 1000);
    return { left, short: Math.max(0, left + 1 - toCut(match, now)) };
}

// Lo que cambia el valor de una pelea (Brain.fightValue). easy: rival tumbado, casi muerto, ocupado... adv: ventaja que cree tener
export function fight(match, p, e, easy, now, adv = 0) {
    if (!match.reload) return 0;
    const k = eye(p);
    let v = 0;
    // Recién caído, sin escudo y con lo puesto: primero equiparse
    if (p.respawnedAt && now - p.respawnedAt < 25000 && !easy && !sunk(match, p) && p.hp + (p.shield || 0) < 125) v -= 0.18 * k;
    if (!p.team) {
        const s = spare(match, p, now);
        v += s.ease * 0.16;
        if (!easy) v -= s.keep * 0.22;
        // Le faltan vidas y una baja le devuelve una: a por las ganables; las que pintan mal, menos que nunca
        v += lifeWorth(match, p, now) * (easy ? 0.2 : clamp(adv * 1.2, -0.15, 0.12));
        return v;
    }
    const W = mateBack(match, p, now), T = toCut(match, now);
    if (W) {
        const hurry = clamp(W.short / 8);                 // (si no quita segundos, al compañero le echa el corte)
        v += easy ? 0.14 * k + hurry * 0.3 * k : -(0.22 + 0.24 * k) * (1 - hurry * 0.6) * (sunk(match, p) ? 0.4 : 1);
    } else if (!easy && T > 0 && T < 40) v -= 0.2 * k;    // (el que caiga ahora ya no llega a volver)
    v += backup(match, p, now) * 0.12;
    // Su compañero está esperando: si cae este, fuera los dos
    if (e.teammate && e.teammate.respawn && !match.reload.off) v += 0.06 + st(p, 'fightPick') * 0.12;
    return v;
}

// Con el compañero esperando, los cofres le quitan segundos: vale la pena abrirlos aunque vaya equipado
export function wantsChest(match, p, now) {
    const W = mateBack(match, p, now);
    return W && W.left > 3 ? W : null;
}

// Por debajo del corte con el surge en marcha. En Reload no para: el que muere vuelve y sigue sobrando gente,
// y se vuelve con 100 de vida (4 golpes del surge)
const sunk = (match, p) => !!(match.stormSurge && match.stormSurge.status === 'ACTIVE' && p.surgeStatus === 'BELOW');

// Retoca las opciones de Brain.think
export function filter(match, p, b, opts, c, now) {
    const W = mateBack(match, p, now);
    if (sunk(match, p) && !c.inStorm) {
        // Lo que le saca de ahí son balas, mientras le quede vida
        const e = eye(p), can = p.inventory && p.inventory.rifle && p.hp > 40;
        for (const o of opts) {
            if (can && (o.type === 'TAG' || o.type === 'FIGHT' || o.type === 'THIRD')) o.score += 0.3 * e;
            else if (o.type === 'FARM' || o.type === 'LOOT') o.score -= 0.25 * e;
        }
    }
    if (lifeWorth(match, p, now) > 0.2) for (const o of opts) {
        const q = (o.type === 'FIGHT' || o.type === 'THIRD' || o.type === 'CHASE') && o.target, m = q && b.mem.get(q.id);
        if (m && m.hpEst != null && m.hpEst < 90) o.why = `${q.nombre} va tocado: si le elimina recupera una vida`;
    }
    if (!W) return;
    const k = eye(p), hurry = clamp(W.short / 8), mate = p.teammate;
    // Solo y sin prisa por la zona: se encierra los segundos que le quedan (caer él es caer los dos)
    if (!c.inStorm && c.slack > 7000 && c.mats >= 70 && hurry < 0.5 && !(p.surgeStatus === 'BELOW' && c.sgRisk > 0))
        opts.push({ type: 'HOLD', score: 0.5 + 0.35 * k, x: p.x, y: p.y, why: `Aguanta tapado: ${mate.nombre} vuelve en ${Math.ceil(W.left)} s` });
    for (const o of opts) {
        if (o.type === 'LOOT') {
            const far = o.x != null ? hyp(p.x, p.y, o.x, o.y) : 0;
            // (los que caen antes de que vuelva; lo que pase después ya no le quita nada)
            if (far + 2 < W.left) { o.score += (0.3 + hurry * 0.35) * k; o.why = `Cada cofre trae antes a ${mate.nombre}`; }
        }
        else if (o.type === 'DISENGAGE') o.score += 0.16 * k * (1 - hurry * 0.5);
        else if (o.type === 'HEAL') o.score += 0.12 * k;
        else if (o.type === 'HOLD') o.score += 0.1 * k;
        else if (o.type === 'CHASE' || o.type === 'RAID') o.score -= 0.3 * k * (1 - hurry * 0.6);
        else if (o.type === 'TAG' || o.type === 'SURGE_POS') { if (p.surgeStatus !== 'BELOW') o.score -= 0.2 * k; }
    }
}

// Reanimar con gente encima: si puede volver del cielo, no merece jugarse los dos (0..1)
export function reviveOff(match, p) {
    const m = p.teammate;
    if (!match.reload || !m || !Reload.canReturn(match, m)) return 0;
    return clamp((toCut(match) - match.reload.rules.duo.wait - 5) / 15) * eye(p);
}

// ---------- derribado ----------
// Cada tick. Rematarse empieza ya la cuenta atrás; pero si llega el corte antes de volver, eliminado
export function knocked(match, p, now) {
    if (!match || !match.reload || p.isHuman || !Reload.canFinishSelf(match, p)) { if (p._fin) p._fin = null; return; }
    const F = p._fin || (p._fin = { at: now, next: now + 1200 + (1 - st(p, 'gameSense')) * 3500 });
    if (now < F.next) return;
    F.next = now + 700;
    const m = p.teammate, wait = match.reload.rules.duo.wait, T = toCut(match, now);
    if (p.carriedBy != null || m.isReviving && hyp(m.x, m.y, p.x, p.y) < 1.4) return;
    if (T < wait + 1.5) return;                             // (no llegaría: que le levanten)
    const d = hyp(m.x, m.y, p.x, p.y), g = m.brain && m.brain.goal, bleed = Math.max(0, p.knockedHp) / (match.KNOCK_BLEED_RATE || 3);
    // Con un rival encima (y el compañero lejos) no le van a levantar
    let hot = false;
    for (const q of match.alivePlayers) if (q.team !== p.team && up(q) && !q.isFlying && hyp(q.x, q.y, p.x, p.y) < 3.5 && d > 3 && !Cloak.hides(q, p, now)) { hot = true; break; }
    const coming = m.isHuman ? d < 9 : !!g && g.type === 'REVIVE' && d < 12;
    const eta = (m.isFlying ? 99 : d * 1.25) + match.REVIVE_DURATION_MS / 1000, secs = (now - F.at) / 1000;
    // Que le levanten es mejor si es pronto (quedarse solo casi medio minuto es como más cae el otro):
    // se remata cuando no va a llegar, no viene o le van a pillar. Con el corte cerca se decide antes
    const tight = T < wait + 12;
    const patience = m.isHuman ? 9 : tight ? 3.5 : (d < 4 ? 9 : 5) + (1 - st(p, 'composure')) * 2;
    const no = eta > Math.min(bleed, 14) || (!coming && secs > patience) || (hot && !coming && secs > 2.5) || secs > 18;
    if (!no) return;
    p.lastDecision = 'Se remata: vuelve antes que esperando';
    p._fin = null;
    Reload.finishSelf(match, p);
}
