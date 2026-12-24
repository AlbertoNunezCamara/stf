// Picos propios del reparto (Outfit3D.CAST): uno por personaje, todos diseños originales del juego.
// Se dibujan de pie (mango en +Y, la mano en el origen, el lado que golpea en -X) y al final se tumban
// como los quiere el visor: mango en +Z y cabeza extendida en Y (ver Viewer3D.pickPose y Picks3D.js).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { at, cyl, cone, box, leaf, gear, finish, markFinish, pieceMaterial } from './Outfit3D.js';
import { recolor } from './castStyles.js';

const PI = Math.PI, H = [PI / 2, 0, 0], X = [0, 0, PI / 2];
// (menos caras que en los personajes: son piezas pequeñas y las llevan todos)
const sph = (r, p, s = [1, 1, 1], rot) => at(new THREE.SphereGeometry(r, r < 0.03 ? 8 : 20, r < 0.03 ? 6 : 14).scale(...s), p, rot);
const tor = (R, r, p, rot, s = [1, 1, 1]) => at(new THREE.TorusGeometry(R, r, r < 0.015 ? 6 : 9, R < 0.06 ? 18 : 30).scale(...s), p, rot);
const cap = (r, l, p, rot) => at(new THREE.CapsuleGeometry(r, l, 5, 14), p, rot);
const bar = (x0, y0, x1, y1, r0, r1, z = 0) => cyl(r1, r0, Math.hypot(x1 - x0, y1 - y0), [(x0 + x1) / 2, (y0 + y1) / 2, z], [0, 0, Math.atan2(x0 - x1, y1 - y0)], 14);
// Silueta con grosor y bisel: pts en el plano XY
function slab(pts, d, holes = []) {
    const s = new THREE.Shape(pts.map(p => new THREE.Vector2(...p)));
    for (const h of holes) s.holes.push(new THREE.Path(h.map(p => new THREE.Vector2(...p))));
    return new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 3, curveSegments: 14 }).translate(0, 0, -d / 2);
}
// Punta curva de sección redonda que se afina: sigue un arco de centro (cx, cy) y radio R de a0 a a1
function claw(cx, cy, R, a0, a1, r0, r1, n = 13) {
    const out = [];
    for (let i = 0; i < n; i++) {
        const f = (k) => a0 + (a1 - a0) * k / n, p = (a) => [cx + Math.cos(a) * R, cy + Math.sin(a) * R], w = (k) => r0 + (r1 - r0) * k / n;
        out.push(bar(...p(f(i)), ...p(f(i + 1)), w(i), w(i + 1))); if (i) out.push(sph(w(i), [...p(f(i)), 0]));
    }
    return out;
}
const ring = (n, f) => [...Array(n)].map((_, i) => f(i * PI * 2 / n, i));

// a(color, geometrías, brillo)
const PICKS = {
    brasa(a) {      // martillo de fragua con la cara al rojo
        a('#7a4526', cyl(0.036, 0.042, 1.0, [0, 0.27, 0])); a('#4a2c1c', [-0.12, -0.04, 0.04, 0.12].map(y => tor(0.041, 0.012, [0, y, 0], H)));
        a('#343a45', [box(0.42, 0.24, 0.24, [-0.04, 0.8, 0], null, 0.04), cyl(0.06, 0.05, 0.1, [0, 0.95, 0]), cone(0.1, 0.3, [0.3, 0.8, 0], [0, 0, -PI / 2], [1, 1, 1], 4)]);
        a('#c98a3a', [box(0.05, 0.27, 0.27, [0.06, 0.8, 0], null, 0.02), box(0.05, 0.27, 0.27, [-0.14, 0.8, 0], null, 0.02)]);
        a('#ff7a1a', [box(0.1, 0.27, 0.27, [-0.28, 0.8, 0], null, 0.03), box(0.13, 0.05, 0.255, [-0.04, 0.8, 0], null, 0.01)], 2.2);
    },
    marejada(a) {   // ancla de cobre con cabo enrollado
        a('#c9773a', [cyl(0.034, 0.04, 1.05, [0, 0.3, 0]), ...claw(0, 1.08, 0.36, -PI / 2, -PI + 0.12, 0.052, 0.04), ...claw(0, 1.08, 0.36, -PI / 2, -0.12, 0.052, 0.04), sph(0.075, [0, 0.74, 0])]);
        a('#e8a33d', [-1, 1].map(s => at(slab([[-0.1, -0.05], [0.1, -0.05], [0, 0.17]], 0.05), [s * 0.36, 1.03, 0], [0, 0, s * 0.18])));
        a('#c9773a', tor(0.06, 0.018, [0, -0.28, 0])); a('#e8e2d2', [...[0.3, 0.345, 0.39, 0.435].map(y => tor(0.05, 0.022, [0, y, 0], H)), ...[-0.1, 0, 0.1].map(y => tor(0.043, 0.012, [0, y, 0], H))]);
        a('#7df5ee', sph(0.04, [0, 0.74, 0.055], [1, 1, 0.5]), 1.7);
    },
    farolero(a) {   // vara de farolero: gancho de latón y farolillo
        a('#20262e', [cyl(0.028, 0.036, 1.15, [0, 0.32, 0]), ...[-0.1, 0.12].map(y => cyl(0.046, 0.046, 0.03, [0, y, 0]))]);
        a('#d2a545', [...claw(-0.16, 0.72, 0.19, 0.5, PI + 0.5, 0.045, 0.012), sph(0.06, [0, 0.82, 0]), ...claw(0.2, 0.72, 0.17, PI - 0.6, 0.15, 0.03, 0.022), cone(0.03, 0.12, [0, 0.95, 0]), tor(0.044, 0.012, [0, 0.5, 0], H)]);
        a('#20262e', [cone(0.1, 0.07, [0.365, 0.72, 0], null, [1, 1, 1], 6), cyl(0.06, 0.07, 0.025, [0.365, 0.5, 0], null, 6), ...ring(6, t => cyl(0.006, 0.006, 0.18, [0.365 + Math.cos(t) * 0.066, 0.6, Math.sin(t) * 0.066], null, 6))]);
        a('#ffd977', cyl(0.06, 0.055, 0.165, [0.365, 0.598, 0], null, 6), 2.1);
    },
    zumbia(a) {     // cuchara de miel con panal afilado
        a('#b98246', [cyl(0.032, 0.04, 0.95, [0, 0.24, 0]), sph(0.052, [0, -0.25, 0])]);
        a('#d9a35c', [0.62, 0.7, 0.78, 0.86, 0.94].map((y, i) => cyl([0.09, 0.13, 0.145, 0.13, 0.085][i], [0.085, 0.13, 0.145, 0.13, 0.09][i], 0.045, [0, y, 0]))); a('#8a5a30', cyl(0.05, 0.05, 0.38, [0, 0.78, 0]));
        const hex = (cx, cy, r) => ring(6, t => [cx + Math.cos(t) * r, cy + Math.sin(t) * r]);
        a('#f2a91e', [[-0.24, 0.78], [-0.24 - 0.13, 0.705], [-0.24, 0.63]].map(([x, y]) => slab(hex(x, y, 0.085), 0.05, [hex(x, y, 0.045).reverse()])), 1.15);
        a('#ffc83d', [sph(0.05, [0, 0.99, 0], [1.3, 0.7, 1.3]), sph(0.032, [0.1, 0.72, 0.09], [0.8, 1.8, 0.8]), sph(0.026, [-0.02, 0.6, 0.1], [0.8, 2, 0.8]), sph(0.026, [0.12, 0.6, -0.05], [0.8, 2, 0.8])], 1.3);
        a('#3a2a1e', [cone(0.07, 0.26, [0.27, 0.78, 0], [0, 0, -PI / 2]), ...[-0.1, 0, 0.1].map(y => tor(0.041, 0.012, [0, y, 0], H))]); a('#f7c62f', [0.17, 0.225].map(x => tor(0.068 - (x - 0.17) * 0.3, 0.012, [x, 0.78, 0], [0, PI / 2, 0])));
    },
    estafeta(a) {   // hélice de avioneta con sello de lacre
        a('#7b4a2b', cyl(0.034, 0.04, 1.0, [0, 0.27, 0])); a('#5a351f', [-0.14, -0.07, 0, 0.07, 0.14].map(y => tor(0.041, 0.011, [0, y, 0], H)));
        const pala = [[0.03, -0.05], [0.2, -0.105], [0.42, -0.085], [0.5, -0.01], [0.43, 0.06], [0.2, 0.07], [0.03, 0.05]];
        a('#c98a4e', [slab(pala, 0.035).rotateX(0.3).translate(0, 0.82, 0), slab(pala, 0.035).rotateX(0.3).rotateZ(PI).translate(0, 0.82, 0)]);
        const punta = [[0.35, -0.103], [0.42, -0.09], [0.51, -0.01], [0.43, 0.066], [0.35, 0.078]];
        a('#d6402f', [slab(punta, 0.045).rotateX(0.3).translate(0, 0.82, 0), slab(punta, 0.045).rotateX(0.3).rotateZ(PI).translate(0, 0.82, 0)]);
        a('#c8d3dd', [cyl(0.085, 0.085, 0.1, [0, 0.82, 0], H), cone(0.08, 0.13, [0, 0.82, 0.11], H, [1, 1, 1], 16), tor(0.088, 0.012, [0, 0.82, 0.045])]);
        a('#d6402f', [sph(0.075, [0, 0.82, -0.06], [1, 1, 0.4]), box(0.11, 0.18, 0.012, [0.06, 0.55, 0.03], [0, 0.3, -0.35], 0.004)]); a('#f3ead2', box(0.07, 0.05, 0.016, [0.07, 0.57, 0.031], [0, 0.3, -0.35], 0.004));
    },
    maceta(a) {     // azadilla: pala delante, rastrillo detrás y enredadera por el mango
        a('#9a6236', [cyl(0.032, 0.04, 1.02, [0, 0.27, 0]), sph(0.046, [0, 0.8, 0])]); a('#c96a3f', [cyl(0.06, 0.05, 0.14, [0, 0.78, 0]), tor(0.062, 0.014, [0, 0.85, 0], H), sph(0.05, [0, -0.25, 0])]);
        a('#8fb7c9', [slab([[-0.05, -0.04], [-0.2, -0.13], [-0.36, -0.12], [-0.5, 0], [-0.36, 0.12], [-0.2, 0.13], [-0.05, 0.04]], 0.02).rotateX(PI / 2 - 0.25).rotateZ(0.28).translate(0, 0.8, 0), bar(0, 0.8, 0.16, 0.83, 0.028, 0.024), at(cap(0.022, 0.2, [0, 0, 0], H), [0.17, 0.83, 0])]);
        a('#8fb7c9', [-0.1, 0, 0.1].flatMap(z => claw(0.17, 0.66, 0.17, PI / 2, -0.05, 0.022, 0.006, 6).map(g => g.translate(0, 0, z))));
        a('#4fa83c', [...Array(26)].map((_, i) => sph(0.013, [Math.cos(i * 0.62) * 0.043, 0.14 + i * 0.022, Math.sin(i * 0.62) * 0.043]))); a('#7cc94f', [2, 7, 12, 17, 22].map(i => leaf(0.13, 0.08, [Math.cos(i * 0.62) * 0.04, 0.14 + i * 0.022, Math.sin(i * 0.62) * 0.04], [0.9, PI / 2 - i * 0.62, 0])));
        a('#ff7fa5', ring(5, t => sph(0.028, [Math.cos(t) * 0.036, 0.94 + Math.sin(t) * 0.036, 0], [1, 1, 0.5]))); a('#ffe27a', sph(0.022, [0, 0.94, 0.01]));
    },
    nimbo(a) {      // luna afilada sobre una nube, con una estrella colgando
        a('#363c8c', cyl(0.03, 0.036, 1.0, [0, 0.25, 0])); a('#ffd86b', [-0.12, 0.12, 0.45].map(y => tor(0.04, 0.012, [0, y, 0], H)));
        const o = [], n = 20; for (let i = 0; i <= n; i++) { const t = -0.35 - (PI * 1.15) * i / n + PI; o.push([Math.cos(t + PI / 2 + 0.3) * 0.36, Math.sin(t + PI / 2 + 0.3) * 0.36]); }
        const A = o[0], B = o[n], M = [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2], w = Math.hypot(A[0] - B[0], A[1] - B[1]) / 2, base = Math.atan2(B[1] - M[1], B[0] - M[0]), mid = o[n / 2], sg = Math.sign(Math.cos(base) * (mid[1] - M[1]) - Math.sin(base) * (mid[0] - M[0]));
        for (let i = 1; i < n; i++) { const t = PI * i / n, dep = 0.62; const u = Math.cos(t) * w, v = Math.sin(t) * w * dep * sg; o.push([M[0] + Math.cos(base) * u - Math.sin(base) * v, M[1] + Math.sin(base) * u + Math.cos(base) * v]); }
        const cx = o.slice(0, n + 1).reduce((s, p) => s + p[0], 0) / (n + 1), cy = o.slice(0, n + 1).reduce((s, p) => s + p[1], 0) / (n + 1);
        const turn = PI / 2 - Math.atan2(cy, cx);      // (los cuernos, hacia abajo y a los lados)
        a('#ffe9a3', slab(o, 0.06).rotateZ(turn).translate(0, 0.66, 0), 1.3);
        a('#fff4fb', [[0, 0.8, 0, 0.09], [0.09, 0.78, 0.02, 0.066], [-0.09, 0.78, 0.02, 0.066], [0.04, 0.73, 0.06, 0.06], [-0.04, 0.73, -0.06, 0.06], [0.03, 0.85, -0.03, 0.06]].map(([x, y, z, r]) => sph(r, [x, y, z])));
        a('#ffffff', at(new THREE.OctahedronGeometry(0.055), [0.27, 0.52, 0]), 1.9); a('#ffd86b', cyl(0.005, 0.005, 0.13, [0.27, 0.63, 0], null, 6));
    },
    tictac(a) {     // engranaje con esfera de reloj y agujas como puntas
        a('#544a5e', cyl(0.03, 0.037, 0.95, [0, 0.22, 0])); a('#e3b54a', [cyl(0.045, 0.045, 0.05, [0, -0.24, 0]), sph(0.042, [0, -0.28, 0]), ...[0.16, 0.5].map(y => tor(0.038, 0.012, [0, y, 0], H))]);
        a('#d8a840', gear(0.19, 0.09, [0, 0.8, 0], null)); a('#fff8e6', cyl(0.145, 0.145, 0.125, [0, 0.8, 0], H, 28)); a('#a32e48', tor(0.148, 0.016, [0, 0.8, 0.06])); a('#a32e48', tor(0.148, 0.016, [0, 0.8, -0.06]));
        a('#2c2430', [1, -1].flatMap(s => [...ring(12, t => box(0.008, 0.024, 0.008, [Math.cos(t) * 0.118, 0.8 + Math.sin(t) * 0.118, s * 0.064], [0, 0, t - PI / 2], 0.003)), box(0.012, 0.09, 0.01, [0, 0.84, s * 0.068], null, 0.003), box(0.07, 0.012, 0.01, [0.03, 0.8, s * 0.068], null, 0.003), sph(0.014, [0, 0.8, s * 0.066])]));
        const aguja = [[0.17, -0.035], [0.27, -0.075], [0.33, -0.03], [0.55, 0], [0.33, 0.03], [0.27, 0.075], [0.17, 0.035]];
        a('#2c2430', [slab(aguja, 0.035).translate(0, 0.8, 0), slab(aguja, 0.035).rotateZ(PI).translate(0, 0.8, 0)]);
    },
    voltio(a) {     // ecualizador de neón: barras de luz a los dos lados de un altavoz
        a('#1c1a2b', [cyl(0.032, 0.038, 1.0, [0, 0.25, 0]), cyl(0.05, 0.04, 0.08, [0, -0.26, 0])]); a('#5b47b8', [-0.12, -0.04, 0.04, 0.12].map(y => tor(0.04, 0.012, [0, y, 0], H)));
        a('#26233a', [box(0.24, 0.26, 0.16, [0, 0.8, 0], null, 0.04), box(0.86, 0.05, 0.07, [0, 0.8, 0], null, 0.02)]); a('#f4f4fa', [1, -1].map(s => tor(0.085, 0.014, [0, 0.8, s * 0.082]))); a('#111118', sph(0.078, [0, 0.8, 0], [1, 1, 1.12]));
        a('#ff4f9a', [0.17, 0.31].flatMap((x, i) => [-1, 1].map(s => cap(0.026, [0.26, 0.14][i], [s * x, 0.8, 0]))), 2.1); a('#19d3c5', [0.24, 0.38].flatMap((x, i) => [-1, 1].map(s => cap(0.026, [0.36, 0.06][i], [s * x, 0.8, 0]))), 1.9);
        a('#19d3c5', [sph(0.022, [0, 0.8, 0.09]), sph(0.022, [0, 0.8, -0.09]), tor(0.037, 0.01, [0, 0.5, 0], H)], 2);
    },
    musgo(a) {      // cuña de piedra atada con raíces a una rama, con setas
        a('#7a5433', [bar(0, -0.28, 0.015, 0.2, 0.042, 0.036), bar(0.015, 0.2, -0.01, 0.62, 0.038, 0.04), bar(-0.01, 0.62, 0, 1.0, 0.044, 0.03), sph(0.039, [0.015, 0.2, 0]), sph(0.044, [-0.01, 0.62, 0]), bar(0.01, 0.42, 0.13, 0.54, 0.02, 0.01)]);
        a('#8b9484', slab([[0.2, -0.12], [0.24, 0.02], [0.16, 0.13], [-0.1, 0.12], [-0.34, 0.03], [-0.5, -0.11], [-0.3, -0.1], [-0.05, -0.13]], 0.1).translate(0, 0.8, 0)); a('#a7b09c', slab([[-0.24, -0.075], [-0.32, 0.015], [-0.5, -0.11]], 0.112).translate(0, 0.8, 0));
        a('#c9a35f', [-0.055, 0, 0.055].map(x => tor(0.115, 0.018, [x, 0.8, 0], [0, PI / 2, 0], [0.75, 1.15, 1]))); a('#78b347', [...[[0.12, 0.93, 0.02], [0.05, 0.94, -0.03], [0.19, 0.89, 0]].map(p => sph(0.05, p, [1.3, 0.6, 1.1])), leaf(0.13, 0.08, [0.13, 0.54, 0], [0.3, 0, -0.9]), leaf(0.1, 0.06, [0.12, 0.53, 0], [-0.5, 0, 0.2])]);
        a('#f4ead8', [cyl(0.015, 0.018, 0.09, [0.14, 0.97, 0.01]), cyl(0.012, 0.014, 0.06, [0.2, 0.93, -0.03])]); a('#d9583b', [at(new THREE.SphereGeometry(0.05, 14, 8, 0, PI * 2, 0, PI / 2), [0.14, 1.0, 0.01]), at(new THREE.SphereGeometry(0.036, 14, 8, 0, PI * 2, 0, PI / 2), [0.2, 0.95, -0.03])]);
        a('#3f2c1d', [-0.14, -0.07, 0, 0.07].map(y => tor(0.043, 0.012, [0.005, y, 0], H)));
    },
    cornisa(a) {    // gancho de azotea: garfio de acero a un lado, cuña al otro y cuerda enrollada en el mango
        a('#1f6f78', [cyl(0.03, 0.037, 1.0, [0, 0.27, 0]), sph(0.045, [0, -0.24, 0])]); a('#ef6a5a', [-0.14, -0.07, 0, 0.07, 0.14].map(y => tor(0.038, 0.013, [0, y, 0], H)));
        a('#8fb7c9', [...claw(-0.03, 0.56, 0.28, PI / 2, PI + 0.15, 0.05, 0.01), slab([[0.03, 0.05], [0.2, 0.075], [0.31, 0.13], [0.33, 0], [0.31, -0.13], [0.2, -0.075], [0.03, -0.05]], 0.03).translate(0, 0.83, 0)]);
        a('#3d4450', [cyl(0.055, 0.055, 0.15, [0, 0.83, 0]), sph(0.056, [0, 0.905, 0], [1, 0.5, 1])]); a('#ef6a5a', [tor(0.058, 0.012, [0, 0.785, 0], H), tor(0.058, 0.012, [0, 0.875, 0], H)]);
        a('#f4c95d', [0.36, 0.4, 0.44, 0.48, 0.52].map((y, i) => tor(0.046 + (i % 2) * 0.006, 0.02, [0, y, 0], H))); a('#f4c95d', [bar(0.05, 0.36, 0.1, 0.2, 0.013, 0.013), sph(0.022, [0.1, 0.19, 0])]);
        a('#ef6a5a', at(new THREE.TorusGeometry(0.036, 0.009, 8, 20).scale(0.8, 1.4, 1), [0.045, 0.63, 0], [0, 0, 0.3]));
    },
};

const mat = pieceMaterial(1.5, 'position.yzx');
const cache = new Map();
// Pico de un personaje (id de CAST_LIST, con su estilo si lleva: 'brasa@escarcha'): grupo nuevo con la geometría compartida
export function castPick(id) {
    const make = PICKS[id.split('@')[0]], re = recolor(id);
    if (!make) return null;
    let g = cache.get(id);
    if (!g) {
        const list = [];
        make((color, geos, glow = 1) => {
            const c = new THREE.Color(re(color)).multiplyScalar(glow), mk = finish(color, glow, [0.5, 0, 0]);
            for (let q of [].concat(geos)) {
                q.deleteAttribute('uv'); if (q.index) q = q.toNonIndexed(); q.clearGroups();
                const col = new Float32Array(q.attributes.position.count * 3);
                for (let i = 0; i < col.length; i += 3) c.toArray(col, i);
                q.setAttribute('color', new THREE.BufferAttribute(col, 3));
                list.push(markFinish(q, mk));
            }
        });
        g = mergeGeometries(list);
        g.applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0)));
        cache.set(id, g);
    }
    const m = new THREE.Mesh(g, mat); m.castShadow = true;
    const out = new THREE.Group(); out.add(m);
    return out;
}
