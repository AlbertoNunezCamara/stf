// Reboot Vans del visor 3D (dúos): el modelo (models/furgoneta) y el rayo azul que sale hacia el
// cielo al acabar de revivir a alguien, para ver desde lejos dónde ha sido.
import * as THREE from 'three';
import { groundAt, toWorldX, toWorldZ, S } from './Terrain3D.js';
import { World } from './World.js';

let model = null, loading = null;
const load = () => loading || (loading = import('three/addons/loaders/GLTFLoader.js')
    .then(({ GLTFLoader }) => new GLTFLoader().loadAsync('models/furgoneta/reinicio.glb'))
    .then(g => {
        g.scene.traverse(o => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
        return (model = g.scene);
    })
    .catch(err => { loading = null; console.warn('No se ha podido cargar la Reboot Van', err); }));

// Hacia dónde mira: el giro en el que su planta (2,2 x 5,6 m) pisa menos cosas
function yawFor(v) {
    let best = 0, bestBad = Infinity;
    for (let k = 0; k < 8; k++) {
        const a = k * Math.PI / 8, s = Math.sin(a), c = Math.cos(a);
        let bad = 0;
        for (let l = -3; l <= 3; l += 1) for (const w of [-1.2, 0, 1.2]) {
            if (!World.isWalkable(v.x + (w * c + l * s) / S, v.y + (-w * s + l * c) / S)) bad++;
        }
        if (bad < bestBad) { bestBad = bad; best = a; }
    }
    return best;
}

// Ritmo del rayo: los golpes del final de sfx/ia/35_reboot.mp3 tal como suena en Sound.reboot (el
// primero cae al acabar el reboot). Medidos en el fichero: [segundos desde el final, fuerza]. El sonido
// se apaga en segundo y medio; el rayo repite el compás mientras se desvanece.
const BEATS = [[0.07, 1], [0.27, 0.9], [0.43, 0.55], [0.7, 0.45]], BAR = 0.96, LIFE = 8, FADE = 2.5;
export function beamLight(t) {
    if (t < 0 || t >= LIFE) return 0;
    const u = t % BAR;
    let k = 0;
    for (const [at, f] of BEATS) for (const s of [at, at - BAR]) if (u >= s) k = Math.max(k, f * Math.exp(-(u - s) * 9));
    return (0.3 + 0.7 * k) * Math.min(1, (LIFE - t) / FADE);
}

const BEAM_H = 260;
let beamGeo = null, fadeTex = null;
function makeBeam() {
    if (!beamGeo) {
        beamGeo = new THREE.CylinderGeometry(1, 1, BEAM_H, 12, 1, true);
        beamGeo.translate(0, BEAM_H / 2, 0);
        const c = document.createElement('canvas'); c.width = 4; c.height = 128;
        const g = c.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 128);   // (arriba se pierde en el cielo)
        gr.addColorStop(0, '#000'); gr.addColorStop(0.4, '#ddd'); gr.addColorStop(1, '#fff');
        g.fillStyle = gr; g.fillRect(0, 0, 4, 128);
        fadeTex = new THREE.CanvasTexture(c);
    }
    const mk = (color) => new THREE.Mesh(beamGeo, new THREE.MeshBasicMaterial({ color, alphaMap: fadeTex, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, fog: false }));
    const g = new THREE.Group(), halo = mk('#0050ff'), core = mk('#1e9bff');
    halo.renderOrder = 5; core.renderOrder = 6;
    g.add(halo, core);
    return { g, halo, core };
}

export class RebootVansView {
    constructor(scene) { this.scene = scene; this.vans = []; this.beams = []; this.seen = new Set(); load(); }

    clear() {
        for (const v of this.vans) this.scene.remove(v);
        for (const b of this.beams) this.drop(b);
        this.vans = []; this.beams = []; this.seen.clear(); this.pending = null;
    }

    drop(b) { this.scene.remove(b.g); b.halo.material.dispose(); b.core.material.dispose(); }

    build(match) {
        this.clear();
        const list = (match && match.rebootVans) || [];
        if (!list.length) return;
        const pending = this.pending = {};
        const place = () => {
            if (this.pending !== pending || !model) return;   // (mientras cargaba ha cambiado de partida)
            for (const v of list) {
                const o = model.clone(), a = yawFor(v), s = Math.sin(a), c = Math.cos(a), h = (l, w) => groundAt(v.x + (w * c + l * s) / S, v.y + (-w * s + l * c) / S);
                const f = h(1.75, 0), b = h(-1.75, 0), r = h(0, 1), l = h(0, -1);
                o.position.set(toWorldX(v.x), (f + b) / 2, toWorldZ(v.y));
                o.rotation.set(-Math.atan2(f - b, 3.5), a, Math.atan2(r - l, 2), 'YXZ');   // (apoyada en la cuesta)
                this.scene.add(o);
                this.vans.push(o);
            }
        };
        if (model) place(); else load().then(place);
    }

    update(match, camera) {
        const now = Date.now();
        for (const n of (match && match.noises) || []) {
            if (n.kind !== 'reboot' || !n.done || now - n.t > 3000) continue;
            const key = n.id + ':' + Math.round(n.t / 1000);
            if (this.seen.has(key)) continue;
            this.seen.add(key);
            const v = (match.rebootVans || []).reduce((a, q) => !a || Math.hypot(q.x - n.x, q.y - n.y) < Math.hypot(a.x - n.x, a.y - n.y) ? q : a, null) || n;
            const b = makeBeam();
            // (sale de la bobina del techo, 1 m por detrás del centro)
            const o = this.vans[(match.rebootVans || []).indexOf(v)];
            if (o) b.g.position.copy(o.localToWorld(new THREE.Vector3(0, 2.8, -1)));
            else b.g.position.set(toWorldX(v.x), groundAt(v.x, v.y) + 2.8, toWorldZ(v.y));
            b.t0 = n.t;
            this.scene.add(b.g);
            this.beams.push(b);
        }
        this.beams = this.beams.filter(b => {
            const t = (now - b.t0) / 1000;
            if (t >= LIFE) { this.drop(b); return false; }
            const k = beamLight(t), far = Math.hypot(camera.position.x - b.g.position.x, camera.position.z - b.g.position.z);
            const r = Math.max(0.3, far * 0.006);   // (de lejos no se queda en un hilo)
            b.halo.scale.set(r * (1.6 + k), 1, r * (1.6 + k));
            b.core.scale.set(r * 0.55, 1, r * 0.55);
            b.halo.material.opacity = 0.75 * k;
            b.core.material.opacity = Math.min(1, 1.1 * k);
            return true;
        });
    }
}
