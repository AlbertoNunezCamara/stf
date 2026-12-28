// ===================== DESDE DÓNDE SE ASOMA =====================
// Con un rival a media o larga distancia, cada uno se prepara el sitio como sabe:
//  · Flojo: pone una rampa y se asoma por encima. Rápido y fácil, pero enseña medio cuerpo o más.
//  · Medio: pared delante y se asoma por una ventana (o por el hueco que abra) editándola (ai/Edits.js).
//  · Bueno: pared con un hueco por el que le ve y, además, un cono puesto abajo en su casilla: se queda
//    detrás de la punta y solo se le ve la cabeza. Entre ráfaga y ráfaga baja un paso y no se le ve nada.
//
// El sitio exacto no se inventa: prueba puntos de su casilla con las mismas líneas de tiro que las balas y
// se queda con el que le deja ver al rival enseñando menos (el flojo, con el primero desde el que dispara
// cómodo). Si desde ninguno le ve, lo deja y pelea como siempre.
//
// Estado: p._nest = { id (rival), kind: 'ramp' | 'cone', gx, gy, z0, piece (id de la pieza), at, until, nextAt, ox, oy, hx, hy, f, bad }

import * as Builds from '../Builds.js';
import { World } from '../World.js';
import { BODY } from '../ballistics.js';
import * as Hands from './Hands.js';
import * as Phase from './Phase.js';

const rnd = Math.random;
const T = 0.5, H = 4;                                // (Builds.TILE y LEVEL_H; a mano: Builds importa este archivo)
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
export const FAR = 1.3;                              // (más cerca es pelea de caja: ai/Boxfight.js)
// (con lo que se para a disparar; ni huyendo, ni persiguiendo, ni levantando a nadie)
const GOALS = new Set(['FIGHT', 'THIRD', 'TAG', 'HOLD', 'IDLE', 'HIGH', 'SURGE_POS', 'ROTATE', 'WATCH', 'COVER', 'PAIRBOX',
    'PAIR', 'FARM', 'LOOT', 'PICKUP', 'AMBUSH', 'STALK', 'FOLLOW']);
const dbg = (k) => { const D = globalThis.__bfDbg; if (D) D[k] = (D[k] || 0) + 1; };

// Nivel con las construcciones: 0 flojo (rampa), 1 medio (ventana), 2 bueno (hueco y cono)
export function level(p) {
    const s = Builds.rawStat(p, 'build') * 0.7 + Builds.rawStat(p, 'positioning') * 0.3 - ((p.brain && p.brain.tilt) || 0) * 0.08;
    return s < 0.42 ? 0 : s < 0.68 ? 1 : 2;
}
const spare = (match, p, n) => (p.totalMaterials || 0) >= Math.max(n, (p._matReserve || 0) * 0.6);
const dirTo = (p, e) => { const dx = e.x - p.x, dy = e.y - p.y; return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0); };
const pieceOf = (match, N) => (match.builds || []).find(q => q.id === N.piece) || null;

export function clear(p) { p._nest = null; }
// El sitio que tiene montado contra e (sigue en su casilla, la pieza sigue en pie y el rival a tiro)
export function of(p, e = null) {
    const N = p._nest;
    return N && (!e || N.id === e.id) && Builds.tileOf(p.x) === N.gx && Builds.tileOf(p.y) === N.gy ? N : null;
}
// ¿Está para montarse un sitio? (rusheando, subiendo, en pelea de caja, en la tormenta o con prisa por rotar, no)
function busy(p, now) {
    const b = p.brain, g = b && b.goal;
    if (!g || !GOALS.has(g.type) || p._ninety || p._bf || p._push || p._buildGoal || p._surgePerch || p.inStorm || p.isHealing) return true;
    if (b.ctx && b.ctx.rotUrgency > (g.type === 'ROTATE' ? 0.6 : 0.5)) return true;   // (con prisa no le daría tiempo a usarlo)
    return !!(b.rushUntil && now < b.rushUntil);
}

// Con el sitio ya montado se queda a usarlo: que le pierda de vista un momento (está tapado) no le hace irse a
// picar o a lootear. Solo lo deja por algo urgente, por echarse encima o si pasa un rato sin tenerle a tiro
const LEAVE = new Set(['STORM', 'DISENGAGE', 'REVIVE', 'REBOOT', 'CHASE', 'VIGIA', 'RAID', 'REGROUP']);
const STAY = 3500;
const over = (p, e, now) => {
    const N = of(p, e), b = p.brain, g = b && b.goal, m = b && b.mem.get(e.id);
    if (!N || !g || !m) return 'nada';
    if (now > N.until) return 'sin tiro';
    if (now - m.t > 4000) return 'perdido';
    if (p.inStorm || (b.ctx && b.ctx.rotUrgency > 0.7)) return 'zona';
    if (LEAVE.has(g.type)) return g.type;
    if (p._ninety || p._bf || p._push || p._buildGoal) return 'construye';
    return b.rushUntil && now < b.rushUntil ? 'rush' : null;
};

// Pone la pieza en su propia casilla (rampa mirando al rival o cono).
// true = puesta (o ya la tiene) · null = en un momento (tiene las manos ocupadas o está en el aire) · false = aquí no
export function build(match, p, e, now, kind) {
    if (of(p, e)) return true;
    if (now < (p._nestCd || 0) || busy(p, now) || !World.ready || World.isIndoor(p.x, p.y) || hyp(p.x, p.y, e.x, e.y) < FAR || !(kind === 'cone' ? (p.totalMaterials || 0) >= 30 : spare(match, p, 60))) return false;
    const no = (ms, why) => { p._nestCd = now + ms; p._nestW = 0; dbg('NIDO no: ' + why); return false; };
    const z = zOf(p), B = Builds.gridBase(match, p.x, p.y, z), gx = Builds.tileOf(p.x), gy = Builds.tileOf(p.y);
    if (p.airborne || !Hands.free(p, now) || now - (p._handsAt || 0) < 160 + (1 - Builds.stat(p, 'build')) * 200) {
        if (!p._nestW || now - p._nestW > 1500) p._nestW = now;
        return now - p._nestW < (kind === 'cone' ? 1400 : 900) ? null : no(1000, 'manos');
    }
    const L = Math.floor((z - B + 0.9) / H), z0 = B + L * H;
    const roof = Builds.has(match, 'floor', gx, gy, L + 1, 0, B) || Builds.has(match, 'cone', gx, gy, L + 1, 0, B);
    // ¿Ya tiene en su casilla una pieza suya que le vale? (la rampa de su caja, el cono de antes)
    const mine = Builds.piecesAt(match, gx, gy).find(o => (o.kind === 'ramp' || o.kind === 'cone') && o.gx === gx && o.gy === gy && o.lvl === L && o.base === B);
    if (mine && !(Builds.isMine(mine, p) && !mine.edit && !mine.rp && (mine.kind === 'cone' || (!roof && mine.dir === dirTo(p, e))))) return no(1500, 'ocupada');
    let q = mine;
    if (!q) {
        // (la rejilla de pisos es fija: con el terreno muy por encima de la base, el cono queda enterrado; y por
        // debajo, no se sube a él. La rampa se sube por su lado bajo; con techo no puede asomarse por encima)
        if (kind === 'ramp' ? z - z0 > 2.3 : z - z0 > 1.3 || z < z0 - 0.5) return no(1500, 'terreno');
        if (kind === 'ramp' && Math.abs(zOf(e) - z) > 7) return no(1500, 'altura');
        if (kind === 'ramp' && roof) return no(1500, 'techo');
        const m = p.teammate;                         // (al compañero que está en el mismo cubo no se le mete debajo)
        if (m && m.alive && Builds.tileOf(m.x) === gx && Builds.tileOf(m.y) === gy && Math.abs(zOf(m) - z) < H) return no(1500, 'compañero');
        const mat = Builds.pickMat(p, 'fight', Phase.stage(match));
        q = mat && Builds.place(match, p, kind, gx, gy, L, kind === 'ramp' ? dirTo(p, e) : 0, mat, B, now);
        if (!q) return no(1200, 'no cabe');
    }
    p._nestW = 0;
    p._nest = { id: e.id, kind: q.kind, gx, gy, z0, piece: q.id, at: now, until: now + STAY, nextAt: 0, ox: null, oy: 0, hx: null, hy: 0, f: 1, bad: 0, away: 0 };
    p.buildAction = kind === 'ramp' ? 'Rampa para asomarse por encima' : 'Cono abajo para asomarse';
    p.buildActionAt = now;
    dbg('NIDO ' + kind);
    return true;
}

// Partes del cuerpo (altura, peso), como en ai/Expose.js
const PARTS = [[1.62, 0.15], [1.19, 0.5], [0.71, 0.24], [0.29, 0.11]];
// Dónde ponerse: el punto desde el que le ve enseñando menos y el punto en el que no se le ve
export function spots(match, p, e, now) {
    const N = of(p, e);
    if (!N) return null;
    if (now < N.nextAt) return N;
    N.nextAt = now + 450 + rnd() * 150;
    const q = pieceOf(match, N);
    if (!q || hyp(p.x, p.y, e.x, e.y) < FAR - 0.3) { p._nest = null; return null; }
    const ez = zOf(e), x0 = N.gx * T, y0 = N.gy * T, d = hyp(p.x, p.y, e.x, e.y) || 1, ux = (e.x - p.x) / d, uy = (e.y - p.y) / d;
    // (cuenta lo suyo que no puede abrir: su pared la edita, y si el tapado es el otro, le espera apuntando)
    const fixed = (o) => o !== q && (!Builds.isMine(o, p) || o.kind === 'wall');
    const cuts = (x, y, z, tx, ty, tz) => !!Builds.segmentHit(match, x, y, z, tx, ty, tz, now, fixed);
    let best = null, bv = Infinity;
    const lvl = level(p), pts = [];
    for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) {
        const x = x0 + T * (0.14 + 0.12 * i), y = y0 + T * (0.14 + 0.12 * j);
        const g = Math.max(World.heightAt(x, y), Builds.surfaceAt(match, x, y, N.z0 + 2.7));
        if (!Number.isFinite(g) || g > N.z0 + H) continue;
        const me = g + BODY.eye;
        let f = 0;
        for (const [h, w] of PARTS) if (!Builds.segmentHit(match, e.x, e.y, ez + BODY.eye, x, y, g + h, now, (o) => o !== q)) f += w;
        const sees = !cuts(x, y, me, e.x, e.y, ez + BODY.chest) && World.hasLineOfSight(x, y, e.x, e.y, me - World.heightAt(x, y), ez - World.heightAt(e.x, e.y) + BODY.chest);
        const P = { x, y, f, sees }; pts.push(P);
        if (!sees) continue;
        // (con margen: que le siga viendo si da un paso a un lado)
        const slack = (cuts(x, y, me, e.x - uy * 0.2, e.y + ux * 0.2, ez + BODY.chest) ? 0.12 : 0) + (cuts(x, y, me, e.x + uy * 0.2, e.y - ux * 0.2, ez + BODY.chest) ? 0.12 : 0);
        // (con la rampa, por encima: solo abre su pared si no hay otra)
        const wall = N.kind === 'ramp' && Builds.segmentHit(match, x, y, me, e.x, e.y, ez + BODY.chest, now) ? 0.4 : 0;
        const v = lvl === 0 ? Math.abs(f - 0.65) + slack + wall : f + slack + hyp(x, y, x0 + T / 2, y0 + T / 2) * 0.05;
        if (v < bv) { bv = v; best = P; }
    }
    if (!best) { N.ox = null; if (++N.bad > 1) { p._nest = null; p._nestCd = now + 5000; dbg('NIDO no le ve'); } return N; }
    N.bad = 0; N.ox = best.x; N.oy = best.y; N.f = best.f;
    let hb = null, hv = Infinity;
    for (const P of pts) { if (P.f > 0.01) continue; const v = hyp(P.x, P.y, best.x, best.y); if (v < hv) { hv = v; hb = P; } }
    if (hb) { N.hx = hb.x; N.hy = hb.y; } else N.hx = null;
    return N;
}
// ¿Está ya en el punto desde el que le ve?
export const there = (p, N) => N.ox != null && hyp(p.x, p.y, N.ox, N.oy) < 0.05;
// Edits.peek: ¿puede abrir ya la pared? (si no consigue colocarse, deja el sitio y se asoma como siempre)
export function ready(match, p, e, now) {
    const N = spots(match, p, e, now);
    if (!N) return true;
    if (there(p, N)) { N.away = 0; return true; }
    if (!N.away) N.away = now;
    if (now - N.away > 2500) { p._nest = null; p._nestCd = now + 5000; dbg('NIDO no llega'); return true; }
    return false;
}

// Peek (cada tick): hacia dónde moverse dentro de la casilla. null = no hay sitio montado
export function move(match, p, e, now, hide) {
    const end = over(p, e, now);
    if (end) { dbg('NIDO fin: ' + end); dbg('NIDO dur ' + Math.min(9, Math.floor((now - p._nest.at) / 1000)) + 's'); p._nest = null; return null; }
    if (p._line && p._line.id === e.id && now - p._line.t < 200) p._nest.until = now + STAY;   // (le tiene a tiro)
    const N = spots(match, p, e, now);
    if (!N || N.ox == null) return null;
    if (p.isBoxed) p._centerBox = now + 200;          // (encajado también puede recolocarse)
    p.crouch = false;
    if (hide && N.hx != null) return { x: N.hx, y: N.hy };
    if (there(p, N)) dbg('NIDO asomado ' + N.kind);
    return { x: N.ox, y: N.oy };
}
