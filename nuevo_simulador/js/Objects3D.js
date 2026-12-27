// Formas de los objetos de la calle, hechas por código con el mismo lápiz que los muebles (Furniture3D.js): coches, bancos,
// parada, farolas, semáforo, cabina, tractor, avioneta, barca, caravana... y el cofre (Loot3D.js).
// Cada receta usa las coordenadas de su caja en Towns3D.js (x, y, z en metros, y = 0 en el suelo, frente en +Z). `box` es
// lo que ocupan esas cajas [x0, x1, y0, y1, z0, z1]: con eso Models3D.js pone el modelo justo en su sitio, y la física no cambia.
// Lo que brilla va en una segunda pieza (p.glow). Todo tiene versión fina (de cerca) y sencilla (de lejos).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { Pen, bothQualities } from './Furniture3D.js';

const PI = Math.PI, DARK = '#23272e', TYRE = '#22252b', CHROME = '#c3cad3', GLASS = '#27425c', WHITE = '#f4f3ee', IRON = '#2b3036', LEAF = '#4f9f3a';
const mul = (c, k) => '#' + new THREE.Color(c).multiplyScalar(k).getHexString();
const R90 = [0, 0, PI / 2], FRONT = [PI / 2, 0, 0];

class ObjPen extends Pen {
    constructor(low, seed) { super(1, 1, 1, seed, low); this.g2 = []; }
    // Lo que dibuje fn, a la pieza que brilla
    glow(fn) { const l = this.l; this.l = this.g2; fn(); this.l = l; }
    // Superficie que pasa por varios anillos de puntos; colorOf(i, j): color de cada tramo; tapas al principio y al final
    loft(rings, colorOf, caps = true) {
        const n = rings[0].length, pos = [], idx = [], g = new THREE.BufferGeometry();
        // (los anillos pueden ir en cualquier sentido: si la superficie quedaría del revés, se les da la vuelta)
        let vol = 0; const A = new THREE.Vector3(), B = new THREE.Vector3(), D = new THREE.Vector3(), o0 = rings[0][0];
        for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < n; j++) for (const t of [[rings[i][j], rings[i][(j + 1) % n], rings[i + 1][j]], [rings[i][(j + 1) % n], rings[i + 1][(j + 1) % n], rings[i + 1][j]]]) { [A, B, D].forEach((v, k) => v.set(t[k][0] - o0[0], t[k][1] - o0[1], t[k][2] - o0[2])); vol += A.dot(B.cross(D)); }
        if (vol < 0) { rings = rings.map(r => r.slice().reverse()); const f = colorOf; colorOf = (i, j) => f(i, (2 * n - 2 - j) % n); }
        for (const r of rings) for (const p of r) pos.push(...p);
        for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < n; j++) { const a = i * n + j, b = i * n + (j + 1) % n; idx.push(a, b, a + n, b, b + n, a + n); }
        g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
        const o = g.toNonIndexed(), col = [], c = new THREE.Color();
        for (let k = 0; k < idx.length / 6; k++) { c.set(colorOf(Math.floor(k / n), k % n)); for (let q = 0; q < 6; q++) col.push(c.r, c.g, c.b); }
        o.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); this.l.push(o);
        if (caps) for (const [r, s, i] of [[rings[0], -1, 0], [rings[rings.length - 1], 1, rings.length - 2]]) {
            const m = [0, 1, 2].map(k => r.reduce((t, p) => t + p[k], 0) / n), P = [];
            for (let j = 0; j < n; j++) { const a = r[j], b = r[(j + 1) % n]; P.push(...m, ...(s > 0 ? [...a, ...b] : [...b, ...a])); }
            const q = new THREE.BufferGeometry(); q.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); q.computeVertexNormals();
            c.set(colorOf(i, 0)); q.setAttribute('color', new THREE.Float32BufferAttribute(Array(P.length / 3).fill([c.r, c.g, c.b]).flat(), 3)); this.l.push(q);
        }
    }
    lathe(pts, x, y, z, c, seg = 20) { this.put(new THREE.LatheGeometry(pts.map(q => new THREE.Vector2(...q)), this.low ? 9 : seg), c, x, y, z); }
    // Rueda con el eje a lo largo de X; s: lado de fuera
    wheel(x, y, z, r, w, s, rim = CHROME) {
        this.c(r * 0.94, r * 0.94, w, x, y - w / 2, z, TYRE, R90, 26);
        if (this.low) { this.c(r * 0.6, r * 0.6, w + 0.02, x, y - w / 2 - 0.01, z, rim, R90, 10); return; }
        for (const k of [-1, 1]) this.t(r * 0.86, r * 0.14, x + k * (w / 2 - r * 0.1), y, z, TYRE, [0, PI / 2, 0]);
        const f = x + s * (w / 2 + 0.005);
        this.c(r * 0.62, r * 0.62, 0.03, f, y - 0.015, z, mul(rim, 0.55), R90, 22); this.t(r * 0.6, r * 0.06, f + s * 0.01, y, z, rim, [0, PI / 2, 0]);
        for (let k = 0; k < 5; k++) { const a = k * PI * 0.4; this.b(0.03, r * 0.56, r * 0.15, f + s * 0.018, y + Math.cos(a) * r * 0.3 - r * 0.28, z + Math.sin(a) * r * 0.3, rim, 0.01, [a, 0, 0]); }
        this.c(r * 0.14, r * 0.14, 0.05, f + s * 0.02, y - 0.025, z, rim, R90, 12);
    }
    finish() {
        const m = (l) => { const g = mergeGeometries(l); g.computeBoundingBox(); g.computeBoundingSphere(); return g; };
        return [m(this.l), this.g2.length ? m(this.g2) : null];
    }
}

// ---------- Coches ----------
// Sección de la carrocería a lo ancho: medio ancho w, de y0 a y1, con la cintura más ancha y los hombros redondos
const section = (w, y0, y1, z, low) => {
    const h = y1 - y0, half = low ? [[0.9, 0], [1, 0.35], [0.86, 0.94], [0, 1]] : [[0.86, 0], [0.95, 0.06], [0.99, 0.22], [1, 0.42], [0.985, 0.62], [0.95, 0.8], [0.88, 0.93], [0.76, 0.99], [0.38, 1.012]];
    const R = half.map(([x, y]) => [x * w, y0 + y * h, z]);
    return [...R, ...(low ? R.slice(0, -1) : R).slice().reverse().map(([x, y, q]) => [-x, y, q])].reverse();
};
// Contorno de la cabina a una altura: rectángulo redondeado de medio ancho w, de z0 a z1
const outline = (w, z0, z1, y, r, low) => {
    const o = [], n = low ? 1 : 4;
    for (const [sx, z, a0] of [[1, z1, 0], [-1, z1, PI / 2], [-1, z0, PI], [1, z0, PI * 1.5]]) for (let k = 0; k <= n; k++) {
        const a = a0 + k / n * PI / 2; o.push([sx * (w - r) + Math.cos(a) * r, y, z + (z > z0 ? -r : r) + Math.sin(a) * r]);
    }
    return o.reverse();
};
// s: { w: medio ancho, hood, trunk: alturas del capó y del maletero, belt: cintura, roof, front/back: [z abajo, z arriba] de la
//      cabina, L: medio largo, wz: ejes, wr: rueda, c: color, box: caja de pickup, van, sirens, stripe, wing }
function carBody(p, s) {
    const { w = 0.95, hood = 0.92, trunk = 0.95, belt = 0.98, roof = 1.52, L = 2.2, wz = [1.38, -1.32], wr = 0.36, c } = s, low = p.low, y0 = 0.24, dk = mul(c, 0.72);
    // Carrocería: anillos de atrás a delante; el alto sigue el perfil del coche
    const [cb, cf] = [s.back[0], s.front[0]], Z = low ? [-L, -L + 0.14, cb, cf, L - 0.16, L] : [-L, -L + 0.05, -L + 0.16, -L + 0.4, cb - 0.1, cb + 0.15, 0, cf - 0.15, cf + 0.12, (cf + L) / 2, L - 0.42, L - 0.16, L - 0.05, L];
    const top = (z) => { if (z <= cb) return trunk + (belt - trunk) * Math.max(0, 1 - (cb - z) * 3); if (z >= cf) return belt - (belt - hood) * Math.min(1, (z - cf) / (L - cf) * 1.4); return belt; };
    p.loft(Z.map(z => {
        const e = Math.max(0, 1 - (L - Math.abs(z)) / 0.4), k = Math.sqrt(Math.max(0, 1 - e * e * 0.55)), t = top(z);
        return section(w * (0.9 + 0.1 * k) * (1 - e * 0.05), y0 + e * 0.07, y0 + (t - y0) * (1 - e * e * 0.26), z, low);
    }), () => c);
    if (s.stripe && !low) for (const x of [-0.24, 0.24]) p.b(0.2, 0.012, L - cf - 0.28, x * 0.8, hood + 0.022, (cf + L) / 2 - 0.12, s.stripe, 0.004, [0.055, 0, 0]);
    // Cabina: cristal con los montantes del color del coche, y el techo
    if (!s.solidCab) {
        const [bz0, bz1] = s.back, [fz0, fz1] = s.front, wt = w * (s.van ? 0.88 : 0.76), wb = w * 0.93, st = low ? [0, 1] : [0, 0.08, 0.5, 0.92, 1], ry = roof - 0.07;
        const n = low ? 8 : 20, corner = (j) => { const q = Math.floor(j / (n / 4)), r = j % (n / 4); return r < n / 4 - 1; };
        p.loft(st.map(t => outline(wb + (wt - wb) * t, bz0 + (bz1 - bz0) * t, fz0 + (fz1 - fz0) * t, belt - 0.03 + (ry - belt + 0.03) * t, 0.17, low)), (i, j) => corner(j) ? c : GLASS);
        const rf = [[0, 0.012], [0.35, 0.03], [0.75, 0.0], [1, -0.09]];
        p.loft((low ? [[0, 0], [1, -0.08]] : rf).map(([t, e]) => outline(wt + e, bz1 - e, fz1 + e, ry + t * 0.09, 0.19, low)), () => s.roofC || c);
        for (const sx of [-1, 1]) for (const z of s.pillars || [(bz0 + fz0) / 2 - 0.05]) p.b(0.05, ry - belt + 0.02, 0.09, sx * (wb + wt) / 2, belt, z, c, 0.015, [0, 0, sx * Math.atan2(wb - wt, ry - belt)]);
    }
    if (s.bed) {   // caja de la pickup
        p.b(w * 1.62, 0.05, cb + L - 0.28, 0, belt - 0.03, (cb - L) / 2 + 0.06, DARK, 0.01);
        for (const sx of [-1, 1]) p.b(0.12, 0.24, cb + L - 0.12, sx * (w - 0.1), belt - 0.06, (cb - L) / 2 + 0.04, c, 0.04);
        p.b(w * 1.8, 0.24, 0.12, 0, belt - 0.06, -L + 0.12, c, 0.04); p.b(w * 1.8, 0.24, 0.1, 0, belt - 0.06, cb - 0.08, c, 0.04);
    }
    // Ruedas y pasos de rueda
    for (const sx of [-1, 1]) for (const z of wz) {
        p.c(wr + 0.09, wr + 0.09, 0.3, sx * (w - 0.128), wr + 0.02 - 0.15, z, '#15171b', R90, 26);
        p.t(wr + 0.09, 0.035, sx * (w + 0.018), wr + 0.02, z, dk, [0, PI / 2, 0]);
        p.wheel(sx * (w - 0.06), wr, z, wr, 0.24, sx, s.rim || CHROME);
    }
    // Bajos, parachoques, parrilla, matrículas
    p.b(w * 1.72, 0.2, wz[0] - wz[1] - wr * 2 - 0.2, 0, 0.17, (wz[0] + wz[1]) / 2, '#1a1c21', 0.05);
    for (const sg of [-1, 1]) { p.b(w * 1.9, 0.19, 0.2, 0, 0.29, sg * (L - 0.03), s.bump || '#2b2f36', 0.08); p.b(0.46, 0.13, 0.03, 0, sg > 0 ? 0.33 : 0.56, sg * (L + 0.075) - (sg < 0 ? -0.07 : 0), WHITE, 0.01); }
    p.b(w * 0.95, 0.15, 0.07, 0, 0.52, L - 0.02, '#15171b', 0.03);
    if (!low) {
        for (let k = 0; k < 3; k++) p.b(w * 0.9, 0.018, 0.02, 0, 0.55 + k * 0.045, L + 0.018, CHROME, 0.005);
        for (const sx of [-1, 1]) {
            p.b(0.2, 0.13, 0.12, sx * (w + 0.09), belt + 0.02, s.front[0] - 0.2, c, 0.045); p.b(0.15, 0.09, 0.02, sx * (w + 0.09), belt + 0.04, s.front[0] - 0.265, CHROME, 0.01);
            for (const z of s.doors || [0.42, -0.45]) p.b(0.035, 0.035, 0.17, sx * (w * 0.985), belt - 0.16, z, CHROME, 0.012);
            for (const z of s.seams || [cf - 0.02, (cb + cf) / 2, cb + 0.12]) p.b(0.012, 0.5, 0.012, sx * w * 0.993, 0.36, z, dk, 0.003);
            p.b(0.02, 0.05, wz[0] - wz[1] - wr * 2 - 0.22, sx * w * 0.985, 0.36, (wz[0] + wz[1]) / 2, dk, 0.01);
        }
        p.b(0.02, 0.02, 0.62, -0.24, belt + 0.03, cf + 0.12, '#15171b', 0.005, [0, 0.9, 0]); p.b(0.02, 0.02, 0.62, 0.4, belt + 0.03, cf + 0.12, '#15171b', 0.005, [0, 0.9, 0]);
        p.c(0.035, 0.035, 0.14, -w * 0.55, 0.2, -L - 0.03, CHROME, FRONT, 10);
    }
    p.glow(() => { for (const sx of [-1, 1]) {
        if (s.round) p.c(0.12, 0.12, 0.08, sx * w * 0.72, 0.6, L - 0.045, '#fff3cf', FRONT, 16); else p.b(0.34, 0.13, 0.12, sx * w * 0.72, 0.57, L - 0.065, '#fff3cf', 0.05, [0, sx * 0.28, 0]);
        p.b(0.3, 0.12, 0.08, sx * w * 0.74, 0.66, -L + 0.045, '#e5322d', 0.04, [0, -sx * 0.2, 0]);
    } });
    if (s.wing) { for (const x of [-0.6, 0.6]) p.b(0.05, 0.2, 0.12, x, trunk - 0.03, -L + 0.28, dk, 0.02); p.b(1.7, 0.05, 0.3, 0, trunk + 0.16, -L + 0.24, c, 0.02, [0.12, 0, 0]); }
    if (s.rack && !low) for (const x of [-0.52, 0.52]) { p.b(0.05, 0.05, 1.7, x, roof + 0.07, -0.4, DARK, 0.02); for (const z of [-1.1, 0.3]) p.b(0.05, 0.08, 0.06, x, roof, z, DARK, 0.01); }
    if (s.sirens) { p.b(1.0, 0.05, 0.24, 0, roof + 0.02, -0.1, DARK, 0.02); p.glow(() => { p.b(0.42, 0.12, 0.2, -0.26, roof + 0.06, -0.1, '#ff3b3b', 0.05); p.b(0.42, 0.12, 0.2, 0.26, roof + 0.06, -0.1, '#3b7bff', 0.05); }); for (const sx of [-1, 1]) p.b(0.015, 0.36, 1.6, sx * w * 0.992, 0.48, -0.05, WHITE, 0.004); }
    if (s.taxi) { p.b(0.6, 0.05, 0.24, 0, roof + 0.01, -0.1, DARK, 0.02); p.glow(() => p.b(0.52, 0.17, 0.18, 0, roof + 0.05, -0.1, '#fff1b0', 0.05)); if (!low) for (const sx of [-1, 1]) for (let k = 0; k < 14; k++) for (const r of [0, 1]) p.b(0.012, 0.055, 0.1, sx * w * 0.996, 0.66 + r * 0.055, -0.68 + k * 0.1, (k + r) % 2 ? DARK : WHITE, 0.002); }
}
const SEDAN = { front: [0.92, 0.28], back: [-1.38, -0.86] }, HATCH = { front: [0.95, 0.35], back: [-1.72, -1.42], trunk: 0.98, L: 2.08, wz: [1.32, -1.28], pillars: [-0.18, -1.1] };
const SUV = { w: 0.99, hood: 1.08, trunk: 1.1, belt: 1.14, roof: 1.78, front: [0.86, 0.4], back: [-2.0, -1.78], wr: 0.42, pillars: [-0.25, -1.25], rack: true, bump: '#3a3f47' };
const SPORT = { w: 0.98, hood: 0.83, trunk: 0.92, belt: 0.93, roof: 1.27, front: [0.82, -0.02], back: [-1.5, -0.7], wr: 0.33, pillars: [-0.62], doors: [0.05], wing: true, rim: '#8d949e' };
const PICK = { w: 1.0, hood: 1.1, trunk: 1.02, belt: 1.12, roof: 1.76, front: [0.86, 0.42], back: [-0.72, -0.62], wr: 0.43, bed: true, pillars: [0.02], doors: [0.3], seams: [0.84, -0.6], bump: CHROME };
const VAN = { w: 0.99, hood: 1.1, trunk: 1.16, belt: 1.18, roof: 2.0, front: [1.5, 1.02], back: [-2.1, -2.02], van: true, pillars: [0.55, -0.6, -1.4], doors: [0.75, -0.7], seams: [1.35, 0.5, -1.3] };
const CARS = [{ ...SEDAN, c: '#d8372f' }, { ...HATCH, c: '#4fb7ad', round: true, roofC: WHITE }, { ...SUV, c: '#f0efe9' }, { ...SPORT, c: '#f6c21c', stripe: '#23272e' }, { ...SPORT, c: '#ef6a25', stripe: WHITE },
    { ...PICK, c: '#2f6fd0' }, { ...VAN, c: '#e9e4d6', roofC: '#d8573f' }, { ...SEDAN, c: '#22262e', sirens: true, roofC: WHITE }, { ...SEDAN, c: '#f5b91f', taxi: true }, { ...SUV, c: '#2f8a57' }];

// ---------- Objetos ----------
const slats = (p, n, w, x, y, z, d, c, vertical) => { for (let k = 0; k < n; k++) { const o = ((k + 0.5) / n - 0.5) * d; p.b(w, vertical ? d / n * 0.82 : 0.055, vertical ? 0.055 : d / n * 0.82, x, vertical ? y + o - d / n * 0.41 : y, vertical ? z : z + o, c, 0.02); } };
const PLANE = ['#f8fafc', '#dc2626', '#facc15', '#2563eb'], TRACT = ['#16a34a', '#dc2626', '#2563eb'], BOAT = ['#f8fafc', '#dc2626', '#2563eb', '#0d9488'], CARA = ['#0ea5e9', '#f97316', '#84cc16', '#e11d48', '#a855f7', '#14b8a6'], NEWS = ['#2563eb', '#dc2626', '#facc15', '#16a34a'], DUMP = ['#166534', '#1e3a8a', '#52525b', '#9a3412'], RACE = ['#dc2626', '#2563eb', '#facc15', '#16a34a', '#f97316'];
const seat = (p, x, y, z, w = 0.6, c = '#33363d') => { p.b(w, 0.16, w, x, y, z, c, 0.06); p.b(w, 0.62, 0.15, x, y + 0.1, z - w / 2, c, 0.06, [-0.12, 0, 0]); };
function picnicTable(p, x, z, turn) {
    const q = turn ? (w, h, d, a, y, b, c, r) => p.b(d, h, w, x + b, y, z - a, c, r) : (w, h, d, a, y, b, c, r) => p.b(w, h, d, x + a, y, z + b, c, r), W = '#b4793f', W2 = '#8a5a30';
    for (let k = 0; k < 5; k++) q(1.8, 0.06, 0.165, 0, 0.74, -0.36 + k * 0.18, W, 0.02);
    for (const s of [-1, 1]) { for (const o of [-0.09, 0.09]) q(1.8, 0.06, 0.165, 0, 0.42, s * 0.85 + o, W, 0.02); for (const e of [-1, 1]) { q(0.09, 0.42, 0.1, e * 0.7, 0, s * 0.72, W2, 0.02); q(0.09, 0.36, 0.1, e * 0.7, 0.4, s * 0.3, W2, 0.02); } }
    for (const e of [-1, 1]) { q(0.09, 0.09, 1.95, e * 0.7, 0.35, 0, W2, 0.02); q(0.09, 0.07, 0.84, e * 0.7, 0.68, 0, W2, 0.02); }
}
const M = {
    bench: { box: [-0.9, 0.9, 0, 0.95, -0.35, 0.3], draw(p) {
        slats(p, 4, 1.8, 0, 0.41, 0.0, 0.54, '#b4793f'); slats(p, 3, 1.8, 0, 0.74, -0.3, 0.38, '#b4793f', true);
        for (const x of [-0.72, 0.72]) { p.b(0.07, 0.42, 0.08, x, 0, 0.2, IRON, 0.02); p.b(0.07, 0.95, 0.08, x, 0, -0.29, IRON, 0.02); p.b(0.07, 0.06, 0.56, x, 0.36, -0.03, IRON, 0.02); p.b(0.08, 0.05, 0.5, x, 0.63, -0.02, IRON, 0.02); p.b(0.06, 0.24, 0.06, x, 0.42, 0.2, IRON, 0.02); }
    } },
    busStop: { box: [-2.2, 2.7, 0, 2.9, -0.8, 0.8], draw(p) {
        const F = '#3b4654'; p.b(4.4, 0.16, 1.6, 0, 2.5, 0, F, 0.07); p.b(4.2, 0.05, 1.4, 0, 2.66, 0, '#5f8fb4', 0.02);
        for (const x of [-2, -0.67, 0.67, 2]) p.b(0.1, 2.5, 0.1, x, 0, -0.62, F, 0.03); for (const x of [-2, 2]) p.b(0.1, 2.5, 0.1, x, 0, 0.6, F, 0.03);
        for (const x of [-1.33, 0, 1.33]) p.b(1.22, 2.0, 0.04, x, 0.34, -0.62, '#9ccbe0', 0.01); p.b(4, 0.08, 0.08, 0, 0.26, -0.62, F, 0.02);
        slats(p, 3, 3, -0.2, 0.44, -0.3, 0.42, '#b4793f'); for (const x of [-1.4, 1]) p.b(0.08, 0.44, 0.34, x, 0, -0.3, F, 0.02);
        p.b(0.09, 1.9, 0.86, -2, 0.42, 0, F, 0.04); p.glow(() => p.b(0.11, 1.66, 0.7, -2, 0.54, 0, '#ffd9a8', 0.02)); p.b(0.115, 0.5, 0.5, -2, 0.75, 0, '#e2574c', 0.02);
        p.c(0.05, 0.05, 2.8, 2.4, 0, 0.4, F); p.b(0.6, 0.6, 0.06, 2.4, 2.3, 0.4, '#f6c21c', 0.05); p.b(0.36, 0.26, 0.075, 2.4, 2.47, 0.4, DARK, 0.06); p.b(0.28, 0.1, 0.085, 2.4, 2.58, 0.4, WHITE, 0.02);
    } },
    hydrant: { box: [-0.18, 0.18, 0, 1.05, -0.18, 0.18], draw(p) {
        const c = '#d9352c', q = '#b3241d'; p.c(0.23, 0.23, 0.07, 0, 0, 0, q, null, 18); p.lathe([[0.17, 0], [0.16, 0.55], [0.2, 0.57], [0.2, 0.63], [0.17, 0.66], [0.14, 0.78], [0.07, 0.88], [0, 0.9]], 0, 0.06, 0, c, 18); p.c(0.05, 0.05, 0.09, 0, 0.94, 0, '#e8b64a', null, 6);
        for (const s of [-1, 1]) { p.c(0.075, 0.075, 0.14, s * 0.2, 0.36, 0, c, R90, 12); p.c(0.09, 0.09, 0.05, s * 0.28, 0.4, 0, '#e8b64a', R90, 8); } p.c(0.1, 0.1, 0.14, 0, 0.32, 0.2, c, FRONT, 14); p.c(0.12, 0.12, 0.05, 0, 0.365, 0.28, '#e8b64a', FRONT, 8);
        for (let k = 0; k < 6; k++) p.c(0.02, 0.02, 0.03, Math.sin(k * PI / 3) * 0.2, 0.07, Math.cos(k * PI / 3) * 0.2, CHROME, null, 6);
    } },
    bin: { box: [-0.275, 0.275, 0, 0.9, -0.275, 0.275], draw(p) {
        const c = '#3f7a34'; p.c(0.25, 0.21, 0.72, 0, 0.04, 0, '#23331f', null, 18); for (let k = 0; k < 14; k++) { const a = k / 14 * PI * 2; p.b(0.075, 0.68, 0.025, Math.sin(a) * 0.252, 0.05, Math.cos(a) * 0.252, c, 0.01, [0, a, 0]); }
        for (const y of [0.1, 0.72]) p.t(0.265, 0.02, 0, y, 0, mul(c, 0.7), FRONT); p.lathe([[0.29, 0], [0.29, 0.04], [0.2, 0.13], [0.1, 0.16], [0.1, 0.12], [0, 0.12]], 0, 0.76, 0, c, 20);
    } },
    dumpster: { colors: DUMP, box: [-1, 1, 0, 1.32, -0.6, 0.6], draw(p, c) {
        const d = mul(c, 0.7); p.loft([[0.12, 0.84, 0.5], [0.5, 0.92, 0.55], [1.1, 0.95, 0.6]].map(([y, w, z]) => outline(w, -z, z, y, 0.06, p.low)).map(r => r.slice()), () => c);
        p.b(1.98, 0.1, 1.24, 0, 1.06, 0, d, 0.03); for (let k = 0; k < 5; k++) for (const z of [-1, 1]) p.b(0.07, 0.86, 0.07, -0.72 + k * 0.36, 0.17, z * 0.565, d, 0.02, [z * 0.09, 0, 0]);
        for (const x of [-0.49, 0.49]) { p.b(0.95, 0.07, 1.16, x, 1.17, -0.02, '#2b2f36', 0.03, [-0.06, 0, 0]); for (const o of [-0.25, 0, 0.25]) p.b(0.06, 0.03, 1.06, x + o, 1.24, -0.02, '#3b4048', 0.01, [-0.06, 0, 0]); p.b(0.3, 0.04, 0.05, x, 1.19, 0.56, CHROME, 0.015); }
        for (const x of [-1, 1]) { p.b(0.1, 0.14, 0.7, x * 0.95, 0.66, 0, d, 0.03); for (const z of [-0.38, 0.38]) p.c(0.08, 0.08, 0.07, x * 0.68, 0.045, z, TYRE, R90, 12); }
    } },
    planter: { box: [-0.8, 0.8, 0, 1.55, -0.8, 0.8], draw(p) {
        p.loft([[0, 0.66], [0.1, 0.7], [0.5, 0.76]].map(([y, w]) => outline(w, -w, w, y, 0.1, p.low)), () => '#b9b2a6'); for (const [y, e] of [[0.46, 0.8], [0, 0.72]]) p.b(e * 2, 0.13, e * 2, 0, y, 0, '#d2ccc0', 0.05); p.b(1.3, 0.03, 1.3, 0, 0.575, 0, '#5b3d28', 0.01);
        for (const [x, z, r] of [[0, 0, 0.44], [-0.36, 0.3, 0.27], [0.36, 0.28, 0.28], [0.32, -0.34, 0.28], [-0.34, -0.32, 0.27]]) { p.s(r, x, 0.62 + r * 0.6, z, '#3f8a34'); if (p.low) continue;
            for (let k = 0; k < 26; k++) { const u = 1 - (k + 0.5) / 26 * 1.5, q = Math.sqrt(Math.max(0, 1 - u * u)), a = k * 2.4 + x * 9; p.s(r * 0.3, x + Math.cos(a) * q * r * 0.88, 0.62 + r * 0.6 + u * r * 0.88, z + Math.sin(a) * q * r * 0.88, ['#4c9a3b', '#3f8a34', '#5aa844'][k % 3], [1, 0.85, 1]); } }
        for (let k = 0; k < 14; k++) { const a = k * 2.4, r = 0.2 + (k % 5) * 0.09; p.s(0.06, Math.cos(a) * r, 1.36 - r * r * 1.1 - (k % 5) * 0.03, Math.sin(a) * r, ['#ff7fb0', '#ffd23e', '#ffffff'][k % 3], [1, 0.7, 1]); }
    } },
    trafficLight: { box: [-0.1, 3.6, 0, 5.3, -0.2, 0.23], draw(p) {
        const F = '#3d4650', Y = '#e9a91f'; p.c(0.17, 0.2, 0.35, 0, 0, 0, F, null, 16); p.c(0.08, 0.11, 5.15, 0, 0.2, 0, F, null, 14); p.s(0.11, 0, 5.36, 0, F); p.c(0.045, 0.075, 3.6, 1.8, 3.27, 0, F, R90, 12); p.c(0.035, 0.035, 1.3, 0.45, 4.0, 0, F, [0, 0, -PI / 4], 10);
        const head = (x, y, on) => { p.b(0.46, 1.3, 0.3, x, y, 0, Y, 0.09); p.b(0.6, 1.44, 0.04, x, y - 0.07, -0.14, DARK, 0.02); [['#ff3b30', 2], ['#ffc22e', 1], ['#35d06a', 0]].forEach(([c, k], i) => { const h = y + 0.24 + k * 0.41; p.t(0.155, 0.03, x, h, 0.16, DARK); if (i === on) p.glow(() => p.c(0.14, 0.14, 0.06, x, h - 0.03, 0.15, c, FRONT, 18)); else p.c(0.14, 0.14, 0.06, x, h - 0.03, 0.15, mul(c, 0.3), FRONT, 18); p.b(0.32, 0.03, 0.2, x, h + 0.15, 0.24, DARK, 0.012, [0.12, 0, 0]); }); };
        head(3.2, 4.0, 0); head(1.5, 4.0, 0); p.b(0.26, 0.34, 0.16, 0, 1.0, 0.12, Y, 0.04); p.c(0.05, 0.05, 0.05, 0, 1.13, 0.22, CHROME, FRONT, 12);
    } },
    stopSign: { box: [-0.375, 0.375, 0, 2.6, -0.325, 0.425], draw(p) {
        p.c(0.04, 0.04, 2.8, 0, 0, 0, CHROME); const g = (r, c, z, d) => p.put(new THREE.CylinderGeometry(r, r, d, 8).rotateY(PI / 8).rotateX(PI / 2), c, 0, 2.5, z); g(0.42, WHITE, 0.05, 0.035); g(0.38, '#d9281f', 0.062, 0.035);
        const S = [[1, 1], [0, 1], [0, 0], [1, 0], [1, -1], [0, -1]], bar = (x, y, w, h) => p.b(w, h, 0.012, x, 2.5 + y - h / 2, 0.082, WHITE, 0.002);
        for (const y of [0.08, 0, -0.08]) bar(-0.24, y, 0.11, 0.032); bar(-0.28, 0.04, 0.032, 0.09); bar(-0.2, -0.04, 0.032, 0.09); bar(-0.09, 0.08, 0.13, 0.032); bar(-0.09, 0, 0.035, 0.19);
        for (const y of [0.08, -0.08]) bar(0.065, y, 0.11, 0.032); for (const x of [0.025, 0.105]) bar(x, 0, 0.032, 0.19); bar(0.19, 0, 0.032, 0.19); bar(0.23, 0.08, 0.1, 0.032); bar(0.23, 0.005, 0.1, 0.032); bar(0.27, 0.042, 0.032, 0.09);
    } },
    newsBox: { colors: NEWS, box: [-0.3, 0.3, 0, 1.1, -0.25, 0.27], draw(p, c) {
        for (const x of [-0.22, 0.22]) for (const z of [-0.17, 0.17]) p.b(0.06, 0.22, 0.06, x, 0, z, DARK, 0.015); p.b(0.6, 0.86, 0.5, 0, 0.18, 0, c, 0.06); p.b(0.52, 0.1, 0.42, 0, 1.0, -0.02, mul(c, 0.8), 0.04);
        p.b(0.48, 0.4, 0.03, 0, 0.56, 0.245, WHITE, 0.02); p.b(0.4, 0.31, 0.03, 0, 0.6, 0.255, '#b9c8d2', 0.01); p.b(0.3, 0.05, 0.03, 0, 0.8, 0.262, DARK, 0.005); for (let k = 0; k < 3; k++) p.b(0.3, 0.02, 0.03, 0, 0.64 + k * 0.045, 0.262, '#6b7280', 0.003); p.b(0.24, 0.035, 0.05, 0, 0.5, 0.27, CHROME, 0.012); p.b(0.1, 0.12, 0.05, 0.2, 0.34, 0.25, CHROME, 0.015);
    } },
    phoneBooth: { box: [-0.5, 0.5, 0, 2.4, -0.5, 0.53], draw(p) {
        const c = '#c5251e', d = '#93170f'; p.b(1.04, 0.16, 1.04, 0, 0, 0, d, 0.04); p.b(1.02, 0.12, 1.02, 0, 2.0, 0, d, 0.04); p.b(1.0, 0.24, 1.0, 0, 2.08, 0, c, 0.06); p.put(new THREE.SphereGeometry(0.62, p.low ? 8 : 18, 6, 0, PI * 2, 0, PI / 2).scale(0.78, 0.2, 0.78), c, 0, 2.3, 0);
        for (const x of [-0.45, 0.45]) for (const z of [-0.45, 0.45]) p.b(0.12, 2.0, 0.12, x, 0.1, z, c, 0.03); p.b(0.8, 1.86, 0.8, 0, 0.14, 0, '#5d8296', 0.02);
        for (let f = 0; f < 4; f++) { const a = f * PI / 2, s = Math.sin(a), k = Math.cos(a), q = (w, h, u, y) => p.b(f % 2 ? 0.05 : w, h, f % 2 ? w : 0.05, s * 0.43 + k * u, y, k * 0.43 + s * u, c, 0.012); for (const u of [-0.13, 0.13]) q(0.04, 1.84, u, 0.16); for (let r = 0; r < 6; r++) q(0.8, 0.04, 0, 0.42 + r * 0.29); q(0.8, 0.24, 0, 0.14); p.glow(() => p.b(f % 2 ? 0.02 : 0.66, 0.13, f % 2 ? 0.66 : 0.02, s * 0.505, 2.13, k * 0.505, '#fff3d6', 0.004)); }
        p.b(0.05, 0.3, 0.05, 0.3, 1.0, 0.47, CHROME, 0.02);
    } },
    kiosk: { box: [-1.7, 1.7, 0, 3.2, -1.5, 1.5], draw(p) {
        const c = '#1f7a4a', d = '#14532d'; p.b(2.6, 0.2, 2.2, 0, 0, 0, '#8f8a80', 0.05); p.b(2.5, 2.25, 2.1, 0, 0.18, 0, c, 0.06); for (const x of [-1.25, 1.25]) for (const z of [-1.05, 1.05]) p.b(0.16, 2.3, 0.16, x, 0.15, z, d, 0.04);
        p.b(1.9, 1.1, 0.06, 0, 1.0, 1.04, '#2b2119', 0.02); p.b(2.1, 0.1, 0.5, 0, 0.94, 1.2, '#b4793f', 0.03); for (let k = 0; k < 6; k++) { p.b(0.24, 0.34, 0.04, -0.8 + k * 0.32, 1.5, 1.08, ['#e2574c', '#f0b93a', '#3f7fd0', '#f3e8d2', '#45a35a', '#8b5cc7'][k], 0.01); p.b(0.24, 0.05, 0.3, -0.8 + k * 0.32, 1.04, 1.22, ['#f3e8d2', '#3f7fd0', '#e2574c', '#f0b93a', '#63bfdc', '#ef8a3c'][k], 0.01); }
        for (let k = 0; k < 8; k++) p.b(0.275, 0.05, 0.8, -0.96 + k * 0.275, 2.16, 1.38, k % 2 ? WHITE : '#e2574c', 0.01, [0.35, 0, 0]);
        for (const x of [-1, 1]) for (let k = 0; k < 2; k++) p.b(0.05, 0.8, 0.8, x * 1.27, 0.9, -0.48 + k * 0.96, mul(c, 1.25), 0.02); p.b(3.1, 0.14, 2.7, 0, 2.4, 0, d, 0.05);
        const n = p.low ? 4 : 8; p.put(new THREE.CylinderGeometry(0.16, 1.62, 0.55, p.low ? 4 : 28).rotateY(PI / 4).scale(1.06, 1, 0.92), d, 0, 2.78, 0); p.s(0.17, 0, 3.12, 0, '#e8b64a');
    } },
    picnic: { box: [-0.9, 0.9, 0, 0.8, -1.025, 1.025], draw(p) { picnicTable(p, 0, 0); } },
    lamp: { box: [-0.11, 1.7, 0, 6.5, -0.2, 0.2], draw(p) {
        const F = '#434a52'; p.c(0.16, 0.2, 0.5, 0, 0, 0, F, null, 16); p.t(0.16, 0.03, 0, 0.5, 0, F, FRONT); p.c(0.075, 0.115, 5.7, 0, 0.45, 0, F, null, 14);
        const n = p.low ? 3 : 8, pt = (t) => [Math.sin(t * PI / 2) * 1.0, 6.1 + (1 - Math.cos(t * PI / 2)) * 0]; for (let k = 0; k < n; k++) { const a = k / n * PI / 2, q = (k + 1) / n * PI / 2, A = [0.45 - Math.cos(a) * 0.45, 6.0 + Math.sin(a) * 0.4], B = [0.45 - Math.cos(q) * 0.45, 6.0 + Math.sin(q) * 0.4], l = Math.hypot(B[0] - A[0], B[1] - A[1]) + 0.03; p.c(0.07, 0.07, l, (A[0] + B[0]) / 2, (A[1] + B[1]) / 2 - l / 2, 0, F, [0, 0, -Math.atan2(B[0] - A[0], B[1] - A[1])], 12); }
        p.c(0.06, 0.07, 0.7, 0.78, 6.05, 0, F, R90, 12); p.b(0.86, 0.13, 0.36, 1.32, 6.33, 0, F, 0.06); p.glow(() => p.b(0.66, 0.08, 0.27, 1.36, 6.27, 0, '#fff3cf', 0.03));
    } },
    oldLamp: { colors: ['#1f2937', '#5b3a22'], box: [-0.275, 0.275, 0, 4.7, -0.275, 0.275], draw(p, c) {
        p.lathe([[0.24, 0], [0.24, 0.08], [0.17, 0.16], [0.18, 0.5], [0.1, 0.66], [0.08, 0.8]], 0, 0, 0, c, 14); p.c(0.06, 0.08, 2.75, 0, 0.75, 0, c, null, 12);
        for (const y of [1.3, 3.2]) p.t(0.09, 0.035, 0, y, 0, c, FRONT); p.c(0.03, 0.03, 0.8, 0, 3.24, 0, c, R90, 8); for (const s of [-1, 1]) p.s(0.05, s * 0.4, 3.24, 0, c);
        p.lathe([[0.06, 0], [0.12, 0.05], [0.21, 0.13], [0.23, 0.16]], 0, 3.44, 0, c, 12); p.glow(() => p.put(new THREE.CylinderGeometry(0.25, 0.17, 0.62, p.low ? 4 : 6), '#fff0bd', 0, 3.93, 0));
        for (let k = 0; k < 6; k++) { const a = (k + 0.5) * PI / 3; p.b(0.03, 0.64, 0.03, Math.sin(a) * 0.215, 3.61, Math.cos(a) * 0.215, c, 0.008, [0.13 * Math.cos(a), 0, -0.13 * Math.sin(a)]); }
        p.lathe([[0.34, 0], [0.31, 0.05], [0.14, 0.24], [0.06, 0.28], [0.07, 0.34], [0, 0.44]], 0, 4.24, 0, c, 12);
    } },
    cityLamp: { box: [-1.15, 1.15, 0, 4.9, -0.275, 0.275], draw(p) {
        p.lathe([[0.3, 0], [0.3, 0.1], [0.24, 0.16], [0.25, 0.42], [0.17, 0.52], [0.19, 0.62], [0.11, 0.78], [0.1, 1.5]], 0, 0, 0, IRON, 16); p.c(0.075, 0.1, 2.9, 0, 1.45, 0, IRON, null, 12); if (!p.low) for (let k = 0; k < 8; k++) { const a = k * PI / 4; p.b(0.03, 2.5, 0.03, Math.sin(a) * 0.09, 1.65, Math.cos(a) * 0.09, mul(IRON, 1.5), 0.01); } for (const y of [1.6, 4.2]) { p.t(0.12, 0.045, 0, y, 0, IRON, FRONT); }
        p.c(0.035, 0.035, 1.8, 0, 3.5, 0, IRON, R90, 10); p.lathe([[0.1, 0], [0.13, 0.12], [0.06, 0.22], [0.09, 0.32], [0, 0.45]], 0, 4.35, 0, IRON, 14);
        for (const s of [-1, 1]) { const x = s * 0.9; p.t(0.2, 0.025, s * 0.33, 4.18, 0, IRON); p.lathe([[0, 0], [0.09, 0.02], [0.15, 0.1], [0.2, 0.12]], x, 3.98, 0, IRON, 14); p.glow(() => p.put(new THREE.CylinderGeometry(0.21, 0.14, 0.48, p.low ? 6 : 12), '#fff1c1', x, 4.36, 0)); for (let k = 0; k < 6; k++) { const a = k * PI / 3; p.b(0.025, 0.5, 0.025, x + Math.sin(a) * 0.185, 4.11, Math.cos(a) * 0.185, IRON, 0.008, [0.14 * Math.cos(a), 0, -0.14 * Math.sin(a)]); } p.lathe([[0.27, 0], [0.24, 0.06], [0.12, 0.2], [0.05, 0.24], [0.06, 0.3], [0, 0.36]], x, 4.58, 0, IRON, 14); }
    } },
    tractor: { colors: TRACT, box: [-1.35, 1.35, 0.55, 3.75, -1.9, 2.2], draw(p, c) {
        const d = mul(c, 0.72); p.loft([[0.3, 0.7, 1.86], [0.55, 0.76, 2.0], [1.4, 0.74, 1.98], [1.95, 0.76, 1.86], [2.2, 0.66, 1.72]].map(([z, w, y]) => section(w * 0.8, 0.95, y, z, p.low)), () => c); p.b(0.8, 0.5, 3.4, 0, 0.7, 0.4, DARK, 0.08); p.b(0.9, 0.7, 0.06, 0, 1.08, 2.2, DARK, 0.03); if (!p.low) for (let k = 0; k < 6; k++) p.b(0.84, 0.03, 0.03, 0, 1.14 + k * 0.1, 2.235, CHROME, 0.01);
        p.glow(() => { for (const x of [-0.42, 0.42]) p.c(0.09, 0.09, 0.05, x, 1.63, 2.19, '#fff3cf', FRONT, 14); });
        for (const s of [-1, 1]) { p.wheel(s * 1.08, 0.9, -1, 0.9, 0.52, s, '#f0c23a'); p.wheel(s * 1.05, 0.55, 1.6, 0.55, 0.36, s, '#f0c23a'); if (!p.low) for (let k = 0; k < 18; k++) { const a = k / 18 * PI * 2; p.b(0.5, 0.08, 0.1, s * 1.08, 0.9 + Math.cos(a) * 0.9 - 0.04, -1 + Math.sin(a) * 0.9, TYRE, 0.02, [a, 0, 0]); }
            for (let k = 0; k < 5; k++) { const a = -1.0 + k * 0.5; p.b(0.6, 0.07, 0.52, s * 1.05, 0.9 + Math.cos(a) * 1.03 - 0.03, -1 + Math.sin(a) * 1.03, c, 0.03, [a, 0, 0]); } }
        p.b(1.4, 0.12, 1.6, 0, 1.5, -0.6, DARK, 0.03); seat(p, 0, 1.75, -0.8); p.b(0.7, 0.9, 0.35, 0, 1.55, 0.25, d, 0.08); p.t(0.24, 0.03, 0, 2.42, 0.0, DARK, [-1.0, 0, 0]);
        for (const x of [-0.72, 0.72]) for (const z of [-1.3, 0.1]) p.b(0.09, 2.0, 0.09, x, 1.6, z, DARK, 0.03); for (const x of [-0.74, 0.74]) p.b(0.03, 1.5, 1.3, x, 1.95, -0.6, '#8fb8cc', 0.01); p.b(1.4, 1.5, 0.03, 0, 1.95, -1.3, '#8fb8cc', 0.01); p.b(1.85, 0.16, 1.85, 0, 3.58, -0.6, c, 0.08);
        p.c(0.06, 0.06, 1.3, 0.5, 1.9, 1.5, '#5b6068', null, 12); p.c(0.085, 0.085, 0.5, 0.5, 2.1, 1.5, DARK, null, 12);
    } },
    forklift: { box: [-0.7, 0.7, 0, 3.2, -1.2, 2.7], draw(p) {
        const c = '#f2a31c'; p.b(1.3, 0.75, 1.7, 0, 0.3, 0.1, c, 0.12); p.b(1.36, 1.0, 0.6, 0, 0.35, -0.88, mul(c, 0.8), 0.18); p.b(1.1, 0.14, 0.9, 0, 0.98, 0.3, DARK, 0.03); seat(p, 0, 1.1, -0.3, 0.55); p.b(0.7, 0.6, 0.25, 0, 0.95, 0.82, DARK, 0.06); p.t(0.17, 0.025, 0, 1.68, 0.62, DARK, [-1.0, 0, 0]);
        for (const x of [-0.58, 0.58]) { for (const z of [-0.85, 0.85]) p.b(0.08, 1.75, 0.08, x, 1.0, z, DARK, 0.02); p.b(0.13, 3.1, 0.16, x * 0.8, 0.1, 1.38, '#4a515b', 0.03); p.b(0.07, 2.7, 0.1, x * 0.62, 0.15, 1.46, CHROME, 0.02); p.b(0.14, 0.07, 1.15, x * 0.62, 0.14, 2.12, '#8a929c', 0.02, [0.02, 0, 0]); p.b(0.14, 0.7, 0.08, x * 0.62, 0.15, 1.56, '#8a929c', 0.02); }
        p.b(1.25, 0.08, 1.8, 0, 2.72, 0, DARK, 0.03); for (let k = 0; k < 4; k++) p.b(0.95, 0.07, 0.06, 0, 0.45 + k * 0.8, 1.4, '#4a515b', 0.02); p.b(1.1, 0.1, 0.08, 0, 0.75, 1.53, '#4a515b', 0.02);
        for (const s of [-1, 1]) { p.wheel(s * 0.58, 0.34, 0.75, 0.34, 0.24, s, '#e9e4d6'); p.wheel(s * 0.55, 0.28, -0.75, 0.28, 0.2, s, '#e9e4d6'); } p.glow(() => { p.c(0.08, 0.08, 0.13, 0, 2.8, -0.6, '#ff9a2e', null, 12); for (const x of [-0.45, 0.45]) p.c(0.08, 0.08, 0.05, x, 2.5, 0.9, '#fff3cf', FRONT, 12); });
        for (let k = 0; k < 5; k++) p.b(0.12, 0.3, 0.02, -0.48 + k * 0.24, 0.55, -1.18, DARK, 0.005, [0, 0, 0.6]);
    } },
    plane: { colors: PLANE, box: [-5.5, 5.5, 0, 3.2, -4.25, 4.28], draw(p, c) {
        const alt = c === '#f8fafc' ? '#dc2626' : WHITE, ring = (z, w, y0, y1) => { const n = p.low ? 8 : 20, r = []; for (let k = 0; k < n; k++) { const a = -k / n * PI * 2; r.push([Math.cos(a) * w, (y0 + y1) / 2 + Math.sin(a) * (y1 - y0) / 2, z]); } return r; };
        p.loft([[-4.2, 0.08, 1.75, 1.95], [-3.4, 0.24, 1.5, 2.05], [-2.0, 0.48, 1.22, 2.2], [-0.4, 0.66, 1.02, 2.36], [1.4, 0.7, 0.98, 2.36], [2.6, 0.68, 1.02, 2.3], [3.5, 0.6, 1.12, 2.2], [3.9, 0.42, 1.3, 2.08]].map(q => ring(...q)), (i, j) => i === 5 ? alt : c);
        p.loft([[-0.55, 0.5, 2.24], [0, 0.55, 2.7], [1.0, 0.56, 2.84], [1.7, 0.52, 2.62], [2.15, 0.5, 2.22]].map(([z, w, y]) => section(w, 2.0, y, z, p.low)), () => '#3b6f93');
        const wing = (x0, x1, z, d0, d1, y0, y1, th, col) => { const s = Math.sign(x1), R = (x, d, y) => { const n = p.low ? 6 : 12, r = []; for (let k = 0; k < n; k++) { const a = k / n * PI * 2 * s; r.push([x, y + Math.sin(a) * th * (0.7 + 0.3 * Math.cos(a)), z + Math.cos(a) * d / 2]); } return r; }; p.loft([R(x0, d0, y0), R(x0 + (x1 - x0) * 0.94, d0 + (d1 - d0) * 0.94, y0 + (y1 - y0) * 0.94), R(x1, d1 * 0.6, y1)], (i) => i ? alt : col); };
        for (const s of [-1, 1]) { wing(0, s * 5.5, 0.8, 1.9, 1.45, 2.9, 3.02, 0.12, c); wing(0, s * 1.8, -3.6, 1.1, 0.8, 1.85, 1.88, 0.06, c); p.b(0.08, 2.1, 0.12, s * 1.5, 1.05, 0.9, CHROME, 0.03, [0, 0, -s * 0.72]); p.b(0.1, 0.9, 0.14, s * 0.92, 0.32, 1, '#4a515b', 0.03, [0, 0, s * 0.8]); p.wheel(s * 1.3, 0.35, 1, 0.35, 0.22, s, WHITE); p.b(0.3, 0.2, 0.9, s * 1.3, 0.58, 1, alt, 0.09); p.b(0.1, 0.75, 0.1, s * 0.45, 2.2, 0.9, c, 0.03); }
        p.loft([[1.9, 1.1, -3.6], [2.6, 0.95, -3.72], [3.2, 0.6, -3.9]].map(([y, d, z]) => outline(0.07, z - d / 2, z + d / 2, y, 0.05, p.low)), (i) => i ? alt : c); p.b(0.03, 0.12, 3.4, 0.6, 1.62, -1.0, alt, 0.01, [0, 0.13, 0]); p.b(0.03, 0.12, 3.4, -0.6, 1.62, -1.0, alt, 0.01, [0, -0.13, 0]);
        p.lathe([[0.2, 0], [0.19, 0.12], [0.1, 0.3], [0, 0.36]], 0, 0, 0, '#4a515b', 16); const nose = p.l[p.l.length - 1]; nose.rotateX(PI / 2).translate(0, 1.7, 3.88); for (const s of [-1, 1]) { p.b(1.25, 0.2, 0.05, s * 0.66, 1.6, 4.06, '#2b2f36', 0.02, [0.35 * s, 0, 0]); p.b(0.16, 0.18, 0.055, s * 1.2, 1.61, 4.06, '#f6c21c', 0.02, [0.35 * s, 0, 0]); } p.wheel(0, 0.98, -3.95, 0.14, 0.09, 1, WHITE);
    } },
    boat: { colors: BOAT, box: [-1.1, 1.1, -0.4, 1.6, -3, 3.95], draw(p, c) {
        const alt = c === '#f8fafc' ? '#2563eb' : WHITE, hull = (z, w, keel, top) => [[0, keel], [w * 0.62, keel + 0.22], [w * 0.95, 0.12], [w, top - 0.12], [w * 1.03, top - 0.04], [w * 0.94, top], [w * 0.82, top], [w * 0.8, 0.16], [0, 0.12]].map(([x, y]) => [x, y, z]);
        const st = [[-3, 0.98, -0.36, 0.6], [-1.5, 1.08, -0.4, 0.6], [0.6, 1.08, -0.4, 0.62], [2.0, 0.86, -0.36, 0.7], [3.0, 0.5, -0.22, 0.8], [3.7, 0.1, 0.1, 0.92]].map(q => hull(...q)); p.loft(st.map(r => [...r, ...r.slice(1, -1).reverse().map(([x, y, z]) => [-x, y, z])].reverse()), (i, j) => { const k = Math.min(j, 15 - j); return j >= 6 && j <= 9 ? c : (j === 4 || j === 11) ? alt : (j <= 1 || j >= 14) ? '#c89a62' : c; });
        for (const z of [-2.2, 1.4]) { p.b(1.62, 0.09, 0.5, 0, 0.38, z, '#b4793f', 0.03); } p.b(1.5, 0.45, 1.3, 0, 0.14, -0.7, WHITE, 0.1); p.b(1.4, 0.55, 0.1, 0, 0.58, -0.02, WHITE, 0.04); p.b(1.36, 0.46, 0.04, 0, 1.04, 0.0, '#8fc3da', 0.02, [-0.25, 0, 0]); p.t(0.2, 0.025, -0.3, 0.98, -0.14, DARK, [-0.5, 0, 0]); seat(p, -0.3, 0.6, -0.75, 0.55, '#e2574c'); seat(p, 0.4, 0.6, -0.75, 0.55, '#e2574c');
        p.b(0.42, 0.5, 0.42, 0, 0.62, -3.02, DARK, 0.1); p.b(0.16, 0.9, 0.2, 0, -0.35, -3.08, '#4a515b', 0.04); for (const s of [-1, 1]) for (const z of [-1.6, 0.4]) p.c(0.09, 0.09, 0.36, s * 1.18, 0.05, z, WHITE, null, 12); p.c(0.03, 0.03, 0.8, 0, 0.5, -2.8, CHROME); p.glow(() => p.s(0.06, 0, 1.34, -2.8, '#fff3cf'));
    } },
    raceCar: { colors: RACE, box: [-1.15, 1.15, 0.25, 1.35, -2.5, 2.8], draw(p, c) {
        const alt = c === '#facc15' ? DARK : WHITE; p.loft([[-2.3, 0.3, 0.3, 0.72], [-1.6, 0.46, 0.22, 0.95], [-0.7, 0.72, 0.18, 0.86], [0.2, 0.7, 0.18, 0.74], [1.0, 0.4, 0.2, 0.68], [2.0, 0.26, 0.24, 0.52], [2.6, 0.18, 0.28, 0.42]].map(([z, w, a, b]) => section(w, a, b, z, p.low)), (i) => i === 5 ? alt : c);
        p.b(0.62, 0.12, 0.95, 0, 0.72, -0.2, '#15171b', 0.05); p.b(0.36, 0.62, 0.7, 0, 0.72, -1.1, c, 0.14); p.b(0.24, 0.16, 0.06, 0, 1.12, -0.74, '#15171b', 0.02); p.s(0.18, 0, 1.0, -0.42, alt); p.b(0.26, 0.08, 0.1, 0, 0.98, -0.27, '#15171b', 0.03); p.t(0.36, 0.03, 0, 0.92, -0.3, DARK, [PI / 2 - 0.2, 0, 0]);
        p.b(2.0, 0.05, 0.42, 0, 0.27, 2.55, c, 0.02, [0.1, 0, 0]); for (const s of [-1, 1]) { p.b(0.05, 0.26, 0.5, s * 1.0, 0.22, 2.5, alt, 0.02); p.b(0.05, 0.6, 0.55, s * 0.95, 0.75, -2.2, alt, 0.02); p.wheel(s * 0.95, 0.35, 1.5, 0.35, 0.36, s, '#8d949e'); p.wheel(s * 0.95, 0.37, -1.5, 0.37, 0.42, s, '#8d949e'); for (const z of [1.5, -1.5]) for (const o of [-0.14, 0.14]) p.b(0.7, 0.035, 0.05, s * 0.55, 0.36 + o * 0.3, z + o, DARK, 0.01); }
        p.b(1.9, 0.05, 0.4, 0, 1.24, -2.25, c, 0.02, [-0.14, 0, 0]); p.b(1.9, 0.04, 0.2, 0, 1.06, -2.35, alt, 0.015, [-0.3, 0, 0]); p.c(0.17, 0.17, 0.012, 0, 0.7, 1.35, WHITE, [0.16, 0, 0], 18); p.b(0.05, 0.02, 0.2, 0, 0.71, 1.35, DARK, 0.004, [0.16, 0, 0]);
    } },
    caravan: { colors: CARA, box: [-1.525, 4.9, 0, 3.4, -3.775, 4.4], draw(p, c) {
        const W = '#f3f1ea', d = mul(c, 0.75); p.loft([[-3.75, 0.95, 2.7], [-3.68, 0.78, 3.0], [-3.45, 0.62, 3.26], [-3.0, 0.56, 3.38], [3.0, 0.56, 3.38], [3.45, 0.62, 3.26], [3.68, 0.78, 3.0], [3.75, 0.95, 2.7]].map(([z, a, b]) => { const n = p.low ? 2 : 6, o = [], r = 0.28, w = 1.5; for (const [sx, y, a0] of [[1, b - r, 0], [-1, b - r, PI / 2], [-1, a + r, PI], [1, a + r, PI * 1.5]]) for (let k = 0; k <= n; k++) { const q = a0 + k / n * PI / 2; o.push([sx * (w - r) + Math.cos(q) * r, y + Math.sin(q) * r, z]); } return o; }), () => W);
        for (const s of [-1, 1]) { p.b(0.03, 0.42, 6.9, s * 1.505, 1.32, 0, c, 0.01); p.b(0.03, 0.08, 6.9, s * 1.505, 1.82, 0, d, 0.01); p.wheel(s * 1.36, 0.42, 0, 0.42, 0.26, s, CHROME); p.t(0.52, 0.05, s * 1.5, 0.46, 0, d, [0, PI / 2, 0]); } for (const s of [-1, 1]) p.b(2.4, 0.42, 0.03, 0, 1.32, s * 3.745, c, 0.01);
        const win = (x, y, z, w, h, f) => { const q = f ? [w + 0.14, h + 0.14, 0.05] : [0.05, h + 0.14, w + 0.14], g = f ? [w, h, 0.07] : [0.07, h, w]; p.b(...q, x, y - 0.07, z, '#d5d9dd', 0.02); p.b(...g, x, y, z, GLASS, 0.02); }; win(1.5, 1.98, 1.7, 1.6, 0.8); win(1.5, 2.0, -2.7, 0.8, 0.7); win(-1.5, 1.98, 1.4, 1.6, 0.8); win(-1.5, 1.98, -1.5, 1.3, 0.8); win(0, 2.0, 3.72, 1.6, 0.75, true); win(0, 2.0, -3.72, 1.4, 0.7, true);
        p.b(0.06, 2.15, 0.98, 1.505, 0.66, -1.4, mul(W, 0.86), 0.03); p.b(0.08, 0.6, 0.56, 1.51, 1.95, -1.4, GLASS, 0.03); p.b(0.1, 0.05, 0.16, 1.54, 1.62, -1.05, CHROME, 0.015); p.b(0.7, 0.14, 1.0, 1.9, 0.22, -1.4, '#a8a29e', 0.03); p.b(0.7, 0.14, 1.0, 2.05, 0.02, -1.4, '#8f897f', 0.03);
        for (let k = 0; k < 10; k++) p.b(3.45, 0.07, 0.46, 3.2, 2.88, -2.57 + k * 0.46, k % 2 ? WHITE : c, 0.015, [0, 0, -0.15]); for (let k = 0; k < 10; k++) p.b(0.05, 0.22, 0.44, 4.88, 2.46, -2.57 + k * 0.46, k % 2 ? WHITE : c, 0.02); for (const z of [-2.6, 1.6]) { p.c(0.045, 0.045, 2.55, 4.8, 0, z, CHROME); p.c(0.12, 0.14, 0.05, 4.8, 0, z, CHROME); }
        p.b(0.9, 0.12, 0.9, 0, 3.36, 0.6, '#d5d9dd', 0.05); p.b(0.7, 0.24, 1.0, 0, 3.34, -1.6, '#e3e6e8', 0.08); p.b(0.12, 0.12, 1.0, 0, 0.55, 4.0, '#4a515b', 0.03); p.c(0.2, 0.2, 0.75, -1.0, 0, 4.2, '#e11d48', null, 18); p.lathe([[0.2, 0], [0.16, 0.08], [0.06, 0.12], [0.06, 0.18], [0, 0.18]], -1.0, 0.75, 4.2, '#e11d48', 16); p.glow(() => { for (const s of [-1, 1]) p.b(0.2, 0.12, 0.04, s * 1.0, 0.95, -3.75, '#e5322d', 0.02); p.c(0.07, 0.07, 0.05, 1.54, 2.98, -1.4, '#fff3cf', R90, 12); });
        picnicTable(p, 3.4, -0.5, true);
    } },
};
// El cofre: mismo tamaño que siempre (1,2 × 0,62 × 0,8 y la tapa curva), ahora con tablas, herrajes en relieve, asas, patas y cerradura
export function chestModel(CW, CH, CD) {
    const W = ['#9a5a2a', '#87501f', '#a5652f'], GOLD = '#ffc23d', G2 = '#d8901c';
    const body = (p) => {
        p.b(CW - 0.08, CH - 0.1, CD - 0.08, 0, 0.06, 0, '#5d3515', 0.02);
        for (let k = 0; k < 4; k++) { const y = 0.07 + k * (CH - 0.1) / 4, h = (CH - 0.1) / 4 - 0.012; for (const s of [-1, 1]) { p.b(CW - 0.1, h, 0.05, 0, y, s * (CD / 2 - 0.035), W[k % 3], 0.018); p.b(0.05, h, CD - 0.1, s * (CW / 2 - 0.035), y, 0, W[(k + 1) % 3], 0.018); } }
        p.glow(() => {
            for (const x of [-1, 1]) for (const z of [-1, 1]) p.b(0.15, CH - 0.01, 0.15, x * (CW / 2 - 0.07), 0, z * (CD / 2 - 0.07), GOLD, 0.03);
            for (const s of [-1, 1]) { p.b(CW - 0.2, 0.07, 0.04, 0, 0.03, s * (CD / 2 - 0.005), G2, 0.015); p.b(0.13, CH - 0.02, 0.05, 0, 0.01, s * (CD / 2 - 0.005), GOLD, 0.018); p.b(0.04, 0.07, CD - 0.2, s * (CW / 2 - 0.005), 0.03, 0, G2, 0.015); p.t(0.1, 0.022, s * (CW / 2 + 0.03), CH * 0.55, 0, GOLD, [0, PI / 2 - 0.5 * s, 0]); }
            for (const x of [-1, 0, 1]) for (const y of [0.12, 0.3, 0.48]) p.s(0.022, x * (CW / 2 - 0.07), y, CD / 2 + 0.018, '#ffe08a', [1, 1, 0.6]);
        });
        p.b(0.3, 0.26, 0.05, 0, CH - 0.28, CD / 2 + 0.025, '#4a2c10', 0.02); p.glow(() => { p.b(0.25, 0.21, 0.05, 0, CH - 0.255, CD / 2 + 0.04, '#ffd76a', 0.03); }); p.c(0.035, 0.035, 0.02, 0, CH - 0.155, CD / 2 + 0.065, '#2a1803', FRONT, 12); p.b(0.026, 0.09, 0.02, 0, CH - 0.23, CD / 2 + 0.065, '#2a1803', 0.004);
    };
    const lid = (p) => {
        const R = CD / 2, n = 7, arc = (x, w, r0, col, t) => { const N = p.low ? 6 : 14; for (let k = 0; k < N; k++) { const a = (k + 0.5) / N * PI; p.b(w, t, PI * r0 / N * Math.hypot(Math.sin(a), 0.62 * Math.cos(a)) + 0.02, x, CH + Math.sin(a) * r0 * 0.62 - t / 2, Math.cos(a) * r0, col, 0.004, [Math.atan2(Math.cos(a), Math.sin(a) / 0.62), 0, 0]); } };
        p.put(new THREE.CylinderGeometry(R * 0.9, R * 0.9, CW - 0.08, p.low ? 8 : 18, 1, false, 0, PI).rotateZ(PI / 2).scale(1, 0.62, 1), '#6d3f1a', 0, CH, 0);
        for (let k = 0; k < n; k++) { const a = (k + 0.5) / n * PI; p.b(CW - 0.1, 0.05, PI * R / n * Math.hypot(Math.sin(a), 0.62 * Math.cos(a)) * 0.95, 0, CH + Math.sin(a) * R * 0.6 - 0.025, Math.cos(a) * R * 0.955, W[k % 3], 0.02, [Math.atan2(Math.cos(a), Math.sin(a) / 0.62), 0, 0]); }
        p.glow(() => { for (const x of [-(CW / 2 - 0.07), 0, CW / 2 - 0.07]) arc(x, x ? 0.15 : 0.13, R, GOLD, 0.055); for (const s of [-1, 1]) p.b(CW - 0.04, 0.07, 0.05, 0, CH - 0.005, s * (R - 0.01), G2, 0.018); p.b(0.2, 0.13, 0.05, 0, CH - 0.01, CD / 2 + 0.035, GOLD, 0.02); });
    };
    return bothQualities((low) => { const p = new ObjPen(low, 5); body(p); lid(p); return p.finish(); });   // [madera, herrajes]
}

const objMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.05 });
const paint = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.32, metalness: 0.12 });
export const glowMat = new THREE.MeshStandardMaterial({ vertexColors: true, emissive: '#ffffff', emissiveIntensity: 1, roughness: 0.4 });
// (lo que brilla, brilla de su propio color)
glowMat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance = diffuseColor.rgb * 0.9;'); };
const SHINY = new Set(['car', 'raceCar', 'plane', 'boat', 'tractor', 'caravan', 'phoneBooth']);
// nombre del arquetipo -> cómo lo pone Models3D: { files, own: true, colors }
export const OBJECT_SWAP = { car: { files: CARS.map((c, i) => '@car:' + i), own: true } };
for (const [k, d] of Object.entries(M)) OBJECT_SWAP[k] = { files: (d.colors || [0]).map((c, i) => `@${k}:${i}`), own: true, colors: d.colors, anyBox: k === 'caravan' };

export function objectModels() {
    const out = new Map(), add = (key, name, box, draw) => {
        const [x0, x1, y0, y1, z0, z1] = box, off = [-(x0 + x1) / 2, -y0, -(z0 + z1) / 2];
        const [solid, glow] = bothQualities((low) => { const p = new ObjPen(low, 7); draw(p); return p.finish(); }, name === 'car' ? [12, 7] : [18, 9]);
        for (const g of [solid, glow]) for (const q of g ? [g, g.userData.fine] : []) { q.translate(...off); q.computeBoundingBox(); q.computeBoundingSphere(); }
        const parts = [{ geo: solid, mat: SHINY.has(name) ? paint : objMat }];
        if (glow) parts.push({ geo: glow, mat: glowMat });
        out.set(key, { parts, size: new THREE.Vector3(x1 - x0, y1 - y0, z1 - z0) });
    };
    CARS.forEach((s, i) => add('@car:' + i, 'car', [-1, 1, 0, 2.05, -2.2, 2.23], (p) => carBody(p, s)));
    for (const [k, d] of Object.entries(M)) (d.colors || [null]).forEach((c, i) => add(`@${k}:${i}`, k, d.box, (p) => d.draw(p, c)));
    return out;
}
