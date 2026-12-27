// Naturaleza pequeña repartida por el mapa: matas, hierba, flores, helechos, tocones y troncos caídos,
// hechos por código (Foliage3D.decorGeometry). Es solo decoración: sin colisión, no la ve la
// IA y no se edita. Siempre sale igual (semilla fija) y solo se dibuja cerca de la cámara.
// Con ?naturaleza=antes no sale (para comparar con el aspecto anterior).
import * as THREE from 'three';
import { bushGeometry, foliageMaterial, decorGeometry, DECOR_NAMES } from './Foliage3D.js';

const VIEW = 150;          // a partir de aquí no se dibuja
const STEP = 0.3;          // separación de la rejilla de candidatos, en unidades de mapa (2,4 m)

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
    const models = {};
    for (const name of DECOR_NAMES) models[name] = { geo: decorGeometry(name), mat: foliageMaterial('round') };

    // Matas redondas del mismo estilo que los árboles (Foliage3D.js)
    const bush = (name, i, ramp) => { models[name] = { geo: bushGeometry(i, ramp), mat: foliageMaterial('round') }; };
    bush('Bush_1', 0); bush('Bush_2', 1); bush('BushBerries_1', 0, ['#2c6b45', '#46a05c', '#9adf74']); bush('Bush_Snow_1', 1, ['#5f9a86', '#cfe6f2', '#ffffff']);

    const names = Object.fromEntries(Object.entries(BIOME).map(([n, v]) => [v, n]));
    let seed = 5150;
    const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const sets = {};   // nombre -> [matrices]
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
        const sc = 0.75 + r3 * 0.6;
        m.compose(p.set(mx * S - HALF, groundAt(mx, my) - 0.05, my * S - HALF), q.setFromAxisAngle(up, r4 * Math.PI * 2), s.set(sc, sc, sc));
        (sets[name] || (sets[name] = [])).push(m.clone());
    }

    // Una malla por modelo con todas las del mapa; de ellas, InstanceCull.js dibuja solo las que se ven a menos de VIEW
    const group = new THREE.Group();
    group.name = 'decor';
    const pieces = scene.userData.pieces || (scene.userData.pieces = new Set());
    let total = 0;
    for (const [name, list] of Object.entries(sets)) {
        const mesh = new THREE.InstancedMesh(models[name].geo, models[name].mat, list.length);
        list.forEach((mat, i) => mesh.setMatrixAt(i, mat));
        mesh.receiveShadow = true;
        mesh.userData.far = VIEW;
        mesh.addEventListener('dispose', () => pieces.delete(mesh));
        group.add(mesh); pieces.add(mesh);
        total += list.length;
    }
    scene.add(group);
    console.info(`[Decoración] ${total} matas, flores y troncos`);
    return group;
}
