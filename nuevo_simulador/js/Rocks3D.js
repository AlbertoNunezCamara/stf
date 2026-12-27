// Rocas esculpidas del juego: rocas sueltas, el peñasco de la mina y los salientes de las montañas. Modelos
// originales de models/naturaleza4/*.bin, que se rehacen con herramientas/naturaleza/rocas.py (Blender).
// Cada una trae dos detalles, [cerca, lejos], y por vértice la luz que le llega (AO) y el canto gastado.
// La piedra se pinta en el shader con la misma textura que las laderas del mapa, y lo que mira al cielo lleva
// musgo, nieve o nada según el material (rockMaterial). La mayoría van sin musgo.
import * as THREE from 'three';
import { paintedLayer, PAINT_N } from './PaintedGround.js';

const DIR = new URL('../models/naturaleza4/', import.meta.url).href;
export const ROCKS = ['roca_1', 'roca_2', 'roca_3', 'roca_4', 'roca_5', 'roca_6'];
export const LEDGES = ['risco_1', 'risco_2', 'risco_3'];

let promise = null, loaded = null;
// { nombre: [geometría de cerca, geometría de lejos] }; null si no se pudieron cargar
export function loadRocks() {
    return promise || (promise = Promise.all([...ROCKS, ...LEDGES, 'penasco'].map(async (n) => {
        const r = await fetch(`${DIR}${n}.bin`);
        if (!r.ok) throw new Error(`${n}: ${r.status}`);
        return [n, read(await r.arrayBuffer())];
    })).then(l => (loaded = Object.fromEntries(l))).catch(e => { console.warn('[Rocas] No se pudieron cargar:', e); promise = null; return null; }));
}
export const rockGeometry = (name) => loaded && loaded[name];

function read(buf) {
    const n = new Uint32Array(buf, 0, 1)[0], head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n)));
    let o = 4 + n;
    return head.lods.map(([v, i]) => {
        const g = new THREE.BufferGeometry(), pos = new Float32Array(buf.slice(o, o + v * 12)); o += v * 12;
        const nor = new Int8Array(buf, o, v * 3); o += v * 3;
        const ao = new Uint8Array(buf, o, v), edge = new Uint8Array(buf, o + v, v); o += v * 2; o += o % 2;
        const idx = new Uint16Array(buf.slice(o, o + i * 2)); o += i * 2; o += (4 - o % 4) % 4;
        const N = new Float32Array(v * 3), K = new Float32Array(v * 2);
        for (let k = 0; k < v * 3; k++) N[k] = nor[k] / 127;
        for (let k = 0; k < v; k++) { K[k * 2] = ao[k] / 255; K[k * 2 + 1] = edge[k] / 255; }
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
        g.setAttribute('uv', new THREE.BufferAttribute(K, 2));   // (u = luz que le llega, v = canto)
        g.setIndex(new THREE.BufferAttribute(idx, 1));
        g.computeBoundingBox(); g.computeBoundingSphere();
        return g;
    });
}

let stoneTex = null;
function stoneTexture() {
    if (stoneTex) return stoneTex;
    const t = stoneTex = new THREE.DataTexture(paintedLayer('rock'), PAINT_N, PAINT_N, THREE.RGBAFormat);
    t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
    return t;
}
const COATS = {   // lo que hay encima: [color, desde qué inclinación, cuánto]
    stone: ['#7fae4c', 2, 0], moss: ['#69b13c', 0.62, 1], snow: ['#eef6ff', 0.42, 1], desert: ['#e2b56c', 0.8, 0.7],
};
const mats = {};
export function rockMaterial(coat = 'stone') {
    if (mats[coat]) return mats[coat];
    const [color, from, amount] = COATS[coat];
    const m = mats[coat] = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.92, metalness: 0 });
    m.name = 'roca-' + coat;
    m.onBeforeCompile = (sh) => {
        sh.uniforms.tStone = { value: stoneTexture() };
        sh.uniforms.uCoat = { value: new THREE.Color(color) };
        sh.uniforms.uCoatAt = { value: new THREE.Vector2(from, amount) };
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRkP; varying vec3 vRkN; varying vec2 vRk;')
            .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
                {
                    mat4 rkM = modelMatrix;
                    #ifdef USE_INSTANCING
                    rkM = modelMatrix * instanceMatrix;
                    #endif
                    vRkP = (rkM * vec4(transformed, 1.0)).xyz;
                    vec3 rkS = vec3(dot(rkM[0].xyz, rkM[0].xyz), dot(rkM[1].xyz, rkM[1].xyz), dot(rkM[2].xyz, rkM[2].xyz));
                    vRkN = normalize(mat3(rkM) * (objectNormal / rkS));
                    vRk = uv;
                }`);
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
                varying vec3 vRkP; varying vec3 vRkN; varying vec2 vRk;
                uniform sampler2D tStone; uniform vec3 uCoat; uniform vec2 uCoatAt;
                float rkH = 0.0, rkC = 0.0;
                vec4 rkTex(float s) {
                    vec3 w = pow(abs(normalize(vRkN)), vec3(4.0)); w /= dot(w, vec3(1.0));
                    return texture2D(tStone, vRkP.zy * s) * w.x + texture2D(tStone, vRkP.xz * s) * w.y + texture2D(tStone, vRkP.xy * s) * w.z;
                }`)
            .replace('#include <color_fragment>', `#include <color_fragment>
                {
                    vec4 big = rkTex(0.111), fine = rkTex(0.31);   // (la grande, a la escala de las laderas)
                    float ao = clamp(vRk.x, 0.0, 1.0), edge = clamp(vRk.y, 0.0, 1.0);
                    vec3 st = mix(big.rgb, fine.rgb, 0.35);
                    rkH = mix(big.a, fine.a, 0.5);
                    diffuseColor.rgb *= st * (0.86 + 0.34 * edge);
                    float up = normalize(vRkN).y;
                    rkC = uCoatAt.y * smoothstep(uCoatAt.x, uCoatAt.x + 0.12, up + (rkH - 0.5) * 0.30 - (1.0 - ao) * 0.1);
                    diffuseColor.rgb = mix(diffuseColor.rgb, uCoat * (0.84 + 0.3 * fine.a), rkC);
                    diffuseColor.rgb *= mix(0.5, 1.0, ao) * (0.92 + 0.12 * clamp(up, -0.5, 1.0));
                }`)
            .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
                {
                    float fade = 1.0 - smoothstep(25.0, 110.0, length(vViewPosition));
                    vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
                    float hx = dFdx(rkH), hy = dFdy(rkH);
                    vec3 r1 = cross(sy, normal), r2 = cross(normal, sx); float det = dot(sx, r1);
                    vec3 gr = sign(det) * (hx * r1 + hy * r2) * 0.05 * fade * (1.0 - rkC * 0.7);
                    vec3 nn = abs(det) * normal - gr;
                    if (dot(nn, nn) > 1e-14) normal = normalize(nn);   // (sin derivada daría NaN)
                }`);
    };
    m.customProgramCacheKey = () => 'stf-roca';
    return m;
}
