// Picos subidos por el jugador (.glb). Cualquier modelo alargado sirve: se coloca solo como el pico del
// juego (Viewer3D.makeHeldItems): mango a lo largo de +Z, la mano en el origen (a 0,25 del extremo del
// mango), la cabeza en +Z y extendida a lo largo de Y. Si sale al revés, en el editor se puede dar la
// vuelta (flip) o girar 90° (roll); se guarda con el pico.
import * as THREE from 'three';
import { getSkin, activeList, CAST_LIST } from './SkinStore.js';
import { castPick } from './CastPicks3D.js';

const PICK_LEN = 1.1, GRIP = 0.2;     // largo total y dónde se agarra (unidades del muñeco); el del juego, con la cabeza ancha, se ve parecido
const cache = new Map();             // id -> Group normalizado

let loaderP = null;
const gltfLoader = () => loaderP || (loaderP = import('three/addons/loaders/GLTFLoader.js').then(m => new m.GLTFLoader()));

// Puntos del modelo (submuestreados) en coordenadas de la escena
function points(root) {
    const out = [], v = new THREE.Vector3();
    root.updateMatrixWorld(true);
    root.traverse(o => {
        const pos = o.isMesh && o.geometry && o.geometry.attributes.position;
        if (!pos) return;
        const step = Math.max(1, Math.ceil(pos.count / 8000));
        for (let i = 0; i < pos.count; i += step) out.push(v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).clone());
    });
    return out;
}

// Deja el modelo orientado y a escala. opts: { flip, roll, size } (correcciones a mano; size: 1 = largo normal)
export function normalizePick(scene, opts = {}) {
    const pts = points(scene);
    if (pts.length < 4) throw new Error('El modelo no tiene mallas');
    const box = new THREE.Box3().setFromPoints(pts), size = box.getSize(new THREE.Vector3());
    // Eje largo -> Z
    const axes = ['x', 'y', 'z'].sort((a, b) => size[b] - size[a]);
    const long = axes[0];
    const q = new THREE.Quaternion();
    if (long === 'x') q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2);
    else if (long === 'y') q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI / 2);
    const c = box.getCenter(new THREE.Vector3());
    let P = pts.map(p => p.sub(c).applyQuaternion(q));
    // La cabeza es el extremo más ancho: va a +Z
    const zb = new THREE.Box3().setFromPoints(P), len = zb.max.z - zb.min.z || 1;
    const spread = (sel) => { const b = new THREE.Box3().setFromPoints(P.filter(sel)); return b.isEmpty() ? new THREE.Vector3() : b.getSize(new THREE.Vector3()); };
    const top = spread(p => p.z > zb.max.z - len * 0.25), bot = spread(p => p.z < zb.min.z + len * 0.25);
    const extra = new THREE.Quaternion();
    let headTop = Math.max(top.x, top.y) >= Math.max(bot.x, bot.y);
    if (opts.flip) headTop = !headTop;
    if (!headTop) extra.setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
    // La cabeza se extiende a lo largo de Y (el plano del golpe)
    const head = headTop ? top : bot;
    let roll = head.x > head.y ? Math.PI / 2 : 0;
    if (opts.roll) roll += Math.PI / 2;
    extra.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), roll));
    q.premultiply(extra);
    P = P.map(p => p.applyQuaternion(extra));
    const fb = new THREE.Box3().setFromPoints(P);
    const sc = Math.max(0.4, Math.min(2, opts.size || 1));
    const k = PICK_LEN * sc / Math.max(0.001, fb.max.z - fb.min.z);
    // Grupo final: escena girada, escalada y con el agarre en el origen
    const inner = new THREE.Group();
    inner.add(scene);
    scene.position.sub(c);                        // (en coordenadas del padre: vale porque scene cuelga de inner)
    const pivot = new THREE.Group();
    pivot.quaternion.copy(q);
    pivot.add(inner);
    const out = new THREE.Group();
    out.add(pivot);
    out.scale.setScalar(k);
    out.position.set(-(fb.min.x + fb.max.x) / 2 * k, -(fb.min.y + fb.max.y) / 2 * k, -(fb.min.z * k) - GRIP * Math.min(1, sc));
    const wrap = new THREE.Group();
    wrap.add(out);
    wrap.traverse(o => { if (o.isMesh) { o.castShadow = true; } });
    return wrap;
}

export async function parsePick(data, opts) {
    const loader = await gltfLoader();
    const gltf = await new Promise((res, rej) => loader.parse(data, '', res, rej));
    return normalizePick(gltf.scene, opts);
}

export async function loadPick(id) {
    if (cache.has(id)) return cache.get(id);
    if (id.startsWith('pico:')) { const g = castPick(id.slice(5)); if (g) cache.set(id, g); return g; }   // (los del reparto)
    const rec = await getSkin(id);
    if (!rec) throw new Error('No existe el pico ' + id);
    const g = await parsePick(rec.data, { flip: rec.flip, roll: rec.roll, size: rec.scale || 1 });
    cache.set(id, g);
    return g;
}
export const forgetPick = (id) => cache.delete(id);
export const pickModel = (id) => cache.get(id) || (id.startsWith('pico:') ? castPick(id.slice(5)) : null);
export const loadedPickIds = () => [...new Set([...cache.keys(), ...CAST_LIST.map(c => 'pico:' + c.id)])];

// Los picos que se van a usar en la partida (el tuyo y, con «todas», los de los bots)
export const picksReady = (async () => {
    const ids = new Set([...await activeList('picks', 'me'), ...await activeList('picks', 'bots')]);
    ids.delete('default');
    for (const id of ids) await loadPick(id).catch(e => console.warn('Pico no válido', id, e));
})();
