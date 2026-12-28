// Con el jugador de compañero es igual: él manda y lo que está haciendo (rota, aguanta, pelea...) se
// deduce de cómo se mueve y de lo que hace (lead).
// Dúo compenetrado: los dos como uno en las rotaciones y en el late. Lo llama ai/Duo.js.
//  · Ir juntos (PAIR): el que no lleva la rotación va detrás del IGL por donde ha pasado él (sus
//    rampas, su túnel) a 3-4 m; el IGL le espera si se queda atrás y hay tiempo.
//  · Los mismos cubos: cuando el IGL se para, el otro edita la pared, entra en SU cubo y lo acaban
//    entre los dos (la mitad de materiales cada uno). Si el IGL sube, suben los dos.
//  · Un solo objetivo: disparan al mismo, y cuando uno le rompe el escudo entran los dos a la vez
//    (el que está más cerca espera un momento a que llegue el otro).
//  · Cubrir: al que se cura o está derribado se le mete en un cubo entero, no solo una pared.
// Lo bien que sale depende de la compenetración (Duo.sync: nivel de los dos y química).
import * as Builds from '../Builds.js';
import { World } from '../World.js';
import * as Phase from './Phase.js';
import * as Hands from './Hands.js';

const hyp = (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay);
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const rnd = Math.random;
const T = Builds.TILE;
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
const up = (q) => !!(q && q.alive && !q.isKnocked && !q.pendingDeath && !q.inBus && !q.isFlying);
const same = (p, m) => Builds.tileOf(p.x) === Builds.tileOf(m.x) && Builds.tileOf(p.y) === Builds.tileOf(m.y) && Math.abs(zOf(p) - zOf(m)) < 2.5;
const speed = (q) => Math.hypot(q.vx || 0, q.vy || 0) * 20;

let D = null;   // { sync, boardOf, say, memVisible }
export function init(d) { D = d; }
// Compenetración: con el jugador, por flojo que sea el bot, sabe ir con él
const ks = (p) => p.teammate && p.teammate.isHuman ? Math.max(0.6, D.sync(p)) : D.sync(p);

// ¿Este dúo juega así? (dos que se entienden; con el jugador, siempre)
export function able(p) {
    const m = p.teammate;
    return World.ready && up(p) && up(m) && !p.isHuman && (m.isHuman || (!!m.brain && ks(p) > 0.3));
}

// ---------- el jugador ----------
// Cada tick: por dónde va (para seguirle por sus rampas) y qué está haciendo
export function watch(match, p, b, now) {
    const h = p.teammate;
    if (!h || !h.isHuman || !up(h)) { b.mateTrail = null; b.mateDo = null; return; }
    if (!h.airborne && !h._mantle && !h.isShockwaving) push(b.mateTrail || (b.mateTrail = []), h, now);
    const S = b.mateDo || (b.mateDo = { type: 'HOLD', rotT: 0, at: 0 });
    if (now - S.at < 250) return;
    S.at = now;
    // Rotando: en 4 s se ha ido lejos de donde estaba (dar vueltas looteando o peleando no cuenta)
    const tr = b.mateTrail || [];
    let i = tr.length - 1;
    while (i > 0 && now - tr[i].t < 4000) i--;
    if (i >= 0 && tr.length && hyp(tr[i].x, tr[i].y, h.x, h.y) > 2.2 && speed(h) > 0.15) S.rotT = now;
    S.type = h.inStorm ? 'STORM'
        : now - (h.lastShotTime || 0) < 2500 ? 'FIGHT'
        : h.isHealing ? 'HEAL'
        : now - S.rotT < 2500 ? 'ROTATE'
        : speed(h) > 0.15 && Builds.enclosure(match, h).walls < 2 ? 'LOOT' : 'HOLD';
}
const doing = (p, L) => L.isHuman ? p.brain.mateDo : L.brain.goal;
const trailOf = (p, L) => L.isHuman ? p.brain.mateTrail : L.brain.trail;

// ¿Va detrás de él y le ha perdido de cerca? (para el vigilante de atascos)
export const behind = (p) => !!(p._pairGo && p.teammate && hyp(p.x, p.y, p.teammate.x, p.teammate.y) > 1.6);
// Momento de ir pegados: de la zona 3 en adelante o quedando poca gente
export const tight = (match) => Phase.stage(match) >= 3 || match.alivePlayers.length <= 14;

const ROT = new Set(['VIGIA', 'ROTATE', 'STORM', 'HIGH', 'DISENGAGE', 'REGROUP']);
const LONG = new Set(['VIGIA', 'ROTATE', 'STORM', 'HOLD', 'HIGH', 'IDLE', 'HEAL', 'PAIRBOX']);

// ---------- opciones (Duo.goals) ----------
// L: el IGL. El otro decide ir con él; devuelve true si ya no hace falta el FOLLOW / PAIRBOX de siempre
export function goals(match, p, b, c, L, add, order = null) {
    if (!able(p) || !L || L === p) return false;
    // (al jugador que está dentro de una casa, o que le ha dado una orden, se le sigue como siempre)
    if (L.isHuman && (order || World.isIndoor(L.x, L.y))) return false;
    const mg = doing(p, L), late = tight(match), s = match.storm;
    // (en la tormenta, con él solo si va saliendo y le lleva delantera)
    if (c.inStorm && !(mg && ROT.has(mg.type) && hyp(p.x, p.y, L.x, L.y) < (L.isHuman ? 6 : 3) && hyp(L.x, L.y, s.x, s.y) < hyp(p.x, p.y, s.x, s.y) + 0.3)) return false;
    if (c.inStorm && !L.isHuman && Phase.stage(match) >= 4 && L.inStorm) return false;   // (los dos dentro y quitando mucho: cada uno sale por lo más corto)
    if (!L.isHuman && Phase.stage(match) >= 4 && c.tCatch < 3500 && hyp(L.x, L.y, s.x, s.y) > hyp(p.x, p.y, s.x, s.y) - 0.8) return false;   // (la tormenta encima y el IGL igual de cerca del borde: adentro ya, cada uno como pueda)
    if (!mg || (!late && !(Phase.stage(match) >= 1 && (L.isHuman || ROT.has(mg.type))))) return false;
    const k = ks(p), dm = hyp(p.x, p.y, L.x, L.y);
    // (el IGL está a lo suyo —picar, un cofre, dar balas—: cerca, pero él también aprovecha)
    let v = 0.5 + k * 0.55 + Math.min(0.35, Math.max(0, dm - 1) / 8);
    if (!LONG.has(mg.type) && !ROT.has(mg.type)) v -= L.isHuman ? 0.2 : 0.4;
    if (c.hpT < 90 && !ROT.has(mg.type)) v -= 0.2;
    add('PAIR', v, { x: L.x, y: L.y, why: ROT.has(mg.type) ? `Rota con ${L.nombre}, por donde va él` : `En el mismo cubo que ${L.nombre}` });
    return true;
}

// Lo que haría por su cuenta (rotar, aguantar, subir él solo) lo hace con el IGL
export function filter(match, p, b, L, opts, c) {
    if (!able(p) || !L) return;
    const k = ks(p), mate = p.teammate;
    if (L === p) {
        // El IGL: el high se coge los dos o ninguno
        if (tight(match) && (mate.totalMaterials || 0) < 100) for (const o of opts) if (o.type === 'HIGH') o.score -= 0.15 + k * 0.35;
        return;
    }
    const pr = opts.find(o => o.type === 'PAIR'), mg = doing(p, L);
    if (!pr || !mg) return;
    // Con el jugador, si ya lleva materiales y arma: nada de picar o lootear por el camino o lejos de él
    if (L.isHuman && (p.totalMaterials || 0) >= 250 && (p.inventory.rifle || p.inventory.shotgun))
        for (const o of opts) if ((o.type === 'FARM' || o.type === 'LOOT' || o.type === 'PICKUP') && (o.x == null ? ROT.has(mg.type) || hyp(p.x, p.y, L.x, L.y) > 1.2 : hyp(p.x, p.y, o.x, o.y) > 0.6 && (ROT.has(mg.type) || hyp(L.x, L.y, o.x, o.y) > 1.2))) pr.score = Math.max(pr.score, o.score + 0.1);
    if (!LONG.has(mg.type)) return;
    // (con la tormenta encima y el IGL parado fuera, cada uno se salva como puede)
    const rush = c.rotUrgency > 0.85 && !ROT.has(mg.type);
    if (rush) return;
    for (const o of opts) if (o.type === 'ROTATE' || o.type === 'HOLD' || o.type === 'HIGH' || o.type === 'IDLE' || o.type === 'SURGE_POS' || o.type === 'STORM') pr.score = Math.max(pr.score, o.score + 0.16 + k * 0.15);
}

// ---------- movimiento ----------
// Rastro del IGL (con altura): cada paso de más de ~1 m
export function track(p, b, now) {
    push(b.trail || (b.trail = []), p, now);
}
function push(tr, p, now) {
    const q = tr[tr.length - 1], z = zOf(p);
    if (q && hyp(q.x, q.y, p.x, p.y) + Math.abs(z - q.z) / 8 < 0.15) { if (tr.length === 1) q.t = now; return; }
    tr.push({ x: p.x, y: p.y, z, t: now });
    if (tr.length > 60) tr.shift();
}
// Siguiente punto del rastro para llegar hasta él, o null (no está en el rastro o ya ha llegado)
function ride(p, L, gap) {
    const tr = trailOf(p, L);
    if (!tr || tr.length < 3) return null;
    const z = zOf(p);
    let bi = -1, bd = 0.9;
    for (let i = tr.length - 1; i >= 0; i--) {
        if (L.isHuman && Math.abs(tr[i].z - z) > 2.2) continue;   // (justo encima o debajo: ahí no se llega)
        const d = hyp(tr[i].x, tr[i].y, p.x, p.y) + Math.abs(tr[i].z - z) / 5;
        if (d < bd - 0.05) { bd = d; bi = i; }
    }
    // Se ha caído (o no le siguió a tiempo): vuelve al pie de la rampa por la que subió el jugador
    if (bi < 0 && L.isHuman && zOf(L) > z + 2.5)
        for (let i = tr.length - 1; i >= 0; i--) if (Math.abs(tr[i].z - z) < 1.5 && hyp(tr[i].x, tr[i].y, p.x, p.y) < 3) return tr[i];
    if (bi < 0) return null;
    let left = 0;
    for (let i = bi + 1; i < tr.length; i++) left += hyp(tr[i].x, tr[i].y, tr[i - 1].x, tr[i - 1].y);
    if (left < gap) return null;
    // (el jugador da muchas vueltas: con los dos en el suelo y lejos, se ataja; el rastro es para rampas y túneles)
    if (L.isHuman && left > 1.5 && Math.abs(zOf(L) - World.heightAt(L.x, L.y)) < 0.6 && Math.abs(z - World.heightAt(p.x, p.y)) < 0.6) return null;
    return tr[Math.min(tr.length - 1, bi + 3)];
}

// Pared propia entre su casilla y la del IGL: la edita y pasa (se cierra sola detrás)
function openTo(match, p, b, L, now) {
    if (now < (b.pairEdit || 0)) return;
    b.pairEdit = now + 500;
    const z = zOf(p) + 1.2, ez = zOf(L) + 1.2;
    const h = Builds.segmentHit(match, p.x, p.y, z, L.x, L.y, ez, now);
    const q = h && h.piece;
    if (L.isHuman && q) {
        // La pared del jugador: ni si la está editando él ni si da a un rival que tiene cerca
        if (q._edit || q.edit) return;
        const dx = p.x - L.x, dy = p.y - L.y, dl = Math.hypot(dx, dy) || 1;
        for (const m of b.mem.values()) {
            const ex = m.x - L.x, ey = m.y - L.y, el = Math.hypot(ex, ey) || 1;
            if (up(m.ref) && el < 4 && now - m.t < 4000 && (ex * dx + ey * dy) / (el * dl) > 0.5) return;
        }
    }
    if (q && q.kind === 'wall' && Builds.isMine(q, p)) { if (!q.openUntil || now >= q.openUntil) Hands.used(p, now + 150); Builds.edit(q, now, 1300, Math.max(150, Builds.editDelay(p))); p.buildAction = 'Edita y entra con su compañero'; p.buildActionAt = now; }
}

export function move(match, p, b, g, now) {
    const L = p.teammate;
    p._duoRide = false; p._keepHigh = false; p._pairGo = false;
    if (!able(p)) { g.done = true; return null; }
    const dm = hyp(p.x, p.y, L.x, L.y), dz = zOf(L) - zOf(p), sp = speed(L);
    if (sp > 0.15) b.pairStill = now;
    const still = now - (b.pairStill || 0) > 350;
    // Dispara al mismo que él
    const lt = L.isHuman ? D.humanTarget(match, L, now) : L.shootTarget;
    if (!p.shootTarget && lt && now - (L.lastShotTime || 0) < 900) {
        const m = b.mem.get(lt.id);
        if (m && up(m.ref) && D.memVisible(m, now)) { p.shootTarget = m.ref; p.shootMode = 'tag'; }
    }
    if (!still || dm > 1.6 || Math.abs(dz) > 2.5) {
        p.isBoxed = false; p._pairGo = dm > 0.6;
        let r = ride(p, L, still ? 0.15 : 0.4);
        // (el rastro ya no lleva a ningún lado: le han roto la rampa por la que subió)
        const W = b.pairRide || (b.pairRide = { x: 0, y: 0, z: 0, t: 0, off: 0 });
        if (hyp(W.x, W.y, p.x, p.y) + Math.abs(W.z - zOf(p)) / 8 > 0.3) Object.assign(W, { x: p.x, y: p.y, z: zOf(p), t: now });
        else if (now - W.t > 1500) W.off = now + 3000;
        if (now < W.off) r = null;
        if (r) { p._duoRide = true; b.pairLost = 0; if (dm < 1.2) openTo(match, p, b, L, now); return { x: r.x, y: r.y }; }
        if (!still && dm < 0.55 && Math.abs(dz) < 2.5) return null;
        if (dm > (L.isHuman && dz > 2.5 ? 1.2 : 0.6) || Math.abs(dz) < 2.5) { if (dm < 1.6) openTo(match, p, b, L, now); return { x: L.x, y: L.y }; }
        // Debajo de él y sin rampas por las que subir: se hace las suyas
        if (dz > 2.5) {
            if (!b.pairLost) b.pairLost = now;
            const h = b.high;
            if (h && now - b.pairLost > 300 && (p.totalMaterials || 0) >= 60 && now > h.block) Object.assign(h, { on: true, role: 'plan', top: zOf(L), foe: null, x: p.x, y: p.y });
        }
        return null;
    }
    // Parado: dentro de su cubo, cada uno a un lado (caben los dos)
    b.pairLost = 0;
    const cx = (Builds.tileOf(L.x) + 0.5) * T, cy = (Builds.tileOf(L.y) + 0.5) * T;
    let ox = cx - L.x, oy = cy - L.y;
    const ol = Math.hypot(ox, oy);
    if (ol < 0.04) { ox = p.x - L.x; oy = p.y - L.y; }
    const l = Math.hypot(ox, oy) || 1, x = clamp(cx + ox / l * 0.1, cx - 0.15, cx + 0.15), y = clamp(cy + oy / l * 0.1, cy - 0.15, cy + 0.15);
    const d = hyp(p.x, p.y, x, y);
    const foe = p.lastThreat && now - (p.lastThreatTime || 0) < 4000;
    if (same(p, L)) {
        if ((L.isBoxed || foe || L.isHealing || (L.isHuman && Builds.enclosure(match, L).walls >= 3)) && (p.totalMaterials || 0) >= 20) { p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 1500); b.coverUntil = now + 1500; }
        if (d < 0.12) return null;
        // (el jugador se mueve dentro de su cubo: no baila detrás de él, solo se aparta si le estorba)
        if (L.isHuman && dm > 0.14 && d < 0.3) return null;
    } else {
        openTo(match, p, b, L, now);
        // (no puede entrar y le están dando: se tapa pegado a él)
        if (L.isHuman && foe && dm < 0.9 && (p.totalMaterials || 0) >= 40) { p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 800); }
    }
    if (d > 0.35) return { x, y };
    const s = Math.min(1, 0.05 / d), nx = p.x + (x - p.x) * s, ny = p.y + (y - p.y) * s;
    if (!Builds.moveBlocked(match, p, p.x, p.y, nx, ny)) { p.x = nx; p.y = ny; }
    return null;
}

// ROTATE del IGL: el compañero se ha quedado atrás y hay tiempo → le espera (tapado) un momento
export function wait(match, p, b, now, slack) {
    if (!able(p) || p.teammate.isHuman || p.inStorm || slack < 7000 || (b.rot && b.rot.by !== p.id)) return false;
    const m = p.teammate, mg = m.brain.goal, W = b.pairWait || (b.pairWait = { from: 0, next: 0 });
    if (now < W.next || !mg || !(mg.type === 'PAIR' || mg.type === 'FOLLOW' || mg.type === 'ROTATE' || mg.type === 'HEAL')) return false;
    const d = hyp(p.x, p.y, m.x, m.y);
    if (d < (W.from ? 0.7 : 1.4) || d > 9) { W.from = 0; return false; }
    if (!W.from) { if (rnd() > ks(p) * 1.3) { W.next = now + 3000; return false; } W.from = now; }
    if (now - W.from > 3500) { W.from = 0; W.next = now + 5000; return false; }
    if (p.lastThreat && now - (p.lastThreatTime || 0) < 3000 && (p.totalMaterials || 0) >= 40) { p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 600); b.coverUntil = now + 300; }
    return true;
}

// ---------- mismo rival y entrar a la vez ----------
const canFocus = (p) => !p.isHuman && up(p) && up(p.teammate) && ks(p) > 0.3;
export function focus(match, p, opts, now) {
    if (!canFocus(p)) return;
    const mate = p.teammate, mg = mate.brain && mate.brain.goal, k = ks(p);
    const e = mate.isHuman ? D.humanTarget(match, mate, now) : mg && (mg.type === 'FIGHT' || mg.type === 'THIRD') && up(mg.target) ? mg.target : mate.shootTarget && now - (mate.lastShotTime || 0) < 1500 ? mate.shootTarget : null;
    if (!e) return;
    for (const o of opts) {
        if (!o.target || !(o.type === 'FIGHT' || o.type === 'THIRD' || o.type === 'CHASE' || o.type === 'TAG')) continue;
        if (o.target === e) o.score += 0.05 + k * 0.2;
        // (salvo que el otro esté encima de uno de los dos o a punto de caer)
        else if (hyp(p.x, p.y, o.target.x, o.target.y) > 1.5 && o.target.hp + (o.target.shield || 0) + (o.target.extraShield || 0) > 60) o.score -= k * 0.25;
    }
}
// Cada tick: ¿acaban de romperle el escudo a alguien?
export function breaks(match, p, b, now) {
    if (!canFocus(p)) return;
    // (el jugador no piensa como un bot: lo que rompe él lo mira su compañero)
    const h = p.teammate.isHuman ? p.teammate : null, he = h && now - (h.lastShotTime || 0) < 800 ? D.humanTarget(match, h, now) : null;
    const e = he && he.lastAttacker === h ? he : p.shootTarget || (b.goal && b.goal.target);
    if (!up(e) || (e.shield || 0) > 0 || (e.lastAttacker !== p && !(h && e.lastAttacker === h)) || now - (e.lastAttackerTime || 0) > 800) return;
    const bd = D.boardOf(match, p), B = bd.broke;
    if (B && B.e === e && now - B.t < 9000) return;
    const m = p.teammate, k = ks(p);
    if (hyp(m.x, m.y, e.x, e.y) > 9 || hyp(p.x, p.y, e.x, e.y) > 9 || rnd() > 0.3 + k) return;
    bd.broke = { e, t: now };
    D.say(match, p, 'broke' + e.id, `¡Sin escudo ${e.nombre}! Entramos los dos`, now, 8000);
    b.nextThink = 0; if (m.brain) m.brain.nextThink = Math.min(m.brain.nextThink || 0, now + 120 + (1 - k) * 400);
}
const broke = (match, p, now) => {
    if (!canFocus(p)) return null;
    const B = D.boardOf(match, p).broke;
    return B && now - B.t < 5000 && up(B.e) && (B.e.shield || 0) < 30 ? B : null;
};
export function pushGoal(match, p, b, c, add, now) {
    const B = broke(match, p, now), m = p.teammate;
    if (!B || c.inStorm || c.hpT < 80 || m.hp + (m.shield || 0) + (m.extraShield || 0) < 60 || c.rotUrgency > 0.8 || hyp(p.x, p.y, B.e.x, B.e.y) > 10) return;
    // (hay más gente mirando: entrar es regalarse a un tercero)
    let others = 0;
    for (const q of b.mem.values()) if (q.ref !== B.e && q.ref !== B.e.teammate && up(q.ref) && D.memVisible(q, now) && hyp(q.x, q.y, B.e.x, B.e.y) < 6) others++;
    add('FIGHT', 0.8 + ks(p) * 0.4 - others * 0.25, { target: B.e, x: B.e.x, y: B.e.y, why: `Le han roto el escudo a ${B.e.nombre}: entran los dos a la vez` });
}
// Distancia a la que se pone en la pelea: encima; el que está más cerca espera al otro (≤1,5 s)
export function pushDist(match, p, e, d, pref, now) {
    const B = broke(match, p, now);
    if (!B || B.e !== e || p.hp + (p.shield || 0) + (p.extraShield || 0) < 80 || !p.inventory.shotgun) return pref;
    const md = hyp(p.teammate.x, p.teammate.y, e.x, e.y);
    if (d < md - 2 && d < 5 && now - B.t < 1500) return Math.max(pref, Math.min(d, 3));
    return Math.min(pref, 0.8);
}

// ---------- cubrir ----------
// Cubo entero alrededor de (x, y) para el que se cura o está derribado: primero la pared hacia el
// rival, luego los lados, la de atrás y el techo. Una pieza por llamada; true si ha puesto una
export function cube(match, p, q, foe, now) {
    if ((p.totalMaterials || 0) < 10) return false;
    const z = zOf(q), B = Builds.gridBase(match, q.x, q.y, z), gx = Builds.tileOf(q.x), gy = Builds.tileOf(q.y), lvl = Builds.bodyLvl(z, B);
    const dx = foe ? foe.x - q.x : 1, dy = foe ? foe.y - q.y : 0;
    const f = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
    const mat = Builds.pickMat(p, 'box', Phase.stage(match));
    if (!mat) return false;
    for (const s of [f, (f + 1) % 4, (f + 3) % 4, (f + 2) % 4])
        if (!Builds.has(match, 'wall', gx, gy, lvl, s, B) && Builds.place(match, p, 'wall', gx, gy, lvl, s, mat, B, now)) return true;
    if (!['floor', 'cone', 'ramp'].some(t => Builds.has(match, t, gx, gy, lvl + 1, 0, B)) && Builds.place(match, p, 'floor', gx, gy, lvl + 1, 0, mat, B, now)) return true;
    return false;
}
export const covers = (p) => !!p.teammate && !p.isHuman && ks(p) > 0.25;
