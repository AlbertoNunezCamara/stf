// ===================== EARLY: RUTA DE LOOT Y PLANES =====================
// Nadie bueno cae "a ver qué hay": trae pensada la ruta de su spot (qué cofres, en qué orden y por qué
// escalera) y qué hará si se tuerce. Cuánto de bien pensada la trae depende de su preparación y, un poco,
// de las partidas que lleva en el torneo (la ruta se aprende jugándola); en una final se sabe además quién
// cae dónde y se estudia más. El que no se prepara abre lo que se va encontrando.
//  · Plan A: la ruta buena de su spot (la que más cofres le da andando menos; en dúo, cada uno la suya).
//  · Plan B: hay alguien en la ruta y no le conviene cruzárselo → la misma zona, empezando por el otro lado.
//  · Plan C: se queda sin cofres (se los han quitado o no daban para más) → el sitio de al lado donde no
//    ha caído nadie.
//  · Plan D: le disparan sin arma → los cofres que le alejan de él; ya volverá.
//  · Plan E: el otro ya va armado y él no (o va tocado y sin curas) → da el spot por perdido y se va a otro a tiempo.
//  · Si se reparten el spot (solos con cofres de sobra: ai/Calm.js), su ruta es la de su lado.
//  El que lo traía pensado cambia en el acto; el que no, tarda en reaccionar y elige peor.
//  · Primero el loot: salir un momento a por el mínimo del surge o al Vigía vale, pero contado; con el
//    equipo a medias vuelve a lootear en cuanto lo tiene (o si se alarga).
//
// Los caminos cuentan por dónde se anda de verdad (puertas y escaleras), no en línea recta.
// Estado: b.lr = { k, kind, at, list, alt, side, said }, b.exc = { ms, last, block }
import * as Builds from '../Builds.js';
import * as Loot from '../Loot.js';
import { World } from '../World.js';
import { inZone } from '../spotPairs.js';
import * as Foresee from './Foresee.js';
import * as Surge from './Surge.js';
import * as Calm from './Calm.js';
import * as Phase from './Phase.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const st = Builds.stat, rnd = Math.random;
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);

function note(match, p, b, key, text, now) {
    b.history.unshift({ t: now, text }); if (b.history.length > 6) b.history.length = 6;
    D.say(match, p, key, text, now, 20000);
}
let D = null;
export function init(helpers) { D = helpers; }   // { say, hasGun }

// ---------- distancias andando ----------
// Distancia por dentro desde una casilla a todas las demás del edificio (escaleras incluidas)
function dists(B, from) {
    const C = B._dist || (Object.defineProperty(B, '_dist', { value: new Map(), enumerable: false }), B._dist);
    if (C.has(from)) return C.get(from);
    const n = B.nav.nodes.length, dist = new Float64Array(n).fill(Infinity), done = new Uint8Array(n);
    if (from >= 0) dist[from] = 0;
    for (;;) {
        let u = -1, bd = Infinity;
        for (let i = 0; i < n; i++) if (!done[i] && dist[i] < bd) { bd = dist[i]; u = i; }
        if (u < 0) break;
        done[u] = 1;
        for (const e of B.adj[u]) {
            let l = e.len;                                   // (la escalera, por donde se pisa)
            if (e.via) { l = 0; let a = B.nav.nodes[u]; for (const q of [...e.via.map(v => ({ x: v[0], y: v[1] })), B.nav.nodes[e.to]]) { l += hyp(a.x, a.y, q.x, q.y); a = q; } }
            if (dist[u] + l < dist[e.to]) dist[e.to] = dist[u] + l;
        }
    }
    C.set(from, dist);
    return dist;
}
const place = (o) => {                                       // casa y casilla de un cofre (no se mueve)
    let a = o._acc;
    if (!a || a.x !== o.x || a.y !== o.y) {
        const B = World.buildingAt(o.x, o.y);
        a = { x: o.x, y: o.y, B, node: B ? World._bNode(B, o.x, o.y, typeof o.z === 'number' ? o.z : World.heightAt(o.x, o.y)) : -1 };
        Object.defineProperty(o, '_acc', { value: a, enumerable: false, configurable: true, writable: true });
    }
    return a;
};
// De a ({ x, y, z }) al cofre o: lo que anda de verdad (u.). Infinity si no se llega
export function travel(a, o, A = undefined) {
    const h = hyp(a.x, a.y, o.x, o.y);
    if (!World.ready || !World.buildings) return h;
    const T = place(o);
    const S = A || { B: World.buildingAt(a.x, a.y), node: -2 };
    if (!S.B && !T.B) return h * 1.1;
    if (S.B && S.node === -2) S.node = World._bNode(S.B, a.x, a.y, zOf(a));
    if (S.B && S.B === T.B) return Math.max(h, dists(S.B, S.node)[T.node]);
    // (salir por la puerta que mejor le deje y entrar por la mejor de la otra)
    const outs = S.B ? S.B.nav.doors.map(d => ({ x: d.out[0], y: d.out[1], c: dists(S.B, S.node)[d.node] + 0.4 })) : [{ x: a.x, y: a.y, c: 0 }];
    if (!outs.length) return h * 2;                          // (casa sin puerta: rompe la pared)
    let best = Infinity;
    for (const q of outs) {
        if (!T.B) { best = Math.min(best, q.c + hyp(q.x, q.y, o.x, o.y) * 1.1); continue; }
        for (const d of T.B.nav.doors) best = Math.min(best, q.c + hyp(q.x, q.y, d.out[0], d.out[1]) * 1.1 + 0.4 + dists(T.B, T.node)[d.node]);
    }
    return best;
}
// Lo que le queda de camino a (x, y) por dentro de la casa en la que está, según la ruta que lleva
// (para saber si avanza: por una escalera, en línea recta parece que da vueltas). null si no va por una
export const inside = (B, node) => dists(B, node);
export function left(p, x, y) {
    const R = p._bRoute;
    if (!R || !R.pts.length || R.A !== World.buildingAt(p.x, p.y)) return null;
    let l = 0, a = p;
    for (const q of R.pts) { l += hyp(a.x, a.y, q.x, q.y); a = q; }
    return l + hyp(a.x, a.y, x, y);
}

// ---------- equipo ----------
// 0..1: las dos armas, curas, vida y materiales. Con menos de FULL no da el loot por terminado
const FULL = 0.85, OK = 0.62;
export function kit(p) {
    const inv = p.inventory || {};
    let heals = 0;
    for (const k of ['slot3', 'slot4', 'slot5']) if (inv[k] && inv[k].count > 0 && Loot.isHeal(inv[k].key)) heals++;
    return (inv.rifle ? 0.27 : 0) + (inv.shotgun ? 0.23 : 0) + Math.min(2, heals) * 0.12
        + clamp(((p.hp || 0) + (p.shield || 0) - 100) / 80) * 0.13 + clamp((p.totalMaterials || 0) / 250) * 0.13;
}
export const lacking = (p) => kit(p) < FULL;
// 0..1: lo que le falta (0: va equipado). Vale en cualquier fase: al que le falta algo, abre cofres también en mid y late
export const short = (p) => clamp((FULL - kit(p)) / FULL);
// Con tiempo de sobra no deja su ruta a medias aunque ya vaya equipado (mejores armas, más curas)
export function onRoute(match, p) {
    const R = p.brain && p.brain.lr;
    return !!(R && R.k > 0.45 && R.list.length && R.kind !== 'C' && Phase.lootLeft(match) > 0);
}
// Ganas de más por no tener el equipo hecho (Brain: LOOT)
export function want(match, p) {
    if (Phase.stage(match) > 1) return 0;
    return clamp((FULL - kit(p)) / FULL) * (0.25 + st(p, 'preparation') * 0.2) + (onRoute(match, p) ? 0.1 + st(p, 'preparation') * 0.12 : 0);
}

// ---------- la ruta ----------
const games = (p) => (p.globalPlayer && p.globalPlayer.gamesPlayed) || 0;
// Lo que se sabe su spot (0..1): preparado de casa o a base de jugarlo
export const know = (match, p) => clamp(st(p, 'preparation') * (match.lobbyType === 'closed' ? 0.9 : 0.8) + Math.min(1, games(p) / 8) * 0.15 * (0.5 + st(p, 'gameSense')));

// (las casas de un pueblo ocupan más que su zona lógica: manda el spot del cofre)
export const mine = (p, ch) => !!ch.spot && (ch.spot === p.spot || ch.spot === p.spot2) || inZone(p, ch.x, ch.y);
const usable = (b, ch, now) => !ch.opened && !(b.badChests && (b.badChests.get(ch) || 0) > now);
// La casa se limpia entera antes de salir: dentro se está a cubierto, y volver a entrar cuesta más
const stay = (S, c, k) => S && S.B && place(c).B === S.B ? 1 + k * 2.6 : 0;
// Ordena los cofres: voraz mirando lo que cuesta andar y, los que se la saben, repasada (2-opt)
function order(from, cand, n, k, now) {
    const list = [], pool = [...cand];
    let cur = from, S;
    while (list.length < n && pool.length) {
        let bi = -1, bd = Infinity;
        for (let i = 0; i < pool.length; i++) {
            const c = pool[i];
            if (hyp(cur.x, cur.y, c.x, c.y) > bd + 4.8) continue;
            // (uno suelto vale menos que uno con otros al lado; los que no se la saben calculan a ojo)
            let d = travel(cur, c, S), mates = 0;
            if (k > 0.5) for (const o of pool) if (o !== c && hyp(o.x, o.y, c.x, c.y) < 1.6) mates++;
            d = d * (1 + rnd() * (1 - k) * 0.9) - Math.min(3, mates) * 0.35 * k;
            d -= stay(S, c, k);
            if (d < bd) { bd = d; bi = i; }
        }
        if (bi < 0 || bd > 14) break;
        cur = pool[bi]; S = place(cur); list.push(cur); pool.splice(bi, 1);
    }
    if (k > 0.6 && list.length > 3) {
        const pts = [from, ...list], M = pts.map((a, i) => pts.map((o, j) => j && i !== j ? travel(a, o) - (i ? stay(place(a), o, k) : 0) : 0));
        let o = pts.map((_, i) => i), better = true, guard = 0;
        const len = (a) => { let s = 0; for (let i = 1; i < a.length; i++) s += M[a[i - 1]][a[i]]; return s; };
        let L = len(o);
        while (better && guard++ < 6) {
            better = false;
            for (let i = 1; i < o.length - 1; i++) for (let j = i + 1; j < o.length; j++) {
                const t = [...o.slice(0, i), ...o.slice(i, j + 1).reverse(), ...o.slice(j + 1)], l = len(t);
                if (l < L - 0.05) { o = t; L = l; better = true; }
            }
        }
        return o.slice(1).map(i => pts[i]);
    }
    return list;
}
const mateRoute = (p) => { const m = p.teammate, R = m && m.alive && m.brain && m.brain.lr; return R ? new Set(R.list) : null; };
const floors = (list) => list.filter(c => typeof c.z === 'number' && c.z > World.heightAt(c.x, c.y) + 2.5).length;

function build(match, p, b, now) {
    const k = know(match, p);
    if (k < 0.35 && rnd() > k * 2) return { k, kind: 'libre', at: now, list: [], alt: null, side: null };
    const his = mateRoute(p), n = p.teammate && p.teammate.alive ? 7 : 11;
    const own = Calm.side(match, p);
    const cand = match.chests.filter(c => usable(b, c, now) && (own ? own.has(c) : mine(p, c)) && !(his && his.has(c)) && hyp(p.x, p.y, c.x, c.y) < 18);
    const list = order(p, cand, n, k, now);
    if (own && list.length) note(match, p, b, 'share', Calm.sideText(match, p), now);
    // (el primero, el que venía a buscar desde el aire: ai/Landing.js)
    const first = p._landChest;
    if (first && usable(b, first, now) && hyp(p.x, p.y, first.x, first.y) < 3) { const i = list.indexOf(first); if (i >= 0) list.splice(i, 1); list.unshift(first); }
    const R = { k, kind: 'A', at: now, list, alt: null, side: null };
    // Los planes de repuesto, ya pensados: el otro lado del spot y el sitio de al lado
    if (k > 0.5 && list.length) { R.alt = own ? null : other(match, p, b, list, k, now); R.side = aside(match, p, b, k, now); }
    if (list.length) {
        const f = floors(list), a = list[0];
        const up = f ? `, ${f} en plantas altas` : '';
        note(match, p, b, 'plA', k > 0.5 ? `Plan A: ruta de ${list.length} cofres por su spot${up}. Si hay alguien, por el otro lado${R.side && R.side.name ? `; si se queda corto, ${R.side.name}` : ''}`
            : `Ruta improvisada: ${list.length} cofres que recuerda de su spot`, now);
    }
    return R;
}
// B: los cofres de su spot que quedan lejos del principio de la ruta
function other(match, p, b, list, k, now) {
    const a = list[0], his = mateRoute(p);
    const cand = match.chests.filter(c => usable(b, c, now) && mine(p, c) && !(his && his.has(c)) && hyp(a.x, a.y, c.x, c.y) > 2.2 && hyp(p.x, p.y, c.x, c.y) < 18);
    return cand.length ? order(p, cand, 6, k, now) : null;
}
// C: el sitio con cofres más a mano fuera de su spot. En una final se sabe quién cae dónde: donde no cae nadie
function aside(match, p, b, k, now) {
    const G = new Map();
    for (const c of match.chests) {
        if (!usable(b, c, now) || !c.spot || c.spot === p.spot || c.spot === p.spot2 || hyp(p.x, p.y, c.x, c.y) > 24) continue;
        if (!G.has(c.spot)) G.set(c.spot, []);
        G.get(c.spot).push(c);
    }
    const s = match.storm, known = match.lobbyType === 'closed' ? k : k * 0.4;
    let best = null, bv = Infinity;
    for (const [name, list] of G) {
        let d = Infinity; for (const c of list) d = Math.min(d, hyp(p.x, p.y, c.x, c.y));
        const foes = match.participants.filter(q => q !== p && q !== p.teammate && (q.spot === name || q.spot2 === name)).length;
        const v = d - Math.min(6, list.length) * 0.8 + foes * 6 * known + (match.phaseIndex >= 1 && hyp(list[0].x, list[0].y, s.targetX, s.targetY) > s.targetRadius ? 6 : 0);
        if (v < bv) { bv = v; best = { name, list }; }
    }
    return best;
}

// Rival que le preocupa en un sitio: lo ha visto u oído hace poco y no va equipado para pegarse con él
function threat(match, p, b, x, y, now) {
    const hpT = (p.hp || 0) + (p.shield || 0) + (p.extraShield || 0), ready = D.hasGun(p) && hpT >= 125;
    if (ready && st(p, 'aggression') > 0.55) return null;    // (va armado y le gusta pelear: que venga)
    for (const m of b.mem.values()) {
        const e = m.ref;
        if (!e || !e.alive || e.isKnocked || m.by === 'intuición' || now - m.t > 6000 || (p.team != null && e.team === p.team)) continue;
        if (hyp(m.x, m.y, x, y) < (ready ? 1.1 : 1.9) && !Calm.truce(match, p, b, e, now)) return e;
    }
    return null;
}
// Rival de su spot que le saca ventaja clara: le ve con arma mientras él va sin ella (o tocado y sin curas)
function lost(match, p, b, now) {
    const hpT = (p.hp || 0) + (p.shield || 0) + (p.extraShield || 0), inv = p.inventory || {};
    const heals = ['slot3', 'slot4', 'slot5'].some(k => inv[k] && inv[k].count > 0 && Loot.isHeal(inv[k].key));
    if (D.hasGun(p) && (hpT > 85 || heals)) return null;
    for (const m of b.mem.values()) {
        const e = m.ref;
        if (!e || !e.alive || e.isKnocked || !m.seenT || now - m.seenT > 3000 || (p.team != null && e.team === p.team) || !D.hasGun(e)) continue;
        if (hyp(m.x, m.y, p.x, p.y) < 7 && !Calm.truce(match, p, b, e, now)) return e;
    }
    return null;
}
// El cofre que toca ahora según su plan (null: sin plan, el que le pille mejor). Cambia de plan si hace falta
export function next(match, p, b, now) {
    if (!World.ready || !match._chestsPlaced || p.isHuman || Phase.stage(match) > 1) return null;
    const R = b.lr || (b.lr = build(match, p, b, now));
    if (R.kind === 'libre') return null;
    if (now < (R.wait || 0)) return null;
    while (R.list.length && !usable(b, R.list[0], now)) R.list.shift();
    R.list = R.list.filter(c => usable(b, c, now));
    // Ya que ha entrado en una casa, la limpia: lo que quede en ella (también arriba) va delante
    const B = World.buildingAt(p.x, p.y);
    if (B && R.inB !== B) {
        R.inB = B;
        const his = mateRoute(p), here = match.chests.filter(c => usable(b, c, now) && place(c).B === B && !(his && his.has(c)));
        if (here.length && rnd() < 0.35 + R.k * 0.75) R.list = [...order(p, here, 5, R.k, now), ...R.list.filter(c => !here.includes(c))];
    }
    const quick = R.k > 0.5 ? 0 : 1500 + (1 - R.k) * 3000;   // (el que no lo traía pensado se queda un momento sin saber)
    const shot = !D.hasGun(p) && now - (p.lastDamageTime || 0) < 2500 && !p.inStorm && p.lastThreat && p.lastThreat.alive ? p.lastThreat : null;
    if (shot && now - (R.dAt || 0) > 8000) {
        R.dAt = now; R.kind = 'D'; R.wait = now + quick;
        const away = match.chests.filter(c => usable(b, c, now) && hyp(p.x, p.y, c.x, c.y) < 12 && hyp(shot.x, shot.y, c.x, c.y) > hyp(p.x, p.y, c.x, c.y) + 0.8);
        R.list = order(p, away, 4, R.k, now);
        note(match, p, b, 'plD', `Plan D: le dispara ${shot.nombre} y va sin arma; sale de ahí y lootea por el otro lado`, now);
        return R.list[0] || null;
    }
    // Plan E: el que está en su spot ya va armado y él no tiene con qué: cuanto antes se vaya, mejor
    if (!R.eAt && R.kind !== 'E' && Date.now() - match.startTime < 60000) {
        const e = lost(match, p, b, now);
        if (e) {
            R.eAt = now;
            const S = R.side && R.side.list.some(c => usable(b, c, now)) ? R.side : aside(match, p, b, Math.max(R.k, 0.5), now);
            const l = S ? S.list.filter(c => usable(b, c, now) && hyp(c.x, c.y, e.x, e.y) > 3) : [];
            if (l.length && rnd() < 0.35 + R.k * 0.6) {
                R.kind = 'E'; R.wait = now + quick; R.alt = R.side = null;
                R.list = order(p, l, 6, R.k, now);
                note(match, p, b, 'plE', `Da el spot por perdido: ${e.nombre} ya va armado y él no; se va a ${S.name}`, now);
                return R.list[0] || null;
            }
        }
    }
    if (R.list.length) {
        const c = R.list[0], e = now - (R.bAt || 0) > 5000 ? threat(match, p, b, c.x, c.y, now) : null;
        if (e) {
            R.bAt = now; R.kind = 'B'; R.wait = now + quick;
            const safe = (l) => (l || []).filter(o => usable(b, o, now) && !threat(match, p, b, o.x, o.y, now));
            let l = safe(R.alt); R.alt = null;
            if (!l.length) l = safe(R.list);
            if (!l.length) l = safe(R.side && R.side.list).slice(0, 6);
            R.list = l.length ? order(p, l, 7, R.k, now) : [];
            note(match, p, b, 'plB', `Plan B: ${e.nombre} está en su ruta; ${l.length ? 'sigue por otro lado' : 'se busca la vida'}`, now);
        }
    }
    // Sin cofres y con el equipo a medias: el sitio de al lado
    if (!R.list.length && kit(p) < FULL && now - (R.cAt || 0) > 6000) {
        R.cAt = now;
        let l = (R.alt || []).filter(c => usable(b, c, now)); R.alt = null;
        let name = '';
        if (!l.length) {
            const S = R.side && R.side.list.some(c => usable(b, c, now)) ? R.side : aside(match, p, b, R.k, now);
            R.side = null;
            if (S) { l = S.list.filter(c => usable(b, c, now)); name = S.name; }
        }
        if (l.length) {
            R.kind = 'C'; R.wait = now + quick;
            R.list = order(p, l, 6, R.k, now);
            note(match, p, b, 'plC', name ? `Plan C: en su spot ya no queda loot; se va a ${name}` : 'Plan C: le han vaciado la ruta; tira por el otro lado del spot', now);
        }
    }
    return R.list[0] || null;
}
// Lo que pesa el plan al elegir cofre (d: lo que anda hasta él)
export function bias(b, ch, d, nxt, cur) {
    const R = b.lr;
    let v = 0;
    if (cur === ch) v -= 0.8 + Math.min(1.5, d * 0.25);     // (ya va a por él: no duda en la escalera)
    if (nxt === ch) v -= 1.5 + (R ? R.k * 4 : 0);
    if (d < 0.6) v -= 6;                                     // (pasando al lado, se abre)
    return v;
}

// ---------- primero el loot ----------
const OUT = new Set(['SURGE_POS', 'RAID', 'TAG', 'VIGIA']);
const OUT_MS = 24000, BACK_MS = 45000;
// Lo que se empieza se acaba: ir y volver entre el cofre, la zona y la torre es lo que más tiempo tira. Con la
// tormenta quitando 1 por segundo aún se puede apurar; el que se organiza termina la casa y luego se va
function settle(p, opts, loot, g, K, c) {
    const plan = 0.4 + st(p, 'preparation') * 0.6, d = hyp(p.x, p.y, loot.x, loot.y), lack = clamp((FULL - K) / (FULL - 0.3));
    const near = clamp(1 - d / 6);
    if (g === 'LOOT') loot.score += (0.12 + near * 0.2) * plan;
    for (const o of opts) {
        if (o.type === 'ROTATE') o.score -= (g === 'LOOT' ? 0.25 + near * 0.25 : near * 0.25) * lack * plan * clamp(1.3 - c.rotUrgency);
        else if (o.type === 'FARM') o.score -= g === 'FARM' ? 0 : (lack * 0.25 + near * 0.12) * plan;
        else if (o.type === 'VIGIA') o.score += g === 'VIGIA' ? 0.15 * plan : g === 'LOOT' ? -(lack * 0.35 + near * 0.15) * plan : 0;
    }
}
// Brain, con todas las opciones puntuadas: sin equipo no se vende el loot por el surge ni por la torre
export function filter(match, p, b, opts, c, now) {
    if (Phase.stage(match) > 1 || match.phaseIndex < 0 || p.isHuman || c.inStorm) return;
    const loot = opts.find(o => o.type === 'LOOT');
    const E = b.exc || (b.exc = { ms: 0, last: now, block: 0, said: false });
    const dt = Math.min(1500, now - E.last); E.last = now;
    const g = b.goal && b.goal.type, out = OUT.has(g) && !(g === 'TAG' && !b.goal.approach);
    if (out) E.ms += dt;
    const K = kit(p);
    if (loot) settle(p, opts, loot, g, K, c);
    if (K >= OK && !(loot && K < 0.75)) { E.ms = 0; E.block = 0; return; }
    if (!loot) return;                                       // (no queda nada que abrir: que haga lo que pueda)
    const done = Surge.dealtOf(match, p) > 0;                // (el mínimo del surge ya está)
    const wit = Foresee.wit(p);
    if (E.ms > OUT_MS || (out && g !== 'VIGIA' && done)) {
        E.ms = 0; E.block = now + BACK_MS;
        note(match, p, b, 'back', done ? 'Mínimo del surge hecho: vuelve a lootear' : 'Se está alargando sin equipo: vuelve a lootear', now);
    }
    // Salir pronto a por el mínimo: solo si lo tiene pensado, con fusil y sin haberlo hecho
    if (b.quick === undefined) b.quick = rnd() < (match.lobbyType === 'closed' ? 0.2 : 0.08) + wit * 0.2;
    for (const o of opts) {
        if (o.type === 'SURGE_POS' || o.type === 'RAID' || (o.type === 'TAG' && o.approach)) {
            if (now < E.block || done || !b.quick || K < 0.4) o.score -= 0.9;
        } else if (o.type === 'VIGIA') { if (now < E.block) o.score -= 0.5; }
        else if (o.type === 'ROTATE') o.score -= 0.35 * clamp(1 - c.rotUrgency / 0.5) * (0.4 + wit * 0.6);
        else if (o.type === 'LOOT') o.score += 0.12;
    }
}
