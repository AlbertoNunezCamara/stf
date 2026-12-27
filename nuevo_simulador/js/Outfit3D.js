// Reparto propio del juego: once personajes originales sobre los 7 cuerpos base (Bodies3D.js, que trae ya
// esculpidos la cara, las manos, el pelo y la ropa).
//  - Aquí van los colores de cada uno (CAST) y sus piezas sueltas (cascos, faldones, hombreras, mochilas), que
//    son UNA malla con el mismo esqueleto. Medidas en m sobre la pose de reposo: brazos en cruz, mirando a +Z.
// El color del equipo ('T' en las piezas) va siempre en los brazaletes y en algún detalle del traje.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { recolor } from './castStyles.js';
import { bodyGeometry, bodyMaterial, HEAD_C, HEAD_SCALE } from './Bodies3D.js';

const PI = Math.PI;

// ---------- Relieve dibujado en el shader ----------
// Todo va en metros sobre la pose de reposo (vRest). bmp(): normal a partir de una altura (sin texturas);
// fino(f): se apaga cuando el detalle es más pequeño que un píxel, para que de lejos no baile.
const GLSL_DETAIL = `
float h21(vec2 p) { p = fract(p * vec2(127.1, 311.7)); p += dot(p, p + 34.5); return fract(p.x * p.y); }
float vn(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
vec3 bmp(vec3 vp, vec3 n, float h, float k) {
    vec3 dx = dFdx(vp), dy = dFdy(vp), r1 = cross(dy, n), r2 = cross(n, dx);
    float det = dot(dx, r1);
    vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2) * k;
    vec3 o = abs(det) * n - g; float l = dot(o, o);
    return l > 1e-20 ? o / sqrt(l) : n;
}
`;

// ---------- Acabado de las piezas sueltas ----------
// Cada pieza lleva en «mk» (rugosidad, metal, tipo de relieve). Tipos: 0 liso, 1 tela, 2 pelo, 3 cuero,
// 4 madera, 5 metal, 6 paja, 7 luz, 8 hoja. Sale del color, así que picos y alas lo aprovechan igual.
const FINISH = {};
const fin = (v, ...cols) => { for (const c of cols) FINISH[c] = v; };
fin([0.3, 0.85, 5], '#c9773a', '#f0c070', '#e3b54a', '#d2a545', '#e8c06a', '#c98a3a', '#d8a840', '#c9a24a', '#c77b45', '#b86f3c', '#c9742f');
fin([0.38, 0.75, 5], '#8a8fa8', '#8fb7c9', '#c8d3dd', '#9ca3af');
fin([0.45, 0.6, 5], '#3d4450', '#343a45', '#20262e', '#4b5563', '#1b2422', '#2f2a2c');
fin([0.55, 0, 3], '#7a4526', '#4a2c1c', '#8a5a34', '#7b4a2b', '#5a351f', '#8a5a30', '#9a6236', '#3f2c1d', '#3a2a1c', '#5b4a3a', '#4a2f1c', '#a84d12', '#5a3d26', '#3a2a1e');
fin([0.8, 0, 4], '#8a6238', '#7a5433', '#e3bd85', '#b98246', '#d9a35c', '#c98a4e');
fin([0.85, 0, 6], '#e8c377', '#e3a53a');
fin([0.12, 0.05, 0], '#8fe3ff', '#7df5ee');
fin([0.55, 0, 8], '#4d7a34', '#78b347', '#4fa83c', '#7cc94f', '#4f9a3f', '#5aa845');
fin([0.35, 0, 0], '#f4f4fa', '#26233a', '#111118', '#1c1a2b', '#111827');
fin([0.8, 0, 0], '#c96a3f', '#f4ead8', '#8b9484', '#a7b09c', '#fff4fb', '#f3b8e0', '#f7f6ff', '#c9cdf5', '#fdfcf6', '#fff8e6');
export function finish(color, glow = 1, dflt = [0.82, 0, 1]) { return glow > 1.05 ? [0.4, 0, 7] : FINISH[color] || dflt; }
export function markFinish(g, f) {
    const n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set(f, i * 3);
    g.setAttribute('mk', new THREE.BufferAttribute(a, 3));
    return g;
}
// Material de las piezas (personajes, picos y alas)
// rest: por dónde va lo largo de la pieza en «y» (los picos están tumbados)
export function pieceMaterial(k = 1.5, rest = 'position') {
    const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide });
    m.onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 mk; varying vec3 vRest, vMk;')
            .replace('#include <begin_vertex>', `#include <begin_vertex>\nvRest = ${rest}; vMk = mk;`);
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vRest, vMk;\n${GLSL_DETAIL}`)
            .replace('#include <color_fragment>', `#include <color_fragment>
            float zH = 0.0, zR = vMk.x;
            {
                vec3 p = vRest; float kd = floor(vMk.z + 0.5), fw = length(fwidth(p)), n = vn(vec2(p.x + p.z * 0.7, p.y) * 34.0), k = 1.0 - smoothstep(0.001, 0.004, fw);
                if (kd == 1.0) { zH = vn(vec2((p.x + p.z) * 16.0, p.y * 14.0)) * 0.006 + (1.0 - smoothstep(0.0007, 0.002, fw)) * 0.0003 * sin((p.x + p.z) * 1400.0) * sin(p.y * 1400.0); diffuseColor.rgb *= 0.94 + 0.1 * n; }
                else if (kd == 2.0) {            // mechones
                    float a = atan(p.x, p.z + 0.03), s = sin(a * 26.0 + sin(p.y * 38.0) * 1.3) * 0.6 + sin(a * 61.0 + p.y * 45.0) * 0.4;
                    zH = s * 0.0034 * k; zR = 0.46; diffuseColor.rgb *= 1.0 + 0.3 * s * k;
                } else if (kd == 3.0) { float g = vn(vec2(p.x + p.z, p.y) * 170.0); zH = (g * 0.0009 + n * 0.0016) * k; zR += (n - 0.5) * 0.25; diffuseColor.rgb *= 0.82 + 0.34 * n; }
                else if (kd == 4.0) { float g = vn(vec2((p.x + p.z) * 130.0, p.y * 9.0)); zH = g * 0.0016 * k; diffuseColor.rgb *= 0.76 + 0.44 * g; }
                else if (kd == 5.0) { zR += (n - 0.5) * 0.3; zH = vn(vec2(p.x + p.z, p.y) * 22.0) * 0.0018; diffuseColor.rgb *= 0.85 + 0.25 * n; }
                else if (kd == 6.0) { float r = length(p.xz + vec2(0.0, 0.01)), a = atan(p.x, p.z), s = sin((r + p.y * 0.8) * 520.0) * (0.6 + 0.4 * sin(a * 40.0)); zH = s * 0.0009 * k; diffuseColor.rgb *= 1.0 + 0.16 * s * k; }
                else if (kd == 7.0) diffuseColor.rgb *= 0.42;      // (la luz la pone el brillo propio, y así no se quema)
                else if (kd == 8.0) { zH = n * 0.002; diffuseColor.rgb *= 0.84 + 0.3 * n; }
            }`)
            .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(zR, 0.05, 1.0);')
            .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vMk.y;')
            .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\nnormal = bmp(-vViewPosition, normal, zH, ${k.toFixed(2)});`)
            .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
            totalEmissiveRadiance += diffuseColor.rgb * (vMk.z > 6.5 && vMk.z < 7.5 ? 1.05 : 0.14 * pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0));`);
    };
    m.customProgramCacheKey = () => 'stf-piezas-' + k + rest;
    return m;
}

// ---------- Piezas ----------
let low = false;                 // haciendo la versión ligera (la que se ve de lejos)
const seg = (n) => low ? Math.max(5, Math.round(n * 0.42)) : n;
export const at = (g, p = [0, 0, 0], r = null) => { if (r) g.rotateX(r[0]).rotateY(r[1]).rotateZ(r[2]); return g.translate(...p); };
export const sph = (r, p, s = [1, 1, 1], rot) => at(new THREE.SphereGeometry(r, seg(r < 0.03 ? 12 : 26), seg(r < 0.03 ? 8 : 18)).scale(...s), p, rot);
export const dome = (r, p, s = [1, 1, 1], rot, cut = 0.5) => at(new THREE.SphereGeometry(r, seg(28), seg(14), 0, PI * 2, 0, PI * cut).scale(...s), p, rot);
export const cyl = (a, b, h, p, rot, n = 26) => at(new THREE.CylinderGeometry(a, b, h, seg(n)), p, rot);
export const cone = (r, h, p, rot, s = [1, 1, 1], n = 18) => at(new THREE.ConeGeometry(r, h, seg(n)).scale(...s), p, rot);
export const tor = (R, r, p, rot, s = [1, 1, 1]) => at(new THREE.TorusGeometry(R, r, seg(10), seg(34)).scale(...s), p, rot);
export const box = (w, h, d, p, rot, r = 0.02) => at(new RoundedBoxGeometry(w, h, d, low ? 1 : 3, Math.min(r, w / 2.1, h / 2.1, d / 2.1)), p, rot);
// (el perfil, con las esquinas redondeadas)
const soft = (P) => P.flatMap((p, i) => { if (!i || i === P.length - 1) return [p]; const m = (q, k) => [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k], a = P[i - 1], b = P[i + 1], A = m(a, 0.28), B = m(b, 0.28); return [A, [(A[0] + B[0] + 2 * p[0]) / 4, (A[1] + B[1] + 2 * p[1]) / 4], B]; });
export const lathe = (pts, p, s = [1, 1, 1], n = 56) => at(new THREE.LatheGeometry((pts.length > 5 && !low ? soft(pts) : pts).map(q => new THREE.Vector2(...q)), seg(n)).scale(...s), p);
export const leaf = (l, w, p, rot) => at(new THREE.SphereGeometry(0.5, 8, 6).scale(w, l, w * 0.25).translate(0, l * 0.45, 0), p, rot);   // (nace en p, hacia arriba)
const H = [PI / 2, 0, 0], X = [0, 0, PI / 2];   // tumbado hacia delante / a lo ancho

// Faldón o abrigo: tubo de la cadera hacia abajo que sigue a las piernas (a0..a1: ángulo que cubre; 0 =
// delante), con pliegues que se abren hacia el bajo
// from: solo la franja de ese largo para abajo (un ribete por fuera de la misma falda)
function skirt(len, flare, a0 = 0, a1 = PI * 2, from = 0) {
    const top = 1.0, n = low ? 32 : 60, g = new THREE.CylinderGeometry(1, 1, len - from, n, from ? 2 : low ? 4 : 8, true, a0, a1 - a0).translate(0, top - (len + from) / 2, 0);
    const P = g.attributes.position;
    for (let i = 0; i < P.count; i++) {
        const y = P.getY(i), d = top - y, a = Math.atan2(P.getX(i), P.getZ(i)), t = Math.min(1, d / 0.35);
        const r = (0.173 + (flare + 0.002) * d / len + (from ? 0.0025 : 0)) * (1 + t * 0.055 * Math.sin(a * 11 + Math.sin(a * 3) * 1.2));
        P.setX(i, Math.sin(a) * r); P.setZ(i, Math.cos(a) * r * 0.9);
    }
    g.computeVertexNormals();
    if (a1 - a0 > PI * 2 - 0.01) {      // (sin costura de luz donde se cierra)
        const N = g.attributes.normal, w = n + 1;
        for (let k = 0; k < N.count; k += w) {
            const v = new THREE.Vector3().fromBufferAttribute(N, k).add(new THREE.Vector3().fromBufferAttribute(N, k + n)).normalize();
            N.setXYZ(k, v.x, v.y, v.z); N.setXYZ(k + n, v.x, v.y, v.z);
        }
    }
    g.userData.skirt = top;
    return g;
}
class Kit {
    constructor(skel, body, team, hair, re = (c) => c) {
        this.hair = hair; this.re = re;   // (re: los colores del estilo, castStyles.js)
        this.idx = Object.fromEntries(skel.bones.map((b, i) => [b.name, i])); this.team = team; this.list = [];
        const inv = (n) => skel.boneInverses[this.idx[n]].clone().invert().elements[12];
        this.sh = inv('upperarm_l'); this.el = inv('lowerarm_l'); this.wr = inv('hand_l');
        this.w = body === 'f' ? 0.86 : 1;    // (hombros y pecho más estrechos)
    }
    // glow: el color brilla (con el bloom)
    add(bone, color, geos, glow = 1, bone2 = null, w2 = null) {
        const mk = finish(color, glow, color === this.hair ? [0.5, 0, 2] : undefined);
        const c = new THREE.Color(color === 'T' ? this.team : this.re(color)).multiplyScalar(glow), i0 = this.idx[bone], tl = this.idx.thigh_l, tr = this.idx.thigh_r;
        if (i0 == null) return;
        for (let g of [].concat(geos)) {
            const top = g.userData.skirt;
            g.deleteAttribute('uv'); if (g.index) g = g.toNonIndexed();
            markFinish(g, mk);
            const P = g.attributes.position, n = P.count, col = new Float32Array(n * 3), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
            for (let i = 0; i < n; i++) {
                c.toArray(col, i * 3); si[i * 4] = i0; sw[i * 4] = 1;
                if (bone2) { const k = w2(P.getX(i), P.getY(i), P.getZ(i)); si[i * 4 + 1] = this.idx[bone2] ?? i0; sw[i * 4] = 1 - k; sw[i * 4 + 1] = k; }
                if (top) {   // (faldón: la mitad de arriba con la cadera, la de abajo con cada pierna)
                    const k = Math.min(0.85, Math.max(0, top - P.getY(i)) * 2.4), l = 0.5 + 0.5 * Math.max(-1, Math.min(1, P.getX(i) / 0.09));
                    si[i * 4 + 1] = tl; si[i * 4 + 2] = tr; sw[i * 4] = 1 - k; sw[i * 4 + 1] = k * l; sw[i * 4 + 2] = k * (1 - l);
                }
            }
            g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
            this.list.push(g);
        }
    }
    // Piezas de la cabeza: crecen con ella (coordenadas de la cabeza sin agrandar)
    head(color, geos, glow) { const k = HEAD_SCALE; this.add('Head', color, [].concat(geos).map(g => g.translate(0, -HEAD_C, 0).scale(k, k, k).translate(0, HEAD_C, 0)), glow); }
    back(color, geos, glow) { this.add('spine_03', color, geos, glow); }
    // Lo mismo a los dos lados: f(s) con s = 1 (izquierda, +X) o -1; b sin el sufijo _l / _r
    pair(b, color, f, glow) { for (const s of [1, -1]) this.add(b + (s > 0 ? '_l' : '_r'), color, f(s), glow); }
    // Puño vuelto: un tubo con grosor, abierto hacia la mano y con un ribete en cada borde
    cuffs(color, r = 0.062, w = 0.07) {
        const q = r * 0.86, h = w / 2, t = Math.min(0.005, w / 6), prof = [[q - 0.012, -h * 0.6], [q, -h], [q + t, -h], [q + t, -h + t * 2], [q + t * 0.4, -h + t * 2.6], [r - 0.002, h - t * 2.6], [r + t, h - t * 2], [r + t, h], [r - t, h], [r - 0.014, h * 0.6]];
        this.pair('lowerarm', color, s => at(new THREE.LatheGeometry(prof.map(p => new THREE.Vector2(...p)), seg(34)), [s * (this.wr - 0.075), 1.436, -0.068], [0, 0, s * PI / 2]));
    }
    pads(color, geo) { this.pair('upperarm', color, geo || (s => [dome(0.101, [s * (this.sh + 0.030), 1.452, -0.064], [1.02, 0.86, 1], [0, 0, -s * 0.4], 0.5), at(new THREE.TorusGeometry(0.1015, 0.0065, seg(8), seg(34)).rotateX(PI / 2).scale(1.02, 1, 1), [s * (this.sh + 0.030), 1.452, -0.064], [0, 0, -s * 0.4])])); }
// Lo que va en la rodilla se dobla como el pantalón (mismo reparto entre muslo y pantorrilla que en esculpir.py)
    knee(color, f) { for (const s of [1, -1]) { const n = s > 0 ? '_l' : '_r'; this.add('calf' + n, color, f(s), 1, 'thigh' + n, (x, y) => { const t = Math.min(1, Math.max(0, (y - 0.475) / 0.11)); return t * t * (3 - 2 * t); }); } }
    knees(color) { this.knee(color, s => [at(new RoundedBoxGeometry(0.088, 0.112, 0.05, low ? 1 : 5, 0.024), [s * 0.0895, 0.532, this.kz - 0.003]), at(new RoundedBoxGeometry(0.056, 0.074, 0.03, low ? 1 : 4, 0.013), [s * 0.0895, 0.532, this.kz + 0.016])]); }
    // Hebilla del cinturón (z: por dónde pasa el cinturón en cada cuerpo)
    buckle(z) { this.add('pelvis', '#e3b54a', [at(new THREE.TorusGeometry(0.022, 0.0055, 8, 4).rotateZ(PI / 4).scale(1.25, 1, 1), [0, 1.012, z + 0.002]), box(0.006, 0.03, 0.008, [0, 1.012, z + 0.002], null, 0.002)]); }
    pouches(color) { this.add('pelvis', color, [box(0.07, 0.085, 0.05, [0.15 * this.w + 0.02, 0.95, 0.03], [0, 1.2, 0]), box(0.07, 0.085, 0.05, [-0.15 * this.w - 0.02, 0.95, 0.03], [0, -1.2, 0]), box(0.08, 0.07, 0.045, [0.075, 0.95, 0.12])]); }
}

// ---------- El reparto ----------
const CAST = [
    { name: 'Brasa', skin: '#c98a5e', hair: '#b8371f', eye: '#e08a1e', top: '#e9dcc4', top2: '#7a4526', pants: '#3a3f4b', boots: '#4a2c1c', leather: '#4a2c1c', glove: '#e2711d', pat: 3,
        make(k) {   // herrera: careta levantada, delantal de cuero y una fragua a la espalda
            k.head('#3d4450', [box(0.19, 0.15, 0.05, [0, 1.815, 0.115], [-0.75, 0, 0], 0.025), tor(0.104, 0.011, [0, 1.75, 0], [PI / 2 - 0.15, 0, 0])]);
            k.head('#ff9a2e', box(0.13, 0.05, 0.02, [0, 1.838, 0.137], [-0.75, 0, 0]), 2);
            k.add('pelvis', '#7a4526', [skirt(0.4, 0.05, -0.75, 0.75)]); k.add('pelvis', '#e2711d', tor(0.155, 0.014, [0, 0.99, 0], H, [1, 0.9, 1]));
            k.cuffs('#a84d12', 0.072, 0.12); k.knees('#4a2c1c'); k.pads('T');
            k.back('#343a45', [cyl(0.12, 0.14, 0.34, [0, 1.25, -0.25]), cyl(0.035, 0.045, 0.26, [0.05, 1.5, -0.27]), cyl(0.055, 0.055, 0.03, [0.05, 1.63, -0.27])]);
            k.back('#c98a3a', [tor(0.13, 0.012, [0, 1.37, -0.25], H), tor(0.14, 0.012, [0, 1.13, -0.25], H), tor(0.062, 0.012, [0, 1.24, -0.378])]);
            k.back('#ff7a1a', sph(0.055, [0, 1.24, -0.365], [1, 1, 0.35]), 2.4);
        } },
    { name: 'Marejada', skin: '#e0a57a', hair: '#222', eye: '#1ea7b8', top: '#1f8f8a', top2: '#e8a33d', pants: '#17605f', boots: '#5b4a3a', glove: '#5b4a3a', pat: 2, face: 0,
        make(k) {   // buzo: escafandra de cobre con ojos de buey y dos bombonas
            k.head('#c9773a', [sph(0.15, [0, 1.7, 0.01]), tor(0.115, 0.024, [0, 1.575, 0], H), tor(0.078, 0.018, [0, 1.705, 0.142]), tor(0.045, 0.014, [0.142, 1.71, 0.01], [0, PI / 2, 0]), tor(0.045, 0.014, [-0.142, 1.71, 0.01], [0, PI / 2, 0]), cyl(0.022, 0.03, 0.05, [0, 1.86, 0])]);
            k.head('#7df5ee', [sph(0.074, [0, 1.705, 0.142], [1, 1, 0.38]), sph(0.042, [0.14, 1.71, 0.01], [0.3, 1, 1]), sph(0.042, [-0.14, 1.71, 0.01], [0.3, 1, 1])], 1.5);
            k.head('#0c3a40', [sph(0.013, [0.027, 1.71, 0.168], [1, 1.5, 0.5]), sph(0.013, [-0.027, 1.71, 0.168], [1, 1.5, 0.5])]);
            k.head('#f0c070', [0, 1, 2, 3, 4, 5, 6, 7].map(i => sph(0.009, [Math.cos(i * PI / 4) * 0.075, 1.705 + Math.sin(i * PI / 4) * 0.078, 0.16])));
            k.back('#c9773a', [lathe([[0.1, 0.05], [0.17, 0.02], [0.215, -0.05], [0.205, -0.075]], [0, 1.47, -0.01], [k.w, 1, 0.8])]);
            k.back('#f0c070', [0, 1, 2, 3, 4, 5].map(i => sph(0.016, [Math.cos(i * PI / 3 + 0.5) * 0.18 * k.w, 1.465, Math.sin(i * PI / 3 + 0.5) * 0.145 - 0.01])));
            k.back('T', [-1, 1].map(s => at(new THREE.CapsuleGeometry(0.068, 0.24, 6, 14), [s * 0.08, 1.25, -0.22]))); k.back('#5b4a3a', box(0.3, 0.04, 0.12, [0, 1.25, -0.2]));
            k.back('#e8e2d2', [-1, 1].map(s => cyl(0.02, 0.028, 0.05, [s * 0.08, 1.46, -0.22])));
            k.add('pelvis', '#4b5563', [-2, -1, 0, 1, 2].map(i => box(0.05, 0.075, 0.04, [Math.sin(i * 0.62) * 0.158, 0.975, Math.cos(i * 0.62) * 0.14], [0, i * 0.62, 0]))); k.cuffs('#e8a33d', 0.066, 0.04); k.knees('#c9773a');
        } },
    { name: 'Farolero', skin: '#d8b48a', hair: '#222', eye: '#fff', top: '#2f6b58', top2: '#d2a545', pants: '#434a5c', boots: '#1f1a18', leather: '#3a2a1c', glove: '#e9dfc8', pat: 2, face: 0,
        make(k) {   // su cabeza es un farol de calle encendido
            k.head('#ffd977', [cyl(0.082, 0.062, 0.17, [0, 1.69, 0], null, 6)], 1.7);
            k.head('#20262e', [cyl(0.075, 0.06, 0.03, [0, 1.595, 0], null, 6), cone(0.125, 0.09, [0, 1.82, 0], null, [1, 1, 1], 6), cyl(0.118, 0.118, 0.018, [0, 1.777, 0], null, 6), sph(0.02, [0, 1.875, 0]), tor(0.034, 0.008, [0, 1.915, 0]), ...[0, 1, 2, 3, 4, 5].map(i => { const a = i * PI / 3; return cyl(0.007, 0.007, 0.18, [Math.sin(a) * 0.074, 1.69, Math.cos(a) * 0.074], [0.11 * Math.cos(a), 0, -0.11 * Math.sin(a)], 6); }), sph(0.013, [0.028, 1.7, 0.07], [1, 1.7, 0.6]), sph(0.013, [-0.028, 1.7, 0.07], [1, 1.7, 0.6])]);
            k.add('pelvis', '#2f6b58', skirt(0.52, 0.1, 0.35, PI * 2 - 0.35)); k.add('pelvis', '#d2a545', skirt(0.52, 0.1, 0.35, PI * 2 - 0.35, 0.492));
            k.back('#275a4a', lathe([[0.092, 0], [0.1, 0.05], [0.135, 0.105], [0.145, 0.1], [0.115, 0.03], [0.12, -0.03]], [0, 1.49, -0.015], [1, 1, 0.95])); k.back('T', [cone(0.045, 0.16, [0.02, 1.37, 0.125], [PI, 0, 0.12], [1, 1, 0.4]), sph(0.03, [0, 1.46, 0.115])]);
            k.pads('#d2a545', s => [dome(0.09, [s * (k.sh + 0.03), 1.47, -0.06], [1.1, 0.45, 1])]); k.cuffs('#d2a545', 0.066, 0.035);
            k.back('#5a3d26', box(0.24, 0.2, 0.1, [0, 1.2, -0.19])); k.back('#f3ead2', [-0.07, 0, 0.07].map((x, i) => cyl(0.026, 0.026, 0.2 + i * 0.03, [x, 1.36 + i * 0.012, -0.19]))); k.back('#ffb733', [-0.07, 0, 0.07].map((x, i) => sph(0.018, [x, 1.485 + i * 0.027, -0.19], [0.8, 1.7, 0.8])), 2.2);
        } },
    { name: 'Zumbia', skin: '#8a5636', hair: '#2a1a14', eye: '#6b3f1d', top: '#f7c62f', top2: '#3a2a1e', pants: '#f3ead6', boots: '#8a5a30', leather: '#8a5a30', glove: '#f3ead6', pat: 1,
        make(k) {   // apicultora: sombrero de paja, gafas y una colmena
            k.head('#e8c377', lathe([[0, 0.12], [0.06, 0.115], [0.098, 0.06], [0.104, 0], [0.17, -0.012], [0.225, -0.035], [0.222, -0.045], [0.1, -0.02]], [0, 1.775, -0.01])); k.head('T', tor(0.105, 0.014, [0, 1.79, -0.01], H));
            k.head('#f7c62f', [sph(0.024, [0.1, 1.83, 0.05], [1, 0.85, 1.3])]); k.head('#ffffff', [sph(0.018, [0.115, 1.853, 0.045], [1.4, 0.3, 0.9]), sph(0.018, [0.085, 1.853, 0.045], [1.4, 0.3, 0.9])]);
            k.add('pelvis', '#f7c62f', skirt(0.2, 0.09)); k.add('pelvis', '#3a2a1e', skirt(0.2, 0.09, 0, PI * 2, 0.165)); k.cuffs('#f7c62f', 0.07, 0.09); k.pouches('#8a5a30');
            k.back('#e3a53a', [[0.085, 1.1], [0.125, 1.165], [0.14, 1.235], [0.13, 1.305], [0.1, 1.37], [0.058, 1.425]].map(([r, y]) => tor(r - 0.028, 0.045, [0, y, -0.25], H))); k.back('#4a2f18', sph(0.036, [0, 1.17, -0.385], [1, 1, 0.5]));
            k.back('#f7c62f', [[0.15, 1.42, -0.3], [-0.16, 1.3, -0.33]].map(p => sph(0.026, p, [1.4, 1, 1]))); k.back('#2a1a14', [[0.155, 1.42, -0.3], [-0.155, 1.3, -0.33]].map(p => tor(0.021, 0.008, p, [0, PI / 2, 0]))); k.back('#ffffff', [[0.15, 1.452, -0.3], [-0.16, 1.332, -0.33]].map(p => sph(0.022, p, [0.8, 0.3, 1.8])));
        } },
    { name: 'Estafeta', skin: '#f3c7a2', hair: '#8a5326', eye: '#3a8f4a', top: '#c8d3dd', top2: '#d6402f', pants: '#5b6470', boots: '#7b4a2b', leather: '#8a5a34', glove: '#7b4a2b', pat: 4,
        make(k) {   // cartero volador: gorro de aviador, bufanda al viento y un avión de papel gigante
            k.head('#e8c06a', [-1, 1].map(s => tor(0.036, 0.011, [s * 0.041, 1.79, 0.1], [-0.55, 0, 0]))); k.head('#8fe3ff', [-1, 1].map(s => sph(0.034, [s * 0.041, 1.79, 0.1], [1, 1, 0.4], [-0.55, 0, 0])), 1.3); k.head('#4a2f1c', tor(0.11, 0.012, [0, 1.775, -0.01], H, [0.98, 1.06, 1]));
            const plane = new THREE.BufferGeometry(), A = [0, 1.68, -0.24], B = [0, 1.02, -0.24], C = [0, 1.02, -0.36], L = [0.32, 1.0, -0.2], R = [-0.32, 1.0, -0.2], tri = [A, L, B, A, B, L, A, B, R, A, R, B, A, B, C, A, C, B].flat();
            plane.setAttribute('position', new THREE.Float32BufferAttribute(tri, 3)); plane.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(36).fill(0), 2)); plane.computeVertexNormals(); k.back('#fdfcf6', plane);
            k.back('#d6402f', box(0.05, 0.05, 0.05, [0, 1.3, -0.24]));
            k.add('pelvis', '#9a6236', [box(0.075, 0.2, 0.23, [-0.215 * k.w, 0.87, 0.0], null, 0.03)]); k.add('pelvis', '#f3ead2', box(0.03, 0.11, 0.15, [-0.25 * k.w, 0.9, 0], null, 0.005)); k.add('pelvis', '#d6402f', sph(0.022, [-0.27 * k.w, 0.9, 0], [0.5, 1, 1]));
            k.cuffs('#5a351f', 0.068, 0.1); k.pads('#7b4a2b'); k.knees('#d6402f');
        } },
    { name: 'Maceta', skin: '#6fae4e', hair: '#222', eye: '#fff', top: '#f2e6c8', top2: '#3f6fa8', pants: '#3f6fa8', boots: '#3d6b3a', leather: '#9a6236', glove: '#d98a4a', pat: 3, face: 0,
        make(k) {   // una maceta con piernas, planta en flor y regadera
            k.head('#c96a3f', [lathe([[0, 0], [0.085, 0], [0.122, 0.17], [0.145, 0.17], [0.15, 0.225], [0.125, 0.225], [0.115, 0.19]], [0, 1.575, 0.005])]); k.head('#4a2f20', cyl(0.12, 0.12, 0.01, [0, 1.77, 0.005]));
            k.head('#2a1712', [-1, 1].map(s => sph(0.017, [s * 0.042, 1.68, 0.108], [1, 1.6, 0.5]))); k.head('#ffffff', [-1, 1].map(s => sph(0.006, [s * 0.042 + 0.005, 1.69, 0.117]))); k.head('#2a1712', at(new THREE.TorusGeometry(0.022, 0.005, 6, 12, PI), [0, 1.65, 0.106], [PI + 0.2, 0, 0])); k.head('#ef8f73', [-1, 1].map(s => sph(0.014, [s * 0.069, 1.648, 0.085], [1, 0.7, 0.4])));
            k.head('#4fa83c', [0, 1, 2, 3, 4, 5, 6].map(i => leaf(0.17 + (i % 2) * 0.05, 0.08, [Math.sin(i * 0.9) * 0.05, 1.77, Math.cos(i * 0.9) * 0.05], [0.95, i * 0.9, 0]))); k.head('#7cc94f', [cyl(0.009, 0.012, 0.17, [0, 1.85, 0])]);
            k.head('T', [0, 1, 2, 3, 4, 5].map(i => sph(0.034, [Math.cos(i * PI / 3) * 0.042, 1.955 + Math.sin(i * PI / 3) * 0.042, 0.008], [1, 1, 0.45]))); k.head('#ffe27a', sph(0.026, [0, 1.955, 0.018]));
            k.pads('#4fa83c', s => [0, 1, 2].map(i => leaf(0.15, 0.085, [s * (k.sh - 0.02), 1.51, -0.06 + (i - 1) * 0.05], [(i - 1) * 0.7, 0, -s * 1.35]))); k.cuffs('#4fa83c', 0.062, 0.05); k.pouches('#9a6236');
            k.back('#8fb7c9', [cyl(0.11, 0.13, 0.22, [0, 1.22, -0.24]), cyl(0.018, 0.03, 0.26, [0.19, 1.3, -0.24], [0, 0, -0.75]), cone(0.05, 0.06, [0.285, 1.39, -0.24], [0, 0, 2.4]), tor(0.085, 0.014, [-0.11, 1.26, -0.24]), tor(0.115, 0.012, [0, 1.33, -0.24], H)]);
        } },
    { name: 'Nimbo', skin: '#b98ad6', hair: '#fff4fb', eye: '#ffd24a', top: '#4a52b8', top2: '#ffd86b', pants: '#363c8c', boots: '#f3f0ff', glove: '#f3f0ff', pat: 0,
        make(k) {   // pelo de nube, capa de noche estrellada y una luna
            k.head('#ffd86b', [-1, 1].flatMap(s => [box(0.012, 0.045, 0.012, [s * 0.09, 1.625, 0.01], [0, 0, 0.5], 0.003), box(0.012, 0.045, 0.012, [s * 0.09, 1.595, 0.01], [0, 0, 0.5], 0.003)]), 1.6);
            k.add('pelvis', '#4a52b8', skirt(0.26, 0.12)); k.add('pelvis', '#ffd86b', skirt(0.26, 0.12, 0, PI * 2, 0.23));
            k.back('T', [lathe([[0.1, 0.03], [0.165, 0.012], [0.225, -0.05], [0.245, -0.13], [0.232, -0.13]], [0, 1.5, -0.015], [k.w, 1, 0.84])]); k.back('#ffd86b', [sph(0.03, [0, 1.44, 0.18], [1, 1, 0.5])], 1.5);
            const moon = new THREE.TorusGeometry(0.15, 0.045, 10, 24, PI * 1.25); const P = moon.attributes.position; for (let i = 0; i < P.count; i++) { const a = Math.atan2(P.getY(i), P.getX(i)), t = ((a + PI * 2) % (PI * 2)) / (PI * 1.25), w = Math.max(0.05, Math.sin(Math.min(1, t) * PI)), cx = Math.cos(a) * 0.15, cy = Math.sin(a) * 0.15; P.setXYZ(i, cx + (P.getX(i) - cx) * w * 1.25, cy + (P.getY(i) - cy) * w * 1.25, P.getZ(i) * w); } moon.computeVertexNormals();
            k.back('#ffe9a3', at(moon, [0.02, 1.28, -0.22], [0, 0, 0.9]), 1.35); k.back('#ffffff', [[0.09, 1.36], [0.0, 1.26], [0.12, 1.2]].map(([x, y]) => at(new THREE.OctahedronGeometry(0.026), [x, y, -0.23])), 1.8); k.back('#262a66', box(0.1, 0.1, 0.06, [-0.06, 1.28, -0.165]));
            k.cuffs('#ffd86b', 0.062, 0.03); k.pads('#fff4fb', s => [sph(0.066, [s * (k.sh + 0.01), 1.5, -0.06]), sph(0.05, [s * (k.sh + 0.065), 1.485, -0.03]), sph(0.05, [s * (k.sh + 0.06), 1.48, -0.1])]);
        } },
    { name: 'Tictac', skin: '#f0c9a8', hair: '#5a4030', eye: '#4a6fa5', top: '#a32e48', top2: '#d8a840', pants: '#544a5e', boots: '#211a1c', glove: '#f4efe4', pat: 2,
        make(k) {   // relojero de cuerda: chistera, monóculo, bigote y una llave que le sale de la espalda
            k.head('#2c2430', [lathe([[0, 0.2], [0.112, 0.205], [0.12, 0.19], [0.096, 0.02], [0.165, 0.012], [0.17, -0.004], [0.09, -0.01]], [0, 1.795, -0.01])]); k.head('T', cyl(0.102, 0.1, 0.035, [0, 1.835, -0.01]));
            k.head('#e3b54a', [tor(0.032, 0.006, [0.037, 1.664, 0.112]), cyl(0.003, 0.003, 0.12, [0.074, 1.61, 0.09], [0, 0, 0.12], 6), ...gear(0.042, 0.016, [0.055, 1.87, 0.088], [0, 0.5, 0])]);
            k.add('pelvis', '#a32e48', skirt(0.46, 0.07, 0.95, PI * 2 - 0.95)); k.add('spine_02', '#e3b54a', [tor(0.06, 0.012, [0, 1.245, 0.137])]); k.add('spine_02', '#fff8e6', cyl(0.056, 0.056, 0.02, [0, 1.245, 0.135], H)); k.add('spine_02', '#2c2430', [box(0.008, 0.042, 0.006, [0, 1.262, 0.149], null, 0.002), box(0.032, 0.008, 0.006, [0.013, 1.245, 0.149], null, 0.002)]);
            k.back('#f4efe4', [cone(0.05, 0.12, [0, 1.43, 0.1], [PI, 0, 0], [1, 1, 0.45]), sph(0.034, [0.03, 1.49, 0.085], [1.2, 0.7, 0.5]), sph(0.034, [-0.03, 1.49, 0.085], [1.2, 0.7, 0.5])]);
            k.back('#e3b54a', [cyl(0.026, 0.026, 0.2, [0, 1.28, -0.22], H), tor(0.075, 0.022, [0.09, 1.28, -0.34], null), tor(0.075, 0.022, [-0.09, 1.28, -0.34], null), box(0.07, 0.05, 0.035, [0, 1.28, -0.335]), ...gear(0.095, 0.03, [0, 1.28, -0.165], null)]);
            k.pads('#e3b54a', s => [dome(0.088, [s * (k.sh + 0.03), 1.475, -0.06], [1.1, 0.4, 1]), ...[-2, -1, 0, 1, 2].map(i => cyl(0.009, 0.012, 0.055, [s * (k.sh + 0.105), 1.465, -0.06 + i * 0.03], null, 6))]); k.cuffs('#f4efe4', 0.064, 0.05);
        } },
    { name: 'Voltio', skin: '#5f3a26', hair: '#19d3c5', hair2: '#1c1a2b', eye: '#19d3c5', top: '#4b3aa0', top2: '#ff4f9a', pants: '#3a3658', boots: '#f4f4fa', glove: '#1c1a2b', pat: 2,
        make(k) {   // pincha ambulante: pelo eléctrico, cascos, visor de neón y un altavoz a la espalda
            k.head('#f4f4fa', [at(new THREE.TorusGeometry(0.112, 0.014, 8, 20, PI), [0, 1.72, -0.01]), ...[-1, 1].map(s => cyl(0.048, 0.048, 0.04, [s * 0.107, 1.68, -0.005], X))]); k.head('T', [-1, 1].map(s => cyl(0.034, 0.034, 0.012, [s * 0.131, 1.68, -0.005], X)), 1.3);
            k.head('#ff4f9a', at(new THREE.CylinderGeometry(0.108, 0.106, 0.042, 20, 1, false, -1.0, 2.0).scale(0.98, 1, 1.24), [0, 1.668, 0.004]), 1.9);
            k.cuffs('#ff4f9a', 0.064, 0.03); k.knees('#f4f4fa');
            k.back('#26233a', box(0.34, 0.4, 0.15, [0, 1.26, -0.23], null, 0.035)); k.back('#8a8fa8', [tor(0.09, 0.012, [0, 1.19, -0.307]), tor(0.05, 0.01, [0, 1.375, -0.307]), tor(0.09, 0.014, [0, 1.48, -0.22], null, [1, 0.6, 1])]); k.back('#111118', [sph(0.082, [0, 1.19, -0.3], [1, 1, 0.25]), sph(0.044, [0, 1.375, -0.3], [1, 1, 0.3])]); k.back('#19d3c5', [sph(0.03, [0, 1.19, -0.318], [1, 1, 0.4]), box(0.015, 0.34, 0.015, [0.145, 1.26, -0.303], null, 0.005), box(0.015, 0.34, 0.015, [-0.145, 1.26, -0.303], null, 0.005)], 1.9);
        } },
    { name: 'Musgo', skin: '#e0a57a', hair: '#7a4a28', eye: '#5a8f3a', top: '#5d7f3a', top2: '#c9a35f', pants: '#6b4f35', boots: '#3f2c1d', leather: '#3f2c1d', glove: '#3f2c1d', extra: '#e6d3b0', pat: 4,
        make(k) {   // guardabosques: capucha de hojas, astas de madera y un tronco con setas
            k.head('#78b347', [...Array(11)].map((_, i) => { const a = 0.95 + i * 0.44; return leaf(0.10, 0.065, [Math.sin(a) * 0.122, 1.765 + (i % 2) * 0.03, Math.cos(a) * 0.132 - 0.02], [2.7, a, 0]); }));
            k.head('#8a6238', [-1, 1].flatMap(s => [cyl(0.011, 0.02, 0.17, [s * 0.105, 1.89, -0.01], [0, 0, -s * 0.6]), cyl(0.008, 0.012, 0.12, [s * 0.165, 1.99, -0.01], [0, 0, s * 0.15]), cyl(0.007, 0.011, 0.1, [s * 0.165, 1.935, 0.02], [0.5, 0, -s * 1.1])]));
            k.add('pelvis', '#4d7a34', skirt(0.2, 0.08)); k.add('pelvis', '#78b347', [...Array(9)].map((_, i) => { const a = i * PI * 2 / 9; return leaf(0.2, 0.12, [Math.sin(a) * 0.17, 0.98, Math.cos(a) * 0.15], [2.85, a, 0]); })); k.pads('#78b347', s => [0, 1, 2, 3].map(i => leaf(0.17, 0.1, [s * (k.sh - 0.02 + (i > 2 ? 0.05 : 0)), 1.515, -0.06 + (i % 3 - 1) * 0.055], [(i % 3 - 1) * 0.6, 0, -s * 1.5])));
            k.cuffs('#e6d3b0', 0.066, 0.06);
            k.back('#7a5433', [cyl(0.095, 0.095, 0.44, [0, 1.24, -0.23], [0, 0, PI / 2 - 0.35])]); k.back('#e3bd85', [-1, 1].map(s => cyl(0.082, 0.082, 0.012, [s * 0.206, 1.24 + s * 0.075, -0.23], [0, 0, PI / 2 - 0.35]))); k.back('#f4ead8', [[-0.06, 1.35, -0.25, 0.03], [0.03, 1.38, -0.27, 0.04]].map(([x, y, z, r]) => cyl(r * 0.4, r * 0.5, 0.08, [x, y, z]))); k.back('T', [[-0.06, 1.385, -0.25, 0.045], [0.03, 1.415, -0.27, 0.06]].map(([x, y, z, r]) => dome(r, [x, y, z], [1, 0.8, 1])));
        } },
    { name: 'Cornisa', skin: '#b9764c', hair: '#27305e', hair2: '#6fe0bd', eye: '#35a98f', top: '#ef6a5a', top2: '#1f6f78', pants: '#c9b48c', boots: '#1f6f78', glove: '#f1e6d2', pat: 2,
        make(k) {   // escaladora de azoteas: melena corta de dos colores, frontal, cuerda cruzada, mosquetones y bolsa de magnesio
            k.head('#1f6f78', tor(0.105, 0.008, [0, 1.782, -0.02], [PI / 2 - 0.12, 0, 0], [0.93, 1.02, 1.8])); k.head('#3d4450', box(0.056, 0.04, 0.03, [0, 1.796, 0.096], [-0.25, 0, 0], 0.01)); k.head('#fff3c4', cyl(0.015, 0.015, 0.01, [0, 1.8, 0.112], [PI / 2 - 0.25, 0, 0]), 2);
            // Cuerda en bandolera, con su nudo
            for (const [d, c] of [[-0.024, '#f4c95d'], [0, '#f1e6d2'], [0.024, '#f4c95d']]) k.add('spine_02', c, tor(0.205, 0.0125, [d * 0.8, 1.275 + d * 0.6, 0.004], [PI / 2, 0, -0.95], [1.08, 0.79, 1]));
            k.add('spine_02', '#1f6f78', at(cyl(0.03, 0.03, 0.05, [0, 0, 0], null, 14).scale(1.45, 1, 0.8), [0.03, 1.315, 0.164], [0, 0, 0.62]));
            // Mosquetones, bolsa de magnesio y bolsillos del pantalón
            const mosq = (x, z, a, c) => k.add('pelvis', c, at(new THREE.TorusGeometry(0.021, 0.005, 8, 20).scale(0.8, 1.45, 1), [x, 0.957, z], [0, a, 0]));
            mosq(0.1, 0.108, 0.6, '#8fb7c9'); mosq(0.135, 0.075, 1.0, '#ef6a5a'); mosq(-0.12, 0.09, -0.9, '#8fb7c9');
            k.add('pelvis', '#ef6a5a', [cyl(0.052, 0.045, 0.115, [-0.075, 0.955, -0.15])]); k.add('pelvis', '#f1e6d2', [tor(0.05, 0.012, [-0.075, 1.013, -0.15], H), sph(0.043, [-0.075, 1.008, -0.15], [1, 0.4, 1])]);
            k.pair('thigh', '#b39c72', s => [box(0.03, 0.13, 0.1, [s * 0.172, 0.73, 0.008], [0, 0, s * 0.03], 0.012), box(0.036, 0.035, 0.108, [s * 0.174, 0.782, 0.008], [0, 0, s * 0.03], 0.01)]);
            k.knee('#1f6f78', s => box(0.088, 0.115, 0.035, [s * 0.0895, 0.532, k.kz + 0.009], null, 0.016)); k.knee('#f4c95d', s => box(0.05, 0.014, 0.012, [s * 0.0895, 0.535, k.kz + 0.028], null, 0.004));
            k.pair('upperarm', '#1f6f78', s => tor(0.066, 0.0085, [s * 0.235 * k.wr / 0.739, 1.443, -0.066], [0, PI / 2, 0], [1.04, 1, 1]));
            // Vendas en la muñeca y esterilla enrollada del color del equipo
            k.pair('lowerarm', '#f1e6d2', s => [0, 1, 2].map(i => tor(0.044, 0.011, [s * (k.wr - 0.05 - i * 0.022), 1.436, -0.068], [0, PI / 2, 0])));
            k.back('T', cyl(0.07, 0.07, 0.36, [0, 1.17, -0.185], X)); k.back('#1f6f78', [-0.1, 0.1].map(x => tor(0.072, 0.011, [x, 1.17, -0.185], [0, PI / 2, 0]))); k.back('#f1e6d2', [-1, 1].flatMap(s => [0.02, 0.045].map(r => tor(r, 0.005, [s * 0.181, 1.17, -0.185], [0, PI / 2, 0]))));
        } },
];
export const CAST_NAMES = CAST.map(c => c.name);

export function gear(r, d, p, rot) {
    const out = [new THREE.CylinderGeometry(r, r, d, 18).rotateX(PI / 2)];
    for (let i = 0; i < 8; i++) out.push(new RoundedBoxGeometry(r * 0.36, r * 0.42, d, 1, 0.003).translate(0, r * 1.08, 0).rotateZ(i * PI / 4));
    return out.map(g => at(g, p, rot));
}

const partsMat = pieceMaterial();
const FAR = 40, eye = new THREE.Vector3(), me = new THREE.Vector3();
// De lejos, las piezas ligeras (vale desde el fotograma siguiente). La mira acerca: cuenta el ángulo que se ve
const farSwap = (m, geo) => (r, s, cam) => {
    if (!cam.isPerspectiveCamera) return;
    const d = eye.setFromMatrixPosition(cam.matrixWorld).distanceTo(me.setFromMatrixPosition(m.matrixWorld)) * Math.min(1, cam.fov / 60);
    m.geometry = geo[d > (m.geometry === geo[1] ? FAR - 4 : FAR) ? 1 : 0];
};
const cache = new Map();   // personaje + cuerpo + equipo -> geometría de las piezas

// Viste a un maniquí con el personaje i del reparto (SkinStore.CAST_LIST va en el mismo orden). look: 'brasa@escarcha'
export function dress(root, tint, i = 0, body = 'm', look = '') {
    const d = CAST[i], re = recolor(look), team = new THREE.Color(tint || '#3b82f6'), C = (c) => new THREE.Color(re(c));
    const meshes = [];
    root.traverse(o => { if (o.isSkinnedMesh) meshes.push(o); });
    if (!meshes.length) return;
    const ref = meshes[0], host = ref.parent, key = [i, body, team.getHexString(), look].join();
    const skin = bodyGeometry(d.name.toLowerCase(), ref.skeleton, (d.face ?? 1) > 0.5);
    if (!skin) return;
    let geo = cache.get(key);
    const kit = new Kit(ref.skeleton, body, team, d.hair, re);
    if (!geo) {
        geo = [false, true].map(l => {      // [de cerca, de lejos]
            const k = l ? new Kit(ref.skeleton, body, team, d.hair, re) : kit;
            low = l;
            try { k.kz = skin.userData.knee; k.buckle(skin.userData.buckle); d.make(k); return mergeGeometries(k.list); } finally { low = false; }
        });
        if (cache.size > 120) { const k0 = cache.keys().next().value; cache.delete(k0); }
        cache.set(key, geo);
    }
    const u = {
        oTop: C(d.top), oTop2: C(d.top2), oTeam: team, oSkin: C(d.skin), oHair: C(d.hair), oHair2: C(d.hair2 || d.hair), oPants: C(d.pants), oBoots: C(d.boots), oGlove: C(d.glove), oEye: C(d.eye), oLeather: C(d.leather || '#5a3d26'), oExtra: C(d.extra || '#ffffff'),
        oCut: new THREE.Vector4(...skin.userData.cut, 0), oArm: new THREE.Vector4(kit.sh + 0.01, kit.el, kit.wr, 0), oPat: d.pat,
    };
    for (const o of meshes) o.removeFromParent();     // (el maniquí solo presta el esqueleto)
    for (const [g, mat] of [[skin, bodyMaterial(u, GLSL_DETAIL)], [geo[0], partsMat]]) {
        const m = new THREE.SkinnedMesh(g, mat);
        m.bind(ref.skeleton, ref.bindMatrix); m.castShadow = true; m.frustumCulled = false;
        if (g === geo[0]) { m.onBeforeRender = farSwap(m, geo); m.userData.low = geo[1]; }   // (en partida lo cambia ActorCull.js)
        m.position.copy(ref.position); m.quaternion.copy(ref.quaternion); m.scale.copy(ref.scale);
        host.add(m);
    }
}
