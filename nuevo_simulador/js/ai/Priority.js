// ===================== ORDEN DE PASO =====================
// En una zona llena no se mueve el que quiere, sino el que tiene sitio: el que se para nada más pisar la zona, en el
// lado por el que entra todo el lobby, tiene que esperar a los de delante y rota siempre con gente a la espalda. Los
// que juegan bien las rotaciones evitan esa cola:
//  · se meten más adentro que los demás (un tercio de la zona, no la raya) y hacia el lado muerto, por donde no
//    ha tenido que venir nadie: desde ahí se sale el primero salga la zona donde salga
//  · la zona de después manda: si la siguiente cae dentro, cuanto más centrado mejor; si cae en el borde, el
//    centro no la coge nunca y el mejor sitio es unos metros por dentro de la raya
//  · en la del borde, la mitad que aún está en la tormenta es el lado vacío: se rodea y se entra con ella
//  · si al llegar su sitio está cogido, busca otro mientras quede tiempo; pasar por delante de uno encajado, no
// Solo usa las reglas de la tormenta, el mapa y los rivales que conoce. Depende de colocación y visión de juego.
//
// Estado: b.prio = { key, n } (cuántas veces se ha recolocado en esta zona)
import * as Builds from '../Builds.js';
import { World } from '../World.js';
import * as Phase from './Phase.js';
import * as Foresee from './Foresee.js';
import * as Danger from './Danger.js';
import * as Gaps from './Gaps.js';
import { phaseKind } from '../stormConfig.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v)), hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
export const wit = (p) => clamp(Builds.stat(p, 'positioning') * 0.55 + Builds.stat(p, 'gameSense') * 0.3 + Builds.stat(p, 'survival') * 0.15);

// A qué hondura conviene ponerse (0 centro, 1 raya) según cómo caiga la zona de después
function depths(match) {
    const i = match.phaseIndex + 1, C = match.STORM_CONFIG[i], kind = C ? phaseKind(C, i) : 'inside';
    return kind === 'edge' ? [0.55, 0.7, 0.82] : kind === 'moving' ? [0.4, 0.6, 0.78] : [0.3, 0.48, 0.66];
}

// Rivales conocidos hace poco: { x, y, w }
function known(p, b, now) {
    const l = [];
    for (const m of b.mem.values()) {
        const e = m.ref;
        if (!e || !e.alive || e.isKnocked || m.by === 'intuición' || now - m.t > 15000 || (p.team != null && e.team === p.team)) continue;
        l.push({ x: m.x, y: m.y, w: 1 - (now - m.t) / 20000 });
    }
    return l;
}

// Mejor sitio de la zona anunciada. (tx, ty): el que ya tenía pensado
export function spot(match, p, b, zx, zy, zr, tx, ty, now) {
    const k = wit(p);
    if (k < 0.3 || !World.ready || Phase.stage(match) < 1 || Phase.isMoving(match) || zr < 1.5) return null;
    const G = Foresee.gather(match, p, b, zx, zy, zr, now), foes = known(p, b, now), dFoes = Danger.threats(p, b, now), h0 = World.heightAt(zx, zy);
    const D = depths(match), mid = D[1], late = Phase.stage(match) >= 3, near = Math.max(1.6, Math.min(4, zr * 0.3));
    const cost = (x, y) => {
        const d = hyp(p.x, p.y, x, y), dep = hyp(x, y, zx, zy) / zr;
        let v = d * (late ? 0.2 : 0.24) + Math.abs(dep - mid) * 1.6 + G(x, y) * (0.6 + k * 0.6);
        const lx = x - p.x, ly = y - p.y, L2 = lx * lx + ly * ly || 1;
        for (const f of foes) {
            v += f.w * Math.max(0, 1 - hyp(f.x, f.y, x, y) / near) * 2.2;                  // (el sitio ya es de alguien)
            const t = clamp(((f.x - p.x) * lx + (f.y - p.y) * ly) / L2);
            if (t > 0.1 && t < 0.95) v += f.w * Math.max(0, 1 - hyp(p.x + lx * t, p.y + ly * t, f.x, f.y) / 2.5) * 1.1;   // (y por el camino)
        }
        v += Danger.at(x, y, dFoes) * 0.5;
        if (late) v += Math.min(4, Gaps.load(match, p, p.x, p.y, x, y, now)) * 0.25;
        return v - clamp((World.heightAt(x, y) - h0) / 8, -1, 1) * 0.7;
    };
    let best = null, bv = cost(tx, ty) - 0.15;
    for (const dep of D) for (let i = 0; i < 12; i++) {
        const a = (i + b.seedA) * Math.PI / 6, x = zx + Math.cos(a) * zr * dep, y = zy + Math.sin(a) * zr * dep;
        if (!World.isWalkable(x, y) || World.isWater(x, y)) continue;
        const v = cost(x, y) + (Math.random() - 0.5) * (1 - k) * 4;
        if (v < bv) { bv = v; best = { x, y }; }
    }
    return best;
}

// ¿Le han cogido el sitio al que iba (o le ha crecido una cola al lado) y aún le da tiempo a buscar otro?
export function taken(match, p, b, R, now) {
    const st = Phase.stage(match);
    if (!R || R.ahead || st < 2 || st > 4 || Phase.isMoving(match) || (b.prio && b.prio.key === R.key && (b.prio.n >= 2 || now < b.prio.at))) return false;
    const c = b.ctx;
    if (!c || c.inStorm || c.slack < 9000 || p.shootTarget || wit(p) < 0.4 || hyp(p.x, p.y, R.x, R.y) > 6) return false;
    let n = 0;
    for (const m of b.mem.values()) {
        const e = m.ref;
        if (e && e.alive && !e.isKnocked && m.by !== 'intuición' && now - m.t < 4000 && !(p.team != null && e.team === p.team) && hyp(m.x, m.y, R.x, R.y) < 1.5) n++;
    }
    if (!n) return false;
    b.prio = { key: R.key, n: (b.prio && b.prio.key === R.key ? b.prio.n : 0) + 1, at: now + 6000 };
    return true;
}

// ---------- seguir ----------
// Lo que se gana por llegar al sitio y no quedarse en la raya (0..1): ya dentro de la zona que viene pero en el
// borde, por donde entra todo el mundo. Los que juegan bien siguen hacia dentro mientras está libre
export function push(match, p, rot, now) {
    const st = Phase.stage(match), s = match.storm;
    if (!rot || rot.ahead || st < 1 || Phase.isMoving(match) || s.targetRadius < 1.5) return 0;
    const dep = hyp(p.x, p.y, s.targetX, s.targetY) / s.targetRadius, R = hyp(rot.x, rot.y, s.targetX, s.targetY) / s.targetRadius;
    if (dep > 1 || hyp(p.x, p.y, rot.x, rot.y) < 1.2) return 0;    // (fuera de la zona ya manda la prisa por entrar)
    return clamp((wit(p) - 0.25) / 0.5) * clamp((dep - Math.max(0.5, R)) / 0.3) * (st >= 3 ? 1 : 0.3);           // (con la zona aún grande, cruzarla es cruzarse con gente)
}

// Fuera de la zona que viene y rotando hacia ella (en el final): lo primero es entrar
export function busy(match, p, b) {
    const s = match.storm;
    return !!(b.goal && b.goal.type === 'ROTATE' && b.rot && !b.rot.ahead && Phase.stage(match) >= 3 && p.surgeStatus !== 'BELOW'
        && Builds.stat(p, 'positioning') > 0.25 && hyp(p.x, p.y, s.targetX, s.targetY) > s.targetRadius * 0.9 && hyp(p.x, p.y, b.rot.x, b.rot.y) > 0.8);
}
// ¿Pasa él primero? Se deja pasar al que va por delante; pararse por uno que viene detrás es ponerse a la cola
export function first(match, p, b, m) {
    const s = match.storm, R = b.rot;
    if (!R || Phase.stage(match) < 3 || wit(p) < 0.35) return false;
    const me = hyp(p.x, p.y, s.targetX, s.targetY), him = hyp(m.x, m.y, s.targetX, s.targetY);
    return me > s.targetRadius * 0.9 && (me < him + 0.5 || hyp(m.x, m.y, R.x, R.y) > hyp(p.x, p.y, R.x, R.y));
}
// Rotando con la zona encima, pararse a abrir la pared para darle a uno que va tapado es regalar el sitio: solo si
// le corta el paso o lo tiene pegado. true: que siga andando
export function goOn(match, p, b, e, now) {
    const g = b.goal, s = match.storm, R = b.rot;
    if (!e || !R || !g || g.type !== 'ROTATE' || p.isHuman || Phase.stage(match) < 2) return false;
    if (hyp(p.x, p.y, s.targetX, s.targetY) <= s.targetRadius * 0.9) return false;
    const d = hyp(p.x, p.y, e.x, e.y), go = hyp(p.x, p.y, R.x, R.y);
    if (d < 1 || go < 0.6) return false;
    const f = ((e.x - p.x) * (R.x - p.x) + (e.y - p.y) * (R.y - p.y)) / (go * go);
    if (f > 0 && f < 1.1 && d < 3 && hyp(e.x, e.y, p.x + (R.x - p.x) * f, p.y + (R.y - p.y) * f) < 0.8) return false;   // (en medio)
    return match.sightBetween(p, e, now).piece != null || Builds.stat(p, 'positioning') > 0.3 && d > 3 && e.shootTarget !== p;
}
