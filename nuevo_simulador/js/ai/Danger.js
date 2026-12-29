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
import * as Priority from './Priority.js';
import { World } from '../World.js';
import * as Builds from '../Builds.js';
import * as Cloak from '../Cloak.js';
import * as Hunch from './Hunch.js';
import * as NoMats from './NoMats.js';
import { rangeOf } from './Range.js';
import * as Lessons from './Lessons.js';
import { BODY } from '../ballistics.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

// Rivales que cuentan como amenaza para p ahora (posición estimada y peso)
export function threats(p, b, now) {
    const out = [], mist = p.cloakAt && Cloak.left(p, now) > 0 ? 0.25 : 1;   // (invisible, recto: ai/Mist.js)
    for (const m of b.mem.values()) {
        const w = Hunch.weight(p, m, now, 9000);
        if (w < 0.2 || !m.ref.alive || m.ref.isKnocked) continue;
        const z = typeof m.ref.z === 'number' && now - m.t < 3000 ? m.ref.z : World.heightAt(m.x, m.y);
        // (busy: está a lo suyo, peleando con otro o curándose: es el momento de pasar)
        const busy = (m.fighting && m.fighting !== p) || (m.heardFight && now - m.heardFight.t < 2500) || (now - m.seenT < 800 && m.ref.isHealing);
        out.push({ x: m.x, y: m.y, z, w: w * mist, busy: !!busy });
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
        if (!World.hasLineOfSight(f.x, f.y, x, y, BODY.eye + Math.max(0, f.z - fg), BODY.chest)) continue;
        d += f.w * Math.sqrt(1 - r / R) * (up > 3 ? 1.35 : 1);
    }
    return d;
}

// Lo que se lee del camino además de si le ven: pasar pegado a alguien (ahí te sale con la escopeta),
// quedarse entre dos que te ven por lados opuestos (te tapas de uno y te da el otro) y, al revés,
// los que están ocupados con otro, que apenas cuentan. wit (0-1): lo bien que lee la rotación
function read(x, y, foes, wit) {
    if (!foes.length || !World.ready) return 0;
    let d = 0;
    const seen = [];
    for (const f of foes) {
        const r = hyp(f.x, f.y, x, y), calm = f.busy ? 1 - wit * 0.6 : 1;
        if (r < 3.2) d += f.w * calm * (1 - r / 3.2) * 1.6 * wit;
        const s = at(x, y, [f]) * calm;
        if (!s) continue;
        d += s;
        for (const o of seen) {
            const cos = ((f.x - x) * (o.x - x) + (f.y - y) * (o.y - y)) / ((r || 1) * (hyp(o.x, o.y, x, y) || 1));
            if (cos < -0.2) d += Math.min(s, o.s) * (0.3 - cos) * wit;
        }
        seen.push({ x: f.x, y: f.y, s });
    }
    return d;
}

// Peligro acumulado por un tramo (muestras cada ~1,2 unidades, solo los primeros `maxLen`)
function segDanger(ax, ay, bx, by, foes, maxLen, avoid = [], wit = 0) {
    const L = hyp(ax, ay, bx, by);
    const len = Math.min(L, maxLen);
    if (len < 0.3) return { sum: 0, len: L };
    const n = Math.max(1, Math.ceil(len / 1.2));
    let sum = 0;
    for (let i = 1; i <= n; i++) {
        const t = (i / n) * (len / L);
        const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
        sum += ((wit ? read(x, y, foes, wit) : at(x, y, foes)) + (avoid.length ? Lessons.areaAt(x, y, avoid) : 0)) * (len / n);
    }
    return { sum, len: L };
}

// Cuánto le importa el peligro a p (unidades de camino que daría de rodeo por cada unidad de
// peligro): posicionamiento + sin materiales para taparse − prisa
export function care(p, urgency) {
    const pos = Builds.stat(p, 'positioning');
    return (0.6 + pos * 2.2 + NoMats.level(p) * 1.6) * (1 - clamp(urgency) * 0.75);
}

// Dúos: por dónde se va lo decide el que marca la rotación; el otro le sigue (si cada uno esquiva por
// su lado, se separan). Devuelve el cerebro del que manda, o null si decide él
function lead(p, b, r) {
    const t = p.teammate;
    if (!t || !t.alive || t.isKnocked || t.isHuman || !t.brain || r.by == null || r.by === p.id) return null;
    return hyp(p.x, p.y, t.x, t.y) < 5 ? t.brain : null;
}

// Camino de rotación hacia r: devuelve un punto intermedio (desvío) o null (ir recto)
export function route(match, p, b, r, now, urgency, inZone, near = 0) {
    if (!World.ready) return null;
    const L0 = lead(p, b, r);
    if (L0) {
        const w = L0.goal && L0.goal.type === 'ROTATE' && L0.dRoute && L0.dRoute.wp;
        b.dRoute = null;
        return w && hyp(p.x, p.y, w.x, w.y) > 0.9 && (!inZone || inZone(w.x, w.y)) ? w : null;
    }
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
    b.dRoute = { tx: r.x, ty: r.y, until: now + every, wp: null, near };
    const L = hyp(p.x, p.y, r.x, r.y);
    const wit = clamp(pos * 0.6 + Builds.stat(p, 'gameSense') * 0.4);
    // Con prisa ya no da rodeos, pero sigue sin pasar por encima de nadie: esquiva al que tiene delante
    const rush = urgency > 0.92;
    if (L < (wit ? 1.5 : 2.5) || (rush && (!wit || p.inStorm || !b.ctx || b.ctx.slack < 4000))) return null;
    const foes = threats(p, b, now);
    // (y los sitios donde le mataron rotando en otras partidas: ai/Lessons.js)
    const avoid = rush ? [] : Lessons.areas(b);
    if (!foes.length && !avoid.length) return null;
    if (!avoid.length && Math.random() > 0.45 + pos * 0.55 + NoMats.level(p) * 0.3) return null;
    const k = care(p, urgency);
    const ux = (r.x - p.x) / L, uy = (r.y - p.y) / L;
    const look = rush ? 5 : 14;                                    // solo cuenta el tramo cercano (luego sabrá más)
    const direct = segDanger(p.x, p.y, r.x, r.y, foes, look, avoid, wit);
    const remembered = avoid.length ? segDanger(p.x, p.y, r.x, r.y, [], look, avoid).sum : 0;
    let best = { cost: L + direct.sum * k, wp: null, dsum: direct.sum };
    if (direct.sum < 0.05) return null;                 // recto ya es seguro
    const along = Math.min(L * 0.55, rush ? 2.5 : 6);
    for (const side of [-1, 1]) {
        for (const off of avoid.length ? [2.5, 4.5, 7, 10] : rush ? [1.2, 2.2] : wit && L < 8 ? [1.3, 2.5, 4.5] : [2.5, 4.5, 7]) {
            let wx = p.x + ux * along - uy * off * side, wy = p.y + uy * along + ux * off * side;
            const w = World.nearestWalkable(wx, wy, 1.5);
            if (!w) continue;
            wx = w.x; wy = w.y;
            if (inZone && !inZone(wx, wy)) continue;
            const a = segDanger(p.x, p.y, wx, wy, foes, look, avoid, wit);
            const rest = Math.max(0, look - a.len);
            const c2 = segDanger(wx, wy, r.x, r.y, foes, rest, avoid, wit);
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

// Con tiempo de sobra y alguien cruzándose por delante, no sale a que le vea: se queda tapado unos
// segundos, le deja pasar (o que se líe con otro) y luego sigue. Una vez por rotación, no siempre
export function letPass(match, p, b, now, slack) {
    if (!World.ready) return false;
    const t = p.teammate && p.teammate.alive ? p.teammate : null;
    if (t && (t.isHuman || t.isKnocked)) return false;
    const L0 = t && b.rot ? lead(p, b, b.rot) : null;
    if (L0) {
        if (!(L0.letPass && now < L0.letPass.until) || slack < 8000 || p.inStorm || (p.totalMaterials || 0) < 40) return false;
        p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 800); p.shootTarget = null; p.shootMode = null;
        return true;
    }
    if (t && b.rot && b.rot.by !== p.id) return false;           // (va separado: a juntarse, no a esperar)
    const W = b.letPass;
    if (W && now < W.until) {
        const m = b.mem.get(W.id);
        const gone = !m || !m.ref.alive || m.ref.isKnocked || now - m.t > 2500 || hyp(p.x, p.y, m.x, m.y) > 7;
        if (gone || slack < 8000 || p.inStorm) { W.until = 0; p.isBoxed = false; p.boxTimer = 0; return false; }
        p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 800); p.shootTarget = null; p.shootMode = null;
        return true;
    }
    if (W && now < W.next) return false;
    b.letPass = { until: 0, next: now + 700, id: 0 };
    if (slack < 14000 || slack === Infinity || p.inStorm || (p.totalMaterials || 0) < 90) return false;
    if (now - (p.lastThreatTime || 0) < 2500) return false;      // (ya le han visto: eso es otra cosa)
    let e = null, ed = 6;
    for (const m of b.mem.values()) {
        if (now - m.t > 1500 || m.by === 'intuición' || !m.ref.alive || m.ref.isKnocked || m.ref.isBoxed) continue;
        const d = hyp(p.x, p.y, m.x, m.y), v = Math.hypot(m.ref.vx || 0, m.ref.vy || 0);
        if (d < ed && d > 1.2 && v > 0.004 && m.ref.shootTarget !== p && !Priority.first(match, p, b, m)) { ed = d; e = m; }
    }
    if (!e) return false;
    const wit = Builds.stat(p, 'positioning') * 0.5 + Builds.stat(p, 'survival') * 0.5;
    b.letPass.next = now + 9000;
    if (Math.random() > wit * 0.8 - Builds.stat(p, 'aggression') * 0.25) return false;
    b.letPass = { until: now + 3000 + wit * 2500, next: now + 15000, id: e.ref.id };
    b.history.unshift({ t: now, text: `Va bien de tiempo: deja pasar a ${e.ref.nombre} antes de rotar` });
    if (b.history.length > 6) b.history.length = 6;
    return true;
}

// ¿Es mal sitio para pararse (curarse, picar)? true si lo ven y no lleva materiales para taparse
export function badSpot(p, b, x, y, now) {
    const foes = threats(p, b, now);
    if (!foes.length) return false;
    const lim = 0.25 + (p.totalMaterials || 0) / 400;
    return at(x, y, foes) > lim;
}
