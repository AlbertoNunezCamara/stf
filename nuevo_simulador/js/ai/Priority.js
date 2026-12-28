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
//  · el que llega pronto no se queda en la entrada: tiene la zona vacía delante y tiempo, así que sigue y se abre
//    hacia el lado muerto, y pica o vigila ya desde allí
//
// Estado: b.prio = { key, n } (cuántas veces se ha recolocado en esta zona), b.wide = { key } (ya se está abriendo)
import * as Builds from '../Builds.js';
import { World } from '../World.js';
import * as Phase from './Phase.js';
import * as Foresee from './Foresee.js';
import * as Danger from './Danger.js';
import * as Gaps from './Gaps.js';
import { phaseKind } from '../stormConfig.js';
import { ITEMS } from '../constants_utils.js';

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

// ---------- abrirse ----------
const left = (match, now) => {
    const C = match.STORM_CONFIG[match.phaseIndex];
    return C ? Math.max(0, (match.phaseState === 'WAITING' ? C.wait + C.close : C.close) - (now - match.lastPhaseChange)) : 0;
};
// Por dónde entra la gente (vector desde el centro de la zona que viene; largo 0..1: lo claro que está)
function entry(match, p, b, now) {
    const s = match.storm, r = Math.max(1, s.targetRadius);
    let x = (s.x - s.targetX) / r * 0.8, y = (s.y - s.targetY) / r * 0.8, n = 1;
    for (const m of b.mem.values()) {
        const e = m.ref;
        if (!e || !e.alive || e.isKnocked || m.by === 'intuición' || now - m.t > 40000 || (p.team != null && e.team === p.team)) continue;
        const d = hyp(m.x, m.y, s.targetX, s.targetY) || 1, w = 0.7 * (1 - (now - m.t) / 60000) * Math.min(1, d / (r * 0.5));
        x += (m.x - s.targetX) / d * w; y += (m.y - s.targetY) / d * w; n += w;
    }
    // (sin saber nada más: por donde ha entrado él entran los demás)
    const d = hyp(p.x, p.y, s.targetX, s.targetY) || 1;
    x += (p.x - s.targetX) / d * 0.4; y += (p.y - s.targetY) / d * 0.4;
    const L = Math.hypot(x, y) || 1;
    return { x: x / L, y: y / L, k: clamp(L / n * 1.3) };
}
// Ya ha entrado y va sobrado de tiempo: sitio nuevo, más allá. Una vez por zona. null: se queda con el que tiene
export function widen(match, p, b, key, now) {
    const st = Phase.stage(match), s = match.storm, r = s.targetRadius, k = wit(p);
    if ((b.wide && b.wide.key === key) || st < 1 || st > 4 || Phase.isMoving(match) || r < 1.5 || p.inStorm || p.surgeStatus === 'BELOW' || k < 0.35 || !World.ready) return null;
    if (now < (b.wideAt || 0)) return null;
    b.wideAt = now + 900;
    if (hyp(p.x, p.y, s.targetX, s.targetY) > r * 0.97 || p.shootTarget || now - (p.lastThreatTime || 0) < 2500) return null;
    const t = left(match, now), E = entry(match, p, b, now), foes = known(p, b, now), dF = Danger.threats(p, b, now), h0 = World.heightAt(s.targetX, s.targetY), D = depths(match);
    const near = Math.max(1.6, Math.min(4, r * 0.35));
    const cost = (x, y) => {
        const d = hyp(p.x, p.y, x, y), dep = hyp(x, y, s.targetX, s.targetY) / r, lx = x - p.x, ly = y - p.y, L2 = lx * lx + ly * ly || 1;
        let v = d * 0.05 + Math.abs(dep - D[1]) * 0.8 + ((x - s.targetX) * E.x + (y - s.targetY) * E.y) / r * E.k * (1 + k);
        for (const f of foes) {
            v += f.w * Math.max(0, 1 - hyp(f.x, f.y, x, y) / near) * 2.2;
            const q = clamp(((f.x - p.x) * lx + (f.y - p.y) * ly) / L2);
            if (q > 0.1 && q < 0.95) v += f.w * Math.max(0, 1 - hyp(p.x + lx * q, p.y + ly * q, f.x, f.y) / 2) * 1.2;
        }
        return v + Danger.at(x, y, dF) * 0.5 - clamp((World.heightAt(x, y) - h0) / 8, -1, 1) * 0.4;
    };
    let best = null, bv = cost(p.x, p.y) - 0.35;                    // (ya está bien donde está)
    for (const dep of D) for (let i = 0; i < 12; i++) {
        const a = (i + b.seedB) * Math.PI / 6, x = s.targetX + Math.cos(a) * r * dep, y = s.targetY + Math.sin(a) * r * dep;
        if (hyp(p.x, p.y, x, y) * 1400 + 3000 > t || !World.isWalkable(x, y) || World.isWater(x, y)) continue;   // (que le dé tiempo a llegar y colocarse)
        const v = cost(x, y) + (Math.random() - 0.5) * (1 - k);
        if (v < bv) { bv = v; best = { x, y }; }
    }
    if (!best) return null;
    b.wide = { key, x: best.x, y: best.y };
    b.history.unshift({ t: now, text: 'Ha llegado pronto: sigue y se abre al lado con menos gente' });
    if (b.history.length > 6) b.history.length = 6;
    return best;
}

// ---------- llegar entero ----------
// Lo que de verdad le devuelven las curas que lleva (vendas con la vida llena no arreglan el escudo)
function gain(p) {
    let hp = Math.max(0, 100 - p.hp), sh = Math.max(0, 100 - (p.shield || 0)), got = 0;
    for (const k of ['slot3', 'slot4', 'slot5']) {
        const it = p.inventory[k], I = it && it.count > 0 && ITEMS[it.key];
        if (!I || !/^HEAL/.test(I.type || '')) continue;
        const n = (I.healAmount || 0) * it.count, cap = I.maxCap || 100;
        if (I.type !== 'HEAL_SHIELD') { const g = Math.min(hp, n, Math.max(0, cap - p.hp)); hp -= g; got += g; }
        if (I.type !== 'HEAL_HP') { const g = Math.min(sh, n, Math.max(0, cap - (p.shield || 0))); sh -= g; got += g; }
    }
    return got;
}
// En las últimas zonas se rota con prisa siempre, y así se llegaba tocado con las curas en la mochila. Si le da
// tiempo, o ya está dentro, y no tiene a nadie encima (o está en su caja), primero se cura
export function mend(match, p, c, inNext, foeD, now) {
    if (Phase.stage(match) < 3 || p.inStorm || p.isHuman) return 0;
    const g = gain(p);
    if (g < 25 || !(c.slack > 8000 || (inNext && c.tCatch > 6000))) return 0;
    const walls = Builds.enclosure(match, p).walls;
    if (walls < 3 && (foeD < 2.5 || now - (p.lastThreatTime || 0) < 2000)) return 0;
    return clamp(g / 70) * (0.35 + wit(p) * 0.5) * (1 - clamp(c.surge || 0) * 0.7) * (walls >= 3 || foeD > 6 ? 1 : 0.7);
}

// ---------- seguir ----------
// Lo que se gana por llegar al sitio y no quedarse en la raya (0..1): ya dentro de la zona que viene pero en el
// borde, por donde entra todo el mundo. Los que juegan bien siguen hacia dentro mientras está libre
export function push(match, p, rot, now) {
    const st = Phase.stage(match), s = match.storm;
    if (!rot || rot.ahead || st < 1 || Phase.isMoving(match) || s.targetRadius < 1.5) return 0;
    const dep = hyp(p.x, p.y, s.targetX, s.targetY) / s.targetRadius, R = hyp(rot.x, rot.y, s.targetX, s.targetY) / s.targetRadius;
    if (hyp(p.x, p.y, rot.x, rot.y) < 1.2) return 0;
    if (rot.wide && dep <= 1) return 1.5 * clamp((wit(p) - 0.2) / 0.3);
    if (dep > 1) return 0;    // (fuera de la zona ya manda la prisa por entrar)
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
    if (!e || !R || !g || g.type !== 'ROTATE' || p.isHuman || Phase.stage(match) < 2 || p.surgeStatus === 'BELOW') return false;
    if (hyp(p.x, p.y, s.targetX, s.targetY) <= s.targetRadius * 0.9) return false;
    const d = hyp(p.x, p.y, e.x, e.y), go = hyp(p.x, p.y, R.x, R.y);
    if (d < 1 || go < 0.6) return false;
    const f = ((e.x - p.x) * (R.x - p.x) + (e.y - p.y) * (R.y - p.y)) / (go * go);
    if (f > 0 && f < 1.1 && d < 3 && hyp(e.x, e.y, p.x + (R.x - p.x) * f, p.y + (R.y - p.y) * f) < 0.8) return false;   // (en medio)
    return match.sightBetween(p, e, now).piece != null || Builds.stat(p, 'positioning') > 0.3 && d > 3 && e.shootTarget !== p;
}
