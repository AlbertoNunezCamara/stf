// ===================== EMBOSCADAS EN ROTACIÓN =====================
// Ya está dentro de la próxima zona, va bien de vida y le sobra tiempo: en vez de esperar donde sea, se
// adelanta a los que sabe que tienen que entrar y les espera tapado al lado de por donde van a pasar.
//  · Dónde: el punto por el que entrará en la zona quien viene de fuera (en línea recta desde donde le vio u
//    oyó), detrás de lo que más tape desde su lado; si no hay nada, se encierra con sus paredes.
//  · No dispara en cuanto le ve: le deja acercarse (con escopeta, hasta tenerle encima) y sale cuando le tiene
//    de lado, cuando el otro se da cuenta o cuando empieza a alejarse.
//  · Si no llega nadie, no se queda ahí para siempre.
// Solo usa lo que sabe (memoria de vistas y ruidos) y la zona que ya se ve en el mapa.
//
// Estado: b.amb = { id, x, y, qx, qy (por donde pasa), box, eta, until, near, yes }, b.ambCd

import * as Builds from '../Builds.js';
import { World } from '../World.js';
import * as Phase from './Phase.js';
import * as Duo from './Duo.js';
import * as LowHp from './LowHp.js';

const st = Builds.stat, rnd = Math.random;
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const dbg = (k) => { const D = globalThis.__bfDbg; if (D) D[k] = (D[k] || 0) + 1; };
const armed = (p) => !!(p.inventory && (p.inventory.rifle || p.inventory.shotgun));

const wit = (p) => st(p, 'gameSense') * 0.45 + st(p, 'positioning') * 0.3 + st(p, 'fightPick') * 0.25;

function pick(match, p, b, now) {
    const s = match.storm, R = s.targetRadius;
    let best = null;
    for (const m of b.mem.values()) {
        const e = m.ref;
        if (!e.alive || e.isKnocked || (p.team != null && e.team === p.team) || now - m.t > 25000) continue;
        const dT = hyp(m.x, m.y, s.targetX, s.targetY);
        if (dT < R + 1 || dT > R + 28) continue;                      // (fuera de la próxima zona, sin estar en la otra punta)
        const ux = (m.x - s.targetX) / dT, uy = (m.y - s.targetY) / dT;
        const qx = s.targetX + ux * Math.max(0, R - 1), qy = s.targetY + uy * Math.max(0, R - 1);
        const mine = hyp(p.x, p.y, qx, qy), eta = Math.max(0, hyp(m.x, m.y, qx, qy) - (now - m.t) / 1000 * 0.4) * 1000;
        if (mine > 7 || mine * 1000 > eta - 2500 || eta > 40000) continue;
        const sc = mine + eta / 6000 + (m.by === 'intuición' ? 4 : 0);
        if (!best || sc < best.sc) best = { sc, m, qx, qy, eta };
    }
    if (!best) return null;
    const { m, qx, qy } = best, inside = (x, y) => hyp(x, y, s.targetX, s.targetY) < R - 0.4 && World.isWalkable(x, y) && !World.isIndoor(x, y);
    const c = World.findCover(qx, qy, m.x, m.y, 2.4, inside);
    let x, y, box = false;
    if (c && hyp(c.x, c.y, qx, qy) > 0.4) { x = c.x; y = c.y; }
    else {
        if ((p.totalMaterials || 0) < 120) return null;
        // Sin nada que tape: a un lado del camino, encerrado
        const d = hyp(m.x, m.y, qx, qy) || 1, k = (rnd() < 0.5 ? 1 : -1) * 1.3;
        const w = World.nearestWalkable(qx - (m.y - qy) / d * k, qy + (m.x - qx) / d * k, 2);
        if (!w || !inside(w.x, w.y)) return null;
        x = w.x; y = w.y; box = true;
    }
    return { id: m.ref.id, x, y, qx, qy, box, eta: now + best.eta, until: now + best.eta + 12000, near: Infinity };
}

// Brain.think
export function goals(match, p, b, c, add, now) {
    const stage = Phase.stage(match);
    if (!World.ready || stage < 1 || stage > 4 || Phase.isMoving(match) || c.inStorm || now < (b.ambCd || 0)) { if (b.goal && b.goal.type !== 'AMBUSH') b.amb = null; return; }
    const s = match.storm;
    const inNext = hyp(p.x, p.y, s.targetX, s.targetY) < s.targetRadius + 2;
    if (!inNext || !armed(p) || c.hpT < 130 || c.rotUrgency > 0.35 || LowHp.care(p) > 0.15 || p.isKnocked) { b.amb = null; return; }
    const mate = p.teammate;
    if (mate && mate.alive && (mate.isKnocked || Duo.leaderOf(match, p) !== p)) { b.amb = null; return; }
    let A = b.amb;
    if (A && (now > A.until || !(match._byId && match._byId.get(A.id)?.alive))) { b.amb = A = null; b.ambCd = now + 15000; return; }
    if (!A) {
        if (now < (b.ambTry || 0)) return;
        b.ambTry = now + 2500;
        if (rnd() > 0.25 + wit(p) * 0.75) { b.ambTry = now + 9000; return; }     // (a los demás ni se les ocurre)
        A = b.amb = pick(match, p, b, now);
        if (!A) return;
        dbg('EMBOSCADA plan');
    }
    const e = match._byId.get(A.id), left = Math.max(0, A.eta - now);
    add('AMBUSH', 0.55 + wit(p) * 0.4 + st(p, 'aggression') * 0.12 + (left < 12000 ? 0.12 : 0) - c.rotUrgency * 0.6 + (b.goal && b.goal.type === 'AMBUSH' ? 0.35 : 0), {
        x: A.x, y: A.y, why: `${e.nombre} tiene que entrar a la zona por aquí: le espera tapado`
    });
}

// Con la emboscada montada no va corriendo a por uno al que no ve: ya vendrá
export function filter(b, opts, visible) {
    if (!b.amb || !b.goal || b.goal.type !== 'AMBUSH') return;
    for (const o of opts) if ((o.type === 'CHASE' || o.type === 'FIGHT' || o.type === 'THIRD') && o.target) {
        const m = b.mem.get(o.target.id);
        if (o.type === 'CHASE' || !m || !visible(m)) o.score -= 0.6;
    }
}

// Brain.actInner
export function move(match, p, b, g, now, visibleFoe, unaware, selfDefense) {
    const A = b.amb;
    if (!A) { g.done = true; return null; }
    // El que viene (o cualquier otro que asome antes por ahí)
    let e = null, d = 12;
    for (const m of b.mem.values()) {
        if (!m.ref.alive || m.ref.isKnocked || !visibleFoe(m.ref)) continue;
        const q = hyp(p.x, p.y, m.ref.x, m.ref.y);
        if (q < d) { d = q; e = m.ref; }
    }
    const there = hyp(p.x, p.y, A.x, A.y) < 0.35;
    if (there && !A.at) { A.at = now; dbg('EMBOSCADA en su sitio'); }
    if (e) {
        const sg = !!p.inventory.shotgun, trigger = sg ? 1.7 : 4;
        const m = b.mem.get(e.id), hisYaw = typeof e.yaw === 'number' ? e.yaw : null;
        const side = hisYaw != null && Math.abs(Math.atan2(Math.sin(Math.atan2(p.y - e.y, p.x - e.x) - hisYaw), Math.cos(Math.atan2(p.y - e.y, p.x - e.x) - hisYaw))) > 1.2;
        const leaving = A.nid === e.id && d > A.near + 0.25;
        if (A.nid !== e.id) { A.nid = e.id; A.near = d; } else A.near = Math.min(A.near, d);
        const alert = !unaware(e);
        // (los impacientes no aguantan tanto)
        if (alert || d < trigger || leaving || (side && d < trigger * 1.8) || (d < 5 && rnd() < (1 - st(p, 'composure')) * 0.012)) {
            if (alert && d > 7) { selfDefense(); return there ? null : { x: A.x, y: A.y }; }
            dbg('EMBOSCADA salta ' + (alert ? '(le ha visto)' : leaving ? '(se aleja)' : '(por sorpresa)'));
            b.amb = null; b.ambCd = now + 20000;
            b.goal = { type: 'FIGHT', target: e, x: e.x, y: e.y, since: now, score: 1.2, why: `Emboscada a ${e.nombre}` };
            b.thought = 'Emboscada · ' + e.nombre; b.why = b.goal.why;
            b.nextThink = Math.max(b.nextThink || 0, now + 900);
            b.history.unshift({ t: now, text: `Emboscada: le estaba esperando a ${e.nombre}` });
            if (b.history.length > 6) b.history.length = 6;
            p.isBoxed = false; p.boxTimer = 0;
            p.shootTarget = e; p.shootMode = 'commit';
            if (m) b.firstShot = { e, t: now };
            return null;
        }
        // Le deja venir: ni se mueve ni dispara
        if (there) { p.crouch = true; b.crouchHold = now + 300; if (d < 6) { p._lookAt = { x: e.x, y: e.y, until: now + 150 }; A.until = Math.max(A.until, now + 3000); return null; } }
    }
    if (!there) { selfDefense(); return { x: A.x, y: A.y }; }
    if (A.box && !p.isBoxed) { p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 1500); }
    p.crouch = true; b.crouchHold = now + 300;
    // Vigila el camino
    if (!p._lookAt || now >= p._lookAt.until) p._lookAt = { x: A.qx + (A.qx - A.x) * 0.5, y: A.qy + (A.qy - A.y) * 0.5, until: now + 200, gl: true };
    return null;
}
