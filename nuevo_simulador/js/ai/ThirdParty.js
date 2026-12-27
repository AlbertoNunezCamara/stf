// ===================== ENTRAR EN PELEAS AJENAS =====================
// Dos se están pegando y él lo sabe. Los que leen bien las peleas no entran corriendo:
//  · esperan cerca y tapados a que uno gaste curas y materiales (le ven tocado, curándose, derribado, o llevan
//    ya un rato), y entonces van
//  · entran por el lado que no miran: por la espalda del que está encarado con el otro
//  · si uno cae, van a por el que queda antes de que se cure
// Los demás entran en cuanto lo oyen, por donde les pille.
//
// Estado: b.tp = { a, b (ids), t0, last, ripe, why, x, y, moveAt }

import * as Builds from '../Builds.js';
import { World } from '../World.js';
import { rangeOf } from './Range.js';

const st = Builds.stat, rnd = Math.random;
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const dbg = (k) => { const D = globalThis.__bfDbg; if (D) D[k] = (D[k] || 0) + 1; };
export const wise = (p) => st(p, 'fightPick') * 0.6 + st(p, 'gameSense') * 0.4;
const byId = (match, id) => match._byId ? match._byId.get(id) : null;
const otherOf = (p, m, now) => m.fighting && m.fighting !== p ? m.fighting.id : m.heardFight && now - m.heardFight.t < 4000 ? m.heardFight.other : null;

// Brain.think, antes de valorar las peleas: qué pelea sigue y si está ya madura
export function watch(match, p, b, now) {
    let T = b.tp;
    let best = null, bd = 15;
    for (const m of b.mem.values()) {
        if (!m.ref.alive || (p.team != null && m.ref.team === p.team) || m.by === 'intuición') continue;
        const o = otherOf(p, m, now);
        if (o == null || o === p.id) continue;
        const d = hyp(p.x, p.y, m.x, m.y);
        if (d < bd) { bd = d; best = { m, o }; }
    }
    if (best) {
        const i = best.m.ref.id;
        if (!T || !((T.a === i && T.b === best.o) || (T.b === i && T.a === best.o))) {
            if (!T || now - T.last > 3000) { T = b.tp = { a: i, b: best.o, t0: now, last: now, ripe: false, why: '', x: null, y: 0, moveAt: 0, wait: 9000 + wise(p) * 7000 * (0.6 + rnd() * 0.8) }; dbg('TERCEAR sabe de una pelea'); }
        } else T.last = now;
    }
    if (!T) return;
    const A = byId(match, T.a), B = byId(match, T.b);
    const upA = A && A.alive && !A.isKnocked, upB = B && B.alive && !B.isKnocked;
    if ((!upA && !upB) || now - T.last > (T.ripe ? 9000 : 6000)) { b.tp = null; return; }
    if (T.ripe) return;
    const low = [A, B].find(e => { const m = e && b.mem.get(e.id); return m && now - (m.seenT || 0) < 4000 && ((m.hpEst || 200) < 110 || m.ref.isHealing); });
    if (!upA || !upB) { T.ripe = true; T.why = 'uno ha caído'; T.last = now; }
    else if (low) { T.ripe = true; T.why = low.isHealing ? 'uno se está curando' : 'uno está tocado'; }
    else if (now - T.t0 > T.wait) { T.ripe = true; T.why = 'llevan un rato gastando'; }
    if (T.ripe) dbg('TERCEAR madura: ' + T.why);
}
const inIt = (T, e) => T && (T.a === e.id || T.b === e.id);

// fightValue: cuánto suma (o resta) que esté en una pelea ajena
export function worth(p, b, e, d) {
    const T = b.tp;
    if (!inIt(T, e) || e.isKnocked) return 0;
    const w = wise(p);
    if (T.ripe) return 0.06 + w * 0.22;
    return d > 2.8 ? -(w > 0.3 ? 0.15 + w * 0.6 : 0) : 0;
}

// A por quién de los dos: el que da la espalda desde donde está
function prey(match, p, b, T) {
    const l = [byId(match, T.a), byId(match, T.b)].filter(e => e && e.alive && !e.isKnocked && b.mem.has(e.id) && (p.team == null || e.team !== p.team));
    if (l.length < 2) return { e: l[0] || null, o: null };
    const [A, B] = l.map(e => b.mem.get(e.id));
    return hyp(p.x, p.y, A.x, A.y) < hyp(p.x, p.y, B.x, B.y) ? { e: l[0], o: l[1] } : { e: l[1], o: l[0] };
}

// Esperar cerca, tapado y a la espalda del que tiene más a mano
export function goals(match, p, b, c, add, now) {
    const T = b.tp;
    if (!T || T.ripe || !World.ready || c.inStorm || c.rotUrgency > 0.45 || c.hpT < 110 || wise(p) < 0.3) return;
    if (!p.inventory || !(p.inventory.rifle || p.inventory.shotgun) || now - (p.lastThreatTime || 0) < 3000) return;
    if (p.teammate && p.teammate.alive && p.teammate.isKnocked) return;
    const { e, o } = prey(match, p, b, T);
    if (!e) return;
    const m = b.mem.get(e.id), d = hyp(p.x, p.y, m.x, m.y), s = match.storm;
    if (d < 2.5 || d > 14) return;
    const dq = T.x == null ? 0 : hyp(T.x, T.y, m.x, m.y);
    if (T.x == null || (now - T.moveAt > 3500 && (dq < 3.2 || dq > 8 || World.hasLineOfSight(T.x, T.y, m.x, m.y)))) {   // (se han movido o ahí ya no está tapado)
        T.moveAt = now;
        const om = o && b.mem.get(o.id);
        let a = Math.atan2(p.y - m.y, p.x - m.x);
        if (om) {   // hacia su espalda (sin dar toda la vuelta de golpe)
            const back = Math.atan2(m.y - om.y, m.x - om.x), k = wrap(back - a);
            a += Math.max(-1, Math.min(1, k));
        }
        const D = Math.max(4.2, Math.min(6.5, d)), x = m.x + Math.cos(a) * D, y = m.y + Math.sin(a) * D;
        const ok = (qx, qy) => hyp(qx, qy, s.x, s.y) < s.radius - 0.8 && World.isWalkable(qx, qy) && !World.isIndoor(qx, qy);
        const cv = World.findCover(x, y, m.x, m.y, 2, ok), w = cv || World.nearestWalkable(x, y, 2);
        if (!w || !ok(w.x, w.y)) return;
        T.x = w.x; T.y = w.y;
    }
    add('STALK', 0.45 + wise(p) * 0.45 + st(p, 'aggression') * 0.15 - c.rotUrgency * 0.5 + (b.goal && b.goal.type === 'STALK' ? 0.25 : 0), {
        x: T.x, y: T.y, watch: e.id, why: `${e.nombre} está peleando: espera cerca a que se gasten para entrar`
    });
}

export function move(match, p, b, g, now, selfDefense) {
    const T = b.tp;
    if (!T || T.x == null || T.ripe) { g.done = true; b.nextThink = Math.min(b.nextThink || 0, now + 60); return null; }
    selfDefense();
    if (hyp(p.x, p.y, T.x, T.y) > 0.4) return { x: T.x, y: T.y };
    if (!T.at) { T.at = now; dbg('TERCEAR espera en su sitio'); }
    p.crouch = true; b.crouchHold = now + 300;
    const m = b.mem.get(g.watch);
    if (m && (!p._lookAt || now >= p._lookAt.until)) p._lookAt = { x: m.x, y: m.y, until: now + 200, gl: true };
    return null;
}

// fightMove: entra por la espalda del que está encarado con otro. null = como siempre
export function entry(match, p, b, g, e, now, unaware) {
    const T = b.tp;
    if (!inIt(T, e) || !unaware || wise(p) < 0.3 || now - (p.lastThreatTime || 0) < 2500) return null;
    const o = byId(match, T.a === e.id ? T.b : T.a), om = o && o.alive && b.mem.get(o.id), m = b.mem.get(e.id);
    if (!om || !m) return null;
    const d = hyp(p.x, p.y, m.x, m.y);
    if (d > 9 || d < 0.8) return null;
    const a = Math.atan2(p.y - m.y, p.x - m.x), back = Math.atan2(m.y - om.y, m.x - om.x), k = wrap(back - a);
    if (!T.side) { T.side = true; dbg('TERCEAR entra por ' + (Math.abs(k) < 1.1 ? 'detras' : 'donde le miran: rodea')); }
    const sg = !!p.inventory.shotgun, near = sg ? 1.1 : Math.min(3.5, rangeOf('RIFLE') * 0.4);
    if (Math.abs(k) < 1.1 && d <= near + 0.5) return null;       // (ya está: dispara)
    if (!T.from) T.from = now;
    if (now - T.from > 9000) return null;                        // (no se pasa la vida rodeando)
    const na = a + Math.max(-0.7, Math.min(0.7, k)), D = Math.abs(k) < 1.1 ? near : Math.max(2.6, Math.min(4.5, d));
    const x = m.x + Math.cos(na) * D, y = m.y + Math.sin(na) * D;
    if (!World.isWalkable(x, y) || hyp(x, y, match.storm.x, match.storm.y) > match.storm.radius - 0.5) return null;
    return { x, y };
}
