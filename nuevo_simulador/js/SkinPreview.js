// Vista previa de skins (editor.html y pruebas): una fila de personajes, cada uno con una animación.
// Usa un solo renderer para todas las miniaturas (los navegadores limitan los contextos WebGL).
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { skinsReady, makeSkinned, animateSkinned, SKIN_H } from './Skins3D.js';

export const PREVIEW_ANIMS = ['idle', 'jog', 'sprint', 'crouchWalk', 'air', 'gun', 'build', 'slide', 'glide', 'skydive', 'knocked', 'dance'];

let renderer = null, env = null;
// (reflejos suaves: sin nada que reflejar, el metal saldría negro)
const light = (scene) => { env ??= new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture; scene.environment = env; scene.environmentIntensity = 0.45; };
export async function renderPreview(skinId, { w = 900, h = 360, anims = PREVIEW_ANIMS.slice(0, 6), t = 0.4, tint = null } = {}) {
    await skinsReady;
    if (!renderer) {
        renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
        renderer.outputColorSpace = THREE.SRGBColorSpace;
    }
    renderer.setSize(w, h, false);
    renderer.setClearColor(0x000000, 0);
    const scene = new THREE.Scene(); light(scene);
    scene.add(new THREE.HemisphereLight('#ffffff', '#556070', 1.6));
    const sun = new THREE.DirectionalLight('#ffffff', 1.8); sun.position.set(3, 6, 5); scene.add(sun);
    const gap = SKIN_H * 0.9, n = anims.length;
    anims.forEach((k, i) => {
        const sk = makeSkinned(skinId, tint, i);
        if (!sk) return;
        sk.root.position.x = (i - (n - 1) / 2) * gap;
        if (k === 'skydive' || k === 'knocked') { sk.root.rotation.x = 1.2; sk.root.position.y = 0.6; }
        scene.add(sk.root);
        const up = k === 'gun' || k === 'build' ? k : null;
        animateSkinned(sk, { loco: up ? 'idle' : k, upper: up }, 0);
        sk.mixer.setTime(t * (sk.clips[up || k]?.duration || 1));
    });
    const cam = new THREE.PerspectiveCamera(30, w / h, 0.1, 200);
    const span = n * gap;
    cam.position.set(0, SKIN_H * 0.6, Math.max(span * 0.95 * Math.max(1, 2.4 / (w / h)), 8));
    cam.lookAt(0, SKIN_H * 0.45, 0);
    renderer.render(scene, cam);
    return renderer.domElement.toDataURL('image/png');
}

// Un objeto suelto (p. ej. un pico ya colocado como en la mano: mango en Z, cabeza arriba en +Z)
export async function renderObject(obj, { w = 500, h = 240 } = {}) {
    if (!renderer) {
        renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
        renderer.outputColorSpace = THREE.SRGBColorSpace;
    }
    renderer.setSize(w, h, false);
    renderer.setClearColor(0x000000, 0);
    const scene = new THREE.Scene(); light(scene);
    scene.add(new THREE.HemisphereLight('#ffffff', '#556070', 1.6));
    const sun = new THREE.DirectionalLight('#ffffff', 1.8); sun.position.set(3, 6, 5); scene.add(sun);
    // De pie (mango abajo), visto de lado
    obj.rotation.x = -Math.PI / 2;
    const holder = new THREE.Group(); holder.add(obj); holder.rotation.y = Math.PI / 2 + 0.35;
    scene.add(holder);
    const box = new THREE.Box3().setFromObject(holder), c = box.getCenter(new THREE.Vector3()), sz = box.getSize(new THREE.Vector3());
    const cam = new THREE.PerspectiveCamera(30, w / h, 0.01, 100);
    const d = Math.max(sz.y, sz.x / (w / h)) / (2 * Math.tan(15 * Math.PI / 180)) * 1.25;
    cam.position.set(c.x, c.y + d * 0.15, c.z + d);
    cam.lookAt(c);
    renderer.render(scene, cam);
    return renderer.domElement.toDataURL('image/png');
}
