// ===================== DE CUBO EN CUBO =====================
// En las zonas finales el que sabe no corre entre paredes sueltas: se hace la casilla de al lado entera, pasa a
// ella editando y cierra detrás. Pone lo que haga falta: las piezas que ya hay (de quien sean) también le
// tapan, y según lo que le quede de materiales tapa los cuatro lados o solo los que dan a alguien. Si le cortan
// el paso, tira por otro lado. Y aguantando, si le spamean la casilla, se pasa a la de al lado en vez de
// quedarse reponiendo la misma pared.
//
// Estado: p._cw = { gx, gy (de dónde sale), dir, tx, ty (a la que va), t0, go, base, lvl, bad (lados cortados), x, y }

import * as Builds from '../Builds.js';
import { World } from '../World.js';
import * as Phase from './Phase.js';
import * as Thrift from './Thrift.js';
import * as High from './High.js';
import * as Danger from './Danger.js';

const st = (p, k) => Builds.stat(p, k), rnd = Math.random, T = Builds.TILE, H = Builds.LEVEL_H;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
const mid = (g) => (g + 0.5) * T;
const dbg = (k) => { const D = globalThis.__bfDbg; if (D) D[k] = (D[k] || 0) + 1; };
export const skill = (p) => clamp(st(p, 'build') * 0.6 + st(p, 'positioning') * 0.4);
export const active = (p, now) => !!(p._cw && now < p._cw.until);
const stop = (p, now, wait) => { p._cw = null; p._cwCd = now + wait; return null; };

const wallAt = (match, gx, gy, lvl, dir, base) => {
    const [ox, oy] = Builds.DIRS[dir];
    for (const q of Builds.piecesAt(match, gx, gy)) if (q.kind === 'wall' && q.lvl === lvl && (q.base || 0) === base && q.hp > 0
        && ((q.gx === gx && q.gy === gy && q.dir === dir) || (q.gx === gx + ox && q.gy === gy + oy && q.dir === (dir + 2) % 4))) return q;
    return null;
};

// Lado por el que seguir hacia (x, y): el que más acerca, sin muros de otros ni sitios donde no se puede
function side(match, p, x, y, C, now) {
    const gx = Builds.tileOf(p.x), gy = Builds.tileOf(p.y), dx = x - mid(gx), dy = y - mid(gy), D = Math.hypot(dx, dy) || 1, pz = zOf(p), s = match.storm;
    const base = Builds.gridBase(match, p.x, p.y, pz), lvl = Builds.bodyLvl(pz, base), up = pz - World.heightAt(p.x, p.y) > 2.5;
    let best = -1, bv = -0.35;
    for (let k = 0; k < 4; k++) {
        const [ox, oy] = Builds.DIRS[k], nx = mid(gx + ox), ny = mid(gy + oy);
        if (!World.isWalkable(nx, ny) || World.isWater(nx, ny) || World.isIndoor(nx, ny)) continue;
        if (!up && Math.abs(World.heightAt(nx, ny) - pz) > 1.8) continue;
        if (hyp(nx, ny, s.x, s.y) > s.radius - 0.2) continue;
        const w = wallAt(match, gx, gy, lvl, k, base);
        let v = (dx * ox + dy * oy) / D;
        if (w && !Builds.isMine(w, p)) v -= 1.2;                    // (hay que tirarla: mejor por otro lado)
        if (C && C.bad && C.bad[k] > now) v -= 1.2;
        if (Builds.piecesAt(match, gx + ox, gy + oy).some(q => (q.kind === 'ramp' || q.kind === 'cone') && q.lvl === lvl && q.hp > 0)) v -= 0.9;   // (una rampa o un cono en medio)
        if (match.alivePlayers.some(o => o !== p && !o.isKnocked && Builds.tileOf(o.x) === gx + ox && Builds.tileOf(o.y) === gy + oy && Math.abs(zOf(o) - pz) < 3)) v -= 1;   // (ocupada)
        if (v > bv) { bv = v; best = k; }
    }
    return best < 0 ? null : { k: best, gx, gy, base, lvl };
}

// Un paso más hacia (x, y): a dónde se mueve ahora, o null si así no se puede (sigue como siempre)
function walk(match, p, x, y, now) {
    let C = p._cw;
    const gx = Builds.tileOf(p.x), gy = Builds.tileOf(p.y);
    if (C && now > C.until) C = null;
    if (C && C.go) {
        const cx = mid(C.tx), cy = mid(C.ty);
        if (gx === C.tx && gy === C.ty && hyp(p.x, p.y, cx, cy) < 0.18) { dbg('CUBO pasa'); C.n++; C = p._cw = { bad: C.bad, n: C.n }; }
        else if ((gx !== C.gx || gy !== C.gy) && !(gx === C.tx && gy === C.ty)) C = p._cw = { bad: C.bad, n: C.n, fail: C.fail };   // (se ha ido a otra casilla: sigue desde ahí)
        else if (now - C.go > 2300 + (1 - skill(p)) * 1800) { C.bad[C.dir] = now + 6000; dbg('CUBO no pasa'); C = p._cw = { bad: C.bad, n: C.n, fail: (C.fail || 0) + 1 }; if (C.fail >= 2) return stop(p, now, 3000); }
        else { C.until = now + 700; return { x: cx + Builds.DIRS[C.dir][0] * 0.2, y: cy + Builds.DIRS[C.dir][1] * 0.2 }; }   // (un poco más allá: no llega frenando)
    }
    if (!C || C.tx === undefined) {
        const s = side(match, p, x, y, C, now);
        if (!s) return stop(p, now, 2500);
        const [ox, oy] = Builds.DIRS[s.k];
        C = p._cw = { gx, gy, dir: s.k, tx: gx + ox, ty: gy + oy, base: s.base, lvl: s.lvl, t0: now, go: 0, bad: (C && C.bad) || [0, 0, 0, 0], n: (C && C.n) || 0, fail: (C && C.fail) || 0, todo: null, until: 0 };
        C.todo = list(match, p, C, now);
    }
    C.until = now + 700;
    // (con todo puesto, o si no caben o tarda demasiado, pasa)
    if (!C.todo.length || now - C.t0 > 700 + (1 - skill(p)) * 900) { C.go = now; return { x: mid(C.tx) + Builds.DIRS[C.dir][0] * 0.2, y: mid(C.ty) + Builds.DIRS[C.dir][1] * 0.2 }; }
    return hyp(p.x, p.y, mid(gx), mid(gy)) > 0.08 ? { x: mid(gx), y: mid(gy) } : { x: p.x, y: p.y };
}

// Piezas que le faltan a la casilla de al lado
function list(match, p, C, now) {
    const pz = zOf(p), out = [], has = (k, l, d = 0) => Builds.has(match, k, C.tx, C.ty, l, d, C.base), x = mid(C.tx), y = mid(C.ty);
    const m = p.totalMaterials || 0, rich = Thrift.may(match, p, now, 1.3) && (m > (p._matReserve || 0) + 170 || (Phase.stage(match) >= 6 && m > 130));
    const w = [0, 0, 0, 0];
    let above = 0;
    for (const f of Danger.threats(p, p.brain, now)) {
        const d = hyp(f.x, f.y, x, y);
        if (d > 7 || f.w < 0.35) continue;
        const v = f.w * (1 - d / 9);
        for (let k = 0; k < 4; k++) w[k] += v * Math.max(0, ((f.x - x) * Builds.DIRS[k][0] + (f.y - y) * Builds.DIRS[k][1]) / (d || 1) - 0.3);
        if (f.z - pz > 2.5) above += v;
    }
    const fl = Builds.feetLvl(pz, C.base), sup = Math.max(World.heightAt(x, y), Builds.surfaceAt(match, x, y, pz + 0.5));
    if (sup < pz - 2.2 && !has('floor', fl)) out.push({ kind: 'floor', lvl: fl, dir: 0 });
    const back = (C.dir + 2) % 4, sides = [0, 1, 2, 3].filter(k => k !== back && !has('wall', C.lvl, k) && (rich || w[k] > 0.12)).sort((a, c) => w[c] - w[a]);
    for (const k of sides.slice(0, rich ? 3 : 2)) out.push({ kind: 'wall', lvl: C.lvl, dir: k });
    if ((above > 0.12 || rich) && !['floor', 'cone', 'ramp'].some(k => has(k, C.lvl + 1))) out.push({ kind: 'floor', lvl: C.lvl + 1, dir: 0 });
    return out;
}

// Buildfight.tick: la siguiente pieza. true: se encarga él (Builds.think no pone nada más)
export function build(match, p, now) {
    const C = p._cw;
    if (!C || now > C.until || !C.todo) return false;
    if (C.go || !C.todo.length) return true;
    const mat = Builds.pickMat(p, 'box', Phase.stage(match));
    if (!mat) { C.todo = []; return true; }
    const o = C.todo[0];
    if (Builds.has(match, o.kind, C.tx, C.ty, o.lvl, o.dir, C.base)) { C.todo.shift(); return true; }
    if (Builds.place(match, p, o.kind, C.tx, C.ty, o.lvl, o.dir, mat, C.base, now)) {
        C.todo.shift(); C.miss = 0; dbg('CUBO pieza');
        p.buildAction = 'De cubo en cubo'; p.buildActionAt = now;
        p._buildCd = now + 60 + (1 - st(p, 'build')) * 260 + rnd() * 40;
    } else if ((C.miss = (C.miss || 0) + 1) > 6) { C.miss = 0; C.todo.shift(); }   // (no cabe: sin ella)
    return true;
}

const fit = (match, p, now) => World.ready && !p.isHuman && High.isLate(match) && !p.inStorm && !p._ninety && !p._bf && !p._mantle && !p.airborne && !p._fall && !p.isHealing && !p.isShockwaving
    && now >= (p._cwCd || 0) && (p.totalMaterials || 0) >= 50 && !World.isIndoor(p.x, p.y);
function wants(p, b, now, k) {
    const W = b.cwOk;
    if (W && now < W.until) return W.yes;
    const s = skill(p);
    b.cwOk = { until: now + 5000 + rnd() * 3000, yes: s > 0.12 && rnd() < 0.3 + s * 1.05 + k };
    return b.cwOk.yes;
}
// ¿Alguien que le pueda dar? (cerca, o le están disparando)
const heat = (p, b, now) => (p.lastThreat && now - (p.lastThreatTime || 0) < 3000 ? 1 : 0) + Danger.threats(p, b, now).reduce((n, f) => n + (f.w >= 0.4 && hyp(f.x, f.y, p.x, p.y) < 5.5 ? f.w : 0), 0);

// Brain.act, rotando: por dentro de sus cubos si hay gente cerca y le da tiempo
// edge(x, y): ms hasta que llega ahí la tormenta
export function rotate(match, p, b, r, now, edge) {
    if (!fit(match, p, now)) return null;
    const d = hyp(p.x, p.y, r.x, r.y), s = skill(p);
    // (le da tiempo a ir así: ni donde está ni por el camino le alcanza la tormenta. Cuenta lo que está avanzando de
    // verdad: si entre montar, editar y gente en medio va más lento de lo que pensaba, sale corriendo antes)
    const on = active(p, now), V = on && p._cwV ? p._cwV : (p._cwV = { x: p.x, y: p.y, t: now }), el = now - V.t;
    const pace = el > 2000 ? clamp(hyp(p.x, p.y, V.x, V.y) / el * 1000, 0.08, 0.3 + s * 0.12) : 0.24 + s * 0.08;
    const roll = Phase.isMoving(match) && match.phaseState === 'CLOSING' ? 2500 : 0;   // (la zona viene detrás y no espera)
    const spare = (on ? 3000 : 5500) + roll, at = (k) => edge(p.x + (r.x - p.x) * k, p.y + (r.y - p.y) * k) - d * k / pace * 1000;
    if (d < 0.4 || edge(p.x, p.y) < spare || at(0.35) < spare || at(1) < spare) { if (on) { dbg('CUBO deja: no llega'); stop(p, now, 5000); } return null; }
    if (on) return walk(match, p, r.x, r.y, now);
    // (materiales para llegar así y que le queden para la siguiente: cada casilla son unos 60. Si está lejos, primero
    // corre, y de cubo en cubo solo lo último)
    if (d > 9 || (p.totalMaterials || 0) < Math.min(260, d / T * 14) || (Phase.stage(match) <= 5 && (p.totalMaterials || 0) - d / T * 40 < 60 + s * 60)) return null;
    if (heat(p, b, now) < 0.4 || !Thrift.may(match, p, now, 1.35) || !wants(p, b, now, 0)) return null;
    if (!p._cw) { dbg('CUBO rota'); say(b, now, 'Rota de cubo en cubo: hace la casilla de al lado, pasa y cierra'); }
    return walk(match, p, r.x, r.y, now);
}
// Brain.act, aguantando: le tiran la casilla una y otra vez → se pasa a la de al lado, lejos del que spamea
export function dodge(match, p, b, now, safe) {
    const S = p._sp;
    let M = b.cwTo;
    if (M && now > M.until) M = b.cwTo = null;
    if (!M) {
        // (le acaban de tirar dos piezas, o una de las suyas está a punto de caer)
        const gone = S && now - S.t < 1200 && S.n >= 2;
        const w = gone ? null : Builds.piecesAt(match, Builds.tileOf(p.x), Builds.tileOf(p.y)).find(q => q.kind === 'wall' && !q.static && q.hitAt && now - q.hitAt < 700 && q.hp > 0 && q.hp < 70 && Builds.isMine(q, p));
        if ((!gone && !w) || !fit(match, p, now) || !wants(p, b, now, 0.1)) return null;
        const wc = w && Builds.pieceCenter(w), e = wc || (match._byId && match._byId.get(S.by)), a = e ? Math.atan2(p.y - e.y, p.x - e.x) : rnd() * Math.PI * 2;
        for (const da of rnd() < 0.5 ? [1, -1, 0] : [-1, 1, 0]) {   // (mejor de lado: detrás le sigue viendo igual)
            const x = p.x + Math.cos(a + da) * T * 1.4, y = p.y + Math.sin(a + da) * T * 1.4;
            if (safe(x, y)) { M = b.cwTo = { x, y, until: now + 3500 }; break; }
        }
        if (!M) return null;
        if (S) S.n = 0;
        dbg('CUBO esquiva spam');
        say(b, now, 'Le spamean la pared: se pasa al cubo de al lado');
    }
    if (hyp(p.x, p.y, M.x, M.y) < 0.4 || !fit(match, p, now)) { b.cwTo = null; p._cw = null; return null; }
    return walk(match, p, M.x, M.y, now);
}
function say(b, now, text) {
    if (b.cwSaid && now - b.cwSaid < 9000) return;
    b.cwSaid = now;
    b.history.unshift({ t: now, text });
    if (b.history.length > 6) b.history.length = 6;
}
