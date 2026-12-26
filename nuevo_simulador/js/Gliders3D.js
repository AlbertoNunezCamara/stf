// Alas delta y paraguas del reparto (uno por personaje), todos diseños originales del juego y hechos por
// código. Se dibujan en las unidades del muñeco (antes de CHAR_SCALE), con el origen donde van las manos:
// +Z al frente, +X a la izquierda del personaje, +Y arriba. Hay dos formas de cogerlos:
//   'barra'  las dos manos en una barra horizontal (alas): las mitades L y R se pliegan sobre la quilla
//   'mango'  las dos manos en un palo vertical (paraguas): la copa «top» se cierra hacia abajo
// Cómo se abren, se guardan y se agarran: Air3D.js.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { at, cyl, gear, finish, markFinish, pieceMaterial } from './Outfit3D.js';
import { recolor } from './castStyles.js';

const PI = Math.PI, H = [PI / 2, 0, 0];
const lerp = (a, b, t) => a + (b - a) * t;
export const BAR_W = 0.36;          // de cada mano al centro de la barra
const sph = (r, p, s = [1, 1, 1], n = 12) => at(new THREE.SphereGeometry(r, n, Math.round(n * 0.7)).scale(...s), p);
const tor = (R, r, p, rot, n = 20) => at(new THREE.TorusGeometry(R, r, 6, n), p, rot);
// Palo entre dos puntos
function rod(p, q, r = 0.03, r1 = r, n = 10) {
    const A = new THREE.Vector3(...p), d = new THREE.Vector3(...q).sub(A), l = d.length();
    return new THREE.CylinderGeometry(r1, r, l, n).translate(0, l / 2, 0)
        .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(l))).translate(...p);
}
// Superficie f(u, v) -> [x, y, z] con un color por casilla: col(u, v) -> color
function sheet(f, nu, nv, col) {
    nu *= 2; nv *= 2;                // (bordes de color y curvas más finos)
    const pos = [], idx = [], cols = [], mk = [], c = new THREE.Color();
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) pos.push(...f(i / nu, j / nv));
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
        const a = i * (nv + 1) + j, b = a + nv + 1;
        idx.push(a, a + 1, b, b, a + 1, b + 1);
        const k = [].concat(col((i + 0.5) / nu, (j + 0.5) / nv));
        c.set(k[0]).multiplyScalar(k[1] || 1);
        let m = finish(k[0], k[1]); if (m[1] > 0.1) m = [0.5, 0.2, 1];      // (tela, aunque sea dorada)
        for (let n = 0; n < 6; n++) { cols.push(c.r, c.g, c.b); mk.push(...m); }
    }
    let g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx); g.computeVertexNormals();
    g = g.toNonIndexed();
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    g.setAttribute('mk', new THREE.Float32BufferAttribute(mk, 3));
    return g;
}
// Media ala (x > 0). u: de la quilla a la punta; v: del borde de delante al de atrás
const HW = 0.66;                    // altura del ala sobre las manos
function wing({ span = 2.3, nose = 1.05, tail = -0.75, tip = -0.55, chord = 0.18, sweep = 1.25, lift = 0.12, belly = 0.17, teeth = 3, cut = 0.16 }) {
    return (u, v) => {
        const z0 = lerp(nose, tip, u ** sweep), z1 = lerp(tail, tip - chord, u) + cut * Math.abs(Math.sin(PI * teeth * u)) * (1 - u * 0.4);
        return [span * u, HW + lift * u * u * 2 - 0.1 * u + belly * Math.sin(PI * v) * Math.sin(PI * Math.min(1, u * teeth % 1 || 0)) * 0.7 + belly * 0.5 * Math.sin(PI * v), lerp(z0, z1, v)];
    };
}
// Triángulo con la barra de las manos y la quilla
function frame(a, c1, c2, { nose = 1.0, tail = -0.7, w = 0.52 } = {}) {
    a('frame', c1, [rod([-w, 0, 0], [w, 0, 0], 0.032), rod([-w, 0, 0], [0, HW, 0.1], 0.024), rod([w, 0, 0], [0, HW, 0.1], 0.024), rod([0, HW, nose], [0, HW, tail], 0.036, 0.026)]);
    // Tirantes de acero de la barra al morro y a la cola, con sus topes
    a('frame', '#c8d3dd', [-1, 1].flatMap(s => [rod([s * w, 0, 0], [0, HW, nose * 0.92], 0.007, 0.007, 5), rod([s * w, 0, 0], [0, HW, tail * 0.92], 0.007, 0.007, 5)]));
    a('frame', c2, [sph(0.055, [0, HW, 0.1]), cyl(0.05, 0.05, 0.05, [0, HW, nose * 0.92], H, 14), cyl(0.045, 0.045, 0.05, [0, HW, tail * 0.92], H, 14)]);
    a('frame', c2, [-1, 1].flatMap(s => [rod([s * (BAR_W - 0.11), 0, 0], [s * (BAR_W + 0.11), 0, 0], 0.045), sph(0.05, [s * w, 0, 0], [1, 1, 1], 8)]));
}
const edge = (a, f, color, r = 0.032, n = 6, v = 0) => a('L', color, [...Array(n)].map((_, i) => rod(f(i / n, v), f((i + 1) / n, v), r)));

// Paraguas: copa de n gajos con el borde ondulado; y = 0 en la punta del palo
const TOP = 1.62;                   // altura de la copa sobre las manos
function canopy({ R = 1.55, h = 0.66, n = 8, dip = 0.13, sag = 0.05, pow = 2.1 }) {
    return (u, v) => {
        const t = u * PI * 2, k = Math.abs(Math.sin(u * n * PI));       // 0 en la varilla, 1 en medio del gajo
        const r = R * v * (1 - dip * k * v * v);
        return [Math.cos(t) * r, -h * v ** pow - sag * k * v * (1 - v) * 2 + dip * 0.5 * k * v ** 4, Math.sin(t) * r];
    };
}
const ribs = (a, f, n, color, r = 0.014) => a('top', color, [...Array(n)].flatMap((_, i) => [0, 1, 2].map(j => rod(f(i / n, 0.08 + j * 0.3).map((q, x) => x === 1 ? q - 0.03 : q), f(i / n, 0.08 + (j + 1) * 0.3).map((q, x) => x === 1 ? q - 0.03 : q), r, r, 5))));
const shaft = (a, color, grip, y0 = -0.34) => { a('frame', color, rod([0, y0, 0], [0, TOP, 0], 0.03)); a('frame', grip, rod([0, -0.12, 0], [0, 0.32, 0], 0.044)); };

// a(parte, color, geometrías, brillo) añade piezas; s(parte, superficie), superficies ya coloreadas
const G = {
    brasa: ['barra', (a, s) => {        // cuero remachado con las costuras al rojo
        const f = wing({ teeth: 4, cut: 0.22, tail: -0.7 });
        s('L', sheet(f, 16, 7, (u, v) => u * 4 % 1 < 0.13 ? ['#ff8a2a', 1.7] : v > 0.86 ? '#3a241c' : Math.floor(u * 4) % 2 ? '#8a4a2c' : '#a4592f'));
        edge(a, f, '#2f2a2c', 0.042); frame(a, '#2f2a2c', '#c9742f');
        a('L', '#ffc46b', [0.1, 0.32, 0.55, 0.78].map(u => sph(0.045, f(u, 0.05), [1, 1, 1], 7)), 1.3);
        a('frame', '#2f2a2c', at(new THREE.ConeGeometry(0.1, 0.36, 8), [0, HW, 1.15], H)); a('frame', '#ff8a2a', tor(0.085, 0.025, [0, HW, 0.98]), 1.7);
    }],
    marejada: ['barra', (a, s) => {     // gran raya de cobre verde con cola
        const f = (u, v) => { const w = 1 - u ** 1.7; return [2.35 * u, HW + 0.2 * Math.sin(PI * v) * w + 0.32 * u * u, lerp(0.95 * w + 0.1 - 0.35 * u, -0.85 * w ** 1.5 - 0.35 * u, v)]; };
        s('L', sheet(f, 14, 8, (u, v) => (Math.floor(u * 14) + Math.floor(v * 8) * 3) % 11 === 0 && u < 0.7 ? '#bff0e2' : v < 0.13 || u > 0.86 ? '#c77b45' : u + Math.abs(v - 0.5) * 0.5 < 0.3 ? '#1f6f72' : '#2f9a93'));
        frame(a, '#b86f3c', '#f0d9a8', { nose: 0.9, tail: -0.8 });
        a('L', '#c77b45', [rod([0.22, HW, 0.95], [0.3, HW - 0.02, 1.3], 0.06, 0.025)]); a('L', '#fff3cf', sph(0.065, [0.33, HW + 0.12, 0.72], [1, 1, 1], 8)); a('L', '#12262b', sph(0.035, [0.34, HW + 0.15, 0.765], [1, 1, 1], 7));
        a('frame', '#c77b45', [...Array(6)].map((_, i) => rod([Math.sin(i * 0.9) * 0.07, HW - i * 0.02, -0.75 - i * 0.2], [Math.sin((i + 1) * 0.9) * 0.07, HW - (i + 1) * 0.02, -0.95 - i * 0.2], 0.045 - i * 0.006)));
    }],
    farolero: ['mango', (a, s) => {     // paraguas de vidriera con un farol encendido debajo
        const f = canopy({ n: 6, R: 1.5, h: 0.78, dip: 0.08, sag: 0, pow: 1.5 });
        s('top', sheet(f, 24, 6, (u, v) => v > 0.84 ? '#1f3d36' : v > 0.34 && v < 0.67 ? ['#ffd36b', 1.35] : Math.floor(u * 6) % 2 ? '#2f6b59' : '#3d836c'));
        ribs(a, f, 6, '#1b2422', 0.02); shaft(a, '#1b2422', '#c9a24a');
        a('top', '#c9a24a', [sph(0.08, [0, 0.06, 0]), at(new THREE.ConeGeometry(0.05, 0.24, 8), [0, 0.22, 0]), ...[...Array(6)].map((_, i) => sph(0.05, f(i / 6, 1), [1, 1.3, 1], 7))]);
        a('frame', '#1b2422', [cyl(0.15, 0.17, 0.05, [0, 0.98, 0], null, 6), cyl(0.07, 0.17, 0.1, [0, 1.32, 0], null, 6)]); a('frame', '#ffdf8a', cyl(0.13, 0.13, 0.28, [0, 1.13, 0], null, 6), 2);
        a('frame', '#c9a24a', tor(0.09, 0.028, [0, -0.41, 0]));
    }],
    zumbia: ['barra', (a, s) => {       // dos pares de alas de panal
        const cell = (u, v) => { const j = Math.floor(v * 9), i = Math.floor(u * 12 + (j % 2) * 0.5); return u > 0.9 || v < 0.1 || v > 0.9 ? '#4a3418' : (i * 7 + j * 3) % 5 === 0 ? ['#ffc93d', 1.25] : (i + j) % 2 ? '#ffe9a6' : '#fff3cf'; };
        const pala = (l, w, a0, x0, z0, y0) => (u, v) => { const k = Math.sqrt(Math.max(0, 1 - (2 * u ** 1.25 - 1) ** 2)) * w + 0.05, d = (0.5 - v) * 2 * k, r = l * u; return [x0 + Math.cos(a0) * r - Math.sin(a0) * d * -1 * Math.sign(1), HW + y0 + 0.2 * u * u + 0.05 * Math.sin(PI * v), z0 - Math.sin(a0) * r + Math.cos(a0) * d]; };
        s('L', sheet(pala(2.3, 0.52, -0.12, 0.05, 0.4, 0.06), 12, 9, cell)); s('L', sheet(pala(1.6, 0.4, 0.62, 0.05, -0.15, -0.02), 12, 9, cell));
        frame(a, '#4a3418', '#ffb92e', { nose: 0.75, tail: -0.6 });
        a('frame', '#ffb92e', sph(0.17, [0, HW, 0.72], [1, 0.9, 1.15])); a('frame', '#4a3418', [tor(0.165, 0.035, [0, HW, 0.7]), ...[-1, 1].flatMap(q => [rod([q * 0.06, HW + 0.12, 0.82], [q * 0.2, HW + 0.36, 1.0], 0.014), sph(0.04, [q * 0.2, HW + 0.36, 1.0], [1, 1, 1], 7)])]);
        a('frame', '#ffb92e', sph(0.2, [0, HW, -0.5], [0.9, 0.8, 1.5])); a('frame', '#4a3418', [-0.36, -0.58].map(z => tor(0.17, 0.035, [0, HW, z])));
    }],
    estafeta: ['barra', (a, s) => {     // carta plegada como un avión, con su sello y su lacre
        const f = (u, v) => [2.1 * u * lerp(0.25, 1, v) + 0.02, HW + 0.34 * u * lerp(0.3, 1, v), lerp(1.35, -0.85 + 0.12 * u, v)];
        s('L', sheet(f, 10, 12, (u, v) => u > 0.86 ? (Math.floor(v * 12) % 3 === 0 ? '#d6402f' : Math.floor(v * 12) % 3 === 1 ? '#f7f1e2' : '#2f6fb3') : u > 0.4 && u < 0.7 && v > 0.62 && v < 0.88 ? '#e8b04a' : '#f3ead2'));
        const k = (u, v) => [0.02 + 0.1 * u, HW - 0.36 * u * v, lerp(1.35, -0.8, v)];
        s('L', sheet(k, 2, 4, () => '#dccfae')); frame(a, '#7b4a2b', '#d6402f', { nose: 0.9, tail: -0.7 });
        a('frame', '#c9322a', [cyl(0.14, 0.14, 0.07, [0, HW + 0.05, -0.1], null, 14), sph(0.075, [0, HW + 0.09, -0.1], [1, 0.4, 1], 8)]);
        a('L', '#2c4a6e', [0.72, 0.79].map(v => rod(f(0.1, v).map((q, i) => i === 1 ? q + 0.012 : q), f(0.32, v).map((q, i) => i === 1 ? q + 0.012 : q), 0.014, 0.014, 5)));
    }],
    maceta: ['mango', (a, s) => {       // flor del revés: dos coronas de pétalos y un tallo con hojas
        const petal = (n, i, l, w, y0, dr) => (u, v) => { const t = (i + 0.5) / n * PI * 2 + (y0 < 0 ? PI / n : 0), k = Math.sin(PI * Math.min(1, u * 0.93 + 0.06)) ** 0.7 * w * (v - 0.5) * 2, r = 0.12 + l * u; return [Math.cos(t) * r - Math.sin(t) * k, y0 - dr * u ** 2 + 0.12 * Math.abs(v - 0.5) * u + (u > 0.8 ? (u - 0.8) * 0.5 : 0), Math.sin(t) * r + Math.cos(t) * k]; };
        for (let i = 0; i < 7; i++) s('top', sheet(petal(7, i, 1.4, 0.47, 0, 0.62), 7, 4, (u, v) => u < 0.24 ? '#ffd76a' : Math.abs(v - 0.5) < 0.13 ? '#ff6f9c' : '#ff94b6'));
        for (let i = 0; i < 7; i++) s('top', sheet(petal(7, i, 1.12, 0.4, -0.07, 0.6), 6, 4, u => u < 0.3 ? '#ffd76a' : '#e65588'));
        a('top', '#5aa845', [sph(0.2, [0, 0.03, 0], [1, 0.6, 1]), rod([0, 0.05, 0], [0.05, 0.3, 0.02], 0.045, 0.03)]);
        a('frame', '#4f9a3f', rod([0, -0.36, 0], [0, TOP, 0], 0.036)); a('frame', '#c96a3f', [rod([0, -0.12, 0], [0, 0.32, 0], 0.046), cyl(0.1, 0.07, 0.14, [0, -0.38, 0], null, 12)]);
        a('frame', '#ffd76a', [...Array(7)].map((_, i) => sph(0.05, [Math.cos(i * 0.9) * 0.1, TOP - 0.17, Math.sin(i * 0.9) * 0.1], [1, 1, 1], 7)));
        const hoja = (sx, y) => (u, v) => { const k = Math.sin(PI * u) * 0.13 * (v - 0.5) * 2; return [sx * (0.03 + 0.42 * u), y + 0.3 * u - 0.2 * u * u + Math.abs(k) * 0.3, k]; };
        for (const [sx, y] of [[1, 0.6], [-1, 0.78]]) s('frame', sheet(hoja(sx, y), 6, 4, (u, v) => Math.abs(v - 0.5) < 0.25 ? '#6dbd50' : '#83cf62'));
    }],
    nimbo: ['barra', (a) => {           // nube con estrellas colgando y una luna de quilla
        const b = [[0.3, 0, 0.1, 0.5], [0.85, 0.02, 0.05, 0.44], [1.35, 0, -0.05, 0.35], [1.75, -0.03, -0.12, 0.24], [0.5, 0.2, -0.22, 0.4], [1.02, 0.17, -0.2, 0.3], [0.5, 0.02, 0.4, 0.34], [1.05, -0.02, 0.32, 0.26]];
        a('L', '#f7f6ff', b.map(([x, y, z, r]) => sph(r, [x, HW + 0.22 + y, z], [1, 0.72, 1], 14))); a('L', '#c9cdf5', b.slice(0, 4).map(([x, y, z, r]) => sph(r * 0.9, [x, HW + 0.12 + y, z], [1, 0.62, 1], 12)));
        const star = (x, y, z, r) => at(new THREE.OctahedronGeometry(r), [x, y, z]);
        a('L', '#ffd86b', [star(1.6, HW - 0.42, 0, 0.09), star(1.1, HW - 0.55, 0.05, 0.11)], 1.7); a('L', '#8a90d8', [rod([1.6, HW - 0.35, 0], [1.6, HW, 0], 0.01), rod([1.1, HW - 0.46, 0.05], [1.1, HW, 0.05], 0.01)]);
        frame(a, '#4a51a8', '#ffd86b', { nose: 0.5, tail: -0.5 });
        a('frame', '#ffe9a3', [...Array(10)].map((_, i) => { const t = -1.9 + i * 0.38; return sph(0.03 + 0.085 * Math.sin(PI * (i + 0.7) / 10.4), [0, HW + 0.42 + Math.sin(t) * 0.4, 0.62 + Math.cos(t) * 0.4], [0.7, 1.35, 1.35], 9); }), 1.35);
    }, 'nube'],
    tictac: ['mango', (a, s) => {       // esfera de reloj por copa, con engranaje de punta y péndulo
        const f = canopy({ n: 12, R: 1.5, h: 0.5, dip: 0.05, sag: 0.02, pow: 2.3 });
        s('top', sheet(f, 48, 8, (u, v) => v > 0.87 ? '#d8a840' : v > 0.74 ? '#a32e48' : v > 0.6 && (u * 12 + 0.125) % 1 < 0.25 ? '#2c2430' : v < 0.13 ? '#d8a840' : '#fff8e6'));
        ribs(a, f, 6, '#544a5e', 0.018); shaft(a, '#544a5e', '#a32e48');
        const on = (t, v, up = 0.03) => { const p = f(t, v); p[1] += up; return p; };
        for (const [t, l] of [[0.78, 0.7], [0.08, 0.5]]) a('top', '#2c2430', [0, 1, 2].map(i => rod(on(t, l * i / 3), on(t, l * (i + 1) / 3), 0.034 - i * 0.008, 0.026 - i * 0.008)));
        a('top', '#d8a840', gear(0.13, 0.07, [0, 0.07, 0], H)); a('top', '#a32e48', sph(0.06, [0, 0.15, 0], [1, 1, 1], 8));
        a('frame', '#d8a840', [rod([0, -0.34, 0], [0, -0.62, 0], 0.012), cyl(0.11, 0.11, 0.035, [0, -0.7, 0], H, 16)]);
    }],
    voltio: ['barra', (a, s) => {       // ala de noche con las barras de un ecualizador encendidas
        const f = wing({ span: 2.35, nose: 1.0, tail: -0.3, tip: -0.75, chord: 0.12, teeth: 1, cut: 0, sweep: 1, belly: 0.13, lift: 0.18 });
        const hs = [0.5, 0.85, 0.65, 1, 0.45, 0.75, 0.35, 0.55];
        s('L', sheet(f, 24, 10, (u, v) => { const i = Math.floor(u * 8), on = u * 8 % 1 > 0.3 && 1 - v < hs[i] * 0.8 && 1 - v > 0.1; return on ? [i % 2 ? '#19d3c5' : '#ff4f9a', 1.7] : v < 0.1 ? '#5b47b8' : '#241f3d'; }));
        edge(a, f, '#19d3c5', 0.026, 6); frame(a, '#26233a', '#ff4f9a', { tail: -0.45 });
        a('L', '#ff4f9a', [rod(f(1, 0.5), f(1, 0.5).map((q, i) => q + [0.06, 0.34, -0.14][i]), 0.05, 0.02)], 1.7); a('frame', '#26233a', cyl(0.15, 0.15, 0.16, [0, HW - 0.02, 0.55], null, 14)); a('frame', '#19d3c5', tor(0.12, 0.02, [0, HW - 0.1, 0.55], H), 1.9);
    }],
    musgo: ['mango', (a, s) => {        // seta: sombrero con lunares, láminas por debajo y musgo
        const f = canopy({ n: 5, R: 1.45, h: 0.85, dip: 0.02, sag: 0, pow: 2.4 });
        s('top', sheet(f, 28, 8, (u, v) => v > 0.9 ? '#f4ead8' : v < 0.2 ? '#e4704a' : '#d9583b'));
        s('top', sheet((u, v) => { const t = u * PI * 2, r = lerp(0.12, 1.4, v); return [Math.cos(t) * r, -0.4 - 0.38 * v ** 2 + (Math.round(u * 40) % 2 ? 0.05 : 0), Math.sin(t) * r]; }, 40, 3, u => Math.floor(u * 40) % 2 ? '#f4ead8' : '#dcc9a6'));
        a('top', '#fff6e4', [[0.04, 0.4, 0.17], [0.2, 0.62, 0.13], [0.36, 0.45, 0.2], [0.52, 0.7, 0.14], [0.66, 0.4, 0.15], [0.8, 0.66, 0.18], [0.93, 0.76, 0.1], [0.45, 0.12, 0.13]].map(([u, v, r]) => sph(r, f(u, v), [1, 0.4, 1], 10)));
        a('top', '#78b347', [0.1, 0.17, 0.58, 0.62, 0.88].map((u, i) => sph(0.12 + i % 2 * 0.05, f(u, 0.92), [1.2, 0.5, 1.2], 8)));
        a('frame', '#efe2c6', rod([0, -0.3, 0], [0, TOP - 0.35, 0], 0.05, 0.075)); a('frame', '#7a5433', [-0.08, 0.02, 0.12, 0.22].map(y => tor(0.055, 0.018, [0, y, 0], H, 10))); a('frame', '#78b347', [sph(0.085, [0, -0.32, 0], [1, 0.8, 1], 9), tor(0.075, 0.03, [0, 0.85, 0], H, 10)]);
    }],
    cornisa: ['barra', (a, s) => {      // toldo de ático: lona a rayas con faldón de ondas, banderines y farolillos
        const f = (u, v) => [2.2 * u, HW + 0.12 - 0.26 * u * u + 0.2 * Math.sin(PI * v) * (1 - u * 0.4) + 0.02 * Math.abs(Math.sin(PI * 6 * u)), lerp(0.85 - 0.3 * u, -0.7 + 0.15 * u, v)];
        const raya = (u) => Math.floor(u * 6) % 2 ? '#f6ead6' : '#ef6a5a';
        s('L', sheet(f, 18, 8, (u, v) => v < 0.07 ? '#1f6f78' : raya(u)));
        s('L', sheet((u, v) => { const p = f(u, 1); return [p[0], p[1] - v * (0.1 + 0.13 * Math.abs(Math.sin(PI * 6 * u))), p[2] - 0.05 * v]; }, 36, 2, raya));
        edge(a, f, '#1f6f78', 0.036); edge(a, f, '#1f6f78', 0.022, 6, 1); a('L', '#1f6f78', [0, 1, 2, 3].map(i => rod(f(1, i / 4), f(1, (i + 1) / 4), 0.028)));
        frame(a, '#1f6f78', '#f4c95d', { nose: 0.8, tail: -0.65 });
        const hilo = (t) => { const A = f(0.06, 0), B = f(0.94, 0); return [lerp(A[0], B[0], t), lerp(A[1], B[1], t) - 0.26 * Math.sin(PI * t) - 0.04, lerp(A[2], B[2], t)]; };
        a('L', '#3d4450', [...Array(8)].map((_, i) => rod(hilo(i / 8), hilo((i + 1) / 8), 0.009, 0.009, 5)));
        a('L', '#fff3c4', [1, 3, 5, 7].map(i => { const p = hilo(i / 8); return sph(0.055, [p[0], p[1] - 0.06, p[2]], [1, 1.2, 1]); }), 1.8);
        for (const [i, c] of [[2, '#f4c95d'], [4, '#6fe0bd'], [6, '#f4c95d']]) { const p = hilo(i / 8); a('L', c, at(new THREE.ConeGeometry(0.075, 0.17, 3).scale(1, 1, 0.15), [p[0], p[1] - 0.09, p[2]], [PI, 0, 0])); }
    }],
};

const mat = pieceMaterial(1.2, 'position.xzy * 0.6');
const cache = new Map();
function build(id) {
    const [grip, make, fold] = G[id.split('@')[0]], re = recolor(id), parts = { frame: [], L: [], top: [] };
    const s = (part, g) => parts[part].push(g);
    const a = (part, color, geos, glow = 1) => {
        const c = new THREE.Color(re(color)).multiplyScalar(glow), mk = finish(color, glow, [0.5, 0, 0]);
        for (let q of [].concat(geos)) {
            if (q.index) q = q.toNonIndexed();
            q.deleteAttribute('uv'); q.clearGroups();
            const col = new Float32Array(q.attributes.position.count * 3);
            for (let i = 0; i < col.length; i += 3) c.toArray(col, i);
            q.setAttribute('color', new THREE.BufferAttribute(col, 3));
            parts[part].push(markFinish(q, mk));
        }
    };
    make(a, s);
    const geo = {};
    for (const [k, l] of Object.entries(parts)) if (l.length) geo[k] = mergeGeometries(l);
    if (geo.L) {            // la otra mitad, en espejo (dando la vuelta a los triángulos)
        const R = geo.L.clone();
        for (const n of ['position', 'normal', 'color']) {
            const v = R.attributes[n], t = [0, 0, 0];
            for (let i = 0; i < v.count; i += 3) for (let k = 0; k < 3; k++) { t[0] = v.array[(i + 1) * 3 + k]; v.array[(i + 1) * 3 + k] = v.array[(i + 2) * 3 + k]; v.array[(i + 2) * 3 + k] = t[0]; }
            if (n !== 'color') for (let i = 0; i < v.count; i++) v.array[i * 3] *= -1;
        }
        geo.R = R;
    }
    return { grip, fold: fold || (grip === 'mango' ? 'copa' : 'ala'), geo };
}
// Cómo se pliega: 'ala' | 'copa' | 'nube' (también decide cómo suena: play/Sound.js)
export const gliderFold = (id) => { const g = G[String(id).replace(/^ala:|@.*$/g, '')]; return !g ? 'ala' : g[2] || (g[0] === 'mango' ? 'copa' : 'ala'); };
export const gliderIds = Object.keys(G).map(k => 'ala:' + k);
// Ala o paraguas ('ala:' + id del personaje, y su estilo si lleva: 'ala:brasa@escarcha'): grupo nuevo con la geometría compartida. userData: { grip, fold, parts }
export function gliderModel(id) {
    const k = String(id).replace(/^ala:/, '');
    if (!G[k.split('@')[0]]) return null;
    if (!cache.has(k)) cache.set(k, build(k));
    const d = cache.get(k), out = new THREE.Group(), parts = {};
    for (const [n, g] of Object.entries(d.geo)) {
        const m = new THREE.Mesh(g, mat); m.castShadow = true;
        if (n === 'top') m.position.y = TOP;
        parts[n] = m; out.add(m);
    }
    out.userData = { id: 'ala:' + k, grip: d.grip, fold: d.fold, parts };
    foldGlider(out, 1);
    return out;
}
const smooth = (t) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
// k: 0 plegado, 1 abierto (puede pasarse un poco de 1: el tirón de la tela al hincharse)
export function foldGlider(g, k) {
    const { fold, parts: { L, R, top } } = g.userData, q = Math.max(0, k);
    if (fold === 'copa') top.scale.set(lerp(0.1, 1, q), lerp(1.7, 1, q), lerp(0.1, 1, q));
    else if (fold === 'nube') for (const m of [L, R]) m.scale.set(lerp(0.12, 1, q), lerp(0.2, 1, q), lerp(0.25, 1, q));
    else for (const [m, s] of [[L, 1], [R, -1]]) { m.rotation.set(0, s * 1.4 * (1 - q), s * (q > 1 ? (q - 1) * 1.6 : 0)); m.scale.set(lerp(0.55, 1, Math.min(1, q)), 1, lerp(0.4, 1, Math.min(1, q))); }
    g.scale.setScalar(lerp(0.55, 1, smooth(q)));       // (armazón y tela a la vez, para que no se separen)
}
