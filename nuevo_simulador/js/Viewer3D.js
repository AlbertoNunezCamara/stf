// Visor 3D de una partida en vivo (prototipo).
// Solo LEE el estado de Match / MatchPlayer en cada frame y lo escenifica en 3D:
// la simulación (posiciones, peleas, tormenta...) sigue siendo exactamente la misma que en 2D.
import { foreseen } from './vigias.js';
import { VigiasView } from './Vigia3D.js';
import { BeaconsView } from './Beacon3D.js';
import * as THREE from 'three';
import { FxView } from './Fx3D.js';
import { ShotsView } from './Shots3D.js';
import { RebootVansView } from './RebootVans3D.js';
import * as Cloak from './Cloak.js';
import { ChestsView, FloorLootView, lootWarmGroup } from './Loot3D.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { S, HALF, groundAt, toWorldX, toWorldZ, buildWorld3D } from './Terrain3D.js';
import { Atmosphere, timeOf, canvasAA } from './Atmosphere3D.js';
import { World } from './World.js';
import { createDecor } from './Decor3D.js';
import { GrassField } from './Grass3D.js';
import { bushSeen } from './Foliage3D.js';
import { lightMatrices } from './ActorMatrices.js';
import { AnimPlan, Governor, freezeStatic, skipHidden } from './FrameBudget.js';
import { GUNS, gunsReady, dressGun, isGun, poseWeapon, resetArms, reloadProgress, drawnMuzzle } from './Weapons3D.js';
import { skinsReady, loadStoredSkin, skinsLoaded, skinLoaded, makeSkinned, animateSkinned, reachTo, curlFingers, alignHand, palmOf, fistOf, SKIN_H } from './Skins3D.js';
import { groundUnder, castWorld } from './play/Human.js';
import { gait, stridePose, restore, stepMotion, poseMotion, plantFeet } from './Motion3D.js';   // caderas, inclinación, mirada y apoyo de los pies
import { activeList, pickActive, castOf, gearOf } from './SkinStore.js';
const ACTIVE = { skins: { me: ['m'], bots: ['m', 'f'] }, picks: { me: ['default'], bots: ['default'] }, gliders: { me: ['default'], bots: ['default'] } };
let skinsVersion = 0;   // sube al cambiar de skin o de pico: los humanos se vuelven a vestir
async function loadActive() {
    for (const k of ['skins', 'picks', 'gliders']) for (const w of ['me', 'bots']) ACTIVE[k][w] = await activeList(k, w);
}
loadActive();
window.addEventListener('stf-skins', async () => {
    await loadActive();
    await skinsReady; await picksReady;
    for (const id of ACTIVE.skins.me) if (!skinLoaded(id)) await loadStoredSkin(id).catch(() => { });
    for (const id of ACTIVE.picks.me) if (id !== 'default') await loadPick(id).catch(() => { });
    skinsVersion++;
});
import { makeSkyCoach, animateSkyCoach } from './SkyCoach3D.js';
import { poseAir, groundGlider } from './Air3D.js';
import { poseDowned, isDowned, lifting } from './Downed3D.js';   // derribados y a cuestas
import { gliderIds } from './Gliders3D.js';
import { hasHealPose, poseHeal } from './HealPose3D.js';   // beber el escudo y vendarse
import { pickModel, loadPick, loadedPickIds, picksReady } from './Picks3D.js';
let picksLoaded = false;
picksReady.then(() => { picksLoaded = true; });
import { BuildsView } from './Builds3D.js';
import { stormClosed } from './stormConfig.js';
import { DeathDrones } from './DeathDrone3D.js';   // eliminación: el farol que se lleva al personaje
import { ActorCull } from './ActorCull.js';
import { ContactShadows } from './ContactShadows3D.js';

const BUS_ALT = 420;   // = play/Human.js BUS_ALT
const GLIDE_MAX_ALT = 110;
const FREE_CAM_MIN_SPEED = 18;  // m/s cerca del suelo; más alto, más rápido (Shift = ×3)
const FREE_CAM_LOOK = 0.0035;    // rad por píxel de ratón

const SOLO_COLORS = ['#f87171', '#fb923c', '#facc15', '#4ade80', '#22d3ee', '#818cf8', '#e879f9', '#fb7185', '#a3e635', '#2dd4bf', '#60a5fa', '#f472b6', '#fde68a', '#c4b5fd', '#99f6e4', '#fca5a5'];
const SKIN_COLORS = ['#f1c27d', '#e0ac69', '#c68642', '#8d5524', '#ffdbac'];

// ---------- Lo que lleva en la mano ----------
// Cada objeto se modela con el cañón/mango hacia +Z y luego se gira para seguir el brazo derecho
// (que apunta hacia delante al disparar). El color de la franja es el de la rareza del arma.
const RARITY_COLORS = { COMUN: '#9ca3af', ESPECIAL: '#22c55e', SUPERESPECIAL: '#3b82f6', EPICO: '#a855f7', LEGENDARIO: '#f59e0b' };
const ITEM_MATS = {};
const itemMat = (color, extra = {}) => ITEM_MATS[color + JSON.stringify(extra)] || (ITEM_MATS[color + JSON.stringify(extra)] = new THREE.MeshStandardMaterial({ color, ...extra }));
function box(w, h, d, x, y, z, mat) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    return m;
}
// Bruma de bolsillo, como img/items/bruma.png: frasco redondo con la niebla dentro, cuello y boquilla dorados, y el tubo con
// la pera granate. +Z es hacia arriba y el origen, el cuello (por donde lo agarra la mano: gripItem). Un molde para todos
let MIST = null;
const UPRIGHT = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
function makeMist() {
    const g = new THREE.Group(), V = (x, y, z) => new THREE.Vector3(x, y, z);
    const add = (geo, m, x = 0, z = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, 0, z); g.add(o); return o; };
    const gold = itemMat('#c8902c', { metalness: 0.55, roughness: 0.3, emissive: '#5a3a08', emissiveIntensity: 0.5 });
    const turned = (pts) => new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(r, z)), 20).rotateX(Math.PI / 2);   // (torneado sobre +Z)
    add(new THREE.TorusKnotGeometry(0.075, 0.026, 40, 6, 2, 3).scale(1, 1, 0.9), itemMat('#e9d5ff', { emissive: '#c084fc', emissiveIntensity: 0.8 }), 0, -0.27);   // niebla
    add(new THREE.SphereGeometry(0.19, 24, 16), itemMat('#6d28d9', { emissive: '#5b21b6', emissiveIntensity: 0.35, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.62 }), 0, -0.255);   // cristal
    add(turned([[0, -0.1], [0.095, -0.1], [0.1, -0.085], [0.1, 0.03], [0.09, 0.045], [0.062, 0.05], [0.055, 0.065], [0.055, 0.14], [0.046, 0.15], [0.026, 0.15], [0.024, 0.12], [0, 0.12]]), gold);
    const hose = new THREE.CatmullRomCurve3([V(0.04, 0, 0.115), V(0.12, 0, 0.135), V(0.19, 0, 0.1), V(0.235, 0, 0.03)]);
    add(new THREE.TubeGeometry(hose, 14, 0.02, 8), itemMat('#8b7aa8', { metalness: 0.5, roughness: 0.3 }));
    add(new THREE.CylinderGeometry(0.042, 0.042, 0.045, 14), gold, 0.245, 0.015).rotation.set(Math.PI / 2, 0, 0);
    add(new THREE.SphereGeometry(0.085, 16, 12).scale(1, 1, 1.3), itemMat('#7a2331', { roughness: 0.75 }), 0.26, -0.095);   // pera
    return g;
}
function makeHeldItems() {
    const items = {};
    const dark = itemMat('#1f2937'), metal = itemMat('#4b5563', { metalness: 0.6, roughness: 0.4 }), wood = itemMat('#7c4a24');
    // Fusil de asalto: largo y fino, cargador curvo, culata
    const rifle = new THREE.Group();
    rifle.add(box(0.12, 0.16, 1.15, 0, 0, 0.25, dark), box(0.06, 0.06, 0.45, 0, 0.03, 1.0, metal),
        box(0.1, 0.32, 0.14, 0, -0.2, 0.3, metal), box(0.1, 0.22, 0.3, 0, -0.04, -0.45, dark),
        box(0.13, 0.05, 0.5, 0, 0.1, 0.25, itemMat('#9ca3af')));
    rifle.userData.strip = rifle.children[4];
    items.RIFLE = rifle;
    // Escopeta: más corta y gruesa, corredera de madera, cañón ancho
    const shotgun = new THREE.Group();
    shotgun.add(box(0.17, 0.18, 0.8, 0, 0, 0.2, dark), box(0.13, 0.13, 0.45, 0, 0.02, 0.75, metal),
        box(0.15, 0.12, 0.3, 0, -0.12, 0.6, wood), box(0.13, 0.24, 0.32, 0, -0.06, -0.35, wood),
        box(0.18, 0.05, 0.4, 0, 0.11, 0.2, itemMat('#9ca3af')));
    shotgun.userData.strip = shotgun.children[4];
    items.SHOTGUN = shotgun;
    // Pistola: corredera larga y empuñadura
    const pistol = new THREE.Group();
    pistol.add(box(0.13, 0.15, 0.68, 0, 0.1, 0.28, metal), box(0.11, 0.26, 0.15, 0, -0.08, -0.02, dark),
        box(0.14, 0.03, 0.35, 0, 0.04, 0.4, itemMat('#9ca3af')));
    pistol.userData.strip = pistol.children[2];
    items.PISTOL = pistol;
    // Pico: mango largo y cabeza en T
    const pick = new THREE.Group();
    pick.add(box(0.07, 0.07, 1.2, 0, 0, 0.35, wood), box(0.12, 0.85, 0.12, 0, 0, 0.95, itemMat('#8b5cf6', { metalness: 0.5, roughness: 0.4 })),
        box(0.08, 0.2, 0.08, 0, 0.5, 0.95, metal), box(0.08, 0.2, 0.08, 0, -0.5, 0.95, metal));
    items.PICKAXE = pick;
    // Curaciones: la vida se cura con las vendas en la mano y el escudo con el mini escudo (HealPose3D.js las anima)
    const bandage = () => {
        const g = new THREE.Group(), roll = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.3, 12), itemMat('#f5f5dc'));
        roll.rotation.z = Math.PI / 2; roll.position.z = 0.15;
        g.add(roll);
        return g;
    };
    items.BANDAGE = bandage();
    items.MEDKIT = bandage();
    const potion = (r, h, color) => {
        const g = new THREE.Group();
        const glass = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 1.1, h, 12), itemMat(color, { emissive: color, emissiveIntensity: 0.45, transparent: true, opacity: 0.85 }));
        glass.rotation.x = Math.PI / 2; glass.position.z = h / 2;
        const cap = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.45, r * 0.45, 0.1, 8), metal);
        cap.rotation.x = Math.PI / 2; cap.position.z = h + 0.05;
        g.add(glass, cap);
        return g;
    };
    items.MINI_SHIELD = potion(0.1, 0.28, '#38bdf8');
    items.BIG_SHIELD = potion(0.1, 0.28, '#38bdf8');
    items.CHUG_SPLASH = potion(0.15, 0.3, '#22d3ee');
    items.CLOAK = (MIST || (MIST = makeMist())).clone();
    // Modo construcción: plano azul translúcido
    const plan = new THREE.Group();
    plan.add(box(0.6, 0.6, 0.04, 0, 0, 0.3, itemMat('#56c8ff', { transparent: true, opacity: 0.7, emissive: '#1e90ff', emissiveIntensity: 0.5 })));
    items.BUILD = plan;
    for (const [k, g] of Object.entries(items)) {
        // +Z del objeto -> dirección del brazo (-Y del brazo); la mano está al final del brazo
        g.rotation.x = Math.PI / 2;
        g.position.set(0, -0.85, 0.05);
        g.visible = false;
        g.userData.kind = k;
    }
    return items;
}

// El arma de ese tipo que lleva, esté en el hueco que esté (la pistola puede ir donde el fusil o en cualquier otro)
const gunOf = (inv, kind) => Object.values(inv || {}).find(e => e && e.type === kind) || null;
// Personaje transparente mientras es invisible: se le cambian los materiales y luego se le devuelven los suyos
const GHOST = new THREE.MeshStandardMaterial({ color: '#c4b5fd', emissive: '#7c3aed', emissiveIntensity: 0.25, transparent: true, opacity: 0.28, depthWrite: false });
const isGhost = (m) => m === GHOST || (Array.isArray(m) && m[0] === GHOST);
function ghost(group) {
    group.traverse(o => {
        if (!o.isMesh || isGhost(o.material) || o.material.visible === false) return;   // (el muñeco de cajas, ya oculto, sigue oculto)
        o.userData.solid = o.material;
        o.material = Array.isArray(o.material) ? o.material.map(() => GHOST) : GHOST;
    });
}
function unghost(group) {
    group.traverse(o => { if (o.isMesh && isGhost(o.material) && o.userData.solid) o.material = o.userData.solid; });
}
// ¿Qué tiene en la mano ahora mismo? (lo deduce del estado de la simulación)
function heldItemOf(p, now) {
    if (p.isKnocked || p.carrying != null || p.isFlying || p.inBus) return null;
    if (p.isHealing && p.activeHealItem) return p.activeHealItem.info?.key || 'MEDKIT';
    if (p.cloakAt && now - p.cloakAt < 500) return 'CLOAK';
    const inv = p.inventory || {};
    const recent = (t, ms) => t && now - t < ms;
    const shotgun = gunOf(inv, 'SHOTGUN'), long = gunOf(inv, 'RIFLE') ? 'RIFLE' : gunOf(inv, 'PISTOL') ? 'PISTOL' : null;
    if (recent(p.lastShotTime, 2500) && isGun(p.lastWeaponUsed) && gunOf(inv, p.lastWeaponUsed)) return p.lastWeaponUsed;
    if (recent(p.buildActionAt, 900)) {
        if (p.buildAction === 'Rompiendo pared') return shotgun ? 'SHOTGUN' : long || 'PICKAXE';
        if (p.buildAction === 'Editando') return 'BUILD';
        return 'BUILD';
    }
    if (p.isFarming) return 'PICKAXE';
    // Sin disparar: el arma que usaría según lo cerca que tenga al rival
    const t = p._threat && p._threat.alive ? p._threat : null;
    const close = t && Math.hypot(t.x - p.x, t.y - p.y) < 2.2;
    if (close && shotgun) return 'SHOTGUN';
    return long || (shotgun ? 'SHOTGUN' : 'PICKAXE');
}
const rarityOf = (p, kind) => {
    const e = isGun(kind) ? gunOf(p.inventory, kind) : null;
    return e ? e.rarity : null;
};


// ---------- Pose de brazos y torso ----------
// Los brazos cuelgan del hombro (-Y); rotation.x negativa los lleva hacia delante y arriba
// (-π/2 = horizontal), rotation.z los cierra hacia el centro (la derecha con valores negativos).
const lerp = (a, b, t) => a + (b - a) * t;
const smooth01 = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
const easeOut = (t) => 1 - (1 - t) * (1 - t);
const easeIn = (t) => t * t * t;
export const SWING_MS = 420;       // = Human.SWING_MS (duración de un golpe de pico)
const PICK_ANIM_MS = 640;          // lo que dura la animación del golpe con el personaje animado (más pausada)
// st: { item, aim (objetivo 0..1: arma bajada / encarada), ads, pitch (rad, + arriba), shotAt,
//       swingT (0..1 dentro de un golpe de pico o null), swing (paso), dt }
export function poseUpper(a, st, now) {
    const { armL, armR, body } = a;
    const sw = st.swing || 0;
    // Transiciones suaves entre arma bajada y encarada
    a.aimS = a.aimS == null ? st.aim : a.aimS + (st.aim - a.aimS) * Math.min(1, (st.dt || 0.016) * 16);
    a.adsS = a.adsS == null ? 0 : a.adsS + ((st.ads ? 1 : 0) - a.adsS) * Math.min(1, (st.dt || 0.016) * 12);
    let rx = sw * 0.6, rz = 0, lx = -sw * 0.6, lz = 0, twist = 0, lean = 0;
    a.swingT = st.item === 'PICKAXE' ? st.swingT : null;   // (lo usa el personaje animado: Viewer3D.pickPose)
    const item = st.item;
    if (isGun(item)) {
        // El arma y los brazos los coloca poseWeapon (Weapons3D.js); aquí solo el gesto del cuerpo
        const since = now - (st.shotAt || 0), kick = GUNS[item].kick, dur = kick.ms;
        if (since >= 0 && since < 150) a.aimS = 1;     // al disparar se encara de golpe
        twist = -0.1 * a.aimS - 0.06 * a.adsS;
        if (since >= 0 && since < dur) lean = -kick.lean * (1 - since / dur) ** 2;
    } else if (item === 'PICKAXE' && st.swingT != null) {
        // Golpe de pico: coger impulso (arriba y atrás) -> golpe rápido -> acompañar -> recuperar
        const t = st.swingT;
        if (t < 0.32) { const k = easeOut(t / 0.32); rx = lerp(-0.5, -3.2, k); twist = 0.32 * k; lean = -0.08 * k; }
        else if (t < 0.5) { const k = easeIn((t - 0.32) / 0.18); rx = lerp(-3.2, -1.3, k); twist = lerp(0.32, -0.28, k); lean = lerp(-0.08, 0.16, k); }
        else if (t < 0.65) { const k = easeOut((t - 0.5) / 0.15); rx = lerp(-1.3, -0.95, k); twist = -0.28; lean = 0.16; }
        else { const k = smooth01((t - 0.65) / 0.35); rx = lerp(-0.95, -0.5, k); twist = lerp(-0.28, 0, k); lean = lerp(0.16, 0, k); }
        rz = -0.18; lx = rx * 0.55; lz = 0.4;     // la izquierda acompaña el mango
    } else if (item === 'PICKAXE') {
        rx = -0.45 + sw * 0.15; rz = -0.05;
    } else if (item === 'BUILD') {
        rx = -1.2 - (st.pitch || 0) * 0.5; lx = -0.5; lz = 0.3;
    } else if (st.healing) {
        rx = -1.9 + Math.sin(now / 160) * 0.15; lx = -0.6; lz = 0.3;  // bebiendo / vendándose
    }
    armR.rotation.set(rx, 0, rz);
    armL.rotation.set(lx, 0, lz);
    body.rotation.y = twist;
    body.rotation.x = lean;
}

// ---------- Personaje low-poly ----------
// Tamaño de los jugadores (el muñeco se modela a 1 y se escala entero). Si cambia, cambian
// también las alturas de impacto, ojos y cuerpo (Human.js, Builds.BODY_H, Brain.exposure)
export const CHAR_SCALE = 1.85 / SKIN_H;   // (1,85 m de los pies a la coronilla; sombreros y peinados aparte)
function makeCharacter(color, skin) {
    const g = new THREE.Group();
    g.scale.setScalar(CHAR_SCALE);
    const shirt = new THREE.MeshStandardMaterial({ color });
    const pants = new THREE.MeshStandardMaterial({ color: '#334155' });
    const skinMat = new THREE.MeshStandardMaterial({ color: skin });
    const dark = new THREE.MeshStandardMaterial({ color: '#111827' });

    const hairMat = new THREE.MeshStandardMaterial({ color: '#3f2a1d' });
    const body = new THREE.Group(); // todo lo que se inclina al ser derribado
    g.add(body);

    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.0, 0.5), shirt);
    torso.position.y = 1.55;
    body.add(torso);

    const head = new THREE.Mesh(new THREE.SphereGeometry(0.36, 12, 10), skinMat);
    head.position.y = 2.4;
    body.add(head);

    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.38, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2), hairMat);
    hair.position.y = 2.45;
    body.add(hair);

    const legGeo = new THREE.BoxGeometry(0.36, 1.0, 0.4);
    legGeo.translate(0, -0.5, 0); // pivote en la cadera
    const legL = new THREE.Mesh(legGeo, pants); legL.position.set(-0.22, 1.05, 0);
    const legR = new THREE.Mesh(legGeo, pants); legR.position.set(0.22, 1.05, 0);
    body.add(legL, legR);

    const armGeo = new THREE.BoxGeometry(0.26, 0.9, 0.28);
    armGeo.translate(0, -0.4, 0);
    const armL = new THREE.Mesh(armGeo, shirt); armL.position.set(-0.6, 2.0, 0);
    const armR = new THREE.Mesh(armGeo, shirt); armR.position.set(0.6, 2.0, 0);
    body.add(armL, armR);

    // Objetos que puede llevar en la mano derecha (solo uno visible a la vez)
    const held = makeHeldItems();
    // (el fusil y la escopeta cuelgan del cuerpo: ver Weapons3D.js)
    Object.entries(held).forEach(([kind, it]) => {
        if (isGun(kind)) { dressGun(it, kind); body.add(it); } else armR.add(it);
    });

    // Ala delta o paraguas: el modelo (Gliders3D.js) se pone al abrirlo por primera vez (Air3D.js)
    const glider = new THREE.Group();
    glider.visible = false;
    skipHidden(glider);
    Object.values(held).forEach(skipHidden);
    g.add(glider);

    // Caja de 4 paredes (isBoxed)
    const boxMat = new THREE.MeshStandardMaterial({ color: '#b98a54', transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false });
    const box = new THREE.Group();
    const wallGeo = new THREE.PlaneGeometry(4, 3.6);
    for (let k = 0; k < 4; k++) {
        const wall = new THREE.Mesh(wallGeo, boxMat);
        const a = k * Math.PI / 2;
        wall.position.set(Math.sin(a) * 2, 1.8, Math.cos(a) * 2);
        wall.rotation.y = a;
        box.add(wall);
    }
    const roof = new THREE.Mesh(new THREE.PlaneGeometry(4, 4), boxMat);
    roof.rotation.x = -Math.PI / 2; roof.position.y = 3.6;
    box.add(roof);
    box.visible = false;

    // Anillo de curación
    const healRing = new THREE.Mesh(new THREE.RingGeometry(0.9, 1.2, 24), new THREE.MeshBasicMaterial({ color: '#22c55e', transparent: true, opacity: 0.8, side: THREE.DoubleSide }));
    healRing.rotation.x = -Math.PI / 2; healRing.position.y = 0.08;
    healRing.visible = false;

    body.traverse(o => { if (o.isMesh) o.castShadow = true; });
    return { group: g, body, legL, legR, armL, armR, glider, box, healRing, held, heldKind: null, color, proxyMats: [shirt, pants, skinMat, hairMat] };
}

// Etiqueta (cajita de Storm Surge + nombre + vida/escudo) como sprite de tamaño constante en pantalla
const LABEL_H = 108, SURGE_H = 36; // la parte de arriba es para la cajita del Storm Surge
function makeLabel() {
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = LABEL_H;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, sizeAttenuation: false }));
    sprite.scale.set(0.16, 0.16 * LABEL_H / 256, 1);
    sprite.renderOrder = 10;
    sprite.center.set(0.5, 0);
    return { sprite, canvas, tex, key: '' };
}

function drawLabel(label, p, followed, surge) {
    const hp = Math.round(p.isKnocked ? (p.knockedHp || 0) : p.hp);
    const sh = Math.round(p.isKnocked ? 0 : p.shield);
    // Storm Surge (como en 2D): daño neto encima del jugador, verde si está a salvo, rojo si está por debajo
    const diff = surge ? Math.floor(p.surgeDiff || 0) : null;
    const below = surge && p.surgeStatus !== 'SAFE';
    const key = `${p.nombre}|${hp}|${sh}|${p.isKnocked}|${followed}|${diff}|${below}`;
    if (key === label.key) return;
    label.key = key;
    const c = label.canvas.getContext('2d');
    c.clearRect(0, 0, 256, LABEL_H);
    if (surge) {
        const text = `${diff >= 0 ? '+' : ''}${diff}${below ? ' ⚠️' : ''}`;
        c.font = 'bold 24px monospace';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        const w = c.measureText(text).width + 16;
        c.fillStyle = below ? 'rgba(239, 68, 68, 0.92)' : 'rgba(16, 185, 129, 0.92)';
        c.fillRect(128 - w / 2, 2, w, SURGE_H - 6);
        c.strokeStyle = 'black';
        c.lineWidth = 2;
        c.strokeRect(128 - w / 2, 2, w, SURGE_H - 6);
        c.fillStyle = 'white';
        c.fillText(text, 128, 2 + (SURGE_H - 6) / 2 + 1);
    }
    c.save();
    c.translate(0, SURGE_H);
    c.font = 'bold 26px Inter, sans-serif';
    c.textAlign = 'center';
    c.textBaseline = 'top';
    c.lineWidth = 5;
    c.strokeStyle = 'rgba(0,0,0,0.9)';
    c.strokeText(p.nombre, 128, 2);
    c.fillStyle = followed ? '#facc15' : (p.isKnocked ? '#fca5a5' : '#ffffff');
    c.fillText(p.nombre, 128, 2);
    const bw = 150, bx = 128 - bw / 2;
    c.fillStyle = 'rgba(0,0,0,0.65)';
    c.fillRect(bx - 3, 36, bw + 6, 26);
    if (p.isKnocked) {
        c.fillStyle = '#dc2626';
        c.fillRect(bx, 39, bw * Math.max(0, hp) / 100, 20);
    } else {
        c.fillStyle = '#00e676';
        c.fillRect(bx, 39, bw * Math.max(0, hp) / 100, 10);
        c.fillStyle = '#2979ff';
        c.fillRect(bx, 50, bw * Math.max(0, sh) / 100, 9);
    }
    c.restore();
    label.tex.needsUpdate = true;
}

// ---------- Visor ----------
export class Viewer3D {

    constructor(container, getMatch) {
        this.container = container;
        this.getMatch = getMatch;
        this.running = false;
        this.match = null;
        this.actors = new Map(); // id -> actor
        this.effects = [];
        this.cameraMode = 'auto'; // 'auto' | 'follow' | 'free'
        this.followId = null;
        this.directorTimer = 0;
        this.clock = new THREE.Clock();

        this.initRenderer();
        this.initHud();
    }

    initRenderer() {
        const r = this.renderer = new THREE.WebGLRenderer({ antialias: canvasAA(), powerPreference: 'high-performance' });
        r.setPixelRatio(1); // ver Atmosphere3D.applyQuality
        r.outputColorSpace = THREE.SRGBColorSpace;
        r.domElement.style.display = 'block';
        this.container.appendChild(r.domElement);

        const scene = this.scene = new THREE.Scene();

        this.camera = new THREE.PerspectiveCamera(55, 1, 0.5, 6000);
        this.camera.position.set(0, 520, 640);

        this.controls = new OrbitControls(this.camera, r.domElement);
        this.controls.enableDamping = true;
        this.controls.maxPolarAngle = Math.PI * 0.48;
        this.controls.minDistance = 6;
        this.controls.maxDistance = 1800;
        // Cámara libre tipo dron: arrastrar (cualquier botón) = mirar alrededor, rueda = avanzar o
        // retroceder hacia donde mira, WASD = desplazarse, Q/E = bajar/subir. Arrastrar o usar la
        // rueda en otro modo pasa a cámara libre desde donde esté la cámara.
        this.fly = { yaw: 0, pitch: -0.5, vel: new THREE.Vector3(), push: new THREE.Vector3() };
        let down = null;
        const el = r.domElement;
        el.addEventListener('contextmenu', (e) => e.preventDefault());
        el.addEventListener('pointerdown', (e) => {
            down = { x: e.clientX, y: e.clientY, moved: false };
            // En el modo Jugar el lienzo puede estar con el puntero capturado (pointer lock) a la
            // vez que este control de cámara libre escucha: el navegador no deja pedir también
            // setPointerCapture en ese caso y lanza InvalidStateError. No afecta al modo Jugar
            // (usa pointer lock, no esto), así que de sobra con no romper el resto si pasa.
            try { el.setPointerCapture(e.pointerId); } catch (err) { /* ya capturado por pointer lock */ }
        });
        el.addEventListener('pointerup', (e) => {
            // Clic sin arrastrar: seleccionar al jugador más cercano al cursor (abre su ficha)
            if (down && !down.moved && e.button === 0 && this.onPick) this.onPick(this.pickAt(e.clientX, e.clientY));
            down = null;
            if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
        });
        el.addEventListener('pointermove', (e) => {
            if (!down) return;
            if (!down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6) {
                down.moved = true;
                if (this.cameraMode !== 'free') this.setCameraMode('free');
            }
            if (this.cameraMode === 'free' && down.moved) {
                this.fly.yaw -= e.movementX * FREE_CAM_LOOK;
                this.fly.pitch = Math.max(-1.5, Math.min(1.2, this.fly.pitch - e.movementY * FREE_CAM_LOOK));
            }
        });
        el.addEventListener('wheel', (e) => {
            e.preventDefault();
            if (this.cameraMode !== 'free') this.setCameraMode('free');
            // Empujón hacia donde mira, proporcional a la altura (cerca del suelo, pasos cortos)
            const dir = new THREE.Vector3();
            this.camera.getWorldDirection(dir);
            const step = Math.max(3, this.heightAboveGround() * 0.25) * (e.deltaY < 0 ? 1 : -1);
            this.fly.push.addScaledVector(dir, step);
        }, { passive: false });

        // Cielo, sol, sombras, niebla, nubes y post-procesado (ver Atmosphere3D.js)
        this.atmosphere = new Atmosphere(r, scene, this.camera);
        this.governor = new Governor(s => this.atmosphere.setBudget(s));

        this.initKeyboard();

        this.buildWorld();

        this.resizeObserver = new ResizeObserver(() => this.resize());
        this.resizeObserver.observe(this.container);
        this.resize();
    }

    buildWorld() {
        const scene = this.scene;
        this.ready = false;

        // Terreno, biomas, vegetación y edificios generados (ver Terrain3D.js)
        this.worldPromise = Promise.all([buildWorld3D(scene), gunsReady]).then(([info]) => {
            for (const a of this.actors.values()) for (const k of Object.keys(GUNS)) dressGun(a.held[k], k);
            this.atmosphere.createWater(info);
            this.grass = new GrassField(scene, info);
            createDecor(scene, info);   // matas, flores, troncos... (solo decoración)
            this.buildsView = new BuildsView(scene);
            for (const n of ['terrain', 'towns', 'vegetation']) { const g = scene.getObjectByName(n); if (g) freezeStatic(g); }
            this.ready = true;
            if (this.match) this.buildChests(this.match); // re-asentar cofres/furgonetas sobre el terreno real
            this.warmUp();
        }).catch(err => console.error('Error generando el mundo 3D', err));

        // Tormenta: pared cilíndrica + anillo de la siguiente zona
        // El cielo sale muy brillante (HDR) antes del tone mapping: un morado oscuro al 35 % se perdía
        // del todo contra él. La pared es algo luminosa y con vetas que se mueven.
        const stormGeo = new THREE.CylinderGeometry(1, 1, 800, 128, 1, true);
        this.stormWall = new THREE.Mesh(stormGeo, new THREE.ShaderMaterial({
            uniforms: { uTime: { value: 0 }, uRadius: { value: 1 }, uColor: { value: new THREE.Color('#a646ff') } },
            vertexShader: /* glsl */`
                varying vec2 vUv;
                varying float vY;
                void main() {
                    vUv = uv;
                    vec4 wp = modelMatrix * vec4(position, 1.0);
                    vY = wp.y;
                    gl_Position = projectionMatrix * viewMatrix * wp;
                }`,
            fragmentShader: /* glsl */`
                uniform float uTime, uRadius;
                uniform vec3 uColor;
                varying vec2 vUv;
                varying float vY;
                void main() {
                    float arc = vUv.x * 6.2832 * uRadius;          // metros a lo largo de la pared
                    float s = sin(arc * 0.045 + vY * 0.03 - uTime * 1.3) * sin(arc * 0.017 - vY * 0.012 + uTime * 0.6);
                    float streak = 0.5 + 0.5 * s;
                    float fade = 1.0 - 0.45 * smoothstep(120.0, 520.0, vY); // más tenue hacia arriba
                    float alpha = (0.38 + 0.16 * streak) * fade;   // (deja ver lo que hay detrás)
                    gl_FragColor = vec4(uColor * (0.85 + 0.8 * streak), alpha);
                    #include <tonemapping_fragment>
                    #include <colorspace_fragment>
                }`,
            transparent: true, side: THREE.DoubleSide, depthWrite: false,
        }));
        this.stormWall.position.y = 200;
        this.stormWall.renderOrder = 2; // después del agua (renderOrder 1), que si no la tapa
        scene.add(this.stormWall);

        const ringPts = new Float32Array(129 * 3);
        const ringGeo = new THREE.BufferGeometry();
        ringGeo.setAttribute('position', new THREE.BufferAttribute(ringPts, 3));
        this.nextRing = new THREE.Line(ringGeo, new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9 }));
        this.nextRing.visible = false;
        scene.add(this.nextRing);
        this.farRing = new THREE.Line(ringGeo.clone(), new THREE.LineBasicMaterial({ color: '#5eead4', transparent: true, opacity: 0.9 }));   // (Vigías: vigias.js)
        this.farRing.visible = false; this.farRing.frustumCulled = false;
        scene.add(this.farRing);

        // Autocar volador: el mismo en todos los modos
        scene.add(this.bus = makeSkyCoach());

        // Balas, fogonazos, impactos y escudos
        this.shots = new ShotsView(scene, castWorld);
        this.muzzles = new WeakMap();   // bala -> punta del cañón de quien la disparó

        this.chestMesh = null;
    }

    initHud() {
        const hud = this.hud = document.createElement('div');
        hud.style.cssText = 'position:absolute;inset:0;pointer-events:none;font-family:Inter,sans-serif;color:#fff;';
        hud.innerHTML = `
            <div style="position:absolute;top:10px;left:10px;right:10px;display:flex;flex-wrap:wrap;gap:6px;align-items:flex-start;">
                <div data-el="info" style="background:rgba(0,0,0,0.6);padding:5px 12px;border-radius:6px;font-weight:700;font-size:0.9rem;white-space:nowrap;"></div>
                <div style="display:flex;flex-wrap:wrap;gap:6px;pointer-events:auto;margin-left:auto;">
                <select data-el="mode" title="Cámara libre: arrastra para mirar · rueda para avanzar/retroceder · WASD para moverte (Shift: rápido, Q/E o Espacio/Ctrl: bajar/subir)" style="background:rgba(15,23,42,0.9);color:#fff;border:1px solid #8b5cf6;border-radius:6px;padding:4px 6px;">
                    <option value="auto">🎬 Director automático</option>
                    <option value="follow">🎯 Seguir jugador</option>
                    <option value="free">🕹️ Cámara libre</option>
                </select>
                <select data-el="player" style="background:rgba(15,23,42,0.9);color:#fff;border:1px solid #8b5cf6;border-radius:6px;padding:4px 6px;max-width:180px;"></select>
                <select data-el="quality" title="Calidad gráfica" style="background:rgba(15,23,42,0.9);color:#fff;border:1px solid #8b5cf6;border-radius:6px;padding:4px 6px;">
                    <option value="ultra">💎 Ultra</option>
                    <option value="high">✨ Alta</option>
                    <option value="medium">Media</option>
                    <option value="low">⚡ Baja (máximo rendimiento)</option>
                </select>
                </div>
            </div>
            <div data-el="follow" style="position:absolute;bottom:12px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,0.6);padding:6px 14px;border-radius:6px;font-weight:700;white-space:nowrap;max-width:95%;overflow:hidden;text-overflow:ellipsis;"></div>
        `;
        this.container.appendChild(hud);
        this.hudInfo = hud.querySelector('[data-el="info"]');
        this.hudFollow = hud.querySelector('[data-el="follow"]');
        this.modeSelect = hud.querySelector('[data-el="mode"]');
        this.playerSelect = hud.querySelector('[data-el="player"]');
        this.modeSelect.addEventListener('change', () => this.setCameraMode(this.modeSelect.value));
        this.qualitySelect = hud.querySelector('[data-el="quality"]');
        this.qualitySelect.addEventListener('change', () => {
            const q = this.qualitySelect.value;
            this.atmosphere.setQuality(q);
        });
        // La calidad guardada (Atmosphere la lee de localStorage; por defecto Media)
        if (this.atmosphere) { this.qualitySelect.value = this.atmosphere.quality; this.atmosphere.applyQuality(); }
        this.playerSelect.addEventListener('change', () => {
            this.followId = this.playerSelect.value || null;
            this.setCameraMode('follow');
        });
        this.playerListKey = '';
    }

    // WASD (+ Q/E o Espacio/Ctrl para subir/bajar, Shift para correr). Pasa a cámara libre.
    initKeyboard() {
        this.keys = new Set();
        const MOVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'Space', 'ControlLeft', 'ShiftLeft', 'ShiftRight'];
        const isTyping = (e) => {
            const t = e.target;
            return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
        };
        this.onKeyDown = (e) => {
            if (!this.running || isTyping(e) || !MOVE_KEYS.includes(e.code)) return;
            this.keys.add(e.code);
            if (e.code === 'Space') e.preventDefault();
            if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'Space'].includes(e.code) && this.cameraMode !== 'free') this.setCameraMode('free');
        };
        this.onKeyUp = (e) => this.keys.delete(e.code);
        this.onBlur = () => this.keys.clear();
        window.addEventListener('keydown', this.onKeyDown);
        window.addEventListener('keyup', this.onKeyUp);
        window.addEventListener('blur', this.onBlur);
    }

    heightAboveGround() {
        const c = this.camera.position;
        return Math.max(0, c.y - groundAt((c.x + HALF) / S, (c.z + HALF) / S));
    }

    // Cámara libre: movimiento con inercia suave, velocidad según la altura y sin atravesar el suelo
    updateFreeMove(dt) {
        if (this.cameraMode !== 'free') return;
        const f = this.fly, k = this.keys;
        const fwd = new THREE.Vector3(-Math.sin(f.yaw), 0, -Math.cos(f.yaw));
        const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
        const want = new THREE.Vector3();
        if (k.has('KeyW')) want.add(fwd);
        if (k.has('KeyS')) want.sub(fwd);
        if (k.has('KeyD')) want.add(right);
        if (k.has('KeyA')) want.sub(right);
        if (want.lengthSq() > 0) want.normalize();
        if (k.has('KeyE') || k.has('Space')) want.y += 1;
        if (k.has('KeyQ') || k.has('ControlLeft')) want.y -= 1;
        const speed = Math.max(FREE_CAM_MIN_SPEED, Math.min(400, this.heightAboveGround() * 1.1)) * (k.has('ShiftLeft') || k.has('ShiftRight') ? 3 : 1);
        want.multiplyScalar(speed);
        // Inercia: acelera y frena con suavidad (sin tirones)
        f.vel.lerp(want, 1 - Math.exp(-dt * 7));
        const cam = this.camera.position;
        cam.addScaledVector(f.vel, dt);
        // La rueda da un empujón que se va gastando
        const used = 1 - Math.exp(-dt * 8);
        cam.addScaledVector(f.push, used);
        f.push.multiplyScalar(1 - used);
        // Límites: sobre el suelo y dentro del mapa
        const minY = groundAt((cam.x + HALF) / S, (cam.z + HALF) / S) + 1.8;
        if (cam.y < minY) cam.y = minY;
        cam.y = Math.min(cam.y, 1600);
        cam.x = Math.max(-HALF * 1.6, Math.min(HALF * 1.6, cam.x));
        cam.z = Math.max(-HALF * 1.6, Math.min(HALF * 1.6, cam.z));
        // Orientación (yaw/pitch) y un objetivo delante para la atmósfera/sombras
        this.camera.rotation.set(f.pitch, f.yaw, 0, 'YXZ');
        const dir = new THREE.Vector3(0, 0, -1).applyEuler(this.camera.rotation);
        this.controls.target.copy(cam).addScaledVector(dir, Math.max(20, Math.min(300, this.heightAboveGround() * 1.5)));
    }

    // Jugador más cercano (en pantalla) al punto (cx, cy), o null
    pickAt(cx, cy) {
        const rect = this.renderer.domElement.getBoundingClientRect();
        const v = new THREE.Vector3();
        let best = null, bd = 30;
        for (const a of this.actors.values()) {
            if (!a.placed || !a.p.alive || a.p.inBus) continue;
            v.copy(a.pos);
            v.y += 1.2;
            v.project(this.camera);
            if (v.z > 1) continue; // detrás de la cámara
            const sx = rect.left + (v.x + 1) / 2 * rect.width, sy = rect.top + (1 - v.y) / 2 * rect.height;
            const d = Math.hypot(sx - cx, sy - cy);
            if (d < bd) { bd = d; best = a.p; }
        }
        return best;
    }

    setCameraMode(mode) {
        const wasFree = this.cameraMode === 'free';
        this.cameraMode = mode;
        this.modeSelect.value = mode;
        if (mode === 'auto') this.directorTimer = 0;
        if (mode === 'free' && !wasFree) {
            // Empezar a volar mirando hacia donde miraba la cámara
            const dir = new THREE.Vector3();
            this.camera.getWorldDirection(dir);
            this.fly.yaw = Math.atan2(-dir.x, -dir.z);
            this.fly.pitch = Math.asin(Math.max(-1, Math.min(1, dir.y)));
            this.fly.vel.set(0, 0, 0);
            this.fly.push.set(0, 0, 0);
        }
        // OrbitControls solo fuera de la cámara libre (en libre manda el control de dron)
        this.controls.enabled = mode !== 'free';
    }

    resize() {
        const w = this.container.clientWidth || 1, h = this.container.clientHeight || 1;
        this.renderer.setSize(w, h);
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
        if (!this.atmosphere.composer) this.atmosphere.initPost(w, h);
        this.atmosphere.resize(w, h);
    }

    start() {
        if (this.running) return;
        this.running = true;
        this.clock.getDelta();
        let last = 0, js = 0;
        const loop = () => {
            if (!this.running) return;
            const t = performance.now();
            this.governor.frame(last ? t - last : 0, js, t);   // (antes de dibujar: cambiar la resolución borra el lienzo)
            last = t;
            this.frame();
            js = performance.now() - t;
            this.raf = requestAnimationFrame(loop);
        };
        this.raf = requestAnimationFrame(loop);
    }

    stop() {
        this.running = false;
        if (this.keys) this.keys.clear();
        cancelAnimationFrame(this.raf);
    }

    // ---------- Sincronización con la partida ----------
    // Cada partida, a su hora del día (en el invitado online, en cuanto llega el recorrido del autobús)
    setHour(match) {
        const t = this.hourOf !== match && timeOf(match);
        if (t) { this.hourOf = match; this.atmosphere.setTime(t); }
    }

    setMatch(match) {
        if (this.match === match) return;
        this.match = match;
        if (this.deaths) this.deaths.clear(); else { this.deaths = new DeathDrones(this.scene); this.deaths.onCue = (k, p) => this.deathCue(k, p); }
        for (const a of this.actors.values()) this.disposeActor(a);
        this.actors.clear();
        this.effects.forEach(e => this.scene.remove(e.mesh));
        this.effects = [];
        this.followId = null;
        this.playerListKey = '';
        this.buildChests(match);
        if (!match) return;
        this.setHour(match);
        match.participants.forEach((p, idx) => {
            const color = (window.getDuoTeamColor && window.getDuoTeamColor(p)) || SOLO_COLORS[idx % SOLO_COLORS.length];
            const ch = makeCharacter(color, SKIN_COLORS[idx % SKIN_COLORS.length]);
            const label = makeLabel();
            ch.group.add(label.sprite);
            label.sprite.position.y = 3.3;
            label.sprite.scale.multiplyScalar(1 / CHAR_SCALE);   // el nombre no encoge
            this.scene.add(ch.group, ch.box, ch.healRing);
            const a = { p, ...ch, label, pos: new THREE.Vector3(), heading: 0, walk: 0, phase: Math.random() * 2000, wasAlive: true, placed: false };
            lightMatrices(a);
            this.actors.set(p.id, a);
        });
        if (this.ready) this.warmUp(); // personajes, cofres y botín recién creados
    }

    // Precalentar la GPU: un render con TODO visible y sin recorte por frustum, para que los shaders se
    // compilen y las geometrías y texturas se suban ahora (mientras se genera el mapa o empieza la
    // partida) y no la primera vez que cada cosa entra en pantalla. Sin esto, al llegar a un pueblo
    // nuevo el juego se congelaba hasta 1,5 s (14 shaders, 15 texturas y 100 geometrías de golpe).
    warmUp() {
        const scene = this.scene, shown = [], unculled = [], noSphere = [], empty = [];
        // Las construcciones se tiñen por pieza (setColorAt, según el daño): con color por instancia el
        // shader es otro, así que se crea ya para compilar esa variante y no la de sin color
        if (this.buildsView) {
            const white = new THREE.Color(1, 1, 1);
            for (const m of Object.values(this.buildsView.meshes)) if (!m.instanceColor) m.setColorAt(0, white);
        }
        const loot = lootWarmGroup(); // botín del suelo de todos los tipos (aún no ha caído nada)
        scene.add(loot);
        scene.traverse(o => {
            // Las mallas instanciadas calculan su esfera envolvente una sola vez; si se calcula ahora,
            // antes de colocar las instancias (p. ej. los cofres), queda en el origen y luego desaparecen
            // según hacia dónde mire la cámara. Se vuelve a dejar sin calcular al terminar.
            if (o.isInstancedMesh && !o.boundingSphere) noSphere.push(o);
            // Con 0 instancias no se dibujan y su shader no se compila (p. ej. las construcciones
            // antes de que nadie construya): una instancia durante este render
            if (o.isInstancedMesh && o.count === 0) { empty.push(o); o.count = 1; }
            if (!o.visible) { shown.push(o); o.visible = true; }
            if (o.frustumCulled) { unculled.push(o); o.frustumCulled = false; }
        });
        const hook = scene.onBeforeRender; // recorte por distancia (FpsMeter.js): que no oculte nada ahora
        scene.onBeforeRender = () => { };
        // Los efectos de muerte y de onda de choque usan materiales propios: compilarlos también
        const probes = [];
        if (!this._effectsWarm) {
            this._effectsWarm = true;
            const n = this.effects.length;
            this.spawnDeathEffect(this.controls.target);
            this.spawnBurst(this.controls.target, '#a855f7');
            probes.push(...this.effects.splice(n));
        }
        try {
            this.atmosphere.render();
        } catch (err) {
            console.error('Error precalentando el render', err);
        } finally {
            scene.onBeforeRender = hook;
            shown.forEach(o => { o.visible = false; });
            unculled.forEach(o => { o.frustumCulled = true; });
            noSphere.forEach(o => { o.boundingSphere = null; });
            empty.forEach(o => { o.count = 0; });
            scene.remove(loot);
            probes.forEach(e => { scene.remove(e.mesh, e.beam); e.mesh.geometry.dispose(); e.beam.geometry.dispose(); });
        }
    }

    buildChests(match) {
        if (this.chestMesh) { this.chestMesh.dispose(); this.chestMesh = null; }
        if (!this.floorLoot) this.floorLoot = new FloorLootView(this.scene);
        this.floorLoot.clear();
        if (!this.rebootVans) this.rebootVans = new RebootVansView(this.scene);
        this.rebootVans.build(match?.reload ? null : match);   // (en Reload no hay)
        if (!match) return;
        const chests = match.chests || [];
        if (chests.length) this.chestMesh = new ChestsView(this.scene, chests);   // cofres con textura (Loot3D.js)
    }

    disposeActor(a) {
        this.scene.remove(a.group, a.box, a.healRing);
        a.label.tex.dispose();
    }

    frame() {
        const dt = Math.min(0.1, this.clock.getDelta());
        const match = this.getMatch();
        // Modal cerrado (por cualquier vía): dejamos de renderizar hasta que se vuelva a abrir
        // (preguntarlo obliga al navegador a recolocar la página: 4 veces por segundo basta)
        const seenAt = performance.now();
        if (!(seenAt - this._seenAt < 250)) { this._seenAt = seenAt; if (this.container.offsetParent === null) { this.stop(); return; } }
        if (match !== this.match) this.setMatch(match);
        if (!this.ready) {
            this.hudInfo.textContent = '⏳ Generando mapa...';
            this.atmosphere.render();
            return;
        }
        if (!match) {
            this.hudInfo.textContent = 'Partida finalizada';
            this.atmosphere.render();
            return;
        }
        if (match.spread) match.spread();   // (el trozo del paso de la partida que toca en esta imagen)
        const now = Date.now();

        this.setHour(match);
        this.updateStormWall(match);
        this.updateBus(match);
        this.updateChests(match);
        this.updateActors(match, dt, now);
        this.updateFlashes(now);
        if (this.buildsView) this.buildsView.update(match, now);
        this.updateTracers(match);
        this.updateEffects(dt);
        if (this.rebootVans) this.rebootVans.update(match, this.camera);
        (this.vigias || (this.vigias = new VigiasView(this.scene))).update(match, dt, now, World);
        (this.beacons || (this.beacons = new BeaconsView(this.scene))).update(dt, World);
        (this.fx || (this.fx = new FxView(this.scene))).update(this.actors.values(), dt, this.camera.position, this.buildsView && this.buildsView.blocks);
        if (this.buildsView) this.buildsView.blocks.update(dt, this.camera.position);
        this.shots.watchShields(this.actors.values(), now);
        this.shots.update(dt, this.camera.position, this.fx, this.ownActor());
        this.updateHud(match);
        this.updateCamera(match, dt, now);
        this.updateSkins(dt, now);
        this.deaths.update(this.camera);
        this.updateFreeMove(dt);
        this.atmosphere.update(dt, this.controls.target);

        if (this.cameraMode !== 'free') this.controls.update();
        const mine = this.human ? this.human() : null, bush = mine && mine.alive && World.bushOf ? World.bushOf(mine.x, mine.y, mine.z) : null;
        if (bush) bushSeen.value.set(toWorldX(bush.x), bush.g, toWorldZ(bush.y), 1); else bushSeen.value.w = 0;
        this.scene.userData.treeFar = { low: 60, medium: 75, high: 130 }[this.atmosphere.quality] || 170;   // (m: desde ahí, el árbol simple; InstanceCull)
        if (this.grass) this.grass.update(this.camera, match, this.atmosphere.quality);
        (this.contact || (this.contact = new ContactShadows(this.scene))).update(this.actors.values(), this.camera.position,
            (x, z, y) => groundUnder(match, (x + HALF) / S, (z + HALF) / S, y), p => this.veilOf(p, now) > 0);
        const cull = this.actorCull || (this.actorCull = new ActorCull(this.scene));
        cull.before(this.actors.values(), this.camera, this.atmosphere.sun, this.renderer.shadowMap);   // (personajes que no se ven o están lejos)
        this.atmosphere.render();
        cull.after();
    }

    // (No se llama updateStorm: PlayView ya usa ese nombre para los avisos del HUD y, al heredar,
    // tapaba este método y la pared se quedaba con 1 m de radio en el centro del mapa)
    updateStormWall(match) {
        const st = match.storm;
        const r = Math.max(0.05, st.radius * S);
        this.stormWall.position.x = toWorldX(st.x);
        this.stormWall.position.z = toWorldZ(st.y);
        this.stormWall.scale.set(r, 1, r);
        this.stormWall.visible = st.radius < 99 && !stormClosed(st);   // (cerrada del todo no queda círculo: todo es tormenta)
        const u = this.stormWall.material.uniforms;
        u.uRadius.value = r;
        u.uTime.value = performance.now() / 1000;

        const showNext = match.phaseIndex > 0 && match.phaseIndex < match.STORM_CONFIG.length && !stormClosed(st);
        this.nextRing.visible = showNext;
        if (showNext) this.layRing(this.nextRing, st.targetX, st.targetY, st.targetRadius);
        // El de después: solo si el jugador al que se sigue ha leído un Vigía
        const id = this.followId, who = (this.human && !this.spectating && this.human()) || (id != null && match.participants.find(p => String(p.id) === String(id))), far = foreseen(match, who);
        this.farRing.visible = !!far;
        if (far) this.layRing(this.farRing, far.x, far.y, far.radius);
    }
    layRing(ring, x, y, r) {
        {
            const arr = ring.geometry.attributes.position.array;
            for (let k = 0; k <= 128; k++) {
                const a = (k / 128) * Math.PI * 2;
                const mx = x + Math.cos(a) * r;
                const my = y + Math.sin(a) * r;
                arr[k * 3] = toWorldX(mx);
                arr[k * 3 + 1] = groundAt(mx, my) + 0.8;
                arr[k * 3 + 2] = toWorldZ(my);
            }
            ring.geometry.attributes.position.needsUpdate = true;
        }
    }

    updateBus(match) {
        const b = match.bus;
        const visible = !!b && b.progress < 1 && match.phaseIndex === 0;
        this.bus.visible = visible;
        if (!visible) return;
        this.bus.position.set(toWorldX(b.x), BUS_ALT, toWorldZ(b.y));
        this.bus.rotation.y = Math.atan2(b.endX - b.startX, b.endY - b.startY);
        animateSkyCoach(this.bus, performance.now() / 1000);
    }

    updateChests(match) {
        if (this.chestMesh) this.chestMesh.update(match.chests);
        if (this.floorLoot) this.floorLoot.update(match, Date.now(), this.camera.position);   // armas, objetos y munición del suelo (los cercanos)
    }

    updateActors(match, dt, now) {
        // La partida avanza a pasos (~50 ms): entre paso y paso cada muñeco va a velocidad constante de
        // donde se le ve a donde está. Persiguiendo el punto con un suavizado daba un tirón por paso
        const ticks = (match.tickNo || 0) - (this._tickSeen || 0);
        this._tickSeen = match.tickNo || 0;
        this._tickAge = (this._tickAge || 0) + dt;
        if (ticks > 0) { this._tickMs = (this._tickMs || 0.05) * 0.8 + Math.max(0.01, Math.min(0.12, this._tickAge)) * 0.2; this._tickAge = 0; }
        const target = new THREE.Vector3(), plan = this.animPlan || (this.animPlan = new AnimPlan()), me = this.ownActor && this.ownActor();
        plan.update(this.actors.values(), this.camera, dt, a => a === me || a.p.id === this.followId || isDowned(a) || a.p.carrying != null || a.p.isShockwaving);
        for (const a of this.actors.values()) {
            const p = a.p;
            const visible = p.alive && !p.inBus;
            const veil = this.veil(a, visible ? this.veilOf(p, now) : 0);   // 1: transparente · 2: no se le ve
            // Vuelve a la partida (Reload: cae del cielo en otro sitio): aparece allí, sin deslizarse desde donde murió
            const again = (a.backAt || 0) !== (p.respawnedAt || 0);
            if (a.placed && a.wasAlive && (!p.alive || again) && !(!p.alive && this.startDeath(a, match))) this.spawnDeathEffect(a.pos);
            if (a.dying && (p.alive || again)) a.dying.stop();   // (ha vuelto antes de que acabe)
            if (again || (!a.wasAlive && p.alive)) { a.backAt = p.respawnedAt; a.placed = false; a.air = null; }
            // Onda de choque: explosión morada al lanzarse
            if (p.sw && a.swT0 !== p.sw.t0) {
                a.swT0 = p.sw.t0;
                this.spawnBurst(new THREE.Vector3(toWorldX(p.sw.x0), groundAt(p.sw.x0, p.sw.y0), toWorldZ(p.sw.y0)), '#a855f7');
            }
            a.wasAlive = p.alive;
            // Salpicón: salpicadura azul del tamaño de su radio de cura
            if (p._splash && a.splashT !== p._splash.t) {
                a.splashT = p._splash.t;
                const s = p._splash;
                if (now - s.t < 1500) this.spawnSplash(new THREE.Vector3(toWorldX(s.x), typeof s.z === 'number' ? s.z : groundAt(s.x, s.y), toWorldZ(s.y)), s.r);
            }

            if (a.dying) {   // eliminado: se queda como estaba y lo mueve DeathDrone3D
                a.group.visible = true; a.box.visible = a.healRing.visible = a.label.sprite.visible = false;
                continue;
            }
            if (!a.still) resetArms(a, p.isKnocked);
            a.group.visible = visible && veil < 2;
            // La "caja" abstracta solo sin el mundo 3D de la IA (con él, la caja son piezas reales)
            a.box.visible = visible && !!p.isBoxed && !World.ready;
            a.healRing.visible = a.group.visible && !!p.isHealing;
            if (!visible) continue;
            const heldKey = a.heldKey;
            this.updateHeldItem(a, p, now);   // antes de animar: la postura depende de lo que lleva
            // (cambia de arma o dispara de cerca: no puede esperar)
            if (a.still && (a.heldKey !== heldKey || (a.anShot !== p.lastShotTime && a.anD < 60))) { a.still = false; resetArms(a, p.isKnocked); }

            const ground = groundAt(p.x, p.y);
            let y = typeof p.z === 'number' ? p.z : ground; // sobre rampas/suelos construidos
            if (p.isFlying) {
                // Altura real de la caída (Human.dropStep); si no la hay, la de antes
                const d = Math.hypot((p.finalTargetX ?? p.x) - p.x, (p.finalTargetY ?? p.y) - p.y);
                y = typeof p.airZ === 'number' ? p.airZ : ground + Math.min(GLIDE_MAX_ALT, d * S + 1);
            }
            target.set(toWorldX(p.x), y, toWorldZ(p.y));

            if (!a.placed || a.pos.distanceTo(target) > 40) {
                a.pos.copy(target);
                a.placed = true;
                a.to = target.clone(); a.left = 0;
                if (a.skLast) { a.skLast.copy(target); a.skSpeed = 0; }
            }
            const prev = a.pos.clone();
            // (cada uno, cuando se mueve él: el paso se reparte entre varias imágenes, Match.spread)
            if (a.to.distanceToSquared(target) > 1e-8) {
                a.to.copy(target);
                // (algo más que un paso: al repartirlo, a cada uno le llega unos ms antes o después y se paraba un instante)
                a.left = (this._tickMs || 0.05) * 1.3;
                // (un empujón al poner una pared, subirse a un suelo…: un paso rápido, no un salto)
                const dd = a.pos.distanceTo(target);
                if (ticks <= 1 && dd < 3 && !p._fall && !p.isShockwaving && !p.isFlying) a.left = Math.max(a.left, dd / 15);
            }
            a.pos.lerp(target, a.left > dt ? dt / a.left : 1);
            a.left = Math.max(0, a.left - dt);
            const move = Math.hypot(a.pos.x - prev.x, a.pos.z - prev.z);

            // Orientación: hacia donde dispara si acaba de disparar; en pleno tiroteo (aimUntil, que
            // Match pone en cada disparo) hacia su blanco aunque se mueva de lado; si no, hacia donde camina
            let desired = a.heading;
            const aimTarget = this.findAimTarget(match, p, now);
            const fighting = typeof p.aimAngle === 'number' && now < (p.aimUntil || 0);
            const eyes = !p.isHuman && typeof p.yaw === 'number';   // (los bots: hacia donde miran de verdad, ai/Gaze.js)
            if (eyes) desired = Math.atan2(Math.cos(p.yaw), Math.sin(p.yaw));
            else if (aimTarget) desired = Math.atan2(toWorldX(aimTarget.x) - a.pos.x, toWorldZ(aimTarget.y) - a.pos.z);
            else if (fighting) desired = Math.atan2(Math.cos(p.aimAngle), Math.sin(p.aimAngle));
            else if (move > 0.002) desired = Math.atan2(a.pos.x - prev.x, a.pos.z - prev.z);
            let diff = desired - a.heading;
            diff = Math.atan2(Math.sin(diff), Math.cos(diff));
            a.heading += diff * Math.min(1, dt * (eyes || aimTarget || now - (p.lastShotTime || 0) < 600 ? 24 : 10));   // al disparar se gira en seguida

            a.group.position.copy(a.pos);
            a.group.rotation.y = a.heading;
            a.box.position.set(a.pos.x, ground, a.pos.z);
            a.healRing.position.set(a.pos.x, a.pos.y + 0.05, a.pos.z);

            // Animación: caminar / planear / derribado
            const speed = move / Math.max(dt, 1e-4);
            if (a.still) continue;   // (este fotograma conserva la postura: FrameBudget.js)
            const adt = plan.take(a);
            a.anShot = p.lastShotTime;
            a.body.rotation.y = 0;
            if (p.isKnocked) {
                a.body.rotation.x = a.sk ? 0 : 1.2;   // (al personaje con esqueleto lo tumba Downed3D)
                a.body.position.y = a.sk ? 0 : -0.1;
                a.body.position.z = a.sk ? 0 : -0.9;   // tumbado y centrado en su sitio: es donde reciben los tiros
                a.walk += adt * 3;
                a.legL.rotation.x = Math.sin(a.walk) * 0.3;
                a.legR.rotation.x = -Math.sin(a.walk) * 0.3;
            } else {
                a.body.rotation.x = 0;
                a.body.position.y = 0;
                a.body.position.z = 0;
                if (p.isFlying) a.body.rotation.z = 0;     // (la caída entera la anima Air3D.js)
                else if (p.isShockwaving) {
                    // En el aire por la onda de choque: brazos arriba, piernas recogidas y algo inclinado
                    a.armL.rotation.z = 2.2; a.armR.rotation.z = -2.2;
                    a.armL.rotation.x = a.armR.rotation.x = 0;
                    a.legL.rotation.x = -0.6; a.legR.rotation.x = 0.4;
                    a.body.rotation.x = 0.25;
                    poseWeapon(a, { item: a.heldKind, hide: true }, now);
                } else {
                    a.armL.rotation.z = a.armR.rotation.z = 0;
                    a.walk += adt * Math.min(14, speed * 2.2);
                    const swing = speed > 0.3 ? Math.sin(a.walk) * 0.7 : 0;
                    a.legL.rotation.x = swing;
                    a.legR.rotation.x = -swing;
                    // Picando: golpes seguidos (cada bot con su propio ritmo)
                    const item = a.heldKind;
                    const farming = item === 'PICKAXE' && (p.isFarming || p.buildAction === 'Rompiendo pared');
                    const period = SWING_MS * 1.25;
                    const own = this.posedByView(p);   // tu muñeco lo anima PlayView
                    let pitch = 0;
                    if (aimTarget) {
                        const dist = Math.hypot(aimTarget.x - p.x, aimTarget.y - p.y) * S;
                        pitch = Math.atan2(groundAt(aimTarget.x, aimTarget.y) - ground, Math.max(1, dist));
                    }
                    // (mirando a un tejado: levanta la cabeza; ai/Look.js)
                    const lk = eyes && p._lookAt;
                    if (lk && lk.z != null && now < lk.until) a.lookP = Math.atan2(lk.z - (p.z ?? 0) - 1.6, Math.max(1, Math.hypot(lk.x - p.x, lk.y - p.y) * S));
                    else a.lookP = pitch;
                    if (!own) poseUpper(a, {
                        item, swing, dt: adt, pitch,
                        aim: aimTarget || p.ads || (now - (p.lastShotTime || 0) < 900) ? 1 : 0,
                        ads: !!p.ads, shotAt: p.lastShotTime,
                        swingT: farming ? ((now + (a.phase || 0)) % period) / SWING_MS : null,
                        healing: !!p.isHealing,
                    }, now);
                    // Posturas de los bots (MatchPlayer / ai/Brain.js): trepar, deslizarse, agachado, sprint
                    if (p._mantle) {
                        a.armL.rotation.x = a.armR.rotation.x = -2.7;           // manos arriba, al borde
                        a.legL.rotation.x = -0.9; a.legR.rotation.x = 0.2;
                    } else if (p._slide) {
                        a.body.position.y = -0.55; a.body.rotation.x = -0.5;    // tumbado hacia atrás
                        a.legL.rotation.x = a.legR.rotation.x = -1.25;          // piernas por delante
                    } else if (p.crouch) {
                        a.body.position.y = -0.45;
                        a.legL.rotation.x = -0.95 + swing * 0.35; a.legR.rotation.x = 0.55 - swing * 0.35;
                    } else if (p.sprint && speed > 0.3) {
                        a.body.rotation.x = 0.18;                               // inclinado hacia delante
                        a.legL.rotation.x = swing * 1.35; a.legR.rotation.x = -swing * 1.35;
                    }
                    if (!own) poseWeapon(a, {
                        item, pitch, dt: adt, shotAt: p.lastShotTime, hide: !!p._mantle,
                        sprint: !!(p.sprint || p.sprinting) && speed > 0.3,
                        reload: reloadProgress(a, p, item, now),
                    }, now);
                }
            }

            drawLabel(a.label, p, p.id === this.followId, !!(match.stormSurge && match.stormSurge.status && match.stormSurge.status !== 'INACTIVE'));
        }
    }

    // Invisible (Cloak.js): los espectadores lo ven transparente; jugando, solo él y su equipo (PlayView.veilOf)
    veilOf(p, now) { return p.cloakAt && Cloak.left(p, now) > 0 ? 1 : 0; }
    veil(a, v) {
        if (v !== (a.veiled || 0)) {
            if (a.placed && !a.dying) this.spawnPuff(a.pos);   // (al desvanecerse y al volver se ve una nubecilla)
            if (!v || v === 2) unghost(a.group);
            a.veiled = v;
        }
        if (v === 1) ghost(a.group);   // (en cada fotograma: puede cambiar de arma o de skin)
        return v;
    }

    updateHeldItem(a, p, now) {
        const kind = heldItemOf(p, now);
        const key = kind ? kind + '|' + (rarityOf(p, kind) || '') : '';
        if (key === a.heldKey) return;
        a.heldKey = key;
        a.heldKind = kind;
        for (const [k, g] of Object.entries(a.held)) g.visible = k === kind;
        const g = kind && a.held[kind];
        if (g && g.userData.strip) {
            const col = RARITY_COLORS[rarityOf(p, kind)] || '#9ca3af';
            g.userData.strip.material = itemMat(col, { emissive: col, emissiveIntensity: 0.35 });
        }
    }

    // ---------- Personajes con esqueleto (Skins3D.js) ----------
    // Skin de cada jugador: la tuya, la que elijas; los bots, una al azar de las visibles de skins.json,
    // la misma toda la partida. Los maniquíes del juego van del color de su equipo.
    // (p.skinId / p.pickId: lo que ha elegido un humano de otro navegador, si llega con sus datos)
    skinFor(p) {
        if (p.isHuman && p.skinId) return skinLoaded(p.skinId) ? p.skinId : 'm';
        const seed = this.skinSeed();
        if (!p.isHuman && this._skinOf.has(p.id)) return this._skinOf.get(p.id);   // (aunque a mitad de partida se carguen más)
        const id = pickActive(ACTIVE.skins[p.isHuman ? 'me' : 'bots'].filter(skinLoaded), p.id, seed) || 'm';
        if (!p.isHuman) this._skinOf.set(p.id, id);
        return id;
    }
    skinSeed() {
        if (this._seedFor !== this.match) { this._seedFor = this.match; this._seed = (Math.random() * 2 ** 31) | 0; this._skinOf = new Map(); }
        return this._seed;
    }

    // Va después de updateActors (y de lo que PlayView hace con tu muñeco): el muñeco de cajas, ya
    // invisible, sigue diciendo hacia dónde se inclina el cuerpo y dónde van las manos con el arma
    updateSkins(dt, now) {
        if (!skinsLoaded()) return;
        let created = 0;
        const match = this.match;
        const cam = this.camera.position, v = this._skV || (this._skV = new THREE.Vector3()), m = this._skM || (this._skM = new THREE.Matrix4());
        for (const a of this.actors.values()) {
            const p = a.p;
            if (p.isHuman && a.skVer !== skinsVersion) {   // ha cambiado de skin o de pico
                if (a.sk) { a.body.remove(a.sk.root); a.sk = null; }
                a.skVer = skinsVersion; a.pickDone = false; a.gripC = null;
            }
            if (!a.sk) {
                if (created >= 8) continue;
                const id = this.skinFor(p);
                a.sk = makeSkinned(id, castOf(id, p.id) ? a.color : null, p.id);
                if (!a.sk) continue;
                created++;
                a.body.add(a.sk.root);
                a.proxyMats.forEach(mt => { mt.visible = false; });
                a.skLast = a.group.position.clone(); a.skAcc = 0; a.skSpeed = 0;
            }
            if (a.dying) { a.skLast.copy(a.group.position); continue; }
            if (!a.pickDone) this.applyPick(a, p);
            if (!a.group.visible) { a.skLast.copy(a.group.position); continue; }
            // (con mucha gente o de lejos, no a todos en cada fotograma: AnimPlan)
            const d = cam.distanceTo(a.group.position);
            a.skAcc += dt;
            if (a.still) continue;
            const sdt = a.skAcc; a.skAcc = 0;
            v.copy(a.group.position).sub(a.skLast); v.y = 0;
            a.skLast.copy(a.group.position);
            const sp = Math.min(20, v.length() / Math.max(sdt, 1e-3));
            a.skSpeed += (sp - a.skSpeed) * Math.min(1, sdt * 14);
            const st = this.skinState(a, p, a.skSpeed, now);
            restore(a);
            v.multiplyScalar(1 / Math.max(sdt, 1e-3)).clampLength(0, 20);
            stepMotion(a, p, st, v, Math.max(sdt, 1e-3), now);
            a.skLoco = st.loco;
            a.skFrame = (a.skFrame || 0) + 1;   // (fotograma de animación nuevo: el tronco aún sin inclinar)
            animateSkinned(a.sk, st, sdt);
            // El cuerpo solo inclina al personaje derribado o en caída libre: lo demás ya lo hace la animación
            if (st.air) poseAir(a, p, this.gliderFor(a, p), sdt, now, a.group.position.y - groundAt(p.x, p.y), d > 110);
            else if (st.tilt) a.sk.root.position.set(0, 0, 0), a.sk.root.quaternion.identity();
            else { a.body.updateMatrix(); m.copy(a.body.matrix).invert(); m.decompose(a.sk.root.position, a.sk.root.quaternion, v.set(1, 1, 1)); if (p.carrying == null) poseMotion(a, p, st, sdt, now); }
            a.group.updateMatrixWorld(true);   // (todo el muñeco: el brazo y el objeto acaban de moverse; si no, el arma va un fotograma por detrás de la mano)
            if (!st.air && !st.tilt) stridePose(a, st, sdt, d > 60);   // (la zancada, a la medida de lo que corre)
            if (d < 40 && !st.air && !st.tilt && p.carrying == null) plantFeet(a, st, sdt, now, (x, z) => groundUnder(match, (x + HALF) / S, (z + HALF) / S, a.group.position.y));
            if (!st.air) groundGlider(a, sdt);
            a.label.sprite.position.y = 3.3 + 1.9 * (a.air ? a.air.open : 0);   // (el nombre, por encima del ala)
            // Manos al arma (o al objeto) que coloca el muñeco de cajas
            a.skHands = !st.noHands;
            // Trepando, derribado o planeando no se lleva nada en la mano (no puede quedar flotando)
            const held = a.heldKind && a.held[a.heldKind];
            if (!a.skHands && held && held.visible && !isGun(a.heldKind)) { held.visible = false; a.skHid = held; }
            else if (a.skHands && a.skHid) { if (a.skHid === held) held.visible = true; a.skHid = null; }
            if (a.skHands && d < 160) {
                const kind = a.heldKind, item = kind && a.held[kind];
                if (item && item.visible) this.gripItem(a, kind, item);
            }
        }
        poseDowned(this.actors, dt, now);
    }

    // Manos al objeto y objeto a la mano: los brazos del personaje no miden lo mismo que los del muñeco
    // de cajas, así que primero se estiran hacia donde el muñeco pone el objeto (IK) y luego el objeto
    // se mueve hasta donde ha quedado la mano de verdad (sin cambiar hacia dónde apunta)
    gripItem(a, kind, item) {
        const sk = a.sk, V = THREE.Vector3;
        const end = (arm) => arm.localToWorld(new V(0, -0.86, 0));
        const palm = (side) => {     // un poco más allá de la muñeca, en la palma
            const h = sk.bones['hand_' + side].getWorldPosition(new V()), l = sk.bones['lowerarm_' + side].getWorldPosition(new V());
            return h.add(h.clone().sub(l).normalize().multiplyScalar(0.07));
        };
        const reachPalm = (side, t) => {     // la palma (no la muñeca) al punto t
            const h = sk.bones['hand_' + side].getWorldPosition(new V()), l = sk.bones['lowerarm_' + side].getWorldPosition(new V());
            // Codo hacia abajo, hacia fuera y algo atrás (si no, sigue el de la animación y puede doblarse al revés)
            const pole = new V(side === 'r' ? -0.6 : 0.6, -1, -0.35).applyQuaternion(a.body.getWorldQuaternion(new THREE.Quaternion()));
            reachTo(sk, side, t.clone().sub(h.sub(l).normalize().multiplyScalar(0.07)), pole);
        };
        const c = a.gripC;
        if (isGun(kind) && c && c.item === item && item.position.equals(c.pos)) {
            // El arma no se ha vuelto a colocar desde la última vez: solo las manos
            reachPalm('r', c.grip); reachPalm('l', c.support);
            curlFingers(sk, 'r'); curlFingers(sk, 'l');
            return;
        }
        if (isGun(kind)) {
            // El muñeco coloca el arma para sus hombros y sus brazos (más largos): se lleva esa postura a
            // los hombros del personaje y se encoge en proporción a sus brazos
            const body = a.body, L = (o) => body.worldToLocal(o.getWorldPosition(new V()));
            const sR = L(sk.bones.upperarm_r), sL = L(sk.bones.upperarm_l);
            const armLen = sR.distanceTo(L(sk.bones.lowerarm_r)) + L(sk.bones.lowerarm_r).distanceTo(L(sk.bones.hand_r));
            const k = armLen / 0.86, midS = sR.clone().add(sL).multiplyScalar(0.5);
            const midP = a.armL.position.clone().add(a.armR.position).multiplyScalar(0.5);
            const map = (pl) => pl.sub(midP).multiplyScalar(k).add(midS);
            const grip = body.localToWorld(map(body.worldToLocal(end(a.armL))));
            const support = body.localToWorld(map(body.worldToLocal(end(a.armR))));
            map(item.position);
            item.updateMatrixWorld(true);
            // Las dos manos al arma: si una no llega, el arma se acerca a medio camino entre las dos
            const move = (w) => {          // mueve el arma (y sus puntos) w metros en el mundo
                const p0 = item.parent.worldToLocal(grip.clone()), p1 = item.parent.worldToLocal(grip.clone().add(w));
                item.position.add(p1.sub(p0));
                grip.add(w); support.add(w);
            };
            for (let it = 0; it < 4; it++) {
                reachPalm('r', grip); reachPalm('l', support);
                const eR = palm('r').sub(grip), eL = palm('l').sub(support);
                if (eR.lengthSq() + eL.lengthSq() < 0.0004) break;
                move(it < 3 ? eR.add(eL).multiplyScalar(0.5) : eR);   // la última, que el gatillo quede en la mano
            }
            reachPalm('l', support);
            item.updateMatrixWorld(true);
            curlFingers(sk, 'r'); curlFingers(sk, 'l');
            a.gripC = { item, pos: item.position.clone(), grip, support };
        } else if (kind === 'PICKAXE') {
            this.pickPose(a, item, reachPalm);
        } else if (hasHealPose(kind)) {
            const fresh = a.healFrame !== a.skFrame;
            a.healFrame = a.skFrame;
            poseHeal(a, kind, item, Date.now(), fresh);
        } else {
            reachPalm('l', end(a.armR));
            curlFingers(sk, 'l');
            item.position.copy(item.parent.worldToLocal(palm('l')));
            // El frasco de la bruma cuelga siempre derecho, con la pera hacia fuera
            if (kind === 'CLOAK') item.quaternion.copy(item.parent.getWorldQuaternion(new THREE.Quaternion()).invert()).multiply(a.group.getWorldQuaternion(new THREE.Quaternion())).multiply(UPRIGHT);
            item.updateMatrixWorld(true);
        }
    }

    // Pico con el personaje animado: se lleva en la mano derecha y se golpea a dos manos describiendo un
    // arco por encima del hombro (coger impulso, golpe, acompañar y volver). Todo respecto al centro del
    // pecho (entre los hombros), en unidades del muñeco y en los ejes del personaje (root: +Z al frente). La mano se gira para que el mango pase por el
    // puño, con el pulgar hacia la cabeza del pico.
    pickPose(a, item, reachPalm) {
        const sk = a.sk, V = THREE.Vector3, body = a.sk.root;
        a.armR.updateWorldMatrix(true, false);   // (el pico cuelga de este brazo, que se acaba de mover)
        // La animación dura PICK_ANIM_MS aunque el golpe (daño, materiales) vaya cada SWING_MS: cada golpe
        // nuevo la empieza otra vez desde la postura en la que estaba (sin saltos al picar seguido)
        const raw = a.swingT, now = Date.now();
        if (raw != null && (a.pkPrev == null || raw < a.pkPrev - 0.05)) { a.pkStart = now - raw * SWING_MS; a.pkFrom = a.pkLast || null; a.pkW0 = a.pkW || 0; }
        a.pkPrev = raw;
        let t = a.pkStart != null ? (now - a.pkStart) / PICK_ANIM_MS : null;
        if (t != null && t >= 1) { t = null; a.pkStart = null; }
        const P = (gx, gy, gz, hx, hy, hz, lean = 0, twist = 0) => ({ g: new V(gx, gy, gz), h: new V(hx, hy, hz).normalize(), lean, twist });
        const arm = (a.mo && a.mo.sw || 0) * (a.skLoco === 'sprint' ? 0.34 : a.skLoco === 'jog' ? 0.22 : 0.08), lift = Math.abs(arm) * 0.45;   // (el brazo, contra las piernas)
        const carry = a.skLoco === 'sprint' ? P(-0.34, -0.66 + lift * 0.8, 0.05 + arm, 0.12, 0.9, -0.42 + arm * 0.8)      // corriendo: mango hacia atrás
            : P(-0.36, -0.68 + lift, 0.2 + arm, -0.1, 0.42 + arm * 0.6, 0.9);                                       // en la mano, cabeza al frente
        const UP = P(-0.34, 0.04, 0.32, -0.4, 0.88, -0.26, -0.12, 0.26);        // arriba, por encima del hombro derecho
        const HIT = P(-0.08, -0.22, 0.38, 0.14, 0.1, 1, 0.16, -0.1);           // clavado al frente
        const END = P(-0.02, -0.4, 0.32, 0.24, -0.42, 0.86, 0.24, -0.18);       // acompaña hacia abajo y a la izquierda
        const mix = (p, q, u) => ({ g: p.g.clone().lerp(q.g, u), h: p.h.clone().lerp(q.h, u).normalize(), lean: lerp(p.lean || 0, q.lean, u), twist: lerp(p.twist || 0, q.twist, u) });
        // El daño cuenta al pulsar, así que el golpe llega pronto (~165 ms) y lo lento es la vuelta
        let pose = carry;
        if (t != null) pose = t < 0.13 ? mix(a.pkFrom || carry, UP, easeOut(t / 0.13))
            : t < 0.26 ? mix(UP, HIT, ((t - 0.13) / 0.13) ** 2)
            : t < 0.44 ? mix(HIT, END, easeOut((t - 0.26) / 0.18))
            : mix(END, carry, smooth01((t - 0.44) / 0.56));
        const { lean, twist } = pose;
        a.pkLast = pose;
        // Tronco (una vez por fotograma de animación)
        const sp = sk.bones.spine_01;
        if (sp && (lean || twist) && a.leanFrame !== a.skFrame) {
            a.leanFrame = a.skFrame;
            const pq = sp.parent.getWorldQuaternion(new THREE.Quaternion()), bq = body.getWorldQuaternion(new THREE.Quaternion());
            const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(lean, twist, 0, 'YXZ'));
            const qw = bq.clone().multiply(q).multiply(bq.clone().invert());       // giro en ejes del cuerpo
            sp.quaternion.premultiply(pq).premultiply(qw).premultiply(pq.invert());
            sp.updateMatrixWorld(true);
        }
        const L = (o) => body.worldToLocal(o.getWorldPosition(new V()));
        const C = L(sk.bones.upperarm_r).add(L(sk.bones.upperarm_l)).multiplyScalar(0.5);
        const grip = C.add(pose.g);
        const z = pose.h, y = new V().crossVectors(z, new V(1, 0, 0));
        if (y.lengthSq() < 1e-4) y.set(0, 1, 0);
        y.normalize();
        const x = new V().crossVectors(y, z);
        const Mb = new THREE.Matrix4().makeBasis(x, y, z);
        const place = (gl) => {
            Mb.setPosition(gl);
            const M = new THREE.Matrix4().copy(item.parent.matrixWorld).invert().multiply(body.matrixWorld).multiply(Mb);
            M.decompose(item.position, item.quaternion, item.scale);
            item.updateMatrixWorld(true);
        };
        const hw = z.clone().transformDirection(body.matrixWorld);           // mango en el mundo
        // Mano derecha: al agarre, girada con el mango; el pico se ajusta a donde quede la palma
        reachPalm('r', body.localToWorld(grip.clone()));
        alignHand(sk, 'r', hw);
        curlFingers(sk, 'r');
        const gR = body.worldToLocal(fistOf(sk, 'r'));
        place(gR);
        // Mano izquierda: coge el mango por encima de la derecha mientras golpea (fundido al entrar y salir)
        const w = a.pkW = t == null ? 0 : t < 0.12 ? lerp(a.pkW0, 1, smooth01(t / 0.12)) : smooth01((1 - t) / 0.4);
        if (w > 0.01) {
            const hp = body.localToWorld(gR.clone().addScaledVector(z, 0.17));
            const tgt = palmOf(sk, 'l').lerp(hp, w), pole = new V(0.7, -1, -0.2).transformDirection(body.matrixWorld);
            reachPalm('l', tgt);
            if (w > 0.5) {
                curlFingers(sk, 'l'); alignHand(sk, 'l', hw);
                for (let i = 0; i < 5; i++) {      // el puño, no la muñeca, sobre el mango
                    const e = tgt.clone().sub(fistOf(sk, 'l'));
                    if (e.lengthSq() < 1e-4) break;
                    reachTo(sk, 'l', sk.bones.hand_l.getWorldPosition(new V()).addScaledVector(e, 0.8), pole);
                    alignHand(sk, 'l', hw);
                }
            }
        }
    }

    // Pico: los bots, siempre el de su skin (con una skin subida, uno del reparto por su id); los humanos, el
    // que hayan elegido ('default' = el de su skin)
    applyPick(a, p) {
        if (!picksLoaded || !a.sk) return;
        const own = 'pico:' + gearOf(a.sk.skinId, p.id), ids = loadedPickIds();
        let id = own;
        if (p.isHuman) id = p.pickId || pickActive(ACTIVE.picks.me.filter(k => k === 'default' || ids.includes(k)), p.id * 7 + 3, this.skinSeed());
        const model = (id && id !== 'default' && ids.includes(id) && pickModel(id)) || pickModel(own);
        const g = a.held.PICKAXE;
        g.clear();
        g.add(model.clone(true));
        a.pickDone = true;
    }

    // Ala delta o paraguas: como el pico, los bots el de su skin y los humanos el que elijan
    gliderFor(a, p) {
        const own = 'ala:' + gearOf(a.sk.skinId, p.id);
        const id = p.isHuman ? p.gliderId || pickActive(ACTIVE.gliders.me, p.id * 11 + 5, this.skinSeed()) : own;
        return gliderIds.includes(id) ? id : own;
    }

    // Qué animación toca: st = { loco, upper, speed, tilt, noHands }
    skinState(a, p, speed, now) {
        if (p.isKnocked) return { loco: 'idle', tilt: true, noHands: true };   // (la postura la pone Downed3D)
        if (p.carrying != null) return lifting(this.actors, p) ? { loco: 'crouchIdle', noHands: true }
            : speed < 0.4 ? { loco: 'idle', noHands: true } : { ...gait(speed < 2 ? 'walk' : 'jog', speed), noHands: true };
        if (p.isFlying) { a.skAirAt = a.skFlewAt = now; return { loco: 'idle', noHands: true, air: true }; }
        if (p._mantle) return { loco: 'climb', noHands: true };
        if (p._slide || p.sliding) return { loco: 'slide' };
        const kind = a.heldKind;
        const upper = isGun(kind) ? 'gun' : kind === 'BUILD' ? 'build' : null;
        const air = !!(p.airborne || p.isShockwaving);
        if (air) { a.skAirAt = now; return { loco: 'air', upper }; }
        if (a.skFlewAt && now - a.skFlewAt < 280) return { loco: 'crouchWalk', upper, speed: 1.4 };   // aterriza en marcha: encoge las piernas
        if (p.crouch || p.crouched) return speed > 0.4 ? { ...gait('crouchWalk', speed), upper } : { loco: 'crouchIdle', upper };
        if (speed < 0.4) return { loco: 'idle', upper };
        if (speed < (a.skLoco === 'walk' ? 2.2 : 1.8)) return { ...gait('walk', speed), upper };
        if (p.sprint || p.sprinting || speed > (a.skLoco === 'sprint' ? 6.2 : 6.7)) return { ...gait('sprint', speed), upper };
        return { ...gait('jog', speed), upper };
    }

    ownActor() { return null; }

    // ¿Lo dibuja otro con luz propia / lo anima la vista? (PlayView: tu jugador)
    posedByView() { return false; }

    // Fogonazo en la punta del cañón de quien acaba de disparar (el tuyo lo pone PlayView, con luz)
    updateFlashes(now) {
        const v = this._flashV || (this._flashV = new THREE.Vector3()), d = this._flashD || (this._flashD = new THREE.Vector3());
        for (const a of this.actors.values()) {
            const t = a.p.lastShotTime;
            if (t === a.shotSeen) continue;
            a.shotSeen = t;
            if (!t || now - t > 250 || !a.group.visible || !isGun(a.heldKind) || this.posedByView(a.p)) continue;
            drawnMuzzle(a, a.heldKind, v);
            this.shots.muzzle(v, a.held[a.heldKind].getWorldDirection(d), !!GUNS[a.heldKind].kick.flash, a.group);
        }
    }

    // Punta del cañón del tirador de una bala (se calcula al verla por primera vez), o null
    muzzleOfBullet(b, now) {
        let m = this.muzzles.get(b);
        if (m !== undefined) return m;
        let shooter = null, bd = 0.35;
        for (const a of this.actors.values()) {
            if (!a.group.visible || !isGun(a.heldKind) || now - (a.p.lastShotTime || 0) > 400) continue;
            const d = Math.hypot(b.x - a.p.x, b.y - a.p.y);
            if (d < bd) { bd = d; shooter = a; }
        }
        m = shooter ? drawnMuzzle(shooter, shooter.heldKind, new THREE.Vector3()) : null;
        this.muzzles.set(b, m);
        return m;
    }

    // Si el jugador ha disparado hace <400ms, busca a quién (la bala que sale de su posición)
    findAimTarget(match, p, now) {
        if (!p.lastShotTime || now - p.lastShotTime > 400) return null;
        let best = null, bestD = 0.5;   // (4 m: la bala sale de él, no la de otro que esté cerca)
        for (const b of match.bullets) {
            const d = Math.hypot(b.x - p.x, b.y - p.y);
            if (d < bestD) { bestD = d; best = { x: b.targetX, y: b.targetY }; }
        }
        return best;
    }

    // skip: jugador cuyas balas dibuja otro (PlayView: las tuyas)
    updateTracers(match, skip = null) {
        this.shots.bullets(match, Date.now(), skip, (b, now) => this.muzzleOfBullet(b, now), (x, y) => {
            let best = null, bd = 0.4;
            for (const a of this.actors.values()) { const d = Math.hypot(a.p.x - x, a.p.y - y); if (d < bd && a.p.alive) { bd = d; best = a; } }
            return best;
        });
    }

    spawnBurst(pos, color) {
        const mesh = new THREE.Mesh(new THREE.RingGeometry(0.5, 1, 32), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 1, side: THREE.DoubleSide, depthWrite: false }));
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set(pos.x, pos.y + 0.3, pos.z);
        const beam = new THREE.Mesh(new THREE.SphereGeometry(2.2, 16, 12), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.5, depthWrite: false }));
        beam.position.set(pos.x, pos.y + 1, pos.z);
        this.scene.add(mesh, beam);
        this.effects.push({ mesh, beam, t: 0, grow: true });
    }

    spawnPuff(pos) {
        const mat = () => new THREE.MeshBasicMaterial({ color: '#c4b5fd', transparent: true, opacity: 0.4, depthWrite: false });
        const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 8), mat()), beam = new THREE.Mesh(new THREE.SphereGeometry(0.6, 12, 8), mat());
        mesh.position.set(pos.x, pos.y + 0.5, pos.z); beam.position.set(pos.x, pos.y + 1.2, pos.z);
        this.scene.add(mesh, beam);
        this.effects.push({ mesh, beam, t: 0, grow: true });
    }

    // Anillo que se abre hasta "radius" m (lo que alcanza la cura) y una nube de gotas encima
    spawnSplash(pos, radius) {
        const mesh = new THREE.Mesh(new THREE.RingGeometry(0.85, 1, 48), new THREE.MeshBasicMaterial({ color: '#22d3ee', transparent: true, opacity: 1, side: THREE.DoubleSide, depthWrite: false }));
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set(pos.x, pos.y + 0.15, pos.z);
        const beam = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), new THREE.MeshBasicMaterial({ color: '#67e8f9', transparent: true, opacity: 0.4, depthWrite: false }));
        beam.position.set(pos.x, pos.y + 0.8, pos.z);
        this.scene.add(mesh, beam);
        this.effects.push({ mesh, beam, t: 0, radius });
    }

    // El farol volador se lleva al eliminado (false: está muy lejos o ya hay varios a la vez)
    startDeath(a, match) {
        const p = a.p, by = p.deathBy && match.participants.find(q => q.id === p.deathBy.id), at = a.group.position;
        if (p.deathBy && Date.now() - p.deathBy.at > 3000) return false;   // (cayó con la vista cerrada)
        const mx = (at.x + HALF) / S, my = (at.z + HALF) / S, ground = groundUnder(match, mx, my, at.y);
        const up = castWorld(match, [mx * S, at.y + 1.2, my * S], [0, 1, 0], 0.1, 8);
        return this.deaths.start(a, { own: this.ownActor() === a, ground, ceil: up.kind ? up.t + 1.2 : Infinity, seed: (Number(p.id) || 1) % 997, from: by && by !== p ? { x: toWorldX(by.x), z: toWorldZ(by.y) } : null }, this.camera);
    }

    deathCue() { }          // sonidos del farol (PlayView)

    spawnDeathEffect(pos) {
        const mesh = new THREE.Mesh(new THREE.RingGeometry(0.5, 1, 32), new THREE.MeshBasicMaterial({ color: '#ef4444', transparent: true, opacity: 1, side: THREE.DoubleSide, depthWrite: false }));
        mesh.rotation.x = -Math.PI / 2;
        mesh.position.set(pos.x, pos.y + 0.2, pos.z);
        const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 30, 8, 1, true), new THREE.MeshBasicMaterial({ color: '#f87171', transparent: true, opacity: 0.7, depthWrite: false }));
        beam.position.set(pos.x, pos.y + 15, pos.z);
        this.scene.add(mesh, beam);
        this.effects.push({ mesh, beam, t: 0 });
    }

    updateEffects(dt) {
        this.effects = this.effects.filter(e => {
            e.t += dt;
            const k = e.t / 1.5;
            e.mesh.scale.setScalar(1 + k * 6);
            e.mesh.material.opacity = Math.max(0, 1 - k);
            e.beam.material.opacity = Math.max(0, 0.7 * (1 - k));
            if (e.grow) e.beam.scale.setScalar(1 + k * 2.5);
            if (e.radius) {   // salpicón: llega a su radio enseguida y se apaga
                const open = Math.min(1, k * 4);
                e.mesh.scale.setScalar(e.radius * open);
                e.beam.scale.set(e.radius * 0.6 * open, 1.2 * open, e.radius * 0.6 * open);
                e.beam.material.opacity = Math.max(0, 0.4 * (1 - k * 2));
            }
            if (k >= 1) {
                this.scene.remove(e.mesh, e.beam);
                e.mesh.geometry.dispose(); e.beam.geometry.dispose();
                return false;
            }
            return true;
        });
    }

    updateHud(match) {
        const alive = match.participants.filter(p => p.alive);
        const phase = match.phaseIndex === -1 ? 'Finalizada' : `Fase ${Math.max(0, match.phaseIndex)}`;
        this.hudInfo.textContent = `👥 ${alive.length} vivos · 🌀 ${phase}`;

        const key = alive.map(p => p.id).join(',');
        if (key !== this.playerListKey) {
            this.playerListKey = key;
            const sel = this.followId;
            this.playerSelect.innerHTML = '<option value="">— Elegir jugador —</option>' +
                alive.map(p => `<option value="${p.id}">${String(p.nombre).replace(/</g, '&lt;')} (${p.kills} K)</option>`).join('');
            if (sel != null) this.playerSelect.value = String(sel);
        }

        const f = this.followId != null && match.participants.find(p => String(p.id) === String(this.followId));
        this.hudFollow.style.display = f && this.cameraMode !== 'free' ? 'block' : 'none';
        if (f) {
            const now = Date.now();
            const doing = f.buildAction && now - (f.buildActionAt || 0) < 1500 ? f.buildAction : (f.brain ? f.brain.thought : f.tactic);
            const m = f.materials || {};
            const mats = World.ready ? ` · 🪵${Math.floor(m.wood || 0)} 🧱${Math.floor(m.stone || 0)} ⚙️${Math.floor(m.metal || 0)}` : '';
            this.hudFollow.textContent = `${f.alive ? '👁️ Espectando' : '💀 Eliminado'}: ${f.nombre} · ${f.kills} kills` + (f.alive && doing ? ` · ${doing}` : '') + (f.alive ? mats : '');
        }
    }

    pickDirectorTarget(match, now) {
        const alive = match.participants.filter(p => p.alive);
        if (!alive.length) return null;
        // Prioridad: quien está en una pelea ahora mismo; si no, el líder de kills
        const fighting = alive.filter(p => p.lastShotTime && now - p.lastShotTime < 3000 && !p.inBus);
        if (fighting.length) return fighting.sort((a, b) => b.lastShotTime - a.lastShotTime)[0];
        return [...alive].sort((a, b) => b.kills - a.kills || (b.hp + b.shield) - (a.hp + a.shield))[0];
    }

    updateCamera(match, dt, now) {
        if (this.cameraMode === 'free') return;

        if (this.cameraMode === 'auto') {
            this.directorTimer -= dt;
            const cur = this.followId != null && match.participants.find(p => String(p.id) === String(this.followId));
            if (this.directorTimer <= 0 || !cur || !cur.alive) {
                const t = this.pickDirectorTarget(match, now);
                this.followId = t ? t.id : null;
                this.directorTimer = 6;
            }
        }

        // Durante el bus (nadie ha saltado aún), la cámara sigue al bus
        const followed = this.followId != null && match.participants.find(p => String(p.id) === String(this.followId));
        let focus, heading = 0, dist = 14, height = 6;
        if (followed && followed.alive && !followed.inBus) {
            const a = this.actors.get(followed.id);
            focus = a.pos.clone().add(new THREE.Vector3(0, 2.2, 0));
            heading = a.heading;
            if (followed.isFlying) { dist = 22; height = 10; }
        } else if (this.bus.visible) {
            focus = this.bus.position.clone();
            heading = this.bus.rotation.y;
            dist = 45; height = 18;
        } else {
            return;
        }

        // Cámara en tercera persona detrás del jugador, suavizada.
        // Si un edificio, roca o colina se interpone, se acerca y se eleva hasta ver al jugador.
        const camAt = (dd, hh) => new THREE.Vector3(focus.x - Math.sin(heading) * dd, focus.y + hh, focus.z - Math.cos(heading) * dd);
        let desired = camAt(dist, height);
        if (World.ready && followed && followed.alive && !followed.inBus && !followed.isFlying) {
            const px = (focus.x + HALF) / S, py = (focus.z + HALF) / S;
            const seen = (v) => {
                const cx = (v.x + HALF) / S, cy = (v.z + HALF) / S;
                return World.hasLineOfSight(cx, cy, px, py, v.y - groundAt(cx, cy), 2.2);
            };
            for (const [f, hh] of [[0.75, height + 3], [0.5, height + 7], [0.3, height + 14]]) {
                if (seen(desired)) break;
                desired = camAt(dist * f, hh);
            }
        }
        const minY = groundAt((desired.x + HALF) / S, (desired.z + HALF) / S) + 2;
        if (desired.y < minY) desired.y = minY;
        const k = 1 - Math.exp(-dt * 3);
        this.camera.position.lerp(desired, k);
        this.controls.target.lerp(focus, 1 - Math.exp(-dt * 8));
    }

    dispose() {
        this.stop();
        window.removeEventListener('keydown', this.onKeyDown);
        window.removeEventListener('keyup', this.onKeyUp);
        window.removeEventListener('blur', this.onBlur);
        this.resizeObserver.disconnect();
        for (const a of this.actors.values()) this.disposeActor(a);
        this.renderer.dispose();
        this.container.innerHTML = '';
    }
}
