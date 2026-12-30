// Formas finas del kit de los pueblos (Towns3D.js): lo que se ve de cerca.
//  - fineShapes(): versión con cantos biselados y más lados de las piezas de siempre. InstanceCull.js las cambia por las
//    sencillas según la distancia y el tamaño (geometry.userData.fine y .split); las balas usan la forma sencilla o la fina
//    de las redondas (World.js), y de tamaño son iguales.
//  - newShapes(): piezas propias: marco de ventana, tejas, cornisa, canalón, contraventana y seto.
// El bisel mide lo mismo en metros aunque la pieza esté estirada: aStfCut dice hacia dónde se recorta cada vértice y el
// shader (BEVEL) hace el resto. Las placas finas y anchas (tramos de pared, forjados) no se biselan: van pegadas.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { hedgeGeometry } from './Foliage3D.js';

const PI = Math.PI;
export const BEVEL = /* glsl */`
    {
        #ifdef USE_INSTANCING
        vec3 stfZ = max(vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)), vec3(1e-3));
        #else
        vec3 stfZ = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz));
        #endif
        float stfT = min(stfZ.x, min(stfZ.y, stfZ.z)), stfB = max(stfZ.x, max(stfZ.y, stfZ.z));
        float stfR = aStfCut.w > 1.5 ? min(0.42, stfT * 0.3) : min(0.07, stfT * 0.24);
        if (stfT < 0.4 && stfZ.x + stfZ.y + stfZ.z - stfT - stfB > 0.6 && abs(aStfCut.w - 1.0) < 0.5) stfR = 0.0;
        transformed += aStfCut.xyz * stfR / stfZ;
    }`;
// Para los materiales sin detalle de superficie (metal, lisos...)
export function bevelMaterial(m, key) {
    m.userData.bevel = true;   // (InstanceCull.js: su pasada previa, con la misma forma)
    m.onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aStfCut;').replace('#include <begin_vertex>', '#include <begin_vertex>\n' + BEVEL);
    };
    m.customProgramCacheKey = () => 'stf-bisel-' + key;
    return m;
}

function geo(pos, nor, idx, cut, box = 0) {
    const g = new THREE.BufferGeometry(), n = pos.length / 3;
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
    if (cut) g.setAttribute('aStfCut', new THREE.Float32BufferAttribute(cut, 4));
    if (box) g.setAttribute('aStfBox', new THREE.Float32BufferAttribute(new Float32Array(n).fill(1), 1));
    g.setIndex(idx);
    return g;
}
// Caja unidad con los 12 cantos y las 8 esquinas biselados: 24 vértices, 44 triángulos. La normal de cada vértice es la de
// su cara, así que la luz da la vuelta suave por el canto
function bevelBox() {
    const pos = [], nor = [], cut = [], idx = [], id = {};
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) for (let a = 0; a < 3; a++) {
        const s = [x, y, z]; id[[x, y, z, a]] = pos.length / 3;
        pos.push(x / 2, y / 2 + 0.5, z / 2);
        nor.push(...[0, 1, 2].map(k => k === a ? s[k] : 0));
        cut.push(...[0, 1, 2].map(k => k === a ? 0 : -s[k]), 1);
    }
    // (cada triángulo, orientado hacia fuera mirando dónde cae respecto al centro)
    const P = (i) => new THREE.Vector3(pos[i * 3] + cut[i * 4] * 0.1, pos[i * 3 + 1] - 0.5 + cut[i * 4 + 1] * 0.1, pos[i * 3 + 2] + cut[i * 4 + 2] * 0.1);
    const tri = (a, b, c) => { const A = P(a), n = P(b).sub(A).cross(P(c).sub(A)); n.dot(A.add(P(b)).add(P(c))) > 0 ? idx.push(a, b, c) : idx.push(a, c, b); };
    const at = (s, a) => id[[...s, a]];
    for (let a = 0; a < 3; a++) {
        const u = (a + 1) % 3, v = (a + 2) % 3, S = (sa, su, sv) => { const s = [0, 0, 0]; s[a] = sa; s[u] = su; s[v] = sv; return s; };
        for (const q of [-1, 1]) { const c = [S(q, -1, -1), S(q, 1, -1), S(q, 1, 1), S(q, -1, 1)].map(s => at(s, a)); tri(c[0], c[1], c[2]); tri(c[0], c[2], c[3]); }
        // canto a lo largo del eje a, entre las caras u y v
        for (const su of [-1, 1]) for (const sv of [-1, 1]) {
            const A = S(-1, su, sv), B = S(1, su, sv);
            tri(at(A, u), at(B, u), at(B, v)); tri(at(A, u), at(B, v), at(A, v));
        }
    }
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) tri(at([x, y, z], 0), at([x, y, z], 1), at([x, y, z], 2));
    return geo(pos, nor, idx, cut, 1);
}
// Cilindro unidad con los dos bordes biselados. y0: altura de la base
function bevelCyl(seg, y0) {
    const pos = [], nor = [], cut = [], idx = [];
    for (let i = 0; i < seg; i++) {
        const a = i / seg * PI * 2, c = Math.cos(a), s = Math.sin(a);
        pos.push(c / 2, y0, s / 2, c / 2, y0, s / 2, c / 2, y0 + 1, s / 2, c / 2, y0 + 1, s / 2);
        nor.push(0, -1, 0, c, 0, s, c, 0, s, 0, 1, 0);
        cut.push(-c, 0, -s, 0, 0, 1, 0, 0, 0, -1, 0, 0, -c, 0, -s, 0);
        const p = i * 4, q = (i + 1) % seg * 4;
        for (let k = 0; k < 3; k++) idx.push(p + k, p + k + 1, q + k, q + k, p + k + 1, q + k + 1);
    }
    for (let i = 1; i < seg - 1; i++) idx.push(0, i * 4, i * 4 + 4, 3, i * 4 + 7, i * 4 + 3);
    return geo(pos, nor, idx, cut);
}
export function fineShapes() {
    const cone = new THREE.ConeGeometry(0.5, 1, 30); cone.translate(0, 0.5, 0);
    return {
        box: [bevelBox(), 22, 1.6],
        cyl: [bevelCyl(30, 0), 10, 22], cylc: [bevelCyl(36, -0.5), 10, 22], cone: [cone, 8, 24],
        sphere: [new THREE.SphereGeometry(0.5, 34, 22), 6, 26], dome: [new THREE.SphereGeometry(0.5, 36, 13, 0, PI * 2, 0, PI / 2), 6, 26],
    };
}

// ---------- Piezas propias (caja unidad: x y z en -0,5..0,5, con la base en y = 0) ----------
// Listón biselado de x0..x1, y0..y1, z0..z1
function bar(x0, x1, y0, y1, z0, z1, r = 0.012) {
    const g = bevelBox(), P = g.attributes.position, C = g.attributes.aStfCut, sx = x1 - x0, sy = y1 - y0, sz = z1 - z0, q = Math.min(r, sx * 0.3, sy * 0.3);
    for (let i = 0; i < P.count; i++) P.setXYZ(i, (P.getX(i) + 0.5) * sx + x0 + C.getX(i) * q, P.getY(i) * sy + y0 + C.getY(i) * q, (P.getZ(i) + 0.5) * sz + z0 + C.getZ(i) * Math.min(0.1, sz * 0.3));
    g.deleteAttribute('aStfCut'); g.deleteAttribute('aStfBox');
    return g;
}
const tag = (g, u) => (Object.assign(g.userData, u), g);
function windowFrame(b, cross) {
    const l = [bar(-0.5, 0.5, 0, b, -0.5, 0.5), bar(-0.5, 0.5, 1 - b, 1, -0.5, 0.5), bar(-0.5, -0.5 + b, b, 1 - b, -0.5, 0.5), bar(0.5 - b, 0.5, b, 1 - b, -0.5, 0.5)];
    if (cross) l.push(bar(-0.5 + b, 0.5 - b, 0.56, 0.6, -0.5, 0.32), bar(-0.02, 0.02, b, 1 - b, -0.5, 0.25));
    return mergeGeometries(l);
}
function shutter() {   // contraventana: bastidor y lamas inclinadas
    const l = [bar(-0.5, -0.36, 0, 1, -0.5, 0.5), bar(0.36, 0.5, 0, 1, -0.5, 0.5), bar(-0.36, 0.36, 0, 0.07, -0.5, 0.5), bar(-0.36, 0.36, 0.93, 1, -0.5, 0.5), bar(-0.36, 0.36, 0.47, 0.53, -0.5, 0.5)];
    for (const [y0, y1] of [[0.07, 0.47], [0.53, 0.93]]) for (let k = 0; k < 6; k++) {
        const g = new THREE.BoxGeometry(0.72, (y1 - y0) / 6, 0.5).toNonIndexed(), P = g.attributes.position;
        for (let i = 0; i < P.count; i++) P.setZ(i, P.getZ(i) * 0.3 - 0.1 - P.getY(i) / ((y1 - y0) / 6) * 0.55);   // (cada lama, más salida por abajo)
        g.translate(0, y0 + (k + 0.5) * (y1 - y0) / 6, 0); g.computeVertexNormals();
        g.setIndex([...Array(P.count).keys()]); l.push(g);
    }
    return mergeGeometries(l);
}
// Perfil extruido a lo largo de X (pts en z, y), con las tapas
function extrude(pts, closed = true) {
    const pos = [], n = pts.length, quad = (a, b, c, d) => pos.push(...a, ...b, ...c, ...a, ...c, ...d);
    for (let i = 0; i < (closed ? n : n - 1); i++) { const [z0, y0] = pts[i], [z1, y1] = pts[(i + 1) % n]; quad([-0.5, y0, z0], [0.5, y0, z0], [0.5, y1, z1], [-0.5, y1, z1]); }
    if (closed) for (const x of [-0.5, 0.5]) for (let i = 1; i < n - 1; i++) { const t = [pts[0], pts[i], pts[i + 1]].map(([z, y]) => [x, y, z]); pos.push(...(x < 0 ? t.flat() : [...t[0], ...t[2], ...t[1]])); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
    g.computeVertexNormals();
    return g;
}
// Cornisa: igual por delante y por detrás. El orden de los puntos deja las caras hacia fuera
const half = [[0.24, 0], [0.24, 0.16], [0.3, 0.3], [0.42, 0.44], [0.42, 0.62], [0.5, 0.7], [0.5, 0.94], [0.46, 1]];
const cornice = () => extrude([...half, ...half.slice().reverse().map(([z, y]) => [-z, y])].reverse());
function gutter() {
    const out = [], inn = [];
    for (let k = 0; k <= 8; k++) { const a = PI + k / 8 * PI; out.push([Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5 + 0.4]); inn.push([Math.cos(a) * 0.38, 0.9 + Math.sin(a) * 0.36]); }
    return extrude([...out, ...inn.reverse()].reverse());
}
// Tramo de hilada: cinco tejas de punta redonda. +X baja por el faldón, Z a lo largo de la cumbrera
function shingles() {
    const pos = [], nor = [], N = 5, put = (p, n) => { pos.push(...p); nor.push(...n); };
    for (let t = 0; t < N; t++) {
        const z0 = -0.5 + t / N, w = 1 / N, j = (Math.sin(t * 7.3 + 2) * 0.5) * 0.09, up = 0.06 * Math.sin(t * 4.1);
        const Y = (x) => 0.32 + (x + 0.5) * 0.62 + up, rim = [];   // (la punta va más levantada: monta sobre la de abajo)
        for (let k = 0; k <= 6; k++) { const a = -PI / 2 + k / 6 * PI; rim.push([0.2 + j + Math.pow(Math.max(0, Math.cos(a)), 0.7) * 0.3, z0 + w * (0.5 + Math.sin(a) * 0.485)]); }
        const L = [[-0.5, z0 + w * 0.015], ...rim, [-0.5, z0 + w * 0.985]], c = [-0.1, z0 + w / 2], nz = (z) => (z - c[1]) / w * 0.75;
        for (let k = 0; k < L.length; k++) {
            const a = L[k], b = L[(k + 1) % L.length], nn = (q) => { const v = [q[0] > 0.2 ? (q[0] - 0.2) * 1.1 : 0, 1, nz(q[1])], l = Math.hypot(...v); return v.map(x => x / l); };
            put([c[0], Y(c[0]) + 0.1, c[1]], [0, 1, 0]); put([b[0], Y(b[0]), b[1]], nn(b)); put([a[0], Y(a[0]), a[1]], nn(a));
            if (k < L.length - 1) {   // canto
                const n = [b[1] - a[1], 0, -(b[0] - a[0])], l = Math.hypot(...n) || 1, m = n.map(v => v / l), lo = (q) => [q[0], 0, q[1]], hi = (q) => [q[0], Y(q[0]), q[1]];
                for (const p of [hi(a), hi(b), lo(a), lo(a), hi(b), lo(b)]) put(p, m);
            }
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
    return g;
}
// Coche prensado: capas de chapa aplastadas, cada una con su tamaño y su giro, dentro del cubo de la pieza
function crushed() {
    const l = [], h = (k) => Math.abs(Math.sin(k * 12.9898) * 43758.5453) % 1;
    for (let i = 0; i < 9; i++) {
        const w = 0.86 + h(i + 1) * 0.12, d = 0.86 + h(i + 20) * 0.12, t = 1 / 9;
        l.push(new RoundedBoxGeometry(w, t * 1.25, d, 1, 0.025).rotateY((h(i + 40) - 0.5) * 0.09).rotateZ((h(i + 60) - 0.5) * 0.05).translate((h(i + 80) - 0.5) * (1 - w), (i + 0.5) * t, (h(i + 100) - 0.5) * (1 - d)));
        const s = i % 4, r = 0.05 + h(i + 120) * 0.05, q = (h(i + 140) - 0.5) * 0.7;   // (bollos y hierros que asoman)
        l.push(new RoundedBoxGeometry(r * 3.2, r, r, 1, r * 0.25).rotateY(s % 2 ? PI / 2 : 0).translate(s % 2 ? (s - 2) * 0.455 : q, (i + 0.5) * t, s % 2 ? q : (s - 1) * 0.455));
    }
    return mergeGeometries(l);
}
// Mata de flores de una jardinera (el color, el de la pieza)
function blooms() {
    const l = [];
    for (let i = 0; i < 22; i++) {
        const h = (k) => Math.abs(Math.sin(i * k + 1.7) * 43758.5) % 1, r = 0.055 + h(3.1) * 0.03, x = ((i % 11) + 0.5) / 11 - 0.5 + (h(7.7) - 0.5) * 0.05, z = i < 11 ? 0.2 : -0.15;
        l.push(new THREE.SphereGeometry(1, 7, 5).scale(r, r * 3.2, r * 3.4).translate(x, 0.52 + h(5.3) * 0.28, z + (h(9.1) - 0.5) * 0.3));
    }
    l.push(new THREE.BoxGeometry(0.98, 0.5, 0.8).translate(0, 0.25, 0));
    return mergeGeometries(l);
}
// Caja de esquinas muy redondas (carrocerías, caravanas): el radio lo pone BEVEL (aStfCut.w = 2)
function roundBox() {
    const g = new RoundedBoxGeometry(1, 1, 1, 3, 0.2), P = g.attributes.position, N = g.attributes.normal, cut = [];
    for (let i = 0; i < P.count; i++) { const s = [P.getX(i), P.getY(i), P.getZ(i)].map(Math.sign), n = [N.getX(i), N.getY(i), N.getZ(i)]; cut.push(...s.map((v, k) => n[k] - v), 2); P.setXYZ(i, s[0] / 2, s[1] / 2 + 0.5, s[2] / 2); }
    g.setAttribute('aStfCut', new THREE.Float32BufferAttribute(cut, 4)); g.clearGroups();
    return g;
}
// Casilla de tejado (caja unidad: 4 m de lado y 4 m de subida): una losa que sube a 45° desde cada uno de los lados de
// dirs (vectores [x, z] hacia donde sube) y se queda con el más bajo. Uno: rampa; dos enfrentados: cumbrera; dos
// seguidos: esquina a cuatro aguas; tres o cuatro: remates. th: grueso en vertical
export const ROOF_TILES = { falda1: [[0, 1]], falda2: [[0, 1], [0, -1]], faldaE: [[0, 1], [1, 0]], falda3: [[0, 1], [0, -1], [1, 0]], falda4: [[0, 1], [0, -1], [1, 0], [-1, 0]] };
function roofTile(dirs, th = 0.07) {
    const T = (d, [x, z]) => 0.5 + d[0] * x + d[1] * z, H = (p) => Math.min(...dirs.map(d => T(d, p))), pos = [];
    const tri = (a, b, c, n) => {   // (orientado hacia n)
        const u = b.map((v, i) => v - a[i]), w = c.map((v, i) => v - a[i]), k = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
        pos.push(...a, ...(k[0] * n[0] + k[1] * n[1] + k[2] * n[2] > 0 ? [...b, ...c] : [...c, ...b]));
    };
    for (const d of dirs) {
        let P = [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]];
        for (const e of dirs) if (e !== d) {
            const f = (p) => T(d, p) - T(e, p), Q = [];
            P.forEach((a, i) => {
                const b = P[(i + 1) % P.length], fa = f(a), fb = f(b);
                if (fa <= 1e-9) Q.push(a);
                if ((fa < -1e-9 && fb > 1e-9) || (fa > 1e-9 && fb < -1e-9)) { const t = fa / (fa - fb); Q.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
            });
            P = Q;
        }
        const up = P.map(p => [p[0], H(p), p[1]]), dn = P.map(p => [p[0], H(p) - th, p[1]]);
        for (let i = 1; i < P.length - 1; i++) { tri(up[0], up[i], up[i + 1], [0, 1, 0]); tri(dn[0], dn[i], dn[i + 1], [0, -1, 0]); }
        P.forEach((a, i) => {   // cantos, en los bordes de la casilla
            const j = (i + 1) % P.length, b = P[j];
            for (const k of [0, 1]) if (Math.abs(a[k] - b[k]) < 1e-9 && Math.abs(Math.abs(a[k]) - 0.5) < 1e-9) { const n = k ? [0, 0, a[1]] : [a[0], 0, 0]; tri(up[i], up[j], dn[j], n); tri(up[i], dn[j], dn[i], n); }
        });
    }
    return flatShape(pos);
}
function flatShape(pos) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
    g.computeVertexNormals();
    return g;
}
// Cuña: triángulo rectángulo de grueso z que sube hacia +x (los piñones de las casas)
const wedge = () => {
    const A = (z) => [-0.5, 0, z], B = (z) => [0.5, 0, z], C = (z) => [0.5, 1, z], f = 0.5, k = -0.5;
    return flatShape([A(f), B(f), C(f), A(k), C(k), B(k), B(f), B(k), C(k), B(f), C(k), C(f), A(f), C(f), C(k), A(f), C(k), A(k), A(k), B(k), B(f), A(k), B(f), A(f)].flat());
};
const plain = () => { const g = new THREE.BoxGeometry(1, 1, 1); g.translate(0, 0.5, 0); return g; };
// trim: remates que no paran balas por su cuenta (detrás hay pared o tejado) ni dan sombra
export const TRIM = new Set(['tejas', 'cornisa', 'canalon', 'lamas', 'flores']);
export function newShapes() {
    return {
        ventana: windowFrame(0.085, true), marco: windowFrame(0.07, false),
        tejas: tag(shingles(), { far: 48 }), cornisa: tag(cornice(), { far: 260 }), canalon: tag(gutter(), { far: 120 }),
        lamas: tag(plain(), { fine: shutter(), split: [24, 6] }),
        seto: hedgeGeometry(), prensado: tag(plain(), { fine: crushed(), split: [30, 18] }), flores: tag(plain(), { fine: blooms(), split: [26, 14], far: 150 }),
        ...Object.fromEntries(Object.entries(ROOF_TILES).map(([k, d]) => [k, roofTile(d)])), cuna: wedge(),
        caja: tag(plain(), { fine: roundBox(), split: [40, 26] }),
    };
}
