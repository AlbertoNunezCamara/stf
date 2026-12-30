// =============================================================================
// Landing.js — cómo cae cada bot desde el dirigible
// -----------------------------------------------------------------------------
// Caer bien es saltar en el punto justo y, cerca, caer en vertical y abrir el ala delta lo más tarde posible
// (se abre sola a Human.gliderAt(p) m del suelo); lejos, abrirla pronto y guardarla en cuanto se llega
// cayendo (Human.botFly). El que no se lo ha preparado
// salta antes o después de tiempo, planea de más y llega alto encima de su sitio, abre el ala pronto
// (y a veces no se acuerda de guardarla) y cae al lado.
// El bueno sabe además a dónde va: la azotea o la puerta que antes le dejan en su primer cofre, en línea
// recta, y ensaya la caída (con la física de verdad) para clavar el salto.
// Y mientras baja mira quién más va hacia allí: si le van a quitar el cofre o hay demasiada gente, se va a otro
// cofre o deja el spot (lookDown).
// Depende sobre todo de preparation y algo de movement. La física es la del jugador (Human.dropStep),
// con sus mismas velocidades: aquí solo se decide.
// =============================================================================
import * as Builds from '../Builds.js';
import * as Cloak from '../Cloak.js';
import * as LongGun from './LongGun.js';
import { World } from '../World.js';
import * as Early from './Early.js';
import * as Calm from './Calm.js';
import { dropFrom, dropOk } from '../bus.js';
import { BUS_ALT, gliderAt, FALL, dropStep } from '../play/Human.js';
import * as Loot from '../Loot.js';
import * as Reload from '../Reload.js';
import * as Surge from './Surge.js';
import * as Phase from './Phase.js';

const S = 8;                       // m por unidad de mapa
const TICKS = 20;                  // el dirigible avanza bus.speed por tick de 50 ms
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;   // -1..1, casi siempre cerca de 0

export function skill(p) {
    return clamp(Builds.stat(p, 'preparation') * 0.75 + Builds.stat(p, 'movement') * 0.25);
}

// Segundos de caída hasta un sitio a D m en horizontal, haciéndolo bien (los mismos pasos que Human.botFly: planear
// el último tramo, inclinarse menos en caída libre y, para lo que falte, el ala desde arriba)
export function fallTime(D, at, alt = BUS_ALT) {
    const F = FALL, free = Math.max(0, alt - at), gl = Math.min(alt, at), mix = (x, a, b, u, v) => u + (v - u) * clamp((x - a) / (b - a || 1));
    const last0 = gl / F.DOWN_V * F.DOWN_H, last1 = gl / F.GLIDE_V * F.GLIDE_H * 0.6, d0 = free / F.DIVE_V * F.DIVE_H, d1 = free / F.FWD_V * F.FWD_H;
    let t = mix(D, d0 + last0, d0 + last1, gl / F.DOWN_V, gl / F.GLIDE_V) + mix(D, d0 + last1, d1 + last1, free / F.DIVE_V, free / F.FWD_V);   // (lo que tarda en coger velocidad se va con lo que tarda en frenar)
    const need = D - d1 - last1;
    if (need > 0) {
        const per = F.GLIDE_H / F.GLIDE_V - F.FWD_H / F.FWD_V, y = Math.min(free, need / per);         // m de altura que gasta con el ala
        t += y / F.GLIDE_V - y / F.FWD_V + (need - y * per) / S;                       // (y si ni así llega, andando)
    }
    return t;
}

// ---------- a dónde cae ----------
// Sitios desde los que llega antes a un cofre suyo: al lado (si está fuera), en la puerta de la casa o en
// la azotea (rompe la losa y cae dentro). Cuenta todo: caída, andar por dentro y picar. De mejor a peor.
const WALK = 0.8;                  // u/s
// s que se ahorra por posarse h m más arriba (lo que se planea cerca del suelo es lo lento)
const saved = (p, h) => Math.min(h, gliderAt(p)) / FALL.DOWN_V + Math.max(0, h - gliderAt(p)) / FALL.DIVE_V;
const DIG = (p, q) => q.hp / (119 * (1.2 + Builds.stat(p, 'resources') * 0.5 + Builds.stat(p, 'aim') * 0.2)) + 0.7;   // s: romperla y caer (Breaks.farmTick)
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
    if (Builds.piecesAt(World.mapMatch, gx, gy).some(q => q.tj && q.hp > 0 && !(ghost && ghost.get(q) <= 0))) return null;   // (tejado en rampa)
    for (const q of Builds.piecesAt(World.mapMatch, gx, gy)) if (q.static && q.kind === 'floor' && q.gx === gx && q.gy === gy && q.hp > 0 && !(ghost && ghost.get(q) <= 0) && (!top || Builds.bottomOf(q) > Builds.bottomOf(top))) top = q;
    if (!top) return null;
    return Builds.bottomOf(top) > topOf(B) + 1.5 ? top : null;       // (la de encima de la última planta, no un hueco)
}
// (o: { chests, air } al reaparecer, que no hay dirigible: comeBack)
function targets(match, p, s, o) {
    const bus = match.bus, bx = bus.endX - bus.startX, by = bus.endY - bus.startY, taken = new Set(), out = [];
    for (const o of match.alivePlayers) if (o !== p && o._landChest) taken.add(o._landChest);
    const own = o ? null : Calm.side(match, p);                    // (se reparten el spot: cae en su lado)
    const chests = o ? o.chests : match.chests.filter(c => !c.opened && (own ? own.has(c) : Early.mine(p, c)));
    const air = o ? o.air : (x, y) => {                                        // s desde que empieza la partida hasta el suelo
        let t = Infinity;
        for (let q = bus.q0 ?? 0.06; q <= (bus.q1 ?? 0.94); q += 0.03) t = Math.min(t, q / (bus.speed * TICKS) + fallTime(Math.hypot(bus.startX + bx * q - x, bus.startY + by * q - y) * S, gliderAt(p)));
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
            out.push({ c, B, roof: q, z, x: n.x, y: n.y, v: t - saved(p, z - g) + dig + (0.2 + Early.inside(B, node)[N.indexOf(n)]) / WALK + base + noise() });
        }
    }
    return out.filter(o => isFinite(o.v)).sort((a, b) => a.v - b.v);
}

// ---------- la caída, ensayada ----------
// Se tira en su cabeza desde el punto q del recorrido, con la misma física (Human.dropStep) y sus mismos fallos
// (from: al reaparecer, desde donde está: { x, y, z, v })
function rehearse(match, p, L, q, solid, from = null) {
    const bus = match.bus, auto = World.autoDoors;
    const d = {
        isHuman: true, alive: true, id: p.id, team: p.team, gliderAt: p.gliderAt, isFlying: true, airZ: from ? from.z : BUS_ALT, _airV: from && from.v ? { ...from.v } : null, wantGlider: !!(from && from.open),
        x: from ? from.x : bus.startX + (bus.endX - bus.startX) * q, y: from ? from.y : bus.startY + (bus.endY - bus.startY) * q,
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
    return { t: (from ? 0 : q / (bus.speed * TICKS)) + t, x: d.x, y: d.y, z: d.airZ, off: Math.hypot(d.x - p.finalTargetX, d.y - p.finalTargetY) };
}
// El mejor momento para saltar: a ojo primero y, los que se lo preparan, afinado ensayando la caída
function bestJump(match, p, L, s) {
    const bus = match.bus, bx = bus.endX - bus.startX, by = bus.endY - bus.startY;
    const over = (q) => dropOk(bus, q);   // (sobre tierra, río o lago, como el jugador)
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
    for (const g of [0.95, 0.8, 0.45]) { const was = L.glide; L.glide = g; const c = cost(best); if (c < bc - 0.01) bc = c; else L.glide = was; }
    q0 = best; for (const i of [-1, 1]) tryQ(q0 + i * step);
    return best;
}

// A qué altura corrige lo que apuntaba mal. Con el ala muy abajo (Reload) casi no planea: tiene que verlo antes
const fixAt = (p, s) => gliderAt(p) * 0.5 + s * 200 + Math.max(0, 60 - gliderAt(p)) * 0.9;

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
        dive: 1, glide: 0.6, kp: 0.7 + s * 0.5,                         // (perfecto: el ala, solo lo que le falta; planea hasta el sitio)
        openAt: 0, closeIn: Math.random() < 0.2 + s * 0.7 ? 1200 + bad * 2500 : Infinity, openT: 0,   // se da cuenta y la guarda (o no)
        ox: 0, oy: 0, fixAt: fixAt(p, s), off: 0, a,
    };
    const errors = {
        dive: clamp(1 - bad * (0.3 + Math.random() * 0.7), 0.2, 1),      // <1: no se fía y sigue con el ala cuando ya llegaba cayendo
        openAt: early ? gliderAt(p) + 15 + Math.random() * 110 * bad : 0,
        ox: Math.cos(a) * miss * 5, oy: Math.sin(a) * miss * 5,          // apunta mal desde arriba y lo corrige a fixAt
        off: miss * 1.4,                                                 // lo que se queda sin corregir (unidades)
    };
    const late = gauss() * bad * 0.17, follow = !(p.jumpProgress > 0);   // (follow: salta detrás de su compañero humano)
    // El que se sabe el spot trae pensado el sitio exacto; el que no, cae donde sea dentro de su zona
    const list = World.ready && World.buildings && p.spot && Math.random() <= Builds.stat(p, 'preparation') ? targets(match, p, s) : [];
    let ok = null;
    for (const T of list.slice(0, 4)) {
        p.finalTargetX = L.tx = T.x; p.finalTargetY = L.ty = T.y; L.z = T.z; L.glide = 0.6;
        const q = bestJump(match, p, L, s), jump = dropFrom(bus, q + late);
        const r = rehearse(match, p, { ...L, ...errors }, jump, true);   // (con sus fallos y sin atravesar nada: ¿llega?)
        const good = T.roof ? !!roofTile(T.B, r.x, r.y) && Math.abs(r.z - T.z) < 0.6 : r.z < World.heightAt(r.x, r.y) + 0.5 && r.off < 0.7 + errors.off;
        if (good || T === list[0]) ok = { T, jump, glide: L.glide, solid: good };
        if (good) break;
    }
    if (ok && !ok.solid && ok.T.roof) ok = null;                     // (no le sale entrar por arriba)
    if (!ok && list.length) { const T = list.find(o => !o.roof); if (T) ok = { T, jump: null, glide: 0.6, solid: false }; }
    if (ok) {
        const T = ok.T;
        p.finalTargetX = p.targetX = L.tx = T.x; p.finalTargetY = p.targetY = L.ty = T.y;
        L.z = T.z; L.glide = ok.glide; L.solid = ok.solid; L.roof = !!T.roof; L.kind = T.roof ? 'azotea' : T.door ? 'puerta' : 'cofre';
        p._landChest = T.c; p._landingSnapped = true;
    } else { L.z = undefined; L.tx = p.finalTargetX; L.ty = p.finalTargetY; }
    const jump = ok && ok.jump !== null ? ok.jump : dropFrom(bus, bestJump(match, p, L, s) + late);
    if (!follow) p.jumpProgress = Math.max(bus.progress, jump - 0.001);
    p._land = Object.assign(L, errors);
    return true;
}

// ---------- al reaparecer (modo Reload) ----------
// Vuelve a caer sin nada pensado: desde arriba mira qué tiene debajo y elige. Cuenta lo que tarda en llegar,
// el botín que le hace falta (o lo que soltó al morir), los rivales que ve cerca, la zona que habrá cuando
// aterrice y, en dúos, dónde está su compañero. Menos fino que la caída inicial, que trae preparada.
// (mirar abajo sabe cualquiera: nadie baja de 0,3)
const improv = (p) => 0.3 + clamp(Builds.stat(p, 'gameSense') * 0.45 + Builds.stat(p, 'positioning') * 0.3 + Builds.stat(p, 'movement') * 0.25) * 0.55;
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const RANK = ['COMUN', 'ESPECIAL', 'SUPERESPECIAL', 'EPICO', 'LEGENDARIO', 'MITICO'];

// Lo que soltó al morir y aún le mejora (0: nada)
function ownLoot(match, p, d) {
    if (!d || !match.floorLoot) return 0;
    let v = 0;
    for (const it of match.floorLoot) {
        if (hyp(it.x, it.y, d.x, d.y) > 0.8) continue;
        const l = it.loot;
        if (LongGun.isGun(l.type)) {
            const mine = p.inventory[LongGun.slotOf(l.type)];
            v += mine && mine.type !== l.type ? (LongGun.better(p, l, mine) ? 1.1 : 0) : mine ? Math.max(0, RANK.indexOf(l.rarity) - RANK.indexOf(mine.rarity)) * 1.1 : 3;
        } else if (l.type === 'ITEM' && Loot.botWants(p, l)) v += 1.2;
        else if (l.type === 'MAT') v += Math.min(1, (l.count || 0) / 250);
    }
    return Math.min(8, v);
}

// Los rivales que ve desde el cielo (dentro de una casa, casi nunca), con dónde están ahora
function spotted(match, p, s) {
    const out = [];
    for (const q of match.alivePlayers) {
        if (q === p || (p.team != null && q.team === p.team) || q.inBus || q.isFlying || Cloak.hides(q, p, Date.now())) continue;
        const d = hyp(q.x, q.y, p.x, p.y);
        if (d > 22 || Math.random() > (0.6 + s * 0.5) * (World.isIndoor(q.x, q.y) ? 0.25 : 1)) continue;
        out.push(q);
    }
    return out;
}

function choose(match, p, s, died, alt) {
    const at = gliderAt(p), from = { x: p.x, y: p.y }, foes = spotted(match, p, s), mate = p.team ? p.teammate : null;
    const reach = Math.min(12, Math.max(4, (alt - at) / FALL.FWD_V * FALL.FWD_H / S)), ph = Phase.stage(match);
    const air = (x, y) => fallTime(hyp(x, y, from.x, from.y) * S, at, alt);
    const need = ph <= 1 ? 1 : ph <= 3 ? 0.6 : 0.12;               // (al final, el botín ya viene puesto)
    const sg = Surge.situation(match, p), hunt = sg.band === 'below' || (sg.on && sg.band === 'near');   // (le hace falta dar balas)
    const st = match.storm, eyeZ = 0.4 + s * 0.7;
    const T0 = air(from.x, from.y), path = [0, 1, 2, 3, 4].map(i => Reload.zoneIn(match, T0 * i / 4));   // (la zona, mientras baja)
    // Lo que tiene de malo un sitio (s de más)
    const cost = (x, y) => {
        const t = air(x, y), z = Reload.zoneIn(match, t + 25), out = hyp(x, y, z.x, z.y) - (z.r - 1);
        let v = out > 0 ? 4 + out * (2.5 + (st.dmgConfig || 1) * 0.5) : 0;
        // Y la vida que se deja antes: bajando por la tormenta y saliendo de ella a pie si cae fuera (con la zona
        // desplazándose, un sitio que luego queda dentro puede estar en plena tormenta al llegar)
        if (ph >= 3) {
            let secs = 0;
            for (let i = 1; i <= 4; i++) {
                const q = path[i], o = hyp(from.x + (x - from.x) * i / 4, from.y + (y - from.y) * i / 4, q.x, q.y) - q.r;
                if (o > -0.3) secs += t / 4 + (i === 4 ? 2 + Math.max(0, o) * 2 : 0);
            }
            v += Math.min(120, secs * (st.dmgConfig || 1)) * 0.3 * eyeZ;
        }
        v += Math.max(0, hyp(x, y, st.targetX, st.targetY) - st.targetRadius) * (ph >= 3 ? 0.5 : 0.12) * eyeZ;
        let near = 0;
        for (const q of foes) {
            const d = hyp(q.x, q.y, x, y);
            if (d < 6.5) v += (1 - d / 6.5) * 15 * eyeZ * (q.isKnocked ? 0.3 : 1);
            else if (hunt && d < 12) near = 1;
            else if (d < 12 && World.hasLineOfSight(q.x, q.y, x, y)) v += 1.6 * eyeZ;   // (a tiro y sin nada en medio)
        }
        if (hunt) v -= near * 2.5 * eyeZ;                          // (a tiro de fusil, no encima)
        if (mate && mate.alive) { const d = hyp(mate.x, mate.y, x, y); v += Math.max(0, d - 1.5) * 1.3 + (d > 6 ? 3 : 0); }
        return v;
    };
    const chests = match.chests.filter(c => !c.opened && hyp(c.x, c.y, from.x, from.y) < reach && Math.random() < 0.35 + s);
    const list = need > 0.2 && match._chestsPlaced ? targets(match, p, s, { chests, air }) : [];
    for (const o of list) o.v += cost(o.x, o.y) - need * 6;
    // Lo suyo, si le compensa volver
    const own = ownLoot(match, p, died);
    if (own > 1.5 && hyp(died.x, died.y, from.x, from.y) < reach * 1.6 && World.isWalkable(died.x, died.y))
        list.push({ own: true, x: died.x, y: died.y, v: air(died.x, died.y) + cost(died.x, died.y) - own + (Math.random() - 0.5) * (1 - s) * 6 });
    // Y si no, un sitio tranquilo: donde está o alrededor
    for (let i = 0; i <= 16; i++) {
        const a = i * 2.4, r = i ? Math.min(reach, 1 + i * 0.5) : 0, x = from.x + Math.cos(a) * r, y = from.y + Math.sin(a) * r;
        if (i && (!World.isWalkable(x, y) || World.isWater(x, y) || World.isIndoor(x, y))) continue;
        list.push({ x, y, v: air(x, y) + cost(x, y) + (Math.random() - 0.5) * (1 - s) * 5 });
    }
    return list.sort((a, b) => a.v - b.v);
}

// Reload.comeBack lo llama con el bot ya en el cielo. died: dónde murió
export function comeBack(match, p, died) {
    p._land = null; p._landChest = null;
    if (p.brain) { p.brain.lr = null; p.brain.choice = null; }     // (la ruta de loot, desde donde caiga)
    if (!World.ready) return;
    aim(match, p, died, false);
}
function aim(match, p, died, again) {
    const s = improv(p), bad = Math.min(1, 0.06 + 1.3 * Math.pow(1 - s, 1.6)), a = Math.random() * Math.PI * 2, miss = Math.abs(gauss()) * bad;
    const alt = p.airZ, from = { x: p.x, y: p.y, z: alt, v: p._airV, open: p.wantGlider };
    const errors = {
        dive: clamp(1 - bad * (0.2 + Math.random() * 0.6), 0.2, 1), openAt: !again && Math.random() < bad * 0.6 ? gliderAt(p) + 10 + Math.random() * 70 * bad : 0,
        ox: again ? 0 : Math.cos(a) * miss * 4, oy: again ? 0 : Math.sin(a) * miss * 4, off: miss * 1.2,
    };
    const L = { x: 0, y: 0, dive: 1, glide: 0.6, kp: 0.7 + s * 0.5, openAt: 0, closeIn: 1200 + bad * 2500, openT: 0, ox: 0, oy: 0, fixAt: fixAt(p, s), off: 0, a, back: true, seen: again, died };
    go(match, p, s, choose(match, p, s, died, alt), L, errors, from);
}
// Se va al mejor sitio de la lista al que le salga llegar
function go(match, p, s, list, L, errors, from) {
    let T = null, solid = false;
    for (const o of list.slice(0, 4)) {
        p.finalTargetX = L.tx = o.x; p.finalTargetY = L.ty = o.y; L.z = o.z;
        const r = rehearse(match, p, { ...L, ...errors }, 0, true, from);
        const good = o.roof ? !!roofTile(o.B, r.x, r.y) && Math.abs(r.z - o.z) < 0.6 : r.z < World.heightAt(r.x, r.y) + 0.5 && r.off < 2.5;
        if (good || (!T && !o.roof)) { T = o; solid = good; }
        if (good) break;
    }
    if (!T) T = list.find(o => !o.roof) || { x: p.x, y: p.y };
    p.finalTargetX = p.targetX = L.tx = T.x; p.finalTargetY = p.targetY = L.ty = T.y;
    L.z = T.z; L.solid = solid; L.roof = !!T.roof;
    L.kind = T.own ? 'lo suyo' : T.roof ? 'azotea' : T.door ? 'puerta' : T.c ? 'cofre' : 'sitio';
    p._landChest = T.c || null; p._landingSnapped = true;
    p._land = Object.assign(L, errors);
}
// ---------- cambiar de sitio en el aire ----------
// Quién va a estar por ahí abajo, visto desde arriba: los que ya están en el suelo y los que caen, con lo que se ve de
// ellos (dónde están y hacia dónde van, no a dónde piensan ir). eta(x, y): s que tardarían en estar en ese sitio
function rivals(match, p, s) {
    const out = [], g = (x, y) => World.heightAt(x, y);
    for (const q of match.alivePlayers) {
        if (q === p || (p.team != null && q.team === p.team) || q.inBus || q.isKnocked || Cloak.hides(q, p, Date.now())) continue;
        const d0 = hyp(q.x, q.y, p.x, p.y);
        if (d0 > 45 || Math.random() > (0.65 + s * 0.4) * (q.isFlying ? 1 : World.isIndoor(q.x, q.y) ? 0.25 : 1 - d0 / 90)) continue;
        const v = q._airV, h = q.isFlying ? q.airZ - g(q.x, q.y) : 0;
        const ahead = v && v.z < -1 ? Math.min(7, h / -v.z) / S : 0;             // (7 s de su rumbo, como mucho)
        out.push({ q, x: q.x + (v ? v.x * ahead : 0), y: q.y + (v ? v.y * ahead : 0), eta: (x, y) => q.isFlying ? fallTime(hyp(q.x, q.y, x, y) * S, gliderAt(q), h) : hyp(q.x, q.y, x, y) / WALK });
    }
    return out;
}
// Lo que se juega yendo a ese sitio (s de más), y quién se le adelanta
function crowd(p, R, x, y, mine) {
    const agr = Builds.stat(p, 'aggression') * 0.6 + Builds.stat(p, 'fightPick') * 0.4;
    let v = 0, first = null;
    for (const r of R) {
        const d = hyp(r.x, r.y, x, y);
        if (d > 5) continue;
        const t = r.eta(x, y), better = clamp(((r.q.ovr || 50) - (p.ovr || 50)) / 50, -0.6, 1);
        if (d < 1.6 && t < mine - 0.4) { if (!first || t < first.t) first = { q: r.q, t }; v += 6; }   // (abre él el cofre y coge el arma)
        v += (1 - d / 6) * (2.2 + better * 2.5) * (1.35 - agr) * (t < mine + 1 ? 1.5 : 0.7);
    }
    return { v, first };
}
// Cada segundo más o menos, según lo atento que sea: ¿sigue valiendo la pena su sitio? Si no, a otro cofre de su spot o,
// si allí hay demasiada gente, a donde no vaya nadie y le dé tiempo a llegar
function lookDown(match, p, now) {
    const L = p._land, s = improv(p), alt = p.airZ - World.heightAt(p.x, p.y), mate = p.team ? p.teammate : null;
    L.lookAt = now + 700 + (1 - s) * 900 + Math.random() * 400;
    if ((L.moves || 0) >= 2 || (L.back && Phase.stage(match) >= 3) || (mate && mate.isHuman) || Math.random() > 0.15 + s * 0.85) return;   // (con el jugador de compañero va a donde va él)
    const at = gliderAt(p), R = rivals(match, p, s);
    const air = (x, y) => fallTime(hyp(p.x, p.y, x, y) * S, at, alt);
    const far = (Math.min(alt, at) / FALL.GLIDE_V * FALL.GLIDE_H * 0.5 + Math.max(0, alt - at) / FALL.FWD_V * FALL.FWD_H) / S + 6;
    const mx = !mate || !mate.alive || (mate.inBus && !mate._land) ? null : mate.isFlying || mate.inBus ? mate.finalTargetX : mate.x, my = mate && (mate.isFlying || mate.inBus ? mate.finalTargetY : mate.y);
    const loyal = L.back ? 0 : 3 + Builds.stat(p, 'preparation') * 5;                       // (el spot que se sabe)
    const value = (x, y, c) => {
        const t = air(x, y), w = crowd(p, R, x, y, t);
        w.v += t + (c && c.opened ? 9 : 0) - (c && !L.back && Early.mine(p, c) ? loyal : 0);
        if (mx !== null) w.v += Math.max(0, hyp(mx, my, x, y) - 2) * (L.back ? 2.6 : 1.6);   // (en dúo, los dos cerca)
        if (match.phaseIndex >= 0) {                                                       // (y dentro de la zona que habrá al llegar)
            const z = Reload.zoneIn(match, t + 25), out = hyp(x, y, z.x, z.y) - (z.r - 1);
            if (out > 0) { w.v += 4 + out * (2.5 + (match.storm.dmgConfig || 1) * 0.5); w.out = true; }
        }
        return w;
    };
    const chest = p._landChest, was = value(L.tx, L.ty, chest);
    if (!chest) was.v += Early.mine(p, { x: L.tx, y: L.ty }) && !L.back ? 1.5 - loyal : 1.5;  // (sin cofre pensado)
    const lost = was.first || (chest && chest.opened);
    if (!lost && was.v - air(L.tx, L.ty) + (L.back ? 0 : loyal) < 5) return;                  // (nadie que le moleste)
    const taken = new Set();
    if (mate && mate._landChest) taken.add(mate._landChest);
    const opts = [];
    for (const c of match.chests) {
        if (c.opened || c === chest || taken.has(c) || hyp(c.x, c.y, p.x, p.y) > far) continue;
        const w = value(c.x, c.y, c);
        if (w.out) continue;
        opts.push({ c, v: w.v + (w.first ? 5 : 0) + (Math.random() - 0.5) * (1 - s) * 6 });
    }
    opts.sort((a, b) => a.v - b.v);
    if (!opts.length || opts[0].v > was.v - 2) return;
    const best = opts.slice(0, 3), list = targets(match, p, s, { chests: best.map(o => o.c), air });
    for (const o of list) o.v += best.find(b => b.c === o.c).v - air(o.c.x, o.c.y);
    list.sort((a, b) => a.v - b.v);
    if (!list.length) return;
    const N = { ...L, z: undefined, dive: 1, glide: 0.6, openAt: 0, early: false, ox: 0, oy: 0, off: L.off * 0.6, moves: (L.moves || 0) + 1 }, spot = !L.back && !Early.mine(p, best[0].c);
    go(match, p, s, list, N, {}, { x: p.x, y: p.y, z: p.airZ, v: p._airV, open: p.wantGlider });
    const who = was.first ? was.first.q.nombre : null;
    p._land.why = spot ? 'Deja su spot: hay demasiada gente' : who ? `Cambia de cofre: ${who} llega antes` : chest && chest.opened ? 'Cambia de cofre: ya se lo han abierto' : 'Cambia de cofre: hay gente en el suyo';
    if (spot) p._land.left = true;
    if (p.brain) { p.brain.lr = null; if (p.brain.history) { p.brain.history.unshift({ t: now, text: p._land.why }); if (p.brain.history.length > 6) p.brain.history.length = 6; } }
}
// (Reload) A media caída vuelve a mirar: si se le ha metido alguien donde iba, a otro lado
function rethink(match, p) {
    const L = p._land, s = improv(p);
    L.seen = true;
    if (!World.ready || L.tx === undefined || Math.random() > 0.4 + s * 0.7) return;
    if (spotted(match, p, s).some(q => !q.isKnocked && hyp(q.x, q.y, L.tx, L.ty) < 3.5)) aim(match, p, L.died, true);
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
export function steer(p, now, match = null) {
    let L = p._land;
    if (!L) return;
    if (L.back && !L.seen && match && p.airZ - (World.ready ? World.heightAt(p.x, p.y) : 0) < 230) { rethink(match, p); L = p._land; }
    if (L.tx !== undefined && Math.hypot(p.finalTargetX - L.tx, p.finalTargetY - L.ty) > 0.01) { L.tx = undefined; L.z = undefined; L.solid = L.roof = false; }   // (le cambian el sitio: va con su compañero)
    const g = World.ready ? World.heightAt(p.x, p.y) : 0, h = p.airZ - g;
    if (match && World.ready && L.tx !== undefined && match._chestsPlaced && h > 70 && h < 380 && now >= (L.lookAt || 0)) { lookDown(match, p, now); L = p._land; }
    if (L.why) p.lastDecision = L.why;
    let x = p.finalTargetX + Math.cos(L.a) * L.off, y = p.finalTargetY + Math.sin(L.a) * L.off;
    if (h > L.fixAt) { x += L.ox; y += L.oy; }
    L.x = clamp(x, 1, 99); L.y = clamp(y, 1, 99);
    if (L.openAt && h < L.openAt) {
        if (!L.openT) L.openT = now;
        L.early = now - L.openT < L.closeIn;             // (Human.botFly)
    }
}
