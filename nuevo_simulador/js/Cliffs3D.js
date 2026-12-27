// Salientes de piedra en las paredes de las montañas (Rocks3D.LEDGES): rompen la ladera lisa del terreno. Se
// ponen solos donde la pendiente es fuerte, medio enterrados y siguiendo la cara de la montaña, siempre en el
// mismo sitio (semilla fija). Son parte de la montaña: no se rompen, no cambian por dónde se pisa y paran las
// balas donde se ven (World.shotShapes usa ledgeShapes).
import * as THREE from 'three';
import { LEDGES, rockGeometry, rockMaterial } from './Rocks3D.js';

const STEP = 0.55;            // u. de mapa entre candidatos (4,4 m)
const STEEP = 0.95;           // pendiente (altura / distancia) desde la que hay pared
let placed = null, holder = null;

// env: { groundAt, terrainAt, isOccupied, roadAt, isWaterAt, isSnow, isDesert, toWorldX, toWorldZ, vegetation }
// -> [{ name, snow, m: Matrix4 }]
export function placeLedges(env) {
    let seed = 90721;
    const rand = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    const near = new Map(), key = (x, y) => Math.floor(x) + ',' + Math.floor(y), out = [];
    const put = (x, y, r) => { const k = key(x, y); if (!near.has(k)) near.set(k, []); near.get(k).push([x, y, r]); };
    const free = (x, y, r) => {
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) for (const o of near.get(key(x + i, y + j)) || []) if (Math.hypot(o[0] - x, o[1] - y) < o[2] + r) return false;
        return true;
    };
    for (const l of Object.values(env.vegetation)) for (const it of l) put(it[0], it[1], 0.12 * Math.max(it[3], it[5]));
    const q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ'), p = new THREE.Vector3(), s = new THREE.Vector3(), G = env.groundAt;
    for (let gy = 1.5; gy < 98.5; gy += STEP) for (let gx = 1.5; gx < 98.5; gx += STEP) {
        const x = gx + (rand() - 0.5) * STEP, y = gy + (rand() - 0.5) * STEP, r1 = rand(), r2 = rand(), r3 = rand();
        const d = 0.4, dx = (G(x + d, y) - G(x - d, y)) / (16 * d), dy = (G(x, y + d) - G(x, y - d)) / (16 * d), slope = Math.hypot(dx, dy);
        if (slope < STEEP || env.isWaterAt(x, y)) continue;
        const nx = -dx / slope, ny = -dy / slope;                          // cuesta abajo
        const name = LEDGES[slope > 1.7 ? (r1 < 0.6 ? 1 : 0) : r1 < 0.45 ? 2 : r1 < 0.85 ? 0 : 1], k = 0.85 + r2 * r2 * 0.9;
        const half = { risco_1: 3.5, risco_2: 2.5, risco_3: 4.5 }[name] * k / 8;
        if (!free(x, y, half * 0.8)) continue;
        // En toda su anchura tiene que haber pared (ni asomar por el canto ni pisar un pueblo o un camino)
        let ok = true;
        for (const [u, w] of [[-1, 0], [1, 0], [0, 0.35], [0, -0.35], [-0.7, 0.35], [0.7, 0.35]]) {
            const a = x - ny * u * half + nx * w, b = y + nx * u * half + ny * w;
            if (env.isOccupied(a, b) || env.roadAt(a, b)) { ok = false; break; }
            if (u && !w && Math.abs(G(a, b) - G(x, y)) > half * 8 * 0.7) { ok = false; break; }
        }
        if (!ok) continue;
        put(x, y, half * 0.8);
        const h = { risco_1: 3.4, risco_2: 5.2, risco_3: 2.4 }[name] * k, lean = Math.PI / 2 - Math.atan(slope);
        e.set(-lean * 0.62, Math.atan2(nx, ny), (r3 - 0.5) * 0.22);
        q.setFromEuler(e);
        // Centro del saliente sobre la pared, hundido para que asome cerca de medio metro
        const sink = 0.72 * k;
        p.set(env.toWorldX(x) - nx * sink * Math.sin(Math.atan(slope)), G(x, y) - sink * Math.cos(Math.atan(slope)), env.toWorldZ(y) - ny * sink * Math.sin(Math.atan(slope)));
        p.sub(s.set(0, h / 2, 0).applyQuaternion(q));                      // (el modelo se apoya en y = 0)
        out.push({ name, kind: env.isSnow(x, y) || G(x, y) > 27 ? 'snow' : env.isDesert(x, y) ? 'desert' : (r3 * 7.13) % 1 < 0.14 ? 'moss' : 'stone', tone: r3, m: new THREE.Matrix4().compose(p, q, s.set(k, k, k)) });
    }
    return out;
}
const envOf = (data) => ({ ...data.vegEnv, isOccupied: data.isOccupied, roadAt: data.roadAt, isWaterAt: data.isWaterAt, vegetation: data.vegetation });
export function ledgesOf(data) { return placed && placed.data === data ? placed.list : (placed = { data, list: rockGeometry(LEDGES[0]) ? placeLedges(envOf(data)) : [] }).list; }

// Para las balas: [{ geo, m }]
export const ledgeShapes = (data) => ledgesOf(data).map(({ name, m }) => ({ geo: rockGeometry(name)[0], m: m.toArray() }));

const TONES = { stone: ['#ffffff', '#f3efe6'], moss: ['#ffffff', '#f3efe6'], snow: ['#ffffff', '#f1f3f7'], desert: ['#ffc59f', '#f7bb95'] };
export function buildLedges(scene, data) {
    if (holder) { holder.traverse(o => o.isInstancedMesh && o.dispose()); holder.removeFromParent(); }
    holder = new THREE.Group(); holder.name = 'riscos';
    const pieces = scene.userData.pieces || (scene.userData.pieces = new Set()), sets = new Map(), c = new THREE.Color();
    for (const l of ledgesOf(data)) { const k = l.name + '|' + l.kind; if (!sets.has(k)) sets.set(k, []); sets.get(k).push(l); }
    for (const [k, list] of sets) {
        const [name, kind] = k.split('|');
        rockGeometry(name).forEach((geo, far) => {   // (de cerca, y el de pocos polígonos desde 90 m)
            const mesh = new THREE.InstancedMesh(geo, rockMaterial(kind), list.length);
            list.forEach((l, i) => { mesh.setMatrixAt(i, l.m); mesh.setColorAt(i, c.set(TONES[kind][l.tone < 0.5 ? 0 : 1])); });
            mesh.castShadow = !far; mesh.receiveShadow = true;
            mesh.userData.band = far ? [90, Infinity] : [0, 90];
            mesh.addEventListener('dispose', () => pieces.delete(mesh));
            holder.add(mesh); pieces.add(mesh);
        });
    }
    scene.add(holder);
    console.info(`[Montañas] ${ledgesOf(data).length} salientes`);
    return holder;
}
// El editor ha cambiado el relieve: se vuelven a poner
export function refreshLedges(scene, data) { placed = null; return buildLedges(scene, data); }
