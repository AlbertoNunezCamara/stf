// Viste a los maniquíes del juego: camiseta del color del equipo, pantalón, botas, guantes, piel y cara
// pintados por zonas (según la posición del vértice en la pose de reposo, brazos en cruz), más pelo o
// gorra y mochila pegados a los huesos. Cada jugador sale distinto (seed) y siempre igual en la partida.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const SKIN = ['#f3c7a2', '#e0a57a', '#b97a50', '#8a5636', '#5f3a26', '#f7d6b8'];
const HAIR = ['#2b1d16', '#5a3620', '#a8662c', '#e3b554', '#c7432f', '#3b3f52', '#e9e4da', '#d76fb0'];
const PANTS = ['#2f3e5c', '#4a4f57', '#6b5a41', '#3d5a45', '#26303c', '#7a4b3a', '#c9bfa6'];
const BOOTS = ['#33291f', '#1f2937', '#7b4a2b', '#e5e0d5'];
const hashOf = (n) => { let h = Math.imul((n | 0) ^ 0x9e3779b9, 2654435761); return () => { h = Math.imul(h ^ (h >>> 15), 2246822519); h ^= h >>> 13; return (h >>> 0) / 4294967296; }; };

function paint(mat, c) {
    mat.onBeforeCompile = (sh) => {
        for (const [k, v] of Object.entries(c)) sh.uniforms[k] = { value: v };
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vRest;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;');
        sh.fragmentShader = sh.fragmentShader
            .replace('#include <common>', '#include <common>\nvarying vec3 vRest; uniform vec3 oTop, oTop2, oSkin, oHair, oPants, oBoots; uniform vec4 oCut;')
            .replace('#include <color_fragment>', `#include <color_fragment>
            {
                vec3 p = vRest; float ax = abs(p.x);
                vec3 c = oTop;
                if (ax > 0.22 && p.y > 1.15) {                                  // brazo: manga, piel y guante
                    c = ax < oCut.x ? oTop : ax < oCut.y ? oSkin : oBoots;
                    if (abs(ax - oCut.x) < 0.012 || abs(ax - oCut.y) < 0.012) c = oTop2;
                } else if (p.y > 1.5 && ax < 0.095 + 0.4 * max(0.0, p.y - 1.55)) {                                          // cuello y cabeza
                    c = oSkin;
                    if (p.y > 1.745 - 0.1 * smoothstep(0.03, -0.03, p.z) - 0.02 * smoothstep(0.03, 0.08, ax)) c = oHair;
                    else if (p.z > 0.03) {
                        vec2 e = vec2(ax - 0.036, p.y - 1.665);
                        float w = length(e / vec2(0.021, 0.017)), i = length((e + vec2(0.003, 0.0)) / vec2(0.010, 0.014));
                        if (w < 1.0) c = i < 1.0 ? vec3(0.03, 0.03, 0.05) : vec3(0.95);
                        else if (ax > 0.016 && ax < 0.06 && abs(p.y - 1.694 + ax * 0.08) < 0.005) c = oHair * 0.7;
                        else if (ax < 0.024 && abs(p.y - 1.600 - ax * ax * 9.0) < 0.004) c = oSkin * vec3(0.55, 0.35, 0.35);
                    }
                } else if (length(vec2(ax, (p.y - 1.53) * 1.3)) < 0.112) c = oTop2;    // cuello de la camiseta
                else if (p.y < oCut.z) c = p.y < 0.035 ? oTop2 : oBoots;
                else if (p.y < 0.93) c = oPants * (ax > 0.13 && p.y > 0.55 && p.y < 0.7 ? 0.82 : 1.0);
                else if (p.y < 0.985) c = ax < 0.03 && p.z > 0.0 ? vec3(0.8, 0.6, 0.2) : oBoots * 0.8;   // cinturón y hebilla
                else if (oCut.w > 0.5 && abs(p.y - 1.27) < 0.035) c = oTop2;     // franja del pecho
                diffuseColor.rgb = c;
            }`);
    };
    mat.customProgramCacheKey = () => 'stf-ropa';
    mat.roughness = 0.85; mat.metalness = 0;
}
const col = (g, c) => { const n = g.attributes.position.count, a = new Float32Array(n * 3), k = new THREE.Color(c); for (let i = 0; i < n; i++) k.toArray(a, i * 3); g.setAttribute('color', new THREE.BufferAttribute(a, 3)); return g.index ? g.toNonIndexed() : g; };
const blob = (r, x, y, z, sx, sy, sz, c) => col(new THREE.IcosahedronGeometry(r, 2).scale(sx, sy, sz).translate(x, y, z), c);
const extraMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
const cache = new Map();   // (formas repetidas entre jugadores)
function headGeometry(style, hair, top) {
    const k = [style, hair, top].join();
    if (cache.has(k)) return cache.get(k);
    const l = [];
    if (style === 0) for (const [x, y, z, r] of [[0, 1.8, 0.02, 0.085], [0.055, 1.785, 0.05, 0.055], [-0.055, 1.785, 0.05, 0.055], [0, 1.76, -0.06, 0.085], [0.05, 1.8, -0.02, 0.06], [-0.05, 1.8, -0.02, 0.06]]) l.push(blob(r, x, y, z, 1, 0.8, 1, hair));   // corto y revuelto
    else if (style === 1) { l.push(blob(0.115, 0, 1.755, -0.012, 0.95, 0.8, 1.08, hair), blob(0.06, 0, 1.68, -0.13, 1, 1.5, 0.8, hair), blob(0.045, 0, 1.59, -0.15, 0.9, 1.6, 0.7, hair)); }   // coleta
    else if (style === 2) { l.push(col(new THREE.SphereGeometry(0.118, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(0.97, 0.88, 1.08).translate(0, 1.735, 0), top), col(new THREE.CylinderGeometry(0.085, 0.09, 0.014, 16).scale(1, 1, 1.05).translate(0, 1.742, 0.1), top)); }   // gorra
    else for (let i = 0; i < 6; i++) l.push(col(new THREE.ConeGeometry(0.035, 0.13, 6).rotateX(-0.9 + i * 0.0).translate(0, 0, 0).rotateX(0.9 - i * 0.36).translate(0, 1.83 - Math.abs(i - 1.5) * 0.017, 0.07 - i * 0.036), hair));   // cresta
    const g = mergeGeometries(l); cache.set(k, g); return g;
}
function packGeometry(kind, c, c2) {
    const k = ['m', kind, c, c2].join();
    if (cache.has(k)) return cache.get(k);
    const box = (w, h, d, x, y, z, cc) => col(new THREE.BoxGeometry(w, h, d, 2, 2, 2).translate(x, y, z), cc);
    const l = kind === 0
        ? [blob(0.17, 0, 1.24, -0.2, 0.95, 1.2, 0.62, c), blob(0.09, 0, 1.14, -0.29, 1.15, 0.8, 0.6, c2), box(0.24, 0.03, 0.05, 0, 1.36, -0.27, c2)]
        : [box(0.28, 0.34, 0.13, 0, 1.24, -0.19, c), box(0.2, 0.14, 0.05, 0, 1.16, -0.275, c2), col(new THREE.CylinderGeometry(0.055, 0.055, 0.34, 12).rotateZ(Math.PI / 2).translate(0, 1.45, -0.18), c2)];
    const g = mergeGeometries(l); cache.set(k, g); return g;
}

export function dress(root, tint, seed = 0) {
    const r = hashOf(seed + 1), pick = (l) => l[Math.floor(r() * l.length)];
    const top = new THREE.Color(tint), hsl = top.getHSL({}), top2 = new THREE.Color().setHSL(hsl.h, hsl.s * 0.7, hsl.l > 0.5 ? hsl.l * 0.45 : Math.min(0.9, hsl.l * 2 + 0.2));
    const skin = pick(SKIN), hair = pick(HAIR), pants = pick(PANTS), boots = pick(BOOTS), C = (c) => new THREE.Color(c);
    const u = { oTop: top, oTop2: top2, oSkin: C(skin), oHair: C(hair), oPants: C(pants), oBoots: C(boots), oCut: new THREE.Vector4(pick([0.36, 0.45, 0.66]), pick([0.67, 0.72, 2]), pick([0.14, 0.3, 0.38]), r() < 0.5 ? 1 : 0) };
    let skinned = null;
    root.traverse(o => { if (o.isSkinnedMesh) { skinned = skinned || o; o.material = o.material.clone(); o.material.color.set('#ffffff'); paint(o.material, u); } });
    if (!skinned) return;
    const put = (bone, geo) => {
        const i = skinned.skeleton.bones.findIndex(b => b.name === bone);
        if (i < 0) return;
        const m = new THREE.Mesh(geo, extraMat);
        // (la geometría está en la pose de reposo: la inversa del hueso la deja en su sitio)
        m.matrixAutoUpdate = false; m.matrix.copy(skinned.skeleton.boneInverses[i]).multiply(skinned.bindMatrix); m.castShadow = true;
        skinned.skeleton.bones[i].add(m);
    };
    put('Head', headGeometry(Math.floor(r() * 4), hair, '#' + top2.getHexString()));
    if (r() < 0.8) put('spine_03', packGeometry(r() < 0.5 ? 0 : 1, pick(PANTS), '#' + top.getHexString()));
}
