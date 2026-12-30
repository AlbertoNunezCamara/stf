// Jugador humano dentro de una partida normal (Match.js). La IA le trata como a uno más: le ve,
// le oye y le dispara. Aquí va todo lo que en un bot decide el cerebro (ai/Brain.js): moverse,
// caer del dirigible, disparar apuntando de verdad, abrir cofres, curarse, picar y construir.
//
// Coordenadas: las de la simulación (mapa 0-100). Para apuntar se trabaja en metros:
// X = x·8, Z = y·8 e Y = altura (igual que el mundo 3D, sin el desplazamiento de HALF).
import { vigiaNear, startVigia, USE_R } from '../vigias.js';
import { PICK_R, AUTO_R, CHEST_R, DOOR_R, REVIVE_R, VAN_R, PICKAXE_R } from '../reach.js';   // (las mismas que los bots)
import { World } from '../World.js';
import { canDrop, mustDrop } from '../bus.js';
import * as Builds from '../Builds.js';
import * as Loot from '../Loot.js';
import * as Stamina from '../Stamina.js';
import * as Cloak from '../Cloak.js';
import * as Carry from '../Carry.js';
import * as Reload from '../Reload.js';
import * as LongGun from '../ai/LongGun.js';
import { BODY, MAGS, rifleFalloff, PELLETS, shotgunSpread, pelletDamage, pistolFalloff, pistolSpread, PISTOL_M, cooling, shotDone } from '../ballistics.js';   // (las mismas que los bots)
import { isDown } from './controls.js';
import { WEAPONS, ITEMS, RARITIES, SPOT_COORDS } from '../constants_utils.js';

const S = 8;
export const BUS_ALT = 420;                // m: altura del dirigible (Viewer3D la dibuja igual)
export const HUMAN_ID = 999999;          // id del jugador humano en partidas y torneos
export { MAGS };                         // cargadores (ballistics.js: también los de los bots)
// Lo que tarda en recargarse un arma (ms): la pistola, según su rareza
export const reloadMs = (w) => { const s = WEAPONS[w.type].stats[w.rarity]; return s && s.reload ? s.reload * 1000 : MAGS[w.type].reload; };
const FIRE_RATE = { SHOTGUN: 0.9 };   // disparos por segundo (fusil y pistola, los de los bots: WEAPONS[…].fireRate)
const rateOf = (t) => FIRE_RATE[t] || WEAPONS[t].fireRate;
const EQUIP_MS = { RIFLE: 250, SHOTGUN: 350 };               // al sacar el arma, lo que tarda en poder disparar (la pistola: WEAPONS.PISTOL.equip)
export const equipMs = (t) => WEAPONS[t].equip ? WEAPONS[t].equip * 1000 : EQUIP_MS[t];
const RANGE_M = { RIFLE: 2000, SHOTGUN: 22, PISTOL: PISTOL_M, PICKAXE: PICKAXE_R * 8 };   // (fusil: sin límite práctico; el mapa mide 800 m)
// Unidades de mapa por segundo (×8 = m/s), las de los bots (MatchPlayer.getSpeed)
const { RUN, SPRINT } = Stamina, HEAL_WALK = 0.35;   // (correr 5,48 m/s, esprintar 7,39)
export const gliderAt = (p) => p.gliderAt || GLIDER_AT;    // (en Reload, más abajo: Reload.js)
export const GLIDER_AT = 60;                              // metros sobre el suelo: el ala delta se abre sola (y ya no se puede guardar)
const SWING_MS = 420;
const GRAVITY = 22, JUMP_V = 8.9;                         // m/s² y m/s (salto de ~1,8 m; esprintando, 2,4)
const STEP_DOWN = 0.6;                                    // bajar más que esto de golpe = caer
// Agacharse, deslizarse y trepar
const CROUCH = 0.5;                                       // u/s agachado (4 m/s)
const SLIDE_MIN = RUN * 0.7;                              // velocidad mínima para que agacharse sea deslizarse (corriendo basta, sin esprintar)
const SLIDE_START = 1.25, SLIDE_MAX = 1.7;                // u/s al empezar (10 m/s) y tope cuesta abajo
const SLIDE_FRICTION = 0.85, SLIDE_SLOPE = 3.4;           // u/s² en llano / por unidad de pendiente
const SLIDE_TURN = 1.4;                                   // rad/s que se puede girar deslizándose
const ICE_SLIP = 0.35;                                    // u/s (en planta) con que se resbala por una pared de hielo
export const MANTLE_REACH = 4.3;                                 // m por encima de los pies a los que se trepa (una pared entera: 4 m)
const MANTLE_GROUND_MIN = 1.5;                            // desde el suelo, lo más bajo se salta (no se trepa)
const CROUCH_BUFFER = 400;                                // ms: agacharse en el aire vale al aterrizar
export const eyeHeight = (p) => p.sliding ? 0.65 : p.crouched ? 0.81 : 1.17;   // (personajes de 1,85 m)
const SLOTS = ['PICKAXE', ...Loot.SLOTS];

const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

// Objetos sólidos del mapa (rocas, coches, contenedores…): ocupan celdas de 2 m que la IA no pisa.
// El jugador puede estar encima y trepar a ellos como a una construcción. Solo cuentan en celdas
// bloqueadas (lo bajo y fino, como una valla, se sigue atravesando como antes).
const OBJ_N = 400, OBJ_CELL = 100 / OBJ_N;
// Lo más alto de un objeto en la celda de (x, y) por debajo de zRef + 1,3 m (como Builds.surfaceAt)
function objSurfaceAt(x, y, zRef = Infinity) {
    if (!World.cellObjs || x < 0 || y < 0 || x >= 100 || y >= 100) return -Infinity;
    const rock = World.rockTop ? World.rockTop(x, y) : -Infinity;   // (rocas: con su forma)
    if (World.isWalkable(x, y)) return rock > World.heightAt(x, y) + 0.05 && rock <= zRef + 1.3 ? rock : -Infinity;
    const list = World.cellObjs.get(Math.floor(y / OBJ_CELL) * OBJ_N + Math.floor(x / OBJ_CELL));
    const inside = World.isIndoor(x, y);
    let best = Math.max(World.furnSurfaceAt(x, y, zRef), rock > World.heightAt(x, y) + 0.05 && rock <= zRef + 1.3 ? rock : -Infinity);   // (muebles: con su forma; andando no se suben)
    if (list) for (const c of list) {
        const ob = World.objects[c.obj];
        if (!ob || !ob.alive || ob.kind === 'tree' || ob.kind === 'rock' || ob.thin || ob.furn || ob.roof || c.hi == null) continue;   // (contenedor: World.thinSurfaceAt; tejado inclinado: roofSurfaceAt)
        if (inside && (ob._base ??= Math.min(...ob.items.map(i => i[1]))) < World.heightAt(x, y) + 0.5 && ob.name !== 'rackShelf') continue;   // (dentro de una casa, no lo aparcado fuera cuya casilla asoma)
        if (c.hi <= zRef + 1.3 && c.hi > best) best = c.hi;
    }
    return best;
}
// Tejados inclinados (World.roofCells): lo que se pisa en (x, y), y por debajo, el techo del último piso
const roofsAt = (x, y) => World.roofCells?.get(Math.floor(y / OBJ_CELL) * OBJ_N + Math.floor(x / OBJ_CELL))?.filter(o => o.alive) || [];
const roofSurfaceAt = (x, y, z) => roofsAt(x, y).length ? World.solidSurfaceAt(x, y, z) : -Infinity;
function roofCeilingAt(x, y, z) {
    let best = Infinity;
    if (World.isIndoor(x, y)) for (const o of roofsAt(x, y)) if (o.roof.y > z + 1 && o.roof.y < best) best = o.roof.y;
    return best;
}
// ¿Pasar a (x, y) con los pies en z es meterse en un tejado inclinado por el costado?
const inRoof = (x, y, z) => roofsAt(x, y).some(o => o.roof.y < z + 1) && World.solidSurfaceAt(x, y, 1e6) > z + 1.3;
// Suelo para unos pies a la altura z: terreno, construcciones, edificios del mapa y objetos
// (from: de dónde vienen los pies; a un tejado no se sube desde el piso de debajo)
export function groundUnder(match, x, y, z, from = z) {
    let solidH = World.solidSurfaceAt ? World.solidSurfaceAt(x, y, z) : -Infinity;
    if (solidH > from + 1.3 && roofsAt(x, y).length) solidH = -Infinity;
    return Math.max(World.heightAt(x, y), Builds.surfaceAt(match, x, y, z), Builds.mapSurfaceAt(x, y, z), objSurfaceAt(x, y, z), solidH);
}

// Volando (planeador): ¿hay una pared, una construcción o un objeto alto en el paso de (x0, y0) a (x, y) a la altura z?
function flyBlocked(match, p, x, y, z) {
    const z0 = p.z;
    p.z = z;   // (las comprobaciones de paredes miran la altura de los pies en p.z)
    const wall = Builds.moveBlocked(match, p, p.x, p.y, x, y) || Builds.mapMoveBlocked(p, p.x, p.y, x, y) || World.thinBlocked(p.x, p.y, x, y, z) || World.vegBlocked(p.x, p.y, x, y, z + 0.8);
    p.z = z0;
    if (wall || (inRoof(x, y, z) && !inRoof(p.x, p.y, z))) return true;
    if (!World.cellObjs || World.isWalkable(x, y) || World.isIndoor(x, y)) return false;
    const list = World.cellObjs.get(Math.floor(y / OBJ_CELL) * OBJ_N + Math.floor(x / OBJ_CELL));
    return !!list && list.some(c => {
        const ob = World.objects[c.obj];
        return ob && ob.alive && ob.kind !== 'tree' && ob.kind !== 'rock' && !ob.thin && !ob.furn && !ob.roof && c.hi != null && c.hi > z + 1.3 && c.lo < z + 1.5;
    });
}

// Ganchos de la vista (PlayView): los impactos se calculan contra donde se VE a cada rival (el
// dibujo va suavizado unos ms por detrás de la simulación) y las balas salen del cañón del arma.
//  posOf(e)    -> { x, y, z } (mapa, mapa, metros de los pies) o null
//  muzzleOf(p) -> [X, Y, Z] en metros (como los rayos) o null
let hooks = { posOf: null, muzzleOf: null };
export function setViewHooks(h) { hooks = { ...hooks, ...h }; }

// "Bloom": cuánto se ha abierto la mira por disparar seguido (0..1). Cada disparo la abre y se
// va cerrando sola de forma continua (no de golpe): ráfagas cortas = precisas.
const BLOOM_SHOT = 0.17, BLOOM_DECAY = 2.4;   // por disparo / por segundo
export function bloomOf(p, now = Date.now()) {
    return Math.max(0, (p._bloom || 0) - (now - (p._bloomAt || 0)) / 1000 * BLOOM_DECAY);
}

// Dispersión (grados, radio del cono) del PRÓXIMO disparo: la usa el disparo y la dibuja el
// punto de mira. Apuntando (clic derecho) y quieto, el primer tiro del fusil va casi recto.
export function spreadOf(p, w, now = Date.now()) {
    if (!w) return 0;
    const moving = Math.hypot(p.vx || 0, p.vy || 0) > 0.01;
    const air = p.airborne ? 1 : 0;
    const ck = p.crouched && !p.airborne ? 0.75 : 1;       // agachado: más preciso
    if (w.type === 'SHOTGUN') return shotgunSpread({ ads: p.ads, moving, air, crouch: p.crouched });
    if (w.type === 'PISTOL') return pistolSpread(WEAPONS.PISTOL.spread, { moving, air, crouch: p.crouched });
    const b = bloomOf(p, now);
    return ck * (p.ads
        ? 0.1 + b * 1.1 + (moving ? 0.35 : 0) + air * 1.6
        : 0.45 + b * 2.0 + (moving ? 0.75 : 0) + air * 2.2);
}

export function makeHuman(p) {
    p.isHuman = true;
    if (World.restoreObjects) World.restoreObjects(); // árboles, rocas y objetos rotos en la partida anterior
    // Con spot elegido salta y cae solo como los bots (Match ya le ha calculado el punto de salto);
    // sin spot no salta solo: salta cuando el jugador pulsa Espacio
    p.autoDrop = !!(p.spot && SPOT_COORDS[p.spot]);
    if (!p.autoDrop) p.jumpProgress = 2;
    p.held = 'PICKAXE';
    p.buildMat = 'wood';
    p.input = { dx: 0, dy: 0, sprint: false, jump: false };
    p.crouched = false; p.sliding = false; p.sprinting = false;
    p._slide = null; p._mantle = null; p._crouchQueued = 0;
    p._ammo = { RIFLE: 0, SHOTGUN: 0, PISTOL: 0 };   // copia del cargador del arma en la mano, por tipo (sonidos y vista); el de verdad va en cada arma: w.mag
    p.ammoReserve = { RIFLE: 0, SHOTGUN: 0 };
    // Orden de la barra de objetos (posiciones 1-5): se puede reordenar desde el inventario
    p.slotOrder = [...Loot.SLOTS];
    Stamina.reset(p);
    p.shootTarget = null;
    p.stats = { ...(p.stats || {}), build: 100, movement: 100, reflexes: 100 };
    Builds.restoreMap();   // partida nueva: los edificios del mapa vuelven a estar enteros
    World.doors?.closeAll();   // y con todas las puertas cerradas (Towns3D)
    return p;
}

// Partidas en red: el jugador de un invitado pasa a la IA (se ha ido) y vuelve a sus mandos (se conecta otra vez).
// La IA solo sabe llevar un fusil, una escopeta y tres consumibles, cada cosa en su hueco (Loot.SLOTS): se le
// ordena así, y lo que no le cabe cae a sus pies.
export function toBot(match, p) {
    p.isHuman = false;
    p._reloadUntil = {};
    const old = Loot.SLOTS.map(s => p.inventory && p.inventory[s]).filter(Boolean);
    if (!old.length) return;
    const inv = { rifle: null, shotgun: null, slot3: null, slot4: null, slot5: null }, rest = [];
    const rank = (e) => Object.keys(RARITIES).indexOf(e.rarity);
    p.isHuman = true;                              // (sus balas, las de cada arma)
    // (entre fusil y pistola, la que prefiera él como bot)
    for (const e of old.sort((a, b) => LongGun.isLong(b.type) - LongGun.isLong(a.type) || (LongGun.isLong(a.type) ? LongGun.value(p, b) - LongGun.value(p, a) : rank(b) - rank(a)))) {
        const s = e.type === 'RIFLE' || e.type === 'PISTOL' ? 'rifle' : e.type === 'SHOTGUN' ? 'shotgun' : e.key ? ['slot3', 'slot4', 'slot5'].find(k => !inv[k]) : null;
        if (!s || inv[s]) { rest.push(Loot.asLoot(p, e)); continue; }
        inv[s] = e;
        if (e.type) p._ammo[e.type] = Loot.magOf(p, e);
    }
    p.isHuman = false;
    p.inventory = inv;
    p.isHealing = false; p.activeHealItem = null; p.waitTime = 0;   // (la cura que usaba puede haber cambiado de hueco)
    if (match && p.alive) for (const l of rest) Loot.drop(match, p.x, p.y, footZ(p), l, 0.3);
}
export function toHuman(p) {
    for (const s of Loot.SLOTS) { const w = p.inventory && p.inventory[s]; if (w && w.type) w.mag = Loot.magOf(p, w); }
    p.isHuman = true;
    p._reloadUntil = {};
    p.input = { dx: 0, dy: 0, sprint: false, jump: false };
    p.shootTarget = null;
}

// ---------- Modo Reload (js/Reload.js) ----------
// ¿Acaba de volver? (una vez por reaparición; aparte del jugador, que sus campos viajan por la red)
const backAt = new WeakMap();
function back(p) {
    const at = p.respawnedAt || 0;
    if (at === (backAt.get(p) || 0)) return false;
    backAt.set(p, at);
    return !!at;
}
// Vuelve sin nada a medias de cuando murió: edición, impulso, mira abierta, agachado, teclas guardadas...
function cleanBack(p) {
    if (!p.netSend) endEdit(p);                    // (en red la edición la lleva el anfitrión)
    p.editing = p._editTarget = null;
    p.crouched = p.sliding = p.sprinting = p.ads = p._ducked = p.airborne = false;
    p._slide = p._mantle = p._fallFrom = null;
    p._vel = [0, 0];
    p._low = p._crouchQueued = p._bloom = p._bloomAt = p._finishHold = 0;
    if (p.input) p.input.jump = false, p.input.jumpAt = p.input.climbAt = 0;
    // El fusil con el que vuelve, ya en la mano y cargado
    if (p.inventory && p.inventory.rifle) p.held = 'rifle';
    p._equipAt = p._switchAt = Date.now();
}

// Derribado en dúos: rematarse para que empiece ya la cuenta atrás. Se mantiene pulsada la tecla
// («finish», controls.js) FINISH_MS; p._finishHold (0..1) es lo que lleva, para el HUD.
export const FINISH_MS = 1000;
let finishFrom = 0;
export const canFinishSelf = (match, p) => Reload.canFinishSelf(match, p);
export function finishSelf(match, p) {
    if (p && p.netSend) return p.netSend('finishSelf', []);   // invitado en red: lo decide el anfitrión
    if (paused()) return false;
    return Reload.finishSelf(match, p);
}
function finishStep(match, p, now) {
    if (!isDown('finish')) finishFrom = 0;
    if (!finishFrom && isDown('finish') && canFinishSelf(match, p)) finishFrom = now;
    if (!(finishFrom > 0) || !canFinishSelf(match, p)) { if (p._finishHold) p._finishHold = 0; return; }
    p._finishHold = Math.min(1, (now - finishFrom) / FINISH_MS);
    if (p._finishHold < 1) return;
    p._finishHold = 0;
    finishFrom = -1;                               // (hasta que suelte la tecla, no empieza otra vez)
    finishSelf(match, p);
}

// ---------- Un tick (50 ms) ----------
const arranged = new WeakSet();
export function tick(p, match, dt, now, storm, bus) {
    const inp = p.input || {};
    p.shootTarget = null;
    if (back(p)) cleanBack(p);
    // Inventario nuevo (al reaparecer): cada cosa, a su hueco reservado
    if (p.slotWant && !arranged.has(p.inventory)) { arranged.add(p.inventory); arrange(p); }

    if (p.inBus) {
        p.x = bus.x; p.y = bus.y;
        const can = canDrop(bus);   // (tierra, río o lago justo debajo: sobre el mar no se salta)
        const autoJump = p.autoDrop && bus.progress >= p.jumpProgress;
        const jump = inp.jump;
        inp.jump = false;           // (pulsar sobre el mar no deja el salto pendiente)
        if ((can && (jump || autoJump)) || mustDrop(bus)) {
            p.inBus = false;
            p.isFlying = true;
            p.airZ = BUS_ALT; p._airV = null; p.glider = false;
            p.x = Math.max(1, Math.min(99, p.x));
            p.y = Math.max(1, Math.min(99, p.y));
            p._landingSnapped = true;
            // Caída automática a su spot (punto transitable); moverse en el aire le da el control
            p._drop = null; p._manualFly = false;
            if (p.autoDrop) {
                const w = World.nearestWalkable(p.finalTargetX, p.finalTargetY, 4);
                p._drop = w ? { x: w.x, y: w.y } : { x: p.finalTargetX, y: p.finalTargetY };
            }
            match.log(`${p.nombre} salta del dirigible`, 'info');
        }
        return;
    }

    // Con la vista abierta, el movimiento lo hace cada frame (Human.frame): sin el retraso del
    // tick de 50 ms. Si la vista no dibuja (minimizada, overlay cerrado), lo hace el tick.
    const viewDriven = now - (p._frameAt || 0) < 250;

    // Tormenta (también cayendo del cielo o volando por una granada)
    p.inStorm = hyp(p.x, p.y, storm.x, storm.y) > storm.radius;
    if (p.inStorm) {
        p.stormDamageTimer -= dt;
        if (p.stormDamageTimer <= 0) {
            p.takeDamage(storm.dmgConfig || 1, true);
            p.stormDamageTimer = 1;
            p.lastStormDamageTime = now;
        }
    } else p.stormDamageTimer = 1;
    if (p.hp <= 0) return;

    if (p.isFlying) {
        if (!viewDriven) fly(p, inp, dt, match);
        return;
    }

    if (p.isShockwaving) { p.tickShockwave(now, match); p.vz = 0; p.airborne = false; p._fallFrom = null; return; }

    // Un disparo recibido corta la curación
    const total = p.hp + p.shield + (p.extraShield || 0);
    if (p.isHealing && total < (p._lastTotal ?? total) && now - (p.lastStormDamageTime || 0) > 100) cancelHeal(p);
    p._lastTotal = total;
    p.tickVisuals();
    if (p.isHealing) p.tickHeal(match);

    // Se le acabó lo que tenía en la mano (última cura, última granada): vuelve a la piqueta
    if (p.held !== 'PICKAXE' && !p.inventory[p.held] && !p.isHealing) { p.held = 'PICKAXE'; p._switchAt = now; }

    // Recarga
    const rw = heldWeapon(p);   // (solo se recarga la que llevas en la mano: al cambiar se corta)
    if (rw && isReloading(p, rw.type) && now >= p._reloadUntil[rw.type]) {
        // La recarga sale de la reserva (Loot.js: tope de 500 de fusil y 100 de escopeta)
        const res = Loot.ammoOf(p), a = Loot.ammoType(rw.type), mag = Loot.magOf(p, rw);
        const { size, shell } = MAGS[rw.type], k = Math.max(0, Math.min(shell ? 1 : size, size - mag, res[a] || 0));
        setMag(p, rw, mag + k); res[a] -= k;
        // (la escopeta, cartucho a cartucho: sigue con el siguiente hasta llenarla o hasta que la cortes)
        p._reloadUntil[rw.type] = shell && rw.mag < size && res[a] > 0 ? Math.max(now, p._reloadUntil[rw.type] + reloadMs(rw)) : 0;
    }

    // Munición y consumibles que ya llevas: se cogen solos al pasar por encima (si caben)
    autoPickup(match, p);

    if (!viewDriven) groundStep(p, match, inp, dt, now);
}

// ---------- Caída desde el dirigible (humano y bots: MatchPlayer usa dropStep) ----------
// En m y m/s. El jugador manda con la mirada. En caída libre (lookFall): al frente cae muy despacio (8) y
// sin avanzar; al bajar la mirada va cayendo y avanzando más, hasta el tope de avance (14) entre 35° y 45°, y desde
// ahí cada vez más vertical, hasta 3 de avance y 40 de caída a 75°. Para llegar lejos está el ala delta
// (lookGlide): al frente 20 en horizontal y 6,5 hacia abajo; mirando abajo, hasta 4 y 9.
// Los bots, igual: solo eligen cuánto miran hacia abajo y si llevan el ala (botFly); lo demás, en ai/Landing.js.
// El ala se abre y se guarda cuando se
// quiera (toggleGlider; los bots, con p.wantGlider) y a GLIDER_AT m del suelo se abre sola.
// La velocidad cambia poco a poco (inercia).
const GLIDE_H = 16, GLIDE_V = 6.5;       // (GLIDE_H: con el ala, de lado o atrás)
const FREE_V = 8, FREE_H = 14, PLUNGE_H = 3, PLUNGE_V = 40, SIDE_H = 6;       // jugador, caída libre (SIDE_H: de lado o atrás, para corregir)
const LOOK_FWD0 = 35, LOOK_FWD1 = 45, LOOK_DOWN = 75;    // grados por debajo del horizonte
const SOAR_H = 20, GLIDE_DOWN_H = 4, GLIDE_DOWN_V = 9;   // jugador, ala delta
// Los extremos de lookFall y lookGlide, para echar cuentas (ai/Landing.js, Reload.js): en picado, con el máximo avance, planeando y bajando con el ala
export const FALL = { DIVE_H: PLUNGE_H, DIVE_V: PLUNGE_V, FWD_H: FREE_H, FWD_V: FREE_V + (PLUNGE_V - FREE_V) * LOOK_FWD1 / LOOK_DOWN, GLIDE_H: SOAR_H, GLIDE_V, DOWN_H: GLIDE_DOWN_H, DOWN_V: GLIDE_DOWN_V };
const AIR_ACCEL = 1.8;                                    // 1/s: lo rápido que se llega a la velocidad buscada
// [horizontal, bajada] del jugador según los grados que mira por debajo del horizonte
const ease = (x) => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
export function lookFall(deg) {
    const d = Math.max(0, Math.min(LOOK_DOWN, deg));
    const h = d < LOOK_FWD1 ? FREE_H * ease(d / LOOK_FWD0) : FREE_H + (PLUNGE_H - FREE_H) * ease((d - LOOK_FWD1) / (LOOK_DOWN - LOOK_FWD1));
    return [h, FREE_V + (PLUNGE_V - FREE_V) * d / LOOK_DOWN];
}
export function lookGlide(deg) {
    const a = Math.max(0, Math.min(1, deg / LOOK_DOWN)) * Math.PI / 2;
    return [GLIDE_DOWN_H + (SOAR_H - GLIDE_DOWN_H) * Math.cos(a), GLIDE_V + (GLIDE_DOWN_V - GLIDE_V) * Math.sin(a)];
}
// Piloto automático del jugador (cae solo a su spot), con sus mismas reglas: si no llega cayendo abre el
// ala, y si le sobra altura la guarda y cae con la inclinación más vertical que le deja llegar
function pilot(p, D, h, at) {
    const last = Math.min(h, at) / GLIDE_V * SOAR_H * 0.35, free = Math.max(0, h - at), need = Math.max(0, D - last);
    const top = lookFall(LOOK_FWD1), reach = free / top[1] * top[0];
    if (need > reach * 0.95) p.glider = true;
    else if (need < reach * 0.7) p.glider = false;
    if (p.glider || h < at) {   // con el ala, también lo más vertical que le deja llegar
        p.glider = true;
        let g = h < at ? LOOK_DOWN : 0;
        while (g > 0) { const [a, v] = lookGlide(g); if (h / v * a >= D * 1.1 + 6) break; g -= 2; }
        const [a, v] = lookGlide(g);
        return [Math.min(a, D * 0.7), v];
    }
    let deg = LOOK_DOWN;
    while (deg > LOOK_FWD1) { const [a, v] = lookFall(deg); if (free / v * a >= need) break; deg -= 2; }
    const [a, v] = lookFall(deg);
    return [Math.min(a, D * 0.7), v];
}

// Bots: a cuántos grados mirar para hacer D m bajando h, lo más vertical que dé (de LOOK_FWD1 o 0 a LOOK_DOWN)
// (de grado en grado, ya calculados)
const steps = (look, from) => Array.from({ length: LOOK_DOWN - from + 1 }, (_, i) => look(from + i));
const FALLS = steps(lookFall, LOOK_FWD1), GLIDES = steps(lookGlide, 0);
const steepest = (T, D, h) => {
    let lo = 0, hi = T.length - 1;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (h / T[m][1] * T[m][0] >= D) lo = m; else hi = m - 1; }
    return T[lo];
};
// Cae hacia su sitio, a D m, con hT m de caída por delante y los últimos gl con el ala. Lo que menos tiempo cuesta:
// primero planear el último tramo, luego inclinarse menos en caída libre y, si ni así llega, abrir el ala
// ya y guardarla en cuanto le dé cayendo. Los fallos de cada uno van en L (ai/Landing.js): glide (lo que confía en el
// último tramo), dive (<1: no se fía y sigue con el ala de más), early (la ha abierto sin que haga falta).
function botFly(p, L, D, h, hT, gl, at) {
    const last = Math.max(0, gl - 12) / GLIDE_V * SOAR_H * (L?.glide ?? 0.55), free = Math.max(0, hT - gl - 6), dive = L?.dive ?? 0.9;
    const reach = (last + free / FALL.FWD_V * FREE_H) * dive;
    if (h >= at) p.wantGlider = !!L?.early || D > reach * (p.wantGlider ? 0.93 : 1);
    if (p.glider = h < at || p.wantGlider) {
        const [a, v] = h >= at && D > reach ? GLIDES[0] : steepest(GLIDES, D * 1.08, Math.max(0, hT));
        return [Math.min(a, D * (L?.kp ?? 0.7)), v];
    }
    const [a, v] = steepest(FALLS, D / dive - last, free);
    return [Math.min(a, D * 0.7), v];
}

// Un paso de caída. Sin inp (bots) o con el piloto automático, va a su spot (p._drop o
// finalTarget): en recto si está lejos y picando si le sobra altura. Devuelve true al tocar suelo.
const gliderOpen = (p, h, inp) => h < gliderAt(p) || !!(inp ? p.glider : p.wantGlider);

// Tecla de saltar en el aire: abre o guarda el ala delta
const GLIDER_GAP = 250;   // ms entre abrir y guardar
export function toggleGlider(p, now = Date.now()) {
    if (!p || !p.alive || !p.isFlying || paused() || now - (p._gliderAt || 0) < GLIDER_GAP) return false;
    if (!canToggleGlider(p)) return false;
    p.glider = !p.glider;
    p._gliderAt = now;
    return true;
}
export const canToggleGlider = (p) => p.isFlying && typeof p.airZ === 'number' && p.airZ - (World.ready ? World.heightAt(p.x, p.y) : 0) >= gliderAt(p);

// Con match (el jugador) se posa en lo primero que haya debajo: tejados, azoteas, construcciones,
// coches... y no atraviesa las paredes. Sin él, al terreno: los bots que no
// tienen el camino libre hasta su sitio (ai/Landing.js: los demás también lo pasan).
export function dropStep(p, dt, inp = null, match = null) {
    const ground = (x, y) => World.ready ? World.heightAt(x, y) : 0;
    if (typeof p.airZ !== 'number') p.airZ = BUS_ALT;
    const v = p._airV || (p._airV = { x: 0, y: 0, z: -6 });
    const h = p.airZ - ground(p.x, p.y), at = gliderAt(p);
    p.glider = gliderOpen(p, h, inp);
    let hx = 0, hy = 0, hv = 0, vz;
    const L = !inp && p._land;                             // plan de caída del bot (ai/Landing.js)
    const tgt = p._drop || L || (typeof p.finalTargetX === 'number' ? { x: p.finalTargetX, y: p.finalTargetY } : null);
    if ((!inp || (p._drop && !p._manualFly)) && tgt) {
        const dx = (tgt.x - p.x) * S, dy = (tgt.y - p.y) * S, D = Math.hypot(dx, dy);
        if (D > 0.3) { hx = dx / D; hy = dy / D; }
        if (inp) [hv, vz] = pilot(p, D, h, at);
        else {
            const gT = ground(tgt.x, tgt.y), hT = Math.min(h, p.airZ - (L?.z ?? gT));      // (si su sitio está más alto, le queda menos caída)
            // (a una azotea, el ala se le abre ya cerca: planea menos)
            [hv, vz] = botFly(p, L, D, h, hT, L?.z === undefined ? at : Math.max(0, at - (L.z - gT)), at);
        }
    } else if (inp) {
        const len = Math.hypot(inp.dx || 0, inp.dy || 0);
        if (len > 0.01) { hx = inp.dx / len; hy = inp.dy / len; }
        const yaw = p.lookYaw;
        const fwd = len > 0.01 && typeof yaw === 'number' && hx * -Math.sin(yaw) + hy * -Math.cos(yaw) > 0.5;
        const deg = -(p.lookPitch || 0) * 180 / Math.PI;
        [hv, vz] = p.glider ? lookGlide(deg) : lookFall(deg);
        if (len <= 0.01) hv = 0;
        else if (!fwd) hv = p.glider ? GLIDE_H : Math.max(SIDE_H, hv);
    } else vz = p.glider ? GLIDE_DOWN_V : PLUNGE_V;                                    // (sin sitio al que ir: en vertical)
    const k = 1 - Math.exp(-AIR_ACCEL * dt);
    const kz = 1 - Math.exp(-(p.glider ? 2.5 : AIR_ACCEL) * dt);   // el planeador frena rápido al abrirse
    v.x += (hx * hv - v.x) * k; v.y += (hy * hv - v.y) * k; v.z += (-vz - v.z) * kz;
    const nx = Math.max(0.5, Math.min(99.5, p.x + v.x * dt / S)), ny = Math.max(0.5, Math.min(99.5, p.y + v.y * dt / S));
    const z0 = p.airZ;
    if (!match || !World.ready || z0 - ground(p.x, p.y) > 80 || !flyBlocked(match, p, nx, ny, z0)) { p.x = nx; p.y = ny; }
    else if (!flyBlocked(match, p, nx, p.y, z0)) { p.x = nx; v.y = 0; }   // roza la pared: sigue a lo largo
    else if (!flyBlocked(match, p, p.x, ny, z0)) { p.y = ny; v.x = 0; }
    else v.x = v.y = 0;
    p.airZ += v.z * dt;
    const g = ground(p.x, p.y);
    p.glider = gliderOpen(p, p.airZ - g, inp);
    const floor = match && World.ready ? groundUnder(match, p.x, p.y, z0) : g;
    if (p.airZ > floor + 0.2) return false;
    p.airZ = floor; p._airV = null; p.glider = p.wantGlider = false;
    return true;
}

function fly(p, inp, dt, match) {
    if (p._drop && !p._manualFly && Math.hypot(inp.dx || 0, inp.dy || 0) > 0.01) p._manualFly = true;
    const landed = dropStep(p, dt, inp, match);
    p.finalTargetX = p.x; p.finalTargetY = p.y;
    inp.jump = false; inp.jumpAt = 0;
    if (landed) {
        p.isFlying = false;
        p.vz = 0; p.airborne = false;
        p.glider = false;
        p.z = p.airZ;
        // En el suelo y donde no se puede estar (agua honda, dentro de una roca): al sitio libre más cercano
        if (p.z < World.heightAt(p.x, p.y) + 0.3 && !World.isIndoor(p.x, p.y)) {
            const w = World.nearestWalkable(p.x, p.y, 4);
            if (w) { p.x = w.x; p.y = w.y; }
            p.z = World.heightAt(p.x, p.y);
        }
        p._landedAt = Date.now();
        p._drop = null;
    }
}

function groundStep(p, match, inp, dt, now) {
    Stamina.tick(p, !!p.sprinting && !p._mantle && !p.isOpeningChest && Math.hypot(p.vx || 0, p.vy || 0) > 0.005, dt);
    if (p.isKnocked) { p.crouched = p.sliding = false; p._slide = p._mantle = null; }
    if (p._mantle) { mantleStep(p, now); inp.jump = false; return; }
    if (p.isOpeningChest) {
        p.vx = p.vy = 0; p._vel = [0, 0]; inp.jump = false; inp.jumpAt = 0;
        if (p.sliding) endSlide(p, true);
    } else moveGround(p, match, inp, dt, now);
    vertical(p, match, inp, dt, now);
    autoDuck(p, match);
}

// Debajo de una rampa o un tejado construidos donde no cabe de pie se agacha solo (sin ir más
// despacio) y se levanta al salir (Builds.bodyOverlap le deja pasar con DUCK_H de alto)
// Igual en un hueco por el que se ha metido agachado o deslizándose (p._low = 2): sigue agachado hasta salir
function autoDuck(p, match) {
    p._low = p.airborne || p._mantle ? 0 : tightAt(p, match) ? 2 : Builds.ceilingAt(match, p.x, p.y, p.z) < p.z + HEAD_H - 0.05 ? 1 : 0;
    const low = p._low && !p.sliding;
    if (low && !p.crouched) p.crouched = p._ducked = true;
    else if (!low && p._ducked) { p.crouched = p._ducked = false; }
}

// ¿De pie no cabe donde está? (algo encima, un mueble o el hueco bajo de una pared). Solo puede pasar si ha
// entrado agachado o deslizándose
function tightAt(p, match) {
    if (!p.crouched && !p.sliding && !p._low) return false;
    const z = p.z;
    if (World.furnOver?.(p.x, p.y, z, HEAD_H)) return true;
    for (const M of [match, World.mapMatch]) {
        if (!M || !M.builds || !M.builds.length) continue;
        const sum = (h) => { let t = 0; for (const o of Builds.bodyOverlap(M, p.x, p.y, z, null, false, h).values()) t += o; return t; };
        if (sum(HEAD_H) > sum(Builds.SLIDE_H) + 0.02) return true;
        const now = Date.now(), skip = (q) => q.kind !== 'wall' || q.phased, r = 0.05;
        const hit = (h, dx, dy) => Builds.segmentHit(M, p.x - dx, p.y - dy, z + h, p.x + dx, p.y + dy, z + h, now, skip);
        for (const [dx, dy] of [[r, 0], [0, r]]) if (!hit(0.6, dx, dy) && (hit(1.4, dx, dy) || hit(1.7, dx, dy))) return true;
    }
    return false;
}

// Movimiento de un frame (lo llama la vista con el dt real del navegador)
export function frame(p, match, dt, now = Date.now()) {
    if (!p || !p.alive || p.inBus || p.isShockwaving || paused()) return;
    if (p.netSend && back(p)) cleanBack(p);   // (invitado en red: aquí no hay tick)
    finishStep(match, p, now);
    if (p.isKnocked) { p._frameAt = now; knockedStep(p, match, Math.min(0.05, Math.max(0, dt))); return; }
    if (p.hp <= 0) return;
    p._frameAt = now;
    dt = Math.min(0.05, Math.max(0, dt));
    if (p.isFlying) fly(p, p.input || {}, dt, match);
    else groundStep(p, match, p.input || {}, dt, now);
}

// Derribado: se arrastra despacio (quieto mientras le reanima su compañero). Si le llevan a cuestas, va con él
function knockedStep(p, match, dt) {
    const v = p._vel || (p._vel = [0, 0]), c = Carry.carrierOf(match, p);
    if (c) {
        const k = 1 - Math.exp(-dt * 18), z = typeof c.z === 'number' ? c.z : World.heightAt(c.x, c.y);
        p.x += (c.x - p.x) * k; p.y += (c.y - p.y) * k; p.z = (p.z ?? z) + (z - (p.z ?? z)) * k;
        v[0] = v[1] = p.vx = p.vy = p.vz = 0; p.airborne = false; p._fallFrom = null;
        return;
    }
    const inp = p.input || {}, len = Math.hypot(inp.dx || 0, inp.dy || 0), go = len > 0.01 && !p.airborne && !Carry.heldStill(p);
    const k = 1 - Math.exp(-dt * 10);
    v[0] += ((go ? inp.dx / len * Carry.CRAWL : 0) - v[0]) * k;
    v[1] += ((go ? inp.dy / len * Carry.CRAWL : 0) - v[1]) * k;
    if (Math.abs(v[0]) < 1e-3 && Math.abs(v[1]) < 1e-3) v[0] = v[1] = 0;
    p.vx = v[0] * 0.05; p.vy = v[1] * 0.05;
    if (v[0] || v[1]) { if (go) p.rotation = Math.atan2(v[1], v[0]); stepMove(p, match, v, dt); }
    knockedFall(p, match, dt);
}
// No salta, pero la gravedad sigue: si le pilló en el aire, cae al suelo
function knockedFall(p, match, dt) {
    let z = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
    const support = groundUnder(match, p.x, p.y, p.airborne ? z - 1.0 : z);
    if (z > support + 0.05) {
        p.vz = Math.min(p.vz || 0, 0) - GRAVITY * dt;
        z = Math.max(support, z + p.vz * dt);
        p.airborne = z > support;
    } else { z = support; p.vz = 0; p.airborne = false; }
    p.z = z;
    p._fallFrom = null;
}

const JUMP_BUFFER = 150, COYOTE = 110;   // ms: salto pulsado justo antes de aterrizar / justo después de caer de un borde

// Altura de los pies: suelo, rampas y suelos construidos, salto y gravedad
const HEAD_H = Builds.BODY_H, bodyH = Builds.bodyHeight;   // de los pies a lo alto de la cabeza (techos; el muñeco mide 1,85 m)
function jumpNow(p, inp) {
    // Saltar levanta al agachado; deslizándose sale disparado con la inercia del deslizamiento
    if (p.sliding) endSlide(p, false);
    p.crouched = false;
    p.vz = JUMP_V * (p.sprinting ? Stamina.JUMP_K : 1); p._coyote = 0; inp.jumpAt = 0; p._jumpPress = inp.climbAt || 0;
}
function vertical(p, match, inp, dt, now) {
    const g = World.heightAt(p.x, p.y);
    let z = typeof p.z === 'number' ? p.z : g;
    const support = groundUnder(match, p.x, p.y, z);
    p.vz = p.vz || 0;
    const wantJump = !p.isOpeningChest && (inp.jump || now - (inp.jumpAt || 0) < JUMP_BUFFER);
    // Trepar pide una pulsación nueva: con saltar mantenido se sigue saltando, sin agarrarse a nada
    const wantClimb = wantJump && now - (inp.climbAt || 0) < JUMP_BUFFER;

    // Ayuda al jugador a colocarse sobre una construcción (suelo/rampa) al saltar si la tiene por la zona media
    if (wantJump && match && match.builds) {
        for (const q of match.builds) {
            if ((q.phased || q.kind === 'floor' || q.kind === 'ramp') && q.gx === Builds.tileOf(p.x) && q.gy === Builds.tileOf(p.y)) {
                const bTop = Builds.bottomOf(q);
                if (bTop >= z - 0.2 && bTop <= z + 1.4) {
                    z = bTop + 0.05;
                    p.vz = Math.max(p.vz, 2.4);
                    p.airborne = false;
                    inp.jump = false;
                    inp.jumpAt = 0;
                    break;
                }
            }
        }
    }

    if (!p.airborne) {
        if (support < z - STEP_DOWN) { p.airborne = true; p._coyote = now; } // se acabó el suelo bajo los pies: cae
        else z = support;                                         // pegado al suelo (sube rampas y escalones)
        // Saltar junto a un borde a mano (hasta 4 m): trepa en vez de saltar
        if (wantClimb && tryMantle(p, match, inp, z, now, MANTLE_GROUND_MIN)) { inp.jump = false; inp.jumpAt = 0; p.z = z; return; }
        // En la pared de un bloque de hielo no se aguanta: resbala hasta abajo (y no se salta desde ella)
        const ice = support <= g + 0.05 ? World.iceSlope(p.x, p.y) : null;
        if (ice) {
            const nx = p.x + ice.x * ICE_SLIP * dt, ny = p.y + ice.y * ICE_SLIP * dt;
            if (!Builds.moveBlocked(match, p, p.x, p.y, nx, ny)) { p.x = nx; p.y = ny; }
            inp.jump = false; inp.jumpAt = 0; p.z = z; return;
        }
        if (wantJump && p._low !== 2) {   // (metido en un hueco no se salta: no puede ponerse de pie)
            p.airborne = true; jumpNow(p, inp);
            // Salta con el borde de un suelo justo encima (se daría con la cabeza): sale de debajo
            const c = Math.min(Builds.ceilingAt(match, p.x, p.y, z), Builds.mapCeilingAt(p.x, p.y, z), World.thinCeilingAt(p.x, p.y, z));
            if (c < z + p.vz * p.vz / (2 * GRAVITY) + HEAD_H) underLip(p, match, inp, z);
        }
        if (p.airborne) p._fallFrom = z;
    } else if (wantJump && p._coyote && now - p._coyote < COYOTE && p.vz <= 0) {
        // Acaba de pisar el vacío: aún puede saltar
        jumpNow(p, inp); p._fallFrom = z;
    }
    inp.jump = false;
    if (p.airborne) {
        // Pulsando saltar en el aire junto a un borde que queda a mano: se agarra y trepa
        // (con la misma pulsación con la que ha saltado, solo a lo que no se salta: MANTLE_GROUND_MIN desde donde despegó)
        const rise = p._jumpPress === inp.climbAt ? Math.max(0.35, (p._fallFrom ?? z) + MANTLE_GROUND_MIN - z) : 0.35;
        if (wantClimb && tryMantle(p, match, inp, z, now, rise)) { inp.jumpAt = 0; p.z = z; return; }
        p.vz -= GRAVITY * dt;
        const z0 = z;
        z += p.vz * dt;
        // Techo (construcción o planta de un edificio): la cabeza choca y empieza a caer
        if (p.vz > 0) {
            const ceil = Math.min(Builds.ceilingAt(match, p.x, p.y, z0), Builds.mapCeilingAt(p.x, p.y, z0), World.thinCeilingAt(p.x, p.y, z0), roofCeilingAt(p.x, p.y, z0));
            if (z + HEAD_H > ceil && !underLip(p, match, inp, z0)) { z = Math.max(z0, ceil - HEAD_H); p.vz = 0; }
        }
        p._fallFrom = Math.max(p._fallFrom ?? z, z);
        const land = Math.max(groundUnder(match, p.x, p.y, Math.max(z - 1.0, p.vz < 0 ? z0 - 1.3 : -Infinity), z0), World.furnSurfaceAt(p.x, p.y, z0 - 1.0), World.thinSurfaceAt(p.x, p.y, z0 - 0.55));   // superficies hasta 0,3 m por encima de los pies (cayendo, todo lo cruzado en este paso: con pocos FPS se colaba por los suelos finos)
        if (p.vz <= 0 && z <= land) {
            const drop = (p._fallFrom ?? land) - land;
            z = land; p.vz = 0; p.airborne = false; p._fallFrom = null;
            // Daño de caída desde 3 pisos, solo a la vida y sin matar (Match.fallDamage, igual que los bots)
            // (el invitado en red se mueve en su navegador: se lo pide al anfitrión, que lleva su vida)
            if (drop >= 12) {
                if (p.netSend) p.netSend('fall', [Math.round(drop * 10) / 10]);
                else if (match.fallDamage) match.fallDamage(p, drop);
            }
            // Agacharse pulsado justo antes de tocar el suelo: se agacha (o se desliza si llega rápido)
            if (p._crouchQueued && now - p._crouchQueued < CROUCH_BUFFER) crouchAction(p, now);
            p._crouchQueued = 0;
        }
    }
    p.z = z;
    const onSolid = World.solidSurfaceAt && World.solidSurfaceAt(p.x, p.y, z) > g + 0.3;
    if (!p.airborne && z < g + 1.5 && !World.isWalkable(p.x, p.y) && !World.shapeOnly(p.x, p.y) && !World.thinAt(p.x, p.y) && !World.isIndoor(p.x, p.y) && !onSolid && !(objSurfaceAt(p.x, p.y) >= z - 0.35)) {
        const w = World.nearestWalkable(p.x, p.y, 4);
        if (w) { p.x = w.x; p.y = w.y; }
    }
}

function moveGround(p, match, inp, dt, now) {
    const len = Math.hypot(inp.dx || 0, inp.dy || 0);
    const firing = now - (p.lastShotTime || 0) < 500;
    // Esprintar: solo hacia delante (hasta 60° de donde miras), sin disparar, apuntar ni curarse.
    // Esprintar levanta al que está agachado.
    const yaw = p.lookYaw;
    const ahead = len < 0.01 || typeof yaw !== 'number' || (inp.dx * -Math.sin(yaw) + inp.dy * -Math.cos(yaw)) / len > 0.5;
    const wantSprint = !!inp.sprint && len > 0.01 && ahead && !firing && !p.ads && !p.isHealing && p.carrying == null && Stamina.ready(p);
    if (p._low && !p.sliding && !p.airborne && !p.crouched) p.crouched = p._ducked = true;   // (se levanta al salir: autoDuck)
    if (wantSprint && p.crouched && !p.airborne) { if (p._low) p._ducked = true; else p.crouched = false; }
    p.sprinting = wantSprint && !p.sliding && (!p.crouched || !!p._ducked);
    const v = p._vel || (p._vel = [0, 0]);
    if (p.sliding && p.airborne) endSlide(p, false);   // se sale de un borde: sigue con la inercia en el aire
    if (p.sliding) slideStep(p, match, inp, len, dt);
    else {
        // Apuntando se anda algo más despacio (y más preciso); agachado, más despacio aún
        const sp = p.isHealing ? HEAL_WALK
            : p.crouched && !p._ducked ? (p.ads ? CROUCH * 0.85 : CROUCH)
            : p.carrying != null ? RUN * Carry.CARRY_MULT
            : p.sprinting ? SPRINT : (p.ads ? RUN * 0.8 : RUN);
        const tvx = len > 0.01 ? inp.dx / len * sp : 0;
        const tvy = len > 0.01 ? inp.dy / len * sp : 0;
        // Inercia corta: arranca y frena rápido; en el aire se controla menos
        const k = 1 - Math.exp(-dt * (p.airborne ? 4 : 16));
        v[0] += (tvx - v[0]) * k;
        v[1] += (tvy - v[1]) * k;
    }
    if (Math.abs(v[0]) < 1e-3 && Math.abs(v[1]) < 1e-3) v[0] = v[1] = 0;
    // vx/vy: lo que avanza en un tick de 50 ms (lo usan la IA, la dispersión y el resto del simulador)
    p.vx = v[0] * 0.05; p.vy = v[1] * 0.05;
    if (!v[0] && !v[1]) return;
    if (p.sliding) p.rotation = Math.atan2(p._slide.dy, p._slide.dx);
    else if (len > 0.01) p.rotation = Math.atan2(inp.dy, inp.dx);

    const moved = stepMove(p, match, v, dt);
    if (!p.sliding) return;
    // Deslizándose contra una pared: si choca de frente se para (agachado); si roza, sigue a lo largo
    if (!moved) { endSlide(p, true); return; }
    if (moved === 1) {
        const s = Math.hypot(v[0], v[1]);
        if (s <= CROUCH + 0.05) endSlide(p, true);
        else { p._slide.dx = v[0] / s; p._slide.dy = v[1] / s; p._slide.s = s; }
    }
}

// Avanza v·dt chocando con paredes y bordes. 2 = entero, 1 = rozando un obstáculo, 0 = parado.
function stepMove(p, match, v, dt) {
    const sx = v[0] * dt, sy = v[1] * dt;
    // Fuera de lo transitable (agua, edificios del mapa) solo se puede estar encima de una construcción
    // (antes bastaba con ir alto: saltando cuesta abajo te colabas y luego te recolocaba de golpe)
    const z = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
    const supported = (x, y) => match.builds && match.builds.length && Builds.surfaceAt(match, x, y, z) > World.heightAt(x, y) + 1.5;
    const onObject = (x, y) => { const t = objSurfaceAt(x, y); return t > -Infinity && z >= t - 0.35; };   // encima de una roca, un coche…
    // Subiendo en un salto no se mete bajo el borde de un suelo al que va a llegar con las manos (se
    // daría con la cabeza): se queda pegado al borde y trepa
    // (solo si es un borde: si ya tiene ese techo encima, por ejemplo dentro de una casa, no)
    let rise = p.airborne && p.vz > 0 ? p.vz * p.vz / (2 * GRAVITY) : 0;
    const lowRoof = (x, y) => {
        const c = Math.min(Builds.ceilingAt(match, x, y, z), Builds.mapCeilingAt(x, y, z));
        return c < z + rise + HEAD_H && c + 0.2 <= z + rise + 2.2;
    };
    if (rise && lowRoof(p.x, p.y)) rise = 0;
    const lip = (x, y) => rise > 0 && lowRoof(x, y);
    const tall = bodyH(p) + 0.13;   // (agachado o deslizándose cabe por huecos más bajos)
    const free = (x, y) => x > 0.2 && y > 0.2 && x < 99.8 && y < 99.8 && (World.isWalkable(x, y) || World.shapeOnly(x, y) || World.isIndoor(x, y) || World.thinAt(x, y) || supported(x, y) || onObject(x, y)) && !lip(x, y) && !(inRoof(x, y, z) && !inRoof(p.x, p.y, z))
        && !Builds.moveBlocked(match, p, p.x, p.y, x, y) && !Builds.mapMoveBlocked(p, p.x, p.y, x, y) && !World.thinBlocked(p.x, p.y, x, y, z, tall) && !World.vegBlocked(p.x, p.y, x, y, z) && !World.furnBlocked(p.x, p.y, x, y, z, tall) && !World.iceStep(p.x, p.y, x, y, z);
    if (free(p.x + sx, p.y + sy)) { p.x += sx; p.y += sy; return 2; }
    // Deslizarse a lo largo de la pared / el obstáculo
    if (free(p.x + sx, p.y)) { p.x += sx; v[1] *= 0.3; return 1; }
    if (free(p.x, p.y + sy)) { p.y += sy; v[0] *= 0.3; return 1; }
    v[0] *= 0.2; v[1] *= 0.2;
    return 0;
}

// ---------- Agacharse y deslizarse ----------
// La tecla de agacharse alterna agachado / de pie. Esprintando (yendo rápido) en vez de agacharse
// se desliza: sale con un impulso, pierde velocidad en llano y cuesta arriba, la gana cuesta abajo
// y al frenarse se queda agachado. Saltar durante el deslizamiento conserva la inercia. En el aire
// la pulsación se guarda un momento y vale al aterrizar.
export function crouchPress(p, now = Date.now()) {
    if (!p || !p.alive || p.inBus || p.isFlying || p.isKnocked || p.isShockwaving || p._mantle) return;
    if (p.airborne) { p._crouchQueued = now; return; }
    crouchAction(p, now);
}
function crouchAction(p, now) {
    if (p.carrying != null) return;                            // (con alguien a cuestas no se agacha)
    if (p.sliding) { endSlide(p, false); return; }            // otra vez: se levanta
    const v = p._vel || [0, 0], sp = Math.hypot(v[0], v[1]);
    if (!p.crouched && sp >= SLIDE_MIN && !p.isHealing && !p.isOpeningChest) {
        p.sliding = true; p.crouched = false; p.sprinting = false;
        p._slide = { dx: v[0] / sp, dy: v[1] / sp, s: Math.max(SLIDE_START, sp) };
        p._slideAt = now;
        return;
    }
    if (p.crouched && p._low) { p._ducked = !p._ducked; return; }   // (no cabe de pie: se levantará al salir)
    p.crouched = !p.crouched;
}
function endSlide(p, toCrouch) { p.sliding = false; p._slide = null; p.crouched = !!toCrouch; }

function slideStep(p, match, inp, len, dt) {
    const sl = p._slide, v = p._vel;
    // Se puede girar un poco hacia donde empujas (hacia atrás no frena ni gira)
    if (len > 0.01) {
        const cur = Math.atan2(sl.dy, sl.dx);
        let d = Math.atan2(inp.dy, inp.dx) - cur;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        if (Math.abs(d) < 2.4) {
            const a = cur + Math.max(-SLIDE_TURN * dt, Math.min(SLIDE_TURN * dt, d));
            sl.dx = Math.cos(a); sl.dy = Math.sin(a);
        }
    }
    // Pendiente bajo los pies en la dirección del deslizamiento (terreno, rampas y suelos)
    const z = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
    const hAt = (x, y) => groundUnder(match, x, y, z);
    const L = 0.1;
    const slope = Math.max(-1, Math.min(1, (hAt(p.x + sl.dx * L, p.y + sl.dy * L) - hAt(p.x, p.y)) / (L * S)));
    sl.s = Math.min(SLIDE_MAX, sl.s - (SLIDE_FRICTION + SLIDE_SLOPE * slope) * dt);
    if (sl.s <= CROUCH + 0.05) { endSlide(p, true); v[0] = sl.dx * CROUCH; v[1] = sl.dy * CROUCH; return; }
    v[0] = sl.dx * sl.s; v[1] = sl.dy * sl.s;
}

// ---------- Trepar ----------
// Pulsando saltar junto a un borde (suelo construido, rampa, tejado o planta de un edificio, roca,
// coche, contenedor…) que queda a mano (hasta MANTLE_REACH por encima de los pies: una pared entera),
// se agarra y sube encima; desde el suelo o en el aire. Tiene que ser a propósito: pulsación nueva (no
// mantenida) y avanzando de frente hacia el borde. El HUD avisa cuando se puede (canClimb).
const CLIMB_FACING = 0.65;   // coseno: hasta ~50° entre lo que avanzas y donde miras / la pared
function findMantle(p, match, inp, z, minRise) {
    // Solo a propósito: avanzando hacia el borde y mirándolo; ni construyendo, ni apuntando, ni a tiros
    if (p.isOpeningChest || p.isHealing || p.buildMode || p.ads || p.carrying != null || Date.now() - (p.lastShotTime || 0) < 500) return null;
    const len = Math.hypot(inp.dx || 0, inp.dy || 0);
    if (len < 0.01) return null;
    const dirs = [[inp.dx / len, inp.dy / len]];
    if (typeof p.lookYaw === 'number' && dirs[0][0] * -Math.sin(p.lookYaw) + dirs[0][1] * -Math.cos(p.lookYaw) < CLIMB_FACING) return null;
    const ref = z + MANTLE_REACH - 1.3;      // surfaceAt da lo que hay hasta 1,3 m por encima de ref
    const under = roofCeilingAt(p.x, p.y, z) < Infinity;   // (desde dentro de la casa no se trepa a su tejado)
    // (contenedores: con su forma; desde dentro de uno no se trepa a su techo)
    const inBox = World.thinCeilingAt(p.x, p.y, z) < z + MANTLE_REACH;
    const boxTop = (x, y) => inBox ? -Infinity : World.thinSurfaceAt(x, y, z + MANTLE_REACH - 0.6);
    const objTop = (x, y) => Math.max(objSurfaceAt(x, y, ref), under ? -Infinity : roofSurfaceAt(x, y, ref), boxTop(x, y));
    for (const [dx, dy] of dirs) for (const d of [0.04, 0.07, 0.1, 0.13, 0.16]) {
        const x = p.x + dx * d, y = p.y + dy * d;
        if (x < 0.5 || y < 0.5 || x > 99.5 || y > 99.5) continue;
        const g = World.heightAt(x, y);
        const obj = objTop(x, y);
        const top = Math.max(Builds.surfaceAt(match, x, y, ref), Builds.mapSurfaceAt(x, y, ref), obj);
        if (top <= z + minRise || top > z + MANTLE_REACH || top < g + 0.3) continue;
        // De frente: corriendo pegado a un borde (rozándolo) no se trepa
        const high = (hx, hy) => Math.max(Builds.surfaceAt(match, hx, hy, ref), Builds.mapSurfaceAt(hx, hy, ref), objTop(hx, hy)) > z + minRise;
        const hx = high(x, p.y), hy = high(p.x, y);
        if ((hx && !hy && Math.abs(dx) < CLIMB_FACING) || (hy && !hx && Math.abs(dy) < CLIMB_FACING)) continue;
        if (!(World.isWalkable(x, y) || World.isIndoor(x, y) || top > g + 1.5 || obj >= top - 0.01)) continue;
        // Sitio para la cabeza encima del borde
        if (Math.min(Builds.ceilingAt(match, x, y, top), Builds.mapCeilingAt(x, y, top)) < top + HEAD_H) continue;
        if (!World.thinFits(p.x, p.y, x, y, top, HEAD_H)) continue;
        // ...y al subir. Si está pegado al borde y ya tiene el suelo encima de la cabeza, se agarra
        // desde justo antes del borde (a menos de 0,8 m hacia atrás)
        const roofAt = (bx, by) => Math.min(Builds.ceilingAt(match, bx, by, z), Builds.mapCeilingAt(bx, by, z));
        let sx = p.x, sy = p.y;
        if (roofAt(sx, sy) < top + HEAD_H) {
            sx = null;
            for (const b of [0.03, 0.06, 0.1]) {
                const bx = p.x - dx * b, by = p.y - dy * b;
                if (roofAt(bx, by) >= top + HEAD_H && !Builds.moveBlocked(match, p, p.x, p.y, bx, by) && !Builds.mapMoveBlocked(p, p.x, p.y, bx, by)) { sx = bx; sy = by; break; }
            }
            if (sx == null) continue;
        }
        // Ninguna pared entre medias a la altura del cuerpo ya subido
        const up = { z: top };
        if (Builds.moveBlocked(match, up, sx, sy, x, y) || Builds.mapMoveBlocked(up, sx, sy, x, y)) continue;
        return { sx, sy, x, y, top };
    }
    return findIceEdge(p, match, dirs, z, minRise) || findVault(p, match, dirs, z, minRise);
}
// Canto de un bloque de hielo a mano: se trepa hasta el llano de arriba
function findIceEdge(p, match, dirs, z, minRise) {
    if (!World.ice) return null;
    for (const [dx, dy] of dirs) for (const d of [0.12, 0.2, 0.28, 0.36, 0.44]) {
        const x = p.x + dx * d, y = p.y + dy * d;
        if (x < 0.5 || y < 0.5 || x > 99.5 || y > 99.5) break;
        const top = World.heightAt(x, y);
        if (top > z + MANTLE_REACH) break;
        if (top <= z + minRise || !World.isWalkable(x, y) || World.iceSlope(x, y) || !World.iceSlope(p.x + dx * d / 2, p.y + dy * d / 2)) continue;
        const up = { z: top };
        if (Math.min(Builds.ceilingAt(match, x, y, top), Builds.ceilingAt(match, p.x, p.y, z)) < top + HEAD_H || Builds.moveBlocked(match, up, p.x, p.y, x, y)) return null;
        return { sx: p.x, sy: p.y, x, y, top };
    }
    return null;
}
// Pared construida sin nada donde subirse detrás: se trepa y se pasa al otro lado, donde se cae. La
// cruza en perpendicular, por donde quepa el cuerpo entero (lo alto de la pared, o de la media pared
// editada), si no hay otra encima, ni un techo, ni algo pegado al otro lado.
const VAULT_DIST = 0.16;  // hasta 1,3 m de la pared (el cuerpo se queda a 0,84)
function findVault(p, match, dirs, z, minRise) {
    if (!match.builds || !match.builds.length) return null;
    const now = Date.now(), noWall = (q) => q.kind !== 'wall';
    for (const [dx, dy] of dirs) {
        // La pared que tiene delante, en el eje hacia el que más va (las paredes van en x o en y)
        const n = Math.abs(dx) > Math.abs(dy) ? [Math.sign(dx), 0] : [0, Math.sign(dy)];
        if (Math.max(Math.abs(dx), Math.abs(dy)) < CLIMB_FACING + 0.1) continue;   // en diagonal, no se sabe si la quiere trepar
        let dist = Infinity, low = Infinity;   // low: lo alto de la pared más baja que tiene delante
        for (const h of [0.5, 1.0, 1.7]) {
            const hit = Builds.segmentHit(match, p.x, p.y, z + h, p.x + n[0] * VAULT_DIST, p.y + n[1] * VAULT_DIST, z + h, now, noWall);
            if (!hit) continue;
            dist = Math.min(dist, hit.t * VAULT_DIST);
            low = Math.min(low, Builds.bottomOf(hit.piece) + Builds.LEVEL_H - z);
        }
        if (dist === Infinity) continue;
        // En cuesta, la pared medio enterrada lleva otra encima puesta sola (Builds.autoWallLvl): son la
        // misma pared para quien la construye, así que se trepan las dos
        const reach = low < 2.3 ? Math.max(MANTLE_REACH, low + Builds.LEVEL_H + 0.1) : MANTLE_REACH;
        const d = dist + Builds.BODY_R + 0.04, x = p.x + n[0] * d, y = p.y + n[1] * d;
        if (x < 0.5 || y < 0.5 || x > 99.5 || y > 99.5) continue;
        // Al otro lado tiene que haber donde caer (no dentro de una roca, agua…)
        const g = World.heightAt(x, y), land = groundUnder(match, x, y, z + reach - 1.3);
        if (!(World.isWalkable(x, y) || World.isIndoor(x, y) || land > g + 1.5 || objSurfaceAt(x, y) > -Infinity)) continue;
        const roof = Math.min(Builds.ceilingAt(match, p.x, p.y, z), Builds.mapCeilingAt(p.x, p.y, z), World.thinCeilingAt(p.x, p.y, z));
        for (let top = Math.ceil((z + minRise) * 10) / 10; top <= z + reach; top += 0.1) {
            if (top + 0.2 + HEAD_H > roof) break;
            if (land > top) continue;
            const up = { z: top, isHuman: true, airborne: true };
            if (Builds.moveBlocked(match, up, p.x, p.y, x, y)) continue;
            if (Builds.mapMoveBlocked(up, p.x, p.y, x, y) || World.thinBlocked(p.x, p.y, x, y, top)) break;
            if (Math.min(Builds.ceilingAt(match, x, y, top), Builds.mapCeilingAt(x, y, top), World.thinCeilingAt(x, y, top)) < top + 0.2 + HEAD_H) break;
            return { sx: p.x, sy: p.y, x, y, top: top + 0.2, over: true };   // (+0,2: moveBlocked perdona los pies un poco por debajo del borde)
        }
    }
    return null;
}
// Lo mismo para un bot que va hacia (dx, dy), unitario (MatchPlayer._tryClimb)
export const climbSpot = (p, match, dx, dy, z) => findMantle({ x: p.x, y: p.y, carrying: null, lastShotTime: p.lastShotTime, isHealing: p.isHealing, isOpeningChest: p.isOpeningChest, id: p.id, team: p.team }, match, { dx, dy }, z, MANTLE_GROUND_MIN);
function tryMantle(p, match, inp, z, now, minRise) {
    const m = findMantle(p, match, inp, z, minRise);
    if (!m) return false;
    // Cuanto más alto, más tarda (1 m: ~0,4 s; una pared entera: ~0,8 s)
    p._mantle = { x0: m.sx, y0: m.sy, z0: z, x1: m.x, y1: m.y, z1: m.top, over: !!m.over, t0: now, dur: 280 + 130 * (m.top - z) };
    inp.climbAt = 0;
    p.vz = 0; p.crouched = false; p._fallFrom = null; p._crouchQueued = 0; p._vel = [0, 0];
    if (p.sliding) endSlide(p, false);
    return true;
}
// ¿Puede trepar ahora si pulsa saltar? (para el aviso del HUD)
export function canClimb(match, p) {
    if (!match || !p || !p.alive || p.inBus || p.isFlying || p.isKnocked || p._mantle || p.isShockwaving) return false;
    const z = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
    return !!findMantle(p, match, p.input || {}, z, p.airborne ? 0.35 : MANTLE_GROUND_MIN);
}
// Saltando justo debajo del borde de un suelo (hacia el que empuja): en vez de darse con la cabeza,
// se recoloca hasta 0,8 m hacia atrás, fuera del borde, y sigue subiendo (así puede trepar)
function underLip(p, match, inp, z) {
    const len = Math.hypot(inp.dx || 0, inp.dy || 0);
    if (len < 0.01) return false;
    const dx = inp.dx / len, dy = inp.dy / len;
    for (const b of [0.03, 0.06, 0.1]) {
        const bx = p.x - dx * b, by = p.y - dy * b;
        if (Math.min(Builds.ceilingAt(match, bx, by, z), Builds.mapCeilingAt(bx, by, z)) < z + HEAD_H + 1) continue;
        if (Builds.moveBlocked(match, p, p.x, p.y, bx, by) || Builds.mapMoveBlocked(p, p.x, p.y, bx, by)) return false;
        if (!(World.isWalkable(bx, by) || World.isIndoor(bx, by) || objSurfaceAt(bx, by) <= z)) return false;
        p.x = bx; p.y = by;
        return true;
    }
    return false;
}

// Animación de trepar: primero sube, luego pasa por encima del borde
function mantleStep(p, now) {
    const m = p._mantle, t = Math.min(1, (now - m.t0) / m.dur);
    const e = (k) => k * k * (3 - 2 * k);
    const up = e(Math.min(1, t / 0.65)), fw = e(Math.max(0, (t - 0.35) / 0.65));
    p.z = m.z0 + (m.z1 - m.z0) * up;
    p.x = m.x0 + (m.x1 - m.x0) * fw;
    p.y = m.y0 + (m.y1 - m.y0) * fw;
    p.vx = p.vy = 0; p.airborne = true; p.vz = 0;
    if (t < 1) return;
    p._mantle = null; p.airborne = false; p._fallFrom = null; p.z = m.z1;
    const d = Math.hypot(m.x1 - m.x0, m.y1 - m.y0) || 1;
    p._vel = [(m.x1 - m.x0) / d * RUN * 0.5, (m.y1 - m.y0) / d * RUN * 0.5];
    if (m.over) { p.airborne = true; p._coyote = 0; p._fallFrom = m.z1; }   // ha pasado la pared: cae al otro lado
}

// ---------- Acciones (las llama la vista con el ratón y el teclado) ----------
// Partida en red (js/play/net/): en el navegador del invitado su jugador lleva p.netSend y estas
// acciones no se aplican aquí, se mandan al anfitrión, que ejecuta la partida (moverse, mirar,
// cambiar de arma o de material sí son locales y viajan con su estado).
export function selectSlot(p, slot) {
    if (!SLOTS.includes(slot) || p.held === slot) return;
    if (slot !== 'PICKAXE' && !p.inventory[slot]) return;
    if (p.isHealing) cancelHeal(p);
    // Cambiar de arma corta la recarga de la que guardas (hay que acabarla con ella en la mano)
    const prev = heldWeapon(p);
    if (prev && p._reloadUntil && p._reloadUntil[prev.type]) p._reloadUntil[prev.type] = 0;
    p.held = slot;
    p._switchAt = p._equipAt = Date.now();
    const w = heldWeapon(p);
    if (w) setMag(p, w, Loot.magOf(p, w));
}

// Al dejar de construir o de editar se vuelve a sacar el arma: tarda lo mismo que al cambiar a ella
// (EQUIP_MS) en poder disparar
export const drawWeapon = (p) => { p._equipAt = Date.now(); };

export function cycleSlot(p, step) {
    const usable = ['PICKAXE', ...order(p)].filter(s => s === 'PICKAXE' || p.inventory[s]);
    const i = Math.max(0, usable.indexOf(p.held));
    selectSlot(p, usable[(i + step + usable.length) % usable.length]);
}

export const heldWeapon = (p) => { const e = p.inventory && p.inventory[p.held]; return e && e.type ? e : null; };
const setMag = (p, w, n) => { w.mag = n; (p._ammo || (p._ammo = {}))[w.type] = n; };

export function reload(p, now = Date.now()) {
    if (p && p.isKnocked) return;
    if (p && p.netSend) return p.netSend('reload', []);   // invitado en red
    const w = heldWeapon(p);
    if (!w) return;
    const t = w.type;
    p._reloadUntil = p._reloadUntil || {};
    if (p._reloadUntil[t] || Loot.magOf(p, w) >= MAGS[t].size) return;
    if (!(Loot.ammoOf(p)[Loot.ammoType(t)] > 0)) return note(p, Loot.ammoType(t) === 'RIFLE' ? 'Sin munición de fusil' : 'Sin munición de escopeta');
    p._reloadUntil[t] = now + reloadMs(w);
}

export const isReloading = (p, t) => !!(p._reloadUntil && p._reloadUntil[t]);

function cancelHeal(p) {
    p.isHealing = false;
    p.activeHealItem = null;
    p.waitTime = 0;
}

// Botón izquierdo. ray = { o: [X, Y, Z], d: [dx, dy, dz] } en metros (desde la cámara, por el centro de la pantalla)
const paused = () => typeof window !== 'undefined' && window.sim && window.sim.isPaused;

export function primary(match, p, ray, now = Date.now()) {
    if (p && p.netSend) return p.netSend('primary', [ray]);   // invitado en red
    if (paused()) return;
    if (!p.alive || p.isKnocked || p.inBus || p.isFlying || p.isOpeningChest || p.isShockwaving) return;
    if (p.carrying != null) { if (Carry.canDrop(p, now)) { Carry.drop(match, p); p._switchAt = now; } return; }   // suelta a quien lleva
    if (now - (p._switchAt || 0) < 150 || p.buildMode) return;
    if (p.held === 'PICKAXE') return swing(match, p, ray, now);
    const w = heldWeapon(p);
    const click = now - (p._trigAt || 0) > 150;   // (pulsado ahora; con el gatillo apretado se llama en cada imagen)
    p._trigAt = now;
    if (w) return shoot(match, p, w, ray, now, click);
    useItem(match, p, p.held, ray, now);
}

function eyeOf(p) {
    const z = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
    return [p.x * S, z + eyeHeight(p), p.y * S];
}

// Del rayo de la cámara al rayo del jugador: apunta a lo que hay en el centro de la pantalla
// (ignorando lo que queda entre la cámara y el jugador) y dispara desde sus ojos.
function aimFrom(match, p, ray, now) {
    const eye = eyeOf(p);
    const [ox, oy, oz] = ray.o, [dx, dy, dz] = ray.d;
    const skip = (eye[0] - ox) * dx + (eye[1] - oy) * dy + (eye[2] - oz) * dz; // metros hasta el jugador
    const far = castRay(match, p, [ox, oy, oz], [dx, dy, dz], Math.max(0, skip), 400, now);
    const tx = ox + dx * far.t, ty = oy + dy * far.t, tz = oz + dz * far.t;
    const v = [tx - eye[0], ty - eye[1], tz - eye[2]];
    const L = Math.hypot(...v) || 1;
    return { eye, dir: [v[0] / L, v[1] / L, v[2] / L], dist: L, aimKind: far.kind };
}

// ¿Hay algo entre sus ojos y lo que hay en el centro de la pantalla? (en tercera persona la
// cámara ve por encima de un muro que tapa al personaje). Devuelve { blocked, at: [X,Y,Z] }.
export function aimCheck(match, p, ray, now = Date.now()) {
    const { eye, dir, dist } = aimFrom(match, p, ray, now);
    if (dist < 1) return { blocked: false };
    const h = castRay(match, p, eye, dir, 0.3, Math.max(0.4, dist - 0.6), now);
    if (h.kind === 'build' || h.kind === 'ground') return { blocked: true, at: [eye[0] + dir[0] * h.t, eye[1] + dir[1] * h.t, eye[2] + dir[2] * h.t] };
    return { blocked: false };
}

function spreadDir(d, deg) {
    return deg <= 0 ? d : offsetDir(d, Math.random() * Math.PI * 2, Math.sqrt(Math.random()) * deg);
}

// Desvía d un ángulo de deg grados hacia a (0 = derecha, 90° = arriba o abajo)
function offsetDir(d, a, deg) {
    const r = deg * Math.PI / 180;
    // Base ortonormal alrededor de d
    const up = Math.abs(d[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0];
    let u = [d[1] * up[2] - d[2] * up[1], d[2] * up[0] - d[0] * up[2], d[0] * up[1] - d[1] * up[0]];
    const ul = Math.hypot(...u); u = u.map(x => x / ul);
    const v = [d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0]];
    const k = Math.tan(r), ca = Math.cos(a) * k, sa = Math.sin(a) * k;
    const o = [d[0] + u[0] * ca + v[0] * sa, d[1] + u[1] * ca + v[1] * sa, d[2] + u[2] * ca + v[2] * sa];
    const ol = Math.hypot(...o);
    return o.map(x => x / ol);
}

// Lo primero que toca un rayo: un rival (cuerpo o cabeza), una construcción o el terreno.
// Devuelve { t, kind: 'player'|'build'|'ground'|null, target, head, piece }
export function castRay(match, p, o, d, tMin, tMax, now) {
    let best = { t: tMax, kind: null };
    // Jugadores: cápsula vertical (cuerpo) + esfera (cabeza)
    for (const e of match.alivePlayers) {
        if (e === p || e.inBus || !e.alive || e.carriedBy != null || (p.team != null && e.team === p.team)) continue;
        const vp = hooks.posOf && hooks.posOf(e);
        const fz = vp ? vp.z : (typeof e.z === 'number' ? e.z : (e.isFlying ? (e.airZ ?? World.heightAt(e.x, e.y)) : World.heightAt(e.x, e.y)));
        const c = vp ? [vp.x * S, fz, vp.y * S] : [e.x * S, fz, e.y * S];
        const knocked = e.isKnocked;
        // Cabeza
        const hc = [c[0], fz + (knocked ? BODY.headDown : e.crouch ? BODY.headLow : BODY.head), c[2]]; // (bots agachados: más bajos)
        const th = (hc[0] - o[0]) * d[0] + (hc[1] - o[1]) * d[1] + (hc[2] - o[2]) * d[2];
        if (th > tMin && th < best.t) {
            const q = [o[0] + d[0] * th - hc[0], o[1] + d[1] * th - hc[1], o[2] + d[2] * th - hc[2]];
            if (Math.hypot(...q) < BODY.headR) { best = { t: th, kind: 'player', target: e, head: !knocked }; continue; }
        }
        // Cuerpo: punto del rayo más cercano al eje vertical
        const hh = d[0] * d[0] + d[2] * d[2];
        if (hh < 1e-6) continue;
        const tb = ((c[0] - o[0]) * d[0] + (c[2] - o[2]) * d[2]) / hh;
        if (tb <= tMin || tb >= best.t) continue;
        const px = o[0] + d[0] * tb, py = o[1] + d[1] * tb, pz = o[2] + d[2] * tb;
        const top = fz + (knocked ? BODY.topDown : e.crouch ? BODY.topLow : BODY.top);   // (tumbado: bajo pero largo)
        if (Math.hypot(px - c[0], pz - c[2]) < (knocked ? BODY.rDown : BODY.r) && py > fz + 0.05 && py < top) best = { t: tb, kind: 'player', target: e, head: false };
    }
    // Construcciones (en coordenadas de mapa)
    const a = [o[0] + d[0] * tMin, o[1] + d[1] * tMin, o[2] + d[2] * tMin];
    const b = [o[0] + d[0] * best.t, o[1] + d[1] * best.t, o[2] + d[2] * best.t];
    const bh = Builds.segmentHit(match, a[0] / S, a[2] / S, a[1], b[0] / S, b[2] / S, b[1], now);
    if (bh) best = { t: tMin + (best.t - tMin) * bh.t, kind: 'build', piece: bh.piece };
    // El mapa (terreno, edificios y objetos), con la forma que se ve: ShotLine.js, igual que los bots
    const b2 = [o[0] + d[0] * best.t, o[1] + d[1] * best.t, o[2] + d[2] * best.t];
    const h = World.shotHit(a[0] / S, a[2] / S, a[1], b2[0] / S, b2[2] / S, b2[1], match);
    if (h) best = { t: tMin + (best.t - tMin) * h.t, kind: 'ground', mapPiece: h.piece || undefined, obj: h.ob || undefined };
    return best;
}

// Lo mismo sin contar jugadores (para dibujar dónde acaban las balas de los demás): { t, kind, mat }
export function castWorld(match, o, d, tMin, tMax) {
    const h = castRay(Object.create(match, { alivePlayers: { value: [] } }), {}, o, d, tMin, tMax, Date.now());
    return { t: h.t, kind: h.kind, mat: (h.piece || h.mapPiece || h.obj || {}).mat };
}

function shoot(match, p, w, ray, now, click) {
    const t = w.type;
    if (isReloading(p, t)) {
        // Cartucho a cartucho: un clic corta la recarga y dispara con los que ya haya metido
        if (!MAGS[t].shell || !click || Loot.magOf(p, w) <= 0) return;
        p._reloadUntil[t] = 0;
    }
    // Cada arma lleva su propia espera entre disparos (disparar el fusil no retrasa la escopeta)
    if (cooling(p, t, rateOf(t), now) || now - (p._equipAt || 0) < equipMs(t)) return;
    const mag = Loot.magOf(p, w);
    if (mag <= 0) {
        if (!(Loot.ammoOf(p)[Loot.ammoType(t)] > 0) && now - (p._dryAt || 0) > 400) { p._dryAt = now; note(p, 'Sin munición'); }
        reload(p, now); return;
    }
    if (p.isHealing) cancelHeal(p);
    const stats = WEAPONS[t].stats[w.rarity];
    const { eye, dir } = aimFrom(match, p, ray, now);
    // Dispersión: el primer tiro (tras una pausa) es preciso; disparar seguido abre la mira;
    // moverse o estar en el aire la abre más y apuntar (clic derecho) la cierra
    const spread = spreadOf(p, w, now);
    if (t === 'RIFLE') { p._bloom = Math.min(1, bloomOf(p, now) + BLOOM_SHOT); p._bloomAt = now; }
    const pellets = t === 'SHOTGUN' ? PELLETS.length : 1;
    const last = t === 'PISTOL' && mag === 1;      // (la última bala de la pistola suena distinta; pega lo mismo)
    const wreck = t === 'SHOTGUN' ? stats.dmg / pellets : stats.build ?? stats.dmg * 0.9;   // a construcciones y objetos
    const impacts = [];

    let total = 0, head = false, victim = null, hitPos = null, built = null;
    for (let k = 0; k < pellets; k++) {
        const d = t === 'SHOTGUN' ? offsetDir(dir, PELLETS[k][0], PELLETS[k][1] * spread) : spreadDir(dir, spread);
        const h = castRay(match, p, eye, d, 0.3, RANGE_M[t], now);
        const end = [eye[0] + d[0] * h.t, eye[1] + d[1] * h.t, eye[2] + d[2] * h.t];
        if (!hitPos || h.kind === 'player') hitPos = end;
        impacts.push({ p: end, kind: h.mapPiece ? 'build' : h.kind || null, shield: h.kind === 'player' && h.target.shield > 0, head: !!h.head, mat: (h.piece || h.mapPiece || h.obj || {}).mat });
        if (h.kind === 'player') {
            let dmg;
            if (t === 'SHOTGUN') dmg = pelletDamage(stats.dmg, h.t);
            else dmg = stats.dmg * (t === 'PISTOL' ? pistolFalloff(h.t) : rifleFalloff(h.t));
            if (h.head) { dmg *= stats.hs || 1.5; head = true; }
            if (victim && victim !== h.target) continue; // con la escopeta, un solo blanco por disparo
            victim = h.target;
            total += dmg;
        } else if (h.kind === 'build') {
            Builds.damage(match, h.piece, wreck, p);
            built = h.piece;
        } else if (h.mapPiece) {
            Builds.damageMap(h.mapPiece, wreck);   // pared de un edificio
        } else if (h.obj) World.damageObject(h.obj, wreck);
    }
    setMag(p, w, mag - 1);
    if (w.mag <= 0) reload(p, now);
    // Para la vista: chispas donde ha dado cada perdigón y el número de daño sobre el rival
    p._impacts = (p._impacts || []).filter(i => now - i.at < 300).concat(impacts.map(i => ({ ...i, at: now })));
    p._shotSeq = (p._shotSeq || 0) + 1;
    shotDone(p, t, now);
    p.lastShotTime = now;
    p.lastWeaponUsed = t;
    match.noises.push({ x: p.x, y: p.y, t: now, id: p.id, team: p.team, kind: 'shot', target: victim ? victim.id : null, weapon: t, last });
    const end = hitPos || [eye[0] + dir[0] * 60, eye[1] + dir[1] * 60, eye[2] + dir[2] * 60];
    const mz = (hooks.muzzleOf && hooks.muzzleOf(p)) || [eye[0], eye[1], eye[2]];
    p._lastMuzzle = mz;
    match.bullets.push({
        x: mz[0] / S, y: mz[2] / S, targetX: end[0] / S, targetY: end[2] / S,
        za: mz[1] - 1.6, zb: end[1] - 1.3, progress: 0, speed: t === 'SHOTGUN' ? 0.2 : 0.3,
        type: t, hit: !!victim, own: p.id   // la vista del jugador dibuja las suyas cada frame
    });
    p.aimAngle = Math.atan2(dir[2], dir[0]);
    p.aimUntil = now + 1500;
    // Balas que pasan rozando (a menos de ~2,5 m): el rival se entera de que le disparan, aunque falles
    const reach = Math.min(RANGE_M[t], Math.hypot(end[0] - eye[0], end[1] - eye[1], end[2] - eye[2]) + 1); // no atraviesa paredes
    for (const e of match.alivePlayers) {
        if (e === p || e === victim || e.inBus || e.isFlying || (p.team != null && e.team === p.team)) continue;
        const ez = typeof e.z === 'number' ? e.z : World.heightAt(e.x, e.y);
        const c = [e.x * S - eye[0], ez + 1.3 - eye[1], e.y * S - eye[2]];
        const along = c[0] * dir[0] + c[1] * dir[1] + c[2] * dir[2];
        if (along < 0 || along > reach) continue;
        const off = Math.hypot(c[0] - dir[0] * along, c[1] - dir[1] * along, c[2] - dir[2] * along);
        if (off < 2.5) { e.lastThreat = p; e.lastThreatTime = now; }
    }
    const shieldBefore = victim ? victim.shield > 0 : false;
    if (victim) hit(match, p, victim, Math.round(total), now, head);
    if (victim) {
        const vp = hooks.posOf && hooks.posOf(victim);
        const vz = vp ? vp.z : (typeof victim.z === 'number' ? victim.z : World.heightAt(victim.x, victim.y));
        p._lastHit = { at: now, dmg: Math.round(total), head, name: victim.nombre, shield: shieldBefore,
            pos: [(vp ? vp.x : victim.x) * S, vz + 2.1, (vp ? vp.y : victim.y) * S] };
    }
    return { victim, built };
}

function hit(match, p, e, dmg, now, head) {
    if (dmg <= 0) return;
    if (head) p.headshots = (p.headshots || 0) + 1;
    // Rematando solo cuenta la vida roja que le quita de verdad
    const counted = e.isKnocked ? Math.min(dmg, Math.max(0, e.knockedHp)) : dmg;
    p.damageDealt += counted;
    p.matchDamageDealt = (p.matchDamageDealt || 0) + counted;
    e.lastThreat = p;
    e.lastThreatTime = now;
    e.aimAngle = Math.atan2(p.y - e.y, p.x - e.x);
    e.aimUntil = now + 3000;
    const kills = p.kills;
    match.applyHit(p, e, dmg, hyp(p.x, p.y, e.x, e.y), match.getPhaseName(), now, !!head);
    if (p.kills > kills) p._lastKill = { at: now, name: e.nombre };
}

// ---------- Punto débil del pico ----------
// Al picar algo aparece un circulito en su superficie: darle con el siguiente golpe (antes de 3 s)
// hace el doble de daño y da el doble de materiales. Con cada golpe al objeto se mueve un poco
export const WEAK_MS = 3000;
const WEAK_HIT_R = 0.3;    // m: margen de la mira respecto al centro del círculo
// Lo rompible que toca el golpe: una construcción, una pieza de edificio o un objeto del mapa
const weakTarget = (h) => h.kind === 'build' ? h.piece : ((h.t < RANGE_M.PICKAXE - 0.01 && (h.mapPiece || h.obj)) || null);
const weakAlive = (p, target, now) => !!p._weak && p._weakRef === target && now < p._weak.until;
// Metros de un punto a la línea de la mira (Infinity si queda detrás)
function offAim(pt, eye, dir) {
    const v = [pt[0] - eye[0], pt[1] - eye[1], pt[2] - eye[2]];
    const along = v[0] * dir[0] + v[1] * dir[1] + v[2] * dir[2];
    return along > 0 ? Math.hypot(v[0] - dir[0] * along, v[1] - dir[1] * along, v[2] - dir[2] * along) : Infinity;
}
const onWeak = (p, target, eye, dir, now) => weakAlive(p, target, now) && offAim([p._weak.x, p._weak.y, p._weak.z], eye, dir) < WEAK_HIT_R;
// Cada golpe lo mueve un poco: un paso corto desde donde estaba (o desde donde has dado, si es
// nuevo), siempre encima de lo mismo, a la vista y a una altura a la que llegas
function placeWeak(match, p, eye, dir, t, target, now) {
    const hitAt = [eye[0] + dir[0] * t, eye[1] + dir[1] * t, eye[2] + dir[2] * t];
    const old = weakAlive(p, target, now) ? [p._weak.x, p._weak.y, p._weak.z] : null;
    // (si has rodeado el objeto, el de antes se ha quedado lejos: se parte de donde has dado)
    const base = old && Math.hypot(old[0] - hitAt[0], old[1] - hitAt[1], old[2] - hitAt[2]) < 1.2 ? old : hitAt;
    const l = Math.hypot(dir[0], dir[2]) || 1, side = [-dir[2] / l, 0, dir[0] / l];
    const up = [dir[1] * side[2] - dir[2] * side[1], dir[2] * side[0] - dir[0] * side[2], dir[0] * side[1] - dir[1] * side[0]];
    const feet = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
    let pos = null;
    for (let i = 0; i < 30 && !pos; i++) {
        const a = Math.random() * Math.PI * 2, r = 0.34 + Math.random() * 0.2;
        const v = [0, 1, 2].map(k => base[k] + (side[k] * Math.cos(a) + up[k] * Math.sin(a)) * r - eye[k]);
        const L = Math.hypot(...v) || 1, d = v.map(x => x / L);
        const h = castRay(match, p, eye, d, 0.2, RANGE_M.PICKAXE, now);
        if (weakTarget(h) !== target) continue;
        const c = [0, 1, 2].map(k => eye[k] + d[k] * (h.t - 0.08));
        if (c[1] < feet + 0.35 || c[1] > feet + 2.7) continue;        // ni a ras de suelo ni fuera de alcance
        if (offAim(c, eye, dir) > WEAK_HIT_R + 0.02) pos = c;         // hay que mover la mira para darle
    }
    pos = pos || old || [0, 1, 2].map(k => hitAt[k] - dir[k] * 0.08); // (algo muy fino: se queda)
    p._weakRef = target;
    p._weak = { x: pos[0], y: pos[1], z: pos[2], n: (p._weakN = (p._weakN || 0) + 1), until: now + WEAK_MS };
}
// Tras el golpe: si se ha roto, fuera; si no, se mueve, le hayas dado al círculo o no
function afterWeak(match, p, eye, dir, h, target, crit, broken, now) {
    if (!target) return;
    if (crit) p._critAt = now;
    if (broken) { p._weak = p._weakRef = null; return; }
    placeWeak(match, p, eye, dir, h.t, target, now);
}

// Pico: picar árboles, rocas, coches... (materiales), romper construcciones o golpear a alguien
function swing(match, p, ray, now) {
    if (now - (p._swingAt || 0) < SWING_MS) return;
    p._swingAt = now;
    p.buildAction = 'Picando';
    p.buildActionAt = now;
    const { eye, dir } = aimFrom(match, p, ray, now);
    const h = castRay(match, p, eye, dir, 0.2, RANGE_M.PICKAXE, now);
    if (h.kind === 'player') {
        const e = h.target, shield = e.shield > 0;
        hit(match, p, e, 20, now, false);
        const ez = typeof e.z === 'number' ? e.z : World.heightAt(e.x, e.y);
        p._lastHit = { at: now, dmg: 20, head: false, name: e.nombre, shield, pos: [e.x * S, ez + 2.1, e.y * S] };
        p._lastFarm = null;     // (otra cosa: el contador de materiales del HUD vuelve a 0)
        return;
    }
    if (h.obj && h.obj.fixed) { p._lastFarm = null; return; }   // indestructible (Vigías): ni daño ni materiales
    const target = weakTarget(h), crit = !!target && onWeak(p, target, eye, dir, now);
    const k = crit ? 2 : 1;   // en el punto débil: doble de daño y de materiales
    if (h.kind === 'build') {
        Builds.damage(match, h.piece, 50 * k, p);
        afterWeak(match, p, eye, dir, h, target, crit, h.piece.hp <= 0, now);
        p._lastFarm = null;     // (otra cosa: el contador de materiales del HUD vuelve a 0)
        return;
    }
    // Pieza de un edificio del mapa a tiro de pico: se daña (y da material, abajo)
    if (h.mapPiece && h.t < RANGE_M.PICKAXE - 0.01) Builds.damageMap(h.mapPiece, 50 * k);
    // Recurso delante (o pegado)
    const fx = (eye[0] + dir[0] * 1.8) / S, fy = (eye[2] + dir[2] * 1.8) / S;
    // Objeto rompible delante (árbol, roca, coche...): le quita vida y da su material
    const ob = (h.obj && h.t < RANGE_M.PICKAXE - 0.01 && h.obj) || (!h.mapPiece && World.objectNear && World.objectNear(fx, fy, 0.2));
    if (ob) World.damageObject(ob, 50 * k);
    if (target) afterWeak(match, p, eye, dir, h, target, crit, target === h.mapPiece ? target.hp <= 0 : !target.alive, now);
    const mat = (ob && ob.mat) || (h.mapPiece && h.t < RANGE_M.PICKAXE - 0.01 && h.mapPiece.mat) || World.resourceAt(fx, fy) || World.resourceAt(p.x, p.y);
    if (!mat) return;
    const gain = { wood: 21, stone: 15, metal: 12 }[mat] * k;   // (×2 y luego ×1,5 respecto al original)
    const before = p.materials[mat] || 0;
    p.materials[mat] = Math.min(p.maxMaterials, before + gain);
    // key: qué se está picando (el HUD suma mientras sea lo mismo); gain: lo que de verdad ha entrado
    const mp = h.mapPiece && h.t < RANGE_M.PICKAXE - 0.01 ? h.mapPiece : null;
    const key = ob ? `o${ob.x},${ob.y}` : mp ? `m${mp.gx},${mp.gy},${mp.lvl},${mp.dir},${mp.kind}` : `r${mat}`;
    p._lastFarm = { at: now, mat, gain: p.materials[mat] - before, key };
    match.noises.push({ x: p.x, y: p.y, t: now, id: p.id, team: p.team, kind: 'build' });
}

// Curas y granada (ranuras 3-5)
function useItem(match, p, slot, ray, now) {
    const it = p.inventory[slot];
    if (!it || p.isHealing) return;
    const info = ITEMS[it.key];
    if (!info) return;
    if (it.key === 'CLOAK') {
        if (Cloak.left(p, now)) return note(p, 'Ya eres invisible');
        Cloak.use(p, now);
        return;
    }
    if (it.key === 'SHOCKWAVE') {
        const { dir } = aimFrom(match, p, ray, now);
        const L = Math.hypot(dir[0], dir[2]) || 1;
        const land = p.shockwaveLanding(p.x + dir[0] / L * 6, p.y + dir[2] / L * 6);
        if (land) p.launchShockwave(land, '', match);
        return;
    }
    const shieldFull = p.shield >= Math.min(100, info.maxCap);
    const hpFull = p.hp >= Math.min(100, info.maxCap);
    if (info.type === 'HEAL_SHIELD' && shieldFull) return note(p, 'El escudo ya está al máximo para eso');
    if (info.type === 'HEAL_HP' && hpFull) return note(p, 'La vida ya está al máximo para eso');
    // (lleno también se puede tirar si cura a alguien de al lado)
    if (info.type === 'HEAL_BOTH' && shieldFull && hpFull && !p.splashTargets(match).some(o => o.isKnocked ? o.knockedHp < 100 : o.hp < 100 || o.shield < 100)) return note(p, 'No te falta nada');
    p.isHealing = true;
    p.activeHealItem = { slot, info };
    p.waitTime = info.timeToUse;
    p._healStart = now;
    p._healTotal = info.timeToUse;
}

// ---------- Reanimar al compañero (E una vez, ver play/Orders.js) ----------
export function reviveTarget(p) {
    const m = p && p.teammate;
    return p && p.alive && !p.isKnocked && !p.inBus && !p.isFlying && m && m.alive && m.isKnocked && m.carriedBy == null && p.carrying == null && hyp(m.x, m.y, p.x, p.y) < REVIVE_R ? m : null;
}
// Reboot Van: el compañero ha muerto del todo y tú estás junto a una
export function rebootTarget(match, p) {
    const m = p && p.teammate;
    if (!match || !p || !p.alive || p.isKnocked || p.inBus || p.isFlying || !m || m.alive || !m.cardTaken) return null;
    return (match.rebootVans || []).find(v => hyp(v.x, v.y, p.x, p.y) < VAN_R) || null;
}
export const helpTarget = (match, p) => reviveTarget(p) || rebootTarget(match, p);
// Has muerto, pero tu compañero sigue en pie y puede devolverte en una van
export const canBeRebooted = (match, p) => !!(match && match.phaseIndex !== -1 && match.rebootVans && match.rebootVans.length
    && p && !p.alive && p.teammate && p.teammate.alive && (p.cardTaken || p.cardTimer > 0));

export function setReviving(match, p, on) {
    if (p.netSend) return p.netSend('revive', [!!on]);   // invitado en red: lo decide el anfitrión
    const revive = !!on && !!reviveTarget(p);
    const van = !!on && !revive ? rebootTarget(match, p) : null;
    if ((revive || van) && p.isHealing) cancelHeal(p);
    if (!revive) p.reviveTimer = 0;
    if (!van) p.rebootTimer = 0; else p._rebootVanTarget = van;
    p.isReviving = revive;
    p.isRebooting = !!van;
}

// Dúo: si saltas a mano, tu compañero bot salta a la vez y cae donde caes tú (Orders.js; localWorker.js)
export function dropTogether(h) {
    const m = h.teammate;
    if (!m || !m.alive || h.inBus || h.autoDrop) return;
    if (m.inBus) m.jumpProgress = 0;
    else if (m.isFlying) {
        const w = !h.isFlying && World.nearestWalkable ? World.nearestWalkable(h.x + 0.4, h.y + 0.4, 4) : null;
        m.finalTargetX = w ? w.x : h.x + 0.4; m.finalTargetY = w ? w.y : h.y + 0.4;
        m.targetX = m.finalTargetX; m.targetY = m.finalTargetY; m._landingSnapped = true;
    }
}

// Coger a cuestas al derribado que tienes delante (compañero o rival), o soltar al que llevas (Carry.js)
export const carryTarget = (match, p) => Carry.target(match, p, (x, y, d) => facing(p, x, y, d));
export function carry(match, p) {
    if (p && p.netSend) return p.netSend('carry', []);   // invitado en red
    if (paused() || !p.alive || p.isKnocked) return;
    if (p.carrying != null) { if (Carry.canDrop(p)) Carry.drop(match, p); return; }
    if (p.isReviving) setReviving(match, p, false);
    const c = carryTarget(match, p);
    if (!c) return;
    if (p.isHealing) cancelHeal(p);
    if (p.editing) leaveEdit(match, p);
    Carry.pick(match, p, c);
}

export function cancelUse(p) {
    if (p && p.netSend) return p.netSend('cancelUse', []);   // invitado en red
    if (p.isHealing) cancelHeal(p);
}

// E: coger lo que tenga más cerca (objeto del suelo) o abrir un cofre
// (el cofre lo abre Match.js en 0,5 s)
// (invitado en red: si es una puerta va cuál, y abrir o cerrar. El anfitrión le ve un poco por detrás de
// donde está, y con las puertas pegado a ellas o corriendo a veces no la encontraba)
export function interact(match, p, door = null, open = false) {
    if (p && p.netSend) {
        const t = !helpTarget(match, p) && nearestInteract(match, p);
        if (!t || t.kind !== 'door') return p.netSend('interact', []);
        p.netSend('interact', [Builds.mapKey(t.ref.q), !t.ref.open]);
        World.doors.toggle(t.ref, p);   // (en su pantalla ya, sin esperar; si el anfitrión no la abre, vuelve: Guest.syncDoors)
        return;
    }
    if (paused()) return;
    if (!p.alive || p.isKnocked || p.inBus || p.isFlying || p.isOpeningChest) return;
    if (helpTarget(match, p)) return;   // junto al compañero derribado (o en la van), E es para reanimarle
    if (door) {
        const d = [...World.doors?.list() || []].find(o => Builds.mapKey(o.q) === door);
        if (d && d.open !== !!open && hyp(d.x, d.y, p.x, p.y) < DOOR_R * 3 && Math.abs(d.z - footZ(p)) < 4) World.doors.toggle(d, p);
        return;
    }
    const t = nearestInteract(match, p);
    if (!t) return;
    if (t.kind === 'chest') p._interact = true;
    else if (t.kind === 'door') World.doors?.toggle(t.ref, p);
    else if (t.kind === 'vigia') startVigia(match, p, t.ref);
    else pickup(match, p, t.ref);
}

const LOOK_COS = Math.cos(40 * Math.PI / 180);   // hay que mirarlo: como mucho 40° a un lado
const footZ = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);

// ¿Lo está mirando? (encima del todo cuenta siempre: mirando abajo el rumbo no dice nada)
function facing(p, x, y, d) {
    if (typeof p.lookYaw !== 'number' || d < 0.08) return true;
    const fx = -Math.sin(p.lookYaw), fy = -Math.cos(p.lookYaw);
    return (fx * (x - p.x) + fy * (y - p.y)) / d > LOOK_COS;
}

// Lo más cercano con lo que se puede interactuar (cerca y mirándolo): { kind: 'loot'|'chest', ref, d }
export function nearestInteract(match, p) {
    let best = null;
    const z = footZ(p);
    const consider = (kind, ref, maxD) => {
        const d = hyp(ref.x, ref.y, p.x, p.y);
        if (d < maxD && facing(p, ref.x, ref.y, d) && (!best || d < best.d)) best = { kind, ref, d };
    };
    const free = p.carrying == null;   // (con alguien a cuestas, solo las puertas)
    if (free) for (const it of match.floorLoot || []) if (it.loot.type !== 'MATS' && it.loot.type !== 'CARD' && Math.abs((it.z ?? z) - z) < 3) consider('loot', it, PICK_R);
    const c = free && nearestChest(match, p);
    if (c) consider('chest', c, CHEST_R);
    // (una puerta a mano gana a un objeto del suelo que no puedes coger: si no, no habría forma de abrirla)
    const stuck = best && best.kind === 'loot' && !canTake(p, best.ref.loot) ? best : null;
    if (stuck) best = null;
    if (!best || best.kind !== 'loot') for (const d of World.doors?.list() || []) if (d.q.hp > 0 && Math.abs(d.z - z) < 2.5 && Math.abs(d.x - p.x) < DOOR_R && Math.abs(d.y - p.y) < DOOR_R) consider('door', d, DOOR_R);
    const v = vigiaNear(match, p);
    if (v && free && !p.vigia) consider('vigia', v, USE_R);
    return best || stuck;
}
// ¿Cogería algo de esto? (lo mismo que mira pickup)
function canTake(p, l) {
    if (!p.inventory) return true;
    if (l.type !== 'ITEM' && !Loot.isWeapon(l.type)) return true;
    return !!roomFor(p, l);
}

const order = (p) => p.slotOrder || (p.slotOrder = [...Loot.SLOTS]);

// ---------- Huecos reservados ----------
// p.slotWant = [clase × 5]: para qué guarda el jugador cada posición de su barra ('' = para nada). Se elige en Controles
// y la vista lo trae hasta aquí (setSlotWant). Los bots no lo tienen.
const KINDS = ['shotgun', 'rifle', 'pistol', 'heal', 'utility'];
const kindOf = (k) => Loot.isWeapon(k) ? k.toLowerCase() : ITEMS[k] && ITEMS[k].type === 'UTILITY' ? 'utility' : 'heal';
const kindIn = (p, s) => { const e = p.inventory[s]; return e ? kindOf(e.type || e.key) : null; };
const wantOf = (p) => p.slotWant || [];
const rankOf = (e) => Object.keys(RARITIES).indexOf(e.rarity);

export function setSlotWant(p, want) {
    if (p && p.netSend) return p.netSend('slotWant', [want]);   // invitado en red
    p.slotWant = Loot.SLOTS.map((s, i) => KINDS.includes(want && want[i]) ? want[i] : '');
    arrange(p);
}
// Lleva a cada posición reservada algo de su clase, si lo tiene (cambia el orden de la barra: nada pasa de un hueco a otro)
export function arrange(p) {
    const o = order(p), want = wantOf(p);
    for (let i = 0; i < o.length; i++) {
        if (!want[i] || kindIn(p, o[i]) === want[i]) continue;
        const j = o.findIndex((s, k) => want[k] !== want[i] && kindIn(p, s) === want[i]);
        if (j >= 0) [o[i], o[j]] = [o[j], o[i]];
    }
}
// Recién cogido en el hueco s: a la posición de su clase. Lo que hubiera allí (si ya era de la suya, el arma de peor
// rareza) pasa al hueco en el que lo ha cogido: no se suelta nada
function settle(p, s) {
    arrange(p);
    const o = order(p), want = wantOf(p), kind = kindIn(p, s), i = o.indexOf(s), key = p.inventory[s].key;
    if (want[i] === kind) return;
    const mine = o.filter((k, n) => want[n] === kind && !(key && p.inventory[k].key === key)).sort((a, b) => rankOf(p.inventory[a]) - rankOf(p.inventory[b]));
    if (!mine.length) return;
    const j = o.indexOf(mine[0]);
    [o[i], o[j]] = [o[j], o[i]];
}

// Dónde iría algo del suelo: { slot }, o { slot, swap: true } si hay que soltar lo que hay ahí; null, no cabe.
//  · El hueco vacío reservado para su clase; si no, el primero vacío sin reservar; y si no, cualquiera vacío.
//  · Con los cinco llenos, por lo que tenga en la mano (construyendo o con la piqueta no hay cambio).
export function roomFor(p, l) {
    const inv = p.inventory, o = order(p), want = wantOf(p), kind = kindOf(l.type === 'ITEM' ? l.name : l.type);
    const free = o.filter(s => !inv[s]), of = (w) => free.find(s => (want[o.indexOf(s)] || '') === w);
    const slot = of(kind) || of('') || free[0];
    if (slot) return { slot };
    return !p.buildMode && inv[p.held] ? { slot: p.held, swap: true } : null;
}
// ¿Se apila (entero o en parte) con lo que ya lleva?
export const stacks = (p, l) => l.type === 'ITEM' && order(p).some(s => { const e = p.inventory[s]; return e && e.key === l.name && e.count < (ITEMS[l.name]?.maxStack || 1); });

// Suelta lo que lleva en la mano (hueco s) para poner otra cosa en ese hueco
function swapOut(match, p, s) {
    if (p.isHealing) cancelHeal(p);
    const old = p.inventory[s];
    if (old.type && p._reloadUntil) p._reloadUntil[old.type] = 0;
    const d = Loot.drop(match, p.x, p.y, footZ(p), Loot.asLoot(p, old), 0.15);
    if (d && old.key) d.noAuto = p.id;
    p.inventory[s] = null;
    p._switchAt = p._equipAt = Date.now();
}
const FULL = 'Inventario lleno: ten en la mano lo que quieras cambiar';

export function pickup(match, p, it) {
    const l = it.loot, inv = p.inventory;
    if (l.type === 'AMMO') {
        const left = Loot.addAmmo(p, l.ammo, l.count);
        if (left === l.count) return note(p, 'Ya llevas el máximo de esa munición');
        if (left > 0) l.count = left; else Loot.removeFloor(match, it);
        p._pickAt = Date.now();
        return;
    }
    if (l.type === 'MAT') {
        const left = Loot.addMat(p, l.mat, l.count);
        if (left === l.count) return note(p, 'Ya llevas el máximo de ese material');
        if (left > 0) l.count = left; else Loot.removeFloor(match, it);
        p._pickAt = Date.now();
        return;
    }
    if (Loot.isWeapon(l.type)) {
        const to = roomFor(p, l);
        if (!to) return note(p, FULL);
        Loot.removeFloor(match, it);
        const s = to.slot;
        if (to.swap) swapOut(match, p, s);
        inv[s] = { type: l.type, rarity: l.rarity, mag: Math.min(MAGS[l.type].size, l.mag ?? MAGS[l.type].size) };
        if (s === p.held) setMag(p, inv[s], inv[s].mag);
        settle(p, s);
        p._pickAt = Date.now();
        return;
    }
    if (l.type !== 'ITEM') return;
    const info = ITEMS[l.name];
    if (!info) return;
    let left = l.count || 1;
    // 1) Apilar con lo que ya tienes
    for (const s of order(p)) {
        const cur = inv[s];
        if (!cur || cur.key !== l.name || cur.count >= info.maxStack) continue;
        const k = Math.min(left, info.maxStack - cur.count);
        cur.count += k; left -= k;
        if (!left) break;
    }
    // 2) A un hueco (roomFor); soltando otra cosa, solo si no ha cabido nada
    while (left) {
        const to = roomFor(p, l), none = left === (l.count || 1);
        if (!to && none) return note(p, FULL);
        if (!to || (to.swap && !none)) break;
        if (to.swap) swapOut(match, p, to.slot);
        inv[to.slot] = { key: l.name, count: Math.min(left, info.maxStack) };
        left -= inv[to.slot].count;
        settle(p, to.slot);
        if (to.swap) break;
    }
    if (left > 0) l.count = left; else Loot.removeFloor(match, it);
    p._pickAt = Date.now();
}

// Bajo los pies: la munición y los consumibles que ya llevas (hasta llenar la pila) se cogen
// solos. Lo que acabas de tirar tú no, hasta que te alejes.
function autoPickup(match, p) {
    const fl = match.floorLoot;
    if (!fl || !fl.length) return;
    const z = footZ(p);
    for (let i = fl.length - 1; i >= 0; i--) {
        const it = fl[i], l = it.loot;
        if (l.type !== 'AMMO' && l.type !== 'ITEM' && l.type !== 'MAT' && l.type !== 'MATS') continue;
        const d = hyp(it.x, it.y, p.x, p.y);
        if (it.noAuto === p.id) { if (d > AUTO_R * 2) it.noAuto = null; continue; }
        if (d > AUTO_R || Math.abs((it.z ?? z) - z) > 2.5) continue;
        if (l.type === 'AMMO' || l.type === 'MAT' || l.type === 'MATS') {
            const left = l.type !== 'AMMO' ? Loot.addMat(p, l.mat, l.count) : Loot.addAmmo(p, l.ammo, l.count);
            if (left === l.count) continue;
            if (left > 0) l.count = left; else fl.splice(i, 1);
            continue;
        }
        // Consumible: solo si ya lo llevas y cabe en esa pila (no ocupa ranuras libres)
        const info = ITEMS[l.name];
        if (!info) continue;
        let left = l.count || 1;
        for (const s of order(p)) {
            const cur = p.inventory[s];
            if (!cur || cur.key !== l.name || cur.count >= info.maxStack) continue;
            const k = Math.min(left, info.maxStack - cur.count);
            cur.count += k; left -= k;
            if (!left) break;
        }
        if (left === (l.count || 1)) continue;
        if (left > 0) l.count = left; else fl.splice(i, 1);
    }
}

// Tirar al suelo lo que hay en una ranura (desde el inventario). `count`: unidades de un consumible
// (sin él, toda la pila); un arma se tira entera
export function dropSlot(match, p, s, count) {
    if (p && p.isKnocked) return;
    if (p && p.netSend) return p.netSend('dropSlot', [s, count]);   // invitado en red
    const it = p.inventory[s];
    if (!it || !p.alive || p.inBus || p.isFlying) return;
    const z = footZ(p);
    if (it.type) {
        if (p.held === s && p._reloadUntil) p._reloadUntil[it.type] = 0;
        Loot.drop(match, p.x, p.y, z, Loot.asLoot(p, it), 0.25);
    } else {
        const n = count > 0 ? Math.min(Math.floor(count), it.count) : it.count;
        const d = Loot.drop(match, p.x, p.y, z, { type: 'ITEM', name: it.key, count: n }, 0.25);
        if (d) d.noAuto = p.id;
        if (n < it.count) { it.count -= n; return; }               // queda parte de la pila en la ranura
        if (p.isHealing && p.activeHealItem && p.activeHealItem.slot === s) cancelHeal(p);
    }
    p.inventory[s] = null;
    if (p.held === s) { p.held = 'PICKAXE'; p._switchAt = Date.now(); }
}

// Tirar munición de reserva: `count` balas (sin él, la mitad, o toda si queda poca)
export function dropAmmo(match, p, t, count) {
    if (p && p.isKnocked) return;
    if (p && p.netSend) return p.netSend('dropAmmo', [t, count]);   // invitado en red
    const res = Loot.ammoOf(p);
    const n = count > 0 ? Math.min(Math.floor(count), res[t] || 0) : res[t] > 20 ? Math.ceil(res[t] / 2) : res[t];
    if (!n || !p.alive || p.inBus || p.isFlying) return;
    res[t] -= n;
    const d = Loot.drop(match, p.x, p.y, footZ(p), { type: 'AMMO', ammo: t, count: n }, 0.25);
    if (d) d.noAuto = p.id;
}

// Tirar materiales: `count` unidades de madera, piedra o acero
export function dropMat(match, p, mat, count) {
    if (p && p.isKnocked) return;
    if (p && p.netSend) return p.netSend('dropMat', [mat, count]);   // invitado en red
    const have = Math.floor((p.materials || {})[mat] || 0);
    const n = Math.min(Math.floor(count) || 0, have);
    if (n <= 0 || !p.alive || p.inBus || p.isFlying) return;
    p.materials[mat] -= n;
    const d = Loot.drop(match, p.x, p.y, footZ(p), { type: 'MAT', mat, count: n }, 0.25);
    if (d) d.noAuto = p.id;
}

// Reordenar la barra: lleva la posición i a la j (intercambia)
export function moveSlot(p, i, j) {
    if (p && p.netSend) return p.netSend('moveSlot', [i, j]);   // invitado en red
    const o = order(p);
    if (i === j || i < 0 || j < 0 || i >= o.length || j >= o.length) return;
    [o[i], o[j]] = [o[j], o[i]];
}

export const slotAt = (p, i) => order(p)[i];

export function nearestChest(match, p, maxD = CHEST_R) {
    let best = null, bd = maxD;
    const z = footZ(p);
    for (const c of match.chests) {
        if (c.opened) continue;
        const d = hyp(c.x, c.y, p.x, p.y);
        // Cerca, mirándolo y en el mismo piso (los cofres de una casa pueden estar arriba)
        if (d < bd && facing(p, c.x, c.y, d) && Math.abs((c.z ?? World.heightAt(c.x, c.y)) - z) < 2.5) { bd = d; best = c; }
    }
    return best;
}

// ---------- Construcción ----------
// Dónde iría cada pieza según hacia dónde mira el jugador (yaw) y cuánto sube o baja la vista
// (pitch). Devuelve las posiciones a probar en orden: { kind, gx, gy, lvl, dir }.
//  · Muro: en el borde de su casilla que tiene delante (mirando arriba, un piso más).
//  · Suelo: delante; mirando abajo, bajo los pies; mirando arriba, encima de la cabeza.
//  · Rampa: delante, subiendo hacia donde mira (R la gira). Si ya está sobre una rampa que sube
//    en esa dirección, la siguiente va un piso más arriba: así se encadenan al correr.
//  · Tejado: delante; mirando arriba, encima de la cabeza.
// Nunca a través de una pared: si hay una entre el jugador y la casilla de delante, lo que iba
// en esa casilla se pone en la suya (delante de la pared).
export function buildTargets(match, p, kind, yaw, pitch) {
    // Con la mira de la cámara (la vista deja el rayo en p._aimRay): donde apunta (Builds.aimTargets)
    if (p._aimRay) return Builds.aimTargets(match, p, kind, p._aimRay, p.rampRot || 0);
    const fx = -Math.sin(yaw), fy = -Math.cos(yaw);
    const dir = Math.abs(fx) > Math.abs(fy) ? (fx > 0 ? 1 : 3) : (fy > 0 ? 2 : 0);
    const z = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
    const gx = Builds.tileOf(p.x), gy = Builds.tileOf(p.y);
    const [ddx, ddy] = Builds.DIRS[dir];
    const up = pitch > 0.45, down = pitch < -0.5;
    // Rejilla de media pared: la base sale de lo que ya hay construido al lado o del suelo
    const base = Builds.gridBase(match, p.x, p.y, z);
    const feet = Builds.feetLvl(z, base);
    const out = [];
    const add = (tx, ty, lvl, d) => out.push({ kind, gx: tx, gy: ty, lvl, dir: d, base });
    // Casilla de delante (o la propia si hay una pared en medio)
    const blocked = Builds.wallBetween(match, p.x, p.y, z, (gx + ddx + 0.5) * Builds.TILE, (gy + ddy + 0.5) * Builds.TILE);
    const nx = blocked ? gx : gx + ddx, ny = blocked ? gy : gy + ddy;
    if (kind === 'wall') {
        const L = Builds.bodyLvl(z, base) + (up ? 1 : 0);
        add(gx, gy, L, dir);
        if (down && !blocked) add(nx, ny, L - 1, dir);
    } else if (kind === 'floor') {
        if (up) add(gx, gy, feet + 1, 0);
        else if (down) { add(gx, gy, feet, 0); add(gx, gy, feet + 1, 0); }
        else { add(nx, ny, feet, 0); add(nx, ny, feet + 1, 0); }
    } else if (kind === 'ramp') {
        const rd = (dir + (p.rampRot || 0)) % 4;
        const under = rampUnder(match, p, gx, gy, z);
        if (under && under.dir === dir && !p.rampRot && !blocked) out.push({ kind, gx: nx, gy: ny, lvl: under.lvl + 1, dir: rd, base: under.base });
        add(nx, ny, feet, rd);
        add(nx, ny, feet + 1, rd);
        if (down && !blocked) add(gx, gy, feet, rd);
    } else if (kind === 'cone') {
        if (up) add(gx, gy, feet + 1, 0);
        else { add(nx, ny, feet, 0); add(nx, ny, feet + 1, 0); }
    }
    return out;
}

// ¿Ya hay una pieza en ese hueco? (rampa y tejado comparten hueco)
const taken = (match, t) => !!match.builds && Builds.has(match, t.kind, t.gx, t.gy, t.lvl, t.dir, t.base || 0);

// La rampa sobre la que está de pie (si la hay)
function rampUnder(match, p, gx, gy, z) {
    for (const q of match.builds || []) {
        if (q.kind !== 'ramp' || q.gx !== gx || q.gy !== gy) continue;
        const b = Builds.bottomOf(q);
        if (z >= b - 0.3 && z <= b + Builds.LEVEL_H + 0.3) return q;
    }
    return null;
}

// La primera posición en la que cabe la pieza (sin colocarla): para la vista previa
export function buildPreview(match, p, kind, yaw, pitch) {
    for (const t of buildTargets(match, p, kind, yaw, pitch)) {
        if (taken(match, t)) return null;   // ya hay pieza ahí: no se busca otro hueco
        const q = Builds.candidate(match, p, t.kind, t.gx, t.gy, t.lvl, t.dir, t.base || 0);
        if (q) return q;
    }
    return null;
}

export function buildMat(p) {
    let mat = p.buildMat;
    if ((p.materials[mat] || 0) < Builds.BUILD_COST) mat = Builds.pickMat(p, 'fight');
    return mat;
}

export const canBuild = (p) => p.alive && !p.inBus && !p.isFlying && !p.isShockwaving && !p.isKnocked && p.carrying == null;

// Colocar la pieza (tecla o clic en modo construcción). Con el botón pulsado se llama sin parar:
// el ritmo lo limita BUILD_GAP (construcción continua al moverse).
const BUILD_GAP = 60;
export function build(match, p, kind, yaw, pitch, now = Date.now()) {
    if (p && p.netSend) return p.netSend('build', [kind, yaw, pitch]);   // invitado en red
    if (!canBuild(p) || paused()) return false;
    p._buildTry = now;   // (está manteniendo la pieza: ai/Control.js)
    if (now - (p._buildAt || 0) < BUILD_GAP) return false;
    const mat = buildMat(p);
    if (!mat) { note(p, 'No te quedan materiales'); return false; }
    let q = null;
    for (const t of buildTargets(match, p, kind, yaw, pitch)) {
        if (taken(match, t)) break;          // ocupado: las otras alturas solo son para cuestas
        q = Builds.place(match, p, t.kind, t.gx, t.gy, t.lvl, t.dir, mat, t.base || 0, now);
        if (q) break;
    }
    if (q) { p._buildAt = now; p.buildAction = 'Construyendo'; p.buildActionAt = now; if (p.isHealing) cancelHeal(p); }
    if (q && q.kind === 'floor') liftOnto(p, q);
    return !!q;
}

// Un suelo recién puesto que corta al jugador por debajo de los ojos (medio cuerpo metido) lo
// sube encima, aunque esté saltando.
const EYE_H = 1.17;
function liftOnto(p, q) {
    if (Builds.tileOf(p.x) !== q.gx || Builds.tileOf(p.y) !== q.gy) return;
    const z = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
    const top = Builds.bottomOf(q) + 0.2;
    if (top <= z || top >= z + EYE_H) return;
    p.z = top; p.vz = 0; p.airborne = false; p._fallFrom = null;
}

// ---------- Edición (T) ----------
// T con una pieza propia delante: entra en edición y sale su rejilla (pared 3×3; suelo, cono y
// rampa 2×2). Con el botón de disparo se marcan o desmarcan casillas (arrastrando, varias de
// golpe); en la rampa se arrastra por el recorrido en el sentido en que sube (ver Builds.applyEdit).
// T otra vez confirma y recargar la deja entera. Cambiar de arma confirma; alejarse o que la
// rompan, cancela.
// La vista llama a editAim cada frame mientras p.editing.
const EDIT_REACH = 1.9;   // unidades de mapa (≈ 15 m) del jugador al centro de la pieza

// Pieza (y casilla) que hay en el centro de la pantalla; only = solo esa pieza (ignora las demás)
function editRayHit(match, ray, now, only = null, p = null) {
    const L = 26;   // la cámara va ~6 m por detrás: llega a ~20 m por delante del jugador
    const [ox, oy, oz] = ray.o, [dx, dy, dz] = ray.d;
    const A = [ox / S, oz / S, oy], B = [(ox + dx * L) / S, (oz + dz * L) / S, oy + dy * L];
    // Para empezar a editar: tu pieza a la que apuntas o, si la mira no da justo, la más cercana
    if (!only && p) {
        // Con una pieza elegida para construir y una de ese tipo cerca, solo ese tipo (p.buildMode, ver PlayView.setBuild)
        const q = Builds.aimEditPiece(match, p, A, B, EDIT_REACH, now, p.buildMode || null, ray);
        return q ? { piece: q, cell: Builds.editCellOnRay(q, A[0], A[1], A[2], B[0], B[1], B[2]) } : null;
    }
    // Editando una pieza: la casilla bajo la mira (o la del borde más cercana, Builds.editCellOnRay)
    if (only) {
        const cell = Builds.editCellOnRay(only, A[0], A[1], A[2], B[0], B[1], B[2]);
        return cell >= 0 ? { piece: only, cell } : null;
    }
    const h = Builds.segmentHit(match, A[0], A[1], A[2], B[0], B[1], B[2], now, only ? (q => q !== only) : null, true);
    if (!h) return null;
    return { piece: h.piece, cell: Builds.editCellOnRay(h.piece, A[0], A[1], A[2], B[0], B[1], B[2]) };
}

// La pieza que se editaría ahora con la tecla de editar (para enseñar la tecla en su centro);
// null si no hay ninguna tuya editable a tiro. Se recalcula como mucho cada 100 ms.
export function editTarget(match, p, ray, now = Date.now()) {
    if (!p || !ray || p.editing || !canBuild(p) || !match || !match.builds || !match.builds.length) return null;
    const c = p._editTarget;
    if (c && now - c.at < 100 && c.mode === (p.buildMode || null)) return c.q;
    const h = editRayHit(match, ray, now, null, p);
    let q = h ? h.piece : null;
    if (q && (!Builds.canEdit(q, p) || !Builds.editGrid(q))) q = null;
    if (q) { const pc = Builds.pieceCenter(q); if (hyp(pc.x, pc.y, p.x, p.y) > EDIT_REACH) q = null; }
    p._editTarget = { q, at: now, mode: p.buildMode || null };
    return q;
}

export function editFront(match, p, ray, now = Date.now()) {
    if (p && p.netSend) return p.netSend('editFront', [ray]);   // invitado en red
    if (paused()) return false;
    if (p.editing) return confirmEdit(match, p, now);
    if (!canBuild(p) || !match.builds || !match.builds.length) return false;
    const h = editRayHit(match, ray, now, null, p);
    if (!h) return false;
    const q = h.piece;
    if (!Builds.canEdit(q, p)) { note(p, 'Solo puedes editar tus construcciones'); return false; }
    if (!Builds.editGrid(q)) { note(p, 'Esta pieza no se puede editar'); return false; }
    const c = Builds.pieceCenter(q);
    if (hyp(c.x, c.y, p.x, p.y) > EDIT_REACH) { note(p, 'Demasiado lejos para editar'); return false; }
    const view = { sel: q.kind === 'ramp' ? 0 : (q.edit || 0), hover: h.cell, strokes: [] };
    q._edit = view;
    q.editBy = p.id;                      // la ve a través (Builds.seeThrough)
    p.editing = { piece: q, view, paint: null, held: p.held };
    if (p.isHealing) cancelHeal(p);
    note(p, q.kind === 'ramp' ? 'Editando: arrastra por las casillas en el sentido en que sube'
        : q.kind === 'cone' ? 'Editando: marca las esquinas del tejado' : 'Editando: marca las casillas a quitar');
    return true;
}

function confirmEdit(match, p, now) {
    const E = p.editing;
    const why = match.builds.includes(E.piece) ? Builds.commitEdit(match, E.piece, E.view.sel, E.view.strokes, now) : '';
    if (why) { note(p, why); return false; }   // sigue editando
    endEdit(p);
    p.buildAction = 'Editando'; p.buildActionAt = now;
    return true;
}

// Salir de la edición al cambiar de arma o de pieza: se queda lo marcado (si es una edición que
// vale; si no, la pieza queda como estaba)
export function leaveEdit(match, p, now = Date.now()) {
    if (p && p.netSend) return p.netSend('leaveEdit', []);   // invitado en red
    if (!p.editing) return false;
    if (!match || !confirmEdit(match, p, now)) endEdit(p);
    return true;
}

export function endEdit(p) {
    if (!p.editing) return;
    delete p.editing.piece._edit;
    if (p.editing.piece.editBy === p.id) delete p.editing.piece.editBy;
    p.editing = null;
    drawWeapon(p);
}

// Recargar en edición: la pieza vuelve a estar entera
export function editReset(match, p, now = Date.now()) {
    if (p && p.netSend) return p.netSend('editReset', []);   // invitado en red
    if (!p.editing) return false;
    if (match.builds.includes(p.editing.piece)) Builds.resetEdit(p.editing.piece);
    endEdit(p);
    p.buildAction = 'Editando'; p.buildActionAt = now;
    return true;
}

// Cada frame en edición: casilla bajo la mira y, con el botón pulsado, marcar / desmarcar
export function editAim(match, p, ray, firing, now = Date.now()) {
    if (p && p.netSend) return p.netSend('editAim', [ray, firing]);   // invitado en red
    const E = p.editing;
    if (!E) return;
    const q = E.piece, c = Builds.pieceCenter(q);
    if (!p.alive || p.isKnocked || !match.builds.includes(q) || hyp(c.x, c.y, p.x, p.y) > EDIT_REACH + 0.4) return endEdit(p);
    if (p.held !== E.held) { leaveEdit(match, p, now); return; }
    const h = editRayHit(match, ray, now, q);
    E.view.hover = h ? h.cell : -1;
    if (!firing) { E.paint = null; return; }
    if (!h || h.cell < 0) return;
    const bit = 1 << h.cell;
    if (q.kind === 'ramp') {
        // Rampa: cada trazo es un recorrido; pulsar sobre una casilla ya marcada empieza de cero
        if (E.paint === null) {
            E.paint = true;
            if (E.view.sel & bit) { E.view.strokes = []; E.view.sel = 0; }
            E.view.strokes.push([]);
        }
        if (!(E.view.sel & bit)) { E.view.strokes[E.view.strokes.length - 1].push(h.cell); E.view.sel |= bit; }
        return;
    }
    if (E.paint === null) E.paint = !(E.view.sel & bit);
    E.view.sel = E.paint ? E.view.sel | bit : E.view.sel & ~bit;
}

export function cycleMat(p) {
    const order = ['wood', 'stone', 'metal'];
    p.buildMat = order[(order.indexOf(p.buildMat) + 1) % 3];
}

// ¿Se ha dado cuenta de que este rival le dispara? (para la IA, igual que su memoria en los bots)
// Sí si mira hacia él (±75°) o le han hecho daño / ha disparado hace poco.
export function awareOf(p, shooter, now = Date.now()) {
    if (now - (p.lastDamageTime || 0) < 3000 || now - (p.lastShotTime || 0) < 1500) return true;
    if (typeof p.lookYaw !== 'number') return false;
    const fx = -Math.sin(p.lookYaw), fy = -Math.cos(p.lookYaw);
    const dx = shooter.x - p.x, dy = shooter.y - p.y, L = Math.hypot(dx, dy) || 1;
    return (fx * dx + fy * dy) / L > Math.cos(75 * Math.PI / 180);
}

function note(p, text) { p._note = { text, at: Date.now() }; }
