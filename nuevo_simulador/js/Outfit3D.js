// Reparto propio del juego: diez personajes originales sobre los dos maniquíes (cuerpo m / f).
//  - El cuerpo se pinta por zonas en el shader, según la posición del vértice en la pose de reposo
//    (brazos en cruz, mirando a +Z, medidas en m), y la ropa gana volumen empujando los vértices.
//  - Lo demás (cascos, pelo, faldones, hombreras, mochilas) es UNA malla con el mismo esqueleto.
// El color del equipo ('T' en las piezas) va siempre en los brazaletes y en algún detalle del traje.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { recolor } from './castStyles.js';

const PI = Math.PI, HEAD_C = 1.56;   // centro desde el que crece la cabeza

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

// ---------- Cuerpo: pintura por zonas y volumen ----------
// cover 1: el maniquí, del que solo se ven cabeza, manos y pies (lo demás lo tapa la ropa, shell()); 0: la ropa
function paint(mat, u, cover) {
    mat.onBeforeCompile = (sh) => {
        for (const [k, v] of Object.entries(u)) sh.uniforms[k] = { value: v };
        sh.uniforms.oCover = { value: cover };
        sh.vertexShader = sh.vertexShader
            .replace('#include <common>', '#include <common>\nvarying vec3 vRest; uniform vec4 oCut, oArm; uniform float oHead, oCover;')
            .replace('#include <begin_vertex>', `#include <begin_vertex>
            {
                vRest = position; float ax = abs(position.x), y = position.y;
                float arm = step(oArm.x, ax) * step(1.3, y), slv = 1.0 - smoothstep(oCut.x - 0.02, oCut.x, ax);
                float puff = arm * slv * 0.012 + (1.0 - arm) * (smoothstep(0.99, 1.04, y) * (1.0 - smoothstep(1.46, 1.5, y)) * 0.012
                    + (1.0 - smoothstep(oCut.z - 0.012, oCut.z, y)) * mix(0.013, 0.009, oCover)
                    // (el pantalón hace bolsa encima de la bota)
                    + (1.0 - oCover) * step(oCut.z, y) * (1.0 - smoothstep(oCut.z + 0.02, oCut.z + 0.12, y)) * 0.009);
                transformed += normal * puff;
                float hd = smoothstep(1.535, 1.6, y) * step(ax, 0.13);
                transformed = mix(transformed, vec3(0.0, ${HEAD_C}, 0.0) + (transformed - vec3(0.0, ${HEAD_C}, 0.0)) * oHead, hd);
            }`);
        sh.fragmentShader = sh.fragmentShader
            .replace('#include <common>', `#include <common>
varying vec3 vRest; uniform vec3 oTop, oTop2, oTeam, oSkin, oHair, oPants, oBoots, oGlove, oEye; uniform vec4 oCut, oArm; uniform float oPat, oFace, oCover;
${GLSL_DETAIL}
float fw_;
float A(float d) { return clamp(d / fw_ + 0.5, 0.0, 1.0); }                                            // dentro (d > 0), con el borde suavizado
float Ln(float d, float w) { return clamp((w - abs(d)) / fw_ + 0.5, 0.0, 1.0) * min(1.0, 2.0 * w / fw_); }   // raya de ancho 2w
float St(float d, float along) { return Ln(d, 0.0016) * smoothstep(0.35, 0.5, abs(fract(along * 70.0) - 0.5) * 2.0); }   // pespunte`)
            .replace('#include <color_fragment>', `#include <color_fragment>
            float zH = 0.0, zR = 0.85, zSkin = 0.0;
            {
                vec3 p = vRest; float ax = abs(p.x), front = step(0.0, p.z);
                fw_ = max(1e-5, length(fwidth(p)) * 0.6);
                float isArm = step(oArm.x, ax) * step(1.3, p.y), isHead = (1.0 - isArm) * step(1.5, p.y) * step(ax, 0.095 + 0.4 * max(0.0, p.y - 1.55));
                if (oCover > 0.5 && isHead < 0.5 && !(isArm > 0.5 && ax > oArm.z - 0.035) && p.y > 0.15 && !(p.y > 1.47 && ax < 0.1)) discard;
                vec3 c;
                if (isArm > 0.5) {
                    float skin = A(ax - oCut.x) * (1.0 - A(ax - oCut.y)), glove = A(ax - oCut.y);
                    vec3 sl = oTop;
                    if (oPat == 1.0) sl = mix(oTop, oTop2, A((abs(fract(ax * 11.0) - 0.5) - 0.25) / 11.0));
                    c = mix(mix(sl, oSkin, A(ax - oCut.x)), oGlove, glove);
                    c = mix(c, oTop2, max(Ln(ax - oCut.x + 0.006, 0.009), Ln(ax - oCut.y - 0.006, 0.009)));
                    float mid = mix(oArm.x, oArm.y, 0.55);
                    c = mix(c, oTeam, Ln(ax - mid, 0.03)); c *= 1.0 - 0.35 * Ln(abs(ax - mid) - 0.03, 0.0022);
                    c = mix(c, vec3(1.0), 0.55 * St(abs(ax - mid) - 0.024, atan(p.y - 1.44, p.z + 0.066) * 0.06));
                    zSkin = skin * (1.0 - Ln(ax - mid, 0.03)); zR = mix(0.86, 0.6, glove);
                    // Arrugas en el codo y al llegar al puño
                    float e = exp(-pow((ax - oArm.y) / 0.05, 2.0)), w = exp(-pow((ax - oArm.z + 0.09) / 0.04, 2.0)) * 0.6;
                    zH = (e + w) * sin(ax * 150.0 + sin((p.y - p.z) * 38.0) * 1.7) * 0.0016 + vn(vec2(ax * 26.0, (p.y + p.z) * 20.0)) * 0.0035;
                } else if (isHead > 0.5) {
                    c = oSkin; zSkin = 1.0;
                    if (oFace > 0.5) {
                        vec2 e = vec2(ax - 0.037, p.y - 1.664);
                        float ff = smoothstep(0.02, 0.035, p.z);
                        // Volumen: cuenca de los ojos, sombra de la nariz y del labio, mofletes y pómulos
                        c *= 1.0 - 0.16 * ff * exp(-dot(e / vec2(0.034, 0.03), e / vec2(0.034, 0.03)));
                        c = mix(c, oSkin * vec3(0.72, 0.52, 0.48), 0.5 * ff * exp(-pow(ax / 0.013, 2.0) - pow((p.y - 1.622) / 0.005, 2.0)));
                        c = mix(c, oSkin * vec3(1.12, 0.66, 0.6), 0.5 * ff * (1.0 - smoothstep(0.0, 0.026, length(vec2(ax - 0.056, p.y - 1.634)))));
                        // Boca: comisuras hacia arriba, labio de abajo más claro
                        float my = p.y - 1.6005 - ax * ax * 9.0, mw = A(0.026 - ax) * ff;
                        c = mix(c, oSkin * vec3(0.86, 0.5, 0.48), 0.55 * mw * Ln(my + 0.0045, 0.0035 * (1.0 - ax / 0.03)));
                        c = mix(c, oSkin * vec3(0.36, 0.16, 0.17), mw * Ln(my, 0.0022));
                        // Cejas
                        float by = p.y - 1.7 + abs(ax - 0.036) * 0.2, bw = 0.0062 * (1.0 - smoothstep(0.03, 0.064, ax) * 0.6);
                        c = mix(c, oHair * (0.42 + 0.25 * vn(vec2(ax * 900.0, p.y * 300.0))), ff * A(ax - 0.014) * A(0.063 - ax) * Ln(by, bw));
                        // Ojos: blanco con sombra del párpado, iris con aro y rayos, pupila y dos brillos
                        float w = length(e / vec2(0.0238, 0.0205)); vec2 q = e + vec2(0.002, 0.0);
                        float r = length(q / vec2(0.0135, 0.0172)), k = 0.02;
                        vec3 ey = mix(vec3(0.97), vec3(0.66, 0.68, 0.76), smoothstep(0.004, 0.02, e.y));
                        vec3 ir = oEye * (0.62 + 0.75 * smoothstep(0.012, -0.014, e.y)) * (0.86 + 0.28 * vn(vec2(atan(q.y, q.x) * 7.0, r * 2.0)));
                        ir = mix(ir, oEye * 0.22, smoothstep(0.76, 0.96, r));
                        ey = mix(ey, ir, A((1.0 - r) * 0.015)); ey = mix(ey, vec3(0.015), A((0.46 - r) * 0.015));
                        float sx = p.x - sign(p.x) * 0.037;
                        ey = mix(ey, vec3(1.35), max(A(0.0042 - length(vec2(sx - 0.0052, e.y - 0.0072))), 0.75 * A(0.0021 - length(vec2(sx + 0.005, e.y + 0.0065)))));
                        float lid = A((1.0 - w) * k), rim = A((1.0 - w / 1.19) * k) * smoothstep(-0.002, 0.007, e.y + max(0.0, ax - 0.052) * 0.8);
                        c = mix(c, oSkin * vec3(0.62, 0.42, 0.4), 0.45 * ff * Ln((w - 1.42) * k, 0.0013) * step(0.004, e.y));
                        c = mix(c, vec3(0.05, 0.03, 0.04), ff * rim); c = mix(c, ey, ff * lid);
                        zSkin = mix(1.0, 0.0, ff * lid); zR = mix(0.85, 0.18, ff * lid);
                        float hl = p.y - (1.745 - 0.1 * smoothstep(0.03, -0.03, p.z) - 0.02 * smoothstep(0.03, 0.08, ax));
                        c = mix(c, oSkin * 0.75, 0.6 * smoothstep(-0.014, 0.0, hl)); c = mix(c, oHair, A(hl)); zSkin *= 1.0 - A(hl);
                    }
                    c *= 1.0 - 0.3 * smoothstep(1.56, 1.52, p.y);      // (sombra de la barbilla)
                } else {
                    float boot = A(oCut.z - p.y), top = A(p.y - 0.985);
                    // Pantalón: costura lateral con pespunte, bolsillos y rodilleras cosidas
                    vec3 pn = oPants * (0.93 + 0.12 * vn(p.xy * 60.0));
                    float lx = ax - 0.0895, side = Ln(p.z + 0.012, 0.0022) * step(0.02, lx) * step(p.y, 0.9);
                    pn *= 1.0 - 0.4 * side; pn = mix(pn, oPants * 1.5 + 0.06, 0.5 * St(p.z + 0.02, p.y) * step(0.02, lx) * step(p.y, 0.9));
                    float pk = p.y - 0.915 + (ax - 0.09) * 0.9;
                    pn *= 1.0 - 0.45 * front * step(0.05, ax) * Ln(pk, 0.0022); pn = mix(pn, oPants * 1.5 + 0.06, 0.5 * front * step(0.05, ax) * St(pk + 0.007, ax));
                    float kn = max(abs(lx) / 0.05, abs(p.y - 0.53) / 0.068), kf = smoothstep(0.015, 0.03, p.z);
                    pn = mix(pn, oPants * 0.74, kf * A((1.0 - kn) * 0.05)); pn = mix(pn, oPants * 1.5 + 0.06, 0.55 * kf * St((0.9 - kn) * 0.05, p.x + p.y));
                    // Bota: suela, puntera, cordones y remate
                    vec3 bt = oBoots * (0.86 + 0.22 * vn(p.xy * 45.0 + p.z * 30.0));
                    float lace = step(0.05, p.y) * A(0.026 - abs(lx)) * smoothstep(-0.005, 0.02, p.z) * step(p.z, 0.12) * step(p.y, oCut.z - 0.04);
                    bt = mix(bt, oBoots * 0.55, lace * 0.8); bt = mix(bt, oTop2 * 1.05, lace * Ln((abs(fract((p.y - p.z * 0.6) * 34.0 + abs(lx) * 9.0) - 0.5)) / 34.0, 0.0028));
                    bt *= 1.0 - 0.35 * Ln(p.z - 0.105 + lx * lx * 8.0, 0.002) * step(p.y, 0.1);
                    bt = mix(bt, oTop2 * 0.8, A(0.022 - p.y)); bt *= 1.0 - 0.4 * Ln(p.y - 0.023, 0.002);
                    c = mix(pn, bt, boot);
                    // Prenda de arriba
                    vec3 t = oTop;
                    if (oPat == 1.0) t = mix(oTop, oTop2, A((abs(fract(p.y * 11.0) - 0.5) - 0.25) / 11.0));
                    else if (oPat == 2.0) {          // cremallera con dientes, tapeta y costados
                        t = mix(oTop, oTop2, A(ax - 0.105)); t *= 1.0 - 0.3 * Ln(ax - 0.105, 0.0022); t = mix(t, vec3(1.0), 0.35 * St(ax - 0.099, p.y));
                        t = mix(t, oTop * 0.72, front * A(0.02 - ax)); t = mix(t, vec3(0.82, 0.83, 0.86) * (0.6 + 0.4 * step(0.5, fract(p.y * 110.0 + step(0.0, p.x) * 0.5))), front * A(0.0065 - ax));
                    } else if (oPat == 3.0) {        // peto con tirantes, bolsillo y botones
                        float bib = front * A(0.105 - ax) * A(1.4 - p.y), str = Ln(ax - 0.085, 0.018);
                        t = mix(oTop, oTop2, max(bib, str)); t = mix(t, oTop2 * 1.6 + 0.08, 0.6 * front * max(St(ax - 0.098, p.y), St(p.y - 1.393, p.x) * A(0.1 - ax)) * step(p.y, 1.396));
                        float bx = max(ax / 0.058, abs(p.y - 1.29) / 0.05); t *= 1.0 - 0.35 * front * Ln((1.0 - bx) * 0.05, 0.002); t = mix(t, oTop2 * 1.6 + 0.08, 0.5 * front * St((0.88 - bx) * 0.05, p.x + p.y));
                        t = mix(t, vec3(0.93, 0.76, 0.42), front * A(0.0095 - length(vec2(ax - 0.085, p.y - 1.378))));
                    } else if (oPat == 4.0) {        // bandolera con pespuntes
                        float d = (p.x + (p.y - 1.24) * 0.75) * 0.8; t = mix(oTop, oTop2, Ln(d, 0.029)); t *= 1.0 - 0.3 * Ln(abs(d) - 0.029, 0.002); t = mix(t, vec3(1.0), 0.45 * St(abs(d) - 0.023, p.y));
                    }
                    t *= 1.0 - 0.28 * Ln(p.y - 1.055, 0.0018);       // (dobladillo)
                    t = mix(t, oTop2, A(0.108 - length(vec2(ax, (p.y - 1.53) * 1.3))));
                    c = mix(c, t, top);
                    zR = mix(0.88, 0.5, boot);
                    // Arrugas: cintura, ingles, rodillas y encima de la bota
                    float ws = exp(-pow((p.y - 1.07) / 0.05, 2.0)) * top, kw = exp(-pow((p.y - 0.53) / 0.06, 2.0)) * (1.0 - kf * 0.75), bw2 = exp(-pow((p.y - oCut.z - 0.045) / 0.045, 2.0)) * (1.0 - boot), hw = exp(-pow((p.y - 0.87) / 0.04, 2.0)) * front;
                    zH = (ws * 1.1 + kw + bw2 * 1.3 + hw * 0.8) * sin(p.y * 135.0 + sin(p.x * 30.0 + p.z * 24.0) * 1.8) * 0.0017
                        + vn(vec2((p.x + p.z) * 15.0, p.y * 11.0)) * 0.008 * (1.0 - boot) + boot * vn(p.xy * 60.0 + p.z * 50.0) * 0.0014;
                    c *= 0.8 + 0.2 * smoothstep(0.0, 0.05, abs(p.y - 0.985)) * (1.0 - 0.0 * boot);
                    c *= 1.0 - 0.3 * smoothstep(0.05, 0.0, ax) * smoothstep(0.6, 0.86, p.y) * step(p.y, 0.95);   // (entre las piernas)
                }
                // Trama de la tela
                float wv = 1.0 - smoothstep(0.0007, 0.002, fw_);
                if (wv > 0.0) zH += wv * (1.0 - zSkin) * 0.00022 * sin((p.x + p.z) * 1500.0) * sin(p.y * 1500.0) * step(0.7, zR);
                zH *= 1.0 - zSkin; zR = mix(zR, 0.62, zSkin);
                diffuseColor.rgb = c * (0.88 + 0.12 * smoothstep(0.0, 1.4, p.y));
            }`)
            .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = zR;')
            .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = bmp(-vViewPosition, normal, zH, 1.5);')
            .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
            {
                float rim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0);
                totalEmissiveRadiance += diffuseColor.rgb * mix(vec3(0.16), vec3(0.34, 0.16, 0.12), zSkin) * rim;   // (borde claro; en la piel, cálido)
            }`);
    };
    mat.customProgramCacheKey = () => 'stf-reparto-2';
    mat.roughness = 0.85; mat.metalness = 0;
}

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
export const lathe = (pts, p, s = [1, 1, 1], n = 34) => at(new THREE.LatheGeometry(pts.map(q => new THREE.Vector2(...q)), seg(n)).scale(...s), p);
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
// Contorno de la pierna y del tronco (los usan la ropa y lo que la rodea: cinturón, remate de la bota…)
// Pierna: [y, radio x, radio z, centro z]
const LEG = [[0.05, 0.05, 0.062, -0.036], [0.12, 0.05, 0.06, -0.036], [0.3, 0.064, 0.078, -0.03], [0.4, 0.068, 0.084, -0.026], [0.53, 0.066, 0.074, -0.004], [0.7, 0.078, 0.09, 0.006], [0.86, 0.084, 0.102, 0.004], [0.96, 0.074, 0.098, 0.0]];
const lerpT = (T, x) => { let i = 0; while (i < T.length - 2 && x > T[i + 1][0]) i++; const k = Math.min(1, Math.max(0, (x - T[i][0]) / (T[i + 1][0] - T[i][0]))); return T[i].map((v, j) => v + (T[i + 1][j] - v) * k); };
// Aro ovalado con sección redondeada (cinturón, remates)
function band(a, b, h, t, p) {
    const s = [[0, -h / 2], [t, -h / 2 + t * 0.6], [t, h / 2 - t * 0.6], [0, h / 2]].map(q => new THREE.Vector2(1 + q[0], q[1])), g = new THREE.LatheGeometry(s, seg(36)), P = g.attributes.position;
    for (let i = 0; i < P.count; i++) { const x = P.getX(i), z = P.getZ(i), r = Math.hypot(x, z), e = r - 1; P.setXYZ(i, x / r * (a + e), P.getY(i), z / r * (b + e)); }
    g.computeVertexNormals();
    return g.translate(...p);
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
    cuffs(color, r = 0.062, w = 0.07) { this.pair('lowerarm', color, s => cyl(r, r * 0.9, w, [s * (this.wr - 0.075), 1.436, -0.07], X)); }
    pads(color, geo) { this.pair('upperarm', color, geo || (s => dome(0.098, [s * (this.sh + 0.03), 1.45, -0.064], [1.02, 0.86, 1], [0, 0, -s * 0.4], 0.56))); }
    knees(color) { this.pair('calf', color, s => sph(0.058, [s * 0.09, 0.535, 0.045], [1, 1.15, 0.6])); }
    // Lo que llevan todos: cinturón con hebilla, cuello, botas con remate y suela y, si tienen cara, nariz y orejas
    basics(d, body) {
        const f = body === 'f', cy = 1.012;
        this.add('pelvis', '#3a2a1c', band(f ? 0.152 : 0.154, f ? 0.122 : 0.127, 0.042, 0.008, [0, cy, 0.008]));
        this.add('pelvis', '#e3b54a', [at(new THREE.TorusGeometry(0.022, 0.0055, 8, 4).rotateZ(PI / 4).scale(1.25, 1, 1), [0, cy, f ? 0.139 : 0.144]), box(0.006, 0.03, 0.008, [0, cy, f ? 0.139 : 0.144], null, 0.002)]);
        this.back(d.top2, tor(f ? 0.078 : 0.084, 0.0125, [0, f ? 1.497 : 1.505, f ? -0.028 : -0.034], [PI / 2 + 0.16, 0, 0], [1, 0.95, 1]));
        const [, a, b, z] = lerpT(LEG, d.cut[2]);
        this.pair('calf', d.top2, s => band(a * 1.03 + 0.011, b * 1.03 + 0.011, 0.034, 0.008, [s * 0.0895, d.cut[2] - 0.006, z]));
        // Suela con tacón (la puntera dobla con los dedos)
        const o = [[0, -0.098], [0.03, -0.09], [0.043, -0.06], [0.041, -0.01], [0.05, 0.06], [0.054, 0.11], [0.046, 0.155], [0.024, 0.183], [0, 0.19]], sole = (y0, y1, z1) => {
            const pts = o.filter(q => q[1] <= z1), sh = new THREE.Shape([...pts, ...pts.slice().reverse().map(q => [-q[0], q[1]])].map(q => new THREE.Vector2(q[0], -q[1])));
            return new THREE.ExtrudeGeometry(sh, { depth: y1 - y0, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.004, bevelSegments: 2, curveSegments: 6 }).rotateX(-PI / 2).translate(0, y0, 0);
        };
        const kz = f ? 0.93 : 1.04, kx = f ? 0.95 : 1.06, dark = new THREE.Color(this.re(d.top2)).multiplyScalar(0.62);
        for (const s of [1, -1]) {
            const n = s > 0 ? '_l' : '_r';
            this.add('foot' + n, dark, [sole(0.004, 0.02, 1).scale(kx, 1, kz).translate(s * 0.0895, 0, 0), sole(-0.004, 0.012, -0.01).scale(kx, 1, kz).translate(s * 0.0895, 0, 0)], 1, 'ball' + n, (x, y, z2) => Math.min(1, Math.max(0, (z2 - 0.085) / 0.05)));
        }
        if ((d.face ?? 1) > 0.5) {
            const skin = [0.62, 0, 0];
            FINISH[d.skin] = skin;
            this.head(d.skin, [sph(0.0115, [0, 1.6345, 0.1055], [0.95, 0.8, 0.9]), sph(0.009, [0, 1.65, 0.1015], [0.62, 1.9, 0.7]), sph(0.0065, [0.0085, 1.6325, 0.101]), sph(0.0065, [-0.0085, 1.6325, 0.101]),
                ...[-1, 1].flatMap(s => [sph(0.0235, [s * 0.079, 1.657, -0.008], [0.42, 1.05, 0.72], [0, s * 0.35, 0])])]);
        }
    }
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
            k.add('pelvis', '#2f6b58', skirt(0.52, 0.1, 0.35, PI * 2 - 0.35)); k.add('pelvis', '#d2a545', skirt(0.52, 0.1, 0.35, PI * 2 - 0.35, 0.492));
            k.back('#275a4a', lathe([[0.092, 0], [0.1, 0.05], [0.135, 0.105], [0.145, 0.1], [0.115, 0.03], [0.12, -0.03]], [0, 1.49, -0.015], [1, 1, 0.95])); k.back('T', [cone(0.045, 0.16, [0.02, 1.37, 0.125], [PI, 0, 0.12], [1, 1, 0.4]), sph(0.03, [0, 1.46, 0.115])]);
            k.pads('#d2a545', s => [dome(0.09, [s * (k.sh + 0.03), 1.47, -0.06], [1.1, 0.45, 1])]); k.cuffs('#d2a545', 0.066, 0.035); k.straps('#3a2a1c');
            k.back('#5a3d26', box(0.24, 0.2, 0.1, [0, 1.2, -0.19])); k.back('#f3ead2', [-0.07, 0, 0.07].map((x, i) => cyl(0.026, 0.026, 0.2 + i * 0.03, [x, 1.36 + i * 0.012, -0.19]))); k.back('#ffb733', [-0.07, 0, 0.07].map((x, i) => sph(0.018, [x, 1.485 + i * 0.027, -0.19], [0.8, 1.7, 0.8])), 2.2);
        } },
    { name: 'Zumbia', skin: '#8a5636', hair: '#2a1a14', eye: '#6b3f1d', top: '#f7c62f', top2: '#3a2a1e', pants: '#f3ead6', boots: '#8a5a30', glove: '#f3ead6', pat: 1, cut: [0.45, 0.62, 0.36],
        make(k) {   // apicultora: sombrero de paja, gafas y una colmena
            k.head('#2a1a14', [sph(0.106, [0, 1.74, -0.025], [0.98, 0.85, 1.05]), ...[-1, 1].flatMap(s => [0, 1, 2, 3].map(i => sph(0.031 - i * 0.003, [s * (0.092 + i * 0.006), 1.665 - i * 0.042, -0.01])))]);
            k.head('#e8c377', lathe([[0, 0.12], [0.06, 0.115], [0.098, 0.06], [0.104, 0], [0.17, -0.012], [0.225, -0.035], [0.222, -0.045], [0.1, -0.02]], [0, 1.775, -0.01])); k.head('T', tor(0.105, 0.014, [0, 1.79, -0.01], H));
            k.head('#f7c62f', [sph(0.024, [0.1, 1.83, 0.05], [1, 0.85, 1.3])]); k.head('#ffffff', [sph(0.018, [0.115, 1.853, 0.045], [1.4, 0.3, 0.9]), sph(0.018, [0.085, 1.853, 0.045], [1.4, 0.3, 0.9])]);
            k.add('pelvis', '#f7c62f', skirt(0.2, 0.09)); k.add('pelvis', '#3a2a1e', skirt(0.2, 0.09, 0, PI * 2, 0.165)); k.cuffs('#f7c62f', 0.07, 0.09); k.pouches('#8a5a30'); k.straps('#8a5a30');
            k.back('#e3a53a', [[0.085, 1.1], [0.125, 1.165], [0.14, 1.235], [0.13, 1.305], [0.1, 1.37], [0.058, 1.425]].map(([r, y]) => tor(r - 0.028, 0.045, [0, y, -0.25], H))); k.back('#4a2f18', sph(0.036, [0, 1.17, -0.385], [1, 1, 0.5]));
            k.back('#f7c62f', [[0.15, 1.42, -0.3], [-0.16, 1.3, -0.33]].map(p => sph(0.026, p, [1.4, 1, 1]))); k.back('#2a1a14', [[0.155, 1.42, -0.3], [-0.155, 1.3, -0.33]].map(p => tor(0.021, 0.008, p, [0, PI / 2, 0]))); k.back('#ffffff', [[0.15, 1.452, -0.3], [-0.16, 1.332, -0.33]].map(p => sph(0.022, p, [0.8, 0.3, 1.8])));
        } },
    { name: 'Estafeta', skin: '#f3c7a2', hair: '#8a5326', eye: '#3a8f4a', top: '#c8d3dd', top2: '#d6402f', pants: '#5b6470', boots: '#7b4a2b', glove: '#7b4a2b', pat: 4, cut: [0.62, 0.62, 0.4],
        make(k) {   // cartero volador: gorro de aviador, bufanda al viento y un avión de papel gigante
            k.head('#8a5a34', [dome(0.116, [0, 1.735, -0.008], [0.94, 0.95, 1.06], null, 0.56), sph(0.045, [0.092, 1.67, -0.005], [0.45, 1.4, 1]), sph(0.045, [-0.092, 1.67, -0.005], [0.45, 1.4, 1])]);
            k.head('#e8c06a', [-1, 1].map(s => tor(0.036, 0.011, [s * 0.041, 1.79, 0.1], [-0.55, 0, 0]))); k.head('#8fe3ff', [-1, 1].map(s => sph(0.034, [s * 0.041, 1.79, 0.1], [1, 1, 0.4], [-0.55, 0, 0])), 1.3); k.head('#4a2f1c', tor(0.11, 0.012, [0, 1.775, -0.01], H, [0.98, 1.06, 1]));
            k.back('T', [tor(0.095, 0.036, [0, 1.505, -0.01], H, [1, 0.95, 1]), at(new RoundedBoxGeometry(0.075, 0.34, 0.025, 3, 0.01), [0.075, 1.35, 0.135], [-0.12, 0.15, 0.12]), at(new RoundedBoxGeometry(0.07, 0.27, 0.025, 3, 0.01), [0.02, 1.38, 0.142], [-0.1, 0, -0.08])]);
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
            k.add('pelvis', '#4a52b8', skirt(0.26, 0.12)); k.add('pelvis', '#ffd86b', skirt(0.26, 0.12, 0, PI * 2, 0.23));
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
    { name: 'Cornisa', skin: '#b9764c', hair: '#27305e', eye: '#35a98f', top: '#ef6a5a', top2: '#1f6f78', pants: '#c9b48c', boots: '#1f6f78', glove: '#f1e6d2', pat: 2, cut: [0.235, 0.7, 0.2],
        make(k) {   // escaladora de azoteas: melena corta de dos colores, frontal, cuerda cruzada, mosquetones y bolsa de magnesio
            k.head('#27305e', [sph(0.11, [0, 1.742, -0.024], [0.97, 0.9, 1.05]), ...[-2.7, -2.2, -1.75, 1.75, 2.2, 2.7, 3.14].map(a => sph(0.05, [Math.sin(a) * 0.082, 1.655 - Math.abs(Math.cos(a)) * 0.012, Math.cos(a) * 0.082 - 0.012], [0.9, 1.5, 0.75], [0, a, 0])), sph(0.034, [-0.086, 1.665, 0.022], [0.55, 2.1, 0.9])]);
            k.head('#6fe0bd', [[0.03, 1.748, 0.072, -1.05, 0.036, 1.75], [0.066, 1.722, 0.052, -0.5, 0.033, 1.7], [0.084, 1.672, 0.026, -0.05, 0.026, 2.1]].map(([x, y, z, rz, r, l]) => sph(r, [x, y, z], [0.85, l, 0.72], [0, 0, rz])));
            k.head('#1f6f78', tor(0.105, 0.008, [0, 1.782, -0.02], [PI / 2 - 0.12, 0, 0], [0.93, 1.02, 1.8])); k.head('#3d4450', box(0.056, 0.04, 0.03, [0, 1.796, 0.096], [-0.25, 0, 0], 0.01)); k.head('#fff3c4', cyl(0.015, 0.015, 0.01, [0, 1.8, 0.112], [PI / 2 - 0.25, 0, 0]), 2);
            k.back('#1f6f78', [at(new THREE.TorusGeometry(0.1, 0.034, 10, 22, PI * 1.25), [0, 0, 0], [PI / 2, 0, 0]).rotateY(PI * 0.125).translate(0, 1.478, -0.05), sph(0.085, [0, 1.42, -0.135], [1.15, 1.05, 0.5])]);
            // Cuerda en bandolera, con su nudo
            for (const [d, c] of [[-0.024, '#f4c95d'], [0, '#f1e6d2'], [0.024, '#f4c95d']]) k.add('spine_02', c, tor(0.205, 0.0125, [d * 0.8, 1.275 + d * 0.6, 0.004], [PI / 2, 0, -0.95], [1.08, 0.79, 1]));
            k.add('spine_02', '#1f6f78', at(cyl(0.03, 0.03, 0.05, [0, 0, 0], null, 14).scale(1.45, 1, 0.8), [0.03, 1.315, 0.164], [0, 0, 0.62]));
            // Mosquetones, bolsa de magnesio y bolsillos del pantalón
            const mosq = (x, z, a, c) => k.add('pelvis', c, at(new THREE.TorusGeometry(0.021, 0.005, 8, 20).scale(0.8, 1.45, 1), [x, 0.957, z], [0, a, 0]));
            mosq(0.1, 0.108, 0.6, '#8fb7c9'); mosq(0.135, 0.075, 1.0, '#ef6a5a'); mosq(-0.12, 0.09, -0.9, '#8fb7c9');
            k.add('pelvis', '#ef6a5a', [cyl(0.052, 0.045, 0.115, [-0.075, 0.955, -0.15])]); k.add('pelvis', '#f1e6d2', [tor(0.05, 0.012, [-0.075, 1.013, -0.15], H), sph(0.043, [-0.075, 1.008, -0.15], [1, 0.4, 1])]);
            k.pair('thigh', '#b39c72', s => [box(0.03, 0.13, 0.1, [s * 0.172, 0.73, 0.008], [0, 0, s * 0.03], 0.012), box(0.036, 0.035, 0.108, [s * 0.174, 0.782, 0.008], [0, 0, s * 0.03], 0.01)]);
            k.pair('calf', '#1f6f78', s => box(0.088, 0.115, 0.035, [s * 0.0895, 0.535, 0.062], null, 0.016)); k.pair('calf', '#f4c95d', s => box(0.05, 0.014, 0.012, [s * 0.0895, 0.535, 0.081], null, 0.004));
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

// ---------- Ropa: tubos continuos sobre el tronco, los brazos y las piernas ----------
// Tapan las juntas del maniquí y se doblan con dos huesos por anillo. Se pintan con el mismo shader del cuerpo.
const shells = new Map();
function shell(kit, body) {
    if (shells.has(body)) return shells.get(body);
    const pos = [], si = [], sw = [], index = [], N = 26;
    // rings: { c: centro, a: radio (x, o y en los brazos), b: radio en z, w: [[hueso, peso], …] }
    const tube = (rings, arm, flip) => {
        const o = pos.length / 3;
        for (const q of rings) for (let k = 0; k < N; k++) {
            const t = k / N * PI * 2, u = Math.cos(t) * q.a, v = Math.sin(t) * q.b;
            pos.push(q.c[0] + (arm ? 0 : u), q.c[1] + (arm ? u : 0), q.c[2] + v);
            for (let j = 0; j < 4; j++) { const w = q.w[j]; si.push(w ? kit.idx[w[0]] : 0); sw.push(w ? w[1] : 0); }
        }
        for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < N; k++) {
            const a = o + i * N + k, b = o + i * N + (k + 1) % N, c = a + N, d = b + N;
            flip ? index.push(a, b, c, b, d, c) : index.push(a, c, b, b, c, d);   // (siempre con la cara hacia fuera)
        }
    };
    const mixW = (A, B, k) => [[A, 1 - k], [B, k]], ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const lerp = lerpT;
    // Tronco: [y, radio x, radio z, centro z]
    const T = body === 'f' ? [[0.93, 0.146, 0.118, -0.008], [1.02, 0.14, 0.108, 0.012], [1.12, 0.122, 0.1, 0.02], [1.2, 0.124, 0.108, 0.028], [1.3, 0.138, 0.134, 0.02], [1.38, 0.142, 0.13, 0.008], [1.44, 0.13, 0.108, -0.02], [1.49, 0.09, 0.075, -0.03]]
        : [[0.93, 0.148, 0.12, -0.004], [1.02, 0.14, 0.114, 0.012], [1.12, 0.138, 0.112, 0.016], [1.2, 0.158, 0.124, 0.008], [1.3, 0.18, 0.146, -0.012], [1.38, 0.182, 0.15, -0.016], [1.44, 0.165, 0.128, -0.03], [1.5, 0.098, 0.084, -0.038]];
    const tr = [];
    // (por abajo se cierra entre las piernas)
    for (const [y, k, kz] of [[0.835, 0.06, 0.1], [0.85, 0.4, 0.36], [0.875, 0.74, 0.6], [0.905, 0.94, 0.82]]) tr.push({ c: [0, y, T[0][3] * kz], a: T[0][1] * k, b: T[0][2] * kz, w: [['pelvis', 1]] });
    for (let i = 0; i <= 26; i++) {
        const y = 0.93 + (T[T.length - 1][0] - 0.93) * i / 26, [, a, b, z] = lerp(T, y);
        tr.push({ c: [0, y, z], a, b, w: y < 1.12 ? mixW('pelvis', 'spine_01', ss(0.98, 1.1, y)) : y < 1.25 ? mixW('spine_01', 'spine_02', ss(1.12, 1.23, y)) : mixW('spine_02', 'spine_03', ss(1.25, 1.36, y)) });
    }
    tube(tr);
    const L = LEG;
    const k = body === 'f' ? 0.92 : 1, B = [[0, 0.03, 0.034], [0.06, 0.056, 0.058], [0.13, 0.071, 0.074], [0.22, 0.073, 0.075], [0.5, 0.062, 0.066], [0.62, 0.066, 0.068], [1, 0.044, 0.048]];
    for (const s of [1, -1]) {
        const n = s > 0 ? '_l' : '_r', leg = [], arm = [];
        for (let i = 0; i <= 32; i++) { const y = 0.96 - 0.9 * i / 32, [, a, b, z] = lerp(L, y); leg.push({ c: [s * 0.0895, y, z], a: a * 1.03, b: b * 1.03, w: y > 0.42 ? (y > 0.86 ? [['thigh' + n, 1 - 0.35 * ss(0.86, 0.96, y)], ['pelvis', 0.35 * ss(0.86, 0.96, y)]] : mixW('calf' + n, 'thigh' + n, ss(0.46, 0.6, y))) : mixW('foot' + n, 'calf' + n, ss(0.06, 0.15, y)) }); }
        const x0 = kit.sh - 0.085, x1 = kit.wr - 0.012;
        for (let i = 0; i <= 28; i++) { const t = i / 28, x = x0 + (x1 - x0) * t, [, a, b] = lerp(B, t); arm.push({ c: [s * x, 1.446 - 0.01 * t, -0.066], a: a * k, b: b * k, w: x < kit.sh + 0.04 ? mixW('clavicle' + n, 'upperarm' + n, 0.4 + 0.6 * ss(x0, kit.sh + 0.04, x)) : x < kit.el + 0.09 ? mixW('upperarm' + n, 'lowerarm' + n, ss(kit.el - 0.06, kit.el + 0.06, x)) : [['lowerarm' + n, 1]] }); }
        tube(leg, false, true); tube(arm, true, s > 0);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(index);
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4)); g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    g.computeVertexNormals();
    shells.set(body, g); return g;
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
    const ref = meshes[0], key = [i, body, team.getHexString(), look].join();
    let geo = cache.get(key);
    const kit = new Kit(ref.skeleton, body, team, d.hair, re);
    if (!geo) {
        geo = [false, true].map(l => {      // [de cerca, de lejos]
            const k = l ? new Kit(ref.skeleton, body, team, d.hair, re) : kit;
            low = l;
            try { k.basics(d, body); d.make(k); return mergeGeometries(k.list); } finally { low = false; }
        });
        if (cache.size > 120) { const k0 = cache.keys().next().value; cache.delete(k0); }
        cache.set(key, geo);
    }
    const arm = kit.wr / 0.739, u = {   // (cortes de manga y guante, proporcionales al brazo)
        oTop: C(d.top), oTop2: C(d.top2), oTeam: team, oSkin: C(d.skin), oHair: C(d.hair), oPants: C(d.pants), oBoots: C(d.boots), oGlove: C(d.glove), oEye: C(d.eye),
        oCut: new THREE.Vector4(d.cut[0] * arm, d.cut[1] * arm, d.cut[2], 0), oArm: new THREE.Vector4(kit.sh + 0.01, kit.el, kit.wr, 0), oPat: d.pat, oFace: d.face ?? 1, oHead: d.head ?? HEAD_SCALE,
    };
    for (const o of meshes) { o.material = o.material.clone(); o.material.color.set('#ffffff'); paint(o.material, u, 1); }
    const cloth = meshes[0].material.clone(); paint(cloth, u, 0); cloth.side = THREE.DoubleSide;
    for (const [g, mat] of [[geo[0], partsMat], [shell(kit, body), cloth]]) {
        const m = new THREE.SkinnedMesh(g, mat);
        m.bind(ref.skeleton, ref.bindMatrix); m.castShadow = true; m.frustumCulled = false;
        if (g === geo[0]) { m.onBeforeRender = farSwap(m, geo); m.userData.low = geo[1]; }   // (en partida lo cambia ActorCull.js)
        m.position.copy(ref.position); m.quaternion.copy(ref.quaternion); m.scale.copy(ref.scale);
        ref.parent.add(m);
    }
}
