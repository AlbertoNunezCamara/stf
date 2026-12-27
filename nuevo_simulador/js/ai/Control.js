// ===================== CONTROL DE PIEZAS =====================
// 1) El pulso por una pieza. Al romper la de otro, los dos la quieren: el que la tenía la repone y el que la
//    ha roto intenta quedársela. Se la lleva uno al azar, con mucha ventaja para el que la está manteniendo
//    (~8 de cada 10 veces entre iguales); cuenta algo quién construye mejor. Nadie la pone al instante:
//    entre 0,08 y 0,3 s según sus manos, y ese rato el hueco está abierto. Vale igual contra el jugador
//    (mantener es tener la pieza en la mano y el botón pulsado).
// 2) Dejar sin salida. De cerca, no solo le quita una pared: le va poniendo las suyas en los lados por los que
//    puede irse, le corta la rampa por la que sube y le tapa el techo, una pieza detrás de otra. Los buenos,
//    seguidas; los flojos, casi nunca.
//
// Los huecos en disputa no van a la partida guardada (duran décimas): viven en `duels`.
// Estado en el bot: p._pc = { id, t (última), n, t0, said }

import * as Builds from '../Builds.js';
import { World } from '../World.js';
import * as Phase from './Phase.js';
import * as LowHp from './LowHp.js';

const rnd = Math.random, st = (p, k) => Builds.stat(p, k);   // (Builds.js importa este módulo: nada de Builds aquí arriba)
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
const dbg = (k) => { const D = globalThis.__bfDbg; if (D) D[k] = (D[k] || 0) + 1; };
const mats = (p) => p.materials ? (p.materials.wood || 0) + (p.materials.stone || 0) + (p.materials.metal || 0) : 0;
const hands = (p) => p.isHuman ? 0.6 : st(p, 'build') * 0.65 + st(p, 'reflexes') * 0.35;
const FIGHTS = { FIGHT: 1, THIRD: 1 };
const HOLD_MS = 160;                 // (el jugador: ha pulsado para construir hace nada)

const duels = new WeakMap();         // partida -> Map(hueco -> { w (id de quien se la lleva), at, until, ... })
const keyOf = (q) => q.kind === 'wall' ? `w${q.ax}${q.ex},${q.ey},${q.lvl},${q.base || 0}` : `t${q.gx},${q.gy},${q.lvl},${q.base || 0}`;

// Builds.place: ese hueco se lo acaba de llevar otro
export function taken(match, q, p, now) {
    const M = duels.get(match), D = M && M.size && M.get(keyOf(q));
    return !!(D && now < D.until && D.w !== p.id);
}

function able(p, q) {
    if (!p || !p.alive || p.isKnocked || p.inBus || p.isFlying || p.isShockwaving || p._mantle || p.isReviving || mats(p) < 10) return false;
    const c = Builds.pieceCenter(q), b = Builds.bottomOf(q), z = zOf(p);
    return Math.hypot(c.x - p.x, c.y - p.y) < 1.1 && b < z + 4.8 && b > z - 5.5;
}
const holding = (p, now) => p.isHuman ? now - (p._buildTry || 0) < HOLD_MS
    : !p.isHealing && !p.isOpeningChest && !p.sprint && now - (p.lastShotTime || 0) > 250 && (p.isBoxed || !!p._bf || !!(p.brain && p.brain.goal && FIGHTS[p.brain.goal.type]) || now - (p.lastThreatTime || 0) < 3000);

// ¿Quiere quedársela el que la ha roto?
function wants(p, def, now) {
    if (p.isHuman) return now - (p._buildTry || 0) < HOLD_MS;
    const g = p.brain && p.brain.goal;
    if (!g || LowHp.care(p) > 0.6 || p.isHealing || p._zoneRush) return false;
    if (!FIGHTS[g.type] && !p.shootTarget && !(def && Math.hypot(def.x - p.x, def.y - p.y) < 1.8)) return false;   // (rotando sin nadie al otro lado, le da igual)
    return !!p._bf || rnd() < 0.3 + st(p, 'build') * 0.6 + st(p, 'aggression') * 0.1;
}

// Piezas rotas hace nada, para quien las ve (ai/Siege.js); y al dueño le queda cuántas le han tirado (p._sp)
const gaps = new WeakMap();
let gapId = 0;
export const gapsOf = (match) => gaps.get(match);
function note(match, q, by, owner, now) {
    let L = gaps.get(match);
    if (!L) gaps.set(match, L = []);
    const c = Builds.pieceCenter(q);
    L.push({ id: ++gapId, t: now, x: c.x, y: c.y, z: c.z, by: by.id });
    if (L.length > 24) L.shift();
    if (!owner) return;
    const S = owner._sp;
    owner._sp = S && now - S.t < 3500 ? { t: now, t0: S.t0, n: S.n + 1, by: by.id } : { t: now, t0: now, n: 1, by: by.id };
}

// Builds.damage: `by` acaba de romper q, que era de otro
export function broken(match, q, by, now) {
    if (!match || !match._byId || q.static || Builds.isMine(q, by)) return;
    const owner = match._byId.get(q.owner);
    note(match, q, by, owner, now);
    const def = able(owner, q) ? owner : owner && owner.teammate && able(owner.teammate, q) ? owner.teammate : null;
    const att = able(by, q) && wants(by, def, now) ? by : null;
    if (!def && !att) return;
    const held = !!def && holding(def, now);
    let w = def || att;
    if (def && att) {
        const diff = hands(def) - hands(att);
        w = rnd() < (held ? clamp(0.8 + diff * 0.3, 0.6, 0.93) : clamp(0.4 + diff * 0.45, 0.12, 0.8)) ? def : att;
        dbg('PULSO ' + (held ? 'mantenida' : 'sin mantener') + ': ' + (w === def ? 'la mantiene' : 'se la quitan') + (def.isHuman || att.isHuman ? ' (jugador)' : ''));
    } else if (def && !held && !def.isHuman && rnd() > 0.35 + st(def, 'build') * 0.55) return;    // (ni se entera)
    if (w.isHuman && !(w === def ? held : true)) return;            // (el jugador no la está manteniendo: sin prisa por él)
    const s = 1 - hands(w), late = w === def && !held ? 180 + s * 350 : 0;
    const wait = w.isHuman ? 0 : 80 + s * 150 + rnd() * 70 + late;
    let M = duels.get(match);
    if (!M) duels.set(match, M = new Map());
    M.set(keyOf(q), { w: w.id, def: w === def, at: now + wait, until: now + wait + (w.isHuman ? 200 : 250), q: { kind: q.kind, gx: q.gx, gy: q.gy, lvl: q.lvl, dir: q.dir, base: q.base || 0 } });
}

// Match: una vez por tick
export function tick(match, now) {
    const M = duels.get(match);
    if (!M || !M.size) return;
    for (const [k, D] of M) {
        const p = match._byId && match._byId.get(D.w);
        if (now >= D.until || !p || !p.alive) { M.delete(k); continue; }
        if (p.isHuman || now < D.at) continue;
        const q = D.q, mat = Builds.pickMat(p, 'fight', Phase.stage(match)) || Builds.pickMat(p, 'box', Phase.stage(match));
        if (!mat) { M.delete(k); continue; }
        const n = Builds.place(match, p, q.kind, q.gx, q.gy, q.lvl, q.dir, mat, q.base, now);
        if (!n) continue;                                          // (aún con el arma en la mano)
        M.delete(k);
        p.buildAction = D.def ? 'Repone la pared' : 'Le quita la pared'; p.buildActionAt = now;
        dbg('PULSO ' + (D.def ? 'repuesta' : 'robada'));
        if (!D.def) p._pc = { ...(p._pc || { n: 0, t0: now }), t: now - 400 };   // (y sigue con las demás)
    }
}

// ---------- dejarle sin salida ----------
// Buildfight.tick, en plena pelea y pegado al rival: pone la siguiente pieza que más le estorba. true si la pone
export function press(match, p, now, S) {
    // (o está arriba y uno le sube: le corta la subida; p._deny: ai/High.js)
    const b = p.brain, g = b.goal, D = p._deny, up = D && now >= D.at && now < D.until && match._byId ? match._byId.get(D.id) : null;
    // (o pasa rotando construido a su lado: le pone la suya delante; ai/Siege.js)
    const K = b.siege, cut = !up && K && K.mode === 'cut' && now < K.until && match._byId ? match._byId.get(K.id) : null;
    const e = up || (g && FIGHTS[g.type] ? g.target : cut);
    if (!e || !e.alive || e.isKnocked || p._ninety || (p.isBoxed && !up && !cut) || p._mantle || p.airborne || World.isIndoor(e.x, e.y)) return false;
    if (p._bf && p._bf.play !== 'TRAMPA') return false;            // (en el boxfight manda su plan: ai/Boxfight.js)
    const d = Math.hypot(e.x - p.x, e.y - p.y), ez = zOf(e), dz = ez - S.pz;
    if (d > 1.9 || d < 0.15 || Math.abs(dz) > 4.5 || LowHp.risky(p, e)) return false;
    const L = clamp(st(p, 'build') * 0.7 + st(p, 'fightPick') * 0.15 + st(p, 'aggression') * 0.15);
    let C = p._pc;
    if (!C || C.id !== e.id || now - C.t0 > 9000) C = p._pc = { id: e.id, t: C && C.id === e.id ? C.t : now - 500, n: 0, t0: now };
    if (now - C.t < 160 + (1 - L) * 750 + (C.n > 5 ? 1500 : 0)) return false;
    if (mats(p) < Math.max(90, p._matReserve || 0)) return false;
    C.t = now;
    if (rnd() > (L - 0.1) * 1.7) return false;                   // (los flojos, casi nunca)
    const gx = Builds.tileOf(e.x), gy = Builds.tileOf(e.y);
    if (gx === S.gx && gy === S.gy) return false;
    const lvl = Builds.bodyLvl(ez, S.B), mat = Builds.pickMat(p, 'fight', Phase.stage(match));
    if (!mat) return false;
    const own = Builds.piecesAt(match, gx, gy), ramp = [...own].find(q => q.kind === 'ramp' && q.gx === gx && q.gy === gy && Math.abs(q.lvl - lvl) <= 1 && !Builds.isMine(q, p));
    const roofed = ['floor', 'cone', 'ramp'].some(k => Builds.has(match, k, gx, gy, lvl + 1, 0, S.B));
    const v = Math.hypot(e.vx || 0, e.vy || 0), mine = { x: p.x - e.x, y: p.y - e.y }, md = Math.hypot(mine.x, mine.y) || 1;
    const opts = [];
    // La rampa por la que sube (o el techo por el que se iría)
    if (!roofed) opts.push({ s: ramp ? 1.3 : 0.45, kind: L > 0.45 || ramp ? 'cone' : 'floor', lvl: lvl + 1, dir: 0, say: ramp ? 'le corta la subida' : 'le tapa el techo' });
    if (!up) for (let k = 0; k < 4; k++) {
        const [dx, dy] = Builds.DIRS[k];
        if (Builds.has(match, 'wall', gx, gy, lvl, k, S.B)) continue;
        const front = (dx * mine.x + dy * mine.y) / md;            // (1: el lado que da a él)
        if (front > 0.75) continue;                                // (por ahí le dispara: no se la pone delante)
        opts.push({ s: 0.6 + (v > 0.01 ? ((dx * e.vx + dy * e.vy) / v) * 0.6 : 0) - front * 0.15, kind: 'wall', lvl, dir: k, say: 'le cierra un lado' });
    }
    opts.sort((a, c) => c.s - a.s);
    for (const o of opts) {
        const q = Builds.place(match, p, o.kind, gx, gy, o.lvl, o.dir, mat, S.B, now);
        if (!q) continue;
        C.n++;
        p.buildAction = 'Control de piezas: ' + o.say; p.buildActionAt = now;
        dbg('CONTROL ' + o.say);
        if (opts.length === 1 && !up) dbg('CONTROL sin salida');
        if (up) dbg('CONTROL desde arriba');
        if (e === cut) dbg('CONTROL corta el tunel');
        if (!C.said && C.n >= 2) {
            C.said = true;
            b.history.unshift({ t: now, text: `Le va cerrando salidas a ${e.nombre}` });
            if (b.history.length > 6) b.history.length = 6;
        }
        return true;
    }
    return false;
}
