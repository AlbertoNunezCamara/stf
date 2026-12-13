// Modelos 3D de los packs (models/ciudad: City Pack; models/granja: Farm Buildings, de Quaternius, CC0)
// en lugar de las cajas de algunos objetos de los pueblos: coches, bancos, semáforos, silos…
// Solo cambia lo que se ve: las cajas siguen ahí (ocultas) para la física, los disparos y el editor.
// Cada objeto se reconoce por su grupo rompible (it.prop: coches, bancos… aunque estén dentro de otro
// elemento) o por su elemento del editor (it.el: semáforos, silos…). El modelo se ajusta al tamaño y
// al giro de la caja más grande del objeto. Si un objeto rompible se rompe, su modelo también desaparece
// (va en it.vis, como las cajas: World.js).
// Con ?modelos=antes no se usan (para comparar).
import * as THREE from 'three';

const DIR = new URL('../models/', import.meta.url).href;
// nombre del arquetipo -> modelos (se elige uno por objeto, siempre el mismo) y cómo ajustarlo:
//   fit 'long': el lado largo del modelo = el de las cajas; 'height': la altura; turn: giro extra (rad)
const SWAP = {
    car: { files: ['ciudad/coche_1.glb', 'ciudad/coche_2.glb', 'ciudad/todoterreno.glb', 'ciudad/deportivo_1.glb', 'ciudad/deportivo_2.glb', 'ciudad/furgoneta.glb', 'ciudad/pickup.glb', 'ciudad/policia.glb'], fit: 'long' },
    bench: { files: ['ciudad/banco.glb'], fit: 'long' },
    busStop: { files: ['ciudad/parada.glb'], fit: 'long' },
    hydrant: { files: ['ciudad/hidrante.glb'], fit: 'height' },
    bin: { files: ['ciudad/papelera.glb'], fit: 'height' },
    dumpster: { files: ['ciudad/contenedor.glb'], fit: 'long' },
    planter: { files: ['ciudad/jardinera.glb'], fit: 'long' },
    trafficLight: { files: ['ciudad/semaforo.glb'], fit: 'height' },
    stopSign: { files: ['ciudad/stop.glb'], fit: 'height' },
    silo: { files: ['granja/Silo.obj'], fit: 'height' },
    windmill: { files: ['granja/Windmill.obj'], fit: 'height' },
    waterTower: { files: ['granja/WaterTower.obj'], fit: 'height' },
    // Muebles de dentro de las casas (Ultimate House Interior Pack)
    f_bed: { files: ['interior/Bed_Single.obj', 'interior/Bed_King.obj'], fit: 'long' },
    f_sofa: { files: ['interior/Couch_Medium1.obj', 'interior/Couch_Medium2.obj', 'interior/Couch_Large1.obj'], fit: 'long' },
    f_table: { files: ['interior/Table_RoundLarge.obj'], fit: 'long', k: 0.7 },   // (las cajas incluyen las sillas)
    f_shelf: { files: ['interior/Bookshelf.obj'], fit: 'height' },
    f_counter: { files: ['interior/Kitchen_2Drawers.obj', 'interior/Kitchen_3Drawers.obj'], fit: 'long' },
};
export const MODEL_NAMES = new Set(Object.keys(SWAP));
const off = () => typeof location !== 'undefined' && new URLSearchParams(location.search).get('modelos') === 'antes';

// ---------- Carga (una vez) ----------
let loading = null, loaded = null;
export const preloadModels = () => (off() ? Promise.resolve(null) : loadAll());
function loadAll() {
    if (loading) return loading;
    loading = (async () => {
        const [{ GLTFLoader }, { OBJLoader }, { MTLLoader }] = await Promise.all([
            import('three/addons/loaders/GLTFLoader.js'), import('three/addons/loaders/OBJLoader.js'), import('three/addons/loaders/MTLLoader.js')]);
        const gltf = new GLTFLoader(), out = new Map();
        const files = [...new Set(Object.values(SWAP).flatMap(s => s.files))];
        await Promise.all(files.map(async (f) => {
            try {
                let root;
                if (f.endsWith('.obj')) {
                    const base = f.replace(/\.obj$/, '');
                    const mtl = await new MTLLoader().setPath(DIR).loadAsync(base + '.mtl');
                    mtl.preload();
                    root = await new OBJLoader().setMaterials(mtl).setPath(DIR).loadAsync(f);
                } else root = (await gltf.loadAsync(DIR + f)).scene;
                out.set(f, flatten(root));
            } catch (e) { console.warn('[Modelos] No se pudo cargar', f, e); }
        }));
        return (loaded = out);
    })();
    return loading;
}
// Todas las mallas del modelo en piezas { geo, mat } con la transformación aplicada, el modelo con la
// base en y = 0 y centrado en x/z; size = su tamaño
function flatten(root) {
    root.updateMatrixWorld(true);
    const parts = [], box = new THREE.Box3();
    root.traverse((o) => {
        if (!o.isMesh) return;
        const geo = o.geometry.clone().applyMatrix4(o.matrixWorld);
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        if (mats.length > 1 && geo.groups.length) {
            for (const g of geo.groups) {
                const sub = geo.clone();
                sub.setIndex(null);
                const idx = geo.index;
                if (idx) {   // (solo los triángulos del grupo)
                    const arr = idx.array.slice(g.start, g.start + g.count);
                    sub.setIndex(new THREE.BufferAttribute(arr, 1));
                } else sub.setDrawRange(g.start, g.count);
                sub.clearGroups();
                parts.push({ geo: sub, mat: fixMat(mats[g.materialIndex]) });
            }
        } else parts.push({ geo, mat: fixMat(mats[0]) });
        geo.computeBoundingBox();
        box.union(geo.boundingBox);
    });
    const c = box.getCenter(new THREE.Vector3());
    for (const p of parts) { p.geo.translate(-c.x, -box.min.y, -c.z); p.geo.computeBoundingSphere(); }
    return { parts, size: box.getSize(new THREE.Vector3()) };
}
function fixMat(m) {
    // (los de OBJ vienen como Phong brillante: mate como el resto del mapa)
    // (y los Kd de Blender ya son lineales: MTLLoader los toma como sRGB y salen casi negros)
    if (m && m.isMeshPhongMaterial) { const n = new THREE.MeshStandardMaterial({ color: m.color.clone().convertLinearToSRGB(), roughness: 0.85, metalness: 0, map: m.map || null }); m = n; }
    if (m) { m.side = THREE.FrontSide; if (m.map) m.map.colorSpace = THREE.SRGBColorSpace; }
    return m;
}

// ---------- Objetos de los pueblos con modelo ----------
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
// Grupos { name, items } de lo que se dibuja con modelo
function swapGroups(towns) {
    const elName = new Map();
    for (const e of towns.elements || []) elName.set(e.id, e.name);
    (towns.editsAdd || []).forEach((a, i) => { const src = towns.elements?.find(e => e.id === a.src); if (src) elName.set('add:' + i, src.name); });
    const groups = new Map();
    for (const list of towns.kit.items.values()) for (const it of list) {
        let key = null, name = null;
        if (it.prop && SWAP[it.prop.name]) { key = it.prop; name = it.prop.name; }
        else if (it.furn && SWAP[it.furn.name]) { key = it.furn; name = it.furn.name; }
        else { const n = elName.get(it.el); if (n && SWAP[n] && !it.prop) { key = 'el:' + it.el; name = n; } }
        if (!key) continue;
        if (!groups.has(key)) groups.set(key, { name, id: typeof key === 'string' ? key : null, items: [] });
        groups.get(key).items.push(it);
    }
    return [...groups.values()];
}
// Sitio, giro y tamaño (en el giro de su caja más grande) de las cajas de un objeto
function frameOf(items) {
    let big = items[0], bv = -1;
    for (const it of items) { const v = it[3] * it[4] * it[5]; if (v > bv) { bv = v; big = it; } }
    const a = big[8] || 0, ca = Math.cos(a), sa = Math.sin(a);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const it of items) {
        const lx = it[0] * ca - it[2] * sa, lz = it[0] * sa + it[2] * ca, hx = it[3] / 2, hz = it[5] / 2;
        x0 = Math.min(x0, lx - hx); x1 = Math.max(x1, lx + hx); z0 = Math.min(z0, lz - hz); z1 = Math.max(z1, lz + hz);
        y0 = Math.min(y0, it[1]); y1 = Math.max(y1, it[1] + it[4]);
    }
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    return { x: cx * ca + cz * sa, z: -cx * sa + cz * ca, y: y0, a, w: x1 - x0, d: z1 - z0, h: y1 - y0 };
}

const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
// Pone los modelos en el grupo de los pueblos (Towns3D.buildTownMeshes) y oculta sus cajas.
// Asíncrono (la primera vez carga los modelos); si el grupo se ha cambiado mientras, no hace nada.
export async function attachTownModels(group, towns) {
    if (off()) return;
    const models = await loadAll();
    if (!group.parent || !models.size) return;
    placeModels(group, towns, models);
}
// Lo mismo sin esperar (si los modelos ya están cargados): miniaturas del editor (Towns3D.elementGroup)
export function attachModelsNow(group, towns) {
    if (!off() && loaded?.size) placeModels(group, towns, loaded);
}
function placeModels(group, towns, models) {
    const groups = swapGroups(towns);
    const hide = new Set(), batches = new Map();   // archivo -> [[matriz, grupo]]
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    for (const g of groups) {
        const sw = SWAP[g.name], f = frameOf(g.items);
        const file = sw.files[hash((g.id || '') + f.x.toFixed(1) + f.z.toFixed(1)) % sw.files.length], md = models.get(file);
        if (!md) continue;
        // El lado largo del modelo con el lado largo de las cajas
        const boxLong = f.w >= f.d ? 'x' : 'z', mdLong = md.size.x >= md.size.z ? 'x' : 'z';
        const turn = boxLong === mdLong ? 0 : Math.PI / 2;
        const k = (sw.k || 1) * (sw.fit === 'height' ? f.h / Math.max(0.01, md.size.y) : Math.max(f.w, f.d) / Math.max(0.01, md.size.x, md.size.z));
        if (!(k > 0) || !isFinite(k)) continue;
        m4.compose(p.set(f.x, f.y, f.z), q.setFromAxisAngle(up, f.a + turn), s.set(k, k, k));
        if (!batches.has(file)) batches.set(file, []);
        batches.get(file).push([m4.clone(), g]);
        for (const it of g.items) hide.add(it);
    }
    // Cajas ocultas (siguen en la rejilla de física)
    group.traverse((o) => {
        if (!o.isInstancedMesh || !o.userData.items) return;
        let any = false;
        o.userData.items.forEach((it, i) => { if (hide.has(it)) { o.setMatrixAt(i, ZERO); any = true; } });
        if (any) o.instanceMatrix.needsUpdate = true;
    });
    // Una InstancedMesh por pieza de cada modelo
    const sub = new THREE.Group();
    sub.name = 'town-models';
    for (const [file, list] of batches) {
        for (const part of models.get(file).parts) {
            const mesh = new THREE.InstancedMesh(part.geo, part.mat, list.length);
            mesh.userData.items = list.map(([, g]) => g.items[0]);   // (el editor sabe qué ha pulsado)
            mesh.userData.shared = true;   // (geometría y material del modelo: no se tiran al rehacer)
            list.forEach(([mat, g], i) => {
                const dead = g.items[0].prop?._ob && !g.items[0].prop._ob.alive;
                mesh.setMatrixAt(i, dead ? ZERO : mat);
                // Si el objeto se rompe, el modelo también (World.js oculta todo lo de it.vis)
                const it = g.items[0];
                it.vis = (it.vis || []).filter(v => v[0].parent);
                const v = [mesh, i];
                if (dead) v.orig = mat.elements.slice();
                it.vis.push(v);
            });
            mesh.computeBoundingSphere();
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            if (list.length && Math.max(md0(list).h, 0) < 3) mesh.userData.cullDist = 240;
            sub.add(mesh);
        }
    }
    group.add(sub);
}
const md0 = (list) => frameOf(list[0][1].items);

// ---------- Teselas de carretera (Kenney City Kit Roads, CC0) con ?carreteras=kenney ----------
// Cada calle de un pueblo (Towns3D: STREET_NETS) se cubre con teselas cuadradas del ancho de calzada +
// aceras: rectas entre cruces y un cruce en cada intersección. Solo para comparar con las de siempre.
export const KENNEY_ROADS = typeof location !== 'undefined' && new URLSearchParams(location.search).get('carreteras') === 'kenney';
let roadTiles = null;
export async function attachRoadTiles(group, nets, groundAt) {
    roadTiles ||= (async () => {
        const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
        const L = new GLTFLoader(), out = {};
        for (const k of ['straight', 'crossroad']) out[k] = flatten((await L.loadAsync(DIR + 'carreteras/road-' + k + '.glb')).scene);
        return out;
    })();
    const T = await roadTiles;
    if (!group.parent) return;
    const list = { straight: [], crossroad: [] }, m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    const put = (kind, wx, wz, sx, sz, rot) => {
        const y = groundAt((wx + 400) / 8, (wz + 400) / 8) + 0.06;
        list[kind].push(m4.compose(new THREE.Vector3(wx, y, wz), q.setFromAxisAngle(up, rot), new THREE.Vector3(sx, 1, sz)).clone());
    };
    for (const n of nets) {
        const A = n.W + n.SW * 2, h = A / 2;
        const run = (u, span, crossAt, isX) => {
            const stops = [-span - h, ...crossAt.sort((a, b) => a - b), span + h];
            for (let i = 0; i < stops.length - 1; i++) {
                const a = stops[i] + h, b = stops[i + 1] - h, len = b - a;
                if (len < 0.5) continue;
                const k = Math.max(1, Math.round(len / A)), step = len / k;
                for (let j = 0; j < k; j++) {
                    const v = a + (j + 0.5) * step;
                    // (la recta de Kenney va a lo largo de su eje x)
                    if (isX) put('straight', n.wx + u, n.wz + v, step, A, Math.PI / 2);
                    else put('straight', n.wx + v, n.wz + u, step, A, 0);
                }
            }
        };
        n.xs.forEach((u, i) => run(u, n.spanX[i], n.cross.filter(c => c[0] === u).map(c => c[1]), true));
        n.zs.forEach((u, i) => run(u, n.spanZ[i], n.cross.filter(c => c[1] === u).map(c => c[0]), false));
        for (const [x, z] of n.cross) put('crossroad', n.wx + x, n.wz + z, A, A, 0);
    }
    const sub = new THREE.Group();
    sub.name = 'road-tiles';
    for (const [kind, mats] of Object.entries(list)) {
        if (!mats.length) continue;
        for (const part of T[kind].parts) {
            const mesh = new THREE.InstancedMesh(part.geo, part.mat, mats.length);
            mats.forEach((m, i) => mesh.setMatrixAt(i, m));
            mesh.userData.shared = true;
            mesh.receiveShadow = true;
            mesh.computeBoundingSphere();
            sub.add(mesh);
        }
    }
    group.add(sub);
}
