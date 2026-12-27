// Árboles y matas de estilo dibujo, hechos por código: copas redondas de racimos de hojas (tarjetas con
// recorte por alfa sobre bolas lisas), con la luz de una esfera (sin caras planas), degradado de oscuro
// abajo a claro arriba y balanceo con el viento. Tronco y copa van en la misma malla: un solo dibujo.
import * as THREE from 'three';

export const wind = { value: 0 };   // segundos (Vegetation3D lo avanza en cada render)

function rng(seed) { let s = seed * 7919 + 13; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

// Racimo de hojas (redondeadas) o rama de pino, en gris claro: el color lo pone el vértice
function leafTexture(kind) {
    const N = 128, c = document.createElement('canvas'); c.width = c.height = N;
    const g = c.getContext('2d'), r = rng(kind === 'pine' ? 5 : 3);
    const leaf = (x, y, a, l, w, v) => {
        g.save(); g.translate(x, y); g.rotate(a);
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(l * 0.45, -w, l, 0); g.quadraticCurveTo(l * 0.45, w, 0, 0); g.fill();
        g.restore();
    };
    if (kind === 'pine') {   // punta hacia abajo del lienzo (v = 0)
        for (let k = 0; k < 13; k++) for (const s of [-1, 1]) {
            const y = 4 + k * 8, l = 58 * (1 - k / 15);
            leaf(N / 2, y, Math.PI / 2 - s * (1.05 - k * 0.03), l, 7.5, 185 + r() * 70);
        }
        leaf(N / 2, 60, Math.PI / 2, 66, 9, 245);
        g.fillStyle = '#d2d2d2'; g.beginPath(); g.moveTo(N * 0.36, 0); g.lineTo(N * 0.64, 0); g.lineTo(N * 0.5, 80); g.fill();
    } else {
        for (let k = 0; k < 34; k++) {
            const a = r() * Math.PI * 2, d = 12 + r() * 24;
            leaf(N / 2 + Math.cos(a) * d, N / 2 + Math.sin(a) * d, a + (r() - 0.5) * 1.1, 24 + r() * 8, 11, 185 + r() * 55);
        }
        for (let k = 0; k < 12; k++) { const a = r() * Math.PI * 2, d = r() * 20; leaf(N / 2 + Math.cos(a) * d, N / 2 + Math.sin(a) * d, r() * 7, 26, 11, 215 + r() * 40); }
        g.fillStyle = '#e6e6e6'; g.beginPath(); g.arc(N / 2, N / 2, 5, 0, 7); g.fill();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
}

const SOLID = { round: [0.5, 0.5], pine: [0.5, 0.96] };   // (punto opaco del dibujo: para tronco y bolas lisas)
const mats = {};
export function foliageMaterial(kind = 'round') {
    if (mats[kind]) return mats[kind];
    const m = mats[kind] = new THREE.MeshStandardMaterial({ map: leafTexture(kind), vertexColors: true, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.9, metalness: 0 });
    m.name = 'follaje-' + kind;
    m.onBeforeCompile = (sh) => {
        sh.uniforms.uWind = wind;
        sh.vertexShader = 'uniform float uWind;\n' + sh.vertexShader.replace('#include <begin_vertex>', /* glsl */`
            #include <begin_vertex>
            {
                #ifdef USE_INSTANCING
                    vec2 wp = instanceMatrix[3].xz;
                #else
                    vec2 wp = modelMatrix[3].xz;
                #endif
                float bend = smoothstep(0.3, 8.0, position.y);
                float gust = 0.6 + 0.4 * sin(uWind * 0.5 + wp.x * 0.02);
                transformed.x += (sin(uWind * 1.3 + wp.x * 0.11 + wp.y * 0.07) * 0.22 * bend + sin(uWind * 3.1 + position.y * 2.0 + position.z * 2.6) * 0.035 * bend) * gust;
                transformed.z += (cos(uWind * 1.1 + wp.y * 0.13) * 0.16 * bend + sin(uWind * 2.7 + position.x * 2.4) * 0.035 * bend) * gust;
            }`);
        // Las dos caras de una hoja reciben la luz de la copa (sin dar la vuelta a la normal)
        sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
    };
    m.customProgramCacheKey = () => 'stf-foliage';
    return m;
}

// ---------- Piezas ----------
const V = (x, y, z) => new THREE.Vector3(x, y, z);
class Builder {
    constructor(kind, seed) { this.kind = kind; this.pos = []; this.nor = []; this.uv = []; this.col = []; this.r = rng(seed); }
    vert(p, n, u, v, c) { this.pos.push(p.x, p.y, p.z); this.nor.push(n.x, n.y, n.z); this.uv.push(u, v); this.col.push(c.r, c.g, c.b); }
    // Geometría lisa de un solo color por vértice; shade(p, n) -> Color
    solid(geo, shade, normalOf = null) {
        const g = geo.index ? geo.toNonIndexed() : geo, P = g.attributes.position, N = g.attributes.normal, s = SOLID[this.kind];
        for (let i = 0; i < P.count; i++) {
            const p = V(P.getX(i), P.getY(i), P.getZ(i)), n = normalOf ? normalOf(p) : V(N.getX(i), N.getY(i), N.getZ(i));
            this.vert(p, n, s[0], s[1], shade(p, n));
        }
    }
    // Tarjeta de lado 2h centrada en c, con ejes a (ancho) y b (alto)
    card(c, a, b, nrm, shade) {
        const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => ({ p: c.clone().addScaledVector(a, u).addScaledVector(b, v), u: (u + 1) / 2, v: (v + 1) / 2 }));
        for (const k of [0, 1, 2, 0, 2, 3]) { const t = q[k], n = nrm(t.p); this.vert(t.p, n, t.u, t.v, shade(t.p, n)); }
    }
    tube(from, to, r0, r1, seg = 7) {
        const d = to.clone().sub(from), L = d.length(), g = new THREE.CylinderGeometry(r1, r0, L, seg, 1, true);
        g.translate(0, L / 2, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize())).translate(from.x, from.y, from.z);
        const lo = this.bark[0], hi = this.bark[1];
        this.solid(g, (p, n) => lo.clone().lerp(hi, Math.min(1, Math.max(0, p.y / 4)) * 0.6 + 0.4 * Math.max(0, n.x * 0.5 + 0.5)));
    }
    build() {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
        g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
        g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
        g.computeBoundingBox(); g.computeBoundingSphere();
        g.userData.trunk = this.trunk;   // (vértices del tronco y las ramas, los primeros: paran las balas; ShotLine.js)
        return g;
    }
}
// Bolas de hojas: blobs = [[x, y, z, r]...]; ramp = [abajo, en medio, arriba]
function crown(B, blobs, ramp, { per = 26, leaf = 0.62, cards = true, detail = 1 } = {}) {
    const [lo, mid, hi] = ramp.map(c => new THREE.Color(c));
    let y0 = Infinity, y1 = -Infinity; const cen = V(0, 0, 0);
    for (const [x, y, z, r] of blobs) { y0 = Math.min(y0, y - r); y1 = Math.max(y1, y + r); cen.add(V(x, y, z)); }
    cen.divideScalar(blobs.length); cen.y -= (y1 - y0) * 0.15;
    const c = new THREE.Color();
    const shade = (k) => (p, n) => {
        const t = Math.max(0, Math.min(1, (p.y - y0) / (y1 - y0) * 0.72 + n.y * 0.28 + 0.02));
        return (t < 0.5 ? c.lerpColors(lo, mid, t * 2) : c.lerpColors(mid, hi, t * 2 - 1)).clone().multiplyScalar(k);
    };
    for (const [x, y, z, r] of blobs) {
        const o = V(x, y, z), nrm = (p) => p.clone().sub(o).normalize().multiplyScalar(0.65).add(p.clone().sub(cen).normalize().multiplyScalar(0.5)).normalize();
        B.solid(new THREE.IcosahedronGeometry(cards ? r * 0.84 : r, detail).translate(x, y, z), shade(cards ? 0.72 : 0.95), nrm);
        if (!cards) continue;
        const n = Math.round(per * r * r / 3.2), ga = Math.PI * (3 - Math.sqrt(5)), ph = B.r() * 6;
        for (let k = 0; k < n; k++) {
            const h = 1 - (k + 0.5) / n * 1.75;   // (pocas por debajo)
            const q = Math.sqrt(Math.max(0, 1 - h * h)), a = k * ga + ph, d = V(Math.cos(a) * q, h, Math.sin(a) * q);
            const p = o.clone().addScaledVector(d, r * 0.93);
            // (dentro de otra bola no se vería)
            if (blobs.some(b => b[0] !== x && Math.hypot(p.x - b[0], p.y - b[1], p.z - b[2]) < b[3] * 0.8)) continue;
            const face = d.clone().add(V(B.r() - 0.5, B.r() - 0.5, B.r() - 0.5).multiplyScalar(0.9)).normalize();
            const s = r * leaf * (0.85 + B.r() * 0.3), roll = B.r() * Math.PI * 2;
            const t1 = V(0, 1, 0).cross(face); if (t1.lengthSq() < 0.01) t1.set(1, 0, 0); t1.normalize();
            const t2 = face.clone().cross(t1);
            const ax = t1.clone().multiplyScalar(Math.cos(roll) * s).addScaledVector(t2, Math.sin(roll) * s), bx = t1.clone().multiplyScalar(-Math.sin(roll) * s).addScaledVector(t2, Math.cos(roll) * s);
            B.card(p, ax, bx, nrm, shade(0.92 + B.r() * 0.16));
        }
    }
}

const GREEN = ['#2f7d2c', '#58b83a', '#a4e04e'], PINE = ['#17553a', '#2a8a4a', '#66bd58'];
const ROUND = [   // (copa a escala 1: unos 7,5 m de alto)
    { bark: ['#75502f', '#a87849'], ramp: GREEN, blobs: [[0, 5.2, 0, 1.9], [1.6, 4.5, 0.5, 1.35], [-1.5, 4.6, -0.5, 1.4], [0.2, 4.3, 1.6, 1.25], [-0.2, 4.5, -1.6, 1.25]], forks: [[1.1, 4.1, 0.3], [-1.1, 4.1, -0.4]] },
    { bark: ['#75502f', '#a87849'], ramp: GREEN, blobs: [[0.2, 4.8, 0, 2.05], [0.1, 6.3, 0.1, 1.35], [-1.3, 4.1, 0.7, 1.2], [1.4, 4.0, -0.7, 1.2]], forks: [[-0.9, 3.9, 0.5], [1.0, 3.8, -0.5]] },
    { bark: ['#6a452b', '#a2744a'], ramp: ['#3a8a2c', '#6cc53c', '#b9e858'], blobs: [[-0.9, 5.3, 0.2, 1.6], [1.2, 5.6, -0.2, 1.5], [0.1, 4.9, 1.3, 1.35], [0.2, 5.0, -1.4, 1.35], [0.1, 6.4, 0, 1.2]], forks: [[-0.7, 4.7, 0.2], [0.9, 4.9, -0.1]] },
    { bark: ['#b9b2a4', '#f1ece0'], ramp: ['#4a932f', '#83cc3f', '#cdee66'], blobs: [[0, 4.4, 0, 1.45], [0.15, 5.7, 0.1, 1.4], [-0.05, 6.9, 0, 1.05], [0.7, 4.0, 0.7, 0.95]], forks: [[0.6, 3.8, 0.5]] },
];
function roundTree(d, seed) {
    const B = new Builder('round', seed);
    B.bark = d.bark.map(c => new THREE.Color(c));
    const top = V(0.12, 3.4, 0.05);
    B.tube(V(0, -0.4, 0), V(0.05, 1.3, 0), 0.52, 0.32); B.tube(V(0.05, 1.3, 0), top, 0.32, 0.25);
    for (const f of d.forks) B.tube(V(0.08, 2.4, 0.02), V(...f), 0.19, 0.1, 5);
    B.trunk = B.pos.length / 3;
    crown(B, d.blobs, d.ramp);
    const F = new Builder('round', seed);
    F.bark = B.bark;
    F.tube(V(0, -0.4, 0), top, 0.5, 0.3, 4);
    crown(F, d.blobs.slice(0, 3).map(([x, y, z, r]) => [x * 0.9, y, z, r * 1.18]), d.ramp, { cards: false, detail: 1 });
    return { near: B.build(), far: F.build() };
}
// Pino: pisos de ramas que caen, con el borde dentado
function pineTree(seed, snow, H = 9.4, tiers = 5, W = 2.5) {
    const B = new Builder('pine', seed), F = new Builder('pine', seed);
    B.bark = F.bark = [new THREE.Color('#6b4630'), new THREE.Color('#9a6b48')];
    B.tube(V(0, -0.4, 0), V(0, 2.4, 0), 0.42, 0.3); F.tube(V(0, -0.4, 0), V(0, 2.4, 0), 0.42, 0.3, 4);
    B.trunk = B.pos.length / 3;
    const [lo, mid, hi] = PINE.map(c => new THREE.Color(c)), white = new THREE.Color('#f4faff'), ice = new THREE.Color('#b8dcf2');
    for (let k = 0; k < tiers; k++) {
        const t = k / (tiers - 1), y0 = 1.5 + (H - 3.9) * t, r = W * (1 - t * 0.68), h = 2.9 - t * 0.5, turn = B.r() * 6;
        // out: 0 en el tronco, 1 en la punta de la rama
        const shade = (bright) => (p) => {
            const out = Math.min(1, Math.hypot(p.x, p.z) / r), c = lo.clone().lerp(mid, 0.25 + 0.75 * out).lerp(hi, Math.max(0, out - 0.45) * 0.9 + t * 0.15);
            if (snow) c.lerp(out > 0.8 ? ice : white, Math.min(1, 0.25 + out * 0.85));
            return c.multiplyScalar(bright);
        };
        const nrm = (p) => V(p.x, 0.75 * r, p.z).normalize();
        B.solid(new THREE.ConeGeometry(r * 0.8, h * 0.92, 10, 1, true).translate(0, y0 + h * 0.5, 0), shade(0.62), nrm);
        F.solid(new THREE.ConeGeometry(r, h, 7, 1, true).translate(0, y0 + h * 0.45, 0), shade(0.95), nrm);
        const n = Math.round(17 - t * 6);
        for (let i = 0; i < n; i++) {
            const a = turn + (i + (B.r() - 0.5) * 0.4) / n * Math.PI * 2, dir = V(Math.cos(a), 0, Math.sin(a)), side = V(-Math.sin(a), 0, Math.cos(a));
            const root = V(0, y0 + h * 0.86, 0).addScaledVector(dir, 0.05), tip = V(0, y0 - 0.12 + B.r() * 0.25, 0).addScaledVector(dir, r * (1 + B.r() * 0.12));
            const up = root.clone().sub(tip).multiplyScalar(0.5);   // (v = 1 en el tronco)
            B.card(root.clone().add(tip).multiplyScalar(0.5), side.multiplyScalar(r * 0.42), up, nrm, shade(0.92 + B.r() * 0.16));
        }
    }
    return { near: B.build(), far: F.build() };
}
const BUSH = [[[0, 0.55, 0, 0.75], [0.6, 0.42, 0.2, 0.52], [-0.55, 0.42, -0.2, 0.55], [0.05, 0.38, -0.55, 0.45]], [[0, 0.5, 0, 0.62], [0.45, 0.42, -0.3, 0.5], [-0.3, 0.38, 0.42, 0.48]]];
export function bushGeometry(i = 0, ramp = GREEN) {
    const B = new Builder('round', 40 + i);
    crown(B, BUSH[i % BUSH.length], ramp, { per: 105, leaf: 0.62 });
    return B.build();
}

// Variantes para Vegetation3D: { tipo: [{ parts, lod, box }] }, con el matiz de cada ejemplar
const tint = (list) => (i, salt) => list[(Math.imul(i + 1, 2654435761 + salt * 97) >>> 16) % list.length];
export function foliageVariants() {
    const mk = ({ near, far }, kind, tones) => ({ parts: [[near, foliageMaterial(kind), tint(tones)]], lod: [[far, foliageMaterial(kind), 0]], box: near.boundingBox.clone(), snow: false });
    const g = ['#ffffff', '#f2ffd9', '#e3f7e0', '#fff6cf'], p = ['#ffffff', '#e6fff2', '#f3ffdc'], s = ['#ffffff', '#f1f7ff'];
    return {
        round: ROUND.map((d, i) => mk(roundTree(d, 11 + i), 'round', g)),
        cerezo: ROUND.slice(0, 2).map((d, i) => mk(roundTree({ ...d, bark: ['#4a2f2a', '#7a5148'], ramp: ['#d8628f', '#f59cc0', '#ffd9e6'] }, 51 + i), 'round', ['#ffffff', '#fff0f5'])),
        pine: [mk(pineTree(21, false), 'pine', p), mk(pineTree(22, false, 10.4, 6, 2.3), 'pine', p), mk(pineTree(23, false, 8.4, 4, 2.6), 'pine', p)],
        snowPine: [mk(pineTree(31, true), 'pine', s), mk(pineTree(32, true, 10.2, 6, 2.3), 'pine', s)],
    };
}
