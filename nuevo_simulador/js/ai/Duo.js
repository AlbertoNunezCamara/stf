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
import * as Cloak from '../Cloak.js';
import * as Pulse from './Pulse.js';
import * as LongGun from './LongGun.js';
import * as Loot from '../Loot.js';
import { ITEMS, RARITIES, isWithinSpotArea } from '../constants_utils.js';
import { inZone } from '../spotPairs.js';
import { rangeOf } from './Range.js';
import * as Phase from './Phase.js';
import * as Pair from './Pair.js';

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

// Compenetración del dúo (0..1): sobre todo el nivel de los dos (cabeza, posicionamiento y
// construcción; tira del más flojo) y algo la química. Un dúo top sin química (~0,65) se entiende
// mucho mejor que uno malo con la mejor química (~0,3); a igual nivel, la química se nota (±0,12)
const raw = (q, k) => k === 'gameSense' ? Builds.rawStat(q, k) : ((q.stats && q.stats[k] != null ? q.stats[k] : 50) / 100);
const lvl = (q) => raw(q, 'gameSense') * 0.4 + raw(q, 'positioning') * 0.3 + raw(q, 'build') * 0.3;
export function sync(p) {
    if (!p) return 0.5;
    if (p._sync != null) return p._sync;
    const m = p.teammate;
    const L = m && !m.isHuman ? Math.min(lvl(p), lvl(m)) * 0.6 + (lvl(p) + lvl(m)) / 2 * 0.4 : lvl(p);
    return (p._sync = clamp(0.1 + (L - 0.2) * 0.95 + (chem(p) - 0.5) * 0.25));
}

// Utilidades del cerebro (Brain.js las pasa al cargar: así no hay import circular)
let H = null;
export function init(helpers) { H = helpers; Pair.init({ ...helpers, sync, humanTarget }); }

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
    // Relevo: el que tira delante construye; si se queda sin materiales, pasa delante el otro
    const L0 = bd.leaderId === p.id ? p : m, O = L0 === p ? m : p;
    if ((L0.totalMaterials || 0) < 80 && (O.totalMaterials || 0) > 250 && Date.now() >= (bd.swapAt || 0)) {
        bd.leaderId = O.id; bd.swapAt = Date.now() + 20000;
        H.say(match, L0, 'swap', `Me quedo sin materiales: tira tú delante`, Date.now(), 20000);
        return O;
    }
    return L0;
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
        if (!isFoe(h, e) || e.isKnocked || Cloak.hides(e, h, Date.now())) continue;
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
    if (hyp(mate.x, mate.y, p.x, p.y) >= 9 + sync(p) * 5) return -(0.08 + pick * 0.12) * (closed ? 1.3 : 1);
    return 0;
}

// ---------- opciones del dúo (en think) ----------
// add(type, score, extra) como en Brain.think; c = contexto (hpT, inStorm, rotUrgency…)
export function goals(match, p, b, c, add, now) {
    const mate = p.teammate;
    if (!mate || !up(p) || !up(mate) || mate.inBus || mate.isFlying) {
        // Derribado el compañero: el que le tumbó (o el que está encima) primero
        if (mate && mate.alive && mate.isKnocked && up(p)) {
            tradeOption(match, p, b, c, add, now);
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
    const k = sync(p), kk = k - 0.5;   // compenetración: -0,5 (descoordinados) .. +0,5 (muy compenetrados)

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

    // Formación: juntos casi siempre (a ~8-12 m; al final, pegados). Repartidos solo looteando su spot
    // al principio sin rivales cerca. A ratos alguno se dispersa (más en los poco compenetrados)
    const lootingSpot = Phase.stage(match) <= 0 && p.spot && inZone(p, p.x, p.y) && !(c.nearest && c.nearestD < 10);
    // Cada uno en un spot (dos pegados): lotea el suyo y luego se juntan, salvo que al compañero le estén pegando
    const apart = lootingSpot && p.spot2 && mate.spot === p.spot2 && now - (mate.lastDamageTime || 0) > 6000
        && match.chests.some(ch => !ch.opened && isWithinSpotArea(ch.x, ch.y, p.spot));
    if (!b.loner || now > b.loner.until) b.loner = { until: now + 40000 + rnd() * 30000, on: rnd() < (1 - k) * 0.5 };
    const late = Phase.stage(match) >= 4 || match.alivePlayers.length <= 14;
    const far = apart ? 40 : humanLead ? 1.8 : (lootingSpot ? 4 : late ? 0.8 : 1.3) * (1.5 - k * 0.8) * (b.loner.on ? 2.5 : 1);
    b.duoFar = lootingSpot || b.loner.on ? null : far;
    // Rotando y en el late, como uno solo: por donde va el IGL y en sus mismos cubos (ai/Pair.js)
    const pair = Pair.goals(match, p, b, c, L, add, o && o.type !== 'attack' ? o : null);
    Pair.pushGoal(match, p, b, c, add, now);
    if (pair) { /* (va con él) */ } else if (L && L !== p) {
        if (dm > far) add('FOLLOW', (humanLead ? 0.65 : 0.4 + k * 0.35) + Math.min(0.7, (dm - far) / (humanLead ? 5 : 6)) + (closed ? 0.08 : 0), { x: mate.x, y: mate.y, far, why: humanLead ? `Sigue a su IGL ${mate.nombre}` : `Va con ${mate.nombre}, que lleva las rotaciones` });
    } else if (L === p && !mate.isHuman && dm > far * 2.2) {
        // El IGL tampoco se aleja: si su compañero se ha quedado atrás, va hacia él
        add('FOLLOW', 0.35 + kk * 0.25 + Math.min(0.4, (dm - far * 2.2) / 10), { x: mate.x, y: mate.y, far, why: `Se ha separado de ${mate.nombre}: se junta con él` });
    }

    // Le están dando al compañero: a por el que le da
    const att = mate.lastAttacker || mate.lastThreat;
    const attT = Math.max(mate.lastAttackerTime || 0, mate.lastThreatTime || 0);
    if (att && att !== p && isFoe(p, att) && !att.isKnocked && now - attT < 3000 && !Cloak.hides(att, p, now)) {
        const d = hyp(p.x, p.y, att.x, att.y);
        if (d < 18) {
            const m = b.mem.get(att.id);
            const seen = m && H.memVisible(m, now);
            const low = mate.hp + (mate.shield || 0) + (mate.extraShield || 0) < 100;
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
        const seenMs = Pair.covers(p) ? 9000 : 4000;
        for (const m of b.mem.values()) if (up(m.ref) && now - m.t < seenMs && m.by !== 'intuición' && hyp(m.x, m.y, mate.x, mate.y) < fd) { fd = hyp(m.x, m.y, mate.x, mate.y); foe = m.ref; }
        if (foe) add('COVER', 0.7 + H.st(p, 'composure') * 0.2 + (mate.isHuman ? 0.15 : 0) - (c.hpT < 70 ? 0.3 : 0) + kk * 0.4, { x: mate.x, y: mate.y, target: foe, why: `Cubre a ${mate.nombre} mientras se cura (${foe.nombre} cerca)` });
    }

    // Misma caja: el compañero se encaja (curarse, aguantar, surge...) → se mete en la casilla de
    // al lado y hacen una caja doble sin pared en medio (los compenetrados casi siempre)
    const boxed = boxedStill(match, mate);
    if (boxed && !pair && !c.inStorm && dm < 6 && (p.totalMaterials || 0) >= 30) {
        if (!b.pairDec || now > b.pairDec.until) b.pairDec = { until: now + 6000, yes: rnd() < 0.35 + k * 0.65 };
        const t = b.pairDec.yes && pairTile(match, p, mate);
        if (t) add('PAIRBOX', 0.95 + k * 0.3 - (c.hpT < 60 ? 0.1 : 0), { x: t.x, y: t.y, why: `Se mete en la caja de ${mate.nombre} (caja doble)` });
    } else b.pairDec = null;

    // Surge: el compañero sube a lo alto a dar balas → él se hace su torre al lado (torres juntas)
    const ms = !mate.isHuman && mate.brain && mate.brain.goal;
    if (ms && ms.type === 'SURGE_POS' && !ms.withMate && c.surge > 0.15 && !c.inStorm && (p.totalMaterials || 0) >= 80 && c.hpT >= 80) {
        const ang = Math.atan2(p.y - ms.y, p.x - ms.x);
        for (const da of [0, 0.8, -0.8, 1.6, -1.6]) {
            const t = { x: ms.x + Math.cos(ang + da) * 0.5, y: ms.y + Math.sin(ang + da) * 0.5 };
            if (!H.walkable(t.x, t.y)) continue;
            add('SURGE_POS', c.surge * 0.7 + 0.25 + k * 0.35, { x: t.x, y: t.y, withMate: true, why: `Sube con ${mate.nombre}: torres juntas para dar balas por el surge` });
            break;
        }
    }

    // El compañero lootea (un cofre, lo que ha soltado una baja) con rivales por la zona hace poco:
    // uno coge y el otro vigila (los compenetrados casi siempre)
    const mg = !mate.isHuman && mate.brain && mate.brain.goal;
    if (mg && (mg.type === 'LOOT' || mg.type === 'PICKUP') && dm < 4 && !c.inStorm) {
        let th = null, tt = 0;
        for (const m of b.mem.values()) if (m.by !== 'intuición' && up(m.ref) && !m.ref.isKnocked && now - m.t < 15000 && m.t > tt && hyp(m.x, m.y, mate.x, mate.y) < 12) { tt = m.t; th = m; }
        if (th) add('WATCH', 0.45 + k * 0.4, { x: mate.x, y: mate.y, threat: { ref: th.ref, lx: th.x, ly: th.y }, why: `Vigila mientras ${mate.nombre} lootea` });
    }

    // Lo que le ha soltado el compañero: ir a cogerlo (a veces ni se entera y se queda ahí)
    for (const it of match.floorLoot || []) {
        if (it.forMate !== p.id || !it.willPick || now - it.at > 30000) continue;
        const d = hyp(p.x, p.y, it.x, it.y);
        if (d < 7 && Loot.botWants(p, it.loot)) { add('PICKUP', 0.8 + k * 0.25 - (c.hpT < 60 ? 0.2 : 0), { x: it.x, y: it.y, item: it, why: `Coge lo que le ha dejado ${mate.nombre}` }); break; }
    }
}

// Tradeo: le acaban de tumbar al compañero → a por el que le ha tumbado ya (en goals, rama del derribado)
function tradeOption(match, p, b, c, add, now) {
    const mate = p.teammate, e = mate.lastAttacker;
    if (!e || !up(e) || !isFoe(p, e) || c.hpT < 80 || now - (mate.lastAttackerTime || 0) > 4000) return;
    const m = b.mem.get(e.id);
    if (!m || !H.memVisible(m, now) || hyp(p.x, p.y, e.x, e.y) > 14) return;
    const k = sync(p);
    if (rnd() > 0.35 + k * 0.65) return;   // (los descoordinados se quedan dudando)
    add('FIGHT', 1.0 + k * 0.3, { target: e, x: e.x, y: e.y, why: `Han tumbado a ${mate.nombre}: tradea a ${e.nombre}` });
}

// El compañero está metido en su caja de verdad: quieto y con paredes puestas
function boxedStill(match, m) {
    if (Math.hypot(m.vx || 0, m.vy || 0) * 20 > 0.15) return false;
    if (!m.isHuman && !m.isBoxed && !m.isHealing) return false;
    return Builds.enclosure(match, m).walls >= (m.isHuman ? 3 : 1);
}

// Casilla de al lado de la del compañero (la del lado en que está), andable
const TILE = Builds.TILE;
function pairTile(match, p, mate) {
    const mgx = Builds.tileOf(mate.x), mgy = Builds.tileOf(mate.y);
    const dx = p.x - mate.x, dy = p.y - mate.y;
    const pref = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
    for (const dir of [pref, (pref + 1) % 4, (pref + 3) % 4, (pref + 2) % 4]) {
        const gx = mgx + (dir === 1 ? 1 : dir === 3 ? -1 : 0), gy = mgy + (dir === 2 ? 1 : dir === 0 ? -1 : 0);
        const x = (gx + 0.5) * TILE, y = (gy + 0.5) * TILE;
        if (H.walkable && !H.walkable(x, y)) continue;
        return { x, y, gx, gy, dir: (dir + 2) % 4 };   // dir: de mi casilla hacia la suya
    }
    return null;
}
// La pared que separa dos casillas contiguas (si es del equipo), para quitarla
const edgeOf = (gx, gy, dir) => dir === 0 ? ['h', gx, gy] : dir === 2 ? ['h', gx, gy + 1] : dir === 1 ? ['v', gx + 1, gy] : ['v', gx, gy];
function wallBetween(match, p, gx, gy, dir) {
    const E = edgeOf(gx, gy, dir).join();
    return (match.builds || []).find(q => q.kind === 'wall' && !q.static && q.team === p.team && edgeOf(q.gx, q.gy, q.dir).join() === E && Math.abs((q.lvl || 0) - Builds.bodyLvl(typeof p.z === 'number' ? p.z : 0, q.base || 0)) < 1);
}
// PAIRBOX: a la casilla de al lado, encajarse sin la pared del medio
export function pairMove(match, p, b, g, now) {
    const mate = p.teammate;
    const boxed = mate && up(mate) && boxedStill(match, mate);
    if (!boxed) { g.done = true; b.pairStart = 0; p._duoDir = null; if (mate) mate._duoDir = null; return null; }
    const t = pairTile(match, p, mate);
    if (!t) { g.done = true; return null; }
    const dT = hyp(p.x, p.y, t.x, t.y);
    // "Espérame en la caja": el compañero aguanta encajado mientras llega y un rato juntos
    // (como mucho ~7 s si no hay peligro: luego cada uno sigue con lo suyo)
    if (!b.pairStart) b.pairStart = now;
    const hold = (danger) => { if (mate.isHuman || !mate.brain) return; mate.boxTimer = Math.max(mate.boxTimer || 0, 1500); mate.brain.coverUntil = Math.max(mate.brain.coverUntil || 0, now + 1500); };
    const danger = p.lastThreat && now - (p.lastThreatTime || 0) < 4000;
    if (now - b.pairStart < 7000 || danger) hold();
    // Metido aún en su propia caja: abre la pared hacia su compañero para ir a juntarse
    if (dT > 0.3 && now >= (b.openWallAt || 0) && Builds.enclosure(match, p).walls >= 2) {
        b.openWallAt = now + 900;
        const pgx = Builds.tileOf(p.x), pgy = Builds.tileOf(p.y), ddx = t.gx - pgx, ddy = t.gy - pgy;
        const dir = Math.abs(ddx) >= Math.abs(ddy) ? (ddx > 0 ? 1 : 3) : (ddy > 0 ? 2 : 0);
        const q = (ddx || ddy) && wallBetween(match, p, pgx, pgy, dir);
        if (q) { Builds.damage(match, q, 99999); H.say(match, p, 'openbox', 'Abro y voy contigo', now, 12000); }
    }
    if (dT > 0.95) { p._duoDir = null; return { x: t.x, y: t.y }; }
    if (dT > 0.1) {
        // Últimos pasos hasta el centro de la casilla (el movimiento normal da por llegado antes)
        const k = Math.min(1, 0.06 / dT), nx = p.x + (t.x - p.x) * k, ny = p.y + (t.y - p.y) * k;
        if (!Builds.moveBlocked(match, p, p.x, p.y, nx, ny)) { p.x = nx; p.y = ny; }
        else if (now - (b.pairStuck || (b.pairStuck = now)) > 2500) { b.pairStuck = 0; g.done = true; return null; }
        if (dT > 0.2) return null;
    }
    b.pairStuck = 0;
    p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 2500); b.coverUntil = now + 2500;
    p._duoDir = t.dir;                       // Builds no pone la pared hacia el compañero
    if (!mate.isHuman) mate._duoDir = (t.dir + 2) % 4;
    // Si ya había pared en medio (la de su caja), los compenetrados la quitan
    if (now >= (b.midWallAt || 0)) {
        b.midWallAt = now + 1500;
        const q = wallBetween(match, p, Builds.tileOf(p.x), Builds.tileOf(p.y), t.dir);
        if (q && rnd() < sync(p)) { Builds.damage(match, q, 99999); H.say(match, p, 'pairbox', 'Caja doble, quito la del medio', now, 15000); }
    }
    return null;
}

// Compañero del jugador: no se va por su cuenta (lootear lejos, rotar solo, perseguir a uno lejos)
const FREE = new Set(['PAIR', 'STORM', 'REVIVE', 'REBOOT', 'HEAL', 'FOLLOW', 'COVER', 'DISENGAGE', 'PAIRBOX']);
export function filter(match, p, b, opts, c, now) {
    const L = leaderOf(match, p);
    // Repartirse el loot: no ir los dos al mismo cofre u objeto
    const mate = p.teammate, mg = mate && mate.brain && mate.brain.goal;
    Pair.focus(match, p, opts, now);
    if (mg && mg.x != null && (mg.type === 'LOOT' || mg.type === 'PICKUP')) {
        const k = sync(p);
        for (const op of opts) if ((op.type === 'LOOT' || op.type === 'PICKUP') && op.x != null && hyp(op.x, op.y, mg.x, mg.y) < 1) op.score -= 0.1 + k * 0.35;
    }
    // Rotar juntos: el IGL no se va si su compañero está lejos o a medias (lootear, picar,
    // curarse) mientras haya tiempo; y cuando el IGL rota, el otro deja lo que hace y va con él
    if (up(mate) && !mate.isHuman && !mate.isKnocked && !c.inStorm) {
        const k = sync(p), mgg = mate.brain && mate.brain.goal;
        if (L === p && c.rotUrgency < 0.6) {
            const busy = mgg && (mgg.type === 'LOOT' || mgg.type === 'FARM' || mgg.type === 'HEAL' || mgg.type === 'PICKUP');
            if (busy || hyp(p.x, p.y, mate.x, mate.y) > 2.2) {
                const w = (0.12 + k * 0.3) * (1 - c.rotUrgency / 0.6);
                for (const op of opts) if (op.type === 'ROTATE') { op.score -= w; op.why = `Espera a ${mate.nombre} para rotar juntos`; }
            }
        }
        if (L && L !== p && mgg && mgg.type === 'ROTATE') {
            for (const op of opts) {
                if (op.type === 'LOOT' || op.type === 'FARM' || op.type === 'PICKUP') op.score -= 0.12 + k * 0.33;
                else if (op.type === 'FOLLOW' || op.type === 'ROTATE') op.score += 0.08 + k * 0.2;
            }
        }
    }
    // Surge: dar balas mejor a los que están peleando con otros (no van a contestar)
    if (c.surge > 0.3) {
        const k = sync(p);
        for (const op of opts) {
            const t = op.target;
            if (op.type === 'TAG' && t && t.shootTarget && t.shootTarget.team !== p.team) op.score += 0.1 + k * 0.1;
            // (el compañero ya da las balas y yo voy tocado: me curo yo mientras)
            if (op.type === 'HEAL' && up(mate) && mate.brain && mate.brain.goal && mate.brain.goal.type === 'TAG' && c.hpT < 150) op.score += 0.1 + k * 0.15;
        }
    }
    // Loot del suelo: lo que el compañero necesita más (no tiene arma de ese tipo, no tiene curas) se
    // lo deja a él; y al jugador no le quita lo que tiene al lado
    if (up(mate) && !mate.isKnocked && mate.inventory) {
        const k = sync(p);
        for (const op of opts) {
            if (op.type !== 'PICKUP' || !op.item || op.item.forMate === p.id) continue;
            const l = op.item.loot, mi = mate.inventory, inv = p.inventory;
            const needs = ((LongGun.isLong(l.type) && !LongGun.held(mate) && inv.rifle) || (l.type === 'SHOTGUN' && !Loot.gunOf(mate, 'SHOTGUN') && inv.shotgun)
                || (l.type === 'ITEM' && ITEMS[l.name] && HEAL_TYPES.has(ITEMS[l.name].type) && !Loot.SLOTS.some(s => mi[s] && ITEMS[mi[s].key] && HEAL_TYPES.has(ITEMS[mi[s].key].type)))) && Loot.botWants(mate, l);
            if (needs && hyp(mate.x, mate.y, op.item.x, op.item.y) < 6 && rnd() < 0.3 + k * 0.7) {
                op.score -= 0.25 + k * 0.4;
                if (op.item.forMate == null) { op.item.forMate = mate.id; op.item.willPick = mate.isHuman ? true : rnd() < 0.4 + k * 0.6; }
            }
            if (mate.isHuman && hyp(mate.x, mate.y, op.item.x, op.item.y) < 0.8) op.score -= 0.3;
        }
    }
    // Dúo de bots: lo que le aleja mucho de su compañero (lootear, picar, perseguir lejos) pesa menos
    if (mate && !mate.isHuman && up(mate) && b.duoFar && !c.inStorm) {
        const k = sync(p), lim = b.duoFar * 2.5;
        for (const op of opts) {
            if (FREE.has(op.type) || op.x == null || op.type === 'ROTATE') continue;
            const dM = hyp(op.x, op.y, mate.x, mate.y);
            if (dM > lim) op.score -= Math.min(0.5, (dM - lim) * 0.06) * (0.4 + k);
        }
    }
    Pair.filter(match, p, b, L, opts, c);
    if (!L || L === p || !L.isHuman || c.inStorm) return;
    const o = activeOrder(match, p, now);
    for (const op of opts) {
        if (FREE.has(op.type) || op.score >= 1.3) continue;
        if (o && o.type !== 'attack') { op.score -= 0.5; continue; }
        if (op.type === 'ROTATE') { if (c.rotUrgency < 0.8) op.score -= 0.45; continue; }
        if (op.x == null) continue;
        const dH = hyp(op.x, op.y, L.x, L.y);
        // (picar, un cofre, un objeto: lo que tenga a mano al lado del jugador; nada de irse lejos a por ello)
        const lim = Phase.stage(match) >= 1 ? 2 : 4;
        if (dH > lim) op.score -= Math.min(0.8, (dH - lim) * 0.12);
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
    const near = g.tight ? 0.9 : mate.isHuman ? 1.3 : Math.max(0.7, Math.min(2, (g.far || 2.8) * 0.7));
    const d = hyp(p.x, p.y, mate.x, mate.y);
    p._duoRide = false;
    if (d <= near) return null;
    // Rotando detrás del IGL: por donde ha pasado él (sus rampas, su túnel), no por su cuenta
    const tr = mate.brain && mate.brain.trail;
    if (!mate.isHuman && tr && tr.length > 2 && d < 4 && Pulse.held(p, 'trail', 0.4 + sync(p) * 0.6, 3000, now)) {
        for (let i = tr.length - 1; i >= 0; i--) {
            const q = tr[i];
            if (hyp(q.x, q.y, mate.x, mate.y) >= 0.7) {
                if (hyp(p.x, p.y, q.x, q.y) < 0.25) break;
                p._duoRide = true;
                return { x: q.x, y: q.y };
            }
        }
    }
    // Si el IGL va andando: detrás y a un lado (no en fila ni delante de él), del lado en que ya está
    const lv = Math.hypot(mate.vx || 0, mate.vy || 0);
    if (lv * 20 > 0.1 && Pulse.held(p, 'flank', 0.5 + sync(p) * 0.5, 3000, now)) {
        const mx = mate.vx / lv, my = mate.vy / lv;
        const side = (p.x - mate.x) * -my + (p.y - mate.y) * mx >= 0 ? 1 : -1;
        return { x: mate.x - mx * near * 0.6 - my * side * near * 0.6, y: mate.y - my * near * 0.6 + mx * side * near * 0.6 };
    }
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
    // Cubo entero para que se cure tranquilo (ai/Pair.js); los demás, solo la pared del lado del rival
    if (Pair.covers(p) && now >= (b.coverWallAt || 0)) {
        b.coverWallAt = now + 500 - sync(p) * 300;
        if (Pair.cube(match, p, mate, foe, now)) { H.say(match, p, 'coverwall', `Te tapo, cúrate`, now, 8000); return null; }
    }
    if (now >= (b.coverWallAt || 0) && (p.totalMaterials || 0) >= 20) {
        b.coverWallAt = now + 900;
        const mz = typeof mate.z === 'number' ? mate.z : 0;
        const B = Builds.gridBase(match, mate.x, mate.y, mz);
        const gx = Builds.tileOf(mate.x), gy = Builds.tileOf(mate.y), lvl = Builds.bodyLvl(mz, B);
        const dir = Math.abs(ux) > Math.abs(uy) ? (ux > 0 ? 1 : 3) : (uy > 0 ? 2 : 0);
        const mat = Builds.pickMat(p, 'box', Phase.stage(match));
        if (mat && !Builds.has(match, 'wall', gx, gy, lvl, dir, B) && Builds.place(match, p, 'wall', gx, gy, lvl, dir, mat, B, now))
            H.say(match, p, 'coverwall', `Te tapo, cúrate`, now, 8000);
    }
    return null;
}

// Flanqueo: los dos contra el mismo y la pelea se alarga → uno rodea (devuelve el punto o null)
export function flank(match, p, b, g, now, visibleFoe) {
    const mate = p.teammate, e = g.target;
    if (!e || !up(mate) || !up(e) || now - (g.since || now) < 3000 - sync(p) * 1500 || p.hp + (p.shield || 0) + (p.extraShield || 0) < 90) return null;
    if (!mate.isHuman && sync(p) < 0.34) return null;   // un dúo que no se entiende no se coordina para rodear
    const mateOn = mate.isHuman ? humanTarget(match, mate, now) === e
        : !!(mate.brain && mate.brain.goal && mate.brain.goal.target === e && (mate.brain.goal.type === 'FIGHT' || mate.brain.goal.type === 'THIRD'));
    if (!mateOn) return null;
    // Rodea el bot (con el jugador), o el que tiene menos vida (el que tiene más entra de frente)
    if (!mate.isHuman && p.hp + (p.shield || 0) + (p.extraShield || 0) >= mate.hp + (mate.shield || 0) + (mate.extraShield || 0)) return null;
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

// ---------- cada tick ----------
const HEAL_TYPES = new Set(['HEAL_HP', 'HEAL_SHIELD', 'HEAL_BOTH']);
const SLOTS = ['slot3', 'slot4', 'slot5'];
export function tick(match, p, b, now) {
    const mate = p.teammate;
    if (!mate || !up(p) || p.inBus || p.isFlying) return;
    // Rastro por el que pasa (el compañero lo sigue: mismas rampas y túneles)
    if (b.goal && b.goal.type !== 'PAIR') p._pairGo = false;
    Pair.track(p, b, now);
    Pair.watch(match, p, b, now);   // (el jugador: por dónde va y qué hace)
    Pair.breaks(match, p, b, now);
    if (!up(mate)) {
        p._duoDir = null; p._duoRide = false;
        if (mate.alive && mate.isKnocked && p.isReviving) reviveWall(match, p, b, now);
        return;
    }
    if (p._duoDir != null && (!p.isBoxed || hyp(p.x, p.y, mate.x, mate.y) > 0.8)) p._duoDir = null;
    const k = sync(p), g = b.goal;
    if (!g || g.type !== 'PAIRBOX') b.pairStart = 0;
    // Asomarse a la vez: el compañero dispara al mismo → él también (si le ve)
    if (g && (g.type === 'FIGHT' || g.type === 'THIRD') && g.target && !p.shootTarget) {
        const on = mate.isHuman ? humanTarget(match, mate, now) === g.target : mate.shootTarget === g.target;
        if (on && now - (mate.lastShotTime || 0) < 400 && Pulse.held(p, 'peekTwo', 0.25 + k * 0.6, 1500, now)) {
            const m = b.mem.get(g.target.id);
            if (m && H.memVisible(m, now)) { p.shootTarget = g.target; p.shootMode = 'tag'; }
        }
    }
    // Rotando detrás del IGL que construye: le cubre disparando al que le está dando
    if (g && g.type === 'FOLLOW' && !g.hold && !p.shootTarget && now >= (b.coverShotAt || 0)) {
        b.coverShotAt = now + 500;
        const t = mate.lastThreat && now - (mate.lastThreatTime || 0) < 2500 ? mate.lastThreat : null;
        const m = t && b.mem.get(t.id);
        if (t && up(t) && m && H.memVisible(m, now) && hyp(p.x, p.y, t.x, t.y) < rangeOf('RIFLE') && rnd() < 0.3 + k * 0.7) { p.shootTarget = t; p.shootMode = 'tag'; }
    }
    if (mate.isHuman) tagHumanDrops(match, p, b, mate, now);
    lootTick(match, p, b, mate, k, now);
    if (now < (b.shareAt || 0)) return;
    b.shareAt = now + 1500;
    if (mate.isHuman) { callouts(match, p, b, now); surgeCalls(match, p, b, now); }
    share(match, p, b, mate, k, now);
}

// Reanimando con rivales cerca: pared en la casilla del derribado hacia el rival
function reviveWall(match, p, b, now) {
    const mate = p.teammate;
    let foe = null, fd = Pair.covers(p) ? 13 : 9;
    for (const m of b.mem.values()) if ((H.memVisible(m, now) || (Pair.covers(p) && m.by !== 'intuición' && now - m.t < 9000)) && up(m.ref) && hyp(m.x, m.y, mate.x, mate.y) < fd) { fd = hyp(m.x, m.y, mate.x, mate.y); foe = m.ref; }
    if (foe && Pair.covers(p) && now >= (b.coverWallAt || 0)) {
        b.coverWallAt = now + 500 - sync(p) * 300;
        if (Pair.cube(match, p, mate, foe, now)) { H.say(match, p, 'coverwall', 'Te tapo mientras te levanto', now, 8000); return; }
    }
    if (foe && rnd() < 0.3 + sync(p) * 0.7) wallFor(match, p, b, mate, foe, now, 'Te tapo mientras te levanto');
}

// Pared en la casilla del compañero, del lado del rival
function wallFor(match, p, b, mate, foe, now, text) {
    if (now < (b.coverWallAt || 0) || (p.totalMaterials || 0) < 20) return;
    b.coverWallAt = now + 900;
    const d = hyp(mate.x, mate.y, foe.x, foe.y) || 1, ux = (foe.x - mate.x) / d, uy = (foe.y - mate.y) / d;
    const mz = typeof mate.z === 'number' ? mate.z : 0;
    const B = Builds.gridBase(match, mate.x, mate.y, mz);
    const gx = Builds.tileOf(mate.x), gy = Builds.tileOf(mate.y), lvl = Builds.bodyLvl(mz, B);
    const dir = Math.abs(ux) > Math.abs(uy) ? (ux > 0 ? 1 : 3) : (uy > 0 ? 2 : 0);
    const mat = Builds.pickMat(p, 'box', Phase.stage(match));
    if (mat && !Builds.has(match, 'wall', gx, gy, lvl, dir, B) && Builds.place(match, p, 'wall', gx, gy, lvl, dir, mat, B, now)) H.say(match, p, 'coverwall', text, now, 8000);
}

// Lo que suelta el jugador junto a su compañero bot: para él
// ---------- Rotación y posición en dúo ----------
// Sitio del que no lleva la rotación junto al del IGL: no en el mismo punto ni en la misma línea
// hacia los rivales, sino al lado (fuego cruzado), más pegado en las zonas finales. Los poco
// compenetrados se colocan a su aire (como antes: un punto cualquiera cerca)
export function pairSpot(match, p, r, b) {
    const k = sync(p), phase = Phase.stage(match), now = Date.now();
    const rnd0 = { x: r.x + (b.seedA - 0.5) * 1.2, y: r.y + (b.seedB - 0.5) * 1.2 };
    // ¿De dónde vendrá el peligro? rivales conocidos cerca del punto; si no, desde fuera de la zona
    let fx = 0, fy = 0, n = 0;
    for (const m of b.mem.values()) {
        if (m.by === 'intuición' || !up(m.ref) || now - m.t > 30000 || hyp(m.x, m.y, r.x, r.y) > 15) continue;
        fx += m.x; fy += m.y; n++;
    }
    let ux, uy;
    if (n) { ux = fx / n - r.x; uy = fy / n - r.y; }
    else { const s = match.storm; ux = r.x - s.targetX; uy = r.y - s.targetY; }
    const ul = Math.hypot(ux, uy) || 1; ux /= ul; uy /= ul;
    const side = b.seedA < 0.5 ? 1 : -1, gap = phase >= 4 ? 0.5 : 0.85;
    let best = null;
    for (const sg of [side, -side]) {
        const c = { x: r.x - uy * sg * gap, y: r.y + ux * sg * gap };
        if (!H.walkable || H.walkable(c.x, c.y)) { best = c; break; }
    }
    if (!best) return rnd0;
    return { x: rnd0.x + (best.x - rnd0.x) * k, y: rnd0.y + (best.y - rnd0.y) * k };
}
// Margen extra para salir a rotar: el dúo sale a la vez, así que manda el que va peor (pocos
// materiales para taparse o tocado)
export function teamMargin(match, p) {
    const m = p.teammate;
    if (!up(m) || m.isKnocked) return 0;
    const k = sync(p);
    let x = 0;
    if ((m.totalMaterials || 0) < 100) x += 2500;
    if (m.hp + (m.shield || 0) + (m.extraShield || 0) < 100) x += 1500;
    return x * (0.4 + k * 0.6);
}

// ---------- Surge en dúo ----------
// En dúos el surge va por EQUIPO (Match.js): daño dado de los dos (el -30 una sola vez; > 0 = ya
// hicieron sus 30) y la puntuación, dado − recibido de los dos
export function teamDamage(match, team) {
    let d = -30;
    for (const q of match.participants) if (q.team === team) d += (q.damageDealt ?? -30) + 30;
    return d;
}
export function teamScore(match, team) {
    let d = 0;
    for (const q of match.participants) if (q.team === team) d += (q.damageDealt ?? -30) + 30 - (q.damageTaken || 0);
    return d;
}
// Previsión: margen del equipo sobre el corte que tendría el siguiente surge (limit jugadores)
export function surgeForecast(match, p, limit) {
    const alive = match.alivePlayers;
    const teams = [...new Set(alive.map(q => q.team))];
    const sc = teams.map(t => teamScore(match, t)).sort((a, b) => b - a);
    const toDie = Math.min(teams.length, Math.ceil((alive.length - limit) / 2));
    const ci = Math.max(0, Math.min(sc.length - 1, teams.length - toDie));
    const cut = sc[ci] ?? 0, lastIn = sc[Math.max(0, ci - 1)] ?? cut, mine = teamScore(match, p.team);
    // (lo que les sobra: los de dentro sobre el corte, los de fuera contra el último equipo que cabe
    // (como Match), y con sus 30 de daño hechos)
    return Math.min(mine - (mine <= cut ? lastIn : cut), teamDamage(match, p.team));
}
// Reparto de papeles: el que está mejor para dar daño (fusil mejor, puntería, vida) es el que
// tira; el otro le cubre y se cura. Multiplica las ganas de dar balas (los compenetrados se
// reparten más). Sin compañero en pie, todo el daño es cosa suya
const RAR = Object.keys(RARITIES);
export function surgeRole(match, p) {
    const mate = p.teammate;
    if (!mate) return 1;
    if (!up(mate) || mate.isKnocked) return 1.15;
    const k = sync(p);
    const score = (q) => (LongGun.held(q) ? 1 + Math.max(0, RAR.indexOf(LongGun.held(q).rarity)) * 0.15 : 0)
        + H.st(q, 'aim') * 0.8 + Math.min(1, (q.hp + (q.shield || 0) + (q.extraShield || 0)) / 200) * 0.6;
    const diff = Math.max(-1, Math.min(1, score(p) - score(mate)));
    return 1 + diff * 0.35 * (0.3 + k * 0.7);
}
function surgeCalls(match, p, b, now) {
    const ss = match.stormSurge;
    if (!ss || ss.status === 'INACTIVE' || p.surgeStatus == null) { b.surgeSaid = null; return; }
    const st = p.surgeStatus, d = p.surgeDiff || 0;
    if (st === 'BELOW') H.say(match, p, 'surge', `Vamos por debajo del surge: nos faltan ${-d} de daño`, now, 15000);
    else if (b.surgeSaid === 'BELOW') H.say(match, p, 'surgeok', `Ya estamos salvados del surge (+${d})`, now, 8000);
    else if (d < 40) H.say(match, p, 'surge', `Vamos justos en el surge (+${d})`, now, 20000);
    b.surgeSaid = st;
}

// ---------- Lootear en dúo ----------
// Cofre que va a abrir: lo "pide" (el compañero no va al mismo). Lo que sale de un cofre o de una
// baja que a él no le sirve pero a su compañero sí (un arma mejor, curas, escudos): se lo deja y se
// lo dice; el compañero va a por ello (los poco compenetrados a veces ni se enteran)
const lootName = (l) => LongGun.isGun(l.type)
    ? `${l.type === 'RIFLE' ? 'un fusil' : l.type === 'PISTOL' ? 'una pistola' : 'una escopeta'} ${((RARITIES[l.rarity] && RARITIES[l.rarity].name) || '').toLowerCase()}`.trim()
    : l.type === 'ITEM' ? ((ITEMS[l.name] && ITEMS[l.name].name) || l.name).toLowerCase() : null;
function lootTick(match, p, b, mate, k, now) {
    const bd = H.boardOf(match, p), g = b.goal;
    if (g && g.type === 'LOOT' && g.chest) (bd.claims || (bd.claims = new Map())).set(g.chest, { id: p.id, until: now + 7000 });
    if (now < (b.leftAt || 0)) return;
    b.leftAt = now + 400;
    const since = b.leftSeen || 0;
    b.leftSeen = now;
    if (!up(mate) || mate.isKnocked || hyp(p.x, p.y, mate.x, mate.y) > 6) return;
    for (const it of match.floorLoot || []) {
        if (it.at <= since || it.forMate != null || hyp(it.x, it.y, p.x, p.y) > 1.2) continue;
        const l = it.loot, name = lootName(l);
        if (!name || Loot.botWants(p, l) || !Loot.botWants(mate, l)) continue;
        it.forMate = mate.id; it.by = p.id;
        it.willPick = mate.isHuman ? true : rnd() < 0.4 + k * 0.6;
        H.say(match, p, 'leftfor', mate.isHuman ? `Aquí hay ${name}, te sirve más a ti` : `${mate.nombre}, te dejo ${name} aquí`, now, 5000);
    }
}
// Coste extra de un cofre en el loot del principio: los cofres más cerca del compañero son suyos
// (se reparten el spot) y el que ha pedido él, no. Infinity = no ir
export function chestCost(match, p, ch, now) {
    const mate = p.teammate;
    if (!mate || !up(mate) || mate.isKnocked || mate.inBus || mate.isFlying) return 0;
    const k = sync(p), dMe = hyp(p.x, p.y, ch.x, ch.y), dMate = hyp(mate.x, mate.y, ch.x, ch.y);
    const bd = H.boardOf(match, p), cl = bd.claims && bd.claims.get(ch);
    if (cl && cl.id === mate.id && cl.until > now && (k > 0.25 || dMe > 1.2)) return Infinity;
    // (el jugador no pide cofres: si va hacia uno o lo tiene al lado, es suyo)
    if (mate.isHuman && dMate < 1.2 && dMate < dMe) return Infinity;
    return dMate < dMe ? (dMe - dMate) * (0.3 + k * 0.7) : 0;
}
// Vigila mientras el compañero lootea (de cara a donde estaba el último rival)
export function watchMove(match, p, b, g, now, visibleFoe) {
    const mate = p.teammate, mg = mate && mate.brain && mate.brain.goal;
    if (!up(mate) || !mg || (mg.type !== 'LOOT' && mg.type !== 'PICKUP') || now - g.since > 9000) { g.done = true; return null; }
    const t = g.threat;
    if (t && up(t) && visibleFoe(t) && hyp(p.x, p.y, t.x, t.y) < rangeOf('RIFLE')) { p.shootTarget = t; p.shootMode = 'tag'; }
    let ux = 0, uy = 0;
    if (t) { const d = hyp(mate.x, mate.y, t.lx, t.ly) || 1; ux = (t.lx - mate.x) / d; uy = (t.ly - mate.y) / d; }
    const spot = { x: mate.x + ux * 0.6, y: mate.y + uy * 0.6 };
    if (hyp(p.x, p.y, spot.x, spot.y) > 0.35) return spot;
    return null;
}

function tagHumanDrops(match, p, b, h, now) {
    const since = b.dropSeen || 0;
    b.dropSeen = now;
    for (const it of match.floorLoot || []) {
        if (it.at <= since || it.by != null || hyp(it.x, it.y, h.x, h.y) > 0.7) continue;
        it.by = h.id; it.forMate = p.id; it.willPick = true;
    }
}

// Soltar al compañero lo que le falta (él lo coge después; a veces no lo coge y se queda ahí)
function giveDrop(match, p, mate, loot, k) {
    const d = hyp(p.x, p.y, mate.x, mate.y);
    const it = Loot.drop(match, p.x, p.y, p.z, loot, Math.min(0.35, d * 0.5), Math.atan2(mate.y - p.y, mate.x - p.x));
    if (!it) return null;
    it.by = p.id; it.forMate = mate.id; it.noAuto = p.id;
    it.willPick = mate.isHuman ? true : rnd() < 0.45 + k * 0.55;
    return it;
}
function share(match, p, b, mate, k, now) {
    const d = hyp(p.x, p.y, mate.x, mate.y);
    if (d > 1.6 || (p.lastThreat && now - (p.lastThreatTime || 0) < 3000) || p.isHealing) return;
    const bd = H.boardOf(match, p);
    const give = mate.isHuman && bd.order && bd.order.type === 'give';
    const said = [];
    // Materiales
    if (p.materials && mate.materials) {
        const his = mate.totalMaterials || 0, mine = p.totalMaterials || 0;
        if (give || (his < 100 + k * 120 && mine > 450 - k * 200)) {
            let n = 0;
            for (const t of ['wood', 'stone', 'metal']) {
                const q = Math.floor(((p.materials[t] || 0) - (mate.materials[t] || 0)) / 2);
                const cap = (mate.maxMaterials || 999) - (mate.materials[t] || 0);
                const g = Math.max(0, Math.min(q, cap));
                if (g >= 10 && giveDrop(match, p, mate, { type: 'MATS', mat: t, count: g }, k)) { p.materials[t] -= g; n += g; }
            }
            if (n) said.push(`${n} de materiales`);
            if (give) bd.order = null;
        }
    }
    // Munición
    const A = Loot.ammoOf(p), M = Loot.ammoOf(mate);
    for (const t of ['RIFLE', 'SHOTGUN']) {
        if ((M[t] || 0) < 10 + k * 15 && (A[t] || 0) > 80 - k * 40) {
            const g = Math.floor((A[t] - (M[t] || 0)) / 2);
            if (giveDrop(match, p, mate, { type: 'AMMO', ammo: t, count: g }, k)) { A[t] -= g; said.push(`${g} balas de ${t === 'RIFLE' ? 'fusil' : 'escopeta'}`); }
        }
    }
    // Curas: si él no tiene ninguna, va tocado y yo tengo un montón
    const heals = (q) => Loot.SLOTS.filter(s => q.inventory && q.inventory[s] && q.inventory[s].count > 0 && ITEMS[q.inventory[s].key] && HEAL_TYPES.has(ITEMS[q.inventory[s].key].type));
    if (mate.inventory && !heals(mate).length && mate.hp + (mate.shield || 0) < 110 + k * 70) {
        const s = heals(p).find(s => p.inventory[s].count >= 2);
        if (s) {
            const it = p.inventory[s], g = Math.floor(it.count / 2);
            if (giveDrop(match, p, mate, { type: 'ITEM', name: it.key, count: g }, k)) { it.count -= g; said.push(`${g} ${(ITEMS[it.key].name || it.key).toLowerCase()}`); }
        }
    }
    // Armas: si él va sin ninguna y yo llevo las dos, le dejo una
    const inv = p.inventory, mi = mate.inventory;
    if (inv && mi && !LongGun.held(mate) && !Loot.gunOf(mate, 'SHOTGUN') && inv.rifle && inv.shotgun) {
        const s = p.isBetterRarity && p.isBetterRarity(inv.rifle.rarity, inv.shotgun.rarity) ? 'shotgun' : 'rifle';
        const w = inv[s];
        if (giveDrop(match, p, mate, { type: w.type, rarity: w.rarity, mag: (p._ammo && p._ammo[w.type]) ?? Loot.MAG_SIZE[w.type] }, k)) { inv[s] = null; said.push(`mi ${s === 'shotgun' ? 'escopeta' : w.type === 'PISTOL' ? 'pistola' : 'fusil'}`); }
    }
    if (said.length) H.say(match, p, 'share', `Te dejo ${said.join(', ')} aquí`, now, 4000);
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
