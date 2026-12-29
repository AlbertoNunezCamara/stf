// ===================== ASOMOS =====================
// A media y larga distancia, con el fusil, nadie bueno se queda a pecho descubierto ni asoma para una
// bala suelta: sale, suelta una ráfaga corta, se tapa un momento y vuelve a salir, a ser posible por
// otro sitio. Aquí está ese ritmo; quién se asoma y con qué hueco lo siguen llevando Brain y Edits.
//
//  · FUERA: las balas que piensa dar (3-6). Mientras, no pierde el blanco de un momento a otro, no se
//    construye delante, no cierra la ventana ni se mueve del hueco. Si le dan de verdad, se acaba.
//  · DENTRO: tapado (cierra la edición, vuelve tras el árbol o la roca, o pone una pared) un rato que
//    en los buenos no es siempre igual, para que no se lo lean.
//  · No se esconde si no hay motivo: el rival no le ve ni le apunta, está casi muerto o curándose, o
//    él ha decidido echársele encima. Y si no tiene con qué taparse, sigue disparando y moviéndose.
//
// Cómo lo hace depende de sus stats: los flojos se exponen de más y salen siempre por el mismo sitio.
// De cerca (alcance de escopeta) no entra: eso es ai/Boxfight.js.
//
// Estado: p._pk = { id, phase: 'out' | 'in', t0, until, n, max, ls, hp, openT, side, sel, cover } (solo
// datos sueltos, nada de referencias: va en el punto de guardado de la partida)

import * as Builds from '../Builds.js';
import * as Cloak from '../Cloak.js';
import { World } from '../World.js';
import * as LowHp from './LowHp.js';
import * as Nest from './Nest.js';
import * as Nerves from './Nerves.js';
import * as Phase from './Phase.js';

const rnd = Math.random;
const st = Builds.stat;
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const NEAR = 2.75;                                   // (alcance de la escopeta)
const total = (p) => p.hp + (p.shield || 0) + (p.extraShield || 0);
const FIGHTS = new Set(['FIGHT', 'THIRD']);
const STAY = new Set(['FIGHT', 'THIRD', 'HOLD', 'TAG', 'SURGE_POS', 'IDLE']);

const rifle = (p) => !!(p.inventory && p.inventory.rifle);
const live = (p, now) => { const K = p._pk; return K && now - K.openT < 2500 + (K.phase === 'in' ? 2500 : 0) ? K : null; };

// ¿Está asomado ahora mismo, con la línea abierta y sin que le estén dando de verdad?
export function out(p, now) {
    const K = p._pk;
    return !!(K && K.phase === 'out' && now - K.openT < 200 && now < K.until && K.hp - total(p) < K.limit);
}
// ¿Está tapado entre asomo y asomo?
export function hiding(p, now, id = null) {
    const K = p._pk;
    return !!(K && K.phase === 'in' && now < K.until && (id == null || K.id === id));
}

// Sin nada con que taparse y con materiales: el que sabe suelta una o dos balas y se cubre; el flojo se queda ahí
const bare = (match, p) => (p.totalMaterials || 0) >= 60 && !Nest.of(p) && !(p._edits || []).length && !Builds.enclosure(match, p).walls;
function start(match, p, e, now, K0) {
    const agr = st(p, 'aggression'), fp = st(p, 'fightPick');
    const same = K0 && K0.id === e.id;
    // (los que no saben, más rato fuera del que deberían)
    const max = 3 + Math.round(agr * 1.6 + (1 - fp) * 2.5 * rnd() + rnd() + Nerves.of(p) * 3);
    const few = Math.round((1 - st(p, 'positioning')) * 3 * rnd());
    p._pk = {
        id: e.id, phase: 'out', t0: now, openT: now, until: now + 700 + max * 360, n: 0, max: bare(match, p) ? Math.min(max, 1 + few) : max, ls: p.lastShotTime || 0,
        hp: total(p), limit: 30 + agr * 30 + (1 - fp) * 25,
        side: same && rnd() < 0.25 + fp * 0.65 ? -K0.side : (same ? K0.side : (rnd() < 0.5 ? 1 : -1)),
        sel: same ? K0.sel : 0, cover: same ? K0.cover : null, coverAt: same ? K0.coverAt : 0
    };
}
function hide(p, now, K, hurt) {
    const agr = st(p, 'aggression'), fp = st(p, 'fightPick');
    K.phase = 'in';
    // (el que sabe cambia el ritmo; el que no, siempre igual)
    // (con nervios sale antes de tiempo)
    K.until = now + (500 + (1 - agr) * 450 + (0.5 + (rnd() - 0.5) * (0.4 + fp * 1.6)) * 600 + (hurt ? 300 + fp * 500 : 0)) * (1 - Nerves.of(p) * 0.5);
    K.inT = now;
}

// Antes de la primera bala: si se va a quedar a disparar y está a pecho descubierto, primero se monta el sitio
// (rampa, pared o pared y cono según lo que sepa: ai/Nest.js) y dispara desde él. Al que no le ha visto y tiene
// para él solo le dispara ya; el que no se sabe colocar, a menudo también
const SETTLE = new Set(['TAG', 'SURGE_POS', 'HOLD', 'WATCH', 'IDLE', 'FIGHT', 'THIRD', 'HIGH']);
function prepare(match, p, e, now, K0) {
    const b = p.brain, g = b && b.goal;
    if (!g || now < (p._prepCd || 0) || !bare(match, p) || p._surgePerch || p.inStorm || !World.ready || World.isIndoor(p.x, p.y)) return false;
    const aimed = e.isHuman || e.shootTarget === p;
    if (b.rushUntil && now < b.rushUntil || LowHp.finishable(p, e)) return false;
    if (!aimed && (!SETTLE.has(g.type) || FIGHTS.has(g.type))) return false;
    if (g.type === 'ROTATE' && b.ctx && b.ctx.rotUrgency > 0.3) return false;
    p._prepCd = now + 6000;
    if (rnd() > 0.45 + st(p, 'positioning') * 0.3 + st(p, 'build') * 0.3) return false;
    start(match, p, e, now, K0);
    const K = p._pk;
    K.phase = 'in'; K.inT = now; K.until = now + 450; K.n = 0; K.prep = true;
    return true;
}

// ¿Tiene motivo para taparse de e? (si no, sigue disparando)
function mustHide(p, e, now, hurt) {
    if (hurt) return true;
    const b = p.brain;
    if (b && b.rushUntil && now < b.rushUntil) return false;
    if (e.isHealing || LowHp.finishable(p, e)) return false;
    return e.isHuman || e.shootTarget === p || p.lastAttacker === e && now - (p.lastAttackerTime || 0) < 2500;
}

// Match (DISPAROS): tiene la línea abierta con e. true = dispara; false = está volviendo a cubierto
export function gate(match, p, e, dist, now) {
    if (dist < NEAR || !rifle(p) || e.isKnocked) { p._pk = null; return true; }
    let K = live(p, now);
    if (!K || K.id !== e.id) { if (prepare(match, p, e, now, p._pk)) return false; start(match, p, e, now, p._pk); return true; }
    if (K.phase === 'in') {
        // No ha podido taparse (nada a mano): sigue la pelea en vez de quedarse mirando
        if (now < K.until && now - K.inT < 450) { K.openT = now; if (now - K.inT > 80) wall(match, p, e, now, K); return false; }
        start(match, p, e, now, K);
        return true;
    }
    K.openT = now;
    if ((p.lastShotTime || 0) > K.ls) { K.ls = p.lastShotTime; K.n++; }
    const hurt = K.hp - total(p) >= K.limit;
    const load = (p._ammo && p._ammo.RIFLE_r) || 0, dry = load > now + 400;   // (recargando: a cubierto)
    if (K.n < K.max && now < K.until && !hurt && !dry) return true;
    if (mustHide(p, e, now, hurt)) { hide(p, now, K, hurt); if (dry) K.until = Math.max(K.until, load); return false; }
    start(match, p, e, now, K);
    return true;
}
// Match: la línea la corta su propia pieza. true = aún no toca abrirla
export function wait(p, e, now) { return now >= (p._allIn || 0) && hiding(p, now, e.id); }

// Se tapa con una pared si no tiene edición que cerrar ni cobertura al lado (con materiales de sobra
// y si construye bien; lo que tarda va con su construcción)
function wall(match, p, e, now, K) {
    if (K.walled || (p._edits || []).some(x => x.mode === 'peek') || (K.cover && hyp(p.x, p.y, K.cover.x, K.cover.y) < 0.4)) return;
    const bs = st(p, 'build'), mats = p.totalMaterials || 0;
    if (now - K.inT < 80 + (1 - bs) * 300) return;
    // (el flojo, con una rampa y por encima; los demás, pared y a abrirla: ai/Nest.js)
    if (Nest.level(p) === 0) {
        const r = Nest.build(match, p, e, now, 'ramp');
        if (r !== false) { K.walled = !!r; return; }
    }
    K.walled = true;
    if (mats < Math.max(60, (p._matReserve || 0) * 0.7) || (!K.prep && rnd() > 0.5 + bs * 0.5)) return;
    const pz = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
    const B = Builds.gridBase(match, p.x, p.y, pz), L = Math.max(0, Math.round((pz - B) / Builds.LEVEL_H));
    const dx = e.x - p.x, dy = e.y - p.y, dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
    const gx = Builds.tileOf(p.x), gy = Builds.tileOf(p.y), mat = Builds.pickMat(p, 'fight', Phase.stage(match));
    if (mat && !Builds.has(match, 'wall', gx, gy, L, dir, B) && Builds.place(match, p, 'wall', gx, gy, L, dir, mat, B, now)) {
        p.buildAction = 'Se tapa entre ráfagas'; p.buildActionAt = now;
    }
}

// Brain.act (al final): mientras está fuera no se le olvida el blanco, y el movimiento va con el asomo
export function act(match, p, b, now, move) {
    const K = live(p, now), g = b.goal;
    // Con su sitio montado (rampa, o cono tras el hueco): sale al punto justo y vuelve a esconderse (ai/Nest.js)
    if (p._nest && !p.isHealing && !p.isKnocked) {
        const f = match._byId && match._byId.get(p._nest.id);
        if (!f || !f.alive || f.isKnocked || !Nest.of(p, f)) Nest.clear(p);
        else if (!p.shootTarget || p.shootTarget === f) {
            const w = Nest.move(match, p, f, now, !!K && K.id === f.id && K.phase === 'in' && now < K.until);
            if (w) {
                if (!p.shootTarget) { p.shootTarget = f; p.shootMode = (K && K.mode) || 'defend'; }
                p.sprint = false;
                return hyp(p.x, p.y, w.x, w.y) > 0.03 ? w : null;
            }
        }
    }
    if (!K || !g || p.isHealing || p.isKnocked || p.inStorm) return move;
    const e = match._byId && match._byId.get(K.id);
    if (!e || !e.alive || e.isKnocked || Cloak.hides(e, p, now)) { p._pk = null; return move; }
    const m = b.mem.get(e.id);
    if (!m) return move;
    const d = hyp(p.x, p.y, e.x, e.y);
    if (d < NEAR) return move;
    const isOut = out(p, now);
    if (isOut && !p.shootTarget && now - (m.seenT || 0) < 600) { p.shootTarget = e; p.shootMode = K.mode || 'defend'; }
    if (p.shootTarget === e) K.mode = p.shootMode;
    else if (p.shootTarget) return move;
    if (!STAY.has(g.type) || p._surgePerch || p._buildGoal) return move;
    if (b.rushUntil && now < b.rushUntil) return move;
    // Por una ventana o desde su caja: quieto en el hueco mientras dispara (un balanceo pequeño)
    if ((isOut || K.phase === 'in') && ((p._edits || []).some(x => x.mode === 'peek') || Builds.enclosure(match, p).walls >= 2)) {
        if (!FIGHTS.has(g.type)) return move;
        const cx = (Builds.tileOf(p.x) + 0.5) * Builds.TILE, cy = (Builds.tileOf(p.y) + 0.5) * Builds.TILE;
        return hyp(p.x, p.y, cx, cy) > 0.12 && K.phase === 'in' ? { x: cx, y: cy } : null;
    }
    // Con un árbol, una roca o una esquina al lado: un paso fuera para disparar y vuelta detrás
    if (!FIGHTS.has(g.type) || !World.ready || g.target !== e || now - (m.seenT || 0) > 4500) return move;
    if (now > (K.coverAt || 0)) {
        const s = match.storm, pos = st(p, 'positioning');
        K.coverAt = now + 2500;
        const c = K.cover || rnd() < 0.15 + pos * 0.8 ? World.findCover(p.x, p.y, e.x, e.y, 0.6 + pos * 0.8, (x, y) => hyp(x, y, s.x, s.y) <= Math.max(0.5, s.radius - 0.8)) : null;
        K.cover = c && hyp(c.x, c.y, e.x, e.y) > NEAR ? { x: c.x, y: c.y } : null;
        K.spot = null;
    }
    const C = K.cover;
    if (!C) return move;
    if (K.phase === 'in' && now < K.until) return hyp(p.x, p.y, C.x, C.y) > 0.08 ? C : null;
    if (isOut && hyp(p.x, p.y, C.x, C.y) < 0.7) return null;             // (ya le tiene: no se aleja más)
    // Por dónde sale: por el lado que toca, lo justo para verle (si por ahí no le ve, por el otro; si
    // no le ve por ninguno, esa cobertura no le sirve y se mueve como siempre)
    if (!K.spot || K.spot.side !== K.side || now > K.spot.until) K.spot = exit(C, e, K, now);
    if (!K.spot) { K.cover = null; K.coverAt = now + 4000; return move; }
    if (hyp(p.x, p.y, K.spot.x, K.spot.y) < 0.1 && !isOut && now - K.openT > 1500) { K.cover = null; K.coverAt = now + 4000; return move; }
    return K.spot;
}
function exit(C, e, K, now) {
    const dx = e.x - C.x, dy = e.y - C.y, L = Math.hypot(dx, dy) || 1;
    for (const s of [K.side, -K.side]) for (const r of [0.3, 0.5, 0.75, 1]) {
        const x = C.x - dy / L * r * s, y = C.y + dx / L * r * s;
        if (!World.isWalkable(x, y)) break;
        if (World.hasLineOfSight(x, y, e.x, e.y)) { K.side = s; return { x, y, side: s, until: now + 700 }; }
    }
    return null;
}
