// ===================== SALIR DE DONDE NO HAY SALIDA =====================
// En el mapa hay huecos a los que se llega (cayendo de un tejado, rompiendo una pared, por la puerta
// de una casa que da a un acantilado...) pero de los que ningún camino sale: callejones cerrados
// entre dos casas, huecos entre contenedores. El buscador de caminos ahí devuelve el mismo sitio y
// el bot se quedaba dando vueltas hasta que le comía la tormenta.
// Si lleva un momento sin avanzar, mira si de verdad está encerrado y busca por dónde le cuesta
// menos salir: atravesando una casa (rompe la pared: MatchPlayer._breakOut) o trepando lo que cierra.
//
// También cuando da vueltas dentro de una casa sin acertar con la puerta (sale rompiendo la pared) y
// cuando el camino recorta una esquina y se queda empujando contra ella (la rodea celda a celda).
//
// Estado (solo números): p._esc = { x, y, t, B, sx, sy, st, chk, pts: [[x, y]], i, until }

import { World } from '../World.js';

const N = 400, C = 4;                 // rejilla de World: 400×400 celdas de 0,25 unidades
const CAP = 600;                      // (más celdas que estas alrededor: no está encerrado)
const REACH = 40;                     // celdas alrededor en las que busca la salida (10 unidades)
const CLIMB = 3.4, CLIMB_MAX = 7;     // trepa hasta aquí con normalidad / solo si no hay otra salida (m)
const STEP = 2.4;                     // subida máxima andando (como World.findPath)
const D4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];

const cellAt = (x, y) => Math.max(0, Math.min(N - 1, Math.floor(y * C))) * N + Math.max(0, Math.min(N - 1, Math.floor(x * C)));
const cx = (k) => (k % N + 0.5) / C, cy = (k) => (((k / N) | 0) + 0.5) / C;
const open = (k) => !World.blocked[k] && World.water[k] !== 2;
// Pared de hielo entre la celda k y su vecina D4[d] (bits de World.iceMask, mismo orden) / celda en plena pared de hielo
const iceCut = (k, d) => !!World.ice && (World.iceMask(k) >> d & 1) === 1;
const icy = (k) => !!World.ice && !!World.iceSlope(cx(k), cy(k));
const ICE_CLIMB = 5.2;                // de una grieta del hielo se sale trepando hasta aquí (m)
const inside = (k) => !!(World.indoor && World.indoor[k]);

// Celdas a las que llega andando desde k; null si son muchas (no está encerrado)
function pocket(k) {
    const seen = new Set();
    if (!open(k)) return seen;
    const q = [k]; seen.add(k);
    while (q.length) {
        const a = q.pop(), i = a % N, j = (a / N) | 0;
        for (let d = 0; d < 4; d++) {
            const x = i + D4[d][0], y = j + D4[d][1];
            if (x < 0 || y < 0 || x >= N || y >= N) continue;
            const n = y * N + x;
            if (seen.has(n) || !open(n) || World.ground[n] - World.ground[a] > STEP || iceCut(a, d)) continue;
            seen.add(n); q.push(n);
            if (seen.size > CAP) return null;
        }
    }
    return seen;
}

// ¿Tiene esta casa alguna puerta que dé a un sitio del que se pueda seguir?
function sealedHouse(k) {
    const B = World.buildings && World.buildings[World.indoor[k] - 1];
    if (!B) return false;
    return !B.nav.doors.some(d => pocket(cellAt(d.out[0], d.out[1])) === null);
}

// Camino más barato (Dijkstra local) hasta la primera celda que ya no esté encerrada
function route(k0, bag, gx, gy) {
    const i0 = k0 % N, j0 = (k0 / N) | 0;
    const dist = new Map([[k0, 0]]), prev = new Map(), done = new Set();
    const known = new Map();
    const free = (k) => { if (bag.has(k) || !open(k)) return false; if (!known.has(k)) known.set(k, pocket(k) === null); return known.get(k); };
    const front = [k0];
    while (front.length) {
        let bi = 0;
        for (let i = 1; i < front.length; i++) if (dist.get(front[i]) < dist.get(front[bi])) bi = i;
        const k = front[bi]; front[bi] = front[front.length - 1]; front.pop();
        if (done.has(k)) continue;
        done.add(k);
        if (k !== k0 && free(k)) {
            const pts = [];
            for (let a = k; a !== undefined && a !== k0; a = prev.get(a)) pts.push([cx(a), cy(a)]);
            return pts.reverse();
        }
        const i = k % N, j = (k / N) | 0;
        for (let s = 0; s < 4; s++) {
            const x = i + D4[s][0], y = j + D4[s][1];
            if (x < 0 || y < 0 || x >= N || y >= N || Math.abs(x - i0) > REACH || Math.abs(y - j0) > REACH) continue;
            const n = y * N + x;
            if (done.has(n) || World.water[n] === 2) continue;
            const hin = inside(n), kin = inside(k);
            let c = 1;
            if (hin) c = kin ? 1.3 : 6;                       // (entrar: hay que romper la pared)
            else if (kin) c = 5;                              // (y salir por el otro lado)
            if (!hin && World.blocked[n]) {
                const h = World.solidHi[n] - World.ground[k];
                if (kin || h > CLIMB_MAX) continue;
                c = h > CLIMB ? 45 : 5;
            } else if (World.blocked[k] && !kin && hin) continue;   // (de encima de un objeto no se mete en una casa)
            else if (!hin && iceCut(k, s)) {
                const h = World.ground[n] - World.ground[k0];
                if (h > ICE_CLIMB) continue;
                c = 25 + Math.max(0, h) * 8;
            }
            else if (!hin && World.ground[n] - World.ground[k] > STEP) c = 45;
            // (a igualdad, por el lado al que quiere ir)
            const d = dist.get(k) + c + (Math.hypot(cx(n) - gx, cy(n) - gy) - Math.hypot(cx(k) - gx, cy(k) - gy)) * 0.6 + 0.2;
            if (dist.has(n) && d >= dist.get(n)) continue;
            dist.set(n, d); prev.set(n, k); front.push(n);
        }
    }
    return null;
}

// Camino andando, celda a celda (sin recortar esquinas), de k0 hacia k1: los primeros pasos
function walk(k0, k1) {
    const i0 = k0 % N, j0 = (k0 / N) | 0, prev = new Map([[k0, -1]]);
    let q = [k0];
    while (q.length && !prev.has(k1)) {
        const next = [];
        for (const k of q) {
            const i = k % N, j = (k / N) | 0;
            for (let d = 0; d < 4; d++) {
                const x = i + D4[d][0], y = j + D4[d][1];
                if (x < 0 || y < 0 || x >= N || y >= N || Math.abs(x - i0) > REACH + 2 || Math.abs(y - j0) > REACH + 2) continue;
                const n = y * N + x;
                if (prev.has(n) || !open(n) || World.ground[n] - World.ground[k] > STEP || iceCut(k, d)) continue;
                prev.set(n, k); next.push(n);
            }
        }
        q = next;
    }
    if (!prev.has(k1)) return null;
    const pts = [];
    for (let k = k1; k !== -1; k = prev.get(k)) pts.push([cx(k), cy(k)]);
    return pts.reverse().slice(0, 12);
}

// MatchPlayer, al moverse: siguiente punto { x, y } para salir de donde está encerrado, o null
export function step(p, goal, now) {
    const E = p._esc || (p._esc = { x: p.x, y: p.y, t: now, B: 0, sx: p.x, sy: p.y, st: now, chk: 0, pts: null, i: 0, until: 0 });
    if (E.pts) {
        while (E.i < E.pts.length && Math.hypot(E.pts[E.i][0] - p.x, E.pts[E.i][1] - p.y) < 0.13) { E.i++; E.until = now + 6000; }
        if (E.i < E.pts.length && now < E.until && Math.hypot(E.pts[E.i][0] - p.x, E.pts[E.i][1] - p.y) < 1.2) {
            climb(p, E, now);
            return { x: E.pts[E.i][0], y: E.pts[E.i][1] };
        }
        E.pts = null; E.x = E.sx = p.x; E.y = E.sy = p.y; E.t = E.st = now; E.B = 0; E.chk = now + 1500;
        p._nav = null; p._bRoute = null; p._enter = null;   // (camino nuevo desde fuera)
        return null;
    }
    const far = goal && Math.hypot(goal.x - p.x, goal.y - p.y) > 0.9;
    const k = cellAt(p.x, p.y), house = inside(k) ? World.indoor[k] : 0;
    const out = house && far && World.indoor[cellAt(goal.x, goal.y)] !== house;   // (en una casa y quiere salir)
    // (dentro de la misma casa cuenta desde que quiso salir, aunque dé vueltas por ella)
    if (!far || (house && !out) || (house !== E.B && (house || E.B)) || Math.hypot(p.x - E.x, p.y - E.y) > (house ? 4 : 1.5)) { E.x = p.x; E.y = p.y; E.t = now; E.B = out ? house : 0; }
    const busy = p.isFarming || p.isHealing || p.isBoxed || p.shootTarget || p.waitTime > 0;
    if (!far || house || busy || Math.hypot(p.x - E.sx, p.y - E.sy) > 0.6) { E.sx = p.x; E.sy = p.y; E.st = now; }
    if (now < E.chk) return null;
    // Empujando contra una esquina: la rodea celda a celda
    if (!house && now - E.st > (p.inStorm ? 1200 : 3000)) {
        E.chk = now + 1000;
        const w = World.steer(p, goal.x, goal.y, now, goal.z), k1 = cellAt(w.x, w.y);
        const pts = open(k1) && k1 !== k ? walk(k, k1) : null;
        if (pts) { E.pts = pts; E.i = 0; E.until = now + 3000; return { x: pts[0][0], y: pts[0][1] }; }
    }
    if (now - E.t < (p.inStorm ? 900 : 2200)) return null;
    E.chk = now + 1000;
    if (house && now - E.t < (p.inStorm ? 3500 : 8000) && !sealedHouse(k)) return null;
    const bag = pocket(k);
    if (!bag || bag.has(cellAt(goal.x, goal.y))) return null;
    const pts = route(k, bag, goal.x, goal.y);
    if (!pts || !pts.length) { E.chk = now + 4000; return null; }
    E.pts = pts; E.i = 0; E.until = now + 6000;
    const b = p.brain;
    if (b && b.history) { b.history.unshift({ t: now, text: 'Está encerrado: se abre camino para salir' }); if (b.history.length > 6) b.history.length = 6; }
    return { x: pts[0][0], y: pts[0][1] };
}

// Lo siguiente del camino es un objeto (valla, contenedor...): lo trepa y cae en la primera celda libre
function climb(p, E, now) {
    const blockedAt = (q) => { const k = cellAt(q[0], q[1]); return !inside(k) && (World.blocked[k] || World.ground[k] - World.heightAt(p.x, p.y) > STEP); };
    if (p._mantle) return;
    if (iceClimb(p, E, now) || !blockedAt(E.pts[E.i])) return;
    let n = E.i, top = -Infinity;
    while (n < E.pts.length - 1 && blockedAt(E.pts[n])) { const k = cellAt(E.pts[n][0], E.pts[n][1]); top = Math.max(top, World.blocked[k] ? World.solidHi[k] : World.ground[k]); n++; }
    const z0 = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
    const [x, y] = E.pts[n], h = Math.max(0.5, top - z0);
    p._mantle = { t0: now, dur: 500 + h * 160, x0: p.x, y0: p.y, x1: x, y1: y, z0, z1: World.heightAt(x, y), peak: Math.max(top, z0) + 0.15 };
    p._swZ = z0;
    p._slide = null; p.crouch = false;
    p.buildAction = 'Trepando'; p.buildActionAt = now;
    E.i = n; E.until = now + 6000;
}

// Una grieta entre bloques de hielo: trepa hasta el primer sitio donde se aguanta de pie, o hasta el filo si detrás baja
function iceClimb(p, E, now) {
    const q = E.pts[E.i], z0 = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y), z = World.heightAt(q[0], q[1]);
    if (!World.ice || z < z0 + 0.6 || !icy(cellAt(q[0], q[1])) && !World.iceCut(p.x, p.y, q[0], q[1])) return false;
    let n = E.i, top = z;
    while (n < E.pts.length - 1 && icy(cellAt(E.pts[n][0], E.pts[n][1]))) {
        const h = World.heightAt(E.pts[n + 1][0], E.pts[n + 1][1]);
        n++;
        if (h < top - 0.3) break;
        top = Math.max(top, h);
    }
    const h = top - z0, [x, y] = E.pts[n], z1 = World.heightAt(x, y);
    if (h > ICE_CLIMB + 0.5) return false;
    // (al otro lado del filo cae él solo: se le deja a la altura del filo y Match le baja)
    p._mantle = { t0: now, dur: 500 + h * 200, x0: p.x, y0: p.y, x1: x, y1: y, z0, z1: Math.max(z1, top - 2), peak: top + 0.15 };
    p._swZ = z0; p._slide = null; p.crouch = false;
    p.buildAction = 'Trepando'; p.buildActionAt = now;
    E.i = n; E.until = now + 6000;
    return true;
}

export const active = (p) => !!(p._esc && p._esc.pts);
