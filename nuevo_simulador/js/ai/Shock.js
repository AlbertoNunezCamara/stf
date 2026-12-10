// =============================================================================
// Shock.js — granada de impulso con cabeza (sobre todo en dúos)
// -----------------------------------------------------------------------------
// La granada lanza a quien la tira y a todos los que estén a menos de SHOCKWAVE.radius
// (sin pared en medio) en el eje de su mirada: los de delante salen con él, los de
// detrás al lado contrario. Los primeros breakDist m de vuelo rompen lo que cruzan;
// después, chocan y caen. (MatchPlayer.launchShockwave / tickShockwave)
//
// Aquí: mirar a quién se lleva antes de tirarla (el compañero delante, ningún rival
// delante si es para huir), esperar o colocar al compañero, seguir al compañero que se
// va con onda, sacar a un compañero derribado, llevarse a un rival lejos de su
// compañero, romper la caja de un rival, y no apuntar a una pared lejana (allí choca).
// Brain.maybeShockwave llama aquí. Todo según stats y compenetración del dúo.
// =============================================================================
import * as Builds from '../Builds.js';
import { World } from '../World.js';
import { ITEMS } from '../constants_utils.js';
import * as Duo from './Duo.js';

const rnd = Math.random;
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const S = (p, k) => Builds.stat(p, k);
const R = () => ITEMS.SHOCKWAVE.radius / 8;          // radio en unidades de mapa
const BRK = () => ITEMS.SHOCKWAVE.breakDist / 8;     // tramo que rompe, en unidades
const up = (q) => q && q.alive && !q.pendingDeath;
const foe = (p, q) => q !== p && (p.team == null || q.team !== p.team);
const zOf = (q) => typeof q.z === 'number' ? q.z : (World.ready ? World.heightAt(q.x, q.y) : 0);

// ¿A quién se lleva si tira hacia land? (los mismos que MatchPlayer.splashTargets)
export function assess(match, p, land) {
    const L = hyp(land.x, land.y, p.x, p.y) || 1, lx = (land.x - p.x) / L, ly = (land.y - p.y) / L;
    const near = typeof p.splashTargets === 'function' ? p.splashTargets(match, ITEMS.SHOCKWAVE.radius) : [];
    const r = { mateFront: false, mateBehind: false, foesFront: [], foesBehind: [], dir: { x: lx, y: ly } };
    for (const o of near) {
        if (o.isShockwaving) continue;
        const front = (o.x - p.x) * lx + (o.y - p.y) * ly >= 0;
        if (o === p.teammate) { if (front) r.mateFront = true; else r.mateBehind = true; }
        else if (foe(p, o)) (front ? r.foesFront : r.foesBehind).push(o);
    }
    return r;
}

// ¿Llega volando? Pasado el tramo que rompe, una construcción, un edificio o el terreno le paran
export function pathOk(match, p, land) {
    const L = hyp(land.x, land.y, p.x, p.y);
    if (!World.ready || L <= BRK() + 0.2) return true;
    const k = BRK() / L, now = Date.now();
    const ax = p.x + (land.x - p.x) * k, ay = p.y + (land.y - p.y) * k;
    const z0 = zOf(p), z1 = World.heightAt(land.x, land.y);
    // (en vuelo va alto: se mira a unos metros sobre la línea entre despegue y aterrizaje)
    const za = z0 + (z1 - z0) * k + 6, zb = z1 + 1.2;
    if (Builds.segmentHit(match, ax, ay, za, land.x, land.y, zb, now)) return false;
    if (Builds.mapHit(ax, ay, za, land.x, land.y, zb)) return false;
    for (let i = 1; i <= 4; i++) {   // ladera más alta por medio
        const f = k + (1 - k) * i / 5, x = p.x + (land.x - p.x) * f, y = p.y + (land.y - p.y) * f;
        if (World.heightAt(x, y) > z0 + (z1 - z0) * f + 4) return false;
    }
    return true;
}

// Buscar un aterrizaje hacia "to" que cumpla check y con el camino libre (probando a girar un poco)
export function aim(match, p, to, check, spread = 40) {
    const d = hyp(to.x, to.y, p.x, p.y) || 1;
    const look = S(p, 'gameSense') * 0.6 + S(p, 'movement') * 0.4;   // los buenos miran el camino
    for (const deg of [0, 20, -20, spread, -spread]) {
        if (Math.abs(deg) > spread) continue;
        const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
        const dx = (to.x - p.x) / d, dy = (to.y - p.y) / d;
        const t = { x: p.x + (dx * c - dy * s) * d, y: p.y + (dx * s + dy * c) * d };
        const land = p.shockwaveLanding(t.x, t.y);
        if (!land || (check && !check(land))) continue;
        if (rnd() < 0.25 + look * 0.75 && !pathOk(match, p, land)) continue;
        return land;
    }
    return null;
}

// Para huir o rotar con el compañero al lado: girar un poco el tiro (hasta 60°) para que quede
// delante y se venga con él. Los compenetrados lo buscan; si no hay manera, el tiro normal
export function aimWithMate(match, p, to, check, spread) {
    const mate = p.teammate;
    const base = aim(match, p, to, check, spread);
    if (!up(mate) || mate.isKnocked || hyp(p.x, p.y, mate.x, mate.y) > R() * 0.95) return base;
    if (base && assess(match, p, base).mateFront) return base;
    if (rnd() > 0.2 + (Duo.sync(p)) * 0.8) return base;
    const d = hyp(to.x, to.y, p.x, p.y) || 1, dx = (to.x - p.x) / d, dy = (to.y - p.y) / d;
    for (const deg of [30, -30, 45, -45, 60, -60]) {
        const a = deg * Math.PI / 180, c = Math.cos(a), sn = Math.sin(a);
        const t = { x: p.x + (dx * c - dy * sn) * d, y: p.y + (dx * sn + dy * c) * d };
        const land = p.shockwaveLanding(t.x, t.y);
        if (!land || (check && !check(land)) || !pathOk(match, p, land)) continue;
        if (assess(match, p, land).mateFront) return land;
    }
    return base;
}

// ---------- casos nuevos (antes que los de siempre) ----------
// Devuelve { to, why, check, mode, spread } o null
export function special(match, p, b, c, now, enemyNear, inSafe) {
    const mate = p.teammate, s = match.storm;
    const k = mate ? Duo.sync(p) : 0;
    // 1) El compañero se va con onda y a él no se le ha llevado: va detrás con la suya
    if (up(mate) && mate.isShockwaving && mate.sw && b.swFollowT !== mate.sw.t0) {
        b.swFollowT = mate.sw.t0;
        const far = hyp(p.x, p.y, mate.sw.x1, mate.sw.y1);
        const fighting = p.shootTarget && hyp(p.x, p.y, p.shootTarget.x, p.shootTarget.y) < 1.5;
        if (far > 2 && !fighting && rnd() < 0.3 + k * 0.7)
            return { to: { x: mate.sw.x1, y: mate.sw.y1 }, why: `seguir a ${mate.nombre}, que se ha ido con onda`, mode: 'follow', spread: 20,
                check: (l) => hyp(l.x, l.y, mate.sw.x1, mate.sw.y1) < 2.5 };
    }
    // 2) Compañero derribado al lado y le van a rematar (o le come la tormenta): se le lleva volando
    if (up(mate) && mate.isKnocked && hyp(p.x, p.y, mate.x, mate.y) < R() * 0.95) {
        let th = null, td = Infinity;
        for (const m of b.mem.values()) { const e = m.ref; if (!up(e) || e.isKnocked || !foe(p, e) || m.by === 'intuición') continue; const d = hyp(m.x, m.y, mate.x, mate.y); if (d < td) { td = d; th = e; } }
        const inStormM = s && hyp(mate.x, mate.y, s.x, s.y) > s.radius;
        if ((th && td < 4.5) || inStormM) {
            let dx, dy;
            if (th && td < 4.5) { dx = mate.x - th.x; dy = mate.y - th.y; }
            else { dx = s.x - mate.x; dy = s.y - mate.y; }
            const dd = Math.hypot(dx, dy) || 1; dx /= dd; dy /= dd;
            // Tiene que tener al compañero DELANTE: si no, primero se pone detrás de él
            if ((mate.x - p.x) * dx + (mate.y - p.y) * dy < 0.02) {
                if (rnd() < 0.4 + S(p, 'gameSense') * 0.6) b.swPos = { x: mate.x - dx * 0.3, y: mate.y - dy * 0.3, until: now + 1500 };
                return null;
            }
            return { to: { x: p.x + dx * 5, y: p.y + dy * 5 }, why: `llevarse a ${mate.nombre} derribado lejos ${th && td < 4.5 ? 'del rival' : 'de la tormenta'}`, mode: 'rescue', spread: 20,
                check: (l) => inSafe(l.x, l.y) && !enemyNear(l.x, l.y, 3) };
        }
    }
    const g = b.goal;
    if (!g || !g.target || (g.type !== 'FIGHT' && g.type !== 'THIRD')) return null;
    const e = g.target, d = hyp(p.x, p.y, e.x, e.y);
    const agr = S(p, 'aggression'), gs = S(p, 'gameSense');
    // 3) Llevarse al rival lejos de su compañero: rival delante, a menos del radio; tira en la
    // dirección contraria a su compañero → salen los dos lejos y queda un 1 contra 1
    const em = e.teammate;
    if (up(em) && !em.isKnocked && d < R() * 0.9 && hyp(e.x, e.y, em.x, em.y) < 3.5 && c.hpT >= 120 && p.inventory.shotgun
        && rnd() < (0.15 + gs * 0.5) * (0.5 + agr * 0.5)) {
        let dx = e.x - em.x, dy = e.y - em.y; const dd = Math.hypot(dx, dy) || 1; dx /= dd; dy /= dd;
        if ((e.x - p.x) * dx + (e.y - p.y) * dy >= 0)
            return { to: { x: p.x + dx * 4, y: p.y + dy * 4 }, why: `separar a ${e.nombre} de su compañero`, mode: 'separate', spread: 20,
                check: (l) => inSafe(l.x, l.y) && hyp(l.x, l.y, em.x, em.y) > 3 };
    }
    // 4) Romper la caja de un rival: solo rompe en los primeros metros de vuelo → tiene que estar
    // pegado; atraviesa y cae justo detrás (mejor con el compañero cerca para entrar)
    const boxed = e.isBoxed || (World.ready && Builds.enclosure(match, e).walls >= 3);
    const mateNear = up(mate) && !mate.isKnocked && hyp(p.x, p.y, mate.x, mate.y) < 3;
    if (boxed && d > 0.25 && d < BRK() * 0.9 && c.hpT >= 110 && p.inventory.shotgun && (mateNear || agr > 0.65) && rnd() < 0.2 + gs * 0.5) {
        const dx = (e.x - p.x) / d, dy = (e.y - p.y) / d, D = 1.6;
        return { to: { x: p.x + dx * D, y: p.y + dy * D }, why: `romper la caja de ${e.nombre}`, mode: 'break', spread: 0,
            check: (l) => inSafe(l.x, l.y) };
    }
    return null;
}

// ---------- ¿la tira ya, espera o no? ----------
// 'go' | 'wait' | 'no'
export function gate(match, p, b, land, mode, now, say) {
    const a = assess(match, p, land);
    const gs = S(p, 'gameSense'), mate = p.teammate, k = mate ? Duo.sync(p) : 0;
    const sees = (base) => rnd() < base + gs * (1 - base);   // ¿se da cuenta?
    if (mode === 'escape' || mode === 'rescue' || mode === 'follow') {
        // Un rival delante se viene con él: para huir no sirve
        if (a.foesFront.length && sees(0.4)) return 'no';
    }
    if (mode === 'separate' && !a.foesFront.length) return 'no';
    // El compañero: para huir o rotar, que venga con él (delante). Si está detrás saldría al lado
    // contrario: se espera y le pide que se ponga delante (los compenetrados casi siempre)
    if (up(mate) && !mate.isKnocked && (mode === 'escape' || mode === 'follow')) {
        // (si es el compañero el que está organizando la onda, él espera quieto a que le lleve)
        if ((b.swPos && b.swPos.hold && now < b.swPos.until) || (mate.brain && mate.brain.swWait && now < mate.brain.swWait.until)) return 'wait';
        const dm = hyp(p.x, p.y, mate.x, mate.y);
        // (lo decide una vez por intento, no en cada vistazo)
        if (!b.swCare || now > b.swCare.until) b.swCare = { until: now + 8000, v: rnd() < 0.25 + k * 0.75 };
        const cares = b.swCare.v;
        if (a.mateFront) { b.swWait = null; return 'go'; }
        if ((a.mateBehind || dm < 1.6) && cares && !mate.isShockwaving) {
            if (!b.swWait) b.swWait = { until: now + Math.min(6500, 1200 + dm / 0.35 * 1000) * (0.55 + k * 0.45) };
            if (now < b.swWait.until) {
                // Se pone detrás de su compañero (que se queda quieto) para llevárselo por delante
                b.swPos = { x: mate.x - a.dir.x * 0.28, y: mate.y - a.dir.y * 0.28, until: Math.min(b.swWait.until, now + 2500) };
                if (!mate.isHuman && mate.brain) {
                    const h = mate.brain.swPos;
                    if (h && h.hold) h.until = Math.min(b.swWait.until, now + 2500);
                    else mate.brain.swPos = { x: mate.x, y: mate.y, until: Math.min(b.swWait.until, now + 2500), hold: true };
                }
                say && say(mate.isHuman ? 'Quédate quieto, que tiro onda y nos vamos juntos' : `${mate.nombre}, quieto, que tiro onda y nos vamos juntos`);
                return 'wait';
            }
            // No llega a ponerse: si está detrás, mejor no separarse (salvo que vaya muy apurado)
            b.swWait = null;
            if (a.mateBehind && mode !== 'follow' && rnd() < k) return 'no';
        }
    }
    b.swWait = null;
    return 'go';
}

// El compañero le ha pedido ponerse delante para salir juntos con la onda (o él mismo se coloca
// detrás de su compañero derribado): ir a ese punto
export function joinMove(match, p, b, now) {
    const s = b.swPos;
    if (!s) return null;
    if (now > s.until || p.isShockwaving || p.isKnocked) { b.swPos = null; return null; }
    // (para moverse hasta ahí no puede quedarse encajado; el que espera quieto sí)
    if (!s.hold && hyp(p.x, p.y, s.x, s.y) > 0.06) { p.isBoxed = false; p.boxTimer = 0; p.isFarming = false; }
    if (hyp(p.x, p.y, s.x, s.y) < 0.06) { if (!s.hold) { b.swPos = null; return null; } p.vx = 0; p.vy = 0; }
    return { x: s.x, y: s.y };
}
