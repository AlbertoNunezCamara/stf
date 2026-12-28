// ===================== PUERTAS DE LOS EDIFICIOS =====================
// Abrir la hoja la gira 90° hacia dentro (o hacia fuera) sobre su bisagra (el extremo -x de la caja) con una
// animación corta. Mientras está cerrada, la pared (q.shut) no deja pasar ni a jugadores ni disparos
// (Builds.hitShape). Una puerta = las hojas de una pared (las anchas tienen dos). Sin gráficos: las dibuja Towns3D
// (drawDoors), y así funcionan igual en el hilo que lleva la partida del modo Jugar (play/localWorker.js).
import { World } from './World.js';
import { mapKey } from './Builds.js';

const DOORS = new Map();   // pared -> { x, y (mapa), z (m), leaves, open, t }
let animating = new Set(), rafOn = false, lastT = 0;
let WAS = null;            // las de antes de montar otra vista (siguen abiertas las que lo estaban)
let ITEMS = null;          // elementos de los pueblos (ensureDoors)
let paint = null;          // dibujar una hoja: (pieza, x, z, giro) (Towns3D; en un hilo no hay)
export const drawDoors = (f) => { paint = f; };
export const keepDoors = () => { WAS = new Map(DOORS); DOORS.clear(); };      // (se va a montar otra vista)
export const resetDoors = (items) => { ITEMS = items; DOORS.clear(); };       // (mapa generado otra vez)
const DOOR_T = 0.35;       // s que tarda en abrirse o cerrarse
export function addDoor(it) {
    const q = it[12];
    if (!q) return;
    let d = DOORS.get(q);
    if (!d) DOORS.set(q, d = { q, x: 0, y: 0, z: it[1], leaves: [], parts: [], open: false, t: 0, side: 1 });
    const old = WAS && WAS.get(q);
    if (old) { WAS.delete(q); animating.delete(old); if (old.open) { d.open = true; d.t = 1; d.side = old.side; d.at = old.at; q.shut = false; } }
    if (!d.open && !animating.has(d)) q.shut = true;   // (sin vista 3D no hay hojas: el hueco queda abierto)
    if (!d.parts.includes(it)) d.parts.push(it);
    if (it.door.main && !d.leaves.includes(it)) {
        d.leaves.push(it);
        d.z = Math.min(d.z, it[1]);
        d.x = d.leaves.reduce((s, l) => s + l[0], 0) / d.leaves.length / 8 + 50;
        d.y = d.leaves.reduce((s, l) => s + l[2], 0) / d.leaves.length / 8 + 50;
    }
    // Sitio de cada pieza respecto a la bisagra de su hoja (a lo largo u y hacia fuera w)
    for (const p of d.parts) {
        const m = d.leaves.find(l => l.door.leaf === p.door.leaf);
        if (!m) continue;
        const a = m[8] || 0, ca = Math.cos(a), sa = Math.sin(a);
        const hx = m[0] - ca * m[3] / 2, hz = m[2] + sa * m[3] / 2, dx = p[0] - hx, dz = p[2] - hz;
        p.door.rel = { m, hx, hz, a, u: dx * ca - dz * sa, w: dx * sa + dz * ca };
    }
    if (d.t) setLeaves(d);
}
function setLeaves(d) {
    if (d.q.hp <= 0) { d.thin = null; doorThin(); return; }   // (pared rota: sus cajas están ocultas)
    const k = d.t * d.t * (3 - 2 * d.t);
    if (paint) for (const it of d.parts) {
        const r = it.door.rel;
        if (!r) continue;
        const f = -it.door.inward * d.side * k * Math.PI / 2, a2 = r.a + f, c = Math.cos(a2), s = Math.sin(a2);
        paint(it, r.hx + r.u * c + r.w * s, r.hz - r.u * s + r.w * c, (it[8] || 0) + f);
    }
    // Abierta (o abriéndose), la hoja choca como una caja fina girada (World.thinBlocked)
    d.thin = d.t > 0 ? d.leaves.map(m => {
        const a2 = (m[8] || 0) - m.door.inward * d.side * k * Math.PI / 2, r = m.door.rel;
        const c = Math.cos(a2), s = Math.sin(a2);
        return { ob: d.q, x: (r.hx + c * m[3] / 2 + 400) / 8, y: (r.hz - s * m[3] / 2 + 400) / 8, hx: m[3] / 16, hy: m[5] / 16, c, s, lo: m[1], hi: m[1] + m[4] };
    }) : null;
    doorThin();
}
function doorThin() {
    const list = [];
    for (const d of DOORS.values()) if (d.thin && d.q.hp > 0) list.push(...d.thin);
    World.doorThin = list;
}
function animateDoors(now) {
    const dt = Math.min(0.1, (now - lastT) / 1000 || 0);
    lastT = now;
    for (const d of animating) {
        d.t = Math.max(0, Math.min(1, d.t + (d.open ? 1 : -1) * dt / DOOR_T));
        setLeaves(d);
        if (d.t === (d.open ? 1 : 0)) { animating.delete(d); if (!d.open) d.q.shut = true; }
    }
    if (animating.size) requestAnimationFrame(animateDoors); else rafOn = false;
}
// Partida en red: el anfitrión lleva las puertas de la partida del invitado aunque él no tenga montada
// la vista 3D (anfitrión dedicado, o sin partida propia): se apuntan sin dibujarlas (net/Host.js)
export function ensureDoors() {
    if (DOORS.size || !ITEMS) return;
    for (const l of ITEMS.values()) for (const it of l) if (it.door && it[12]) addDoor(it);
}
// Puertas (para la tecla de interactuar: Human.nearestInteract)
export const townDoors = () => DOORS.values();
// Hacia qué lado se abre: lejos de quien la abre (who = { x, y } en el mapa) o side = 1 / -1
function swingSide(d, who) {
    const m = d.leaves[0], r = m && m.door.rel;
    if (!r || !who || !Number.isFinite(who.x)) return d.side;
    const a2 = (m[8] || 0) - m.door.inward * Math.PI / 2;          // (abierta con side = 1)
    const ox = r.hx + Math.cos(a2) * m[3] / 2 - (d.x - 50) * 8, oz = r.hz - Math.sin(a2) * m[3] / 2 - (d.y - 50) * 8;
    const px = (who.x - d.x) * 8, pz = (who.y - d.y) * 8;
    return ox * px + oz * pz > 0 ? -1 : 1;
}
export function toggleDoor(d, who = null, side = 0) {
    if (!d || d.q.hp <= 0) return;
    if (!d.open && d.t === 0) d.side = side || swingSide(d, who);   // (solo se cambia de lado cerrada del todo)
    d.open = !d.open;
    d.at = Date.now();              // (la vista del jugador la hace sonar: PlayView.updateNearSounds)
    if (d.open) d.q.shut = false;   // (se puede pasar en cuanto empieza a abrirse; al cerrar, al acabar)
    // (con la pestaña en segundo plano no hay fotogramas: de golpe)
    if (typeof document !== 'undefined' && document.hidden) { d.t = d.open ? 1 : 0; d.q.shut = !d.open; animating.delete(d); setLeaves(d); return; }
    animating.add(d);
    if (!rafOn && typeof requestAnimationFrame !== 'undefined') { rafOn = true; lastT = performance.now(); requestAnimationFrame(animateDoors); }
}
// Al empezar la partida, todas cerradas
export function closeAllDoors() {
    animating.clear();
    for (const d of DOORS.values()) {
        d.q.shut = true;
        if (d.open || d.t) { d.open = false; d.t = 0; setLeaves(d); }
        d.side = 1;
    }
    World.doorThin = [];
}

// Un bot que va a cruzar una puerta cerrada la abre (Builds.mapMoveBlocked)
function openDoorOf(q, who = null) {
    const d = DOORS.get(q);
    if (!d || d.open || q.hp <= 0) return false;
    toggleDoor(d, who);
    return true;
}
// Y la cierra al pasar si le conviene (ai/Doors.js)
function closeDoorOf(q, who = null) {
    const d = DOORS.get(q);
    if (!d || !d.open || q.hp <= 0) return false;
    toggleDoor(d, who);
    return true;
}
const DOOR_API = { list: townDoors, toggle: toggleDoor, closeAll: closeAllDoors, openOf: openDoorOf, closeOf: closeDoorOf, ensure: ensureDoors };
World.doors = DOOR_API;   // (Human: tecla de interactuar)

// ---------- Copia para un hilo (play/localWorker.js) ----------
// Solo las medidas de cada hoja y la clave de su pared; allí se montan otra vez sobre las paredes de su copia del mapa
export function doorsCopy() {
    ensureDoors();
    const out = [];
    for (const d of DOORS.values()) for (const it of d.parts) out.push({ k: mapKey(d.q), m: [it[0], it[1], it[2], it[3], it[4], it[5], it[8] || 0], inward: it.door.inward, leaf: it.door.leaf, main: !!it.door.main });
    return out;
}
export function mountDoors(list) {
    DOORS.clear(); animating.clear(); WAS = null;
    const by = new Map(World.mapMatch.builds.map(q => [mapKey(q), q]));
    for (const c of list) {
        const [x, y, z, w, h, t, a] = c.m, it = [x, y, z, w, h, t];
        it[8] = a; it[12] = by.get(c.k); it.door = { inward: c.inward, leaf: c.leaf, main: c.main };
        addDoor(it);
    }
    World.doors = DOOR_API;
}
