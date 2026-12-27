// Modelos 3D de los packs (models/ciudad: City Pack; models/granja: Farm Buildings, de Quaternius, CC0)
// en lugar de las cajas de algunos objetos de los pueblos: coches, bancos, semáforos, silos…
// Las cajas siguen ahí (ocultas) para andar y para el editor; las balas chocan con el modelo (ShotLine.js).
// Cada objeto se reconoce por su grupo rompible (it.prop: coches, bancos… aunque estén dentro de otro
// elemento) o por su elemento del editor (it.el: semáforos, silos…). El modelo se ajusta al tamaño y
// al giro de la caja más grande del objeto. Si un objeto rompible se rompe, su modelo también desaparece
// (va en it.vis, como las cajas: World.js).
// Con ?modelos=antes no se usan (para comparar).
import { vigiaModels } from './Vigia3D.js';
import * as THREE from 'three';
import { furnitureModels } from './Furniture3D.js';
import { objectModels, OBJECT_SWAP } from './Objects3D.js';

const DIR = new URL('../models/', import.meta.url).href;
// nombre del arquetipo -> modelos (se elige uno por objeto, siempre el mismo) y cómo ajustarlo:
//   fit 'long': el lado largo del modelo = el de las cajas; 'height': la altura; turn: giro extra (rad)
// Colores de los contenedores (modelos) y su color de referencia, para elegir el más parecido
const CONT = ['rojo', 'azul', 'verde', 'gris', 'naranja'];
const CONT_RGB = [[0.55, 0.06, 0.04], [0.05, 0.16, 0.45], [0.06, 0.3, 0.1], [0.32, 0.35, 0.38], [0.85, 0.25, 0.05]];
const SWAP = {
    silo: { files: ['granja/Silo.obj'], fit: 'height' },
    windmill: { files: ['granja/Windmill.obj'], fit: 'height' },
    waterTower: { files: ['granja/WaterTower.obj'], fit: 'height' },
    // Almacén (models/almacen, hechos en Blender: estantería con cajas del Furniture Kit de Kenney, CC0)
    rackShelf: { files: ['almacen/estanteria.glb'], fit: 'long' },
    // (contenedor: modelo de Clint Chilcott en poly.pizza, coloreado y abierto en Blender; palés hechos en Blender)
    // (byColor: el modelo del color más parecido al de las cajas)
    shipContainer: { files: CONT.map(c => `almacen/contenedor_${c}.glb`), fit: 'long', byColor: true },
    shipContainerOpen: { files: CONT.map(c => `almacen/contenedor_${c}_abierto.glb`), fit: 'long', turn: Math.PI, double: true, byColor: true },   // (por dentro se ven las caras de atrás)
    shipContainerThru: { files: CONT.map(c => `almacen/contenedor_${c}_pasante.glb`), fit: 'long', double: true, byColor: true },
    // Fondo de Socavón (models/socavon, hechos en Blender)
    meteorito: { files: ['socavon/meteorito.glb'], fit: 'long' },
    meteorShard: { files: ['socavon/fragmento_1.glb', 'socavon/fragmento_2.glb'], fit: 'long' },
    fieldLab: { files: ['socavon/laboratorio.glb'], fit: 'long' },
    generator: { files: ['socavon/generador.glb'], fit: 'long' },
    probe: { files: ['socavon/instrumento.glb'], fit: 'height' },
    cableReel: { files: ['socavon/bobina.glb'], fit: 'long' },
    vigia: { files: ['@vigia'], fit: 'height' }, vigiaConsola: { files: ['@vigiaConsola'], fit: 'height' },   // (hechos por código: Vigia3D.js)
    pallet: { files: ['almacen/pale.glb'], fit: 'long' },
    palletStack: { files: ['almacen/pales_3.glb', 'almacen/pales_5.glb'], fit: 'long' },
};
Object.assign(SWAP, OBJECT_SWAP);   // (los de Objects3D.js: coches, bancos, farolas...; own: ya a su tamaño y en su sitio)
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
        const gltf = new GLTFLoader(), out = furnitureModels();   // (los muebles se modelan aquí mismo, sin archivos)
        for (const [k, md] of [...vigiaModels(), ...objectModels()]) out.set(k, md);
        const files = [...new Set(Object.values(SWAP).flatMap(s => s.files))].filter(f => !out.has(f));
        await Promise.all(files.map(async (f) => {
            try {
                let root;
                if (f.endsWith('.obj')) {
                    const base = f.replace(/\.obj$/, '');
                    const mtl = await new MTLLoader().setPath(DIR).loadAsync(base + '.mtl');
                    mtl.preload();
                    root = await new OBJLoader().setMaterials(mtl).setPath(DIR).loadAsync(f);
                } else root = (await gltf.loadAsync(DIR + f)).scene;
                const md = flatten(root);
                if (Object.values(SWAP).some(s => s.double && s.files.includes(f))) for (const p of md.parts) for (const m of [p.mat].flat()) m.side = THREE.DoubleSide;
                out.set(f, md);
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
// Piezas sueltas de muebles (it.mdl): el modelo, a su tamaño real, en el sitio y el giro de su caja
const FURN_CHUNK = 64, FURN_FAR = 110;   // (los muebles, por trozos de mapa y solo de cerca: están dentro de las casas)
const hash = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
// Grupos { name, items } de lo que se dibuja con modelo
function swapGroups(towns) {
    const elName = new Map();
    for (const e of towns.elements || []) elName.set(e.id, e.name);
    (towns.editsAdd || []).forEach((a, i) => { const src = towns.elements?.find(e => e.id === a.src); if (src) elName.set('add:' + i, src.name); });
    const groups = new Map();
    for (const list of towns.kit.items.values()) for (const it of list) {
        let key = null, name = null;
        if (it.mdl) { groups.set(it, { name: '@' + it.mdl, items: [it], one: it }); continue; }
        if (it.prop && SWAP[it.prop.name]) { key = it.prop; name = it.prop.name; }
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
    return { x: cx * ca + cz * sa, z: -cx * sa + cz * ca, y: y0, a, color: big[6], w: x1 - x0, d: z1 - z0, h: y1 - y0 };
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
// Qué modelo se dibuja por cada objeto y dónde: [{ file, md (modelo), m (matriz), g (grupo) }]
export function modelPlacements(towns, models) {
    const out = [];
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    for (const g of swapGroups(towns)) {
        if (g.one) {   // (pieza de mueble: tal cual, sin ajustar)
            const it = g.one, md = models.get(it.mdl);
            if (!md) continue;
            out.push({ file: it.mdl, md, m: m4.compose(p.set(it[0], it[1], it[2]), q.setFromAxisAngle(up, it[8] || 0), s.setScalar(it.mdlK || 1)).clone(), g });
            continue;
        }
        const sw = SWAP[g.name], f = frameOf(g.items);
        let fi = hash((g.id || '') + f.x.toFixed(1) + f.z.toFixed(1)) % sw.files.length;
        if (sw.byColor && typeof g.items[0][6] === 'string') {   // (color de la caja más parecido)
            const c = new THREE.Color(g.items[0][6]);
            let bd = Infinity;
            CONT_RGB.forEach((q, i) => { const d = (c.r - q[0]) ** 2 + (c.g - q[1]) ** 2 + (c.b - q[2]) ** 2; if (d < bd) { bd = d; fi = i; } });
        }
        if (sw.colors) {   // (el del color de su caja más grande)
            let bd = Infinity;
            for (const c of (sw.anyBox ? g.items.map(it => it[6]) : [f.color]).map(h => new THREE.Color(h))) sw.colors.forEach((h, i) => { const q = new THREE.Color(h), d = (c.r - q.r) ** 2 + (c.g - q.g) ** 2 + (c.b - q.b) ** 2; if (d < bd) { bd = d; fi = i; } });
        }
        const file = sw.files[fi], md = models.get(file);
        if (!md) continue;
        if (sw.own) {   // (a escala solo si el objeto se hizo más grande o más pequeño)
            const k = Math.max(f.w, f.d) / Math.max(md.size.x, md.size.z);
            out.push({ file, md, m: m4.compose(p.set(f.x, f.y, f.z), q.setFromAxisAngle(up, f.a), s.setScalar(Math.abs(k - 1) < 0.12 ? 1 : k)).clone(), g });
            continue;
        }
        // El lado largo del modelo con el lado largo de las cajas
        const boxLong = f.w >= f.d ? 'x' : 'z', mdLong = md.size.x >= md.size.z ? 'x' : 'z';
        const turn = (boxLong === mdLong ? 0 : Math.PI / 2) + (sw.turn || 0);
        const k = (sw.k || 1) * (sw.fit === 'height' ? f.h / Math.max(0.01, md.size.y) : Math.max(f.w, f.d) / Math.max(0.01, md.size.x, md.size.z));
        if (!(k > 0) || !isFinite(k)) continue;
        out.push({ file, md, m: m4.compose(p.set(f.x, f.y, f.z), q.setFromAxisAngle(up, f.a + turn), s.set(k, k, k)).clone(), g });
    }
    return out;
}
function placeModels(group, towns, models) {
    const hide = new Set(), batches = new Map();   // archivo -> [[matriz, grupo]]
    for (const { file: f, m, g } of modelPlacements(towns, models)) {
        const file = g.one ? f + '|' + Math.floor(g.one[0] / FURN_CHUNK) + ',' + Math.floor(g.one[2] / FURN_CHUNK) : f;
        if (!batches.has(file)) batches.set(file, []);
        batches.get(file).push([m, g]);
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
        const furn = file.includes('|'), flat = furn && list[0][1].one[4] < 0.3;
        for (const part of models.get(file.split('|')[0]).parts) {
            const mesh = new THREE.InstancedMesh(part.geo, part.mat, list.length);
            mesh.userData.items = list.map(([, g]) => g.items[0]);   // (el editor sabe qué ha pulsado)
            mesh.userData.model = models.get(file.split('|')[0]);   // (InstanceCull: una sola sombra para todas sus piezas)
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
                // (cuadros y alfombras: se van con su pared o su suelo, Towns3D.setPieceVisible)
                const q = !it.prop && it[12];
                if (q) {
                    (q._vis ||= []).push(v);
                    if (q.hp <= 0) { v[2] = mat.clone(); mesh.setMatrixAt(i, ZERO); }
                }
            });
            mesh.computeBoundingSphere();
            mesh.castShadow = !flat && !(furn && list[0][1].one[11]);   // (ni alfombras ni cuadros)
            mesh.receiveShadow = true;
            if (furn) mesh.userData.cullDist = FURN_FAR;
            else if (list.length && Math.max(md0(list).h, 0) < 3) mesh.userData.cullDist = 240;
            sub.add(mesh);
        }
    }
    group.add(sub);
}
const md0 = (list) => frameOf(list[0][1].items);

