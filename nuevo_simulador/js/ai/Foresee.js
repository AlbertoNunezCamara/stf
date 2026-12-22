// =============================================================================
// Foresee.js — anticiparse a la zona siguiente
// -----------------------------------------------------------------------------
// Nadie sabe dónde saldrá la próxima zona, pero el que juega mucho conoce las reglas: después de la
// pequeña viene la del borde (50/50), después se mueve siempre la misma distancia, y nunca acaba
// en el agua ni pegada al final del mapa. Con eso no se adivina: se coloca donde le venga bien salga
// lo que salga (ni le pille al otro lado, ni tenga que cruzar con todos), con poca gente al lado
// y mejor en alto. Y como ya sabe que habrá que moverse, sale antes que los demás.
// Solo usa reglas y mapa (nunca la zona futura). Depende de gameSense, positioning y preparation.
// =============================================================================
import * as Builds from '../Builds.js';
import { World } from '../World.js';
import * as Phase from './Phase.js';
import * as Danger from './Danger.js';
import { phaseKind } from '../stormConfig.js';
import { getMapType, getMapChar } from '../constants_utils.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const N = 12;

// En dúos no (de momento): con la pareja viva ya manda el que marca la rotación (ai/Duo.js) y medido no
// les aportaba nada
const active = (p) => !(p.teammate && p.teammate.alive);

export function wit(p) {
    return clamp(Builds.stat(p, 'gameSense') * 0.4 + Builds.stat(p, 'positioning') * 0.35 + Builds.stat(p, 'preparation') * 0.25);
}

// Dónde podría caer la zona que viene después de la anunciada: { r, at: [centros posibles] }
function nextZones(match, x, y, R) {
    const i = match.phaseIndex + 1, C = match.STORM_CONFIG[i];
    if (!C) return null;
    const kind = phaseKind(C, i), r = Math.max(0, C.radius || 0);
    const dist = kind === 'moving' ? C.moveDist || 4 : kind === 'edge' ? R : Math.max(0, R - r) * 0.5;
    const at = [];
    for (let k = 0; k < N; k++) {
        const a = k * Math.PI * 2 / N, cx = x + Math.cos(a) * dist, cy = y + Math.sin(a) * dist;
        if (cx < 10 || cx > 90 || cy < 10 || cy > 90 || getMapType(cx, cy) === 'WATER' || getMapChar(cx, cy) === '0') continue;
        at.push({ x: cx, y: cy });
    }
    return at.length ? { r, at } : null;
}

// Mejor sitio de la zona anunciada (zx, zy, zr) para p, partiendo del que ya había pensado (tx, ty)
export function spot(match, p, b, zx, zy, zr, tx, ty, now) {
    if (!active(p) || !World.ready || Phase.stage(match) < 3 || Phase.isMoving(match)) return null;
    const k = wit(p);
    if (k < 0.35) return null;                                   // (los que no leen la partida ni lo piensan)
    const nx = nextZones(match, zx, zy, zr);
    if (!nx) return null;
    const foes = Danger.threats(p, b, now);
    const h0 = World.heightAt(zx, zy);
    const cost = (x, y) => {
        // Lo que tendría que andar de media y en el peor caso
        let sum = 0, worst = 0;
        for (const c of nx.at) { const d = Math.max(0, hyp(x, y, c.x, c.y) - nx.r * 0.7); sum += d; worst = Math.max(worst, d); }
        let v = (sum / nx.at.length) * 0.6 + worst * 0.25;
        v += hyp(p.x, p.y, x, y) * 0.18;
        for (const f of foes) v += f.w * Math.max(0, 1 - hyp(f.x, f.y, x, y) / 3.5) * 2.5;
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
