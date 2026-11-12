// Dibujo 3D de las construcciones de los jugadores (match.builds, ver Builds.js).
// Una InstancedMesh por tipo de pieza y material, con texturas generadas (tablones, ladrillo,
// chapa), más una capa azul de "plano" mientras la pieza se está terminando de construir.
import * as THREE from 'three';
import { TILE, LEVEL_H, DIRS, BUILD_MATS, bottomOf, isOpen, editGrid } from './Builds.js';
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


// ---------- Piezas editadas ----------
// Máscara de casillas quitadas en el sistema local de la malla. La pared vertical (eje y) gira
// 90°: su +X local mira a -y, así que las columnas van al revés.
function localMask(b) {
    const m = b.edit || 0;
    if (!m || b.kind !== 'wall' || b.ax !== 'v') return m;
    let out = 0;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) if ((m >> (r * 3 + c)) & 1) out |= 1 << (r * 3 + 2 - c);
    return out;
}

// Pared o suelo editado: una caja por casilla que queda, con las UV de la pieza entera (la
// textura no se repite en cada casilla). Se crean al vuelo y se guardan.
const patternGeos = new Map();
function patternGeometry(kind, mask) {
    const key = kind + '#' + mask;
    let g = patternGeos.get(key);
    if (g) return g;
    const boxes = [];
    if (kind === 'wall') {
        const cw = W / 3, ch = LEVEL_H / 3;
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
            if (!((mask >> (r * 3 + c)) & 1)) boxes.push([cw, ch, 0.3, -W / 2 + cw * (c + 0.5), ch * (r + 0.5), 0]);
        }
    } else {
        const cw = W / 2;
        for (let r = 0; r < 2; r++) for (let c = 0; c < 2; c++) {
            if (!((mask >> (r * 2 + c)) & 1)) boxes.push([cw, 0.3, cw, -W / 2 + cw * (c + 0.5), 0.15, -W / 2 + cw * (r + 0.5)]);
        }
    }
    g = mergeBoxes(boxes);
    const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv;
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        const nx = nor.getX(i), ny = nor.getY(i), nz = nor.getZ(i);
        if (Math.abs(nz) > 0.5) uv.setXY(i, nz > 0 ? x / W + 0.5 : 0.5 - x / W, kind === 'wall' ? y / LEVEL_H : z / W + 0.5);
        else if (Math.abs(ny) > 0.5) uv.setXY(i, x / W + 0.5, 0.5 - z / W);
        else uv.setXY(i, nx > 0 ? 0.5 - z / W : z / W + 0.5, kind === 'wall' ? y / LEVEL_H : 0.5);
    }
    uv.needsUpdate = true;
    g.computeBoundingSphere();
    patternGeos.set(key, g);
    return g;
}

const PAT_MAX = 96;                 // instancias por patrón editado y material
const RAMP_TILT = -Math.atan2(LEVEL_H, W);
const RAMP_RY = [Math.PI, Math.PI / 2, 0, -Math.PI / 2];

export class BuildsView {
    constructor(scene) {
        this.scene = scene;
        this.geos = makeGeometries();
        this.meshes = {};
        this.blueprint = {};
        this.bpMat = new THREE.MeshBasicMaterial({ color: '#56c8ff', transparent: true, opacity: 0.45, depthWrite: false });
        this.textures = {};
        for (const mat of MATS) this.textures[mat] = makeTexture(mat);
        for (const kind of KINDS) { for (const mat of MATS) this.mesh(kind, mat); this.bpMesh(kind); }

        // Rejilla de edición: una caja fina por casilla, libre (blanca) o marcada (azul)
        const cell = 0.9;
        this.cellGeo = {
            wall: new THREE.BoxGeometry(W / 3 * cell, LEVEL_H / 3 * cell, 0.46),
            floor: new THREE.BoxGeometry(W / 2 * cell, 0.46, W / 2 * cell),
            ramp: new THREE.BoxGeometry(W / 2 * cell, 0.46, Math.hypot(W, LEVEL_H) / 2 * cell),
        };
        const free = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.22, depthWrite: false });
        const marked = new THREE.MeshBasicMaterial({ color: '#2f8cff', transparent: true, opacity: 0.62, depthWrite: false });
        this.editCells = {};
        for (const k of Object.keys(this.cellGeo)) {
            for (const [state, m] of [['free', free], ['marked', marked]]) {
                const im = new THREE.InstancedMesh(this.cellGeo[k], m, 9);
                im.count = 0;
                im.frustumCulled = false;
                im.renderOrder = 5;
                scene.add(im);
                this.editCells[k + '|' + state] = im;
            }
        }
        this._m4 = new THREE.Matrix4();
        this._q = new THREE.Quaternion();
        this._q2 = new THREE.Quaternion();
        this._e = new THREE.Euler();
        this._p = new THREE.Vector3();
        this._s = new THREE.Vector3();
        this._c = new THREE.Color();
    }

    geometry(key) {
        if (this.geos[key]) return this.geos[key];
        const [kind, mask] = key.split('#');
        return patternGeometry(kind, +mask);
    }

    mesh(key, mat) {
        const k = key + '|' + mat;
        let m = this.meshes[k];
        if (m) return m;
        m = new THREE.InstancedMesh(this.geometry(key), new THREE.MeshStandardMaterial({
            map: this.textures[mat], roughness: mat === 'metal' ? 0.45 : 0.85, metalness: mat === 'metal' ? 0.55 : 0,
        }), this.geos[key] ? MAX : PAT_MAX);
        m.count = 0;
        m.castShadow = m.receiveShadow = true;
        m.frustumCulled = false;
        this.scene.add(m);
        return (this.meshes[k] = m);
    }

    bpMesh(key) {
        let bp = this.blueprint[key];
        if (bp) return bp;
        bp = new THREE.InstancedMesh(this.geometry(key), this.bpMat, this.geos[key] ? MAX : PAT_MAX);
        bp.count = 0;
        bp.frustumCulled = false;
        this.scene.add(bp);
        return (this.blueprint[key] = bp);
    }

    update(match, now) {
        const list = match.builds || [];
        const counts = {}, bpCounts = {};
        const { _m4: m4, _q: q, _e: e, _p: p, _s: s, _c: c } = this;
        let editing = null;
        for (const b of list) {
            if (!BUILD_MATS[b.mat]) continue;
            if (b._edit) editing = b;
            const open = isOpen(b, now); // editada por un bot (puerta abierta un momento)
            const mask = localMask(b);
            const key = b.kind === 'wall' && open ? 'wallOpen' : mask && (b.kind === 'wall' || b.kind === 'floor') ? b.kind + '#' + mask : b.kind;
            const mesh = this.mesh(key, b.mat);
            const cap = mesh.instanceMatrix.count;
            let mx = (b.gx + 0.5) * TILE, my = (b.gy + 0.5) * TILE, ry = 0;
            if (b.kind === 'wall') {
                mx += DIRS[b.dir][0] * TILE / 2;
                my += DIRS[b.dir][1] * TILE / 2;
                ry = b.ax === 'v' ? Math.PI / 2 : 0;
            } else if (b.kind === 'ramp') {
                ry = RAMP_RY[b.dir];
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
            const n = counts[mesh.uuid] || 0;
            if (n >= cap) continue;
            mesh.setMatrixAt(n, m4);
            // Más oscura cuanto más dañada; destello al recibir un disparo o al editarla
            const life = Math.max(0, Math.min(1, b.hp / b.max));
            c.setScalar(0.55 + 0.45 * life);
            if ((b.hitAt && now - b.hitAt < 120) || (b.editAt && now - b.editAt < 90)) c.setRGB(1.4, 1.3, 1.2);
            mesh.setColorAt(n, c);
            counts[mesh.uuid] = n + 1;
            if (!b.done) {
                const bp = this.bpMesh(key);
                const k = bpCounts[bp.uuid] || 0;
                if (k < bp.instanceMatrix.count) {
                    s.multiplyScalar(1.03);
                    m4.compose(p, q, s);
                    bp.setMatrixAt(k, m4);
                    bpCounts[bp.uuid] = k + 1;
                }
            }
        }
        for (const mesh of Object.values(this.meshes)) {
            mesh.count = counts[mesh.uuid] || 0;
            mesh.instanceMatrix.needsUpdate = true;
            if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
        }
        for (const bp of Object.values(this.blueprint)) {
            bp.count = bpCounts[bp.uuid] || 0;
            bp.instanceMatrix.needsUpdate = true;
        }
        this.updateEditGrid(editing);
    }

    // Rejilla de la pieza que se está editando (b._edit = { sel, hover }, ver play/Human.js)
    updateEditGrid(b) {
        for (const im of Object.values(this.editCells)) im.count = 0;
        const n = b && editGrid(b);
        if (n) {
            const { _m4: m4, _q: q, _q2: q2, _e: e, _p: p, _s: s, _c: c } = this;
            const { sel = 0, hover = -1 } = b._edit;
            const kind = b.kind;
            const base = bottomOf(b);
            s.set(1, 1, 1);
            for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) {
                const cell = r * n + col;
                let mx, my, y;
                if (kind === 'wall') {
                    const horiz = b.ax === 'h';
                    const along = ((horiz ? b.ex : b.ey) + (col + 0.5) / 3) * TILE, L = (horiz ? b.ey : b.ex) * TILE;
                    mx = horiz ? along : L; my = horiz ? L : along;
                    y = base + (r + 0.5) * LEVEL_H / 3;
                    e.set(0, horiz ? 0 : Math.PI / 2, 0); q.setFromEuler(e);
                } else {
                    const u = (col + 0.5) / 2, v = (r + 0.5) / 2;
                    mx = (b.gx + u) * TILE; my = (b.gy + v) * TILE;
                    if (kind === 'ramp') {
                        const k = b.dir === 0 ? 1 - v : b.dir === 1 ? u : b.dir === 2 ? v : 1 - u;
                        y = base + k * LEVEL_H;
                        e.set(0, RAMP_RY[b.dir], 0); q.setFromEuler(e);
                        e.set(RAMP_TILT, 0, 0); q2.setFromEuler(e); q.multiply(q2);
                    } else {
                        y = base + 0.15;
                        q.identity();
                    }
                }
                p.set(toWorldX(mx), y, toWorldZ(my));
                m4.compose(p, q, s);
                const im = this.editCells[kind + '|' + (((sel >> cell) & 1) ? 'marked' : 'free')];
                const i = im.count++;
                im.setMatrixAt(i, m4);
                c.setScalar(cell === hover ? 1.6 : 1);
                im.setColorAt(i, c);
            }
        }
        for (const im of Object.values(this.editCells)) {
            im.instanceMatrix.needsUpdate = true;
            if (im.instanceColor) im.instanceColor.needsUpdate = true;
        }
    }
}
