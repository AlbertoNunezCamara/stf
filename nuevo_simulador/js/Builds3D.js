// Dibujo 3D de las construcciones de los jugadores (match.builds, ver Builds.js).
// Una InstancedMesh por tipo de pieza y material, con texturas generadas (tablones, ladrillo,
// chapa), más una capa azul de "plano" mientras la pieza se está terminando de construir.
import * as THREE from 'three';
import { TILE, LEVEL_H, DIRS, BUILD_MATS, bottomOf, isOpen } from './Builds.js';
import { toWorldX, toWorldZ } from './Terrain3D.js';

const MAX = 500;
const KINDS = ['wall', 'wallOpen', 'floor', 'ramp', 'cone']; // wallOpen = pared editada (puerta)
const MATS = Object.keys(BUILD_MATS);
const W = TILE * 8; // 4 m
const POP_MS = 260;  // animación al colocar: la pieza sale del suelo y rebota un poco
const easeOutBack = (k) => { const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * (k - 1) ** 3 + c1 * (k - 1) ** 2; };

function makeTexture(mat) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    if (mat === 'wood') {
        // Tablones horizontales con vetas
        for (let i = 0; i < 4; i++) {
            g.fillStyle = ['#b9803f', '#a8712f', '#c48c4a', '#ad773a'][i];
            g.fillRect(0, i * 32, 128, 32);
            g.strokeStyle = 'rgba(70,40,15,0.35)';
            for (let k = 0; k < 5; k++) {
                g.beginPath();
                const y = i * 32 + 5 + k * 5 + Math.sin(k + i) * 2;
                g.moveTo(0, y); g.bezierCurveTo(40, y + 3, 80, y - 3, 128, y + 1); g.stroke();
            }
            g.fillStyle = 'rgba(50,28,10,0.6)';
            g.fillRect(0, i * 32 + 30, 128, 2);
        }
        g.fillStyle = '#5b3a1a';
        for (const x of [8, 120]) for (let i = 0; i < 4; i++) g.fillRect(x - 2, i * 32 + 14, 4, 4); // clavos
    } else if (mat === 'stone') {
        // Ladrillos con juntas
        g.fillStyle = '#d8d2c4';
        g.fillRect(0, 0, 128, 128);
        const cols = ['#a4553d', '#b5634a', '#94493a', '#bf7155', '#8c4a3b'];
        for (let r = 0; r < 8; r++) {
            const off = r % 2 ? 16 : 0;
            for (let x = -32; x < 128; x += 32) {
                g.fillStyle = cols[(r * 3 + x / 32 + 5) % cols.length | 0];
                g.fillRect(x + off + 1, r * 16 + 1, 30, 14);
            }
        }
    } else {
        // Chapa metálica con remaches
        const grd = g.createLinearGradient(0, 0, 128, 128);
        grd.addColorStop(0, '#a9b2bb'); grd.addColorStop(1, '#7d8792');
        g.fillStyle = grd;
        g.fillRect(0, 0, 128, 128);
        g.strokeStyle = 'rgba(40,45,52,0.7)';
        g.lineWidth = 2;
        g.strokeRect(2, 2, 124, 60); g.strokeRect(2, 66, 124, 60);
        g.fillStyle = '#5c646d';
        for (const y of [8, 56, 72, 120]) for (const x of [8, 40, 88, 120]) { g.beginPath(); g.arc(x, y, 2.5, 0, 7); g.fill(); }
        g.strokeStyle = 'rgba(255,255,255,0.15)';
        for (let k = 0; k < 6; k++) { g.beginPath(); g.moveTo(0, 20 + k * 18); g.lineTo(128, 10 + k * 18); g.stroke(); }
    }
    // Marco de panel en el borde de cada cara: cada pieza se lee como una pieza de la cuadrícula
    g.strokeStyle = 'rgba(20,14,8,0.55)'; g.lineWidth = 7; g.strokeRect(3.5, 3.5, 121, 121);
    g.strokeStyle = 'rgba(255,255,255,0.28)'; g.lineWidth = 2; g.strokeRect(8, 8, 112, 112);
    g.strokeStyle = 'rgba(0,0,0,0.18)'; g.lineWidth = 2; g.strokeRect(10, 10, 108, 108);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    return t;
}

// Une varias cajas en una sola geometría (para la pared con puerta)
function mergeBoxes(boxes) {
    const parts = boxes.map(([w, h, d, x, y, z]) => {
        const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
        g.translate(x, y, z);
        return g;
    });
    const out = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv']) {
        const arrays = parts.map(g => g.attributes[name].array);
        const all = new Float32Array(arrays.reduce((n, a) => n + a.length, 0));
        let o = 0;
        for (const a of arrays) { all.set(a, o); o += a.length; }
        out.setAttribute(name, new THREE.BufferAttribute(all, parts[0].attributes[name].itemSize));
    }
    return out;
}

export function makeGeometries() {
    const wall = new THREE.BoxGeometry(W, LEVEL_H, 0.3); wall.translate(0, LEVEL_H / 2, 0);
    // Pared editada: hueco de puerta de 1,6 m x 2,8 m en el centro
    const side = (W - 1.6) / 2;
    const wallOpen = mergeBoxes([
        [side, LEVEL_H, 0.3, -W / 2 + side / 2, LEVEL_H / 2, 0],
        [side, LEVEL_H, 0.3, W / 2 - side / 2, LEVEL_H / 2, 0],
        [1.6, LEVEL_H - 2.8, 0.3, 0, 2.8 + (LEVEL_H - 2.8) / 2, 0],
    ]);
    const floor = new THREE.BoxGeometry(W, 0.3, W); floor.translate(0, 0.15, 0);
    // Rampa: losa inclinada 45° que sube hacia +Z local
    const ramp = new THREE.BoxGeometry(W, 0.3, Math.hypot(W, LEVEL_H)); ramp.rotateX(-Math.atan2(LEVEL_H, W)); ramp.translate(0, LEVEL_H / 2, 0);
    // Cono: pirámide cuadrada baja que cubre la casilla
    const cone = new THREE.ConeGeometry(W * Math.SQRT1_2, 1.6, 4, 1); cone.rotateY(Math.PI / 4); cone.translate(0, 0.8, 0);
    return { wall, wallOpen, floor, ramp, cone };
}

export class BuildsView {
    constructor(scene) {
        const geos = makeGeometries();
        this.meshes = {};
        this.blueprint = {};
        const bpMat = new THREE.MeshBasicMaterial({ color: '#56c8ff', transparent: true, opacity: 0.45, depthWrite: false });
        for (const kind of KINDS) {
            for (const mat of MATS) {
                const m = new THREE.InstancedMesh(geos[kind], new THREE.MeshStandardMaterial({
                    map: makeTexture(mat), roughness: mat === 'metal' ? 0.45 : 0.85, metalness: mat === 'metal' ? 0.55 : 0,
                }), MAX);
                m.count = 0;
                m.castShadow = m.receiveShadow = true;
                m.frustumCulled = false;
                scene.add(m);
                this.meshes[kind + '|' + mat] = m;
            }
            const bp = new THREE.InstancedMesh(geos[kind], bpMat, MAX);
            bp.count = 0;
            bp.frustumCulled = false;
            scene.add(bp);
            this.blueprint[kind] = bp;
        }
        this._m4 = new THREE.Matrix4();
        this._q = new THREE.Quaternion();
        this._e = new THREE.Euler();
        this._p = new THREE.Vector3();
        this._s = new THREE.Vector3();
        this._c = new THREE.Color();
    }

    update(match, now) {
        const list = match.builds || [];
        const counts = {}, bpCounts = {};
        const { _m4: m4, _q: q, _e: e, _p: p, _s: s, _c: c } = this;
        for (const b of list) {
            const open = isOpen(b, now); // editada (puerta abierta un momento)
            const kind = b.kind === 'wall' && open ? 'wallOpen' : b.kind;
            const key = kind + '|' + b.mat;
            const mesh = this.meshes[key];
            if (!mesh) continue;
            let mx = (b.gx + 0.5) * TILE, my = (b.gy + 0.5) * TILE, ry = 0;
            if (b.kind === 'wall') {
                mx += DIRS[b.dir][0] * TILE / 2;
                my += DIRS[b.dir][1] * TILE / 2;
                ry = b.ax === 'v' ? Math.PI / 2 : 0;
            } else if (b.kind === 'ramp') {
                ry = [Math.PI, Math.PI / 2, 0, -Math.PI / 2][b.dir];
            }
            p.set(toWorldX(mx), bottomOf(b), toWorldZ(my));
            e.set(0, ry, 0);
            q.setFromEuler(e);
            const age = now - (b.t0 || 0);
            if (age >= 0 && age < POP_MS) {
                const k = easeOutBack(age / POP_MS);
                if (b.kind === 'floor' || b.kind === 'cone') s.set(0.6 + 0.4 * k, Math.max(0.05, k), 0.6 + 0.4 * k);
                else s.set(0.85 + 0.15 * k, Math.max(0.05, k), 0.85 + 0.15 * k);
            } else s.set(1, 1, 1);
            m4.compose(p, q, s);
            const n = counts[key] || 0;
            if (n >= MAX) continue;
            mesh.setMatrixAt(n, m4);
            // Más oscura cuanto más dañada; destello al recibir un disparo
            const life = Math.max(0, Math.min(1, b.hp / b.max));
            c.setScalar(0.55 + 0.45 * life);
            if (b.hitAt && now - b.hitAt < 120) c.setRGB(1.4, 1.3, 1.2);
            mesh.setColorAt(n, c);
            counts[key] = n + 1;
            if (!b.done) {
                const bp = this.blueprint[kind];
                const k = bpCounts[kind] || 0;
                if (k < MAX) {
                    s.multiplyScalar(1.03);
                    m4.compose(p, q, s);
                    bp.setMatrixAt(k, m4);
                    bpCounts[kind] = k + 1;
                }
            }
        }
        for (const [key, mesh] of Object.entries(this.meshes)) {
            mesh.count = counts[key] || 0;
            mesh.instanceMatrix.needsUpdate = true;
            if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        }
        for (const [kind, bp] of Object.entries(this.blueprint)) {
            bp.count = bpCounts[kind] || 0;
            bp.instanceMatrix.needsUpdate = true;
        }
    }
}
