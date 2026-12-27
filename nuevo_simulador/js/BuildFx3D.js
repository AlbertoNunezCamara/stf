// Trozos sueltos de las construcciones: los que llegan volando mientras se monta una pieza y los que saltan al
// romperse (también al caer lo que se queda sin apoyo y al romper paredes de los edificios). Una InstancedMesh por
// material, de tamaño fijo. Y la textura de las grietas. Lo usa Builds3D.js.
import * as THREE from 'three';
import { TILE, LEVEL_H, PIECE_TH, DIRS, CONE_H, bottomOf } from './Builds.js';
import { toWorldX, toWorldZ, groundAt } from './Terrain3D.js';

const W = TILE * 8, TH = PIECE_TH;
const MAX = 420, NEAR_IN = 45, NEAR_OUT = 95;   // trozos por material y distancias (m) a las que se ven llegar y saltar
const fr = Math.fround, fract = (x) => x - Math.floor(x);
// La misma cuenta que fillHash en el sombreador de Builds3D.js
export function fillHash(x, y) {
    let a = fract(fr(x * 0.1031)), b = fract(fr(y * 0.1031)), c = a;
    const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
    a += d; b += d; c += d;
    return fract((a + b) * c);
}

// Trozos de cada material (los de fillCell): [columna, fila, centro x, centro y, ancho, alto], de 0 a 1
const CELLS = { wood: [], stone: [], metal: [] };
const cell = (mat, c, r, x0, x1, y, h) => { x0 = Math.max(0, x0); x1 = Math.min(1, x1); if (x1 - x0 > 0.01) CELLS[mat].push([c, r, (x0 + x1) / 2, y, x1 - x0, h]); };
for (let r = 0; r < 4; r++) for (let c = 0; c < 5; c++) { const o = r % 2 * 0.5; cell('wood', c, r, (c - o) / 4, (c - o + 1) / 4, 1 - (r + 0.5) / 4, 1 / 4); }
for (let r = 0; r < 8; r++) for (let c = -1; c < 4; c++) { const o = r % 2 * 0.125; cell('stone', c, r, c / 4 + o, c / 4 + o + 0.25, 1 - (r + 0.5) / 8, 1 / 8); }
for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) cell('metal', c, r, c / 3, (c + 1) / 3, (r + 0.5) / 3, 1 / 3);

const V = THREE.Vector3, R = (a, b) => a + Math.random() * (b - a);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new V(), _s = new V(), _c = new THREE.Color(), UP = new V(0, 1, 0);
const RAMP_RY = [Math.PI, Math.PI / 2, 0, -Math.PI / 2];

// Sitio de un trozo en su pieza (ejes de la malla de Builds3D): posición, tamaño e inclinación
function slot(b, [, , x, y, w, h], out) {
    const X = (x - 0.5) * W;
    if (b.kind === 'wall') { out.p.set(X, y * LEVEL_H, 0); out.s.set(w * W, h * LEVEL_H, TH * 1.15); out.tilt = 0; return; }
    const Z = (0.5 - y) * W, H = b.kind === 'ramp' ? (Z / W + 0.5) * LEVEL_H : b.kind === 'cone' ? Math.max(0, CONE_H * (1 - 2 * Math.max(Math.abs(X), Math.abs(Z)) / W)) : TH / 2;
    out.p.set(X, H, Z); out.tilt = b.kind === 'ramp' ? -Math.atan2(LEVEL_H, W) : 0;
    out.s.set(w * W, TH * 1.15, h * W * (b.kind === 'ramp' ? Math.hypot(1, LEVEL_H / W) : 1));
}

export class BlocksView {
    constructor(scene, textures) {
        this.out = []; this.meshes = {}; this.n = {}; this.cam = new V(0, 1e6, 0);
        for (const mat of Object.keys(CELLS)) {
            const g = new THREE.BoxGeometry(1, 1, 1), uv = g.attributes.uv;   // (un tablón, unos ladrillos o una placa de su textura)
            const [u, v, du, dv] = mat === 'wood' ? [0.12, 0.27, 0.7, 0.2] : mat === 'stone' ? [0.125, 0.25, 0.25, 0.125] : [0.335, 0.335, 0.33, 0.33];
            for (let i = 0; i < uv.count; i++) uv.setXY(i, u + uv.getX(i) * du, v + uv.getY(i) * dv);
            const m = this.meshes[mat] = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ map: textures[mat], roughness: mat === 'metal' ? 0.45 : 0.85, metalness: mat === 'metal' ? 0.55 : 0 }), MAX);
            m.setColorAt(0, _c.set('#fff')); m.count = 0; m.frustumCulled = false; m.castShadow = true;
            scene.add(m); this.n[mat] = 0;
        }
        this.t = { p: new V(), s: new V(), tilt: 0 };
    }

    put(mat, p, q, s, glow = 0) {
        const m = this.meshes[mat], n = this.n[mat];
        if (n >= MAX) return;
        m.setMatrixAt(n, _m.compose(p, q, s)); m.setColorAt(n, _c.setRGB(1 + glow * 0.3, 1 + glow * 0.6, 1 + glow * 1.2));
        this.n[mat] = n + 1;
    }

    begin() { for (const k in this.n) this.n[k] = 0; }

    // Trozos en camino de una pieza a medio montar. at: su sitio en el mundo; x1: lo construido; x2: lo que lo estará cuando lleguen
    arrive(b, at, ry, x1, x2, seed, dmg) {
        const L = CELLS[b.mat];
        if (!L || x2 <= x1 || Math.hypot(at.x - this.cam.x, at.z - this.cam.z) > NEAR_IN) return;
        const t = this.t, lost = (dmg - 0.4) * 1.1;
        _q2.setFromAxisAngle(UP, ry);
        for (const c of L) {
            let r = fillHash(c[0] + seed, c[1] + seed);
            if (b.kind === 'wall') r = r * 0.7 + c[3] * 0.3;
            if (r < x1 || r >= x2 || fillHash(c[0] + seed + 41.7, c[1] + seed + 41.7) < lost) continue;
            const u = (x2 - r) / (x2 - x1), far = (1 - u) ** 2, a = r * 40 + c[0], side = a % 2 < 1 ? 1 : -1;
            slot(b, c, t);
            // Viene de fuera, girando, y se frena al encajar
            const dx = (c[2] - 0.5) * 1.6 * far, up = (0.5 + (a * 7 % 1) * 0.9) * far, off = side * (0.9 + (a * 3 % 1)) * far;
            _p.copy(t.p); _p.x += dx; _p.y += up; if (b.kind === 'wall') _p.z += off; else _p.y += Math.abs(off) * 0.8;
            _p.applyQuaternion(_q2).add(at);
            _q.setFromEuler(_e.set(t.tilt + far * 1.6 * side, far * 1.1, far * 1.9 * side)).premultiply(_q2);
            this.put(b.mat, _p, _q, _s.copy(t.s).multiplyScalar(0.35 + 0.62 * u), 1 - far);
        }
    }

    // Piezas que se rompen: saltan en sus propios trozos y caen
    shatter(pieces, now) {
        let k = 0;
        for (const b of pieces) {
            const L = CELLS[b.mat];
            if (!L) continue;
            let mx = (b.gx + 0.5) * TILE, my = (b.gy + 0.5) * TILE, ry = 0;
            if (b.kind === 'wall') { mx += DIRS[b.dir][0] * TILE / 2; my += DIRS[b.dir][1] * TILE / 2; ry = b.ax === 'v' ? Math.PI / 2 : 0; }
            else if (b.kind === 'ramp') ry = RAMP_RY[b.dir] || 0;
            const X = toWorldX(mx), Z = toWorldZ(my), Y = bottomOf(b), d = Math.hypot(X - this.cam.x, Z - this.cam.z);
            if (d > NEAR_OUT) continue;
            const shot = !(b.hp > 0) || now - (b.hitAt || 0) < 1500, floor = groundAt(mx, my), q0 = new THREE.Quaternion().setFromAxisAngle(UP, ry), dir = Math.random() < 0.5 ? 1 : -1;
            const age = now - (b.t0 || 0), step = d > 55 || pieces.length > 12 ? 3 : b.mat === 'stone' ? 2 : 1, wait = shot ? 0 : Math.min(0.5, 0.05 * k++);
            for (let i = 0; i < L.length; i++) {
                if (i % step || this.out.length > 900) continue;
                if (!b.done && !b.static && Math.random() > 0.35 + age / 6000) continue;       // (a medio hacer hay menos)
                const c = L[i], t = this.t;
                if (b.edit && b.kind === 'wall' && (b.edit >> (Math.min(2, Math.floor(c[3] * 3)) * 3 + (b.ax === 'v' ? 2 - Math.min(2, Math.floor(c[2] * 3)) : Math.min(2, Math.floor(c[2] * 3))))) & 1) continue;
                slot(b, c, t);
                const v = new V(R(-1.4, 1.4) + (c[2] - 0.5) * 3, R(0.4, 3.2), dir * R(0.5, 3.4)).multiplyScalar(shot ? 1 : 0.3);
                if (b.kind !== 'wall') { v.y = shot ? R(-0.5, 2.6) : 0; v.z = R(-2, 2) * (shot ? 1 : 0.3); }
                this.out.push({
                    mat: b.mat, p: t.p.clone().applyQuaternion(q0).add(_p.set(X, Y, Z)), v: v.applyQuaternion(q0), t: -wait, life: R(1.1, 1.9), y0: floor + 0.08,
                    s: t.s.clone().multiply(_s.set(R(0.6, 0.98), R(0.6, 0.98), 1)), e: new V(t.tilt, 0, 0), w: new V(R(-7, 7), R(-4, 4), R(-7, 7)).multiplyScalar(shot ? 1 : 0.5), q0,
                });
            }
        }
    }

    // Mueve los que caen y cierra el fotograma (después de begin / arrive)
    update(dt, cam) {
        this.cam.copy(cam);
        this.out = this.out.filter(o => (o.t += dt) < o.life);
        for (const o of this.out) {
            if (o.t > 0) {
                o.v.y -= 17 * dt;
                o.p.addScaledVector(o.v, dt);
                o.e.addScaledVector(o.w, dt);
                if (o.p.y < o.y0) { o.p.y = o.y0; o.v.set(o.v.x * 0.55, Math.abs(o.v.y) < 1.2 ? 0 : -o.v.y * 0.3, o.v.z * 0.55); o.w.multiplyScalar(0.45); }
            }
            const left = (o.life - o.t) / 0.35;
            _q.setFromEuler(_e.set(o.e.x, o.e.y, o.e.z)).premultiply(o.q0);
            this.put(o.mat, o.p, _q, _s.copy(o.s).multiplyScalar(left < 1 ? Math.max(0.01, left) : 1));
        }
        for (const [k, m] of Object.entries(this.meshes)) {
            m.count = this.n[k];
            if (m.count) { m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
        }
    }
}

// Grietas: distancia al borde entre celdas de Voronoi (R grandes, G pequeñas) y manchas suaves (B). Se repite sin costura
let crack = null;
export function crackTexture() {
    if (crack) return crack;
    const N = 192, data = new Uint8Array(N * N * 4);
    let sd = 7; const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
    const pts = (n) => Array.from({ length: n }, () => [rnd(), rnd()]);
    const A = pts(15), B = pts(70), C = pts(7), wrap = (d) => d - Math.round(d);
    const two = (P, x, y) => { let a = 9, b = 9; for (const [px, py] of P) { const d = Math.hypot(wrap(px - x), wrap(py - y)); if (d < a) { b = a; a = d; } else if (d < b) b = d; } return [a, b]; };
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const u = i / N, v = j / N, tau = Math.PI * 2;
        // (los bordes, torcidos: una grieta no es recta)
        const x = u + 0.018 * Math.sin(tau * (5 * v + 2 * u)) + 0.009 * Math.sin(tau * (13 * v - 7 * u)), y = v + 0.018 * Math.sin(tau * (4 * u - 3 * v)) + 0.009 * Math.sin(tau * (11 * u + 9 * v));
        const [a1, a2] = two(A, x, y), [b1, b2] = two(B, x, y), [c1] = two(C, u, v), o = (j * N + i) * 4;
        data[o] = Math.min(255, (a2 - a1) * 5 * 255); data[o + 1] = Math.min(255, (b2 - b1) * 9 * 255); data[o + 2] = Math.min(255, c1 * 3.6 * 255); data[o + 3] = 255;
    }
    crack = new THREE.DataTexture(data, N, N);
    crack.wrapS = crack.wrapT = THREE.RepeatWrapping;
    crack.magFilter = THREE.LinearFilter; crack.minFilter = THREE.LinearMipmapLinearFilter; crack.generateMipmaps = true; crack.anisotropy = 4;
    crack.needsUpdate = true;
    return crack;
}
