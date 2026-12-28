// Personajes con esqueleto y animaciones (Universal Animation Library 1 y 2 de Quaternius, CC0,
// en models/personajes). Cualquier skin .glb humanoide sirve: si sus huesos se llaman como los del
// maniquí (pelvis, spine_01, upperarm_l…) usa las animaciones tal cual; si no (Mixamo, Rigify, VRM…)
// se reconocen los huesos por el nombre y las animaciones se "retargetean" (se recalculan para su
// esqueleto) al cargarla.
//
// El muñeco de cajas de Viewer3D sigue existiendo pero invisible: su cuerpo (body) inclina al
// personaje (derribado, caída libre…) y sus brazos marcan dónde van las manos con el arma (las manos
// del esqueleto se llevan allí con IK de dos huesos).
import * as THREE from 'three';
import { getSkin, activeList, CAST_LIST, castOf, gearOf } from './SkinStore.js';
import { dress } from './Outfit3D.js';
import { loadBodies } from './Bodies3D.js';

const DIR = new URL('../models/personajes/', import.meta.url).href;
export const SKIN_H = 2.7;          // altura del personaje (en unidades del muñeco, antes de CHAR_SCALE)

// Huesos del maniquí que se usan (los dedos van aparte: solo si la skin los tiene con el mismo nombre)
export const MAIN = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head',
    'clavicle_l', 'upperarm_l', 'lowerarm_l', 'hand_l', 'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r',
    'thigh_l', 'calf_l', 'foot_l', 'ball_l', 'thigh_r', 'calf_r', 'foot_r', 'ball_r'];
const CHILD = {   // hueso "siguiente" de cada uno, para alinear direcciones en el retargeting
    pelvis: 'spine_01', spine_01: 'spine_02', spine_02: 'spine_03', spine_03: 'neck_01', neck_01: 'Head',
    clavicle_l: 'upperarm_l', upperarm_l: 'lowerarm_l', lowerarm_l: 'hand_l',
    clavicle_r: 'upperarm_r', upperarm_r: 'lowerarm_r', lowerarm_r: 'hand_r',
    thigh_l: 'calf_l', calf_l: 'foot_l', foot_l: 'ball_l', thigh_r: 'calf_r', calf_r: 'foot_r', foot_r: 'ball_r',
};
const UPPER = new Set(['spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head']);  // (+ brazos y dedos)
const isUpperBone = (n) => {
    if (UPPER.has(n) || /clavicle|arm|hand|index|middle|pinky|ring|thumb|shoulder|finger/i.test(n)) return true;
    const c = canonOf(n);
    return !!c && (c === 'spine' || UPPER.has(c));
};

// Animaciones del juego -> clips de la librería
export const CLIPS = {
    idle: 'Idle_Loop', walk: 'Walk_Loop', jog: 'Jog_Fwd_Loop', sprint: 'Sprint_Loop',
    crouchIdle: 'Crouch_Idle_Loop', crouchWalk: 'Crouch_Fwd_Loop',
    jump: 'Jump_Start', air: 'Jump_Loop', land: 'Jump_Land',
    slide: 'Slide_Loop', climb: 'ClimbUp_1m', skydive: 'Swim_Idle_Loop', glide: 'Idle_Rail_Loop',
    knocked: 'Crouch_Fwd_Loop', knockedIdle: 'Crouch_Idle_Loop',
    gun: 'Pistol_Idle_Loop', build: 'Spell_Simple_Idle_Loop', heal: 'Consume', dance: 'Dance_Loop',
};
const LOOP_ONCE = new Set(['jump', 'land', 'climb', 'heal']);
const FROM = { jump: 0.2 };   // (s) el salto, desde que despega: el impulso ya ha pasado cuando se ve
// Lo que avanza cada carrera (m/s, a tamaño del juego, 1,85 m) y los pasos por segundo que da, a velocidad 1
export const STRIDE = { walk: 0.94, jog: 5.95, sprint: 9.14, crouchWalk: 0.71 };
export const STEPS = { walk: 1.5, jog: 2.14, sprint: 3, crouchWalk: 1 };

// ---------- Reconocer huesos de cualquier esqueleto ----------
function tokens(name) {
    return name.replace(/^mixamorig\d*[:_]?/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/([a-zA-Z])(\d)/g, '$1 $2')
        .toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}
// Falange de cualquier esqueleto -> nombre en el maniquí (LeftHandIndex1, index_01_l_2… -> index_01_l), o null
function fingerOf(name) {
    const t = tokens(name), f = t.map(w => /^(index|middle|ring|pinky|little|thumb)$/.exec(w)).find(Boolean), n = t.find(w => /^\d+$/.test(w));
    const side = t.includes('l') || t.includes('left') ? 'l' : t.includes('r') || t.includes('right') ? 'r' : null;
    if (!f || !side || !(+n >= 1 && +n <= 3) || t.some(w => /^(metacarpal|deform|twist|end|toe|foot)$/.test(w))) return null;
    return `${f[1] === 'little' ? 'pinky' : f[1]}_0${+n}_${side}`;
}
export function canonOf(name) {
    const t = tokens(name), has = (w) => t.includes(w);
    if (t.some(w => ['end', 'nub', 'top', 'twist', 'roll', 'ik', 'pole', 'target', 'ctrl', 'mch', 'helper', 'tip', 'leaf'].includes(w))) return null;
    if (t.some(w => /^(thumb|index|middle|ring|pinky|little|finger|eye|jaw|tongue|breast|hair)/.test(w))) return null;
    const side = has('l') || has('left') ? 'l' : has('r') || has('right') ? 'r' : null;
    if (side) {
        if (has('hand') || has('wrist')) return 'hand_' + side;
        if (has('forearm') || has('lowerarm') || has('elbow') || (has('lower') && has('arm')) || (has('fore') && has('arm'))) return 'lowerarm_' + side;
        if (has('clavicle') || has('shoulder') || has('collar')) return 'clavicle_' + side;
        if (has('upperarm') || has('arm')) return 'upperarm_' + side;
        if (has('thigh') || has('upleg') || has('upperleg') || ((has('up') || has('upper')) && has('leg')) || has('hip')) return 'thigh_' + side;
        if (has('calf') || has('shin') || has('knee') || has('lowerleg') || has('leg')) return 'calf_' + side;
        if (has('foot') || has('ankle')) return 'foot_' + side;
        if (has('toe') || has('toes') || has('ball') || has('toebase')) return 'ball_' + side;
        return null;
    }
    if (has('head')) return 'Head';
    if (has('neck')) return 'neck_01';
    if (has('hips') || has('pelvis') || has('hip')) return 'pelvis';
    if (has('spine') || has('chest') || has('torso') || has('abdomen')) return 'spine';
    return null;
}
// Huesos auxiliares (corrigen el volumen de una articulación, ropa que se mueve…): nunca son el hueso principal
const HELPER = /^(disc|deform|corrective|correctives|volume|sub|subthigh|split|dyn|attach|support|socket|bck|fwd|jiggle|phys)$/;
const isHelper = (name) => { const t = tokens(name); return t.some(w => HELPER.test(w)) || (t.includes('base') && !t.includes('toe')); };
const nameOf = (b) => b.userData.name || b.name;      // (el cargador cambia los nombres repetidos: root -> root_1)
const under = (b, a) => { for (let p = b.parent; p; p = p.parent) if (p === a) return true; return false; };
// { canónico: hueso } de una skin (los de la columna se reparten en spine_01..03 por orden)
export function mapBones(bones) {
    const map = {}, spines = [], cands = {};
    for (const b of bones) if (MAIN.includes(b.name)) map[b.name] = b;
    if (MAIN.every(n => map[n])) return { map, native: true };
    for (const k of Object.keys(map)) delete map[k];
    // Primero, los que se llaman justo así; luego los que lo parecen, y los auxiliares solo si no hay otro.
    // (dentro de cada grupo, en orden de jerarquía: el primero es el más cercano al tronco)
    const rank = (b, c) => nameOf(b).toLowerCase() === c.toLowerCase() ? 0 : isHelper(nameOf(b)) ? 2 : 1;
    for (const b of bones) {
        const c = canonOf(nameOf(b));
        if (!c) continue;
        if (c === 'spine') { if (!isHelper(nameOf(b))) spines.push(b); continue; }
        (cands[c] ||= []).push(b);
    }
    for (const [c, l] of Object.entries(cands)) { l.sort((x, y) => rank(x, c) - rank(y, c)); map[c] = l[0]; }
    // Piernas y brazos: tres huesos que cuelguen uno de otro (muslo > pantorrilla > pie)
    for (const s of ['l', 'r']) for (const [A, B, C] of [['thigh_', 'calf_', 'foot_'], ['upperarm_', 'lowerarm_', 'hand_']]) {
        const [as, bs, cs] = [A, B, C].map(n => cands[n + s] || []);
        out: for (const c of cs) for (const b of bs) if (under(c, b)) for (const a of as) if (under(b, a)) { map[A + s] = a; map[B + s] = b; map[C + s] = c; break out; }
    }
    if (spines.length) {
        map.spine_01 = spines[0];
        map.spine_03 = spines[spines.length - 1];
        if (spines.length >= 3) map.spine_02 = spines[Math.floor(spines.length / 2)];
    }
    return { map, native: false };
}
const REQUIRED = ['pelvis', 'spine_01', 'Head', 'upperarm_l', 'lowerarm_l', 'hand_l', 'upperarm_r', 'lowerarm_r', 'hand_r',
    'thigh_l', 'calf_l', 'foot_l', 'thigh_r', 'calf_r', 'foot_r'];
export const missingBones = (map) => REQUIRED.filter(n => !map[n]);

// ---------- Carga ----------
let loaderP = null;
const gltfLoader = () => loaderP || (loaderP = import('three/addons/loaders/GLTFLoader.js').then(m => new m.GLTFLoader()));
let SkeletonUtils = null;

const lib = { grip: {}, clips: {}, src: null, srcMap: null, skins: new Map(), ready: false, all: false };
// Librería (animaciones y maniquíes)
const baseReady = (async () => {
    try {
        SkeletonUtils = await import('three/addons/utils/SkeletonUtils.js');
        const bodies = loadBodies(CAST_LIST.map(c => c.id));      // (los cuerpos y los trajes del reparto)
        const loader = await gltfLoader();
        const [a, b, f] = await Promise.all(['UAL1.glb', 'UAL2.glb', 'Maniqui_F.glb'].map(n => loader.loadAsync(DIR + n)));
        const all = [...a.animations, ...b.animations];
        for (const [k, name] of Object.entries(CLIPS)) {
            const c = all.find(x => x.name === name);
            if (c) lib.clips[k] = c; else console.warn('Skins: falta la animación', name);
        }
        // Dedos cerrados (agarrando un mango): los del primer fotograma de talar un árbol
        const chop = all.find(x => x.name === 'TreeChopping_Loop');
        if (chop) for (const t of chop.tracks) {
            const [bone, prop] = t.name.split('.');
            if (prop === 'quaternion' && /^(index|middle|ring|pinky|thumb)_0[123]_[lr]$/.test(bone)) lib.grip[bone] = new THREE.Quaternion().fromArray(t.values, 0);
        }
        // (la izquierda, tan cerrada como la derecha: en ese fotograma va medio abierta. Los ejes de los huesos son simétricos)
        for (const k of Object.keys(lib.grip)) if (k.endsWith('_l') && lib.grip[k.slice(0, -1) + 'r']) lib.grip[k] = lib.grip[k.slice(0, -1) + 'r'].clone();
        await bodies;
        lib.src = prepare(a.scene);                 // maniquí (y esqueleto de referencia)
        lib.skins.set('m', { ...lib.src, clips: lib.clips, tintable: true });
        lib.skins.set('f', { ...prepare(f.scene), clips: lib.clips, tintable: true });
        lib.ready = true;
    } catch (e) { console.error('Skins: no se pudieron cargar las animaciones', e); }
    return lib.ready;
})();
// …y además las skins subidas que se van a usar (la tuya y, con «todas», las de los bots).
// (Antes de esto no se crea ningún personaje: si no, tú salías con el maniquí)
export const skinsReady = (async () => {
    await baseReady;
    if (lib.ready) {
        const load = (ids) => Promise.all(ids.filter(id => !skinLoaded(id)).map(id => loadStoredSkin(id).catch(e => console.warn('Skin no válida', id, e))));
        await load(await activeList('skins', 'me'));
        // Las de los bots, a la vez y sin esperar más de 8 s: con una conexión lenta, las que falten salen en la siguiente partida
        await Promise.race([load(await activeList('skins', 'bots')), new Promise(r => setTimeout(r, 8000))]);
    }
    lib.all = true;
    return lib.ready;
})();
export const skinsLoaded = () => lib.ready && lib.all;
export const skinLoaded = (id) => lib.skins.has(id) || !!castOf(id);
export const loadedSkinIds = () => [...lib.skins.keys(), ...CAST_LIST.map(c => c.id)];

// ---------- Piezas con su propio esqueleto (cascos, gafas, pelo) ----------
const topBone = (b) => { let t = b; for (let p = b.parent; p; p = p.parent) if (p.isBone) t = p; return t; };
// Huesos del esqueleto principal: el que tiene el cuerpo (el modelo puede traer uno más por cada accesorio)
function mainBones(bones) {
    const groups = new Map();
    for (const b of bones) { const t = topBone(b); if (!groups.has(t)) groups.set(t, []); groups.get(t).push(b); }
    if (groups.size < 2) return bones;
    const l = [...groups.values()].map(g => ({ g, miss: missingBones(mapBones(g).map).length })).sort((x, y) => x.miss - y.miss || y.g.length - x.g.length);
    return l[0].miss ? bones : l[0].g;       // (si el cuerpo está repartido, todos juntos)
}
// Une al cuerpo lo que va suelto. Cada hueso del accesorio sigue al del cuerpo que se llama igual; lo que no
// tiene pareja (un casco con un solo hueso, una malla sin huesos) va con el hueso que tenga más cerca. Muchos
// cascos se modelan con el origen en la cabeza y salen en el suelo: esos se suben antes hasta ella.
function joinParts(scene, bones, map) {
    const main = new Set(bones), byName = new Map(), box = new THREE.Box3(), v = new THREE.Vector3();
    for (const b of bones) if (!byName.has(nameOf(b).toLowerCase())) byName.set(nameOf(b).toLowerCase(), b);
    const twin = (b) => { const n = nameOf(b).toLowerCase(), m = byName.get(n) || byName.get(n.replace(/[._]\d+$/, '')); return m && /^(root|armature|attach|reference)$/.test(nameOf(m).toLowerCase()) ? null : m; };
    const head = map.Head.getWorldPosition(new THREE.Vector3()), feet = map.foot_l.getWorldPosition(new THREE.Vector3()).add(map.foot_r.getWorldPosition(new THREE.Vector3())).multiplyScalar(0.5);
    const tall = head.y - feet.y;
    const isMain = (o) => o.isSkinnedMesh ? o.skeleton.bones.some(b => main.has(b)) : (() => { for (let p = o.parent; p; p = p.parent) if (main.has(p)) return true; return false; })();
    const loose = [];
    scene.traverse(o => { if (o.isMesh && !isMain(o)) loose.push(o); });
    // Lo que se mueve entero -> sus mallas (con varios materiales hay varias por pieza). Se apunta antes de
    // mover nada: una vez colgada del cuerpo, el hueso más alto de la pieza ya sería el del cuerpo.
    const units = new Map();
    for (const o of loose) {
        const unit = o.isSkinnedMesh && o.skeleton.bones.length ? topBone(o.skeleton.bones[0]) : o;
        if (!units.has(unit)) units.set(unit, []);
        units.get(unit).push(o);
    }
    for (const [unit, group] of units) {
        const own = group.flatMap(q => q.isSkinnedMesh ? q.skeleton.bones : []);
        if (own.some(twin)) {
            // (de fuera adentro no: primero se apuntan las parejas y luego se cuelga cada hueso de la suya)
            const all = new Set(group.flatMap(q => q.skeleton.bones));
            const pairs = [...all].map(b => { let m = null; for (let p = b; p && !m; p = p.parent) if (p.isBone) m = twin(p); return [b, m, !!twin(b)]; });
            for (const [b, m, same] of pairs) if (same || !m) (m || map.Head).attach(b);
            continue;
        }
        box.makeEmpty();
        for (const q of group) box.union(new THREE.Box3().setFromObject(q, true));
        if (box.isEmpty()) continue;
        const c = box.getCenter(new THREE.Vector3()), origin = unit.getWorldPosition(new THREE.Vector3());
        // En el suelo y pequeño, alrededor de su origen: es una pieza de la cabeza
        if (c.y - feet.y < tall * 0.3 && box.getSize(v).y < tall * 0.45 && Math.hypot(origin.x - feet.x, origin.z - feet.z) < tall * 0.25 && Math.abs(c.y - origin.y) < tall * 0.25) {
            const p = unit.parent, to = origin.add(head).sub(unit.getWorldPosition(new THREE.Vector3()));
            unit.position.copy(p.worldToLocal(to)); unit.updateMatrixWorld(true);
            map.Head.attach(unit);
            continue;
        }
        let best = map.Head, bd = Infinity;
        for (const n of ['Head', 'neck_01', 'spine_03', 'spine_01', 'pelvis', 'hand_l', 'hand_r', 'foot_l', 'foot_r', 'calf_l', 'calf_r', 'thigh_l', 'thigh_r', 'upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r']) {
            if (!map[n]) continue;
            const d = c.y >= head.y ? (n === 'Head' ? 0 : 1) : map[n].getWorldPosition(v).distanceTo(c);
            if (d < bd) { bd = d; best = map[n]; }
        }
        best.attach(unit);
    }
    scene.updateMatrixWorld(true);
}

const REF = { head: 0 };   // altura del hueso de la cabeza del maniquí (unidades del muñeco)
// Normaliza una escena con esqueleto: de pie, mirando a +Z (la izquierda en +X), pies en 0, altura SKIN_H
function prepare(scene) {
    const holder = new THREE.Group();
    holder.add(scene);
    let skinned = null;
    scene.traverse(o => { if (o.isSkinnedMesh && !skinned) skinned = o; });
    if (!skinned) throw new Error('El modelo no tiene esqueleto (SkinnedMesh)');
    const bones = [];
    scene.traverse(o => { if (o.isBone) bones.push(o); });
    const body = mainBones(bones);
    let { map, native } = mapBones(body);
    const miss = missingBones(map);
    if (miss.length) throw new Error('Faltan huesos: ' + miss.join(', '));
    // (los mismos nombres que el maniquí no bastan: con otros ejes, sus animaciones doblarían los huesos al revés)
    if (native && lib.src) native = MAIN.every(n => map[n].quaternion.angleTo(lib.src.map[n].quaternion) < 0.35);
    holder.updateMatrixWorld(true);
    joinParts(scene, body, map);
    // Orientación: la izquierda (thigh_l) hacia +X
    const wl = map.thigh_l.getWorldPosition(new THREE.Vector3()), wr = map.thigh_r.getWorldPosition(new THREE.Vector3());
    const side = wl.sub(wr); side.y = 0;
    scene.rotation.y = -Math.atan2(-side.z, side.x);    // gira para que side apunte a +X
    holder.updateMatrixWorld(true);
    // Altura y pies en el suelo (con la pose de reposo)
    const box = new THREE.Box3();
    scene.traverse(o => { if (o.isSkinnedMesh) { o.computeBoundingBox?.(); box.union(new THREE.Box3().setFromObject(o, true)); } });
    // Todas las skins con la cabeza a la misma altura (las hitboxes son iguales para todas): se escala por
    // la altura del hueso de la cabeza, no por la del modelo (un sombrero o un peinado alto no la encogen).
    // El maniquí, que es la referencia, se escala para medir SKIN_H.
    const headY = map.Head.getWorldPosition(new THREE.Vector3()).y - box.min.y;
    const h = Math.max(0.01, box.max.y - box.min.y);
    const k = REF.head ? REF.head / Math.max(0.01, headY) : SKIN_H / h;
    if (!REF.head) REF.head = headY * k;
    scene.scale.multiplyScalar(k);
    holder.updateMatrixWorld(true);
    const box2 = new THREE.Box3();
    scene.traverse(o => { if (o.isSkinnedMesh) box2.union(new THREE.Box3().setFromObject(o, true)); });
    const c = box2.getCenter(new THREE.Vector3());
    scene.position.x -= c.x; scene.position.z -= c.z; scene.position.y -= box2.min.y;
    holder.updateMatrixWorld(true);
    scene.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    return { holder, map, native, names: Object.fromEntries(Object.entries(map).map(([k2, b]) => [k2, b.name])) };
}

// ---------- Retargeting (se hace una vez al cargar la skin) ----------
const FPS = 30;
// Primer hueso de los dedos de una mano: { index, middle, pinky } (para saber cómo está puesta la palma)
function knuckles(root, side) {
    const out = {};
    root.traverse(o => {
        if (!o.isBone) return;
        const t = tokens(o.name);
        if (t.includes('metacarpal') || !(t.includes('01') || t.includes('1')) || !(t.includes(side) || t.includes(side === 'l' ? 'left' : 'right'))) return;
        for (const [k, re] of [['index', /^index/], ['middle', /^middle/], ['pinky', /^(pinky|little)/]]) if (!out[k] && t.some(w => re.test(w))) out[k] = o;
    });
    return out;
}
// Orientación de la mano en el mundo: hacia los dedos y a lo ancho de la palma (null si no hay dedos)
function palmBasis(root, hand, side) {
    const k = knuckles(root, side);
    if (!hand || !k.index || !k.middle || !k.pinky) return null;
    const p = (o) => o.getWorldPosition(new THREE.Vector3());
    const x = p(k.middle).sub(p(hand)).normalize(), y = p(k.index).sub(p(k.pinky));
    y.addScaledVector(x, -y.dot(x));
    if (y.lengthSq() < 1e-10) return null;
    y.normalize();
    return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, new THREE.Vector3().crossVectors(x, y)));
}
const boneChild = (b) => b.children.find(o => o.isBone);
// Dedos cerrados de una skin con otro esqueleto: los del maniquí, pasados a los ejes de sus huesos.
// Los dos esqueletos en reposo; RH: giro que lleva cada mano de la skin a como la tiene el maniquí
function retargetGrip(sRoot, dRoot, RH) {
    const wq = (o) => o.getWorldQuaternion(new THREE.Quaternion()), wp = (o) => o.getWorldPosition(new THREE.Vector3());
    const out = {}, grip = new Map(), world = new Map();
    const srcGrip = (b) => {      // giro de mundo del dedo del maniquí con la mano cerrada (la mano, en reposo)
        if (!lib.grip[b.name]) return wq(b);
        if (!grip.has(b)) grip.set(b, srcGrip(b.parent).multiply(lib.grip[b.name]));
        return grip.get(b).clone();
    };
    dRoot.traverse(b => {
        if (!b.isBone) return;
        const name = fingerOf(b.name), side = name && name.slice(-1), sb = name && lib.grip[name] && sRoot.getObjectByName(name);
        if (!sb || !RH[side] || out[b.name]) return;
        const pw = world.get(b.parent) || RH[side].clone().multiply(wq(b.parent));
        const r = RH[side].clone(), dc = boneChild(b), sc = boneChild(sb);
        if (dc && sc) {
            const dd = wp(dc).sub(wp(b)).normalize().applyQuaternion(r), sd = wp(sc).sub(wp(sb)).normalize();
            r.premultiply(new THREE.Quaternion().setFromUnitVectors(dd, sd));
        } else if (world.has(b.parent)) r.copy(world.get('r' + b.parent.uuid));   // (la punta, como la falange anterior)
        const w = srcGrip(sb).multiply(wq(sb).invert()).multiply(r).multiply(wq(b));
        world.set(b, w); world.set('r' + b.uuid, r);
        out[b.name] = pw.invert().multiply(w);
    });
    return out;
}
function retarget(dst) {
    const src = lib.src, out = {};
    const sClone = SkeletonUtils.clone(src.holder), dClone = SkeletonUtils.clone(dst.holder);
    const find = (root, name) => root.getObjectByName(name);
    const sB = {}, dB = {};
    for (const n of MAIN) { sB[n] = find(sClone, src.names[n]); if (dst.names[n]) dB[n] = find(dClone, dst.names[n]); }
    sClone.updateMatrixWorld(true); dClone.updateMatrixWorld(true);
    const wq = (o) => o.getWorldQuaternion(new THREE.Quaternion()), wp = (o) => o.getWorldPosition(new THREE.Vector3());
    const used = MAIN.filter(n => dB[n] && sB[n]);
    // Reposo: rotaciones de mundo y alineación de cada hueso (dirección hacia su hijo)
    const rest = {};
    for (const n of used) {
        const c = CHILD[n];
        let R = new THREE.Quaternion();
        if (c && dB[c] && sB[c]) {
            const dd = wp(dB[c]).sub(wp(dB[n])).normalize(), sd = wp(sB[c]).sub(wp(sB[n])).normalize();
            R.setFromUnitVectors(dd, sd);
        }
        rest[n] = { s0inv: wq(sB[n]).invert(), d0: wq(dB[n]), R };
    }
    // Manos: la palma como la del maniquí (la skin puede venir con los brazos bajados o las palmas de otra
    // manera), y el antebrazo gira con ella para que no se retuerza la muñeca. Sin dedos, la mano sigue al antebrazo
    const RH = {};
    for (const side of ['l', 'r']) {
        const h = 'hand_' + side, lo = 'lowerarm_' + side;
        if (!rest[h] || !rest[lo]) continue;
        const ps = palmBasis(sClone, sB[h], side), pd = palmBasis(dClone, dB[h], side);
        if (ps && pd) {
            rest[h].R.copy(ps).multiply(pd.invert());
            const dd = wp(dB[h]).sub(wp(dB[lo])).normalize().applyQuaternion(rest[h].R), sd = wp(sB[h]).sub(wp(sB[lo])).normalize();
            rest[lo].R.setFromUnitVectors(dd, sd).multiply(rest[h].R);
        } else rest[h].R.copy(rest[lo].R);
        RH[side] = rest[h].R;
    }
    dst.grip = retargetGrip(sClone, dClone, RH);
    const hipsH = Math.max(0.01, wp(dB.pelvis).y) / Math.max(0.01, wp(sB.pelvis).y);
    const sPel0 = wp(sB.pelvis), dPel0 = wp(dB.pelvis);
    // Orden de jerarquía del esqueleto destino (padres antes que hijos)
    const dBones = []; dClone.traverse(o => { if (o.isBone) dBones.push(o); });
    const canonOfBone = new Map(used.map(n => [dB[n], n]));
    const restLocal = new Map(dBones.map(b => [b, b.quaternion.clone()]));
    const pelParentInv = new THREE.Matrix4().copy(dB.pelvis.parent.matrixWorld).invert();
    const topParentQ = new Map(dBones.map(b => [b, b.parent && !b.parent.isBone ? wq(b.parent) : null]));
    // Auxiliares de cadera y rodilla: en su juego los mueve un programa; aquí van a medio camino entre los dos
    // huesos de la articulación (quietos, al doblar la pierna sacaban picos). [hueso, de, a, reposo…]
    const helpers = [], restM = new Map(dBones.map(b => [b, b.matrixWorld.clone()]));
    const nearest = (b) => { let p = b.parent; while (p && !canonOfBone.has(p)) p = p.parent; return p && canonOfBone.get(p); };
    for (const b of dBones) {
        if (canonOfBone.has(b) || helpers.some(h => under(b, h.b))) continue;
        const t = tokens(b.name), s = t.includes('l') || t.includes('left') ? 'l' : t.includes('r') || t.includes('right') ? 'r' : null;
        if (!s || t.includes('ik') || t.includes('dyn')) continue;
        const near = nearest(b), knee = t.includes('knee') && (near === 'calf_' + s || near === 'thigh_' + s), hip = near === 'pelvis' && t.some(w => /^(thigh|leg|upleg|hip|glute|butt)$/.test(w));
        if (knee || hip) helpers.push({ b, A: dB[knee ? 'thigh_' + s : 'pelvis'], B: dB[knee ? 'calf_' + s : 'thigh_' + s], q: [], p: [] });
    }
    const rot = (m) => new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().extractRotation(m));
    function helperTracks(times, qv, pv) {
        const n = times.length;
        for (const h of helpers) { h.q = new Float32Array(n * 4); h.p = new Float32Array(n * 3); }
        for (let f = 0; f < n; f++) {
            for (const k of used) dB[k].quaternion.fromArray(qv[k], f * 4);
            dB.pelvis.position.fromArray(pv, f * 3);
            dClone.updateMatrixWorld(true);
            for (const h of helpers) {
                const turn = (o) => rot(o.matrixWorld).multiply(rot(restM.get(o)).invert());
                const R = turn(h.A).slerp(turn(h.B), 0.5), J0 = new THREE.Vector3().setFromMatrixPosition(restM.get(h.B)), M0 = restM.get(h.b);
                const p = new THREE.Vector3().setFromMatrixPosition(M0).sub(J0).applyQuaternion(R).add(wp(h.B));
                R.multiply(rot(M0));
                h.b.parent.worldToLocal(p).toArray(h.p, f * 3);
                rot(h.b.parent.matrixWorld).invert().multiply(R).toArray(h.q, f * 4);
            }
        }
        for (const b of dBones) b.quaternion.copy(restLocal.get(b));
        return helpers.flatMap(h => [new THREE.QuaternionKeyframeTrack(h.b.name + '.quaternion', times, h.q), new THREE.VectorKeyframeTrack(h.b.name + '.position', times, h.p)]);
    }
    const mixer = new THREE.AnimationMixer(sClone);
    for (const [key, clip] of Object.entries(lib.clips)) {
        const act = mixer.clipAction(clip); act.play();
        const frames = Math.max(2, Math.ceil(clip.duration * FPS) + 1);
        const times = new Float32Array(frames), qv = {}, pv = new Float32Array(frames * 3);
        for (const n of used) qv[n] = new Float32Array(frames * 4);
        const world = new Map(), q = new THREE.Quaternion(), tmp = new THREE.Quaternion();
        for (let f = 0; f < frames; f++) {
            const t = Math.min(clip.duration, f / FPS);
            times[f] = t;
            mixer.setTime(t); sClone.updateMatrixWorld(true);
            world.clear();
            for (const b of dBones) {
                const pw = b.parent && b.parent.isBone ? world.get(b.parent) : topParentQ.get(b);
                const n = canonOfBone.get(b);
                let w;
                if (n) { const r = rest[n]; w = wq(sB[n]).multiply(r.s0inv).multiply(r.R).multiply(r.d0); }
                else w = pw.clone().multiply(restLocal.get(b));
                world.set(b, w);
                if (n) { tmp.copy(pw).invert().multiply(w); tmp.toArray(qv[n], f * 4); }
            }
            const off = wp(sB.pelvis).sub(sPel0).multiplyScalar(hipsH).add(dPel0).applyMatrix4(pelParentInv);
            off.toArray(pv, f * 3);
        }
        const extra = helpers.length ? helperTracks(times, qv, pv) : [];
        act.stop(); mixer.uncacheAction(clip);
        const tracks = used.map(n => new THREE.QuaternionKeyframeTrack(dst.names[n] + '.quaternion', times, qv[n]));
        tracks.push(new THREE.VectorKeyframeTrack(dst.names.pelvis + '.position', times, pv));
        tracks.push(...extra);
        out[key] = new THREE.AnimationClip(clip.name, clip.duration, tracks);
    }
    return out;
}

// Carga una skin subida (ArrayBuffer .glb) y la deja lista. Lanza un Error con el motivo si no vale.
export async function parseSkin(data) {
    await baseReady;
    if (!lib.ready) throw new Error('No se cargó la librería de animaciones');
    const loader = await gltfLoader();
    const gltf = await new Promise((res, rej) => loader.parse(data, DIR, res, rej));
    const s = prepare(gltf.scene);
    s.clips = s.native ? lib.clips : retarget(s);
    return s;
}
// Estilo que solo cambia dibujos: { nombre del material: dirección de la imagen de color }
async function swapTextures(root, textures) {
    const L = new THREE.TextureLoader();
    for (const [name, url] of Object.entries(textures)) {
        const mats = new Set();
        root.traverse(o => { if (o.isMesh) for (const m of [].concat(o.material)) if (m.name === name) mats.add(m); });
        if (!mats.size) { console.warn(`Estilo: la skin no tiene ningún material «${name}»`); continue; }
        try {
            const t = await L.loadAsync(url);
            t.flipY = false; t.colorSpace = THREE.SRGBColorSpace;
            for (const m of mats) { if (m.map) { t.wrapS = m.map.wrapS; t.wrapT = m.map.wrapT; } m.map = t; m.color.set('#ffffff'); m.needsUpdate = true; }
        } catch (e) { console.warn('Estilo: no se pudo cargar', url); }
    }
}
export async function loadStoredSkin(id) {   // (del .glb publicado o, en el editor, de un borrador)
    if (lib.skins.has(id)) return lib.skins.get(id);
    const rec = await getSkin(id);
    if (!rec) throw new Error('No existe la skin ' + id);
    const s = await parseSkin(rec.data);
    if (rec.textures) await swapTextures(s.holder, rec.textures);
    lib.skins.set(id, s);
    return s;
}

// ---------- Personaje animado ----------
const SPLIT = new WeakMap();   // clip -> { lower, upper }
function split(clip) {
    let s = SPLIT.get(clip);
    if (!s) {
        const up = [], lo = [];
        for (const t of clip.tracks) (isUpperBone(t.name.split('.')[0]) ? up : lo).push(t);
        s = { lower: new THREE.AnimationClip(clip.name + '_lo', clip.duration, lo), upper: new THREE.AnimationClip(clip.name + '_up', clip.duration, up) };
        SPLIT.set(clip, s);
    }
    return s;
}

export function makeSkinned(skinId, tint, seed = 0) {
    // (un personaje del reparto va siempre sobre su cuerpo; 'm' / 'f': el que le toque por su id)
    const cast = castOf(skinId, seed), body = skinId === 'f' || skinId === 'm' ? skinId : cast?.body;
    const def = lib.skins.get(cast ? body : skinId) || lib.skins.get('m');
    if (!def) return null;
    const root = SkeletonUtils.clone(def.holder);
    const bones = {};
    for (const [n, name] of Object.entries(def.names)) bones[n] = root.getObjectByName(name);
    if (def.tintable) dress(root, tint, CAST_LIST.indexOf(cast || CAST_LIST[0]), body || 'm', gearOf(skinId, seed));   // (los maniquíes del juego, vestidos: Outfit3D.js)
    const mixer = new THREE.AnimationMixer(root);
    const fingers = { l: [], r: [] };      // (los que tenga la skin: fingerOf)
    const byName = new Map();
    root.traverse(o => { if (o.isBone) { const n = fingerOf(o.name); if (n && lib.grip[n] && !byName.has(n)) byName.set(n, o); } });
    for (const [name, q] of Object.entries(lib.grip)) {
        const b = root.getObjectByName(name) || byName.get(name);
        if (b) fingers[name.slice(-1)].push([b, (def.grip && def.grip[b.name]) || q]);   // (grip: pasados a los ejes de su esqueleto)
    }
    // Dedo corazón y pulgar de cada mano (para orientar la mano alrededor de un mango)
    const hand = { l: {}, r: {} };
    root.traverse(o => {
        if (!o.isBone) return;
        const t = tokens(o.name), side = t.includes('l') || t.includes('left') ? 'l' : t.includes('r') || t.includes('right') ? 'r' : null;
        if (!side || t.includes('metacarpal')) return;
        const first = t.includes('01') || t.includes('1');
        if (t.some(w => w.startsWith('middle')) && first && !hand[side].mid) hand[side].mid = o;
        if (t.some(w => w.startsWith('thumb')) && first && !hand[side].thumb) hand[side].thumb = o;
    });
    // De los huesos no cuelga nada que se dibuje: ocultos, Three no los recorre uno a uno en cada pasada (se mueven igual)
    root.traverse(o => { if (o.isBone && !(o.parent && o.parent.isBone)) { let only = true; o.traverse(q => { if (!q.isBone) only = false; }); if (only) o.visible = false; } });
    return { root, bones, mixer, fingers, hand, clips: def.clips, slots: { lower: null, upper: null }, cur: {}, skinId };
}

// Cambia lo que suena en una ranura (lower/upper) con fundido
function setSlot(sk, slot, key, opt = {}) {
    const clip = sk.clips[key];
    if (!clip) return;
    const id = key + (opt.t != null ? '#' : '');
    const cur = sk.slots[slot];
    if (cur && cur.id === id) { if (opt.speed != null) cur.act.timeScale = opt.speed; if (opt.t != null) cur.act.time = opt.t * clip.duration; return; }
    const part = split(clip)[slot];
    const act = sk.mixer.clipAction(part);
    act.reset();
    if (opt.from) act.time = opt.from;
    act.setLoop(LOOP_ONCE.has(key) ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    act.clampWhenFinished = true;
    act.timeScale = opt.t != null ? 0 : (opt.speed ?? 1);
    if (opt.t != null) act.time = opt.t * clip.duration;
    else if (cur && !LOOP_ONCE.has(key) && cur.key && !LOOP_ONCE.has(cur.key)) act.time = cur.act.time / Math.max(0.01, cur.dur) * clip.duration;  // pasos sincronizados
    act.fadeIn(opt.fade ?? 0.18).play();
    if (cur) cur.act.fadeOut(opt.fade ?? 0.18);
    sk.slots[slot] = { id, key, act, dur: clip.duration };
}

// st: { loco: clave de CLIPS para las piernas, upper: clave para el tronco o null (= la misma), speed }
export function animateSkinned(sk, st, dt) {
    setSlot(sk, 'lower', st.loco, { speed: st.speed, t: st.locoT, from: FROM[st.loco] });
    setSlot(sk, 'upper', st.upper || st.loco, { speed: st.upper ? 1 : st.speed, t: st.upper ? st.upperT : st.locoT, from: FROM[st.upper || st.loco] });
    sk.mixer.update(dt);
    const lo = sk.slots.lower, up = sk.slots.upper;   // tronco y piernas del mismo clip, al mismo paso
    if (!st.upper && lo && up && lo.key === up.key && up.act.time !== lo.act.time) { up.act.time = lo.act.time; sk.mixer.update(0); }
}

// ---------- IK de dos huesos: lleva la mano a un punto del mundo ----------
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _t = new THREE.Vector3(), _n = new THREE.Vector3();
const _q = new THREE.Quaternion(), _pq = new THREE.Quaternion();
export function rotateWorld(bone, q) {
    bone.parent.getWorldQuaternion(_pq);
    const pinv = _pq.clone().invert();
    bone.quaternion.premultiply(_pq).premultiply(q).premultiply(pinv);
    bone.updateMatrixWorld(true);
}
export function reachTo(sk, side, target, poleHint) {
    limbTo(sk.bones['upperarm_' + side], sk.bones['lowerarm_' + side], sk.bones['hand_' + side], target, poleHint);
}
// (también las piernas: muslo, pantorrilla y pie)
export function limbTo(up, lo, hand, target, poleHint) {
    if (!up || !lo || !hand) return;
    up.updateMatrixWorld(true);
    const S = up.getWorldPosition(_a), E0 = lo.getWorldPosition(_b), H = hand.getWorldPosition(_c);
    const l1 = S.distanceTo(E0), l2 = E0.distanceTo(H);
    _t.copy(target).sub(S);
    const d = Math.min(Math.max(_t.length(), 1e-3), (l1 + l2) * 0.999);
    const dir = _t.normalize();
    // Plano del codo: donde ya estaba (o el que se sugiere), quitando la componente hacia el objetivo
    _n.copy(poleHint || E0.clone().sub(S));
    _n.addScaledVector(dir, -_n.dot(dir));
    if (_n.lengthSq() < 1e-6) _n.set(0, -1, 0).addScaledVector(dir, -dir.y);
    _n.normalize();
    const cosA = Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)));
    const E = S.clone().addScaledVector(dir, l1 * cosA).addScaledVector(_n, l1 * Math.sqrt(1 - cosA * cosA));
    _q.setFromUnitVectors(E0.clone().sub(S).normalize(), E.clone().sub(S).normalize());
    rotateWorld(up, _q);
    const E1 = lo.getWorldPosition(new THREE.Vector3()), H1 = hand.getWorldPosition(new THREE.Vector3());
    const T = S.clone().addScaledVector(dir, d);
    _q.setFromUnitVectors(H1.sub(E1).normalize(), T.sub(E1).normalize());
    rotateWorld(lo, _q);
}

// Cierra los dedos de una mano alrededor de un mango (después de la animación)
export function curlFingers(sk, side) {
    const f = sk.fingers && sk.fingers[side];
    if (!f || !f.length) return;
    for (const [b, q] of f) b.quaternion.copy(q);
    sk.bones['hand_' + side].updateMatrixWorld(true);
}

// Gira la mano para que un mango con dirección h (mundo) pase por el puño: dedos alrededor del mango
// (perpendiculares a él, siguiendo el antebrazo) y el pulgar hacia la cabeza (h)
const _m1 = new THREE.Matrix4(), _m2 = new THREE.Matrix4();
export function alignHand(sk, side, h) {
    const hb = sk.hand && sk.hand[side], hand = sk.bones['hand_' + side], lo = sk.bones['lowerarm_' + side];
    if (!hb || !hb.mid || !hb.thumb || !hand || !lo) return false;
    const H = hand.getWorldPosition(new THREE.Vector3());
    const f = hb.mid.getWorldPosition(new THREE.Vector3()).sub(H).normalize();
    const t = hb.thumb.getWorldPosition(new THREE.Vector3()).sub(H);
    t.addScaledVector(f, -t.dot(f)).normalize();
    const hn = h.clone().normalize();
    const f2 = H.clone().sub(lo.getWorldPosition(new THREE.Vector3())).normalize();   // antebrazo
    f2.addScaledVector(hn, -f2.dot(hn));
    if (f2.lengthSq() < 1e-6) return false;
    f2.normalize();
    _m1.makeBasis(f, t, new THREE.Vector3().crossVectors(f, t));
    _m2.makeBasis(f2, hn, new THREE.Vector3().crossVectors(f2, hn));
    const q = new THREE.Quaternion().setFromRotationMatrix(_m2.multiply(_m1.transpose()));
    rotateWorld(hand, q);
    return true;
}
// Centro de la palma (entre la muñeca y el nudillo del corazón), o un poco más allá de la muñeca
export function palmOf(sk, side) {
    const hand = sk.bones['hand_' + side], mid = sk.hand && sk.hand[side] && sk.hand[side].mid;
    const H = hand.getWorldPosition(new THREE.Vector3());
    if (mid) return H.lerp(mid.getWorldPosition(new THREE.Vector3()), 0.6);
    const l = sk.bones['lowerarm_' + side].getWorldPosition(new THREE.Vector3());
    return H.add(H.clone().sub(l).normalize().multiplyScalar(0.07));
}
// Hueco del puño cerrado (por donde pasa un mango): el centro entre la palma y el dedo corazón doblado
export function fistOf(sk, side) {
    const c = palmOf(sk, side); let n = 1, b = sk.hand && sk.hand[side] && sk.hand[side].mid;
    for (; b && b.isBone && n < 4; b = b.children.find(o => o.isBone)) { c.add(b.getWorldPosition(new THREE.Vector3())); n++; }
    return c.multiplyScalar(1 / n);
}
