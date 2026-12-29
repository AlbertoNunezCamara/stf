// =============================================================================
// Foresee.js — anticiparse a la zona siguiente
// -----------------------------------------------------------------------------
// Nadie sabe dónde saldrá la próxima zona, pero el que juega mucho conoce las reglas: después de la
// pequeña viene la del borde (50/50), después se mueve siempre la misma distancia, y nunca acaba
// en el agua (en la costa sí: stormConfig.pickZone). Con eso no se adivina: se coloca donde le venga bien salga
// lo que salga (ni le pille al otro lado, ni tenga que cruzar con todos), con poca gente al lado
// y mejor en alto. Y como ya sabe que habrá que moverse, sale antes que los demás.
// Solo usa reglas y mapa (nunca la zona futura). Depende de gameSense, positioning y preparation.
// =============================================================================
import * as Pair from './Pair.js';
import * as Builds from '../Builds.js';
import { World } from '../World.js';
import * as Phase from './Phase.js';
import * as Danger from './Danger.js';
import { phaseKind } from '../stormConfig.js';
import { getMapChar } from '../constants_utils.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const N = 12;

const active = (p) => !(p.teammate && p.teammate.alive) || Pair.able(p);   // (en dúo, los que van juntos: ai/Pair.js)

export function wit(p) {
    return clamp(Builds.stat(p, 'gameSense') * 0.4 + Builds.stat(p, 'positioning') * 0.35 + Builds.stat(p, 'preparation') * 0.25);
}

// Dónde podría caer la zona que viene después de la anunciada: { r, at: [centros posibles] }
function nextZones(match, x, y, R) {
    const i = match.phaseIndex + 1, C = match.STORM_CONFIG[i];
    if (!C) return null;
    const kind = phaseKind(C, i), r = Math.max(0, C.radius || 0);
    // (las de «dentro» caen en cualquier punto que quepa: más veces lejos del centro que cerca)
    const most = Math.max(0, R - r), rings = kind === 'moving' ? [C.moveDist || 4] : kind === 'edge' ? [R] : [most * 0.45, most * 0.85];
    // (el agua, la del mundo 3D: getMapType solo se rellena en el simulador; en Jugar y en la simulación
    // rápida decía que todo era agua y nadie elegía sitio)
    const land = (u, v) => u > 0 && u < 100 && v > 0 && v < 100 && !World.isWater(u, v) && getMapChar(u, v) !== '0';
    const at = [], room = Math.max(1, Math.min(4, r));   // (y con tierra alrededor)
    for (const dist of rings) for (let k = 0; k < N; k++) {
        const a = k * Math.PI * 2 / N, cx = x + Math.cos(a) * dist, cy = y + Math.sin(a) * dist;
        if (!land(cx, cy) || !land(cx + room, cy) || !land(cx - room, cy) || !land(cx, cy + room) || !land(cx, cy - room)) continue;
        at.push({ x: cx, y: cy });
    }
    return at.length ? { r, at } : null;
}

// Dónde se va a juntar la gente y dónde quedará hueco. Dos cosas que un buen jugador sabe sin ver nada:
//  · Por dónde entra el lobby: por el lado en que más mapa ha quedado fuera de la zona nueva; donde
//    la zona nueva va pegada al borde de la anterior no viene casi nadie.
//  · Los rivales que ha visto hace poco entrarán por su lado: cuenta el sitio al que van, no donde están.
// Devuelve f(x, y): más alto, más gente
export function gather(match, p, b, zx, zy, zr, now) {
    const s = match.storm, R = Math.max(zr, s.radius || zr), N = 12;
    const w = [];
    for (let i = 0; i < N; i++) {
        // Lo que hay entre la zona nueva y el borde de la actual en esa dirección
        const a = i * 2 * Math.PI / N, ux = Math.cos(a), uy = Math.sin(a), ox = zx - s.x, oy = zy - s.y;
        const B = ox * ux + oy * uy, C = ox * ox + oy * oy - R * R;
        w.push(Math.max(0, -B + Math.sqrt(Math.max(0, B * B - C)) - zr));
    }
    const mean = w.reduce((t, v) => t + v, 0) / N || 1;
    const to = [];
    for (const m of b.mem.values()) {
        const e = m.ref;
        if (!e || !e.alive || e.isKnocked || m.by === 'intuición' || now - m.t > 45000 || (p.team != null && e.team === p.team)) continue;
        const d = hyp(m.x, m.y, zx, zy) || 0.01, k = Math.min(1, zr * 0.65 / d);
        to.push({ x: zx + (m.x - zx) * k, y: zy + (m.y - zy) * k, w: 1 - (now - m.t) / 60000 });
    }
    return (x, y) => {
        const d = hyp(x, y, zx, zy), i = Math.round(((Math.atan2(y - zy, x - zx) / (2 * Math.PI) + 1) % 1) * N) % N;
        let v = (w[i] / mean - 1) * Math.min(1, d / (zr * 0.55)) * 0.9;
        for (const f of to) v += f.w * Math.max(0, 1 - hyp(f.x, f.y, x, y) / Math.max(2, zr * 0.45)) * 1.3;
        return v;
    };
}

// Mejor sitio de la zona anunciada (zx, zy, zr) para p, partiendo del que ya había pensado (tx, ty)
export function spot(match, p, b, zx, zy, zr, tx, ty, now) {
    // (solo en dúo: en solitario, medido, elegir así no mejoraba lo de antes; ahí se queda con el lado de menos
    // gente, en planRotation con gather)
    if (!(p.teammate && p.teammate.alive) || !active(p) || !World.ready || Phase.stage(match) < 3 || Phase.isMoving(match)) return null;
    const k = wit(p);
    if (k < 0.35) return null;                                   // (los que no leen la partida ni lo piensan)
    const nx = nextZones(match, zx, zy, zr);
    if (!nx) return null;
    const foes = Danger.threats(p, b, now);
    const h0 = World.heightAt(zx, zy);
    const G = gather(match, p, b, zx, zy, zr, now);   // (dónde se va a juntar la gente)
    const cost = (x, y) => {
        // Lo que tendría que andar de media y en el peor caso
        let sum = 0, worst = 0;
        for (const c of nx.at) { const d = Math.max(0, hyp(x, y, c.x, c.y) - nx.r * 0.7); sum += d; worst = Math.max(worst, d); }
        let v = (sum / nx.at.length) * 0.6 + worst * 0.25;
        v += hyp(p.x, p.y, x, y) * 0.18;
        for (const f of foes) v += f.w * Math.max(0, 1 - hyp(f.x, f.y, x, y) / 3.5) * 2.5;
        v += G(x, y) * (0.5 + k * 0.5);
        return v - clamp((World.heightAt(x, y) - h0) / 8, -1, 1) * 0.8;
    };
    let best = { x: tx, y: ty }, bv = cost(tx, ty);
    for (const depth of [0.15, 0.35, 0.55]) for (let i = 0; i < 8; i++) {
        const a = (i + b.seedA) * Math.PI / 4, x = zx + Math.cos(a) * zr * depth, y = zy + Math.sin(a) * zr * depth;
        const v = cost(x, y) + (Math.random() - 0.5) * (1 - k) * 5;
        if (v < bv - 0.2) { bv = v; best = { x, y }; }
    }
    return best;
}

// Lo que se tarda de verdad en llegar: en línea recta parece la mitad, pero hay que rodear casas y
// construcciones, taparse, saltar... (medido: se acercan a 0,4-0,55 u/s, no a 1). El que juega mucho lo
// cuenta; el que no, sale creyendo que llega de sobra. Multiplica el tiempo en línea recta
export function detour(match, p) {
    if (!active(p) || Phase.stage(match) < 2) return 1;
    return 1 + 0.8 * wit(p);
}

// Cuánto antes sale (ms): no todos a la vez, y sin tirar el tiempo si aún no toca
export function early(match, p, b) {
    if (!active(p)) return 0;
    const st = Phase.stage(match), k = wit(p);
    if (st < 3 || k < 0.35) return 0;
    return (st >= 4 ? 6000 : 3000) * (k - 0.2) * (0.6 + b.seedB * 0.8);
}

// ¿Rotando en las zonas finales? (MatchPlayer: ahí no guarda 12 m con todo el mundo)
export function squeeze(match, p) {
    const g = p.brain && p.brain.goal;
    return !!(match && g && (g.type === 'ROTATE' || g.type === 'STORM') && active(p) && Phase.stage(match) >= 3);
}
