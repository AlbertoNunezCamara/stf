// Reparto propio del juego: diez personajes originales sobre los dos maniquíes (cuerpo m / f).
//  - El cuerpo se pinta por zonas en el shader, según la posición del vértice en la pose de reposo
//    (brazos en cruz, mirando a +Z, medidas en m), y la ropa gana volumen empujando los vértices.
//  - Lo demás (cascos, pelo, faldones, hombreras, mochilas) es UNA malla con el mismo esqueleto.
// El color del equipo ('T' en las piezas) va siempre en los brazaletes y en algún detalle del traje.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const PI = Math.PI, HEAD_C = 1.56;   // centro desde el que crece la cabeza

// ---------- Cuerpo: pintura por zonas y volumen ----------
function paint(mat, u) {
    mat.onBeforeCompile = (sh) => {
        for (const [k, v] of Object.entries(u)) sh.uniforms[k] = { value: v };
        sh.vertexShader = sh.vertexShader
            .replace('#include <common>', '#include <common>\nvarying vec3 vRest; uniform vec4 oCut, oArm; uniform float oHead;')
            .replace('#include <begin_vertex>', `#include <begin_vertex>
            {
                vRest = position; float ax = abs(position.x), y = position.y;
                float arm = step(oArm.x, ax) * step(1.3, y);
                float puff = arm * (1.0 - smoothstep(oCut.x - 0.02, oCut.x, ax)) * 0.012
                    + (1.0 - arm) * (smoothstep(0.97, 1.03, y) * (1.0 - smoothstep(1.46, 1.5, y)) * 0.014
                    + (1.0 - smoothstep(oCut.z - 0.015, oCut.z, y)) * 0.018 + step(oCut.z, y) * (1.0 - smoothstep(0.9, 0.97, y)) * 0.006);
                transformed += normal * puff;
                float hd = smoothstep(1.535, 1.6, y) * step(ax, 0.13);
                transformed = mix(transformed, vec3(0.0, ${HEAD_C}, 0.0) + (transformed - vec3(0.0, ${HEAD_C}, 0.0)) * oHead, hd);
            }`);
        sh.fragmentShader = sh.fragmentShader
            .replace('#include <common>', '#include <common>\nvarying vec3 vRest; uniform vec3 oTop, oTop2, oTeam, oSkin, oHair, oPants, oBoots, oGlove, oEye; uniform vec4 oCut, oArm; uniform float oPat, oFace;')
            .replace('#include <color_fragment>', `#include <color_fragment>
            {
                vec3 p = vRest, c = oTop; float ax = abs(p.x), front = step(0.0, p.z);
                if (ax > oArm.x && p.y > 1.3) {                                   // brazo
                    c = ax < oCut.x ? oTop : ax < oCut.y ? oSkin : oGlove;
                    if (abs(ax - mix(oArm.x, oArm.y, 0.55)) < 0.028) c = oTeam;     // brazalete del equipo
                    else if (abs(ax - oCut.x) < 0.012 || abs(ax - oCut.y) < 0.014) c = oTop2;
                    else if (oPat == 1.0 && ax < oCut.x && fract(ax * 11.0) < 0.5) c = oTop2;
                } else if (p.y > 1.5 && ax < 0.095 + 0.4 * max(0.0, p.y - 1.55)) { // cuello y cabeza
                    c = oSkin;
                    if (oFace > 0.5) {
                        if (p.y > 1.745 - 0.1 * smoothstep(0.03, -0.03, p.z) - 0.02 * smoothstep(0.03, 0.08, ax)) c = oHair;
                        else if (p.z > 0.03) {
                            vec2 e = vec2(ax - 0.037, p.y - 1.664), q = e + vec2(0.002, 0.0);
                            float w = length(e / vec2(0.0235, 0.0205)), i = length(q / vec2(0.0135, 0.0175));
                            if (w < 1.0) {
                                c = i < 1.0 ? mix(oEye, oEye * 0.35, smoothstep(-0.012, 0.012, e.y)) : vec3(0.96);
                                if (length(q / vec2(0.006, 0.008)) < 1.0) c = vec3(0.02);
                                if (length(vec2(p.x - sign(p.x) * 0.037 - 0.005, e.y - 0.007)) < 0.0035) c = vec3(1.0);
                            } else if (w < 1.18 && e.y > 0.004) c = vec3(0.07, 0.04, 0.05);   // pestañas
                            else if (ax > 0.014 && ax < 0.062 && abs(p.y - 1.697 + abs(ax - 0.034) * 0.16) < 0.0055) c = oHair * 0.6;
                            else if (ax < 0.026 && abs(p.y - 1.599 - ax * ax * 9.0) < 0.0036) c = oSkin * vec3(0.5, 0.28, 0.28);
                            else c = mix(oSkin, oSkin * vec3(1.08, 0.72, 0.68), 0.45 * (1.0 - smoothstep(0.0, 0.022, length(vec2(ax - 0.055, p.y - 1.632)))));   // mofletes
                        }
                    }
                } else if (length(vec2(ax, (p.y - 1.53) * 1.3)) < 0.108) c = oTop2; // cuello de la prenda
                else if (p.y < oCut.z) c = p.y < 0.03 ? oTop2 * 0.8 : abs(p.y - oCut.z + 0.02) < 0.012 ? oTop2 : oBoots;
                else if (p.y < 0.955) {
                    c = oPants;
                    if (ax > 0.145 && p.y > 0.5) c = oPants * 0.72;                  // costura lateral
                    if (p.z > 0.02 && abs(p.y - 0.53) < 0.055) c = oPants * 0.8;    // rodillera
                } else if (p.y < 1.0) c = ax < 0.028 && front > 0.5 ? oTop2 : vec3(0.13, 0.09, 0.07);   // cinturón
                else if (oPat == 1.0) c = fract(p.y * 11.0) < 0.5 ? oTop : oTop2;       // rayas
                else if (oPat == 2.0) c = ax < 0.012 && front > 0.5 ? vec3(0.85) : ax > 0.105 ? oTop2 : oTop;   // cremallera y costados
                else if (oPat == 3.0) c = ax < 0.105 && front > 0.5 && p.y < 1.4 || abs(ax - 0.085) < 0.018 ? oTop2 : oTop;   // peto con tirantes
                else if (oPat == 4.0) c = abs(p.x + (p.y - 1.24) * 0.75) < 0.035 ? oTop2 : oTop;   // bandolera
                diffuseColor.rgb = c * (0.9 + 0.1 * smoothstep(0.0, 1.4, p.y));
            }`)
            .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
            totalEmissiveRadiance += diffuseColor.rgb * pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0) * 0.16;`);   // (borde claro)
    };
    mat.customProgramCacheKey = () => 'stf-reparto';
    mat.roughness = 0.8; mat.metalness = 0;
}

// ---------- Piezas ----------
export const at = (g, p = [0, 0, 0], r = null) => { if (r) g.rotateX(r[0]).rotateY(r[1]).rotateZ(r[2]); return g.translate(...p); };
export const sph = (r, p, s = [1, 1, 1], rot) => at(new THREE.SphereGeometry(r, 18, 12).scale(...s), p, rot);
export const dome = (r, p, s = [1, 1, 1], rot, cut = 0.5) => at(new THREE.SphereGeometry(r, 20, 10, 0, PI * 2, 0, PI * cut).scale(...s), p, rot);
export const cyl = (a, b, h, p, rot, n = 18) => at(new THREE.CylinderGeometry(a, b, h, n), p, rot);
export const cone = (r, h, p, rot, s = [1, 1, 1], n = 10) => at(new THREE.ConeGeometry(r, h, n).scale(...s), p, rot);
export const tor = (R, r, p, rot, s = [1, 1, 1]) => at(new THREE.TorusGeometry(R, r, 8, 24).scale(...s), p, rot);
export const box = (w, h, d, p, rot, r = 0.02) => at(new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.1, h / 2.1, d / 2.1)), p, rot);
export const lathe = (pts, p, s = [1, 1, 1], n = 20) => at(new THREE.LatheGeometry(pts.map(q => new THREE.Vector2(...q)), n).scale(...s), p);
export const leaf = (l, w, p, rot) => at(new THREE.SphereGeometry(0.5, 8, 6).scale(w, l, w * 0.25).translate(0, l * 0.45, 0), p, rot);   // (nace en p, hacia arriba)
const H = [PI / 2, 0, 0], X = [0, 0, PI / 2];   // tumbado hacia delante / a lo ancho

// Faldón o abrigo: tubo de la cadera hacia abajo que sigue a las piernas (a0..a1: ángulo que cubre; 0 = delante)
function skirt(len, flare, a0 = 0, a1 = PI * 2, top = 1.0) {
    const g = new THREE.CylinderGeometry(0.166, 0.168 + flare, len, 28, 6, true, a0, a1 - a0).scale(1, 1, 0.88).translate(0, top - len / 2, 0);
    g.userData.skirt = top;
    return g;
}

class Kit {
    constructor(skel, body, team) {
        this.idx = Object.fromEntries(skel.bones.map((b, i) => [b.name, i])); this.team = team; this.list = [];
        const inv = (n) => skel.boneInverses[this.idx[n]].clone().invert().elements[12];
        this.sh = inv('upperarm_l'); this.el = inv('lowerarm_l'); this.wr = inv('hand_l');
        this.w = body === 'f' ? 0.86 : 1;    // (hombros y pecho más estrechos)
    }
    // glow: el color brilla (con el bloom)
    add(bone, color, geos, glow = 1) {
        const c = new THREE.Color(color === 'T' ? this.team : color).multiplyScalar(glow), i0 = this.idx[bone], tl = this.idx.thigh_l, tr = this.idx.thigh_r;
        if (i0 == null) return;
        for (let g of [].concat(geos)) {
            const top = g.userData.skirt;
            g.deleteAttribute('uv'); if (g.index) g = g.toNonIndexed();
            const P = g.attributes.position, n = P.count, col = new Float32Array(n * 3), si = new Uint16Array(n * 4), sw = new Float32Array(n * 4);
            for (let i = 0; i < n; i++) {
                c.toArray(col, i * 3); si[i * 4] = i0; sw[i * 4] = 1;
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
    cuffs(color, r = 0.062, w = 0.07) { this.pair('lowerarm', color, s => cyl(r, r * 0.9, w, [s * (this.wr - 0.075), 1.436, -0.07], X)); }
    pads(color, geo) { this.pair('upperarm', color, geo || (s => dome(0.105, [s * (this.sh + 0.035), 1.455, -0.06], [1, 0.8, 1], [0, 0, -s * 0.35]))); }
    knees(color) { this.pair('calf', color, s => sph(0.058, [s * 0.09, 0.535, 0.045], [1, 1.15, 0.6])); }
    pouches(color) { this.add('pelvis', color, [box(0.07, 0.085, 0.05, [0.15 * this.w + 0.02, 0.95, 0.03], [0, 1.2, 0]), box(0.07, 0.085, 0.05, [-0.15 * this.w - 0.02, 0.95, 0.03], [0, -1.2, 0]), box(0.08, 0.07, 0.045, [0.075, 0.95, 0.12])]); }
    straps(color) { this.back(color, [-1, 1].map(s => tor(0.13, 0.016, [s * 0.1 * this.w, 1.37, -0.01], [0, PI / 2, 0], [1, 0.95, 1.12]))); }
}
const HEAD_SCALE = 1.2;

// ---------- El reparto ----------
const CAST = [
    { name: 'Brasa', skin: '#c98a5e', hair: '#b8371f', eye: '#e08a1e', top: '#e9dcc4', top2: '#7a4526', pants: '#3a3f4b', boots: '#4a2c1c', glove: '#e2711d', pat: 3, cut: [0.45, 0.45, 0.32],
        make(k) {   // herrera: careta levantada, delantal de cuero y una fragua a la espalda
            k.head('#b8371f', [sph(0.108, [0, 1.745, -0.022], [0.95, 0.88, 1.05]), sph(0.062, [0, 1.845, -0.075]), sph(0.03, [0.082, 1.69, 0.02], [0.7, 1.8, 1]), sph(0.03, [-0.082, 1.69, 0.02], [0.7, 1.8, 1])]);
            k.head('#3d4450', [box(0.19, 0.15, 0.05, [0, 1.815, 0.115], [-0.75, 0, 0], 0.025), tor(0.104, 0.011, [0, 1.75, 0], [PI / 2 - 0.15, 0, 0])]);
            k.head('#ff9a2e', box(0.13, 0.05, 0.02, [0, 1.838, 0.137], [-0.75, 0, 0]), 2);
            k.add('pelvis', '#7a4526', [skirt(0.4, 0.05, -0.75, 0.75)]); k.add('pelvis', '#e2711d', tor(0.155, 0.014, [0, 0.99, 0], H, [1, 0.9, 1]));
            k.cuffs('#a84d12', 0.072, 0.12); k.knees('#4a2c1c'); k.pads('T'); k.straps('#4a2c1c');
            k.back('#343a45', [cyl(0.12, 0.14, 0.34, [0, 1.25, -0.25]), cyl(0.035, 0.045, 0.26, [0.05, 1.5, -0.27]), cyl(0.055, 0.055, 0.03, [0.05, 1.63, -0.27])]);
            k.back('#c98a3a', [tor(0.13, 0.012, [0, 1.37, -0.25], H), tor(0.14, 0.012, [0, 1.13, -0.25], H), tor(0.062, 0.012, [0, 1.24, -0.378])]);
            k.back('#ff7a1a', sph(0.055, [0, 1.24, -0.365], [1, 1, 0.35]), 2.4);
        } },
    { name: 'Marejada', skin: '#e0a57a', hair: '#222', eye: '#1ea7b8', top: '#1f8f8a', top2: '#e8a33d', pants: '#17605f', boots: '#5b4a3a', glove: '#5b4a3a', pat: 2, cut: [0.8, 0.8, 0.24], head: 0.7, face: 0,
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
    { name: 'Farolero', skin: '#d8b48a', hair: '#222', eye: '#fff', top: '#2f6b58', top2: '#d2a545', pants: '#434a5c', boots: '#1f1a18', glove: '#e9dfc8', pat: 2, cut: [0.66, 0.66, 0.36], head: 0.35, face: 0,
        make(k) {   // su cabeza es un farol de calle encendido
            k.head('#ffd977', [cyl(0.082, 0.062, 0.17, [0, 1.69, 0], null, 6)], 1.7);
            k.head('#20262e', [cyl(0.075, 0.06, 0.03, [0, 1.595, 0], null, 6), cone(0.125, 0.09, [0, 1.82, 0], null, [1, 1, 1], 6), cyl(0.118, 0.118, 0.018, [0, 1.777, 0], null, 6), sph(0.02, [0, 1.875, 0]), tor(0.034, 0.008, [0, 1.915, 0]), ...[0, 1, 2, 3, 4, 5].map(i => { const a = i * PI / 3; return cyl(0.007, 0.007, 0.18, [Math.sin(a) * 0.074, 1.69, Math.cos(a) * 0.074], [0.11 * Math.cos(a), 0, -0.11 * Math.sin(a)], 6); }), sph(0.013, [0.028, 1.7, 0.07], [1, 1.7, 0.6]), sph(0.013, [-0.028, 1.7, 0.07], [1, 1.7, 0.6])]);
            k.add('pelvis', '#2f6b58', skirt(0.52, 0.1, 0.35, PI * 2 - 0.35)); k.add('pelvis', '#d2a545', skirt(0.03, 0.004, 0.35, PI * 2 - 0.35, 1.012));
            k.back('#275a4a', lathe([[0.092, 0], [0.1, 0.05], [0.135, 0.105], [0.145, 0.1], [0.115, 0.03], [0.12, -0.03]], [0, 1.49, -0.015], [1, 1, 0.95])); k.back('T', [cone(0.045, 0.16, [0.02, 1.37, 0.125], [PI, 0, 0.12], [1, 1, 0.4]), sph(0.03, [0, 1.46, 0.115])]);
            k.pads('#d2a545', s => [dome(0.09, [s * (k.sh + 0.03), 1.47, -0.06], [1.1, 0.45, 1])]); k.cuffs('#d2a545', 0.066, 0.035); k.straps('#3a2a1c');
            k.back('#5a3d26', box(0.24, 0.2, 0.1, [0, 1.2, -0.19])); k.back('#f3ead2', [-0.07, 0, 0.07].map((x, i) => cyl(0.026, 0.026, 0.2 + i * 0.03, [x, 1.36 + i * 0.012, -0.19]))); k.back('#ffb733', [-0.07, 0, 0.07].map((x, i) => sph(0.018, [x, 1.485 + i * 0.027, -0.19], [0.8, 1.7, 0.8])), 2.2);
        } },
    { name: 'Zumbia', skin: '#8a5636', hair: '#2a1a14', eye: '#6b3f1d', top: '#f7c62f', top2: '#3a2a1e', pants: '#f3ead6', boots: '#8a5a30', glove: '#f3ead6', pat: 1, cut: [0.45, 0.62, 0.36],
        make(k) {   // apicultora: sombrero de paja, gafas y una colmena
            k.head('#2a1a14', [sph(0.106, [0, 1.74, -0.025], [0.98, 0.85, 1.05]), ...[-1, 1].flatMap(s => [0, 1, 2, 3].map(i => sph(0.031 - i * 0.003, [s * (0.092 + i * 0.006), 1.665 - i * 0.042, -0.01])))]);
            k.head('#e8c377', lathe([[0, 0.12], [0.06, 0.115], [0.098, 0.06], [0.104, 0], [0.17, -0.012], [0.225, -0.035], [0.222, -0.045], [0.1, -0.02]], [0, 1.775, -0.01])); k.head('T', tor(0.105, 0.014, [0, 1.79, -0.01], H));
            k.head('#f7c62f', [sph(0.024, [0.1, 1.83, 0.05], [1, 0.85, 1.3])]); k.head('#ffffff', [sph(0.018, [0.115, 1.853, 0.045], [1.4, 0.3, 0.9]), sph(0.018, [0.085, 1.853, 0.045], [1.4, 0.3, 0.9])]);
            k.add('pelvis', '#f7c62f', skirt(0.2, 0.09)); k.add('pelvis', '#3a2a1e', skirt(0.035, 0.012, 0, PI * 2, 0.915)); k.cuffs('#f7c62f', 0.07, 0.09); k.pouches('#8a5a30'); k.straps('#8a5a30');
            k.back('#e3a53a', [[0.085, 1.1], [0.125, 1.165], [0.14, 1.235], [0.13, 1.305], [0.1, 1.37], [0.058, 1.425]].map(([r, y]) => tor(r - 0.028, 0.045, [0, y, -0.25], H))); k.back('#4a2f18', sph(0.036, [0, 1.17, -0.385], [1, 1, 0.5]));
            k.back('#f7c62f', [[0.15, 1.42, -0.3], [-0.16, 1.3, -0.33]].map(p => sph(0.026, p, [1.4, 1, 1]))); k.back('#2a1a14', [[0.155, 1.42, -0.3], [-0.155, 1.3, -0.33]].map(p => tor(0.021, 0.008, p, [0, PI / 2, 0]))); k.back('#ffffff', [[0.15, 1.452, -0.3], [-0.16, 1.332, -0.33]].map(p => sph(0.022, p, [0.8, 0.3, 1.8])));
        } },
    { name: 'Estafeta', skin: '#f3c7a2', hair: '#8a5326', eye: '#3a8f4a', top: '#c8d3dd', top2: '#d6402f', pants: '#5b6470', boots: '#7b4a2b', glove: '#7b4a2b', pat: 4, cut: [0.62, 0.62, 0.4],
        make(k) {   // cartero volador: gorro de aviador, bufanda al viento y un avión de papel gigante
            k.head('#8a5a34', [dome(0.116, [0, 1.735, -0.008], [0.94, 0.95, 1.06], null, 0.56), sph(0.045, [0.092, 1.67, -0.005], [0.45, 1.4, 1]), sph(0.045, [-0.092, 1.67, -0.005], [0.45, 1.4, 1])]);
            k.head('#e8c06a', [-1, 1].map(s => tor(0.036, 0.011, [s * 0.041, 1.79, 0.1], [-0.55, 0, 0]))); k.head('#8fe3ff', [-1, 1].map(s => sph(0.034, [s * 0.041, 1.79, 0.1], [1, 1, 0.4], [-0.55, 0, 0])), 1.3); k.head('#4a2f1c', tor(0.11, 0.012, [0, 1.775, -0.01], H, [0.98, 1.06, 1]));
            k.back('T', [tor(0.095, 0.036, [0, 1.505, -0.01], H, [1, 0.95, 1]), at(new RoundedBoxGeometry(0.075, 0.34, 0.025, 3, 0.01), [0.1, 1.38, -0.21], [0.55, 0, 0.2]), at(new RoundedBoxGeometry(0.07, 0.27, 0.025, 3, 0.01), [0.03, 1.41, -0.2], [0.8, 0, -0.1])]);
            const plane = new THREE.BufferGeometry(), A = [0, 1.68, -0.24], B = [0, 1.02, -0.24], C = [0, 1.02, -0.36], L = [0.32, 1.0, -0.2], R = [-0.32, 1.0, -0.2], tri = [A, L, B, A, B, L, A, B, R, A, R, B, A, B, C, A, C, B].flat();
            plane.setAttribute('position', new THREE.Float32BufferAttribute(tri, 3)); plane.setAttribute('uv', new THREE.Float32BufferAttribute(new Array(36).fill(0), 2)); plane.computeVertexNormals(); k.back('#fdfcf6', plane);
            k.back('#d6402f', box(0.05, 0.05, 0.05, [0, 1.3, -0.24]));
            k.add('pelvis', '#9a6236', [box(0.075, 0.2, 0.23, [-0.215 * k.w, 0.87, 0.0], null, 0.03)]); k.add('pelvis', '#f3ead2', box(0.03, 0.11, 0.15, [-0.25 * k.w, 0.9, 0], null, 0.005)); k.add('pelvis', '#d6402f', sph(0.022, [-0.27 * k.w, 0.9, 0], [0.5, 1, 1]));
            k.cuffs('#5a351f', 0.068, 0.1); k.pads('#7b4a2b'); k.knees('#d6402f');
        } },
    { name: 'Maceta', skin: '#6fae4e', hair: '#222', eye: '#fff', top: '#f2e6c8', top2: '#3f6fa8', pants: '#3f6fa8', boots: '#3d6b3a', glove: '#d98a4a', pat: 3, cut: [0.42, 0.62, 0.34], head: 0.35, face: 0,
        make(k) {   // una maceta con piernas, planta en flor y regadera
            k.head('#c96a3f', [lathe([[0, 0], [0.085, 0], [0.122, 0.17], [0.145, 0.17], [0.15, 0.225], [0.125, 0.225], [0.115, 0.19]], [0, 1.575, 0.005])]); k.head('#4a2f20', cyl(0.12, 0.12, 0.01, [0, 1.77, 0.005]));
            k.head('#2a1712', [-1, 1].map(s => sph(0.017, [s * 0.042, 1.68, 0.108], [1, 1.6, 0.5]))); k.head('#ffffff', [-1, 1].map(s => sph(0.006, [s * 0.042 + 0.005, 1.69, 0.117]))); k.head('#2a1712', at(new THREE.TorusGeometry(0.022, 0.005, 6, 12, PI), [0, 1.65, 0.106], [PI + 0.2, 0, 0])); k.head('#ef8f73', [-1, 1].map(s => sph(0.014, [s * 0.069, 1.648, 0.085], [1, 0.7, 0.4])));
            k.head('#4fa83c', [0, 1, 2, 3, 4, 5, 6].map(i => leaf(0.17 + (i % 2) * 0.05, 0.08, [Math.sin(i * 0.9) * 0.05, 1.77, Math.cos(i * 0.9) * 0.05], [0.95, i * 0.9, 0]))); k.head('#7cc94f', [cyl(0.009, 0.012, 0.17, [0, 1.85, 0])]);
            k.head('T', [0, 1, 2, 3, 4, 5].map(i => sph(0.034, [Math.cos(i * PI / 3) * 0.042, 1.955 + Math.sin(i * PI / 3) * 0.042, 0.008], [1, 1, 0.45]))); k.head('#ffe27a', sph(0.026, [0, 1.955, 0.018]));
            k.pads('#4fa83c', s => [0, 1, 2].map(i => leaf(0.15, 0.085, [s * (k.sh - 0.02), 1.51, -0.06 + (i - 1) * 0.05], [(i - 1) * 0.7, 0, -s * 1.35]))); k.cuffs('#4fa83c', 0.062, 0.05); k.pouches('#9a6236'); k.straps('#9a6236');
            k.back('#8fb7c9', [cyl(0.11, 0.13, 0.22, [0, 1.22, -0.24]), cyl(0.018, 0.03, 0.26, [0.19, 1.3, -0.24], [0, 0, -0.75]), cone(0.05, 0.06, [0.285, 1.39, -0.24], [0, 0, 2.4]), tor(0.085, 0.014, [-0.11, 1.26, -0.24]), tor(0.115, 0.012, [0, 1.33, -0.24], H)]);
        } },
    { name: 'Nimbo', skin: '#b98ad6', hair: '#fff', eye: '#ffd24a', top: '#4a52b8', top2: '#ffd86b', pants: '#363c8c', boots: '#f3f0ff', glove: '#f3f0ff', pat: 0, cut: [0.62, 0.62, 0.38],
        make(k) {   // pelo de nube, capa de noche estrellada y una luna
            k.head('#fff4fb', [[0, 1.86, -0.01, 0.085], [0.075, 1.83, 0.03, 0.065], [-0.075, 1.83, 0.03, 0.065], [0.105, 1.765, -0.02, 0.06], [-0.105, 1.765, -0.02, 0.06], [0, 1.81, -0.09, 0.085], [0.08, 1.74, -0.09, 0.065], [-0.08, 1.74, -0.09, 0.065], [0.03, 1.83, 0.075, 0.045], [-0.04, 1.835, 0.07, 0.045], [0, 1.7, -0.11, 0.065]].map(([x, y, z, r]) => sph(r, [x, y, z])));
            k.head('#f3b8e0', [[0.07, 1.68, -0.1, 0.05], [-0.07, 1.68, -0.1, 0.05], [0, 1.63, -0.12, 0.052]].map(([x, y, z, r]) => sph(r, [x, y, z]))); k.head('#ffd86b', [-1, 1].flatMap(s => [box(0.012, 0.045, 0.012, [s * 0.09, 1.625, 0.01], [0, 0, 0.5], 0.003), box(0.012, 0.045, 0.012, [s * 0.09, 1.595, 0.01], [0, 0, 0.5], 0.003)]), 1.6);
            k.add('pelvis', '#4a52b8', skirt(0.26, 0.12)); k.add('pelvis', '#ffd86b', skirt(0.03, 0.012, 0, PI * 2, 0.77));
            k.back('T', [lathe([[0.1, 0.03], [0.165, 0.012], [0.225, -0.05], [0.245, -0.13], [0.232, -0.13]], [0, 1.5, -0.015], [k.w, 1, 0.84])]); k.back('#ffd86b', [sph(0.03, [0, 1.44, 0.18], [1, 1, 0.5])], 1.5);
            const moon = new THREE.TorusGeometry(0.15, 0.045, 10, 24, PI * 1.25); const P = moon.attributes.position; for (let i = 0; i < P.count; i++) { const a = Math.atan2(P.getY(i), P.getX(i)), t = ((a + PI * 2) % (PI * 2)) / (PI * 1.25), w = Math.max(0.05, Math.sin(Math.min(1, t) * PI)), cx = Math.cos(a) * 0.15, cy = Math.sin(a) * 0.15; P.setXYZ(i, cx + (P.getX(i) - cx) * w * 1.25, cy + (P.getY(i) - cy) * w * 1.25, P.getZ(i) * w); } moon.computeVertexNormals();
            k.back('#ffe9a3', at(moon, [0.02, 1.28, -0.22], [0, 0, 0.9]), 1.35); k.back('#ffffff', [[0.09, 1.36], [0.0, 1.26], [0.12, 1.2]].map(([x, y]) => at(new THREE.OctahedronGeometry(0.026), [x, y, -0.23])), 1.8); k.back('#262a66', box(0.1, 0.1, 0.06, [-0.06, 1.28, -0.165]));
            k.cuffs('#ffd86b', 0.062, 0.03); k.pads('#fff4fb', s => [sph(0.066, [s * (k.sh + 0.01), 1.5, -0.06]), sph(0.05, [s * (k.sh + 0.065), 1.485, -0.03]), sph(0.05, [s * (k.sh + 0.06), 1.48, -0.1])]);
        } },
    { name: 'Tictac', skin: '#f0c9a8', hair: '#5a4030', eye: '#4a6fa5', top: '#a32e48', top2: '#d8a840', pants: '#544a5e', boots: '#211a1c', glove: '#f4efe4', pat: 2, cut: [0.68, 0.68, 0.22],
        make(k) {   // relojero de cuerda: chistera, monóculo, bigote y una llave que le sale de la espalda
            k.head('#5a4030', [sph(0.105, [0, 1.735, -0.028], [0.97, 0.85, 1.02]), sph(0.026, [0.03, 1.623, 0.112], [1.7, 0.6, 0.6], [0, 0, -0.25]), sph(0.026, [-0.03, 1.623, 0.112], [1.7, 0.6, 0.6], [0, 0, 0.25]), sph(0.013, [0.077, 1.638, 0.098]), sph(0.013, [-0.077, 1.638, 0.098])]);
            k.head('#2c2430', [lathe([[0, 0.2], [0.112, 0.205], [0.12, 0.19], [0.096, 0.02], [0.165, 0.012], [0.17, -0.004], [0.09, -0.01]], [0, 1.795, -0.01])]); k.head('T', cyl(0.102, 0.1, 0.035, [0, 1.835, -0.01]));
            k.head('#e3b54a', [tor(0.032, 0.006, [0.037, 1.664, 0.112]), cyl(0.003, 0.003, 0.12, [0.074, 1.61, 0.09], [0, 0, 0.12], 6), ...gear(0.042, 0.016, [0.055, 1.87, 0.088], [0, 0.5, 0])]);
            k.add('pelvis', '#a32e48', skirt(0.46, 0.07, 0.95, PI * 2 - 0.95)); k.add('spine_02', '#e3b54a', [tor(0.06, 0.012, [0, 1.245, 0.137])]); k.add('spine_02', '#fff8e6', cyl(0.056, 0.056, 0.02, [0, 1.245, 0.135], H)); k.add('spine_02', '#2c2430', [box(0.008, 0.042, 0.006, [0, 1.262, 0.149], null, 0.002), box(0.032, 0.008, 0.006, [0.013, 1.245, 0.149], null, 0.002)]);
            k.back('#f4efe4', [cone(0.05, 0.12, [0, 1.43, 0.1], [PI, 0, 0], [1, 1, 0.45]), sph(0.034, [0.03, 1.49, 0.085], [1.2, 0.7, 0.5]), sph(0.034, [-0.03, 1.49, 0.085], [1.2, 0.7, 0.5])]);
            k.back('#e3b54a', [cyl(0.026, 0.026, 0.2, [0, 1.28, -0.22], H), tor(0.075, 0.022, [0.09, 1.28, -0.34], null), tor(0.075, 0.022, [-0.09, 1.28, -0.34], null), box(0.07, 0.05, 0.035, [0, 1.28, -0.335]), ...gear(0.095, 0.03, [0, 1.28, -0.165], null)]);
            k.pads('#e3b54a', s => [dome(0.088, [s * (k.sh + 0.03), 1.475, -0.06], [1.1, 0.4, 1]), ...[-2, -1, 0, 1, 2].map(i => cyl(0.009, 0.012, 0.055, [s * (k.sh + 0.105), 1.465, -0.06 + i * 0.03], null, 6))]); k.cuffs('#f4efe4', 0.064, 0.05);
        } },
    { name: 'Voltio', skin: '#5f3a26', hair: '#19d3c5', eye: '#19d3c5', top: '#4b3aa0', top2: '#ff4f9a', pants: '#3a3658', boots: '#f4f4fa', glove: '#1c1a2b', pat: 2, cut: [0.6, 0.6, 0.2],
        make(k) {   // pincha ambulante: pelo eléctrico, cascos, visor de neón y un altavoz a la espalda
            k.head('#19d3c5', [[0, 1.86, 0.06, -0.7, 0.05], [0, 1.885, 0, -0.15, 0.055], [0, 1.865, -0.065, 0.5, 0.052], [0.05, 1.85, 0.03, -0.4, 0.043, -0.5], [-0.05, 1.85, 0.03, -0.4, 0.043, 0.5], [0.055, 1.845, -0.045, 0.3, 0.043, -0.6], [-0.055, 1.845, -0.045, 0.3, 0.043, 0.6], [0, 1.79, -0.11, 1.3, 0.05]].map(([x, y, z, rx, r, rz = 0]) => cone(r, 0.17, [x, y, z], [-rx, 0, rz], [1, 1, 1], 7)).concat(sph(0.1, [0, 1.75, -0.02], [0.93, 0.85, 1.05])));
            k.head('#f4f4fa', [at(new THREE.TorusGeometry(0.112, 0.014, 8, 20, PI), [0, 1.72, -0.01]), ...[-1, 1].map(s => cyl(0.048, 0.048, 0.04, [s * 0.107, 1.68, -0.005], X))]); k.head('T', [-1, 1].map(s => cyl(0.034, 0.034, 0.012, [s * 0.131, 1.68, -0.005], X)), 1.3);
            k.head('#ff4f9a', at(new THREE.CylinderGeometry(0.108, 0.106, 0.042, 20, 1, false, -1.0, 2.0).scale(0.98, 1, 1.24), [0, 1.668, 0.004]), 1.9);
            k.back('#5b47b8', [tor(0.112, 0.042, [0, 1.5, -0.02], H, [1, 0.95, 1])]); k.pads('#5b47b8', s => [sph(0.096, [s * (k.sh + 0.035), 1.445, -0.065], [1.1, 0.85, 1]), tor(0.07, 0.024, [s * (k.sh + 0.12), 1.44, -0.065], [0, PI / 2, 0])]); k.cuffs('#ff4f9a', 0.064, 0.03); k.knees('#f4f4fa'); k.straps('#1c1a2b');
            k.back('#26233a', box(0.34, 0.4, 0.15, [0, 1.26, -0.23], null, 0.035)); k.back('#8a8fa8', [tor(0.09, 0.012, [0, 1.19, -0.307]), tor(0.05, 0.01, [0, 1.375, -0.307]), tor(0.09, 0.014, [0, 1.48, -0.22], null, [1, 0.6, 1])]); k.back('#111118', [sph(0.082, [0, 1.19, -0.3], [1, 1, 0.25]), sph(0.044, [0, 1.375, -0.3], [1, 1, 0.3])]); k.back('#19d3c5', [sph(0.03, [0, 1.19, -0.318], [1, 1, 0.4]), box(0.015, 0.34, 0.015, [0.145, 1.26, -0.303], null, 0.005), box(0.015, 0.34, 0.015, [-0.145, 1.26, -0.303], null, 0.005)], 1.9);
        } },
    { name: 'Musgo', skin: '#e0a57a', hair: '#7a4a28', eye: '#5a8f3a', top: '#5d7f3a', top2: '#c9a35f', pants: '#6b4f35', boots: '#3f2c1d', glove: '#3f2c1d', pat: 4, cut: [0.45, 0.6, 0.4],
        make(k) {   // guardabosques: capucha de hojas, astas de madera y un tronco con setas
            k.head('#7a4a28', [sph(0.075, [0.045, 1.765, 0.055], [1, 0.55, 0.8]), sph(0.075, [-0.045, 1.765, 0.055], [1, 0.55, 0.8])]);
            k.head('#4d7a34', at(new THREE.SphereGeometry(0.135, 22, 16, PI * 0.5 + 0.85, PI * 2 - 1.7, 0, PI * 0.8).scale(0.95, 1.05, 1.08), [0, 1.71, -0.01])); k.head('#4d7a34', dome(0.133, [0, 1.725, -0.004], [0.95, 1, 1.05], null, 0.33));
            k.head('#78b347', [...Array(11)].map((_, i) => { const a = 0.55 + i * 0.52; return leaf(0.11, 0.07, [Math.sin(a) * 0.118, 1.735 + (i % 2) * 0.03, Math.cos(a) * 0.125], [2.75, a, 0]); }));
            k.head('#8a6238', [-1, 1].flatMap(s => [cyl(0.011, 0.02, 0.17, [s * 0.105, 1.89, -0.01], [0, 0, -s * 0.6]), cyl(0.008, 0.012, 0.12, [s * 0.165, 1.99, -0.01], [0, 0, s * 0.15]), cyl(0.007, 0.011, 0.1, [s * 0.165, 1.935, 0.02], [0.5, 0, -s * 1.1])]));
            k.add('pelvis', '#4d7a34', skirt(0.2, 0.08)); k.add('pelvis', '#78b347', [...Array(9)].map((_, i) => { const a = i * PI * 2 / 9; return leaf(0.2, 0.12, [Math.sin(a) * 0.17, 0.98, Math.cos(a) * 0.15], [2.85, a, 0]); })); k.pads('#78b347', s => [0, 1, 2, 3].map(i => leaf(0.17, 0.1, [s * (k.sh - 0.02 + (i > 2 ? 0.05 : 0)), 1.515, -0.06 + (i % 3 - 1) * 0.055], [(i % 3 - 1) * 0.6, 0, -s * 1.5])));
            k.back('#e6d3b0', [...Array(10)].map((_, i) => { const a = i * PI / 5; return sph(0.045, [Math.sin(a) * 0.115, 1.5, Math.cos(a) * 0.1 - 0.015]); })); k.cuffs('#e6d3b0', 0.066, 0.06); k.straps('#3f2c1d');
            k.back('#7a5433', [cyl(0.095, 0.095, 0.44, [0, 1.24, -0.23], [0, 0, PI / 2 - 0.35])]); k.back('#e3bd85', [-1, 1].map(s => cyl(0.082, 0.082, 0.012, [s * 0.206, 1.24 + s * 0.075, -0.23], [0, 0, PI / 2 - 0.35]))); k.back('#f4ead8', [[-0.06, 1.35, -0.25, 0.03], [0.03, 1.38, -0.27, 0.04]].map(([x, y, z, r]) => cyl(r * 0.4, r * 0.5, 0.08, [x, y, z]))); k.back('T', [[-0.06, 1.385, -0.25, 0.045], [0.03, 1.415, -0.27, 0.06]].map(([x, y, z, r]) => dome(r, [x, y, z], [1, 0.8, 1])));
        } },
];
export const CAST_NAMES = CAST.map(c => c.name);

export function gear(r, d, p, rot) {
    const out = [new THREE.CylinderGeometry(r, r, d, 18).rotateX(PI / 2)];
    for (let i = 0; i < 8; i++) out.push(new RoundedBoxGeometry(r * 0.36, r * 0.42, d, 1, 0.003).translate(0, r * 1.08, 0).rotateZ(i * PI / 4));
    return out.map(g => at(g, p, rot));
}

// ---------- Ropa: tubos continuos sobre el tronco, los brazos y las piernas ----------
// Tapan las juntas del maniquí y se doblan con dos huesos por anillo. Se pintan con el mismo shader del cuerpo.
const shells = new Map();
function shell(kit, body) {
    if (shells.has(body)) return shells.get(body);
    const pos = [], si = [], sw = [], index = [], N = 20;
    // rings: { c: centro, a: radio (x, o y en los brazos), b: radio en z, w: [[hueso, peso], …] }
    const tube = (rings, arm) => {
        const o = pos.length / 3;
        for (const q of rings) for (let k = 0; k < N; k++) {
            const t = k / N * PI * 2, u = Math.cos(t) * q.a, v = Math.sin(t) * q.b;
            pos.push(q.c[0] + (arm ? 0 : u), q.c[1] + (arm ? u : 0), q.c[2] + v);
            for (let j = 0; j < 4; j++) { const w = q.w[j]; si.push(w ? kit.idx[w[0]] : 0); sw.push(w ? w[1] : 0); }
        }
        for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < N; k++) {
            const a = o + i * N + k, b = o + i * N + (k + 1) % N, c = a + N, d = b + N;
            index.push(a, c, b, b, c, d);
        }
    };
    const mixW = (A, B, k) => [[A, 1 - k], [B, k]], ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const lerp = (T, x) => { let i = 0; while (i < T.length - 2 && x > T[i + 1][0]) i++; const k = Math.min(1, Math.max(0, (x - T[i][0]) / (T[i + 1][0] - T[i][0]))); return T[i].map((v, j) => v + (T[i + 1][j] - v) * k); };
    // Tronco: [y, radio x, radio z, centro z]
    const T = body === 'f' ? [[0.93, 0.146, 0.118, -0.008], [1.02, 0.14, 0.108, 0.012], [1.12, 0.122, 0.1, 0.02], [1.2, 0.124, 0.108, 0.028], [1.3, 0.138, 0.134, 0.02], [1.38, 0.142, 0.13, 0.008], [1.44, 0.13, 0.108, -0.02], [1.49, 0.09, 0.075, -0.03]]
        : [[0.93, 0.148, 0.12, -0.004], [1.02, 0.14, 0.114, 0.012], [1.12, 0.138, 0.112, 0.016], [1.2, 0.158, 0.124, 0.008], [1.3, 0.18, 0.146, -0.012], [1.38, 0.182, 0.15, -0.016], [1.44, 0.165, 0.128, -0.03], [1.5, 0.098, 0.084, -0.038]];
    const tr = [];
    for (let i = 0; i <= 18; i++) {
        const y = 0.93 + (T[T.length - 1][0] - 0.93) * i / 18, [, a, b, z] = lerp(T, y);
        tr.push({ c: [0, y, z], a, b, w: y < 1.12 ? mixW('pelvis', 'spine_01', ss(0.98, 1.1, y)) : y < 1.25 ? mixW('spine_01', 'spine_02', ss(1.12, 1.23, y)) : mixW('spine_02', 'spine_03', ss(1.25, 1.36, y)) });
    }
    tube(tr);
    const L = [[0.05, 0.05, 0.062, -0.036], [0.12, 0.05, 0.06, -0.036], [0.3, 0.064, 0.078, -0.03], [0.4, 0.068, 0.084, -0.026], [0.53, 0.066, 0.074, -0.004], [0.7, 0.078, 0.09, 0.006], [0.86, 0.084, 0.102, 0.004], [0.96, 0.074, 0.098, 0.0]];
    const k = body === 'f' ? 0.92 : 1, B = [[0, 0.062, 0.06], [0.12, 0.07, 0.072], [0.5, 0.062, 0.066], [0.62, 0.066, 0.068], [1, 0.044, 0.048]];
    for (const s of [1, -1]) {
        const n = s > 0 ? '_l' : '_r', leg = [], arm = [];
        for (let i = 0; i <= 22; i++) { const y = 0.96 - 0.9 * i / 22, [, a, b, z] = lerp(L, y); leg.push({ c: [s * 0.0895, y, z], a: a * 1.03, b: b * 1.03, w: y > 0.42 ? (y > 0.86 ? [['thigh' + n, 1 - 0.35 * ss(0.86, 0.96, y)], ['pelvis', 0.35 * ss(0.86, 0.96, y)]] : mixW('calf' + n, 'thigh' + n, ss(0.46, 0.6, y))) : mixW('foot' + n, 'calf' + n, ss(0.06, 0.15, y)) }); }
        const x0 = kit.sh - 0.035, x1 = kit.wr - 0.012;
        for (let i = 0; i <= 18; i++) { const t = i / 18, x = x0 + (x1 - x0) * t, [, a, b] = lerp(B, t); arm.push({ c: [s * x, 1.446 - 0.01 * t, -0.066], a: a * k, b: b * k, w: x < kit.sh + 0.04 ? mixW('clavicle' + n, 'upperarm' + n, 0.4 + 0.6 * ss(x0, kit.sh + 0.04, x)) : x < kit.el + 0.09 ? mixW('upperarm' + n, 'lowerarm' + n, ss(kit.el - 0.06, kit.el + 0.06, x)) : [['lowerarm' + n, 1]] }); }
        tube(leg); tube(arm, true);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(index);
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    g.computeVertexNormals();
    // (todas las normales hacia fuera: el sentido de los anillos cambia entre brazos y piernas)
    shells.set(body, g); return g;
}

const partsMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide });
const cache = new Map();   // personaje + cuerpo + equipo -> geometría de las piezas

// Viste a un maniquí con el personaje i del reparto (SkinStore.CAST_LIST va en el mismo orden)
export function dress(root, tint, i = 0, body = 'm') {
    const d = CAST[i], team = new THREE.Color(tint || '#3b82f6'), C = (c) => new THREE.Color(c);
    const meshes = [];
    root.traverse(o => { if (o.isSkinnedMesh) meshes.push(o); });
    if (!meshes.length) return;
    const ref = meshes[0], key = [i, body, team.getHexString()].join();
    let geo = cache.get(key);
    const kit = new Kit(ref.skeleton, body, team);
    if (!geo) {
        d.make(kit);
        geo = mergeGeometries(kit.list);
        if (cache.size > 120) { const k0 = cache.keys().next().value; cache.delete(k0); }
        cache.set(key, geo);
    }
    const arm = kit.wr / 0.739, u = {   // (cortes de manga y guante, proporcionales al brazo)
        oTop: C(d.top), oTop2: C(d.top2), oTeam: team, oSkin: C(d.skin), oHair: C(d.hair), oPants: C(d.pants), oBoots: C(d.boots), oGlove: C(d.glove), oEye: C(d.eye),
        oCut: new THREE.Vector4(d.cut[0] * arm, d.cut[1] * arm, d.cut[2], 0), oArm: new THREE.Vector4(kit.sh + 0.01, kit.el, kit.wr, 0), oPat: d.pat, oFace: d.face ?? 1, oHead: d.head ?? HEAD_SCALE,
    };
    for (const o of meshes) { o.material = o.material.clone(); o.material.color.set('#ffffff'); paint(o.material, u); }
    const cloth = meshes[0].material.clone(); paint(cloth, u); cloth.side = THREE.DoubleSide;
    for (const [g, mat] of [[geo, partsMat], [shell(kit, body), cloth]]) {
        const m = new THREE.SkinnedMesh(g, mat);
        m.bind(ref.skeleton, ref.bindMatrix); m.castShadow = true; m.frustumCulled = false;
        m.position.copy(ref.position); m.quaternion.copy(ref.quaternion); m.scale.copy(ref.scale);
        ref.parent.add(m);
    }
}
