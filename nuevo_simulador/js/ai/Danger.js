// ===================== MAPA DE PELIGRO =====================
// "¿Dónde me pueden dar?" para cada bot, con lo que sabe (visto, oído, intuido: Hunch.weight).
// Un punto es peligroso si algún rival que conoce lo tiene a tiro de fusil y con línea de visión
// (terreno, edificios, rocas y bosque tapan; World.hasLineOfSight), y más si ese rival está más alto.
//
//  · at(): peligro de un punto (0 = nadie lo ve; ~1 por rival que lo ve de cerca).
//  · route(): al rotar, elige por dónde ir: recto o desviándose por un lado (un punto intermedio),
//    lo que tenga menos peligro por el camino sin dar un rodeo absurdo. Lo que pesa el peligro
//    depende del posicionamiento, de los materiales que lleve para taparse y de la prisa (zona).
// Cada bot lo calcula de vez en cuando (no cada tick) y solo para el tramo cercano del camino.
import { World } from '../World.js';
import * as Builds from '../Builds.js';
import * as Hunch from './Hunch.js';
import * as NoMats from './NoMats.js';
import { rangeOf } from './Range.js';
import * as Lessons from './Lessons.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

// Rivales que cuentan como amenaza para p ahora (posición estimada y peso)
export function threats(p, b, now) {
    const out = [];
    for (const m of b.mem.values()) {
        const w = Hunch.weight(p, m, now, 9000);
        if (w < 0.2 || !m.ref.alive || m.ref.isKnocked) continue;
        const z = typeof m.ref.z === 'number' && now - m.t < 3000 ? m.ref.z : World.heightAt(m.x, m.y);
        out.push({ x: m.x, y: m.y, z, w });
    }
    return out;
}

const RANGE = () => rangeOf('RIFLE') + 0.5;

export function at(x, y, foes) {
    if (!foes.length || !World.ready) return 0;
    const R = RANGE(), gz = World.heightAt(x, y);
    let d = 0;
    for (const f of foes) {
        const r = hyp(f.x, f.y, x, y);
        if (r > R || r < 0.3) continue;
        // (desde arriba se ve y se da mejor)
        const up = f.z - gz, fg = World.heightAt(f.x, f.y);
        if (!World.hasLineOfSight(f.x, f.y, x, y, 1.6 + Math.max(0, f.z - fg), 1.3)) continue;
        d += f.w * Math.sqrt(1 - r / R) * (up > 3 ? 1.35 : 1);
    }
    return d;
}

// Peligro acumulado por un tramo (muestras cada ~1,2 unidades, solo los primeros `maxLen`)
function segDanger(ax, ay, bx, by, foes, maxLen, avoid = []) {
    const L = hyp(ax, ay, bx, by);
    const len = Math.min(L, maxLen);
    if (len < 0.3) return { sum: 0, len: L };
    const n = Math.max(1, Math.ceil(len / 1.2));
    let sum = 0;
    for (let i = 1; i <= n; i++) {
        const t = (i / n) * (len / L);
        const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
        sum += (at(x, y, foes) + (avoid.length ? Lessons.areaAt(x, y, avoid) : 0)) * (len / n);
    }
    return { sum, len: L };
}

// Cuánto le importa el peligro a p (unidades de camino que daría de rodeo por cada unidad de
// peligro): posicionamiento + sin materiales para taparse − prisa
export function care(p, urgency) {
    const pos = Builds.stat(p, 'positioning');
    return (0.6 + pos * 2.2 + NoMats.level(p) * 1.6) * (1 - clamp(urgency) * 0.75);
}

// Camino de rotación hacia r: devuelve un punto intermedio (desvío) o null (ir recto)
export function route(match, p, b, r, now, urgency, inZone) {
    if (!World.ready) return null;
    const R0 = b.dRoute;
    // Sigue el desvío elegido hasta llegar (o hasta replanificar)
    if (R0 && R0.tx === r.x && R0.ty === r.y && now < R0.until) {
        if (!R0.wp) return null;
        if (hyp(p.x, p.y, R0.wp.x, R0.wp.y) > 0.9) return R0.wp;
        R0.wp = null; return null;
    }
    const pos = Builds.stat(p, 'positioning');
    // Los que se posicionan peor replanifican menos (y a veces ni miran)
    const every = 1200 + (1 - pos) * 2500;
    b.dRoute = { tx: r.x, ty: r.y, until: now + every, wp: null };
    const L = hyp(p.x, p.y, r.x, r.y);
    if (L < 2.5 || urgency > 0.92) return null;
    const foes = threats(p, b, now);
    // (y los sitios donde le mataron rotando en otras partidas: ai/Lessons.js)
    const avoid = Lessons.areas(b);
    if (!foes.length && !avoid.length) return null;
    if (!avoid.length && Math.random() > 0.45 + pos * 0.55 + NoMats.level(p) * 0.3) return null;
    const k = care(p, urgency);
    const ux = (r.x - p.x) / L, uy = (r.y - p.y) / L;
    const look = 14;                                    // solo cuenta el tramo cercano (luego sabrá más)
    const direct = segDanger(p.x, p.y, r.x, r.y, foes, look, avoid);
    const remembered = avoid.length ? segDanger(p.x, p.y, r.x, r.y, [], look, avoid).sum : 0;
    let best = { cost: L + direct.sum * k, wp: null, dsum: direct.sum };
    if (direct.sum < 0.05) return null;                 // recto ya es seguro
    const along = Math.min(L * 0.55, 6);
    for (const side of [-1, 1]) {
        for (const off of avoid.length ? [2.5, 4.5, 7, 10] : [2.5, 4.5, 7]) {
            let wx = p.x + ux * along - uy * off * side, wy = p.y + uy * along + ux * off * side;
            const w = World.nearestWalkable(wx, wy, 1.5);
            if (!w) continue;
            wx = w.x; wy = w.y;
            if (inZone && !inZone(wx, wy)) continue;
            const a = segDanger(p.x, p.y, wx, wy, foes, look, avoid);
            const rest = Math.max(0, look - a.len);
            const c2 = segDanger(wx, wy, r.x, r.y, foes, rest, avoid);
            const dsum = a.sum + c2.sum;
            const cost = a.len + c2.len + dsum * k;
            if (cost < best.cost - 0.3) best = { cost, wp: { x: wx, y: wy }, dsum };
        }
    }
    if (!best.wp) return null;
    b.dRoute.wp = best.wp;
    b.dRoute.until = now + every + 2500;
    if (!b.dSaid || now - b.dSaid > 8000) {
        b.dSaid = now;
        const memo = remembered > direct.sum * 0.5 && avoid[0];
        b.history.unshift({ t: now, text: memo ? `Recuerda que le mataron rotando por ${avoid.find(l => l.name) ? avoid.find(l => l.name).name : 'ahí'}: lo bordea` : NoMats.level(p) > 0.5 ? 'Sin materiales: rota por donde no le pueden ver' : 'Rota por donde no le ven (evita las líneas de tiro)' });
        if (b.history.length > 6) b.history.length = 6;
    }
    return best.wp;
}

// ¿Es mal sitio para pararse (curarse, picar)? true si lo ven y no lleva materiales para taparse
export function badSpot(p, b, x, y, now) {
    const foes = threats(p, b, now);
    if (!foes.length) return false;
    const lim = 0.25 + (p.totalMaterials || 0) / 400;
    return at(x, y, foes) > lim;
}
