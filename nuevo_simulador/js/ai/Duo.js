// IA de dúos: jugar de verdad en pareja (ai/Brain.js llama aquí).
//  · IGL y apoyo: el de más cabeza (game sense + posicionamiento) manda; el otro le sigue a
//    10-20 m. Si el compañero es el jugador humano, el IGL es siempre él.
//  · Pelear juntos: si le dan al compañero, va a ayudarle (dispara al que le da); si el compañero
//    entra en una pelea, entra con él; solo o con el compañero lejos, se lo piensa más.
//  · Cubrir: si el compañero se cura con rivales cerca, se pone a su lado y le levanta una pared
//    hacia el rival; derribado con rivales encima, primero quitárselos (o no regalar la 2ª baja).
//  · Flanqueo: en una pelea larga de los dos contra el mismo, el que tiene menos vida (o el bot,
//    si el compañero es el jugador) rodea y le coge de lado.
//  · Compartir: materiales, munición y curas cuando el otro va justo y están juntos.
//  · Compañero del jugador: le sigue, dispara a quien dispara él, le avisa de rivales y obedece
//    las órdenes rápidas (play/Orders.js): ven conmigo, aguanta aquí, ataca a ese, pásame mats.
import * as Builds from '../Builds.js';
import * as Loot from '../Loot.js';
import { ITEMS } from '../constants_utils.js';
import { rangeOf } from './Range.js';

const hyp = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const rnd = Math.random;
export const up = (q) => !!(q && q.alive && !q.isKnocked && !q.pendingDeath);
const isFoe = (p, e) => e && e !== p && e.alive && !e.pendingDeath && !e.inBus && !e.isFlying && !(p.team != null && e.team === p.team);

// Química del dúo (Carrera: team.chemistry 0-6; 0-2 nuevo, 3-4 normal, 5-6 muy compenetrado).
// Sin dato (torneo normal o modo Jugar): normal. Devuelve 0..1. Con más química van más juntos, se
// cubren y reaniman antes, se pasan mejor el loot y el foco de disparo; con poca, descoordinados
export function chem(p) {
    const c = p && p.teamRef ? p.teamRef.chemistry : null;
    return typeof c === 'number' ? clamp(c / 6) : 0.55;
}

// Utilidades del cerebro (Brain.js las pasa al cargar: así no hay import circular)
let H = null;
export function init(helpers) { H = helpers; }

// ---------- quién manda ----------
export function leaderOf(match, p) {
    const m = p.teammate;
    if (!up(m) || !up(p)) return null;
    if (m.isHuman) return m;
    if (p.isHuman) return p;
    const bd = H.boardOf(match, p);
    if (!bd.leaderId || (bd.leaderId !== p.id && bd.leaderId !== m.id)) {
        const sc = (q) => H.st(q, 'gameSense') * 0.6 + H.st(q, 'positioning') * 0.4;
        bd.leaderId = sc(p) >= sc(m) ? p.id : m.id;
        const L = bd.leaderId === p.id ? p : m;
        H.say(match, L, 'igl', `Llevo yo las rotaciones (IGL)`, Date.now(), 600000);
    }
    return bd.leaderId === p.id ? p : m;
}

// ---------- órdenes del jugador (play/Orders.js) ----------
const ORDER_MS = { come: 25000, hold: 60000, attack: 20000, give: 15000 };
const ACK = { come: '¡Voy contigo!', hold: 'Aguanto aquí', attack: 'Voy a por él', give: 'Te paso materiales', free: 'Vale, juego a mi aire' };
export function order(match, human, type, extra = {}) {
    const mate = human && human.teammate;
    if (!mate || !mate.alive) return null;
    const bd = H.boardOf(match, human);
    const now = Date.now();
    bd.order = type === 'free' ? null : { type, x: extra.x ?? human.x, y: extra.y ?? human.y, target: extra.target || null, t: now, until: now + (ORDER_MS[type] || 20000) };
    const b = mate.brain;
    if (b) { b.nextThink = 0; b.history.unshift({ t: now, text: `Orden de ${human.nombre}: ${ACK[type]}` }); if (b.history.length > 6) b.history.length = 6; }
    return `${mate.nombre}: ${type === 'attack' && extra.target ? `Voy a por ${extra.target.nombre}` : ACK[type]}`;
}
function activeOrder(match, p, now) {
    const bd = H.boardOf(match, p);
    const o = bd && bd.order;
    if (!o) return null;
    if (now > o.until || (o.type === 'attack' && (!o.target || !o.target.alive || o.target.isKnocked))) { bd.order = null; return null; }
    return o;
}

// ¿A quién dispara el jugador? (sus disparos que dan, o el rival que tiene en el punto de mira)
function humanTarget(match, h, now) {
    const N = match.noises || [];
    for (let i = N.length - 1; i >= 0 && i >= N.length - 60; i--) {
        const n = N[i];
        if (now - n.t > 2500) break;
        if (n.id === h.id && n.kind === 'shot' && n.target != null) {
            const e = match.alivePlayers.find(q => q.id === n.target);
            if (e && isFoe(h, e) && !e.isKnocked) return e;
        }
    }
    if (now - (h.lastShotTime || 0) > 1500) return null;
    return aimed(match, h, 0.2);
}
// El rival más cerca del punto de mira del jugador
export function aimed(match, h, maxAng = 0.3) {
    const yaw = typeof h.lookYaw === 'number' ? h.lookYaw : null;
    if (yaw == null) return null;
    const fx = -Math.sin(yaw), fy = -Math.cos(yaw);
    let best = null, bs = Infinity;
    for (const e of match.alivePlayers) {
        if (!isFoe(h, e) || e.isKnocked) continue;
        const d = hyp(h.x, h.y, e.x, e.y);
        if (d > rangeOf('RIFLE') || d < 0.05) continue;
        const ang = Math.acos(clamp(((e.x - h.x) * fx + (e.y - h.y) * fy) / d, -1, 1));
        if (ang > maxAng) continue;
        const s = ang + d * 0.004;
        if (s < bs) { bs = s; best = e; }
    }
    return best;
}

// Cuánto le cuesta ponerse a reanimar (rivales a la vista cerca del derribado): 0 / 0,5 / 1
export function reviveRisk(match, p, b, now) {
    const mate = p.teammate;
    if (!mate) return 0;
    let n = 0;
    for (const m of b.mem.values()) if (H.memVisible(m, now) && up(m.ref) && hyp(m.x, m.y, mate.x, mate.y) < 7) n++;
    return n >= 2 ? 1 : n === 1 ? 0.5 : 0;
}

// Pelea: solo, o con el compañero lejos, se piensa más (salvo kills fáciles); en una final, más
export function fightAdjust(match, p, b, e, easy, pick) {
    if (p.team == null || !p.teammate || e.isKnocked) return 0;
    const mate = p.teammate;
    const closed = b.mind && b.mind.type === 'closed';
    if (!up(mate)) return -(0.06 + H.st(p, 'survival') * 0.1 + (closed ? 0.08 : 0));
    if (easy) return 0;
    if (hyp(mate.x, mate.y, p.x, p.y) >= 9 + chem(p) * 5) return -(0.08 + pick * 0.12) * (closed ? 1.3 : 1);
    return 0;
}

// ---------- opciones del dúo (en think) ----------
// add(type, score, extra) como en Brain.think; c = contexto (hpT, inStorm, rotUrgency…)
export function goals(match, p, b, c, add, now) {
    const mate = p.teammate;
    if (!mate || !up(p) || !up(mate) || mate.inBus || mate.isFlying) {
        // Derribado el compañero: el que le tumbó (o el que está encima) primero
        if (mate && mate.alive && mate.isKnocked && up(p)) {
            const risk = reviveRisk(match, p, b, now);
            if (risk === 0.5 && c.hpT >= 100) {
                let foe = null, fd = 7;
                for (const m of b.mem.values()) if (H.memVisible(m, now) && up(m.ref) && hyp(m.x, m.y, mate.x, mate.y) < fd) { fd = hyp(m.x, m.y, mate.x, mate.y); foe = m.ref; }
                if (foe) add('FIGHT', 0.95, { target: foe, x: foe.x, y: foe.y, why: `Primero quita de encima a ${foe.nombre} y luego levanta a ${mate.nombre}` });
            }
        }
        return;
    }
    const dm = hyp(p.x, p.y, mate.x, mate.y);
    const L = leaderOf(match, p);
    const humanLead = L && L.isHuman && L !== p;
    const closed = b.mind && b.mind.type === 'closed';
    const agr = H.st(p, 'aggression');
    const o = humanLead ? activeOrder(match, p, now) : null;
    const k = chem(p), kk = k - 0.5;   // química: -0,5 (descoordinados) .. +0,5 (compenetrados)

    // Órdenes del jugador
    if (o) {
        if (o.type === 'hold') add('FOLLOW', 1.3, { x: o.x, y: o.y, hold: true, why: `${mate.nombre} le ha dicho que aguante ahí` });
        else if (o.type === 'come' || o.type === 'give') add('FOLLOW', dm > 1.2 ? 1.3 : 0.9, { x: mate.x, y: mate.y, tight: true, why: o.type === 'give' ? `Va a pasarle materiales a ${mate.nombre}` : `${mate.nombre} le ha dicho que vaya con él` });
        else if (o.type === 'attack' && o.target) {
            const m = b.mem.get(o.target.id);
            const seen = m && H.memVisible(m, now);
            add(seen || hyp(p.x, p.y, o.target.x, o.target.y) < 4 ? 'FIGHT' : 'CHASE', 1.3, { target: o.target, x: o.target.x, y: o.target.y, why: `${mate.nombre} le ha marcado a ${o.target.nombre}: a por él` });
        }
    }

    // Seguir al IGL (a 10-20 m; al jugador, más pegado)
    if (L && L !== p) {
        const far = humanLead ? 1.8 : 2.8 - kk * 2.4;   // (con química, más pegados)
        if (dm > far) add('FOLLOW', (humanLead ? 0.65 : 0.3 + kk * 0.2) + Math.min(0.6, (dm - far) / (humanLead ? 5 : 14)) + (closed ? 0.08 : 0), { x: mate.x, y: mate.y, why: humanLead ? `Sigue a su IGL ${mate.nombre}` : `Va con ${mate.nombre}, que lleva las rotaciones` });
    }

    // Le están dando al compañero: a por el que le da
    const att = mate.lastAttacker || mate.lastThreat;
    const attT = Math.max(mate.lastAttackerTime || 0, mate.lastThreatTime || 0);
    if (att && att !== p && isFoe(p, att) && !att.isKnocked && now - attT < 3000) {
        const d = hyp(p.x, p.y, att.x, att.y);
        if (d < 18) {
            const m = b.mem.get(att.id);
            const seen = m && H.memVisible(m, now);
            const low = mate.hp + (mate.shield || 0) < 100;
            add(seen || d < 4 ? 'FIGHT' : 'CHASE', 0.6 + agr * 0.2 + (mate.isHuman ? 0.3 : 0) + (low ? 0.15 : 0) - (c.hpT < 80 ? 0.3 : 0) + kk * 0.35, { target: att, x: att.x, y: att.y, why: `Le están dando a ${mate.nombre}: va a quitarle a ${att.nombre} de encima` });
        }
    }

    // El compañero está peleando: entra con él
    let mt = null;
    if (mate.isHuman) mt = humanTarget(match, mate, now);
    else if (mate.brain && mate.brain.goal && (mate.brain.goal.type === 'FIGHT' || mate.brain.goal.type === 'THIRD')) mt = mate.brain.goal.target;
    // (con poca química, a veces ni se entera de que su compañero se está pegando)
    if (mt && !mate.isHuman && k < 0.5 && (b.mateFightMiss || 0) !== mt.id && rnd() < (0.5 - k) * 0.6) b.mateFightMiss = mt.id;
    if (mt && b.mateFightMiss === mt.id) mt = null;
    if (mt && up(mt) && isFoe(p, mt) && hyp(p.x, p.y, mt.x, mt.y) < 16) {
        const m = b.mem.get(mt.id);
        const seen = m && H.memVisible(m, now);
        add(seen || hyp(p.x, p.y, mt.x, mt.y) < 4 ? 'FIGHT' : 'CHASE', 0.5 + (mate.isHuman ? 0.45 : 0.1) + agr * 0.1 - (c.hpT < 80 ? 0.25 : 0) + kk * 0.3, { target: mt, x: mt.x, y: mt.y, why: mate.isHuman ? `Dispara a quien dispara su IGL (${mt.nombre})` : `${mate.nombre} se pega con ${mt.nombre}: entra con él` });
    }

    // Cubrir al compañero que se cura con rivales cerca
    const healing = mate.isHealing || (mate.brain && mate.brain.goal && mate.brain.goal.type === 'HEAL');
    if (healing && !c.inStorm) {
        let foe = null, fd = 11;
        for (const m of b.mem.values()) if (up(m.ref) && now - m.t < 4000 && hyp(m.x, m.y, mate.x, mate.y) < fd) { fd = hyp(m.x, m.y, mate.x, mate.y); foe = m.ref; }
        if (foe) add('COVER', 0.7 + H.st(p, 'composure') * 0.2 + (mate.isHuman ? 0.15 : 0) - (c.hpT < 70 ? 0.3 : 0) + kk * 0.4, { x: mate.x, y: mate.y, target: foe, why: `Cubre a ${mate.nombre} mientras se cura (${foe.nombre} cerca)` });
    }
}

// Compañero del jugador: no se va por su cuenta (lootear lejos, rotar solo, perseguir a uno lejos)
const FREE = new Set(['STORM', 'REVIVE', 'REBOOT', 'HEAL', 'FOLLOW', 'COVER', 'DISENGAGE']);
export function filter(match, p, b, opts, c, now) {
    const L = leaderOf(match, p);
    if (!L || L === p || !L.isHuman || c.inStorm) return;
    const o = activeOrder(match, p, now);
    for (const op of opts) {
        if (FREE.has(op.type) || op.score >= 1.3) continue;
        if (o && o.type !== 'attack') { op.score -= 0.5; continue; }
        if (op.type === 'ROTATE') { if (c.rotUrgency < 0.8) op.score -= 0.45; continue; }
        if (op.x == null) continue;
        const dH = hyp(op.x, op.y, L.x, L.y);
        if (dH > 5) op.score -= Math.min(0.7, (dH - 5) * 0.07);
    }
}

// ---------- movimiento ----------
// FOLLOW: ir con el IGL (o al punto de "aguanta aquí"); al llegar, quieto (y tapado si hay rivales)
export function followMove(match, p, b, g, now, threat, td) {
    const mate = p.teammate;
    if (g.hold) {
        if (hyp(p.x, p.y, g.x, g.y) > 0.5) return { x: g.x, y: g.y };
        if (threat && td < 8 && (p.totalMaterials || 0) >= 40 && !p.isHealing) { p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 1500); b.coverUntil = now + 1500; }
        return null;
    }
    if (!mate || !mate.alive) { g.done = true; return null; }
    const near = g.tight ? 0.9 : mate.isHuman ? 1.3 : 2;
    const d = hyp(p.x, p.y, mate.x, mate.y);
    if (d <= near) return null;
    // A su lado, no justo detrás (en su línea de tiro): un poco desplazado hacia donde ya está
    const ux = (p.x - mate.x) / (d || 1), uy = (p.y - mate.y) / (d || 1);
    return { x: mate.x + (ux - uy * 0.5) * near * 0.8, y: mate.y + (uy + ux * 0.5) * near * 0.8 };
}

// COVER: a su lado (no encima de la pared que le pone), una pared hacia el rival y dispara si le ve
export function coverMove(match, p, b, g, now, visibleFoe) {
    const mate = p.teammate, foe = g.target;
    if (!mate || !up(mate) || !foe || !foe.alive || !(mate.isHealing || (mate.brain && mate.brain.goal && mate.brain.goal.type === 'HEAL'))) { g.done = true; return null; }
    const d = hyp(mate.x, mate.y, foe.x, foe.y) || 1;
    const ux = (foe.x - mate.x) / d, uy = (foe.y - mate.y) / d;
    const side = (p.x - mate.x) * -uy + (p.y - mate.y) * ux >= 0 ? 1 : -1;
    const spot = { x: mate.x - uy * side * 0.55 + ux * 0.1, y: mate.y + ux * side * 0.55 + uy * 0.1 };
    if (visibleFoe(foe)) { p.shootTarget = foe; p.shootMode = 'tag'; }
    if (hyp(p.x, p.y, spot.x, spot.y) > 0.4) return spot;
    // Pared en la casilla del compañero, del lado del rival
    if (now >= (b.coverWallAt || 0) && (p.totalMaterials || 0) >= 20) {
        b.coverWallAt = now + 900;
        const mz = typeof mate.z === 'number' ? mate.z : 0;
        const B = Builds.gridBase(match, mate.x, mate.y, mz);
        const gx = Builds.tileOf(mate.x), gy = Builds.tileOf(mate.y), lvl = Builds.bodyLvl(mz, B);
        const dir = Math.abs(ux) > Math.abs(uy) ? (ux > 0 ? 1 : 3) : (uy > 0 ? 2 : 0);
        const mat = Builds.pickMat(p, 'box', match.phaseIndex);
        if (mat && !Builds.has(match, 'wall', gx, gy, lvl, dir, B) && Builds.place(match, p, 'wall', gx, gy, lvl, dir, mat, B, now))
            H.say(match, p, 'coverwall', `Te tapo, cúrate`, now, 8000);
    }
    return null;
}

// Flanqueo: los dos contra el mismo y la pelea se alarga → uno rodea (devuelve el punto o null)
export function flank(match, p, b, g, now, visibleFoe) {
    const mate = p.teammate, e = g.target;
    if (!e || !up(mate) || !up(e) || now - (g.since || now) < 3000 - chem(p) * 1500 || p.hp + (p.shield || 0) < 90) return null;
    if (!mate.isHuman && chem(p) < 0.34) return null;   // un dúo que no se entiende no se coordina para rodear
    const mateOn = mate.isHuman ? humanTarget(match, mate, now) === e
        : !!(mate.brain && mate.brain.goal && mate.brain.goal.target === e && (mate.brain.goal.type === 'FIGHT' || mate.brain.goal.type === 'THIRD'));
    if (!mateOn) return null;
    // Rodea el bot (con el jugador), o el que tiene menos vida (el que tiene más entra de frente)
    if (!mate.isHuman && p.hp + (p.shield || 0) >= mate.hp + (mate.shield || 0)) return null;
    const dE = hyp(p.x, p.y, e.x, e.y);
    if (dE < 1.5 || dE > 12) return null;
    const md = hyp(mate.x, mate.y, e.x, e.y) || 1;
    const mx = (mate.x - e.x) / md, my = (mate.y - e.y) / md;
    if (!b.flank || b.flank.e !== e || now > b.flank.until) {
        // Hacia el lado en que ya está
        const cross = mx * (p.y - e.y) - my * (p.x - e.x);
        b.flank = { e, sign: cross >= 0 ? 1 : -1, until: now + 7000 };
        H.say(match, p, 'flank', `Le rodeo por el lado, tú aguanta`, now, 12000);
    }
    const s = b.flank.sign, R = clamp(dE, 3, 5.5);
    const fx = mx * 0.17 - my * s * 0.98, fy = my * 0.17 + mx * s * 0.98;   // ~80° de la línea del compañero
    const pt = { x: e.x + fx * R, y: e.y + fy * R };
    if (hyp(p.x, p.y, pt.x, pt.y) < 0.8) return null;
    if (visibleFoe(e)) { p.shootTarget = e; p.shootMode = 'tag'; }
    return pt;
}

// ---------- cada tick: compartir y avisos ----------
const HEAL_TYPES = new Set(['HEAL_HP', 'HEAL_SHIELD', 'HEAL_BOTH']);
const SLOTS = ['slot3', 'slot4', 'slot5'];
export function tick(match, p, b, now) {
    const mate = p.teammate;
    if (!mate || !up(p) || !up(mate) || p.inBus || p.isFlying || now < (b.shareAt || 0)) return;
    b.shareAt = now + 1500;
    const humanLead = mate.isHuman;
    if (humanLead) callouts(match, p, b, now);
    const d = hyp(p.x, p.y, mate.x, mate.y);
    if (d > 1.6 || (p.lastThreat && now - (p.lastThreatTime || 0) < 3000)) return;
    const bd = H.boardOf(match, p);
    const give = humanLead && bd.order && bd.order.type === 'give';
    const said = [];
    // Materiales
    if (p.materials && mate.materials) {
        const his = mate.totalMaterials || 0, mine = p.totalMaterials || 0;
        const k = chem(p);
        if (give || (his < 100 + k * 120 && mine > 450 - k * 200)) {
            let n = 0;
            for (const t of ['wood', 'stone', 'metal']) {
                const k = Math.floor(((p.materials[t] || 0) - (mate.materials[t] || 0)) / 2);
                const cap = (mate.maxMaterials || 999) - (mate.materials[t] || 0);
                const g = Math.max(0, Math.min(k, cap));
                if (g >= 10) { p.materials[t] -= g; mate.materials[t] = (mate.materials[t] || 0) + g; n += g; }
            }
            if (n) said.push(`${n} de materiales`);
            if (give) bd.order = null;
        }
    }
    // Munición
    const A = Loot.ammoOf(p), M = Loot.ammoOf(mate);
    for (const t of ['RIFLE', 'SHOTGUN']) {
        if ((M[t] || 0) < 10 + chem(p) * 15 && (A[t] || 0) > 80 - chem(p) * 40) { const g = Math.floor((A[t] - (M[t] || 0)) / 2); A[t] -= g; M[t] = (M[t] || 0) + g; said.push(`${g} balas de ${t === 'RIFLE' ? 'fusil' : 'escopeta'}`); }
    }
    // Curas: si él no tiene ninguna, va tocado y yo tengo un montón
    const heals = (q) => SLOTS.filter(s => q.inventory && q.inventory[s] && q.inventory[s].count > 0 && ITEMS[q.inventory[s].key] && HEAL_TYPES.has(ITEMS[q.inventory[s].key].type));
    if (mate.inventory && !heals(mate).length && mate.hp + (mate.shield || 0) < 110 + chem(p) * 70) {
        const s = heals(p).find(s => p.inventory[s].count >= 2);
        const free = SLOTS.find(s2 => !mate.inventory[s2]);
        if (s && free) {
            const it = p.inventory[s], g = Math.floor(it.count / 2);
            it.count -= g;
            mate.inventory[free] = { ...it, count: g };
            said.push(`${g} ${(ITEMS[it.key].name || it.key).toLowerCase()}`);
        }
    }
    if (said.length) H.say(match, p, 'share', `Te paso ${said.join(', ')}`, now, 4000);
}

// Avisos al jugador: rivales que ve él (dirección y distancia desde el jugador)
const compass = (dx, dy) => ['este', 'sureste', 'sur', 'suroeste', 'oeste', 'noroeste', 'norte', 'noreste'][((Math.round(Math.atan2(dy, dx) * 180 / Math.PI / 45) % 8) + 8) % 8];
function callouts(match, p, b, now) {
    const h = p.teammate;
    let best = null, bd = 22;
    for (const m of b.mem.values()) {
        if (!H.memVisible(m, now) || !up(m.ref)) continue;
        if (now - (m.called || 0) < 20000) continue;
        const d = hyp(h.x, h.y, m.x, m.y);
        if (d < bd) { bd = d; best = m; }
    }
    if (!best) return;
    best.called = now;
    const hp = best.hpEst != null ? best.hpEst : 200;
    H.say(match, p, 'call' + best.ref.id, `${best.ref.nombre} al ${compass(best.x - h.x, best.y - h.y)}, ${Math.round(bd * 8)} m${hp < 100 ? ` (va tocado: ${Math.round(hp)})` : ''}`, now, 20000);
}
