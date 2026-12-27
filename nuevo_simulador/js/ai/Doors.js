// ===================== PUERTAS =====================
// Los bots usan las puertas de las casas como cualquiera:
//  · Cerrada: la abren (se ve girar la hoja: Towns3D) y esperan a que haya hueco para pasar. Los que se
//    mueven bien la abren ya de camino, un paso antes, y no pierden el ritmo; los demás se paran en ella.
//  · Detrás de ellos: la cierran si les conviene (se quedan dentro a lootear o a curarse con gente cerca, o
//    salen huyendo de uno que viene por dentro). Con prisa, en plena pelea o con el compañero detrás, no.
// Nadie cruza una hoja cerrada ni a medio abrir. Estado: p._door = { until } (abriendo), p._inB (casa en la
// que está), p._thru = { q, at, inn, close } (la que acaba de cruzar).
import * as Builds from '../Builds.js';
import { World } from '../World.js';
import { DOOR_R } from '../reach.js';

const st = (p, k) => Builds.stat(p, k);       // (Builds también importa este módulo: nada suyo al cargar)
const OPEN_MS = 220;                      // hasta que la hoja deja sitio (gira en 350 ms)
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const mid = (q, TILE = Builds.TILE) => q.ax === 'h' ? { x: (q.ex + 0.5) * TILE, y: q.ey * TILE } : { x: q.ex * TILE, y: (q.ey + 0.5) * TILE };
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);

// Puertas del mapa (las paredes con hoja), por casillas de 1 unidad
let list = null, from = null;
function near(x, y, z, r) {
    const B = World.mapMatch && World.mapMatch.builds;
    if (!B || !World.doors) return null;
    if (from !== B || !list.size) {
        from = B; list = new Map();
        for (const q of B) if (q && q.shut !== undefined && q.kind === 'wall') {
            const c = mid(q), k = Math.floor(c.x) + ',' + Math.floor(c.y);
            if (!list.has(k)) list.set(k, []);
            list.get(k).push({ q, x: c.x, y: c.y });
        }
    }
    let best = null, bd = r;
    for (let j = Math.floor(y) - 1; j <= Math.floor(y) + 1; j++) for (let i = Math.floor(x) - 1; i <= Math.floor(x) + 1; i++)
        for (const o of list.get(i + ',' + j) || []) {
            const d = hyp(o.x, o.y, x, y);
            if (d < bd && o.q.hp > 0 && Math.abs(Builds.bottomOf(o.q) - z) < 2.5) { bd = d; best = o; }
        }
    return best;
}

// Builds.mapMoveBlocked: un bot contra una puerta cerrada. La abre y espera a que haya hueco
export function open(p, q, now) {
    if (!World.doors.openOf(q, p)) return false;
    p._door = { until: now + OPEN_MS };
    p.buildAction = 'Abre la puerta'; p.buildActionAt = now;
    return true;
}
export const waiting = (p, now) => !!(p._door && now < p._door.until);

// Los que se mueven bien la van abriendo antes de llegar (dx, dy: hacia dónde va, por tick)
export function ahead(p, dx, dy, now) {
    const k = st(p, 'movement'), L = Math.hypot(dx, dy);
    if (k < 0.55 || L < 0.01 || !World.doors) return;
    const o = near(p.x + dx / L * 0.25, p.y + dy / L * 0.25, zOf(p), 0.3);
    if (!o || !o.q.shut || hyp(o.x, o.y, p.x, p.y) > DOOR_R) return;   // (a mano, como el jugador)
    const R = 0.12 + k * 0.22, w = Builds.segmentHit(World.mapMatch, p.x, p.y, zOf(p) + 1, p.x + dx / L * R, p.y + dy / L * R, zOf(p) + 1, now, q => q !== o.q);
    if (!w || !World.doors.openOf(o.q, p)) return;
    p._door = { until: 0 };
    p.buildAction = 'Abre la puerta'; p.buildActionAt = now;
}

const STAY = new Set(['LOOT', 'HEAL', 'PICKUP', 'HOLD', 'REVIVE', 'COVER', 'IDLE', 'WATCH']);
const HOT = new Set(['FIGHT', 'THIRD', 'CHASE', 'STORM', 'RAID', 'TAG']);
// Cada tick: ¿acaba de cruzar una? ¿la cierra?
export function tick(match, p, b, now) {
    if (!World.ready || !World.doors || !World.doors.closeOf || p.isKnocked) return;
    const n = World.buildingAt(p.x, p.y), was = p._inB;
    p._inB = n;
    if (was !== undefined && was !== n) {
        const o = near(p.x, p.y, zOf(p), 0.45);
        p._thru = o && !o.q.shut ? { o, at: now, inn: !!n, close: null } : null;
    }
    const T = p._thru;
    if (!T) return;
    const d = hyp(p.x, p.y, T.o.x, T.o.y), g = b.goal && b.goal.type;
    if (T.o.q.shut || now - T.at > 2500 || d > 0.75) { p._thru = null; return; }
    if (d < 0.2) return;                                     // (con sitio para que gire la hoja)
    if (d > DOOR_R) { p._thru = null; return; }              // (ya no llega)
    if (T.close === null) T.close = wants(match, p, b, T.inn, g, now);
    if (!T.close) { p._thru = null; return; }
    for (const q of match.alivePlayers) if (q !== p && hyp(q.x, q.y, T.o.x, T.o.y) < 0.2) return;   // (hay alguien en medio)
    World.doors.closeOf(T.o.q, p);
    p.buildAction = 'Cierra la puerta'; p.buildActionAt = now;
    p._thru = null;
}
function wants(match, p, b, inn, g, now) {
    const m = p.teammate;
    if (m && m.alive && hyp(m.x, m.y, p.x, p.y) < 2.5 && World.buildingAt(m.x, m.y) !== World.buildingAt(p.x, p.y)) return false;   // (viene el compañero)
    let foe = 99;
    for (const e of b.mem.values()) if (e.ref.alive && !e.ref.isKnocked && e.by !== 'intuición' && now - e.t < 9000 && (p.team == null || e.ref.team !== p.team)) foe = Math.min(foe, hyp(e.x, e.y, p.x, p.y));
    const gs = st(p, 'gameSense') * 0.6 + st(p, 'survival') * 0.4;
    if (inn) {                                               // se queda dentro: que no le vean ni le entren sin oírlo
        if (!STAY.has(g) || HOT.has(g)) return false;
        return Math.random() < 0.08 + gs * 0.35 + (foe < 9 ? 0.15 + gs * 0.3 : 0) + (g === 'HEAL' ? 0.25 : 0);
    }
    // Sale: solo si huye de alguien que tiene cerca (le hace perder un momento)
    return (g === 'DISENGAGE' || g === 'HEAL') && foe < 4 && Math.random() < gs * 0.8;
}
