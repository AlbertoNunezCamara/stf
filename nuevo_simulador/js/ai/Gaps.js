// ===================== ABRIRSE PASO EN LAS ZONAS FINALES =====================
// En las últimas zonas todo está lleno de construcciones y el que llega tarde se queda fuera rompiendo
// paredes mientras le come la tormenta. Los que leen bien la partida lo ven venir:
//  · eligen por qué lado entrar contando lo que hay construido por el camino: el hueco menos construido
//    (sin dar un rodeo que cueste más que romper)
//  · si está todo lleno, salen antes
//  · y andando, si delante hay un muro de otro, se desvían al carril libre antes de chocar con él
//
// Estado: b.gap = { key, da (cuánto se abre de su lado), load, until }, b.lane = { a, until }

import * as Builds from '../Builds.js';
import { World } from '../World.js';
import * as Phase from './Phase.js';

const T = 0.5, st = Builds.stat;
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const dbg = (k) => { const D = globalThis.__bfDbg; if (D) D[k] = (D[k] || 0) + 1; };
export const wit = (p) => (st(p, 'positioning') * 0.5 + st(p, 'survival') * 0.25 + st(p, 'gameSense') * 0.25);

// Casillas con construcciones (se rehace cada medio segundo, igual para todos)
const cache = new WeakMap();
function tiles(match, now) {
    let C = cache.get(match);
    if (C && now - C.t < 500 && now >= C.t) return C.list;
    const M = new Map();
    for (const q of match.builds || []) {
        if (!(q.hp > 0) || q.static) continue;
        const k = q.gx * 1000 + q.gy;
        let c = M.get(k);
        if (!c) M.set(k, c = { x: (q.gx + 0.5) * T, y: (q.gy + 0.5) * T, n: 0, owner: q.owner, team: q.team });
        c.n += q.kind === 'wall' ? 1 : 0.6;
    }
    cache.set(match, C = { t: now, list: [...M.values()] });
    return C.list;
}

// Cuánto hay construido (por otros) entre (x0, y0) y (x1, y1): ~1 por casilla que pisa el camino, 0,3 las de al lado
export function load(match, p, x0, y0, x1, y1, now) {
    const dx = x1 - x0, dy = y1 - y0, L2 = dx * dx + dy * dy || 1e-6;
    let v = 0;
    for (const c of tiles(match, now)) {
        if (c.owner === p.id || (p.team != null && c.team === p.team)) continue;
        const f = ((c.x - x0) * dx + (c.y - y0) * dy) / L2;
        if (f < 0 || f > 1.05) continue;
        const d = hyp(c.x, c.y, x0 + dx * f, y0 + dy * f);
        if (d < 1.1) v += (d < 0.45 ? 1 : 0.3) * Math.min(1.5, 0.5 + c.n * 0.35);
    }
    return v;
}

// Brain.wantRotation: el sitio elegido, corrido alrededor de la zona hasta el lado con menos construcciones
export function side(match, p, b, key, zx, zy, zr, tx, ty, now) {
    const w = wit(p);
    if (Phase.stage(match) < 3 || w < 0.12 || !World.ready) return { x: tx, y: ty, load: 0 };
    const at = (da) => { const c = Math.cos(da), s = Math.sin(da), x = tx - zx, y = ty - zy; return { x: zx + x * c - y * s, y: zy + x * s + y * c }; };
    let G = b.gap;
    if (!G || G.key !== key || now > G.until) {
        const d0 = hyp(p.x, p.y, tx, ty), prev = G && G.key === key ? G.da : 0;
        let best = null;
        for (const da of w > 0.45 ? [0, 0.45, -0.45, 0.9, -0.9, 1.5, -1.5, 2.2, -2.2] : [0, 0.6, -0.6, 1.2, -1.2]) {
            const q = at(da);
            if (!World.isWalkable(q.x, q.y) || q.x < 1 || q.y < 1 || q.x > 99 || q.y > 99) continue;
            const l = load(match, p, p.x, p.y, q.x, q.y, now);
            // (en unidades de camino: romper una casilla cuesta como andar ~1,2 más)
            const cost = Math.max(0, hyp(p.x, p.y, q.x, q.y) - d0) + l * (0.5 + w * 0.9) + Math.abs(da) * 0.25 + (da === prev ? -0.8 : 0) + (1 - w) * Math.random() * 1.5;
            if (!best || cost < best.cost) best = { cost, da, load: l };
        }
        const l0 = load(match, p, p.x, p.y, tx, ty, now);
        if (!best) best = { da: 0, load: l0 };
        if (best.da && best.da !== prev) dbg('HUECO otro lado (' + (l0 - best.load > 2 ? 'mucho' : 'algo') + ' mas libre)');
        G = b.gap = { key, da: best.da, load: best.load, until: now + 2200 + Math.random() * 600 };
    }
    const q = at(G.da);
    return { x: q.x, y: q.y, load: G.load };
}

// ms que sale antes por lo lleno que está hasta el camino más libre
export function early(p, l) {
    const ms = Math.min(9000, Math.max(0, l - 0.8) * 1400) * (0.25 + wit(p) * 0.75);
    if (ms > 1500) dbg('HUECO sale antes');
    return ms;
}

// Andando hacia (move): si delante hay algo de otro, se abre al carril libre antes de chocar
export function lane(match, p, b, move, now) {
    if (!move || Phase.stage(match) < 3 || !World.ready || World.isIndoor(p.x, p.y) || p.isBoxed || p._mantle || p.airborne) return move;
    const d = hyp(p.x, p.y, move.x, move.y);
    if (d < 0.8) return move;
    const w = wit(p), z = (typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y)), s = match.storm;
    const a0 = Math.atan2(move.y - p.y, move.x - p.x), R = Math.min(d, 1 + w * 1.6);
    const at = (a) => ({ x: p.x + Math.cos(a) * R, y: p.y + Math.sin(a) * R });
    const blocked = (q) => {
        if (!World.walkLine(p.x, p.y, q.x, q.y)) return true;
        const h = Builds.segmentHit(match, p.x, p.y, z + 1, q.x, q.y, z + 1, now);
        return !!(h && !Builds.isMine(h.piece, p));
    };
    let L = b.lane;
    if (L && now < L.until) {
        const q = at(a0 + L.a);
        if (L.a === 0) return move;
        if (!blocked(q)) return q;
    }
    b.lane = { a: 0, until: now + 220 + (1 - w) * 500 };
    if (!blocked(at(a0))) return move;
    const pref = L && L.a ? Math.sign(L.a) : (p.id % 2 ? 1 : -1);
    for (const k of w > 0.35 ? [0.35, 0.7, 1.05, 1.4] : [0.5, 1]) for (const sg of [pref, -pref]) {
        const q = at(a0 + k * sg);
        if (blocked(q) || (!p.inStorm && hyp(q.x, q.y, s.x, s.y) > s.radius - 0.2)) continue;
        b.lane = { a: k * sg, until: now + 700 };
        dbg('HUECO carril libre');
        return q;
    }
    dbg('HUECO sin carril');
    return move;
}
