// «La Nubera»: el autocar volador del que se salta al empezar. Diseño original del juego y hecho por código:
// un autocar aerodinámico (morro redondo, cola de barco, chapa acanalada) colgado de un dirigible por gajos,
// remendado y ruidoso: dos motores que echan humo y chispas, cadenas, altavoces y focos, hélice de cola y tres timones. Lo usan todos los modos (Viewer3D.updateBus).
// Unidades: metros. +Z al frente; el origen, en el centro del autocar.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { at, box, cyl, tor } from './Outfit3D.js';

const PI = Math.PI, H = [PI / 2, 0, 0];
const C = { cream: '#f3e6c8', teal: '#1f8a86', deep: '#14595c', coral: '#ef6a4c', brass: '#d9a441', steel: '#aab4bb', dark: '#2a3238', wood: '#8a5a34' };

function rod(p, q, r = 0.05, n = 6) {
    const A = new THREE.Vector3(...p), d = new THREE.Vector3(...q).sub(A), l = d.length();
    return new THREE.CylinderGeometry(r, r, l, n).translate(0, l / 2, 0)
        .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(l))).translate(...p);
}
// Superficie f(u, v) -> [x, y, z] con normales suaves; col(u, v) da el color de cada casilla
function sheet(f, nu, nv, col, flip = false) {
    const pos = [], idx = [], cols = [], c = new THREE.Color();
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) pos.push(...f(i / nu, j / nv));
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
        const a = i * (nv + 1) + j, b = a + nv + 1;
        idx.push(...(flip ? [a, b, a + 1, b, b + 1, a + 1] : [a, a + 1, b, b, a + 1, b + 1]));
        c.set(typeof col === 'string' ? col : col((i + 0.5) / nu, (j + 0.5) / nv));
        for (let n = 0; n < 6; n++) cols.push(c.r, c.g, c.b);
    }
    let g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx); g.computeVertexNormals();
    g = g.toNonIndexed();
    g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
    return g;
}

// ---------- Carrocería: sección casi rectangular que se cierra en el morro y se afila en la cola ----------
const W = 2.15, HH = 1.95, Z1 = 7.6, Z0 = -8.6, NOSE = 2.6, TAIL = 5.4, EN = 2.5, ET = 2, SE = 4;
const pow = (x, e) => Math.sign(x) * Math.abs(x) ** e;
const kAt = (z) => z > Z1 - NOSE ? Math.max(0, 1 - ((z - Z1 + NOSE) / NOSE) ** EN) ** (1 / EN) : z < Z0 + TAIL ? Math.max(0, 1 - ((Z0 + TAIL - z) / TAIL) ** ET) ** (1 / ET) : 1;
const rake = (y, z) => z - 0.55 * Math.max(0, y / HH) * Math.max(0, (z - 3) / (Z1 - 3));      // (parabrisas echado hacia atrás)
const bodyF = (o = 0) => (u, v) => {
    const s = Math.min(1, Math.max(0, u)), z = s < 0.4 ? Z0 + TAIL * (1 - Math.cos(s / 0.4 * PI / 2)) : s > 0.75 ? Z1 - NOSE * (1 - Math.sin((s - 0.75) / 0.25 * PI / 2)) : Z0 + TAIL + (Z1 - NOSE - Z0 - TAIL) * (s - 0.4) / 0.35;
    const k = kAt(z), a = v * PI * 2, y = pow(Math.sin(a), 2 / SE) * (HH * k + o);
    const x = pow(Math.cos(a), 2 / SE) * (W * k + o);
    let d = 0;                                                                                 // abolladuras: solo hacia dentro
    for (const [s, dz, dy, r, h] of DENTS) if (x * s > 0) d = Math.max(d, h * Math.max(0, 1 - ((z - dz) ** 2 + (y - dy) ** 2) / (r * r)));
    return [x - Math.sign(x) * d, y, rake(y, z)];
};
// [lado, z, y, radio, hondura]
const DENTS = [[1, 5.4, -1.1, 0.9, 0.2], [1, -6.2, -0.9, 1.2, 0.22], [-1, 4.8, -1, 1.1, 0.22], [-1, 0.6, -1.2, 0.8, 0.18], [1, 5.3, 1.3, 0.8, 0.15]];
const sideXYZ = (s, z, y, o) => [s * (W * Math.max(0, kAt(z) ** SE - Math.abs(y / HH) ** SE) ** (1 / SE) + o), y, rake(y, z)];
// Cadena de eslabones cruzados entre dos puntos
function chain(p, q, size = 0.2) {
    const A = new THREE.Vector3(...p), d = new THREE.Vector3(...q).sub(A), l = d.length(), n = Math.max(2, Math.round(l / (size * 1.75)));
    const Q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
    return Array.from({ length: n }, (_, i) => { const m = A.clone().addScaledVector(d, (i + 0.5) / n); return new THREE.TorusGeometry(size, size * 0.3, 5, 9).scale(0.72, 1.25, 1).rotateY(i % 2 * PI / 2).applyQuaternion(Q).translate(m.x, m.y, m.z); });
}
// Trozo de costado (z, y) o de morro (x, y) pegado a la chapa y separado o metros
const sideP = (s, z0, z1, y0, y1, o, color, n = 6) => sheet((u, v) => {
    const z = z0 + (z1 - z0) * u, y = y0 + (y1 - y0) * v, k = kAt(z);
    return [s * (W * Math.max(0, k ** SE - Math.abs(y / HH) ** SE) ** (1 / SE) + o), y, rake(y, z)];
}, n, 3, color, s > 0);
const noseP = (x0, x1, y0, y1, o, color, n = 8) => sheet((u, v) => {
    const x = x0 + (x1 - x0) * u, y = y0 + (y1 - y0) * v, k = Math.min(1, (Math.abs(x / W) ** SE + Math.abs(y / HH) ** SE) ** (1 / SE));
    return [x, y, rake(y, Z1 - NOSE + NOSE * (1 - k ** EN) ** (1 / EN)) + o];
}, n, 4, color, false);
const noseZ = (x, y) => { const k = Math.min(1, (Math.abs(x / W) ** SE + Math.abs(y / HH) ** SE) ** (1 / SE)); return rake(y, Z1 - NOSE + NOSE * (1 - k ** EN) ** (1 / EN)); };

// ---------- Casco del dirigible ----------
const R = 4.5, L1 = 13, L0 = -15.5, CY = 10.2, GORES = 16;
const hullR = (z) => z > 0 ? R * Math.max(0, 1 - (z / L1) ** 2.3) ** 0.55 : R * Math.max(0, 1 - (z / L0) ** 1.8) ** 0.85;
const hullF = (o = 0) => (u, v) => {
    const c = -Math.cos(u * PI), z = c > 0 ? c * L1 : -c * L0, a = v * PI * 2 + PI / GORES;
    const r = hullR(z), puff = 1 - 0.028 * (1 - Math.abs(Math.sin(v * GORES * PI)));          // (los gajos se abomban entre costuras)
    return [Math.cos(a) * (r * puff + o), CY + Math.sin(a) * (r * puff + o), z];
};
const ring = (z, r, color) => ['metal', color, tor(hullR(z) + 0.02, r, [0, CY, z], null)];

const BIG = new THREE.Matrix4().makeScale(1.62, 1.5, 1.2);      // el autocar manda: ancho, alto y rechoncho
const EX = 7.2, EY = 2.1, EZ = -1.4, PZ = 1.25;                           // motores: x, y, z y plano de la hélice
let cache = null, grow = null;
function build() {
    const parts = { paint: [], metal: [], glass: [], glow: [] };
    const put = (mat, color, gs) => {
        const c = new THREE.Color(color);
        for (let g of [].concat(gs)) {
            if (g.index) g = g.toNonIndexed();
            if (!g.attributes.color) {
                const n = g.attributes.position.count, a = new Float32Array(n * 3);
                for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
                g.setAttribute('color', new THREE.BufferAttribute(a, 3));
            }
            if (grow) g.applyMatrix4(grow);
            for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k);
            parts[mat].push(g);
        }
    };
    const S2 = [-1, 1];

    grow = BIG;
    // Autocar: techo crema, franja de ventanas, faldón verde con chapa acanalada
    put('paint', 0, sheet(bodyF(), 44, 48, (u, v) => { const y = pow(Math.sin(v * PI * 2), 0.5); return y > -0.12 ? C.cream : y > -0.9 ? C.teal : C.deep; }));
    for (const s of S2) {
        for (let i = 0; i < 4; i++) put('metal', C.steel, sideP(s, -7.2, 6.6, -0.62 - i * 0.24, -0.53 - i * 0.24, 0.05, C.steel, 24));
        put('metal', C.brass, sideP(s, -7.9, 7.1, -0.32, -0.2, 0.06, C.brass, 30));
        put('metal', C.brass, sideP(s, -7.2, 6.4, 1.22, 1.29, 0.05, C.brass, 24));
        for (let i = 0; i < 7; i++) {                                                          // ventanas inclinadas hacia delante
            const z = -5.7 + i * 1.5;
            if (i === 1 && s < 0) continue;                                                    // (ahí va el portón de salto)
            put('paint', C.deep, sideP(s, z - 0.08, z + 1.28, -0.06, 1.12, 0.025, C.deep));
            put('glass', 0, sideP(s, z, z + 1.2, 0.02, 1.04, 0.05, i % 3 ? '#ffd98f' : '#ffe9b8'));
        }
        // Estribo de salto con barandilla, y patines en vez de ruedas
        put('metal', C.dark, box(0.7, 0.12, 6.4, [s * 2.45, -1.75, -0.6]));
        put('metal', C.brass, [rod([s * 2.75, -0.95, -3.7], [s * 2.75, -0.95, 2.5], 0.045), ...[-3.7, -1.6, 0.5, 2.5].map(z => rod([s * 2.75, -1.75, z], [s * 2.75, -0.95, z], 0.04))]);
        put('metal', C.dark, [box(0.28, 0.2, 10.5, [s * 1.35, -2.75, -0.4], null, 0.09), rod([s * 1.35, -2.75, 4.8], [s * 1.35, -2.2, 5.7], 0.12), ...[-4, 0, 3.6].map(z => rod([s * 1.35, -2.75, z], [s * 1.15, -1.7, z], 0.09))]);
        // Parabrisas partido, faros, luces de posición y de cola
        put('paint', C.deep, noseP(s * 0.05, s * 1.78, 0.02, 1.3, 0.03, C.deep));
        put('glass', 0, noseP(s * 0.12, s * 1.68, 0.12, 1.2, 0.06, '#bfeef0'));
        const hz = noseZ(1.25, -0.75);
        put('metal', C.brass, cyl(0.4, 0.34, 0.4, [s * 1.25, -0.75, hz + 0.05], H));
        put('glow', '#fff3cf', cyl(0.31, 0.31, 0.05, [s * 1.25, -0.75, hz + 0.27], H));
        put('glow', s > 0 ? '#ff4b3a' : '#4dff9a', box(0.14, 0.2, 0.3, [s * 2.22, 1.42, 4.2]));
        put('glow', '#ff5a3c', box(0.3, 0.16, 0.12, [s * 0.75, -0.5, -8.05]));
    }
    // Parches de chapa de otro color, con sus remaches, y una hilera de remaches bajo las ventanas
    for (const [s, z0, z1, y0, y1, c] of [[1, 3.7, 5.2, -1.45, -0.5, C.coral], [1, -3.4, -2.2, -1.5, -0.7, '#b9893f'], [1, -7, -6.1, 0.1, 0.95, C.teal], [-1, 1.6, 3.3, -1.5, -0.6, '#b9893f'], [-1, 4.9, 5.9, 0.2, 1.05, C.coral], [-1, -6.9, -5.9, -1.3, -0.5, C.steel]]) {
        put('paint', c, sideP(s, z0, z1, y0, y1, 0.09, c));
        for (const z of [z0 + 0.1, (z0 + z1) / 2, z1 - 0.1]) for (const y of [y0 + 0.09, y1 - 0.09]) put('metal', C.steel, at(new THREE.SphereGeometry(0.055, 6, 4), sideXYZ(s, z, y, 0.1)));
    }
    for (const s of S2) for (let i = 0; i < 22; i++) put('metal', C.brass, at(new THREE.SphereGeometry(0.05, 6, 4), sideXYZ(s, -6.6 + i * 0.6, -0.42, 0.03)));
    // El morro es de doble cara: los trozos con x negativa van al revés
    for (let i = 0; i < 5; i++) put('metal', C.steel, noseP(-0.75 + i * 0.03, 0.75 - i * 0.03, -0.55 - i * 0.2, -0.47 - i * 0.2, 0.07, C.steel));
    put('metal', C.brass, box(3.7, 0.24, 0.3, [0, -1.72, 6.75], null, 0.1));
    put('paint', C.coral, box(0.12, 0.5, 9, [0, 2.05, -0.6], null, 0.05));                     // aleta del techo
    put('glow', '#ffcf6a', box(1.5, 0.34, 0.1, [0, 1.5, noseZ(0.3, 1.5) + 0.08]));             // letrero de destino
    // Portón de salto abierto (lado izquierdo): hueco oscuro, marco y luz cálida
    put('paint', '#1b1512', sideP(-1, -4.3, -2.7, -1.55, 1.12, 0.03, '#1b1512'));
    put('glow', '#ffb347', sideP(-1, -4.0, -3.0, 0.98, 1.08, 0.06, '#ffb347'));
    put('metal', C.brass, [sideP(-1, -4.42, -4.3, -1.6, 1.2, 0.07, C.brass), sideP(-1, -2.7, -2.58, -1.6, 1.2, 0.07, C.brass)]);

    grow = null;
    // Baca con el equipaje de todos, y tira de bombillas y banderines alrededor del techo
    put('metal', C.brass, S2.flatMap(s => [rod([s * 2.1, 3.35, -6.5], [s * 2.1, 3.35, 4.5], 0.07), ...[-6.5, -2.8, 0.9, 4.5].map(z => rod([s * 2.1, 2.7, z], [s * 2.1, 3.35, z], 0.06))]));
    [[-1.1, -5.4, 1.5, 0.9, 1.7, C.wood], [0.9, -5.2, 1.6, 0.7, 2, '#b8433a'], [-0.8, 3, 1.9, 0.75, 1.5, '#c98b3c'], [1.1, 2.9, 1.1, 1.1, 1.2, C.teal]].forEach(([x, z, w, h, d, c]) => {
        put('paint', c, box(w, h, d, [x, 2.95 + h / 2, z], null, 0.12));
        put('metal', C.brass, [box(0.12, h + 0.05, d + 0.05, [x - w * 0.28, 2.95 + h / 2, z], null, 0.02), box(0.12, h + 0.05, d + 0.05, [x + w * 0.28, 2.95 + h / 2, z], null, 0.02)]);
    });
    // Altavoces a los lados, barra de focos delante, barril, lona enrollada y dos chimeneas de escape detrás
    for (const s of S2) {
        put('paint', C.dark, box(1.1, 1.5, 1.9, [s * 1.75, 3.7, -0.9], null, 0.12));
        for (const [y, R2] of [[3.45, 0.5], [4.12, 0.24]]) {
            put('paint', C.coral, at(new THREE.CylinderGeometry(R2, R2 * 0.5, 0.12, 18).rotateZ(-s * PI / 2), [s * 2.32, y, -0.9]));
            put('metal', C.brass, at(new THREE.TorusGeometry(R2, 0.06, 6, 18).rotateY(PI / 2), [s * 2.36, y, -0.9]));
        }
        put('metal', C.steel, [rod([s * 1.5, 2.3, -8.3], [s * 1.7, 4.5, -8.9], 0.24, 12), cyl(0.36, 0.25, 0.4, [s * 1.71, 4.6, -8.93])]);
        put('metal', '#a4532f', rod([s * 1.58, 3.2, -8.55], [s * 1.63, 3.75, -8.7], 0.27, 12));
    }
    put('metal', C.dark, [rod([-2.3, 3.3, 5.3], [2.3, 3.3, 5.3], 0.09), ...S2.map(s => rod([s * 1.9, 2.6, 5.3], [s * 1.9, 3.3, 5.3], 0.09))]);
    [-1.65, -0.55, 0.55, 1.65].forEach((x, i) => {
        put('metal', i % 2 ? C.coral : C.dark, cyl(0.42, 0.28, 0.5, [x, 3.7, 5.35], H));
        put('glow', '#fff3cf', cyl(0.35, 0.35, 0.05, [x, 3.7, 5.62], H));
    });
    put('paint', C.coral, cyl(0.5, 0.5, 1.3, [1.35, 3.6, -7.2])); put('metal', C.steel, [3.25, 3.95].map(y => cyl(0.53, 0.53, 0.1, [1.35, y, -7.2])));
    put('paint', '#c9b27c', cyl(0.4, 0.4, 2.2, [-0.9, 3.4, -7.2], [0, 0, PI / 2])); put('metal', C.dark, [-1.5, -0.3].map(x => cyl(0.43, 0.43, 0.12, [x, 3.4, -7.2], [0, 0, PI / 2])));
    for (const s of S2) for (let i = 0; i < 13; i++) {
        const z = -7 + i * 1.12, dip = i % 3 ? 0.14 : 0;
        put('glow', ['#ffd45e', '#ff8a5c', '#8ff0d0'][i % 3], at(new THREE.SphereGeometry(0.13, 8, 6), [s * 3.42, 2.2 - dip, z]));
        if (i % 2) put('paint', i % 4 === 1 ? C.coral : C.brass, at(new THREE.ConeGeometry(0.24, 0.5, 3).scale(0.25, -1, 1), [s * 5.05 - s * 1.5, 1.95, z]));
    }
    // Dirigible por gajos: lomo crema, vientre verde y una banda coral
    put('paint', 0, sheet(hullF(), 56, GORES * 4, (u, v) => {
        const z = -Math.cos(u * PI), g = Math.floor(v * GORES), up = Math.sin((g + 0.5) / GORES * PI * 2 + PI / GORES);
        if (z > 0.86 || z < -0.9) return C.coral;
        return up < -0.5 ? C.teal : Math.abs(up) < 0.3 ? C.coral : g % 2 ? C.cream : '#e7d5b0';
    }));
    // Remiendos cosidos en la tela
    for (const [u0, u1, g, w, c] of [[0.5, 0.58, 0.6, 1.6, C.coral], [0.62, 0.67, 6.2, 1.3, C.teal], [0.36, 0.43, 5.4, 1.5, '#c98b3c'], [0.53, 0.6, 11.3, 1.4, '#c98b3c'], [0.6, 0.65, 3.4, 1.2, C.teal]]) {
        const F = hullF(0.06), P = (a, b) => F(u0 + (u1 - u0) * a, (g + w * b) / GORES);
        put('paint', c, sheet(P, 5, 8, c));
        for (let i = 0; i < 6; i++) for (const e of [0, 1]) put('paint', C.dark, rod(hullF(0.09)(u0 + (u1 - u0) * (i + 0.5) / 6, (g + w * (e + 0.07)) / GORES), hullF(0.09)(u0 + (u1 - u0) * (i + 0.5) / 6, (g + w * (e - 0.07)) / GORES), 0.035, 4));
    }
    for (const z of [11.2, 5, -1.5, -8]) put(...ring(z, 0.09, C.brass));
    put('metal', C.brass, [cyl(0.05, 0.55, 1.1, [0, CY, 13.2], H)]);
    // Quilla y cables hasta el techo del autocar
    const KY = CY - R - 0.05;
    put('metal', C.dark, [box(1, 0.5, 13, [0, KY, -0.5], null, 0.18)]);
    for (const s of S2) for (const [z, zz] of [[5.4, 6], [2.4, 3.6], [-1, -1], [-4.4, -4.4], [-6.6, -7.6]]) {
        put('metal', C.steel, chain([s * 0.55, KY - 0.1, z], [s * 2.1, 2.95, zz]));
        put('metal', C.coral, [box(0.5, 0.3, 0.5, [s * 2.1, 2.75, zz], null, 0.08), box(0.3, 0.4, 0.45, [s * 0.5, KY, z], null, 0.08)]);
    }
    put('metal', C.steel, [cyl(0.5, 0.65, KY - 2.6, [0, (KY + 2.6) / 2, 0.9]), cyl(0.5, 0.65, KY - 2.6, [0, (KY + 2.6) / 2, -2.6])]);
    // Tres timones en Y invertida, con la parte móvil coral
    for (const a of [0, PI * 2 / 3, -PI * 2 / 3]) {
        const fin = (z0, z1, zt0, zt1, r0, r1, th, color) => {
            const sh = new THREE.Shape(); sh.moveTo(z0, r0); sh.lineTo(zt0, r1); sh.quadraticCurveTo((zt0 + zt1) / 2, r1 + 0.5, zt1, r1); sh.lineTo(z1, r0);
            put('paint', color, new THREE.ExtrudeGeometry(sh, { depth: th, bevelEnabled: true, bevelSize: 0.07, bevelThickness: 0.07, bevelSegments: 1 }).translate(0, 0, -th / 2).rotateY(-PI / 2).rotateZ(a).translate(0, CY, 0));
        };
        fin(-8, -12.2, -10.6, -13, 2, 6.1, 0.24, C.teal);
        fin(-12.4, -14.2, -13.2, -14.9, 1.4, 5.9, 0.16, C.coral);
    }
    // Motores: brazo, barquilla con culatas al aire, aro remachado y dos escapes; las hélices giran aparte
    for (const s of S2) {
        const x = s * EX;
        put('metal', C.dark, [rod([s * 3, 1.6, EZ], [x, EY, EZ], 0.3), rod([s * 3, 0.2, EZ - 1.2], [x, EY - 0.3, EZ], 0.16)]);
        put('metal', C.steel, chain([s * 0.6, KY, EZ], [s * (EX - 0.4), EY + 1, EZ], 0.17));
        put('paint', C.coral, at(new THREE.SphereGeometry(1.15, 20, 14).scale(1, 1, 1.9), [x, EY, EZ]));
        put('paint', C.teal, at(new THREE.SphereGeometry(1.17, 14, 10, 0, PI * 0.5, PI * 0.3, PI * 0.3).scale(1, 1, 1.9), [x, EY, EZ]));
        for (let i = 0; i < 6; i++) { const q = i * PI / 3 + 0.3; put('metal', i % 2 ? C.steel : C.dark, [0, 1, 2].map(j => at(new THREE.CylinderGeometry(0.3 - j * 0.03, 0.3 - j * 0.03, 0.09, 10).rotateZ(q - PI / 2), [x + Math.cos(q) * (1.12 + j * 0.15), EY + Math.sin(q) * (1.12 + j * 0.15), EZ + 0.7]))); }
        put('metal', C.brass, tor(1.12, 0.09, [x, EY, EZ + 0.4], null));
        put('metal', C.steel, tor(2.35, 0.18, [x, EY, PZ], null));
        for (let i = 0; i < 12; i++) put('metal', C.brass, at(new THREE.SphereGeometry(0.09, 6, 4), [x + Math.cos(i * PI / 6) * 2.35, EY + Math.sin(i * PI / 6) * 2.35, PZ + 0.16]));
        put('metal', C.steel, [rod([x, EY - 2.35, PZ], [x, EY + 2.35, PZ], 0.07), rod([x - 2.35, EY, PZ], [x + 2.35, EY, PZ], 0.07)]);
        for (const e of S2) {
            put('metal', '#a4532f', rod([x + e * 0.5, EY + 0.7, EZ - 0.6], [x + e * 0.75, EY + 1.1, EZ - 2.7], 0.2, 10));
            put('metal', C.steel, rod([x + e * 0.75, EY + 1.1, EZ - 2.6], [x + e * 0.78, EY + 1.17, EZ - 3.1], 0.29, 10));
        }
    }
    const prop = (r) => {
        const save = parts.metal; parts.metal = [];
        put('metal', C.brass, at(new THREE.SphereGeometry(r * 0.17, 12, 8).scale(1, 1, 1.5)));
        for (let i = 0; i < 3; i++) put('metal', i ? C.wood : '#9a673d', at(new THREE.SphereGeometry(0.5, 10, 6).scale(r * 0.2, r, 0.09).rotateY(0.45).translate(0, r * 0.5, 0)).rotateZ(i * PI * 2 / 3));
        const g = mergeGeometries(parts.metal); parts.metal = save; return g;
    };
    const props = [prop(2.15), prop(2.1)];
    const mat = {
        paint: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, side: THREE.DoubleSide }),
        metal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.45, side: THREE.DoubleSide }),
        glass: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.12, emissive: '#7a5a2a', emissiveIntensity: 0.45, side: THREE.DoubleSide }),
        glow: new THREE.MeshBasicMaterial({ vertexColors: true }),
        smoke: new THREE.MeshStandardMaterial({ color: '#8d8a86', roughness: 1, transparent: true, opacity: 0.5, depthWrite: false }),
        spark: new THREE.MeshBasicMaterial({ color: '#ffb347' }),
    };
    return cache = { geo: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, mergeGeometries(v)])), mat, props };
}

const PUFFS = 7, SPARKS = 4;
const PIPES = [-1, 1].flatMap(s => [[s * EX - 0.78, EY + 1.17, EZ - 3.2], [s * EX + 0.78, EY + 1.17, EZ - 3.2], [s * 1.72, 4.8, -8.95]]);
const M4 = new THREE.Matrix4();
const rnd = (n) => { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); };
export function makeSkyCoach() {
    const { geo, mat, props } = cache || build();
    const g = new THREE.Group(), body = new THREE.Group();
    for (const k in geo) body.add(new THREE.Mesh(geo[k], mat[k]));
    const spin = [[-EX, EY, PZ, 0, 1], [EX, EY, PZ, 0, -1], [0, CY, -15.7, 1, 1]].map(([x, y, z, i, d]) => {
        const m = new THREE.Mesh(props[i], mat.metal); m.position.set(x, y, z); m.userData.d = d; body.add(m); return m;
    });
    // Humo y chispas de los seis escapes
    const inst = (geo, m, n) => { const q = new THREE.InstancedMesh(geo, m, n); q.frustumCulled = false; body.add(q); return q; };
    const smoke = inst(new THREE.IcosahedronGeometry(1, 1), mat.smoke, PIPES.length * PUFFS), spark = inst(new THREE.BoxGeometry(0.1, 0.1, 0.45), mat.spark, PIPES.length * SPARKS);
    g.add(body);
    g.userData = { body, spin, smoke, spark };
    return g;
}
// Hélices, humo, chispas y un vuelo de cacharro: escora, cabeceo, traqueteo y algún bandazo
// (se mueve el cuerpo, no el grupo: la cámara sigue al grupo)
export function animateSkyCoach(g, t) {
    const { body, spin, smoke, spark } = g.userData;
    for (const m of spin) m.rotation.z = (t * 19 * m.userData.d) % (PI * 2);
    const lurch = Math.max(0, Math.sin(t * 0.83)) ** 14 * Math.sin(t * 9), buzz = Math.sin(t * 31) * 0.6 + Math.sin(t * 47) * 0.4;
    body.rotation.set(0.045 + Math.sin(t * 0.7) * 0.035 + lurch * 0.02 + buzz * 0.0025, Math.sin(t * 0.37) * 0.03, Math.sin(t * 0.52) * 0.075 + lurch * 0.035 + buzz * 0.003);
    body.position.y = Math.sin(t * 0.9) * 0.35 + lurch * 0.25 + buzz * 0.025;
    PIPES.forEach(([x, y, z], p) => {
        for (let i = 0; i < PUFFS; i++) {
            const q = t * 0.75 + i / PUFFS + p * 0.37, k = q % 1, n = Math.floor(q) * 7 + i + p * 13;
            const r = (0.2 + k * 0.95) * Math.min(1, (1 - k) * 3) * (0.75 + rnd(n) * 0.5);
            smoke.setMatrixAt(p * PUFFS + i, M4.makeScale(r, r, r).setPosition(x + (rnd(n + 1) - 0.5) * k * 2, y + k * (1.2 + rnd(n + 2)), z - k * 7));
        }
        for (let i = 0; i < SPARKS; i++) {
            const q = t * 2.1 + i / SPARKS + p * 0.61, k = q % 1, n = Math.floor(q) * 5 + i + p * 17, r = rnd(n) < 0.4 ? 1 - k : 0;   // (a rachas)
            spark.setMatrixAt(p * SPARKS + i, M4.makeScale(r, r, r).setPosition(x + (rnd(n + 1) - 0.5) * k * 2.4, y + (rnd(n + 2) - 0.2) * k * 1.6 - k * k, z - k * 6));
        }
    });
    smoke.instanceMatrix.needsUpdate = spark.instanceMatrix.needsUpdate = true;
}
