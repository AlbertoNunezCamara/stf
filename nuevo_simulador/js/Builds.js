// Construcciones de los jugadores: paredes, suelos, rampas y conos de madera, ladrillo o metal.
// Son piezas reales sobre una rejilla de 4 m (como en Fortnite): tienen vida, tardan en
// terminarse, tapan disparos y vista, cortan el paso, dan altura y se caen si pierden el apoyo.
// Solo existen con el mundo 3D listo (World.ready) y solo se dibujan en la vista 3D.
// Los datos viven en match.builds (array serializable); el índice espacial no se guarda.
import { World } from './World.js';
import * as Hands from './ai/Hands.js';
import * as Nest from './ai/Nest.js';
import { hands as lookAtPiece } from './ai/Gaze.js';
import * as Doors from './ai/Doors.js';
import * as Control from './ai/Control.js';
import * as Phase from './ai/Phase.js';
import * as Thrift from './ai/Thrift.js';

export const TILE = 0.5;        // lado de una casilla en unidades de mapa (= 4 m)
export const LEVEL_H = 4;       // altura de un piso (m)
export const BUILD_COST = 10;   // materiales por pieza
// start: vida con la que nace; de ahí sube hasta hp en time ms
export const BUILD_MATS = {
    wood: { hp: 150, start: 90, time: 4000, label: 'madera' },
    stone: { hp: 300, start: 99, time: 11500, label: 'ladrillo' },
    metal: { hp: 500, start: 110, time: 15000, label: 'metal' },
};
export const startOf = (def) => def ? def.start / def.hp : 0.3;   // parte de su vida que tiene al colocarla
// Red de seguridad por partida (no se llega jugando): en partida no se retira ninguna pieza; se
// borran todas 1 minuto después de acabar (clearLater)
const MAX_PIECES = 20000;
const CLEAR_AFTER_MS = 60000;
// Direcciones: 0 = -y (norte), 1 = +x (este), 2 = +y (sur), 3 = -x (oeste)
export const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];

export const tileOf = (v) => Math.floor(v / TILE);
const tKey = (gx, gy) => gx * 1000 + gy;
export const bottomOf = (q) => q.base + q.lvl * LEVEL_H;
// Rejilla de altura GLOBAL de pisos enteros: toda pieza nueva empieza en un múltiplo de LEVEL_H
// (4 m) sobre el nivel 0 del mapa, como en Fortnite. En cuesta las paredes pueden quedar en parte
// bajo tierra; para eso está la segunda pared automática (autoWallLvl). Antes la rejilla era de
// media pared (base 0 o 2 m sacada del terreno o de lo que hubiera al lado) y algunas piezas
// quedaban a media altura de un piso.
// bodyLvl: el piso que cubre su cuerpo (paredes, cajas); feetLvl: el piso donde apoya (rampas).
export const HALF_H = LEVEL_H / 2;
export const bodyLvl = (z, base = 0) => Math.floor((z - base + 1.5) / LEVEL_H);
export const feetLvl = (z, base = 0) => Math.floor((z - base + 0.5) / LEVEL_H);
const halfOf = (q) => Math.round(bottomOf(q) / HALF_H);   // altura de la base en medias paredes

// Base de la rejilla para construir junto a (x, y): siempre 0 (pisos enteros desde el nivel 0).
// Se deja la función (y su firma) porque la usan el jugador (Human) y los bots.
export function gridBase() {
    return 0;
}

// ---------- Índice espacial (por partida, no serializable) ----------
const indexes = new WeakMap();
function wallEdge(gx, gy, dir) {
    if (dir === 0) return ['h', gx, gy];
    if (dir === 2) return ['h', gx, gy + 1];
    if (dir === 1) return ['v', gx + 1, gy];
    return ['v', gx, gy];
}
// Hueco que ocupa una pieza (h = altura de su base en medias paredes)
function slotKey(q, h = halfOf(q)) {
    if (q.kind === 'wall') return `w${q.ax}${q.ex},${q.ey},${h}`;
    return `${q.kind === 'floor' ? 'f' : 'r'}${q.gx},${q.gy},${h}`; // rampa y cono comparten hueco
}
function tilesOf(q) {
    if (q.kind !== 'wall') return [tKey(q.gx, q.gy)];
    const [dx, dy] = DIRS[q.dir];
    return [tKey(q.gx, q.gy), tKey(q.gx + dx, q.gy + dy)];
}
function ix(match) {
    if (!match.builds) match.builds = [];
    let I = indexes.get(match);
    if (!I || I.src !== match.builds) {
        I = { src: match.builds, tiles: new Map(), slots: new Map() };
        match.builds.forEach(q => register(I, q));
        indexes.set(match, I);
    }
    return I;
}
function register(I, q) {
    I.slots.set(slotKey(q), q);
    for (const k of tilesOf(q)) {
        if (!I.tiles.has(k)) I.tiles.set(k, []);
        I.tiles.get(k).push(q);
    }
}
function unregister(I, q) {
    if (I.slots.get(slotKey(q)) === q) I.slots.delete(slotKey(q));
    for (const k of tilesOf(q)) {
        const arr = I.tiles.get(k);
        if (!arr) continue;
        const i = arr.indexOf(q);
        if (i >= 0) arr.splice(i, 1);
        if (!arr.length) I.tiles.delete(k);
    }
}
// Partida que llega de fuera (net/Guest.js): poner y quitar piezas de la lista sin volver a apuntarlas todas
export function addPiece(match, q) { const I = ix(match); match.builds.push(q); register(I, q); }
export function dropPiece(match, q) {
    const I = ix(match), i = match.builds.indexOf(q);
    if (i >= 0) match.builds.splice(i, 1);
    unregister(I, q);
}
const NONE = [];
const piecesIn = (I, gx, gy) => I.tiles.get(tKey(gx, gy)) || NONE;
export const piecesAt = (match, gx, gy) => piecesIn(ix(match), gx, gy);   // piezas que tocan una casilla

export function pieceCenter(q) {
    let x = (q.gx + 0.5) * TILE, y = (q.gy + 0.5) * TILE;
    if (q.kind === 'wall') { x += DIRS[q.dir][0] * TILE / 2; y += DIRS[q.dir][1] * TILE / 2; }
    const z = bottomOf(q) + (q.kind === 'floor' ? 0.1 : q.kind === 'cone' ? CONE_H / 2 : LEVEL_H / 2);
    return { x, y, z };
}

// ---------- Colocar, dañar, derrumbar ----------
export function has(match, kind, gx, gy, lvl, dir = 0, base = 0) {
    const I = ix(match);
    const probe = { kind, gx, gy, lvl, dir, base };
    if (kind === 'wall') { const [a, ex, ey] = wallEdge(gx, gy, dir); probe.ax = a; probe.ex = ex; probe.ey = ey; }
    return I.slots.has(slotKey(probe));
}

export function place(match, p, kind, gx, gy, lvl, dir, mat, base, now) {
    if (!mat || !p.materials || (p.materials[mat] || 0) < BUILD_COST) return null;
    if (!Hands.free(p, now)) return null;   // (bots: acaba de disparar, ai/Hands.js)
    const q = candidate(match, p, kind, gx, gy, lvl, dir, base);
    if (!q) return null;
    if (Control.taken(match, q, p, now)) return null;   // (se la acaba de llevar otro: el pulso por la pieza, ai/Control.js)
    // (un bot que acaba de quitar su pared para salir no la vuelve a poner enseguida: MatchPlayer._buildBlocks)
    const X = p._exitWall;
    if (X && kind === 'wall' && now < X.until && q.ax === X.ax && q.ex === X.ex && q.ey === X.ey) return null;
    // Bots: solo a su alcance (≈ 9 m en planta y un piso arriba o abajo), nunca desde lejos
    if (!p.isHuman) {
        const c = pieceCenter(q), z = zOf(p), b = bottomOf(q);
        if (Math.hypot(c.x - p.x, c.y - p.y) > 1.1 || b > z + 4.8 || b < z - 5.5) return null;
    }
    q.id =(match._buildSeq = (match._buildSeq || 0) + 1);
    q.mat = mat;
    const def = BUILD_MATS[mat];
    q.max = def.hp;
    q.hp = def.start;
    q.t0 = q.born = now;      // born: al colocarla (t0 vuelve a empezar al editarla, ver rebuild)
    q.done = false;
    q.phased = false;
    if (p.isHuman) q.tight = true;   // (se sostiene solo por contacto de verdad, ver holds)
    p.materials[mat] -= BUILD_COST;
    Hands.used(p, now);
    if (!p.isHuman) { const c = pieceCenter(q); lookAtPiece(p, c.x, c.y, now); }   // (la mira al ponerla)
    if (p.globalPlayer) p.globalPlayer.matsSpent = (p.globalPlayer.matsSpent || 0) + BUILD_COST;   // (estadísticas del torneo)
    p.buildsPlaced = (p.buildsPlaced || 0) + 1;
    if (match.noises && (!p._lastBuildNoise || now - p._lastBuildNoise > 400)) {
        p._lastBuildNoise = now;
        match.noises.push({ x: p.x, y: p.y, t: now, id: p.id, team: p.team, kind: 'build' });
    }
    const I = ix(match);
    match.builds.push(q);
    register(I, q);
    // Quien estaba donde va la pared queda a su lado (ver wallPushes)
    if (q._push) {
        for (const [o, x, y] of q._push) { o.x = x; o.y = y; if (o._vel) o._vel[0] = o._vel[1] = 0; }
        delete q._push;
    }
    // Suelo, rampa o cono que se le mete a alguien por los pies: lo sube encima (como al pisarlo)
    if (q.kind !== 'wall' && match.alivePlayers) {
        const u0 = (x) => x / TILE;
        for (const o of match.alivePlayers) {
            if (!o || o.inBus || o.isFlying || typeof o.z !== 'number' || tileOf(o.x) !== q.gx || tileOf(o.y) !== q.gy) continue;
            const sp = pieceSpan(q, u0(o.x) - q.gx, u0(o.y) - q.gy);
            if (!sp || sp[1] <= o.z) continue;
            // (al jugador que la pone, la rampa lo sube aunque esté pegado a su parte alta, si arriba tiene sitio)
            let roomy = false;
            if (o === p && o.isHuman && q.kind === 'ramp' && sp[1] - o.z <= LEVEL_H) {
                q.phased = true;      // (sin contarse a sí misma como techo)
                roomy = Math.min(ceilingAt(match, o.x, o.y, o.z), mapCeilingAt(o.x, o.y, o.z)) >= sp[1] + BODY_H;
                q.phased = false;
            }
            if (sp[1] - o.z <= BODY_H || roomy) {
                o.z = sp[1];
                if (o.isHuman) { o.vz = 0; o.airborne = false; o._fallFrom = null; }
            }
        }
    }
    // Si algún jugador se queda atravesado por la pieza, entra en phasing (amarillo / no sólida). Va
    // después de subirlos: el que queda de pie encima no la atraviesa (antes la rampa se quedaba
    // hueca y se caía dentro)
    if (match.alivePlayers) q.phased = match.alivePlayers.some(pl => !pl.pendingDeath && playerIntersectsPiece(q, pl));
    if (match.builds.length > MAX_PIECES) {
        const old = match.builds.shift();
        unregister(I, old);
        settle(match);
    }
    // Pared pegada al terreno: se pone sola la otra (encima si casi la tapa la cuesta, debajo si
    // queda un hueco por el que se ve y se dispara). Para el humano y los bots; gasta material.
    if (kind === 'wall' && !autoWall) {
        const extra = autoWallLvl(q);
        if (extra !== null) {
            autoWall = true;
            try { place(match, p, 'wall', gx, gy, extra, dir, mat, base, now); } finally { autoWall = false; }
        }
    }
    return q;
}
let autoWall = false;
// Lo que sobresale por encima del terreno (si es menos, va otra encima) y el hueco por debajo
// (si lo hay y es de menos de medio piso y algo, va otra debajo)
const AUTO_WALL_SHOW = 2.2, AUTO_WALL_GAP = [0.5, 2.6];
function autoWallLvl(q) {
    const b = bottomOf(q);
    let gMin = Infinity, gMax = -Infinity;
    for (let k = 0; k <= 6; k++) {
        const u = (0.08 + 0.84 * k / 6) * TILE;
        for (const off of [-0.06, 0.06]) {
            const x = q.ax === 'h' ? q.ex * TILE + u : q.ex * TILE + off;
            const y = q.ax === 'h' ? q.ey * TILE + off : q.ey * TILE + u;
            const g = World.heightAt(x, y);
            if (g < gMin) gMin = g;
            if (g > gMax) gMax = g;
        }
    }
    if (b + LEVEL_H - gMax < AUTO_WALL_SHOW && b + LEVEL_H > gMax - 0.1) return q.lvl + 1;
    const gap = b - gMin;
    if (gap > AUTO_WALL_GAP[0] && gap < AUTO_WALL_GAP[1]) return q.lvl - 1;
    return null;
}

// Todas las piezas (las de la partida y, en la simulación rápida, las del mapa) con los mismos campos y
// en el mismo orden, aunque no los usen: así las consultas físicas van más rápido (ver ai/shapes.js).
// Por lo mismo, lo que se quita se pone a undefined en vez de borrarlo con delete.
export function pieceShape(o) {
    const q = {
        id: undefined, kind: undefined, mat: undefined, gx: 0, gy: 0, lvl: 0, dir: 0, base: 0, owner: undefined, team: undefined,
        ax: undefined, ex: undefined, ey: undefined, max: undefined, hp: undefined, born: undefined, t0: undefined, done: undefined,
        phased: undefined, hitAt: undefined, editAt: undefined, editBy: undefined, edit: undefined, rp: undefined,
        openUntil: undefined, openFrom: undefined, static: undefined, h: undefined, hole: undefined, shape: undefined, shut: undefined, _props: undefined,
    };
    for (const k in o) q[k] = o[k];
    return q;
}
// ¿Cabe aquí una pieza? Devuelve la pieza (sin colocar ni gastar nada) o null. La usa place() y
// la vista previa del modo Jugar.
export function candidate(match, p, kind, gx, gy, lvl, dir, base = 0) {
    if (gx < 1 || gy < 1 || gx >= 199 || gy >= 199 || lvl < -10 || lvl > 60) return null;
    const I = ix(match);
    const q = pieceShape({ id: 0, kind, mat: null, gx, gy, lvl, dir, base, owner: p.id, team: p.team ?? null });
    if (kind === 'wall') { const [a, ex, ey] = wallEdge(gx, gy, dir); q.ax = a; q.ex = ex; q.ey = ey; }
    // Ni en un hueco ocupado ni medio piso por encima/debajo de otra pieza igual (se solaparían)
    const h = halfOf(q);
    if (I.slots.has(slotKey(q, h)) || I.slots.has(slotKey(q, h - 1)) || I.slots.has(slotKey(q, h + 1))) return null;
    // Ni en el hueco de un suelo o escalera de un edificio del mapa (se duplicaban encima)
    if (kind !== 'wall' && World.mapMatch) {
        const M = ix(World.mapMatch);
        if (M.slots.has(slotKey(q, h)) || M.slots.has(slotKey(q, h - 1)) || M.slots.has(slotKey(q, h + 1))) return null;
    }
    // Ni metida en un edificio macizo (los que no tienen interior) u otra cosa grande del mapa
    if (insideMapSolid(q)) return null;
    // Ni dentro de una pared de un edificio del mapa
    if (kind === 'wall' && World.mapMatch) {
        const b = bottomOf(q);
        for (const m of piecesIn(ix(World.mapMatch), gx, gy)) {
            if (m.kind === 'wall' && m.ax === q.ax && m.ex === q.ex && m.ey === q.ey && bottomOf(m) < b + LEVEL_H - 0.5 && bottomOf(m) + LEVEL_H > b + 0.5) return null;
        }
    }
    // Nada flotando: tiene que tocar el terreno, un edificio del mapa u otra construcción
    if (!supported(match, q) || (p.isHuman && !connected(match, q))) return null;
    // Una pared encima de alguien lo aparta a un lado (q._push); solo no cabe si no hay sitio en
    // ninguno de los dos
    if (kind === 'wall' && match.alivePlayers) {
        const push = wallPushes(match, q, p);
        if (!push) return null;
        if (push.length) Object.defineProperty(q, '_push', { value: push, configurable: true });
    }
    // En el suelo, no dentro de una casa ni en el mar
    const gz = World.heightAt((gx + 0.5) * TILE, (gy + 0.5) * TILE);
    const cx = (gx + 0.5) * TILE, cy = (gy + 0.5) * TILE;
    if (kind !== 'wall' && bottomOf(q) < gz + 1 && !World.isWalkable(cx, cy) && !(World.isIndoor && World.isIndoor(cx, cy))) return null;
    // Enterrada del todo (un suelo puede quedar algo hundido en una cuesta, como en Fortnite)
    if (bottomOf(q) + (kind === 'wall' ? LEVEL_H : kind === 'cone' ? CONE_H : kind === 'ramp' ? LEVEL_H : 1.6) < gz - 0.2) return null;
    return q;
}

// ¿Hay algo macizo del mapa (rejilla de World: celdas de 2 m) en (x, y) entre z0 y z1? En las
// celdas de un interior solo cuenta lo que hay por encima del techo (el tejado). Las de objetos
// rompibles (árboles, rocas, coches, caravanas: World.cellObjs) no cuentan: se construye a través.
function mapSolid(x, y, z0, z1) {
    const lo = World.solidLo, hi = World.solidHi;
    if (!lo || x < 0 || y < 0 || x >= 100 || y >= 100) return false;
    const k = Math.floor(y / 0.25) * 400 + Math.floor(x / 0.25);
    if (World.cellObjs && World.cellObjs.has(k)) return false;
    const bot = World.indoor && World.indoor[k] ? Math.max(lo[k], World.indoorTop[k]) : lo[k];
    return hi[k] > z0 && bot < z1;
}
// ¿Queda la pieza metida en un edificio macizo? Se mira por celdas de la rejilla de World (una
// casilla de 4 m son 2×2): un suelo, rampa o cono con media casilla dentro, o una pared con algo
// macizo a los dos lados. Algo pequeño (un árbol, un banco: una celda) no lo impide, y pegada a
// una fachada (macizo a un lado) sí se puede poner.
function insideMapSolid(q) {
    const b = bottomOf(q);
    if (q.kind === 'wall') {
        const top = b + (q.h || LEVEL_H), L = (q.ax === 'h' ? q.ey : q.ex) * TILE, s0 = (q.ax === 'h' ? q.ex : q.ey) * TILE;
        for (const a of [0.25, 0.75]) {
            const al = s0 + a * TILE;
            const both = [-0.1, 0.1].every(o => {
                const x = q.ax === 'h' ? al : L + o * TILE, y = q.ax === 'h' ? L + o * TILE : al;
                return mapSolid(x, y, b + 0.5, top - 0.5);
            });
            if (both) return true;
        }
        return false;
    }
    let n = 0;
    for (const u of [0.25, 0.75]) for (const v of [0.25, 0.75]) {
        let z0 = b, z1 = b + PIECE_TH;
        if (q.kind !== 'floor') {
            const h = surfaceHeight(q, u, v);
            if (h === null) continue;
            z1 = b + h; z0 = q.kind === 'cone' ? b : z1 - 0.5;
        }
        if (mapSolid((q.gx + u) * TILE, (q.gy + v) * TILE, z0 + 0.2, z1 - 0.1 + 0.3)) n++;
    }
    return n >= 2;
}

// Jugadores que una pared nueva (q, aún sin colocar) dejaría con el cuerpo dentro (a menos de
// BODY_R de ella) y adónde apartarlos: [[jugador, x, y], ...]; null si alguno no cabe en ningún
// lado. Quien construye se queda en su casilla (la pared va en su borde); los demás, en el lado
// en el que ya tienen el centro; si ese lado está tapado (otra pared, agua...), en el otro.
function wallPushes(match, q, builder) {
    const out = [];
    const L = (q.ax === 'h' ? q.ey : q.ex) * TILE, s0 = (q.ax === 'h' ? q.ex : q.ey) * TILE;
    const b = bottomOf(q);
    for (const o of match.alivePlayers) {
        if (!o || o.inBus || o.isFlying) continue;
        const across = q.ax === 'h' ? o.y - L : o.x - L, along = (q.ax === 'h' ? o.x : o.y) - s0;
        if (Math.abs(across) >= BODY_R || along <= -BODY_R || along >= TILE + BODY_R) continue;
        const z = typeof o.z === 'number' ? o.z : World.heightAt(o.x, o.y);
        if (z + 2.4 <= b || z >= b + (q.h || LEVEL_H)) continue;   // por encima o por debajo
        // Lado preferido: +1 = hacia +x/+y del plano de la pared
        let side;
        // (si la pared va en el borde de otra casilla, apuntando con la mira, se queda en la suya)
        if (o === builder && tileOf(o.x) === q.gx && tileOf(o.y) === q.gy) side = (q.ax === 'h' ? (q.gy + 0.5) * TILE : (q.gx + 0.5) * TILE) > L ? 1 : -1;
        else if (o === builder) side = across !== 0 ? Math.sign(across) : -1;
        else side = across !== 0 ? Math.sign(across) : (builder && (q.ax === 'h' ? builder.y : builder.x) > L ? 1 : -1);
        let spot = null;
        for (const s of [side, -side]) {
            const v = L + s * (BODY_R + 0.005);
            const x = q.ax === 'h' ? o.x : v, y = q.ax === 'h' ? v : o.y;
            if (pushFits(match, o, z, x, y)) { spot = [o, x, y]; break; }
        }
        if (!spot) return null;
        out.push(spot);
    }
    return out;
}
// ¿Cabe el jugador o (pies a z) en (x, y)? Sin otra pared en el camino ni pegada, y en tierra
// firme (o encima de una construcción)
function pushFits(match, o, z, x, y) {
    if (x < 0.2 || y < 0.2 || x > 99.8 || y > 99.8) return false;
    const fake = { z };
    if (moveBlocked(match, fake, o.x, o.y, x, y) || (World.mapMatch && moveBlocked(World.mapMatch, fake, o.x, o.y, x, y))) return false;
    if (z > World.heightAt(x, y) + 1) return true;
    return World.isWalkable(x, y) || !!(World.isIndoor && World.isIndoor(x, y));
}

// Daña una pieza; true si se rompe. Vale también para las de los edificios del mapa (static, en
// World.mapMatch): se quitan de la física, se ocultan en 3D (q._setVis, ver Towns3D) y vuelven a
// estar enteras en la siguiente partida (restoreMap).
// (by: quién la rompe, si es a tiros o a golpes: los dos se la disputan, ai/Control.js)
export function damage(match, q, amount, by = null) {
    if (!q || q.hp <= 0) return false;
    q.hp -= amount;
    q.hitAt = Date.now();
    if (q.hp > 0) return false;
    const I = ix(match);
    const i = match.builds.indexOf(q);
    if (i >= 0) match.builds.splice(i, 1);
    unregister(I, q);
    const gone = [q, ...settle(match)];
    if (q.static && lastMatch && lastMatch !== match) settle(lastMatch);
    noteBreak(q, gone);
    if (by) Control.broken(match, q, by, Date.now());
    if (q.static) for (const g of gone) {
        g.hp = 0;
        (match.broken || (match.broken = [])).push(g);
        if (g._setVis) g._setVis(g, false);
        if (g._props) for (const ob of g._props) World.damageObject(ob, Infinity);   // (lo que tenía encima)
    }
    return true;
}

// (para el sonido de romper: ver PlayView.updateAmbience)
function noteBreak(q, gone) {
    if (!World.breaks) return;
    const c = pieceCenter(q);
    World.breaks.push({ x: c.x, y: c.y, z: bottomOf(q), mat: q.mat, kind: 'build', n: gone.length, pieces: q.static ? gone : null, at: performance.now() });
}

// Los edificios del mapa vuelven a estar enteros (al empezar otra partida)
export function restoreMap() {
    const M = World.mapMatch;
    if (!M || !M.broken || !M.broken.length) return;
    const I = ix(M);
    for (const q of M.broken) {
        q.hp = q.max;
        if (!M.builds.includes(q)) { M.builds.push(q); register(I, q); }
        if (q._setVis) q._setVis(q, true);
    }
    M.broken = [];
}
export function damageMap(q, amount) {
    // Los edificios del mapa son uno para todas las partidas a la vez (torneo): una partida sin jugador
    // humano los rompe solo para ella (World._curMatch._ghost), sin tocar el mapa que se ve
    const m = World._curMatch;
    if (m && q && q.static && !m.hasHumanPlayer()) {
        const G = m._ghost || (m._ghost = new Map());
        if (!q.hp || G.get(q) <= 0) return false;
        const hp = (G.has(q) ? G.get(q) : q.hp) - amount;
        G.set(q, hp);
        return hp <= 0;
    }
    return World.mapMatch ? damage(World.mapMatch, q, amount) : false;
}

// ---------- Apoyo (como en Fortnite: nada flotando) ----------
// Una pieza se sostiene si toca el terreno, un edificio del mapa o una construcción vecina (en su
// casilla o en una de las 4 de al lado, como mucho un piso más arriba o más abajo). Al colocarla
// se exige (candidate) y, al romperse algo, lo que se queda sin apoyo se cae (settle).
// Puntos de su planta: el borde de una pared, las esquinas y el centro de las demás
function footprint(q) {
    if (q.kind === 'wall') {
        const pts = [];
        for (const k of [0.1, 0.5, 0.9]) {
            const u = (q.ax === 'h' ? q.ex : q.ey) * TILE + k * TILE, L = (q.ax === 'h' ? q.ey : q.ex) * TILE;
            pts.push(q.ax === 'h' ? [u, L] : [L, u]);
        }
        return pts;
    }
    const x0 = q.gx * TILE, y0 = q.gy * TILE, e = 0.05 * TILE;
    return [[x0 + TILE / 2, y0 + TILE / 2], [x0 + e, y0 + e], [x0 + TILE - e, y0 + e], [x0 + e, y0 + TILE - e], [x0 + TILE - e, y0 + TILE - e]];
}
// ¿Toca el terreno? (su base a ras de suelo o por debajo en algún punto de su planta)
function touchesGround(q) {
    if (reshaped(q)) return shapeOnGround(q);
    let r = q.id != null ? onGround.get(q) : undefined;   // (colocada no se mueve: se mira una vez)
    if (r !== undefined && r.b === bottomOf(q)) return r.v;
    const b = bottomOf(q);
    let v = false;
    for (const [x, y] of footprint(q)) if (b <= World.heightAt(x, y) + 0.4) { v = true; break; }
    if (q.id != null) onGround.set(q, { b, v });
    return v;
}
const onGround = new WeakMap();
const SIDES = [[-1, 0], [0, -1], [0, 0], [0, 1], [1, 0]];
// Piezas vecinas de q en el índice I (las que la sostienen o a las que sostiene): fn(vecina) para cada una (puede repetirse); si devuelve true, se para y devuelve true
function eachNeighbour(I, q, fn) {
    const b = bottomOf(q);
    for (const s of SIDES) for (const n of piecesIn(I, q.gx + s[0], q.gy + s[1])) {
        if (n !== q && Math.abs(bottomOf(n) - b) <= LEVEL_H + 0.1 && fn(n)) return true;
    }
    return false;
}
const touchesPieces = (I, q) => eachNeighbour(I, q, (n) => holds(q, n));

// Piezas editadas: se sostienen solo por lo que les queda. Una pared a la que se le quita la parte de
// arriba ya no aguanta el suelo de encima; una rampa girada deja de tocar lo que tocaba. También las del
// jugador (q.tight: al ponerlas ya se le exige contacto, ver connected): así, al romper o editar la que
// une dos trozos, no queda ninguno flotando por estar cerca. Entre las de los bots basta ser vecinas.
const reshaped = (q) => !q.static && !!(q.edit || q.rp || q.turned);
const holds = (a, c) => !(reshaped(a) || reshaped(c) || ((a.tight || c.tight) && !a.static && !c.static)) || touching(a, c);
const ALONG = [0.08, 0.25, 0.5, 0.75, 0.92], TOUCH = 0.35;   // muestras a lo largo de un canto; holgura (m)
// Trozos macizos [z0, z1] de una pared (m) en el punto u de su largo (0..1)
function wallSpans(q, u) {
    const b = bottomOf(q);
    if (!q.edit) return [[b, b + LEVEL_H]];
    const N = 12, out = [];
    for (let i = 0; i < N; i++) {
        if (!solidAt(q, u, (i + 0.5) / N)) continue;
        const z0 = b + i * LEVEL_H / N, z1 = z0 + LEVEL_H / N, last = out[out.length - 1];
        if (last && Math.abs(last[1] - z0) < 1e-6) last[1] = z1; else out.push([z0, z1]);
    }
    return out;
}
// Altura (m) de un suelo, rampa o cono en el borde d de su casilla, a k (0..1) de su largo; null si ahí no hay
function edgeZ(q, d, k) {
    const e = 0.03, u = d === 1 ? 1 - e : d === 3 ? e : k, v = d === 2 ? 1 - e : d === 0 ? e : k;
    if (q.kind === 'floor') return solidAt(q, u, v) ? bottomOf(q) : null;
    const h = surfaceHeight(q, u, v);
    return h === null ? null : bottomOf(q) + h;
}
const near = (a, b) => a !== null && b !== null && Math.abs(a - b) <= TOUCH;
// ¿Se tocan de verdad dos piezas, con la forma que tienen ahora?
function touching(a, c) {
    if (a.kind !== 'wall' && c.kind === 'wall') return touching(c, a);
    if (c.kind === 'wall') {
        const meetZ = (A, C) => A.some(s => C.some(t => s[0] <= t[1] + 0.05 && t[0] <= s[1] + 0.05));
        if (a.ax === c.ax && a.ex === c.ex && a.ey === c.ey) return [0.02, ...ALONG, 0.98].some(u => meetZ(wallSpans(a, u), wallSpans(c, u)));   // una encima de otra
        const ends = (q) => [[q.ex, q.ey, 0.03], q.ax === 'h' ? [q.ex + 1, q.ey, 0.97] : [q.ex, q.ey + 1, 0.97]];
        const shared = (A, C) => A.some(s => C.some(t => Math.min(s[1], t[1]) - Math.max(s[0], t[0]) > 0.3));   // un canto en común
        return ends(a).some(e => ends(c).some(m => m[0] === e[0] && m[1] === e[1] && shared(wallSpans(a, e[2]), wallSpans(c, m[2]))));
    }
    if (a.kind === 'wall') {
        for (let d = 0; d < 4; d++) {
            const [ax, ex, ey] = wallEdge(c.gx, c.gy, d);
            if (ax !== a.ax || ex !== a.ex || ey !== a.ey) continue;
            return ALONG.some(k => { const z = edgeZ(c, d, k); return z !== null && wallSpans(a, k).some(s => z >= s[0] - TOUCH && z <= s[1] + TOUCH); });
        }
        return false;
    }
    for (let d = 0; d < 4; d++) {
        const same = a.gx === c.gx && a.gy === c.gy;
        if (!same && (a.gx + DIRS[d][0] !== c.gx || a.gy + DIRS[d][1] !== c.gy)) continue;
        const o = same ? d : (d + 2) % 4;
        if (ALONG.some(k => near(edgeZ(a, d, k), edgeZ(c, o, k)))) return true;
    }
    return false;
}
// ¿Lo que queda de una pieza editada llega al terreno?
function shapeOnGround(q) {
    const b = bottomOf(q);
    if (q.kind === 'wall') return ALONG.some(k => {
        const h = q.ax === 'h', g = World.heightAt((q.ex + (h ? k : 0)) * TILE, (q.ey + (h ? 0 : k)) * TILE);
        return wallSpans(q, k).some(s => s[0] <= g + 0.4);
    });
    return ALONG.some(u => ALONG.some(v => {
        const h = q.kind === 'floor' ? (solidAt(q, u, v) ? 0 : null) : surfaceHeight(q, u, v);
        return h !== null && b + h <= World.heightAt((q.gx + u) * TILE, (q.gy + v) * TILE) + 0.4;
    }));
}
// ¿Se puede sostener la pieza q (aún sin colocar) en la partida?
export function supported(match, q) {
    if (q.static || touchesGround(q)) return true;
    if (match && match.builds && match.builds.length && touchesPieces(ix(match), q)) return true;
    return !!(World.mapMatch && World.mapMatch.builds && World.mapMatch.builds.length && touchesPieces(ix(World.mapMatch), q));
}

// El jugador, además, necesita contacto de verdad: supported da por buena cualquier pieza de la
// casilla de al lado aunque no se toquen (una pared a 4 m de todo). Dos piezas se tocan si coinciden
// en un borde de casilla y sus alturas en él se juntan; dos paredes, si van una encima de otra o
// comparten un canto al mismo nivel. Las piezas de los edificios del mapa valen como en supported.
const edgeSpan = (q, d) => {
    const b = bottomOf(q);
    if (q.kind !== 'ramp') return [b, b];
    return d === q.dir ? [b + LEVEL_H, b + LEVEL_H] : d === (q.dir + 2) % 4 ? [b, b] : [b, b + LEVEL_H];
};
const meet = (a, b) => a[0] <= b[1] + 0.3 && b[0] <= a[1] + 0.3;
function inContact(a, c) {
    if (a.kind !== 'wall' && c.kind === 'wall') return inContact(c, a);
    if (c.kind === 'wall') {
        const db = Math.abs(bottomOf(a) - bottomOf(c));
        if (a.ax === c.ax && a.ex === c.ex && a.ey === c.ey) return db <= LEVEL_H + 0.1;
        const ends = (q) => [[q.ex, q.ey], q.ax === 'h' ? [q.ex + 1, q.ey] : [q.ex, q.ey + 1]];
        return db < LEVEL_H - 0.5 && ends(a).some(e => ends(c).some(m => m[0] === e[0] && m[1] === e[1]));
    }
    if (a.kind === 'wall') {
        const b = bottomOf(a), w = [b, b + LEVEL_H];
        for (let d = 0; d < 4; d++) {
            const [ax, ex, ey] = wallEdge(c.gx, c.gy, d);
            if (ax === a.ax && ex === a.ex && ey === a.ey) return meet(w, edgeSpan(c, d));
        }
        return false;
    }
    for (let d = 0; d < 4; d++) {
        if (a.gx === c.gx && a.gy === c.gy) { if (meet(edgeSpan(a, d), edgeSpan(c, d))) return true; }
        else if (a.gx + DIRS[d][0] === c.gx && a.gy + DIRS[d][1] === c.gy) return meet(edgeSpan(a, d), edgeSpan(c, (d + 2) % 4));
    }
    return false;
}
function connected(match, q) {
    if (touchesGround(q)) return true;
    if (match && match.builds && match.builds.length && eachNeighbour(ix(match), q, (n) => inContact(q, n))) return true;
    return !!(World.mapMatch && World.mapMatch.builds && World.mapMatch.builds.length && touchesPieces(ix(World.mapMatch), q));
}

// Lo que no está apoyado (directa o indirectamente) en el suelo se derrumba. Devuelve lo caído.
function settle(match) {
    const I = ix(match);
    const list = match.builds;
    // Apoyadas en el terreno: su base está a ras de suelo (o por debajo); las de los edificios del
    // mapa, la planta baja (está sobre los cimientos)
    // Y las de la partida pegadas a un edificio del mapa (sus paredes y suelos sostienen igual que
    // una construcción: así se puede construir desde una planta alta)
    const M = !list.length || list[0].static || !World.mapMatch || !World.mapMatch.builds.length ? null : ix(World.mapMatch);
    const grounded = (q) => q.static ? q.lvl <= 0 : touchesGround(q) || (!!M && touchesPieces(M, q));
    const ok = new Set(list.filter(grounded));
    const stack = [...ok];
    let from = null;
    const reach = (n) => { if (!ok.has(n) && holds(from, n)) { ok.add(n); stack.push(n); } return false; };
    while (stack.length && ok.size < list.length) eachNeighbour(I, from = stack.pop(), reach);
    const fallen = [];
    if (ok.size === list.length) return fallen;
    for (let i = list.length - 1; i >= 0; i--) {
        if (ok.has(list[i])) continue;
        unregister(I, list[i]);
        fallen.push(list[i]);
        list.splice(i, 1);
    }
    return fallen;
}

// Comprueba si un jugador intersecta el volumen físico de una construcción
export function playerIntersectsPiece(q, p) {
    if (!p || !p.alive || p.isKnocked || p.inBus || p.isFlying || p.pendingDeath) return false;
    const pz = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
    const pFeet = pz, pHead = pz + 1.85;
    const rad = 0.045; // radio del jugador en unidades de mapa (~0.36m)
    const b = bottomOf(q);

    if (q.kind === 'wall') {
        const bTop = b + (q.h || LEVEL_H);
        if (pHead <= b + 0.05 || pFeet >= bTop - 0.05) return false;
        const horiz = q.ax === 'h';
        const L = (horiz ? q.ey : q.ex) * TILE;
        const s0 = (horiz ? q.ex : q.ey) * TILE;
        const dist = Math.abs((horiz ? p.y : p.x) - L);
        const along = (horiz ? p.x : p.y) - s0;
        if (dist >= rad + 0.02 || along < -rad || along > TILE + rad) return false;
        if (q.edit) {
            const u = Math.max(0, Math.min(1, along / TILE));
            const v = Math.max(0, Math.min(1, (pz + 0.9 - b) / LEVEL_H));
            if (!solidAt(q, u, v)) return false; // pasa por el hueco abierto
        }
        return true;
    }

    const gx0 = q.gx * TILE, gx1 = (q.gx + 1) * TILE;
    const gy0 = q.gy * TILE, gy1 = (q.gy + 1) * TILE;
    if (p.x < gx0 - rad || p.x > gx1 + rad || p.y < gy0 - rad || p.y > gy1 + rad) return false;

    const u = Math.max(0, Math.min(1, (p.x - gx0) / TILE));
    const v = Math.max(0, Math.min(1, (p.y - gy0) / TILE));

    if (q.kind === 'floor') {
        if (q.edit && !solidAt(q, u, v)) return false;
        const floorZ = b + 0.15;
        return (pFeet < floorZ && pHead > floorZ - 0.25);            // (de pie encima no cuenta)
    }

    if (q.kind === 'ramp' || q.kind === 'cone') {
        const sh = surfaceHeight(q, u, v);
        if (sh === null) return false;
        const surfZ = b + sh;
        return (pFeet < surfZ - 0.05 && pHead > surfZ - 0.25);
    }

    return false;
}

// Al acabar la partida (Match.endMatch): todas sus construcciones (las de los jugadores y los
// bots; no las del mapa) y el botín del suelo se borran al minuto
export function clearLater(match, ms = CLEAR_AFTER_MS) {
    if (!match || match === World.mapMatch || match._buildsClearAt) return;
    match._buildsClearAt = Date.now() + ms;
    setTimeout(() => {
        if (match.builds && match.builds.length) match.builds = match.builds.filter(q => q.static);
        if (match.floorLoot) match.floorLoot = [];
    }, ms);
}

// Las piezas se "terminan de construir" poco a poco (su vida sube hasta el máximo)
let lastMatch = null;   // la partida en curso (para tirar lo que colgaba de un edificio roto)
export function update(match, dtSec, now) {
    lastMatch = match;
    const list = match.builds;
    if (!list || !list.length) return;
    const alive = match.alivePlayers;
    for (const q of list) {
        // Vida y finalización
        if (!q.done) {
            const def = BUILD_MATS[q.mat];
            if (def) {
                q.hp = Math.min(q.max, q.hp + (q.max - def.start) * dtSec * 1000 / def.time);
                if (now - q.t0 >= def.time) q.done = true;
            }
        }
        // Phasing: si está atravesada, comprobar si los jugadores ya han salido de su volumen
        if (q.phased) {
            let stillPhased = false;
            if (alive) {
                for (const pl of alive) {
                    if (pl.inBus || pl.isFlying || !pl.alive || pl.pendingDeath) continue;
                    if (playerIntersectsPiece(q, pl)) {
                        stillPhased = true;
                        break;
                    }
                }
            }
            q.phased = stillPhased;
        }
    }
}

// ---------- Consultas físicas ----------
// Altura de la superficie construida más alta bajo (x, y) a la que se puede subir desde zRef
export function surfaceAt(match, x, y, zRef) {
    if (!match.builds || !match.builds.length) return -Infinity;
    const I = ix(match);
    const gx = tileOf(x), gy = tileOf(y);
    const u = x / TILE - gx, v = y / TILE - gy;
    const ghost = match === World.mapMatch ? World._curMatch?._ghost : null;   // (losas rotas solo en esa partida)
    let best = -Infinity;
    for (const q of piecesIn(I, gx, gy)) {
        if (q.phased || q.kind === 'wall' || q.gx !== gx || q.gy !== gy || (ghost && ghost.get(q) <= 0)) continue;
        const b = bottomOf(q);
        let z;
        if (q.kind === 'floor') { if (q.edit && !solidAt(q, u, v)) continue; z = b + 0.2; }
        else { const h = surfaceHeight(q, u, v); if (h === null) continue; z = b + h; }
        if (z <= zRef + 1.3 && z > best) best = z;
    }
    return best;
}

// Entrada/salida (t) de un segmento 2D en el cuadrado de una casilla
function tileSpan(gx, gy, ax, ay, bx, by) {
    let t0 = 0, t1 = 1;
    for (let k = 0; k < 2; k++) {
        const a = k ? ay : ax, d = k ? by - ay : bx - ax, lo = (k ? gy : gx) * TILE, hi = lo + TILE;
        if (Math.abs(d) < 1e-9) { if (a < lo || a > hi) return null; continue; }
        let ta = (lo - a) / d, tb = (hi - a) / d;
        if (ta > tb) { const s = ta; ta = tb; tb = s; }
        t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
        if (t0 > t1) return null;
    }
    return [t0, t1];
}

// ---------- Edición: plantilla de casillas ----------
// Casillas: pared 3×3 (columna a lo largo de la pared, en el sentido de +x o +y; fila desde
// abajo); suelo, rampa y cono 2×2 (columna = x, fila = y). Bit de la casilla = fila·n + columna.
//  · Pared: q.edit = casillas quitadas, pero solo valen las ediciones de WALL_EDITS (ventana,
//    puerta, media pared, arco, triángulo…); triángulo, arco y medio arco tienen forma propia.
//  · Suelo: q.edit = casillas quitadas (cualquiera menos todas); dos en diagonal → puente, una
//    sola → esquina redondeada.
//  · Cono: q.edit = esquinas marcadas, que suben hasta CONE_UP (1 → cuarto de pirámide,
//    2 de un lado → pirámide en rampa, 2 en diagonal → media pirámide invertida, 3 → cuarto de
//    pirámide invertida).
//  · Rampa: se edita arrastrando por las casillas en el sentido en que sube. q.rp = por casilla
//    null (quitada) o [dir, h0, h1] (dir = hacia dónde sube, -1 plano; alturas en pisos).
//    2 casillas seguidas → media rampa; 3 → rampa en L; 4 en recorrido → rampa en U; las 4 de
//    otra forma (en dos trazos o con un salto en diagonal) → rampa entera hacia donde se arrastra.
export const CONE_H = 2.0;      // altura del pico del cono
export const CONE_UP = LEVEL_H; // altura de las esquinas levantadas al editarlo (2 de un lado = rampa)
export const editGrid = (q) => !q || q.static ? 0 : q.kind === 'wall' ? 3 : 2;
export const isCut = (q, cell) => !!q.edit && cell >= 0 && ((q.edit >> cell) & 1) === 1;
const clampI = (v, n) => Math.max(0, Math.min(n - 1, Math.floor(v)));

// Casilla de la pieza en el punto (x, y en unidades de mapa; z en metros)
export function cellAt(q, x, y, z) {
    const n = editGrid(q);
    if (!n) return -1;
    if (q.kind === 'wall') {
        const horiz = q.ax === 'h';
        const along = (horiz ? x : y) - (horiz ? q.ex : q.ey) * TILE;
        return clampI((z - bottomOf(q)) / LEVEL_H * 3, 3) * 3 + clampI(along / TILE * 3, 3);
    }
    return clampI((y / TILE - q.gy) * 2, 2) * 2 + clampI((x / TILE - q.gx) * 2, 2);
}

// Casilla de la rejilla de edición que corta el segmento A→B (o -1). La de la pared está en la
// pared; la de suelos, conos y rampas, plana en la base de la pieza. Si la mira se sale un poco
// de la pieza (hasta EDIT_MARGIN), cuenta la casilla del borde más cercana: no hace falta apuntar
// justo dentro para marcar las casillas de las esquinas.
export const GRID_LIFT = 0.15;
const EDIT_MARGIN = 0.15;   // unidades de mapa (1,2 m)
export function editCellOnRay(q, ax, ay, az, bx, by, bz) {
    if (q.kind === 'wall') {
        const horiz = q.ax === 'h';
        const L = (horiz ? q.ey : q.ex) * TILE;
        const a = horiz ? ay : ax, c = horiz ? by : bx;
        if (a === c) return -1;
        const t = (L - a) / (c - a);
        if (t < 0 || t > 1) return -1;
        const x = ax + (bx - ax) * t, y = ay + (by - ay) * t, z = az + (bz - az) * t;
        const along = (horiz ? x : y) - (horiz ? q.ex : q.ey) * TILE, b = bottomOf(q);
        if (along < -EDIT_MARGIN || along > TILE + EDIT_MARGIN) return -1;
        if (z < b - EDIT_MARGIN * 8 || z > b + LEVEL_H + EDIT_MARGIN * 8) return -1;
        return cellAt(q, x, y, z);
    }
    const Z = bottomOf(q) + GRID_LIFT;
    if (Math.abs(bz - az) < 1e-9) return -1;
    const t = (Z - az) / (bz - az);
    if (t < 0 || t > 1) return -1;
    const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
    const u = x / TILE - q.gx, v = y / TILE - q.gy, m = EDIT_MARGIN / TILE;
    if (u < -m || u > 1 + m || v < -m || v > 1 + m) return -1;
    return cellAt(q, x, y, Z);
}

// Formas especiales: polígonos en (u, v) de 0 a 1 (pared: u a lo largo, v altura; suelo: u = x, v = y)
function arc(cx, cy, rx, ry, a0, a1, n = 10) {
    const out = [];
    for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); }
    return out;
}
const mirrorU = (poly) => poly.map(([u, v]) => [1 - u, v]).reverse();
const LEG = 0.13, SPRING = 0.3, ARCH_TOP = 2 / 3;
const HALF_ARCH = [[0, 0], [LEG, 0], [LEG, SPRING], ...arc(LEG + 0.4, SPRING, 0.4, ARCH_TOP - SPRING, Math.PI, Math.PI / 2), [1, ARCH_TOP], [1, 1], [0, 1]];
const WALL_SHAPES = {
    416: [[0, 0], [1, 0], [0, 1]],      // triángulos: quitada la esquina de arriba a la derecha…
    200: [[0, 0], [1, 0], [1, 1]],      // …de arriba a la izquierda
    38: [[0, 0], [1, 1], [0, 1]],       // …de abajo a la derecha
    11: [[1, 0], [1, 1], [0, 1]],       // …de abajo a la izquierda
    23: [[0, 0], [LEG, 0], [LEG, SPRING], ...arc(0.5, SPRING, 0.5 - LEG, ARCH_TOP - SPRING, Math.PI, 0), [1 - LEG, 0], [1, 0], [1, 1], [0, 1]], // arco
    54: HALF_ARCH,                      // medio arco con la pata a la izquierda
    27: mirrorU(HALF_ARCH),             // … y a la derecha
};
const quarter = (c, r) => [[c, r], ...arc(c, r, c ? -0.5 : 0.5, r ? -0.5 : 0.5, 0, Math.PI / 2)];
const FLOOR_SHAPES = {
    6: [[0, 0], [0.4, 0], [1, 0.6], [1, 1], [0.6, 1], [0, 0.4]],   // puente (quedan 0 y 3)
    9: [[1, 0], [1, 0.4], [0.4, 1], [0, 1], [0, 0.6], [0.6, 0]],   // puente (quedan 1 y 2)
    14: quarter(0, 0), 13: quarter(1, 0), 11: quarter(0, 1), 7: quarter(1, 1), // esquinas
};
export const wallShape = (mask) => WALL_SHAPES[mask] || null;
export const floorShape = (mask) => FLOOR_SHAPES[mask] || null;

function inPoly(poly, x, y) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [xi, yi] = poly[i], [xj, yj] = poly[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}
// ¿Hay pared / suelo en (u, v)?
function solidAt(q, u, v) {
    if (q.poly) return inPoly(q.poly, u, v);   // (piñón de una casa: la pared llega hasta el tejado)
    if (!q.edit) return true;
    const n = q.kind === 'wall' ? 3 : 2;
    const poly = q.kind === 'wall' ? WALL_SHAPES[q.edit] : FLOOR_SHAPES[q.edit];
    if (poly) return inPoly(poly, u, v);
    return !isCut(q, clampI(v * n, n) * n + clampI(u * n, n));
}
// Pared: las únicas ediciones que valen (máscara de casillas quitadas; bit fila·3 + columna,
// fila 0 = abajo, columna 0 = izquierda)
const WALL_EDITS = new Set([
    16, 8, 32,              // ventana (centro, desplazada a izquierda o derecha)
    18, 9, 36,              // puerta (centro, izquierda, derecha)
    448,                    // media pared
    40,                     // doble ventana
    466, 457, 484,          // media pared con puerta (centro, izquierda, derecha)
    504,                    // pared baja
    508, 505,               // pared baja pequeña (izquierda, derecha)
    44, 41,                 // puerta + ventana (y al revés)
    438, 219,               // pared lateral (izquierda, derecha)
    502, 475,               // pared lateral pequeña (izquierda, derecha)
    416, 200, 38, 11,       // triángulo (en sus 4 giros)
    23,                     // arco
    54, 27,                 // medio arco (pata a la izquierda, a la derecha)
]);

// Altura (m sobre su base) de la superficie de una rampa o cono en (u, v) de su casilla; null si ahí no hay
export function surfaceHeight(q, u, v) {
    u = Math.max(0, Math.min(1, u)); v = Math.max(0, Math.min(1, v));
    if (q.kind === 'cone') {
        const m = q.edit || 0;
        if (!m) return CONE_H * Math.max(0, 1 - 2 * Math.max(Math.abs(u - 0.5), Math.abs(v - 0.5)));
        const h = (i) => ((m >> i) & 1) ? CONE_UP : 0;
        const A = h(0), B = h(1), C = h(2), D = h(3);
        return coneSplitBC(m)
            ? (u + v <= 1 ? A + (B - A) * u + (C - A) * v : D + (C - D) * (1 - u) + (B - D) * (1 - v))
            : (u >= v ? A + (B - A) * u + (D - B) * v : A + (D - C) * u + (C - A) * v);
    }
    if (q.tj) {
        // Tejado de una casa (Towns3D): sube a 45° desde cada lado de q.tj y manda el más bajo (dos lados
        // enfrentados, la cumbrera; dos seguidos, la esquina de un tejado a cuatro aguas)
        let t = 1;
        for (const d of q.tj) t = Math.min(t, d === 0 ? 1 - v : d === 1 ? u : d === 2 ? v : 1 - u);
        return q.arc ? q.arc[0] + (q.arc[1] - q.arc[0]) * t : t * LEVEL_H;   // (arc: cubierta curva, de una altura a otra)
    }
    if (q.shape === 'u') {
        // Escalera en U de los edificios del mapa (Towns3D): en una casilla, tramo A (lado s < 0,5) de la
        // boca al descansillo del fondo (t > 0,75, media planta) y tramo B (s > 0,5) de vuelta a la boca
        const t = q.dir === 0 ? 1 - v : q.dir === 1 ? u : q.dir === 2 ? v : 1 - u;
        const s = q.dir === 0 ? u : q.dir === 1 ? v : q.dir === 2 ? 1 - u : 1 - v;
        const H2 = LEVEL_H / 2;
        return t >= 0.75 ? H2 : s < 0.5 ? t / 0.75 * H2 : H2 + (1 - t / 0.75) * H2;
    }
    if (!q.rp) return (q.dir === 0 ? 1 - v : q.dir === 1 ? u : q.dir === 2 ? v : 1 - u) * LEVEL_H;
    const c = Math.min(1, Math.floor(u * 2)), r = Math.min(1, Math.floor(v * 2));
    const e = q.rp[r * 2 + c];
    return e ? rampCellH(e, u * 2 - c, v * 2 - r) * LEVEL_H : null;
}
// El cono editado son dos triángulos. Esquinas A = 0 (casilla 0), B = 1, C = 2, D = 3; diagonales
// AD y BC. Con 1 o 3 marcadas se parte por la diagonal de la esquina distinta (1 → arista que
// baja desde la esquina levantada; 3 → valle hacia la esquina baja); con 2 en diagonal, por la
// diagonal baja (valle). true = diagonal BC.
export function coneSplitBC(m) {
    const k = (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1) + ((m >> 3) & 1);
    if (k === 1 || k === 3) { const odd = k === 1 ? m : ~m & 15; return odd === 2 || odd === 4; }
    if (m === 9) return true;      // A y D levantadas: valle por BC
    if (m === 6) return false;     // B y C levantadas: valle por AD
    return true;                   // un lado entero: es un plano
}

// Altura (en pisos) de un trozo de rampa editada en (cu, cv) de su casilla
export function rampCellH([d, h0, h1], cu, cv) {
    if (d < 0) return h0;
    return h0 + (h1 - h0) * (d === 0 ? 1 - cv : d === 1 ? cu : d === 2 ? cv : 1 - cu);
}

// Dirección del paso de la casilla a a la b (vecinas) o -1
function stepDir(a, b) {
    const dc = (b % 2) - (a % 2), dr = (b >> 1) - (a >> 1);
    if (Math.abs(dc) + Math.abs(dr) !== 1) return -1;
    return dc === 1 ? 1 : dc === -1 ? 3 : dr === 1 ? 2 : 0;
}
const dirOfVec = (dc, dr) => Math.abs(dc) > Math.abs(dr) ? (dc > 0 ? 1 : 3) : (dr > 0 ? 2 : 0);

function rampEdit(q, strokes) {
    const all = strokes.flat();
    if (!all.length) return '';
    const isPath = all.length >= 2 && (strokes.length === 1 || all.length === 2) && all.every((c, i) => i === 0 || stepDir(all[i - 1], c) >= 0);
    if (isPath) {
        // Las casillas rectas suben; las de las esquinas del recorrido son rellanos planos
        const io = all.map((c, i) => [i ? stepDir(all[i - 1], c) : -1, i < all.length - 1 ? stepDir(c, all[i + 1]) : -1]);
        const straight = io.map(([a, b]) => a < 0 || b < 0 || a === b);
        const m = straight.filter(Boolean).length;
        const rp = [null, null, null, null];
        let h = 0;
        all.forEach((c, i) => {
            if (straight[i]) { rp[c] = [io[i][1] >= 0 ? io[i][1] : io[i][0], h, h + 1 / m]; h += 1 / m; }
            else rp[c] = [-1, h, h];
        });
        const a = all[0], b = all[all.length - 1];
        const dc = (b % 2) - (a % 2), dr = (b >> 1) - (a >> 1);
        q.dir = Math.abs(dc) === Math.abs(dr) ? io[all.length - 1][0] : dirOfVec(dc, dr);
        q.rp = rp;
    } else if (all.length === 4) {
        // Rampa entera: hacia donde se arrastra (suma de cada trazo; si empata, de las 2 primeras a las 2 últimas)
        let dc = 0, dr = 0;
        for (const s of strokes) { const a = s[0], b = s[s.length - 1]; dc += (b % 2) - (a % 2); dr += (b >> 1) - (a >> 1); }
        if (Math.abs(dc) === Math.abs(dr)) {
            dc = (all[2] % 2 + all[3] % 2) - (all[0] % 2 + all[1] % 2);
            dr = ((all[2] >> 1) + (all[3] >> 1)) - ((all[0] >> 1) + (all[1] >> 1));
        }
        if (Math.abs(dc) === Math.abs(dr)) return 'Arrastra en el sentido en que quieres que suba';
        q.dir = dirOfVec(dc, dr);
        q.rp = undefined;
    } else return 'Arrastra por las casillas en el sentido en que quieres que suba';
    q.editAt = Date.now();
    return '';
}

// Aplica la edición: sel = máscara marcada (pared, suelo, cono); strokes = trazos de casillas
// en orden (rampa). Devuelve '' si vale o el motivo si no.
export function applyEdit(match, q, sel, strokes) {
    const n = editGrid(q);
    if (!n) return 'Esta pieza no se puede editar';
    if (q.kind === 'ramp') return rampEdit(q, strokes || []);
    sel = sel || 0;
    if (sel === (1 << (n * n)) - 1) return q.kind === 'cone' ? 'No puedes levantar todas las esquinas' : 'No puedes quitar todas las casillas';
    if (q.kind === 'wall' && sel && !WALL_EDITS.has(sel)) return 'Esa edición no existe';
    if (sel) q.edit = sel; else q.edit = undefined;
    q.editAt = Date.now();
    return '';
}
// Deshacer la edición: la pieza vuelve a estar entera (y se reconstruye, ver rebuild)
export function resetEdit(q) {
    const had = !!(q.edit || q.rp);
    q.edit = q.rp = undefined;
    q.editAt = Date.now();
    if (had) rebuild(q, q.editAt);
}

// Editar una pieza la vuelve a construir: la vida baja a la de recién colocada (o se queda en la
// que tenga, si es menos) y sube otra vez en el tiempo de su material; también se ve construirse.
export function rebuild(q, now = Date.now()) {
    if (q.static || !BUILD_MATS[q.mat]) return;
    q.hp = Math.min(q.hp, BUILD_MATS[q.mat].start);
    q.t0 = now;
    q.done = false;
}
// Edición de verdad (applyEdit a secas también sirve para probar ediciones, como hacen los bots):
// si la forma cambia, la pieza se reconstruye
const shapeOf = (q) => JSON.stringify([q.edit || 0, q.rp || null, q.dir]);
export function commitEdit(match, q, sel, strokes, now = Date.now()) {
    const before = shapeOf(q), dir = q.dir;
    const why = applyEdit(match, q, sel, strokes);
    if (why || shapeOf(q) === before) return why;
    if (q.dir !== dir) q.turned = true;
    rebuild(q, now);
    // Lo que con la forma nueva se queda sin apoyo (ella misma o lo que sostenía) se cae, como al romperse
    const gone = settle(match);
    if (gone.length) noteBreak(gone.includes(q) ? q : gone[0], gone);
    return why;
}

// ¿Dónde corta el segmento A→B (con alturas az, bz en metros) a la pieza q? (t en 0..1 o null)
// Lo quitado en la edición deja pasar (salvo raw: la pieza entera, para apuntar al editarla).
function hitPiece(q, ax, ay, az, bx, by, bz, raw = false) {
    const t = hitShape(q, ax, ay, az, bx, by, bz, raw);
    if (t === null || raw || (!q.edit && !q.poly) || (q.kind !== 'wall' && q.kind !== 'floor')) return t;
    const x = ax + (bx - ax) * t, y = ay + (by - ay) * t;
    if (q.kind === 'wall') {
        const horiz = q.ax === 'h';
        const along = (horiz ? x : y) - (horiz ? q.ex : q.ey) * TILE;
        return solidAt(q, along / TILE, (az + (bz - az) * t - bottomOf(q)) / LEVEL_H) ? t : null;
    }
    return solidAt(q, x / TILE - q.gx, y / TILE - q.gy) ? t : null;
}
function hitShape(q, ax, ay, az, bx, by, bz, raw) {
    if (q.static) { const G = World._curMatch?._ghost; if (G && G.get(q) <= 0) return null; }   // (rota solo en esa partida)
    const b = bottomOf(q);
    const zAt = (t) => az + (bz - az) * t;
    if (q.kind === 'wall') {
        const horiz = q.ax === 'h';
        const L = (horiz ? q.ey : q.ex) * TILE;
        const a = horiz ? ay : ax, c = horiz ? by : bx;
        if (a === c || (a - L) * (c - L) > 0) return null;
        const t = (L - a) / (c - a);
        const along = horiz ? ax + (bx - ax) * t : ay + (by - ay) * t;
        const s0 = (horiz ? q.ex : q.ey) * TILE;
        if (along < s0 || along > s0 + TILE) return null;
        const z = zAt(t);
        if (z < b || z > b + (q.h || LEVEL_H)) return null;
        // Hueco de puerta o ventana (paredes de los edificios del mapa): se pasa por él
        const o = q.hole;
        if (o && (!q.shut || World._allDoorsOpen) && Math.abs(along - s0 - TILE / 2) < o.w / 16 && z > b + o.z0 && z < b + o.z1) return null;   // (q.shut: puerta cerrada, Towns3D)
        return t;
    }
    const span = tileSpan(q.gx, q.gy, ax, ay, bx, by);
    if (!span) return null;
    const [t0, t1] = span;
    if (q.kind === 'floor') {
        const Z = b + 0.1;
        if (az === bz) return null;
        const t = (Z - az) / (bz - az);
        return t >= t0 && t <= t1 ? t : null;
    }
    if (raw) {
        // Para editar: la caja que ocupa la rampa o el cono
        const top = b + (q.kind === 'ramp' ? LEVEL_H : q.edit ? CONE_UP : CONE_H) + 0.2;
        let lo = t0, hi = t1;
        if (Math.abs(bz - az) < 1e-9) { if (az < b - 0.2 || az > top) return null; }
        else {
            let ta = (b - 0.2 - az) / (bz - az), tb = (top - az) / (bz - az);
            if (ta > tb) [ta, tb] = [tb, ta];
            lo = Math.max(lo, ta); hi = Math.min(hi, tb);
        }
        return lo <= hi ? lo : null;
    }
    // Rampa y cono: superficie por tramos planos; se busca dónde la cruza el segmento
    // (si el tramo pasa entero por encima o por debajo de la pieza, no la cruza)
    const z0 = zAt(t0), z1 = zAt(t1);
    if (Math.min(z0, z1) > b + Math.max(LEVEL_H, CONE_H, CONE_UP) + 0.01 || Math.max(z0, z1) < b - 0.01) return null;
    const N = 24;
    let prev = null, tp = t0;
    for (let i = 0; i <= N; i++) {
        const t = t0 + (t1 - t0) * i / N;
        const h = surfaceHeight(q, (ax + (bx - ax) * t) / TILE - q.gx, (ay + (by - ay) * t) / TILE - q.gy);
        const f = h === null ? null : zAt(t) - (b + h);
        if (f !== null && prev !== null && (f === 0 || (f > 0) !== (prev > 0))) return prev === f ? tp : tp + (t - tp) * (prev / (prev - f));
        prev = f; tp = t;
    }
    return null;
}

// Primera pieza que corta el segmento (opcional: skip(q) para ignorar algunas)
// (ghosts: también las que alguien está atravesando; se ven, así que paran las balas de los bots)
// (any: solo importa si hay alguna; vale la primera que salga)
export function segmentHit(match, ax, ay, az, bx, by, bz, now, skip = null, raw = false, ghosts = false, any = false) {
    if (!match.builds || !match.builds.length) return null;
    const I = ix(match);
    const zLo = Math.min(az, bz), zHi = Math.max(az, bz);
    let best = null, bestT = Infinity;   // (una pared sale en sus dos casillas: se mira dos veces y da igual)
    // Todas las casillas por las que pasa (antes se muestreaba y se ignoraba lo que quedaba en el
    // primer y el último 2 % del tramo: una pared pegada al rival o a ti no paraba la bala)
    const dx = bx - ax, dy = by - ay;
    let gx = tileOf(ax), gy = tileOf(ay);
    const n = Math.abs(tileOf(bx) - gx) + Math.abs(tileOf(by) - gy);
    const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1;
    const tdx = dx ? TILE / Math.abs(dx) : Infinity, tdy = dy ? TILE / Math.abs(dy) : Infinity;
    let tmx = dx ? (dx > 0 ? (gx + 1) * TILE - ax : ax - gx * TILE) / Math.abs(dx) : Infinity;
    let tmy = dy ? (dy > 0 ? (gy + 1) * TILE - ay : ay - gy * TILE) / Math.abs(dy) : Infinity;
    for (let i = 0; i <= n; i++) {
        if (i) {
            if ((tmx < tmy ? tmx : tmy) > bestT + 1e-6) break;   // (lo que queda está detrás de lo que ya ha tocado)
            if (tmx < tmy) { gx += sx; tmx += tdx; } else { gy += sy; tmy += tdy; }
        }
        const arr = I.tiles.get(tKey(gx, gy));
        if (!arr) continue;
        for (const q of arr) {
            // Descartes baratos (lo mismo que saldría de hitPiece): otra altura o no cruza la línea de la pared
            const b = q.base + q.lvl * LEVEL_H;
            if (zHi < b - 1 || zLo > b + (q.h || LEVEL_H) + 1) continue;
            if (q.kind === 'wall') {
                const L = (q.ax === 'h' ? q.ey : q.ex) * TILE;
                if (q.ax === 'h' ? (ay - L) * (by - L) > 0 : (ax - L) * (bx - L) > 0) continue;
            }
            if ((q.phased && !ghosts) || isOpen(q, now)) continue;
            if (skip && skip(q)) continue;
            const th = hitPiece(q, ax, ay, az, bx, by, bz, raw);
            if (th !== null && th >= 1e-6 && th <= 1 && th < bestT) { if (any) return { piece: q, t: th }; bestT = th; best = q; }
        }
    }
    return best ? { piece: best, t: bestT } : null;
}

// ---------- Apuntar con la mira (modo Jugar) ----------
// ray = rayo de la cámara por el centro de la pantalla en metros ({ o: [X, alto, Z], d }, X = x·8,
// Z = y·8). Punto al que apunta la mira, a partir del jugador y como mucho a AIM_REACH de él: lo
// primero que toca (construcción, edificio o terreno, justo antes de tocarlo) o, si no toca nada,
// el punto del rayo a ese alcance. { x, y, z (m), hit, dx, dy (hacia dónde mira, en planta) }
const AIM_REACH = 9;   // metros desde la cabeza del jugador
export function aimPoint(match, p, ray) {
    const S8 = 8, [ox, oy, oz] = ray.o, [dx, dy, dz] = ray.d;
    const pz = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
    // Empezar donde el rayo pasa junto al jugador (la cámara va por detrás)
    const t0 = Math.max(0, (p.x * S8 - ox) * dx + (pz + 1.7 - oy) * dy + (p.y * S8 - oz) * dz);
    const h = Math.hypot(dx, dz) || 1e-6;
    const at = (t) => ({ x: (ox + dx * t) / S8, y: (oz + dz * t) / S8, z: oy + dy * t });
    // Hasta donde se aleja AIM_REACH de la cabeza del jugador (o 13 m de rayo)
    let t1 = t0 + 13;
    for (let t = t0; t <= t0 + 13; t += 0.25) {
        const q = at(t);
        if (Math.hypot((q.x - p.x) * S8, (q.y - p.y) * S8, q.z - pz - 1.7) > AIM_REACH) { t1 = t; break; }
    }
    const A = at(t0), B = at(t1);
    let tHit = 1, hit = false, wall = false;   // wall: da en una pared (no marca a qué altura apoyar)
    const b1 = match && match.builds && match.builds.length ? segmentHit(match, A.x, A.y, A.z, B.x, B.y, B.z, Date.now()) : null;
    if (b1) { tHit = b1.t; hit = true; wall = b1.piece.kind === 'wall'; }
    const m1 = World.mapMatch ? segmentHit(World.mapMatch, A.x, A.y, A.z, B.x, B.y, B.z, 0) : null;
    if (m1 && m1.t < tHit) { tHit = m1.t; hit = true; wall = m1.piece.kind === 'wall'; }
    for (let k = 1; k <= 24; k++) {               // terreno
        const t = k / 24;
        if (t >= tHit) break;
        const q = { x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t, z: A.z + (B.z - A.z) * t };
        if (q.z < World.heightAt(q.x, q.y)) { tHit = t; hit = true; wall = false; break; }
    }
    // Un poco antes de lo que toca (del lado del jugador)
    const back = hit ? Math.min(tHit, 0.15 / ((t1 - t0) || 1)) : 0;
    const t = Math.max(0, tHit - back);
    return { x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t, z: A.z + (B.z - A.z) * t, hit, wall, dx: dx / h, dy: dz / h };
}

// Huecos para una pieza según la mira. Se mira por qué borde de la casilla del jugador sale la
// vista. Primero va lo más cercano que se pueda poner; mirando hacia abajo, siempre en su casilla;
// nunca en diagonal ni a través de una pared.
// Devuelve la lista de buildTargets de play/Human.js: { kind, gx, gy, lvl, dir, base }, el primero
// el bueno y luego alternativas.
//  · Pared: en el borde de su casilla que mira. Si ahí no se puede, o si ya está casi encima de él
//    (a menos de PASS_M, andando por el suelo, sin mirar hacia abajo), en el borde por el que la vista
//    sale de la casilla de delante. Con una rampa delante que sube hacia allí, en el borde de arriba
//    de la rampa.
//  · Suelo, tejado y rampa: al frente, en la casilla de delante, y si ya está puesta en la
//    siguiente (hasta FAR_REACH); hacia abajo o con una pared en medio, en la suya. El suelo y el
//    tejado, mirando muy arriba, de techo; el suelo de techo llega algo más lejos (ROOF_REACH).
//    La rampa sube hacia donde mira y encadena pisos.
const FAR_REACH = 5.3;   // m del jugador al borde de la segunda casilla de delante para construir en ella
const ROOF_REACH = 6.5;  // lo mismo para un suelo puesto de techo (mirando hacia arriba)
const PASS_M = 1.3;      // m a su borde: más cerca, la pared va en la casilla siguiente
const NEAR_SLOPE = -0.61, NEAR_MIN = -0.37;   // caída de la mira: hacia abajo siempre (31°) / solo si da en su casilla (20°)
const EDGE_PULL = 0.6;   // cuánto se acerca al centro de la casilla el punto desde el que se mira (0–1)
export function aimTargets(match, p, kind, ray, rampRot = 0) {
    const A = aimPoint(match, p, ray);
    const pz = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
    const base = gridBase(match, p.x, p.y, pz);
    const pgx = tileOf(p.x), pgy = tileOf(p.y);
    const look = Math.abs(A.dx) > Math.abs(A.dy) ? (A.dx > 0 ? 1 : 3) : (A.dy > 0 ? 2 : 0);
    const feet = feetLvl(pz, base), body = bodyLvl(pz, base);
    const lvlOn = (z) => Math.floor((z - base + 0.5) / LEVEL_H);        // piso donde apoya z
    const out = [];
    const add = (gx, gy, lvl, dir, b = base) => {
        if (!out.some(o => o.gx === gx && o.gy === gy && o.lvl === lvl && o.dir === dir)) out.push({ kind, gx, gy, lvl, dir, base: b });
    };
    // Si ahí no se sostiene (nada flotando), los pisos de debajo en el mismo sitio
    const down = (gx, gy, L, dir) => { for (let l = L - 1; l >= feet - 1; l--) add(gx, gy, l, dir); };
    // Borde de su casilla por el que sale la vista. Se mira desde un punto entre él y el centro: las
    // esquinas no saltan de un borde a otro por estar un poco a un lado, y gana el que tiene cerca.
    const u = (p.x / TILE - pgx - 0.5) * (1 - EDGE_PULL), v = (p.y / TILE - pgy - 0.5) * (1 - EDGE_PULL);
    const ex = Math.abs(A.dx) > 1e-6 ? (0.5 - Math.sign(A.dx) * u) / Math.abs(A.dx) : Infinity;
    const ey = Math.abs(A.dy) > 1e-6 ? (0.5 - Math.sign(A.dy) * v) / Math.abs(A.dy) : Infinity;
    const side = ex < ey ? (A.dx > 0 ? 1 : 3) : (A.dy > 0 ? 2 : 0);
    const nx = pgx + DIRS[side][0], ny = pgy + DIRS[side][1];
    // Altura a la que la mira cruza ese borde, y si antes de llegar a él da en algo
    const hor = Math.hypot(ray.d[0], ray.d[2]), slope = hor > 1e-6 ? ray.d[1] / hor : Math.sign(ray.d[1]) * 1e3;
    const pt = (side === 1 ? (pgx + 1) * TILE - p.x : side === 3 ? p.x - pgx * TILE : side === 2 ? (pgy + 1) * TILE - p.y : p.y - pgy * TILE) * 8;   // m al borde
    const cos = Math.max(0.35, Math.abs(side % 2 ? A.dx : A.dy));
    const zAt = (m) => ray.o[1] + slope * (Math.max(0, (p.x * 8 - ray.o[0]) * A.dx + (p.y * 8 - ray.o[2]) * A.dy) + m / cos);
    // Mirando hacia abajo: pegado al jugador
    const near = slope < NEAR_SLOPE || (slope < NEAR_MIN && zAt(pt) < pz + 0.4);
    const lateral = Math.abs(side % 2 ? A.dy : A.dx) / cos > 0.58;      // la vista va más de 30° de lado
    // ¿Llega a la segunda casilla de delante, a la altura z?
    const fx2 = nx + DIRS[side][0], fy2 = ny + DIRS[side][1];
    const second = (z, reach = FAR_REACH) => !near && !lateral && pt + TILE * 8 <= reach && !wallBetween(match, p.x, p.y, z, (fx2 + 0.5) * TILE, (fy2 + 0.5) * TILE);
    const inOwn = A.hit && tileOf(A.x) === pgx && tileOf(A.y) === pgy;
    const steepUp = ray.d[1] / (Math.hypot(...ray.d) || 1) > 0.6;
    const under = rampUnderFeet(match, p.x, p.y, pz);
    const wallAhead = (z) => wallBetween(match, p.x, p.y, z, (nx + 0.5) * TILE, (ny + 0.5) * TILE);
    const blocked = wallAhead(pz);

    if (kind === 'wall') {
        // Rampa delante (o bajo los pies) que sube hacia donde mira: la pared, en su borde de arriba
        if (!steepUp && side === look) {
            const rampAt = (gx, gy, top) => match && match.builds ? piecesIn(ix(match), gx, gy).find(q => q.kind === 'ramp' && q.gx === gx && q.gy === gy
                && q.dir === look && !q.static && q.lvl >= feet - 1 && q.lvl <= top) : null;
            let r = !blocked && !near && rampAt(nx, ny, under ? under.lvl + 1 : feet);
            if (r && has(match, 'wall', r.gx, r.gy, r.lvl, look, r.base) && second(bottomOf(r) + LEVEL_H)) { const r2 = rampAt(fx2, fy2, r.lvl + 1); if (r2 && r2.lvl === r.lvl + 1) r = r2; }
            if (!r && under && under.dir === look) r = under;
            if (r) { add(r.gx, r.gy, r.lvl, look, r.base); return out; }
        }
        const b0 = base + body * LEVEL_H, zc = zAt(pt);
        // Al frente: el borde por el que sale de la casilla de delante
        const farWall = () => {
            if (near || steepUp || blocked) return;
            const fs = lateral && (side % 2 ? ey < ex + 1 / Math.abs(A.dx) : ex < ey + 1 / Math.abs(A.dy)) ? (side % 2 ? (A.dy > 0 ? 2 : 0) : (A.dx > 0 ? 1 : 3)) : side;
            // De pie en el terreno, el piso del terreno de allí (cuestas)
            const g = World.heightAt((nx + 0.5 + DIRS[fs][0] / 2) * TILE, (ny + 0.5 + DIRS[fs][1] / 2) * TILE);
            const slopeGround = pz - World.heightAt(p.x, p.y) < 0.6 && Math.abs(g - pz) < LEVEL_H;
            if (slope > 0.15 && zAt(pt + (fs === side ? TILE * 8 : TILE * 4)) > b0 + LEVEL_H) add(nx, ny, body + 1, fs);
            add(nx, ny, slopeGround ? bodyLvl(g, base) : body, fs);
            add(nx, ny, body, fs);
        };
        // Primero la de su borde; ya casi encima de él y andando por el suelo, la siguiente
        if (pt < PASS_M && !under && !p.airborne) farWall();
        // En el suyo: un piso más si la mira pasa por encima de la pared de este
        let L = body;
        if (steepUp || (slope > 0.15 && zc > b0 + LEVEL_H)) L = body + 1;
        else if (!inOwn && slope < -0.15 && zc < b0 - 0.3) L = body - 1;     // asomado a un borde: la de abajo
        add(pgx, pgy, L, side);
        if (L === body) add(pgx, pgy, L + 1, side);
        down(pgx, pgy, L, side);
        farWall();
        return out;
    }
    if (kind === 'ramp') {
        const rd = (look + rampRot) % 4;
        // Subiendo por una rampa hacia donde mira: la siguiente, un piso más arriba (encadenar), si a
        // esa altura no hay una pared; y si ya está, la de después
        if (under && under.dir === look && !rampRot) {
            const fx = pgx + DIRS[look][0], fy = pgy + DIRS[look][1], L = under.lvl + 1;
            if (wallBetween(match, p.x, p.y, bottomOf(under) + LEVEL_H, (fx + 0.5) * TILE, (fy + 0.5) * TILE)) return out;
            if (side === look && has(match, kind, fx, fy, L, rd, under.base) && second(bottomOf(under) + LEVEL_H * 2)) add(fx2, fy2, L + 1, rd, under.base);
            else add(fx, fy, L, rd, under.base);
            return out;
        }
        const own = blocked || near;
        const tx = own ? pgx : nx, ty = own ? pgy : ny;
        // Apuntando al suelo o a una pieza de esa casilla, apoyada en lo que señala; si no, al nivel de los pies
        const on = !own && A.hit && !A.wall && tileOf(A.x) === tx && tileOf(A.y) === ty;
        let L = on ? Math.max(feet - 1, Math.min(feet + 1, lvlOn(A.z))) : feet;
        // Cuesta abajo, que se pueda subir a ella desde el terreno (no medio metro por encima)
        if (!own && pz - World.heightAt(p.x, p.y) < 0.15) {
            const e = World.heightAt((pgx + 0.5 + DIRS[side][0] / 2) * TILE, (pgy + 0.5 + DIRS[side][1] / 2) * TILE);
            if (e < pz) L = Math.min(L, Math.max(feet - 1, Math.floor((e - base + 0.3) / LEVEL_H)));
        }
        // Con la de delante ya puesta y subiendo hacia allí, la siguiente
        if (!own && side === look && !rampRot) {
            const r = piecesOf(match, nx, ny).find(q => q.kind === 'ramp' && q.dir === look && !q.static && Math.abs(q.lvl - feet) <= 1);
            if (r && second(bottomOf(r) + LEVEL_H)) { add(fx2, fy2, r.lvl + 1, rd, r.base); return out; }
        }
        add(tx, ty, L, rd);
        add(tx, ty, L + 1, rd);
        down(tx, ty, L, rd);
        return out;
    }
    // Suelo y tejado. Mirando muy arriba, de techo (en una rampa, el primero que no la corta)
    // Techo liso: la mira da en el piso de arriba dentro de la casilla de delante (o de la siguiente, si ya está)
    // Con una rampa delante no: la taparía.
    const rampN = piecesOf(match, nx, ny).find(q => q.kind === 'ramp' && !q.static);
    const roofL = feet + 1, canRoof = kind === 'floor' && !under && !blocked && !rampN && slope > 0.15;
    const roofN = canRoof && has(match, kind, nx, ny, roofL, 0, base);
    const roof = canRoof && zAt(pt + TILE * (roofN ? 16 : 8)) > base + roofL * LEVEL_H;
    // El suyo ya puesto y sin mirar del todo arriba: sigue con el de delante
    const roofOn = roof && slope < 1.2 && has(match, kind, pgx, pgy, roofL, 0, base);
    if (steepUp && !roofOn) add(pgx, pgy, under ? Math.max(under.lvl + 1, Math.ceil((pz - base + BODY_H - 0.3) / LEVEL_H)) : feet + 1, 0);
    // El suyo ya puesto y sin mirarse del todo a los pies: el de delante (avanzar haciendo puente)
    const ownL = under ? under.lvl : feet;
    const mine = has(match, kind, pgx, pgy, ownL, 0, base) || (kind === 'cone' && !!under);
    if (blocked || (near && (!mine || slope < -2))) {
        const L = A.hit && inOwn ? Math.max(feet - 1, Math.min(feet + 1, lvlOn(A.z))) : feet;
        add(pgx, pgy, L, 0);
        if (L === feet) add(pgx, pgy, L + 1, 0);
        down(pgx, pgy, L, 0);
        return out;
    }
    if (roof) {
        if (roofN && !steepUp && second(pz, ROOF_REACH)) { add(fx2, fy2, roofL, 0); return out; }
        add(nx, ny, roofL, 0);
    }
    // Delante: desde una rampa, al piso al que lleva ese lado (arriba, el siguiente; abajo, el suyo)
    let L = under ? under.lvl + (side === under.dir || (side !== (under.dir + 2) % 4 && pz > bottomOf(under) + LEVEL_H / 2) ? 1 : 0) : feet;
    if (!under && rampN && kind === 'floor' && Math.abs(rampN.lvl - feet) <= 1) L = rampN.lvl;    // bajo la rampa de delante
    else if (A.hit && !A.wall && tileOf(A.x) === nx && tileOf(A.y) === ny) L = Math.max(L - 1, Math.min(L + 1, lvlOn(A.z)));   // apoyado en lo que señala
    else if (!under && zAt(pt) > base + (feet + 1) * LEVEL_H) L = feet + 1;
    // Ya puesta: la de después
    const there = piecesOf(match, nx, ny).find(q => q.kind === kind && Math.abs(q.lvl - (under ? L : feet)) <= (under ? 0 : 1));
    if (there && second(pz)) { add(fx2, fy2, there.lvl + (rampN && rampN.dir === side && rampN.lvl === there.lvl ? 1 : 0), 0, there.base); return out; }
    // Con una rampa delante, debajo de ella; si no cabe (medio enterrada), a donde lleva: encima la taparía
    if (!under && rampN && kind === 'floor' && L === rampN.lvl) {
        add(nx, ny, L, 0, rampN.base);
        if (rampN.dir === side && second(pz)) add(fx2, fy2, L + 1, 0, rampN.base);
        return out;
    }
    add(nx, ny, L, 0);
    add(nx, ny, L + 1, 0);
    down(nx, ny, L, 0);
    return out;
}

// Piezas construidas (no paredes) de la casilla (gx, gy)
const piecesOf = (match, gx, gy) => match && match.builds && match.builds.length ? piecesIn(ix(match), gx, gy).filter(q => q.kind !== 'wall' && q.gx === gx && q.gy === gy) : [];

// La rampa (construida) sobre la que está de pie
function rampUnderFeet(match, x, y, z) {
    if (!match || !match.builds || !match.builds.length) return null;
    const gx = tileOf(x), gy = tileOf(y);
    for (const q of piecesIn(ix(match), gx, gy)) {
        if (q.kind !== 'ramp' || q.gx !== gx || q.gy !== gy) continue;
        const b = bottomOf(q);
        if (z >= b - 0.3 && z <= b + LEVEL_H + 0.3) return q;
    }
    return null;
}

// Editar: tu pieza (editable) a la que apuntas; si la mira no da justo en ninguna, la tuya más
// cercana a la línea de la mira (hasta 1,5 m de ella) dentro del alcance (reach, en unidades).
// A, B = extremos del rayo en unidades de mapa ([x, y, alto]). El rayo sale de la cámara (detrás
// del jugador): solo cuenta desde 1 m antes del jugador, para no coger la rampa que pisa o la que
// tiene detrás. Las rampas y conos cuentan por su superficie, no por su caja (la caja tapaba la
// pared de al lado o de detrás). En la junta de una rampa con una pared suya (a menos de 0,5 m), la pared.
// La mira (segmento A→B) pasa rozando la pieza q: cruza su plano fuera de ella pero a menos de m
// (unidades) del borde. Devuelve el punto del segmento (0–1) o null. Solo paredes y suelos; si
// la atraviesa (por un hueco) no cuenta.
const NEAR_MISS = 0.6 / 8;
function nearMiss(q, A, B, m) {
    if (q.kind === 'wall') {
        const horiz = q.ax === 'h';
        const L = (horiz ? q.ey : q.ex) * TILE;
        const a = horiz ? A[1] : A[0], c = horiz ? B[1] : B[0];
        if (a === c) return null;
        const t = (L - a) / (c - a);
        if (t < 0 || t > 1) return null;
        const x = A[0] + (B[0] - A[0]) * t, y = A[1] + (B[1] - A[1]) * t, z = A[2] + (B[2] - A[2]) * t;
        const along = (horiz ? x : y) - (horiz ? q.ex : q.ey) * TILE, b = bottomOf(q);
        if (along >= 0 && along <= TILE && z >= b && z <= b + LEVEL_H) return null;
        if (along < -m || along > TILE + m || z < b - m * 8 || z > b + LEVEL_H + m * 8) return null;
        return t;
    }
    if (q.kind !== 'floor' || Math.abs(B[2] - A[2]) < 1e-9) return null;
    const t = (bottomOf(q) - A[2]) / (B[2] - A[2]);
    if (t < 0 || t > 1) return null;
    const u = (A[0] + (B[0] - A[0]) * t) / TILE - q.gx, v = (A[1] + (B[1] - A[1]) * t) / TILE - q.gy, k = m / TILE;
    if (u >= 0 && u <= 1 && v >= 0 && v <= 1) return null;
    if (u < -k || u > 1 + k || v < -k || v > 1 + k) return null;
    return t;
}

// La pieza que se editaría. Con una pieza elegida para construir (kind), si tienes cerca una tuya de
// ese tipo, solo ese tipo: a la que das con la mira; si no das en ninguna, la del hueco donde se
// construiría (la que acabas de poner); y si no, la cercana que quede más hacia donde miras.
// Sin ninguna de ese tipo cerca, cualquiera tuya a la que apuntes.
const EDIT_NEAR = 6;   // m del jugador a la pieza: «cerca»
export function aimEditPiece(match, p, A, B, reach, now = Date.now(), kind = null, ray = null) {
    if (!kind) return aimOwnPiece(match, p, A, B, reach, now);
    const hit = aimOwnPiece(match, p, A, B, reach, now, kind, 0.3);
    if (hit) return hit;
    const mine = (match.builds || []).filter(q => q.kind === kind && isMine(q, p) && editGrid(q));
    if (mine.length) {
        if (ray) for (const c of aimTargets(match, p, kind, ray, p.rampRot || 0)) {
            const q = mine.find(o => o.lvl === c.lvl && o.base === c.base && (kind === 'wall' ? sameWall(o, c) : o.gx === c.gx && o.gy === c.gy));
            if (q) return q;
        }
        const pz = (typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y)) + 1.2;
        const d = [(B[0] - A[0]) * 8, (B[1] - A[1]) * 8, B[2] - A[2]], L = Math.hypot(...d) || 1;
        let best = null, bc = Infinity;
        for (const q of mine) {
            // Coseno entre la mirada y la pieza: la de los pies, solo si no hay otra delante
            const under = q.kind !== 'wall' && q.gx === tileOf(p.x) && q.gy === tileOf(p.y);
            for (const c of piecePoints(q)) {
                const w = [(c.x - p.x) * 8, (c.y - p.y) * 8, c.z - pz], m = Math.hypot(...w) || 1e-6;
                if (m > EDIT_NEAR) continue;
                const cos = (w[0] * d[0] + w[1] * d[1] + w[2] * d[2]) / (m * L);
                if (cos < 0 && !under) continue;             // a su espalda
                const cost = under ? 2 - cos : 1 - cos;
                if (cost < bc) { bc = cost; best = q; }
            }
        }
        if (best) return best;
    }
    const any = aimOwnPiece(match, p, A, B, reach, now);
    if (any && canEdit(any, p) && editGrid(any)) return any;
    return aimOwnPiece(match, p, A, B, reach, now, kind, 3) || any;
}
// La pared q está en el borde c.dir de la casilla (c.gx, c.gy)
const sameWall = (q, c) => (q.gx === c.gx && q.gy === c.gy && q.dir === c.dir)
    || (q.gx === c.gx + DIRS[c.dir][0] && q.gy === c.gy + DIRS[c.dir][1] && q.dir === (c.dir + 2) % 4);

// kind: solo cuentan las tuyas de ese tipo (las demás ni se eligen ni tapan). miss = cuánto puede
// pasar la mira de la pieza sin darle (m).
export function aimOwnPiece(match, p, A, B, reach, now = Date.now(), kind = null, miss = 1.5) {
    if (!match || !match.builds || !match.builds.length) return null;
    const dx = (B[0] - A[0]) * 8, dy = (B[1] - A[1]) * 8, dz = B[2] - A[2];
    const L2 = dx * dx + dy * dy + dz * dz || 1, len = Math.sqrt(L2);
    const pz = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
    const tp = ((p.x - A[0]) * 8 * dx + (p.y - A[1]) * 8 * dy + (pz + 1.2 - A[2]) * dz) / L2;
    // Desde un poco por detrás del jugador (lo que queda a su espalda no cuenta: la pared en la
    // que te apoyas cuando miras al otro lado)
    const ts = Math.max(0, Math.min(0.9, tp - 0.4 / len));
    const S0 = [A[0] + (B[0] - A[0]) * ts, A[1] + (B[1] - A[1]) * ts, A[2] + (B[2] - A[2]) * ts];
    const segLen = len * (1 - ts);
    const near = (q) => { const c = pieceCenter(q); return Math.hypot(c.x - p.x, c.y - p.y) <= reach; };
    const ok = (q) => canEdit(q, p) && editGrid(q) && near(q) && (!kind || q.kind === kind);
    const hits = [];
    for (const q of match.builds) {
        if (isOpen(q, now) || (kind && !ok(q))) continue;
        // Rampas y conos por su superficie (su caja entera tapaba la pared de detrás); si el rayo
        // solo pasa por su caja (por debajo), solo cuenta si no da en nada más
        let t = hitPiece(q, S0[0], S0[1], S0[2], B[0], B[1], B[2], q.kind === 'wall' || q.kind === 'floor');
        if (t === null && (q.kind === 'ramp' || q.kind === 'cone')) {
            const tb = hitPiece(q, S0[0], S0[1], S0[2], B[0], B[1], B[2], true);
            if (tb !== null) t = tb + 10;
        }
        if (t !== null && t >= 0 && t <= 11) hits.push({ q, t });
    }
    hits.sort((a, b) => a.t - b.t);
    const first = hits[0];
    // La rampa, suelo o cono que pisas
    const ptx = tileOf(p.x), pty = tileOf(p.y);
    const under = (q) => q.kind !== 'wall' && q.gx === ptx && q.gy === pty && bottomOf(q) <= pz + 0.3 && bottomOf(q) >= pz - LEVEL_H - 0.3;
    // La mira roza el borde de una pieza tuya cercana y da de lleno en otra bastante más lejos: la
    // cercana (subido en una rampa, la pared de al lado asoma poco por debajo de la mira)
    if (first && first.t < 10) {
        let nb = null;
        for (const q of match.builds) {
            if (q === first.q || !ok(q) || under(q)) continue;
            const t = nearMiss(q, S0, B, NEAR_MISS);
            if (t !== null && (first.t - t) * segLen > 3 && (!nb || t < nb.t)) nb = { q, t };
        }
        if (nb) return nb.q;
    }
    if (first && first.t < 10) {
        if (ok(first.q)) {
            if (first.q.kind !== 'wall') {
                const f = first.q;
                const w = hits.find(h => h.q.kind === 'wall' && (h.t - first.t) * segLen < 0.5 && ok(h.q) && wallTouches(h.q, f.gx, f.gy));
                if (w) return w.q;
            }
            return first.q;
        }
        if (!canEdit(first.q, p)) return first.q;     // otra pieza delante: es esa (y no se puede)
    }
    // Sin dar en ninguna tuya: la que pasa más cerca de la mira, midiendo a varios puntos de la
    // pieza (no solo a su centro: mirando justo por encima de una pared, su borde de arriba)
    // La que pisas solo gana si no hay otra cerca de la mira
    let best = first && first.t < 10 ? first.q : null, bd = miss;
    for (const q of match.builds) {
        if (!ok(q)) continue;
        const extra = under(q) ? 0.8 : 0;
        for (const c of piecePoints(q)) {
            const wx = (c.x - A[0]) * 8, wy = (c.y - A[1]) * 8, wz = c.z - A[2];
            const t = (wx * dx + wy * dy + wz * dz) / L2;
            if (t <= ts) continue;
            const d = Math.hypot(wx - dx * t, wy - dy * t, wz - dz * t) + extra;
            if (d < bd) { bd = d; best = q; }
        }
    }
    return best || (first && ok(first.q) && !under(first.q) ? first.q : null);
}

// Puntos de una pieza (en unidades de mapa; z en metros): 3×3 por su cara
function piecePoints(q) {
    const b = bottomOf(q), pts = [];
    for (const i of [0.15, 0.5, 0.85]) for (const j of [0.1, 0.5, 0.9]) {
        if (q.kind === 'wall') {
            const s0 = (q.ax === 'h' ? q.ex : q.ey) * TILE + i * TILE, L = (q.ax === 'h' ? q.ey : q.ex) * TILE;
            pts.push(q.ax === 'h' ? { x: s0, y: L, z: b + j * LEVEL_H } : { x: L, y: s0, z: b + j * LEVEL_H });
        } else {
            const h = q.kind === 'floor' ? 0.1 : (surfaceHeight(q, i, j) ?? LEVEL_H / 2);
            pts.push({ x: (q.gx + i) * TILE, y: (q.gy + j) * TILE, z: b + h });
        }
    }
    return pts;
}

// ¿La pared está en uno de los 4 bordes de la casilla (gx, gy)?
function wallTouches(w, gx, gy) {
    return w.ax === 'h' ? w.ex === gx && (w.ey === gy || w.ey === gy + 1) : w.ey === gy && (w.ex === gx || w.ex === gx + 1);
}

// Ver a través de una rampa o un cono mientras se edita (como en Fortnite: solo quien la edita).
// Quien edita deja q.editBy = su id (el humano en play/Human.js; los bots, en su IA). Para la
// línea de visión: segmentHit(..., skip = sightSkip(p)) ignora las piezas que p ve a través.
export const seeThrough = (q, p) => !!p && q.editBy === p.id && (q.kind === 'ramp' || q.kind === 'cone');
export const sightSkip = (p, also = null) => (q) => seeThrough(q, p) || (also ? also(q) : false);

export const isMine = (q, p) => !q.static && (q.owner === p.id || (p.team != null && q.team === p.team));
export const canEdit = (q, p) => isMine(q, p) || !!q.free;   // (free: las del mapa que edita cualquiera, mapBuilds.js)

// ---------- Edificios del mapa (paredes, suelos y escaleras de los interiores) ----------
// World.mapMatch = { builds: [...] } con piezas en el mismo formato (static: true, base = suelo del
// edificio, hole = { w, z0, z1 } para puertas y ventanas). Las consultas son las mismas.
export function mapHit(ax, ay, az, bx, by, bz, any = false) {
    return World.mapMatch ? segmentHit(World.mapMatch, ax, ay, az, bx, by, bz, 0, null, false, false, any) : null;
}
export function mapSurfaceAt(x, y, zRef) {
    return World.mapMatch ? surfaceAt(World.mapMatch, x, y, zRef) : -Infinity;
}
// Clave estable de una pieza de los edificios del mapa (igual en los dos navegadores: el mapa se genera
// igual en todos; el orden de World.mapMatch.builds cambia al romperse y restaurarse)
export const mapKey = (q) => `${q.kind}|${q.gx}|${q.gy}|${q.lvl}|${q.dir}|${q.base || 0}|${q.ax || ''}${q.ex ?? ''},${q.ey ?? ''}`;
export function mapMoveBlocked(p, x0, y0, x1, y1) {
    if (!World.mapMatch) return null;
    const w = moveBlocked(World.mapMatch, p, x0, y0, x1, y1);
    // (un bot contra una puerta cerrada la abre y sigue: Towns3D)
    // (y espera a que la hoja le deje sitio: ai/Doors.js)
    if (w && w.shut && World.doors && !p.isHuman) { Doors.open(p, w, Date.now()); return w; }
    if (w && w.shut && World.autoDoors && World.doors?.openOf(w, p)) {
        if (p.netSend) p.netSend('interact', [mapKey(w), true]);   // (invitado en red: que la abra también el anfitrión)
        return moveBlocked(World.mapMatch, p, x0, y0, x1, y1);
    }
    return w;
}
World.mapHit = mapHit;   // para la línea de visión (World.hasLineOfSight)

// ---------- El cuerpo de un jugador contra las construcciones ----------
// Distancia mínima (unidades de mapa) entre el centro de un jugador y una pared: 0,84 m = medio
// grosor de la pared (0,1 m) + lo que sobresale el cuerpo (brazos a 0,73 m; el cilindro de
// impacto de los disparos mide 0,62 m). Con menos, medio cuerpo asomaba por el otro lado y se le
// podía disparar a través de la pared.
export const BODY_R = 0.105;
// Altura del cuerpo (de los pies a lo alto de la cabeza, con el pelo): techos al saltar y piezas
// que se le meten por arriba
export const BODY_H = 1.97;   // (1,85 m hasta la coronilla)
// Alto agachado del todo: por debajo de una rampa o tejado construido se pasa agachando la cabeza
// (Human.autoDuck), también bajo un rellano a media altura con un suelo puesto
export const DUCK_H = 1.24;
// Agachado y deslizándose: caben por el hueco de una casilla de pared (1,33 m) aunque pisen un suelo (0,2 m)
export const CROUCH_H = 1.05, SLIDE_H = 0.9;
export const bodyHeight = (p) => p.sliding || p._slide ? SLIDE_H : p.crouched || (!p.isHuman && p.crouch) ? CROUCH_H : BODY_H;   // (bots: crouch y _slide)
const PROBES = [0.15, 0.5, 1.0, 1.65, 2.1], PROBES_CROUCH = [0.15, 0.5, 0.8, CROUCH_H], PROBES_SLIDE = [0.15, 0.5, SLIDE_H];
const ARM_IN = 0.55;   // los hombros se encogen contra el canto de las piezas editadas y las rampas (× BODY_R)
// Grosor de las losas (suelos, rampas, conos editados), igual que en Builds3D
export const PIECE_TH = 0.2;
const RAMP_UNDER = PIECE_TH * Math.SQRT2;   // grosor en vertical de una rampa de 45°

// Lo que ocupa en vertical una pieza (no pared) en el punto (u, v) de su casilla: [abajo, arriba]
// en metros, o null si ahí no hay nada (hueco de la edición)
function pieceSpan(q, u, v) {
    const b = bottomOf(q);
    if (q.kind === 'floor') return q.edit && !solidAt(q, u, v) ? null : [b, b + PIECE_TH];
    const h = surfaceHeight(q, u, v);
    if (h === null) return null;
    if (q.kind === 'cone' && !q.edit) return [b, b + h];          // pirámide maciza
    if (q.kind === 'ramp' && q.static && !q.tj) return [b, b + h];         // escalera de un edificio: peldaños macizos
    return [b + h - (q.kind === 'ramp' ? RAMP_UNDER : PIECE_TH), b + h];
}

// Puntos del cuerpo (en planta) con lo que se tolera por debajo y lo alto que llega en cada uno:
// el centro y dos anillos (piernas y cabeza a 0,4 m; brazos y hombros a BODY_R). Por debajo se
// tolera lo que se pisa o se sube andando (0,75 m; en el anillo exterior, lo que sube una rampa).
const BODY_PTS = (() => {
    const pts = [[0, 0, 0.75, BODY_H]];
    for (const [r, low, top] of [[0.05, 0.75, BODY_H], [BODY_R, BODY_R * 8 * 1.05 + 0.3, 1.41]]) {
        for (let i = 0; i < 8; i++) {
            const a = i * Math.PI / 4;
            pts.push([Math.cos(a) * r, Math.sin(a) * r, low, top]);
        }
    }
    return pts;
})();

// Cuánto se le meten al cuerpo (pies en z, centro en x, y) los suelos, rampas y conos (también
// los de los edificios del mapa: plantas y escaleras): Map pieza → metros de solape sumados por
// los puntos del cuerpo. En el hueco de una escalera de edificio (pisando uno de sus tramos), el
// tramo de encima de la misma casilla no cuenta: van apilados y se sube por debajo de él.
// (tall: lo que mide el cuerpo ahora, bodyHeight)
export function bodyOverlap(match, x, y, z, only = null, airborne = false, tall = BODY_H) {
    const out = new Map();
    if (!match || !match.builds || !match.builds.length) return out;
    const I = ix(match), now = Date.now();
    const cgx = tileOf(x), cgy = tileOf(y);
    let stairB = Infinity;
    for (const q of piecesIn(I, cgx, cgy)) {
        if (q.kind !== 'ramp' || !q.static || q.tj || q.gx !== cgx || q.gy !== cgy) continue;
        const h = surfaceHeight(q, x / TILE - cgx, y / TILE - cgy);
        if (h !== null && Math.abs(bottomOf(q) + h - z) < 0.5) stairB = Math.min(stairB, bottomOf(q));
    }
    for (let k = 0; k < BODY_PTS.length * 2 - 9; k++) {
        // Los 8 puntos de los hombros van dos veces: enteros para suelos y edificios; encogidos para
        // rampas, tejados y suelos editados (junto a media rampa quedaba un hueco por el que no se cabía)
        const slim = k >= BODY_PTS.length, arm = k >= 9;
        const [bx, by, low0, topB] = BODY_PTS[slim ? k - 8 : k], top0 = Math.min(topB, tall);
        const ox = slim ? bx * ARM_IN : bx, oy = slim ? by * ARM_IN : by;
        // En el aire solo se aterriza en lo que queda a 0,3 m de los pies (Human): lo más alto no
        // se puede pisar (antes, saltando, se metía con un suelo a la altura de las rodillas). En el
        // anillo de las piernas algo más, lo que sube una rampa en 0,4 m (saltar rampa arriba).
        const low = airborne && low0 < 1 ? (ox || oy ? 0.45 : 0.3) : low0;
        const px = x + ox, py = y + oy, gx = tileOf(px), gy = tileOf(py);
        for (const q of piecesIn(I, gx, gy)) {
            if (q.phased || q.kind === 'wall' || q.gx !== gx || q.gy !== gy || (only && q !== only) || isOpen(q, now)) continue;
            if (q.static && q.kind === 'ramp' && !q.tj && gx === cgx && gy === cgy && bottomOf(q) > stairB + 1) continue;
            const open = (!q.static || q.tj) && (q.kind !== 'floor' || !!q.edit);
            if (arm && open !== slim) continue;
            const top = open && q.kind !== 'floor' && !airborne ? Math.min(top0, DUCK_H) : top0;
            const sp = pieceSpan(q, px / TILE - gx, py / TILE - gy);
            if (!sp) continue;
            // El cono sin editar (pendiente CONE_H en 2 m) se sube andando aunque sea empinado
            const lo = q.kind === 'cone' && !q.edit && !airborne && (ox || oy)
                ? Math.max(low, CONE_H / (TILE * 4) * Math.hypot(ox, oy) * 8 * 1.05 + 0.3) : low;
            const o = Math.min(sp[1], z + top) - Math.max(sp[0], z + lo);
            if (o > 0) out.set(q, (out.get(q) || 0) + o);
        }
    }
    return out;
}

// Pared (cerrada) que corta el paso al moverse de (x0,y0) a (x1,y1). Ninguna se atraviesa:
// las propias hay que editarlas (abrir la puerta, edit()) y las del rival romperlas. Para el
// jugador humano también los suelos, rampas y conos que se le meterían en el cuerpo.
// (antes, ¿hay alguna pared cuya línea crucen las sondas? Casi nunca, y así se ahorra mirarlas todas)
function wallNear(match, x0, y0, probes) {
    const I = ix(match);
    let ax = x0, bx = x0, ay = y0, by = y0;
    for (const e of probes) { ax = Math.min(ax, e[0]); bx = Math.max(bx, e[0]); ay = Math.min(ay, e[1]); by = Math.max(by, e[1]); }
    for (let gx = tileOf(ax); gx <= tileOf(bx); gx++) for (let gy = tileOf(ay); gy <= tileOf(by); gy++) {
        for (const q of piecesIn(I, gx, gy)) {
            if (q.kind !== 'wall') continue;
            const L = (q.ax === 'h' ? q.ey : q.ex) * TILE;
            if (q.ax === 'h' ? L >= ay && L <= by : L >= ax && L <= bx) return true;
        }
    }
    return false;
}
export function moveBlocked(match, p, x0, y0, x1, y1) {
    if (!match.builds || !match.builds.length) return null;
    const z = typeof p.z === 'number' ? p.z : World.heightAt(x0, y0);
    const dx = x1 - x0, dy = y1 - y0;
    const len = Math.hypot(dx, dy) || 1e-6;
    // Sondas desde donde está hasta BODY_R más allá del destino: en el sentido del paso y, como
    // las paredes van en x o en y, también en cada eje por separado (yendo en diagonal contra una
    // pared, la sonda del paso solo se acercaba a ella una fracción de su largo). Solo hacia donde
    // se mueve, para que alejarse de una pared que ya está cerca no se bloquee nunca.
    const probes = [[x1 + dx / len * BODY_R, y1 + dy / len * BODY_R]];
    if (Math.abs(dx) > 1e-9) probes.push([x1 + Math.sign(dx) * BODY_R, y1]);
    if (Math.abs(dy) > 1e-9) probes.push([x1, y1 + Math.sign(dy) * BODY_R]);
    const now = Date.now(), over = new Set();
    const skip = (q) => q.kind !== 'wall' || over.has(q);
    // Pies, rodillas, cintura y cabeza: una pared un poco más alta o más baja que los pies (en
    // cuesta, subiendo una rampa) también corta el paso, y por un hueco tiene que caber el cuerpo
    // entero. Los pies cuentan: sin ellos, en cuesta (pared medio enterrada) se saltaba por encima.
    // Y la cabeza (2,2 m) contra paredes levantadas del suelo (con la base por encima de los pies):
    // en cuesta abajo se colaba por debajo. Con las demás no, que una puerta editada en cuesta se
    // queda baja; ni con los edificios del mapa (sus puertas son más bajas).
    const tall = bodyHeight(p);   // (agachado o deslizándose, solo lo que ocupa)
    if (wallNear(match, x0, y0, probes)) for (const h of tall === BODY_H ? PROBES : tall === CROUCH_H ? PROBES_CROUCH : PROBES_SLIDE) {
        for (const [ex, ey] of probes) {
            for (;;) {
                const hit = segmentHit(match, x0, y0, z + h, ex, ey, z + h, now, h > 2 ? (q) => skip(q) || q.static : skip);
                if (!hit) break;
                if (h > 2 && bottomOf(hit.piece) <= z + 0.5) { over.add(hit.piece); continue; }
                // Pared que no llega más arriba de los pies al pasar sobre ella (la de arriba de una
                // rampa: al llegar al final de la rampa los pies van a su altura): se pasa por encima
                const t = Math.max(0, hit.t - 0.002);
                const cx = x0 + (ex - x0) * t, cy = y0 + (ey - y0) * t;
                const zc = Math.max(z, surfaceAt(match, cx, cy, z));
                if (bottomOf(hit.piece) + (hit.piece.h || LEVEL_H) <= zc + 0.25) { over.add(hit.piece); continue; }
                return hit.piece;
            }
        }
    }
    // Suelos, rampas y conos: no se puede meter el cuerpo en ellos (ni por un lado ni por debajo).
    // Solo cuenta lo que empeora: si ya estaba metido (le construyeron encima), puede salir.
    // Con los pies donde los tendrá al llegar: andando, sube a lo que pisa (una rampa); antes se
    // miraba a la altura de ahora y, subiendo una rampa con un techo encima, la cabeza lo atravesaba.
    if (p.isHuman) {
        let zd = z;
        if (!p.airborne) {
            const m = lastMatch || match;
            zd = Math.max(z, surfaceAt(m, x1, y1, z), World.mapMatch ? surfaceAt(World.mapMatch, x1, y1, z) : -Infinity);
        }
        const air = !!p.airborne;
        const now0 = bodyOverlap(match, x0, y0, z, null, air, tall), then = bodyOverlap(match, x1, y1, zd, null, air, tall);
        for (const [q, o] of then) if (o > (now0.get(q) || 0) + 0.01) return q;
    }
    return null;
}

// Techo: lo más bajo de un suelo, rampa o cono por encima de la cabeza en (x, y) para alguien
// con los pies en z (+Infinity si no hay): en el centro y alrededor de la cabeza (0,4 m).
// Saltando no se atraviesa desde abajo (Human: la cabeza llega a z + BODY_H).
export function ceilingAt(match, x, y, z) {
    if (!match || !match.builds || !match.builds.length) return Infinity;
    const I = ix(match), now = Date.now();
    let best = Infinity;
    for (const [ox, oy] of BODY_PTS.slice(0, 9)) {
        const px = x + ox, py = y + oy, gx = tileOf(px), gy = tileOf(py);
        for (const q of piecesIn(I, gx, gy)) {
            if (q.phased || q.kind === 'wall' || q.gx !== gx || q.gy !== gy || isOpen(q, now)) continue;
            const sp = pieceSpan(q, px / TILE - gx, py / TILE - gy);
            if (!sp) continue;
            // Por encima de la rodilla (lo que pisa o tiene al lado no es techo)
            if (sp[0] >= z + 1.0 && sp[0] < best) best = sp[0];
        }
    }
    return best;
}
export const mapCeilingAt = (x, y, z) => World.mapMatch ? ceilingAt(World.mapMatch, x, y, z) : Infinity;

// ¿Hay una pared (construida o de un edificio del mapa) entre (x, y) y (tx, ty) a la altura de la
// cintura (pies en z)? Para no construir a través de ella: la pieza va de este lado.
export function wallBetween(match, x, y, z, tx, ty) {
    const now = Date.now(), onlyWalls = (q) => q.kind !== 'wall';
    for (const h of [z + 1.0, z + 1.6]) {
        if (match && segmentHit(match, x, y, h, tx, ty, h, now, onlyWalls)) return true;
        if (World.mapMatch && segmentHit(World.mapMatch, x, y, h, tx, ty, h, now, onlyWalls)) return true;
    }
    return false;
}

// Lo dañado (con menos vida que la máxima) cerca de (x, y) con los pies a z: construcciones de la
// partida, piezas de los edificios y objetos del mapa (World.objects). Para enseñar su vida al
// acercarse. Devuelve hasta max { x, y (mapa), z (m), hp, max, d } del más cercano al más lejano.
export function damagedNear(match, x, y, z, r = 0.75, max = 4) {
    const out = [];
    const push = (cx, cy, cz, hp, mx) => {
        if (!(hp > 0) || !(mx > 0) || hp >= mx - 0.5) return;
        const d = Math.hypot(cx - x, cy - y);
        if (d <= r && Math.abs(cz - z - 1) < 6) out.push({ x: cx, y: cy, z: cz, hp, max: mx, d });
    };
    const R = Math.ceil(r / TILE) + 1, gx = tileOf(x), gy = tileOf(y);
    for (const m of [match, World.mapMatch]) {
        if (!m || !m.builds || !m.builds.length) continue;
        const I = ix(m), seen = new Set();
        for (let dx = -R; dx <= R; dx++) for (let dy = -R; dy <= R; dy++) {
            for (const q of piecesIn(I, gx + dx, gy + dy)) {
                if (seen.has(q)) continue;
                seen.add(q);
                const c = pieceCenter(q);
                push(c.x, c.y, c.z, q.hp, q.max);
            }
        }
    }
    if (World.objects) for (const ob of World.objects) {
        if (!ob.alive || !(ob.hp < ob.maxHp - 0.5)) continue;
        if (Math.abs(ob.x - x) > r + 0.3 || Math.abs(ob.y - y) > r + 0.3) continue;
        push(ob.x, ob.y, ob.g + Math.min(2.2, (ob.top - ob.g) * 0.6), ob.hp, ob.maxHp);
    }
    out.sort((a, b) => a.d - b.d);
    return out.slice(0, max);
}

// Editar: abre un hueco (puerta) en una pieza propia durante un momento
export function edit(q, now, ms = 1100, delay = 0) {
    if (q.openUntil && now < q.openUntil) return; // ya está editada
    q.openFrom = now + delay;
    q.openUntil = now + delay + ms;
    q.editAt = now;
}
export const isOpen = (q, now) => !!q.openUntil && now < q.openUntil && now >= (q.openFrom || 0);
// Tiempo que tarda en editar según su microGame (0,35 s un manco, ~0,05 s un pro)
export const editDelay = (p) => Math.round(350 - 300 * stat(p, 'build'));
// Sub-stat 0..1 del jugador tal cual (ver Stats.js); sin sub-stats, su microGame
export const rawStat = (p, k) => k === 'gameSense' && !(p.stats && p.stats.gameSense != null) ? gameSenseOf(p) : Math.max(0, Math.min(1, ((p.stats && p.stats[k] != null ? p.stats[k] : p.microGame) ?? 50) / 100));
// (la lectura de partida no es un sub-stat: es la media de su grupo, como en Stats.js)
function gameSenseOf(p) { const s = p.stats || {}; return Math.max(0, Math.min(1, ((s.perception ?? 50) + (s.fightPick ?? 50) + (s.composure ?? 50)) / 300)); }
// Habilidad efectiva con la que juega: hasta el peor sabe jugar (un 10 rinde como ~50, un 50 como
// ~75, un 90 como ~95). La agresividad es carácter, no habilidad: va tal cual
// Curva muy abierta: un 5 es alguien que ha jugado dos partidas (~4 % del máximo), un 30 ~18 %,
// un 60 ~44 %, un 85 ~77 % y un 100 el mejor del mundo (100 %). Contra un 100, un 5 no tiene nada que hacer
export const skillCurve = (v) => 0.03 + 0.97 * Math.pow(Math.max(0, Math.min(1, v)), 1.7);
export const stat = (p, k) => k === 'aggression' ? rawStat(p, k) : skillCurve(rawStat(p, k));

// ¿Cuánto le rodean sus construcciones? Paredes en los 4 lados de su casilla y si tiene techo
export function enclosure(match, p) {
    if (!match.builds || !match.builds.length) return { walls: 0, roof: false };
    const gx = tileOf(p.x), gy = tileOf(p.y), z = zOf(p);
    const B = gridBase(match, p.x, p.y, z);
    const lvl = bodyLvl(z, B);
    let walls = 0;
    for (let dir = 0; dir < 4; dir++) if (has(match, 'wall', gx, gy, lvl, dir, B)) walls++;
    const roof = has(match, 'floor', gx, gy, lvl + 1, 0, B) || has(match, 'cone', gx, gy, lvl + 1, 0, B);
    return { walls, roof };
}

// ---------- IA: cuándo y qué construir ----------
const sumMats = (p) => (p.materials.wood || 0) + (p.materials.stone || 0) + (p.materials.metal || 0);

// Madera para lo rápido (peleas, tarp); ladrillo/metal para cajas de curación y al final de la partida
export function pickMat(p, purpose, phaseIndex = 0) {
    const m = p.materials || {};
    const order = (purpose === 'box' || (purpose === 'fight' && phaseIndex >= 5)) && !Thrift.cool(p)   // (sin nadie que le amenace, madera: ai/Thrift.js)
        ? ['metal', 'stone', 'wood']
        : ['wood', 'stone', 'metal'];
    for (const k of order) if ((m[k] || 0) >= BUILD_COST) return k;
    return null;
}

function dirToward(p, t) {
    const dx = t.x - p.x, dy = t.y - p.y;
    return Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
}

function nearestEnemy(match, p, maxD) {
    let best = null, bd = maxD;
    for (const e of match.alivePlayers) {
        if (e === p || e.isKnocked || e.inBus || e.isFlying || (p.team != null && e.team === p.team)) continue;
        const d = Math.hypot(e.x - p.x, e.y - p.y);
        if (d < bd) { bd = d; best = e; }
    }
    return best;
}

// Enemigo más cercano QUE CONOCE (lo ha visto u oído hace poco: ver ai/Brain.js)
function knownNear(match, p, maxD) {
    const b = p.brain;
    if (!b) return nearestEnemy(match, p, maxD);
    const now = Date.now();
    let best = null, bd = maxD;
    for (const m of b.mem.values()) {
        if (m.by === 'intuición' || now - m.t > 4000 || m.ref.isKnocked) continue;
        const d = Math.hypot(m.x - p.x, m.y - p.y);
        if (d < bd) { bd = d; best = { x: m.x, y: m.y, ref: m.ref }; }
    }
    return best;
}

// Lo que está construyendo ahora (para el HUD 3D)
const act = (p, label, now) => { p.buildAction = label; p.buildActionAt = now; };
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);

// El suelo queda a media altura de un piso y la pared que le cubre el cuerpo empezaría en el aire: primero la de
// debajo, que apoya en el terreno y sostiene a la otra (sin ella no podía poner ninguna)
function lowWall(match, p, gx, gy, lvl, dir, mat, B, now) {
    if (B + lvl * LEVEL_H <= zOf(p) || has(match, 'wall', gx, gy, lvl - 1, dir, B)) return null;
    return place(match, p, 'wall', gx, gy, lvl - 1, dir, mat, B, now);
}

// Decide una acción de construcción por tick (como mucho). Ajusta p.tactic y p._buildGoal.
export function think(match, p, now) {
    if (!World.ready || !p.alive || p.isKnocked || p.carrying != null || p.inBus || p.isFlying || p.isShockwaving || p.pendingDeath || !p.materials) return;
    if (p._buildGoal && now > p._buildGoal.until) p._buildGoal = null;
    if (now < (p._buildCd || 0)) return;
    const phase = Phase.stage(match);   // (etapa de la tormenta, no su número: ai/Phase.js)
    // Lo bueno que es construyendo depende de su sub-stat de construcción (micro); el estilo, de su agresividad
    const skill = stat(p, 'build');
    const agr = stat(p, 'aggression');
    const tilt = (p.brain && p.brain.tilt) || 0;
    const cooldown = (ms) => { p._buildCd = now + ms * (1.5 - skill) * (1 + tilt * 0.3); };
    // Error mecánico: a veces se le va la pieza (se queda mirando, la pone tarde...); con nervios, más (ai/Nerves.js)
    if (Math.random() < (1 - skill) * 0.05 + tilt * 0.02 + ((p._nv && p._nv.v) || 0) * 0.08) { p._buildCd = now + 250 + (1 - skill) * 400; return; }
    const goalType = p.brain && p.brain.goal ? p.brain.goal.type : null;
    const pz = zOf(p);
    const gx = tileOf(p.x), gy = tileOf(p.y);
    const B = gridBase(match, p.x, p.y, pz);   // media pared de la rejilla (ver gridBase)
    const threat = p._threat && p._threat.alive && !p._threat.isKnocked ? p._threat : null;

    // 1) PROTEGERSE: quiere curarse o aguantar con enemigos cerca (p.isBoxed = "quiere cubrirse").
    // Él decide qué levanta según materiales y estilo: lo normal son 4 paredes y un techo
    // (suelo encima, o cono si es agresivo y quiere poder salir por arriba); con pocos
    // materiales solo las paredes que miran a los enemigos.
    if (p.isBoxed) {
        const danger = knownNear(match, p, p.isHealing ? 9 : 7);
        const shotRecently = p.lastThreat && now - (p.lastThreatTime || 0) < 5000;
        const want = (p._boxWant || 0) > now;             // (se va a curar con gente por la zona: la caja, antes; Brain.healMove)
        if (danger || shotRecently || want || (p.isHealing && phase >= 4) || goalType === 'PAIR' || (goalType === 'HOLD' && (phase >= 4 || p._holdBox))) {
                        const lvl = bodyLvl(pz, B);
            const mat = pickMat(p, 'box', phase);
            if (!mat) return;
            const src = danger || p.lastThreat;
            const first = src ? dirToward(p, src) : 0;
            // Con pocos materiales: pared delante, luego los laterales; la de detrás la última
            const order = [first, (first + 1) % 4, (first + 3) % 4, (first + 2) % 4];
            // Cuántas: según el peligro (le disparan o lo tiene encima: caja entera; si no, las que
            // miran al rival) y lo bien que gestiona los materiales
            const dD = danger ? Math.hypot(danger.x - p.x, danger.y - p.y) : 99;
            const holding = goalType === 'PAIR' || (goalType === 'HOLD' && (phase >= 4 || p._holdBox));   // (PAIR: el cubo a medias con su compañero, ai/Pair.js)
            // (aguantando sin nadie cerca, la caja entera solo por encima de su reserva para el final)
            let nWalls = shotRecently || (dD < 3.5 && (goalType !== 'DISENGAGE' || dD < 1 || p.isHealing)) || (holding && (danger || sumMats(p) > (p._matReserve || 0))) || want ? (holding && phase <= 4 && !want && !shotRecently && !Thrift.may(match, p, now, 0.5) ? 2 : 4) : dD < 6 ? 2 + (stat(p, 'resources') < 0.5 ? 1 : 0) : 1;
            if (sumMats(p) < 40) nWalls = 1; else if (sumMats(p) < 70) nWalls = Math.min(nWalls, 3);
            for (const dir of order.slice(0, nWalls)) {
                if (dir === p._duoDir) continue;   // caja doble del dúo: sin pared hacia el compañero (ai/Duo.js)
                if (!has(match, 'wall', gx, gy, lvl, dir, B)) {
                    // Si no cabe (choca con algo), prueba la siguiente en vez de atascarse en esta
                    if (place(match, p, 'wall', gx, gy, lvl, dir, mat, B, now) || lowWall(match, p, gx, gy, lvl, dir, mat, B, now)) { act(p, 'Pared', now); cooldown(120); return; }
                }
            }
            if (nWalls < 4) return;
            if (holding && phase <= 4 && !p.isHealing && !Thrift.may(match, p, now, 0.5)) return;   // (aguantando sin que nadie le moleste, sin techo)
            // (los flojos, con uno a media distancia: una rampa dentro para asomarse por encima, en vez de techo; ai/Nest.js)
            const far = danger && danger.ref && dD > Nest.FAR && !p.isHealing && Nest.level(p) === 0 ? Nest.build(match, p, danger.ref, now, 'ramp') : false;
            if (far !== false) return;
            const roofKind = agr > 0.62 && skill > 0.6 ? 'cone' : 'floor';
            if (!has(match, 'floor', gx, gy, lvl + 1, 0, B) && !has(match, 'cone', gx, gy, lvl + 1, 0, B) && !has(match, 'ramp', gx, gy, lvl + 1, 0, B)) {
                const m2 = pickMat(p, 'box', phase);
                if (m2 && place(match, p, roofKind, gx, gy, lvl + 1, 0, m2, B, now)) {
                    act(p, roofKind === 'cone' ? 'Cono de techo' : 'Techo', now);
                    cooldown(150);
                    return;
                }
            }
            // Rampa o cono interior defensivo (capa extra en la caja si un rival presiona cerca)
            // (una sola por caja, en el piso donde se encajó: subir por ella y encajarse otra vez un
            // piso más arriba acababa en una torre de cubos hasta gastar los materiales)
            const L = feetLvl(pz, B);
            let A = p._boxAnchor;
            if (!A || A.gx !== gx || A.gy !== gy || now - A.t > 8000) A = p._boxAnchor = { gx, gy, L, t: now };
            A.t = now;
            const onRamp = has(match, 'ramp', gx, gy, L - 1, 0, B) || L > A.L;
            if (danger && dD < 4 && skill > 0.48 && sumMats(p) >= 30 && !onRamp && pz - World.heightAt(p.x, p.y) < (p._heightCap ?? Infinity) - LEVEL_H) {
                if (!has(match, 'ramp', gx, gy, L, 0, B) && !has(match, 'cone', gx, gy, L, 0, B)) {
                    const m3 = pickMat(p, 'box', phase);
                    const rDir = dirToward(p, danger);
                    if (m3 && place(match, p, 'ramp', gx, gy, L, rDir, m3, B, now)) {
                        act(p, 'Rampa defensiva', now);
                        cooldown(130);
                        return;
                    }
                }
            }
            return;
        }
    }
    if (p.isHealing || p.isOpeningChest) return;

    // 2) PARED DE REACCIÓN: le acaban de disparar y no hay nada entre ellos
    const att = p.lastThreat;
    if (att && att.alive && now - (p.lastThreatTime || 0) < 450 && p._reactedTo !== p.lastThreatTime) {
        p._reactedTo = p.lastThreatTime;
        const reflex = stat(p, 'reflexes');
        const reactProb = 0.25 + skill * 0.55 + reflex * 0.18;
        if (Math.random() < reactProb) {
            const dir = dirToward(p, att);
            const lvl = bodyLvl(pz, B);
            const mat = pickMat(p, 'fight', phase);
            if (mat && !has(match, 'wall', gx, gy, lvl, dir, B) && (place(match, p, 'wall', gx, gy, lvl, dir, mat, B, now) || lowWall(match, p, gx, gy, lvl, dir, mat, B, now))) {
                act(p, 'Pared de reacción', now);
                cooldown(130);
                return;
            }
        }
    }

    if (threat) {
        const tz = zOf(threat);
        const d = Math.hypot(threat.x - p.x, threat.y - p.y);

        // 3) CONO DEFENSIVO: el enemigo está encima → techo sobre su casilla
        if (tz > pz + 3 && d < 2.5 && Thrift.may(match, p, now, 0.9)) {
            const lvl = bodyLvl(pz, B) + 1;
            const mat = pickMat(p, 'fight', phase);
            if (mat && !has(match, 'cone', gx, gy, lvl, 0, B) && !has(match, 'floor', gx, gy, lvl, 0, B)) {
                if (place(match, p, 'cone', gx, gy, lvl, 0, mat, B, now)) { act(p, 'Cono', now); cooldown(180); return; }
            }
        }

        // 3b) CONE CAP / PIECE CONTROL: el rival intenta subir por debajo -> cono sobre su cabeza para cortar su subida
        if (tz < pz + 0.5 && tz > pz - 3.5 && d < 3.2 && skill > 0.48 && (goalType === 'FIGHT' || goalType === 'THIRD' || Thrift.may(match, p, now, 1.2))) {
            const tgx = tileOf(threat.x), tgy = tileOf(threat.y);
            const tLvl = bodyLvl(tz, B) + 1;
            const mat = pickMat(p, 'fight', phase);
            if (mat && !has(match, 'cone', tgx, tgy, tLvl, 0, B) && !has(match, 'floor', tgx, tgy, tLvl, 0, B)) {
                if (place(match, p, 'cone', tgx, tgy, tLvl, 0, mat, B, now)) {
                    act(p, 'Cono sobre rival', now);
                    cooldown(170);
                    return;
                }
            }
        }

        // 3c) MANTENER HIGH GROUND: si ya está claramente por encima (+2 m), no tirarse ni rampear hacia abajo
        if (pz > tz + 2.2 && d < 6.5) {
            if (p._push) { p._push = null; p._buildGoal = null; }
            const L = feetLvl(pz, B);
            const mat = pickMat(p, 'fight', phase);
            if (mat && !has(match, 'floor', gx, gy, L, 0, B)) {
                place(match, p, 'floor', gx, gy, L, 0, mat, B, now);
            }
        }

        // 4) RAMPAS: recuperar la altura (o subir a por alguien encajado en su caja)
        const aggressive = (agr > 0.5 || (skill > 0.72 && agr > 0.3)) && goalType !== 'DISENGAGE' && goalType !== 'TAG';
        // Coger altura: está más alto, está metido en sus paredes o, si es bueno, ganar la altura
        // aunque estén a la par
        const theirs = enclosure(match, threat);
        const wantsHeight = tz - pz > 2 || theirs.walls >= 3 || (skill > 0.65 && tz > pz - 1 && d < 5);
        let P = p._push;
        if (P && (P.target !== threat || now > P.until)) P = p._push = null;
        const committed = goalType === 'FIGHT' || goalType === 'THIRD' || goalType === 'CHASE';
        // Tope de altura (lo calcula la IA según la situación: ai/Height.js) y pausa entre subidas,
        // para no acabar en una torre al cielo
        const upNow = pz - World.heightAt(p.x, p.y);
        const capH = p._heightCap ?? Infinity;
        if (!P && !p._bf && committed && d < 7 && d > 0.8 && wantsHeight && aggressive && sumMats(p) >= 30 && upNow < capH - LEVEL_H * 0.5 && now >= (p._pushCd || 0)) {
            P = p._push = { target: threat, dir: dirToward(p, threat), base: B, steps: 0, until: now + 9000 };
        }
        if (P) {
            if (P.steps >= 4 || pz > tz + LEVEL_H + 0.5 || d > 9 || upNow >= capH) { p._push = null; p._buildGoal = null; p._pushCd = now + 2500 + Math.random() * 2500; }
            else {
                const [dx, dy] = DIRS[P.dir];
                const L = feetLvl(pz, B);
                const nx = gx + dx, ny = gy + dy;
                if (Math.random() < (1 - stat(p, 'movement')) * 0.04) { p._push = null; p._buildGoal = null; act(p, 'Pierde la rampa', now); cooldown(500); return; }
                // Ir a lo alto de la rampa que tiene delante
                p._buildGoal = { x: (nx + 0.5 + dx * 0.4) * TILE, y: (ny + 0.5 + dy * 0.4) * TILE, until: now + 1500 };
                act(p, 'Rampeando', now);
                if (!has(match, 'ramp', nx, ny, L, 0, B) && !has(match, 'cone', nx, ny, L, 0, B)) {
                    const mat = pickMat(p, 'fight', phase);
                    if (mat && place(match, p, 'ramp', nx, ny, L, P.dir, mat, P.base, now)) {
                        P.steps++;
                        // Suelo bajo la rampa para que no se caiga tan fácil (si hay materiales)
                        const m2 = pickMat(p, 'fight', phase);
                        if (m2 && B + L * LEVEL_H > World.heightAt((nx + 0.5) * TILE, (ny + 0.5) * TILE) + 0.5) place(match, p, 'floor', nx, ny, L, 0, m2, P.base, now);
                        const m3 = skill > 0.55 && pickMat(p, 'fight', phase);
                        if (m3) place(match, p, 'wall', nx, ny, L, P.dir, m3, P.base, now);
                        cooldown(220);
                    } else if (!mat) {
                        p._push = null; p._buildGoal = null;
                    }
                }
                return;
            }
        }
    } else if (p._push) {
        p._push = null; p._buildGoal = null;
    }

    // Subir un piso: rampa (con suelo debajo si va en el aire) en la casilla de delante y a lo alto de ella.
    // Devuelve false si no le quedan materiales.
    const climbStep = (b, label) => {
        if (b.climbDir === undefined) b.climbDir = Math.floor(Math.random() * 4);
        const [dx, dy] = DIRS[b.climbDir];
        const L = feetLvl(pz, B), nx = gx + dx, ny = gy + dy;
        p._buildGoal = { x: (nx + 0.5 + dx * 0.4) * TILE, y: (ny + 0.5 + dy * 0.4) * TILE, until: now + 1500 };
        p.isBoxed = false;
        act(p, label, now);
        if (!has(match, 'ramp', nx, ny, L, 0, B)) {
            const mat = pickMat(p, 'fight', phase);
            if (!mat) return false;
            if (place(match, p, 'ramp', nx, ny, L, b.climbDir, mat, B, now)) {
                const m2 = pickMat(p, 'box', phase);
                if (m2 && B + L * LEVEL_H > World.heightAt((nx + 0.5) * TILE, (ny + 0.5) * TILE) + 0.5) place(match, p, 'floor', nx, ny, L, 0, m2, B, now);
                cooldown(260);
            } else b.climbDir = (b.climbDir + 1) % 4; // no cabe: prueba otro lado
        }
        return true;
    };
    const ground = World.heightAt(p.x, p.y);

    // 4b) SURGE: posición para dar balas desde arriba. En una montaña, un cubo (paredes) con una
    // rampa dentro para asomarse por encima; en llano, una torre de 2-3 pisos. El lado que mira
    // al rival se deja abierto para poder disparar.
    if (goalType === 'SURGE_POS' && p._surgePerch && p.brain.perch && !p.inStorm) {
        const b = p.brain;
        const hill = !!(b.perch && b.perch.hill);
        const levelsUp = Math.round((pz - ground) / LEVEL_H);
        const wantUp = hill ? 0 : b.perch.floors ?? 2 + (skill > 0.7 ? 1 : 0);   // (floors: ai/Surge.js)
        if (levelsUp < wantUp && sumMats(p) > 90 && pz - ground < (p._heightCap ?? Infinity)) { climbStep(b, 'Torre para el surge'); return; }
        p._buildGoal = null;
        // El cubo / lo alto de la torre se fija donde empieza (la rampa le sube y no debe
        // ponerse a hacer otro cubo un piso más arriba)
        if (!b.perch.top) {
            const e0 = knownNear(match, p, 15);
            b.perch.top = { gx, gy, L: feetLvl(pz, B), lvl: bodyLvl(pz, B), front: e0 ? dirToward(p, e0) : (b.climbDir || 0) };
        }
        const T = b.perch.top;
        if (T.gx !== gx || T.gy !== gy) return;
        if (levelsUp > 0 && !has(match, 'floor', gx, gy, T.L, 0, B) && !has(match, 'ramp', gx, gy, T.L - 1, 0, B) && !hill) {
            const mat = pickMat(p, 'box', phase);
            if (mat && place(match, p, 'floor', gx, gy, T.L, 0, mat, B, now)) { act(p, 'Suelo', now); cooldown(150); }
            return;
        }
        const front = T.front;
        for (const dir of [(front + 2) % 4, (front + 1) % 4, (front + 3) % 4]) {
            if (!has(match, 'wall', gx, gy, T.lvl, dir, B)) {
                const mat = pickMat(p, 'box', phase);
                if (mat && place(match, p, 'wall', gx, gy, T.lvl, dir, mat, B, now)) { act(p, hill ? 'Cubo para el surge' : 'Paredes de la torre', now); cooldown(150); }
                return;
            }
        }
        // En la montaña: rampa dentro del cubo mirando al rival, para disparar desde arriba
        if (hill && !has(match, 'ramp', gx, gy, T.L, 0, B)) {
            const mat = pickMat(p, 'fight', phase);
            if (mat && place(match, p, 'ramp', gx, gy, T.L, front, mat, B, now)) { act(p, 'Rampa para asomarse', now); cooldown(200); }
        }
        return;
    }

    // 5) FINAL: CAPAS. El que juega alto (agresivo y/o buen posicionamiento) sube 2-3 pisos con
    // rampas y se encaja arriba; el que juega abajo se queda en el suelo dentro de su caja.
    if (phase >= 4 && goalType === 'HOLD' && !threat && !p.inStorm) {
        const b = p.brain;
        if (b.playHigh === undefined) b.playHigh = agr * 0.5 + stat(p, 'positioning') * 0.5 + (Math.random() - 0.5) * 0.3 > 0.52;
        const levelsUp = Math.round((pz - ground) / LEVEL_H);
        const wantUp = b.playHigh ? 2 + (stat(p, 'positioning') > 0.7 ? 1 : 0) : 0;
        if (levelsUp < wantUp && sumMats(p) > Math.max(120, p._matReserve || 0) && pz - ground < (p._heightCap ?? Infinity)) {
            if (!climbStep(b, 'Subiendo capas')) b.playHigh = false;
            return;
        }
        // Ya está a su altura: suelo bajo los pies (en lo alto de la rampa) y a encajarse
        p._buildGoal = null;
        if (levelsUp > 0 && !has(match, 'floor', gx, gy, feetLvl(pz, B), 0, B) && !has(match, 'ramp', gx, gy, feetLvl(pz, B) - 1, 0, B)) {
            const mat = pickMat(p, 'box', phase);
            if (mat && place(match, p, 'floor', gx, gy, feetLvl(pz, B), 0, mat, B, now)) { act(p, 'Suelo', now); cooldown(150); return; }
        }
        p.isBoxed = true;
        p.boxTimer = Math.max(p.boxTimer || 0, 1500);
    }

    // 6) TARP ALTO: si va por encima de construcciones, suelo delante para no caerse
    const vmag = Math.hypot(p.vx || 0, p.vy || 0);
    // (si caer no le hace daño y no hay nadie cerca, se deja caer: no gasta materiales por gastar)
    if (pz > ground + 2.5 && vmag > 0.01 && !World.isIndoor(p.x, p.y) && Thrift.may(match, p, now, pz - ground > 9 ? 0.5 : 1)) {   // (muy alto, por debajo de su reserva: solo con alguien cerca; si no, baja con rampas: ai/Height.js)   // (no en los pisos de arriba de una casa)
        const ax = p.x + (p.vx / vmag) * TILE * 0.8, ay = p.y + (p.vy / vmag) * TILE * 0.8;
        const ngx = tileOf(ax), ngy = tileOf(ay), L = feetLvl(pz, B);
        if ((ngx !== gx || ngy !== gy) && !has(match, 'floor', ngx, ngy, L, 0, B) && !has(match, 'ramp', ngx, ngy, L, 0, B) && !has(match, 'ramp', ngx, ngy, L - 1, 0, B)) {
            const mat = pickMat(p, 'fight', phase);
            // (muy por encima del tope de altura, p. ej. cruzando un valle: el tarp va bajando en rampa)
            if (mat && L >= 1 && pz - ground > (p._heightCap ?? Infinity) + LEVEL_H) {
                const d = Math.abs(p.vx) > Math.abs(p.vy) ? (p.vx > 0 ? 1 : 3) : (p.vy > 0 ? 2 : 0);
                if (!has(match, 'ramp', ngx, ngy, L - 1, 0, B) && place(match, p, 'ramp', ngx, ngy, L - 1, (d + 2) % 4, mat, B, now)) { act(p, 'Tarp bajando', now); cooldown(120); return; }
            }
            if (mat && place(match, p, 'floor', ngx, ngy, L, 0, mat, B, now)) { act(p, 'Tarp', now); cooldown(120); return; }
        }
    }

    // 7) TARP al rotar al final: pared hacia el rival más cercano y/o techo si están arriba
    if (phase >= 4 && !p.inStorm && Math.hypot(p.vx || 0, p.vy || 0) > 0.012) {
        const e = knownNear(match, p, 11);
        const key = tKey(gx, gy);
        // (solo si le están disparando o ese rival le ve de cerca: tapar cada casilla "por si acaso"
        // le vaciaba los materiales para el final)
        const shotAt = p.lastThreat && now - (p.lastThreatTime || 0) < 1500;
        // (sin que le disparen, solo por encima de su reserva para el final)
        if (e && p._tarpTile !== key && (shotAt || (Math.hypot(e.x - p.x, e.y - p.y) < 4.5 && Thrift.may(match, p, now))) && World.hasLineOfSight(e.x, e.y, p.x, p.y)) {
            p._tarpTile = key;
            const rotS = stat(p, 'positioning');
            if (Math.random() > 0.30 + skill * 0.45 + rotS * 0.20) return;
            const lvl = bodyLvl(pz, B);
            const dir = dirToward(p, e);
            const mat = pickMat(p, 'fight', phase);
            if (mat && !has(match, 'wall', gx, gy, lvl, dir, B) && place(match, p, 'wall', gx, gy, lvl, dir, mat, B, now)) {
                act(p, 'Tarp defensivo', now);
                cooldown(140);
                return;
            }
            // Si el rival está en high ground, colocar suelo/techo encima
            if (zOf(e) > pz + 2.5 && !has(match, 'floor', gx, gy, lvl + 1, 0, B)) {
                const m2 = pickMat(p, 'box', phase);
                if (m2 && place(match, p, 'floor', gx, gy, lvl + 1, 0, m2, B, now)) {
                    act(p, 'Tarp techo', now);
                    cooldown(140);
                    return;
                }
            }
        }
    }
}

