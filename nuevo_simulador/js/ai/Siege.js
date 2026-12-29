// ===================== PRESIONAR AL QUE VA TAPADO =====================
// En el final, ir metido entre paredes no basta: los de alrededor lo aprovechan si ven motivo. Trata igual a
// un bot que al jugador; quién lo hace y lo bien que lo hace depende de sus stats.
//  · SPAM: ráfagas a su pared si le oye curarse, va tocado, le corta el camino o tiene la tormenta detrás (se
//    va a tener que mover). Cada pared que repone el otro le cuesta materiales.
//  · CORTARLE EL TÚNEL: al que rota construido le rompe la pieza de delante de donde va, no la que ya deja
//    atrás; si está a mano, le pone una suya en medio (ai/Control.js).
//  · HUECO AJENO: otro le acaba de romper la pared a uno: el que lo ve dispara por ahí antes de que la reponga.
//  · ENTRARLE AL CUBO: con una ventana (se cura, recarga, sin materiales, tocado) o porque a él le hacen falta
//    los materiales o las curas del otro. De lado, en boxfight (ai/Boxfight.js: le toma la pared y entra); si
//    está encima o debajo, le rompe el techo o el suelo.
//
// Solo cuenta con lo que ve u oye. Estado: b.siege = { id, mode, until }, b.gapSeen (último hueco mirado),
// p._cut = { q, until } (pieza a la que dispara), p._dropIn (hasta cuándo se deja caer dentro)

import { unitsLeft } from '../reloadRules.js';
import * as Builds from '../Builds.js';
import * as Cloak from '../Cloak.js';
import * as Loot from '../Loot.js';
import { World } from '../World.js';
import { BODY } from '../ballistics.js';
import { rangeOf } from './Range.js';
import * as Phase from './Phase.js';
import * as Endgame from './Endgame.js';
import * as Calm from './Calm.js';
import * as Priority from './Priority.js';
import * as High from './High.js';
import * as Control from './Control.js';
import * as Boxfight from './Boxfight.js';
import * as Mags from './Mags.js';
import * as Targets from './Targets.js';
import * as LowHp from './LowHp.js';
import * as Situation from './Situation.js';
import * as Harass from './Harass.js';
import * as Pulse from './Pulse.js';

const st = (p, k) => Builds.stat(p, k), rnd = Math.random;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
const life = (p) => (p.hp || 0) + (p.shield || 0) + (p.extraShield || 0);
const dbg = (k) => { const D = globalThis.__bfDbg; if (D) D[k] = (D[k] || 0) + 1; };
const GOALS = new Set(['ROTATE', 'HOLD', 'IDLE', 'SURGE_POS', 'FARM', 'REGROUP', 'PAIR', 'PAIRBOX', 'WATCH']);
const healsOf = (p) => ['slot3', 'slot4', 'slot5'].reduce((n, s) => n + (p.inventory[s] && Loot.isHeal(p.inventory[s].key) ? p.inventory[s].count || 0 : 0), 0);

function say(b, now, text) {
    if (b.siegeSaid && now - b.siegeSaid < 5000) return;
    b.siegeSaid = now;
    b.history.unshift({ t: now, text });
    if (b.history.length > 6) b.history.length = 6;
}
// Le ve u oye curarse o recargar (lo mismo que alcanza a oír en Brain.perceive)
const ears = (p) => 0.75 + st(p, 'perception') * 0.45;
const healing = (p, m, e, d, now) => !!e.isHealing && (d < 2.4 * ears(p) || (m.seenT && now - m.seenT < 700));
function reloading(p, m, e, d, now) {
    if (m.reloading && m.seenT && now - m.seenT < 900) return true;   // (lo ha visto: Brain.perceive)
    if (d > 2 * ears(p) && !(m.seenT && now - m.seenT < 700)) return false;
    return Mags.reloading(e, now);
}
// Se le han acabado los materiales: le han roto la pared y no la repone
const dry = (match, e, now) => (e.totalMaterials || 0) < 30 && now - ((e._sp && e._sp.t) || 0) < 6000 && Builds.enclosure(match, e).walls < 4;

// Cuánto le hace falta el botín de otro (0..1): materiales para el final o curas
export function hunger(p) {
    const m = p.totalMaterials || 0, want = Math.max(200, (p._matReserve || 0) + 80);
    const hp = life(p);
    return clamp(clamp((want - m) / want) * 0.7 + (healsOf(p) === 0 ? 0.25 + clamp((150 - hp) / 150) * 0.35 : 0));
}

// ---------- jugar por el puesto ----------
// { press, calm }: si le hacen falta bajas, aprieta; si ya está bien puesto (dentro de la zona que viene,
// entero y con materiales), no se mete en lo que no necesita
export function mood(match, p, b, now, inNext) {
    const M = b.mood;
    if (M && now < M.until) return M;
    const S = Situation.read(match, p, now), hp = life(p), closed = match.lobbyType === 'closed';
    const set = inNext(p.x, p.y) && hp >= 120 && (p.totalMaterials || 0) >= Math.min(250, (p._matReserve || 0) + 40);
    const head = st(p, 'survival') * 0.4 + st(p, 'gameSense') * 0.35 + st(p, 'fightPick') * 0.25;
    // (lo que ganan sus puntos con que caigan otros dos sin hacer nada)
    const sc = match.scoring, al = match.reload ? unitsLeft(match) : match.teamsInMatch ? Math.ceil(match.alivePlayers.length / 2) : match.alivePlayers.length, P = (r) => (sc && sc.placements && sc.placements[Math.max(1, r)]) || 0;
    const step = Math.abs(P(al - 2) - P(al)), kill = Math.abs((sc && sc.kill) || 0);
    const pays = clamp(step / Math.max(1, kill * 1.5 + step));
    const calm = clamp((S.safe * 0.6 + (set ? 0.2 + pays * 0.5 + (closed ? 0.15 : 0) : 0)) * (0.35 + head * 0.65)) * (1 - S.risk);
    return (b.mood = { press: S.risk, calm, until: now + 1500 });
}

// Prisa de verdad por moverse (0..1): en el final el plan de rotación siempre va con prisa (sale con mucho margen);
// aquí cuenta el tiempo que le queda de verdad
const hurry = (c, go) => go > 0.8 ? clamp(1 - ((c.slack ?? Infinity) + 1500) / 4000) : clamp(1 - ((c.slack ?? Infinity) + 1500) / 3000);

// ---------- disparos ----------
// Brain.actCore: si no tiene ya a quién disparar. Fija p.shootTarget (o p._cut)
//  H: { edge(x, y): ms hasta que llega la tormenta, inNext(x, y) }
export function tick(match, p, b, now, H) {
    p._cut = null;
    const g = b.goal, inv = p.inventory || {};
    if (p.isHuman || !World.ready || !g || !GOALS.has(g.type) || p.isHealing || p.inStorm || p.inBus || p.isFlying || p._ninety || p._bf || p.isKnocked || p.isReviving || p.isOpeningChest || !(inv.rifle || inv.shotgun)) return;
    // (ya tiene a quién disparar; pero si ese está tapado tras lo suyo y no pensaba romperlo, no está haciendo nada)
    if (p.shootTarget) {
        if (p.shootMode === 'commit' || !High.isLate(match)) return;
        const s = match.sightBetween(p, p.shootTarget, now);
        if (!s.visible || !s.piece || s.piece.static || Builds.isMine(s.piece, p)) return;
    }
    // (rotando con la zona encima no se para a esto: ai/Priority.js)
    if (Priority.busy(match, p, b) && !Harass.careless(match, p, now)) { b.siege = null; return; }
    const K = b.siege;
    if (K && now < K.until && K.id != null) {
        const m = b.mem.get(K.id), e = m && m.ref;
        if (e && e.alive && !e.isKnocked && !e.pendingDeath && now - m.t < 3000 && fire(match, p, b, K, m, e, now)) return;
        rest(p, b, now, true);
        return;
    }
    if (K && K.id != null) { rest(p, b, now, false); if (K.mode === 'rota') b.harassAt = now + (High.isLate(match) || Harass.prey((b.mem.get(K.id) || {}).ref || {}) ? 150 : 350) + (1 - st(p, 'fightPick')) * 500 + rnd() * 350; return; }      // (acaba la ráfaga: se tapa un momento)
    if (gap(match, p, b, now)) return;
    const R = Harass.choose(match, p, b, now, H);                  // a los que llegan rotando (ai/Harass.js)
    if (R) { const m = b.mem.get(R.K.id); b.siege = R.K; say(b, now, R.text); fire(match, p, b, R.K, m, m.ref, now); return; }
    if (K && now < K.until) return;
    b.siege = choose(match, p, b, now, H) || { id: null, until: now + 500 + rnd() * 400 };
}
function rest(p, b, now, failed) {
    b.siege = { id: null, until: now + (failed ? 500 : 700 + (1 - st(p, 'aggression')) * 1100) + rnd() * 700 };
}

// Dispara según el plan. false: ya no hay nada que hacer ahí
function fire(match, p, b, K, m, e, now) {
    const s = match.sightBetween(p, e, now);
    if (!s.visible) return false;
    if (K.mode === 'rota' && !Harass.keep(match, p, K, e, now)) return false;
    if (K.mode === 'gap' && s.piece && !Builds.isMine(s.piece, p)) return false;      // (ya la ha repuesto)
    if (K.mode === 'cut' || (K.mode === 'rota' && K.cut)) {
        const q = ahead(match, p, e, now);
        if (q) { p._cut = { q, id: e.id }; p.shootTarget = null; p.shootMode = null; return true; }
    }
    if (LowHp.care(p) > 0.6) return false;
    p.shootTarget = e; p.shootMode = 'commit'; p._oppSg = now;
    if (p.isFarming) { p.isFarming = false; b.farm = null; }
    return true;
}

// La pieza que le va a tapar medio segundo después (si solo le tapa la de ahora, null: se le dispara a él)
function ahead(match, p, e, now) {
    const vx = (e.vx || 0) * 20, vy = (e.vy || 0) * 20, v = Math.hypot(vx, vy);
    if (v < 0.2) return null;
    const k = Math.min(0.7, v * (0.45 + st(p, 'fightPick') * 0.3)) / v, x = e.x + vx * k, y = e.y + vy * k;
    const hit = Builds.segmentHit(match, p.x, p.y, zOf(p) + BODY.eye, x, y, zOf(e) + BODY.chest, now, null, false, true);
    const q = hit && hit.piece;
    if (!q || q.static || Builds.isMine(q, p) || (p.team != null && q.team === p.team)) return null;
    return q;
}
// Match (bucle de disparos): a la pieza de delante del que rota construido. true = este tick dispara a eso
export function cutShot(match, p, now) {
    const C = p._cut;
    if (!C || p.shootTarget || !p.alive || p.isKnocked || p.isHealing || p.pendingDeath || !(C.q.hp > 0)) return false;
    const c = Builds.pieceCenter(C.q), pz = zOf(p) + BODY.eye;
    if (!World.hasLineOfSight(p.x, p.y, c.x, c.y, pz - World.heightAt(p.x, p.y), c.z - World.heightAt(c.x, c.y))) return false;
    const hit = Builds.segmentHit(match, p.x, p.y, pz, c.x, c.y, c.z, now, null, false, true);
    if (hit && hit.piece !== C.q) return false;
    match.shootBuild(p, C.q, now);
    p.buildAction = 'Le corta el túnel'; p.buildActionAt = now;
    return true;
}

// Otro le ha roto la pared a uno: ¿lo ve y dispara por el hueco?
function gap(match, p, b, now) {
    const L = Control.gapsOf(match);
    if (!L || !L.length) return false;
    const wit = st(p, 'fightPick') * 0.4 + st(p, 'gameSense') * 0.3 + st(p, 'perception') * 0.3;
    const lag = 170 + (1 - st(p, 'reflexes')) * 330;
    for (let i = L.length - 1; i >= 0; i--) {
        const G = L[i], age = now - G.t;
        if (age > 1500) break;
        if (age < lag || G.id <= (b.gapSeen || 0) || G.by === p.id) continue;
        b.gapSeen = G.id;                                           // (cada hueco lo valora una vez)
        if (hyp(G.x, G.y, p.x, p.y) > rangeOf('RIFLE') * 0.8) continue;
        for (const m of b.mem.values()) {
            const e = m.ref;
            if (!e.alive || e.isKnocked || (p.team != null && e.team === p.team) || m.by === 'intuición' || now - m.t > 4000 || Cloak.hides(e, p, now) || hyp(e.x, e.y, G.x, G.y) > 0.7 || Math.abs(zOf(e) - G.z) > 4) continue;
            if (rnd() > 0.2 + wit * 0.65 + st(p, 'aggression') * 0.15 - LowHp.care(p) * 0.6) return false;
            const s = match.sightBetween(p, e, now);
            if (!s.visible || (s.piece && !(Builds.isMine(s.piece, p) && st(p, 'build') > 0.55))) return false;
            b.siege = { id: e.id, mode: 'gap', until: now + 900 + st(p, 'aggression') * 700 };
            dbg('ASEDIO hueco ajeno');
            say(b, now, `Le han roto la pared a ${e.nombre}: dispara por el hueco`);
            return fire(match, p, b, b.siege, m, e, now);
        }
    }
    return false;
}

// A quién y para qué. Antes del final, solo a quien tiene cerca y le está regalando la ocasión
function choose(match, p, b, now, H) {
    const late = High.isLate(match), stg = Phase.stage(match), c = b.ctx || {}, hp = life(p);
    if (hp < 70 || (stg < 2 && match.lobbyType === 'closed')) return null;
    const am = p._ammo || {}, res = p.ammoReserve || {}, inv = p.inventory;
    const bullets = (am.RIFLE || 0) + (res.RIFLE || 0) + (inv.rifle && inv.rifle.type === 'PISTOL' ? 60 : 0);
    const agr = clamp(st(p, 'aggression') + (b.tilt || 0) * 0.3), wit = st(p, 'fightPick') * 0.5 + st(p, 'gameSense') * 0.5;
    const M = mood(match, p, b, now, H.inNext), need = hunger(p), rot = c.rot;
    const go = rot && hyp(p.x, p.y, rot.x, rot.y), urg = clamp(1 - (H.edge(p.x, p.y) - 1000) / 4500);   // (disparar andando no le frena: solo cuenta la tormenta encima)
    // (mientras quepan todos, abrir el cubo para darle a uno es enseñarse a los demás: se aguanta para lo último)
    const still = late && Phase.roomy(match) ? Calm.peace(match, p, now) : 0;
    let best = null, bv = 0;
    for (const m of b.mem.values()) {
        const e = m.ref;
        if (!e || !e.alive || e.isKnocked || e.pendingDeath || e.inBus || e.isFlying || (p.team != null && e.team === p.team) || m.by === 'intuición' || now - m.t > 2500 || Cloak.hides(e, p, now)) continue;
        const d = hyp(p.x, p.y, e.x, e.y);
        if (d > (late ? 7 : 4) || (bullets < 25 && !(inv.shotgun && d < 2.5))) continue;
        const s = match.sightBetween(p, e, now);
        if (!s.visible || !s.piece || s.piece.static) continue;    // (al descubierto: eso ya lo decide Brain)
        // (desde su caja: tiene que editar para asomarse; el que no sabe, no se mete en eso)
        const own = Builds.isMine(s.piece, p);
        if (own && st(p, 'build') < 0.35) continue;
        if (!own && p.team != null && s.piece.team === p.team) continue;
        const est = m.hpEst != null ? m.hpEst : 170, heal = healing(p, m, e, d, now);
        const mv = Math.hypot(e.vx || 0, e.vy || 0) * 20;
        // (en su camino: entre él y donde quiere ir)
        let way = 0;
        if (rot && go > 1) { const f = ((e.x - p.x) * (rot.x - p.x) + (e.y - p.y) * (rot.y - p.y)) / (go * go); if (f > 0 && f < 1.1 && hyp(e.x, e.y, p.x + (rot.x - p.x) * f, p.y + (rot.y - p.y) * f) < 1) way = 1; }
        const storm = late && H.edge(e.x, e.y) < 9000 ? 1 : 0;
        const cut = late && mv > 0.25 && d < 6;
        // (rotando con prisa solo le molesta el que tiene en medio)
        if (urg > (way ? 0.75 : 0.45) || (b.goal.type === 'ROTATE' && go > 2.5 && !way && d > 3.5 && !storm)) continue;
        let v = (late ? 0.3 : -0.3) + agr * 0.22 + wit * 0.14
            + (heal ? 0.32 : 0) + (est < 100 ? 0.28 : est < 150 ? 0.12 : 0) + way * 0.2 + storm * (0.1 + wit * 0.15) + (cut ? 0.08 + wit * 0.2 : 0)
            + need * 0.15 + M.press * 0.25 - M.calm * 0.22 + (e.shootTarget === p ? 0.1 : 0)
            - (own ? 0.14 : 0) - (d / 7) * 0.2 - Targets.focusOn(match, e, p, now) * 0.1 - (hp < 110 ? 0.3 : hp < 150 ? 0.08 : 0);
        // (los que eligen bien miran lo que cuesta tirar esa pared)
        if (!own) v -= clamp((Targets.wallSecs(p, s.piece, d) - 1.2) / 3) * 0.2 * (0.4 + wit);
        // (a un humano encajado se le aprieta también a mitad de partida: ai/Harass.js, prey)
        const hum = Harass.prey(e);
        if (!late && !hum && !(heal || est < 100)) continue;
        if (hum) v += late ? 0.1 : 0.15;
        v -= still * (hum ? 0.3 : 1) * (way || est < 60 ? 0.15 : 0.5);
        v += (rnd() - 0.5) * 0.25;
        if (v > bv) { bv = v; best = { m, e, d, heal, est, way, storm, cut, own }; }
    }
    if (!best || rnd() > bv * 1.15) return best ? { id: null, until: now + 600 + rnd() * 700 } : null;
    const { e, m } = best, mode = best.cut && rnd() < 0.35 + wit * 0.65 ? 'cut' : 'spam';
    const K = { id: e.id, mode, until: now + 1500 + agr * 1600 + (best.heal ? 700 : 0) + (best.own ? 900 : 0) };   // (tras la suya: abrirla lleva un momento)
    dbg('ASEDIO ' + mode + ' por ' + (best.heal ? 'curarse' : best.est < 100 ? 'tocado' : best.storm ? 'tormenta' : best.way ? 'camino' : 'cerca'));
    say(b, now, mode === 'cut' ? `${e.nombre} rota construido: le corta el túnel` : `Spamea la pared de ${e.nombre}: ${best.heal ? 'se está curando' : best.est < 100 ? 'va tocado' : best.storm ? 'tiene la tormenta detrás' : best.way ? 'le corta el paso' : 'que gaste materiales'}`);
    fire(match, p, b, K, m, e, now);
    return K;
}

// ---------- entrarle al cubo ----------
// Brain.think: la pelea de meterse en su caja, si hay ventana
export function goals(match, p, b, c, add, now, H) {
    const late = High.isLate(match);
    if (!World.ready || Phase.stage(match) < 2 || c.inStorm || !p.inventory || !(p.inventory.shotgun || p.inventory.rifle)) return;
    const L = Boxfight.level(p), hp = life(p), need = hunger(p);
    if (hp < (b.raid ? 60 : 90) || c.mats < 30 || L + st(p, 'aggression') * 0.3 < 0.2) return;
    // (antes del final, solo los que saben, enteros y con tiempo; ver abajo: uno solo, cerca y con una ventana clara)
    if (!late && !b.raid && (L < 0.4 || hp < 140 || c.mats < 120 || H.edge(p.x, p.y) < 14000)) return;
    const urg = hurry(c, c.rot ? hyp(p.x, p.y, c.rot.x, c.rot.y) : 0);
    // (ya pegado a su cubo, solo le saca de ahí la tormenta encima)
    const in0 = b.raid && now - b.raid.t < 1500 && H.edge(p.x, p.y) > 4500;
    if (urg > 0.6 && !in0) return;
    const mate = p.teammate && p.teammate.alive ? p.teammate : null;
    if (mate && (mate.isKnocked || (mate.isHuman && hyp(mate.x, mate.y, p.x, p.y) > 3))) return;
    const M = mood(match, p, b, now, H.inNext), pick = st(p, 'fightPick'), agr = st(p, 'aggression'), pz = zOf(p);
    let best = null, bv = 0;
    // (metido ya en ello no lo deja a medias porque el otro acabe de curarse: unos segundos, y si no sale lo deja un rato)
    let R = b.raid;
    if (R && now - R.t > 1500) { b.raidCd = { id: R.id, until: now + 6000 }; R = b.raid = null; }
    if (R && now - R.t0 > 11000) { b.raidCd = { id: R.id, until: now + 9000 }; R = b.raid = null; }
    for (const m of b.mem.values()) {
        const e = m.ref;
        if (!e || !e.alive || e.isKnocked || (p.team != null && e.team === p.team) || m.by === 'intuición') continue;
        if (Cloak.hides(e, p, now)) continue;                       // (se ha hecho invisible: no sabe dónde está)
        const on = !!(R && R.id === e.id);
        if (now - m.t > (on ? 5000 : 3000)) continue;
        if (b.raidCd && b.raidCd.id === e.id && now < b.raidCd.until) continue;
        const d = hyp(p.x, p.y, e.x, e.y), dz = zOf(e) - pz;
        if (d > (on ? 4.5 : 3 + need * 2) || Math.abs(dz) > 6.5 || (Math.abs(dz) > 2.5 && d > 1.6)) continue;
        if (Builds.enclosure(match, e).walls < 2 && !e.isBoxed) continue;
        const heal = healing(p, m, e, d, now), rel = reloading(p, m, e, d, now), dr = dry(match, e, now), est = m.hpEst != null ? m.hpEst : 170;
        const open = now - ((e._sp && e._sp.t) || 0) < 1500;           // (le acaban de romper una pared)
        const win = (heal ? 0.32 : 0) + (rel ? 0.24 : 0) + (dr ? 0.3 : 0) + (open ? 0.1 : 0) + (est < 60 ? 0.38 : est < 100 ? 0.26 : est < 150 ? 0.08 : 0);
        // (el que construye mejor que casi todos no necesita que se despiste: le toma la pared y edita)
        const hum = Harass.prey(e);
        if (!hum && !late && !on) continue;                             // (entre bots, solo en el final)
        const bold = hum && d < 2.5 && hp >= 140 ? clamp((L - 0.45) / 0.55) * (0.5 + agr * 0.5) : 0;
        if (win < 0.08 && need < 0.5 && bold < 0.2 && !on) continue;
        let near = 0;
        for (const o of b.mem.values()) if (o !== m && o.ref.alive && !o.ref.isKnocked && o.by !== 'intuición' && now - o.t < 3000 && (p.team == null || o.ref.team !== p.team) && hyp(o.x, o.y, e.x, e.y) < 3) near++;
        if (!late && !on && (near || (win < 0.24 && bold < 0.45))) continue;
        const easy = near < 2 ? 1 - bold * (near ? 0.4 : 0.8) : 1;       // (solo en su caja y él construye mejor: guardarse no le da nada)
        let v = 0.28 + (on ? 0.35 : 0) + win + bold * 0.25 + need * 0.3 + L * 0.3 + agr * 0.18 + clamp((hp - est) / 200, -0.3, 0.3) * 0.5 + (p.inventory.shotgun ? 0.08 : -0.3)
            - near * (0.03 + pick * 0.06) - M.calm * 0.35 * easy + M.press * 0.25 - urg * 0.4 - (Phase.roomy(match) ? Calm.peace(match, p, now) * 0.4 * easy : 0) - (d / 5) * 0.15 - (H.edge(e.x, e.y) < 7000 ? 0.3 : 0);
        // (se decide: solo o casi solo en su caja, él entero, con materiales y mejor constructor. Va, no se lo queda pensando)
        if (hum && !on && near < 2 && hp >= 140 && hp > est - 20 && c.mats >= 100 && H.edge(e.x, e.y) > 9000 && Pulse.held(p, 'raid' + e.id, clamp(L * 0.45 + agr * 0.2 + win * 0.6 - near * 0.2), 5000, now)) v += 0.45;
        if (on && in0 && H.edge(e.x, e.y) > 3500 && d < 2.6) v = Math.max(v, 1.15 + agr * 0.15 + L * 0.1 - clamp((100 - hp) / 60) * 0.3);
        if (v > bv) { bv = v; best = { e, m, heal, rel, dr, est, need, dz }; }
    }
    if (!best) return;
    const { e } = best;
    const why = best.heal ? `${e.nombre} se está curando: se le mete en el cubo` : best.rel ? `${e.nombre} está recargando: le entra al cubo` : best.dr ? `${e.nombre} no tiene con qué taparse: le entra`
        : best.est >= 100 && best.need <= 0.5 ? `Le toma la pared a ${e.nombre} y le entra` : best.need > 0.5 && best.est >= 100 ? `Le faltan materiales o curas: va a por los de ${e.nombre}` : `${e.nombre} va tocado en su cubo: le entra`;
    add('FIGHT', bv, { target: e, x: e.x, y: e.y, siege: true, why });
}

// Brain.act: va a por el cubo de g.target (cuánto lleva y desde cuándo)
export function raiding(b, g, now) {
    if (!g.siege || !g.target) return;
    const R = b.raid;
    if (R && R.id === g.target.id) R.t = now; else { b.raid = { id: g.target.id, t0: now, t: now }; dbg('ENTRA empieza'); }
}
// Brain.act (pelea): el rival está en su cubo justo encima o debajo. Le rompe el techo y cae dentro, o el suelo
export function vertical(match, p, b, g, now) {
    const e = g.target;
    if (!g.siege || !e || !e.alive || e.isKnocked || Cloak.hides(e, p, now) || p._ninety || p._mantle || (p.inStorm && !Endgame.closing(match))) return null;
    const dz = zOf(e) - zOf(p), d = hyp(p.x, p.y, e.x, e.y);
    if (Math.abs(dz) <= 2.5 || Math.abs(dz) > 7 || d > 2) return null;
    const m = b.mem.get(e.id);
    if (m && now - m.t < 3000) { p.shootTarget = e; p.shootMode = 'commit'; }
    if (dz < 0) p._dropIn = now + 500;
    if (b.raid && !b.raid.v) { b.raid.v = 1; dbg('ASEDIO por ' + (dz < 0 ? 'el techo' : 'el suelo')); say(b, now, dz < 0 ? `Le rompe el techo a ${e.nombre} y cae dentro` : `Le rompe el suelo a ${e.nombre}`); }
    const cx = (Builds.tileOf(e.x) + 0.5) * Builds.TILE, cy = (Builds.tileOf(e.y) + 0.5) * Builds.TILE;
    return { x: cx, y: cy };
}
// A su altura: pegarse a su casilla (desde ahí, el boxfight: ai/Boxfight.js)
export function approach(match, p, b, g, now) {
    const e = g.target;
    if (!g.siege || !e || !e.alive || e.isKnocked || Cloak.hides(e, p, now) || p._bf || p._ninety || p._mantle || (p.inStorm && !Endgame.closing(match)) || Math.abs(zOf(e) - zOf(p)) > 2.5) return null;
    const d = hyp(p.x, p.y, e.x, e.y), m = b.mem.get(e.id);
    if (d > 6 || !m || now - m.t > 3000) return null;
    const s = match.sightBetween(p, e, now);
    if (s.visible) {
        if (!s.piece) return null;                                  // (le tiene a tiro: pelea normal)
        p.shootTarget = e; p.shootMode = 'commit';
    }
    const cx = (Builds.tileOf(e.x) + 0.5) * Builds.TILE, cy = (Builds.tileOf(e.y) + 0.5) * Builds.TILE, dx = p.x - cx, dy = p.y - cy;
    return Math.abs(dx) > Math.abs(dy) ? { x: cx + Math.sign(dx) * Builds.TILE, y: cy } : { x: cx, y: cy + Math.sign(dy) * Builds.TILE };
}
export const dropping = (p, now) => now < (p._dropIn || 0);
