// Naturaleza pequeña repartida por el mapa: matas, hierba, flores, tocones y troncos caídos (Ultimate
// Nature Pack de Quaternius, CC0, en models/naturaleza2). Es solo decoración: sin colisión, no la ve la
// IA y no se edita. Siempre sale igual (semilla fija) y solo se dibuja cerca de la cámara.
// Con ?naturaleza=antes no sale (para comparar con el aspecto anterior).
import * as THREE from 'three';
import { bushGeometry, foliageMaterial } from './Foliage3D.js';

const DIR = new URL('../models/naturaleza2/', import.meta.url).href;
const CHUNK = 64;          // metros
const VIEW = 110;          // a partir de aquí (cámara al centro del chunk) no se dibuja
const STEP = 0.3;          // separación de la rejilla de candidatos, en unidades de mapa (2,4 m)

// altura (o largo) en metros de cada modelo
const SIZE = {
    Grass: 0.55, Grass_Short: 0.35, Flowers: 0.55, Plant_1: 0.45, Plant_3: 0.5, Bush_1: 1.1, Bush_2: 1.0,
    BushBerries_1: 1.1, Bush_Snow_1: 1.0, CactusFlower_1: 0.8, TreeStump: 0.8, TreeStump_Moss: 0.8,
    TreeStump_Snow: 0.8, WoodLog: 2.8, WoodLog_Moss: 2.8, WoodLog_Snow: 2.8,
};
// Por bioma: probabilidad de que haya algo en cada casilla y qué (repetido = más frecuente)
const MIX = {
    GRASS: { p: 0.17, of: ['Grass', 'Grass', 'Grass_Short', 'Grass_Short', 'Grass_Short', 'Flowers', 'Plant_1', 'Plant_3', 'Bush_1', 'Bush_2'] },
    FOREST: { p: 0.24, of: ['Grass', 'Grass', 'Grass_Short', 'Plant_1', 'Plant_1', 'Plant_3', 'Bush_1', 'Bush_2', 'BushBerries_1', 'TreeStump_Moss', 'WoodLog_Moss'] },
    DRY: { p: 0.09, of: ['Grass', 'Grass', 'Grass_Short', 'Grass_Short', 'Bush_2', 'WoodLog', 'TreeStump'] },
    SNOW: { p: 0.025, of: ['Bush_Snow_1', 'Bush_Snow_1', 'TreeStump_Snow', 'WoodLog_Snow'] },
    SAND: { p: 0.02, of: ['CactusFlower_1', 'CactusFlower_1', 'Grass_Short'] },
};

export async function createDecor(scene, { towns, vegetation, groundAt, terrainAt, biomeAt, roadAt, isWaterAt, BIOME, S, HALF }) {
    if (new URLSearchParams(location.search).get('naturaleza') === 'antes') return null;
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const loader = new GLTFLoader(), models = {};
    await Promise.all(Object.keys(SIZE).map(async (name) => {
        try {
            const gltf = await loader.loadAsync(`${DIR}${name}.glb`);
            let mesh = null;
            gltf.scene.traverse(o => { if (o.isMesh) mesh = o; });
            const geo = mesh.geometry;
            geo.computeBoundingBox();
            const b = geo.boundingBox, size = b.getSize(new THREE.Vector3());
            const k = SIZE[name] / (name.startsWith('WoodLog') ? Math.max(size.x, size.z) : size.y);
            geo.translate(-(b.min.x + b.max.x) / 2, -b.min.y, -(b.min.z + b.max.z) / 2).scale(k, k, k);
            models[name] = { geo, mat: mesh.material };
        } catch (e) { console.warn('[Decoración] No se pudo cargar', name, e); }
    }));

    // Matas redondas del mismo estilo que los árboles (Foliage3D.js)
    const bush = (name, i, ramp) => { models[name] = { geo: bushGeometry(i, ramp), mat: foliageMaterial('round') }; };
    bush('Bush_1', 0); bush('Bush_2', 1); bush('BushBerries_1', 0, ['#2c6b45', '#46a05c', '#9adf74']); bush('Bush_Snow_1', 1, ['#5f9a86', '#cfe6f2', '#ffffff']);

    const names = Object.fromEntries(Object.entries(BIOME).map(([n, v]) => [v, n]));
    let seed = 5150;
    const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const chunks = new Map();   // "cx,cz" -> { nombre -> [matrices] }
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    for (let gy = 0.5; gy < 99.5; gy += STEP) for (let gx = 0.5; gx < 99.5; gx += STEP) {
        const mx = gx + (rand() - 0.5) * STEP, my = gy + (rand() - 0.5) * STEP, r = rand(), r2 = rand(), r3 = rand(), r4 = rand();
        const mix = MIX[names[biomeAt(mx, my)]];
        if (!mix || r >= mix.p) continue;
        if (towns.isOccupied(mx, my) || roadAt(mx, my) || isWaterAt(mx, my) || terrainAt(mx, my) < 0.4) continue;
        // En laderas fuertes no (ahí el suelo es roca)
        if (Math.abs(groundAt(mx + 0.2, my) - groundAt(mx - 0.2, my)) + Math.abs(groundAt(mx, my + 0.2) - groundAt(mx, my - 0.2)) > 3) continue;
        const name = mix.of[Math.floor(r2 * mix.of.length)];
        if (!models[name]) continue;
        const x = mx * S - HALF, z = my * S - HALF, cx = Math.floor((x + HALF) / CHUNK), cz = Math.floor((z + HALF) / CHUNK), key = cx + ',' + cz;
        if (!chunks.has(key)) chunks.set(key, { x: -HALF + (cx + 0.5) * CHUNK, z: -HALF + (cz + 0.5) * CHUNK, sets: {} });
        const c = chunks.get(key), sc = 0.75 + r3 * 0.6;
        m.compose(p.set(x - c.x, groundAt(mx, my) - 0.05, z - c.z), q.setFromAxisAngle(up, r4 * Math.PI * 2), s.set(sc, sc, sc));
        (c.sets[name] || (c.sets[name] = [])).push(m.clone());
    }

    const group = new THREE.Group();
    group.name = 'decor';
    let total = 0;
    for (const c of chunks.values()) {
        const near = new THREE.Group();
        for (const [name, list] of Object.entries(c.sets)) {
            const mesh = new THREE.InstancedMesh(models[name].geo, models[name].mat, list.length);
            list.forEach((mat, i) => mesh.setMatrixAt(i, mat));
            mesh.receiveShadow = true;
            mesh.computeBoundingSphere();
            near.add(mesh);
            total += list.length;
        }
        // THREE.LOD: cerca, las matas; lejos, nada
        const lod = new THREE.LOD();
        lod.position.set(c.x, 0, c.z);
        lod.addLevel(near, 0);
        lod.addLevel(new THREE.Object3D(), VIEW);
        group.add(lod);
    }
    scene.add(group);
    console.info(`[Decoración] ${total} matas, flores y troncos`);
    return group;
}
