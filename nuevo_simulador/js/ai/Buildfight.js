// ===================== CONSTRUIR COMO UN PRO =====================
// Va antes que Builds.think en cada tick de un bot (Match.js). Si se encarga él de construir ese
// tick devuelve true y Builds.think no hace nada más. Todo según sus stats y de forma gradual
// (pro = stat^3): los pros casi siempre y rápido, los malos casi nunca (para ellos sigue lo de
// siempre: una pared hacia el que dispara y rampas rectas).
//  · Reacción con la pieza que toca, según de dónde vienen las balas: desde arriba, rampa hacia
//    el tirador (tapa el ángulo y le deja subir) y pared; desde encima, cono; desde abajo estando en
//    lo alto, suelo hacia él; a la misma altura, pared y, los que van sobrados, rampa (pared + rampa).
//  · 90s para retomar la altura: con el rival por encima, en vez de rampear recto hacia él
//    (comiéndose las balas), sube en espiral sobre 2×2 casillas: rampa, gira 90°, rampa..., con
//    suelo debajo si va en el aire y pared en el lado de fuera que mira al rival.
//  · Túnel en el final (fase 4+): si rota y le ven rivales desde arriba o de cerca, se tapa por los
//    lados que dan a ellos (nunca por donde va) y se pone techo, en vez de cruzar a pecho descubierto.
import * as Builds from '../Builds.js';
import { World } from '../World.js';
import * as Danger from './Danger.js';
import * as Phase from './Phase.js';
import * as Thrift from './Thrift.js';
import * as High from './High.js';
import * as Control from './Control.js';
import * as Cubes from './Cubes.js';
import { BODY } from '../ballistics.js';

const { TILE, LEVEL_H: H, DIRS, tileOf, feetLvl, bodyLvl, has, place, pickMat, stat } = Builds;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const rnd = Math.random;
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
const pro = (p, k) => Math.pow(Builds.rawStat(p, k), 3);
const dirOf = (dx, dy) => Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
const sumMats = (p) => (p.materials.wood || 0) + (p.materials.stone || 0) + (p.materials.metal || 0);
const act = (p, label, now) => { p.buildAction = label; p.buildActionAt = now; };
const IN_FIGHT = { FIGHT: 1, THIRD: 1, CHASE: 1 };

// ¿Hay alguna pared en esta casilla a esa altura? (para que un techo o un cono no queden en el aire)
const wallAround = (match, gx, gy, lvl, B) => [0, 1, 2, 3].some(s => has(match, 'wall', gx, gy, lvl, s, B));

function cooldown(p, now, ms) {
    const tilt = (p.brain && p.brain.tilt) || 0;
    p._buildCd = now + ms * (1.5 - stat(p, 'build')) * (1 + tilt * 0.3);
}
function say(p, now, text) {
    const b = p.brain;
    if (!b || (b.bfSaid && now - b.bfSaid < 5000)) return;
    b.bfSaid = now;
    b.history.unshift({ t: now, text });
    if (b.history.length > 6) b.history.length = 6;
}

export function tick(match, p, now) {
    if (!World.ready || p.isHuman || !p.brain || !p.alive || p.isKnocked || p.inBus || p.isFlying || p.isShockwaving || p.pendingDeath || !p.materials) return false;
    if (p.isHealing || p.isOpeningChest || World.isIndoor(p.x, p.y)) { if (p._ninety) stopNinety(p, now, 'cura'); return false; }
    if (now < (p._buildCd || 0)) {
        // (entre pieza y pieza de los 90s sigue subiendo)
        if (p._ninety && p._buildGoal) p._buildGoal.until = now + 700;
        return false;
    }
    const pz = zOf(p);
    const S = { pz, B: Builds.gridBase(match, p.x, p.y, pz), gx: tileOf(p.x), gy: tileOf(p.y) };
    return react(match, p, now, S) || ninety(match, p, now, S) || Cubes.build(match, p, now) || Control.press(match, p, now, S) || tunnel(match, p, now, S);
}

// ---------- reacción con la pieza que toca ----------
function react(match, p, now, S) {
    const att = p.lastThreat;
    if (p.isBoxed || p._bf || !att || !att.alive || now - (p.lastThreatTime || 0) > 450 || p._reactedTo === p.lastThreatTime) return false;
    // Leer de dónde vienen las balas y qué pieza tapa (si no, lo de siempre: Builds.think, una pared)
    const smart = clamp(pro(p, 'build') * 0.6 + pro(p, 'reflexes') * 0.2 + pro(p, 'fightPick') * 0.2 + (stat(p, 'build') - 0.5) * 0.3);
    if (rnd() > smart) return false;
    p._reactedTo = p.lastThreatTime;
    if (rnd() > 0.35 + stat(p, 'build') * 0.45 + stat(p, 'reflexes') * 0.2) return false;   // no le da tiempo
    const { pz, B, gx, gy } = S;
    const az = zOf(att), dz = az - pz, d = hyp(att.x, att.y, p.x, p.y);
    const dir = dirOf(att.x - p.x, att.y - p.y);
    const lvl = bodyLvl(pz, B), L = feetLvl(pz, B);
    let n = 0;
    const put = (kind, x, y, lv, dr, label) => {
        const m = pickMat(p, 'fight', Phase.stage(match));
        if (m && !has(match, kind, x, y, lv, dr, B) && place(match, p, kind, x, y, lv, dr, m, B, now)) { n++; act(p, label, now); return true; }
        return false;
    };
    const rampFree = !has(match, 'ramp', gx, gy, L, 0, B) && !has(match, 'cone', gx, gy, L, 0, B);
    if (dz > 2.5 && d < 1.4) {
        // (el cono tiene que apoyarse en algo: si no hay nada, primero la pared)
        if (!has(match, 'floor', gx, gy, lvl + 1, 0, B)) {
            if (!wallAround(match, gx, gy, lvl, B)) put('wall', gx, gy, lvl, dir, 'Pared de reacción');
            put('cone', gx, gy, lvl + 1, 0, 'Cono: le disparan desde encima');
        }
    } else if (dz > 2.5) {
        if (rampFree) put('ramp', gx, gy, L, dir, 'Rampa: le disparan desde arriba');
        put('wall', gx, gy, lvl, dir, 'Pared de reacción');
        if (n) say(p, now, 'Le disparan desde arriba: rampa y pared hacia el tirador');
    } else if (dz < -2.5 && pz - World.heightAt(p.x, p.y) > 2.5) {
        const [dx, dy] = DIRS[dir];
        put('floor', gx + dx, gy + dy, L, 0, 'Suelo: le disparan desde abajo');
        put('wall', gx, gy, lvl, dir, 'Pared de reacción');
    } else {
        put('wall', gx, gy, lvl, dir, 'Pared de reacción');
        if (n && rampFree && sumMats(p) >= 60 && rnd() < pro(p, 'build') * 0.8) put('ramp', gx, gy, L, dir, 'Pared + rampa');
    }
    if (!n) return false;
    cooldown(p, now, 110);
    return true;
}

// ---------- 90s ----------
function stopNinety(p, now, why = '?') {
    const D = globalThis.__bfDbg;                       // (depuración: por qué se cortan)
    if (D) D[why] = (D[why] || 0) + 1;
    if (p._ninety && p._ninety.top != null) High.climbed(p, now, why === 'yaArriba');
    p._ninety = null;
    p._buildGoal = null;
    p._ninetyCd = now + 2000;
}

// Punto al que ir sobre la rampa de la casilla (tx,ty) que sube hacia d: la esquina alta del
// lado por el que saldrá hacia nd (desde ahí se pasa a la rampa siguiente sin saltar)
function corner(tx, ty, d, nd) {
    return {
        x: (tx + 0.5 + DIRS[d][0] * 0.4 + DIRS[nd][0] * 0.4) * TILE,
        y: (ty + 0.5 + DIRS[d][1] * 0.4 + DIRS[nd][1] * 0.4) * TILE,
    };
}

// Pone la rampa (con suelo debajo si va en el aire y pared hacia el rival en un lado libre)
function stepUp(match, p, N, tx, ty, L, d, now) {
    const m = pickMat(p, 'fight', Phase.stage(match));
    if (!m || !place(match, p, 'ramp', tx, ty, L, d, m, N.base, now)) return false;
    const bottom = N.base + L * H;
    // (subiendo al high con los materiales justos, solo rampas: el suelo y la pared, si le sobran)
    const spare = N.top == null || sumMats(p) > (p._matReserve || 0) + 90;
    const m2 = spare && pickMat(p, 'fight', Phase.stage(match));
    if (m2 && bottom > World.heightAt((tx + 0.5) * TILE, (ty + 0.5) * TILE) + 0.5) place(match, p, 'floor', tx, ty, L, 0, m2, N.base, now);
    // Lados libres de esta casilla: el de delante (d) y el contrario a la salida (nd+2); por
    // los otros dos se entra y se sale
    const nd = (d + N.turn + 4) % 4;
    const t = N.target;
    let best = -1, bs = 0.2;
    if (t) for (const s of [d, (nd + 2) % 4]) {
        const [sx, sy] = DIRS[s];
        const k = ((t.x - (tx + 0.5) * TILE) * sx + (t.y - (ty + 0.5) * TILE) * sy) / (hyp(t.x, t.y, (tx + 0.5) * TILE, (ty + 0.5) * TILE) || 1);
        if (k > bs) { bs = k; best = s; }
    }
    const m3 = best >= 0 && spare && sumMats(p) >= 50 && pickMat(p, 'fight', Phase.stage(match));
    if (m3) place(match, p, 'wall', tx, ty, L, best, m3, N.base, now);
    Object.assign(N, { tx, ty, L, d, steps: N.steps + 1, prog: now });
    act(p, "90", now);
    cooldown(p, now, 150);
    return true;
}

function ninety(match, p, now, S) {
    const t = p._threat && p._threat.alive && !p._threat.isKnocked ? p._threat : null;
    const { pz, B, gx, gy } = S;
    let N = p._ninety;
    if (N) {
        // (detrás de su propia rampa deja de verle: sigue mientras sepa dónde está)
        const T = N.target, mem = T && p.brain.mem.get(T.id);
        const tz = T ? zOf(T) : 0;
        const over = pz - World.heightAt(p.x, p.y) > (p._heightCap ?? Infinity);
        // (subida al high en el final: sigue hasta su altura, le vea o no; ai/High.js)
        const why = N.top != null ? (p._bf ? 'boxfight' : p.inStorm ? 'tormenta' : now > N.until ? 'tiempo' : now - N.prog > 3500 ? 'atascado'
            : pz > Math.max(N.top - 0.8, T && T.alive && !T.isKnocked && hyp(T.x, T.y, p.x, p.y) < 7 ? tz + 1.5 : 0) ? 'yaArriba' : over ? 'tope' : null)
            : !T.alive || T.isKnocked ? 'muerto' : !mem || now - mem.t > 3500 ? 'sinRival' : t && t !== T && hyp(t.x, t.y, p.x, p.y) < hyp(T.x, T.y, p.x, p.y) - 2 ? 'otroRival'
            : p._bf ? 'boxfight' : p.inStorm ? 'tormenta'
            : now > N.until ? 'tiempo' : now - N.prog > 3500 ? 'atascado' : pz > tz + 1.5 ? 'yaArriba' : hyp(T.x, T.y, p.x, p.y) > 9 ? 'lejos'
            : pz - World.heightAt(p.x, p.y) > (p._heightCap ?? Infinity) ? 'tope' : null;
        if (why) { stopNinety(p, now, why); return false; }
        const nd = (N.d + N.turn + 4) % 4;
        const c = corner(N.tx, N.ty, N.d, nd);
        const there = tileOf(p.x) === N.tx && tileOf(p.y) === N.ty && (hyp(p.x, p.y, c.x, c.y) < 0.1 || pz >= N.base + (N.L + 0.8) * H);
        // (debajo de su rampa: no llegó a pisarla; lo deja y vuelve a empezar desde donde está)
        if (there && pz < N.base + N.L * H + 1.5) { stopNinety(p, now, 'debajo'); p._ninetyCd = now + 500; return false; }
        if (there) {
            if (N.steps >= (N.top != null ? 8 : 5) || sumMats(p) < 30) { stopNinety(p, now, 'fin'); return false; }
            const [dx, dy] = DIRS[nd];
            const via = { x: c.x, y: c.y, z: N.base + (N.L + 0.88) * H };
            // (si por la espiral no cabe — construcciones de otro —, recto)
            if (!stepUp(match, p, N, N.tx + dx, N.ty + dy, N.L + 1, nd, now)) {
                const [ex, ey] = DIRS[N.d];
                if (N.top == null || has(match, 'wall', N.tx, N.ty, N.L, N.d, N.base) || !stepUp(match, p, N, N.tx + ex, N.ty + ey, N.L + 1, N.d, now)) { stopNinety(p, now, 'noCabe'); return false; }
                p._buildGoal = { ...corner(N.tx, N.ty, N.d, (N.d + N.turn + 4) % 4), until: now + 700 };
                return true;
            }
            // (pasa por la esquina alta antes de girar: recortando la curva se metía por debajo de la siguiente)
            N.via = via;
            p._buildGoal = { x: via.x, y: via.y, until: now + 700 };
            return true;
        }
        if (N.via && (pz >= N.via.z || hyp(p.x, p.y, N.via.x, N.via.y) < 0.05 || now - N.prog > 900)) N.via = null;
        p._buildGoal = N.via ? { x: N.via.x, y: N.via.y, until: now + 700 } : { ...c, until: now + 700 };
        p._push = null; p._pushCd = now + 1500;          // (nada de rampas rectas mientras tanto)
        p.isBoxed = false; p.boxTimer = 0; p.crouch = false; p._moveFix = null;
        return true;
    }
    // ¿Empezar? El rival está por encima, cerca, y la pelea va en serio (o le está disparando)
    if (p._bf || p.inStorm || now < (p._ninetyCd || 0)) return false;
    const C = High.climb(match, p, now);
    if (C) return startHigh(match, p, now, S, C);
    if (!t || p.isBoxed) return false;
    const g = p.brain.goal;
    const shotBy = p.lastThreat === t && now - (p.lastThreatTime || 0) < 1500;
    if (!(g && IN_FIGHT[g.type]) && !shotBy) return false;
    const tz = zOf(t), d = hyp(t.x, t.y, p.x, p.y);
    if (tz - pz < 2.5 || d > 6.5 || d < 0.6 || sumMats(p) < 70) return false;
    if (pz - World.heightAt(p.x, p.y) >= (p._heightCap ?? Infinity) - H * 0.5) return false;
    p._ninetyCd = now + 1500;
    if (rnd() > (pro(p, 'build') * 0.8 + pro(p, 'movement') * 0.2) * 1.3) return false;
    // Primer paso de lado (no hacia él); se gira hacia fuera, así la casilla del primer paso
    // tiene libre el lado que da al rival para taparlo
    const td = dirOf(t.x - p.x, t.y - p.y);
    if (!first(match, p, now, S, t, td, null)) return false;
    say(p, now, `${t.nombre} tiene la altura: hace 90s para recuperarla`);
    return true;
}
// Subida al high en el final (ai/High.js): a por una altura, con rival o sin él
function startHigh(match, p, now, S, C) {
    const { pz } = S;
    if (sumMats(p) < 60 || pz - World.heightAt(p.x, p.y) >= (p._heightCap ?? Infinity) - H * 0.5) { High.climbed(p, now, false); p._ninetyCd = now + 1200; return false; }
    // (los que construyen peor se lo piensan más y tardan en arrancar)
    p._ninetyCd = now + 700 + (1 - stat(p, 'build')) * 1500;
    if (rnd() > 0.3 + stat(p, 'build') * 0.5 + pro(p, 'build') * 0.3 + (C.role === 'retake' ? 0.1 : 0)) return false;
    const e = C.foe, td = e ? dirOf(e.x - p.x, e.y - p.y) : Math.floor(rnd() * 4);
    p.isBoxed = false; p.boxTimer = 0;
    if (!first(match, p, now, S, e, td, C.top)) { High.climbed(p, now, false); return false; }
    High.announce(p, now, C);
    return true;
}
// Primera rampa de la espiral
function first(match, p, now, S, t, td, top) {
    const { pz, B, gx, gy } = S;
    const L = feetLvl(pz, B);
    for (const side of rnd() < 0.5 ? [1, 3] : [3, 1]) {
        const d0 = (td + side) % 4;
        const N0 = { target: t, base: B, turn: side === 1 ? 1 : -1, steps: 0, until: now + 12000, prog: now, top };
        // (metido en su caja, con pared por ese lado: la primera rampa, dentro de la caja; la
        // siguiente ya va por encima de las paredes)
        const walled = has(match, 'wall', gx, gy, bodyLvl(pz, B), d0, B) || has(match, 'wall', gx, gy, L, d0, B);
        const [dx, dy] = walled ? [0, 0] : DIRS[d0];
        if (has(match, 'ramp', gx + dx, gy + dy, L, 0, B) || has(match, 'cone', gx + dx, gy + dy, L, 0, B)) continue;
        if (!stepUp(match, p, N0, gx + dx, gy + dy, L, d0, now)) continue;
        p._ninety = N0;
        p._push = null; p._pushCd = now + 1500;
        const nd = (d0 + N0.turn + 4) % 4;
        p._buildGoal = { ...corner(N0.tx, N0.ty, d0, nd), until: now + 700 };
        return true;
    }
    return false;
}

// ---------- túnel en el final ----------
function tunnel(match, p, now, S) {
    if (Phase.stage(match) < 4 || p.inStorm || p._bf || p.isBoxed || p._ninety) return false;
    const g = p.brain.goal;
    if (!g || (g.type !== 'ROTATE' && g.type !== 'STORM' && g.type !== 'HOLD')) return false;
    const vx = p.vx || 0, vy = p.vy || 0, v = Math.hypot(vx, vy);
    if (v < 0.012) return false;
    const { pz, B, gx, gy } = S;
    const key = gx * 4096 + gy;
    if (p._tunTile === key) return false;
    p._tunTile = key;
    // (cada pieza son 10 de material: solo con materiales de sobra para el final y cuando de
    // verdad le pueden dar, no "por si acaso")
    if (sumMats(p) < Math.max(200, (p._matReserve || 0) + 80) || !Thrift.may(match, p, now, 1.1)) return false;
    if (rnd() > 0.05 + pro(p, 'positioning') * 0.5 + pro(p, 'build') * 0.45) return false;
    const foes = Danger.threats(p, p.brain, now);
    if (!foes.length) return false;
    const shot = p.lastThreat && now - (p.lastThreatTime || 0) < 2000;
    let roof = false;
    const sides = new Map();
    for (const f of foes) {
        const r = hyp(f.x, f.y, p.x, p.y);
        if (r > 9 || r < 0.3 || f.w < 0.5) continue;
        // (el techo solo tapa si le tiran desde bastante por encima; si no, lo que tapa es la pared)
        const dz = f.z - pz, steep = dz > 3 && dz > r * 8 * 0.4;
        if (!steep && (r > 6 || !shot)) continue;
        if (!World.hasLineOfSight(f.x, f.y, p.x, p.y, BODY.eye + Math.max(0, f.z - World.heightAt(f.x, f.y)), BODY.chest)) continue;
        if (steep) { roof = true; if (!shot) continue; }
        const s = dirOf(f.x - p.x, f.y - p.y);
        sides.set(s, Math.max(sides.get(s) || 0, f.w * (1 - r / 10)));
    }
    if (!roof && !sides.size) return false;
    const lvl = bodyLvl(pz, B);
    let n = 0;
    // Paredes en los lados que dan a ellos, nunca por donde va (se quedaría encerrado)
    const order = [...sides.entries()].sort((a, b) => b[1] - a[1]).slice(0, 1);
    for (const [s] of order) {
        if ((DIRS[s][0] * vx + DIRS[s][1] * vy) / v > 0.25) continue;
        const m = pickMat(p, 'box', Phase.stage(match));
        if (m && !has(match, 'wall', gx, gy, lvl, s, B) && place(match, p, 'wall', gx, gy, lvl, s, m, B, now)) n++;
    }
    if (roof && !has(match, 'floor', gx, gy, lvl + 1, 0, B) && !has(match, 'cone', gx, gy, lvl + 1, 0, B) && !has(match, 'ramp', gx, gy, lvl + 1, 0, B)) {
        // (el techo tiene que apoyarse en algo: sin paredes en la casilla, primero una de lado)
        if (!wallAround(match, gx, gy, lvl, B)) {
            for (let s = 0; s < 4; s++) {
                if (Math.abs(DIRS[s][0] * vx + DIRS[s][1] * vy) / v > 0.25) continue;
                const mw = pickMat(p, 'box', Phase.stage(match));
                if (mw && place(match, p, 'wall', gx, gy, lvl, s, mw, B, now)) { n++; break; }
            }
        }
        const m = pickMat(p, 'box', Phase.stage(match));
        if (m && place(match, p, 'floor', gx, gy, lvl + 1, 0, m, B, now)) n++;
    }
    if (!n) return false;
    act(p, roof ? 'Túnel con techo' : 'Túnel', now);
    say(p, now, roof ? 'Le ven desde arriba: cruza en túnel, con techo' : 'Le ven de cerca: cruza tapándose por los lados');
    cooldown(p, now, 120);
    return true;
}
