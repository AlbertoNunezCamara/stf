// ===================== EDICIÓN DE LOS BOTS =====================
// Los bots editan como el humano: con Builds.applyEdit (casillas quitadas de verdad, que dejan
// pasar balas y cuerpo) y Builds.resetEdit para volver a cerrar. Nada de huecos temporales.
//
//  · Asomarse a disparar: su pieza (pared, suelo, rampa) corta la línea con el rival → abre la
//    casilla por la que pasa la línea (ventana, puerta, media pared, casilla de suelo, media
//    rampa) y, al acabar, la cierra.
//  · Puerta: su pared le corta el paso → puerta en la columna por la que cruza.
//  · Bajar: está sobre su suelo, alto, y tiene que irse → quita la casilla de debajo y cae.
//  · Mirar a través: mientras edita (selecciona) su rampa o su cono, ve a través de la pieza
//    (q.editBy = su id; Builds.seeThrough) y el otro no le ve a él. Lo usa para ver al que está
//    dentro de un cubo sin asomarse: los que leen bien la pelea, más y durante más rato.
//
// Cómo lo hace depende de su skill (sub-stat build, algo de reflejos y el tilt):
//  · Tiempo de seleccionar + confirmar: un pro ~0,1-0,15 s, un manco ~0,5-0,8 s (a veces confirma tarde).
//  · Errores: se equivoca de casilla / forma y tiene que volver a editar.
//  · Cerrar: los pros resetean nada más dejar de usarlo (y al recargar o si les dan); los malos
//    tardan segundos o se dejan el hueco abierto.
//  · Con poca vida y el rival apuntándole no se asoma (salvo los agresivos).
//
// Estado por jugador: p._edits = [{ q, mode, sel, strokes, readyAt, open, lastUse, closeDelay, closeAt, editAt }]

import * as Builds from '../Builds.js';
import * as Loot from '../Loot.js';
import { extraDraw } from './LongGun.js';
import * as LowHp from './LowHp.js';
import * as Peek from './Peek.js';
import * as Nest from './Nest.js';
import * as Nerves from './Nerves.js';
import * as Hands from './Hands.js';
import * as Gaze from './Gaze.js';
import { World } from '../World.js';
import { BODY } from '../ballistics.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const rnd = Math.random;
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
const MODE_TEXT = { peek: 'Editando para asomarse', door: 'Editando una puerta', drop: 'Editando el suelo para bajar', look: 'Edita para mirar a través' };
const seeKind = (q) => q.kind === 'ramp' || q.kind === 'cone';
const release = (p, q) => { if (q && q.editBy === p.id) q.editBy = undefined; };
// Alcance de edición, como el humano (play/Human.js, EDIT_REACH): del jugador al centro de la
// pieza ≈ 9 m en planta y como mucho un piso por encima o por debajo. Nada de editar desde lejos.
export const EDIT_REACH = 1.1;
function inReach(p, q, extra = 0) {
    const c = Builds.pieceCenter(q);
    if (Math.hypot(c.x - p.x, c.y - p.y) > EDIT_REACH + extra) return false;
    const z = zOf(p), b = Builds.bottomOf(q);
    return b < z + 4.5 + extra * 4 && b > z - 5.5 - extra * 4;
}

// Habilidad de edición 0..1
export function editSkill(p) {
    const tilt = (p.brain && p.brain.tilt) || 0;
    return clamp(Builds.stat(p, 'build') * 0.8 + Builds.stat(p, 'reflexes') * 0.2 - tilt * 0.15);
}
// Seleccionar las casillas y confirmar (ms)
export function editTime(p, cells = 1) {
    const s = editSkill(p);
    const late = rnd() < (1 - s) * 0.15 ? 150 + rnd() * 350 : 0; // confirma tarde
    // Cuanto mejor construye, más rápido edita; ni el mejor baja de ~0,15 s (marcar y confirmar)
    return 150 + Math.pow(1 - s, 1.3) * 560 + (cells - 1) * (14 + (1 - s) * 70) + rnd() * 60 + late + Nerves.of(p) * rnd() * 220;   // (con nervios se atasca)
}
const mistakeP = (p) => (1 - editSkill(p)) * 0.25 + Nerves.of(p) * 0.35;   // (y con nervios, muchas más)
// Daño recibido en los últimos ms (MatchPlayer._dmgLog)
export function recentDamage(p, now, ms = 1500) {
    let n = 0;
    for (const d of p._dmgLog || []) if (now - d.t <= ms) n += d.a;
    return n;
}
// ¿Le acaban de meter una ráfaga como para no asomarse? (100 en un segundo: casi nadie se asoma;
// los que eligen bien las peleas se esconden antes; los agresivos aguantan algo más, y con poca
// compostura a veces se asoman igual)
export function tooHurtToPeek(p, e, now) {
    if (now < (p._allIn || 0)) return false;
    // Una vez decide esconderse, se queda tapado un rato (no lo vuelve a sortear cada tick)
    if (now < (p._hideUntil || 0)) return !(e && LowHp.guess(p, e) < 50 && Builds.stat(p, 'aggression') > 0.6);
    const burst = recentDamage(p, now, 1200);
    if (burst < 40 || (p._hideFrom || 0) > now - 1200) return false;   // (esta ráfaga ya la valoró)
    const agr = Builds.stat(p, 'aggression'), fp = Builds.stat(p, 'fightPick'), comp = Builds.stat(p, 'composure');
    const limit = 50 + agr * 25 - fp * 15;                             // ~45-75 de daño en poco más de un segundo
    if (burst < limit) return false;
    p._hideFrom = now;
    if (e && LowHp.guess(p, e) < 50 && agr > 0.6) return false;   // le tiene casi muerto: va a por él
    if (rnd() < (1 - comp) * 0.2 + Nerves.of(p) * 0.4) return false;                        // poca cabeza: se asoma igual
    p._hideUntil = now + 1500 + fp * 1000 + rnd() * 400;
    return true;
}
const bits = (m) => { let n = 0; for (; m; m &= m - 1) n++; return n; };

// ---------- estado de la pieza (para probar ediciones sin que se note) ----------
const snap = (q) => ({ edit: q.edit, rp: q.rp, dir: q.dir, editAt: q.editAt });
function restore(q, s) {
    if (s.edit != null) q.edit = s.edit; else q.edit = undefined;
    if (s.rp) q.rp = s.rp; else q.rp = undefined;
    q.dir = s.dir; q.editAt = s.editAt;
}

// ---------- ediciones candidatas (en orden de preferencia) ----------
const WINDOW = [32, 16, 8], DOOR = [9, 18, 36]; // 32 = derecha (right-hand peek), 16 = centro, 8 = izquierda
const PEANUT_BUTTER = [416, 200];               // triángulos superiores (esquina derecha e izquierda)
function wallCands(p, cell, purpose) {
    const r = Math.floor(cell / 3), c = cell % 3;
    const agr = Builds.stat(p, 'aggression'), s = editSkill(p);
    const out = [];
    if (purpose === 'door') {
        out.push(DOOR[c], ...DOOR.filter((_, i) => i !== c));
        if (c !== 1) out.push(c === 0 ? 457 : 484); else out.push(466); // media pared con puerta
        return out;
    }
    // Asomarse a disparar (peek):
    // Los jugadores hábiles priorizan peanut butter (triángulo superior) o ventana derecha (right-hand peek)
    if (s > 0.55) {
        if (r === 2) out.push(...PEANUT_BUTTER, 448, 504);
        else out.push(32, ...PEANUT_BUTTER, 16, 8, 448, 504);
    } else if (r === 2) {
        out.push(448, 504);                                  // por arriba: media pared
    } else if (r === 1) {
        // Los buenos: ventana (asoman poco); los agresivos sin tanta técnica: pared baja
        if (s > 0.45 || agr < 0.6) out.push(WINDOW[c], DOOR[c], 504); else out.push(504, WINDOW[c], DOOR[c]);
    } else out.push(DOOR[c], c === 1 ? 466 : c === 0 ? 457 : 484);    // por abajo: puerta
    out.push(...WINDOW, ...PEANUT_BUTTER, ...DOOR, 448, 504);
    // (el que sabe no se asoma dos veces por el mismo hueco: le estarán esperando)
    const last = p._pk && p._pk.sel, L = [...new Set(out)];
    if (last && L.includes(last) && rnd() < 0.2 + Builds.stat(p, 'fightPick') * 0.7) return [...L.filter(x => x !== last), last];
    return L;
}
function floorCands(cell) {
    const out = [1 << cell];
    const nb = [cell ^ 1, cell ^ 2];               // vecinas en la fila y en la columna
    for (const n of nb) out.push((1 << cell) | (1 << n));
    return out;
}
// Media rampa con las 2 casillas que no tocan la línea, subiendo hacia donde ya subía
function rampCands(q, cell) {
    const pairs = [[0, 1], [2, 3], [0, 2], [1, 3]].filter(pr => !pr.includes(cell));
    const out = [];
    for (const [a, b] of pairs) {
        const horiz = b - a === 1;
        const fwd = horiz ? q.dir === 1 : q.dir === 2;
        const back = horiz ? q.dir === 3 : q.dir === 0;
        out.push({ strokes: [back ? [b, a] : [a, b]], pref: fwd || back ? 0 : 1 });
    }
    return out.sort((x, y) => x.pref - y.pref);
}
function candidates(p, q, cell, purpose) {
    if (cell < 0) return [];
    if (q.kind === 'wall') return wallCands(p, cell, purpose).map(sel => ({ sel }));
    if (q.kind === 'floor') return floorCands(cell).map(sel => ({ sel }));
    if (q.kind === 'ramp') return rampCands(q, cell);
    return []; // cono: editarlo no abre hueco
}

// Primera candidata con la que queda libre (test(q) → true si ya no corta); mistake: a veces la
// que no es (y le tocará volver a editar). Deja la pieza como estaba.
function plan(match, p, q, cell, purpose, test) {
    const cands = candidates(p, q, cell, purpose);
    if (!cands.length) return null;
    const s0 = snap(q);
    let good = null, bad = null;
    for (const c of cands) {
        if (Builds.applyEdit(match, q, c.sel, c.strokes)) { restore(q, s0); continue; }
        const ok = test(q);
        restore(q, s0);
        if (ok && !good) good = c;
        if (!ok && !bad) bad = c;
        if (good && bad) break;
    }
    if (!good) return null;
    if (!bad || rnd() >= mistakeP(p)) return good;
    { const D = globalThis.__bfDbg, k = Nerves.of(p) > 0.25 ? 'EDIT falla con nervios' : 'EDIT falla'; if (D) D[k] = (D[k] || 0) + 1; }
    return { ...bad, wrong: true };
}

function entryOf(p, q) { return (p._edits || []).find(e => e.q === q); }
function schedule(match, p, q, mode, c, now, retry = false) {
    const list = p._edits || (p._edits = []);
    let e = entryOf(p, q);
    if (!e) { e = { q }; list.push(e); }
    const cells = c.strokes ? c.strokes.flat().length : bits(c.sel || 0);
    Object.assign(e, {
        mode, sel: c.sel, strokes: c.strokes, open: false, closeAt: 0,
        readyAt: now + Hands.editWait(p, now) + editTime(p, cells) * (retry ? 0.9 : 1), lastUse: now
    });
    if (seeKind(q)) q.editBy = p.id;   // (seleccionando: ve a través)
    p.buildAction = MODE_TEXT[mode] || 'Editando';
    p.buildActionAt = now;
    return e;
}
function apply(match, p, e, now) {
    if (!inReach(p, e.q, 0.3)) { drop(p, e); return false; } // se ha alejado mientras editaba
    if (Builds.commitEdit(match, e.q, e.sel, e.strokes, now)) { drop(p, e); return false; }   // la pieza se reconstruye
    release(p, e.q);   // (confirmada: ya no está en modo edición)
    Hands.used(p, now);   // (y ahora, a sacar el arma)
    const c = Builds.pieceCenter(e.q); Gaze.hands(p, c.x, c.y, now);
    e.open = true; e.openT = now; e.ax = undefined; e.lastUse = now; e.editAt = e.q.editAt;
    // Cerrar: los pros resetean de inmediato; los malos tardan o a veces se lo dejan abierto
    const s = editSkill(p);
    e.closeDelay = rnd() < (1 - s) * 0.15 ? Infinity : 90 + Math.pow(1 - s, 1.4) * 1200 + rnd() * 150;
    p.buildAction = 'Edita'; p.buildActionAt = now;
    return true;
}
const drop = (p, e) => { release(p, e.q); if (p._edits) p._edits = p._edits.filter(x => x !== e); };

// Mirar a través de su rampa o su cono: entra en edición sin confirmar un rato
function look(match, p, q, now) {
    const list = p._edits || (p._edits = []);
    const sm = (Builds.stat(p, 'perception') + Builds.stat(p, 'fightPick')) / 2;
    list.push({ q, mode: 'look', open: false, readyAt: Infinity, lastUse: now, lookUntil: now + editTime(p, 1) + 350 + sm * 700 });
    q.editBy = p.id;
    p.buildAction = MODE_TEXT.look; p.buildActionAt = now;
}
const alive = (match, q) => q.hp > 0 && match.builds && match.builds.includes(q);

// ¿Corta q la línea de visión de p a e? (mismos puntos que Match.sightBetween)
function blocksSight(match, p, e, now, px = p.x, py = p.y, ex = e.x, ey = e.y) {
    const pz = zOf(p), ez = zOf(e);
    return (q) => !!Builds.segmentHit(match, px, py, pz + BODY.eye, ex, ey, ez + BODY.chest, now, (o) => o !== q);
}

// Abre una ventana y aún no ha disparado por ella (editando o recién abierta): sacar el arma lleva un
// momento, así que no vuelve a editar porque el rival se haya movido un paso: se queda en el hueco y
// ajusta el cuerpo para volver a verle
const FRESH = 1300;
const fresh = (p, e, now) => e.mode === 'peek' && (!e.open || (now - e.openT < FRESH + extraDraw(p) && !e.closeAt && (p.lastShotTime || 0) < e.openT));
function align(match, p, e, foe, now) {
    if (now < (e.alignAt || 0) || (e.hx !== undefined && !Hands.ready(p, now, foe))) return;   // (aún sacando el arma, tapado)
    e.alignAt = now + 100; e.ax = undefined;
    const N = Nest.of(p, foe);
    if (N && N.ox != null) { e.ax = N.ox; e.ay = N.oy; return; }
    const T = Builds.TILE, x0 = Builds.tileOf(p.x) * T, y0 = Builds.tileOf(p.y) * T, dx = foe.x - p.x, dy = foe.y - p.y, L = Math.hypot(dx, dy) || 1;
    for (const r of [0.05, 0.1, 0.16, 0.24]) for (const k of [1, -1]) {
        const x = p.x - dy / L * r * k, y = p.y + dx / L * r * k;
        if (x < x0 + 0.06 || x > x0 + T - 0.06 || y < y0 + 0.06 || y > y0 + T - 0.06) continue;
        if (!blocksSight(match, p, foe, now, x, y)(e.q)) { e.ax = x; e.ay = y; return; }
    }
}
// Asomarse como un pro: abre el hueco estando a un lado, saca el arma tapado y entonces sale por él (abrirlo
// justo delante es regalarle al rival lo que tarda en sacarla). Busca ese lado sin salir de su casilla
function aside(match, p, e, foe, now) {
    e.hx = e.hy = undefined;
    const T = Builds.TILE, x0 = Builds.tileOf(p.x) * T, y0 = Builds.tileOf(p.y) * T, dx = foe.x - p.x, dy = foe.y - p.y, L = Math.hypot(dx, dy) || 1;
    const s0 = snap(e.q);
    if (Builds.applyEdit(match, e.q, e.sel, e.strokes)) { restore(e.q, s0); return; }
    for (const r of [0.08, 0.13, 0.18, 0.24]) for (const k of rnd() < 0.5 ? [1, -1] : [-1, 1]) {
        const x = p.x - dy / L * r * k, y = p.y + dx / L * r * k;
        if (e.hx !== undefined || x < x0 + 0.06 || x > x0 + T - 0.06 || y < y0 + 0.06 || y > y0 + T - 0.06) continue;
        if (Builds.segmentHit(match, x, y, zOf(p) + BODY.eye, foe.x, foe.y, zOf(foe) + BODY.chest, now)) { e.hx = x; e.hy = y; }
    }
    restore(e.q, s0);
}
// Brain.act (al final): los que saben no se mueven del hueco hasta haber disparado
export function hold(match, p, now, move) {
    if (p.inStorm || p._edgeRun || p.isHealing || editSkill(p) < 0.45) return move;   // (_edgeRun: tiene la tormenta encima; asomarse, luego)
    const e = (p._edits || []).find(x => fresh(p, x, now));
    // (tapado a un lado no le ve, pero sabe a quién va a salir a dispararle)
    const foe = e && match._byId && match._byId.get(e.foe);
    if (!foe || !foe.alive || foe.isKnocked || (p.shootTarget && p.shootTarget !== foe)) return move;
    if (!p.shootTarget) { p.shootTarget = foe; p.shootMode = 'defend'; }
    if (e.hx !== undefined && (!e.open || !Hands.ready(p, now, foe))) return { x: e.hx, y: e.hy };
    return e.ax !== undefined ? { x: e.ax, y: e.ay } : null;
}

// ---------- asomarse a disparar ----------
// Match: la línea de tiro de p a e la corta q (propia). Edita para asomarse. true = no dispara este tick.
export function peek(match, p, q, e, now) {
    if (!Builds.isMine(q, p) || !Builds.editGrid(q)) return false;
    if (!inReach(p, q)) return false; // su pieza le tapa pero está lejos: no la puede editar
    let en = entryOf(p, q);
    if (p._edgeRun && !(en && en.open) && Math.hypot(e.x - p.x, e.y - p.y) > 1.2) return true;   // (con la tormenta encima no se pone a editar para tirar: sigue andando)
    // Su rampa o su cono de asomarse: no se editan, se coloca él (ai/Nest.js)
    const nest = Nest.of(p, e);
    if (nest && nest.piece === q.id) return true;
    if (en && en.mode === 'look') return true;   // (mirando a través: no dispara)
    if (en && !en.open) { if (now >= en.readyAt) apply(match, p, en, now); return true; }
    if (now < (p._edWait || 0)) return true;
    if (en && en.open && fresh(p, en, now) && editSkill(p) > 0.45) { align(match, p, en, e, now); return true; }
    const s = editSkill(p), agr = Builds.stat(p, 'aggression');
    // Antes de asomarse (o en vez de, con un cono): edita su rampa o su cono para ver a través y
    // saber dónde está el otro y cómo va, sin que él le vea. No tiene riesgo: lo hacen aunque vayan mal de vida
    if (seeKind(q) && !en && now >= (p._lookNext || 0)) {
        const sm = (Builds.stat(p, 'perception') + Builds.stat(p, 'fightPick')) / 2;
        p._lookNext = now + 2500 + (1 - sm) * 3500;
        if (rnd() < 0.2 + s * 0.35 + sm * 0.4) { look(match, p, q, now); return true; }
    }
    // Riesgo: poca vida y el rival encañonándole → no se asoma (los agresivos sí)
    // Inteligencia anti pre-fire: si el rival espera con escopeta apuntando fijo, un bot inteligente espera o reposiciona
    const hpT = p.hp + (p.shield || 0) + (p.extraShield || 0);
    const aimed = e.shootTarget === p && now - (e.lastShotTime || 0) < 1200;
    const dist = Math.hypot(e.x - p.x, e.y - p.y);
    const prefireDanger = aimed && dist < 3.5 && !!Loot.gunOf(e, 'SHOTGUN');
    const gs = (Builds.stat(p, 'fightPick') + Builds.stat(p, 'perception') + Builds.stat(p, 'composure')) / 3;
    if (now >= (p._allIn || 0) && ((aimed && hpT < 90 && agr < 0.65 && rnd() > agr * 0.4) || (prefireDanger && gs > 0.45 && rnd() < gs * 0.85))) {
        p._edWait = now + 350 + rnd() * 400;
        return true;
    }
    // Con poca vida no arriesga un edit (salvo para rematar a uno que está casi muerto)
    if (LowHp.risky(p, e)) { p._edWait = now + 600 + rnd() * 500; p.buildAction = 'Poca vida: no se asoma'; p.buildActionAt = now; return true; }
    // Le acaban de dar mucho (p. ej. 100 en un segundo): no se asoma, se queda tapado un rato
    if (tooHurtToPeek(p, e, now)) { p._edWait = now + 1300 + rnd() * 700 + Builds.stat(p, 'fightPick') * 800; return true; }
    // Se prepara el sitio antes de abrir: el bueno, un cono abajo; el flojo, una rampa para mirar por encima
    // (spameando a uno metido en su cubo no hace falta: el otro tampoco le ve; ai/Siege.js)
    const K = p.brain && p.brain.siege, spam = !!(K && K.id === e.id && now < K.until);
    if (!nest && !en && !spam && q.kind === 'wall' && dist > Nest.FAR) {
        const lv = Nest.level(p);
        if (lv !== 1 && Nest.build(match, p, e, now, lv ? 'cone' : 'ramp') !== false) return true;
    }
    if (nest && !Nest.ready(match, p, e, now)) return true;
    const blocks = blocksSight(match, p, e, now);
    const pz = zOf(p), ez = zOf(e);
    const cell = Builds.editCellOnRay(q, p.x, p.y, pz + BODY.eye, e.x, e.y, ez + BODY.chest);
    // (el que sabe abre un hueco que le sirva también para donde va a estar el rival cuando tenga el arma)
    // De cerca, donde un paso le saca del hueco, lo busca grande: que le sirva vaya hacia el lado que vaya
    let c = null;
    if (s > 0.5) {
        const k = 20 * 0.45, mx = (e.vx || 0) * k, my = (e.vy || 0) * k, L = dist || 1, w = 0.3;
        const at = (x, y) => blocksSight(match, p, e, now, p.x, p.y, x, y);
        const next = at(e.x + mx, e.y + my), a = at(e.x - (e.y - p.y) / L * w, e.y + (e.x - p.x) / L * w), b = at(e.x + (e.y - p.y) / L * w, e.y - (e.x - p.x) / L * w);
        if (dist < 2.75) c = plan(match, p, q, cell, 'peek', (qq) => !blocks(qq) && !a(qq) && !b(qq)) || plan(match, p, q, cell, 'peek', (qq) => !blocks(qq) && !next(qq) && (!a(qq) || !b(qq)));
        if (!c && Math.hypot(mx, my) > 0.1) c = plan(match, p, q, cell, 'peek', (qq) => !blocks(qq) && !next(qq));
    }
    if (!c) c = plan(match, p, q, cell, 'peek', (qq) => !blocks(qq));
    if (!c) { p._edWait = now + 900; return true; } // no hay forma de asomarse por aquí (cono...)
    const E = schedule(match, p, q, 'peek', c, now, !!en);
    E.foe = e.id;
    if (nest && nest.hx != null) { E.hx = nest.hx; E.hy = nest.hy; }   // (la abre escondido tras el cono y sale con el arma en la mano)
    else if (q.kind === 'wall' && s > 0.5 && rnd() < s) aside(match, p, E, e, now); else E.hx = E.hy = undefined;
    if (p._pk) p._pk.sel = c.sel || 0;
    return true;
}

// ---------- puerta para pasar ----------
// MatchPlayer: su pared le corta el paso hacia (nx, ny). true = este tick no avanza (editando);
// false = no hay edición que valga (que la rodee o la rompa).
export function door(match, p, q, nx, ny, now) {
    if (!Builds.isMine(q, p) || !Builds.editGrid(q)) return false;
    if (!inReach(p, q)) return false;
    const en = entryOf(p, q);
    if (en && !en.open) { if (now >= en.readyAt) apply(match, p, en, now); return true; }
    if (en && en.open && en.failAt && now < en.failAt) return false;
    const z = zOf(p);
    const len = Math.hypot(nx - p.x, ny - p.y) || 1e-6;
    const ex = nx + (nx - p.x) / len * 0.08, ey = ny + (ny - p.y) / len * 0.08;
    const cell = Builds.editCellOnRay(q, p.x, p.y, z + 1.0, ex, ey, z + 1.0);
    const test = (qq) => ![0.5, 1.0, BODY.head].some(h => Builds.segmentHit(match, p.x, p.y, z + h, ex, ey, z + h, now, (o) => o !== qq));
    const c = plan(match, p, q, cell, 'door', test);
    if (!c) { if (en) en.failAt = now + 2000; return false; }
    schedule(match, p, q, 'door', c, now, !!en);
    return true;
}

// ---------- bajar editando el suelo ----------
const LEAVING = new Set(['VIGIA', 'STORM', 'ROTATE', 'DISENGAGE', 'CHASE', 'LOOT', 'PICKUP', 'FARM', 'REGROUP', 'REVIVE', 'REBOOT', 'PAIR']);
function maybeDrop(match, p, now) {
    if (now < (p._dropCheck || 0)) return;
    p._dropCheck = now + 600 + rnd() * 400;
    const g = p.brain && p.brain.goal;
    if (!g || !LEAVING.has(g.type) || typeof g.x !== 'number' || p.isBoxed || p.isHealing) return;
    if (g.type !== 'PAIR' && Math.hypot(g.x - p.x, g.y - p.y) < 1.5) return;   // (PAIR: su compañero está justo debajo)
    const s = editSkill(p);
    if (s < 0.35 || rnd() > 0.35 + s * 0.6) return;    // los malos ni se lo plantean (bajan andando)
    const z = zOf(p);
    if (World.heightAt(g.x, g.y) > z - 2) return;       // a donde va no está más bajo
    if (g.type === 'PAIR' && p.teammate && zOf(p.teammate) > z - 2) return;   // (su compañero está aquí arriba: no se tira)
    const gx = Builds.tileOf(p.x), gy = Builds.tileOf(p.y);
    const q = (match.builds || []).find(o => o.kind === 'floor' && o.gx === gx && o.gy === gy && Builds.isMine(o, p) && Math.abs(Builds.bottomOf(o) + 0.2 - z) < 0.35);
    if (!q || entryOf(p, q)) return;
    const below = Math.max(World.heightAt(p.x, p.y), Builds.surfaceAt(match, p.x, p.y, z - 1.6));
    const fall = z - below;
    if (fall < 2 || fall > 9 + s * 3) return;           // sin daño de caída (los pros se arriesgan algo más)
    const cell = Builds.cellAt(q, p.x, p.y, z);
    const test = (qq) => Builds.surfaceAt(match, p.x, p.y, z) < z - 1;
    const c = plan(match, p, q, cell, 'drop', test);
    if (c) schedule(match, p, q, 'drop', c, now);
}

// ---------- cada tick: confirmar, usar y cerrar ----------
export function tick(match, p, now) {
    if (!match || !match.builds) return;
    if (p.alive && !p.isKnocked && !p.isShockwaving) maybeDrop(match, p, now);
    const list = p._edits;
    if (!list || !list.length) return;
    const s = editSkill(p);
    const ammo = p._ammo || {};
    const reloading = (ammo.RIFLE_r && now < ammo.RIFLE_r) || (ammo.SHOTGUN_r && now < ammo.SHOTGUN_r);
    for (const e of list.slice()) {
        const q = e.q;
        if (!alive(match, q) || !p.alive) { drop(p, e); continue; }
        if (e.mode === 'look') {
            // Sale de la edición sin confirmar (o se le va de alcance, o le están dando fuerte)
            if (now >= e.lookUntil || p.isKnocked || !inReach(p, q, 0.3) || recentDamage(p, now, 600) >= 40) {
                drop(p, e);
                p._edWait = now + 80 + (1 - s) * 250;
            }
            continue;
        }
        if (!e.open) {
            if (now >= e.readyAt) apply(match, p, e, now);
            else if (now - e.readyAt > 4000) drop(p, e);
            continue;
        }
        if (q.editAt !== e.editAt) { drop(p, e); continue; } // la ha vuelto a editar otro
        // ¿Lo sigue usando?
        if (e.mode === 'peek') {
            // Shoot & Reset (mecánica pro, con escopeta): en cuanto dispara el tiro, resetea la pared
            // para taparse de inmediato. Con el fusil no: se deja la ventana abierta mientras dura la
            // ráfaga (cerrarla tras cada bala obligaba a volver a editar para cada tiro) y se cierra
            // al acabarla (abajo: sin disparar un rato), al recargar o si le dan
            const justShot = p.lastShotTime && (now - p.lastShotTime < 140) && p.lastWeaponUsed === 'SHOTGUN';
            if (justShot && s > 0.45 && !e.closeAt) {
                e.closeAt = now + 120 + Math.round((1 - s) * 200);
            }
            if (p.shootTarget && p.shootTarget.alive && now - (p.lastShotTime || 0) < 450) e.lastUse = now;
            // Recién abierta y aún sin disparar (cadencia, cambio de arma, reacción): la mantiene
            // abierta esperando su tiro, no la cierra a los 90 ms para volver a editar (un rato: si
            // el tiro no llega, la cierra)
            if (!e.openedAt) e.openedAt = now;
            if (p.shootTarget && p.shootTarget.alive && (p.lastShotTime || 0) < e.openedAt && now - e.openedAt < (s > 0.45 ? 1100 : 700) + (1 - s) * 400) e.lastUse = now;
            // (con el fusil, una ráfaga larga asomado es regalarse: los buenos cierran tras unas balas)
            if (e.shots === undefined) { e.shots = 0; e.shotAt = p.lastShotTime || 0; }
            if ((p.lastShotTime || 0) > e.shotAt) { e.shots++; e.shotAt = p.lastShotTime; }
            if (!e.closeAt && p.lastWeaponUsed !== 'SHOTGUN' && e.shots >= 4 + Math.round(Builds.stat(p, 'aggression') * 4) && s > 0.5) e.closeAt = now + 120 + (1 - s) * 200;
            // Asomado con un plan (ai/Peek.js): la deja abierta hasta acabar su ráfaga y entonces cierra
            if (Peek.out(p, now)) { e.lastUse = now; if (!reloading && recentDamage(p, now, 1000) < 50) { e.closeAt = 0; continue; } }
            else if (!e.closeAt && Peek.hiding(p, now)) e.closeAt = now + 120 + (1 - s) * 260;
            // Los buenos cierran al recargar o si les están dando con poca vida
            const hurt = (now - (p.lastAttackerTime || 0) < 250 && p.hp + (p.shield || 0) + (p.extraShield || 0) < 120) || LowHp.care(p) > 0.45;
            // (si ha decidido asomarse, aguanta hasta su tiro mientras no le den: cerrarla por ir mal de vida antes
            // de tener el arma en la mano era abrir y cerrar sin parar, sin disparar nunca)
            const waiting = now - e.openT < 1000 + extraDraw(p) && (p.lastShotTime || 0) < e.openT && (p.lastDamageTime || 0) < e.openT;
            if (s > 0.55 && (reloading || (hurt && !waiting)) && !e.closeAt) e.closeAt = now + 120 + (1 - s) * 200;
            // Ráfaga fuerte con la edición abierta: la cierra ya (los malos tardan algo más)
            if (!e.closeAt && recentDamage(p, now, 1000) >= 50) e.closeAt = now + 120 + (1 - s) * 260;
            // Edita, dispara la escopeta y resetea (los buenos no dejan la ventana abierta tras el tiro)
            if (e.shotSeen === undefined) e.shotSeen = p.lastShotTime || 0;
            else if (!e.closeAt && s > 0.6 && p.lastWeaponUsed === 'SHOTGUN' && (p.lastShotTime || 0) > e.shotSeen) e.closeAt = now + 120 + (1 - s) * 240;
        } else if (e.mode === 'door') {
            const c = Builds.pieceCenter(q);
            if (Math.hypot(c.x - p.x, c.y - p.y) < 0.5) e.lastUse = now;
        } else if (e.mode === 'drop') {
            if (zOf(p) > Builds.bottomOf(q) - 0.5) e.lastUse = now; // aún no ha caído
        }
        if (!e.closeAt && e.closeDelay !== Infinity && now - e.lastUse > e.closeDelay) e.closeAt = now + editTime(p, 1) * 0.5;
        // Lejos de la pieza ya no la puede cerrar: se queda abierta (como haría una persona)
        if (!inReach(p, q, 0.4)) { drop(p, e); continue; }
        if (e.closeAt && now >= e.closeAt) {
            Builds.resetEdit(q);
            Hands.used(p, now);
            p.buildAction = 'Resetea la edición'; p.buildActionAt = now;
            drop(p, e);
        } else if (e.closeDelay === Infinity && now - e.lastUse > 20000) drop(p, e); // se lo deja abierto
    }
}

// Para la interfaz / depuración
export const describe = (p) => (p._edits || []).map(e => `${e.mode}:${e.q.kind}${e.open ? ' abierta' : ' editando'}`).join(', ');
