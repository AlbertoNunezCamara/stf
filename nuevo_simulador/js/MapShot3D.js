// Foto del mundo 3D para los mapas en 2D (ver mapImage.js): desde arriba y algo inclinada hacia el sur, así que de cada
// casa se ven el tejado y la fachada. El suelo (altura 0) cae en su sitio exacto del mapa y lo alto sube MAP_LIFT por
// metro. La hace el editor al publicar.
import * as THREE from 'three';
import { S, HALF, groundAt, waterSurfaceAt } from './Terrain3D.js';
import { createDecor } from './Decor3D.js';
import { MAP_LIFT, MAP_TOP } from './mapImage.js';

// Altura (m) de lo que se ve en un punto: el suelo o la superficie del agua
export function mapHeightAt(x, y) {
    const g = groundAt(x, y), w = waterSurfaceAt(x, y);
    return Math.max(0, g, w === w ? w : 0);
}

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
// todos (sin juntas) y el mar se hace hondo antes de llegar al borde del terreno (sin línea recta). Devuelve cómo deshacerlo
function calmWater(atm) {
    const swap = (s, a, b) => { if (!s.includes(a)) console.warn('MapShot3D: ha cambiado el agua', a); return s.replace(a, b); };
    const edge = 'smoothstep(0.86, 0.99, max(e2.x, e2.y))';
    const undo = [atm.water, atm.inlandWater].filter(Boolean).map(({ material: m }) => {
        const old = m.fragmentShader;
        let f = swap(old, 'normalize(cameraPosition - vWorld)', `normalize(vec3(0.0, 1.0, ${(MAP_LIFT * S).toFixed(3)}))`);
        f = swap(f, 'length(cameraPosition - vWorld)', '700.0');
        f = swap(f, 'float dm = depth', `depth = max(depth, ${edge} * step(0.02, depth));\n                    float dm = depth`);
        f = swap(f, 'alpha = max(alpha, F);', `alpha = max(alpha, max(F, ${edge}));`);
        m.fragmentShader = f; m.needsUpdate = true;
        return () => { m.fragmentShader = old; m.needsUpdate = true; };
    });
    return () => undo.forEach(f => f());
}

// Fotografía el mundo que ya está montado en `scene` (info: lo que devuelve buildWorld3D). Quien llame tiene que parar
// antes su bucle de dibujo. hide: lo que no debe salir (cursores, asas…). size: px de ancho; over: cuántas veces más
// grande se dibuja antes de reducir (bordes suaves)
export async function shootMap({ renderer, scene, atm, info, hide = [], size = 2048, tiles = 8, over = 3, onTile = null }) {
    const T = size / tiles, side = 100 * S / tiles, undo = [];
    const set = (o, k, v) => { const old = o[k]; undo.push(() => { o[k] = old; }); o[k] = v; };
    const c = document.createElement('canvas');
    try {
        const decor = await createDecor(scene, info);
        undo.push(() => { decor?.removeFromParent(); decor?.traverse(o => { if (o.isInstancedMesh) o.dispose(); }); });
        for (const o of [...hide, atm.sky, atm.clouds]) set(o, 'visible', false);
        set(scene, 'fog', null);
        scene.traverse(o => { if (o.userData.cullDist) { set(o.userData, 'cullDist', Infinity); o.visible = true; } });   // (en la foto sale todo)
        set(atm, 'camera', atm.camera);
        undo.push(calmWater(atm));
        const pr = renderer.getPixelRatio(), sz = renderer.getSize(new THREE.Vector2()), sh = atm.sun.shadow, ms = sh.mapSize.x;
        const shadowSize = (n) => { sh.mapSize.setScalar(n); if (sh.map) { sh.map.dispose(); sh.map = null; } };
        undo.push(() => { renderer.setPixelRatio(pr); renderer.setSize(sz.x, sz.y, false); shadowSize(ms); });
        shadowSize(4592);   // (el cuadro lleva un margen: Atmosphere3D.SHADOW_PAD)
        renderer.setPixelRatio(1); renderer.setSize(T * over, T * over, false);
        c.width = size; c.height = size + Math.round(MAP_TOP * size / 100);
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
    } finally {
        while (undo.length) undo.pop()();
    }
    return c;
}
