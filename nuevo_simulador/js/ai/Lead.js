// ===================== EL BORDE BUENO =====================
// Cuando la zona final ya se está moviendo se ve hacia dónde va. Ir detrás de ella todo el rato es ir andando y
// destapado entre todos los demás. El que lo lee va a saltos: elige un sitio del lado de delante donde la
// tormenta tarde en llegar, en un hueco suyo (lejos de los que conoce y sin construcciones de otros), se encaja
// allí y no se mueve hasta que le toca; entonces, al siguiente.
// Solo usa la zona anunciada. Estado: b.lead = { key, x, y, until (próxima revisión), load }

import * as Builds from '../Builds.js';
import { World } from '../World.js';
import * as Gaps from './Gaps.js';
import { coverTime } from './Ahead.js';

const st = (p, k) => Builds.stat(p, k), rnd = Math.random;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const dbg = (k) => { const D = globalThis.__bfDbg; if (D) D[k] = (D[k] || 0) + 1; };
export const wit = (p) => st(p, 'positioning') * 0.5 + st(p, 'gameSense') * 0.35 + st(p, 'survival') * 0.15;

// Con gente y construcciones en medio no se anda en línea recta: lo que tarda en hacer una unidad (ms) y con cuánto tiempo por
// delante se va de un sitio. Los que lo leen peor cuentan con el camino libre
const packed = (match) => clamp((match.alivePlayers.length - 3) / 10);
const pace = (match, p) => 1450 + packed(match) * (300 + wit(p) * 900);
export const leave = (match, p) => 3500 + packed(match) * wit(p) * 3500;

// Brain.wantRotation con la zona moviéndose. edge(x, y): ms hasta que la tormenta llega ahí
export function spot(match, p, b, key, now, edge) {
    const s = match.storm, w = wit(p), cfg = match.STORM_CONFIG[match.phaseIndex] || {};
    const x0 = s.prevX ?? s.x, y0 = s.prevY ?? s.y, r0 = s.prevRadius ?? s.radius, mx = s.targetX - x0, my = s.targetY - y0;
    if (!World.ready || hyp(0, 0, mx, my) < 0.5 || w < 0.15 || !cfg.close) return null;
    const L = b.lead, same = L && L.key === key;
    const P = pace(match, p), go = leave(match, p), left = same ? edge(L.x, L.y) : 0, walkL = same ? hyp(p.x, p.y, L.x, L.y) * P : 0;
    if (same && now < L.until && left > walkL + go) return L;
    // Los que conoce
    const foes = [];
    for (const m of b.mem.values()) {
        const e = m.ref;
        if (e && e.alive && !e.isKnocked && !(p.team != null && e.team === p.team) && m.by !== 'intuición' && now - m.t < 7000) foes.push(m);
    }
    // Sitios por donde va a pasar la zona, cada cierto tiempo
    const f0 = clamp((now - match.lastPhaseChange) / cfg.close), a0 = Math.atan2(my, mx);
    // Un lado y a él: por el medio van todos, y cruzarse de un lado al otro es pasar por delante de los demás. Se queda en el
    // suyo (el lado en el que está respecto a hacia dónde va la zona), y más cuanta más gente quede
    const M = hyp(0, 0, mx, my), nx = -my / M, ny = mx / M, lat = (p.x - x0) * nx + (p.y - y0) * ny, own = Math.abs(lat) > 0.3 ? Math.sign(lat) : b.seedA < 0.5 ? -1 : 1;
    const full = clamp((match.alivePlayers.length - 6) / 14) * w;
    const flank = (x, y) => full * 0.3 * clamp(((x - x0) * nx + (y - y0) * ny) * own / Math.max(0.6, r0 * 0.5), -1, 1);
    let best = null;
    for (const dt of [0, 7000, 14000, 22000]) {
        const f = Math.min(1, f0 + dt / cfg.close), cx = x0 + mx * f, cy = y0 + my * f, r = Math.max(0.05, r0 + (s.targetRadius - r0) * f);
        for (const k of r < 0.8 ? [0, 0.6] : [0.15, 0.5, 0.8]) for (let i = 0; i < (k ? 7 : 1); i++) {
            const a = a0 + (i - 3) * 0.75 + (b.seedA - 0.5) * 0.7, x = cx + Math.cos(a) * r * k, y = cy + Math.sin(a) * r * k;
            if (!World.isWalkable(x, y) || World.isWater(x, y) || World.isIndoor(x, y)) continue;
            const d = hyp(p.x, p.y, x, y), walk = d * P, wait = coverTime(match, x, y, now);
            if (wait > walk + 1500) continue;                         // (aún está en la tormenta cuando llegue)
            const e = edge(x, y), stay = Math.min(cfg.close * (1 - f0), e) - walk;
            if (stay < 2500 && (f0 < 0.8 || e !== Infinity)) continue;   // (acabando, solo vale uno que se quede dentro)
            if (d < 0.9 && e < go + 1500) continue;                       // (el de ahora ya se le acaba)
            let v = clamp(stay / 20000) * (0.55 + w * 0.8) - d * 0.13;
            for (const m of foes) { const q = hyp(m.x, m.y, x, y); if (q < 1.6) v -= (1 - q / 1.6) * (0.35 + w * 0.5); }
            v -= Gaps.load(match, p, p.x, p.y, x, y, now) * 0.07;
            v += flank(x, y);
            v += (rnd() - 0.5) * (1 - w) * 0.6;
            if (!best || v > best.v) best = { v, x, y };
        }
    }
    if (!best) return null;
    // (se queda en el que tenía si el otro no es claramente mejor)
    if (same && left > walkL + go) {
        const d = hyp(p.x, p.y, L.x, L.y);
        let v = clamp((Math.min(cfg.close * (1 - f0), left) - walkL) / 20000) * (0.55 + w * 0.8) - d * 0.13;
        for (const m of foes) { const q = hyp(m.x, m.y, L.x, L.y); if (q < 1.6) v -= (1 - q / 1.6) * (0.35 + w * 0.5); }
        if (best.v < v + flank(L.x, L.y) + 0.2) { L.until = now + 2500; return L; }
    }
    const q = World.nearestWalkable(best.x, best.y, 1) || best;
    dbg(same ? 'BORDE siguiente sitio' : 'BORDE primer sitio');
    return (b.lead = { key, x: q.x, y: q.y, until: now + 3000 + rnd() * 1000, load: Gaps.load(match, p, p.x, p.y, q.x, q.y, now) });
}
