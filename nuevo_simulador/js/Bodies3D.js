// Los 7 cuerpos base (forjada, brisa, agil, atleta, coloso, espigado y bonachon) y los trajes hechos a su medida.
// Los esculpe herramientas/cuerpos/esculpir.py (formato .bin propio: posición, normal, pesos, zona y sombra por
// vértice) y aquí se unen en UNA malla por personaje, sin la piel que tapa la ropa, y se pintan por zonas.
import * as THREE from 'three';

const DIR = new URL('../models/personajes/reparto/', import.meta.url).href;
export const HEAD_C = 1.56, HEAD_SCALE = 1.2;     // (la cabeza se esculpe a tamaño natural y crece desde aquí)
// Zonas: 0 piel, 1 cara, 2 ojo, 3 pestaña, 4 ceja, 5 prenda, 6 remate, 7 pantalón, 8 bota, 9 suela, 10 guante,
// 11 brazalete del equipo, 12 cuero, 13 pelo, 14 segundo color del pelo, 15 cordones, 16 otro color
const files = new Map();
async function load(id) {
    const r = await fetch(DIR + id + '.bin'); if (!r.ok) throw new Error('Falta el cuerpo ' + id);
    const b = await r.arrayBuffer(), n = new Uint32Array(b, 0, 1)[0], h = JSON.parse(new TextDecoder().decode(new Uint8Array(b, 4, n)));
    let o = 4 + n; const take = (T, c) => { const a = new T(b.slice(o, o + c * T.BYTES_PER_ELEMENT)); o += c * T.BYTES_PER_ELEMENT; return a; };
    return { ...h, pos: take(Int16Array, h.v * 3), idx: take(Uint16Array, h.i), nor: take(Int8Array, h.v * 3), si: take(Uint8Array, h.v * 4), sw: take(Uint8Array, h.v * 4), zone: take(Uint8Array, h.v), ao: take(Uint8Array, h.v), tint: take(Uint8Array, h.v) };
}
// Carga los trajes de unos personajes con los cuerpos que usan
export const loadBodies = (ids) => Promise.all(ids.map(async id => {
    if (!files.has(id)) files.set(id, load(id));
    const body = (await files.get(id)).cuerpo;
    if (body) { if (!files.has(body)) files.set(body, load(body)); files.set(body, await files.get(body)); }
    files.set(id, await files.get(id));
})).then(() => true);

const cache = new Map();
// Malla de un personaje: su cuerpo (sin lo que tapa la ropa) y su traje. face: false = lleva la cabeza dentro de algo
export function bodyGeometry(id, skeleton, face) {
    if (cache.has(id)) return cache.get(id);
    const suit = files.get(id), body = files.get(suit?.cuerpo);
    if (!suit?.pos || !body?.pos) return null;
    const [slv, glv] = suit.corte, idx = Object.fromEntries(skeleton.bones.map((b, i) => [b.name, i]));
    const P = [], N = [], S = [], W = [], Z = [], I = [];
    for (const f of [body, suit]) {
        const map = f.bones.map(b => idx[b] ?? 0), at = new Int32Array(f.v).fill(-1), q = 2.4 / 32767;
        const hide = (i) => {     // (la piel de debajo de la ropa)
            const z = f.zone[i], x = Math.abs(f.pos[i * 3] * q), y = f.pos[i * 3 + 1] * q;
            if (z > 4) return false;
            if (z) return !face && y > 1.6;
            return !(x > slv - 0.02 && x < glv + 0.012 && y > 1.3);
        };
        const vert = (i) => {
            if (at[i] < 0) {
                at[i] = P.length / 3; const s = f.sw[i * 4] + f.sw[i * 4 + 1] + f.sw[i * 4 + 2] + f.sw[i * 4 + 3];
                for (let k = 0; k < 3; k++) { P.push(f.pos[i * 3 + k] * q); N.push(f.nor[i * 3 + k] / 127); }
                for (let k = 0; k < 4; k++) { S.push(map[f.si[i * 4 + k]]); W.push(f.sw[i * 4 + k] / s); }
                Z.push(f.zone[i], f.ao[i] / 255, f.tint[i] / 255);
            }
            return at[i];
        };
        for (let i = 0; i < f.i; i += 3) { const a = f.idx[i], b = f.idx[i + 1], c = f.idx[i + 2]; if (!hide(a) || !hide(b) || !hide(c)) I.push(vert(a), vert(b), vert(c)); }
    }
    const uv = new Float32Array(P.length / 3 * 2); for (let i = 0; i < uv.length; i += 2) uv[i] = Z[i / 2 * 3] + 0.5;   // (la zona: al reducir de lejos, ActorCull.js no junta zonas distintas)
    const g = new THREE.BufferGeometry(), A = (n, a, k, T = Float32Array) => g.setAttribute(n, new THREE.BufferAttribute(new T(a), k));
    A('position', P, 3); A('normal', N, 3); A('uv', uv, 2); A('zn', Z, 3); A('skinIndex', S, 4, Uint16Array); A('skinWeight', W, 4);
    g.setIndex(I); g.userData = { buckle: suit.hebilla, knee: suit.rodilla, cut: suit.corte };
    cache.set(id, g); return g;
}

// ---------- Pintura por zonas ----------
export function bodyMaterial(u, GLSL_DETAIL) {
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0 });
    mat.onBeforeCompile = (sh) => {
        for (const [k, v] of Object.entries(u)) sh.uniforms[k] = { value: v };
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 zn; varying vec3 vRest, vZn;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position; vZn = zn;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vRest, vZn; uniform vec3 oTop, oTop2, oTeam, oSkin, oHair, oHair2, oPants, oBoots, oGlove, oEye, oLeather, oExtra; uniform vec4 oCut, oArm; uniform float oPat;
${GLSL_DETAIL}
float fw_;
float A(float d) { return clamp(d / fw_ + 0.5, 0.0, 1.0); }
float Ln(float d, float w) { return clamp((w - abs(d)) / fw_ + 0.5, 0.0, 1.0) * min(1.0, 2.0 * w / fw_); }
float St(float d, float along) { return Ln(d, 0.0016) * smoothstep(0.35, 0.5, abs(fract(along * 70.0) - 0.5) * 2.0); }`)
            .replace('#include <color_fragment>', `#include <color_fragment>
            float zH = 0.0, zR = 0.85, zM = 0.0, zSkin = 0.0, zFab = 0.0;
            {
                vec3 p = vRest; float ax = abs(p.x), front = step(0.0, p.z), Z = floor(vZn.x + 0.5), ao = clamp(vZn.y, 0.02, 1.0), lip = clamp(vZn.z, 0.0, 1.0);   // (en los bordes suavizados se pasan un pelo: sin esto, pow() da un valor no válido y el brillo lo extiende en negro)
                fw_ = max(1e-5, length(fwidth(p)) * 0.6);
                vec3 c = oSkin;
                float isArm = step(oArm.x, ax) * step(1.3, p.y);
                if (Z < 0.5) zSkin = 1.0;
                else if (Z < 4.5) {
                    vec3 f = vec3(p.x, ${HEAD_C}, p.z) ; f = vec3(p.x / ${HEAD_SCALE}, ${HEAD_C} + (p.y - ${HEAD_C}) / ${HEAD_SCALE}, p.z / ${HEAD_SCALE}); float fx = abs(f.x), ff = smoothstep(0.03, 0.06, f.z);
                    fw_ /= ${HEAD_SCALE};
                    if (Z < 1.5) {
                        zSkin = 1.0;
                        // Color de la cara: mofletes, nariz y orejas más rojizos, párpados algo más oscuros y labios
                        c = mix(c, oSkin * vec3(1.10, 0.74, 0.68), 0.55 * ff * exp(-pow(length(vec2(fx - 0.052, f.y - 1.634)) / 0.020, 2.0)));
                        c = mix(c, oSkin * vec3(1.08, 0.76, 0.70), 0.45 * max(smoothstep(0.099, 0.108, f.z) * step(f.y, 1.66), smoothstep(0.082, 0.09, fx)));
                        c = mix(c, oSkin * vec3(0.80, 0.62, 0.60), 0.45 * ff * exp(-pow(length(vec2(fx - 0.036, (f.y - 1.6655) * 1.35)) / 0.024, 2.0)));
                        c = mix(c, oSkin * vec3(0.86, 0.50, 0.48), 0.85 * lip * ff);
                        c *= 1.0 - 0.45 * ff * A(0.0265 - fx) * Ln(f.y - 1.6040 - fx * fx * 4.4, 0.0012);
                        c *= 0.97 + 0.06 * vn(f.xy * 240.0 + f.z * 90.0); zR = 0.58 - 0.14 * lip;
                    } else if (Z < 2.5) {
                        vec2 e = vec2(fx - 0.0340, f.y - 1.6640); float r = length(e) / 0.0132;
                        c = mix(vec3(0.93, 0.94, 0.95), vec3(0.62, 0.62, 0.70), smoothstep(0.002, 0.014, e.y)) * mix(1.0, 0.86, smoothstep(0.012, 0.02, abs(e.x)));
                        vec3 ir = oEye * (0.60 + 0.95 * smoothstep(0.008, -0.010, e.y)) * (0.80 + 0.40 * vn(vec2(atan(e.y, e.x) * 9.0, r * 2.0)));
                        ir = mix(ir, oEye * 0.18, smoothstep(0.72, 0.96, r)); c = mix(c, ir, A((1.0 - r) * 0.0132)); c = mix(c, vec3(0.012), A((0.46 - r) * 0.0132));
                        float sx = f.x - sign(f.x) * 0.0340;
                        c = mix(c, vec3(1.5), max(A(0.0031 - length(vec2(sx - 0.0042, e.y - 0.0055))), 0.7 * A(0.0015 - length(vec2(sx + 0.0045, e.y + 0.0050)))));
                        zR = 0.12; ao = mix(1.0, ao, 0.35);
                    } else if (Z < 3.5) { c = vec3(0.035, 0.022, 0.026); zR = 0.6; }
                    else { c = oHair * (0.50 + 0.30 * vn(vec2(fx * 700.0 + f.y * 300.0, f.y * 200.0))); zR = 0.7; }
                } else if (Z < 5.5) {               // prenda de arriba
                    c = oTop; zFab = 1.0;
                    if (isArm > 0.5) { if (oPat == 1.0) c = mix(oTop, oTop2, A((abs(fract(ax * 11.0) - 0.5) - 0.25) / 11.0)); c = mix(c, c * 1.4 + 0.05, 0.45 * St(ax - oCut.x + 0.038, atan(p.y - 1.44, p.z + 0.066) * 0.05)); }
                    else {
                        if (oPat == 1.0) c = mix(oTop, oTop2, A((abs(fract(p.y * 11.0) - 0.5) - 0.25) / 11.0));
                        else if (oPat == 2.0) {
                            c = mix(oTop, oTop2, A(ax - 0.105)); c *= 1.0 - 0.45 * Ln(ax - 0.105, 0.0022); c = mix(c, vec3(1.0), 0.35 * St(ax - 0.099, p.y));
                            c = mix(c, oTop * 0.74, front * A(0.0215 - ax)); c = mix(c, oTop * 1.4 + 0.05, 0.5 * front * St(ax - 0.0170, p.y)); c = mix(c, vec3(0.80, 0.82, 0.86) * (0.55 + 0.45 * step(0.5, fract(p.y * 110.0 + step(0.0, p.x) * 0.5))), front * A(0.0058 - ax)); zM = 0.7 * front * A(0.0058 - ax);
                        } else if (oPat == 3.0) {
                            float bib = front * A(0.105 - ax) * A(1.4 - p.y), str = Ln(ax - 0.085, 0.0205);
                            c = mix(oTop, oTop2, max(bib, str)); c = mix(c, oTop2 * 1.6 + 0.08, 0.6 * front * max(St(ax - 0.098, p.y), St(p.y - 1.393, p.x) * A(0.1 - ax)) * step(p.y, 1.396));
                            float bx = max(ax / 0.058, abs(p.y - 1.29) / 0.05); c *= 1.0 - 0.4 * front * Ln((1.0 - bx) * 0.05, 0.002); c = mix(c, oTop2 * 1.6 + 0.08, 0.5 * front * St((0.88 - bx) * 0.05, p.x + p.y));
                            float bt = front * A(0.0105 - length(vec2(ax - 0.085, p.y - 1.378))); c = mix(c, vec3(0.93, 0.76, 0.42), bt); zM = 0.8 * bt;
                        } else if (oPat == 4.0) {
                            float d = (p.x + (p.y - 1.24) * 0.75) * 0.8; c = mix(oTop, oTop2, Ln(d, 0.030)); c = mix(c, vec3(1.0), 0.45 * St(abs(d) - 0.024, p.y));
                        }
                    }
                    // costura del hombro y del costado
                    c *= 1.0 - 0.32 * Ln(ax - oArm.x + 0.006, 0.0018) * step(1.33, p.y);
                } else if (Z < 6.5) { c = oTop2; zFab = 1.0; zR = 0.72; }
                else if (Z < 7.5) {                // pantalón
                    float lx = ax - 0.0895; zFab = 1.0; c = oPants * (0.92 + 0.14 * vn(p.xy * 60.0));
                    float side = Ln(p.z + 0.002, 0.0020) * step(0.02, lx) * step(p.y, 0.96) * step(0.07, abs(p.y - 0.725)); c *= 1.0 - 0.45 * side;
                    c = mix(c, oPants * 1.5 + 0.06, 0.5 * St(p.z + 0.010, p.y) * step(0.02, lx) * step(0.07, abs(p.y - 0.725)));
                    float pk = p.y - 0.915 + (ax - 0.09) * 0.9; c *= 1.0 - 0.5 * front * step(0.05, ax) * Ln(pk, 0.0022); c = mix(c, oPants * 1.5 + 0.06, 0.5 * front * step(0.05, ax) * St(pk + 0.007, ax));
                    c *= 1.0 - 0.4 * front * Ln(p.x, 0.0018) * step(0.86, p.y);
                    float kf = smoothstep(0.012, 0.025, p.z), kn = max(abs(lx) - 0.047, abs(p.y - 0.53) - 0.066);
                    c = mix(c, c * 0.80, kf * A(-kn)); c = mix(c, oPants * 1.5 + 0.06, 0.55 * kf * St(kn + 0.007, p.x + p.y));
                } else if (Z < 8.5) {              // bota
                    float lx = ax - 0.0895; c = oBoots * (0.84 + 0.26 * vn(p.xy * 45.0 + p.z * 30.0)); zR = 0.46;
                    float t = p.z / 1.0 + lx * lx * 6.0 - 0.101; c *= 1.0 - 0.4 * Ln(t, 0.0018) * step(p.y, 0.1); c = mix(c, oBoots * 1.5 + 0.07, 0.6 * (St(t + 0.006, lx) + St(p.z + 0.062, p.y)) * step(p.y, 0.1));
                    c = mix(c, oBoots * 0.62, A(0.026 - abs(lx)) * smoothstep(-0.005, 0.02, p.z) * step(0.115, p.y));
                    zH = vn(p.xy * 60.0 + p.z * 50.0) * 0.0014 + vn(p.zy * 190.0) * 0.0004;
                } else if (Z < 9.5) { c = mix(oBoots * 0.42, vec3(0.10), 0.35); zR = 0.8; zH = vn(p.xz * 160.0) * 0.0006; }
                else if (Z < 10.5) { c = oGlove * (0.92 + 0.14 * vn((p.xz + p.y) * 90.0)); zR = 0.55; zH = vn((p.xz + p.y) * 170.0) * 0.0007; }
                else if (Z < 11.5) { c = oTeam; zFab = 1.0; float mid = mix(oArm.x, oArm.y, 0.55); if (isArm > 0.5) c = mix(c, vec3(1.0), 0.6 * St(abs(ax - mid) - 0.021, atan(p.y - 1.44, p.z + 0.066) * 0.06)); }
                else if (Z < 12.5) { c = oLeather * (0.8 + 0.4 * vn(p.xy * 70.0)); zR = 0.5; zH = vn(p.xy * 120.0 + p.z * 70.0) * 0.0009; c = mix(c, oLeather * 2.2 + 0.05, 0.6 * (p.y < 1.1 ? St(abs(p.y - 1.012) - 0.015, atan(p.x, p.z) * 0.14) : St(abs(ax - 0.098 + 0.030 * smoothstep(1.40, 1.50, p.y)) - 0.0125, p.y + p.z))); }
                else if (Z < 14.5) {
                    c = Z < 13.5 ? oHair : oHair2; float a = atan(p.x, p.z + 0.03), s = sin(a * 46.0 + sin(p.y * 38.0) * 1.3) * 0.6 + sin(a * 103.0 + p.y * 45.0) * 0.4;
                    c *= (0.80 + 0.30 * smoothstep(1.62, 1.90, p.y)) * (1.0 + 0.16 * s * (1.0 - smoothstep(0.001, 0.004, fw_))); zR = 0.42; ao = mix(ao, 1.0, 0.1);
                } else if (Z < 15.5) { c = oTop2 * 1.05; zR = 0.8; }
                else { c = oExtra * (0.82 + 0.3 * vn(p.xy * 160.0 + p.z * 90.0)); zR = 0.95; }
                if (zFab > 0.5) {
                    zH += vn(vec2((p.x + p.z) * 42.0, p.y * 36.0)) * 0.0016;
                    zH += (1.0 - smoothstep(0.0005, 0.0013, fw_)) * 0.00006 * sin((p.x + p.z) * 1500.0) * sin(p.y * 1500.0);
                }
                // La sombra de los huecos: cálida en la piel, fría en lo demás
                diffuseColor.rgb = c * (zSkin > 0.5 ? pow(vec3(ao), vec3(0.50, 0.85, 1.0)) : pow(vec3(ao), vec3(1.25, 1.20, 1.10)));
                if (zSkin > 0.5 && Z < 0.5) zR = 0.6;
            }`)
            .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = zR;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = zM;')
            .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\nnormal = bmp(-vViewPosition, normal, zH, 1.5);')
            .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
            {
                float rim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.0);
                totalEmissiveRadiance += diffuseColor.rgb * mix(vec3(0.16), vec3(0.36, 0.16, 0.11), zSkin) * rim;
            }`);
    };
    mat.customProgramCacheKey = () => 'stf-cuerpos-1';
    return mat;
}
