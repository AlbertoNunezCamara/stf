// Vegetación (árboles, cactus y rocas) con THREE.InstancedMesh, leída de un JSON con la posición, la
// rotación y la escala de cada ejemplar. Los ejemplares se reparten en chunks de CHUNK_SIZE×CHUNK_SIZE m
// alineados con el mapa; cada chunk tiene su caja envolvente y antes de cada render se ocultan los que
// quedan fuera del frustum de la cámara (y, para piezas pequeñas, los que están demasiado lejos). Los
// chunks lejanos usan modelos de pocos polígonos (LOD).
//
// Formato de data/vegetacion.json:
// {
//   "version": 1,
//   "units": "m",               // metros del mundo: x hacia el este, z hacia el sur, origen en el centro del mapa
//   "snapToGround": true,       // true: la altura (y) se recalcula con el terreno al cargar
//   "instances": [
//     { "type": "pine", "position": [x, y, z], "rotation": 1.57, "scale": [1.1, 1.25, 1.1] },
//     { "type": "rock", "position": [x, y, z], "rotation": [0, 2.1, 0], "scale": 1.4 }
//   ]
// }
//  - type: pine, snowPine, round, cactus o rock
//  - position: pie del ejemplar (se apoya en lo más bajo de su base y se entierra un poco: footY)
//  - rotation: radianes; un número gira sobre el eje Y, un array [x, y, z] es un Euler XYZ
//  - scale: un número (uniforme) o [x, y, z]
//
// Dentro del juego cada ejemplar es [mx, my, y, sx, sy, sz, rx, ry, rz] (mx, my en unidades de mapa
// 0-100); la IA (World.js) usa los 5 primeros.
import * as THREE from 'three';
import { foliageVariants, wind } from './Foliage3D.js';
import { loadRocks, rockGeometry, rockMaterial, ROCKS } from './Rocks3D.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const VEGETATION_URL = 'data/vegetacion.json';
export const CHUNK_SIZE = 128;          // metros por lado de cada chunk
export const VEGETATION_TYPES = ['pine', 'snowPine', 'round', 'cactus', 'rock'];
const BURY = 0.35;
// Pie de cada ejemplar: el punto más bajo del terreno bajo su base (en las pendientes, el lado de abajo
// no queda en el aire) y algo enterrado: los árboles BURY m y las rocas un cuarto de su altura.
const FOOT = { pine: 0.9, snowPine: 0.9, round: 0.9, cactus: 0.5, rock: 1.5 };   // radio de la base (m, escala 1)
function footY(env, type, mx, my, y, sx, sy, sz) {
    if (!env.groundAt) return y - BURY;
    const r = (FOOT[type] || 0.8) * Math.max(sx, sz) / (2 * env.half / 100);   // en unidades de mapa
    let low = y;
    for (let a = 0; a < 8; a++) low = Math.min(low, env.groundAt(mx + Math.cos(a * Math.PI / 4) * r, my + Math.sin(a * Math.PI / 4) * r));
    return Math.max(low, y - 2.5) - (type === 'rock' ? 0.25 * 2.2 * sy : BURY);
}
const SHADOW_MARGIN = 12;               // las sombras salen del chunk: se amplía la caja al recortar
export const LOD_DIST = 160;                  // a partir de aquí (distancia de la cámara a la caja del chunk), modelos simples

// ---------- JSON <-> ejemplares ----------
// env: { toWorldX, toWorldZ, toMapX, toMapZ, groundAt }
export async function fetchVegetationJSON(url = VEGETATION_URL) {
    try {
        const r = await fetch(url, { cache: 'no-cache' });
        if (!r.ok) return null;
        return await r.json();
    } catch (e) {
        console.warn(`[Vegetación] No se pudo leer ${url}:`, e);
        return null;
    }
}

export function itemsFromJSON(json, env) {
    const items = Object.fromEntries(VEGETATION_TYPES.map(t => [t, []]));
    const snap = json.snapToGround !== false;
    let skipped = 0;
    for (const it of json.instances || []) {
        const list = items[it.type];
        const p = it.position;
        if (!list || !Array.isArray(p) || p.length < 3) { skipped++; continue; }
        const mx = env.toMapX(p[0]), my = env.toMapZ(p[2]);
        if (mx < 0 || my < 0 || mx > 100 || my > 100) { skipped++; continue; }
        const s = it.scale ?? 1, [sx, sy, sz] = Array.isArray(s) ? s : [s, s, s];
        const r = it.rotation ?? 0, [rx, ry, rz] = Array.isArray(r) ? r : [0, r, 0];
        list.push([mx, my, snap ? env.groundAt(mx, my) : p[1], sx, sy, sz, rx, ry, rz]);
    }
    if (skipped) console.warn(`[Vegetación] ${skipped} ejemplares del JSON ignorados (tipo desconocido o fuera del mapa)`);
    return items;
}

const r2 = (v) => Math.round(v * 100) / 100, r3 = (v) => Math.round(v * 1000) / 1000;
export function itemsToJSON(items, env) {
    const instances = [];
    for (const type of VEGETATION_TYPES) for (const [mx, my, y, sx, sy, sz, rx, ry, rz] of items[type] || []) {
        instances.push({
            type,
            position: [r2(env.toWorldX(mx)), r2(y), r2(env.toWorldZ(my))],
            rotation: rx || rz ? [r3(rx), r3(ry), r3(rz)] : r3(ry),
            scale: sx === sy && sy === sz ? r3(sx) : [r3(sx), r3(sy), r3(sz)],
        });
    }
    return { version: 1, units: 'm', snapToGround: true, instances };
}

// Texto del JSON con un ejemplar por línea (fácil de editar y de comparar)
export function stringifyVegetation(json) {
    const { instances, ...head } = json;
    const top = JSON.stringify(head, null, 2).slice(0, -2);
    return `${top},\n  "instances": [\n${instances.map(i => '    ' + JSON.stringify(i)).join(',\n')}\n  ]\n}\n`;
}

// ---------- Modelos ----------
function hash(i, salt) {
    let h = (i * 374761393 + salt * 668265263) | 0;
    h = (h ^ (h >>> 13)) * 1274126177 | 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
const pick = (list) => (i, salt) => list[Math.floor(hash(i, salt) * list.length)];

// Cada tipo: partes [geometría, material, colores por ejemplar o null] con la misma matriz por ejemplar;
// cullDist > 0 oculta el tipo en los chunks más lejanos que esa distancia. lod: versión de pocos
// polígonos para los chunks a más de LOD_DIST, [geometría, material, parte de la que toma los colores].
function buildModels() {
    // Sin tapas: la de abajo queda enterrada y la de arriba dentro de la copa
    const trunkGeo = new THREE.CylinderGeometry(0.3, 0.5, 2.6, 7, 1, true).translate(0, 1.3, 0);
    const trunkLow = new THREE.CylinderGeometry(0.3, 0.5, 2.6, 4, 1, true).translate(0, 1.3, 0);
    const trunkMat = new THREE.MeshStandardMaterial({ color: '#6b4423', roughness: 0.9 });
    const white = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85, flatShading: true });
    const soft = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.8 });

    // Pinos: varios pisos de ramas
    const pineGeo = mergeGeometries([
        new THREE.ConeGeometry(2.4, 4.2, 8).translate(0, 3.6, 0),
        new THREE.ConeGeometry(1.9, 3.6, 8).translate(0, 5.6, 0),
    ]);
    const pineTop = new THREE.ConeGeometry(1.3, 3.0, 8).translate(0, 7.6, 0);
    const greens = pick(['#2f6b2a', '#2a5f26', '#3a7a31']);
    // Copa "de brócoli": varias bolas fusionadas (la central más redonda; 160 triángulos en total)
    const crownGeo = mergeGeometries([
        new THREE.IcosahedronGeometry(2.2, 1).translate(0, 4.6, 0),
        new THREE.IcosahedronGeometry(1.6, 0).translate(1.5, 4.0, 0.4),
        new THREE.IcosahedronGeometry(1.6, 0).translate(-1.3, 4.1, -0.6),
        new THREE.IcosahedronGeometry(1.5, 0).translate(0.2, 4.2, 1.5),
        new THREE.IcosahedronGeometry(1.4, 0).translate(-0.3, 5.9, -0.4),
    ]);
    const cactusGeo = new THREE.CylinderGeometry(0.4, 0.45, 3.4, 6).translate(0, 1.7, 0);
    const armGeo = new THREE.CylinderGeometry(0.25, 0.25, 1.4, 6).translate(0.65, 2.3, 0);
    const rockGeo = new THREE.DodecahedronGeometry(1.4, 0).scale(1.3, 0.8, 1);
    const cactusGreen = () => '#4d7c3a';
    // LOD lejano: pino de 5 lados (30 triángulos en vez de 62) y copa de una sola bola (20 en vez de 160)
    const pineLow = mergeGeometries([
        new THREE.ConeGeometry(2.4, 4.2, 5).translate(0, 3.6, 0),
        new THREE.ConeGeometry(1.9, 3.6, 5).translate(0, 5.6, 0),
    ]);
    const pineTopLow = new THREE.ConeGeometry(1.3, 3.0, 5).translate(0, 7.6, 0);
    const crownLow = new THREE.IcosahedronGeometry(2.5, 0).scale(1.25, 0.95, 1.2).translate(0, 4.7, 0);
    const pineLod = [[trunkLow, trunkMat, 0], [pineLow, white, 1], [pineTopLow, white, 2]];

    return {
        pine: { parts: [[trunkGeo, trunkMat, null], [pineGeo, white, greens], [pineTop, white, greens]], lod: pineLod },
        snowPine: { parts: [[trunkGeo, trunkMat, null], [pineGeo, white, () => '#2b5a3a'], [pineTop, white, pick(['#e8eef3', '#f8fafc', '#dfe7ee'])]], lod: pineLod },
        round: { parts: [[trunkGeo, trunkMat, null], [crownGeo, soft, pick(['#4f9e3a', '#5cae45', '#3f8a35', '#7cb342'])]], lod: [[trunkLow, trunkMat, 0], [crownLow, soft, 1]] },
        cactus: { parts: [[cactusGeo, white, cactusGreen], [armGeo, white, cactusGreen]], cullDist: 200 },
        rock: { parts: [[rockGeo, white, pick(['#8d8a83', '#7c7a74', '#a19d94'])]], cullDist: 200 },
    };
}

// ---------- Modelos detallados ----------
// Se usan en los chunks cercanos (a menos de LOD_DIST); de lejos siguen los modelos simples de arriba.
// Cada ejemplar elige una variante al azar (fija). Se escalan a la altura (o anchura) indicada, así la
// colisión y los huecos no cambian.
// Packs (en la dirección, ?naturaleza=...):
//   (nada)  árboles hechos por código (Foliage3D.js), cactus del Ultimate Nature Pack y rocas esculpidas (Rocks3D.js)
//   pack2   Ultimate Nature Pack entero (naturaleza2, Quaternius, CC0)
//   antes   Stylized Nature MegaKit (naturaleza, Quaternius, CC0)
const PACK = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('naturaleza') : null;
export const NATURE_PACK = PACK === 'antes' || PACK === 'pack2' ? PACK : 'nuevo';
const dir = (d) => new URL(`../models/${d}/`, import.meta.url).href;
const glbs = (d, name, ...n) => n.map(i => ({ dir: d, file: `${name}_${i}.glb` }));
const DETAIL = NATURE_PACK === 'antes' ? {
    pine: { specs: glbs('naturaleza', 'pino', 1, 2, 3), height: 9.6 },
    snowPine: { specs: glbs('naturaleza', 'pino', 1, 2, 3), height: 9.6, leafTint: '#cfdde4' },
    round: { specs: glbs('naturaleza', 'arbol', 1, 2, 3), height: 7.6 },
    rock: { specs: glbs('naturaleza', 'roca', 1, 2, 3), width: 3.4, bright: 1.35 },
} : {
    ...(NATURE_PACK === 'pack2' ? {
    pine: { specs: glbs('naturaleza2', 'PineTree', 1, 2, 3, 4, 5), height: 9.6 },
    snowPine: { specs: glbs('naturaleza2', 'PineTree_Snow', 1, 2, 3), height: 9.6 },
    round: { specs: [...glbs('naturaleza2', 'CommonTree', 1, 2, 3, 4), ...glbs('naturaleza2', 'BirchTree', 1, 3)], height: 7.4 } } : {}),
    cactus: { specs: glbs('naturaleza2', 'Cactus', 1, 2, 4), height: 3.6 },
    ...(NATURE_PACK === 'pack2' ? { rock: { specs: [...glbs('naturaleza2', 'Rock', 3, 4, 6), ...glbs('naturaleza2', 'Rock_Moss', 3, 5), ...glbs('naturaleza2', 'Rock_Snow', 3, 5, 6).map(s => ({ ...s, snow: true }))], width: 3.2 } } : {}),
};
let detailPromise = null;

// Geometrías de un nodo (o de todo el GLB) con su transformación aplicada, una por material
function nodeParts(gltf, name, d) {
    const root = name ? gltf.scene.getObjectByName(name) : gltf.scene;
    if (!root) return [];
    gltf.scene.updateMatrixWorld(true);
    const byMat = new Map();
    root.traverse(o => {
        if (!o.isMesh) return;
        const g = o.geometry.clone().applyMatrix4(o.matrixWorld);
        for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) g.deleteAttribute(k);
        if (!g.attributes.uv && !g.attributes.color) return;
        if (!byMat.has(o.material)) byMat.set(o.material, []);
        byMat.get(o.material).push(g);
    });
    const parts = [];
    for (const [mat, geos] of byMat) {
        const geo = geos.length > 1 ? mergeGeometries(geos.map(g => g.index ? g.toNonIndexed() : g)) : geos[0];
        if (!geo) continue;
        const m = mat.clone();
        m.vertexColors = !!geo.attributes.color;   // (sin color de vértice, vertexColors daría negro)
        // Hojas: recorte por alfa (sin transparencia: no hay que ordenar miles de copas)
        const leaf = m.transparent || m.alphaTest > 0 || m.alphaMode === 'BLEND' || /leaf|leaves/i.test(m.name);
        if (leaf) {
            m.transparent = false; m.alphaTest = m.alphaTest || 0.5; m.depthWrite = true; m.side = THREE.DoubleSide;
            if (d.leafTint) m.color.set(d.leafTint);
        }
        m.roughness = Math.max(m.roughness ?? 0.9, 0.8); m.metalness = 0;
        if (d.bright) m.color.multiplyScalar(d.bright);   // (la textura de las rocas es muy oscura)
        parts.push([geo, m, null]);
    }
    return parts;
}
const unionBox = (parts) => { const b = new THREE.Box3(); for (const [geo] of parts) { geo.computeBoundingBox(); b.union(geo.boundingBox); } return b; };

// { tipo: [{ parts, box, snow }] } (o null si no se pudieron cargar)
export function loadDetailModels() {
    if (detailPromise) return detailPromise;
    detailPromise = (async () => {
        const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
        const loader = new GLTFLoader();
        const files = {};
        const urls = new Set(Object.values(DETAIL).flatMap(d => d.specs.map(s => dir(s.dir) + s.file)));
        await Promise.all([...urls].map(async u => {
            try { files[u] = await loader.loadAsync(u); } catch (e) { console.warn('[Vegetación] No se pudo cargar', u, e); }
        }));
        const out = {};
        for (const [type, d] of Object.entries(DETAIL)) {
            const vars = [];
            for (const sp of d.specs) {
                const gltf = files[dir(sp.dir) + sp.file];
                if (!gltf) continue;
                const parts = nodeParts(gltf, sp.node, d);
                if (!parts.length) continue;
                // Escala: a la altura (o anchura) de los modelos simples, con el pie en y = 0
                const box = unionBox(parts), size = box.getSize(new THREE.Vector3());
                const h = sp.height || d.height, w = sp.width || d.width;
                const k = h ? h / size.y : w / Math.max(size.x, size.z);
                const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2;
                for (const [geo] of parts) { geo.translate(-cx, -box.min.y, -cz).scale(k, k, k); geo.computeBoundingBox(); geo.computeBoundingSphere(); }
                vars.push({ parts, box: unionBox(parts), snow: !!(sp.snow || d.snow?.includes(sp.file)) });
            }
            if (vars.length) out[type] = vars;
        }
        if (NATURE_PACK === 'nuevo') {
            Object.assign(out, foliageVariants());
            if (await loadRocks()) out.rock = rockVariants();
        }
        return Object.keys(out).length ? out : null;
    })().catch(e => { console.warn('[Vegetación] Sin modelos detallados:', e); return null; });
    return detailPromise;
}

// Rocas esculpidas (Rocks3D.js): de piedra (y unas pocas con musgo), nevadas o de desierto según dónde estén
function rockVariants() {
    const tones = { stone: ['#ffffff', '#ece7dd', '#f4f6f8'], moss: ['#ffffff', '#ece7dd', '#f4f6f8'], snow: ['#ffffff', '#e8edf6', '#f3f3f3'], desert: ['#ffc59f', '#f5b78f', '#ffd0ac'] };
    return ['stone', 'moss', 'snow', 'desert'].flatMap(kind => ROCKS.map(n => {
        const [near, far] = rockGeometry(n), mat = rockMaterial(kind), tone = pick(tones[kind]);
        return { parts: [[near, mat, tone]], lod: [[far, mat, 0]], box: near.boundingBox.clone(), snow: kind === 'snow', desert: kind === 'desert', moss: kind === 'moss' };
    }));
}

// ---------- Sistema de vegetación ----------
let sharedModels = null;
const _zero = new THREE.Matrix4().makeScale(0, 0, 0);   // (instancia oculta: árbol o roca roto)
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(),
    _s = new THREE.Vector3(), _c = new THREE.Color(), _box = new THREE.Box3(), _proj = new THREE.Matrix4();

// Variante de un ejemplar (siempre la misma) y su sitio, giro y escala (en _m4)
function variantOf(detail, type, list, i, env) {
    const variants = detail[type], own = detail[list[i][9]];   // (own: variante pedida, los cerezos)
    const mossy = hash(i, 61) < 0.14, plain = variants.filter(v => !v.snow && !v.desert && (v.moss == null || v.moss === mossy)), snowy = variants.filter(v => v.snow), desert = variants.filter(v => v.desert);
    if (!own && desert.length && env.isDesert?.(list[i][0], list[i][1])) return desert[Math.floor(hash(i, 99) * desert.length)];
    const set = own ? own : snowy.length && env.isSnow?.(list[i][0], list[i][1]) ? snowy : plain.length ? plain : variants;
    return set[Math.floor(hash(i, 99) * set.length)];
}
function placeItem(env, type, [mx, my, y, sx, sy, sz, rx = 0, ry = 0, rz = 0]) {
    _p.set(env.toWorldX(mx), footY(env, type, mx, my, y, sx, sy, sz), env.toWorldZ(my));
    _q.setFromEuler(_e.set(rx, ry, rz));
    return _m4.compose(_p, _q, _s.set(sx, sy, sz));
}
// Cada ejemplar con lo suyo que para las balas (roca o cactus enteros; de los árboles, el tronco y las ramas):
// [{ geos, m, it }], con el mismo modelo y el mismo sitio con que se dibuja (ShotLine.js)
export function vegetationShapes(items, env, detail) {
    const simple = sharedModels || (sharedModels = buildModels()), out = [], solids = new Map();
    const solid = (parts, key) => {
        if (!solids.has(key)) solids.set(key, parts.map(([geo, mat]) => {
            if (geo.userData.trunk) { const g = geo.clone(); g.setDrawRange(0, geo.userData.trunk); return g; }
            return mat.alphaTest > 0 ? null : geo;
        }).filter(Boolean));
        return solids.get(key);
    };
    for (const type of VEGETATION_TYPES) (items[type] || []).forEach((it, i, list) => {
        const v = detail && detail[type] ? variantOf(detail, type, list, i, env) : null;
        const parts = v ? v.parts : type === 'cactus' || type === 'rock' ? simple[type].parts : simple[type].parts.slice(0, 1);
        out.push({ geos: solid(parts, v || type), m: placeItem(env, type, it).toArray(), it });
    });
    return out;
}

export class VegetationSystem {
    // items: { tipo: [[mx, my, y, sx, sy, sz, rx, ry, rz], ...] }; env: { toWorldX, toWorldZ, half };
    // detail: modelos detallados para de cerca (loadDetailModels) o null
    constructor(scene, items, env, detail = null) {
        this.group = new THREE.Group();
        this.group.name = 'vegetation';
        this.chunks = new Map();     // "cx,cz" -> { box, cullBox, groups: [{ cullDist, meshes }] }
        this.frustum = new THREE.Frustum();
        this.stats = { chunks: 0, visibleChunks: 0, instances: 0 };
        const models = sharedModels || (sharedModels = buildModels());

        for (const type of VEGETATION_TYPES) {
            const list = items[type] || [], model = models[type];
            if (!list.length) continue;
            const variants = detail && detail[type] ? detail[type] : null;
            // Caja del modelo (todas las partes) para la caja de cada chunk
            const modelBox = new THREE.Box3();
            for (const [geo] of model.parts) { geo.computeBoundingBox(); modelBox.union(geo.boundingBox); }
            // Reparto por chunks (rejilla desde la esquina noroeste del mapa)
            const byChunk = new Map();
            list.forEach((it, i) => {
                const cx = Math.floor((env.toWorldX(it[0]) + env.half) / CHUNK_SIZE), cz = Math.floor((env.toWorldZ(it[1]) + env.half) / CHUNK_SIZE);
                const key = cx + ',' + cz;
                if (!byChunk.has(key)) byChunk.set(key, []);
                byChunk.get(key).push(i);
            });
            for (const [key, idxAll] of byChunk) {
                const chunk = this.chunk(key);
                // Con modelos detallados: un grupo por variante (cada ejemplar, la suya siempre; en la
                // nieve, una nevada si el tipo las tiene)
                let sets = [{ v: null, idx: idxAll }];
                if (variants) {
                    const byVariant = new Map();
                    for (const i of idxAll) {
                        const v = variantOf(detail, type, list, i, env);
                        if (!byVariant.has(v)) byVariant.set(v, []);
                        byVariant.get(v).push(i);
                    }
                    sets = [...byVariant].map(([v, idx]) => ({ v, idx }));
                }
                for (const { v, idx } of sets) {
                    const make = (geo, mat, name) => {
                        const m = new THREE.InstancedMesh(geo, mat, idx.length);
                        m.castShadow = m.receiveShadow = true;
                        m.name = name;
                        return m;
                    };
                    const parts = v ? v.parts : model.parts;
                    const box = v ? v.box.clone().union(modelBox) : modelBox;
                    const meshes = parts.map(([geo, mat]) => make(geo, mat, `veg:${type}:${key}`));
                    // Lejos: con variantes, el modelo simple (sus propios colores, la matriz compartida);
                    // sin ellas, el LOD de pocos polígonos que comparte matrices y colores con la parte de origen
                    const far = v ? (v.lod || model.lod || model.parts.map((p, pi) => [p[0], p[1], pi])) : (model.lod || []);
                    const lod = far.map(([geo, mat, src]) => {
                        const m = make(geo, mat, `veg:${type}:${key}:lod`);
                        m.visible = false;
                        return { m, src };
                    });
                    idx.forEach((i, k) => {
                        placeItem(env, type, list[i]);   // (en _m4)
                        chunk.box.union(_box.copy(box).applyMatrix4(_m4));
                        // Para romperlo (World.js): el LOD comparte instanceMatrix con estas mallas
                        // (en todas las vistas que hay a la vez; si ya está roto, se crea oculto)
                        const it = list[i], vs = meshes.map(m => [m, k]), dead = it._ob && !it._ob.alive;
                        it.vis = (it.vis || []).filter(u => u[0].parent && !meshes.includes(u[0])).concat(vs);
                        if (dead) vs.forEach(vv => { vv.orig = Float32Array.from(_m4.elements); });
                        meshes.forEach((mesh, mi) => {
                            mesh.setMatrixAt(k, dead ? _zero : _m4);
                            const color = parts[mi][2];
                            if (color) mesh.setColorAt(k, _c.set(color(i, mi + 1)).multiplyScalar(0.85 + hash(i, mi + 7) * 0.3));
                        });
                        if (v) lod.forEach(({ m, src }) => {
                            const color = (v.lod ? v : model).parts[src][2];
                            if (color) m.setColorAt(k, _c.set(color(i, src + 1)).multiplyScalar(0.85 + hash(i, src + 7) * 0.3));
                        });
                    });
                    meshes.forEach(m => { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; this.group.add(m); });
                    const lodMeshes = lod.map(({ m, src }) => {
                        m.instanceMatrix = meshes[v ? 0 : src].instanceMatrix;
                        if (!v) m.instanceColor = meshes[src].instanceColor;
                        else if (m.instanceColor) m.instanceColor.needsUpdate = true;
                        this.group.add(m);
                        return m;
                    });
                    chunk.groups.push({ cullDist: model.cullDist || 0, meshes, lod: lodMeshes });
                    this.stats.instances += idx.length;
                }
            }
        }
        // Three.js también recorta cada malla con la esfera de su chunk, y así la pasada de sombras solo
        // dibuja los chunks que caen dentro de la cámara de la sombra
        for (const chunk of this.chunks.values()) {
            chunk.cullBox.copy(chunk.box).expandByVector(_p.set(SHADOW_MARGIN, 0, SHADOW_MARGIN));
            const sphere = chunk.box.getBoundingSphere(new THREE.Sphere());
            for (const g of chunk.groups) for (const m of g.meshes.concat(g.lod)) m.boundingSphere = sphere;
        }
        this.stats.chunks = this.chunks.size;
        scene.add(this.group);

        // Recorte antes de cada render (también antes de la pasada de sombras, que así no paga lo oculto).
        // El gancho se pone una vez y usa el sistema actual (el editor lo reconstruye)
        const hooked = !!scene.userData.vegetation;
        scene.userData.vegetation = this;
        if (!hooked) {
            const prev = scene.onBeforeRender;
            scene.onBeforeRender = (renderer, sc, camera, ...rest) => {
                if (prev) prev.call(scene, renderer, sc, camera, ...rest);
                scene.userData.vegetation.update(camera);
            };
        }
    }

    dispose() {
        this.group.removeFromParent();
        for (const m of this.group.children) m.dispose();
    }

    // ¿Tiene esa malla un modelo simple para de lejos? (InstanceCull.js)
    hasLod(mesh) {
        if (!this._withLod) { this._withLod = new Set(); for (const c of this.chunks.values()) for (const g of c.groups) if (g.lod.length) g.meshes.forEach(m => this._withLod.add(m)); }
        return this._withLod.has(mesh);
    }

    chunk(key) {
        if (!this.chunks.has(key)) this.chunks.set(key, { key, box: new THREE.Box3(), cullBox: new THREE.Box3(), groups: [] });
        return this.chunks.get(key);
    }

    update(camera) {
        this.frustum.setFromProjectionMatrix(_proj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
        wind.value = (performance.now() / 1000) % 3600;
        const cam = camera.position;
        let visible = 0;
        for (const chunk of this.chunks.values()) {
            const inView = this.frustum.intersectsBox(chunk.cullBox);
            if (inView) visible++;
            const dist = inView ? chunk.box.distanceToPoint(cam) : Infinity;
            for (const g of chunk.groups) {
                const v = inView && (!g.cullDist || dist < g.cullDist), far = g.lod.length > 0 && dist > LOD_DIST;
                for (const m of g.meshes) m.visible = v && !far;
                for (const m of g.lod) m.visible = v && far;
            }
        }
        this.stats.visibleChunks = visible;
    }
}
