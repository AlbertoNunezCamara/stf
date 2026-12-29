// =============================================================================
// Mist.js — la Bruma de bolsillo en manos de un bot (reglas del objeto: Cloak.js)
// -----------------------------------------------------------------------------
// Diez segundos sin que nadie le pueda apuntar. Vale para lo que se hace vendido, no para pelear a tiros:
//  · CRUZAR: rotar con gente que le ve de camino, sobre todo en las zonas finales (y sin gastar en taparse).
//  · HUIR de una pelea perdida, y CURARSE cuando no tiene con qué taparse.
//  · LEVANTAR al compañero o usar la furgoneta con rivales cerca.
//  · ENTRAR por sorpresa: hasta la distancia de la escopeta sin disparar, por la espalda.
//  · Quitar el HIGH: subir sin que el de arriba se entere.
// Invisible no se dispara (ni a paredes: se acaba), no hace falta construir y se anda sin correr al lado de nadie
// (los pasos se oyen). El primer tiro se guarda para cuando valga.
//
// Al que pierde a alguien de vista: el bueno se tapa y escucha; el flojo sigue corriendo a donde le vio.
//
// Todo según sus stats (wit): los flojos se olvidan de que la llevan, la gastan sin motivo o se descubren disparando.
// Solo cuenta con los rivales que recuerda o ha oído (b.mem). Estado (se guarda con la partida): b.mist = { mode, id, t },
// b.mistCd, y en cada recuerdo m.goneT (cuándo desapareció delante de él).
// =============================================================================
import * as Builds from '../Builds.js';
import * as Cloak from '../Cloak.js';
import * as Phase from './Phase.js';
import * as Thrift from './Thrift.js';
import * as Pulse from './Pulse.js';
import * as LowHp from './LowHp.js';
import { World } from '../World.js';

const rnd = Math.random;
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const st = (p, k) => Builds.stat(p, k);
const life = (p) => (p.hp || 0) + (p.shield || 0) + (p.extraShield || 0);
const dbg = (k) => { const D = globalThis.__bfDbg; if (D) D[k] = (D[k] || 0) + 1; };
// Lo bien que la usa (0: ni se acuerda · 1: perfecto)
export const wit = (p) => clamp((st(p, 'gameSense') * 0.35 + st(p, 'positioning') * 0.2 + st(p, 'resources') * 0.2 + st(p, 'composure') * 0.25 - 0.35) / 0.5);

// ms que le quedan de invisible (0: no lo está)
export const left = (p, now) => p.cloakAt ? Cloak.left(p, now) : 0;
// ¿No puede ver a e porque va invisible?
export const lost = (p, e, now) => !!(e && e.cloakAt) && Cloak.hides(e, p, now);
// Va invisible y a lo suyo (cruzando, huyendo, curándose...): sin pararse, sin taparse y sin esperar a nadie
export const passing = (p, now) => !!(p.cloakAt && !p.isHuman && p.brain && p.brain.mist && p.brain.mist.mode !== 'entrar' && Cloak.left(p, now) > 0);

const REACH = 1.3;                                                  // (a esto, con la escopeta, ya no se escapa)
// ¿Le hace falta hacer daño? Invisible no se da balas, y el surge no perdona al que se esconde
const owes = (p) => p.surgeStatus === 'BELOW' || !!(p.brain && p.brain.ctx && p.brain.ctx.surge > 0.35);
const FIGHTS = new Set(['FIGHT', 'THIRD', 'CHASE']);

// Los que le pueden ver o están cerca: { n: cuánto pesan, near: el más cercano, nd }
function eyes(p, b, now, reach) {
    let n = 0, near = null, nd = Infinity;
    for (const m of b.mem.values()) {
        const e = m.ref;
        if (!e || !e.alive || e.isKnocked || m.by === 'intuición' || now - m.t > 4500 || (p.team != null && e.team === p.team)) continue;
        const d = hyp(m.x, m.y, p.x, p.y);
        if (d > reach) continue;
        const busy = m.fighting && m.fighting !== p;
        n += (now - (m.seenT || 0) < 1500 ? 1 : 0.5) * (d < 6 ? 1 : 0.6) * (busy ? 0.5 : 1);
        if (d < nd) { nd = d; near = m; }
    }
    return { n, near, nd };
}

// ¿Y para qué? { mode, why, id } o null
function reason(match, p, b, c, now, count) {
    const g = b.goal, stg = Phase.stage(match), w = wit(p), hp = life(p), agr = st(p, 'aggression');
    const E = eyes(p, b, now, 9), heat = Thrift.heat(match, p, now), mate = p.teammate;
    // (se decide una vez cada rato, no en cada vistazo)
    const yes = (k, prob, ms = 4000) => Pulse.held(p, 'mist' + k, clamp(prob), ms, now);
    // Donde más vale es en las zonas finales: antes, el que gestiona bien solo gasta la que le sobra; y para la última, una
    const keep = stg < 4 ? 4 : stg < 5 ? 3 : stg < 6 ? 1 : 0, thrifty = count <= keep ? (0.12 + st(p, 'resources') * 0.4) * (stg < 4 ? 1.1 : stg < 5 ? 0.8 : 0.4) : 0;

    if (g.type === 'REVIVE' && mate && mate.isKnocked && mate.carriedBy == null)
        return hyp(p.x, p.y, mate.x, mate.y) < 0.7 && E.n >= 0.5 && yes('rev', 0.15 + w * 0.9) ? { mode: 'levantar', why: `levantar a ${mate.nombre} sin que le vean` } : null;
    if (g.type === 'REBOOT' && b.van && mate && mate.cardTaken)
        return hyp(p.x, p.y, b.van.x, b.van.y) < 0.9 && E.n >= 0.3 && yes('van', 0.15 + w * 0.85) ? { mode: 'levantar', why: 'usar la furgoneta sin que le vean' } : null;
    if (g.type === 'HEAL') {
        if (p.isHealing || hp > 135 || E.n < 0.5 || E.nd > 8 || (World.ready && Builds.enclosure(match, p).walls >= 3)) return null;
        // (con materiales de sobra y nadie apuntándole, una caja sale más barata)
        if (heat < 0.4 && (p.totalMaterials || 0) > (p._matReserve || 0) + 80) return null;
        return yes('heal', 0.1 + w * 0.85 - thrifty) ? { mode: 'curarse', why: 'curarse sin que le encuentren' } : null;
    }
    if (g.type === 'DISENGAGE') {
        const m = g.target && b.mem.get(g.target.id);
        if (!m || now - m.t > 3000 || E.nd > 7 || hp > 150 || heat < 0.4) return null;
        return yes('flee', 0.2 + w * 0.75 + LowHp.care(p) * 0.3 - thrifty * (hp > 90 ? 1 : 0)) ? { mode: 'huir', why: `perder de vista a ${g.target.nombre}` } : null;
    }
    if (g.type === 'HIGH') {
        const h = b.high, e = h && h.on && (h.role === 'fight' || h.role === 'retake') && h.foe != null && match._byId ? match._byId.get(h.foe) : null, m = e && b.mem.get(e.id);
        if (!m || p._ninety || hyp(m.x, m.y, p.x, p.y) > 4.5 || now - m.t > 4000) return null;
        return yes('high', w * 0.85 - thrifty) ? { mode: 'subir', id: e.id, why: `quitarle el high a ${e.nombre} sin que le vea subir` } : null;
    }
    if (FIGHTS.has(g.type) && g.target) {
        // Entrar: con escopeta y vida, sin estar ya a tiros. Diez segundos dan para unos 50 m
        const e = g.target, m = b.mem.get(e.id), d = m ? hyp(m.x, m.y, p.x, p.y) : 99;
        if (!m || !p.inventory.shotgun || hp < 110 || d < 1.8 || d > 6.5 || now - m.t > 2500 || p._ninety || p._bf) return null;
        if (now - (p.lastThreatTime || 0) < 2000 || now - (p.lastShotTime || 0) < 1200) return null;
        // (a uno que está al descubierto y a su altura: metido en su caja no hay sorpresa que valga)
        const S = match.sightBetween(p, e, now);
        if (!S.visible || S.piece || Math.abs((e.z || 0) - (p.z || 0)) > 3) return null;
        const others = E.n - 1;
        return yes('in', (w * 0.55 + agr * 0.4) * (others > 1.5 ? 0.6 : 1) - thrifty, 6000) ? { mode: 'entrar', id: e.id, why: `echarse encima de ${e.nombre} por sorpresa` } : null;
    }
    if (owes(p) && !p.inStorm) return null;
    const to = g.type === 'STORM' ? match.storm : g.type === 'ROTATE' || (g.type === 'PAIR' && p._pairGo) ? c.rot : null;
    if (to) {
        const d = hyp(p.x, p.y, to.x, to.y);
        if (d < (stg >= 5 ? 1.1 : 1.8) || E.n < 0.5 || p._ninety) return null;
        // (el compañero no va tapado: los dos a la vez, o sirve de poco)
        const pair = mate && mate.alive && !mate.isKnocked && hyp(p.x, p.y, mate.x, mate.y) < 4 ? (left(mate, now) > 4000 ? 0.25 : Cloak.slotOf(mate) ? 0 : -0.15) : 0;
        const v = Math.min(0.55, E.n * 0.2) + heat * 0.3 + clamp(((p._matReserve || 150) - (p.totalMaterials || 0)) / 200) * 0.2
            + (stg >= 4 ? 0.12 : 0) + (Phase.isMoving(match) ? 0.08 : 0) + clamp((d - 2) / 5) * 0.15 + (p.inStorm ? 0.1 : 0) + pair;
        if (v < 0.6 - (stg >= 5 ? 0.12 : 0) + thrifty) return null;
        return yes('go', 0.05 + w * 1.0, 5000) ? { mode: 'cruzar', why: 'cruzar sin que le tiren' } : null;
    }
    return null;
}

// Brain.think, con el plan ya elegido: ¿la usa ahora? true si la acaba de usar
export function think(match, p, b, now) {
    if (now < (b.mistCd || 0) || !b.goal || !b.ctx || p.isReviving || p.isRebooting || !Cloak.canUse(p, now)) return false;
    b.mistCd = now + 250;
    const s = Cloak.slotOf(p), count = p.inventory[s].count;
    let R = reason(match, p, b, b.ctx, now, count);
    // (el que no sabe para qué es, a veces la gasta porque sí)
    if (!R && rnd() < (0.5 - wit(p)) * 0.012) R = { mode: 'porque sí', why: 'probar' };
    if (!R || !Cloak.use(p, now)) return false;
    b.mist = { mode: R.mode, id: R.id ?? null, t: now };
    b.mistCd = now + 1500;
    dbg('BRUMA ' + R.mode);
    b.history.unshift({ t: now, text: 'Bruma de bolsillo: ' + R.why });
    if (b.history.length > 6) b.history.length = 6;
    // Ya no hay a quién esconderse: suelta la caja y sigue
    b.fire = null; p._ht = null;
    if (R.mode === 'cruzar' || R.mode === 'huir' || R.mode === 'entrar') { p.isBoxed = false; p.boxTimer = 0; b.coverUntil = 0; b.dRoute = null; }
    return true;
}

// Brain.think, antes de elegir: qué le apetece yendo invisible, y qué hacer con uno que ha desaparecido
export function filter(match, p, b, opts, now) {
    const L = left(p, now), w = wit(p), M = b.mist, mode = M && M.mode;
    // Ya se la ha gastado en ir a por ese: no se pone a otra cosa a mitad de camino (salvo que el otro se encierre)
    if (L > 0 && mode === 'entrar' && match._byId) {
        const e = match._byId.get(M.id), m = e && b.mem.get(e.id);
        if (m && e.alive && now - m.t < 3000 && !p.inStorm && hyp(m.x, m.y, p.x, p.y) < 7 && !(e.isBoxed && Builds.enclosure(match, e).walls >= 3)) {
            let f = opts.find(o => FIGHTS.has(o.type) && o.target === e);
            if (!f) opts.push(f = { type: 'FIGHT', score: 0, target: e, x: m.x, y: m.y, why: `Invisible, a por ${e.nombre}` });
            for (const o of opts) if (o !== f && o.type !== 'STORM' && o.type !== 'REVIVE') f.score = Math.max(f.score, o.score + 0.1 + w * 0.4 - 0.35);
        }
    }
    for (const o of opts) {
        const e = o.target;
        if (FIGHTS.has(o.type) || o.type === 'TAG') {
            if (L > 0 && !owes(p)) o.score += mode === 'entrar' && e && e.id === b.mist.id ? 0.35 : mode === 'porque sí' ? 0 : -0.45 * w;
            if (lost(p, e, now)) o.score -= 0.15 + w * 0.6;          // (perseguir a quien no ve es ir a que le revienten)
        } else if (L > 0 && ((mode === 'cruzar' && o.type === 'ROTATE') || (mode === 'huir' && o.type === 'DISENGAGE') || (mode === 'curarse' && o.type === 'HEAL') || (mode === 'subir' && o.type === 'HIGH'))) o.score += 0.2;
    }
}

// Brain.act: a quién NO dispara. Ni a uno que no puede ver, ni estando invisible si no va a sacar nada
export function hold(match, p, b, now) {
    const e = p.shootTarget;
    if (e && lost(p, e, now)) { p.shootTarget = null; p.shootMode = null; return; }
    if (!p.cloakAt || p.isHuman) return;
    const L = Cloak.left(p, now), M = b.mist;
    if (!L || !M || owes(p) || !Pulse.held(p, 'mistKeep', 0.2 + wit(p) * 0.95, 11000, now)) return;
    p._cut = null; p._deny = null;
    if (!e) return;
    const d = hyp(p.x, p.y, e.x, e.y), open = match.sightBetween(p, e, now), clear = open.visible && !open.piece;
    let go = LowHp.finishable(p, e) && clear && d < 3;                 // (a uno que cae de un tiro, siempre)
    if (M.mode === 'entrar') go = go || (clear && d < REACH) || (L < 500 && d < 3.5) || (d < 0.7 && !clear);
    else if (M.mode === 'subir') go = go || (clear && d < REACH && Math.abs((e.z || 0) - (p.z || 0)) < 2.5);
    if (!go) { p.shootTarget = null; p.shootMode = null; }
}

// Brain.act (pelea): invisible, hasta tenerle a tiro de escopeta y mejor por la espalda. { x, y } o null
export function sneak(match, p, b, g, now) {
    const M = b.mist, e = g.target;
    if (!M || M.mode !== 'entrar' || !e || e.id !== M.id || !left(p, now) || p.shootTarget) return null;
    const m = b.mem.get(e.id);
    if (!m || now - m.t > 3000) return null;
    const d = hyp(p.x, p.y, m.x, m.y) || 0.01;
    if (d < 0.6) return null;
    if (d < REACH && now - (m.seenT || 0) < 900) { const S = match.sightBetween(p, e, now); if (S.visible && !S.piece) return null; }   // (ya le tiene: a disparar)
    const face = typeof e.yaw === 'number' ? e.yaw : typeof e.lookYaw === 'number' ? Math.atan2(-Math.cos(e.lookYaw), -Math.sin(e.lookYaw)) : null;
    if (face == null || now - (m.seenT || 0) > 900 || d > 3.5 || wit(p) < 0.4) return { x: m.x + (p.x - m.x) / d * 0.5, y: m.y + (p.y - m.y) / d * 0.5 };
    // (por el lado por el que ya viene, abriéndose un poco para acabar detrás)
    const a = Math.atan2(p.y - m.y, p.x - m.x), off = Math.atan2(Math.sin(face + Math.PI - a), Math.cos(face + Math.PI - a));
    const t = a + clamp(off, -0.9, 0.9), r = Math.max(0.6, d - 0.7);
    const x = m.x + Math.cos(t) * r, y = m.y + Math.sin(t) * r;
    return !World.ready || World.isWalkable(x, y) ? { x, y } : { x: m.x, y: m.y };
}

// Los pasos se siguen oyendo, y agachado no (Brain.moveStyle): 0 como quiera, 1 sin correr, 2 agachado
export function quiet(p, b, now) {
    const L = left(p, now);
    if (!L || p.inStorm || wit(p) < 0.35) return 0;
    const E = eyes(p, b, now, 4.2);
    if (!E.near) return 0;
    const M = b.mist, low = wit(p) > 0.5 && !p.surgeStatus?.startsWith?.('BELOW');
    // (entrando, solo lo último y si le da tiempo: agachado se va a la mitad)
    if (M && M.mode === 'entrar') return E.nd > 2.6 || E.nd < 0.8 ? 0 : low && E.nd < 1.8 && L > 2500 ? 2 : 1;
    return E.nd > 3.5 ? 0 : low && E.nd < 1.6 ? 2 : 1;
}

// Brain.act (pelea) contra uno que se ha hecho invisible: a donde le vio u oyó por última vez, y si no está, se acabó.
// El que sabe ni va (se cubre: vanish)
export function hunt(p, b, g, m, now) {
    p._bf = null; g.siege = null;
    if (p.isBoxed && now < (b.coverUntil || 0)) return null;
    if (now - m.t > 2500 + (1 - wit(p)) * 2500 || hyp(p.x, p.y, m.x, m.y) < 0.4 || (wit(p) > 0.6 && now - m.t > 700)) { g.done = true; return null; }
    return { x: m.x, y: m.y };
}

// Brain.perceive: tenía a e delante y ha dejado de verle de golpe
export function vanish(match, p, b, m, now) {
    if (now - (m.seenT || 0) > 1200 || (m.goneT || 0) >= m.ref.cloakAt) return;
    m.goneT = now;
    const w = wit(p), d = hyp(m.x, m.y, p.x, p.y);
    b.nextThink = Math.min(b.nextThink || now, now + 150 + (1 - st(p, 'reflexes')) * 350);
    const duel = m.fighting === p || (p.lastThreat === m.ref && now - (p.lastThreatTime || 0) < 4000);
    if (d > (duel ? 6 : 2.5) || p.isHealing || p.inStorm || rnd() > 0.1 + w * 0.85) return;
    b.history.unshift({ t: now, text: `${m.ref.nombre} se ha hecho invisible: se cubre y escucha` });
    if (b.history.length > 6) b.history.length = 6;
    dbg('BRUMA le pierde y se cubre');
    // (si iba tocado, lo normal es que huya: no hace falta encerrarse; si venía entero, viene a por él)
    if (LowHp.guess(p, m.ref) < 80 && life(p) > 100) return;
    const g = b.goal;
    if (g && g.type === 'ROTATE' && Phase.isMoving(match)) return;
    if ((p.totalMaterials || 0) >= 40 && !p.isBoxed) { p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 3500); b.coverUntil = Math.max(b.coverUntil || 0, now + 2500 + w * 2000); }
}
