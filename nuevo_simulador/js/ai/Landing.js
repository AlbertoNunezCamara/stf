// =============================================================================
// Landing.js — cómo cae cada bot desde el dirigible
// -----------------------------------------------------------------------------
// Caer bien es saltar en el punto justo, ir plano solo lo imprescindible, picar y abrir el ala delta
// lo más tarde posible (se abre sola a GLIDER_AT m del suelo). El que no se lo ha preparado
// salta antes o después de tiempo, va plano de más y llega alto encima de su sitio, abre el ala pronto
// (y a veces no se acuerda de guardarla) y cae al lado.
// El bueno sabe además a dónde va: la azotea o la puerta que antes le dejan en su primer cofre, en línea
// recta, y ensaya la caída (con la física de verdad) para clavar el salto.
// Depende sobre todo de preparation y algo de movement. La física es la del jugador (Human.dropStep),
// con sus mismas velocidades: aquí solo se decide.
// =============================================================================
import * as Builds from '../Builds.js';
import { World } from '../World.js';
import * as Early from './Early.js';
import { BUS_ALT, gliderAt, FALL, dropStep } from '../play/Human.js';

const S = 8;                       // m por unidad de mapa
const TICKS = 20;                  // el dirigible avanza bus.speed por tick de 50 ms
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;   // -1..1, casi siempre cerca de 0

export function skill(p) {
    return clamp(Builds.stat(p, 'preparation') * 0.75 + Builds.stat(p, 'movement') * 0.25);
}

// Segundos de caída hasta un sitio a D m en horizontal, haciéndolo bien (plano lo justo y picar)
function fallTime(D, at) {
    const h = BUS_ALT - at, dive = h / FALL.DIVE_V;
    const near = dive * FALL.DIVE_H + at / FALL.GLIDE_V * FALL.GLIDE_H * 0.7;
    const flat = Math.max(0, D - near) / (FALL.SKY_H - FALL.SKY_V / FALL.DIVE_V * FALL.DIVE_H);
    return flat + Math.max(0, h - flat * FALL.SKY_V) / FALL.DIVE_V + at / FALL.GLIDE_V;
}

// ---------- a dónde cae ----------
// Sitios desde los que llega antes a un cofre suyo: al lado (si está fuera), en la puerta de la casa o en
// la azotea (rompe la losa y cae dentro). Cuenta todo: caída, andar por dentro y picar. De mejor a peor.
const WALK = 1;                    // u/s
const DIG = (p, q) => q.hp / ((q.mat === 'wood' ? 86 : q.mat === 'metal' ? 75 : 80) * (1 + Builds.stat(p, 'resources') * 0.4)) + 0.7;   // s: romperla y caer (Breaks.farmTick)
// Altura del suelo de la última planta
const topOf = (B) => {
    if (B._top === undefined) Object.defineProperty(B, '_top', { value: Math.max(...B.nav.nodes.map(n => n.z)), enumerable: false });
    return B._top;
};
// Losa de azotea que queda bajo (x, y), si se puede uno posar en ella (sin tejado inclinado encima)
export function roofTile(B, x, y) {
    if (!B || World.buildingAt(x, y) !== B || World.solidSurfaceAt(x, y, 1e6) > -1e6) return null;
    const gx = Builds.tileOf(x), gy = Builds.tileOf(y);
    let top = null;
    const ghost = World._curMatch?._ghost;
    for (const q of Builds.piecesAt(World.mapMatch, gx, gy)) if (q.static && q.kind === 'floor' && q.gx === gx && q.gy === gy && q.hp > 0 && !(ghost && ghost.get(q) <= 0) && (!top || Builds.bottomOf(q) > Builds.bottomOf(top))) top = q;
    if (!top) return null;
    return Builds.bottomOf(top) > topOf(B) + 1.5 ? top : null;       // (la de encima de la última planta, no un hueco)
}
function targets(match, p, s) {
    const bus = match.bus, bx = bus.endX - bus.startX, by = bus.endY - bus.startY, taken = new Set(), out = [];
    for (const o of match.alivePlayers) if (o !== p && o._landChest) taken.add(o._landChest);
    const chests = match.chests.filter(c => !c.opened && Early.mine(p, c));
    const air = (x, y) => {                                        // s desde que empieza la partida hasta el suelo
        let t = Infinity;
        for (let q = 0.06; q <= 0.94; q += 0.04) t = Math.min(t, q / (bus.speed * TICKS) + fallTime(Math.hypot(bus.startX + bx * q - x, bus.startY + by * q - y) * S, gliderAt(p)));
        return t;
    };
    const airOf = new Map();                                       // (una vez por casa: dentro de una apenas cambia)
    for (const c of chests) {
        if (taken.has(c)) continue;
        const B = World.buildingAt(c.x, c.y), noise = () => (Math.random() - 0.5) * (1 - s) * 8;
        let more = 0;                                              // (mejor donde haya más de uno a mano)
        for (const o of chests) if (o !== c && !taken.has(o) && (B ? World.buildingAt(o.x, o.y) === B : Math.hypot(o.x - c.x, o.y - c.y) < 1.5)) more++;
        const base = -Math.min(4, more) * s;
        if (!B) { out.push({ c, x: c.x + (Math.random() - 0.5) * 0.2, y: c.y + (Math.random() - 0.5) * 0.2, v: air(c.x, c.y) + base + noise() }); continue; }
        if (!airOf.has(B)) airOf.set(B, air(c.x, c.y));
        const t = airOf.get(B), N = B.nav.nodes, node = World._bNode(B, c.x, c.y, c.z);
        for (const d of B.nav.doors) out.push({ c, B, door: d, x: d.out[0], y: d.out[1], v: t + (0.6 + Early.inside(B, node)[d.node]) / WALK + base + noise() });
        if (s < 0.5) continue;                                     // (posarse en una azotea y entrar por arriba hay que saber hacerlo)
        const g = World.heightAt(c.x, c.y);
        for (const n of N) {
            if (n.z < c.z - 0.5 || Math.hypot(n.x - c.x, n.y - c.y) > 1.2) continue;
            const q = roofTile(B, n.x, n.y);
            if (!q || n.z < topOf(B) - 0.5) continue;
            const z = Builds.bottomOf(q) + 0.2, dig = DIG(p, q);
            out.push({ c, B, roof: q, z, x: n.x, y: n.y, v: t - (z - g) / FALL.GLIDE_V + dig + (0.2 + Early.inside(B, node)[N.indexOf(n)]) / WALK + base + noise() });
        }
    }
    return out.filter(o => isFinite(o.v)).sort((a, b) => a.v - b.v);
}

// ---------- la caída, ensayada ----------
// Se tira en su cabeza desde el punto q del recorrido, con la misma física (Human.dropStep) y sus mismos fallos
function rehearse(match, p, L, q, solid) {
    const bus = match.bus, auto = World.autoDoors;
    const d = {
        isHuman: true, alive: true, id: p.id, team: p.team, gliderAt: p.gliderAt, isFlying: true, airZ: BUS_ALT, _airV: null, wantGlider: false,
        x: bus.startX + (bus.endX - bus.startX) * q, y: bus.startY + (bus.endY - bus.startY) * q,
        finalTargetX: p.finalTargetX, finalTargetY: p.finalTargetY, _land: { ...L, solid }
    };
    World.autoDoors = false;       // (pensarlo no abre puertas)
    let t = 0;
    try {
        for (; t < 60; t += 0.05) {
            steer(d, t * 1000 + 1);
            if (dropStep(d, 0.05, null, solid ? match : null) || (L.z !== undefined && d.airZ <= L.z + 0.2)) break;
        }
    } finally { World.autoDoors = auto; }
    return { t: q / (bus.speed * TICKS) + t, x: d.x, y: d.y, z: d.airZ, off: Math.hypot(d.x - p.finalTargetX, d.y - p.finalTargetY) };
}
// El mejor momento para saltar: a ojo primero y, los que se lo preparan, afinado ensayando la caída
function bestJump(match, p, L, s) {
    const bus = match.bus, bx = bus.endX - bus.startX, by = bus.endY - bus.startY;
    const over = (q) => { const x = bus.startX + bx * q, y = bus.startY + by * q; return x > 1 && x < 99 && y > 1 && y < 99; };   // (encima del mapa, como el jugador)
    let best = p.jumpProgress, bt = Infinity;
    for (let q = 0.02; q <= 0.95; q += 0.01) {
        if (!over(q) || q <= bus.progress) continue;
        const t = q / (bus.speed * TICKS) + fallTime(Math.hypot(bus.startX + bx * q - p.finalTargetX, bus.startY + by * q - p.finalTargetY) * S, gliderAt(p));
        if (t < bt) { bt = t; best = q; }
    }
    if (s < 0.6 || !World.ready) return best;
    const step = bus.speed, cost = (q) => { const r = rehearse(match, p, L, q, false); return r.t + r.off * 1.5; };
    best = Math.round(best / step) * step;
    let bc = Infinity, q0 = best;
    const tryQ = (q) => { if (!over(q) || q <= bus.progress) return; const c = cost(q); if (c < bc - 0.01) { bc = c; best = q; } };
    for (let i = -5; i <= 5; i++) tryQ(q0 + i * 2 * step);
    for (const g of [1, 0.75, 0.6]) { const was = L.glide; L.glide = g; const c = cost(best); if (c < bc - 0.01) bc = c; else L.glide = was; }
    q0 = best; for (const i of [-1, 1]) tryQ(q0 + i * step);
    return best;
}

// Una vez, en el dirigible: a dónde va, cuándo salta y qué fallos va a tener. false: aún no le toca pensarlo
export function plan(match, p) {
    const bus = match.bus, s = skill(p), bad = Math.min(1, 1.6 * Math.pow(1 - s, 1.5));   // (los mejores, casi sin fallos)
    if (World.ready) {
        if (!match._chestsPlaced) return false;
        // (cada uno en su momento, que ensayar cuesta: todos a la vez daban un tirón)
        const D = match._dropQ || (match._dropQ = { at: 0, n: 0 }), now = Date.now();
        if (D.at !== now) { D.at = now; D.n = 0; }
        if (D.n >= Math.ceil(match.participants.length / 12)) return false;
        D.n++;
    }
    // Abrir el ala antes de tiempo: los malos, muchas veces y muy arriba
    const early = Math.random() < bad * 1.1;
    const a = Math.random() * Math.PI * 2, miss = Math.abs(gauss()) * bad;
    const L = {
        x: 0, y: 0,
        dive: 1, glide: 0.85, kp: 0.7 + s * 0.5,                         // (perfecto: solo plano lo que le falta, planea hasta el sitio)
        openAt: 0, closeIn: Math.random() < 0.2 + s * 0.7 ? 1200 + bad * 2500 : Infinity, openT: 0,   // se da cuenta y la guarda (o no)
        ox: 0, oy: 0, fixAt: gliderAt(p) * 0.5 + s * 200, off: 0, a,
    };
    const errors = {
        dive: clamp(1 - bad * (0.3 + Math.random() * 0.7), 0.2, 1),      // <1: sigue plano cuando ya tocaba picar
        openAt: early ? gliderAt(p) + 15 + Math.random() * 110 * bad : 0,
        ox: Math.cos(a) * miss * 5, oy: Math.sin(a) * miss * 5,          // apunta mal desde arriba y lo corrige a fixAt
        off: miss * 1.4,                                                 // lo que se queda sin corregir (unidades)
    };
    const late = gauss() * bad * 0.22, follow = !(p.jumpProgress > 0);   // (follow: salta detrás de su compañero humano)
    // El que se sabe el spot trae pensado el sitio exacto; el que no, cae donde sea dentro de su zona
    const list = World.ready && World.buildings && p.spot && Math.random() <= Builds.stat(p, 'preparation') ? targets(match, p, s) : [];
    let ok = null;
    for (const T of list.slice(0, 4)) {
        p.finalTargetX = L.tx = T.x; p.finalTargetY = L.ty = T.y; L.z = T.z; L.glide = 0.85;
        const q = bestJump(match, p, L, s), jump = clamp(q + late, 0.02, 0.95);
        const r = rehearse(match, p, { ...L, ...errors }, jump, true);   // (con sus fallos y sin atravesar nada: ¿llega?)
        const good = T.roof ? !!roofTile(T.B, r.x, r.y) && Math.abs(r.z - T.z) < 0.6 : r.z < World.heightAt(r.x, r.y) + 0.5;
        if (good || T === list[0]) ok = { T, jump, glide: L.glide, solid: good };
        if (good) break;
    }
    if (ok && !ok.solid && ok.T.roof) ok = null;                     // (no le sale entrar por arriba)
    if (!ok && list.length) { const T = list.find(o => !o.roof); if (T) ok = { T, jump: null, glide: 0.85, solid: false }; }
    if (ok) {
        const T = ok.T;
        p.finalTargetX = p.targetX = L.tx = T.x; p.finalTargetY = p.targetY = L.ty = T.y;
        L.z = T.z; L.glide = ok.glide; L.solid = ok.solid; L.roof = !!T.roof; L.kind = T.roof ? 'azotea' : T.door ? 'puerta' : 'cofre';
        p._landChest = T.c; p._landingSnapped = true;
    } else { L.z = undefined; L.tx = p.finalTargetX; L.ty = p.finalTargetY; }
    const jump = ok && ok.jump !== null ? ok.jump : clamp(bestJump(match, p, L, s) + late, 0.02, 0.95);
    if (!follow) p.jumpProgress = Math.max(bus.progress, jump - 0.001);
    p._land = Object.assign(L, errors);
    return true;
}

// En la azotea: pica la losa que pisa hasta caer dentro (si ahí no se puede, se mueve a la de al lado).
// true: está en ello
export function breakIn(p, now) {
    const R = p._roofIn;
    if (!R) return false;
    const B = World.buildingAt(p.x, p.y), z = p.z ?? 0;
    if (now > R.until || p.isKnocked || z < topOf(R.B) + 1.5) {       // (dentro, o cayendo a dentro)
        p._roofIn = null; p._farm = null; p.isFarming = false;
        return false;
    }
    if (p._fall) return true;
    p.shootTarget = null; p.vx = p.vy = 0; p.intent = 'Looting';
    const q = B === R.B ? roofTile(B, p.x, p.y) : null;
    if (!q) {
        let to = null, bd = Infinity;
        for (const n of R.B.nav.nodes) {
            const d = Math.hypot(n.x - p.x, n.y - p.y);
            if (n.z > topOf(R.B) - 0.5 && d < bd && roofTile(R.B, n.x, n.y)) { bd = d; to = n; }
        }
        p.isFarming = false; p._farm = null;
        if (!to) { p._roofIn = null; return false; }
        const k = Math.min(1, 0.05 / (bd || 1));
        p.x += (to.x - p.x) * k; p.y += (to.y - p.y) * k; p.rotation = Math.atan2(to.y - p.y, to.x - p.x);
        return true;
    }
    p.isFarming = true;
    if (!p._farm || p._farm.piece !== q) p._farm = { piece: q, mat: q.mat, until: R.until };
    p.lastDecision = p.buildAction = 'Entra por la azotea'; p.buildActionAt = now;
    return true;
}
export function landed(p, now) {
    const L = p._land, B = L && L.solid ? World.buildingAt(p.x, p.y) : null;
    if (!B || p.airZ < World.heightAt(p.x, p.y) + 3) return false;
    topOf(B);
    p._roofIn = { B, until: now + 20000 };
    return true;
}

// Cada tick en el aire, antes de Human.dropStep: hacia dónde va y si lleva el ala abierta
export function steer(p, now) {
    const L = p._land;
    if (!L) return;
    if (L.tx !== undefined && Math.hypot(p.finalTargetX - L.tx, p.finalTargetY - L.ty) > 0.01) { L.tx = undefined; L.z = undefined; L.solid = L.roof = false; }   // (le cambian el sitio: va con su compañero)
    const g = World.ready ? World.heightAt(p.x, p.y) : 0, h = p.airZ - g;
    let x = p.finalTargetX + Math.cos(L.a) * L.off, y = p.finalTargetY + Math.sin(L.a) * L.off;
    if (h > L.fixAt) { x += L.ox; y += L.oy; }
    L.x = clamp(x, 1, 99); L.y = clamp(y, 1, 99);
    if (L.openAt && h < L.openAt) {
        if (!L.openT) L.openT = now;
        p.wantGlider = now - L.openT < L.closeIn;
    }
}
