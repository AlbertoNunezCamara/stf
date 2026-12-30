// Árboles y matas de estilo dibujo, hechos por código: copas redondas de racimos de hojas (tarjetas con
// recorte por alfa sobre bolas lisas), con la luz de una esfera (sin caras planas), degradado de oscuro
// abajo a claro arriba y balanceo con el viento. Tronco y copa van en la misma malla: un solo dibujo.
import * as THREE from 'three';

export const wind = { value: 0 };   // segundos (Vegetation3D lo avanza en cada render)

function rng(seed) { let s = seed * 7919 + 13; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

// Racimo de hojas (redondeadas) o rama de pino, en gris claro: el color lo pone el vértice
function leafTexture(kind) {
    const N = 256, c = document.createElement('canvas'); c.width = c.height = N;
    const g = c.getContext('2d'), r = rng(kind === 'pine' ? 5 : 3);
    const leaf = (x, y, a, l, w, v) => {
        g.save(); g.translate(x, y); g.rotate(a);
        g.fillStyle = `rgb(${v},${v},${v})`;
        g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(l * 0.45, -w, l, 0); g.quadraticCurveTo(l * 0.45, w, 0, 0); g.fill();
        g.restore();
    };
    if (kind === 'pine') {   // punta hacia abajo del lienzo (v = 0)
        // Rama ancha: manojos de agujas en punta, solapados y echados hacia la punta, cada uno con su mitad en sombra
        const tuft = (x, y, a, l, w, v) => {
            g.save(); g.translate(x, y); g.rotate(a);
            for (const s of [1, -1]) {
                const q = Math.round(v * (s < 0 ? 0.78 : 1)); g.fillStyle = `rgb(${q},${q},${q})`;
                g.beginPath(); g.moveTo(-4, 0); g.quadraticCurveTo(l * 0.3, s * w, l * 0.62, s * w * 0.62); g.lineTo(l * 0.66, s * w * 0.3); g.lineTo(l, 0); g.lineTo(-4, 0); g.fill();
            }
            g.restore();
        };
        g.fillStyle = '#9a9a9a'; g.beginPath(); g.moveTo(N * 0.3, 0); g.lineTo(N * 0.7, 0); g.lineTo(N * 0.5, N * 0.72); g.fill();
        for (let k = 0; k < 11; k++) for (const s of k % 2 ? [-1, 1] : [1, -1]) {
            const t = k / 10, y = 4 + t * 150 + r() * 6;
            tuft(N / 2 - s * 5, y, Math.PI / 2 - s * (1.02 - t * 0.55 + (r() - 0.5) * 0.16), (122 - t * 34) * (0.9 + r() * 0.16), 21 - t * 5, 168 + t * 40 + r() * 44);
        }
        tuft(N / 2, 128, Math.PI / 2, 124, 19, 250);
    } else {
        // Ramitas que salen del centro, con hojas en punta a los dos lados, cada una con su nervio y su mitad en sombra
        const blade = (x, y, a, l, w, v) => {
            g.save(); g.translate(x, y); g.rotate(a);
            for (const s of [-1, 1]) {
                const q = Math.round(v * (s < 0 ? 0.84 : 1)); g.fillStyle = `rgb(${q},${q},${q})`;
                g.beginPath(); g.moveTo(0, 0); g.bezierCurveTo(l * 0.22, s * w, l * 0.7, s * w * 0.85, l, 0); g.lineTo(0, 0); g.fill();
            }
            g.strokeStyle = `rgba(255,255,255,0.35)`; g.lineWidth = 1.6; g.beginPath(); g.moveTo(l * 0.08, 0); g.lineTo(l * 0.86, 0); g.stroke();
            g.restore();
        };
        for (let k = 0; k < 11; k++) {
            const a = k / 11 * Math.PI * 2 + (r() - 0.5) * 0.4, L = 74 + r() * 26, bend = (r() - 0.5) * 0.7, n = 4;
            g.strokeStyle = '#8c8c8c'; g.lineWidth = 3; g.beginPath(); g.moveTo(N / 2, N / 2); g.lineTo(N / 2 + Math.cos(a + bend * 0.5) * L, N / 2 + Math.sin(a + bend * 0.5) * L); g.stroke();
            for (let i = 0; i <= n; i++) for (const s of i === n ? [0] : [-1, 1]) {
                const t = 0.24 + 0.76 * i / n, b = a + bend * 0.5, x = N / 2 + Math.cos(b) * L * t, y = N / 2 + Math.sin(b) * L * t, l = Math.min(34 - i * 1.5 + r() * 6, 124 - Math.hypot(x - N / 2, y - N / 2));
                blade(x, y, b + s * (0.95 - i * 0.08) + (r() - 0.5) * 0.3, l, 10.5, 176 + r() * 74);
            }
        }
        g.fillStyle = '#e6e6e6'; g.beginPath(); g.arc(N / 2, N / 2, 6, 0, 7); g.fill();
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
    const m = mats[kind] = new THREE.MeshStandardMaterial({ map: kind === 'arbusto' ? foliageMaterial('round').map : leafTexture(kind), vertexColors: true, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.9, metalness: 0 });
    m.name = 'follaje-' + kind;
    m.onBeforeCompile = (sh) => {
        sh.uniforms.uWind = wind;
        const big = kind === 'arbusto';
        if (big) sh.uniforms.uSeen = bushSeen;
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
        if (!big) return;
        sh.vertexShader = 'varying vec3 vBush;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
            vBush = transformed;
            #ifdef USE_INSTANCING
                vBush = (instanceMatrix * vec4(vBush, 1.0)).xyz;
            #endif`);
        // Pegado a la cámara, y en el que estás metido, se dibuja solo parte de los píxeles, en rejilla
        sh.fragmentShader = 'varying vec3 vBush;\nuniform vec4 uSeen;\n' + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
            {
                float keep = smoothstep(0.6, 2.6, distance(cameraPosition, vBush));
                if (uSeen.w > 0.5 && distance(vBush.xz, uSeen.xz) < 5.2) keep = min(keep, 0.3);
                vec2 px = floor(gl_FragCoord.xy);
                if (keep < 0.99 && fract(52.9829189 * fract(dot(px, vec2(0.06711056, 0.00583715)))) > keep) discard;
            }`);
    };
    m.customProgramCacheKey = () => kind === 'arbusto' ? 'stf-arbusto' : 'stf-foliage';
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
    // Rama curva de una pieza, que se afina hacia la punta
    limb(from, to, r0 = 0.17, r1 = 0.05, seg = 6, rings = 5) {
        const mid = V(from.x + (to.x - from.x) * 0.38, from.y + (to.y - from.y) * 0.58, from.z + (to.z - from.z) * 0.38);
        const line = new THREE.QuadraticBezierCurve3(from, mid, to), g = new THREE.TubeGeometry(line, rings, 1, seg, false), P = g.attributes.position;
        for (let i = 0; i < P.count; i++) {
            const t = Math.floor(i / (seg + 1)) / rings, o = line.getPointAt(t), r = r0 + (r1 - r0) * t;
            P.setXYZ(i, o.x + (P.getX(i) - o.x) * r, o.y + (P.getY(i) - o.y) * r, o.z + (P.getZ(i) - o.z) * r);
        }
        this.solid(g, (p, n) => this.bark[0].clone().lerp(this.bark[1], Math.min(1, Math.max(0, p.y / 4)) * 0.6 + 0.4 * Math.max(0, n.x * 0.5 + 0.5)));
    }
    // Tronco: tubo por varios puntos, con corteza (surcos) y, abajo, raíces que se abren
    trunkOf(pts, radii, { roots = 5, flare = 0.7, seg = 15, rings = 11, bark = 0.09, twist = 0, ribs = 0 } = {}) {
        const line = new THREE.CatmullRomCurve3(pts), pos = [], idx = [], ph = this.r() * 6, y0 = pts[0].y, groove = [];
        for (let j = 0; j <= rings; j++) {
            const t = Math.pow(j / rings, 1.35), p = line.getPoint(t), f = t * (radii.length - 1), i0 = Math.min(radii.length - 2, Math.floor(f)), r0 = radii[i0] + (radii[i0 + 1] - radii[i0]) * (f - i0);
            const low = Math.exp(-Math.max(0, p.y - y0 - 0.3) * 2.4);
            for (let i = 0; i < seg; i++) {
                const a = i / seg * Math.PI * 2, b = a - twist * (p.y - y0), lobe = Math.pow(0.5 + 0.5 * Math.cos(b * roots + ph + Math.sin(b * 2 + ph) * 0.6), 1.6);   // (twist: vueltas por metro, en radianes)
                const cut = i % 2 ? -1 : 1, r = r0 * (1 + bark * cut * (0.7 + 0.5 * Math.sin(p.y * 3.1 + i * 2.3 + ph)) + low * flare * (0.25 + lobe) + ribs * (lobe - 0.4));
                pos.push(p.x + Math.cos(a) * r, p.y, p.z + Math.sin(a) * r); groove.push(ribs ? (lobe > 0.62 ? 1.5 : lobe < 0.2 ? -2.4 : -0.3) + cut * 0.25 : cut);
                if (j < rings) { const u = j * seg + i, v = j * seg + (i + 1) % seg; idx.push(u, u + seg, v, v, u + seg, v + seg); }
            }
        }
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
        const N = g.attributes.normal, s = SOLID[this.kind], c = new THREE.Color();
        for (const i of idx) {
            const p = V(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]), n = V(N.getX(i), N.getY(i), N.getZ(i)), h = Math.min(1, Math.max(0, p.y / 3.6));
            c.lerpColors(this.bark[0], this.bark[1], Math.min(1, 0.25 + h * 0.35 + (groove[i] > 0 ? 0.42 : 0))).multiplyScalar(0.68 + 0.32 * Math.min(1, Math.max(0, (p.y + 0.1) / 0.9)));
            this.vert(p, n, s[0], s[1], c);
        }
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
// Copa de hojas: solo tarjetas de ramitas, sin nada macizo debajo. blobs = [[x, y, z, r]...] dice por dónde van las masas;
// ramp = [abajo, en medio, arriba]. leaf: medio lado de la tarjeta (m); per: tarjetas por m² de masa; core: las de dentro, oscuras,
// para que no se vea a través; hollow: hueca (arbustos en los que se entra)
function crown(B, blobs, ramp, { per = 1.75, leaf = 0.74, core = 0.45, hollow = false, y0: floor = null } = {}) {
    const [lo, mid, hi] = ramp.map(c => new THREE.Color(c));
    let y0 = Infinity, y1 = -Infinity; const cen = V(0, 0, 0);
    for (const [x, y, z, r] of blobs) { y0 = Math.min(y0, y - r); y1 = Math.max(y1, y + r); cen.add(V(x, y, z)); }
    if (floor !== null) y0 = floor;
    cen.divideScalar(blobs.length); cen.y -= (y1 - y0) * 0.15;
    const c = new THREE.Color();
    // Cada masa con su propio degradado y oscura donde otra la tapa por encima: la copa se lee en varias masas
    const shadeOf = (own) => (k) => (p, n) => {
        const t = Math.max(0, Math.min(1, (p.y - y0) / (y1 - y0) * 0.4 + ((p.y - own[1]) / own[3] * 0.5 + 0.5) * 0.42 + n.y * 0.2));
        let dark = 0;
        for (const b of blobs) if (b !== own && b[1] + b[3] * 0.3 > p.y) dark = Math.max(dark, 1 - Math.max(0, Math.hypot(p.x - b[0], p.y - b[1], p.z - b[2]) - b[3] * 0.85) / 0.55);
        return (t < 0.5 ? c.lerpColors(lo, mid, t * 2) : c.lerpColors(mid, hi, t * 2 - 1)).clone().multiplyScalar(k * (1 - 0.4 * dark));
    };
    const ga = Math.PI * (3 - Math.sqrt(5));
    for (const own of blobs) {
        const [x, y, z, r] = own, shade = shadeOf(own), o = V(x, y, z), nrm = (p) => p.clone().sub(o).normalize().multiplyScalar(0.65).add(p.clone().sub(cen).normalize().multiplyScalar(0.5)).normalize();
        const shell = (n, near, wide, k0, k1, tilt) => {
            const ph = B.r() * 6;
            for (let k = 0; k < n; k++) {
                const h = 1 - (k + 0.5) / n * 1.94, q = Math.sqrt(Math.max(0, 1 - h * h)), a = k * ga + ph + (B.r() - 0.5) * 0.5, d = V(Math.cos(a) * q, h, Math.sin(a) * q);
                const p = o.clone().addScaledVector(d, r * (near + B.r() * wide));   // (a distintas profundidades: el borde no es una bola)
                if (floor !== null && p.y < floor + 0.1) p.y = floor + 0.1 + B.r() * 0.35;
                if (blobs.some(b => b !== own && Math.hypot(p.x - b[0], p.y - b[1], p.z - b[2]) < b[3] * (hollow ? 0.78 : 0.66))) continue;   // (dentro de otra no se vería)
                const face = d.clone().add(V(B.r() - 0.5, B.r() - 0.5, B.r() - 0.5).multiplyScalar(tilt)).normalize();
                const s = leaf * (0.8 + B.r() * 0.4), roll = B.r() * Math.PI * 2, t1 = V(0, 1, 0).cross(face);
                if (t1.lengthSq() < 0.01) t1.set(1, 0, 0); t1.normalize();
                const t2 = face.clone().cross(t1), ax = t1.clone().multiplyScalar(Math.cos(roll) * s).addScaledVector(t2, Math.sin(roll) * s), bx = t1.clone().multiplyScalar(-Math.sin(roll) * s).addScaledVector(t2, Math.cos(roll) * s);
                B.card(p, ax, bx, nrm, shade(k0 + B.r() * (k1 - k0)));
            }
        };
        const area = 4 * Math.PI * r * r;
        if (core) shell(Math.max(5, Math.round(area * per * 0.22)), 0.4, 0.15, core, core + 0.12, 0.8);
        shell(Math.max(6, Math.round(area * per)), 0.74, 0.3, 0.84, 1.14, 1.5);
    }
}

const GREEN = ['#2f7d2c', '#58b83a', '#a4e04e'], PINE = ['#17553a', '#2a8a4a', '#66bd58'];
const ROUND = [   // (copa a escala 1: unos 7,5 m de alto)
    { bark: ['#75502f', '#a87849'], ramp: GREEN, blobs: [[0.1, 5.9, 0, 1.6], [1.9, 4.6, 0.6, 1.25], [-1.8, 4.9, -0.5, 1.35], [0.2, 4.1, 1.85, 1.1], [-0.3, 4.4, -1.8, 1.15]] },
    { bark: ['#75502f', '#a87849'], ramp: GREEN, blobs: [[0.3, 4.9, 0, 1.75], [-0.1, 6.7, 0.1, 1.25], [-1.6, 4.0, 0.8, 1.1], [1.75, 3.9, -0.8, 1.05], [0.3, 3.9, 1.7, 0.85]] },
    { bark: ['#6a452b', '#a2744a'], ramp: ['#3a8a2c', '#6cc53c', '#b9e858'], blobs: [[-1.35, 5.3, 0.3, 1.45], [1.6, 5.9, -0.3, 1.35], [0.2, 4.6, 1.6, 1.1], [0.3, 4.8, -1.7, 1.15], [0.1, 7.0, 0.1, 0.95]] },
    { bark: ['#b9b2a4', '#f1ece0'], ramp: ['#4a932f', '#83cc3f', '#cdee66'], blobs: [[0, 4.2, 0, 1.3], [0.25, 5.8, 0.1, 1.2], [-0.1, 7.2, 0, 0.9], [0.95, 3.9, 0.8, 0.8], [-0.9, 5.0, -0.5, 0.8]] },
    // Ancho y bajo, de copa aplanada
    { bark: ['#6a452b', '#a2744a'], ramp: ['#2b7538', '#4dab40', '#93d64c'], blobs: [[0, 5.0, 0, 1.45], [2.2, 4.7, 0.3, 1.2], [-2.1, 4.9, 0.4, 1.25], [0.5, 4.6, 2.0, 1.1], [-0.3, 4.8, -2.0, 1.15]] },
    // Viejos: copa ancha de cúpulas escalonadas y tronco grueso que se retuerce, con costillas y raíces abiertas
    { old: 1, bark: ['#4f3323', '#8f6240'], ramp: ['#1f5f2c', '#46993a', '#a9cf4a'], blobs: [[0.35, 7.3, -0.2, 2.3], [2.5, 5.7, 0.8, 1.75], [-2.3, 6.1, 0.6, 1.9], [0.1, 5.5, 2.4, 1.6], [-0.5, 5.8, -2.3, 1.7]] },
    { old: -1, bark: ['#553a2a', '#96704e'], ramp: ['#2a6a2a', '#5aa838', '#c0d852'], blobs: [[-0.7, 6.9, 0.3, 2.15], [1.8, 6.4, -0.8, 1.9], [-2.6, 5.3, -0.7, 1.65], [0.7, 5.2, 2.2, 1.65], [3.0, 5.0, 1.2, 1.25]] },
];
const OLD = 1.5;   // (los viejos, de copa ancha: unos 14 m de alto)
function roundTree(d, seed) {
    const B = new Builder('round', seed);
    B.bark = d.bark.map(c => new THREE.Color(c));
    const top = V(0.12, 3.4, 0.05);
    if (d.old) B.trunkOf([V(0, -0.4, 0), V(0.16 * d.old, 1.1, 0.06), V(-0.12 * d.old, 2.4, -0.1), V(top.x, 5.4, top.z)], [0.52, 0.42, 0.4, 0.36], { roots: 4, flare: 1.0, seg: 24, rings: 18, bark: 0.03, twist: 0.95 * d.old, ribs: 0.24 });
    else B.trunkOf([V(0, -0.4, 0), V(0.07, 1.2, 0.03), V(0.02, 2.4, -0.03), V(top.x, 4.3, top.z)], [0.4, 0.31, 0.26, 0.16], { roots: 5, flare: 0.85 });
    // Ramas: cada una sale del tronco hacia arriba y se curva hacia su bola de hojas
    d.blobs.slice(1).forEach(([x, y, z], i) => B.limb(V(0.03, (d.old ? 2.9 : 1.8) + (i % 3) * 0.28, 0), V(x * 0.8, y - 0.35, z * 0.8), d.old ? 0.27 : 0.17));
    B.trunk = B.pos.length / 3;
    crown(B, d.blobs, d.ramp, d.old ? { per: 2.1, leaf: 0.7 } : {});   // (la hoja, del mismo tamaño que la de los demás)
    const F = new Builder('round', seed);
    F.bark = B.bark;
    F.tube(V(0, -0.4, 0), top, d.old ? 0.68 : 0.5, d.old ? 0.45 : 0.3, 4);
    crown(F, d.blobs, d.ramp, { per: 0.36, leaf: 1.35, core: 0 });
    const near = B.build(), far = F.build();
    if (d.old) for (const q of [near, far]) { q.scale(OLD, OLD, OLD); q.computeBoundingBox(); q.computeBoundingSphere(); }
    const lo = Math.min(...d.blobs.map(b => b[1] - b[3] * 0.8)), hi = Math.max(...d.blobs.map(b => b[1] + b[3] * 0.8)), k = d.old ? OLD : 1;
    near.userData.leaves = [lo * k, hi * k]; near.userData.wide = d.old ? 2 : 1;
    return { near, far };
}
// Pino: pisos de ramas anchas que caen, separados para que se lean uno a uno, con la punta clara y el interior oscuro
// form: base (altura de la primera rama, m), pow (panza: < 1 afilado, > 1 lleno), wild (pisos desiguales), droop (lo que caen las puntas), girth (tronco)
function pineTree(seed, snow, H = 9.4, tiers = 7, W = 2.5, { base = 1.45, pow = 1, wild = 0.12, droop = 0.3, girth = 0.34, ramp = PINE } = {}) {
    const B = new Builder('pine', seed), F = new Builder('pine', seed);
    B.bark = F.bark = [new THREE.Color('#5e3422'), new THREE.Color('#b06a43')];
    B.trunkOf([V(0, -0.4, 0), V(0.05, base * 0.5, 0.02), V(0, base + 0.6, 0), V(0, base + (H - base) * 0.5, 0.02)], [girth, girth * 0.82, girth * 0.7, girth * 0.4], { roots: 5, flare: 0.7, rings: base > 4 ? 14 : 11 });
    F.tube(V(0, -0.4, 0), V(0, base + 1, 0), girth * 1.2, girth * 0.8, 5);
    B.trunk = B.pos.length / 3;
    const [lo, mid, hi] = ramp.map(c => new THREE.Color(c)), white = new THREE.Color('#f4faff'), ice = new THREE.Color('#b8dcf2');
    for (let k = 0; k < tiers; k++) {
        const t = k / (tiers - 1), gap = (H - base) / tiers, y0 = base + (H - 1.5 - base) * Math.pow(t, 0.95), r = W * (1 - Math.pow(t, pow) * 0.8) * (1 - wild / 2 + B.r() * wild), h = gap * 1.25 + 0.2, turn = k * 2.4 + B.r();
        // out: 0 en el tronco, 1 en la punta de la rama
        const shade = (bright, up) => (p) => {
            const out = Math.min(1, Math.hypot(p.x, p.z) / r), c = lo.clone().lerp(mid, 0.1 + 0.9 * out).lerp(hi, Math.min(1, Math.max(0, out - 0.45) * 1.25 + t * 0.12 + up));
            if (snow) c.lerp(out > 0.86 ? ice : white, Math.max(0, Math.min(1, 0.1 + out * 0.95 + up * 1.4)));
            return c.multiplyScalar(bright);
        };
        const nrm = (p) => V(p.x, 0.75 * r, p.z).normalize();
        const ring = (B, n, len, drop, wide, bright, up) => {
            for (let i = 0; i < n; i++) {
                const a = turn + (i + (B.r() - 0.5) * 0.4) / n * Math.PI * 2, dir = V(Math.cos(a), 0, Math.sin(a)), side = V(-Math.sin(a), 0, Math.cos(a)), L = r * len * (0.88 + B.r() * 0.24);
                const root = V(0, y0 + h * 0.8, 0).addScaledVector(dir, 0.04), tip = V(0, y0 - drop * gap - droop * (1 - t * 0.6) + (B.r() - 0.5) * 0.2, 0).addScaledVector(dir, L);
                side.y = (B.r() - 0.5) * 0.4;   // (algo ladeadas)
                B.card(root.clone().add(tip).multiplyScalar(0.5), side.multiplyScalar(r * wide), root.clone().sub(tip).multiplyScalar(0.5), nrm, shade(bright + B.r() * 0.16, up));   // (v = 1 en el tronco)
            }
        };
        ring(B, 6, 0.62, -0.1, 0.5, 0.4, -0.3);                                       // relleno oscuro
        ring(B, Math.round(10 - t * 4), 0.98, 0.42, 0.42, 0.66, -0.34);                // vuelta de abajo (verde aunque esté nevado)
        ring(B, Math.round(10 - t * 4), 1.05, 0.02, 0.38, 0.9, 0);
        if (t < 0.9) ring(B, Math.round(7 - t * 3), 0.68, -0.42, 0.34, 1.0, 0.1);
        ring(F, Math.round(6 - t * 2), 1.06, 0.1, 0.64, 0.84, 0); if (k % 2 === 0) ring(F, 4, 0.7, -0.2, 0.6, 0.7, 0);
    }
    // Guía: la punta del árbol
    for (const [q, n] of [[B, 3], [F, 2]]) for (let i = 0; i < n; i++) {
        const a = i / n * Math.PI + 0.4;
        q.card(V(0, H - 0.25, 0), V(Math.cos(a) * 0.42, 0, Math.sin(a) * 0.42), V(0, -1.05, 0), (p) => V(p.x, 0.5, p.z).normalize(), () => snow ? white.clone() : hi.clone().lerp(mid, 0.4));
    }
    const near = B.build(), far = F.build();
    near.userData.leaves = [base - droop - 0.3, H];   // (de dónde a dónde tapa la vista: World)
    return { near, far };
}
const OLIVE = ['#31521b', '#5e8a28', '#a9c23c'], TEAL = ['#12473a', '#1f7a5a', '#58b47c'], MOSS = ['#263f1b', '#4c6d27', '#86a03e'];
const PINES = [   // (alto, pisos, ancho, forma)
    // Altos: tronco grueso y desnudo hasta casi la mitad
    [15.5, 8, 2.9, { base: 6.3, pow: 1.1, wild: 0.2, droop: 0.4, girth: 0.52, ramp: OLIVE }],
    [13.2, 7, 2.55, { base: 5.0, pow: 1.15, wild: 0.26, droop: 0.4, girth: 0.46, ramp: OLIVE }],
    // Normales
    [9.4, 7, 2.45, { base: 1.9, wild: 0.16, ramp: TEAL }],
    [7.8, 6, 2.3, { base: 1.5, pow: 1.05, wild: 0.2, ramp: MOSS }],
    [10.6, 8, 2.35, { base: 2.3, pow: 0.95, wild: 0.24, ramp: TEAL }],
];
// Arbustos grandes, huecos por dentro: caben varias personas de pie y desde fuera no se las ve (World.bushOf)
const BIG_BUSH = [
    [[0, 1.75, 0, 1.95], [2.0, 1.35, 0.5, 1.6], [-2.0, 1.45, -0.4, 1.65], [0.3, 1.25, 2.0, 1.55], [-0.3, 1.35, -2.0, 1.6]],
    [[0.8, 1.85, 0.3, 1.85], [-1.2, 1.6, -0.2, 1.8], [2.2, 1.2, -0.7, 1.45], [-0.4, 1.25, 2.0, 1.55], [0.3, 1.3, -2.0, 1.55], [-2.3, 1.15, 0.8, 1.35]],
];
// Dentro de cuál está tu jugador: ese se ve a medias, para no jugar a ciegas (Viewer3D). xyz en metros, w: 1 = dentro
export const bushSeen = { value: new THREE.Vector4() };
const BUSH = [[[0, 0.55, 0, 0.75], [0.6, 0.42, 0.2, 0.52], [-0.55, 0.42, -0.2, 0.55], [0.05, 0.38, -0.55, 0.45]], [[0, 0.5, 0, 0.62], [0.45, 0.42, -0.3, 0.5], [-0.3, 0.38, 0.42, 0.48]]];
export function bushGeometry(i = 0, ramp = GREEN) {
    const B = new Builder('round', 40 + i);
    crown(B, BUSH[i % BUSH.length], ramp, { per: 6, leaf: 0.4, y0: 0 });
    return B.build();
}

// Plantas pequeñas y madera del suelo (Decor3D.js). Todo a su tamaño en metros, con el pie en y = 0
function blade(B, a, r0, H, lean, w, lo, hi, tipW = 0.12, n = 3, ox = 0, oz = 0) {   // hoja que se curva hacia fuera: tres tramos y punta
    const d = V(Math.cos(a), 0, Math.sin(a)), s = V(-d.z, 0, d.x), at = (t) => d.clone().multiplyScalar(r0 + lean * t * t).setY(H * (t - 0.28 * lean / H * t * t)).add(V(ox, 0, oz)), q = SOLID[B.kind];
    for (let k = 0; k < n; k++) {
        const t0 = k / n, t1 = (k + 1) / n, w0 = w * (1 - t0 * (1 - tipW)), w1 = k === n - 1 ? 0 : w * (1 - t1 * (1 - tipW)), p0 = at(t0), p1 = at(t1), c0 = lo.clone().lerp(hi, t0), c1 = lo.clone().lerp(hi, t1);
        const nn = V(d.x * 0.35, 1, d.z * 0.35).normalize(), v = (p, k2, c) => B.vert(p.clone().addScaledVector(s, k2), nn, q[0], q[1], c);
        v(p0, -w0, c0); v(p0, w0, c0); v(p1, w1, c1);
        if (w1) { v(p0, -w0, c0); v(p1, w1, c1); v(p1, -w1, c1); }
    }
}
const C = (h) => new THREE.Color(h);
function tuft(B, n, H, spread, w, lo, hi) {
    for (let i = 0; i < n; i++) blade(B, i * 2.399 + B.r() * 0.6, B.r() * spread * 0.35, H * (0.6 + B.r() * 0.45), spread * (0.35 + B.r() * 0.75), w * (0.8 + B.r() * 0.4), lo, hi.clone().multiplyScalar(0.88 + B.r() * 0.2));
}
function wood(B, o) {   // tocón: tronco corto con raíces y el corte con sus anillos
    B.bark = o.bark.map(C);
    const top = 0.62, R = 0.36;
    B.trunkOf([V(0, -0.15, 0), V(0.02, 0.25, 0), V(0, top, 0.01)], [R * 1.05, R, R * 0.96], { roots: 5, flare: 0.75, seg: 18, rings: 7, bark: 0.05 });
    const rings = [[1.0, '#c99a62'], [0.86, '#e6bf86'], [0.62, '#cf9f66'], [0.46, '#e9c58e'], [0.22, '#c4925a'], [0, '#b98650']], q = SOLID[B.kind], N = V(0, 1, 0);
    for (let k = 0; k < rings.length - 1; k++) for (let i = 0; i < 18; i++) {
        const P = (r, a) => V(Math.cos(a / 18 * Math.PI * 2) * R * 0.97 * r, top + 0.005 + (1 - r) * 0.012 + Math.sin(a * 1.4) * 0.012 * r, Math.sin(a / 18 * Math.PI * 2) * R * 0.97 * r);
        const c = o.snow ? C('#f3f9ff') : C(rings[k + 1][1]), [r0] = rings[k], [r1] = rings[k + 1];
        for (const [r, j] of [[r0, i], [r1, i], [r0, i + 1], [r0, i + 1], [r1, i], [r1, i + 1]]) B.vert(P(r, j), N, q[0], q[1], c);
    }
}
function cover(B, blobs, lo, hi) {   // musgo o nieve encima de la madera: bultos aplastados
    for (const [x, y, z, a, b, c] of blobs) B.solid(new THREE.SphereGeometry(1, 9, 6).scale(a, b, c).translate(x, y, z), (p) => lo.clone().lerp(hi, Math.min(1, Math.max(0, (p.y - y) / b * 0.6 + 0.4))));
}
function log(B, o) {   // tronco caído, a lo largo de X, con dos muñones y el corte claro en las puntas
    B.bark = o.bark.map(C);
    const from = B.pos.length / 3;
    B.trunkOf([V(0, -1.4, 0), V(0.03, 0, 0.02), V(0, 1.4, 0)], [0.3, 0.29, 0.26], { roots: 3, flare: 0, seg: 16, rings: 8, bark: 0.06 });
    const q = SOLID[B.kind];
    for (const [y, r, up] of [[-1.4, 0.3, -1], [1.4, 0.26, 1]]) for (let i = 0; i < 16; i++) for (const [k0, k1, col] of [[1, 0.55, '#ddb37a'], [0.55, 0, '#c4925a']]) {
        const P = (k, j) => V(Math.cos(j / 8 * Math.PI) * r * k, y, Math.sin(j / 8 * Math.PI) * r * k), n = V(0, up, 0), quad = [P(k0, i), P(k1, i), P(k0, i + 1), P(k0, i + 1), P(k1, i), P(k1, i + 1)];
        for (const p of up > 0 ? quad : [quad[0], quad[2], quad[1], quad[3], quad[5], quad[4]]) B.vert(p, n, q[0], q[1], C(col));
    }
    for (let i = from * 3; i < B.pos.length; i += 3) for (const A of [B.pos, B.nor]) { const x = A[i], y = A[i + 1]; A[i] = y; A[i + 1] = -x + (A === B.pos ? 0.25 : 0); }   // (tumbado)
    B.tube(V(0.5, 0.42, 0.05), V(0.72, 0.8, 0.16), 0.085, 0.055, 7); B.tube(V(-0.6, 0.35, -0.12), V(-0.8, 0.58, -0.42), 0.075, 0.04, 7);
}
const DECOR = {
    Grass: (B) => tuft(B, 17, 0.62, 0.34, 0.024, C('#2f8a2c'), C('#a2df4c')),
    Grass_Short: (B) => tuft(B, 15, 0.36, 0.32, 0.024, C('#379331'), C('#9bdb49')),
    Plant_1: (B) => { for (let i = 0; i < 9; i++) blade(B, i / 9 * 6.28 + B.r() * 0.3, 0.02, 0.4 + B.r() * 0.16, 0.46, 0.075, C('#1f6f36'), C('#6fcf52'), 0.55); },   // (roseta de hojas anchas)
    Plant_3: (B) => {   // helecho
        for (let i = 0; i < 8; i++) {
            const a = i / 8 * 6.28 + B.r() * 0.3, d = V(Math.cos(a), 0, Math.sin(a)), s = V(-d.z, 0, d.x), L = 0.55 + B.r() * 0.15, q = SOLID[B.kind], n = V(d.x * 0.3, 1, d.z * 0.3).normalize();
            const at = (t) => d.clone().multiplyScalar(L * t).setY(0.05 + 0.55 * t - 0.5 * t * t);
            for (let k = 1; k < 9; k++) for (const e of [-1, 1]) {
                const t = k / 9, p = at(t), w = 0.17 * Math.sin(Math.min(1, t * 1.15) * Math.PI * 0.86 + 0.22), c = C('#256f37').lerp(C('#83d356'), t);
                B.vert(at(t - 0.055), n, q[0], q[1], c); B.vert(p.clone().addScaledVector(s, e * w).addScaledVector(d, 0.07).setY(p.y - 0.035), n, q[0], q[1], c); B.vert(at(t + 0.055), n, q[0], q[1], c);
            }
        }
    },
    Flowers: (B) => {
        tuft(B, 8, 0.3, 0.26, 0.022, C('#2f8a2c'), C('#8fd64a'));
        const cols = ['#ffffff', '#ffd23e', '#ff7fb0', '#8f8bff'], q = SOLID[B.kind];
        for (let i = 0; i < 6; i++) {
            const a = i * 2.4 + B.r(), r = 0.06 + B.r() * 0.2, H = 0.34 + B.r() * 0.2, c = V(Math.cos(a) * r, H, Math.sin(a) * r), col = C(cols[(i + (B.r() * 2 | 0)) % 4]), n = V(Math.cos(a) * 0.3, 1, Math.sin(a) * 0.3).normalize();
            B.bark = [C('#2f8a2c'), C('#4aa83a')]; B.tube(V(c.x * 0.5, 0, c.z * 0.5), c, 0.008, 0.007, 3);
            for (let k = 0; k < 6; k++) {   // pétalos
                const b = k / 6 * 6.28, P = (l, o) => c.clone().add(V(Math.cos(b + o) * l, 0.014 * l / 0.06, Math.sin(b + o) * l));
                for (const p of [c, P(0.055, -0.42), P(0.078, 0), c, P(0.078, 0), P(0.055, 0.42)]) B.vert(p, n, q[0], q[1], p === c ? col.clone().multiplyScalar(0.8) : col);
            }
            B.solid(new THREE.IcosahedronGeometry(0.02, 1).translate(c.x, c.y + 0.012, c.z), () => C('#f2a51e'));
        }
    },
    CactusFlower_1: (B) => {   // nopal pequeño con flor
        const pad = (x, y, z, r, tilt) => B.solid(new THREE.SphereGeometry(1, 12, 9).scale(r * 0.8, r, r * 0.34).rotateZ(tilt).translate(x, y, z), (p) => C('#3f7d3c').lerp(C('#8cc65a'), Math.min(1, p.y * 1.1)));
        pad(0, 0.26, 0, 0.3, 0); pad(0.2, 0.62, 0.02, 0.2, -0.5); pad(-0.18, 0.58, -0.03, 0.17, 0.45);
        for (const [x, y] of [[0.31, 0.8], [-0.26, 0.73], [0.05, 0.57]]) for (let k = 0; k < 6; k++) B.card(V(x + Math.cos(k * 1.05) * 0.03, y + 0.02, Math.sin(k * 1.05) * 0.03), V(0.022, 0.012, 0), V(0, 0.03, 0.02), () => V(0, 1, 0), () => C('#ff5f93'));
    },
    TreeStump: (B) => wood(B, { bark: ['#5a3a26', '#9c6f48'] }),
    TreeStump_Moss: (B) => { wood(B, { bark: ['#4a3626', '#83633f'] }); cover(B, [[0.24, 0.6, 0.1, 0.17, 0.05, 0.15], [-0.32, 0.22, 0.2, 0.13, 0.16, 0.12], [0.1, 0.08, -0.46, 0.2, 0.09, 0.14]], C('#3f8a2c'), C('#92d048')); },
    TreeStump_Snow: (B) => { wood(B, { bark: ['#4b3a31', '#83654f'], snow: true }); cover(B, [[0, 0.63, 0, 0.35, 0.1, 0.34], [0.42, 0.06, 0.2, 0.2, 0.08, 0.16]], C('#c9e2f5'), C('#ffffff')); },
    WoodLog: (B) => log(B, { bark: ['#5a3a26', '#9c6f48'] }),
    WoodLog_Moss: (B) => { log(B, { bark: ['#4a3626', '#83633f'] }); cover(B, [[-0.5, 0.5, 0.03, 0.42, 0.08, 0.17], [0.15, 0.49, -0.08, 0.3, 0.07, 0.15], [1.0, 0.46, 0.06, 0.24, 0.06, 0.14]], C('#3f8a2c'), C('#92d048')); },
    WoodLog_Snow: (B) => { log(B, { bark: ['#4b3a31', '#83654f'] }); cover(B, [[-0.45, 0.5, 0, 0.8, 0.12, 0.2], [0.75, 0.48, 0, 0.55, 0.1, 0.18]], C('#c9e2f5'), C('#ffffff')); },
};
// Tramo de seto recortado, en la caja unidad (base en y = 0): cuerpo de esquinas blandas y hojas por las caras.
// De lejos, el cuerpo solo
export function hedgeGeometry() {
    const lo = C('#2c6f2b'), mid = C('#4fa136'), hi = C('#8ccf49');
    const shade = (k) => (p, n) => { const t = Math.min(1, Math.max(0, p.y * 0.62 + n.y * 0.38)); return (t < 0.5 ? lo.clone().lerp(mid, t * 2) : mid.clone().lerp(hi, t * 2 - 1)).multiplyScalar(k); };
    const body = (k, e) => {   // caja con los cantos redondeados y algo de bulto
        const g = new THREE.BoxGeometry(1, 1, 1, 4, 4, 4), P = g.attributes.position;
        for (let i = 0; i < P.count; i++) {
            const v = V(P.getX(i), P.getY(i), P.getZ(i)), c = v.clone().clampScalar(-0.4, 0.4), d = v.clone().sub(c), l = d.length() || 1;
            const b = 0.985 + Math.sin(v.x * 17 + v.y * 9) * Math.sin(v.z * 13 + v.y * 11) * 0.02;
            c.addScaledVector(d, Math.min(1, 0.1 / l)).multiplyScalar(e * b); P.setXYZ(i, c.x, c.y + 0.5, c.z);
        }
        g.computeVertexNormals();
        const B = new Builder('round', 90); B.solid(g, shade(k)); return B;
    };
    const far = body(0.95, 1), B = body(0.72, 0.94);
    for (let a = 0; a < 3; a++) for (const s of [-1, 1]) {
        if (a === 1 && s < 0) continue;
        const u = (a + 1) % 3, v = (a + 2) % 3, set = (p, q, w) => { const o = [0, 0, 0]; o[a] = p; o[u] = q; o[v] = w; return V(...o); };
        for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
            const p = set(s * 0.475, (i + 0.5 + (B.r() - 0.5) * 0.6) / 4 - 0.5, (j + 0.5 + (B.r() - 0.5) * 0.6) / 4 - 0.5), n = set(s, 0, 0).add(V(p.x, p.y, p.z).multiplyScalar(0.5)).normalize();
            const r = B.r() * 6.28, h = 0.2, x = set((B.r() - 0.5) * 0.09, Math.cos(r) * h, Math.sin(r) * h), y = set((B.r() - 0.5) * 0.09, -Math.sin(r) * h, Math.cos(r) * h);
            p.y += 0.5; B.card(p, x, y, () => n, shade(0.94 + B.r() * 0.16));
        }
    }
    const g = far.build(); g.userData.fine = B.build(); g.userData.split = [30, 14];
    return g;
}
export const DECOR_NAMES = Object.keys(DECOR);
export function decorGeometry(name) {
    const B = new Builder('round', 70 + DECOR_NAMES.indexOf(name));
    DECOR[name](B);
    return B.build();
}

// Variantes para Vegetation3D: { tipo: [{ parts, lod, box }] }, con el matiz de cada ejemplar
const tint = (list) => (i, salt) => list[(Math.imul(i + 1, 2654435761 + salt * 97) >>> 16) % list.length];
export function foliageVariants() {
    const mk = ({ near, far }, kind, tones) => ({ parts: [[near, foliageMaterial(kind), tint(tones)]], lod: [[far, foliageMaterial(kind), 0]], box: near.boundingBox.clone(), snow: false });
    const g = ['#ffffff', '#f2ffd9', '#e3f7e0', '#fff6cf'], p = ['#ffffff', '#e6fff2', '#f3ffdc'], s = ['#ffffff', '#f1f7ff'];
    return {
        bush: [...BIG_BUSH, ...BIG_BUSH].map((b, i) => {
            const snow = i >= BIG_BUSH.length;   // (en la nieve, escarchados)
            const B = new Builder('round', 201 + i), F = new Builder('round', 211 + i), ramp = snow ? ['#2f5f58', '#8fb8ba', '#f7fcff'] : i === 1 ? ['#1f5a2e', '#4a9a35', '#a3d150'] : ['#27602a', '#5c9f33', '#b4d957'];
            crown(B, b, ramp, { per: 3.5, leaf: 0.58, core: 0, hollow: true, y0: 0 });
            crown(F, b, ramp, { per: 0.6, leaf: 1.25, core: 0, hollow: true, y0: 0 });
            const near = B.build(), far = F.build();
            return { parts: [[near, foliageMaterial('arbusto'), tint(snow ? s : g)]], lod: [[far, foliageMaterial('round'), 0]], box: near.boundingBox.clone(), snow };
        }),
        round: ROUND.map((d, i) => mk(roundTree(d, 11 + i), 'round', g)),
        cerezo: ROUND.slice(0, 2).map((d, i) => mk(roundTree({ ...d, bark: ['#4a2f2a', '#7a5148'], ramp: ['#d8628f', '#f59cc0', '#ffd9e6'] }, 51 + i), 'round', ['#ffffff', '#fff0f5'])),
        // (serbal: de hoja roja y naranja, en Pueblo Vikingo)
        serbal: ROUND.slice(2, 4).map((d, i) => mk(roundTree({ ...d, bark: ['#6d5a4c', '#b7a591'], ramp: ['#8a2420', '#d2492b', '#f39a45'] }, 61 + i), 'round', ['#ffffff', '#fff1dc'])),
        pine: PINES.map((q, i) => mk(pineTree(21 + i, false, ...q), 'pine', p)),
        snowPine: PINES.slice(0, 4).map((q, i) => mk(pineTree(31 + i, true, ...q), 'pine', s)),
    };
}
