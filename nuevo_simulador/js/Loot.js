// Loot en el suelo, munición y cajas de munición (lo comparten bots y jugador humano).
//
// · Al abrir un cofre sale un arma, un consumible y munición: todo cae al suelo, lo abra quien lo abra. El jugador
//   lo recoge con la E (play/Human.js) y los bots, de una en una y con su tiempo de reacción (botTick).
// · Balas limitadas: munición de reserva por jugador con tope (AMMO_CAP: 500 de carabina y 100
//   de escopeta). Solo sale de los cofres (y de lo que sueltan los eliminados); recargar gasta de ella.
// · Al eliminar a alguien, lo que no se queda el ganador cae al suelo donde murió.
//
// Objetos del suelo: match.floorLoot = [{ id, x, y, z, loot, at }] con loot =
//   { type: 'RIFLE'|'SHOTGUN'|'PISTOL', rarity, mag }  ·  { type: 'ITEM', name, count }  ·  { type: 'AMMO', ammo: 'RIFLE'|'SHOTGUN', count }
//   · { type: 'MATS', mat: 'wood'|'stone'|'metal', count } (lo que se sueltan los compañeros de dúo: ai/Duo.js)
//   { type: 'MAT', mat: 'wood'|'stone'|'metal', count }  (solo lo que suelta el jugador)
import { World } from './World.js';
import * as Builds from './Builds.js';
import { PICK_R, AUTO_R } from './reach.js';
import { WEAPONS, ITEMS, RARITIES, ITEM_POOL } from './constants_utils.js';
import * as LongGun from './ai/LongGun.js';

export const AMMO_CAP = { RIFLE: 500, SHOTGUN: 100 };
export const MAG_SIZE = { RIFLE: 30, SHOTGUN: 5, PISTOL: 5 };
// Los cinco huecos. En el jugador son iguales: en cualquiera cabe cualquier arma o consumible, aunque se repita.
// Los bots siguen con su arma larga en rifle, la escopeta en shotgun y lo demás en slot3-5.
export const SLOTS = ['rifle', 'shotgun', 'slot3', 'slot4', 'slot5'];
export const isWeapon = (t) => !!WEAPONS[t];
export const isHeal = (key) => !!ITEMS[key] && ITEMS[key].type !== 'UTILITY';
// Munición de reserva que gasta cada arma (la pistola, la del fusil)
export const ammoType = LongGun.ammoOf;
// Un arma de ese tipo que lleve, esté en el hueco que esté
export const gunOf = (p, type) => { const inv = p && p.inventory; const s = inv && SLOTS.find(k => inv[k] && inv[k].type === type); return s ? inv[s] : null; };
// Balas en el cargador de un arma w de p: el jugador las lleva en cada arma (w.mag: puede tener dos iguales); los bots, por tipo
export const magOf = (p, w) => (p.isHuman ? w.mag : (p._ammo && p._ammo[w.type]) ?? w.mag) ?? MAG_SIZE[w.type];
const CHEST_AMMO = { RIFLE: 20, SHOTGUN: 4 };         // munición que sale de un cofre (por tipo)

let seq = 1;
// Una partida que llega de fuera (guardada o de otro hilo) trae objetos con su número: los nuevos, a partir de ahí
export function keepIds(match) { for (const it of match.floorLoot || []) if (it.id >= seq) seq = it.id + 1; }

export function ensure(match) {
    if (!match.floorLoot) match.floorLoot = [];
    return match;
}

export const ammoOf = (p) => p.ammoReserve || (p.ammoReserve = { RIFLE: 0, SHOTGUN: 0 });

// Mete munición en la reserva hasta el tope; devuelve lo que no cabe
export function addAmmo(p, t, n) {
    const a = ammoOf(p);
    const take = Math.max(0, Math.min(n, AMMO_CAP[t] - (a[t] || 0)));
    a[t] = (a[t] || 0) + take;
    return n - take;
}

// Igual con los materiales (tope por tipo: p.maxMaterials)
export function addMat(p, mat, n) {
    const m = p.materials || (p.materials = { wood: 0, stone: 0, metal: 0 });
    const take = Math.floor(Math.max(0, Math.min(n, (p.maxMaterials || 500) - (m[mat] || 0))));
    m[mat] = (m[mat] || 0) + take;
    return n - take;
}

// Unidades con que sale cada consumible (igual que MatchPlayer.manageConsumableSlot)
export function startCount(key) {
    if (key === 'BANDAGE') return 4;
    if (key === 'MINI_SHIELD' || key === 'CHUG_SPLASH') return 3;
    if (key === 'SHOCKWAVE') return 2;
    if (key === 'CLOAK') return 5;
    return 1;
}

export function rollRarity() {
    const r = Math.random();
    let acc = 0;
    for (const k in RARITIES) { acc += RARITIES[k].chance; if (r <= acc) return k; }
    return 'COMUN';
}

export function rollItem() {
    const r = Math.random();
    let acc = 0;
    for (const e of ITEM_POOL) { acc += e.chance; if (r <= acc) return e.name; }
    return 'MINI_SHIELD';
}

// Lo que sale de un cofre
export function rollChest() {
    // El arma, según WEAPONS[..].chest (se cambia en el editor)
    const keys = Object.keys(WEAPONS);
    let r = Math.random() * keys.reduce((a, k) => a + WEAPONS[k].chest, 0);
    const t = keys.find(k => (r -= WEAPONS[k].chest) < 0) || keys[0];
    const item = rollItem();
    return [
        { type: t, rarity: rollRarity(), mag: MAG_SIZE[t] },
        { type: 'ITEM', name: item, count: startCount(item) },
        { type: 'AMMO', ammo: ammoType(t), count: CHEST_AMMO[ammoType(t)] },
    ];
}

export const lootLabel = (l) => l.type === 'AMMO' ? `ammo:${l.ammo}` : l.type === 'MAT' ? `mat:${l.mat}` : l.type === 'ITEM' ? l.name : l.type;

// Deja un objeto en el suelo cerca de (x, y). z = altura de los pies (m), si se sabe. dir: ángulo
// (en el mapa) hacia el que cae; sin él, a cualquier lado.
export function drop(match, x, y, z, loot, spread = 0.3, dir = null) {
    ensure(match);
    if (!loot || (loot.count != null && loot.count <= 0)) return null;
    const a = dir ?? Math.random() * Math.PI * 2, r = spread * (dir != null ? 0.75 + Math.random() * 0.25 : 0.4 + Math.random() * 0.6);
    let nx = Math.max(0.5, Math.min(99.5, x + Math.cos(a) * r));
    let ny = Math.max(0.5, Math.min(99.5, y + Math.sin(a) * r));
    if (World.ready && !World.isWalkable(nx, ny) && !World.isIndoor(nx, ny)) { nx = x; ny = y; }
    const g = World.ready ? World.heightAt(nx, ny) : 0;
    const it = { id: seq++, x: nx, y: ny, z: typeof z === 'number' ? Math.max(g, z) : g, loot: { ...loot }, at: Date.now() };
    match.floorLoot.push(it);   // (sin tope: nada desaparece; se dibuja solo lo cercano, Loot3D.js)
    return it;
}

export function removeFloor(match, it) {
    const i = match.floorLoot.indexOf(it);
    if (i >= 0) match.floorLoot.splice(i, 1);
}

// ---------- Bots ----------
// ¿Le sirve a un bot este objeto del suelo? (sin cambios a peor: si no, se lo pasaría la vida
// cogiendo y soltando lo mismo)
export function botWants(p, l) {
    const inv = p.inventory || {};
    if (l.type === 'AMMO') return (ammoOf(p)[l.ammo] || 0) < AMMO_CAP[l.ammo];
    if ((l.type === 'MAT' || l.type === 'MATS')) return Math.floor((p.materials || {})[l.mat] || 0) < (p.maxMaterials || 500);
    if (LongGun.isGun(l.type)) {
        const cur = inv[LongGun.slotOf(l.type)];
        return LongGun.better(p, l, cur);   // (fusil o pistola: ai/LongGun.js)
    }
    if (l.type === 'ITEM') {
        const info = ITEMS[l.name];
        if (!info) return false;
        // (con la pila llena no abre otra ranura, igual que manageConsumableSlot: si no, lo cogería y soltaría sin parar)
        const has = ITEM_SLOTS.find(s => inv[s] && inv[s].key === l.name);
        // (sin movilidad y con dos huecos de curas, cambia lo que menos vale por las granadas: MatchPlayer.manageConsumableSlot)
        if (!has && l.name === 'SHOCKWAVE' && ITEM_SLOTS.every(s => inv[s] && inv[s].key !== 'SHOCKWAVE')) return ITEM_SLOTS.some(s => inv[s].key === 'BANDAGE' || inv[s].key === 'MEDKIT');
        return has ? inv[has].count < info.maxStack : ITEM_SLOTS.some(s => !inv[s]);
    }
    return false;
}

// Un bot recibe un objeto: se queda con lo que le mejora; devuelve lo que sobra (o suelta)
export function botTake(p, l) {
    const inv = p.inventory;
    if (!inv || !p.alive) return [l];
    if (l.type === 'AMMO') {
        const left = addAmmo(p, l.ammo, l.count);
        return left > 0 ? [{ ...l, count: left }] : [];
    }
    if (l.type === 'MATS') return addMats(p, l);
    if (l.type === 'MAT') {
        const left = addMat(p, l.mat, l.count);
        return left >= 1 ? [{ ...l, count: left }] : [];
    }
    if (LongGun.isGun(l.type)) {
        const s = LongGun.slotOf(l.type);
        const old = inv[s];
        p.addLoot({ type: l.type, rarity: l.rarity });
        if (inv[s] === old) return [l];                       // no le mejora
        if (inv[s]) inv[s].mag = l.mag;
        if (old && old.type !== l.type && p._ammo) { p._ammo[l.type] = l.mag; p._ammo[l.type + '_r'] = p._ammo[old.type + '_r'] = 0; }   // (otra clase de arma: con las balas que trae)
        return old ? [{ type: old.type, rarity: old.rarity, mag: MAG_SIZE[old.type] }] : [];
    }
    if (l.type === 'ITEM') {
        const slots = ['slot3', 'slot4', 'slot5'];
        const before = slots.map(s => inv[s] ? { key: inv[s].key, count: inv[s].count, ref: inv[s] } : null);
        p.manageConsumableSlot(l.name);
        const info = ITEMS[l.name];
        const out = [];
        let placed = false;
        slots.forEach((s, i) => {
            const b = before[i], now = inv[s];
            if (now && (!b || now !== b.ref)) {
                // Ranura nueva o sustituida: con las unidades del objeto recogido
                now.count = Math.min(info.maxStack, l.count || startCount(l.name));
                placed = true;
                if (b) out.push({ type: 'ITEM', name: b.key, count: b.count });
            } else if (now && b && now.key === l.name && now.count !== b.count) {
                // Apilado: suma las unidades reales (lo que no cabe se queda en el suelo)
                const total = b.count + (l.count || 1);
                now.count = Math.min(info.maxStack, total);
                placed = true;
                if (total > info.maxStack) out.push({ type: 'ITEM', name: l.name, count: total - info.maxStack });
            }
        });
        if (!placed) out.push(l);
        return out;
    }
    return [l];
}

// Materiales del suelo (hasta el máximo); devuelve lo que no cabe
export function addMats(p, l) {
    if (!p.materials) return [l];
    const cap = p.maxMaterials || 999, cur = p.materials[l.mat] || 0, k = Math.max(0, Math.min(l.count, cap - cur));
    p.materials[l.mat] = cur + k;
    return l.count - k > 0 ? [{ ...l, count: l.count - k }] : [];
}

// Lo que tarda un bot en coger algo (ms): desde que cae al suelo hasta que reacciona, y entre una cosa y otra. Va de una en
// una, como el jugador con la E; el rápido tarda la mitad que el lento
const hands = (p) => (Builds.stat(p, 'reflexes') * 0.6 + Builds.stat(p, 'movement') * 0.4);
const REACT = (p) => 1050 - hands(p) * 550 + Math.random() * 250, GAP = (p) => 950 - hands(p) * 450 + Math.random() * 200;
const ITEM_SLOTS = ['slot3', 'slot4', 'slot5'];
// ¿Se coge solo al pasar? Munición, materiales y consumibles que ya lleva
const isAuto = (p, l) => l.type === 'AMMO' || l.type === 'MAT' || l.type === 'MATS' || (l.type === 'ITEM' && ITEM_SLOTS.some(s => p.inventory[s] && p.inventory[s].key === l.name));
// Lo que más falta le hace primero: el arma que no tiene, curas, y luego lo que mejora
const worth = (p, l) => l.type === 'ITEM' ? 2 : !p.inventory.rifle && !p.inventory.shotgun ? 4 : p.inventory[LongGun.slotOf(l.type)] ? 1 : 3;
// Lo mejor que le queda por coger a mano a menos de r de él (un cofre recién abierto, sobre todo)
export function near(match, p, r) {
    let best = null, bv = -Infinity;
    const pz = typeof p.z === 'number' ? p.z : null;
    for (const it of match.floorLoot || []) {
        if (Math.abs(it.x - p.x) > r || Math.abs(it.y - p.y) > r) continue;
        const d = Math.hypot(it.x - p.x, it.y - p.y);
        if (d > r || (pz != null && Math.abs(it.z - pz) > 2.5) || isAuto(p, it.loot) || !botWants(p, it.loot) || (it.by === p.id && Date.now() - it.at < 20000)) continue;
        const v = worth(p, it.loot) - d;
        if (v > bv) { bv = v; best = it; }
    }
    return best;
}

// Cada tick: los bots cogen lo que les sirve del suelo. La munición y lo que ya llevan, al pasar; lo demás, a mano
export function botTick(match, p, now) {
    if (p.isHuman || !p.alive || p.inBus || p.isFlying || p.isKnocked) return;
    if (p.isHealing) p._toolAt = now;                         // (con la cura en la mano: Hands.armed)
    if (now < (p._lootScanAt || 0)) return;
    p._lootScanAt = now + 100;
    ensure(match);
    const it = p.isHealing ? null : near(match, p, PICK_R);
    if (!it) p._grab = null;
    else if (!p._grab || p._grab.id !== it.id) p._grab = { id: it.id, t: Math.max(now + 150 + (1 - hands(p)) * 250, it.at + REACT(p), p._grabAt || 0) };
    else if (now >= p._grab.t) {
        removeFloor(match, it);
        for (const rest of botTake(p, it.loot)) drop(match, p.x, p.y, p.z, rest, 0.2);
        p._grab = null; p._grabAt = now + GAP(p);
    }
    const pz = typeof p.z === 'number' ? p.z : null;
    for (let i = match.floorLoot.length - 1; i >= 0; i--) {
        const it = match.floorLoot[i];
        if (Math.abs(it.x - p.x) > AUTO_R || Math.hypot(it.x - p.x, it.y - p.y) > AUTO_R) continue;
        if (pz != null && Math.abs(it.z - pz) > 2.5) continue;
        if (!isAuto(p, it.loot) || !botWants(p, it.loot)) continue;
        if (it.by === p.id && now - it.at < 20000) continue;   // lo que acaba de soltar a su compañero
        match.floorLoot.splice(i, 1);
        for (const rest of botTake(p, it.loot)) drop(match, p.x, p.y, p.z, rest, 0.2);
    }
}

// ---------- Cofres y bajas ----------
// Frente del cofre (Loot3D: +z local girado rot; sin rot, el mismo giro al azar con el que se dibuja)
const hash = (v) => { const x = Math.sin(v * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };
const chestRot = (c) => typeof c.rot === 'number' ? c.rot : Math.floor(hash(c.id) * 4) * Math.PI / 2;

export function openChest(match, p, chest) {
    const loot = rollChest();
    const rot = chestRot(chest), front = Math.atan2(Math.cos(rot), Math.sin(rot));   // (sin rot, cos rot) en el mapa
    const out = loot;                                    // (todo al suelo: también los bots tienen que cogerlo)
    if (!p.isHuman) p._openedAt = Date.now();
    // Solo hacia delante: en abanico de ±35° delante del cofre, entre 1,4 y 1,9 m
    out.forEach((r, i) => {
        const fan = out.length > 1 ? (i / (out.length - 1) - 0.5) * 1.2 : 0;
        drop(match, chest.x, chest.y, typeof chest.z === 'number' ? chest.z : null, r, 0.24, front + fan + (Math.random() - 0.5) * 0.15);
    });
}

// Lo que hay en un hueco de p, como objeto del suelo
export const asLoot = (p, e) => e.type ? { type: e.type, rarity: e.rarity, mag: magOf(p, e) } : { type: 'ITEM', name: e.key, count: e.count || 0 };

// Lo que llevaba un eliminado y no se queda nadie cae al suelo (skip: ranuras que ya se ha
// llevado el ganador)
export function dropAll(match, loser, skip = []) {
    if (loser._lootDropped) return;
    loser._lootDropped = true;
    const inv = loser.inventory || {};
    const x = loser.x, y = loser.y, z = loser.z;
    for (const s of SLOTS) if (inv[s] && !skip.includes(s)) drop(match, x, y, z, asLoot(loser, inv[s]), 0.4);
    const a = ammoOf(loser);
    for (const t of ['RIFLE', 'SHOTGUN']) if (a[t] > 0) drop(match, x, y, z, { type: 'AMMO', ammo: t, count: a[t] }, 0.4);
    loser.ammoReserve = { RIFLE: 0, SHOTGUN: 0 };
}
