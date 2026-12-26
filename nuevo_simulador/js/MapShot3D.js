// Foto del mundo 3D para los mapas en 2D: desde arriba y algo inclinada hacia el sur, así que de cada casa se ven el
// tejado y la fachada. El suelo (altura 0) cae en su sitio exacto del mapa y lo alto sube MAP_LIFT por metro, igual
// que los marcadores (PlayView.mapLift). Se hace una vez y se guarda como imagen.
import * as THREE from 'three';
import { buildWorld3D, S, HALF } from './Terrain3D.js';
import { Atmosphere } from './Atmosphere3D.js';
import { createDecor } from './Decor3D.js';

export const MAP_LIFT = 0.06;   // unidades de mapa que sube cada metro de altura
export const MAP_TOP = 6;       // unidades de margen al norte, para lo alto que queda pegado al borde

// Cámara oblicua para el cuadro de lado `side` (metros) con centro (cx, cz)
function obliqueCamera(cx, cz, side) {
    const cam = new THREE.PerspectiveCamera(), t = MAP_LIFT * S, k = 2 / side;
    // (cerca: así todo sale con el detalle de cerca)
    cam.position.set(cx, 130, cz + 130 * t); cam.lookAt(cx, 0, cz); cam.updateMatrixWorld(true);
    // mundo -> pantalla: x a la derecha, z hacia abajo, la altura hacia arriba; delante, lo más alto
    const M = new THREE.Matrix4().set(k, 0, 0, -cx * k, 0, k * t, -k, cz * k, 0, -1 / 400, 0, 0.25, 0, 0, 0, 1);
    cam.projectionMatrix.multiplyMatrices(M, cam.matrixWorld);
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    cam.updateProjectionMatrix = () => { };
    return cam;
}

// El brillo del agua depende de dónde esté la cámara, y aquí cada trozo tiene la suya: se fija la misma dirección para
// todos (sin juntas) y el mar se hace hondo antes de llegar al borde del terreno (sin línea recta)
function calmWater(atm) {
    const swap = (s, a, b) => { if (!s.includes(a)) console.warn('MapShot3D: ha cambiado el agua', a); return s.replace(a, b); };
    for (const w of [atm.water, atm.inlandWater]) {
        if (!w) continue;
        let f = w.material.fragmentShader;
        f = swap(f, 'normalize(cameraPosition - vWorld)', `normalize(vec3(0.0, 1.0, ${(MAP_LIFT * S).toFixed(3)}))`);
        f = swap(f, 'length(cameraPosition - vWorld)', '700.0');
        f = swap(f, 'float dm = depth', 'depth = max(depth, smoothstep(0.86, 0.99, max(e2.x, e2.y)) * step(0.02, depth));\n                    float dm = depth');
        f = swap(f, 'alpha = max(alpha, F);', 'alpha = max(alpha, max(F, smoothstep(0.86, 0.99, max(e2.x, e2.y))));');
        w.material.fragmentShader = f; w.material.needsUpdate = true;
    }
}

// size: px de ancho (100 unidades); over: cuántas veces más grande se dibuja antes de reducir (bordes suaves)
export async function shootMap({ size = 2048, tiles = 8, over = 3, onTile = null } = {}) {
    const T = size / tiles, side = 100 * S / tiles;
    const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1); renderer.setSize(T * over, T * over, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const scene = new THREE.Scene(), atm = new Atmosphere(renderer, scene, new THREE.PerspectiveCamera());
    const info = await buildWorld3D(scene);
    atm.createWater(info);
    calmWater(atm);
    await createDecor(scene, info);
    atm.sky.visible = atm.clouds.visible = false;
    scene.fog = null;
    scene.traverse(o => { if (o.userData.cullDist) { o.userData.cullDist = Infinity; o.visible = true; } });   // (en la foto sale todo)
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    atm.sun.shadow.mapSize.setScalar(4096);
    const c = document.createElement('canvas'), top = Math.round(MAP_TOP * size / 100);
    c.width = size; c.height = size + top;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high';
    const rows = Math.ceil(c.height / T);
    for (let ty = 0; ty < rows; ty++) for (let tx = 0; tx < tiles; tx++) {
        const cx = -HALF + (tx + 0.5) * side, cz = -HALF - MAP_TOP * S + (ty + 0.5) * side;
        const cam = atm.camera = obliqueCamera(cx, cz, side);
        atm.update(0, new THREE.Vector3(cx, 0, cz));
        // (dos veces: la primera deja puestos los niveles de detalle de este trozo)
        renderer.render(scene, cam); renderer.render(scene, cam);
        g.drawImage(renderer.domElement, tx * T, ty * T, T, T);
        onTile?.(ty * tiles + tx + 1, rows * tiles);
        await new Promise(r => setTimeout(r));
    }
    renderer.dispose(); renderer.forceContextLoss();
    return c;
}
