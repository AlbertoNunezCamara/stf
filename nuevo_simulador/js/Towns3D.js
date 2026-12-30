// Pueblos y puntos de interés generados proceduralmente para el visor 3D.
// Cada POI de CITY_AREAS tiene su propia "receta" (centro urbano, zona comercial, granja, aeródromo...)
// montada con un kit de piezas simples (cajas, tejados, cilindros...) que se dibujan con
// InstancedMesh, así que miles de piezas cuestan muy pocas llamadas de dibujo.
// Además cada pueblo genera un "plano de suelo" (calles, aceras, césped, piscinas, campos...)
// que Terrain3D pinta en la textura del terreno (ver getGroundPlan).
import { VIGIAS, CONSOLE_D } from './vigias.js';
import * as THREE from 'three';
import { fineShapes, newShapes, BEVEL, bevelMaterial, TRIM, ROOF_TILES } from './KitShapes.js';
import { foliageMaterial } from './Foliage3D.js';
import { attachTownModels, attachModelsNow } from './Models3D.js';
import { FURN_SETS, FURN_DIMS, FURN_COLORS, FURN_ROOMS, FURN_STYLE, FURN_CENTER } from './furnitureSets.js';
import { CITY_AREAS, SPOT_COORDS } from './constants_utils.js';
import { World, CRAG_RINGS } from './World.js';
import { addDoor, drawDoors, keepDoors, resetDoors } from './townDoors.js';
import { POI_VISUAL_SCALE, groundAt as terrainGroundAt, toWorldX as tWX, toWorldZ as tWZ } from './Terrain3D.js';

const PI = Math.PI;

// ---------- Kit de piezas ----------
export function makeGeometries() {
    const box = new THREE.BoxGeometry(1, 1, 1); box.translate(0, 0.5, 0);
    box.setAttribute('aStfBox', new THREE.Float32BufferAttribute(new Float32Array(box.attributes.position.count).fill(1), 1));   // (bisel en el shader)
    // (caras planas: cada una con su normal, sin calcularla en el shader, que en algún píxel salía inválida)
    const flat = (g) => { g = g.toNonIndexed(); g.computeVertexNormals(); return g; };
    const pyr = flat(new THREE.ConeGeometry(Math.SQRT1_2, 1, 4).rotateY(PI / 4).translate(0, 0.5, 0));
    // Prisma triangular (tejado a dos aguas): base 1×1 en XZ, cumbrera a lo largo de Z, altura 1
    const gable = flat(new THREE.CylinderGeometry(0.57735, 0.57735, 1, 3).rotateX(-PI / 2).scale(1, 1 / 0.866, 1).translate(0, 0.3333, 0));
    const cyl = new THREE.CylinderGeometry(0.5, 0.5, 1, 14); cyl.translate(0, 0.5, 0);
    const cylc = new THREE.CylinderGeometry(0.5, 0.5, 1, 20);
    const cone = new THREE.ConeGeometry(0.5, 1, 12); cone.translate(0, 0.5, 0);
    const sphere = new THREE.SphereGeometry(0.5, 14, 10);
    const dome = new THREE.SphereGeometry(0.5, 16, 8, 0, PI * 2, 0, PI / 2);
    const ico = new THREE.IcosahedronGeometry(0.5, 0);
    const rock = new THREE.DodecahedronGeometry(0.5, 0);
    // (de cerca, la versión fina: KitShapes.js)
    for (const [k, [g, d, r]] of Object.entries(fineShapes())) Object.assign({ box, cyl, cylc, cone, sphere, dome }[k].userData, { fine: g, split: [d, r] });
    return { ...newShapes(), box, pyr, gable, cyl, cylc, cone, sphere, dome, ico, rock, crag: cragGeometry(), frond: frondGeometry(), palmTrunk: palmTrunkGeometry() };
}
// Peñasco de base plana (caja unidad, apoyado en y = 0): tres anillos que se cierran hacia arriba, con las
// esquinas mordidas. El perfil (CRAG_RINGS, en World.js) es el mismo con el que se choca y se pisa
function cragGeometry() {
    const bite = [[0.94, 0.9, 0.97, 0.88, 0.95, 0.9, 1, 0.86], [0.9, 1, 0.88, 0.97, 0.9, 0.95, 0.88, 1], [0.95, 0.82, 1, 0.9, 0.84, 1, 0.9, 0.86]];
    const at = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]], pos = [];
    const rings = CRAG_RINGS.map(([r, y], n) => at.map(([x, z], i) => { const k = r / 2 * (n < 3 ? bite[n][i] : 1); return [x * k, y, z * k]; }));
    const quad = (a, b, c, d) => pos.push(...a, ...c, ...b, ...a, ...d, ...c);
    for (let n = 0; n < rings.length - 1; n++) for (let i = 0; i < 8; i++) { const j = (i + 1) % 8; quad(rings[n][i], rings[n][j], rings[n + 1][j], rings[n + 1][i]); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
    g.computeVertexNormals();
    return g;
}
// Hoja de palmera (en la caja unidad de la tabla que sustituye: largo en Z, sale de -Z): arco con el
// nervio alto, foliolos en pico y punta caída; las dos caras
function frondGeometry() {
    const pos = [], n = 9, put = (...v) => { for (const p of v) pos.push(...p); };
    const mid = (t) => [0, 0.5 + Math.sin(t * 2.4) * 3.2 - t * t * 5.5, -0.5 + t * 1.12];
    for (let k = 0; k < n; k++) {
        const t0 = k / n, t1 = (k + 1) / n, a = mid(t0), b = mid(t1), w = 0.95 * Math.sin(Math.min(1, t0 * 1.1 + 0.16) * Math.PI) + 0.05;
        for (const s of [-1, 1]) {
            const tip = [s * w, (a[1] + b[1]) / 2 - 1.5 * w, a[2] + 0.2];
            if (s > 0) put(a, b, tip, a, tip, b); else put(a, tip, b, a, b, tip);
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    // (normales hacia arriba por las dos caras: sin mitades negras)
    const nr = new Float32Array(pos.length); for (let i = 0; i < pos.length; i += 3) { const x = pos[i] * 0.45, l = Math.hypot(x, 1); nr[i] = x / l; nr[i + 1] = 1 / l; }
    g.setAttribute('normal', new THREE.BufferAttribute(nr, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3 * 2), 2));
    return g;
}
// Tronco de palmera: anillos escalonados, más gordo abajo
function palmTrunkGeometry() {
    const pts = [], n = 11;
    for (let k = 0; k < n; k++) { const r = 0.7 - 0.25 * Math.min(1, k / 7); pts.push(new THREE.Vector2(r * 0.86, k / n), new THREE.Vector2(r * 1.12, (k + 0.85) / n)); }
    return new THREE.LatheGeometry(pts, 10);
}

// Detalle de superficie en el shader (sin texturas que cargar), para que las cajas lisas no parezcan
// de plástico y peguen con el suelo y los árboles:
//  - variación suave de color (revoco, manchas) en coordenadas de mundo,
//  - sombra de contacto y algo de suciedad al pie de cada pieza (los primeros ~0,6 m),
//  - en los tejados (gable), hileras de tejas con un tono distinto cada una.
const SURF_GLSL = /* glsl */`
float stfHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float stfNoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(stfHash(i), stfHash(i + vec2(1, 0)), f.x), mix(stfHash(i + vec2(0, 1)), stfHash(i + vec2(1, 1)), f.x), f.y);
}`;

// ---------- Relieve (mapas de normales generados, sin descargas) ----------
// Cada clase de superficie tiene una textura de relieve repetible, en metros del mundo (PERIOD), que
// casa con el dibujo de color del shader: revoco con grano y desconchones, ladrillos con llaga
// hundida, tablas con junta y veta, y tejas con su escalón.
const RELIEF_PERIOD = { ashlar: [2.0, 1.0], wall: [2, 2], brick: [1.2, 1.0], wood: [2.0, 1.1], roof: [0.42, 0.64] };
const RELIEF_STRENGTH = { ashlar: 0.5, wall: 0.07, brick: 0.55, wood: 0.4, roof: 0.6 };
const reliefCache = {};
function rHash(x, y, s = 0) { const h = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return h - Math.floor(h); }
// Ruido de valor repetible con periodo p (enteros) en cada eje
function rNoise(x, y, px, py, s = 0) {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const h = (a, b) => rHash(((a % px) + px) % px, ((b % py) + py) % py, s);
    return (h(xi, yi) * (1 - u) + h(xi + 1, yi) * u) * (1 - v) + (h(xi, yi + 1) * (1 - u) + h(xi + 1, yi + 1) * u) * v;
}
function rFbm(x, y, px, py, oct, s = 0) {
    let a = 0, amp = 0.5, f = 1;
    for (let o = 0; o < oct; o++) { a += amp * rNoise(x * f, y * f, px * f, py * f, s + o); amp *= 0.5; f *= 2; }
    return a;
}
function reliefHeight(kind, u, v) {   // u, v en [0, 1): altura 0..1
    const sm = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    if (kind === 'brick') {
        const row = v * 4, ri = Math.floor(row), col = (u * 1.2 + (ri % 2) * 0.3) / 0.6, ci = Math.floor(col);
        const fr = row - ri, fc = col - ci;
        const e = Math.min(sm(0, 0.12, fr), sm(0, 0.12, 1 - fr), sm(0, 0.06, fc), sm(0, 0.06, 1 - fc));
        return 0.2 + 0.8 * e * (0.85 + 0.15 * rFbm(u * 24, v * 20, 24, 20, 3, ci + ri * 7)) - 0.05 * rHash(ci, ri, 3);
    }
    if (kind === 'ashlar') {
        // Sillares de 1 × 0,5 m a matajuntas, con la cara algo abombada y labrada
        const row = v * 2, ri = Math.floor(row), col = (u * 2 + (ri % 2) * 0.5), ci = Math.floor(col);
        const fr = row - ri, fc = col - ci;
        const e = Math.min(sm(0, 0.08, fr), sm(0, 0.08, 1 - fr), sm(0, 0.04, fc), sm(0, 0.04, 1 - fc));
        return 0.15 + 0.85 * e * (0.8 + 0.2 * rFbm(u * 30, v * 15, 30, 15, 3, ci + ri * 5));
    }
    if (kind === 'wood') {
        const row = v * 5, fr = row - Math.floor(row);
        const seam = Math.min(sm(0, 0.07, fr), sm(0, 0.04, 1 - fr));
        const grain = rFbm(u * 6, v * 90, 6, 90, 3, Math.floor(row));
        return 0.3 + 0.55 * seam + 0.15 * grain * seam;
    }
    if (kind === 'roof') {
        const row = v * 2, ri = Math.floor(row), fr = row - ri;
        const col = u + (ri % 2) * 0.5, fc = col - Math.floor(col);
        const gap = Math.min(sm(0, 0.05, fc), sm(0, 0.05, 1 - fc));
        // cada teja es más gruesa abajo (donde monta sobre la de debajo): escalón en fr = 0
        return (0.25 + 0.75 * (1 - fr) * sm(0, 0.08, fr)) * (0.6 + 0.4 * gap) + 0.05 * rFbm(u * 8, v * 12, 8, 12, 2, 5);
    }
    // Revoco: grano, ondulación suave y algún desconchón
    const base = rFbm(u * 8, v * 8, 8, 8, 4, 1) * 0.6 + rFbm(u * 40, v * 40, 40, 40, 2, 2) * 0.4;
    const chip = sm(0.72, 0.78, rFbm(u * 5, v * 5, 5, 5, 3, 9));
    return base * 0.8 - chip * 0.35;
}
function reliefTexture(kind) {
    if (reliefCache[kind]) return reliefCache[kind];
    const [pw, ph] = RELIEF_PERIOD[kind], res = 256, rx = res, ry = Math.max(64, Math.round(res * ph / pw / 8) * 8);
    const h = new Float32Array(rx * ry);
    for (let y = 0; y < ry; y++) for (let x = 0; x < rx; x++) h[y * rx + x] = reliefHeight(kind, x / rx, y / ry);
    const at = (x, y) => h[((y + ry) % ry) * rx + (x + rx) % rx];
    const data = new Uint8Array(rx * ry * 4), k = RELIEF_STRENGTH[kind] * 6;
    // (pendiente por metro: la textura mide pw × ph metros)
    const sx = k * rx / pw / 64, sy = k * ry / ph / 64;
    for (let y = 0; y < ry; y++) for (let x = 0; x < rx; x++) {
        const dx = (at(x + 1, y) - at(x - 1, y)) * sx, dy = (at(x, y + 1) - at(x, y - 1)) * sy;
        const l = Math.hypot(dx, dy, 1), o = (y * rx + x) * 4;
        data[o] = (-dx / l * 0.5 + 0.5) * 255; data[o + 1] = (-dy / l * 0.5 + 0.5) * 255; data[o + 2] = (1 / l * 0.5 + 0.5) * 255; data[o + 3] = 255;
    }
    const t = new THREE.DataTexture(data, rx, ry, THREE.RGBAFormat);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
    return (reliefCache[kind] = t);
}

// Acabado de las fachadas (las placas exteriores de shell, de 15 cm): cada casa el suyo, según su color. 0 tablas solapadas,
// 1 ladrillo pintado, 2 tablas de pie con listones, 3 revoco. Devuelve la inclinación (xy) y la luz (z) del relieve
const FACADE = /* glsl */`
int stfFacade(vec3 c, vec3 s) {
    float thin = min(s.x, s.z);
    if (thin < 0.14 || thin > 0.16 || s.y < 0.25) return -1;
    float h = stfHash(floor(c.rg * 90.0) + floor(c.b * 90.0) * 7.0), sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
    if (sat < 0.06) return h < 0.5 ? 1 : 3;   // (grises de ciudad: sin tablas)
    return h < 0.42 ? 0 : h < 0.68 ? 1 : h < 0.84 ? 2 : 3;
}
vec3 stfFacadeRelief(int k, vec2 p) {
    vec2 fw = max(fwidth(p), vec2(1e-4));
    if (k == 0) {
        float f = fract(p.y / 0.26), w = fw.y / 0.26, fade = 1.0 - smoothstep(0.25, 0.6, w);
        float lap = 1.0 - smoothstep(0.0, 0.07 + w, 1.0 - f), lip = 1.0 - smoothstep(0.0, 0.08 + w, f), t = stfHash(vec2(floor(p.y / 0.26), 3.0));
        return vec3(0.0, (-0.16 - 0.9 * lip) * fade, mix(1.0, (0.95 + 0.08 * t) * (1.0 - 0.42 * lap) * (1.0 + 0.10 * lip), fade));
    }
    if (k == 1) {
        float row = p.y / 0.2, col = p.x / 0.5 + mod(floor(row), 2.0) * 0.5; vec2 f = vec2(fract(col), fract(row)), w = fw / vec2(0.5, 0.2);
        float fade = 1.0 - smoothstep(0.25, 0.55, max(w.x, w.y)), t = stfHash(vec2(floor(row), floor(col)));
        vec2 e = vec2(0.045, 0.11) + w, a = 1.0 - smoothstep(vec2(0.0), e, f), b = 1.0 - smoothstep(vec2(0.0), e, 1.0 - f);
        float gap = max(max(a.x, b.x), max(a.y, b.y));
        return vec3((b.x - a.x) * 0.7 * fade, (b.y - a.y) * 0.7 * fade, mix(1.0, (0.88 + 0.17 * t) * (1.0 - 0.26 * gap), fade));
    }
    if (k == 2) {
        float f = fract(p.x / 0.5) * 0.5, w = fw.x, fade = 1.0 - smoothstep(0.12, 0.3, w);
        float l = 1.0 - smoothstep(0.0, 0.016 + w, abs(f - 0.02)), r = 1.0 - smoothstep(0.0, 0.016 + w, abs(f - 0.10)), sh = smoothstep(0.10, 0.11 + w, f) * (1.0 - smoothstep(0.11, 0.16 + w, f));
        return vec3((r - l) * 0.8 * fade, 0.0, mix(1.0, (1.0 - 0.3 * sh) * (f > 0.02 && f < 0.10 ? 1.05 : 0.98), fade));
    }
    return vec3(stfNoise(p * 2.6) - 0.5, stfNoise(p * 2.6 + 9.0) - 0.5, 1.0) * vec3(0.3, 0.3, 1.0);
}
`;
function surfaceDetail(mat, kind) {
    const rk = kind === 'room' ? 'wall' : kind, relief = reliefTexture(rk), period = RELIEF_PERIOD[rk];
    mat.userData.bevel = true;
    mat.onBeforeCompile = (sh) => {
        sh.uniforms.tStfRelief = { value: relief };
        sh.uniforms.uStfPeriod = { value: new THREE.Vector2(...period) };
        sh.vertexShader = sh.vertexShader
            .replace('#include <common>', '#include <common>\nattribute float aStfBox; attribute vec4 aStfCut; varying vec3 vStfW; varying vec3 vStfN; varying float vStfH; varying float vStfSize; varying vec3 vStfL; varying vec3 vStfS; varying vec3 vStfAx; varying vec3 vStfAy; varying vec3 vStfAz; varying float vStfBox;')
            .replace('#include <begin_vertex>', '#include <begin_vertex>\n' + BEVEL)
            .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
                {
                    mat4 stfM = modelMatrix;
                    #ifdef USE_INSTANCING
                    stfM = modelMatrix * instanceMatrix;
                    #endif
                    vStfW = (stfM * vec4(transformed, 1.0)).xyz;
                    vStfN = normalize(mat3(stfM) * objectNormal);
                    float sy = length(stfM[1].xyz);
                    vStfH = transformed.y * sy;                     // altura sobre la base de la pieza (m)
                    vStfSize = min(sy, max(length(stfM[0].xyz), length(stfM[2].xyz)));
                    // Bisel (solo las cajas): posición en la caja unidad, medidas y ejes en el mundo
                    vStfBox = aStfBox;
                    vStfL = transformed;
                    vStfS = vec3(length(stfM[0].xyz), sy, length(stfM[2].xyz));
                    vStfAx = normalize(stfM[0].xyz); vStfAy = normalize(stfM[1].xyz); vStfAz = normalize(stfM[2].xyz);
                }`);
        sh.fragmentShader = sh.fragmentShader
            .replace('#include <common>', '#include <common>\nvarying vec3 vStfW; varying vec3 vStfN; varying float vStfH; varying float vStfSize; varying vec3 vStfL; varying vec3 vStfS; varying vec3 vStfAx; varying vec3 vStfAy; varying vec3 vStfAz; varying float vStfBox;\nuniform sampler2D tStfRelief; uniform vec2 uStfPeriod;' + SURF_GLSL + (kind === 'wall' ? FACADE + 'int stfK = -1; vec3 stfRel = vec3(0.0, 0.0, 1.0);\n' : ''))
            // Aristas biseladas (de 6 cm en el mundo, aunque la caja esté escalada): cerca de una arista
            // la normal se inclina hacia la cara de al lado, y la luz dibuja el canto redondeado
            .replace('#include <normal_fragment_begin>', `#include <normal_fragment_begin>
                {
                    // Relieve: normal de la textura (u a lo largo de la cara, v hacia arriba por la cara)
                    vec3 Nw = normalize(vStfN), an = abs(Nw);
                    vec3 T, Bt; vec2 ruv;
                    if (${kind === 'roof' ? 'false' : 'an.y > 0.6'}) { T = vec3(1.0, 0.0, 0.0); Bt = vec3(0.0, 0.0, 1.0); ruv = vStfW.xz; }
                    else {
                        T = an.x > an.z ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0);
                        Bt = an.y > 0.999 ? vec3(0.0, 0.0, 1.0) : normalize(vec3(0.0, 1.0, 0.0) - Nw * Nw.y);
                        ruv = vec2(an.x > an.z ? vStfW.z : vStfW.x, vStfW.y);
                    }
                    vec3 tn = texture2D(tStfRelief, ruv / uStfPeriod).xyz * 2.0 - 1.0;
                    ${kind === 'roof' ? '' : 'if (an.y > 0.6) tn.xy *= 0.4;'}
                    tn.xy *= smoothstep(0.3, 1.2, vStfSize);   // (marcos, barandillas…: casi lisos)
                    ${kind === 'wall' ? `if (stfK >= 0) tn.xy += stfRel.xy;` : ''}
                    normal = normalize(mat3(viewMatrix) * normalize(T * tn.x + Bt * tn.y + Nw * tn.z));
                }
                if (vStfBox > 0.5) {
                    vec3 p = (vStfL - vec3(0.0, 0.5, 0.0)) * vStfS, hs = vStfS * 0.5;
                    vec3 d = hs - abs(p);
                    float r = min(0.11, 0.3 * min(vStfS.x, min(vStfS.y, vStfS.z)));
                    vec3 off = vec3(0.0);
                    // (la cara en la que estamos es el eje con d más pequeño: ese no cuenta)
                    float fx = step(d.x, min(d.y, d.z)), fy = step(d.y, min(d.x, d.z)) * (1.0 - fx), fz = 1.0 - min(1.0, fx + fy);
                    vec3 w = (1.0 - smoothstep(0.0, r, d)) * (1.0 - vec3(fx, fy, fz));
                    off = vStfAx * sign(p.x) * w.x + vStfAy * sign(p.y) * w.y + vStfAz * sign(p.z) * w.z;
                    // (los tramos de pared y de forjado (placas finas), van pegados unos a otros: sin bisel, que marcaría las juntas)
                    vec3 sz = vStfS; float thin = min(sz.x, min(sz.y, sz.z));
                    if (thin < 0.4 && sz.x + sz.y + sz.z - thin - max(sz.x, max(sz.y, sz.z)) > 0.6) r = 0.0;
                    if (r > 0.005) normal = normalize(normal + mat3(viewMatrix) * off * 0.9);
                }`)
            .replace('#include <color_fragment>', `#include <color_fragment>
                {
                    vec3 n = abs(vStfN);
                    vec2 uv = n.y > 0.6 ? vStfW.xz : (n.x > n.z ? vStfW.zy : vStfW.xy);
                    float big = stfNoise(uv * 0.35) * 0.55 + stfNoise(uv * 1.3) * 0.3 + stfNoise(uv * 4.0) * 0.15;   // manchas
                    float fine = stfNoise(uv * 14.0);                                     // grano
                    float v = 0.9 + 0.14 * big + 0.03 * (fine - 0.5);
                    ${kind === 'ashlar' ? `
                    if (n.y < 0.5) {
                        float along = n.x > n.z ? vStfW.z : vStfW.x;
                        float row = vStfW.y / 0.5;
                        float col = (along + mod(floor(row), 2.0) * 0.5) / 1.0;
                        float bv = stfHash(vec2(floor(row), floor(col)));
                        vec2 f = vec2(fract(col), fract(row));
                        vec2 fw = max(fwidth(vec2(col, row)), vec2(1e-4));
                        vec2 j = smoothstep(vec2(0.0), fw * 1.5 + vec2(0.012, 0.025), min(f, 1.0 - f));
                        float joint = 1.0 - j.x * j.y;
                        float fade = 1.0 - smoothstep(0.25, 0.5, max(fw.x, fw.y));
                        v *= mix(1.0, (0.9 + 0.14 * bv) * mix(1.0, 0.78, joint), fade);
                        if (vStfSize > 0.9) v *= mix(0.72, 1.0, smoothstep(0.0, 0.9, vStfH));
                    }` : kind === 'wood' ? `
                    // Madera: tablas horizontales de 0,22 m con su tono, juntas oscuras y veta alargada
                    if (n.y < 0.5) {
                        float along = n.x > n.z ? vStfW.z : vStfW.x;
                        float row = vStfW.y / 0.22;
                        float pv = stfHash(vec2(floor(row), floor((along + stfHash(vec2(floor(row), 7.0)) * 3.0) / 3.2)));
                        float fw = max(fwidth(row), 1e-4);
                        float seam = 1.0 - smoothstep(0.0, fw * 1.5 + 0.05, min(fract(row), 1.0 - fract(row)));
                        float grain = stfNoise(vec2(along * 1.2, vStfW.y * 22.0));
                        float fade = 1.0 - smoothstep(0.3, 0.6, fw);
                        v *= mix(1.0, (0.82 + 0.24 * pv) * (0.92 + 0.1 * grain) * (1.0 - 0.38 * seam), fade);
                        if (vStfSize > 0.9) v *= mix(0.72, 1.0, smoothstep(0.0, 0.8, vStfH));
                    } else v *= 0.9 + 0.12 * stfNoise(vStfW.xz * vec2(1.0, 18.0));` : kind === 'brick' ? `
                    // Ladrillo: hileras de 0,25 m a matajuntas, cada pieza con su tono y llagas claras
                    // (las juntas se difuminan de lejos para que no haga muaré)
                    if (n.y < 0.5) {
                        float along = n.x > n.z ? vStfW.z : vStfW.x;
                        float row = vStfW.y / 0.25;
                        float col = (along + mod(floor(row), 2.0) * 0.3) / 0.6;
                        float bv = stfHash(vec2(floor(row), floor(col)));
                        vec2 f = vec2(fract(col), fract(row));
                        vec2 fw = max(fwidth(vec2(col, row)), vec2(1e-4));
                        vec2 j = smoothstep(vec2(0.0), fw * 1.5 + vec2(0.03, 0.06), min(f, 1.0 - f));
                        float mortar = 1.0 - j.x * j.y;
                        float fade = 1.0 - smoothstep(0.25, 0.5, max(fw.x, fw.y));
                        v *= mix(1.0, (0.84 + 0.22 * bv) * mix(1.0, 1.45, mortar), fade);
                        float foot = smoothstep(0.0, 0.65, vStfH);
                        if (vStfSize > 0.9) v *= mix(0.74, 1.0, foot);
                    }` : kind === 'roof' ? `
                    // Tejas: hileras a lo largo de la pendiente, cada teja con su tono
                    float along = (abs(vStfN.x) > abs(vStfN.z) ? vStfW.z : vStfW.x);
                    float row = vStfW.y / 0.32;
                    float tile = (along + mod(floor(row), 2.0) * 0.21) / 0.42;
                    float tv = stfHash(vec2(floor(row), floor(tile)));
                    float gap = smoothstep(0.0, 0.12, fract(row)) * (0.82 + 0.18 * smoothstep(0.0, 0.06, min(fract(tile), 1.0 - fract(tile))));
                    v *= (0.86 + 0.16 * tv) * (0.72 + 0.28 * gap);` : `
                    ${kind === 'wall' ? `#if defined(USE_INSTANCING_COLOR) || defined(USE_COLOR)
                    if (n.y < 0.5) stfK = stfFacade(vColor.rgb, vStfS);
                    #endif
                    if (stfK >= 0) { stfRel = stfFacadeRelief(stfK, vec2(n.x > n.z ? vStfW.z : vStfW.x, vStfW.y)); v *= stfRel.z; }` : ''}
                    // Pie de las piezas grandes y verticales: sombra de contacto y suciedad
                    if (vStfSize > 0.9 && n.y < 0.5) {
                        float foot = smoothstep(0.0, 1.1, vStfH + 0.25 * (stfNoise(uv * vec2(2.0, 0.5)) - 0.5));
                        v *= mix(0.66 + 0.1 * fine, 1.0, foot);
                        // churretes: vetas verticales suaves que bajan desde arriba
                        float streak = stfNoise(vec2((n.x > n.z ? vStfW.z : vStfW.x) * 3.0, vStfW.y * 0.15));
                        v *= 1.0 - 0.13 * smoothstep(0.52, 0.85, streak);
                        // brochazos: paños de pintura algo más clara o más apagada, y rodales gastados donde asoma el revoco
                        float coat = stfNoise(uv * vec2(0.55, 0.9) + 17.3), worn = stfNoise(uv * 0.8 + 41.0) * 0.6 + stfNoise(uv * 5.0) * 0.4;
                        v *= 0.93 + 0.13 * smoothstep(0.42, 0.58, coat);
                        diffuseColor.rgb = mix(diffuseColor.rgb, mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), vec3(0.62, 0.58, 0.50), 0.45), 0.42 * smoothstep(0.66, 0.70, worn) * smoothstep(0.03, 0.22, dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))));
                    }`}
                    ${kind === 'room' ? `
                    if (vStfN.y > 0.6 && diffuseColor.r > diffuseColor.b * 1.35 && diffuseColor.r > diffuseColor.g) {   // suelo de madera: tablas anchas
                        float row = vStfW.x / 0.5, fw = max(fwidth(row), 1e-4), len = vStfW.z / 2.4 + stfHash(vec2(floor(row), 3.0));
                        float seam = 1.0 - smoothstep(0.0, fw * 1.5 + 0.035, min(fract(row), 1.0 - fract(row)));
                        seam = max(seam, 1.0 - smoothstep(0.0, fwidth(len) * 1.5 + 0.008, min(fract(len), 1.0 - fract(len))));
                        v *= (0.86 + 0.24 * stfHash(vec2(floor(row), floor(len)))) * (1.0 - 0.35 * seam * (1.0 - smoothstep(0.3, 0.6, fw)));
                    }` : ''}
                    // (albedo algo más bajo: con el sol fuerte las paredes claras salían quemadas, sin detalle)
                    diffuseColor.rgb *= v * ${kind === 'roof' ? '1.05' : '0.96'};
                    ${kind === 'roof' ? 'if (vStfN.y < -0.5) diffuseColor.rgb = vec3(0.8, 0.76, 0.66);   // (por debajo, el techo de la última planta: yeso)' : ''}
                    // Colores algo más vivos y cantos aclarados, como pintados a mano
                    diffuseColor.rgb = max(vec3(0.0), mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), diffuseColor.rgb, 1.18));
                    if (vStfBox > 0.5) {
                        vec3 dE = vStfS * 0.5 - abs((vStfL - vec3(0.0, 0.5, 0.0)) * vStfS);
                        float lo = min(dE.x, min(dE.y, dE.z)), hi = max(dE.x, max(dE.y, dE.z)), md = dE.x + dE.y + dE.z - lo - hi;
                        float tk = min(vStfS.x, min(vStfS.y, vStfS.z)), wd = min(0.09, tk * 0.3);
                        bool slab = tk < 0.4 && vStfS.x + vStfS.y + vStfS.z - tk - max(vStfS.x, max(vStfS.y, vStfS.z)) > 0.6;
                        if (!slab) diffuseColor.rgb *= 1.0 + 0.22 * (1.0 - smoothstep(wd * 0.4, wd, md));
                    }
                }`);
        // Interiores: la luz que rebota en la sala (sin ella los techos cogían el verde de la hierba)
        if (kind === 'room' || kind === 'roof') sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
                totalEmissiveRadiance += diffuseColor.rgb * (vStfN.y < -0.5 ? vec3(0.62, 0.57, 0.5) : ${kind === 'roof' ? 'true ? vec3(0.0) : ' : ''} vStfN.y > 0.5 ? vec3(0.14, 0.12, 0.1) : vec3(0.3, 0.27, 0.23));`);
    };
    mat.customProgramCacheKey = () => 'stf-surf-' + kind;
    return mat;
}

function makeMaterials() {
    return {
        std: surfaceDetail(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.82, metalness: 0 }), 'wall'),
        wood: surfaceDetail(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.88, metalness: 0 }), 'wood'),
        room: surfaceDetail(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, metalness: 0, envMapIntensity: 0.35 }), 'room'),
        ashlar: surfaceDetail(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.88, metalness: 0 }), 'ashlar'),
        brick: surfaceDetail(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.9, metalness: 0 }), 'brick'),
        roof: surfaceDetail(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.78, metalness: 0 }), 'roof'),
        flat: bevelMaterial(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.8 }), 'flat'),
        leaf: bevelMaterial(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85 }), 'leaf'),
        follaje: foliageMaterial('round'),
        glass: new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.08, metalness: 0.6, envMapIntensity: 1.4 }),
        metal: bevelMaterial(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.45, metalness: 0.7 }), 'metal'),
        lamp: bevelMaterial(new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#fff1c1', emissiveIntensity: 1.2 }), 'lamp'),
        neon: new THREE.MeshBasicMaterial({ color: '#ffffff' }),
        water: new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.88 }),
        // Cristal de las ventanas de los interiores: se ve (y se dispara) a través
        pane: new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.05, metalness: 0.3, transparent: true, opacity: 0.2, depthWrite: false }),
    };
}

const BRICK_COLORS = new Set(['#8a4b38', '#9c5a43', '#7a3f31', '#a8664b', '#6f4a3b']);   // (= PAL.brick)
const ASHLAR_COLORS = new Set(['#d9d0bc', '#cfc5ae', '#c4b9a3', '#e2dccd', '#b9b2a4', '#8c8578', '#7d776c',
    '#8d9299', '#9da3ab', '#747a83']);   // (piedra de los bloques clásicos)
const WOOD_COLORS = new Set(['#8b5a2b', '#a0522d', '#6b4226', '#7a4b2a', '#a16207', '#3f2a1d']);   // (PAL.wood y maderas sueltas)
class Kit {
    constructor() { this.items = new Map(); }
    // tone (-1..1): matiz propio de cada edificio, para que dos casas con el mismo color de paleta
    // no salgan idénticas (solo se aplica a los materiales opacos, ver build)
    // nr: la pieza no cuenta para la rejilla física de World (interiores: su física son las piezas de MAP)
    // piece: pieza física (de MAP) a la que pertenece; si se rompe, se oculta (ver setPieceVisible)
    add(type, mat, x, y, z, sx, sy, sz, color, ry = 0, rx = 0, rz = 0, tone = 0, nr = false, piece = null) {
        if (mat === 'std' && (type === 'box' || type === 'caja' || type === 'cuna')) {   // (fachadas de ladrillo y de madera: con hileras / tablas)
            if (BRICK_COLORS.has(color)) mat = 'brick';
            else if (ASHLAR_COLORS.has(color)) mat = 'ashlar';
            else if (WOOD_COLORS.has(color)) mat = 'wood';
        }
        const key = type + '|' + mat;
        if (!this.items.has(key)) this.items.set(key, []);
        const a = [x, y, z, sx, sy, sz, color, rx, ry, rz, tone, nr, piece];
        if (CUR_MDL) { a.mdl = CUR_MDL; a.mdlK = CUR_MDLK; }   // (pieza con su propio modelo: Models3D, Furniture3D)
        if (CUR_DOOR) a.door = { inward: CUR_DOOR.inward, leaf: CUR_DOOR.leaf, main: !!CUR_DOOR.main };   // (hoja de puerta: doorLeaves)
        this.items.get(key).push(a);
    }
    count() { let n = 0; for (const l of this.items.values()) n += l.length; return n; }
    // Una InstancedMesh por tipo|material y trozo de mapa de CHUNK m, para que funcione el recorte por
    // frustum (una sola malla para todo el mapa nunca se recorta). Las piezas pequeñas van aparte y se
    // ocultan de lejos (userData.cullDist, ver FpsMeter.js).
    build(scene, shared = null) {
        const CHUNK = 160, SMALL = 3, CULL_SMALL = 240, CULL_DETAIL = 420;
        const geos = shared?.geos || makeGeometries(), mats = shared?.mats || makeMaterials();
        const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ');
        const p = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();
        // (enlaces que siguen valiendo: mallas de otra vista que sigue montada, o de esta construcción)
        const fresh = new Set(), live = (u) => u[0].parent || fresh.has(u[0]);
        // (las puertas son las de lo que se dibuja ahora: el editor rehace los elementos con copias)
        for (const l of this.items.values()) if (l.some(it => it.door && it[12])) { keepDoors(); break; }
        for (const [key, all] of this.items) {
            const [type, mat] = key.split('|');
            const chunks = new Map();
            for (const it of all) {
                const small = Math.max(it[3], it[4], it[5]) < SMALL;
                const ck = Math.floor(it[0] / CHUNK) + ',' + Math.floor(it[2] / CHUNK) + (small ? 's' : '');
                if (!chunks.has(ck)) chunks.set(ck, []);
                chunks.get(ck).push(it);
            }
            const toned = mat === 'std' || mat === 'room' || mat === 'flat' || mat === 'metal' || mat === 'brick' || mat === 'wood' || mat === 'ashlar';
            for (const [ck, list] of chunks) {
                const mesh = new THREE.InstancedMesh(geos[type], (type === 'gable' && mat === 'std' && mats.roof) || mats[mat], list.length);
                mesh.userData.items = list;   // (el editor sabe qué elemento ha pulsado: it.el)
                fresh.add(mesh);
                list.forEach((it, k) => {
                    const [x, y, z, sx, sy, sz, color, rx, ry, rz, tone, nr, piece] = it;
                    e.set(rx, ry, rz);
                    q.setFromEuler(e);
                    m4.compose(p.set(x, y, z), q, s.set(sx, sy, sz));
                    mesh.setMatrixAt(k, m4);
                    // Objetos rompibles (World.js): sus instancias en TODAS las vistas que hay (el
                    // simulador tiene la de espectador y la del jugador a la vez); si ya está roto, oculto
                    if (it.prop) {
                        const v = [mesh, k];
                        it.vis = (it.vis || []).filter(live);
                        it.vis.push(v);
                        if (it._ob && !it._ob.alive) { v.orig = Float32Array.from(m4.elements); mesh.setMatrixAt(k, ZERO_M4); }
                    }
                    if (it.door) {
                        it.door.v = (it.door.v || []).filter(live);
                        it.door.v.push([mesh, k]);
                        addDoor(it);
                    }
                    if (piece) {
                        const v = [mesh, k, null];
                        piece._vis = (piece._vis || []).filter(live);
                        piece._vis.push(v);
                        piece._setVis = setPieceVisible;
                        if (piece.hp <= 0) { v[2] = m4.clone(); mesh.setMatrixAt(k, ZERO_M4); }
                    }
                    c.set(color);
                    if (toned && tone) c.offsetHSL(tone * 0.012, tone * 0.05, tone * 0.045);
                    mesh.setColorAt(k, c);
                });
                mesh.computeBoundingSphere();
                if (ck.endsWith('s')) mesh.userData.cullDist = mat === 'glass' || mat === 'neon' || mat === 'lamp' ? CULL_DETAIL : CULL_SMALL;
                mesh.castShadow = mat !== 'water' && mat !== 'neon' && mat !== 'lamp' && mat !== 'glass' && mat !== 'pane' && !TRIM.has(type);
                mesh.receiveShadow = mat !== 'neon';
                scene.add(mesh);
            }
        }
    }
}

// Muestra u oculta lo que se dibuja de una pieza de los edificios (pared rota, vuelta a montar)
const ZERO_M4 = new THREE.Matrix4().makeScale(0, 0, 0);
function setPieceVisible(q, on) {
    for (const v of q._vis || []) {
        const [mesh, k] = v;
        if (!on) {
            if (!v[2]) { v[2] = new THREE.Matrix4(); mesh.getMatrixAt(k, v[2]); }
            mesh.setMatrixAt(k, ZERO_M4);
        } else if (v[2]) mesh.setMatrixAt(k, v[2]);
        mesh.instanceMatrix.needsUpdate = true;
    }
}

// ---------- Puertas que se abren y cierran ----------
// Cada hoja es una caja del kit (it.door = { inward, v: [[mesh, k]...] }) que se dibuja cerrada en el hueco de su
// pared. Cómo se abren, chocan y suenan está en townDoors.js (sin gráficos: vale también en un hilo); aquí, dibujarlas
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
drawDoors((it, x, z, a) => {
    if (!it.door.v || !it.door.v.length) return;
    _m4.compose(_p.set(x, it[1], z), _q.setFromAxisAngle(_up, a), _s.set(it[3], it[4], it[5]));
    for (const [mesh, i] of it.door.v) { mesh.setMatrixAt(i, _m4); mesh.instanceMatrix.needsUpdate = true; }
});

// ---------- Plano del suelo ----------
// Lista de figuras planas { t: 'rect'|'circle'|'ring', x, y (mapa), w, h (metros), r (giro), c, lw }
// que Terrain3D dibuja sobre la textura del terreno, en el orden en que se añaden.
let groundPlan = [];
let CUR_MDLK = 1;
let CUR_DOOR = null;   // hoja de puerta de la próxima caja ({ inward }: ver doorLeaves)
let CUR_MDL = null;   // modelo de la próxima caja (una pieza de un conjunto de FURN_SETS)
export const getGroundPlan = () => groundPlan;
// Piezas por POI de la última generación (para revisar el presupuesto de instancias)
export const townStats = {};

let ENV = null; // { S, toWorldX, toWorldZ, groundAt } de la generación en curso
let MAP = null; // interiores de la generación en curso: { pieces, indoor } (ver shell)

// Cuadrícula de las construcciones de los jugadores (Builds.js: TILE = 0,5 u. de mapa = 4 m, LEVEL_H = 4 m).
// Las paredes de los edificios caen sobre sus líneas y cada planta mide lo que una pared.
const CELL = 4, WALL_H = 4, HALF_WALL = 2;
// Vida de las piezas de los edificios (como las de los jugadores: Builds.BUILD_MATS)
const PIECE_HP = { wood: 150, stone: 300, metal: 500 };
const gridLen = (v) => Math.max(CELL, Math.round(v / CELL) * CELL);

// Devuelve una función "b(tipo, dx, dy, dz, sx, sy, sz, color, opts)" en el sistema local de un
// edificio (origen en el mapa (mx, my), suelo gy, girado rot alrededor de Y; +Z local = fachada
// principal). b.g(t, dx, dz, w, d, color, opts) pinta el suelo en ese mismo sistema local.
function anchor(kit, mx, my, gy, rot) {
    let c = Math.cos(rot), s = Math.sin(rot);
    const S = ENV.S;
    let wx = ENV.toWorldX(mx), wz = ENV.toWorldZ(my);
    const tone = Math.sin(mx * 127.1 + my * 311.7) * 43758.5453 % 1;
    const b = (type, dx, dy, dz, sx, sy, sz, color, o = {}) =>
        kit.add(type, o.mat || 'std', wx + dx * c + dz * s, gy + dy, wz - dx * s + dz * c, sx, sy, sz, color, rot + (o.ry || 0), o.rx || 0, o.rz || 0, tone, !!o.nr, o.piece || null);
    b.g = (t, dx, dz, w, d, color, o = {}) =>
        groundPlan.push({ t, x: mx + (dx * c + dz * s) / S, y: my + (-dx * s + dz * c) / S, w, h: d, r: rot + (o.ry || 0), c: color, lw: o.lw, ...(o.decal ? { decal: 1 } : {}), ...(o.glow ? { glow: 1 } : {}), ...(o.tex != null ? { tex: o.tex } : {}) });
    // Punto local -> coordenadas de mapa, altura del suelo del edificio y si ya está en la cuadrícula
    let fitted = false;
    b.toMap = (dx, dz) => [(wx + dx * c + dz * s - ENV.toWorldX(0)) / S, (wz - dx * s + dz * c - ENV.toWorldZ(0)) / S];
    b.base = () => gy;
    b.isFit = () => fitted;
    // Encaja el edificio en la cuadrícula de construcción de los jugadores: gira a múltiplos de 90°,
    // redondea la huella (w × d, centrada en el punto local ox, oz) a casillas enteras y desplaza el
    // origen (≤ media casilla) para que las paredes caigan sobre las líneas de la cuadrícula.
    // Hay que llamarla antes de añadir piezas. Devuelve [w, d] ya redondeados.
    b.fit = (w, d, ox = 0, oz = 0) => {
        rot = Math.round(rot / (PI / 2)) * (PI / 2);
        c = Math.round(Math.cos(rot)); s = Math.round(Math.sin(rot));
        w = gridLen(w); d = gridLen(d);
        const ex = c ? w : d, ez = c ? d : w;
        const cx = wx + ox * c + oz * s, cz = wz - ox * s + oz * c;
        const gx0 = ENV.toWorldX(0), gz0 = ENV.toWorldZ(0);
        const snap = (v, e, g0) => { const off = (e / CELL) % 2 ? CELL / 2 : 0; return g0 + off + Math.round((v - g0 - off) / CELL) * CELL; };
        wx += snap(cx, ex, gx0) - cx; wz += snap(cz, ez, gz0) - cz;
        mx = (wx - gx0) / S; my = (wz - gz0) / S;
        fitted = true;
        return [w, d];
    };
    return b;
}

// Sub-sistema escalado en horizontal (posiciones y tamaños en x/z por k; las alturas no cambian)
function scaleSub(b, k) {
    if (k === 1) return b;
    const r = (type, x, y, z, sx, sy, sz, color, o) => b(type, x * k, y, z * k, sx * k, sy, sz * k, color, o);
    for (const key of Object.keys(b)) r[key] = b[key];
    r.g = (t, x, z, w, d, color, o) => b.g(t, x * k, z * k, w * k, d * k, color, o);
    return r;
}
// Sub-sistema local dentro de otro (desplazado ox, oz, elevado oy y girado ry)
function sub(b, ox, oz, ry = 0, oy = 0) {
    const c = Math.cos(ry), s = Math.sin(ry);
    const f = (type, dx, dy, dz, sx, sy, sz, color, o = {}) =>
        b(type, ox + dx * c + dz * s, dy + oy, oz - dx * s + dz * c, sx, sy, sz, color, { ...o, ry: ry + (o.ry || 0) });
    f.g = (t, dx, dz, w, d, color, o = {}) => b.g(t, ox + dx * c + dz * s, oz - dx * s + dz * c, w, d, color, { ...o, ry: ry + (o.ry || 0) });
    f.fit = (w, d) => [gridLen(w), gridLen(d)]; // dentro de otra pieza no se recoloca
    f.toMap = (dx, dz) => b.toMap(ox + dx * c + dz * s, oz - dx * s + dz * c);
    f.base = () => b.base() + oy;
    // Solo encaja en la cuadrícula si el desplazamiento es de casillas enteras y sin giro raro
    f.isFit = () => b.isFit() && Math.abs(Math.sin(ry * 2)) < 1e-6;
    return f;
}

const pick = (rng, arr) => arr[Math.floor(rng() * arr.length)];
// Aleatorio propio de un sitio del mapa, para detalles: no gasta el rng del pueblo (si lo gastara,
// cambiaría el reparto de lo que viene después y las ediciones guardadas en el editor dejarían de encajar)
function localRng(b, salt = 0) {
    const [mx, my] = b.toMap ? b.toMap(0, 0) : [0, 0];
    let seed = (Math.abs(Math.floor(mx * 7919 + my * 104729 + salt * 31337)) % 2147483646) + 1;
    return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
}
const OPP = { E: 'O', O: 'E', S: 'N', N: 'S' };   // (lados de un tejado en rampa: ver shell)
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ---------- Paletas ----------
const PAL = {
    walls: ['#f5e6c8', '#e8d5b0', '#d6e4f0', '#f0d0c0', '#e5e7eb', '#fde68a', '#bfdbfe', '#fecaca', '#d9f99d'],
    roofs: ['#b33a3a', '#8b3a1a', '#3b5b92', '#4d6b2f', '#7c2d12', '#475569', '#5b4636'],
    wood: ['#8b5a2b', '#a0522d', '#6b4226', '#7a4b2a'],
    adobe: ['#d9a066', '#e0b07a', '#c98b53', '#ebc48f'],
    concrete: ['#9ca3af', '#cbd5e1', '#a8a29e', '#d6d3d1', '#94a3b8', '#e7e5e4'],
    cars: ['#dc2626', '#2563eb', '#f8fafc', '#111827', '#facc15', '#16a34a', '#9ca3af', '#ea580c', '#0e7490', '#7c3aed'],
    signs: ['#f43f5e', '#22d3ee', '#a3e635', '#facc15', '#c084fc', '#fb923c'],
    awnings: ['#dc2626', '#16a34a', '#2563eb', '#f59e0b', '#db2777', '#0d9488', '#7c3aed', '#ea580c'],
    glass: '#6e9cc4',
    glassDark: '#33506e',
    brick: ['#8a4b38', '#9c5a43', '#7a3f31', '#a8664b', '#6f4a3b'],
    city: ['#5f6f86', '#6d7c8f', '#8a96a3', '#4f5d70', '#9aa5b1', '#b5ae9f'],
    stucco: ['#f4e3c1', '#efd2b0', '#e9c9a4', '#f2dccb', '#e6e1d3', '#d9e2e8', '#f1d9a8', '#e7c8b8', '#cfe0d4'],
    posh: ['#f8fafc', '#fef3c7', '#f5f5f4', '#fdf2f8', '#ecfeff'],
    spooky: ['#3f3a45', '#4a4038', '#36404a', '#4b4453', '#2f3a33', '#433b35'],
    autumn: ['#f59e0b', '#ea8a18', '#f6b13b', '#d9771b'],
    leaves: ['#4f9e3a', '#5cae45', '#3f8a35', '#6aa84f'],
    containers: ['#dc2626', '#2563eb', '#16a34a', '#f59e0b', '#7c3aed', '#0891b2', '#ea580c', '#9f1239', '#475569'],
};
// Colores del suelo pintado
const DECAL = { decal: true };   // marcas como pintura en 3D (nítidas), no en la textura del terreno
const hedgeBox = (b, x, y, z, w, h, d) => {   // seto recortado, en tramos de unos 2 m
    const n = Math.max(1, Math.round(w / 2)), m = Math.max(1, Math.round(d / 2));
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) b('seto', x + ((i + 0.5) / n - 0.5) * w, y, z + ((j + 0.5) / m - 0.5) * d, w / n * 1.03, h, d / m * 1.03, '#ffffff', { mat: 'follaje' });
};
const GC = {
    asphalt: '#575b61', asphaltDark: '#4a4e54', sidewalk: '#cbc6ba', curb: '#e4e0d6', dash: '#f1eee4', yellow: '#e8c547',
    paving: '#b5afa3', pavingDark: '#9d978c', pavingWarm: '#c4b49a', tiles: '#d6cfc0',
    lawn: '#62b243', lawnDark: '#4f9a35', hedge: '#2f6b2a', dirt: '#9c7b55', dirtDark: '#86683f', gravel: '#bdb5a5',
    sand: '#ebd3a0', sandDark: '#d9b77c', snowPath: '#cfd7e0', snowPacked: '#e2e8ee', pool: '#38bdf8', poolDeck: '#e7e5e4',
    water: '#3b82a6', red: '#b23a2c', white: '#f4f4f0', salt: '#f3f4f6', saltPan: '#bfdbe8',
};

// ---------- Utilidades de fachada ----------
// Interior que se ve a través de algunas ventanas: cortinas, persianas bajadas o luz cálida
const CURTAINS = ['#f1e4c6', '#e9d5ff', '#fecdd3', '#d9f99d', '#bae6fd', '#fde68a', '#e7e5e4'];

// Tejado a dos aguas sobre una planta W (x local) × D (z local), cumbrera a lo largo de x
// (o.ridge 'x', por defecto) o de z. Además del prisma: hiladas de teja, remate de cumbrera, tablas
// de alero y de los piñones (o.plain: solo el prisma). Es rompible: un objeto 'roof' (ver asProp).
// (La pieza 'gable' tiene la cumbrera en su z y no cambia ancho y fondo al girarla: aquí se hace bien)
const shade = (hex, f) => {
    const n = parseInt(hex.slice(1), 16), c = (v) => Math.max(0, Math.min(255, Math.round(v * f)));
    return '#' + ((1 << 24) | (c(n >> 16 & 255) << 16) | (c(n >> 8 & 255) << 8) | c(n & 255)).toString(16).slice(1);
};
function gableRoof(b, x, y, z, W, H, D, color, o = {}) {
    const alongX = (o.ridge || 'x') === 'x';
    const span = alongX ? D : W, len = alongX ? W : D, ry = alongX ? PI / 2 : 0, M = o.mat || 'flat';
    // marco del prisma (cumbrera en z) -> local del edificio
    const put = (type, px, py, pz, sx, sy, sz, c, rz = 0, nr = false) =>
        b(type, alongX ? x + pz : x + px, py, alongX ? z - px : z + pz, sx, sy, sz, c, { mat: M, ry, rz, nr });
    put('gable', 0, y, 0, span, H, len, color);
    // Forma del tejado en el mundo para pisarlo (World.solidSurfaceAt): la de la pieza recién puesta
    // [x, y, z, ancho, alto, largo, ..., ry]
    const list = KIT && KIT.items.get('gable|' + M), it = list && list[list.length - 1];
    if (it && !o.plain) it.roof = { x: it[0], y: it[1], z: it[2], span: it[3], H: it[4], len: it[5], ry: it[8] };
    if (o.plain) return;
    // Nieve en lo alto (es parte del mismo tejado: se rompe con él)
    // (misma pendiente, 0,15 m por encima del faldón y de las hiladas: sin parpadeo)
    if (o.snow) put('gable', 0, y + H * 0.42 + 0.15, 0, span * 0.58, H * 0.58, len + 0.1, o.snow);
    const a = Math.atan2(H, span / 2), L = Math.hypot(span / 2, H);
    const dark = shade(color, 0.8), trim = o.trim || shade(color, 0.58);
    // Hiladas de teja (listones un poco más oscuros a lo largo del faldón)
    const n = Math.max(2, Math.round(L / 0.7));
    for (const sd of [-1, 1]) for (let k = 1; k <= n; k++) {
        const t = (k - 0.35) / n * L;
        put('box', sd * (t * Math.cos(a) + 0.03 * Math.sin(a)), y + H - t * Math.sin(a) + 0.03 * Math.cos(a), 0, 0.14, 0.05, len + 0.02, dark, -sd * a, true);
    }
    if (o.tiles !== false && M !== 'metal') for (const sd of [0, PI]) tileRows(b, x, y + H, z, ry + sd, a, L, () => len, color, o.snow ? L * 0.6 : 0);
    if (o.tiles !== false) for (const sd of [-1, 1]) b('canalon', alongX ? x : x + sd * (span / 2 + 0.1), y - 0.12, alongX ? z + sd * (span / 2 + 0.1) : z, len + 0.1, 0.2, 0.2, trim, { mat: 'metal', ry: alongX ? 0 : PI / 2, nr: true });
    // Remate de la cumbrera, tablas de alero y de los piñones
    put('box', 0, y + H - 0.12, 0, 0.42, 0.24, len + 0.14, trim, 0, true);
    for (const sd of [-1, 1]) put('box', sd * (span / 2 - 0.03), y - 0.2, 0, 0.12, 0.26, len + 0.06, trim, 0, true);
    for (const e of [-1, 1]) for (const sd of [-1, 1]) put('box', sd * span / 4, y + H / 2 - 0.12, e * (len / 2 + 0.04), L + 0.12, 0.18, 0.09, trim, -sd * a, true);
}

// Chimenea en el tejado: desde el suelo del desván hasta pasar de la cumbrera (attic: lo que sube el tejado; sin desván, alto)
function chimney(b, x, y, z, w, attic, alto, color) {
    const H = attic ? Math.max(attic + 1, 3.4) : alto;
    b('box', x, y + 0.2, z, w, H - 0.2, w, color);
    b('box', x, y + H, z, w + 0.24, 0.24, w + 0.24, shade(color, 1.12));
    for (const s of [-1, 1]) b('cyl', x + s * w * 0.22, y + H + 0.2, z, w * 0.32, 0.4, w * 0.32, '#8a5a44');
}
// Viga de p a q ([x, y, z]), en el plano x-y o en el y-z
function beam(b, p, q, w, t, color, o = {}) {
    const dx = q[0] - p[0], dy = q[1] - p[1], dz = q[2] - p[2], L = Math.hypot(dx, dy, dz);
    b('box', p[0], p[1], p[2], w, L + 0.06, t, color, { nr: true, ...o, ...(Math.abs(dx) > Math.abs(dz) ? { rz: Math.atan2(-dx, dy) } : { rx: Math.atan2(dz, dy) }) });
}
// Remate tallado que se enrosca en espiral hacia delante (sg: hacia +z o -z). Es la marca de la aldea: proa, piñones y piedras
function curl(b, x, y, z, sg, s, w, color, o = {}) {
    let p = [x, y, z];
    for (let k = 1; k <= 13; k++) {
        const a = -0.35 + k * 0.5, r = s * (1 - k * 0.062), q = [x, y + s * 0.35 + Math.sin(a) * r, z + sg * (s * 0.95 - Math.cos(a) * r)];
        beam(b, p, q, w, w * (1.15 - k * 0.045), color, o);
        p = q;
    }
}
// Tejado de paja gruesa: tongadas solapadas de largo desigual, cumbrera de haces atados y nieve a trozos (cumbrera en z)
function thatchRoof(b, y, W, H, D, color, lr) {
    gableRoof(b, 0, y, 0, W, H, D, color, { ridge: 'z', tiles: false, trim: shade(color, 0.5) });
    const a = Math.atan2(H, W / 2), L = Math.hypot(W / 2, H), n = Math.max(4, Math.round(L / 1.15)), p = L / n, m = Math.max(5, Math.round(D / 0.62)), ca = Math.cos(a), sa = Math.sin(a), cw = (D + 0.5) / m;
    for (const sd of [-1, 1]) {
        const o = { ry: sd < 0 ? PI : 0, rz: -a + 0.08, nr: true, mat: 'flat' };
        const at = (t, up, z, len, th, wd, c, tilt = 0) => b('box', sd * (t * ca + up * sa), y + H - t * sa + up * ca, z, len, th, wd, c, { ...o, rz: o.rz + tilt });
        for (let k = 0; k < n; k++) for (let i = 0; i < m; i++) at((k + 0.62) * p + (lr() - 0.5) * 0.3, 0.05 + (n - k) * 0.015, ((i + 0.5) / m - 0.5) * (D + 0.5), p * 1.5, 0.24 + lr() * 0.05, cw + 0.02, shade(color, 0.94 + lr() * 0.1 - (k % 2 ? 0.05 : 0) - (k === n - 1 ? 0.08 : 0)));
        // Nieve cuajada desde la cumbrera, con el borde a goterones, y alguna placa suelta más abajo
        let len = L * 0.4;
        for (let i = 0; i < m; i++) {
            const z = ((i + 0.5) / m - 0.5) * (D + 0.5);
            len = Math.max(L * 0.16, Math.min(L * 0.62, len + (lr() - 0.5) * L * 0.2));
            at(len / 2, 0.36, z, len, 0.26, cw + 0.03, '#f3f8fd', -0.08);
        }
    }
    b('cylc', 0, y + H + 0.18, 0, 0.8, D + 0.9, 0.8, shade(color, 0.78), { rx: PI / 2, nr: true, mat: 'flat' });
    for (let z = -D / 2 + 0.5; z < D / 2; z += 2.1) b('cylc', 0, y + H + 0.18, z, 0.92, 0.16, 0.92, '#4a2f1d', { rx: PI / 2, nr: true });
}

// Tejas de un faldón (solo se ven de cerca; las hiladas de debajo, siempre). (cx, y, cz): la cumbrera; ry: hacia dónde
// baja el faldón (+x local); a: pendiente; L: largo; lenAt(t): ancho de la hilada a t metros de la cumbrera
function tileRows(b, cx, y, cz, ry, a, L, lenAt, color, from = 0) {
    const n = Math.max(2, Math.round(L / 0.7)), p = L / n, dx = Math.cos(ry), dz = -Math.sin(ry), ca = Math.cos(a), sa = Math.sin(a);
    for (let k = 0; k < n; k++) {
        const t = (k + 0.55) * p, w = lenAt(t), m = Math.max(1, Math.round(w / 2.3)), u = t * ca + 0.02 * sa;
        if (w < 0.4 || t < from) continue;
        for (let i = 0; i < m; i++) {
            const v = ((i + 0.5) / m - 0.5) * w, h = Math.abs(Math.sin(k * 12.9 + i * 78.2 + L) * 43758.5) % 1;
            b('tejas', cx + dx * u + dz * -v, y - t * sa + 0.02 * ca, cz + dz * u + dx * v, p * 1.12, 0.1, w / m, shade(color, 0.93 + h * 0.17), { mat: 'leaf', ry, rz: -a, nr: true });
        }
    }
}

// Tejado a cuatro aguas sobre W × D: cumbrera a lo largo del lado largo y faldones triangulares en los
// extremos (prisma central + dos medias pirámides; con planta cuadrada, una pirámide). Con alero,
// remate de cumbrera e hiladas. Rompible y pisable como el de dos aguas (objeto 'roof', hip: true).
function hipRoof(b, x, y, z, W, H, D, color, o = {}) {
    const alongX = W >= D, span = Math.min(W, D), len = Math.max(W, D), core = len - span;
    const ry = alongX ? PI / 2 : 0, M = o.mat || 'flat';
    const put = (type, px, py, pz, sx, sy, sz, c, rz = 0, nr = false) =>
        b(type, alongX ? x + pz : x + px, py, alongX ? z - px : z + pz, sx, sy, sz, c, { mat: M, ry, rz, nr });
    const tag = (type) => {
        const list = KIT && KIT.items.get(type + '|' + M), it = list && list[list.length - 1];
        if (it) it.roof = { x: it[0], y: it[1], z: it[2], span, H, len, ry: it[8], hip: true };
    };
    if (core > 0.05) {
        put('gable', 0, y, 0, span, H, core, color); tag('gable');
        for (const e of [-1, 1]) put('pyr', 0, y, e * core / 2, span, H, span, color);
    } else { put('pyr', 0, y, 0, span, H, span, color); tag('pyr'); }
    const a = Math.atan2(H, span / 2), L = Math.hypot(span / 2, H);
    const dark = shade(color, 0.8), trim = o.trim || shade(color, 0.58);
    if (core > 0.3) {
        const n = Math.max(2, Math.round(L / 0.7));
        for (const sd of [-1, 1]) for (let k = 1; k <= n; k++) {
            const t = (k - 0.35) / n * L, l = core + 2 * t * Math.cos(a) * 0.9;
            put('box', sd * (t * Math.cos(a) + 0.03 * Math.sin(a)), y + H - t * Math.sin(a) + 0.03 * Math.cos(a), 0, 0.14, 0.05, l, dark, -sd * a, true);
        }
        put('box', 0, y + H - 0.12, 0, 0.36, 0.22, core + 0.1, trim, 0, true);
    }
    if (o.tiles !== false && M !== 'metal') {
        for (const sd of [0, PI]) tileRows(b, x, y + H, z, ry + sd, a, L, (t) => core + 2 * t * Math.cos(a), color);
        for (const e of [-1, 1]) tileRows(b, alongX ? x + e * core / 2 : x, y + H, alongX ? z : z + e * core / 2, ry - e * PI / 2, a, L, (t) => 2 * t * Math.cos(a), color);
    }
    for (const sd of [-1, 1]) {
        put('box', sd * (span / 2 - 0.03), y - 0.2, 0, 0.12, 0.26, len + 0.12, trim, 0, true);
        put('box', 0, y - 0.2, sd * (len / 2 - 0.03), span + 0.12, 0.26, 0.12, trim, 0, true);
    }
}

// Ventanas en cuadrícula en las 4 fachadas (marco + alféizar + cristal). Cada ventana varía un poco:
// cristal más oscuro, cortinas, persiana medio bajada o luz encendida. Opciones extra:
// o.ac (prob. de aparato de aire acondicionado bajo la ventana), o.flowers (jardinera), o.shutters
// (contraventanas de ese color a los lados).
const SHAPED = new Set(['ventana', 'marco', 'lamas', 'flores']);   // (piezas con delante y detrás: se giran con la fachada)
function windowGrid(b, w, d, floors, fh, y0 = 0, o = {}) {
    const frame = o.frame || '#e7e2d6';
    const ww = o.ww || 1.3, wh = o.wh || 1.5, glass = o.glass || PAL.glass;
    let seed = Math.abs(Math.round(w * 7 + d * 13 + floors * 3 + y0)) + 1;
    const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (const [face, len] of [[0, w], [1, d]]) {
        if (o.frontOnly && face === 1) continue;
        const n = Math.max(1, Math.floor(len / (o.spacing || 3.2)));
        for (let f = 0; f < floors; f++) {
            const y = y0 + f * fh + fh * 0.32;
            for (let i = 0; i < n; i++) {
                const t = -len / 2 + (i + 0.5) * len / n;
                if (o.skipDoor && f === 0 && Math.abs(t) < 1.6 && face === 0) continue;
                for (const side of [-1, 1]) {
                    // Pieza en la fachada: u = posición a lo largo, off = cuánto sobresale
                    const at = (type, u, yy, off, su, sy, sd, color, opts) => face === 0
                        ? b(type, u, yy, side * (d / 2 + off), su, sy, sd, color, SHAPED.has(type) ? { ...opts, ry: side > 0 ? 0 : PI } : opts)
                        : SHAPED.has(type) ? b(type, side * (w / 2 + off), yy, u, su, sy, sd, color, { ...opts, ry: side * PI / 2 })
                        : b(type, side * (w / 2 + off), yy, u, sd, sy, su, color, opts);
                    if (o.frame !== null) {
                        at('ventana', t, y - 0.12, 0.06, ww + 0.3, wh + 0.3, 0.2, frame);
                        at('box', t, y - 0.3, 0.12, ww + 0.5, 0.14, 0.26, frame);
                    }
                    const k = r();
                    if (k < 0.08 && !o.glass) at('box', t, y, 0.08, ww, wh, 0.06, '#f6e3a9');
                    else at('box', t, y, 0.08, ww, wh, 0.06, k < 0.3 && !o.glass ? PAL.glassDark : glass, { mat: 'glass' });
                    if (k > 0.72) at('box', t, y + wh * (k > 0.9 ? 0.45 : 0.1), 0.1, ww, wh * (k > 0.9 ? 0.55 : 0.9), 0.04, k > 0.9 ? '#e7e2d6' : pick(r, CURTAINS));
                    if (o.shutters) for (const sd of [-1, 1]) at('lamas', t + sd * (ww / 2 + 0.42), y - 0.05, 0.08, 0.5, wh + 0.1, 0.1, o.shutters);
                    if (o.flowers && (f > 0 || y0 > 0) && r() < o.flowers) {
                        at('box', t, y - 0.62, 0.3, ww, 0.32, 0.4, '#7a4b2a');
                        at('flores', t, y - 0.36, 0.3, ww * 0.95, 0.4, 0.42, pick(r, ['#ef4444', '#f472b6', '#facc15', '#a855f7', '#22c55e']));
                    }
                    if (o.ac && (f > 0 || y0 > 0) && r() < o.ac) at('box', t + ww * 0.25, y - 1.15, 0.35, 0.9, 0.6, 0.55, '#d4d4d8', { mat: 'metal' });
                }
            }
        }
    }
}

// Pretil alrededor de una azotea
function parapet(b, w, d, y, color, hgt = 0.9) {
    b('box', 0, y, d / 2 - 0.15, w, hgt, 0.3, color);
    b('box', 0, y, -d / 2 + 0.15, w, hgt, 0.3, color);
    b('box', w / 2 - 0.15, y, 0, 0.3, hgt, d, color);
    b('box', -w / 2 + 0.15, y, 0, 0.3, hgt, d, color);
    // Albardilla: la piedra de arriba, algo más ancha
    const cap = shade(color, 1.08), o = { nr: true };
    for (const s of [-1, 1]) {
        b('cornisa', 0, y + hgt - 0.03, s * (d / 2 - 0.15), w + 0.12, 0.15, 0.44, cap, o);
        b('cornisa', s * (w / 2 - 0.15), y + hgt - 0.03, 0, d + 0.12, 0.149, 0.44, cap, { ...o, ry: PI / 2 });
    }
}

// Máquinas, depósitos y antenas en una azotea plana
function rooftop(b, rng, w, d, h, col) {
    b('box', w * 0.2, h + 0.25, -d * 0.18, 2.2, 1.3, 1.6, '#c9ccd1', { mat: 'metal' });
    if (rng() < 0.35) b('box', -w * 0.22, h + 0.25, d * 0.15, 1.6, 1.0, 1.2, '#c9ccd1', { mat: 'metal' });
    else roofExtras(b, rng, -w / 2 + 1.2, -0.6, 0.4, d / 2 - 1.2, h + 0.25);
    b('box', -w * 0.25, h + 0.25, -d * 0.25, 2.6, 2.4, 2.6, col);
    if (rng() < 0.5) {
        b('cyl', w * 0.28, h + 1.4, d * 0.25, 2.6, 2.6, 2.6, '#7c5a3c');
        b('cone', w * 0.28, h + 4.0, d * 0.25, 2.8, 0.9, 2.8, '#57534e');
        for (const [x, z] of [[-0.9, -0.9], [0.9, 0.9], [-0.9, 0.9], [0.9, -0.9]]) b('box', w * 0.28 + x, h + 0.25, d * 0.25 + z, 0.15, 1.2, 0.15, '#3f3f46');
    }
    if (rng() < 0.5) b('box', -w * 0.1, h + 0.25, d * 0.3, 0.08, 3.5, 0.08, '#52525b', { mat: 'metal' });
}

// Detalles sueltos para una zona libre de una cubierta plana (rectángulo x0..x1, z0..z1 a la
// altura y): placas solares, claraboyas, jardín, tubos de ventilación y a veces una parabólica.
function roofExtras(b, rng, x0, x1, z0, z1, y) {
    const w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    if (w < 3 || d < 2.5) return;
    const k = rng();
    if (k < 0.32) {
        const n = Math.max(1, Math.floor(w / 2.2));
        for (let i = 0; i < n; i++) {
            const x = x0 + (i + 0.5) * w / n;
            b('box', x, y + 0.45, cz, 1.9, 0.08, Math.min(2.6, d - 0.4), '#1e3a5f', { mat: 'glass', rx: -0.35 });
            b('box', x, y, cz + 0.7, 0.1, 0.55, 0.1, '#9ca3af', { mat: 'metal' });
        }
    } else if (k < 0.52) {
        const n = Math.max(1, Math.floor(w / 3.4));
        for (let i = 0; i < n; i++) {
            const x = x0 + (i + 0.5) * w / n;
            b('box', x, y, cz, 2.2, 0.5, Math.min(2.2, d), '#d4d4d8');
            b('pyr', x, y + 0.5, cz, 2.0, 0.7, Math.min(2.0, d), '#8fb4d0', { mat: 'glass' });
        }
    } else if (k < 0.7) {
        b('box', cx, y, cz, w - 0.4, 0.45, d - 0.4, '#5b3a1e');
        b('box', cx, y + 0.45, cz, w - 0.8, 0.05, d - 0.8, '#4f9e3a');
        const n = Math.max(1, Math.floor(w / 2.6));
        for (let i = 0; i < n; i++) b('ico', x0 + (i + 0.5) * w / n, y + 1.1, cz, 1.3, 1.2, 1.3, pick(rng, PAL.leaves), { mat: 'flat' });
    } else {
        for (let i = 0; i < 3; i++) b('cyl', x0 + 0.8 + i * 1.1, y, cz, 0.35, 1.2 + i * 0.3, 0.35, '#a1a1aa', { mat: 'metal' });
    }
    if (rng() < 0.4) {
        b('box', x1 - 0.5, y, z1 - 0.5, 0.12, 1.0, 0.12, '#52525b', { mat: 'metal' });
        b('dome', x1 - 0.5, y + 1.6, z1 - 0.4, 1.3, 1.3, 0.5, '#e5e7eb', { rx: -1.2 });
    }
}

// Valla baja (postes + travesaños) de (x0,z0) a (x1,z1); deja hueco en "gap" (fracción 0..1)
function fence(b, x0, z0, x1, z1, color, o = {}) {
    const len = Math.hypot(x1 - x0, z1 - z0), ang = Math.atan2(x1 - x0, z1 - z0);
    const hgt = o.h || 1.1, step = o.step || 2.4, n = Math.max(1, Math.round(len / step));
    for (let i = 0; i <= n; i++) {
        const t = i / n;
        if (o.gap && Math.abs(t - o.gap) < (o.gapW || 3) / len / 2) continue;
        b('box', x0 + (x1 - x0) * t, 0, z0 + (z1 - z0) * t, o.post || 0.16, hgt, o.post || 0.16, color, { mat: o.mat });
        // Remate del poste: punta en las de madera y las de hierro, albardilla en los pilares de piedra
        const pw = o.post || 0.16, cx = x0 + (x1 - x0) * t, cz = z0 + (z1 - z0) * t;
        if (pw > 0.3) b('cornisa', cx, hgt, cz, pw + 0.16, 0.14, pw + 0.16, shade(color, 1.1), { ry: ang, nr: true });
        else b('pyr', cx, hgt, cz, pw * 1.3, pw * 0.9, pw * 1.3, shade(color, 0.9), { ry: ang, nr: true, mat: o.mat });
    }
    const segs = o.gap ? [[0, o.gap - (o.gapW || 3) / len / 2], [o.gap + (o.gapW || 3) / len / 2, 1]] : [[0, 1]];
    for (const [a, c] of segs) {
        if (c <= a) continue;
        const mx = x0 + (x1 - x0) * (a + c) / 2, mz = z0 + (z1 - z0) * (a + c) / 2, l = len * (c - a);
        for (const y of o.rails || [hgt * 0.45, hgt * 0.85]) b('box', mx, y, mz, 0.08, 0.12, l, color, { ry: ang, mat: o.mat });
        if (o.solid) b('box', mx, 0, mz, 0.12, hgt, l, color, { ry: ang, mat: o.mat });
        if (o.solid && (o.post || 0) > 0.3) b('cornisa', mx, hgt - 0.02, mz, l, 0.12, 0.3, shade(color, 1.08), { ry: ang + PI / 2, nr: true });
    }
}

// Rectángulo de valla alrededor de una parcela (puerta en la fachada +Z)
function fenceRect(b, w, d, color, o = {}) {
    fence(b, -w / 2, d / 2, w / 2, d / 2, color, { ...o, gap: o.gap ?? 0.5 });
    fence(b, -w / 2, -d / 2, w / 2, -d / 2, color, { ...o, gap: o.backGap });
    fence(b, -w / 2, -d / 2, -w / 2, d / 2, color, { ...o, gap: undefined });
    fence(b, w / 2, -d / 2, w / 2, d / 2, color, { ...o, gap: undefined });
}

// ---------- Arquetipos (todas las medidas en metros; o.w/o.d = huella máxima de la parcela) ----------
// ---------- Interiores ----------
// Huecos de las piezas físicas (metros; z relativo a la base de la planta). Ver Builds.hitPiece.
const DOOR_HOLE = { w: 1.6, z0: -1, z1: 2.6 }, WIN_HOLE = { w: 1.4, z0: 1.3, z1: 2.5 };
const MOUTH_HOLE = { w: 3, z0: -1, z1: 3.3, open: true };
const INNER = ['#ece6da', '#e7e5e4', '#f1ede4', '#e2ddd3', '#efe7d6', '#dfe7e2'];
const FLOOR_C = ['#a47148', '#8b5a2b', '#b08968', '#9c7a54', '#c2a27c'];
const MAP_TILE = 0.5; // = Builds.TILE (casilla de construcción en unidades de mapa)

// Franja horizontal por fuera de las paredes (zócalo, impostas, cornisa) sin tapar el interior
// ni las puertas (b.doors: las que ha abierto shell en este edificio)
function ring(b, w, d, y, hgt, color, out = 0.12) {
    const o = { nr: true }, doors = b.doors || [];
    if (y > 0.5 && hgt <= 0.7) {   // (cornisa o imposta: con su moldura)
        const e = out * 2.4;
        for (const s of [-1, 1]) {
            b('cornisa', 0, y, s * (d / 2 + 0.15), w + 0.3 + e, hgt, e, color, o);
            b('cornisa', s * (w / 2 + 0.15), y, 0, d + 0.3 + e, hgt - 0.004, e, color, { ...o, ry: PI / 2 });
        }
        return;
    }
    for (const [face, sz] of [[0, 1], [1, -1]]) {
        const z = sz * (d / 2 + 0.15 + out / 2);
        let cur = -w / 2 - 0.15 - out;
        const put = (a0, a1) => { if (a1 - a0 > 0.01) b('box', (a0 + a1) / 2, y, z, a1 - a0, hgt, out, color, o); };
        for (const g of doors.filter(g => g.face === face && y < g.top).sort((p, q) => p.a - q.a)) {
            put(cur, g.a - g.w / 2 - 0.12); cur = g.a + g.w / 2 + 0.12;
        }
        put(cur, w / 2 + 0.15 + out);
    }
    for (const sx of [-1, 1]) b('box', sx * (w / 2 + 0.15 + out / 2), y, 0, out, hgt, d + 0.3, color, o);
}

// Edificio hueco y visitable: paredes de dos caras con puertas y ventanas de verdad, forjados,
// escalera entre plantas, lámparas y algo de mobiliario. Registra en MAP las piezas físicas
// (mismo formato que las construcciones de Builds, static: true) y el rectángulo interior para
// World. Las piezas visuales van con nr (no entran en la rejilla física de World).
// Devuelve { L, s, h }: L = cuánto sube el suelo sobre gy para quedar por encima del terreno,
// s = sistema local elevado L (tejado y detalles), h = altura total sobre gy. Si el edificio no
// cae en la cuadrícula devuelve null y el arquetipo lo dibuja macizo como antes.
// o: wall, inner, floor, frame, glass, mat ('wood'|'stone'|'metal'), door (índice de casilla de la
// fachada), bigDoor, backDoor, winP, frontOnly, furn ('home'|'shop'|'barn'|'store'), partition
// Navegación por dentro (bots) y sitios para cofres de un edificio con interior (ver World.js):
//  nodes: centro de cada casilla transitable de cada planta { x, y (mapa), z (m, suelo), f }
//  edges: [a, b, via] entre casillas vecinas sin tabique en medio, y por las escaleras
//         (via = puntos [x, y, z] del pie y lo alto de la rampa)
//  doors: { node, in: [x, y], out: [x, y] } puertas de la planta baja y el punto de fuera
//  slots: { x, y, z, rot } sitio para un cofre: pegado a una pared, sin muebles, escalera ni paso
const f0walls = (n) => (n ? [...n.walls.filter(w => !w[3]), ...n.fences].map(w => w[0] + ',' + w[1] + ',' + w[2]) : []);
function indoorNav(b, s) {
    const { nx, nz, floors, F, L, tileC, hole, ramps, stairT, doorI, backI, partI, partJd, furnished, aside } = s;
    const key = (i, j) => i + ',' + j;
    const zOf = (f) => F + f * WALL_H + 0.2;
    const rampAt = new Set(ramps.map(r => key(r.i, r.j) + ',' + r.lvl));
    const id = new Map(), nodes = [];
    const pt = (lx, lz) => b.toMap(lx, lz);
    const nf = floors + (s.attic ? 1 : 0);   // (el desván, una planta más; aside aparta el paso del alero)
    for (let f = 0; f < nf; f++) for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const k = key(i, j) + ',' + f;
        if (hole.has(k) || rampAt.has(k) || s.nave?.full(i, j, f)) continue;   // hueco de la escalera o la propia rampa
        const [tx, tz] = tileC(i, j), sh = s.nave?.aside(i, j, f) || aside.get(k) || [0, 0];   // (con un mueble hondo, por el lado libre)
        const [mx, my] = pt(tx + sh[0], tz + sh[1]);
        id.set(k, nodes.length);
        nodes.push({ x: mx, y: my, z: zOf(f), f });
    }
    const N = (i, j, f) => id.get(key(i, j) + ',' + f);
    const edges = [], shut = new Set(f0walls(s.nave));   // (tabiques y vallas de una nave que no se cruzan)
    for (let f = 0; f < nf; f++) for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const a = N(i, j, f);
        if (a === undefined) continue;
        const r = N(i + 1, j, f);
        // Tabique entre las columnas partI-1 y partI (filas 1..nz-1), con su puerta en la fila partJd[f]
        if (r !== undefined && !(f < floors && partI > 0 && i + 1 === partI && j >= 1 && j !== partJd[f]) && !(f === 0 && shut.has(key(i, j) + ',x'))) edges.push([a, r, null]);
        const u = N(i, j + 1, f);
        if (u !== undefined && !(f === 0 && shut.has(key(i, j) + ',z'))) edges.push([a, u, null]);
    }
    // Escaleras: del rellano de entrada (planta f, al lado del arranque) al de salida (planta f + 1).
    // Puntos: en el rellano a la altura del arranque, el arranque y lo alto del tramo
    // Escalera en U de una casilla: desde la casilla de la boca (planta f) por el tramo A, el
    // descansillo del fondo y el tramo B, a la misma casilla en la planta f + 1
    for (const r of ramps) {
        if (!r.u) continue;
        const bot = N(r.mouth[0], r.mouth[1], r.lvl), top = N(r.mouth[0], r.mouth[1], r.lvl + 1);
        if (top === undefined || bot === undefined) continue;
        const zm = zOf(r.lvl) + WALL_H / 2, P = (t, sd) => pt(...r.P(t, sd));
        edges.push([bot, top, [[...P(0.05, 0.25), zOf(r.lvl)], [...P(0.7, 0.25), zm], [...P(0.88, 0.25), zm], [...P(0.88, 0.75), zm],
            [...P(0.7, 0.75), zm], [...P(0.05, 0.75), zOf(r.lvl + 1)]]]);
    }
    for (const r of ramps) {
        if (!r.entry) continue;   // (escaleras en U: arriba)
        const [cx, cz] = tileC(r.i, r.j), [ex, ez] = tileC(...r.entry);
        const top = N(r.exit[0], r.exit[1], r.lvl + 1), bot = N(r.entry[0], r.entry[1], r.lvl);
        if (top === undefined || bot === undefined) continue;
        // (el arranque, a 1 m del borde: el pie del tramo suele dar a una pared y los bots miden 0,84 m de radio)
        const lo = [cx - r.dx * CELL * 0.25, cz - r.dz * CELL * 0.25], hi = [cx + r.dx * CELL * 0.42, cz + r.dz * CELL * 0.42];
        const al = r.dx ? [lo[0], ez] : [ex, lo[1]];
        edges.push([bot, top, [[...pt(...al), zOf(r.lvl)], [...pt(...lo), zOf(r.lvl)], [...pt(...hi), zOf(r.lvl + 1)]]]);
    }
    // Puertas de la planta baja: delante (fila nz-1, hacia +z) y detrás (fila 0, hacia -z)
    const doors = [];
    const door = (i, j, sg, far) => {
        const n = N(i, j, 0);
        if (n === undefined) return;
        const [tx, tz] = tileC(i, j);
        doors.push({ node: n, in: pt(tx, tz + sg * (CELL / 2 - 0.6)), out: pt(tx, tz + sg * (CELL / 2 + far)) });
    };
    door(doorI, nz - 1, 1, L > 0.9 ? CELL + 0.8 : 1.0);   // con el suelo alto, al pie de la rampa de entrada
    for (const m of s.mouths || []) if (m !== doorI) door(m, nz - 1, 1, 1.0);
    if (backI >= 0 && s.LB <= 0.9) door(backI, 0, -1, 1.0);   // (escalón que se sube sin saltar)
    // Casillas a las que se llega desde las puertas (en las torres de 2×2, en las plantas de en
    // medio, la casilla de al lado del tramo queda encerrada entre el hueco y la escalera: sin cofre)
    const reach = new Set(), adj = nodes.map(() => []);
    for (const [a, c] of edges) { adj[a].push(c); adj[c].push(a); }
    const stack = doors.map(d => d.node);
    if (!stack.length) stack.push(N(doorI, nz - 1, 0) ?? 0);
    while (stack.length) { const u = stack.pop(); if (u === undefined || reach.has(u)) continue; reach.add(u); stack.push(...adj[u]); }
    const slots = [];
    const doorT = new Set([key(doorI, nz - 1) + ',0', key(backI, 0) + ',0', ...(s.mouths || []).map(m => key(m, nz - 1) + ',0')]);
    for (let f = 0; f < floors; f++) for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const k = key(i, j) + ',' + f;
        if (!id.has(k) || !reach.has(id.get(k)) || stairT.has(k) || doorT.has(k)) continue;
        const [tx, tz] = tileC(i, j), off = CELL / 2 - 0.6;
        // Pegado a cada pared exterior de la casilla (en las esquinas, dos sitios; en medio de la
        // sala ninguno: estorbaría). Con mueble, solo la pared lateral de una esquina (el mueble va
        // contra la pared de delante o de detrás: ver shell)
        const walls = [], jEdge = j === 0 || j === nz - 1;
        if (furnished.has(k) && !jEdge) continue;
        if (!furnished.has(k)) { if (j === 0) walls.push([0, -off]); else if (j === nz - 1) walls.push([0, off]); }
        if (i === 0) walls.push([-off, 0]); else if (i === nx - 1) walls.push([off, 0]);
        const [cx, cy] = pt(tx, tz);
        for (const [ox, oz] of walls) {
            const [mx, my] = pt(tx + ox, tz + oz);
            // Mirando hacia dentro de la sala (Loot3D: el frente del cofre es +z local)
            slots.push({ x: mx, y: my, z: zOf(f), rot: Math.atan2(cx - mx, cy - my) });
        }
    }
    // Desván: en medio del paso libre de cada casilla, a 1,7 m del alero (bajo el faldón cabe justo) o contra el piñón
    if (s.attic) for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
        const k = key(i, j) + ',' + floors, r = s.roofAt(i, j), [tx, tz] = tileC(i, j);
        if (!id.has(k) || !reach.has(id.get(k)) || stairT.has(k)) continue;
        const V = { E: [1, 0], O: [-1, 0], S: [0, 1], N: [0, -1] }, at = [];
        if (r.n === 0 && r.dirs.length === 1) { const v = V[r.dirs[0]]; at.push([-0.2 * v[0], -0.2 * v[1], v]); }
        else if (r.n > 0) {
            if (i === 0) at.push([-1.4, 0, [1, 0]]); else if (i === nx - 1) at.push([1.4, 0, [-1, 0]]);
            else if (j === 0) at.push([0, -1.4, [0, 1]]); else if (j === nz - 1) at.push([0, 1.4, [0, -1]]);
        }
        for (const [ox, oz, v] of at) {
            const [mx, my] = pt(tx + ox, tz + oz), [fx, fy] = pt(tx + ox + v[0], tz + oz + v[1]);
            slots.push({ x: mx, y: my, z: zOf(floors), rot: Math.atan2(fx - mx, fy - my) });
        }
    }
    return { nav: { nodes, edges, doors }, slots };
}

function shell(b, rng, w, d, floors, o = {}) {
    if (!MAP || !b.toMap || !b.isFit || !b.isFit()) return null;
    const nx = Math.round(w / CELL), nz = Math.round(d / CELL);
    // (de una casilla de ancho solo con una planta: la escalera necesita un bloque de 2×2)
    if (nx * nz < 2 || (floors > 1 && (nx < 2 || nz < 2)) || Math.abs(nx * CELL - w) > 0.01 || Math.abs(nz * CELL - d) > 0.01) return null;
    const isInt = (v) => Math.abs(v / MAP_TILE - Math.round(v / MAP_TILE)) < 0.02;
    const [ax, ay] = b.toMap(-w / 2, -d / 2), [cx, cy] = b.toMap(w / 2, d / 2);
    if (!isInt(ax) || !isInt(ay) || !isInt(cx) || !isInt(cy)) return null;
    // Suelo interior por encima del terreno más alto de la huella
    const gy = b.base();
    let maxT = -Infinity, minT = Infinity;
    for (let u = -w / 2 + 0.4; u <= w / 2 - 0.4; u += 1.2) for (let v = -d / 2 + 0.4; v <= d / 2 - 0.4; v += 1.2) {
        const [mx, my] = b.toMap(u, v);
        const t = ENV.groundAt(mx, my);
        maxT = Math.max(maxT, t); minT = Math.min(minT, t);
    }
    // En la rejilla de pisos de todo el mapa (Terrain3D.GRID_Y0 + 4 m·k), para que todos los edificios
    // y lo que construyan los jugadores junto a ellos queden a la misma altura
    const Y0 = ENV.gridY0, F = Y0 + Math.ceil((Math.max(gy, maxT - 0.15) - 0.05 - Y0) / WALL_H) * WALL_H, L = F - gy;
    if (L > WALL_H && !o._lifted) {
        // Base del conjunto muy por debajo de este edificio (p. ej. una pieza de un recinto grande en
        // cuesta): se apoya en el terreno más bajo de su propia huella
        const lift = minT - 0.25 - gy;
        if (lift > 0.3) return shell(sub(b, 0, 0, 0, lift), rng, w, d, floors, { ...o, _lifted: true });
    }
    // Puerta: delante no puede haber otro edificio con interior (ni en su rampa de entrada) y el suelo
    // de delante tiene que quedar como mucho una planta por debajo del interior (en cuesta, la puerta
    // va a la fachada de arriba). Si la fachada principal no vale, se gira el edificio.
    if (!o._turned) {
        const di = o.door != null ? clamp(o.door, 0, nx - 1) : Math.floor(nx / 2);
        const dxl = -w / 2 + (di + 0.5) * CELL;
        const frontL = (bb) => { const [mx, my] = bb.toMap(dxl, d / 2 + 1.2); return F - ENV.groundAt(mx, my); };
        const ok = (bb) => {
            const fl = frontL(bb);
            if (fl > WALL_H + 0.1 || fl < -0.6) return false;   // (ni con el suelo de fuera por encima de la puerta)
            const depth = fl > 0.9 ? CELL + 1.6 : 2.2;
            for (let s2 = 0.3; s2 <= depth; s2 += 0.6) for (const c of [-1.1, 0, 1.1]) {
                const [mx, my] = bb.toMap(dxl + c, d / 2 + s2);
                for (const r of MAP.indoor) if (mx > r.x0 - 0.05 && mx < r.x1 + 0.05 && my > r.y0 - 0.05 && my < r.y1 + 0.05) return false;
            }
            return true;
        };
        if (!ok(b)) {
            for (const rot of w === d ? [PI, PI / 2, -PI / 2] : [PI]) {
                const bb = sub(b, 0, 0, rot);
                if (ok(bb)) return shell(bb, rng, w, d, floors, { ...o, _turned: true, _lifted: true });
            }
            if (L > WALL_H) return null;     // ninguna fachada con entrada posible
        }
    }
    const wall = o.wall || '#d6d3d1', inner = o.inner || pick(rng, INNER), floorC = o.floor || pick(rng, FLOOR_C);
    const frame = o.frame || '#f8f5ee', mat = o.mat || 'stone';
    const NR = { nr: true };
    const pieces = [], wallMap = new Map(), roofMap = new Map(), floorMap = new Map();   // (wallMap: 'cara,casilla,planta' → pared, para colgarle adornos)

    // --- Piezas físicas (coordenadas de mapa) ---
    const tileC = (i, j) => [-w / 2 + (i + 0.5) * CELL, -d / 2 + (j + 0.5) * CELL];
    const tileOfL = (lx, lz) => { const [mx, my] = b.toMap(lx, lz); return [Math.floor(mx / MAP_TILE), Math.floor(my / MAP_TILE)]; };
    const dirOfL = (dx, dz) => {
        const [x0, y0] = b.toMap(0, 0), [x1, y1] = b.toMap(dx, dz);
        const ex = x1 - x0 > 1e-6 ? 1 : x1 - x0 < -1e-6 ? -1 : 0, ey = y1 - y0 > 1e-6 ? 1 : y1 - y0 < -1e-6 ? -1 : 0;
        return ey < 0 ? 0 : ex > 0 ? 1 : ey > 0 ? 2 : 3;
    };
    const hp = PIECE_HP[mat] || PIECE_HP.stone;
    const P = (q) => { pieces.push(Object.assign(q, { base: F, static: true, mat, hp, max: hp })); return q; };
    const floorP = (i, j, lvl) => { const [gx, gyy] = tileOfL(...tileC(i, j)); return P({ kind: 'floor', gx, gy: gyy, lvl, dir: 0 }); };
    const rampP = (i, j, lvl, dx, dz) => { const [gx, gyy] = tileOfL(...tileC(i, j)); return P({ kind: 'ramp', gx, gy: gyy, lvl, dir: dirOfL(dx, dz) }); };
    // Pared de una casilla entre los puntos locales (x0,z0)-(x1,z1) (4 m, alineada con un eje)
    const wallP = (x0, z0, x1, z1, lvl, hole) => {
        const [p0x, p0y] = b.toMap(x0, z0), [p1x, p1y] = b.toMap(x1, z1);
        const q = { kind: 'wall', lvl, h: WALL_H, hole: hole || null };
        if (Math.abs(p0y - p1y) < 1e-6) {
            q.ax = 'h'; q.ex = Math.round(Math.min(p0x, p1x) / MAP_TILE); q.ey = Math.round(p0y / MAP_TILE);
            q.gx = q.ex; q.gy = q.ey; q.dir = 0;
        } else {
            q.ax = 'v'; q.ex = Math.round(p0x / MAP_TILE); q.ey = Math.round(Math.min(p0y, p1y) / MAP_TILE);
            q.gx = q.ex; q.gy = q.ey; q.dir = 3;
        }
        return P(q);
    };

    // --- Escalera en U: cada tramo de planta en UNA casilla ---
    // En la casilla, dos tramos de media planta uno al lado del otro (2 m de ancho cada uno) con un
    // muro en medio: el A sube desde la boca hasta el descansillo del fondo (a media planta) y el B
    // vuelve hasta la boca, ya en la planta de arriba. Se entra y se sale por el mismo lado, la casilla
    // de la boca (E). Las plantas pares van en S0 (al lado de E en la fila del fondo) y las impares en
    // S1 (delante de E), así cada escalera tiene encima el hueco de su casilla. Física: una rampa
    // estática con forma 'u' (Builds.surfaceHeight).
    // stairT: casillas por planta ("i,j,f") de la escalera y de su boca: sin muebles ni cofres.
    const ramps = [], hole = new Set(), stairT = new Set();
    const key = (i, j) => i + ',' + j;
    const partOn = o.partition !== false && nx >= 3 && nz >= 3, partCol = Math.floor(nx / 2);
    // Nave alta (o.nave, ver pitch): sin forjado en medio salvo donde diga, tabiques a medida y escalera en su sitio
    const nave = o.nave || null;
    if (nave) {
        for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) for (let l = 1; l <= floors; l++) if (l === floors || !nave.slab(i, j, l)) hole.add(key(i, j) + ',' + l);
        const [S, E] = nave.stair, dx = S[0] - E[0], dz = S[1] - E[1], [cx, cz] = tileC(...S);
        ramps.push({ i: S[0], j: S[1], lvl: 0, dx, dz, u: true, mouth: E, P: (t, sd) => [cx + dx * (t - 0.5) * CELL - dz * (sd - 0.5) * CELL, cz + dz * (t - 0.5) * CELL + dx * (sd - 0.5) * CELL] });
        hole.add(key(...S) + ',1');
        stairT.add(key(...S) + ',0'); stairT.add(key(...E) + ',0'); stairT.add(key(...E) + ',1');
    } else if (floors > 1) {
        const cands = [0, nx - 2].filter((i0, k, a) => a.indexOf(i0) === k && !(partOn && partCol === i0 + 1));
        const i0 = cands.length ? cands[Math.floor(rng() * cands.length)] : 0;
        const side = rng() < 0.5 ? 1 : -1;
        const S0 = [side > 0 ? i0 : i0 + 1, 0], E = [S0[0] + side, 0], S1 = [E[0], 1];
        for (let f = 0; f < floors - 1; f++) {
            const S = f % 2 ? S1 : S0;
            const dx = S[0] - E[0], dz = S[1] - E[1];              // de la boca hacia el fondo (sentido de subida)
            const [cx, cz] = tileC(...S);
            // Punto (t a lo largo desde la boca, s de lado; 0..1) en coordenadas locales. El lado s
            // sigue al de Builds.surfaceHeight: (-dz, dx) en el plano local
            const Pt = (t, sd) => [cx + dx * (t - 0.5) * CELL - dz * (sd - 0.5) * CELL, cz + dz * (t - 0.5) * CELL + dx * (sd - 0.5) * CELL];
            ramps.push({ i: S[0], j: S[1], lvl: f, dx, dz, u: true, mouth: E, P: Pt });
            hole.add(key(...S) + ',' + (f + 1));
            stairT.add(key(...S) + ',' + f); stairT.add(key(...E) + ',' + f); stairT.add(key(...E) + ',' + (f + 1));
        }
    }

    // --- Huecos de las fachadas ---
    // face 0 = delante (+z), 1 = detrás (-z), 2 = derecha (+x), 3 = izquierda (-x)
    const faceN = [nx, nx, nz, nz], doors = [];
    const doorI = o.door != null ? clamp(o.door, 0, nx - 1) : Math.floor(nx / 2);
    let backI = -1;
    if (o.backDoor !== false && (o.backDoor || rng() < 0.5)) {
        const opts = [];
        for (let i = 0; i < nx; i++) if (!stairT.has(key(i, 0) + ',0')) opts.push(i);
        if (opts.length) backI = pick(rng, opts);
    }
    if (nave) backI = nave.back;
    // Desván (o.attic = { ridge: 'x' | 'z' | 'hip', color, … }): tejado de rampas de la cuadrícula, hueco por dentro.
    // Se sube por una escalera de una casilla: el hueco queda junto al alero y se sale hacia el centro
    const attic = o.attic ? { ...o.attic } : null, atticT = new Set();
    // Casilla (i, j) del tejado: n = filas que le quedan por fuera (cada una sube 4 m) y desde qué lados sube
    const roofAt = (i, j) => {
        const l = attic.ridge === 'x' ? [[j, 'S'], [nz - 1 - j, 'N']] : attic.ridge === 'z' ? [[i, 'E'], [nx - 1 - i, 'O']]
            : [[j, 'S'], [nz - 1 - j, 'N'], [i, 'E'], [nx - 1 - i, 'O']];
        const n = Math.min(...l.map(e => e[0]));
        return { n, dirs: l.filter(e => e[0] === n).map(e => e[1]) };
    };
    const edgeOf = (i, j, dx, dz) => i + dx < 0 || i + dx >= nx || j + dz < 0 || j + dz >= nz;
    let atticUp = false;
    if (attic) {
        const f = floors - 1;
        let c = [];
        const add = (i, j, dx, dz) => {   // (i, j): casilla del hueco; (dx, dz): hacia dónde está la boca
            const E = [i + dx, j + dz], ks = key(i, j) + ',' + f, ke = key(...E) + ',' + f;
            if (edgeOf(i, j, dx, dz) || hole.has(ks) || hole.has(ke) || stairT.has(ks)) return;
            // (desde donde se llega a la planta: que se alcance la boca y no queden casillas encerradas)
            const from = f ? ramps[ramps.length - 1].mouth : [doorI, nz - 1], seen = new Set(), st = [from];
            while (st.length) {
                const [x, z] = st.pop(), k = key(x, z);
                if (x < 0 || z < 0 || x >= nx || z >= nz || seen.has(k) || (x === i && z === j) || hole.has(k + ',' + f)) continue;
                seen.add(k); st.push([x, z + 1], [x, z - 1]);
                if (!(partOn && x + 1 === partCol && z)) st.push([x + 1, z]);
                if (!(partOn && x === partCol && z)) st.push([x - 1, z]);
            }
            if (!seen.has(key(...E))) return;
            if (f === 0 && ((j === nz - 1 && (i === doorI || o.mouths?.includes(i))) || (j === 0 && i === backI))) return;
            if (partOn && dx && Math.max(i, E[0]) === partCol && j >= 1) return;       // (el tabique, por medio)
            // (a cuatro aguas, el tramo por el que se sale no puede ir pegado al otro alero: no cabe la cabeza)
            const low = attic.ridge === 'hip' && edgeOf(i, j, dz, -dx);
            c.push([i, j, dx, dz, (low ? 50 : 0) + (nx * nz - seen.size) * 3 + (partOn && dz && Math.min(j, E[1]) >= 1 ? 1 : 0) + (j === nz - 1 ? 2 : 0) + (E[1] === nz - 1 && E[0] === doorI ? 1 : 0)]);
        };
        const all = () => {
            c = [];
            if (attic.ridge !== 'z') for (let i = 0; i < nx; i++) { add(i, 0, 0, 1); add(i, nz - 1, 0, -1); }
            if (attic.ridge !== 'x') for (let j = 0; j < nz; j++) { add(0, j, 1, 0); add(nx - 1, j, -1, 0); }
            c.sort((p, q) => p[4] - q[4]);
        };
        all();
        if (attic.ridge === 'hip' && !(c[0]?.[4] < 50)) { attic.ridge = w >= d ? 'x' : 'z'; all(); }   // (sin sitio: a dos aguas)
        const s = attic.stairs === false ? null : c[0];
        if (s) {
            const S = [s[0], s[1]], E = [s[0] + s[2], s[1] + s[3]], dx = -s[2], dz = -s[3], [cx, cz] = tileC(...S);
            const Pt = (t, sd) => [cx + dx * (t - 0.5) * CELL - dz * (sd - 0.5) * CELL, cz + dz * (t - 0.5) * CELL + dx * (sd - 0.5) * CELL];
            ramps.push({ i: S[0], j: S[1], lvl: f, dx, dz, u: true, mouth: E, P: Pt, attic: true });
            hole.add(key(...S) + ',' + floors); stairT.add(key(...S) + ',' + floors); stairT.add(key(...E) + ',' + floors);
            atticT.add(key(...S) + ',' + f); atticT.add(key(...E) + ',' + f);
            atticUp = true;
        }
    }
    const winP = o.winP ?? 0.75;
    const big = o.bigDoor ? { w: Math.min(3.6, o.bigDoor), z0: -1, z1: 3.5 } : null;
    const holeAt = (face, k, f) => {
        if (f === 0 && face === 0 && o.mouths?.includes(k)) return MOUTH_HOLE;   // (bocas de mina: sin hoja)
        if (f === 0 && face === 0 && k === doorI) return big || DOOR_HOLE;
        if (f === 0 && face === 1 && k === backI) return DOOR_HOLE;
        if (nave) return nave.window(face, k, f);
        if (o.frontOnly && face !== 0) return null;
        if (o.noSides && face >= 2) return null;
        if (o.open) return o.open;   // (aparcamiento: hueco ancho sin cristal en cada casilla)
        return rng() < winP ? WIN_HOLE : null;
    };
    // Caja pegada a una fachada: a = posición a lo largo, off = desplazamiento hacia fuera
    const half = [d / 2, d / 2, w / 2, w / 2], sgn = [1, -1, 1, -1];
    const faceBox = (face, a0, a1, y0, y1, off, thick, color, opts = NR) => {
        if (a1 - a0 < 0.01 || y1 - y0 < 0.01) return;
        const n = sgn[face] * (half[face] + off), m = (a0 + a1) / 2, len = a1 - a0;
        if (face < 2) b('box', m, y0, n, len, y1 - y0, thick, color, opts);
        else b('box', n, y0, m, thick, y1 - y0, len, color, opts);
    };
    // Pieza con delante y detrás (marco, contraventana), mirando hacia fuera
    const shaped = (type, face, a, len, y0, y1, off, thick, color, opts) => {
        const n = sgn[face] * (half[face] + off), ry = [0, PI, PI / 2, -PI / 2][face];
        b(type, face < 2 ? a : n, y0, face < 2 ? n : a, len, y1 - y0, thick, color, { ...opts, ry });
    };
    for (let face = 0; face < 4; face++) {
        const n = faceN[face], along = face < 2 ? w : d;
        for (let f = 0; f < floors; f++) {
            const yb = L + f * WALL_H, yt = yb + WALL_H;
            const tiles = [];
            for (let k = 0; k < n; k++) {
                const a = -along / 2 + (k + 0.5) * CELL;
                const hl = holeAt(face, k, f);
                if (hl && hl !== WIN_HOLE && !hl.open && !hl.win) doors.push({ face, a, w: hl.w, top: hl.z1 });
                const a0 = a - CELL / 2, a1 = a + CELL / 2;
                const q = face < 2 ? wallP(a0, sgn[face] * d / 2, a1, sgn[face] * d / 2, f, hl)
                    : wallP(sgn[face] * w / 2, a0, sgn[face] * w / 2, a1, f, hl);
                tiles.push({ k, a, hl, T: { nr: true, piece: q } });
                wallMap.set(face + ',' + k + ',' + f, q);
            }
            // Dos capas: exterior (color de fachada) e interior (yeso). Las fachadas delantera y
            // trasera cubren las esquinas por fuera. Cada casilla (pared de 4 m) lleva sus propias
            // cajas: si se rompe, desaparece solo ella.
            for (const [off, color, ext] of [[0.075, (o.wallF && o.wallF[f]) || wall, 0.15], [-0.075, inner, -0.15]]) {
                const e = face < 2 ? ext : 0;
                const y0 = off > 0 && f === 0 ? 0 : yb;      // por fuera la planta baja llega hasta gy (cimientos)
                for (const { k, a, hl, T: T0 } of tiles) {
                    const T = off > 0 ? T0 : { ...T0, mat: 'room' };
                    const A0 = a - CELL / 2 - (k === 0 ? e : 0), A1 = a + CELL / 2 + (k === n - 1 ? e : 0);
                    if (!hl) { faceBox(face, A0, A1, y0, yt, off, 0.15, color, T); continue; }
                    const h0 = a - hl.w / 2, h1 = a + hl.w / 2;
                    const z0 = Math.max(0.2, hl.z0), z1 = hl.z1;
                    faceBox(face, A0, h0, y0, yt, off, 0.15, color, T);
                    faceBox(face, h0, h1, y0, yb + z0, off, 0.15, color, T);
                    faceBox(face, h0, h1, yb + z1, yt, off, 0.15, color, T);
                    faceBox(face, h1, A1, y0, yt, off, 0.15, color, T);
                }
            }
            // Tablas de las esquinas (cada una, con su tramo de pared)
            if (o.corner !== false && !o.open) for (const { k, a, T } of tiles) for (const e of [k === 0 ? -1 : 0, k === n - 1 ? 1 : 0]) {
                if (!e) continue;
                const out = a + e * (CELL / 2 + 0.19), inn = out - e * 0.34;
                faceBox(face, Math.min(out, inn), Math.max(out, inn), f === 0 ? 0 : yb, yt, 0.165, face < 2 ? 0.05 : 0.049, o.corner || shade(wall, 0.84), T);
            }
            // Muros sin huecos: alguna ventana cerrada, solo de adorno (detrás sigue la pared entera)
            if (!o.open && face && (o.frontOnly || (o.noSides && face >= 2)) && o.blind !== false) for (const { k, a, hl, T } of tiles) {
                if (hl || (k + f * 2 + face) % 3 === 0) continue;
                const col = o.shutters || shade(wall, 0.62);
                shaped('marco', face, a, 1.66, yb + 1.2, yb + 2.62, 0.17, 0.2, frame, T);
                for (const e of [-1, 1]) shaped('lamas', face, a + e * 0.36, 0.71, yb + 1.3, yb + 2.52, 0.17, 0.08, col, T);
                faceBox(face, a - 0.9, a + 0.9, yb + 1.08, yb + 1.2, 0.2, 0.28, frame, T);
            }
            // Marcos, alféizares, cristales y puertas abiertas
            for (const { a, hl, T } of tiles) {
                if (!hl || hl.open) continue;
                const h0 = a - hl.w / 2, h1 = a + hl.w / 2;
                const z0 = Math.max(0.2, hl.z0), z1 = hl.z1;
                const isWin = hl === WIN_HOLE || hl.win;
                if (isWin) shaped('marco', face, a, h1 - h0 + 0.26, yb + z0 - 0.1, yb + z1 + 0.12, 0.17, 0.2, frame, T);
                else {
                    faceBox(face, h0 - 0.17, h1 + 0.17, yb + z1, yb + z1 + 0.2, 0.2, 0.17, frame, T);
                    faceBox(face, h0 - 0.13, h0, yb + z0, yb + z1, 0.18, 0.14, frame, T);
                    faceBox(face, h1, h1 + 0.13, yb + z0, yb + z1, 0.18, 0.14, frame, T);
                }
                if (isWin) {
                    if (hl.win) {   // (ventanal de nave: cuarterones)
                        for (let k = 1; k < hl.nx; k++) faceBox(face, h0 + (h1 - h0) * k / hl.nx - 0.04, h0 + (h1 - h0) * k / hl.nx + 0.04, yb + z0, yb + z1, 0, 0.14, frame, T);
                        for (let k = 1; k < hl.ny; k++) faceBox(face, h0, h1, yb + z0 + (z1 - z0) * k / hl.ny - 0.04, yb + z0 + (z1 - z0) * k / hl.ny + 0.04, 0, 0.13, frame, T);
                    }
                    faceBox(face, h0 - 0.2, h1 + 0.2, yb + z0 - 0.12, yb + z0, 0.2, 0.3, frame, T);
                    if (o.shutters) {   // postigos de lamas a los lados
                        shaped('lamas', face, h0 - 0.41, 0.54, yb + z0 - 0.05, yb + z1 + 0.05, 0.2, 0.09, o.shutters, T);
                        shaped('lamas', face, h1 + 0.41, 0.54, yb + z0 - 0.05, yb + z1 + 0.05, 0.2, 0.09, o.shutters, T);
                    }
                    const fh2 = Math.abs(Math.sin(a * 12.9898 + f * 78.233 + face * 37.719) * 43758.5453) % 1;   // (sin gastar rng)
                    if (o.flowers && fh2 < o.flowers) {   // jardinera con flores bajo el alféizar
                        faceBox(face, h0 - 0.05, h1 + 0.05, yb + z0 - 0.5, yb + z0 - 0.14, 0.38, 0.34, '#7a4b2a', T);
                        const col = ['#ef4444', '#f472b6', '#facc15', '#a855f7'][Math.floor(fh2 * 97) % 4];
                        shaped('flores', face, a, h1 - h0, yb + z0 - 0.2, yb + z0 + 0.16, 0.38, 0.36, col, T);
                    }
                    if (o.lintel) {   // dintel de piedra con clave, y ménsulas bajo el alféizar
                        faceBox(face, h0 - 0.3, h1 + 0.3, yb + z1 + 0.14, yb + z1 + 0.42, 0.2, 0.2, o.lintel, T);
                        faceBox(face, a - 0.16, a + 0.16, yb + z1 + 0.06, yb + z1 + 0.5, 0.24, 0.24, o.lintel, T);
                        for (const x of [h0 - 0.1, h1 + 0.1]) faceBox(face, x - 0.07, x + 0.07, yb + z0 - 0.34, yb + z0 - 0.12, 0.2, 0.22, o.lintel, T);
                    }
                    faceBox(face, h0, h1, yb + z0, yb + z1, 0, 0.04, o.glass || '#bfe3f2', { ...T, mat: 'pane' });
                    if (rng() < 0.4) faceBox(face, h0 - 0.05, h0 + 0.35, yb + z0 + 0.1, yb + z1, -0.2, 0.05, pick(rng, CURTAINS), T);
                } else {
                    // Hoja (u hojas, si es ancha) cerrada en el hueco: se abre hacia dentro con E (doorLeaves)
                    const leaf = o.doorColor || '#5b3a1e', n2 = hl.w > 2 ? 2 : 1, lw = hl.w / n2 - 0.05, nn = sgn[face] * half[face];
                    for (let j = 0; j < n2; j++) {
                        const m = n2 === 1 ? a : a + (j ? 1 : -1) * hl.w / 4;
                        const flip = j === 1, ry = (face < 2 ? 0 : PI / 2) + (flip ? PI : 0);
                        const [cx, cz] = face < 2 ? [m, nn] : [nn, m], c = Math.cos(ry), s2 = Math.sin(ry);
                        // Caja en el sistema de la hoja (x a lo largo desde el centro, z hacia fuera de la pared)
                        const at = (lx, y, lz, sx, sy, sz, col, mat) => b('box', cx + lx * c + lz * s2, y, cz - lx * s2 + lz * c, sx, sy, sz, col, { ...T, ry, ...(mat ? { mat } : {}) });
                        const y0 = yb + 0.22, hh = z1 - 0.25, dk = shade(leaf, 0.78), lt = shade(leaf, 1.18);
                        const leafObj = {};
                        try {
                            CUR_DOOR = { inward: (flip ? 1 : -1) * sgn[face], leaf: leafObj, main: true };
                            at(0, y0, 0, lw, hh, 0.14, leaf);
                            CUR_DOOR = { inward: CUR_DOOR.inward, leaf: leafObj };
                            for (const sd of [-1, 1]) {
                                at(0, y0 + 0.22, sd * 0.08, lw * 0.66, hh * 0.38, 0.03, dk);         // cuarterón de abajo
                                at(0, y0 + hh * 0.55, sd * 0.08, lw * 0.66, hh * 0.33, 0.03, dk);     // y de arriba
                                at(0, y0 + hh * 0.5, sd * 0.08, lw * 0.8, 0.06, 0.02, lt);           // moldura
                                at(lw / 2 - 0.13, y0 + 0.98, sd * 0.1, 0.07, 0.16, 0.05, '#a1a1aa', 'metal');   // placa
                                at(lw / 2 - 0.2, y0 + 1.03, sd * 0.14, 0.16, 0.04, 0.04, '#d4d4d8', 'metal');  // manilla
                            }
                        } finally { CUR_DOOR = null; }
                    }
                }
            }
        }
    }
    // Escalón de entrada si el suelo queda alto
    // (según el suelo de delante de la puerta, no la base del edificio: en cuesta la puerta va arriba)
    const fz = (lx, lz) => { const [mx, my] = b.toMap(lx, lz); return F - ENV.groundAt(mx, my); };
    const LF = fz(tileC(doorI, nz - 1)[0], d / 2 + 1.2), LB = backI >= 0 ? fz(tileC(backI, 0)[0], -d / 2 - 1.2) : 9;
    if (LF > 0.5 && LF <= 0.9) {
        const [dx0] = tileC(doorI, nz - 1);
        b('box', dx0, 0, d / 2 + 0.75, 2.2, L + 0.1, 1.2, '#a8a29e', NR);
    } else if (LF > 0.9) {
        // Rampa en la casilla de delante de la puerta: sube del suelo (F - 4 m) a la planta baja
        const [dx0] = tileC(doorI, nz - 1);
        const [gx, gyy] = tileOfL(dx0, d / 2 + CELL / 2);
        const q = P({ kind: 'ramp', gx, gy: gyy, lvl: -1, dir: dirOfL(0, -1) });
        const T = { nr: true, piece: q };
        for (let k = 0; k < 10; k++) {
            const top = L - WALL_H + (k + 1) * 0.4;
            if (top <= 0.05) continue;
            b('box', dx0, 0, d / 2 + CELL - (k + 0.5) * 0.4, CELL - 0.3, top, 0.4, k % 2 ? '#a8a29e' : '#d6d3d1', T);
        }
    }

    // --- Forjados (suelo de cada planta y techo de la de debajo), por tramos de casillas ---
    for (let lv = 0; lv <= floors; lv++) {
        const y = L + lv * WALL_H;
        for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
            if (hole.has(key(i, j) + ',' + lv)) continue;
            const T = { nr: true, piece: floorP(i, j, lv) };    // cada casilla, rompible por separado
            if (lv === floors) roofMap.set(i + ',' + j, T.piece);
            floorMap.set(key(i, j) + ',' + lv, T.piece);
            const [x, z] = tileC(i, j);
            if (lv) b('box', x, y - (lv === floors ? 0.02 : 0), z, CELL, lv === floors && !attic ? 0.2 : 0.18, CELL, inner, { ...T, mat: 'room' });
            if (lv < floors || attic) b('box', x, y + (lv ? 0.18 : 0), z, CELL, lv ? 0.02 : 0.2, CELL, nave?.floor(i, j, lv) || floorC, { ...T, mat: nave?.floor(i, j, lv) ? 'flat' : 'room' });
        }
    }
    // --- Escaleras en U (una casilla): 2 tramos de 6 peldaños macizos, descansillo, muro central,
    // barandillas hacia las casillas de dentro y, arriba, alrededor del hueco ---
    const stairC = o.stair || '#78716c', railC = o.rail || '#3f3f46';
    const inside = (i, j) => i >= 0 && i < nx && j >= 0 && j < nz;
    for (const r of ramps) {
        const q = rampP(r.i, r.j, r.lvl, r.dx, r.dz);
        q.shape = 'u';
        const T = { nr: true, piece: q, mat: 'room' }, [tx, tz] = tileC(r.i, r.j), Lx = -r.dz, Lz = r.dx;
        const yb = L + r.lvl * WALL_H, H2 = WALL_H / 2, NS = 6, RUN = CELL * 0.75 / NS, RISE = H2 / NS, fw = CELL / 2 - 0.1;
        // a: a lo largo (desde el centro, hacia el fondo), c: de lado (hacia +s)
        const at = (a, y, c, sa, sy, sc, color, opts = T) => r.dx
            ? b('box', tx + r.dx * a + Lx * c, y, tz + Lz * c, sa, sy, sc, color, opts)
            : b('box', tx + Lx * c, y, tz + r.dz * a + Lz * c, sc, sy, sa, color, opts);
        const aOf = (t) => (t - 0.5) * CELL;
        for (let k = 0; k < NS; k++) {
            // Tramo A (lado s < 0,5): sube desde la boca
            const aA = aOf((k + 0.5) * RUN / CELL), topA = (k + 1) * RISE;
            at(aA, yb + 0.03, -CELL / 4, RUN + 0.01, topA - 0.08, fw, stairC);   // (0,03: la base no coincide con el techo de abajo)
            at(aA, yb + topA - 0.05, -CELL / 4, RUN + 0.03, 0.05, fw + 0.02, floorC);
            // Tramo B (lado s > 0,5): baja hacia la boca desde el descansillo (se sube hacia la boca)
            const aB = aOf(0.75 - (k + 0.5) * RUN / CELL), topB = H2 + (k + 1) * RISE;
            at(aB, yb + 0.03, CELL / 4, RUN + 0.01, topB - 0.08, fw, stairC);
            at(aB, yb + topB - 0.05, CELL / 4, RUN + 0.03, 0.05, fw + 0.02, floorC);
            // Muro central, a la altura del pasamanos del tramo B
            at(aB, yb + 0.03, 0, RUN + 0.01, topB + 0.92, 0.16, inner, { nr: true, mat: 'room' });
        }
        // Descansillo del fondo
        at(aOf(0.875), yb + 0.03, 0, CELL * 0.25, H2 - 0.08, CELL - 0.2, stairC);
        at(aOf(0.875), yb + H2 - 0.05, 0, CELL * 0.25 + 0.02, 0.05, CELL - 0.18, floorC);
        // Barandillas: a los lados de los tramos que dan a otra casilla, en el descansillo si el fondo
        // da a otra casilla y, en la planta de arriba, alrededor del hueco (menos por donde se sale)
        const rail = (a0, a1, c, y0, y1) => {        // de (a0, y0) a (a1, y1) por el lado c
            const n = Math.max(2, Math.round(Math.abs(a1 - a0) / 0.6));
            for (let k = 0; k <= n; k++) { const t = k / n; at(a0 + (a1 - a0) * t, y0 + (y1 - y0) * t, c, 0.06, 0.95, 0.06, railC); }
            const len = Math.hypot(a1 - a0, y1 - y0), ang = Math.atan2(y1 - y0, a1 - a0);
            const am = (a0 + a1) / 2, ym = (y0 + y1) / 2 + 0.92;
            r.dx ? b('box', tx + r.dx * am + Lx * c, ym, tz + Lz * c, len, 0.07, 0.09, railC, { nr: true, rz: r.dx * ang })
                : b('box', tx + Lx * c, ym, tz + r.dz * am + Lz * c, 0.09, 0.07, len, railC, { nr: true, rx: -r.dz * ang });
        };
        const edge = CELL / 2 - 0.08, lat = (sg) => inside(r.i + Lx * sg, r.j + Lz * sg), far = inside(r.i + r.dx, r.j + r.dz);
        if (lat(-1)) { rail(aOf(0.05), aOf(0.75), -edge, yb, yb + H2); rail(aOf(0.75), aOf(1) - 0.1, -edge, yb + H2, yb + H2); }
        if (lat(1)) { rail(aOf(0.75), aOf(0.05), edge, yb + H2, yb + WALL_H); rail(aOf(0.75), aOf(1) - 0.1, edge, yb + H2, yb + H2); }
        if (far) rail(-edge, edge, aOf(1) - 0.08, yb + H2, yb + H2), 0;
        // Arriba: lados y fondo del hueco, y la mitad de la boca que da al tramo A
        const yu = yb + WALL_H + 0.18;
        if (lat(-1)) rail(aOf(0) + 0.1, r.attic ? aOf(0.62) : aOf(1) - 0.1, -edge, yu, yu);   // (en el desván, hasta donde deja el tejado)
        if (lat(1) && !r.attic) rail(aOf(0.75), aOf(1) - 0.1, edge, yu, yu);
        if (far && !r.attic) { const a = aOf(1) - 0.08; for (let k = 0; k <= 6; k++) at(a, yu, -edge + k * 2 * edge / 6, 0.06, 0.95, 0.06, railC, { nr: true }); at(a, yu + 0.92, 0, 0.09, 0.07, CELL - 0.2, railC, { nr: true }); }
        { const a = aOf(0) + 0.08; for (let k = 0; k <= 3; k++) at(a, yu, -edge + k * (CELL / 2 - 0.1) / 3, 0.06, 0.95, 0.06, railC, { nr: true }); at(a, yu + 0.92, -CELL / 4, 0.09, 0.07, CELL / 2, railC, { nr: true }); }
    }

    // --- Tabique con puerta (plantas con sitio de sobra) ---
    let partI = -1;
    const partJd = [];
    if (partOn) {
        const p = partI = partCol, x = -w / 2 + p * CELL;
        for (let f = 0; f < floors; f++) {
            const yb = L + f * WALL_H, jd = partJd[f] = 1 + Math.floor(rng() * (nz - 1));
            for (let j = 1; j < nz; j++) {
                const z0 = -d / 2 + j * CELL, z1 = z0 + CELL, hl = j === jd ? DOOR_HOLE : null;
                const T = { nr: true, piece: wallP(x, z0, x, z1, f, hl), mat: 'room' };
                if (hl) {
                    const zc = (z0 + z1) / 2;
                    b('box', x, yb, (z0 + zc - hl.w / 2) / 2, 0.2, WALL_H, zc - hl.w / 2 - z0, inner, T);
                    b('box', x, yb, (z1 + zc + hl.w / 2) / 2, 0.2, WALL_H, z1 - zc - hl.w / 2, inner, T);
                    b('box', x, yb + hl.z1, zc, 0.2, WALL_H - hl.z1, hl.w, inner, T);
                } else b('box', x, yb, (z0 + z1) / 2, 0.2, WALL_H, CELL, inner, T);
            }
        }
    }

    if (nave) for (const [i, j, ax, hl] of nave.walls) {   // tabiques: ax 'x', al lado +x de la casilla; 'z', al lado +z
        const [cx, cz] = tileC(i, j), v = ax === 'x', yb = L, T = { nr: true, piece: v ? wallP(cx + 2, cz - 2, cx + 2, cz + 2, 0, hl ? DOOR_HOLE : null) : wallP(cx - 2, cz + 2, cx + 2, cz + 2, 0, hl ? DOOR_HOLE : null), mat: 'room' };
        const put = (a, y, len, hh, color = inner, th = 0.2) => (v ? b('box', cx + 2, y, cz + a, th, hh, len, color, T) : b('box', cx + a, y, cz + 2, len, hh, th, color, T));
        if (hl) {
            const e = DOOR_HOLE.w / 2, s = 2 - e;
            put(-e - s / 2, yb, s, WALL_H); put(e + s / 2, yb, s, WALL_H); put(0, yb + DOOR_HOLE.z1, DOOR_HOLE.w, WALL_H - DOOR_HOLE.z1);
            for (const sg of [-1, 1]) put(sg * (e + 0.07), yb + 0.2, 0.14, DOOR_HOLE.z1 - 0.1, hl, 0.3);
            put(0, yb + DOOR_HOLE.z1, DOOR_HOLE.w + 0.28, 0.16, hl, 0.3);
        } else put(0, yb, CELL, WALL_H);
    }

    // --- Lámparas y mobiliario (solo decorado) ---
    let FP = null;   // suelo de la casilla del mueble: si cae, el mueble desaparece con él
    const FNR = () => (FP ? { nr: true, piece: FP } : NR);
    // (azar propio, según el sitio: el del pueblo no se toca y el resto del mapa sale igual)
    const [fsx, fsy] = b.toMap(0, 0);
    let fs = (Math.round(fsx * 400) * 7919 + Math.round(fsy * 400) * 104729 + 13) % 2147483647;
    const fr = () => (fs = (fs * 48271) % 2147483647) / 2147483647;
    const last = {};   // último color de cada mueble (no repetir: dos sofás seguidos, de distinto color)
    const paint = (m) => {
        const n = FURN_COLORS[m] || 1;
        if (n < 2) return 0;
        let c = Math.floor(fr() * n);
        if (c === last[m]) c = (c + 1) % n;
        return (last[m] = c);
    };
    const used = {};   // conjuntos ya puestos en este edificio (primero, los que no han salido)
    // Conjunto de muebles (furnitureSets.js; formas: Furniture3D.js) pieza a pieza: cada mueble es un objeto
    // rompible con su modelo, apoyado en el suelo de la casilla (si el suelo cae, se rompe). Las alfombras
    // desaparecen con el suelo y lo colgado, con su pared. wall: pared de detrás ({ q, open })
    const kitSet = (cxl, yb, czl, rot, name, wall) => {
        const set = FURN_SETS[name], s = sub(b, cxl, czl, rot, yb + 0.2);   // (encima del forjado)
        const K = setK(set), kin = {};
        for (const p of set.p) {
            if (p.wall && (!wall || wall.open)) continue;
            const d = FURN_DIMS[p.m], c = p.m in kin ? kin[p.m] : (kin[p.m] = paint(p.m));   // (las sillas de una mesa, iguales)
            const put = (opt) => {
                CUR_MDL = p.m + ':' + c; CUR_MDLK = K;
                try { s('box', p.x * K, p.y, p.z * K, d[0] * K, Math.max(0.02, d[1] * K), d[2] * K, '#a8a29e', { ...opt, ry: p.r }); } finally { CUR_MDL = null; CUR_MDLK = 1; }
            };
            if (p.wall) { put({ nr: true, piece: wall.q }); continue; }
            if (d[1] < 0.3) { put(FNR()); continue; }
            PROP_ON = FP ? [FP] : null;
            try { asProp('mueble', () => put({}))(); } finally { PROP_ON = null; }
        }
    };
    const setK = (set) => Math.min(1, (CELL - 0.24) / set.w, (CELL - 0.3) / set.d);
    // Conjunto para una estancia: el propio del tipo de edificio o el general; con ventana detrás, mejor uno bajo
    const setH = (n) => Math.max(...FURN_SETS[n].p.map(p => (p.wall ? 0 : FURN_DIMS[p.m][1])));
    const choose = (kind, center, open) => {
        let l = (center ? FURN_CENTER[kind] : FURN_STYLE[o.furn]?.[kind] || FURN_ROOMS[kind]) || [];
        if (!l.length) return null;
        if (open) { const low = l.filter(n => setH(n) <= 2.5); if (low.length) l = low; }
        const min = Math.min(...l.map(n => used[n] || 0));
        l = l.filter(n => (used[n] || 0) === min);
        const n = l[Math.floor(fr() * l.length)];
        used[n] = (used[n] || 0) + 1;
        return n;
    };
    // Casillas sin muebles: un cuadro, un póster o un reloj en la pared; en medio de la sala, una alfombra
    const cozy = !['barn', 'junk', 'store', 'gas', 'mine', 'none'].includes(o.furn);
    const single = (m, lx, y, lz, rot, piece) => {
        CUR_MDL = m + ':' + paint(m);
        try { const d = FURN_DIMS[m]; sub(b, lx, lz, rot, y)('box', 0, 0, 0, ...d, '#a8a29e', { nr: true, piece }); } finally { CUR_MDL = null; }
    };
    const wallOf = (i, j, f) => {
        const [face, k, ox, oz, rot] = j === 0 ? [1, i, 0, -1, 0] : j === nz - 1 ? [0, i, 0, 1, PI] : i === 0 ? [3, j, -1, 0, PI / 2] : i === nx - 1 ? [2, j, 1, 0, -PI / 2] : [];
        if (face === undefined) return null;
        const q = wallMap.get(face + ',' + k + ',' + f);
        return q ? { q, open: !!q.hole, ox, oz, rot } : null;
    };
    const decorate = (i, j, f, yb) => {
        const [tx, tz] = tileC(i, j), W = wallOf(i, j, f), r = fr();
        if (o.furn === 'mine') return;
        if (!W) {
            if (cozy && r < 0.6) single(fr() < 0.5 ? 'alfombra' : 'alfombraRedonda', tx, yb + 0.2, tz, fr() < 0.5 ? 0 : PI / 2, floorMap.get(key(i, j) + ',' + f) || null);
        } else if (!W.open && r < 0.75) {
            const m = cozy ? ['cuadro', 'cuadroAlto', 'poster', 'cuadro', 'relojPared'][Math.floor(fr() * 5)] : ['poster', 'relojPared', 'poster'][Math.floor(fr() * 3)];
            const e = CELL / 2 - 0.16;
            single(m, tx + W.ox * e, yb + 1.95, tz + W.oz * e, W.rot, W.q);
        }
    };
    const SETS = {
        home: ['dormitorio', 'salon', 'cocina', 'escritorio', 'libreria', 'tele', 'bano', 'comedor', 'infantil', 'individual', 'cocinita',
            'barra', 'lavadero', 'ducha', 'lectura', 'salongrande', 'recibidor', 'estudio', 'musica', 'salonvintage', 'armario'],
        shop: ['libreria', 'escaparate', 'trastienda', 'oficina', 'cafeteria', 'cajas', 'escritorio', 'estudio', 'escaparate'],
        store: ['cajas', 'trastienda', 'oficina', 'cajas', 'trastienda'],
        barn: ['heno', 'cajas', 'heno', 'heno'],
        mine: ['cajas'],
        none: [],
    }[o.furn || 'home'] || ['table'];
    // Plantas pensadas como una vivienda, oficina u hotel: cada planta lleva su lista de estancias (sin
    // repetir hasta que se acaben) en lugar de muebles al azar
    const one = (...l) => pick(rng, l);
    const HOME = () => [one('cocina', 'cocinita', 'barra'), one('salon', 'salongrande', 'salonvintage'), one('dormitorio', 'armario'),
        one('bano', 'ducha'), 'comedor', one('individual', 'infantil'), 'tele', one('escritorio', 'estudio', 'lectura'), 'libreria',
        'lavadero', one('recibidor', 'musica'), one('dormitorio', 'individual')];
    // Casa de varias plantas: abajo la zona de día, arriba los dormitorios
    const DAY = () => shuffle([one('cocina', 'cocinita', 'barra'), one('salon', 'salongrande', 'salonvintage'), 'comedor', one('bano', 'ducha'),
        'recibidor', 'tele', one('lectura', 'musica'), 'lavadero', 'libreria']);
    const NIGHT = () => shuffle([one('dormitorio', 'armario'), one('individual', 'infantil'), one('bano', 'ducha'), one('escritorio', 'estudio'),
        one('dormitorio', 'armario', 'individual'), 'libreria', 'tele', 'lectura']);
    const PLAN = {
        home: (f) => (floors === 1 ? HOME() : f === 0 ? DAY() : NIGHT()),
        shop: (f) => (f === 0 ? shuffle(['escaparate', 'trastienda', 'escaparate', 'cajas', 'libreria', 'cafeteria', 'escaparate'])
            : shuffle(['oficina', 'trastienda', 'cajas', 'escritorio', 'trastienda', 'estudio'])),
        store: () => shuffle(['cajas', 'trastienda', 'oficina', 'cajas', 'lavadero', 'trastienda', 'escritorio', 'cajas']),
        barn: () => shuffle(['heno', 'cajas', 'heno', 'trastienda', 'heno', 'lavadero', 'cajas']),
        greenhouse: () => shuffle(['escaparate', 'cajas', 'escaparate', 'libreria', 'trastienda']),   // (estantes con plantas)
        junk: () => shuffle(['oficina', 'escritorio', 'cajas', 'trastienda', 'tele', 'barra', 'cajas']),
        snack: () => shuffle(['barra', 'cafeteria', 'cocinita', 'comedor', 'barra', 'cajas']),
        gas: () => shuffle(['escaparate', 'trastienda', 'cafeteria', 'barra', 'cajas', 'escaparate']),
        disco: () => shuffle(['barra', 'musica', 'salongrande', 'cafeteria', 'barra', 'tele', 'musica']),
        tea: () => shuffle(['comedor', 'cafeteria', 'lectura', 'musica', 'barra', 'libreria']),
        sport: () => shuffle(['ducha', 'bano', 'lavadero', 'cajas', 'recibidor', 'comedor', 'ducha', 'oficina']),   // (vestuarios)
        motel: (f) => shuffle([one('dormitorio', 'armario'), one('bano', 'ducha'), 'tele', 'individual', one('bano', 'ducha'), f === 0 ? 'recibidor' : 'escritorio']),
        // Edificios especiales
        chapel: () => shuffle(['libreria', 'lectura', 'recibidor', 'libreria', 'comedor', 'musica']),
        castle: (f) => (f === 0 ? shuffle(['comedor', 'salonvintage', 'libreria', 'barra', 'cocina', 'lectura', 'comedor'])
            : shuffle([one('dormitorio', 'armario'), 'libreria', 'lectura', one('bano', 'ducha'), 'armario', 'escritorio'])),
        hall: () => shuffle(['comedor', 'barra', 'cajas', 'comedor', 'cocina', 'trastienda', 'comedor', 'cajas']),
        tower: (f) => shuffle(f === 0 ? ['recibidor', 'cajas', 'trastienda', 'oficina'] : ['oficina', 'escritorio', 'estudio', 'libreria', 'cajas', 'lectura']),
        cinema: (f) => (f === 0 ? ['recibidor', 'barra', 'cafeteria', 'salongrande', 'lectura', 'barra', 'comedor'] : shuffle(['oficina', 'trastienda', 'cajas', 'salon', 'musica'])),
        flats: (f) => (f === 0 && o.shopFloor ? shuffle(['escaparate', 'trastienda', 'cafeteria', 'libreria', 'cajas']) : HOME()),
        office: (f) => (f === 0 ? ['recibidor', 'cafeteria', 'lectura', 'oficina', 'libreria']
            : [...shuffle(['oficina', 'oficina', 'oficina', 'estudio', 'escritorio']), 'libreria', 'trastienda', 'barra', 'oficina', 'escritorio']),
        hotel: (f) => (f === 0 ? ['recibidor', 'cafeteria', 'salongrande', 'barra', 'lectura', 'musica', 'comedor']
            : shuffle([one('dormitorio', 'armario'), one('bano', 'ducha'), one('dormitorio', 'armario'), 'individual', one('bano', 'ducha'), 'tele', 'escritorio', 'salon'])),
    }[o.furn];
    function shuffle(l) { for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; } return l; }
    const aside = new Map();       // casilla con mueble hondo contra la pared -> cuánto se aparta el paso de los bots
    const furnished = new Set();   // casillas con mueble (i,j,f): ahí no va un cofre
    for (let f = 0; f < floors; f++) {
        const yb = L + f * WALL_H;
        const plan = PLAN ? PLAN(f) : null;
        let pk = 0;
        for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
            const [tx, tz] = tileC(i, j);
            if ((i + j) % 2 === 0 && !hole.has(key(i, j) + ',' + (f + 1))) b('box', tx, yb + WALL_H - 0.12, tz, 0.7, 0.1, 0.7, '#fff7d6', { nr: true, mat: 'lamp', piece: floorMap.get(key(i, j) + ',' + (f + 1)) || null });
            if (stairT.has(key(i, j) + ',' + f) || hole.has(key(i, j) + ',' + f)) continue;
            if (f === 0 && j === nz - 1 && (i === doorI || o.mouths?.includes(i))) continue;     // entradas despejadas
            if (f === 0 && j === 0 && i === backI) continue;
            if (nave && !nave.furn(i, j, f)) continue;
            const edge = i === 0 || j === 0 || i === nx - 1 || j === nz - 1;
            if (rng() > (o.furnP ?? (plan ? (edge ? 0.85 : 0.5) : 0.55))) { if (!atticT.has(key(i, j) + ',' + f)) decorate(i, j, f, yb); continue; }
            let kind;
            if (plan) {   // (en el centro solo lo que no estorba: el siguiente de la lista que valga, sin gastarlo)
                if (!edge) {
                    const c = plan.indexOf('comedor');
                    if (c >= 0) { plan.splice(c, 1); kind = 'comedor'; }
                    else if ((o.furn === 'office' && rng() < 0.4) || ((o.furn === 'store' || o.furn === 'junk') && rng() < 0.6)) kind = 'cajas';
                    else if (o.furn === 'barn' && rng() < 0.7) kind = rng() < 0.6 ? 'heno' : 'cajas';
                    else if (['shop', 'gas', 'greenhouse'].includes(o.furn) && fr() < 0.7) kind = 'shop';
                    else { if (!atticT.has(key(i, j) + ',' + f)) decorate(i, j, f, yb); continue; }
                }
                else { kind = plan[pk % plan.length]; pk++; }
            } else {
                if (!SETS.length) continue;
                kind = pick(rng, SETS);
            }
            if (atticT.has(key(i, j) + ',' + f)) continue;   // (escalera del desván; el azar, gastado igual)
            // Contra la pared más cercana; en el centro, solo lo que no estorba
            const W = edge ? wallOf(i, j, f) : null;
            if (!edge && !FURN_CENTER[kind]) continue;
            const name = choose(kind, !edge, W?.open);
            if (!name) continue;
            const off = W ? CELL / 2 - FURN_SETS[name].d * setK(FURN_SETS[name]) / 2 - 0.15 : 0;
            if (W) {
                const over = Math.min(1.1, FURN_SETS[name].d * setK(FURN_SETS[name]) + 0.15 + 0.4 - CELL / 2);
                if (over > 0) aside.set(key(i, j) + ',' + f, [-W.ox * over, -W.oz * over]);
            }
            FP = floorMap.get(key(i, j) + ',' + f) || null;
            kitSet(tx + (W ? W.ox * off : 0), yb, tz + (W ? W.oz * off : 0), W ? W.rot : fr() < 0.5 ? 0 : PI / 2, name, W);
            FP = null;
            furnished.add(key(i, j) + ',' + f);
        }
    }

    // --- Tejado en rampa y desván ---
    // El tejado son piezas de la cuadrícula (una por casilla, como las rampas de los jugadores: 4 m de lado y 4 de
    // subida) y por dentro queda hueco: q.tj = lados desde los que sube (Builds.surfaceHeight). Los piñones son paredes
    // de casilla recortadas (q.poly). Cada pieza se rompe sola y lo que se queda sin apoyo cae.
    let roofH = 0;
    if (attic) {
        const lr = localRng(b, 61), R = attic, Y = L + floors * WALL_H, R2 = Math.SQRT2, M = R.mat || 'roof';
        const dark = shade(R.color, 0.8), trim = R.trim || shade(R.color, 0.58), beamC = R.beam || '#6b4a2f', wallC = (o.wallF && o.wallF[floors - 1]) || wall;
        const V = { E: [1, 0], O: [-1, 0], S: [0, 1], N: [0, -1] };   // (hacia dónde sube: +x, -x, +z, -z)
        const all = [];
        for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) all.push([i, j]);
        const maxN = Math.max(...all.map(([i, j]) => roofAt(i, j).n));
        roofH = Math.max(...all.map(([i, j]) => { const r = roofAt(i, j); return (r.n + (r.dirs.length === 1 || (r.dirs.length === 2 && r.dirs[0] !== OPP[r.dirs[1]]) ? 1 : 0.5)) * WALL_H; }));
        const quad = (a, k) => a.map(([x, z]) => { for (let q = 0; q < k; q++) [x, z] = [z, -x]; return x + ',' + z; }).sort().join('|');
        for (const [i, j] of all) {
            const { n, dirs } = roofAt(i, j), [cx, cz] = tileC(i, j), [gx, gyy] = tileOfL(cx, cz), y0 = Y + n * WALL_H;
            const vs = dirs.map(k => V[k]), md = vs.map(v => dirOfL(...v));
            const q = P({ kind: 'ramp', gx, gy: gyy, lvl: floors + n, dir: md[0], tj: md });
            const T = { nr: true, piece: q };
            roofMap.set(key(i, j), q);
            // La losa de la casilla
            const want = quad(vs, 0);
            for (const [name, set] of Object.entries(ROOF_TILES)) {
                if (set.length !== vs.length) continue;
                const k = [0, 1, 2, 3].find(k => quad(set, k) === want);
                if (k === undefined) continue;
                b(name, cx, y0, cz, CELL, WALL_H, CELL, R.color, { ...T, mat: M, ry: k * PI / 2 });
                break;
            }
            // Cada faldón de la casilla. on(t, s): t = altura (0..1), s = a lo ancho; up = separación del faldón
            for (const v of vs) {
                const a = [-v[1], v[0]], has = (x, z) => vs.some(e => e[0] === x && e[1] === z);
                const opp = has(-v[0], -v[1]), pa = has(a[0], a[1]), pb = has(-a[0], -a[1]), tMax = opp || (pa && pb) ? 0.5 : 1;
                const span = (t) => [pa ? t : 0, pb ? 1 - t : 1], ry = Math.atan2(v[1], -v[0]);
                const on = (type, t, s, up, len, th, wd, color, opts = {}) => {
                    const m = (t - 0.5) * CELL, c = (s - 0.5) * CELL, h = up / R2;
                    b(type, cx + v[0] * m + a[0] * c - v[0] * h, y0 + t * WALL_H + h, cz + v[1] * m + a[1] * c - v[1] * h, len, th, wd, color, { ...T, mat: 'flat', ...opts, ry, rz: -PI / 4 });
                };
                const row = 1 / 8, len = CELL * R2;
                if (R.thatch) {
                    for (let k = 0; k < 5; k++) for (let m = 0; m < 6; m++) {
                        const t = 1 - (k + 0.5) / 5, s = (m + 0.5) / 6, [s0, s1] = span(t);
                        if (t > tMax + 0.02 || s < s0 || s > s1) continue;
                        on('box', t, s, 0.02 + lr() * 0.05, len / 5 * 1.4, 0.24, CELL / 6 + 0.03, shade(R.color, 0.9 + lr() * 0.16 - (k % 2 ? 0.05 : 0)));
                    }
                } else if (M === 'metal') {   // chapa: nervios a favor de la pendiente
                    for (let m = 0; m < 5; m++) on('box', tMax / 2, (m + 0.5) / 5, 0, len * tMax, 0.09, 0.12, dark, { mat: 'metal' });
                } else for (let k = 0; k < 8 * tMax + (n ? 0 : 1); k++) {   // (la última, sobre el alero)
                    const t = tMax - (k + 0.55) * row, [s0, s1] = span(Math.max(0, t)), wd = (s1 - s0) * CELL;
                    if (wd < 0.3) continue;
                    on('box', t - row * 0.2, (s0 + s1) / 2, 0, 0.14, 0.06, wd, dark);
                    const m = Math.max(1, Math.round(wd / 2.2));
                    for (let e = 0; e < m; e++) {
                        const h = Math.abs(Math.sin((gx * 7 + k) * 12.9 + (gyy * 3 + e) * 78.2) * 43758.5) % 1;
                        on('tejas', t, s0 + (e + 0.5) / m * (s1 - s0), 0.02, len * row * 1.12, 0.1, wd / m, shade(R.color, 0.93 + h * 0.17), { mat: 'leaf' });
                    }
                }
                // Nieve cuajada desde la cumbrera, con el borde irregular
                if (R.snow) {
                    const top = (roofH - n * WALL_H) / WALL_H - (tMax === 1 ? 1 : 0.5);   // casillas de faldón que quedan por encima
                    for (let m = 0; m < 5; m++) {
                        const s = (m + 0.5) / 5, h = Math.abs(Math.sin((gx + gyy) * 5.3 + m * 1.7 + (gx - gyy) * 0.9) * 971.3) % 1;
                        const Ls = roofH / WALL_H * (0.38 + 0.3 * h) - top, l = Math.min(tMax, Ls);
                        if (l < 0.08) continue;
                        const t = tMax - l / 2, [s0, s1] = span(t);
                        if (s < s0 || s > s1) continue;
                        on('box', t, s, 0.1, len * l, 0.24, CELL / 5 + 0.03, R.snow, { nr: true });
                    }
                }
                // Alero, tabla y canalón (solo en la fila de abajo)
                if (!n) {
                    const e = R.eave ?? 0.6, w0 = CELL, oo = { mat: M === 'metal' ? 'metal' : 'flat' };
                    on('box', -e / CELL / 2, 0.5, -0.1, e * R2 + 0.12, 0.2, w0, R.color, oo);
                    on('box', -e / CELL, 0.5, -0.2, 0.12, 0.28, w0, trim, oo);
                    if (!R.thatch) b('canalon', cx - v[0] * (CELL / 2 + e + 0.1), y0 - e - 0.05, cz - v[1] * (CELL / 2 + e + 0.1), CELL, 0.2, 0.2, trim, { ...T, mat: 'metal', ry: v[0] ? PI / 2 : 0 });
                }
                // Por dentro: dos pares de madera
                for (const s of [0.25, 0.75]) {
                    const t1 = Math.min(tMax, pa ? s : 1, pb ? 1 - s : 1);
                    if (t1 > 0.2) on('box', t1 / 2, s, -0.36, len * t1 + 0.12, 0.18, 0.14, beamC, { mat: 'room' });
                }
                // Remate de cada piñón: el faldón sale un poco y lleva su tabla
                if (R.ridge !== 'hip') for (const [e, end] of [[1, edgeOf(i, j, a[0], a[1])], [0, edgeOf(i, j, -a[0], -a[1])]]) {
                    if (!end) continue;
                    const s = e ? 1 : 0, sg = e ? 1 : -1, l = tMax + (n ? 0 : 0.12), t = tMax - l / 2, w = R.verge ?? 0.4;
                    on('box', t, s + sg * w / CELL / 2, -0.17, len * l, 0.18, w, R.color, { mat: M === 'metal' ? 'metal' : 'flat' });
                    on('box', t, s + sg * w / CELL, -0.26, len * l, 0.34, 0.1, trim);
                }
            }
            // Cumbrera y limatesas
            const opp2 = dirs.some(k => dirs.includes(OPP[k])), rx = dirs.includes('S') && dirs.includes('N');
            if (dirs.length === 2 && opp2) b('box', cx, y0 + 2 - 0.12, cz, rx ? CELL : 0.42, 0.24, rx ? 0.42 : CELL, trim, { ...T, mat: 'flat' });
            if (dirs.length === 1 && n === maxN) {   // (casa de casillas pares: la cumbrera cae entre dos; la lleva la primera)
                const v = vs[0];
                if (v[0] > 0 || v[1] > 0) b('box', cx + v[0] * 2, y0 + WALL_H - 0.12, cz + v[1] * 2, v[0] ? 0.42 : CELL, 0.24, v[0] ? CELL : 0.42, trim, { ...T, mat: 'flat' });
            }
            if (dirs.length === 2 && !opp2) {
                const vx = vs[0][0] + vs[1][0], vz = vs[0][1] + vs[1][1];
                b('box', cx, y0 + 2 - 0.05, cz, 0.36, 0.16, CELL * Math.sqrt(3), trim, { ...T, mat: 'flat', ry: Math.atan2(vx, vz), rx: -Math.atan(1 / R2) });
            }
        }
        // Piñones: paredes de casilla hasta el tejado
        if (R.ridge !== 'hip') {
            const alongX = R.ridge === 'x', N = alongX ? nz : nx;
            for (const e of [-1, 1]) for (let k = 0; k < N; k++) {
                const n = Math.min(k, N - 1 - k), mid = N % 2 && k === (N - 1) / 2, face = alongX ? (e > 0 ? 2 : 3) : (e > 0 ? 0 : 1);
                const c = -N * 2 + (k + 0.5) * CELL, e0 = e * (alongX ? w : d) / 2;
                const put = (type, u, y, off, su, sy, th, color, T, ry = 0) => alongX
                    ? b(type, e0 + e * off, y, c + u, su, sy, th, color, { ...T, ry: ry - PI / 2 }) : b(type, c + u, y, e0 + e * off, su, sy, th, color, { ...T, ry });
                const wl = (lv, hl) => alongX ? wallP(e0, c - 2, e0, c + 2, lv, hl) : wallP(c - 2, e0, c + 2, e0, lv, hl);
                for (let f = 0; f <= n; f++) {
                    const y = Y + f * WALL_H, full = f < n, win = full && f === 0 && R.window !== false && (N % 2 ? mid : N < 6 || k % 2 === 1);
                    const q = wl(floors + f, win ? WIN_HOLE : null), T = { nr: true, piece: q };
                    wallMap.set(face + ',' + k + ',' + (floors + f), q);
                    if (!full) {
                        // (u de la pieza: a lo largo de +x o +y del mapa; la pendiente, hacia el centro)
                        const p = (u) => alongX ? b.toMap(e0, c + u) : b.toMap(c + u, e0), A = p(-2), B = p(2), fwd = q.ax === 'h' ? B[0] > A[0] : B[1] > A[1];
                        const up = (k < N / 2) === fwd;
                        q.poly = mid ? [[0, 0], [1, 0], [0.5, 0.5]] : up ? [[0, 0], [1, 0], [1, 1]] : [[0, 0], [1, 0], [0, 1]];
                    }
                    for (const [off, color, m] of [[0.075, wallC], [-0.075, inner, 'room']]) {
                        const O = m ? { ...T, mat: m } : T;
                        if (win) {
                            const h0 = WIN_HOLE.w / 2, z0 = Math.max(0.2, WIN_HOLE.z0), z1 = WIN_HOLE.z1, side = (CELL - WIN_HOLE.w) / 2;
                            for (const s of [-1, 1]) put('box', s * (h0 + side / 2), y, off, side, WALL_H, 0.15, color, O);
                            put('box', 0, y, off, WIN_HOLE.w, z0, 0.15, color, O); put('box', 0, y + z1, off, WIN_HOLE.w, WALL_H - z1, 0.15, color, O);
                        } else if (full) put('box', 0, y, off, CELL, WALL_H, 0.15, color, O);
                        else if (mid) for (const s of [-1, 1]) put('cuna', s * 1, y - 0.1, off, 2, 2, 0.15, color, O, s > 0 ? PI : 0);
                        else put('cuna', 0, y - 0.1, off, CELL, WALL_H, 0.15, color, O, k < N / 2 ? 0 : PI);
                    }
                    if (win) {
                        const z0 = Math.max(0.2, WIN_HOLE.z0), z1 = WIN_HOLE.z1, W = WIN_HOLE.w;
                        put('marco', 0, y + z0 - 0.1, 0.17, W + 0.26, z1 - z0 + 0.22, 0.2, frame, T, alongX ? (e > 0 ? PI : 0) : (e > 0 ? 0 : PI));
                        put('box', 0, y + z0 - 0.12, 0.2, W + 0.4, 0.12, 0.3, frame, T);
                        put('box', 0, y + z0, 0, W, z1 - z0, 0.04, o.glass || '#bfe3f2', { ...T, mat: 'pane' });
                    }
                }
                // Respiradero redondo en el piñón (sin ventana)
                if (N === 2 && k === 0) { const q = wallMap.get(face + ',0,' + floors); for (const [r, off, col] of [[1.3, 0.17, frame], [0.96, 0.2, '#2b2f36']]) alongX ? b('cylc', e0 + e * off, Y + 1.7, 0, r, 0.08, r, col, { nr: true, piece: q, rz: PI / 2 }) : b('cylc', 0, Y + 1.7, e0 + e * off, r, 0.08, r, col, { nr: true, piece: q, rx: PI / 2 }); }
            }
        }
        // Dentro: una bombilla colgada cada dos casillas y trastos bajos junto al alero (los cofres, en los sitios libres)
        const SH = 1.2;   // cuánto se aparta el paso del alero
        for (const [i, j] of all) {
            const k = key(i, j) + ',' + floors, { n, dirs } = roofAt(i, j), [cx, cz] = tileC(i, j);
            if (!n) aside.set(k, dirs.reduce((s, e) => [s[0] + V[e][0] * SH * (dirs.includes(OPP[e]) ? 0 : 1), s[1] + V[e][1] * SH * (dirs.includes(OPP[e]) ? 0 : 1)], [0, 0]));
            if (hole.has(k) || stairT.has(k)) continue;
            const slab = floorMap.get(k);
            if (n === maxN && (i + j) % 2 === 0) {
                const v = dirs.length === 1 ? V[dirs[0]] : [0, 0], top = y1(i, j), q = roofMap.get(key(i, j));
                b('box', cx + v[0] * 1.7, top - 1.1, cz + v[1] * 1.7, 0.05, 0.7, 0.05, '#3f3f46', { nr: true, piece: q });
                b('sphere', cx + v[0] * 1.7, top - 1.2, cz + v[1] * 1.7, 0.3, 0.34, 0.3, '#fff1c1', { nr: true, piece: q, mat: 'lamp' });
            }
            if (n || dirs.length !== 1) continue;
            const v = V[dirs[0]], a = [-v[1], v[0]];
            if (lr() < 0.5) {
                const m = ['cajon', 'barril', 'juguetes', 'cajon', 'herramientas'][Math.floor(lr() * 5)], D = FURN_DIMS[m], g = 0.62, side = lr() < 0.5 ? -1 : 1;
                PROP_ON = [slab]; CUR_MDL = m + ':0'; CUR_MDLK = g;
                try { asProp('mueble', () => b('box', cx + v[0] * 0.05 + a[0] * side * 1.1, Y + 0.2, cz + v[1] * 0.05 + a[1] * side * 1.1, D[0] * g, D[1] * g, D[2] * g, '#a8a29e', { ry: Math.atan2(v[0], v[1]) }))(); } finally { PROP_ON = null; CUR_MDL = null; CUR_MDLK = 1; }
            }
        }
        function y1(i, j) { const r = roofAt(i, j); return Y + (r.n + (r.dirs.length === 1 ? 0.92 : 0.5)) * WALL_H - 0.3; }
    }

    // --- Cubierta curva de una nave (o.arch = { rise, color, truss }): chapa por casillas sobre cerchas de celosía ---
    if (o.arch) {
        const R = o.arch, Y = L + floors * WALL_H, H = (x) => R.rise * (1 - (2 * x / w) ** 2), lc = shade(R.color, 1.18);
        for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
            const [cx, cz] = tileC(i, j), [gx, gyy] = tileOfL(cx, cz), a = H(cx - 2), c = H(cx + 2), up = c > a ? 1 : -1;
            const q = P({ kind: 'ramp', gx, gy: gyy, lvl: floors, dir: dirOfL(up, 0), tj: [dirOfL(up, 0)], arc: [Math.min(a, c), Math.max(a, c)] });
            roofMap.set(key(i, j), q);
            const T = { nr: true, piece: q, mat: 'metal' }, rz = Math.atan2(c - a, CELL), len = Math.hypot(CELL, c - a);
            const ez = j === 0 ? -0.4 : j === nz - 1 ? 0.4 : 0, dz = CELL + Math.abs(ez);
            b('box', cx, Y + (a + c) / 2 - 0.1, cz + ez / 2, len + 0.06, 0.12, dz, R.color, { ...T, rz });
            b('box', cx, Y + (a + c) / 2 - 0.15, cz, len + 0.04, 0.04, CELL, '#a9b1b8', { ...T, mat: 'room', rz });   // (por dentro, más clara)
            for (let k = 0; k < 4; k++) b('box', cx, Y + (a + c) / 2 - 0.16, cz - 1.5 + k, len + 0.04, 0.26, 0.2, lc, { ...T, rz });
            if (i === 0 || i === nx - 1) {   // alero y canalón
                const s = i ? 1 : -1;
                b('box', s * (w / 2 + 0.3), Y - 0.24, cz + ez / 2, 0.7, 0.12, dz, R.color, { ...T, rz: -s * 0.3 });
                b('box', s * (w / 2 + 0.66), Y - 0.42, cz + ez / 2, 0.2, 0.22, dz, R.trim, T);
            }
            if (ez) b('box', cx, Y + (a + c) / 2 - 0.34, cz + ez * 6, len + 0.06, 0.4, 0.12, R.trim, { ...T, rz });
            // Correas a lo largo y, cada dos casillas, la cercha: cordón de arriba, cordón de abajo, montante y diagonal
            if (i % 2) b('box', cx - 2, Y + a - 0.46, cz, 0.16, 0.22, CELL, R.truss, T);
            if (j % 2 === 0 && j) {
                const z = cz - 2, y0 = Y - 0.55, low = (x) => y0 + H(x) * 0.42, top = (x) => Y + H(x) - 0.42;
                const bar = (x0, ya, x1, yb, t) => beam(b, [x0, ya, z], [x1, yb, z], t, t, R.truss, T);
                bar(cx - 2, top(cx - 2), cx + 2, top(cx + 2), 0.24); bar(cx - 2, low(cx - 2), cx + 2, low(cx + 2), 0.24);
                if (i) bar(cx - 2, low(cx - 2), cx - 2 + 0.001, top(cx - 2), 0.16);
                bar(cx - 2, low(cx - 2), cx, top(cx), 0.13); bar(cx, top(cx), cx + 2, low(cx + 2), 0.13);
                if (i % 3 === 1 && R.lamp) {
                    b('box', cx, low(cx) - 0.5, z, 1.6, 0.22, 0.7, '#3f4650', T);
                    b('box', cx, low(cx) - 0.56, z, 1.4, 0.08, 0.55, '#fff7d6', { ...T, mat: 'lamp' });
                }
            }
        }
        // Testeros: paredes de casilla cortadas con la curva
        for (const e of [-1, 1]) for (let i = 0; i < nx; i++) {
            const [cx] = tileC(i, 0), z = e * d / 2, a = H(cx - 2), c = H(cx + 2), q = wallP(cx - 2, z, cx + 2, z, floors, null);
            const flip = b.toMap(cx + 2, z), or = b.toMap(cx - 2, z), fwd = q.ax === 'h' ? flip[0] > or[0] : flip[1] > or[1];
            const [u0, u1] = (fwd ? [a, c] : [c, a]).map(v => v / WALL_H);
            q.poly = [[0, 0], [1, 0], [1, u1], [0, u0]].filter((p, k, l) => !k || p[0] !== l[k - 1][0] || p[1] !== l[k - 1][1]);
            wallMap.set((e > 0 ? 0 : 1) + ',' + i + ',' + floors, q);
            const lo = Math.min(a, c) - 0.05;
            for (const [off, col, m] of [[0.075, wall], [-0.075, inner, 'room']]) {
                const T = { nr: true, piece: q, ...(m ? { mat: m } : {}) };
                if (lo > 0) b('box', cx, Y, z + e * off, CELL, lo, 0.15, col, T);
                b('cuna', cx, Y + Math.max(0, lo) - 0.05, z + e * off, CELL, Math.abs(c - a), 0.15, col, { ...T, ry: c > a ? 0 : PI });
            }
        }
    }

    for (const k of atticT) stairT.add(k);
    // --- Registro para la física ---
    for (const q of pieces) MAP.pieces.push(q);
    MAP.indoor.push({
        x0: Math.min(ax, cx), y0: Math.min(ay, cy), x1: Math.max(ax, cx), y1: Math.max(ay, cy),
        lo: F, top: F + floors * WALL_H + 0.2 + (o.arch ? o.arch.rise : 0), res: mat === 'wood' ? 1 : mat === 'metal' ? 3 : 2,
        ...indoorNav(b, { nx, nz, floors, attic: atticUp, F, L: LF, LB, tileC, hole, ramps, stairT, doorI, backI, partI, partJd, furnished, aside, roofAt, nave, mouths: o.mouths }),
    });
    const s = L ? sub(b, 0, 0, 0, L) : b;
    s.doors = doors;
    return { L, s, h: L + floors * WALL_H, doorX: tileC(doorI, 0)[0], walls: wallMap, roof: roofMap, floors: floorMap, attic: roofH };
}

// Cuerpo principal de un edificio: hueco y con interior si cae en la cuadrícula; si no, macizo.
// Devuelve r (sistema local donde seguir dibujando, elevado lo que suba el suelo), hollow y doorX.
// Pared (pieza física) más cercana a un punto local (lx, y, lz) de un edificio hueco: los adornos de
// fachada la llevan como pieza y desaparecen con ella al romperse. Caras: 0 delante (+z), 1 detrás,
// 2 derecha (+x), 3 izquierda.
function wallFinder(walls, w, d, floors) {
    return (lx, y, lz) => {
        const byX = w / 2 - Math.abs(lx) < d / 2 - Math.abs(lz);
        const face = byX ? (lx > 0 ? 2 : 3) : (lz > 0 ? 0 : 1), a = byX ? lz : lx, len = byX ? d : w;
        const k = clamp(Math.floor((a + len / 2) / CELL), 0, Math.round(len / CELL) - 1);
        const f = clamp(Math.floor(y / WALL_H), 0, floors - 1);
        return walls.get(face + ',' + k + ',' + f) || null;
    };
}
// Envuelve el sistema de un edificio hueco para que todo lo que se dibuje pegado a él cuelgue de una
// pieza física: lo de las fachadas (hasta 2,6 m fuera) de la pared de detrás y lo de encima de la
// azotea de su casilla. Al romperse la pieza, desaparece con ella. Lo de más lejos (4,6 m) queda igual.
function glue(b, info, w, d, floors) {
    if (!info.hollow || !info.wallAt) return b;
    const h = floors * WALL_H;
    const f = (type, x, y, z, sx, sy, sz, color, o = {}) => {
        if (o.piece) return b(type, x, y, z, sx, sy, sz, color, o);
        const out = Math.max(Math.abs(x) - w / 2, Math.abs(z) - d / 2);
        if (propDepth || out > 4.6 || (out < -0.5 && y < h - 0.3)) return b(type, x, y, z, sx, sy, sz, color, o);   // (objetos rompibles, lejos, o dentro del edificio)
        // Losa o remate que cubre toda la azotea: por casillas, cada trozo con la suya
        if (type === 'box' && y >= h - 0.4 && sx >= w - 0.6 && sz >= d - 0.6 && Math.abs(x) < 0.3 && Math.abs(z) < 0.3) {
            const nx = Math.round(w / CELL), nz = Math.round(d / CELL), ex = (sx - w) / 2, ez = (sz - d) / 2;
            for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
                const x0 = -w / 2 + i * CELL - (i === 0 ? ex : 0), x1 = -w / 2 + (i + 1) * CELL + (i === nx - 1 ? ex : 0);
                const z0 = -d / 2 + j * CELL - (j === 0 ? ez : 0), z1 = -d / 2 + (j + 1) * CELL + (j === nz - 1 ? ez : 0);
                const cx = -w / 2 + (i + 0.5) * CELL, cz = -d / 2 + (j + 0.5) * CELL;
                const piece = info.roofUnder(cx - 0.01, cz - 0.01, cx + 0.01, cz + 0.01)[0];
                if (piece) b(type, (x0 + x1) / 2, y, (z0 + z1) / 2, x1 - x0, sy, z1 - z0, color, { ...o, nr: true, piece });
            }
            return;
        }
        let piece = null;
        if (y >= h - 0.3 && out < -0.3) piece = info.roofUnder(x - 0.01, z - 0.01, x + 0.01, z + 0.01)[0] || info.roofUnder(x - 4, z - 4, x + 4, z + 4)[0];
        if (!piece) piece = info.wallAt(clamp(x, -w / 2, w / 2), clamp(y + sy / 2, 0.1, h - 0.1), clamp(z, -d / 2, d / 2));
        return b(type, x, y, z, sx, sy, sz, color, piece ? { ...o, nr: true, piece } : o);
    };
    Object.assign(f, b);
    return f;
}
// Contenedor marítimo alto (3,4 m: cabe el jugador, que mide 2,85), un objeto rompible que se dibuja con modelo
// (Models3D: shipContainer…). open: null (cerrado), 'one' (sin puertas en +z) o 'both' (abierto por los dos
// extremos); los abiertos tienen suelo, paredes y techo para poder entrar y subirse encima.
const CONT_H = 3.4, CONT_COLORS = ['#6d28d9', '#7c3aed', '#0f766e', '#14b8a6', '#c2410c', '#ea580c', '#15803d', '#475569'];   // (alto; colores de los patios de contenedores)
function shipBox(b, x, y, z, color, open = null, ry = 0) {
    const s = sub(b, x, z, ry, y);
    asProp(open === 'both' ? 'shipContainerThru' : open ? 'shipContainerOpen' : 'shipContainer', () => {
        if (!open) { s('box', 0, 0, 0, 2.45, CONT_H, 6.1, color, { mat: 'metal' }); return; }
        for (const sg of [-1, 1]) s('box', sg * 1.15, 0, 0, 0.15, CONT_H, 6.1, color, { mat: 'metal' });
        s('box', 0, CONT_H - 0.15, 0, 2.45, 0.15, 6.1, color, { mat: 'metal' });
        s('box', 0, 0, 0, 2.3, 0.2, 6.1, '#4b3b2c', { mat: 'metal' });   // (suelo)
        if (open === 'one') s('box', 0, 0, -2.98, 2.45, CONT_H, 0.15, color, { mat: 'metal' });
    })();
}
function body(b, rng, w, d, floors, color, o = {}) {
    const sh = shell(b, rng, w, d, floors, { wall: color, ...o });
    if (sh) {
        const info = body2(sh, w, d, floors);
        info.r = glue(sh.s, info, w, d, floors);   // (todo lo que se dibuje pegado al edificio cuelga de su pieza)
        return info;
    }
    b('box', 0, 0, 0, w, floors * WALL_H, d, color);
    return { r: b, hollow: false, doorX: o.doorX ?? 0 };
}
function body2(sh, w, d, floors) {
    return {
        r: sh.s, hollow: true, doorX: sh.doorX, attic: sh.attic,   // (attic: lo que sube el tejado en rampa, m)
        wallAt: wallFinder(sh.walls, w, d, floors),
        floorAt: (lx, lz, lv) => sh.floors.get(clamp(Math.floor((lx + w / 2) / CELL), 0, Math.round(w / CELL) - 1) + ',' + clamp(Math.floor((lz + d / 2) / CELL), 0, Math.round(d / CELL) - 1) + ',' + lv) || null,
        // Casillas de la azotea bajo un rectángulo local (para lo que se apoya en ella)
        roofUnder: (x0, z0, x1, z1) => {
            const out = [];
            for (let j = Math.floor((z0 + d / 2) / CELL); j <= Math.floor((z1 + d / 2 - 1e-3) / CELL); j++)
                for (let i = Math.floor((x0 + w / 2) / CELL); i <= Math.floor((x1 + w / 2 - 1e-3) / CELL); i++) { const q = sh.roof.get(i + ',' + j); if (q) out.push(q); }
            return out;
        },
    };
}

const A = {
    // ===== Ciudad =====
    // Torre de oficinas con muro cortina, montantes, vestíbulo acristalado y coronación
    officeTower(b, rng, o = {}) {
        const [w, d] = b.fit(Math.min(o.w || 18, 14 + rng() * 6), Math.min(o.d || 18, 13 + rng() * 5));
        const floors = o.floors || 7 + Math.floor(rng() * 4), fh = WALL_H, h = floors * fh;
        const core = pick(rng, ['#d6d3d1', '#cbd5e1', '#94a3b8', '#e7e5e4', '#a8a29e']);
        const gl = pick(rng, ['#5b86b0', '#4f7da3', '#6a9cc0', '#3e6f8f', '#7aa6c2']);
        const stone = '#e2dccd', spand = pick(rng, ['#334155', '#1e293b', '#475569']);
        // Hueca en toda su altura: cada casilla de pared se rompe sola (con sus montantes y antepechos)
        const info = body(b, rng, w, d, floors, core, { mat: 'stone', furn: 'office', winP: 0.97, glass: gl, frame: spand, doorColor: '#1e293b', wallF: ['#c4b9a3'] });
        b = glue(info.r, info, w, d, floors);
        if (!info.hollow) {
            b('box', 0, 0, 0, w, h, d, core);
            for (let f = 1; f < floors; f++) b('box', 0, f * fh + 0.5, 0, w + 0.14, fh - 1.0, d + 0.14, gl, { mat: 'glass' });
        }
        // Basamento de piedra (planta baja) con su cornisa
        ring(b, w, d, 0, 0.6, '#8c8578', 0.1);
        ring(b, w, d, fh - 0.35, 0.45, stone, 0.25);
        // Muro cortina: vidrio por casilla y planta (cada panel con su pared), antepechos oscuros y montantes
        for (const [face, len] of [[0, w], [1, w], [2, d], [3, d]]) {
            const n = Math.round(len / CELL), sg = face % 2 ? -1 : 1, off = (face < 2 ? d : w) / 2 + 0.27;
            for (let f = 1; f < floors; f++) for (let k = 0; k < n; k++) {
                const t = -len / 2 + (k + 0.5) * CELL;
                face < 2 ? b('box', t, f * fh + 0.5, sg * off, CELL, fh - 0.75, 0.06, gl, { mat: 'glass' })
                    : b('box', sg * off, f * fh + 0.5, t, 0.06, fh - 0.75, CELL, gl, { mat: 'glass' });
            }
        }
        for (let f = 1; f < floors; f++) ring(b, w, d, f * fh - 0.25, 0.75, spand, 0.1);
        for (const [face, len] of [[0, w], [1, w], [2, d], [3, d]]) {
            const n = Math.round(len / CELL), sg = face % 2 ? -1 : 1;
            for (let i = 0; i <= n * 2; i++) {
                const t = -len / 2 + i * CELL / 2, main = i % 2 === 0, th = main ? 0.32 : 0.14;
                for (let f = 1; f < floors; f++) {
                    const off = (face < 2 ? d : w) / 2 + 0.15 + th / 2;
                    face < 2 ? b('box', clamp(t, -len / 2 + th / 2, len / 2 - th / 2), f * fh, sg * off, th, fh, th, main ? core : '#94a3b8', main ? {} : { mat: 'metal' })
                        : b('box', sg * off, f * fh, clamp(t, -len / 2 + th / 2, len / 2 - th / 2), th, fh, th, main ? core : '#94a3b8', main ? {} : { mat: 'metal' });
                }
            }
        }
        // Vestíbulo: marquesina, rótulo y apliques
        b('box', 0, 3.3, d / 2 + 1.6, w * 0.5, 0.35, 3.2, '#334155');
        b('box', 0, 3.65, d / 2 + 0.4, w * 0.4, 0.5, 0.1, pick(rng, ['#e2e8f0', '#fbbf24', '#22d3ee']), { mat: 'neon' });
        for (const x of [-w * 0.22, w * 0.22]) b('cyl', x, 0, d / 2 + 2.9, 0.18, 3.3, 0.18, '#94a3b8', { mat: 'metal' });
        // Coronación: cornisa, ático retranqueado con su vidrio y equipo
        ring(b, w, d, h - 0.5, 0.5, stone, 0.35);
        b('box', 0, h, 0, w, 0.2, d, '#4a4844');
        parapet(b, w, d, h, stone, 0.9);
        const cw = w - 4, cd = d - 4, ch = 3.2;
        b('box', 0, h + 0.2, 0, cw, ch, cd, core);
        b('box', 0, h + 0.8, 0, cw + 0.1, ch - 1.4, cd + 0.1, gl, { mat: 'glass' });
        b('box', 0, h + 0.2 + ch, 0, cw + 0.5, 0.4, cd + 0.5, '#475569');
        if (rng() < 0.5) {
            b('cyl', 0, h + 0.6 + ch, 0, Math.min(cw, cd) - 2, 0.15, Math.min(cw, cd) - 2, '#374151');
            b('box', -1.2, h + 0.76 + ch, 0, 0.5, 0.05, 3.4, '#f8fafc'); b('box', 1.2, h + 0.76 + ch, 0, 0.5, 0.05, 3.4, '#f8fafc'); b('box', 0, h + 0.76 + ch, 0, 2.4, 0.05, 0.5, '#f8fafc');
        } else {
            b('box', cw * 0.25, h + 0.6 + ch, 0, 3, 1.6, 2.4, '#c9ccd1', { mat: 'metal' });
            b('cyl', -cw * 0.25, h + 0.6 + ch, -cd * 0.2, 0.3, 7, 0.3, '#9ca3af', { mat: 'metal' });
            b('sphere', -cw * 0.25, h + 7.7 + ch, -cd * 0.2, 0.6, 0.6, 0.6, '#ef4444', { mat: 'neon' });
        }
        return Math.max(w, d) / 2 + 1;
    },

    // Bloque clásico (Pisos Picados): piedra sillar o ladrillo, zócalo, esquinas de sillares, imposta
    // por planta, ventanas con dintel y clave, cornisa con canecillos, escalera de incendios y azotea
    // con depósito de agua, aparatos de aire y caseta de escalera
    tenement(b, rng, o = {}) {
        const [w, d] = b.fit(Math.min(o.w || 18, 12 + rng() * 6), Math.min(o.d || 14, 10 + rng() * 4));
        const floors = o.floors || 4 + Math.floor(rng() * 3), fh = WALL_H, h = floors * fh;
        let seed = Math.floor(rng() * 2147483646) + 1;
        const r = () => (seed = (seed * 16807) % 2147483647) / 2147483647;   // (detalles: no gastan el rng del pueblo)
        const brick = r() < 0.4;
        const col = o.wall || (brick ? pick(r, PAL.brick) : pick(r, ['#d9d0bc', '#cfc5ae', '#c4b9a3', '#e2dccd', '#b9b2a4']));
        const stone = '#e2dccd', plinth = pick(r, ['#8c8578', '#7d776c']), dark = '#2b2b2b';
        const { r: s, hollow, doorX, wallAt, roofUnder } = body(b, rng, w, d, floors, col, { mat: 'stone', furn: 'flats', shopFloor: r() < 0.5, wallF: [plinth], frame: stone, lintel: brick ? stone : '#cfc5ae', doorColor: '#3b2f2a' });
        b = s;
        if (!hollow) { b('box', 0, 0, 0, w + 0.1, h, d + 0.1, col); windowGrid(b, w, d, floors, fh, 0, { frame: stone, skipDoor: true }); }
        // Todo lo de la fachada cuelga de la pared que tiene detrás: si se rompe, desaparece con ella
        const pc = (x, y, z) => (wallAt ? wallAt(x, y, z) : null);
        const fb = (type, x, y, z, sx, sy, sz, color, opts = {}) => b(type, x, y, z, sx, sy, sz, color, { nr: true, ...opts, piece: pc(x, y + sy / 2, z) });
        const doors = b.doors || [];
        // Moldura corrida alrededor del edificio, por tramos de 4 m (cada uno con su pared) y sin tapar puertas
        const band = (y, hh, color, out) => {
            for (const [face, len] of [[0, w], [1, w], [2, d], [3, d]]) {
                const n = Math.round(len / CELL), sg = face % 2 ? -1 : 1, ext = face < 2 ? out : 0;
                for (let k = 0; k < n; k++) {
                    let a0 = -len / 2 + k * CELL - (k === 0 ? ext : 0), a1 = a0 + CELL + (k === 0 ? ext : 0) + (k === n - 1 ? ext : 0);
                    const segs = [[a0, a1]];
                    for (const g of doors) if (g.face === face && y < g.top && g.a > a0 && g.a < a1) { const s0 = segs.pop(); segs.push([s0[0], g.a - g.w / 2 - 0.12], [g.a + g.w / 2 + 0.12, s0[1]]); }
                    for (const [p0, p1] of segs) {
                        if (p1 - p0 < 0.02) continue;
                        const m = (p0 + p1) / 2, L = p1 - p0, off = (face < 2 ? d : w) / 2 + 0.15 + out / 2;
                        face < 2 ? fb('box', m, y, sg * off, L, hh, out, color) : fb('box', sg * off, y, m, out, hh, L, color);
                    }
                }
            }
        };
        band(0, 0.7, '#7d776c', 0.08);           // zócalo
        band(fh - 0.3, 0.45, stone, 0.2);        // cornisa de la planta baja
        for (let f = 2; f < floors; f++) band(f * fh - 0.12, 0.2, stone, 0.1);   // impostas
        // Sillares en las esquinas (alternos, largo y corto), desde la primera planta
        if (!brick || r() < 0.8) for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
            for (let k = 0, y = fh + 0.15; y < h - 1.2; k++, y += 0.6) {
                const lx = k % 2 ? 0.95 : 0.55, lz = k % 2 ? 0.55 : 0.95;
                fb('box', sx * (w / 2 + 0.08 - lx / 2), y, sz * (d / 2 + 0.08 - lz / 2), lx, 0.55, lz, stone);
            }
        }
        // Cornisa: friso, canecillos y vuelo
        band(h - 0.9, 0.5, stone, 0.12);
        band(h - 0.4, 0.4, stone, 0.45);
        for (const [face, len] of [[0, w], [1, d]]) {
            const n = Math.floor(len / 0.8);
            for (let i = 0; i < n; i++) {
                const t = -len / 2 + (i + 0.5) * len / n;
                for (const sg of [-1, 1]) face === 0
                    ? fb('box', t, h - 0.62, sg * (d / 2 + 0.3), 0.22, 0.24, 0.42, stone)
                    : fb('box', sg * (w / 2 + 0.3), h - 0.62, t, 0.42, 0.24, 0.22, stone);
            }
        }
        // Pretil por tramos (cada uno con la pared de la última planta de debajo)
        for (const [face, len] of [[0, w], [1, w], [2, d], [3, d]]) {
            const n = Math.round(len / CELL), sg = face % 2 ? -1 : 1;
            for (let k = 0; k < n; k++) {
                const m = -len / 2 + (k + 0.5) * CELL, off = (face < 2 ? d : w) / 2 - 0.15;
                face < 2 ? fb('box', m, h, sg * off, CELL, 0.8, 0.3, stone, { piece: pc(m, h - 1, sg * (d / 2 - 0.1)) })
                    : fb('box', sg * off, h, m, 0.3, 0.8, CELL, stone, { piece: pc(sg * (w / 2 - 0.1), h - 1, m) });
            }
        }
        glue(b, { hollow, wallAt, roofUnder }, w, d, floors)('box', 0, h, 0, w, 0.2, d, '#4a4844');
        const y = h + 0.2;
        // Azotea: cada máquina es un objeto rompible del mapa (se rompe a tiros o a picotazos)
        // (on: rectángulo que pisa; si esas casillas de la azotea caen, el objeto se rompe con ellas)
        const prop = (name, on, fn) => {
            PROP_ON = roofUnder ? roofUnder(...on) : null;
            try { asProp(name, fn)(); } finally { PROP_ON = null; }
        };
        const kx = -w / 2 + 2.6, kz = -d / 2 + 2.4;
        prop('roofHut', [kx - 1.6, kz - 1.4, kx + 1.6, kz + 1.4], () => {   // caseta de la escalera, con su puerta
            b('box', kx, y, kz, 3.2, 2.7, 2.8, col);
            b('box', kx, y + 2.7, kz, 3.5, 0.2, 3.1, stone);
            b('box', kx + 0.4, y, kz + 1.42, 1.0, 2.1, 0.08, '#57534e');
            if (r() < 0.6) { b('box', kx, y + 2.9, kz, 0.06, 2.6, 0.06, '#52525b', { mat: 'metal' }); b('box', kx, y + 4.6, kz, 1.4, 0.05, 0.05, '#52525b', { mat: 'metal' }); }
        });
        const tx = w / 2 - 2.8, tz = (r() - 0.5) * (d - 6);
        if (r() < 0.75) prop('waterTower', [tx - 1.1, tz - 1.1, tx + 1.1, tz + 1.1], () => {   // depósito de agua de madera sobre patas
            for (const [lx, lz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b('box', tx + lx * 0.95, y, tz + lz * 0.95, 0.16, 3.0, 0.16, dark, { mat: 'metal' });
            for (const yy of [1.0, 2.0]) for (const lz of [-0.95, 0.95]) b('box', tx, y + yy, tz + lz, 2.0, 0.08, 0.08, dark, { mat: 'metal' });
            b('box', tx, y + 3.0, tz, 2.6, 0.15, 2.6, '#57534e');
            b('cyl', tx, y + 3.15, tz, 2.6, 2.6, 2.6, '#8b6a46');
            for (const yy of [0.5, 1.4, 2.3]) b('cyl', tx, y + 3.15 + yy, tz, 2.68, 0.1, 2.68, dark, { mat: 'metal' });
            b('cone', tx, y + 5.75, tz, 2.9, 1.0, 2.9, '#57534e');
            b('box', tx + 1.3, y + 3.2, tz, 0.06, 2.4, 0.4, dark, { mat: 'metal' });
        });
        const nAc = 2 + Math.floor(r() * 3);
        for (let i = 0; i < nAc; i++) {
            const ax = -w / 2 + 5 + r() * (w - 10), az = -d / 2 + 2 + r() * (d - 4);
            prop('acUnit', [ax - 0.75, az - 0.6, ax + 0.75, az + 0.6], () => {   // aparato de aire con su ventilador
                b('box', ax, y, az, 1.5, 1.1, 1.2, '#c9ccd1', { mat: 'metal' });
                b('cylc', ax, y + 1.12, az, 0.9, 0.04, 0.9, '#3f3f46', { mat: 'metal' });
                b('box', ax, y + 0.2, az + 0.61, 1.2, 0.7, 0.02, '#71717a', { mat: 'metal' });
            });
        }
        prop('vents', [w / 2 - 2.8, -d / 2 + 0.9, w / 2 - 0.9, -d / 2 + 1.5], () => { for (let i = 0; i < 3; i++) b('cyl', w / 2 - 1.2 - i * 0.7, y, -d / 2 + 1.2, 0.28, 0.9 + i * 0.3, 0.28, '#a1a1aa', { mat: 'metal' }); });
        // Escalera de incendios en un costado: cada planta (rellano, barandilla y tramo) con su pared
        if (floors >= 3) {
            const sg = r() < 0.5 ? -1 : 1, x = sg * (w / 2 + 0.75), L = Math.min(5, d - 2);
            for (let f = 1; f < floors; f++) {
                const yy = f * fh, piece = pc(sg * w / 2, yy + 1, 0), M = { mat: 'metal', nr: true, piece };
                b('box', x, yy - 0.1, 0, 1.4, 0.1, L, dark, M);
                b('box', x + sg * 0.68, yy, 0, 0.05, 1.0, L, dark, M);
                for (const zz of [-L / 2, L / 2]) b('box', x, yy, zz, 1.4, 1.0, 0.05, dark, M);
                for (let k = 0; k < Math.floor(L / 0.5); k++) b('box', x + sg * 0.68, yy, -L / 2 + 0.25 + k * 0.5, 0.04, 1.0, 0.04, dark, M);
                b('box', x + sg * 0.68, yy + 0.95, 0, 0.07, 0.06, L, dark, M);
                if (f < floors - 1) b('box', x - sg * 0.1, yy + fh / 2 - 0.1, f % 2 ? 0.6 : -0.6, 0.7, 0.07, L * 0.8, dark, { ...M, rx: f % 2 ? 0.72 : -0.72 });
            }
        }
        // Puerta: marquesina y apliques (con la pared de la entrada)
        fb('box', doorX, 2.85, d / 2 + 0.7, 2.6, 0.16, 1.3, pick(r, ['#1f3b2f', '#3b1f1f', '#1e293b', '#3f3f46']), { piece: pc(doorX + 2.1, 2.5, d / 2) });
        for (const sx of [-1.6, 1.6]) {
            const piece = pc(doorX + sx, 2.3, d / 2);
            b('box', doorX + sx, 2.2, d / 2 + 0.2, 0.25, 0.35, 0.2, dark, { mat: 'metal', nr: true, piece });
            b('box', doorX + sx, 2.25, d / 2 + 0.31, 0.16, 0.22, 0.04, '#fff1c1', { mat: 'lamp', nr: true, piece });
        }
        return Math.max(w, d) / 2 + 1.5;
    },
    // Bloque de pisos: bajos comerciales con toldos, balcones, impostas y azotea con depósitos
    apartment(b, rng, o = {}) {
        const [w, d] = b.fit(Math.min(o.w || 18, 13 + rng() * 6), Math.min(o.d || 14, 10 + rng() * 4));
        const floors = o.floors || 4 + Math.floor(rng() * 4), fh = WALL_H, h = floors * fh;
        const col = o.wall || pick(rng, PAL.stucco), trim = pick(rng, ['#f8f5ee', '#e7e2d6', '#cbbfa8', '#ffffff']);
        const plinth = pick(rng, ['#6b7280', '#78716c', '#57534e', '#a8a29e', '#7c6f64']);
        const { r, hollow } = body(b, rng, w, d, floors, col, { mat: 'stone', furn: 'flats', wallF: [plinth], frame: trim, doorColor: '#3b2f2a' });
        const g0 = b; b = r;
        if (!hollow) b('box', 0, 0, 0, w + 0.3, fh, d + 0.3, plinth);
        const nShops = Math.max(1, Math.round(w / 7));
        for (let i = 0; i < nShops; i++) {
            const x = -w / 2 + (i + 0.5) * w / nShops, sw = w / nShops;
            if (!hollow) b('box', x, 0.3, d / 2 + 0.2, sw - 1.6, 2.2, 0.1, PAL.glass, { mat: 'glass' });
            b('box', x, 2.6, d / 2 + 0.9, sw - 1.0, 0.18, 1.5, pick(rng, PAL.awnings), { rx: -0.25 });
            if (rng() < 0.6) b('box', x, 2.95, d / 2 + 0.22, sw * 0.55, 0.4, 0.08, pick(rng, PAL.signs), { mat: 'neon' });
        }
        if (hollow) for (let f = 1; f < floors; f++) ring(b, w, d, f * fh - 0.12, 0.24, trim, 0.11);
        else {
            for (let f = 1; f < floors; f++) b('box', 0, f * fh - 0.12, 0, w + 0.22, 0.24, d + 0.22, trim);
            windowGrid(b, w, d, floors - 1, fh, fh, { frame: trim, ww: 1.2, wh: 1.45, spacing: 3.1, ac: 0.12, flowers: 0.12 });
        }
        // Balcones en la fachada
        const nb = Math.max(1, Math.floor(w / 4.4));
        for (let f = 1; f < floors; f++) for (let i = 0; i < nb; i++) {
            if (rng() < 0.3) continue;
            const x = -w / 2 + (i + 0.5) * w / nb;
            b('box', x, f * fh - 0.05, d / 2 + 0.7, 2.8, 0.18, 1.4, trim);
            b('box', x, f * fh + 0.13, d / 2 + 1.36, 2.8, 0.95, 0.06, '#334155', { mat: 'metal' });
            if (rng() < 0.25) b('box', x - 0.6, f * fh + 0.13, d / 2 + 1.0, 0.8, 0.6, 0.6, pick(rng, ['#16a34a', '#15803d']));
        }
        b('box', 0, h, 0, w, 0.25, d, '#56524c');
        parapet(b, w, d, h, trim);
        rooftop(b, rng, w, d, h, col);
        b = g0;
        return Math.max(w, d) / 2 + 1.5;
    },
    // Edificio de ladrillo/hormigón de varias plantas con azotea, pretil y escalera de incendios
    midrise(b, rng, o = {}) {
        const floors = o.floors || 3 + Math.floor(rng() * 4), fh = WALL_H;
        const [w, d] = b.fit(Math.min(o.w || 17, 11 + rng() * 6), Math.min(o.d || 15, 10 + rng() * 5)), h = floors * fh;
        const col = o.wall || (rng() < 0.6 ? pick(rng, PAL.brick) : pick(rng, PAL.city));
        const trim = '#d8d2c4';
        const { r, hollow, doorX } = body(b, rng, w, d, floors, col, { mat: 'stone', furn: 'flats', shopFloor: rng() < 0.5, frame: trim, doorColor: '#3b2f2a' });
        b = r;
        if (hollow) {
            ring(b, w, d, 0, 0.6, '#8f8a80', 0.06);
            for (let f = 1; f < floors; f++) ring(b, w, d, f * fh - 0.15, 0.25, trim, 0.08);
            ring(b, w, d, h - 0.9, 0.9, trim, 0.2);
        } else {
            b('box', 0, 0, 0, w + 0.25, 0.6, d + 0.25, '#8f8a80');
            for (let f = 1; f < floors; f++) b('box', 0, f * fh - 0.15, 0, w + 0.2, 0.25, d + 0.2, trim);
            b('box', 0, h - 0.9, 0, w + 0.45, 0.9, d + 0.45, trim); // cornisa
            windowGrid(b, w, d, floors, fh, 0, { skipDoor: true, ac: 0.16 });
            b('box', 0, 0, d / 2 + 0.06, 2.4, 2.8, 0.15, '#3b2f2a');
        }
        b('box', doorX, 2.9, d / 2 + 0.75, 3.6, 0.2, 1.2, pick(rng, ['#1f6f5b', '#7f1d1d', '#1e3a8a']));
        b('box', 0, h, 0, w, 0.25, d, '#56524c');
        parapet(b, w, d, h, trim);
        rooftop(b, rng, w, d, h, col);
        if (floors >= 3 && rng() < 0.7) {
            const sx = (rng() < 0.5 ? -1 : 1) * (w / 2 + 0.7);
            for (let f = 1; f < floors; f++) {
                b('box', sx, f * fh - 0.1, 0, 1.3, 0.12, 4, '#2b2b2b', { mat: 'metal' });
                b('box', sx + Math.sign(sx) * 0.6, f * fh, 0, 0.06, 0.9, 4, '#2b2b2b', { mat: 'metal' });
                b('box', sx, f * fh - fh / 2, f % 2 ? 0.8 : -0.8, 0.9, 0.08, 3.6, '#2b2b2b', { mat: 'metal', rx: f % 2 ? 0.75 : -0.75 });
            }
        }
        return Math.max(w, d) / 2 + 1;
    },
    // Tienda de una o dos plantas (cafetería, panadería, farmacia...) con escaparate y terraza
    shop(b, rng, o = {}) {
        const [w, d] = b.fit(Math.min(o.w || 14, 10 + rng() * 5), Math.min(o.d || 12, 9 + rng() * 3));
        const floors = rng() < 0.5 ? 2 : 1, h = floors * WALL_H;
        const kind = Math.floor(rng() * 4);
        const wall = o.wall || pick(rng, kind === 2 ? ['#f0fdf4', '#ecfeff'] : PAL.stucco.concat(PAL.brick));
        const acc = pick(rng, PAL.awnings);
        const info = body(b, rng, w, d, floors, wall, { mat: 'stone', furn: 'shop', winP: 0.9, frame: '#e5e7eb', doorColor: '#1f2937' }), { hollow } = info;
        const g0 = b; b = glue(info.r, info, w, d, floors);
        if (!hollow) {
            b('box', 0, 0.35, d / 2 + 0.06, w * 0.82, 2.6, 0.1, PAL.glass, { mat: 'glass' });
            b('box', 0, 0, d / 2 + 0.1, 1.6, 2.5, 0.12, '#1f2937', { mat: 'glass' });
        }
        // Toldo a rayas
        for (let i = 0; i < 6; i++) b('box', -w * 0.42 + (i + 0.5) * w * 0.84 / 6, 3.0, d / 2 + 1.0, w * 0.84 / 6, 0.15, 2.0, i % 2 ? '#f8fafc' : acc, { rx: -0.3 });
        b('box', 0, h - 1.4, d / 2 + 0.1, w * 0.6, 1.0, 0.12, acc);
        b('box', 0, h - 1.25, d / 2 + 0.18, w * 0.5, 0.7, 0.06, pick(rng, PAL.signs), { mat: 'neon' });
        if (kind === 2) { b('box', w / 2 - 1, h - 2.4, d / 2 + 0.5, 0.25, 1.2, 0.8, '#22c55e', { mat: 'neon' }); b('box', w / 2 - 1, h - 2.05, d / 2 + 0.5, 0.25, 0.4, 1.4, '#22c55e', { mat: 'neon' }); }
        if (floors === 2 && !hollow) windowGrid(b, w, d, 1, WALL_H, WALL_H, { frontOnly: true, frame: '#f8f5ee', ww: 1.3, wh: 1.4 });
        b('box', 0, h, 0, w + 0.3, 0.35, d + 0.3, '#6b7280');
        b('box', w * 0.2, h + 0.35, -d * 0.2, 1.8, 1.0, 1.4, '#c9ccd1', { mat: 'metal' });
        // Terraza: mesas con sombrilla
        if (kind === 0 || rng() < 0.3) for (const x of [-w * 0.3, w * 0.3]) asProp('picnic', () => {
            b('cyl', x, 0, d / 2 + 3.4, 0.9, 0.75, 0.9, '#e5e7eb', { mat: 'metal' });
            b('cyl', x, 0.75, d / 2 + 3.4, 0.08, 1.6, 0.08, '#e5e7eb');
            b('cone', x, 2.1, d / 2 + 3.4, 2.6, 0.6, 2.6, acc);
        })();
        b = g0;
        return Math.max(w, d) / 2 + 1;
    },
    // Supermercado con aparcamiento delante (usa toda la manzana)
    supermarket(b, rng, o = {}) {
        const W = o.w || 44, D = o.d || 40;
        const d0 = Math.min(D * 0.48, 24), bz = -D / 2 + d0 / 2 + 1;
        const [w, d] = b.fit(Math.min(W - 2, 40), d0 - 2, 0, bz), h = 2 * WALL_H;
        b.g('rect', 0, 0, W, D, GC.asphaltDark);
        const brand = pick(rng, ['#dc2626', '#16a34a', '#2563eb', '#ea580c']);
        const info = body(sub(b, 0, bz), rng, w, d, 2, '#e7e5e4', { mat: 'stone', furn: 'shop', winP: 0.6, frame: brand, bigDoor: 3.4, doorColor: '#475569', wallF: ['#cfc5ae'] }), { hollow } = info;
        const m = glue(info.r, info, w, d, 2);   // (todo lo pegado al edificio cuelga de su pared o de su azotea)
        if (!hollow) {
            m('box', 0, 0, 0, w, h, d, '#e7e5e4');
            m('box', 0, 0, d / 2 + 0.06, w * 0.35, 3.6, 0.12, PAL.glass, { mat: 'glass' });
        }
        // Zócalo de piedra, faja de la marca, cornisa y escaparates corridos en la planta baja
        ring(m, w, d, 0, 0.5, '#8c8578', 0.08);
        ring(m, w, d, h - 1.4, 1.4, brand, 0.15);
        ring(m, w, d, h - 0.1, 0.3, '#f8fafc', 0.3);
        const nT = Math.round(w / CELL);
        for (let k = 0; k < nT; k++) {
            const x = -w / 2 + (k + 0.5) * CELL;
            if (Math.abs(x - (info.doorX || 0)) < 2.5) continue;
            m('box', x, 0.5, d / 2 + 0.22, CELL - 0.5, 2.7, 0.06, '#9ec5e0', { mat: 'glass' });
            m('box', x, 3.2, d / 2 + 0.3, CELL - 0.3, 0.12, 0.2, '#e7e5e4');
        }
        // Marquesina de la entrada con pilares y rótulo con letras
        m('box', info.doorX || 0, 3.7, d / 2 + 2.2, w * 0.45, 0.4, 4.4, '#f8fafc');
        m('box', info.doorX || 0, 3.55, d / 2 + 4.35, w * 0.45, 0.15, 0.1, brand);
        for (const x of [-w * 0.2, w * 0.2]) m('cyl', (info.doorX || 0) + x, 0, d / 2 + 4.1, 0.45, 3.7, 0.45, '#9ca3af', { mat: 'metal' });
        m('box', 0, h, d / 2 - 0.6, w * 0.45, 2.6, 0.5, '#f8fafc');
        for (let k = 0; k < 6; k++) m('box', -w * 0.18 + k * w * 0.072, h + 0.5, d / 2 - 0.3, w * 0.05, 1.6, 0.2, brand, { mat: 'neon' });
        // Azotea: máquinas de clima, conductos y claraboyas
        for (let i = 0; i < 4; i++) {
            m('box', -w * 0.3 + i * w * 0.2, h, -d * 0.1, 3, 1.4, 2.2, '#c9ccd1', { mat: 'metal' });
            m('cylc', -w * 0.3 + i * w * 0.2, h + 1.42, -d * 0.1, 1.2, 0.05, 1.2, '#3f3f46', { mat: 'metal' });
        }
        m('box', 0, h + 0.4, -d * 0.1 - 1.5, w * 0.62, 0.6, 0.6, '#a1a1aa', { mat: 'metal' });
        for (const x of [-w * 0.3, 0, w * 0.3]) { m('box', x, h, d * 0.25, 2.2, 0.4, 2.2, '#d4d4d8'); m('pyr', x, h + 0.4, d * 0.25, 2.0, 0.6, 2.0, '#8fb4d0', { mat: 'glass' }); }
        // Muelles de carga detrás: portones, topes y un camión (rompible)
        for (const x of [-8, 0, 8]) {
            m('box', x, 0.2, -d / 2 - 0.1, 3.2, 3.2, 0.1, '#475569');
            for (let k = 0; k < 5; k++) m('box', x, 0.5 + k * 0.6, -d / 2 - 0.16, 3.2, 0.05, 0.04, '#64748b');
            for (const sx of [-1.75, 1.75]) m('box', x + sx, 0.2, -d / 2 - 0.25, 0.3, 0.5, 0.35, '#111827');
            m('box', x, 3.5, -d / 2 - 0.6, 3.6, 0.15, 1.2, '#475569');
        }
        A.truck(sub(b, 8, bz - d / 2 - 6, PI), rng);
        // Aparcamiento: plazas y coches
        // Bandas de 16 m: fila de plazas (5 m), pasillo (6 m) y otra fila de plazas mirando al pasillo.
        // Plazas de 2,6 m con líneas en 3D (nítidas), línea de fondo, flechas en el pasillo y plaza
        // de minusválidos (azul) en cada extremo de la primera fila
        const pz0 = bz + d / 2 + 5, pz1 = D / 2 - 1.5, BAND = 16, SPW = 2.6, LW = 0.14;
        const room = pz1 - pz0, bands = Math.max(room >= 6 ? 1 : 0, Math.floor(room / BAND));
        const n = Math.floor((W - 4) / SPW), x0 = -n * SPW / 2;
        const z00 = pz0 + Math.max(0, room - bands * BAND) / 2;
        for (let r = 0; r < bands; r++) {
            const zt = z00 + r * BAND, full = room >= (r + 1) * BAND;   // (si no cabe la banda entera, una sola fila)
            for (const [za, face] of full ? [[zt, PI], [zt + 11, 0]] : [[zt + room - 5.5, 0]]) {   // (fila de arriba mira al pasillo: +z; la de abajo, -z)
                b.g('rect', 0, face ? za : za + 5, n * SPW, LW, GC.dash, DECAL);                 // línea de fondo
                for (let i = 0; i <= n; i++) b.g('rect', x0 + i * SPW, za + 2.5, LW, 5, GC.dash, DECAL);
                for (let i = 0; i < n; i++) {
                    const cx = x0 + (i + 0.5) * SPW;
                    if (r === 0 && face && (i === 0 || i === n - 1)) { b.g('rect', cx, za + 2.5, SPW - 0.4, 4.6, '#2563eb', DECAL); continue; }
                    if (rng() < 0.5) A.car(sub(b, cx, za + 2.5, face ? 0 : PI), rng, { color: pick(rng, PAL.cars) });
                }
            }
            // Flechas de sentido en el pasillo (en un sentido en cada banda)
            if (full) for (let x = x0 + 6; x < -x0 - 6; x += 14) {
                const dir = r % 2 ? -1 : 1;
                b.g('rect', x, zt + 8, 2.4, 0.3, GC.dash, DECAL);
                b.g('rect', x + dir * 1.1, zt + 8, 0.9, 0.3, GC.dash, { ...DECAL, ry: PI / 4 });
                b.g('rect', x + dir * 1.1, zt + 8, 0.9, 0.3, GC.dash, { ...DECAL, ry: -PI / 4 });
            }
        }
        // Carros de la compra en su caseta (rompible) y bolardos delante de la entrada
        asProp('carts', () => {
            const cx = w * 0.34, cz = bz + d / 2 + 4;
            b('box', cx, 2.2, cz + 2.4, 1.6, 0.1, 6.2, brand);
            for (const z of [-0.6, 5.4]) for (const x of [-0.7, 0.7]) b('box', cx + x, 0, cz + z, 0.08, 2.2, 0.08, '#9ca3af', { mat: 'metal' });
            for (let i = 0; i < 6; i++) { b('box', cx, 0.35, cz + i * 0.85, 0.7, 0.65, 0.8, '#94a3b8', { mat: 'metal' }); b('box', cx, 0, cz + i * 0.85, 0.6, 0.35, 0.05, '#334155', { mat: 'metal' }); }
        })();
        for (let k = -3; k <= 3; k++) if (k) A.bollard(sub(b, (info.doorX || 0) + k * 1.6, bz + d / 2 + 5.2), rng);
        return Math.max(W, D) / 2;
    },
    // Galería comercial de una planta con soportales
    stripMall(b, rng, o = {}) {
        const [w, d] = b.fit(Math.min(o.w || 40, 44), Math.min(o.d || 14, 12)), h = WALL_H;
        const n = Math.max(2, Math.floor(w / 8));
        const info = body(b, rng, w, d, 1, '#f5f5f4', { mat: 'stone', furn: 'shop', winP: 0.85, frame: '#d6d3d1', doorColor: '#1f2937', wallF: ['#e7e2d6'] }), { hollow } = info;
        const g0 = b; b = glue(info.r, info, w, d, 1);
        b('box', 0, h, 0, w + 0.3, 0.6, d + 0.3, '#78716c');
        ring(b, w, d, 0, 0.45, '#8c8578', 0.08);
        for (let i = 0; i < n; i++) {
            const x = -w / 2 + (i + 0.5) * w / n, uw = w / n;
            const acc = pick(rng, PAL.awnings);
            if (!hollow) b('box', x, 0.3, d / 2 + 0.06, uw - 1.6, 2.0, 0.1, PAL.glass, { mat: 'glass' });
            b('box', x, h - 1.1, d / 2 + 0.08, uw - 0.6, 1.0, 0.12, acc);
            b('box', x, h - 0.95, d / 2 + 0.16, uw * 0.6, 0.6, 0.06, pick(rng, PAL.signs), { mat: 'neon' });
            b('box', x - uw / 2, 0, d / 2 + 0.1, 0.4, h, 0.4, '#d6d3d1');
            // Escaparate corrido con perfiles y un aplique sobre el rótulo
            b('box', x, 0.45, d / 2 + 0.22, uw - 1.2, 2.3, 0.05, '#a9cfe3', { mat: 'glass' });
            for (const sx of [-1, 0, 1]) b('box', x + sx * (uw - 1.2) / 2, 0.45, d / 2 + 0.26, 0.08, 2.3, 0.08, '#334155', { mat: 'metal' });
            b('box', x, 2.75, d / 2 + 0.26, uw - 1.2, 0.08, 0.08, '#334155', { mat: 'metal' });
            b('box', x, h - 0.2, d / 2 + 0.45, 0.6, 0.12, 0.5, '#1f2937', { mat: 'metal' });
        }
        b('box', 0, 2.6, d / 2 + 1.5, w, 0.3, 3, '#a8a29e');
        for (let i = 0; i <= n; i++) b('cyl', -w / 2 + i * w / n, 0, d / 2 + 2.8, 0.4, 2.6, 0.4, '#e7e5e4');
        b.g('rect', 0, d / 2 + 1.5, w, 3, GC.tiles);
        parapet(b, w + 0.3, d + 0.3, h + 0.6, '#a8a29e', 0.7);
        for (let i = 0; i < n; i++) b('box', -w / 2 + (i + 0.5) * w / n, h + 0.6, -d * 0.2, 1.8, 1.0, 1.3, '#c9ccd1', { mat: 'metal' });
        roofExtras(b, rng, -w / 2 + 1.5, w / 2 - 1.5, 0.3, d / 2 - 1.2, h + 0.6);
        b = g0;
        for (const x of [-w / 2 - 0.4, w / 2 + 0.4]) A.dumpster(sub(b, x * 0.98, -d / 2 + 1.6, PI / 2), rng);
        return Math.max(w, d) / 2 + 2;
    },
    // Hotel alto: zócalo de dos plantas con marquesina, torre estrecha con franjas, rótulo vertical
    // luminoso y piscina con sombrillas en la azotea del zócalo
    hotel(b, rng, o = {}) {
        const [w, d] = b.fit(Math.min(o.w || 18, 18), Math.min(o.d || 16, 16));
        const floors = o.floors || 8 + Math.floor(rng() * 3), fh = WALL_H, h = floors * fh;
        const col = pick(rng, ['#f5efe0', '#e8dccb', '#dfe7ee', '#f3e2d3']), acc = pick(rng, ['#9f1239', '#1e3a8a', '#0f766e', '#7c2d12']);
        const stone = '#e2dccd';
        const info = body(b, rng, w, d, floors, col, { mat: 'stone', furn: 'hotel', winP: 0.9, glass: '#5b7a99', frame: '#ffffff', lintel: stone, doorColor: acc, wallF: ['#d9d0bc', '#d9d0bc'] });
        b = glue(info.r, info, w, d, floors);
        if (!info.hollow) { b('box', 0, 0, 0, w, h, d, col); windowGrid(b, w, d, floors, fh, 0, { frame: '#ffffff', skipDoor: true }); }
        // Basamento de dos plantas con cornisa, impostas finas encima
        ring(b, w, d, 0, 0.7, '#8c8578', 0.1);
        ring(b, w, d, 2 * fh - 0.35, 0.5, stone, 0.3);
        for (let f = 3; f < floors; f++) ring(b, w, d, f * fh - 0.1, 0.18, '#ffffff', 0.08);
        // Pilastras de color en las esquinas
        for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b('box', sx * (w / 2 + 0.05), 2 * fh + 0.15, sz * (d / 2 + 0.05), 0.9, h - 2 * fh - 0.9, 0.9, acc, { nr: true, piece: info.wallAt && info.wallAt(sx * w / 2, 2 * fh + 1, sz * d / 2) });
        // Marquesina de la entrada, alfombra y postes
        b('box', 0, 3.6, d / 2 + 2.2, w * 0.6, 0.35, 4.4, acc);
        b('box', 0, 3.95, d / 2 + 0.4, w * 0.5, 0.5, 0.2, '#fde68a', { mat: 'neon' });
        b('box', 0, 0, d / 2 + 2.6, 2.4, 0.04, 5, '#9f1239');
        // Rótulo vertical
        b('box', w / 2 - 1.2, 3 * fh, d / 2 + 0.6, 0.5, fh * 4, 1.0, acc);
        for (let k = 0; k < 5; k++) b('box', w / 2 - 1.2, 3 * fh + 1.2 + k * 2.8, d / 2 + 1.12, 1.1, 2, 0.1, '#fef08a', { mat: 'neon' });
        // Corona: cornisa ancha, pretil y templete con mástil
        ring(b, w, d, h - 0.9, 0.9, acc, 0.35);
        b('box', 0, h, 0, w, 0.2, d, '#4a4844');
        parapet(b, w, d, h, acc, 1.0);
        b('box', 0, h + 0.2, 0, w * 0.45, 3, d * 0.45, col);
        b('box', 0, h + 3.2, 0, w * 0.45 + 0.6, 0.4, d * 0.45 + 0.6, acc);
        b('cyl', 0, h + 3.6, 0, 0.2, 5, 0.2, '#9ca3af', { mat: 'metal' });
        b('sphere', 0, h + 8.7, 0, 0.6, 0.6, 0.6, '#ef4444', { mat: 'neon' });
        rooftop(b, rng, w, d, h + 0.2, col);
        return Math.max(w, d) / 2 + 1.5;
    },
    // Aparcamiento de varias plantas: forjados abiertos sobre pilares, rampa, coches y gran "P"
    parkingGarage(b, rng, o = {}) {
        const [w, d] = b.fit(Math.min(o.w || 24, 28), Math.min(o.d || 18, 20));
        const levels = o.levels || 3 + Math.floor(rng() * 2), fh = WALL_H, h = levels * fh;
        const conc = '#b8b5ad', stripe = pick(rng, ['#f59e0b', '#2563eb', '#dc2626']);
        // Hueco y visitable: forjados de hormigón por casilla, antepechos con huecos corridos (sin cristal),
        // escalera dentro; todo rompible por piezas
        const info = body(b, rng, w, d, levels, conc, { mat: 'stone', furn: 'none', inner: conc, floor: '#9a978f', open: { w: 3.5, z0: 1.1, z1: 3.55, open: true }, bigDoor: 3.6, doorColor: '#3f3f46', backDoor: false });
        b = glue(info.r, info, w, d, levels);
        if (!info.hollow) {
            for (let l = 0; l <= levels; l++) b('box', 0, l * fh, 0, w, l ? 0.45 : 0.15, d, conc);
            for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b('box', sx * (w / 2 - 0.3), 0, sz * (d / 2 - 0.3), 0.6, h, 0.6, conc);
        }
        // Franja de color en el antepecho de cada planta y pilares marcados en las juntas
        for (let l = 1; l < levels; l++) ring(b, w, d, l * fh + 0.75, 0.22, stripe, 0.06);
        for (const [face, len] of [[0, w], [1, w], [2, d], [3, d]]) {
            const n = Math.round(len / CELL), sg = face % 2 ? -1 : 1, off = (face < 2 ? d : w) / 2 + 0.25;
            for (let k = 0; k <= n; k++) for (let l = 0; l < levels; l++) {
                const t = clamp(-len / 2 + k * CELL, -len / 2 + 0.25, len / 2 - 0.25);
                face < 2 ? b('box', t, l * fh, sg * off, 0.5, fh, 0.2, '#a8a49b') : b('box', sg * off, l * fh, t, 0.2, fh, 0.5, '#a8a49b');
            }
        }
        // Coches aparcados en cada planta (rompibles; caen si cae su suelo) y plazas pintadas
        const L = info.hollow ? 0.2 : 0.45;
        for (let l = 0; l < levels; l++) for (let x = -w / 2 + 3; x < w / 2 - 4; x += 3.2) for (const sz of [-1, 1]) {
            const y = l * fh + (l || info.hollow ? L : 0.15), z = sz * (d / 2 - 3.2);
            if (sz > 0 && l === 0 && Math.abs(x + 1.6 - (info.doorX || 0)) < 4) continue;   // (la entrada, libre)
            b('box', x, y, z, 0.1, 0.02, 4.6, '#f8fafc', { nr: true, piece: info.floorAt ? info.floorAt(x, z, l) : null });
            if (rng() < 0.45) {
                PROP_ON = info.floorAt ? [info.floorAt(x + 1.6, z, l)].filter(Boolean) : null;
                try { A.car(sub(b, x + 1.6, z, sz > 0 ? 0 : PI, y), rng, {}); } finally { PROP_ON = null; }
            }
        }
        // Rótulo P y barrera de la entrada
        b('box', w / 2 + 0.25, h - 3, -d / 2 + 2.5, 0.1, 2.6, 2.6, '#1d4ed8', { mat: 'neon' });
        b('box', w / 2 + 0.32, h - 2.4, -d / 2 + 2.5, 0.06, 1.6, 1.1, '#f8fafc', { mat: 'neon' });
        b('box', (info.doorX || 0) + 1.2, 0.9, d / 2 + 0.5, 3.2, 0.12, 0.12, '#facc15');
        b('box', (info.doorX || 0) + 2.9, 0, d / 2 + 0.5, 0.35, 1.1, 0.35, '#374151', { mat: 'metal' });
        // Azotea: losa, pretil y farolas
        b('box', 0, h, 0, w, 0.12, d, '#8d8a82');
        parapet(b, w, d, h, conc, 1.0);
        for (const [x, z] of [[-w / 4, 0], [w / 4, 0]]) b('cyl', x, h, z, 0.18, 4.5, 0.18, '#3f4246', { mat: 'metal' }), b('box', x, h + 4.4, z, 0.8, 0.2, 0.5, '#fff7da', { mat: 'lamp' });
        return Math.max(w, d) / 2 + 2;
    },
    // Cine con marquesina de bombillas, carteleras y rótulo vertical
    cinema(b, rng, o = {}) {
        const [w, d] = b.fit(Math.min(o.w || 18, 20), Math.min(o.d || 16, 20)), h = 3 * WALL_H;
        const wall = pick(rng, ['#7f1d1d', '#1e3a8a', '#4c1d95', '#831843']), trim = '#fde68a';
        const info = body(b, rng, w, d, 3, wall, { mat: 'stone', furn: 'cinema', winP: 0.35, frame: trim, inner: '#3f3f46', doorColor: '#111827' }), { hollow } = info;
        const g0 = b; b = glue(info.r, info, w, d, 3);
        b('box', 0, h, 0, w + 0.4, 0.8, d + 0.4, trim);
        for (let i = 0; i < 4; i++) b('box', -w / 2 + (i + 0.5) * w / 4, h - 3, d / 2 + 0.05, 0.4, 3, 0.1, trim);
        if (!hollow) b('box', 0, 0.2, d / 2 + 0.06, w * 0.6, 3, 0.1, PAL.glass, { mat: 'glass' });
        // Marquesina triangular con bombillas
        b('box', 0, 3.6, d / 2 + 1.8, w * 0.8, 1.6, 3.6, '#111827');
        b('box', 0, 3.9, d / 2 + 3.62, w * 0.72, 1.0, 0.05, '#fef9c3', { mat: 'neon' });
        for (let i = 0; i < 10; i++) b('sphere', -w * 0.38 + i * w * 0.76 / 9, 5.3, d / 2 + 3.62, 0.3, 0.3, 0.3, '#fde047', { mat: 'neon' });
        // Carteleras
        for (const x of [-w * 0.42, w * 0.42]) {
            b('box', x, 0.6, d / 2 + 0.1, 2, 2.8, 0.12, trim);
            b('box', x, 0.8, d / 2 + 0.17, 1.6, 2.4, 0.05, pick(rng, PAL.signs));
        }
        // Rótulo vertical
        b('box', w / 2 - 1.5, 5.6, d / 2 + 1.0, 0.6, h - 1, 1.8, '#111827');
        for (let k = 0; k < 5; k++) b('box', w / 2 - 1.5, 6.2 + k * 1.15, d / 2 + 1.0, 0.7, 0.9, 1.4, pick(rng, ['#f43f5e', '#facc15', '#22d3ee']), { mat: 'neon' });
        b('box', hollow ? -w * 0.25 : 0, 0, d / 2 + 0.2, 3, 0.9, 0.5, '#9f1239'); // taquilla
        rooftop(b, rng, w, d, h + 0.8, wall);
        b = g0;
        return Math.max(w, d) / 2 + 2;
    },
    // Parque de bomberos: ladrillo, dos portones rojos, torre de mangueras y camión
    fireStation(b, rng, o = {}) {
        const [w, d] = b.fit(Math.min(o.w || 18, 18), Math.min(o.d || 14, 16)), h = 2 * WALL_H;
        const brick = pick(rng, PAL.brick);
        const info = body(b, rng, w, d, 2, brick, { mat: 'stone', furn: 'store', winP: 0.6, frame: '#e7e2d6', doorColor: '#7f1d1d' }), { hollow } = info;
        const g0 = b; b = glue(info.r, info, w, d, 2);
        b('box', 0, h - 0.6, 0, w + 0.4, 0.6, d + 0.4, '#e7e2d6');
        for (const x of [-w * 0.22, w * 0.22]) {
            b('box', x, 0, d / 2 + 0.05, w * 0.34, 4.6, 0.12, '#b91c1c');
            for (let k = 0; k < 4; k++) b('box', x, 0.9 + k * 1.0, d / 2 + 0.13, w * 0.34, 0.08, 0.04, '#7f1d1d');
            b('box', x, 0, d / 2 + 3, 3.2, 0.03, 6, '#e8c547');
        }
        if (!hollow) windowGrid(b, w, d, 1, WALL_H, WALL_H, { frontOnly: true, frame: '#e7e2d6', spacing: 3 });
        b('box', 0, 5.0, d / 2 + 0.1, w * 0.5, 0.8, 0.1, '#f8fafc');
        b('box', 0, 5.15, d / 2 + 0.16, w * 0.42, 0.5, 0.05, '#b91c1c', { mat: 'neon' });
        // Torre de secado de mangueras
        if (hollow) b('box', -w / 2 + 2, h, -d / 2 + 2, 4, 7, 4, brick);   // (sobre la azotea: dentro está la escalera)
        else b('box', -w / 2 + 2, 0, -d / 2 + 2, 4, h + 7, 4, brick);
        b('pyr', -w / 2 + 2, h + 7, -d / 2 + 2, 4.6, 2, 4.6, '#3f3f46', { mat: 'flat' });
        b('box', -w / 2 + 2, h + 4, -d / 2 + 4.05, 1, 1.4, 0.06, PAL.glass, { mat: 'glass' });
        b('cylc', w / 2 - 2, h + 0.6, d / 2 - 1.5, 0.7, 0.6, 0.7, '#ef4444', { mat: 'neon' });
        b = g0;
        // Camión de bomberos en la puerta (rompible)
        asProp('truck', () => {
        const t = sub(b, w * 0.22, d / 2 + 5.2, 0);
        t('box', 0, 0.6, 2.4, 2.5, 2.4, 2.4, '#dc2626');
        t('box', 0, 1.7, 3.62, 2.2, 0.9, 0.06, '#1e293b', { mat: 'glass' });
        t('box', 0, 0.6, -1.3, 2.5, 1.9, 5.2, '#dc2626');
        t('box', 0, 2.5, -1.3, 0.8, 0.2, 5.6, '#d4d4d8', { mat: 'metal' });
        t('box', 0, 0, 0, 2.3, 0.7, 8.4, '#111827');
        t('box', 0, 3.0, 2.4, 1.6, 0.25, 0.4, '#3b82f6', { mat: 'neon' });
        })();
        return Math.max(w, d) / 2 + 2;
    },
    // Contenedor de basura con tapa (callejones, patios traseros)
    dumpster(b, rng) {
        const c = pick(rng, ['#166534', '#1e3a8a', '#52525b', '#9a3412']);
        b('box', 0, 0, 0, 1.9, 1.2, 1.2, c, { mat: 'metal' });
        b('box', 0, 1.2, -0.1, 2.0, 0.12, 1.0, '#27272a', { rx: -0.15 });
        if (rng() < 0.6) for (let k = 0; k < 3; k++) b('sphere', 1.4 + (k % 2) * 0.5, 0.3, -0.2 + k * 0.4, 0.7, 0.6, 0.7, '#18181b');
        return 1.6;
    },
    // Pila de palés con cajas
    pallets(b, rng) {
        for (let k = 0; k < 3; k++) b('box', 0, k * 0.16, 0, 1.2, 0.15, 1.0, '#c08b57');
        for (let k = 0; k < 2; k++) b('box', (k - 0.5) * 0.55, 0.48, 0, 0.5, 0.5, 0.8, pick(rng, ['#a0522d', '#d6b98c', '#78716c']));
        return 1.2;
    },
    // Jardinera con arbusto
    planter(b, rng) {
        b('box', 0, 0, 0, 1.6, 0.6, 1.6, '#a8a29e');
        b('ico', 0, 1.0, 0, 1.6, 1.1, 1.6, pick(rng, PAL.leaves), { mat: 'flat', ry: rng() * PI });
        return 1.2;
    },

    // Torre del reloj
    clockTower(b, rng) {
        const st = '#d9d0bc', dk = '#8c8578', trim = '#e2dccd', iron = '#1f2328';
        // Basa escalonada y fuste de sillares con esquinas resaltadas
        b('box', 0, 0, 0, 9, 0.6, 9, dk);
        b('box', 0, 0.6, 0, 8, 1.2, 8, '#b9b2a4');
        b('box', 0, 1.8, 0, 6.5, 22, 6.5, st);
        for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b('box', x * 3.15, 1.8, z * 3.15, 0.8, 22, 0.8, trim);
        for (const y of [8, 15.5]) { b('box', 0, y, 0, 7.2, 0.45, 7.2, trim); b('box', 0, y + 0.45, 0, 6.9, 0.2, 6.9, dk); }
        // Cuerpo del reloj: cornisa con canecillos abajo y arriba
        b('box', 0, 17.6, 0, 7.4, 0.5, 7.4, trim);
        b('box', 0, 23.6, 0, 7.6, 0.6, 7.6, trim);
        for (const a of [0, PI / 2, PI, 1.5 * PI]) {
            const s = Math.sin(a), c = Math.cos(a), at = (r) => [s * r, c * r];
            // Puerta y ventanas con dintel
            const [px, pz] = at(3.3);
            if (a === 0) { b('box', px, 1.8, pz, 1.6, 2.8, 0.12, '#3b2f2a', { ry: a }); b('box', s * 3.36, 4.6, c * 3.36, 2.2, 0.4, 0.14, trim, { ry: a }); }
            for (const y of [10.5, 13]) { b('box', px, y, pz, 0.9, 1.6, 0.1, '#2b2f36', { ry: a, mat: 'glass' }); b('box', s * 3.36, y + 1.6, c * 3.36, 1.3, 0.3, 0.14, trim, { ry: a }); }
            // Esfera con marco, marcas de las horas y agujas
            const [fx, fz] = at(3.32), [mx, mz] = at(3.42), [hx, hz] = at(3.48);
            b('cylc', fx, 20.6, fz, 4.6, 0.18, 4.6, iron, { ry: a, rx: PI / 2 });
            b('cylc', s * 3.38, 20.6, c * 3.38, 4.0, 0.12, 4.0, '#f6f1e3', { ry: a, rx: PI / 2, mat: 'lamp' });
            for (let k = 0; k < 12; k++) {
                const t = k / 12 * PI * 2, L = k % 3 ? 0.25 : 0.45;
                const u = Math.sin(t) * 1.7, v = Math.cos(t) * 1.7;
                b('box', mx + Math.cos(a) * u, 20.6 + v - L / 2, mz - Math.sin(a) * u, 0.1, L, 0.04, iron, { ry: a, rz: -t });
            }
            b('box', hx, 20.6, hz, 0.14, 1.45, 0.04, iron, { ry: a, rz: 2.3 });
            b('box', hx, 20.6, hz, 0.1, 1.05, 0.04, iron, { ry: a, rz: -1.1 });
        }
        // Campanario: pilares, arcos huecos, campana, balaustrada y chapitel
        b('box', 0, 24.2, 0, 6.8, 0.3, 6.8, dk);
        for (const [x, z] of [[-2.8, -2.8], [2.8, -2.8], [-2.8, 2.8], [2.8, 2.8]]) b('box', x, 24.5, z, 1.0, 3.6, 1.0, st);
        for (const a of [0, PI / 2, PI, 1.5 * PI]) b('box', Math.sin(a) * 2.9, 27.3, Math.cos(a) * 2.9, 4.6, 0.8, 0.6, st, { ry: a });
        b('cyl', 0, 25.4, 0, 1.6, 1.8, 1.6, '#a16207', { mat: 'metal' });
        b('box', 0, 28.1, 0, 7.6, 0.5, 7.6, trim);
        for (const [x, z] of [[-3.5, -3.5], [3.5, -3.5], [-3.5, 3.5], [3.5, 3.5]]) b('cone', x, 28.6, z, 0.7, 1.4, 0.7, trim);
        b('pyr', 0, 28.6, 0, 6.8, 6.5, 6.8, '#2f5d50', { mat: 'flat' });
        b('cyl', 0, 35.1, 0, 0.12, 2, 0.12, '#facc15', { mat: 'metal' });
        b('sphere', 0, 35.2, 0, 0.35, 0.35, 0.35, '#facc15', { mat: 'metal' });
        return 6;
    },
    fountain(b, rng, o = {}) {
        const r = o.r || 8;
        b('cyl', 0, 0, 0, r, 0.7, r, '#cfc5ae');
        b('cyl', 0, 0.7, 0, r + 0.15, 0.15, r + 0.15, '#e2dccd');
        b('cyl', 0, 0.1, 0, r - 0.8, 0.7, r - 0.8, '#38bdf8', { mat: 'water' });
        b('cyl', 0, 0, 0, 1.6, 1.6, 1.6, '#e7e5e4');
        b('cyl', 0, 1.6, 0, 3.2, 0.3, 3.2, '#e7e5e4');
        b('cyl', 0, 1.9, 0, 0.5, 1.4, 0.5, '#e7e5e4');
        b('sphere', 0, 3.6, 0, 1.0, 1.4, 1.0, '#bae6fd', { mat: 'water' });
        return r / 2 + 1;
    },
    // Plaza mayor: pavimento con dibujo, reloj o monumento, fuente, árboles y bancos
    plaza(b, rng, o = {}) {
        const w = o.w || 30, d = o.d || 30;
        b.g('rect', 0, 0, w, d, GC.tiles);
        for (let i = -2; i <= 2; i++) { b.g('rect', i * w / 5, 0, 0.5, d, GC.pavingWarm); b.g('rect', 0, i * d / 5, w, 0.5, GC.pavingWarm); }
        b.g('circle', 0, 0, Math.min(w, d) * 0.6, Math.min(w, d) * 0.6, GC.pavingWarm);
        b.g('ring', 0, 0, Math.min(w, d) * 0.6, Math.min(w, d) * 0.6, '#8f877a', { lw: 0.6 });
        if (o.center === 'clock') {
            A.clockTower(sub(b, 0, 0), rng);
            for (const [x, z] of [[-1, 1], [1, -1]]) A.fountain(sub(b, x * w * 0.28, z * d * 0.28), rng, { r: 5 });
            for (const [x, z] of [[1, 1], [-1, -1]]) A.planter(sub(b, x * w * 0.26, z * d * 0.26), rng);
            for (const a of [0, PI / 2, PI, 1.5 * PI]) A.bench(sub(b, Math.sin(a) * 7.5, Math.cos(a) * 7.5, a + PI), rng);
        } else A.fountain(sub(b, 0, 0), rng, { r: 9 });
        for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
            A.streetTree(sub(b, x * (w / 2 - 3), z * (d / 2 - 3)), rng, o.treeColor);
            A.bench(sub(b, x * (w / 2 - 3), z * (d / 2 - 7), x > 0 ? -PI / 2 : PI / 2), rng);
        }
        if (o.kiosk !== false) A.kiosk(sub(b, w * 0.32, -d * 0.05, -PI / 2), rng);
        return Math.max(w, d) / 2;
    },
    kiosk(b, rng) {
        b('box', 0, 0, 0, 2.6, 2.4, 2.2, '#166534');
        b('box', 0, 1.0, 1.12, 1.8, 1.0, 0.05, '#fde68a', { mat: 'glass' });
        b('pyr', 0, 2.4, 0, 3.4, 0.8, 3, '#14532d', { mat: 'flat' });
        return 2;
    },
    bench(b, rng) {
        b('box', 0, 0, 0, 1.8, 0.45, 0.6, '#7a4b2a');
        b('box', 0, 0.45, -0.3, 1.8, 0.5, 0.1, '#7a4b2a');
        return 1;
    },
    // Árbol de calle con alcorque (el árbol, de la vegetación)
    streetTree(b, rng, color) {
        const col = color || pick(rng, PAL.autumn);
        b.g('rect', 0, 0, 1.6, 1.6, '#6b5a45');
        if (vegTree(b, 'round', 0.85 + rng() * 0.15, rng() * PI * 2)) return 2.5;
        b('cyl', 0, 0, 0, 0.5, 3.2, 0.5, '#5b3a1e');
        b('ico', 0, 4.4, 0, 3.6, 3.2, 3.6, col, { ry: rng() * PI });
        b('ico', 1.1, 3.9, 0.3, 2.4, 2.2, 2.4, col, { ry: rng() * PI });
        b('ico', -0.9, 4.0, -0.6, 2.4, 2.2, 2.4, col, { ry: rng() * PI });
        return 2.5;
    },
    lamp(b, rng, o = {}) {
        b('cyl', 0, 0, 0, 0.22, 6.5, 0.22, o.color || '#3f4246', { mat: 'metal' });
        b('box', 0.7, 6.3, 0, 1.6, 0.15, 0.2, o.color || '#3f4246', { mat: 'metal' });
        b('box', 1.4, 6.05, 0, 0.6, 0.25, 0.4, '#fff7da', { mat: 'lamp' });
        return 0.5;
    },
    // Farol antiguo (poste con farol)
    oldLamp(b, rng, o = {}) {
        b('cyl', 0, 0, 0, 0.18, 3.6, 0.18, o.color || '#1f2937', { mat: 'metal' });
        b('box', 0, 3.6, 0, 0.55, 0.7, 0.55, o.light || '#fde68a', { mat: 'lamp' });
        b('pyr', 0, 4.3, 0, 0.7, 0.4, 0.7, o.color || '#1f2937', { mat: 'metal' });
        return 0.5;
    },
    trafficLight(b, rng) {
        b('cyl', 0, 0, 0, 0.2, 5.2, 0.2, '#374151', { mat: 'metal' });
        b('box', 1.8, 5.0, 0, 3.6, 0.15, 0.15, '#374151', { mat: 'metal' });
        b('box', 3.2, 4.0, 0, 0.45, 1.3, 0.4, '#111827');
        b('box', 3.2, 4.85, 0.21, 0.25, 0.25, 0.04, pick(rng, ['#ef4444', '#22c55e']), { mat: 'neon' });
        return 0.5;
    },
    busStop(b, rng) {
        b('box', 0, 0, -0.6, 4, 2.5, 0.08, PAL.glass, { mat: 'glass' });
        b('box', 0, 2.5, 0, 4.4, 0.15, 1.6, '#334155');
        for (const x of [-2, 2]) b('box', x, 0, 0, 0.12, 2.5, 0.12, '#334155', { mat: 'metal' });
        b('box', 0, 0, -0.3, 3, 0.45, 0.4, '#64748b');
        b('box', 2.4, 0, 0.4, 0.12, 2.8, 0.12, '#334155', { mat: 'metal' });
        b('box', 2.4, 2.3, 0.4, 0.6, 0.6, 0.06, '#facc15', { mat: 'neon' });
        return 2.5;
    },
    newsBox(b, rng) {
        b('box', 0, 0, 0, 0.6, 1.1, 0.5, pick(rng, ['#2563eb', '#dc2626', '#facc15', '#16a34a']), { mat: 'metal' });
        b('box', 0, 0.55, 0.26, 0.45, 0.35, 0.02, '#e5e7eb', { mat: 'glass' });
        return 0.5;
    },
    bikeRack(b, rng) {
        for (let i = 0; i < 4; i++) b('box', -1.2 + i * 0.8, 0, 0, 0.06, 0.8, 0.7, '#9ca3af', { mat: 'metal' });
        if (rng() < 0.6) {
            const c = pick(rng, PAL.cars);
            b('cylc', -0.8, 0.35, 0, 0.7, 0.06, 0.7, '#111827', { rz: PI / 2 });
            b('box', -0.8, 0.55, 0, 0.06, 0.08, 1.0, c, { mat: 'metal' });
        }
        return 1.5;
    },
    phoneBooth(b, rng) {
        b('box', 0, 0, 0, 1.0, 2.4, 1.0, '#b91c1c');
        b('box', 0, 0.9, 0.51, 0.7, 1.2, 0.02, PAL.glass, { mat: 'glass' });
        b('box', 0, 2.1, 0.52, 0.7, 0.2, 0.02, '#f8fafc', { mat: 'neon' });
        return 0.8;
    },
    // Poste con dos placas de nombre de calle cruzadas
    streetSign(b, rng) {
        b('cyl', 0, 0, 0, 0.1, 3.2, 0.1, '#3f4246', { mat: 'metal' });
        b('box', 0.5, 3.0, 0, 1.1, 0.28, 0.04, '#166534');
        b('box', 0, 2.7, 0.5, 0.04, 0.28, 1.1, '#166534');
        return 0.4;
    },
    stopSign(b) {
        b('cyl', 0, 0, 0, 0.09, 2.2, 0.09, '#9ca3af', { mat: 'metal' });
        b('cylc', 0, 2.5, 0.05, 0.75, 0.04, 0.75, '#dc2626', { rx: PI / 2 });
        b('box', 0, 2.48, 0.08, 0.5, 0.12, 0.02, '#f8fafc');
        return 0.4;
    },
    bollard(b) { b('cyl', 0, 0, 0, 0.25, 0.9, 0.25, '#3f4246', { mat: 'metal' }); return 0.3; },
    gardenLight(b) {
        b('box', 0, 0, 0, 0.12, 0.6, 0.12, '#1f2937', { mat: 'metal' });
        b('box', 0, 0.6, 0, 0.22, 0.22, 0.22, '#fff1c1', { mat: 'lamp' });
        b('pyr', 0, 0.82, 0, 0.3, 0.15, 0.3, '#1f2937', { mat: 'metal' });
        return 0.3;
    },
    // Farola de ciudad clásica: basa, fuste estriado de fundición, capitel y dos brazos con farol
    cityLamp(b) {
        const iron = '#23272b', M = { mat: 'metal' };
        b('cyl', 0, 0, 0, 0.55, 0.5, 0.55, iron, M);
        b('cyl', 0, 0.5, 0, 0.4, 0.25, 0.4, iron, M);
        b('cyl', 0, 0.75, 0, 0.2, 3.6, 0.2, iron, M);
        for (const y of [1.6, 4.3]) b('cyl', 0, y, 0, 0.3, 0.12, 0.3, iron, M);
        b('box', 0, 4.35, 0, 1.9, 0.1, 0.1, iron, M);
        for (const x of [-0.9, 0.9]) {
            b('box', x, 4.05, 0, 0.42, 0.06, 0.42, iron, M);
            b('box', x, 4.1, 0, 0.34, 0.5, 0.34, '#fff1c1', { mat: 'lamp' });
            b('pyr', x, 4.6, 0, 0.5, 0.3, 0.5, iron, M);
        }
        b('sphere', 0, 4.6, 0, 0.18, 0.18, 0.18, iron, M);
        return 0.5;
    },
    hydrant(b) { b('cyl', 0, 0, 0, 0.35, 0.8, 0.35, '#dc2626'); b('sphere', 0, 0.8, 0, 0.32, 0.25, 0.32, '#dc2626'); return 0.5; },
    bin(b) { b('cyl', 0, 0, 0, 0.55, 0.9, 0.55, '#3f6212', { mat: 'metal' }); return 0.5; },

    // ===== Residencial =====
    // Casa unifamiliar con jardín pintado, garaje, camino de entrada, valla, buzón y árbol
    house(b, rng, o = {}) {
        const lw = o.lw || (o.w || 13) + 4, ld = o.ld || (o.d || 14) + 4;
        const hx = -2; // casa desplazada para dejar sitio al garaje
        const [w, d] = b.fit(Math.min((o.w || 13) - 4.5, 8 + rng() * 3), Math.min((o.d || 14) - 5, 7.5 + rng() * 2.5), hx, 0);
        // (de una casilla de fondo, una sola planta: la escalera necesita 2×2 casillas)
        const floors = Math.min(w, d) < 2 * CELL - 0.01 ? 1 : o.floors || (rng() < 0.5 ? 2 : 1), h = floors * WALL_H;
        const wall = o.wall || (rng() < 0.25 ? pick(rng, PAL.brick) : pick(rng, PAL.walls.concat(PAL.stucco)));
        const roof = o.roof || pick(rng, PAL.roofs);
        if (o.lawn !== false) b.g('rect', 0, 0, lw - 1, ld - 1, o.lawnColor || GC.lawn);
        const brick = PAL.brick.includes(wall);
        const lr = localRng(b, 1);   // (detalles: aleatorio propio)
        const shut = lr() < 0.45 ? pick(lr, ['#14532d', '#1e3a8a', '#7f1d1d', '#f8f5ee', '#475569', '#0f766e']) : null;
        const { r: s, hollow, doorX, attic } = body(sub(b, hx, 0), rng, w, d, floors, wall, { mat: brick ? 'stone' : 'wood', furn: 'home', shutters: shut, flowers: 0.3, attic: { ridge: Math.min(w, d) > CELL && lr() < 0.35 ? 'hip' : w >= d ? 'x' : 'z', color: roof } });
        if (hollow) ring(s, w, d, 0, 0.5, '#8f8a80', 0.06);
        else s('box', 0, 0, 0, w + 0.2, 0.5, d + 0.2, '#8f8a80');
        const rh = 2.3 + rng() * 0.8;
        if (rng() < 0.55) {
            if (!attic) gableRoof(s, 0, h, 0, w + 1.1, rh, d + 1.1, roof);
            // Buhardilla en el faldón delantero
            if (w >= 8 && rng() < 0.5 && !attic) {
                // (caja y tejadillo llegan hasta la cumbrera: no queda una cuña suelta en el faldón)
                const zf = d / 4 + 0.8;
                s('box', -w / 4, h, zf / 2, 1.8, 1.7, zf, wall);
                s('gable', -w / 4, h + 1.7, (zf + 0.15) / 2, 2.2, 0.9, zf + 0.15, roof, { mat: 'flat' });
                s('box', -w / 4, h + 0.4, d / 4 + 0.82, 1.0, 0.9, 0.05, PAL.glass, { mat: 'glass' });
            }
        } else if (!attic) hipRoof(s, 0, h, 0, w + 1.3, rh + 0.1, d + 1.3, roof);
        // Canalón y bajante
        if (!attic) s('box', 0, h - 0.25, d / 2 + 0.55, w + 1.0, 0.18, 0.18, '#d4d4d8', { mat: 'metal' });
        s('box', -w / 2 - 0.3, 0, d / 2 + 0.45, 0.12, h - 0.2, 0.12, '#d4d4d8', { mat: 'metal' });
        if (rng() < 0.3) {
            s('box', w / 2 - 0.2, h - 1.2, 0, 0.1, 0.6, 0.1, '#52525b', { mat: 'metal' });
            s('dome', w / 2 + 0.2, h - 0.5, 0, 1.0, 1.0, 0.4, '#e5e7eb', { rx: -1.2, ry: PI / 2 });
        }
        if (attic) ring(s, w, d, h - 0.3, 0.3, '#f5f1e8', 0.12);
        else s('box', 0, h + 0.02, 0, w + 0.6, 0.18, d + 0.6, '#f5f1e8');   // (por encima del techo de dentro)
        if (!hollow) {
            s('box', 0.8, 0, d / 2 + 0.05, 1.2, 2.3, 0.15, pick(rng, ['#5b3a1e', '#1e3a8a', '#7f1d1d', '#14532d']));
            windowGrid(s, w, d, floors, WALL_H, 0, { spacing: 3.4, ww: 1.4, wh: 1.2, frame: '#f8f5ee', skipDoor: true, shutters: rng() < 0.35 ? pick(rng, ['#14532d', '#1e3a8a', '#7f1d1d', '#f8f5ee', '#475569']) : null, flowers: 0.25 });
        }
        const px = hollow ? doorX : 0.8;
        if (rng() < 0.6) chimney(s, w / 4, h, -d / 5, 0.9, attic, 3.0, '#7f1d1d');
        // Porche
        if (rng() < 0.55) {
            s('box', px, 0, d / 2 + 1.2, 3.6, 0.3, 2.4, '#a8a29e');
            s('box', px, 2.7, d / 2 + 1.2, 4, 0.2, 2.6, roof);
            for (const x of [-1.7, 1.7]) s('box', px + x, 0, d / 2 + 2.25, 0.2, 2.7, 0.2, '#f8f5ee');
            for (const x of [-1, 1]) {   // barandilla a los lados del escalón
                s('box', px + x * 1.25, 0.3, d / 2 + 2.3, 0.9, 0.06, 0.06, '#f8f5ee');
                s('box', px + x * 1.25, 1.0, d / 2 + 2.3, 0.9, 0.06, 0.06, '#f8f5ee');
                for (const k of [0, 1, 2]) s('box', px + x * (0.85 + k * 0.4), 0.3, d / 2 + 2.3, 0.05, 0.75, 0.05, '#f8f5ee');
            }
            s('box', px, 0, d / 2 + 2.75, 1.6, 0.15, 0.6, '#a8a29e');
        }
        s('box', px + 1.05, 2.0, d / 2 + 0.2, 0.18, 0.3, 0.18, '#1f2937', { mat: 'metal' });
        s('box', px + 1.05, 2.04, d / 2 + 0.3, 0.12, 0.2, 0.03, '#fff1c1', { mat: 'lamp' });
        s('box', px - 1.05, 2.2, d / 2 + 0.17, 0.4, 0.25, 0.03, '#f8f5ee');
        // Garaje adosado (una casilla de ancho, una planta) + camino de entrada hasta la calle
        const gx = hx + w / 2 + CELL / 2, gd = d >= 2 * CELL ? 2 * CELL : CELL;
        if (gx + CELL / 2 <= lw / 2 + 0.5) {
            // Hueco y con portón ancho: se entra (aleatorio propio: no cambia el reparto del pueblo)
            const gar = body(sub(b, gx, d / 2 - gd / 2), localRng(b, 29), CELL, gd, 1, wall, { mat: brick ? 'stone' : 'wood', furn: 'store', bigDoor: 3.4, winP: 0, noSides: true, backDoor: false, partition: false, doorColor: '#e5e7eb', frame: '#f8f5ee' });
            if (gar.hollow) {
                gar.r('box', 0, WALL_H, 0, CELL + 0.4, 0.3, gd + 0.4, roof);
                gar.r('box', 0, 3.55, gd / 2 + 0.14, 3.8, 0.16, 0.1, '#f8f5ee');
                ring(gar.r, CELL, gd, 0, 0.5, '#8f8a80', 0.06);
            } else asProp('garage', () => {
                b('box', gx, 0, d / 2 - gd / 2, CELL, WALL_H, gd, wall);
                b('box', gx, WALL_H, d / 2 - gd / 2, CELL + 0.4, 0.3, gd + 0.4, roof);
                b('box', gx, 0, d / 2 + 0.05, 3.2, 2.6, 0.1, '#e5e7eb');
                for (let k = 1; k < 6; k++) b('box', gx, k * 0.43, d / 2 + 0.11, 3.2, 0.04, 0.03, '#cbd5e1');
            })();
            b.g('rect', gx, (d / 2 + ld / 2) / 2, 3.4, ld / 2 - d / 2 + 0.5, GC.paving);
            if (rng() < 0.5) A.car(sub(b, gx, d / 2 + 2.8), rng, { color: pick(rng, PAL.cars) });
        }
        b.g('rect', hx + px, (d / 2 + ld / 2) / 2 + 0.5, 1.2, ld / 2 - d / 2, GC.tiles);
        // Valla delantera baja, buzón y árbol del jardín
        if (o.fence !== false && rng() < 0.75) {
            const fc = o.fenceColor || pick(rng, ['#f8f5ee', '#f8f5ee', '#7a4b2a', '#2f6b2a']);
            const fz = ld / 2 - 0.8;
            fence(b, -lw / 2 + 0.6, fz, hx - 0.2, fz, fc, { h: 1.0 });
            fence(b, hx + 1.8, fz, gx - 2, fz, fc, { h: 1.0 });
        }
        const mbc = pick(rng, ['#1d4ed8', '#dc2626', '#111827']);
        asProp('mailbox', () => {
            b('box', -lw / 2 + 1.4, 0, ld / 2 - 1.4, 0.12, 1.1, 0.12, '#52525b');   // (en la esquina: lejos del paso de la puerta)
            b('box', -lw / 2 + 1.4, 1.1, ld / 2 - 1.4, 0.35, 0.3, 0.55, mbc);
        })();
        // Farolillos a los lados del camino de entrada (aleatorio propio)
        if (lr() < 0.6) for (const sd of [-1, 1]) A.gardenLight(sub(b, hx + px + sd * 2.4, ld / 2 - 1.6), lr);   // (a los lados, sin estorbar la puerta)
        if (rng() < 0.7) A.tree(sub(b, -lw / 2 + 2.4, -ld / 2 + 2.6), rng, { color: o.treeColor });
        if (o.pool && rng() < 0.4) {
            b.g('rect', 1, -ld / 2 + 3.2, 5, 3, GC.pool);
            const pz = -ld / 2 + 3.2;
            for (const [x, z, ww, dd] of [[1, pz - 1.65, 5.6, 0.3], [1, pz + 1.65, 5.6, 0.3], [-1.65, pz, 0.3, 3], [3.65, pz, 0.3, 3]]) b('box', x, 0, z, ww, 0.32, dd, '#e7e2d6');
            b('box', 1, 0.02, pz, 5, 0.24, 3, '#38bdf8', { mat: 'water' });
            for (const x of [3.1, 3.5]) b('box', x, 0.18, pz - 1.45, 0.05, 0.8, 0.05, '#d4d4d8', { mat: 'metal' });
            asProp('picnic', () => { b('box', -2.2, 0, pz + 2.6, 1.9, 0.35, 0.7, '#f8fafc'); b('box', -2.2, 0.35, pz + 2.25, 1.9, 0.6, 0.08, '#f8fafc'); })();
        }
        else if (ld / 2 - d / 2 > 2.8) {
            // Patio trasero: cama elástica, barbacoa o tendedero
            const bz = -(d / 2 + ld / 2) / 2, kind = rng();
            asProp('yard', () => {
            if (kind < 0.3) { b('cylc', 1.5, 0.9, bz, 3.2, 0.08, 3.2, '#111827'); b('cylc', 1.5, 0.92, bz, 3.4, 0.05, 3.4, '#2563eb'); for (const [x, z] of [[-1.3, 0], [1.3, 0], [0, 1.3], [0, -1.3]]) b('box', 1.5 + x, 0, bz + z, 0.08, 0.9, 0.08, '#9ca3af', { mat: 'metal' }); }
            else if (kind < 0.6) { b('box', 2, 0, bz, 1.2, 0.95, 0.6, '#27272a', { mat: 'metal' }); b('box', 2, 0.95, bz, 1.25, 0.12, 0.65, '#3f3f46', { mat: 'metal' }); b('box', 0, 0, bz, 1.8, 0.75, 0.9, '#a16207'); }
            else if (kind < 0.85) { for (const x of [-1.5, 2.5]) b('box', x, 0, bz, 0.08, 1.9, 0.08, '#9ca3af', { mat: 'metal' }); b('box', 0.5, 1.85, bz, 4, 0.03, 0.03, '#e5e7eb'); for (let i = 0; i < 4; i++) b('box', -0.8 + i * 0.9, 1.15, bz, 0.6, 0.7, 0.04, pick(rng, ['#f8fafc', '#60a5fa', '#f472b6', '#facc15'])); }
            })();
        }
        return Math.max(lw, ld) / 2 - 1;
    },
    // Casa adosada elegante (fila junto al paseo)
    townhouse(b, rng, o = {}) {
        const [w, d] = b.fit(Math.min(o.w || 9, 8), Math.min(o.d || 12, 10)), floors = 3, h = floors * WALL_H;
        const wall = o.wall || pick(rng, ['#e0f2fe', '#fef9c3', '#fce7f3', '#dcfce7', '#f5f5f4', '#ede9fe']);
        const door = pick(rng, ['#1e3a8a', '#14532d', '#111827', '#7f1d1d']);
        const slate = pick(localRng(b, 73), ['#334155', '#475569', '#1f2937']);
        const { r, hollow, doorX, attic } = body(b, rng, w, d, floors, wall, { mat: 'stone', furn: 'home', noSides: true, frame: '#ffffff', doorColor: door, attic: { ridge: 'x', color: slate, eave: 0.5, verge: 0.06 } });
        if (hollow) {
            ring(r, w, d, 0, 1.0, '#e7e5e4', 0.06);
            for (let f = 1; f < floors; f++) ring(r, w, d, f * WALL_H - 0.12, 0.22, '#ffffff', 0.08);
            ring(r, w, d, h - 0.5, 0.5, '#ffffff', 0.2);
        } else {
            b('box', 0, 0, 0, w + 0.2, 1.0, d + 0.2, '#e7e5e4');
            for (let f = 1; f < floors; f++) b('box', 0, f * WALL_H - 0.12, 0, w + 0.2, 0.22, d + 0.2, '#ffffff');
            b('box', 0, h - 0.5, 0, w + 0.5, 0.5, d + 0.5, '#ffffff');
            windowGrid(b, w, d, floors, WALL_H, 0, { frontOnly: true, spacing: 2.8, ww: 1.1, wh: 1.8, frame: '#ffffff', skipDoor: true, flowers: 0.45 });
            b('box', 0, 0, d / 2 + 0.06, 1.3, 2.6, 0.12, door);
        }
        b = r;
        b('box', doorX, 0, d / 2 + 0.8, 2.4, 0.4, 1.6, '#e7e5e4');
        b('box', 0, WALL_H, d / 2 + 0.6, w - 1, 0.15, 1.1, '#ffffff');
        b('box', 0, WALL_H + 0.15, d / 2 + 1.12, w - 1, 0.9, 0.05, '#1f2937', { mat: 'metal' });
        rng();   // (el color sale ahora de slate: el reparto del pueblo, igual)
        if (!attic) gableRoof(b, 0, h, 0, w + 0.6, 2.6, d + 0.6, slate, { ridge: 'z' });
        chimney(b, w / 3, h, -d / 4, 0.8, attic, 2.6, '#a8a29e');
        return Math.max(w, d) / 2;
    },
    // Chalet alpino: piedra abajo, madera arriba, tejado empinado nevado, balcón y chimenea
    chalet(b, rng, o = {}) {
        const [w, d] = b.fit(Math.min(o.w || 12, 9 + rng() * 2.5), Math.min(o.d || 11, 8 + rng() * 2)), h1 = WALL_H, h2 = WALL_H;
        const wood = pick(rng, PAL.wood), roofC = pick(rng, ['#7f1d1d', '#3f3f46', '#14532d', '#1e3a8a']);
        const stone = pick(rng, ['#a8a29e', '#d6d3d1', '#e7e5e4']);
        const { r, hollow, attic } = body(b, rng, w, d, 2, stone, { wallF: [stone, wood], mat: 'wood', furn: 'home', frame: wood, backDoor: false, attic: { ridge: 'x', color: roofC, snow: '#f1f5f9', eave: 0.8, verge: 0.7 } });
        if (hollow) b = r;
        else b('box', 0, h1, 0, w, h2, d, wood);
        const rh = 4.6;
        if (!attic) gableRoof(b, 0, h1 + h2, 0, w + 1.6, rh, d + 1.4, roofC, { snow: '#f1f5f9' });
        if (!hollow) {
            b('box', 0, 0, d / 2 + 0.06, 1.3, 2.3, 0.14, '#3f2a1d');
            windowGrid(b, w, d, 1, h1, 0, { spacing: 3.2, ww: 1.2, wh: 1.2, frame: '#f8f5ee', skipDoor: true, shutters: pick(rng, ['#7f1d1d', '#14532d', '#78350f']) });
            windowGrid(b, w, d, 1, h2, h1, { frontOnly: true, spacing: 2.6, ww: 1.0, wh: 1.4, frame: wood, glass: '#fde68a', flowers: 0.8 });
        }
        // Balcón corrido de madera
        b('box', 0, h1, d / 2 + 0.8, w - 0.6, 0.2, 1.6, wood);
        b('box', 0, h1 + 0.2, d / 2 + 1.55, w - 0.6, 1.0, 0.1, wood);
        for (let i = 0; i < 6; i++) b('box', -w / 2 + 0.6 + i * (w - 1.2) / 5, h1 + 0.2, d / 2 + 1.55, 0.12, 1.0, 0.14, '#f8f5ee');
        const ct = Math.max(5.2, (attic || 0) + 1);
        b('box', w / 3, h1 + h2 + 0.3, -d / 5, 1.0, ct - 0.3, 1.0, '#78716c');
        b('box', w / 3, h1 + h2 + ct, -d / 5, 1.2, 0.25, 1.2, '#f8fafc');
        // Leña apilada
        if (rng() < 0.7) for (let r = 0; r < 3; r++) b('box', -w / 2 - 0.7, r * 0.4, -d / 4, 1.0, 0.4, 3, '#7a4b2a');
        if (rng() < 0.4) b('box', w / 2 + 1.2, 0, 1, 0.9, 0.3, 2.2, '#b91c1c'); // trineo
        b.g('rect', 0, d / 2 + 2.5, 2.2, 3, GC.snowPath);
        return Math.max(w, d) / 2 + 1.5;
    },
    // Villa moderna del desierto: volúmenes blancos escalonados, grandes cristaleras, piscina y palmeras
    // Casa gótica de piedra, a menudo medio en ruinas: contrafuertes, pináculos, rosetón, tejado de
    // pizarra empinado (o la mitad, con las vigas al aire), almenas rotas y escombros
    gothicHouse(b, rng, o = {}) {
        const lr = localRng(b, 23);
        const [w, d] = b.fit(Math.min(o.w || 12, 12), Math.min(o.d || 10, 10));
        const h = 2 * WALL_H;
        const stone = pick(lr, ['#6b6862', '#5f5c57', '#77736b']), dark = '#3a3835', light = '#8c877e', slate = '#2b2d33';
        const ruined = o.ruined ?? lr() < 0.65;
        const { r, hollow, attic } = body(b, rng, w, d, 2, stone, { mat: 'stone', furn: 'home', frame: '#7646b8', glass: '#a855f7', inner: '#8c877e', floor: '#4a4540', doorColor: '#3b2a20', lintel: light, winP: 0.7, attic: ruined ? null : { ridge: 'x', color: slate, beam: '#3b2f2a' } });
        if (!hollow) b('box', 0, 0, 0, w, h, d, stone);
        ring(r, w, d, 0, 0.9, dark, 0.12);
        ring(r, w, d, WALL_H - 0.2, 0.3, light, 0.15);
        ring(r, w, d, h - 0.45, 0.45, light, 0.22);
        // Contrafuertes en las esquinas y en medio de las fachadas largas
        for (const [x, z, sx, sz] of [[-w / 2, d / 2, 0.7, 0.7], [w / 2, d / 2, 0.7, 0.7], [-w / 2, -d / 2, 0.7, 0.7], [w / 2, -d / 2, 0.7, 0.7], [0, d / 2 + 0.3, 0.6, 0.6], [0, -d / 2 - 0.3, 0.6, 0.6]]) {
            r('box', x, 0, z, sx, h - 1.2, sz, stone);
            r('box', x, h - 1.2, z, sx * 0.8, 0.6, sz * 0.8, light, { rx: 0.35 });
        }
        // Pináculos en las esquinas
        for (const [x, z] of [[-w / 2, d / 2], [w / 2, d / 2], [-w / 2, -d / 2], [w / 2, -d / 2]]) {
            if (ruined && lr() < 0.4) continue;
            r('box', x, h, z, 0.7, 1.3, 0.7, stone);
            r('cone', x, h + 1.3, z, 0.8, 2.3, 0.8, dark);
        }
        // Rosetón en la fachada
        r('cylc', 0, h - 2.3, d / 2 + 0.14, 1.9, 0.1, 1.9, light, { rx: PI / 2 });
        r('cylc', 0, h - 2.3, d / 2 + 0.2, 1.4, 0.06, 1.4, '#a855f7', { rx: PI / 2, mat: 'neon' });
        for (let k = 0; k < 4; k++) r('box', 0, h - 2.3 - 0.7, d / 2 + 0.24, 0.08, 1.4, 0.04, dark, { rz: k * PI / 4 });
        if (!ruined) {
            if (!attic) gableRoof(r, 0, h, 0, w + 0.8, 5.5, d + 0.8, slate);
            chimney(r, -w / 4, h, -d / 4, 0.8, attic, 6, stone);
        } else {
            // Medio tejado; la otra mitad, vigas al aire y almenas rotas
            gableRoof(r, -w / 4 - 0.2, h, 0, w / 2 + 0.4, 5.5, d + 0.8, slate);
            const a = Math.atan2(5.5, d / 2 + 0.4), Lr = Math.hypot(5.5, d / 2 + 0.4);
            for (let x = 0.6; x < w / 2; x += 1.2) for (const sg of [-1, 1]) {
                if (lr() < 0.3) continue;
                r('box', x, h + 2.75, sg * (d / 4 + 0.1), 0.2, 0.2, Lr, '#3b2f2a', { rx: sg * a });
            }
            r('box', w / 4, h + 5.4, 0, w / 2, 0.22, 0.22, '#3b2f2a');
            for (let x = 0.5; x < w / 2; x += 0.9) for (const sg of [-1, 1]) r('box', x, h, sg * (d / 2 - 0.25), 0.7, 0.3 + lr() * 1.1, 0.5, stone);
            asProp('rubble', () => {
                for (let k = 0; k < 6; k++) b('ico', w / 2 + 1.2 + lr() * 1.6, 0.4, -d / 2 + 1 + lr() * (d - 2), 0.8 + lr() * 0.8, 0.8 + lr() * 0.5, 0.8 + lr() * 0.8, pick(lr, [stone, light, dark]), { mat: 'flat' });
            })();
        }
        return Math.max(w, d) / 2 + 1;
    },
    // Castillo pequeño en ruinas: torre del homenaje hueca (se entra), muralla por tramos con almenas
    // (algunos derrumbados), torres en las esquinas, puerta con arco y escombros. Cada tramo y cada
    // torre es un objeto rompible.
    ruinCastle(b, rng) {
        const lr = localRng(b, 31);
        b.fit(32, 24);
        const W = 32, D = 24, st = '#6f6b64', dk = '#4a4743', lt = '#8c877e';
        b.g('rect', 0, 0, W, D, '#5c5146', { tex: 5 });
        // Torre del homenaje (hueca, 3 plantas)
        const kb = sub(b, 0, -4);
        const { r: k, hollow } = body(kb, rng, 8, 8, 3, st, { mat: 'stone', furn: 'castle', winP: 0.45, frame: dk, glass: '#1f2937', inner: '#8c877e', floor: '#4a4540', doorColor: '#3b2a20', partition: false });
        if (!hollow) kb('box', 0, 0, 0, 8, 12, 8, st);
        ring(k, 8, 8, 0, 1.0, dk, 0.15);
        ring(k, 8, 8, 12 - 0.6, 0.6, lt, 0.3);
        for (let i = 0; i < 8; i++) for (const [fx, fz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            if (lr() < 0.25) continue;   // (almenas que faltan)
            const t = -3.6 + i * 1.03;
            k('box', fx ? fx * 4.2 : t, 12, fz ? fz * 4.2 : t, fx ? 0.5 : 0.6, 1.0, fz ? 0.5 : 0.6, st);
        }
        // Muralla: tramos de 4 m (unos enteros, otros caídos), con puerta delante
        const wallSeg = (x0, z0, x1, z1) => {
            const L = Math.hypot(x1 - x0, z1 - z0), n = Math.round(L / 4), ang = Math.atan2(x1 - x0, z1 - z0);
            for (let i = 0; i < n; i++) {
                const t = (i + 0.5) / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
                if (Math.abs(x) < 3 && z > D / 2 - 1) continue;   // (puerta)
                const hgt = lr() < 0.3 ? 1.2 + lr() * 1.5 : 5;
                asProp('castleWall', () => {
                    b('box', x, 0, z, 0.9, hgt, L / n + 0.02, st, { ry: ang });
                    if (hgt > 4) for (let m = 0; m < 2; m++) b('box', x + Math.sin(ang) * (m - 0.5) * 2, hgt, z + Math.cos(ang) * (m - 0.5) * 2, 0.95, 0.8, 0.9, st, { ry: ang });
                    else for (let m = 0; m < 3; m++) b('ico', x + Math.sin(ang) * (m - 1) * 1.2 + (lr() - 0.5) * 1.5, 0, z + Math.cos(ang) * (m - 1) * 1.2 + (lr() - 0.5) * 1.5, 0.9, 0.6, 0.9, pick(lr, [st, lt, dk]), { mat: 'flat' });
                })();
            }
        };
        wallSeg(-W / 2, -D / 2, W / 2, -D / 2); wallSeg(-W / 2, D / 2, W / 2, D / 2);
        wallSeg(-W / 2, -D / 2, -W / 2, D / 2); wallSeg(W / 2, -D / 2, W / 2, D / 2);
        // Torres de las esquinas (alguna desmochada)
        for (const [x, z] of [[-W / 2, -D / 2], [W / 2, -D / 2], [-W / 2, D / 2], [W / 2, D / 2]]) asProp('castleTower', () => {
            const th = lr() < 0.35 ? 3.5 + lr() * 2 : 8;
            b('cyl', x, 0, z, 4.4, th, 4.4, st);
            b('cyl', x, 0, z, 4.8, 0.8, 4.8, dk);
            if (th > 7) {
                b('cyl', x, th, z, 5.0, 0.4, 5.0, lt);
                for (let m = 0; m < 8; m++) { const a = m / 8 * PI * 2; b('box', x + Math.sin(a) * 2.2, th + 0.4, z + Math.cos(a) * 2.2, 0.8, 0.9, 0.6, st, { ry: a }); }
            }
            for (const y of [2.5, 5.5]) if (y < th - 0.5) b('box', x, y, z + 2.2, 0.25, 0.9, 0.1, '#111827');
        })();
        // Puerta: pilares y dintel
        asProp('castleWall', () => {
            for (const x of [-2.6, 2.6]) b('box', x, 0, D / 2, 1.4, 6.5, 1.4, st);
            b('box', 0, 4.4, D / 2, 6.6, 1.2, 1.2, lt);
            for (let m = 0; m < 4; m++) b('box', -2.4 + m * 1.6, 6.5, D / 2, 0.8, 0.9, 1.2, st);
        })();
        asProp('rubble', () => { for (let m = 0; m < 8; m++) b('ico', -10 + lr() * 20, 0.4, 4 + lr() * 6, 0.9 + lr(), 0.8 + lr() * 0.6, 0.9 + lr(), pick(lr, [st, lt, dk]), { mat: 'flat' }); })();
        return 18;
    },
    // Finca junto al agua: tapia de piedra con portón, casa grande de piedra gris con tejado a cuatro
    // aguas, patio de grava, piscina o jardín, árboles y cobertizo
    estate(b, rng, o = {}) {
        const lr = localRng(b, 37);
        const W = o.w || 17, D = o.d || 22;
        const wallC = '#a8a29e', stone = pick(lr, ['#9ca3af', '#a8a29e', '#b8b2a7', '#d6d3d1']), roof = pick(lr, ['#475569', '#57534e', '#374151']);
        b.g('rect', 0, 0, W, D, GC.lawn);
        b.g('rect', 0, D / 2 - 3.5, 6, 7, GC.gravel, { tex: 6 });
        fenceRect(b, W, D, wallC, { h: 2.2, step: 2.4, post: 0.5, solid: true, rails: [], gap: 0.5, gapW: 4 });
        for (const x of [-2.4, 2.4]) asProp('gatePost', () => { b('box', x, 0, D / 2, 0.9, 2.8, 0.9, '#d6d3d1'); b('pyr', x, 2.8, D / 2, 1.1, 0.6, 1.1, '#57534e'); })();
        const hb = sub(b, 0, -1);
        const [hw, hd] = hb.fit(12, 8);
        const { r, hollow, attic } = body(hb, rng, hw, hd, 2, stone, { mat: 'stone', furn: 'home', frame: '#f8fafc', doorColor: '#374151', shutters: lr() < 0.5 ? '#374151' : null, lintel: '#e7e5e4', attic: { ridge: 'hip', color: roof } });
        if (!hollow) { hb('box', 0, 0, 0, hw, 8, hd, stone); windowGrid(hb, hw, hd, 2, WALL_H, 0, { spacing: 3, ww: 1.3, wh: 1.5, frame: '#f8fafc', skipDoor: true, shutters: '#4b5563' }); hb('box', 0, 0, hd / 2 + 0.06, 1.3, 2.5, 0.14, '#374151'); }
        ring(r, hw, hd, 0, 0.6, '#78716c', 0.08);
        ring(r, hw, hd, 8 - 0.35, 0.35, '#e7e5e4', 0.25);
        if (!attic) hipRoof(r, 0, 8, 0, hw + 1.2, 3.2, hd + 1.2, roof);
        chimney(r, hw / 4, 8, -hd / 4, 0.9, attic, 4.9, stone);
        // Patio trasero: piscina o jardín, árbol y cobertizo
        const bz = -D / 2 + 4;
        if (lr() < 0.5) {
            b.g('rect', -2, bz, 10, 5.4, GC.poolDeck);
            b('box', -2, 0.02, bz, 8, 0.24, 3.6, '#38bdf8', { mat: 'water' });
        } else for (let k = 0; k < 3; k++) asProp('hedge', () => hedgeBox(b, -5 + k * 3.4, 0, bz, 2.6, 1.0, 2.6))();
        A.tree(sub(b, W / 2 - 3, bz), lr, { size: 1.2 });
        A.tree(sub(b, -W / 2 + 3, D / 2 - 4), lr, {});
        if (lr() < 0.6) A.car(sub(b, 2.5, D / 2 - 4), lr, { color: pick(lr, ['#1f2937', '#f8fafc', '#7f1d1d']) });
        return Math.max(W, D) / 2;
    },
    // Muro de troncos (empalizada recta) entre dos puntos, con hueco opcional (gap: 0-1)
    logWall(b, rng, o = {}) {
        const L = o.len || 20, n = Math.floor(L / 0.75);
        for (let k = 0; k <= n; k++) {
            const t = k / n;
            if (o.gap != null && Math.abs(t - o.gap) < (o.gapW || 4) / L / 2) continue;
            const hh = 3 + ((k * 7) % 5) * 0.12;
            b('cyl', -L / 2 + t * L, 0, 0, 0.7, hh, 0.7, k % 2 ? '#6b4423' : '#7a4f2a');
        }
        for (const y of [0.8, 2.3]) b('box', 0, y, -0.4, L, 0.22, 0.14, '#4a2f1d');
        return L / 2;
    },
    iceBlock(b, rng) {
        for (let k = 0; k < 3; k++) b('ico', (rng() - 0.5) * 3, 0, (rng() - 0.5) * 3, 2.5 + rng() * 2, 2 + rng() * 2.5, 2.5 + rng() * 2, pick(rng, ['#bfe3f2', '#a5d8ee', '#d4eef8']), { mat: 'flat' });
        return 3;
    },
    // Casa oriental: paredes encaladas con entramado rojizo, alero corrido entre plantas, tejado de teja
    // a cuatro aguas con las esquinas levantadas, farolillos de papel y zócalo de piedra
    orientalHouse(b, rng, o = {}) {
        const lr = localRng(b, 41);
        const [w, d] = b.fit(o.w || 8, o.d || 8), floors = o.floors || 2, h = floors * WALL_H;
        const wall = '#f3ede2', wood = '#7c2d12', tile = o.roof || pick(lr, ['#b4532a', '#a8432a', '#9a3d22']), stone = '#9c968c';
        const { r, hollow, attic } = body(b, rng, w, d, floors, wall, { mat: 'wood', furn: 'home', attic: { ridge: 'hip', color: tile, eave: 1.1 }, frame: wood, inner: '#f3ede2', floor: '#8a5a32', doorColor: wood, glass: '#fde7c2', winP: 0.6, partition: false });
        if (!hollow) { b('box', 0, 0, 0, w, h, d, wall); windowGrid(b, w, d, floors, WALL_H, 0, { spacing: 4, ww: 1.3, wh: 1.4, frame: wood, glass: '#fde7c2', skipDoor: true }); }
        ring(r, w, d, 0, 0.7, stone, 0.12);
        for (let f = 1; f <= floors; f++) ring(r, w, d, f * WALL_H - 0.35, 0.35, wood, 0.1);
        for (const [x, z] of [[-w / 2, -d / 2], [w / 2, -d / 2], [-w / 2, d / 2], [w / 2, d / 2]]) r('box', x, 0.7, z, 0.45, h - 0.7, 0.45, wood);
        for (const sg of [-1, 1]) for (let x = -w / 2 + CELL; x < w / 2 - 0.1; x += CELL) r('box', x, 0.7, sg * (d / 2 + 0.1), 0.25, h - 0.7, 0.12, wood);
        // Alero corrido entre plantas (faldones inclinados en las cuatro fachadas)
        for (let f = 1; f < floors; f++) {
            const y = f * WALL_H + 0.1;
            for (const sg of [-1, 1]) {
                r('box', 0, y, sg * (d / 2 + 0.75), w + 2.6, 0.22, 1.5, tile, { rx: sg * 0.35 });
                r('box', sg * (w / 2 + 0.75), y, 0, 1.5, 0.22, d + 2.6, tile, { rz: -sg * 0.35 });
            }
        }
        if (!attic) hipRoof(r, 0, h, 0, w + 2.4, 2.8, d + 2.4, tile);
        // Esquinas levantadas y remate de la cumbrera
        for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
            r('box', sx * (w / 2 + 1.25), h - (attic ? 1.05 : 0.05), sz * (d / 2 + 1.25), 1.1, 0.28, 0.4, shade(tile, 0.75), { ry: sx * sz > 0 ? -PI / 4 : PI / 4, rz: sx * 0.5 });
        }
        r('box', 0, h + (attic || 2.65), 0, w >= d ? w - d + 0.6 : 0.5, 0.35, w >= d ? 0.5 : d - w + 0.6, shade(tile, 0.7));
        // Farolillos de papel a los lados de la puerta
        for (const x of [-1.6, 1.6]) {
            r('box', x, 3.0, d / 2 + 0.35, 0.05, 0.4, 0.05, '#3f2a1d');
            r('sphere', x, 2.35, d / 2 + 0.35, 0.55, 0.7, 0.55, '#dc2626', { mat: 'lamp' });
        }
        return Math.max(w, d) / 2 + 1.5;
    },
    // Portada oriental: dos pilares rojos, viga y tejadillo de teja con las puntas levantadas
    orientalGate(b, rng) {
        for (const x of [-2.6, 2.6]) { b('cyl', x, 0, 0, 0.6, 4.6, 0.6, '#b91c1c'); b('box', x, 0, 0, 0.9, 0.5, 0.9, '#78716c'); }
        b('box', 0, 3.7, 0, 6.6, 0.4, 0.5, '#7f1d1d');
        b('box', 0, 4.6, 0, 7.6, 0.35, 1.8, '#9a3d22');
        b('box', 0, 4.95, 0, 6.6, 0.3, 1.0, '#7c2d12');
        for (const sx of [-1, 1]) b('box', sx * 3.9, 4.75, 0, 0.9, 0.25, 1.6, '#7c2d12', { rz: sx * 0.45 });
        for (const x of [-1.4, 1.4]) b('sphere', x, 3.1, 0, 0.5, 0.65, 0.5, '#dc2626', { mat: 'lamp' });
        return 4.5;
    },
    // Poste con farolillo de papel
    paperLantern(b, rng) {
        b('box', 0, 0, 0, 0.18, 3.2, 0.18, '#3f2a1d');
        b('box', 0.45, 3.0, 0, 1.0, 0.12, 0.12, '#3f2a1d');
        b('sphere', 0.9, 2.3, 0, 0.6, 0.75, 0.6, pick(rng, ['#dc2626', '#f59e0b']), { mat: 'lamp' });
        return 1;
    },
    // Oficina de ladrillo del desguace: dos plantas, arco de ventana, peto con remate y claraboyas
    junkOffice(b, rng) {
        const [w, d] = b.fit(8, 8), h = 2 * WALL_H, brick = '#8a4b3c', trim = '#a8a29e';
        const { r, hollow } = body(b, rng, w, d, 2, brick, { mat: 'stone', furn: 'junk', frame: '#3f3f46', inner: '#c8b8a6', floor: '#6b6258', doorColor: '#3f3f46', winP: 0.55, partition: false });
        if (!hollow) b('box', 0, 0, 0, w, h, d, brick);
        ring(r, w, d, 0, 0.6, '#5b3a30', 0.1);
        ring(r, w, d, h, 0.9, brick, 0.3);
        ring(r, w, d, h + 0.9, 0.18, trim, 0.12);
        r('cylc', 0, h - 1.6, d / 2 + 0.12, 2.2, 0.1, 2.2, trim, { rx: PI / 2 });
        r('box', 0, h - 2.6, d / 2 + 0.12, 2.2, 1.0, 0.1, trim);
        for (const x of [-1.6, 1.6]) r('box', x, h, -1, 2, 0.5, 3, '#cbd5e1', { mat: 'glass' });
        return Math.max(w, d) / 2 + 1;
    },
    // Cubo de chatarra prensada (coches aplastados), apilado
    carCubes(b, rng) {
        const n = 2 + Math.floor(rng() * 3);
        for (let k = 0; k < n; k++) {
            const l = k < 2 ? 0 : 1, x = (k % 2) * 1.9 - 0.95;
            b('prensado', x, l * 1.75, (rng() - 0.5) * 0.3, 1.8, 1.7, 1.8, pick(rng, ['#a4543f', '#54789a', '#b8934a', '#76825f']), { ry: (rng() - 0.5) * 0.3 });
        }
        return 2;
    },
    // Granero de piedra (o almacén): una planta alta, tejado a dos aguas de pizarra
    stoneBarn(b, rng, o = {}) {
        const [w, d] = b.fit(o.w || 8, o.d || 12), stone = '#7c776f';
        const { r, hollow, attic } = body(b, rng, w, d, 1, stone, { mat: 'stone', furn: 'barn', frame: '#3f3f46', inner: '#a8a29e', floor: '#6b6258', doorColor: '#57534e', winP: 0.25, bigDoor: 3.2, partition: false, attic: { ridge: 'z', color: '#57606b' } });
        if (!hollow) b('box', 0, 0, 0, w, WALL_H, d, stone);
        ring(r, w, d, 0, 0.6, '#57534e', 0.08);
        if (!attic) gableRoof(r, 0, WALL_H, 0, w + 0.8, 3.2, d + 0.8, '#57606b', { ridge: 'z' });
        return Math.max(w, d) / 2 + 1;
    },
    // Cartel del autocine: dos postes, panel de letras (tablas) y una flecha curva con bombillas
    cinemaSign(b, rng) {
        for (const x of [-2.2, 2.2]) b('box', x, 0, 0, 0.35, 7, 0.35, '#9ca3af', { mat: 'metal' });
        b('box', 0, 4.2, 0, 7, 1.4, 0.35, '#be185d');
        for (let k = 0; k < 6; k++) b('box', -2.6 + k * 1.05, 4.45, 0.2, 0.7, 0.9, 0.06, '#fdf2f8');
        b('box', 0, 2.2, 0, 6, 1.7, 0.3, '#f8fafc');
        for (let k = 0; k < 3; k++) b('box', 0, 2.45 + k * 0.45, 0.17, 5.2, 0.14, 0.03, '#1f2937');
        // Flecha: arco de tramos rosa con bombillas, y punta
        const R = 4.2, cx = 0.6, cy = 6.2;
        for (let k = 0; k <= 10; k++) {
            const a = -PI * 0.5 + k / 10 * PI * 1.1;
            const x = cx + Math.cos(a) * R, y = cy + Math.sin(a) * R * 0.75;
            b('box', x, y, 0, 1.4, 0.7, 0.35, '#f472b6', { rz: a + PI / 2 });
            b('sphere', x, y + 0.25, 0.22, 0.22, 0.22, 0.22, '#fde68a', { mat: 'lamp' });
        }
        b('box', cx - 1.2, cy - R * 0.75 - 0.2, 0, 1.6, 1.6, 0.35, '#f472b6', { rz: PI / 4 });
        return 5;
    },
    // Fuerte de madera en el centro del laberinto: cabaña sobre pilotes con barandilla y rampa
    treeFort(b, rng) {
        const P = '#6b4423', L = '#8b5a2b', D = '#4a2f1d';
        for (const [x, z] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) b('box', x, 0, z, 0.4, 3.2, 0.4, D);
        b('box', 0, 3.2, 0, 5.6, 0.3, 5.6, L);
        for (let x = -1.6; x <= 1.7; x += 0.55) for (const z of [-1.6, 1.6]) b('box', x, 3.5, z, 0.5, 2.6, 0.15, k(x) ? P : L);
        function k(x) { return Math.round(x / 0.55) % 2 === 0; }
        for (const sx of [-1.6, 1.6]) b('box', sx, 3.5, 0, 0.15, 2.6, 3.3, L);
        b('box', 0, 3.6, 1.7, 1.1, 1.9, 0.06, D);
        b('pyr', 0, 6.1, 0, 4.6, 2.0, 4.6, '#7a4b2a', { mat: 'flat' });
        for (const [x, z, sx, sz] of [[0, 2.7, 5.6, 0.1], [0, -2.7, 5.6, 0.1], [2.7, 0, 0.1, 5.6], [-2.7, 0, 0.1, 5.6]]) b('box', x, 4.2, z, sx, 0.12, sz, D);
        b('box', 0, 1.6, 4.6, 1.4, 0.2, 4.6, L, { rx: 0.72 });
        b('box', 1.0, 3.5, -1.2, 1.4, 0.6, 0.06, '#f5e6c8');
        return 4;
    },
    // Poste de madera de la luz con travesaño y aisladores
    utilityPole(b, rng) {
        b('cyl', 0, 0, 0, 0.55, 8, 0.55, '#7a5a3f');
        b('box', 0, 0, 0, 1.0, 0.6, 1.0, '#6b6258');
        b('box', 0, 7.2, 0, 2.4, 0.2, 0.2, '#6b4a33');
        for (const x of [-1, 0, 1]) b('cyl', x, 7.4, 0, 0.12, 0.3, 0.12, '#d6d3d1');
        return 1;
    },
    // Tramo de seto (2 m) del laberinto
    hedgeRun(b, rng, o = {}) {
        const L = o.len || 2;
        hedgeBox(b, 0, 0, 0, L, 2.4, 1.3);
        return L / 2;
    },
    // Casa larga del norte: zócalo de piedra, paredes de tablones oscuros, gran tejado de paja con nieve,
    // remates en espiral en los piñones, escudos en los costados y antorchas en la puerta
    vikingHall(b, rng, o = {}) {
        const lr = localRng(b, 43);
        const [w, d] = b.fit(o.w || 8, o.d || 12);
        const wood = pick(lr, ['#4a2f1d', '#5b3a1e', '#3f2a1d']), thatch = pick(lr, ['#a98a55', '#9c7c48', '#b29461']);
        const { r, hollow, attic } = body(b, rng, w, d, 1, wood, { mat: 'wood', furn: 'hall', frame: '#2b1c12', inner: '#8b5a2b', floor: '#5b3a1e', winP: 0.2, doorColor: '#2b1c12', partition: false, glass: '#fbbf24', attic: { ridge: 'z', color: thatch, thatch: true, snow: '#f3f8fd', trim: '#4a2f1d', eave: 0.9, verge: 0.7, beam: '#3a2417' } });
        if (!hollow) b('box', 0, 0, 0, w, WALL_H, d, wood);
        ring(r, w, d, 0, 0.9, '#6b6862', 0.25);
        for (const [x, z] of [[-w / 2, -d / 2], [w / 2, -d / 2], [-w / 2, d / 2], [w / 2, d / 2]]) r('box', x, 0, z, 0.6, WALL_H, 0.6, '#2b1c12');
        const H = attic || 3.2 + w * 0.27;
        if (!attic) thatchRoof(r, WALL_H, w + 1.8, H, d + 1.4, thatch, lr);
        for (const sz of [-1, 1]) {
            curl(r, 0, WALL_H + H - 0.3, sz * (d / 2 + 0.75), sz, 0.85, 0.32, '#3a2417', { mat: 'wood' });
            r('box', 0, WALL_H + H * 0.42, sz * (d / 2 + 0.62), w * 0.62, 0.26, 0.2, '#2b1c12', { nr: true });
            r('box', 0, WALL_H, sz * (d / 2 + 0.62), 0.28, H - 0.5, 0.2, '#2b1c12', { nr: true });
        }
        // Pies derechos en los costados, que sostienen el alero
        for (const sx of [-1, 1]) for (let z = -d / 2 + 2; z < d / 2 - 1; z += 4) r('box', sx * (w / 2 + 0.24), 0.9, z, 0.24, WALL_H - 0.9, 0.3, '#2b1c12', { nr: true });
        for (const sx of [-1, 1]) for (const z of [-d / 4, d / 4]) r('cyl', sx * (w / 2 + 0.2), 1.7, z, 1.3, 0.14, 1.3, pick(lr, ['#1f6f78', '#d99a2b', '#8f2f22', '#ece3cf']), { rz: PI / 2 });
        for (const x of [-1.6, 1.6]) { r('box', x, 1.8, d / 2 + 0.25, 0.12, 1.0, 0.12, '#2b1c12'); r('sphere', x, 2.8, d / 2 + 0.25, 0.3, 0.45, 0.3, '#f59e0b', { mat: 'lamp' }); }
        return Math.max(w, d) / 2 + 1;
    },
    // Barco a medio hacer en su grada: casco de tablas solapadas, popa todavía en cuadernas, cubierta que se pisa (se sube por los
    // escalones de estribor), proa en espiral y vela verde azulada con un sol ocre
    slipShip(b, rng) {
        const lr = localRng(b, 61), W1 = '#8a5a34', W2 = '#6d4526', DK = '#3a2417', N = 14, len = 24, wd = { mat: 'wood' };
        const half = (t) => 2.6 * Math.pow(Math.max(0, 1 - Math.pow(Math.abs(t), 2.6)), 0.7), rise = (t) => 1.5 * Math.pow(Math.abs(t), 3.2), zOf = (t) => t * len / 2;
        // Grada: durmientes, puntales y quilla
        for (let z = -9; z <= 9; z += 4.5) {
            b('box', 0, 0, z, 6.4, 0.5, 0.7, DK, wd);
            for (const s of [-1, 1]) beam(b, [s * 3.1, 0.3, z], [s * 2.0, 1.9, z], 0.3, 0.3, W2, wd);
        }
        b('box', 0, 0.5, 0, 0.6, 0.6, len - 1.5, DK, wd);
        for (let i = 0; i < N; i++) {
            const t0 = -1 + 2 * i / N, t1 = t0 + 2 / N, tm = (t0 + t1) / 2, raw = tm < -0.42;   // (popa: sin forrar)
            for (const s of [-1, 1]) for (const [k, y, q] of [[0, 0.95, 0.62], [1, 1.65, 0.86], [2, 2.35, 1]]) {
                if (raw && k > 0 || k === 2 && i === 9 && s > 0) continue;   // (hueco en la borda, donde los escalones)
                const x0 = s * half(t0) * q, x1 = s * half(t1) * q, dz = zOf(t1) - zOf(t0), lift = 0.55 + k * 0.45, dy = (rise(t1) - rise(t0)) * lift, l = Math.hypot(x1 - x0, dy, dz);
                b('box', (x0 + x1) / 2, y + (rise(t0) + rise(t1)) / 2 * lift, zOf(tm), 0.2, 0.92 + rise(tm) * 0.45, l + 0.08, k === 2 ? W2 : shade(W1, 0.95 + lr() * 0.1), { ...wd, ry: Math.asin((x1 - x0) / l), rx: -Math.atan2(dy, dz) });
            }
            const w = i === N - 1 ? 0.7 : Math.min(half(t0), half(t1)) * 1.74;
            if (w > 0.9) b('box', 0, 2.2 + rise(tm) * 0.7, zOf(tm), w, 0.2, len / N * 0.98, shade('#a8743f', 0.9 + lr() * 0.2), wd);
            if (raw) for (const s of [-1, 1]) {   // cuadernas al aire
                const x = half(tm); let p = [0, 0.9, zOf(tm)];
                for (const [u, y] of [[0.6, 1.15], [0.9, 1.9], [1, 2.9], [0.96, 3.7]]) { const e = [s * x * u, y + rise(tm) * 0.8, zOf(tm)]; beam(b, p, e, 0.22, 0.26, '#b07a45', wd); p = e; }
            }
            if (!raw && i % 2 && w > 2.4) for (const s of i === 9 ? [-1] : [-1, 1]) b('cylc', s * (half(tm) + 0.16), 2.75 + rise(tm), zOf(tm), 1.05, 0.14, 1.05, (i + (s > 0 ? 1 : 0)) % 4 < 2 ? '#1f6f78' : '#d99a2b', { rz: PI / 2 });
        }
        // Roda y proa enroscada; codaste a medio poner
        beam(b, [0, 0.6, 10.9], [0, 3.6, 12.2], 0.5, 0.6, DK, wd); beam(b, [0, 3.4, 12.1], [0, 5.6, 12.5], 0.46, 0.56, DK, wd);
        curl(b, 0, 5.4, 12.5, 1, 1.35, 0.46, DK, wd);
        beam(b, [0, 0.6, -10.9], [0, 4.2, -12.3], 0.45, 0.55, '#b07a45', wd);
        // Palo, verga y vela hinchada, con el sol
        b('cyl', 0, 2.3, 1, 0.5, 9.6, 0.5, DK, wd);
        b('cylc', 0, 11, 1.3, 0.3, 8.6, 0.3, DK, { ...wd, rz: PI / 2 });
        const bow = (f) => 1.45 + Math.sin(PI * f) * 1.15;
        for (let k = 0; k < 7; k++) {
            const f0 = k / 7, f1 = (k + 1) / 7, y0 = 10.9 - f0 * 5.9, y1 = 10.9 - f1 * 5.9;
            for (let i = -3; i <= 3; i++) beam(b, [i * 1.12, y1, bow(f1) - Math.abs(i) * 0.09], [i * 1.12, y0, bow(f0) - Math.abs(i) * 0.09], 1.15, 0.07, k === 6 ? '#ece3cf' : (i + 4) % 2 ? '#1f6f78' : '#28858c', { mat: 'flat' });
        }
        b('cylc', 0, 8.1, 2.66, 2.3, 0.1, 2.3, '#e0a83a', { rx: PI / 2, mat: 'flat', nr: true });
        for (let k = 0; k < 10; k++) { const a = k * PI / 5; b('box', Math.sin(a) * 1.35, 8.1 + Math.cos(a) * 1.35, 2.6, 0.26, 0.62, 0.1, '#e0a83a', { rz: -a, mat: 'flat', nr: true }); }
        for (const s of [-1, 1]) { beam(b, [s * 2.3, 3, 1], [0, 11.6, 1], 0.06, 0.06, '#cbb891'); beam(b, [0, s > 0 ? 4 : 3, s * 9.5], [0, 11.7, 1], 0.06, 0.06, '#cbb891'); }
        // Escalones y andamio
        for (let k = 0; k < 5; k++) b('box', 6.9 - k * 0.92, 0, 4.3, 0.96, 0.46 * (k + 1), 2.2, shade('#a8743f', 0.88 + k * 0.05), wd);
        b('box', 2.55, 2.24, 4.3, 1.5, 0.2, 1.6, '#a8743f', wd);
        for (const z of [-9, -5.5]) { b('box', 4.3, 0, z, 0.24, 4.6, 0.24, W2, wd); b('box', 3.2, 0, z, 0.24, 2.4, 0.24, W2, wd); }
        b('box', 3.8, 2.3, -7.2, 1.5, 0.16, 4.6, '#a8743f', wd); b('box', 4.3, 3.5, -7.2, 0.14, 0.14, 4.4, W2, wd);
        for (let k = 0; k < 4; k++) b('box', -5.2, 0.12 + k * 0.22, -7 + (k % 2) * 0.3, 1.5, 0.18, 6, shade('#b07a45', 0.9 + lr() * 0.2), { ...wd, ry: 0.04 * (k - 1) });   // tablones
        return 11;
    },
    // Secadero de pescado: dos caballetes con varas y piezas colgando
    fishRack(b, rng) {
        const lr = localRng(b, 62), W = '#6d4526';
        for (const z of [-2, 2]) for (const s of [-1, 1]) beam(b, [s * 1.1, 0, z], [0, 2.7, z], 0.16, 0.16, W, { mat: 'wood', nr: false });
        for (const z of [-2, 2]) b('box', 0, 0, z, 0.2, 2.7, 0.2, W, { mat: 'wood' });
        for (const [x, y] of [[0, 2.6], [-0.42, 1.8], [0.42, 1.8]]) {
            b('box', x, y, 0, 0.12, 0.2, 4.8, W, { mat: 'wood' });
            for (let z = -1.7; z <= 1.8; z += 0.55) { const h = 0.55 + lr() * 0.2; b('sphere', x, y - h * 0.5, z, 0.1, h, 0.24, pick(lr, ['#9db4bf', '#c9b79a', '#87a0ad']), { mat: 'flat', nr: true }); }
        }
        return 2.5;
    },
    // Poza helada con su agujero de pesca, banqueta, cubo y caña, y piedras alrededor
    icePool(b, rng) {
        const lr = localRng(b, 63);
        b.g('circle', 0, 0, 13, 10.5, '#7fb0cc'); b.g('circle', 0, 0, 11, 8.6, '#a4cbe0');
        b('cyl', 1, 0.05, 0.4, 1.6, 0.2, 1.6, '#17506e', { mat: 'flat', nr: true });
        for (let k = 0; k < 9; k++) { const a = k * PI / 4.5; b('box', 1 + Math.sin(a) * 0.85, 0.05, 0.4 + Math.cos(a) * 0.85, 0.5, 0.32, 0.3, '#dff0fa', { ry: a, mat: 'flat', nr: true }); }
        b('cylc', -0.6, 0.4, 0.6, 0.7, 0.8, 0.7, '#6d4526', { mat: 'wood' }); b('cyl', -0.7, 0, -0.6, 0.5, 0.55, 0.5, '#8a8f97', { mat: 'metal' });
        beam(b, [-0.2, 0.7, 0.5], [1.0, 1.7, 0.5], 0.05, 0.05, '#3a2417');
        for (let k = 0; k < 11; k++) { const a = k / 11 * PI * 2 + lr() * 0.4, s = 0.9 + lr() * 1.1; b('rock', Math.sin(a) * 7, -0.1, Math.cos(a) * 5.8, s, s * 0.8, s, pick(lr, ['#8d8a83', '#a09b91', '#77746e']), { ry: lr() * 6, mat: 'flat', nr: s < 1.4 }); }
        return 7;
    },
    // Armazón de vigas rojas (andamio de obra) de dos plantas con plataformas, escalera y lona
    scaffoldTower(b, rng) {
        const red = '#b91c1c', S = 6, H = 4;
        for (let f = 0; f < 2; f++) {
            const y = f * H;
            for (const [x, z] of [[-S / 2, -S / 2], [S / 2, -S / 2], [-S / 2, S / 2], [S / 2, S / 2]]) b('box', x, y, z, 0.35, H, 0.35, red, { mat: 'metal' });
            for (const sg of [-1, 1]) { b('box', 0, y + H - 0.3, sg * S / 2, S, 0.3, 0.3, red, { mat: 'metal' }); b('box', sg * S / 2, y + H - 0.3, 0, 0.3, 0.3, S, red, { mat: 'metal' }); }
            b('box', 0, y + H * 0.5, S / 2, 0.2, 0.2, 0.2, red);
            b('box', 0, y + H * 0.5, S / 2, Math.hypot(S, H) * 0.9, 0.2, 0.2, red, { rz: Math.atan2(H, S), mat: 'metal' });
            b('box', -S / 4, y + H, 0, S / 2, 0.2, S, '#78716c', { mat: 'metal' });
        }
        b('box', S / 4, 0, 0, S / 2 - 0.4, 2.6, S - 0.4, '#e5e7eb');
        b('box', S / 4, 2.6, 0, S / 2, 0.3, S, '#94a3b8', { mat: 'metal' });
        b('box', -S / 2 - 0.8, 1.9, 0, 1.2, 0.2, 5.2, '#52525b', { rx: 0.75, mat: 'metal' });
        b('box', 0, 2 * H, 0, 0.2, 3, 0.2, '#e5e7eb', { mat: 'metal' });
        b('box', 0.7, 2 * H + 2.2, 0, 1.3, 0.8, 0.04, '#f97316');
        return 4.5;
    },
    // Cúpula blanca de investigación sobre un zócalo, con puerta y luces
    researchDome(b, rng) {
        b('cyl', 0, 0, 0, 7, 0.6, 7, '#9ca3af', { mat: 'metal' });
        b('dome', 0, 0.6, 0, 6.4, 3.2, 6.4, '#f8fafc', { mat: 'metal' });
        b('box', 0, 0.6, 3.1, 1.6, 2.2, 0.8, '#cbd5e1', { mat: 'metal' });
        b('box', 0, 0.7, 3.52, 1.0, 1.9, 0.05, '#334155');
        b('sphere', 0, 3.85, 0, 0.3, 0.3, 0.3, '#ef4444', { mat: 'neon' });
        return 3.6;
    },
    // Remolque-oficina de obra (pequeño, sobre tacos) y bandera
    siteTrailer(b, rng) {
        for (const z of [-2.2, 2.2]) b('box', 0, 0, z, 2.2, 0.4, 0.5, '#57534e');
        b('caja', 0, 0.4, 0, 2.6, 2.6, 6.4, '#f1f5f9', { mat: 'metal' });
        for (const s of [-1, 1]) for (const z of s > 0 ? [-1.5] : [-1.7, 1.5]) {
            b('box', s * 1.31, 1.4, z, 0.05, 0.85, 1.6, '#7fb2cf', { mat: 'glass' });
            b('marco', s * 1.31, 1.3, z, 1.86, 1.06, 0.14, '#dfe3e6', { ry: s * PI / 2 });
        }
        b('box', 1.31, 0.45, 1.6, 0.07, 2.1, 0.95, '#64748b'); b('box', 1.36, 1.7, 1.6, 0.05, 0.6, 0.55, '#7fb2cf', { mat: 'glass' }); b('box', 1.38, 1.4, 1.25, 0.08, 0.06, 0.18, '#c3cad3', { mat: 'metal' });
        b('box', 1.65, 0, 1.6, 0.6, 0.2, 1.1, '#8a8f97', { mat: 'metal' }); b('box', 1.5, 0.2, 1.6, 0.3, 0.2, 1.1, '#8a8f97', { mat: 'metal' });
        b('box', 0, 3.0, -1.8, 1.1, 0.5, 0.9, '#cfd4d8', { mat: 'metal' });
        b('box', 0, 2.9, 0, 2.7, 0.12, 6.5, '#94a3b8', { mat: 'metal' });
        return 3.4;
    },
    siteFlag(b, rng) {
        b('cyl', 0, 0, 0, 0.15, 6, 0.15, '#e5e7eb', { mat: 'metal' });
        b('box', 0.8, 4.9, 0, 1.6, 1.0, 0.04, pick(rng, ['#f8fafc', '#dc2626', '#facc15']));
        b('box', 0, 0, 0, 1.0, 0.8, 1.0, '#57534e');
        return 1;
    },
    // Fondo de Socavón (models/socavon, hechos en Blender): cajas de choque con la forma del modelo
    // Meteorito medio enterrado, con vetas y cristales que brillan (≈ 7 m, asoma 3 m)
    meteorCore(b, rng) {
        asProp('meteorito', () => {
            b('box', 0, -1.6, 0, 6.45, 2.9, 7, '#1c1a22', { mat: 'stone' });
            b('box', 0, 1.3, 0, 5.1, 1.2, 5.6, '#1c1a22', { mat: 'stone' });
            b('box', 0, 2.5, 0, 3, 0.6, 3.3, '#1c1a22', { mat: 'stone' });
        })();
        return 5;
    },
    // Trozo del meteorito (2,5–4 m), algo hundido en el suelo
    meteorShard(b, rng) {
        const k = 2.5 + rng() * 1.5;
        asProp('meteorShard', () => b('box', 0, -0.35 * k / 2.2, 0, k, 1.55 * k / 2.2, k * 0.96, '#1c1a22', { mat: 'stone' }))();
        return k / 2;
    },
    // Laboratorio prefabricado (6 × 2,7 m) con escalón delante (+z)
    fieldLab(b, rng) {
        asProp('fieldLab', () => {
            b('box', 0, 0, 0, 6.1, 3.1, 2.7, '#e5e7eb', { mat: 'metal' });
            b('box', -0.1, 0, 1.9, 1.4, 0.5, 1.05, '#64748b', { mat: 'metal' });
        })();
        return 3.4;
    },
    generator(b, rng) {
        asProp('generator', () => b('box', 0, 0, 0, 2.3, 1.4, 1.2, '#eab308', { mat: 'metal' }))();
        return 1.3;
    },
    // Instrumento de medida sobre trípode, con la lente hacia delante (+z)
    probe(b, rng) {
        asProp('probe', () => b('box', 0, 0, 0, 0.8, 2.15, 0.95, '#e5e7eb', { mat: 'metal' }))();
        return 0.6;
    },
    cableReel(b, rng) {
        asProp('cableReel', () => b('box', 0, 0, 0, 0.9, 1.2, 1.2, '#7c4a21'))();
        return 0.7;
    },
    // Roca de meteorito oscura
    meteorRock(b, rng) {
        const h = 2.4 + rng() * 0.8;   // (ico centrado: se sube para que asome y cuente como objeto)
        b('ico', 0, h * 0.45, 0, 1.8 + rng(), h, 1.8 + rng(), pick(rng, ['#27272a', '#1f2937', '#3f3f46']), { mat: 'flat' });
        return 1.5;
    },
    // Mansión de piedra junto al mar: tres plantas, cuerpo central adelantado con frontón, bandas y
    // cornisa claras, tejado a cuatro aguas con linterna de cristal, chimeneas; delante, terrazas con
    // jardineras a los lados de una escalinata
    stoneMansion(b, rng) {
        const [w, d] = b.fit(20, 12), h = 3 * WALL_H, st = '#9a8c78', lt = '#cfc6b4', dk = '#5f554a';
        const { r, hollow, attic } = body(b, rng, w, d, 3, st, { mat: 'stone', furn: 'home', attic: { ridge: 'hip', color: '#5f5a55' }, frame: lt, glass: '#cbd5e1', inner: '#d6cfc0', floor: '#5b4a3a', doorColor: '#3f2a1d', lintel: lt, winP: 0.8 });
        if (!hollow) { b('box', 0, 0, 0, w, h, d, st); windowGrid(b, w, d, 3, WALL_H, 0, { spacing: 3.3, ww: 1.3, wh: 1.7, frame: lt, skipDoor: true }); }
        ring(r, w, d, 0, 0.9, dk, 0.15);
        for (const y of [WALL_H, 2 * WALL_H]) ring(r, w, d, y - 0.25, 0.3, lt, 0.14);
        ring(r, w, d, h - 0.5, 0.5, lt, 0.3);
        // Cuerpo central marcado con pilastras y frontón
        for (const x of [-4.2, 4.2]) r('box', x, 0, d / 2 + 0.45, 0.7, h, 0.5, lt);
        r('gable', 0, h, d / 2 + 0.3, 0.9, 2.2, 9.2, shade(st, 0.95), { ry: PI / 2 });
        r('box', 0, h - 0.1, d / 2 + 0.6, 9.4, 0.3, 0.6, lt);
        if (!attic) hipRoof(r, 0, h, 0, w + 1.2, 4.2, d + 1.2, '#5f5a55');
        const dy = attic ? attic - 3.9 : 0;
        asProp('roofDome', () => {
            r('box', 0, h + 3.7 + dy, 0, 3.2, 0.6, 3.2, lt);
            r('dome', 0, h + 4.3 + dy, 0, 2.8, 1.6, 2.8, '#cbd5e1', { mat: 'glass' });
            for (let k = 0; k < 4; k++) r('box', 0, h + 4.3 + dy, 0, 0.12, 1.5, 2.9, '#e5e7eb', { ry: k * PI / 4 });
        })();
        for (const x of [-w / 2 + 2, w / 2 - 2]) r('box', x, h + 1.5, -1, 1.2, 3.6, 1.2, st);
        // Terrazas con jardineras y escalinata
        const tz = d / 2 + 3.4;
        for (const sx of [-1, 1]) asProp('terrace', () => {
            b('box', sx * 5.2, 0, tz, 7.2, 1.4, 5.6, st);
            b('box', sx * 5.2, 1.4, tz, 7.4, 0.15, 5.8, lt);
            for (const [x, z, ww, dd] of [[sx * 8.7, tz, 0.3, 5.6], [sx * 5.2, tz + 2.7, 7.2, 0.3]]) b('box', x, 1.55, z, ww, 0.6, dd, lt);
            b('box', sx * 3, 1.55, tz + 2.2, 1.2, 0.6, 1.2, '#6b6157');
            b('cone', sx * 3, 2.15, tz + 2.2, 0.9, 1.6, 0.9, GC.hedge);
        })();
        asProp('terrace', () => { for (let k = 0; k < 5; k++) b('box', 0, 0, tz - 2 + k * 1.1, 3, 1.4 - k * 0.28, 1.1, lt); })();
        return Math.max(w, d) / 2 + 2;
    },
    // Casa grande de troncos: dos plantas, tejado cruzado de tablillas con alero, chimenea de piedra,
    // porche corrido con barandilla y canoas apoyadas
    logLodge(b, rng) {
        const [w, d] = b.fit(16, 12), wood = '#7a4b2a', dk = '#4a2f1d', roof = '#8b5a3c';
        const { r, hollow, attic } = body(b, rng, w, d, 2, wood, { mat: 'wood', furn: 'home', attic: { ridge: 'x', color: roof, eave: 0.8, verge: 0.7 }, frame: dk, inner: '#c8a27a', floor: '#6b4226', doorColor: dk, winP: 0.55 });
        if (!hollow) b('box', 0, 0, 0, w, 2 * WALL_H, d, wood);
        for (let y = 0.4; y < 2 * WALL_H; y += 0.55) ring(r, w, d, y, 0.12, dk, 0.04);
        ring(r, w, d, 0, 0.6, '#6b6862', 0.1);
        if (!attic) {
            gableRoof(r, 0, 2 * WALL_H, 0, w + 1.6, 4.4, d + 1.4, roof);
            gableRoof(r, 0, 2 * WALL_H - 1.2, d / 4, 7, 4.4, d / 2 + 1.4, roof, { ridge: 'z' });
        }
        chimney(r, w / 2 - 3, 2 * WALL_H, -1.5, 1.6, attic, 5.2, '#6b6862');
        // Porche corrido delante y a un lado
        asProp('deck', () => {
            b('box', 0, 0, d / 2 + 1.6, w + 3.2, 0.5, 3.2, '#8b5a2b');
            b('box', -w / 2 - 1.6, 0, 0, 3.2, 0.5, d, '#8b5a2b');
            for (const x of [-w / 2 - 1.5, -w / 4, w / 4, w / 2 + 1.5]) b('box', x, 0.5, d / 2 + 3.1, 0.25, 1.0, 0.25, dk);
            b('box', 0, 1.4, d / 2 + 3.1, w + 3.2, 0.12, 0.12, dk);
            b('box', -w / 2 - 3.1, 1.4, 0, 0.12, 0.12, d, dk);
        })();
        for (const [x, c] of [[-2.5, '#1d4ed8'], [0.5, '#e5e7eb'], [3.5, '#b45309']]) asProp('lounger', () => b('box', x, 0.5, d / 2 + 4.3, 0.8, 0.5, 4.2, c))();
        return Math.max(w, d) / 2 + 3;
    },
    // Torre de vigilancia forestal alta: celosía de cuatro patas, escaleras en zigzag y caseta arriba
    fireTower(b, rng) {
        const c = '#5a3a24', H = 21;
        for (const [x, z] of [[-2.2, -2.2], [2.2, -2.2], [-2.2, 2.2], [2.2, 2.2]]) { b('box', x, 0, z, 0.95, H, 0.95, c); b('box', x, 0, z, 1.5, 0.8, 1.5, '#8c877e'); }
        for (let y = 4; y < H; y += 4) {
            for (const sg of [-1, 1]) { b('box', 0, y, sg * 2.2, 5, 0.45, 0.45, c); b('box', sg * 2.2, y, 0, 0.45, 0.45, 5, c); }
            for (const sg of [-1, 1]) b('box', 0, y - 2.1, sg * 2.3, 5.6, 0.32, 0.25, c, { rz: (y / 4) % 2 ? 0.72 : -0.72 });
            b('box', 3.1, y - 2, 0, 1.2, 0.18, 4, '#7a4b2a', { rx: (y / 4) % 2 ? 0.85 : -0.85 });
        }
        // Cabina con balcón y tejado rojo de dos alturas
        b('box', 0, H, 0, 8, 0.4, 8, '#6b4226');
        b('box', 0, H + 0.4, 0, 5, 1.2, 5, '#a86b3c'); b('box', 0, H + 1.6, 0, 4.8, 1.5, 4.8, PAL.glass, { mat: 'glass' }); b('box', 0, H + 3.1, 0, 5, 0.5, 5, '#a86b3c');
        for (const [x, z] of [[-2.4, -2.4], [2.4, -2.4], [-2.4, 2.4], [2.4, 2.4]]) b('box', x, H + 0.4, z, 0.4, 3.2, 0.4, c);
        for (const [x, z, ww, dd] of [[0, 3.9, 8, 0.16], [0, -3.9, 8, 0.16], [3.9, 0, 0.16, 8], [-3.9, 0, 0.16, 8]]) { b('box', x, H + 1.25, z, ww, 0.18, dd, '#f1e4c6'); b('box', x, H + 0.7, z, ww, 0.14, dd, '#f1e4c6'); }
        for (const x of [-3.9, 3.9]) for (const z of [-3.9, 3.9]) b('box', x, H + 0.4, z, 0.3, 1.1, 0.3, '#f1e4c6');
        b('pyr', 0, H + 3.6, 0, 9, 2, 9, '#c8342b', { mat: 'flat' }); b('pyr', 0, H + 4.6, 0, 5, 2.6, 5, '#a82620', { mat: 'flat' });
        b('box', 0, H + 7, 0, 0.14, 2.2, 0.14, '#4b5563', { mat: 'metal' });
        return 3.5;
    },
    // Casa de madera oscura de la orilla: dos plantas, tejado empinado de pizarra con buhardilla,
    // porche y ventanas con luz
    lakeHouse(b, rng, o = {}) {
        const lr = localRng(b, 47);
        const [w, d] = b.fit(o.w || 8, o.d || 12), wall = pick(lr, ['#3f3f46', '#44403c', '#374151', '#3b3a36']), roof = o.roof || '#1f2328';
        const { r, hollow, roofUnder, attic } = body(b, rng, w, d, 2, wall, { mat: 'wood', furn: 'home', attic: { ridge: 'z', color: roof }, frame: '#e5e7eb', glass: '#fde68a', inner: '#a8a29e', floor: '#57534e', doorColor: '#1f2937', winP: 0.7 });
        if (!hollow) b('box', 0, 0, 0, w, 2 * WALL_H, d, wall);
        ring(r, w, d, 0, 0.6, '#57534e', 0.1);
        ring(r, w, d, WALL_H - 0.2, 0.25, '#1f2328', 0.12);
        if (!attic) {
            gableRoof(r, 0, 2 * WALL_H, 0, w + 0.8, 5.2, d + 0.8, roof, { ridge: 'z' });
            r('box', w / 2 - 0.2, 2 * WALL_H + 1.2, 0, 1.6, 1.8, 2.2, wall);
            r('pyr', w / 2 - 0.2, 2 * WALL_H + 3, 0, 1.9, 1.0, 2.6, roof, { mat: 'flat' });
        }
        chimney(r, -w / 4, 2 * WALL_H, -d / 4, 0.9, attic, 6.1, '#57534e');
        if (o.lantern) {   // farol de barco en lo alto del tejado: guía desde la orilla
            PROP_ON = roofUnder ? roofUnder(-0.5, -0.5, 0.5, 0.5) : null;
            try { asProp('roofLantern', () => {
                const y = 2 * WALL_H + (attic ? attic - 0.4 : 4.6), N = { piece: null };
                r('box', 0, y, 0, 1.6, 1.6, 1.6, '#e8e2d4', N); r('box', 0, y + 1.6, 0, 2.6, 0.3, 2.6, '#2b3036', N);
                r('cyl', 0, y + 1.9, 0, 1.5, 1.8, 1.5, '#ffdf8a', { ...N, mat: 'neon' });
                for (const [x, z] of [[-0.9, -0.9], [0.9, -0.9], [-0.9, 0.9], [0.9, 0.9]]) r('box', x, y + 1.9, z, 0.16, 1.8, 0.16, '#2b3036', N);
                r('pyr', 0, y + 3.7, 0, 3, 1.6, 3, '#b8322a', { ...N, mat: 'flat' });
            })(); } finally { PROP_ON = null; }
        }
        if (o.timber) {   // entramado claro en la planta alta
            for (const sg of [-1, 1]) {
                for (let x = -w / 2 + 1; x < w / 2; x += 2) r('box', x, WALL_H, sg * (d / 2 + 0.12), 0.22, WALL_H, 0.08, '#d6cfc0');
                r('box', 0, WALL_H + 0.1, sg * (d / 2 + 0.12), w, 0.22, 0.08, '#d6cfc0');
                for (let z = -d / 2 + 1; z < d / 2; z += 2) r('box', sg * (w / 2 + 0.12), WALL_H, z, 0.08, WALL_H, 0.22, '#d6cfc0');
            }
        }
        asProp('deck', () => {
            b('box', 0, 0, d / 2 + 1.4, w, 0.45, 2.8, '#57534e');
            for (const x of [-w / 2 + 0.3, w / 2 - 0.3]) b('box', x, 0.45, d / 2 + 2.6, 0.25, 2.8, 0.25, '#1f2937');
            b('box', 0, 3.2, d / 2 + 1.4, w + 0.4, 0.2, 3.0, roof);
        })();
        return Math.max(w, d) / 2 + 2;
    },
    // Sauce: tronco y copa colgante (conos verdes amarillentos)
    willow(b, rng) {
        const s = 1 + rng() * 0.3;
        b('cyl', 0, 0, 0, 0.9 * s, 4 * s, 0.9 * s, '#5b4636');
        b('sphere', 0, 6 * s, 0, 6.5 * s, 4 * s, 6.5 * s, '#a3c447');
        for (let k = 0; k < 8; k++) { const a = k / 8 * PI * 2; b('cone', Math.sin(a) * 2.6 * s, 1.6 * s, Math.cos(a) * 2.6 * s, 2.6 * s, 4.6 * s, 2.6 * s, k % 2 ? '#9cbf3e' : '#b5d453', { rx: PI }); }
        return 4;
    },
    // Fábrica de la orilla: nave alta de ladrillo oscuro de dos plantas con tejado a dos aguas de chapa,
    // hileras de ventanas, faja de remate, chimenea alta, montacargas en el piñón y muelle de carga
    lakeFactory(b, rng) {
        const [w, d] = b.fit(12, 16), h = 2 * WALL_H, wall = '#3a3836', dk = '#26292d', roof = '#4b5563';
        const { r, hollow } = body(b, rng, w, d, 2, wall, { mat: 'stone', furn: 'store', frame: '#9ca3af', glass: '#fbbf24', inner: '#78716c', floor: '#57534e', doorColor: '#1f2937', winP: 0.85, bigDoor: 3.4, partition: false });
        if (!hollow) b('box', 0, 0, 0, w, h, d, wall);
        ring(r, w, d, 0, 0.8, dk, 0.12);
        ring(r, w, d, WALL_H - 0.25, 0.3, '#57534e', 0.12);
        ring(r, w, d, h - 0.4, 0.4, '#57534e', 0.2);
        for (const [x, z] of [[-w / 2, -d / 2], [w / 2, -d / 2], [-w / 2, d / 2], [w / 2, d / 2], [-w / 2, 0], [w / 2, 0]]) r('box', x, 0, z, 0.7, h + 0.3, 0.7, dk);
        gableRoof(r, 0, h, 0, w + 0.8, 5, d + 0.8, roof, { ridge: 'z' });
        for (const sx of [-1, 1]) for (const z of [-4, 0, 4]) r('box', sx * (w / 4 + 0.3), h + 2.55, z, 2.2, 0.12, 2.2, '#cbd5e1', { mat: 'glass', rz: sx * -0.72 });
        r('cyl', -w / 2 + 2, h, -d / 2 + 2, 1.4, 9, 1.4, '#4a3f3a');
        r('cyl', -w / 2 + 2, h + 9, -d / 2 + 2, 1.7, 0.6, 1.7, dk);
        r('box', 0, h + 1.2, d / 2 + 0.5, 1.2, 0.3, 1.6, dk);
        r('box', 0, h - 0.4, d / 2 + 1.2, 0.2, 0.2, 2.2, dk);
        asProp('deck', () => {
            b('box', 0, 0, d / 2 + 2, w, 1.0, 4, '#57534e');
            for (const x of [-4, 4]) b('box', x, 1.0, d / 2 + 2.5, 1.2, 1.2, 1.2, '#a0522d');
        })();
        return Math.max(w, d) / 2 + 3;
    },
    // Taller de la fábrica: nave baja de chapa con cubierta en diente de sierra con cristal y puerta grande
    lakeWorkshop(b, rng) {
        const [w, d] = b.fit(8, 12), wall = '#44403c';
        const { r, hollow } = body(b, rng, w, d, 1, wall, { mat: 'metal', furn: 'store', frame: '#9ca3af', glass: '#fde68a', inner: '#a8a29e', floor: '#57534e', doorColor: '#1f2937', winP: 0.5, bigDoor: 3.4, partition: false });
        if (!hollow) b('box', 0, 0, 0, w, WALL_H, d, wall);
        ring(r, w, d, WALL_H, 0.6, '#57534e', 0.2);
        for (let k = 0; k < 3; k++) {
            const z = -d / 2 + 2 + k * 4;
            r('box', 0, WALL_H + 0.3, z, w - 0.4, 0.25, 4.1, '#4b5563', { rx: -0.45 });
            r('box', 0, WALL_H + 0.3, z + 1.9, w - 0.6, 1.7, 0.12, '#e5e7eb', { mat: 'glass' });
        }
        r('box', w / 2 - 1.5, WALL_H + 0.6, -d / 2 + 1.5, 1.4, 1.0, 1.4, '#9ca3af', { mat: 'metal' });
        return Math.max(w, d) / 2 + 2;
    },
    // Nave de chapa del almacén: paredes de chapa oscura, alta (dos plantas sin forjado), tejado a dos aguas
    // de chapa clara con tres ventanas en cada faldón y puerta grande en el piñón; o.broken: un trozo del
    // tejado hundido junto a la cumbrera
    metalBarn(b, rng, o = {}) {
        // (una sola planta, para que dentro quepan contenedores y estanterías; encima, una franja de chapa)
        const [w, d] = b.fit(o.w || 20, o.d || 12), h = WALL_H + 1.4, wall = o.wall || '#4b5563', roof = o.roof || '#c7ccd1';
        const { r, hollow } = body(b, rng, w, d, 1, wall, { mat: 'metal', furn: 'none', bigDoor: 4.2, winP: 0.15, frame: '#9ca3af', inner: '#6b7280', floor: '#78716c', doorColor: '#374151', partition: false, doorX: 0 });
        if (!hollow) b('box', 0, 0, 0, w, h, d, wall);
        ring(r, w, d, WALL_H, h - WALL_H, wall, 0.06);
        for (let x = -w / 2; x <= w / 2 + 0.01; x += 2) for (const sg of [-1, 1]) r('box', x, 0, sg * (d / 2 + 0.06), 0.14, h, 0.08, '#374151', { mat: 'metal' });
        ring(r, w, d, h - 0.3, 0.3, '#9ca3af', 0.12);
        const RH = 4.2, gap = o.broken ? [w / 2 - 7.5, w / 2 - 4.5] : null;
        if (gap) {   // (dos tramos de tejado con el hueco entre ellos)
            const l1 = gap[0] + w / 2, l2 = w / 2 - gap[1];
            gableRoof(r, -w / 2 + l1 / 2 - 0.2, h, 0, l1 + 0.4, RH, d + 1.0, roof, { ridge: 'x', mat: 'metal' });
            gableRoof(r, w / 2 - l2 / 2 + 0.2, h, 0, l2 + 0.4, RH, d + 1.0, roof, { ridge: 'x', mat: 'metal' });
            const gx = (gap[0] + gap[1]) / 2;   // faldones a medio caer a los lados del hueco
            for (const sg of [-1, 1]) r('box', gx, h + 1.3, sg * (d / 4 + 0.6), 3.1, 0.14, d / 2 - 1.6, roof, { mat: 'metal', rx: sg * 0.62, rz: 0.25 * sg });
            for (const sg of [-1, 1]) r('box', gx + sg * 1.6, h + 2.2, 0, 0.2, 1.0, 1.6, '#e5e7eb', { mat: 'metal', rz: sg * 0.5 });
        } else gableRoof(r, 0, h, 0, w + 0.4, RH, d + 1.0, roof, { ridge: 'x', mat: 'metal' });
        // Ventanas del tejado (tres por faldón) y caballete
        const sl = Math.atan2(RH, d / 2 + 0.5);
        for (const sg of [-1, 1]) for (const x of [-w / 4 - 1, 0, w / 4 + 1]) {
            if (gap && x > gap[0] - 1.2 && x < gap[1] + 1.2) continue;
            const zz = sg * (d / 4 + 0.25), yy = h + RH / 2 + 0.05;
            r('box', x, yy, zz, 1.9, 0.14, 1.7, '#9ca3af', { mat: 'metal', rx: -sg * sl });
            r('box', x, yy + 0.05, zz, 1.5, 0.12, 1.3, '#3f2a1d', { rx: -sg * sl });
        }
        r('box', 0, h + RH - 0.1, 0, w + 0.5, 0.25, 0.5, '#e5e7eb', { mat: 'metal' });
        return Math.max(w, d) / 2 + 2;
    },
    // Contenedor marítimo (se dibuja con modelo: Models3D 'shipContainer'); o.open: sin puertas
    shipContainer(b, rng, o = {}) {
        shipBox(b, 0, 0, 0, o.color || pick(rng, PAL.containers), o.open === true ? 'one' : o.open || null);
        return 3.4;
    },
    // Palé (o una pila de n palés, que se rompe entera)
    pallet(b, rng, o = {}) {
        const n = o.n || 1;
        asProp(n > 1 ? 'palletStack' : 'pallet', () => b('box', 0, 0, 0, 2.4, Math.max(0.4, 0.15 * n), 1.2, '#c8a36a'))();   // (2,4 × 1,2 m)
        return 1;
    },
    // Estantería metálica alta con cajas (modelo del kit de muebles)
    rackShelf(b, rng, o = {}) {
        asProp('rackShelf', () => b('box', 0, 0, 0, o.w || 3, 2.6, 0.9, '#64748b', { mat: 'metal' }))();
        return 2;
    },
    // Bloque bajo de hormigón del desierto: 1-2 plantas, ventanas corridas oscuras, impostas, pretil,
    // marquesina con letrero luminoso, franja de color y máquinas en la azotea (rompibles)
    desertBlock(b, rng, o = {}) {
        const lr = localRng(b, 17);
        const [w, d] = b.fit(Math.min(o.w || 12, 12), Math.min(o.d || 10, 10));
        const floors = o.floors || 2, h = floors * WALL_H;
        const wall = pick(lr, ['#d6d3cd', '#c9c3b6', '#e4ded2', '#b9b3a8', '#d8cbb4']), dark = '#3f3f46', trim = '#9c968b';
        const acc = pick(lr, ['#0ea5e9', '#f97316', '#e11d48', '#14b8a6', '#a3e635']);
        const { r, hollow, doorX = 0, roofUnder } = body(b, rng, w, d, floors, wall, { mat: 'stone', furn: lr() < 0.5 ? 'shop' : 'home', winP: 0.95, glass: '#2f3e4e', frame: dark, doorColor: dark });
        ring(r, w, d, 0, 0.5, '#8c8578', 0.08);
        for (let f = 1; f < floors; f++) ring(r, w, d, f * WALL_H - 0.25, 0.5, trim, 0.2);
        ring(r, w, d, h - 0.05, 0.85, wall, 0.1);   // pretil
        ring(r, w, d, h + 0.8, 0.12, trim, 0.18);
        r('box', 0, h, 0, w, 0.2, d, '#57534e');
        r('box', doorX, WALL_H - 0.75, d / 2 + 1.2, Math.min(w - 1, 5), 0.22, 2.4, dark);   // marquesina
        r('box', doorX, WALL_H - 0.5, d / 2 + 0.12, 3.6, 0.7, 0.1, acc, { mat: 'neon' });
        r('box', -w / 2 + 0.35, 0.5, d / 2 + 0.16, 0.55, h - 0.5, 0.14, acc);   // franja de color
        const y = h + 0.2;
        for (let i = 0; i < 2; i++) {
            const ax = -w / 4 + i * w / 2, az = -d / 4;
            PROP_ON = roofUnder ? roofUnder(ax - 0.75, az - 0.6, ax + 0.75, az + 0.6) : null;
            try {
                asProp('acUnit', () => {
                    r('box', ax, y, az, 1.5, 1.1, 1.2, '#c9ccd1', { mat: 'metal', piece: null });
                    r('cylc', ax, y + 1.12, az, 0.9, 0.04, 0.9, '#3f3f46', { mat: 'metal', piece: null });
                })();
            } finally { PROP_ON = null; }
        }
        return Math.max(w, d) / 2;
    },
    // Casa de entramado: zócalo de piedra, plantas altas de revoco con vigas, postes y tornapuntas
    // de madera, tejado empinado con nieve, buhardilla y chimenea; a veces tienda con toldo abajo
    timberHouse(b, rng, o = {}) {
        const lr = localRng(b, 13);
        const [w, d] = b.fit(Math.min(o.w || 12, 8 + rng() * 4), Math.min(o.d || 10, 8 + rng() * 2));
        const floors = o.floors || (rng() < 0.6 ? 2 : 3), h = floors * WALL_H;
        const plaster = pick(lr, ['#f1e6d0', '#e9dcc4', '#d8c7a8', '#c9d6b4', '#e8c8a0', '#d9a38a', '#b5c4d0', '#c0392b']);
        const timber = pick(lr, ['#5b3a22', '#6b4226', '#4a2f1d']), stone = pick(lr, ['#b8b0a2', '#a8a091', '#c4bcae']);
        const roofC = pick(lr, ['#8f2e2e', '#7f1d1d', '#9a3a2a', '#6b4f3a']);
        const shop = lr() < 0.35;
        const { r, hollow, attic } = body(b, rng, w, d, floors, plaster, { attic: { ridge: 'x', color: roofC, snow: '#f4f7fb', beam: timber }, wallF: [stone], mat: 'stone', furn: shop ? 'shop' : 'home', frame: timber, doorColor: timber,
            shutters: lr() < 0.5 ? pick(lr, ['#7f1d1d', '#14532d', '#1e3a8a']) : null, flowers: 0.2 });
        if (!hollow) b('box', 0, 0, 0, w, h, d, plaster);
        ring(r, w, d, 0, 0.6, '#7d776c', 0.08);
        ring(r, w, d, WALL_H - 0.2, 0.3, timber, 0.16);
        // Entramado de las plantas altas, por fachada (cuelga de las paredes)
        const T2 = 0.12;
        for (const [face, len] of [[0, w], [1, w], [2, d], [3, d]]) {
            const sg = face % 2 ? -1 : 1, off = (face < 2 ? d : w) / 2 + 0.2;   // (por fuera de la cara de la pared)
            const put = (a, y, la, hy) => face < 2 ? r('box', a, y, sg * off, la, hy, T2, timber) : r('box', sg * off, y, a, T2, hy, la, timber);
            const putR = (a, y, la, rz) => face < 2 ? r('box', a, y, sg * off, la, 0.14, T2, timber, { rz }) : r('box', sg * off, y, a, T2, 0.14, la, timber, { rx: rz });
            const n = Math.round(len / CELL);
            for (let f = 1; f < floors; f++) {
                const y0 = f * WALL_H;
                put(0, y0 + 0.05, len + 0.2, 0.22);              // durmiente
                put(0, y0 + WALL_H - 0.25, len + 0.2, 0.2);     // carrera
                for (let k = 0; k <= n; k++) {
                    const e = -len / 2 + k * CELL;
                    put(e, y0 + 0.27, 0.2, WALL_H - 0.52);        // poste en el borde de cada tramo
                    if (k < n) {
                        const c = e + CELL / 2;
                        for (const j of [-1.05, 1.05]) put(c + j, y0 + 0.27, 0.14, WALL_H - 0.52);   // jambas de la ventana
                        put(c, y0 + 0.75, 2.1, 0.14);                                                // antepecho
                        for (const sd of [-1, 1]) putR(c + sd * 1.52, y0 + 1.5, 1.6, sd * (face % 2 ? -0.9 : 0.9));   // tornapuntas
                    }
                }
            }
        }
        // Tejado empinado con nieve, buhardilla y chimenea
        if (!attic) gableRoof(r, 0, h, 0, w + 1.2, Math.min(5.5, d * 0.55), d + 1.2, roofC, { snow: '#f4f7fb' });
        if (w >= 10 && !attic) {
            r('box', w / 4, h + 0.4, d / 2 - 1.3, 1.8, 1.8, 1.6, plaster);
            r('gable', w / 4, h + 2.2, d / 2 - 1.3, 2.3, 1.1, 2.0, roofC, { mat: 'flat' });
            r('box', w / 4, h + 0.8, d / 2 - 0.48, 0.9, 1.0, 0.08, '#2b2f36', { mat: 'glass' });
        }
        chimney(r, -w / 4, h, -d / 4, 0.9, attic, 5.6, stone);
        if (shop) {   // toldo de rayas y letrero
            for (let i = 0; i < 6; i++) r('box', -w * 0.3 + (i + 0.5) * w * 0.6 / 6, 2.9, d / 2 + 0.9, w * 0.1, 0.1, 1.7, i % 2 ? '#f8fafc' : pick(lr, ['#15803d', '#b91c1c', '#1d4ed8']), { rx: -0.3 });
            r('box', 0, 3.4, d / 2 + 0.12, Math.min(w - 2, 4), 0.55, 0.08, '#fef3c7');
        }
        return Math.max(w, d) / 2;
    },
    // Torre del reloj de aldea: basa de sillería, caña de revoco con entramado, esferas, campanario
    // abierto y chapitel empinado con nieve
    alpineTower(b, rng) {
        const st = '#b8b0a2', pl = '#efe4cc', tb = '#5b3a22', iron = '#1f2328';
        b('box', 0, 0, 0, 6.4, 0.6, 6.4, '#8c8578');
        b('box', 0, 0.6, 0, 5.6, 6, 5.6, st, { mat: 'ashlar' });
        b('box', 0, 6.6, 0, 6.0, 0.35, 6.0, '#d6d3d1');
        b('box', 0, 6.95, 0, 5.2, 9, 5.2, pl);
        for (const a of [0, PI / 2, PI, 1.5 * PI]) {
            const s = Math.sin(a), c = Math.cos(a), o = 2.66;
            for (const t of [-2.5, 2.5]) b('box', s * o + c * t, 6.95, c * o - s * t, 0.25, 9, 0.14, tb, { ry: a });
            for (const y of [6.95, 11.2, 15.7]) b('box', s * o, y, c * o, 5.2, 0.22, 0.14, tb, { ry: a });
            for (const t of [-1, 1]) b('box', s * o + c * t * 1.3, 8.9, c * o - s * t * 1.3, 0.16, 2.6, 0.12, tb, { ry: a, rz: t * 0.7 });
            if (a === 0) b('box', 0, 0.6, o + 0.1, 1.5, 2.6, 0.12, '#3b2f2a');
            b('box', s * (o + 0.02), 8.6, c * (o + 0.02), 0.8, 1.4, 0.1, '#2b2f36', { ry: a, mat: 'glass' });
            // Esfera
            b('cylc', s * 2.72, 13.4, c * 2.72, 3.4, 0.16, 3.4, '#b45309', { ry: a, rx: PI / 2, mat: 'metal' });
            b('cylc', s * 2.78, 13.4, c * 2.78, 2.9, 0.1, 2.9, '#f6f1e3', { ry: a, rx: PI / 2, mat: 'lamp' });
            for (let k = 0; k < 12; k++) {
                const t = k / 12 * PI * 2, L = k % 3 ? 0.2 : 0.35, u = Math.sin(t) * 1.2, v = Math.cos(t) * 1.2;
                b('box', s * 2.85 + c * u, 13.4 + v - L / 2, c * 2.85 - s * u, 0.08, L, 0.03, iron, { ry: a, rz: -t });
            }
            b('box', s * 2.88, 13.4, c * 2.88, 0.1, 1.0, 0.03, iron, { ry: a, rz: 2.3 });
            b('box', s * 2.88, 13.4, c * 2.88, 0.08, 0.75, 0.03, iron, { ry: a, rz: -1.1 });
        }
        // Campanario abierto: pilares de madera, campana y chapitel
        b('box', 0, 15.95, 0, 5.8, 0.3, 5.8, tb);
        for (const [x, z] of [[-2.4, -2.4], [2.4, -2.4], [-2.4, 2.4], [2.4, 2.4]]) b('box', x, 16.25, z, 0.6, 3.2, 0.6, tb);
        for (const a of [0, PI / 2, PI, 1.5 * PI]) b('box', Math.sin(a) * 2.5, 16.25, Math.cos(a) * 2.5, 4.4, 0.8, 0.12, pl, { ry: a });
        b('cyl', 0, 17.0, 0, 1.4, 1.6, 1.4, '#a16207', { mat: 'metal' });
        b('pyr', 0, 19.45, 0, 7.2, 7.5, 7.2, '#8f2e2e', { mat: 'flat' });
        b('pyr', 0, 21.6, 0, 4.4, 5.4, 4.4, '#f4f7fb', { mat: 'flat' });
        b('cyl', 0, 26.9, 0, 0.1, 1.8, 0.1, '#facc15', { mat: 'metal' });
        b('sphere', 0, 27.0, 0, 0.3, 0.3, 0.3, '#facc15', { mat: 'metal' });
        return 4;
    },
    // Lonja de madera abierta: postes, tornapuntas, tejado a dos aguas con nieve
    marketHall(b, rng) {
        const tb = '#6b4226', W = 8, D = 12;
        b.g('rect', 0, 0, W + 2, D + 2, GC.paving, { tex: 8 });
        b('box', 0, 0, 0, W + 0.6, 0.3, D + 0.6, '#a8a091');
        for (const x of [-W / 2, W / 2]) for (let k = 0; k < 4; k++) {
            const z = -D / 2 + k * D / 3;
            b('box', x, 0.3, z, 0.4, 3.6, 0.4, tb);
            for (const sd of [-1, 1]) if ((k > 0 || sd > 0) && (k < 3 || sd < 0)) b('box', x, 3.3, z + sd * 0.7, 0.18, 1.2, 0.18, tb, { rx: sd * 0.8 });
        }
        for (const x of [-W / 2, W / 2]) b('box', x, 3.9, 0, 0.4, 0.4, D + 0.4, tb);
        gableRoof(b, 0, 4.3, 0, W + 2, 3.4, D + 1.6, '#8f2e2e', { snow: '#f4f7fb', ridge: 'z' });
        for (const z of [-3, 3]) b('box', 0, 0.3, z, 3.2, 0.9, 1.2, '#8b5a2b');
        for (const z of [-3, 3]) for (let k = 0; k < 3; k++) b('box', -1 + k, 1.2, z, 0.7, 0.3, 0.8, pick(rng, ['#ef4444', '#f97316', '#84cc16', '#facc15']));
        return 7;
    },
    // Puesto de comida de carretera: caseta hueca amarilla, toldo de rayas, mostrador, letrero en el
    // tejado, mesas con sombrilla (rompibles)
    foodStand(b, rng) {
        const lr = localRng(b, 19);
        const [w, d] = b.fit(12, 8);
        const wall = pick(lr, ['#facc15', '#fb923c', '#f9a8d4']), acc = pick(lr, ['#16a34a', '#dc2626', '#2563eb']);
        const { r, hollow, doorX = 0 } = body(b, rng, w, d, 1, wall, { mat: 'stone', furn: 'snack', winP: 0.95, frame: '#f8fafc', doorColor: acc });
        ring(r, w, d, 0, 0.6, '#57534e', 0.08);
        ring(r, w, d, WALL_H - 0.1, 0.9, acc, 0.15);
        r('box', 0, WALL_H, 0, w, 0.2, d, '#57534e');
        for (let i = 0; i < 8; i++) r('box', -w / 2 + (i + 0.5) * w / 8, 2.9, d / 2 + 0.95, w / 8, 0.1, 1.8, i % 2 ? '#f8fafc' : acc, { rx: -0.28 });
        r('box', 0, WALL_H + 0.8, d / 2 - 0.4, w * 0.6, 1.4, 0.25, '#f8fafc');
        r('box', 0, WALL_H + 0.95, d / 2 - 0.25, w * 0.56, 1.1, 0.05, acc, { mat: 'neon' });
        for (const x of [-w / 2 + 2, w / 2 - 2]) asProp('parasol', () => {
            const z = d / 2 + 2.6;
            b('cyl', x, 0, z, 1.6, 0.08, 1.6, '#f8fafc');
            b('cyl', x, 0, z, 0.12, 0.75, 0.12, '#9ca3af', { mat: 'metal' });
            b('cyl', x, 0.75, z, 1.6, 0.08, 1.6, '#f8fafc');
            b('cyl', x, 0.8, z, 0.08, 1.8, 0.08, '#e5e7eb');
            b('cone', x, 2.4, z, 3.0, 0.7, 3.0, '#dc2626');
            for (const a of [0, PI / 2, PI, 1.5 * PI]) b('box', x + Math.sin(a) * 1.3, 0, z + Math.cos(a) * 1.3, 0.5, 0.45, 0.5, '#f8fafc');
        })();
        return Math.max(w, d) / 2 + 2;
    },
    villa(b, rng, o = {}) {
        const W = Math.min(o.w || 26, 26), D = Math.min(o.d || 24, 24), lr = localRng(b, 3);
        const d0 = Math.min(D * 0.45, 10), bz = -D / 2 + d0 / 2 + 1.5, wall = pick(rng, ['#fafaf9', '#f5f5f4', '#fef3c7']);
        const [w, d] = b.fit(Math.min(W - 6, 15), d0, 0, bz);
        const uw = gridLen(w * 0.6), ud = Math.max(CELL, d - CELL), ux = w / 2 - uw / 2, uz = -d / 2 + ud / 2;   // (planta alta, local del edificio)
        const alu = '#3f3f46', slab = '#ece9e2', wood = pick(lr, ['#8b5a2b', '#7a4b2a', '#a16207']);
        // Suelo: parcela de grava, césped delante, losas hasta la puerta y entrada de coches de adoquín
        b.g('rect', 0, 0, W, D, GC.gravel, { tex: 6 });
        b.g('rect', -W / 4, D / 2 - 3, W / 2 - 1, 4.4, '#7cb84f');
        b.g('rect', W / 2 - 2.2, D / 4, 3.6, D / 2, GC.paving, { tex: 8 });
        const bb = sub(b, 0, bz);
        const { r: v, hollow, doorX = 0, roofUnder } = body(bb, rng, w, d, 1, wall, { mat: 'stone', furn: 'home', frame: alu, winP: 0.9, glass: '#9fd4ea', doorColor: wood });
        if (!hollow) b('box', 0, 0.2, bz + d / 2 + 0.05, w * 0.7, 3.2, 0.1, PAL.glass, { mat: 'glass' });
        b.g('rect', doorX * 0 + (doorX || 0), (bz + d / 2 + D / 2) / 2, 1.6, D / 2 - bz - d / 2, GC.tiles, { tex: 8 });
        // Losa volada con canto fino, zócalo oscuro y paños de lamas de madera junto a la puerta
        v('box', 0, WALL_H, 0, w + 2.4, 0.3, d + 1.6, slab);
        v('box', 0, WALL_H + 0.3, 0, w + 2.5, 0.08, d + 1.7, '#d6d3d1');
        ring(v, w, d, 0, 0.35, '#57534e', 0.06);
        const sx = doorX > 0 ? -1 : 1;   // (las lamas, del lado contrario a la puerta)
        v('box', sx * (w / 2 - 1.3), 0, d / 2 + 0.12, 2.2, 3.4, 0.12, wood);
        for (let k = 0; k < 8; k++) v('box', sx * (w / 2 - 2.3) + k * 0.28 * sx, 0, d / 2 + 0.2, 0.1, 3.4, 0.06, shade(wood, 0.75));
        v('box', -w / 2 - 0.15, 0, 0, 0.3, 3.4, d * 0.6, '#a8a29e');   // muro de piedra en el costado
        for (let k = 0; k < 5; k++) v('box', -w / 2 - 0.31, 0.3 + k * 0.62, 0, 0.02, 0.05, d * 0.6, '#8c8578');
        // Barandilla de vidrio en el borde de la terraza (cuelga de la losa: si cae, cae con ella)
        for (const [x0, x1] of [[-w / 2 - 1.1, ux - uw / 2 - 0.2]]) if (x1 - x0 > 1) {
            v('box', (x0 + x1) / 2, WALL_H + 0.38, d / 2 + 0.7, x1 - x0, 1.0, 0.05, '#bfe3f2', { mat: 'glass' });
            v('box', (x0 + x1) / 2, WALL_H + 1.38, d / 2 + 0.7, x1 - x0, 0.06, 0.08, alu, { mat: 'metal' });
        }
        v('box', w / 2 + 0.1, WALL_H + 0.38, d / 2 + 0.7 - (d + 1.4 - ud) / 2, 0.05, 1.0, d + 1.4 - ud, '#bfe3f2', { mat: 'glass' });
        // Planta alta: volumen sobre la azotea (un objeto: se rompe a golpes o si cae la azotea de debajo)
        PROP_ON = roofUnder ? roofUnder(ux - uw / 2, uz - ud / 2, ux + uw / 2, uz + ud / 2) : null;
        try {
            asProp('villaTop', () => {
                bb('box', ux, WALL_H + 0.3, uz, uw, WALL_H - 0.3, ud, wall);
                bb('box', ux, WALL_H + 0.6, uz + ud / 2 + 0.05, uw * 0.84, 3.0, 0.1, PAL.glass, { mat: 'glass' });
                for (let k = 0; k <= 3; k++) bb('box', ux - uw * 0.42 + k * uw * 0.28, WALL_H + 0.6, uz + ud / 2 + 0.1, 0.08, 3.0, 0.06, alu, { mat: 'metal' });
                bb('box', ux, 2 * WALL_H, uz, uw + 1.6, 0.3, ud + 1.4, slab);
                bb('box', ux, 2 * WALL_H + 0.3, uz, uw + 1.7, 0.08, ud + 1.5, '#d6d3d1');
                bb('box', ux + uw / 2 - 1.2, 2 * WALL_H + 0.38, uz - ud / 2 + 1.2, 1.2, 0.8, 1.0, '#c9ccd1', { mat: 'metal' });   // aire
                for (let k = 0; k < 3; k++) bb('box', ux - uw / 2 + 1.4 + k * 1.2, 2 * WALL_H + 0.38, uz, 1.0, 0.08, 2.0, '#1e3a8a', { mat: 'glass', rx: -0.25 });   // placas solares
            })();
        } finally { PROP_ON = null; }
        // Piscina desbordante con borde de piedra, escalones, tumbonas, sombrilla y pérgola
        const pz = bz + d / 2 + 5, pw = w * 0.8;
        b.g('rect', 0, pz, pw + 3, 7, GC.poolDeck);
        for (const [x, z, ww, dd] of [[0, pz - 2.25, pw + 0.6, 0.3], [0, pz + 2.25, pw + 0.6, 0.3], [-pw / 2 - 0.15, pz, 0.3, 4.2], [pw / 2 + 0.15, pz, 0.3, 4.2]]) b('box', x, 0, z, ww, 0.32, dd, '#e7e2d6');
        b('box', 0, 0.02, pz, pw, 0.24, 4.2, '#38bdf8', { mat: 'water' });
        b('box', -pw / 2 + 0.9, 0.02, pz, 1.2, 0.25, 4.2, '#7dd3fc', { mat: 'water' });   // (escalones: agua más clara)
        for (const x of [-3, -1, 1]) asProp('lounger', () => {
            const lx = x * 1.6 + w * 0.3, lz = pz + 3;
            b('box', lx, 0.25, lz, 0.75, 0.12, 1.9, '#f8fafc');
            b('box', lx, 0.37, lz - 0.85, 0.75, 0.5, 0.14, '#f8fafc');
            for (const [a, c] of [[-0.3, -0.8], [0.3, -0.8], [-0.3, 0.8], [0.3, 0.8]]) b('box', lx + a, 0, lz + c, 0.06, 0.25, 0.06, '#9ca3af', { mat: 'metal' });
        })();
        const umb = pick(rng, ['#f97316', '#0ea5e9', '#f43f5e']);
        asProp('parasol', () => {
            b('cyl', w * 0.4 + 2, 0, pz + 3.1, 0.08, 2.2, 0.08, '#e5e7eb');
            b('cone', w * 0.4 + 2, 2.0, pz + 3.1, 2.6, 0.6, 2.6, umb);
            b('cyl', w * 0.4 + 2, 0, pz + 3.1, 0.5, 0.1, 0.5, '#57534e');
        })();
        const gx = -pw / 2 - 2.2;
        if (gx - 1.6 > -W / 2 + 0.6) asProp('pergola', () => {   // pérgola de madera con sofá a un lado de la piscina
            for (const [x, z] of [[-1.4, -1.6], [1.4, -1.6], [-1.4, 1.6], [1.4, 1.6]]) b('box', gx + x * 0.6, 0, pz + z, 0.18, 2.6, 0.18, wood);
            for (let k = 0; k < 7; k++) b('box', gx, 2.6, pz - 1.7 + k * 0.57, 2.2, 0.12, 0.12, wood);
            for (const x of [-0.84, 0.84]) b('box', gx + x, 2.48, pz, 0.12, 0.14, 3.6, wood);
            b('box', gx, 0, pz, 1.2, 0.45, 2.4, '#e7e5e4');
            b('box', gx - 0.5, 0.45, pz, 0.25, 0.5, 2.4, '#e7e5e4');
        })();
        // Palmeras, macetones, coche en la entrada, farolillos y muro con puerta (y hueco para el coche)
        for (const [x, z] of [[-W / 2 + 2.5, D / 2 - 2.5], [W / 2 - 2.5, -D / 2 + 3]]) A.palm(sub(b, x, z), rng);
        for (const x of [(doorX || 0) - 1.6, (doorX || 0) + 1.6]) asProp('planter', () => {
            b('box', x, 0, bz + d / 2 + 1.2, 0.8, 0.8, 0.8, '#57534e');
            b('ico', x, 0.8, bz + d / 2 + 1.2, 0.9, 0.9, 0.9, '#3f8a35', { mat: 'flat' });
        })();
        if (rng() < 0.7) A.car(sub(b, W / 2 - 2.2, D / 2 - 4), rng, { color: pick(rng, ['#111827', '#f8fafc', '#b91c1c', '#9ca3af']) });
        const fz = D / 2 - 0.3, fx1 = W / 2 - 4.2;
        fence(b, -W / 2 + 0.3, fz, fx1, fz, '#e7d3ae', { h: 1.2, post: 0.4, solid: true, gap: ((doorX || 0) - (-W / 2 + 0.3)) / (fx1 + W / 2 - 0.3), gapW: 2.4, rails: [] });
        for (const x of [-W / 2 + 0.3, fx1]) A.gardenLight(sub(b, x, fz + 0.5), lr);
        return Math.max(W, D) / 2;
    },
    // Casa de adobe con vigas asomando y escalera a la azotea
    adobe(b, rng, o = {}) {
        const [w, d] = b.fit(Math.min(o.w || 12, 8 + rng() * 4), Math.min(o.d || 11, 8 + rng() * 3)), floors = o.floors || (rng() < 0.3 ? 2 : 1), h = floors * WALL_H;
        const col = pick(rng, PAL.adobe);
        const { r, hollow } = body(b, rng, w, d, floors, col, { mat: 'stone', furn: 'home', frame: '#9a5b2e', inner: '#f2dfc2', doorColor: '#7c2d12', winP: 0.6 });
        const g0 = b; b = r;
        b('box', 0, h, 0, w + 0.3, 0.7, d + 0.3, '#b9773f');
        for (let i = 0; i < Math.floor(w / 1.6); i++) b('box', -w / 2 + 0.8 + i * 1.6, h - 0.5, d / 2 + 0.4, 0.25, 0.25, 0.8, '#6b4226');
        if (!hollow) {
            b('box', 0, 0, d / 2 + 0.05, 1.4, 2.4, 0.15, '#7c2d12');
            for (let f = 0; f < floors; f++) for (const x of [-w / 3.5, w / 3.5]) b('box', x, f * WALL_H + 1.4, d / 2 + 0.05, 1.1, 1.1, 0.12, '#1f2937', { mat: 'glass' });
        }
        if (rng() < 0.5) b('box', -w / 4, h + 0.7, -d / 4, w / 3, 2.4, d / 3, col);
        g0('box', w / 2 + 0.75, 0, 0, 1.2, h * 0.6, d * 0.5, col); // escalera lateral maciza
        if (rng() < 0.5) b('box', 0, 2.5, d / 2 + 1.0, w * 0.6, 0.15, 2, '#c2410c'); // pérgola
        return Math.max(w, d) / 2 + 1;
    },
    // Casa victoriana tenebrosa con torreón, tablones y ventanas que brillan
    spookyHouse(b, rng, o = {}) {
        const [w, d] = b.fit(Math.min(o.w || 12, 8.5 + rng() * 2.5), Math.min(o.d || 12, 8.5 + rng() * 2)), floors = 2 + (rng() < 0.4 ? 1 : 0), fh = WALL_H, h = floors * fh;
        const wall = pick(rng, PAL.spooky), roof = '#1c1917';
        const { r, hollow, attic } = body(b, rng, w, d, floors, wall, { mat: 'wood', furn: 'home', frame: '#57534e', glass: '#3f3f46', inner: '#a8a29e', floor: '#57534e', doorColor: '#1c1917', attic: { ridge: 'x', color: roof, beam: '#3f3a36' } });
        const g0 = b; b = r;
        if (hollow) ring(b, w, d, 0, 0.8, '#3f3f46', 0.08);
        else b('box', 0, 0, 0, w + 0.3, 0.8, d + 0.3, '#3f3f46');
        if (!attic) {
            gableRoof(b, 0, h, 0, w + 1, 4.8, d + 1, roof);
            // Hastial delantero: un tejadillo con la cumbrera hacia la fachada que entra en el tejado
            gableRoof(b, w / 4, h - 1.2, d / 4 + 0.4, 3.8, 3.4, d / 2 + 0.8, roof, { ridge: 'z' });
            b('gable', w / 4, h - 1.2, d / 2 + 0.75, 3.4, 3.1, 0.1, wall, { mat: 'flat' });
        }
        if (!hollow) {
            windowGrid(b, w, d, floors, fh, 0, { spacing: 3.2, ww: 1.1, wh: 1.7, frame: '#57534e', glass: '#1f2937', skipDoor: true });
            for (let k = 0; k < 3; k++) b('box', -w / 4 + k * w / 4, fh + 1.3 + (k % 2) * fh, d / 2 + 0.12, 1.1, 1.5, 0.05, '#fde047', { mat: 'lamp' });
            for (const x of [-w / 4, w / 4]) b('box', x, 1.3, d / 2 + 0.16, 1.6, 0.18, 0.05, '#6b4226', { rz: 0.5 });
        }
        // Torreón
        const tx = -w / 2, tz = d / 2;
        b('cyl', tx, 0, tz, 3.4, h + 2.4, 3.4, wall);
        b('cone', tx, h + 2.4, tz, 4.2, 5, 4.2, roof);
        b('box', tx, h + 0.6, tz + 1.65, 0.8, 1.2, 0.1, '#fde047', { mat: 'lamp' });
        // Porche hundido
        b('box', 0.8, 0, d / 2 + 1.3, 4.6, 0.4, 2.4, '#44403c');
        b('box', 0.8, 2.7, d / 2 + 1.3, 5, 0.2, 2.6, roof, { rz: 0.06 });
        for (const x of [-1.3, 2.9]) b('box', x, 0, d / 2 + 2.4, 0.22, 2.7, 0.22, '#57534e');
        if (!hollow) b('box', 0.8, 0, d / 2 + 0.06, 1.3, 2.4, 0.15, '#1c1917');
        chimney(b, w / 3, h, -d / 5, 0.9, attic, 5, '#3f3f46');
        b = g0;
        // Valla de hierro rota y árbol muerto
        if (o.fence !== false) {
            const fz = (o.ld || d + 8) / 2 - 0.8, fw = (o.lw || w + 8) / 2 - 0.5;
            fence(b, -fw, fz, -1.5, fz, '#111827', { h: 1.5, step: 0.5, post: 0.06, rails: [1.4], mat: 'metal' });
            fence(b, 2.5, fz, fw * 0.7, fz, '#111827', { h: 1.5, step: 0.5, post: 0.06, rails: [1.4], mat: 'metal' });
        }
        if (rng() < 0.8) A.deadTree(sub(b, w / 2 + 3, d / 2 + 1), rng);
        if (rng() < 0.5) for (let k = 0; k < 3; k++) b('sphere', -w / 2 + 1 + k * 0.9, 0.3, d / 2 + 2.6, 0.7, 0.6, 0.7, '#ea580c');
        return Math.max(w, d) / 2 + 2;
    },
    deadTree(b, rng) {
        const c = pick(rng, ['#3f3a36', '#4a4038', '#2e2a27']);
        b('cyl', 0, 0, 0, 0.6, 5.5, 0.6, c, { rz: 0.06 });
        for (let k = 0; k < 4; k++) {
            const a = k * PI / 2 + rng(), l = 2 + rng() * 1.5;
            b('cone', Math.sin(a) * 0.12, 3.0 + k * 0.6, Math.cos(a) * 0.12, 0.34, l * 1.15, 0.34, c, { ry: a, rx: 0.9 });
        }
        return 1.5;
    },
    cabin(b, rng, o = {}) {
        const [w, d] = b.fit(Math.min(o.w || 10, 7 + rng() * 2), Math.min(o.d || 10, 6 + rng() * 2)), h = WALL_H;
        const wood = pick(rng, PAL.wood);
        const cr = localRng(b, 67), roofC = o.roof || pick(cr, ['#f1f5f9', '#3f3f46', '#57534e', '#14532d']);
        const { r: rr, hollow, attic } = body(b, rng, w, d, 1, wood, { mat: 'wood', furn: 'home', frame: '#6b4226', inner: '#c8a27a', floor: '#7a4b2a', doorColor: '#3f2a1d', attic: { ridge: w >= d ? 'x' : 'z', color: roofC } });
        b = rr;
        if (hollow) for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b('box', sx * (w / 2 + 0.05), 0, sz * (d / 2 + 0.05), 0.5, h, 0.5, '#6b4226', { nr: true }); // troncos en las esquinas
        else {
            for (let r = 0; r < 5; r++) b('box', 0, 0.3 + r * 0.62, 0, w + 0.5, 0.3, d + 0.5, '#6b4226');
            b('box', 0, 0, 0, w - 0.1, h, d - 0.1, wood);
        }
        if (!o.roof) rng();   // (el color sale ahora de cr: el reparto del pueblo, igual)
        if (!attic) gableRoof(b, 0, h, 0, w + 1.2, 2.8, d + 1.2, roofC);
        if (!hollow) {
            b('box', 0, 0, d / 2 + 0.05, 1.2, 2.2, 0.15, '#3f2a1d');
            b('box', -w / 3.2, 1.3, d / 2 + 0.05, 1.3, 1.1, 0.12, '#fcd34d', { mat: 'glass' });
        }
        chimney(b, w / 3, h, -d / 5, 0.9, attic, 2.8, '#57534e');
        b('box', 0, 0, d / 2 + 1.1, w, 0.25, 2, '#7a4b2a'); // porche
        b('box', 0, 2.6, d / 2 + 1.1, w + 0.4, 0.15, 2.2, '#6b4226', { rx: -0.12 });
        for (const x of [-w / 2 + 0.3, w / 2 - 0.3]) b('box', x, 0, d / 2 + 2, 0.22, 2.6, 0.22, '#6b4226');
        return Math.max(w, d) / 2 + 1.5;
    },
    // Casa de campo con porche corrido
    farmhouse(b, rng, o = {}) {
        const [w, d] = b.fit(12, 8), h = 2 * WALL_H, wall = o.wall || '#fef3c7';
        const { r, hollow, attic } = body(b, rng, w, d, 2, wall, { mat: 'wood', furn: 'home', doorColor: '#5b3a1e', attic: { ridge: 'x', color: '#7f1d1d' } });
        b = r;
        if (!attic) gableRoof(b, 0, h, 0, w + 1, 3.4, d + 1, '#7f1d1d');
        b('box', 0, 0, d / 2 + 1.4, w + 1, 0.4, 2.8, '#a8a29e');
        b('box', 0, 3.3, d / 2 + 1.4, w + 1.4, 0.2, 3, '#7f1d1d', { rx: -0.1 });
        for (let i = 0; i < 5; i++) b('box', -w / 2 + i * w / 4, 0, d / 2 + 2.7, 0.22, 3.3, 0.22, '#f8f5ee');
        if (!hollow) {
            windowGrid(b, w, d, 2, WALL_H, 0, { spacing: 3, ww: 1.2, wh: 1.4, frame: '#f8f5ee', skipDoor: true, shutters: '#14532d' });
            b('box', 0, 0, d / 2 + 0.05, 1.3, 2.3, 0.15, '#5b3a1e');
        }
        chimney(b, -w / 3, h, -d / 5, 1, attic, 3.2, '#8a4b38');
        return 8;
    },

    // ===== Campo e industria =====
    barn(b, rng) {
        const [w, d] = b.fit(12, 16), h = 2 * WALL_H;
        const { r, hollow, attic } = body(b, rng, w, d, 2, '#b91c1c', { mat: 'wood', furn: 'barn', bigDoor: 3.4, winP: 0.35, frame: '#f5f5f4', inner: '#a16207', floor: '#a16207', doorColor: '#7f1d1d', partition: false, attic: { ridge: 'z', color: '#3f3f46', trim: '#f5f5f4' } });   // (piñón en la fachada del portón)
        b = r;
        if (attic) ring(b, w, d, h - 0.15, 0.3, '#f5f5f4', 0.1);
        else b('box', 0, h, 0, w + 0.4, 0.3, d + 0.4, '#f5f5f4');
        if (!attic) gableRoof(b, 0, h, 0, w + 1.2, 4.6, d + 1, '#3f3f46', { ridge: 'z' });
        if (!attic) b('gable', 0, h, d / 2 + 0.15, w + 1.2, 4.6, 0.3, '#b91c1c', { mat: 'flat' });
        if (!hollow) {
            b('box', 0, 0, d / 2 + 0.05, 5.5, 4.6, 0.2, '#f5f5f4');
            b('box', 0, 0.15, d / 2 + 0.1, 5, 4.3, 0.2, '#7f1d1d');
            for (const rz of [0.72, -0.72]) b('box', 0, 2.2, d / 2 + 0.22, 0.25, 6.4, 0.06, '#f5f5f4', { rz });
        }
        b('box', 0, h + 0.6, d / 2 + 0.2, 2.2, 2, 0.15, '#f5f5f4');
        b('box', 0, h + 0.8, d / 2 + 0.25, 1.8, 1.6, 0.15, '#3f2a1d');
        b('box', 0, h + 3.3, d / 2 + 1.1, 0.25, 0.25, 2, '#57534e');
        for (let k = 0; k < 4; k++) b('cylc', -3 + k * 2, 0.75, d / 2 + 4 + (k % 2), 1.5, 1.8, 1.5, '#eab308', { rz: PI / 2 });
        return 12;
    },
    silo(b, rng, o = {}) {
        const r = o.r || 5.5, h = o.h || 14;
        b('cyl', 0, 0, 0, r, h, r, pick(rng, ['#d6d3d1', '#cbd5e1', '#e7e5e4']), { mat: 'metal' });
        for (let k = 1; k < 4; k++) b('cyl', 0, k * h / 4, 0, r + 0.1, 0.2, r + 0.1, '#94a3b8', { mat: 'metal' });
        b('dome', 0, h, 0, r, r * 0.6, r, '#94a3b8', { mat: 'metal' });
        b('box', r / 2 + 0.1, 0, 0, 0.1, h, 0.6, '#475569', { mat: 'metal' });
        return r / 2 + 1;
    },
    greenhouse(b, rng, o = {}) {
        const [w, d] = b.fit(Math.min(o.w || 8, 8), Math.min(o.d || 18, 18));
        const { r, hollow } = body(b, rng, w, d, 1, '#e0f2fe', { mat: 'metal', furn: 'greenhouse', winP: 1, glass: '#dbeafe', frame: '#f8fafc', inner: '#f0f9ff', floor: '#65a30d', partition: false, doorColor: '#f8fafc' });
        if (!hollow) b('box', 0, 0, 0, w, WALL_H, d, '#dbeafe', { mat: 'glass' });
        r('gable', 0, WALL_H, 0, w, 1.8, d, '#dbeafe', { mat: 'glass' });
        for (let z = -d / 2; z <= d / 2 + 0.01; z += CELL) r('box', 0, WALL_H - 0.1, z, w + 0.1, 0.1, 0.1, '#f8fafc', { mat: 'metal' });
        if (hollow) ring(b, w, d, 0, 0.4, '#e5e7eb', 0.08);
        else {
            b('box', 0, 0, 0, w + 0.15, 0.4, d + 0.15, '#e5e7eb');
            for (let i = -1; i <= 1; i++) b('box', i * w / 3.4, 0.4, 0, 1.2, 0.5, d - 2, pick(rng, ['#16a34a', '#dc2626', '#65a30d']));
        }
        return Math.max(w, d) / 2;
    },
    tractor(b, rng) {
        const c = pick(rng, ['#16a34a', '#dc2626', '#2563eb']);
        b('box', 0, 0.8, 0.6, 1.8, 1.2, 3.2, c);
        b('box', 0, 2.0, -0.6, 1.6, 1.6, 1.6, '#1e293b', { mat: 'glass' });
        b('box', 0, 3.6, -0.6, 1.8, 0.15, 1.8, c);
        for (const x of [-1.1, 1.1]) { b('cylc', x, 0.9, -1, 0.5, 1.8, 1.8, '#111827', { rz: PI / 2 }); b('cylc', x, 0.55, 1.6, 0.4, 1.1, 1.1, '#111827', { rz: PI / 2 }); }
        b('cyl', 0.5, 2, 1.6, 0.15, 1.4, 0.15, '#3f3f46');
        return 2.5;
    },
    hayBales(b, rng, o = {}) {
        for (let k = 0; k < (o.n || 4); k++) b('cylc', (k % 3) * 1.9 - 1.9, 0.8, Math.floor(k / 3) * 2.2, 1.6, 1.4, 1.6, '#eab308', { rz: PI / 2 });
        return 3;
    },
    waterTower(b, rng) {
        for (const [x, z] of [[-1.8, -1.8], [1.8, -1.8], [-1.8, 1.8], [1.8, 1.8]]) b('box', x, 0, z, 0.35, 10, 0.35, '#57534e', { mat: 'metal' });
        b('cyl', 0, 10, 0, 6, 4.5, 6, '#a0522d');
        b('cone', 0, 14.5, 0, 6.6, 2, 6.6, '#57534e');
        b('box', 0, 9.8, 0, 6.5, 0.2, 6.5, '#57534e', { mat: 'metal' });
        return 4;
    },
    // Molino de bombeo (torre de celosía + aspas)
    windmill(b, rng) {
        for (const [x, z] of [[-1.4, -1.4], [1.4, -1.4], [-1.4, 1.4], [1.4, 1.4]]) b('box', x * 0.6, 0, z * 0.6, 0.2, 11, 0.2, '#9ca3af', { mat: 'metal', rx: -z * 0.05, rz: x * 0.05 });
        b('box', 0, 11, 0, 0.6, 0.6, 1.4, '#9ca3af', { mat: 'metal' });
        for (let k = 0; k < 12; k++) b('box', 0, 11.3, 0.75, 0.35, 2.6, 0.05, '#e5e7eb', { mat: 'metal', rz: k * PI / 6, ry: 0 });
        b('box', 0, 11.1, -1.6, 0.05, 1.4, 2, '#dc2626');
        return 2;
    },
    // Campo de cultivo pintado en surcos
    fieldRows(b, rng, o = {}) {
        const w = o.w || 30, d = o.d || 30, col = o.color || pick(rng, ['#a3b833', '#c9a227', '#6d9a2e', '#b7892f', '#8fae3a']);
        b.g('rect', 0, 0, w, d, GC.dirt);
        for (let x = -w / 2 + 1; x < w / 2 - 0.5; x += 1.6) b.g('rect', x, 0, 0.9, d - 1, col);
        if (o.crops) for (let x = -w / 2 + 2; x < w / 2 - 1; x += 3.2) for (let z = -d / 2 + 2; z < d / 2 - 1; z += 3) b('ico', x, 0.3, z, 0.9, 0.9, 0.9, col);
        return Math.max(w, d) / 2;
    },
    warehouse(b, rng, o = {}) {
        const [w, d] = b.fit(Math.min(o.w || 24, 24), Math.min(o.d || 16, 16)), h = 2 * WALL_H, wall = o.wall || pick(rng, ['#94a3b8', '#a8a29e', '#cbd5e1', '#d6d3d1']);
        const { r, hollow } = body(b, rng, w, d, 2, wall, { mat: 'metal', furn: 'store', bigDoor: 3.6, winP: 0.3, frame: '#64748b', inner: '#9ca3af', floor: '#6b7280', doorColor: '#475569', partition: false });
        const g0 = b; b = r;
        const n = Math.max(2, Math.floor(w / 6));
        for (let i = 0; i < n; i++) gableRoof(b, -w / 2 + (i + 0.5) * w / n, h, 0, w / n + 0.2, 2.2, d + 0.8, o.roof || '#64748b', { ridge: 'z', mat: 'metal' });
        if (!hollow) for (let i = 0; i < n; i++) b('box', -w / 2 + (i + 0.5) * w / n, 0, d / 2 + 0.06, w / n - 2.4, 4.6, 0.1, '#cbd5e1', { mat: 'metal' });
        b('box', 0, h - 1.8, d / 2 + 0.2, w * 0.4, 1.1, 0.1, o.sign || '#1e3a8a');
        b = g0;
        b('box', 0, 0, d / 2 + 1, w, 0.15, 2, '#9ca3af');
        return Math.max(w, d) / 2 + 1;
    },

    // ===== Vehículos y objetos =====
    car(b, rng, o = {}) {
        const color = o.color || pick(rng, PAL.cars);
        b('box', 0, 0.35, 0, 2, 0.9, 4.4, color);
        b('box', 0, 1.25, -0.3, 1.8, 0.8, 2.3, '#1e293b', { mat: 'glass' });
        b('box', 0, 0, 0, 1.9, 0.45, 3.6, '#111827');
        b('box', 0, 0.75, 2.21, 1.4, 0.2, 0.04, '#fef9c3', { mat: 'lamp' });
        return 2.5;
    },
    truck(b, rng, o = {}) {
        b('caja', 0, 0.6, 3.6, 2.4, 2.4, 2.6, o.cab || pick(rng, ['#dc2626', '#f8fafc', '#2563eb', '#16a34a']));
        b('box', 0, 2.0, 4.85, 2.2, 0.9, 0.1, '#1e293b', { mat: 'glass' });
        b('box', 0, 0.9, -1.6, 2.5, o.load === 'logs' ? 0.4 : 2.9, 7.5, o.box || '#e5e7eb');
        if (o.load === 'logs') for (let k = 0; k < 5; k++) b('cylc', (k % 3 - 1) * 0.8, 1.7 + Math.floor(k / 3) * 0.7, -1.6, 0.75, 7.4, 0.75, '#8b5a2b', { rx: PI / 2 });
        b('box', 0, 0.35, 0, 2.0, 0.4, 10, '#1f242c');
        for (const z of [3.7, -2.6, -4.0]) for (const x of [-1.0, 1.0]) { b('cylc', x, 0.5, z, 1.0, 0.42, 1.0, '#1a1d23', { rz: PI / 2 }); b('cylc', x * 1.2, 0.5, z, 0.5, 0.06, 0.5, '#c3cad3', { rz: PI / 2, mat: 'metal' }); }
        b('box', 0, 0.55, 4.95, 2.4, 0.35, 0.25, '#c3cad3', { mat: 'metal' });
        b('box', 0, 1.1, 4.92, 1.5, 0.6, 0.06, '#23272e');
        for (const x of [-0.95, 0.95]) b('box', x, 1.2, 4.9, 0.35, 0.28, 0.08, '#fff3cf', { mat: 'lamp' });
        for (const x of [-1.21, 1.21]) b('box', x, 1.95, 3.9, 0.04, 0.8, 1.1, '#1e293b', { mat: 'glass' });
        return 5.5;
    },
    // Avioneta de hélice
    plane(b, rng, o = {}) {
        const c = o.color || pick(rng, ['#f8fafc', '#dc2626', '#facc15', '#2563eb']);
        b('box', 0, 1.0, 0, 1.4, 1.4, 8, c);
        b('box', 0, 1.6, 1.2, 1.3, 0.8, 2, '#1e293b', { mat: 'glass' });
        b('box', 0, 2.2, 0.8, 11, 0.15, 1.8, c);
        b('box', 0, 1.3, -3.6, 3.6, 0.12, 1.1, c);
        b('box', 0, 1.6, -3.7, 0.12, 1.6, 1.1, '#dc2626');
        b('cyl', 0, 1.7, 4.0, 0.3, 0.3, 0.3, '#3f3f46', { rx: PI / 2 });
        b('box', 0, 1.7, 4.25, 2.6, 0.2, 0.06, '#27272a');
        for (const x of [-1.3, 1.3]) { b('box', x, 0, 1, 0.12, 1, 0.12, '#3f3f46'); b('cylc', x, 0.35, 1, 0.25, 0.7, 0.7, '#111827', { rz: PI / 2 }); }
        return 6;
    },
    boat(b, rng, o = {}) {
        const c = o.color || pick(rng, ['#f8fafc', '#dc2626', '#2563eb', '#0d9488']);
        b('box', 0, -0.4, 0, 2.2, 1.0, 6, c);
        b('box', 0, -0.4, 3.2, 1.5, 1.0, 1.5, c, { ry: PI / 4 });
        b('box', 0, 0.6, -0.8, 1.6, 1.0, 1.8, '#f8fafc');
        b('box', 0, 0.9, 0.12, 1.4, 0.6, 0.05, '#1e293b', { mat: 'glass' });
        return 3.5;
    },
    // Embarcadero de tablones (plano, transitable) con postes
    pier(b, rng, o = {}) {
        const len = o.len || 14, w = o.wd || 2.6;
        b('box', 0, 0.15, len / 2, w, 0.3, len, '#8b5a2b');
        for (let z = 1; z < len; z += 3) for (const x of [-w / 2, w / 2]) b('cyl', x, -1.5, z, 0.3, 2.4, 0.3, '#6b4226');
        return 2;
    },
    tree(b, rng, o = {}) {
        const s = o.size || 0.9 + rng() * 0.4, col = o.color || pick(rng, PAL.leaves);
        if (vegTree(b, 'round', s, rng() * PI * 2, o.kind)) return 3;
        b('cyl', 0, 0, 0, 0.6 * s, 3 * s, 0.6 * s, '#6b4423');
        b('ico', 0, 4.4 * s, 0, 4.6 * s, 4 * s, 4.6 * s, col, { mat: 'flat', ry: rng() * PI });
        b('ico', 0.9 * s, 5.6 * s, 0.4 * s, 2.8 * s, 2.4 * s, 2.8 * s, col, { mat: 'flat', ry: rng() * PI });
        return 3;
    },
    poplar(b, rng) {
        if (vegTree(b, 'round', 1.2 + rng() * 0.15, rng() * PI * 2)) return 2;
        b('cyl', 0, 0, 0, 0.5, 3, 0.5, '#6b4423');
        b('sphere', 0, 7, 0, 2.6, 9, 2.6, pick(rng, ['#4d7c0f', '#65a30d', '#3f6212']), { mat: 'flat' });
        return 2;
    },
    pine(b, rng, o = {}) {
        const s = 0.9 + rng() * 0.5;
        if (vegTree(b, o.snow ? 'snowPine' : 'pine', 0.85 * s, rng() * PI * 2)) return 2.5;
        b('cyl', 0, 0, 0, 0.6, 2.2 * s, 0.6, '#6b4423');
        b('cone', 0, 1.8 * s, 0, 4.6 * s, 4 * s, 4.6 * s, o.color || '#2f6b2a');
        b('cone', 0, 4.2 * s, 0, 3.4 * s, 3.4 * s, 3.4 * s, o.color || '#2f6b2a');
        if (o.snow) b('cone', 0, 6.6 * s, 0, 1.8 * s, 1.6 * s, 1.8 * s, '#f1f5f9');
        return 2.5;
    },
    palm(b, rng) {
        b('palmTrunk', 0, 0, 0, 0.6, 9, 0.6, '#b98a58', { rz: 0.08, mat: 'leaf' });
        for (let k = 0; k < 7; k++) {
            const a = k * PI * 2 / 7 + rng() * 0.5;
            b('frond', Math.sin(a) * 2.2, 8.8, Math.cos(a) * 2.2, 1.3, 0.25, 4.6, k % 2 ? '#3f9a38' : '#58ae40', { ry: a, rx: 0.12, mat: 'leaf' });
        }
        b('sphere', 0, 8.6, 0, 1.2, 1, 1.2, '#7c5a2a');
        return 3;
    },
    // Mesa de picnic
    picnic(b, rng) {
        b('box', 0, 0.7, 0, 1.8, 0.1, 0.9, '#8b5a2b');
        for (const z of [-0.85, 0.85]) b('box', 0, 0.4, z, 1.8, 0.08, 0.35, '#8b5a2b');
        for (const x of [-0.7, 0.7]) b('box', x, 0, 0, 0.12, 0.7, 1.9, '#6b4226');
        return 1.5;
    },
    campfire(b, rng) {
        b('cyl', 0, 0, 0, 2.2, 0.3, 2.2, '#57534e');
        for (let k = 0; k < 5; k++) b('box', 0, 0.3, 0, 0.25, 0.25, 1.6, '#6b4226', { ry: k * PI / 5, rx: 0.3 });
        b('cone', 0, 0.3, 0, 0.9, 1.4, 0.9, '#f97316', { mat: 'neon' });
        for (let k = 0; k < 6; k++) { const a = k * PI / 3; b('box', Math.sin(a) * 3, 0, Math.cos(a) * 3, 1.6, 0.6, 0.5, '#7a4b2a', { ry: a + PI / 2 }); }
        return 3.5;
    },

    // ===== Piezas singulares =====
    hangar(b, rng, o = {}) {
        // Nave hueca de chapa roja con bóveda (arco de lamas), portón grande delante y frontal de arco
        const [w, L] = b.fit(Math.min(o.w || 16, 16), Math.min(o.l || 20, 20));
        const red = o.color || '#a3261f', trim = '#e5e7eb', dark = '#2b2f36';
        const { r, hollow } = body(b, rng, w, L, 1, red, { mat: 'metal', furn: 'store', bigDoor: 3.6, winP: 0.25, partition: false, frame: trim, inner: '#9ca3af', floor: '#6b7280', doorColor: '#475569', backDoor: true });
        if (!hollow) b('box', 0, 0, 0, w, WALL_H, L, red);
        const h = WALL_H, rise = w * 0.32, R = (rise * rise + w * w / 4) / (2 * rise), yc = h + rise - R, al = Math.asin(w / 2 / R);
        const n = 12;
        for (let k = 0; k < n; k++) {
            const t0 = -al + k * 2 * al / n, t1 = t0 + 2 * al / n, t = (t0 + t1) / 2, ch = 2 * R * Math.sin(al / n) + 0.05;
            r('box', R * Math.sin(t), yc + R * Math.cos(t) - 0.15, 0, ch, 0.3, L + 0.6, k % 2 ? red : '#8f2019', { rz: -t, mat: 'metal' });
        }
        for (let z = -L / 2 + 2; z < L / 2; z += 4) for (let k = 0; k < n; k++) {   // nervios
            const t = -al + (k + 0.5) * 2 * al / n;
            r('box', R * Math.sin(t), yc + R * Math.cos(t), z, 2 * R * Math.sin(al / n) + 0.05, 0.12, 0.25, dark, { rz: -t, mat: 'metal' });
        }
        // Frontales en arco (tiras verticales) y portón grande pintado alrededor de la puerta
        for (const sg of [-1, 1]) for (let i = 0; i < 10; i++) {
            const x = -w / 2 + (i + 0.5) * w / 10, top = yc + Math.sqrt(Math.max(0, R * R - x * x));
            r('box', x, h, sg * (L / 2 + 0.1), w / 10 + 0.02, top - h, 0.2, sg > 0 ? '#c2302a' : red);
        }
        r('box', 0, h + rise * 0.35, L / 2 + 0.25, w * 0.5, 1.4, 0.12, '#1f2937');
        r('box', 0, h + rise * 0.35 + 0.3, L / 2 + 0.33, w * 0.3, 0.8, 0.05, trim);
        for (const x of [-w / 2 + 0.3, w / 2 - 0.3]) r('box', x, 0, L / 2 + 0.2, 0.5, h, 0.3, trim);
        r('box', 0, h - 0.4, L / 2 + 0.2, w, 0.4, 0.3, trim);
        b.g('rect', 0, L / 2 + 8, w + 2, 16, GC.pavingDark, { tex: 9 });
        return Math.max(w, L) / 2 + 1;
    },
    controlTower(b, rng) {
        // Edificio bajo de 3×3 casillas y fuste de 1×1 casillas y 4 plantas con la cabina encima
        b.fit(12, 12);
        const TW = '#a3261f';
        const { r, hollow, roofUnder } = body(b, rng, 12, 12, 1, TW, { mat: 'metal', furn: 'office', partition: false, frame: '#e5e7eb' });
        if (!hollow) windowGrid(b, 12, 12, 1, WALL_H, 0, { spacing: 3 });
        const th = 6 * WALL_H, old = PROP_ON;
        if (!hollow) b('box', 4, 0, 0, CELL, th, CELL, TW);
        ring(r, 12, 12, WALL_H - 0.5, 0.5, '#e5e7eb', 0.1);
        // Fuste y cabina: un objeto que se apoya en la azotea (se choca con él, se rompe y cae con ella)
        PROP_ON = roofUnder ? roofUnder(2.1, -1.9, 5.9, 1.9) : null;
        try { asProp('controlTop', () => {
        if (hollow) r('box', 4, WALL_H, 0, CELL, th - WALL_H, CELL, TW);
        // Balcones de rejilla alrededor del fuste, con barandilla, y franjas blancas
        for (const y of [2 * WALL_H, 4 * WALL_H]) {
            r('box', 4, y - 0.15, 0, CELL + 2.4, 0.15, CELL + 2.4, '#3f3f46', { mat: 'metal' });
            for (const [x, z, ww, dd] of [[4, CELL / 2 + 1.15, CELL + 2.4, 0.06], [4, -CELL / 2 - 1.15, CELL + 2.4, 0.06], [4 + CELL / 2 + 1.15, 0, 0.06, CELL + 2.4], [4 - CELL / 2 - 1.15, 0, 0.06, CELL + 2.4]]) {
                r('box', x, y + 0.95, z, ww, 0.06, dd, '#3f3f46', { mat: 'metal' });
                r('box', x, y, z, ww, 1.0, dd, '#52525b', { mat: 'metal' });
            }
            r('box', 4, y - 0.6, 0, CELL + 0.1, 0.35, CELL + 0.1, '#e5e7eb');
        }
        for (const y of [3, 5]) r('box', 4, y * WALL_H - 1.4, 0, CELL + 0.12, 1.6, CELL + 0.12, '#f1f5f9');
        const b = r;
        b('box', 4, th, 0, 8.5, 3.4, 8.5, PAL.glass, { mat: 'glass' });
        for (const [x, z] of [[-4.2, -4.2], [4.2, -4.2], [-4.2, 4.2], [4.2, 4.2]]) b('box', 4 + x, th, z, 0.3, 3.4, 0.3, '#475569');
        b('box', 4, th + 4, 0, 9.6, 0.35, 9.6, TW);
        b('cyl', 4, th + 4.3, 0, 2, 1.2, 2, '#475569'); b('cyl', 4, th + 5.5, 0, 1.5, 1.3, 1.5, '#ffe9a8', { mat: 'lamp' }); b('cone', 4, th + 6.8, 0, 2.2, 0.9, 2.2, TW);
        b('box', 4, th - 0.3, 0, 9, 0.4, 9, '#475569');
        b('box', 4, th + 3.4, 0, 9.4, 0.6, 9.4, '#475569');
        b('cyl', 7, th + 4, 3, 0.2, 5, 0.2, '#9ca3af', { mat: 'metal' });
        b('sphere', 7, th + 9.1, 3, 0.6, 0.6, 0.6, '#ef4444', { mat: 'neon' });
        })(); } finally { PROP_ON = old; }
        return 7;
    },
    fuelTank(b, rng) {
        b('cyl', 0, 0, 0, 8, 6, 8, '#f8fafc', { mat: 'metal' });
        b('dome', 0, 6, 0, 8, 1.4, 8, '#e5e7eb', { mat: 'metal' });
        b('box', 0, 2.5, 4.02, 4, 1, 0.1, '#dc2626');
        b('box', 4.1, 0, 0, 0.1, 6, 0.8, '#475569', { mat: 'metal' });
        return 5;
    },
    radar(b, rng) {
        b.fit(CELL, CELL);
        b('box', 0, 0, 0, CELL, WALL_H, CELL, '#cbd5e1');
        b('cyl', 0, WALL_H, 0, 1, 3, 1, '#94a3b8', { mat: 'metal' });
        b('sphere', 0, 9, 0, 7, 7, 7, '#f8fafc');
        return 4;
    },
    windsock(b, rng) {
        b('cyl', 0, 0, 0, 0.2, 6, 0.2, '#e5e7eb', { mat: 'metal' });
        b('cone', 0.2, 5.6, 1.4, 0.8, 2.8, 0.8, '#f97316', { rx: PI / 2 - 0.25 });
        return 1;
    },
    containerStack(b, rng, o = {}) {
        const n = o.n || 4, maxL = o.layers || 3;
        for (let i = 0; i < n; i++) {
            const layers = 1 + Math.floor(rng() * maxL);
            for (let l = 0; l < layers; l++) {
                const c = pick(rng, o.colors || PAL.containers), r = rng();
                // (los de abajo, a veces abiertos; los de encima, cerrados o abiertos por un lado: tienen suelo)
                shipBox(b, i * 2.7 - (n - 1) * 1.35, l * (CONT_H + 0.02), (rng() - 0.5) * 0.4, c, r < 0.25 ? 'one' : r < 0.35 && l === 0 ? 'both' : null, r < 0.3 ? 0 : PI);
            }
        }
        return n * 1.4 + 2;
    },
    // Grúa pórtico que cruza un pasillo de contenedores
    gantry(b, rng, o = {}) {
        const span = o.span || 22, h = 16, gc = o.color || '#f2b705', gd = '#2b2f36';
        for (const x of [-span / 2, span / 2]) for (const z of [-3, 3]) b('box', x, 0, z, 1, h, 1, gc);
        for (const x of [-span / 2, span / 2]) b('box', x, h - 1, 0, 1.2, 1.2, 7, gc);
        for (const z of [-3, 3]) b('box', 0, h, z, span + 6, 1.4, 1.2, gc);
        // Franjas de aviso en los pies, tirantes en los lados, focos y cabina
        for (const x of [-span / 2, span / 2]) {
            for (const z of [-3, 3]) { for (let k = 0; k < 3; k++) b('box', x, 0.3 + k * 1.2, z, 1.1, 0.6, 1.1, gd); b('box', x, 0, z, 1.8, 0.4, 2, gd); }
            for (const sg of [-1, 1]) b('box', x, 8.5, 0, 0.5, 0.5, 8.4, gc, { rx: sg * 0.75 });
            b('box', x, h + 1.4, 0, 0.7, 2.4, 0.7, gc); b('box', x, h + 3.6, 0, 1, 0.5, 1.6, '#fff3c4', { mat: 'lamp' });
        }
        for (let x = -span / 2; x <= span / 2; x += 4) b('box', x, h + 0.3, 0, 0.5, 0.5, 6, gc);
        b('box', 3, h - 1.4, 0, 3.4, 2, 5, '#334155');
        b('box', 9, h - 3.2, 0, 2.6, 2.6, 2.8, gc); b('box', 9, h - 2.6, 1.42, 2.2, 1.4, 0.1, PAL.glass, { mat: 'glass' }); b('box', 9, h - 0.7, 0, 0.8, 0.9, 5.6, gd);
        b('box', 3, 6, 0, 0.1, 8.6, 0.1, '#111827');
        shipBox(b, 3, 3.4, 0, pick(rng, PAL.containers));
        return span / 2 + 2;
    },
    crane(b, rng) {
        for (let y = 0; y < 22; y += 2) b('box', 0, y, 0, 1.6, 2, 1.6, y % 4 ? '#facc15' : '#eab308');
        b('box', 5, 22, 0, 18, 1.2, 1.2, '#facc15');
        b('box', -5, 21.6, 0, 3.4, 2.4, 2.4, '#57534e');
        b('box', 0, 22, 0, 2.2, 2.4, 2.2, '#334155', { mat: 'glass' });
        b('box', 11, 12, 0, 0.12, 10, 0.12, '#27272a');
        b('box', 11, 10.4, 0, 2.2, 1.6, 4.2, pick(rng, ['#7f1d1d', '#1e3a8a', '#4d7c0f']));
        return 4;
    },
    forklift(b, rng) {
        b('box', 0, 0.3, 0, 1.4, 1.2, 2.4, '#f59e0b');
        b('box', 0, 1.5, -0.3, 1.3, 1.4, 1.2, '#1e293b', { mat: 'glass' });
        b('box', 0, 0, 1.4, 1.2, 3.2, 0.2, '#3f3f46', { mat: 'metal' });
        b('box', 0, 0.2, 2.1, 1.0, 0.1, 1.2, '#3f3f46', { mat: 'metal' });
        return 2;
    },
    junkPile(b, rng) {
        const n = 4 + Math.floor(rng() * 4);
        for (let i = 0; i < n; i++) {
            const dx = (rng() - 0.5) * 6, dz = (rng() - 0.5) * 6, l = Math.floor(rng() * 3);
            b('box', dx, l * 1.1, dz, 2, 1.1, 4.2, pick(rng, ['#7f1d1d', '#1e3a8a', '#4d7c0f', '#78716c', '#a16207', '#3f3f46', '#9a3412']), { ry: rng() * PI, rz: (rng() - 0.5) * 0.4 });
        }
        return 5;
    },
    // Coches aplastados apilados en columna
    carStack(b, rng) {
        for (let l = 0; l < 3 + Math.floor(rng() * 3); l++) b('box', (rng() - 0.5) * 0.4, l * 1.05, 0, 2.1, 1.0, 4.4, pick(rng, ['#7f1d1d', '#1e3a8a', '#4d7c0f', '#78716c', '#a16207', '#9a3412', '#3f6212']), { ry: (rng() - 0.5) * 0.2 });
        return 3;
    },
    tires(b, rng) {
        for (let k = 0; k < 3; k++) for (let l = 0; l < 2 + Math.floor(rng() * 3); l++) b('cyl', k * 1.3 - 1.3, l * 0.4, (k % 2) * 0.5, 1.1, 0.38, 1.1, '#1f2937');
        return 2;
    },
    crusher(b, rng) {
        b('box', 0, 0, 0, 5, 3, 9, '#3b82f6', { mat: 'metal' });
        b('box', 0, 3, -2, 5.4, 4.5, 3, '#1d4ed8', { mat: 'metal' });
        b('box', 0, 3, 2, 4, 0.4, 5, '#334155');
        b('box', 2.8, 0, -2, 0.6, 7.5, 0.6, '#f59e0b');
        return 6;
    },
    // Chiringuito hecho con un contenedor: barra, sombrillas y luces
    containerBar(b, rng) {
        b('box', 0, 0, 0, 12, 2.6, 2.6, '#0d9488');
        b('box', 0, 0.9, 1.32, 8, 1.2, 0.05, '#1f2937');
        b('box', 0, 1.0, 1.9, 9, 0.12, 0.7, '#a0522d');
        b('box', 0, 0, 1.9, 9, 1.0, 0.4, '#8b5a2b');
        b('box', 0, 2.6, 1, 13, 0.15, 4.5, '#f59e0b', { rx: -0.08 });
        b('box', 0, 2.65, -0.6, 7, 1.2, 0.2, '#22d3ee', { mat: 'neon' });
        for (const x of [-5, 0, 5]) {
            b('cyl', x, 0, 5.6, 0.9, 0.75, 0.9, '#e5e7eb', { mat: 'metal' });
            b('cyl', x, 0.75, 5.6, 0.08, 1.6, 0.08, '#e5e7eb');
            b('cone', x, 2.1, 5.6, 2.8, 0.6, 2.8, pick(rng, ['#f43f5e', '#facc15', '#22c55e']));
        }
        return 7;
    },
    officeTrailer(b, rng) {
        b.fit(8, 8);
        const { r, hollow } = body(b, rng, 8, 8, 1, '#f8fafc', { mat: 'metal', furn: 'store', frame: '#64748b', inner: '#e5e7eb', floor: '#78716c', winP: 0.6, backDoor: false, partition: false, doorColor: '#64748b' });
        if (hollow) ring(b, 8, 8, 0, 0.5, '#3f3f46', 0.1);
        else { b('box', -2, 1.4, 4.05, 1.6, 1, 0.05, PAL.glass, { mat: 'glass' }); b('box', 2, 0, 4.05, 1, 2.6, 0.05, '#64748b'); }
        r('box', 0, WALL_H, 0, 8.4, 0.25, 8.4, '#94a3b8', { mat: 'metal' });
        r('box', 2, WALL_H + 0.25, -2, 1.2, 0.7, 1.0, '#d4d4d8', { mat: 'metal' });
        return 6;
    },
    // Boca de mina en una loma de roca, con vías y vagonetas
    // Peñasco: cada uno es un objeto rompible y se choca con su forma (World.roofHeight, roof.crag)
    crag(b, rng, o = {}) {
        asProp('mineRock', () => {
            b('crag', 0, 0, 0, o.w || 5, o.h || 4, o.d || 5, o.color || '#7d766c', { mat: 'flat' });
            const list = KIT && KIT.items.get('crag|flat'), it = list && list[list.length - 1];
            if (it) it.roof = { x: it[0], y: it[1], z: it[2], span: it[3], H: it[4], len: it[5], ry: it[8], crag: true };
        })();
        return Math.max(o.w || 5, o.d || 5) / 2;
    },
    // Mina: galería de 7×3 casillas a la que se entra por dos bocas, tapada por peñascos nevados;
    // dentro, entibado de madera, raíles, vetas de mineral y faroles
    mina(b, rng) {
        const lr = localRng(b, 61);
        const [w, d] = b.fit(28, 12), H = WALL_H, wood = '#6b4226', ROCK = ['#7d766c', '#8a8378', '#6f695f'];
        const info = body(b, rng, w, d, 1, '#756e64', { mat: 'stone', furn: 'mine', furnP: 0.22, inner: '#a3988a', floor: '#6c6660', winP: 0, backDoor: false, partition: false, door: 1, mouths: [1, 5] });
        const { r, hollow, wallAt, floorAt, roofUnder } = info;
        if (!hollow) return 16;
        const under = (x, z) => roofUnder(x - 0.01, z - 0.01, x + 0.01, z + 0.01)[0] || null;
        // Entibado: postes en las paredes y viga en el techo, en cada junta de casillas
        for (let x = -w / 2 + CELL; x < w / 2; x += CELL) {
            for (const s of [-1, 1]) if (!(s > 0 && Math.abs(Math.abs(x) - 8) < 1.6)) r('box', x, 0.2, s * (d / 2 - 0.32), 0.34, H - 0.5, 0.34, wood, { mat: 'wood', nr: true, piece: wallAt(x, 1, s * d / 2) });
            for (let z = -CELL; z <= CELL; z += CELL) r('box', x, H - 0.42, z, 0.36, 0.32, CELL, wood, { mat: 'wood', nr: true, piece: under(x + 0.1, z) });
        }
        // Suelo de tierra pisada y faroles colgados de las vigas
        for (let i = 0; i < 7; i++) for (let j = 0; j < 3; j++) { const x = -w / 2 + (i + 0.5) * CELL, z = -d / 2 + (j + 0.5) * CELL; r('box', x, 0.2, z, CELL, 0.03, CELL, (i + j) % 2 ? '#94785a' : '#92765a', { nr: true, piece: floorAt(x, z, 0) }); }
        for (let x = -w / 2 + CELL; x < w / 2; x += 2 * CELL) {
            r('box', x, H - 0.85, 0, 0.06, 0.45, 0.06, '#2f3237', { nr: true, piece: under(x + 0.1, 0) });
            r('box', x, H - 1.35, 0, 0.36, 0.5, 0.36, '#ffc861', { mat: 'lamp', nr: true, piece: under(x + 0.1, 0) });
        }
        // Raíles: a lo largo de la galería y hacia las dos bocas
        const rail = (x, z, along, len, piece) => {
            for (const s of [-0.7, 0.7]) r('box', along ? x : x + s, 0.24, along ? z + s : z, along ? len : 0.13, 0.12, along ? 0.13 : len, '#8b9098', { mat: 'metal', nr: true, piece });
            for (let k = -len / 2 + 0.5; k < len / 2; k += 1) r('box', along ? x + k : x, 0.2, along ? z : z + k, along ? 0.3 : 2, 0.08, along ? 2 : 0.3, '#4a3423', { nr: true, piece });
        };
        for (let i = 0; i < 7; i++) { const x = -w / 2 + (i + 0.5) * CELL; rail(x, 0, true, CELL, floorAt(x, 0, 0)); }
        for (const x of [-8, 8]) rail(x, CELL - 0.6, false, CELL + 1.2, floorAt(x, CELL, 0));
        // Vetas de mineral en las paredes del fondo y de los lados
        const ore = (x, y, z, ry, piece) => {
            const c = ['#38bdf8', '#f0b429', '#34d399'][Math.floor(lr() * 3)];
            for (let k = 0; k < 5; k++) r('ico', x + (ry ? 0 : (lr() - 0.5) * 1.8), y + (lr() - 0.5) * 1.3, z + (ry ? (lr() - 0.5) * 1.8 : 0), ry ? 0.3 : 0.55, 0.4 + lr() * 0.4, ry ? 0.55 : 0.3, k ? c : '#e8edf2', { mat: 'flat', ry: lr(), nr: true, piece });
        };
        for (const x of [-10.2, -2, 1.8, 6, 10.2]) ore(x, 1.4 + lr(), -d / 2 + 0.2, 0, wallAt(x, 1, -d / 2));
        for (const s of [-1, 1]) ore(s * (w / 2 - 0.2), 1.7, 0, 1, wallAt(s * w / 2, 1, 0));
        // Bocas: marco de vigas, letrero y farol
        for (const x of [-8, 8]) {
            for (const s of [-1, 1]) r('box', x + s * 1.85, 0, d / 2 + 0.35, 0.5, 3.7, 0.5, wood, { mat: 'wood' });
            r('box', x, 3.4, d / 2 + 0.35, 4.6, 0.55, 0.6, wood, { mat: 'wood' });
            for (const s of [-1, 1]) r('box', x + s * 1.35, 2.95, d / 2 + 0.4, 0.2, 1.3, 0.2, wood, { mat: 'wood', rz: s * 0.8 });
            r('box', x + 2.4, 2.7, d / 2 + 0.7, 0.3, 0.45, 0.3, '#ffd27a', { mat: 'lamp' });
        }
        for (let k = 0; k < 6; k++) r('box', -1.75 + k * 0.7, 1.5, d / 2 + 0.24, 0.7, 1.7, 0.1, k % 2 ? '#24262b' : '#f0b429', { mat: 'std' });
        r('box', 0, 1.75, d / 2 + 0.31, 3.2, 1.2, 0.06, '#f0b429');
        r('box', 0, 2.1, d / 2 + 0.36, 1.6, 0.18, 0.04, '#24262b', { rz: 0.7 }); r('box', 0, 2.1, d / 2 + 0.36, 1.6, 0.18, 0.04, '#24262b', { rz: -0.7 });
        // Peñascos: encima (apoyados en el techo: si cae la casilla, caen), detrás, a los lados y delante
        const rock = (x, y, z, sx, h, sz, ry = 0, on = null) => {
            const old = PROP_ON; PROP_ON = on;
            try { A.crag(sub(b, x, z, ry, y), rng, { w: sx, h, d: sz, color: pick(lr, ROCK) }); } finally { PROP_ON = old; }
        };
        const top = H + 0.18;
        r('box', 0, H + 0.2, 0, w + 0.6, 0.1, d + 0.6, '#eef4fa');   // (nieve entre los peñascos)
        for (const [x, z, sx, h, sz] of [[-10, -1.2, 9, 4.2, 9], [-3, -1, 10, 7.5, 10.5], [5, -1.4, 9.5, 5.6, 9], [11, -0.6, 7, 3.4, 9]]) rock(x, top, z, sx, h, sz, 0, roofUnder(Math.max(-w / 2, x - 1), z - 1, Math.min(w / 2, x + 1), z + 1));
        for (const [x, sx, h, sz] of [[-11, 9, 4.6, 5], [-3.5, 9, 6.5, 6], [4.5, 9, 5.2, 5.4], [11.5, 8, 4.2, 4.6]]) rock(x, -0.4, -d / 2 - sz / 2 - 0.1, sx, h, sz);
        for (const s of [-1, 1]) { rock(s * (w / 2 + 2.6), -0.4, -2.4, 5, s > 0 ? 5 : 5.8, 7.4); rock(s * (w / 2 + 1.9), -0.4, 3.4, 3.6, 3.4, 4.8); }
        for (const s of [-1, 1]) { rock(s * 12.4, -0.4, d / 2 + 1.1, 3, 2.8, 2); rock(s * 4.2, -0.4, d / 2 + 1, 2.6, 2.3, 1.8); }
        // Raíles de fuera, con una vagoneta en cada uno
        for (const x of [-8, 8]) {
            for (const s of [-0.7, 0.7]) b('box', x + s, 0.06, d / 2 + 3.4, 0.13, 0.12, 6.6, '#8b9098', { mat: 'metal' });
            for (let k = 0; k < 7; k++) b('box', x, 0.02, d / 2 + 0.6 + k, 2, 0.08, 0.3, '#4a3423');
            b('box', x, 0.1, d / 2 + 6.8, 2, 0.7, 0.3, '#f0b429', { mat: 'metal' });
        }
        asProp('mineCart', () => {
            const s = sub(b, -8, d / 2 + 5);
            s('box', 0, 0.45, 0, 1.6, 1, 2.2, '#a4552c', { mat: 'metal' });
            s('box', 0, 1.4, 0, 1.8, 0.14, 2.4, '#5b6068', { mat: 'metal' });
            for (const [x, z] of [[-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]]) s('cylc', x, 0.35, z, 0.6, 0.14, 0.6, '#2f3237', { mat: 'metal', rz: PI / 2 });
            for (let k = 0; k < 6; k++) s('ico', (lr() - 0.5) * 1, 1.5 + lr() * 0.2, (lr() - 0.5) * 1.6, 0.7, 0.6, 0.7, k % 3 ? '#6f695f' : '#38bdf8', { mat: 'flat' });
        })();
        return 17;
    },
    mineEntrance(b, rng, o = {}) {
        b('rock', 0, 3, -6, 22, 14, 14, '#78716c', { mat: 'flat' });
        b('rock', -9, 1.5, -3, 10, 8, 9, '#8b867a', { mat: 'flat' });
        b('rock', 9, 1.5, -2, 9, 7, 8, '#6b665c', { mat: 'flat' });
        b('box', 0, 0, 0.6, 5, 5, 2, '#1c1917');
        for (const x of [-3, 3]) b('box', x, 0, 1.2, 0.8, 5.6, 0.8, '#78350f');
        b('box', 0, 5.4, 1.2, 7, 0.8, 0.9, '#78350f');
        b('box', 0, 6.4, 1.6, 3.6, 0.9, 0.12, '#facc15');
        b('box', 2.8, 4.2, 1.7, 0.4, 0.4, 0.3, '#fde68a', { mat: 'lamp' });
        const len = o.rail || 16;
        for (const x of [-0.75, 0.75]) b('box', x, 0.05, len / 2 + 1, 0.15, 0.15, len, '#71717a', { mat: 'metal' });
        for (let z = 1.5; z < len + 1; z += 1.4) b('box', 0, 0.02, z, 2.3, 0.12, 0.35, '#5b3a1e');
        b('box', 0, 0.2, len * 0.55, 1.8, 1.3, 2.6, '#a16207', { mat: 'metal' });
        b('box', 0, 1.5, len * 0.55, 1.6, 0.4, 2.4, '#57534e');
        return 11;
    },
    // Castillete de mina (torre de extracción)
    headframe(b, rng, o = {}) {
        if (!o.bare) b.fit(8, 8, 0, -8);   // la caseta, detrás del castillete (delante quedan las bocas de mina)
        for (const [x, z] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) b('box', x, 0, z, 0.5, 16, 0.5, '#7c2d12', { mat: 'metal' });
        for (let y = 4; y <= 16; y += 4) b('box', 0, y, 0, 4.5, 0.3, 4.5, '#9a3412', { mat: 'metal' });
        b('cylc', 0, 17, 0, 0.4, 3.4, 3.4, '#3f3f46', { rz: PI / 2 });
        if (o.bare) return 3;
        const { r, attic } = body(sub(b, 0, -8, PI / 2), rng, 8, 8, 1, '#a8a29e', { mat: 'stone', furn: 'store', frame: '#7c2d12', winP: 0.5, backDoor: false, partition: false, doorColor: '#7c2d12', attic: { ridge: 'x', color: '#7c2d12' } });
        if (!attic) gableRoof(r, 0, WALL_H, 0, 8.6, 1.8, 8.6, '#7c2d12');
        return 5;
    },
    shed(b, rng, o = {}) {
        const [w, d] = b.fit(o.w || 7, o.d || 6), wall = o.wall || pick(rng, PAL.wood);
        const { r, hollow } = body(b, rng, w, d, 1, wall, { mat: 'wood', furn: 'store', winP: 0.3, backDoor: false, partition: false, doorColor: '#3f2a1d' });
        r('box', 0, WALL_H, 0, w + 0.6, 0.3, d + 0.6, o.roof || '#57534e', { rx: 0.08 });
        if (!hollow) b('box', 0, 0, d / 2 + 0.05, 2, 2.4, 0.12, '#3f2a1d');
        return Math.max(w, d) / 2 + 1;
    },
    crates(b, rng) {
        for (let k = 0; k < 4; k++) b('box', (k % 2) * 1.3, Math.floor(k / 2) * 1.1, (rng() - 0.5) * 0.3, 1.1, 1.1, 1.1, '#a0522d', { ry: rng() * 0.3 });
        return 1.5;
    },
    logPile(b, rng) {
        for (let r = 0; r < 3; r++) for (let k = 0; k < 4 - r; k++) b('cylc', (k - (3 - r) / 2) * 0.95, 0.45 + r * 0.82, 0, 0.9, 6, 0.9, '#8b5a2b', { rx: PI / 2 });
        b('box', 0, 0, 0, 4, 1.3, 5.8, '#7a4b2a');
        return 3.5;
    },
    // Aserradero: nave abierta sobre pilares con sierra y troncos
    sawmill(b, rng) {
        b('box', 0, 0, 0, 22, 0.5, 12, '#7a4b2a');
        for (const x of [-10, -5, 0, 5, 10]) for (const z of [-5.5, 5.5]) b('box', x, 0, z, 0.6, 6, 0.6, '#6b4226');
        gableRoof(b, 0, 6, 0, 24, 3.4, 14, '#57534e');
        b('box', 0, 0.5, 0, 16, 1.0, 1.8, '#3f3f46', { mat: 'metal' });
        b('cylc', 2, 1.6, 0, 3, 0.1, 3, '#cbd5e1', { mat: 'metal', rx: PI / 2 });
        b('cylc', -4, 1.9, 0, 0.8, 7, 0.8, '#8b5a2b', { rz: PI / 2 });
        b('box', -9, 0.5, -4, 4, 3, 3, '#a0522d');
        b('box', 12.5, 0, 0, 3, 5, 4, '#8b5a2b');
        return 12;
    },
    watchtower(b, rng, o = {}) {
        const c = o.color || '#6b4226';
        for (const [x, z] of [[-1.6, -1.6], [1.6, -1.6], [-1.6, 1.6], [1.6, 1.6]]) b('box', x, 0, z, 0.4, 9, 0.4, c);
        b('box', 0, 9, 0, 4.4, 0.3, 4.4, '#8b5a2b');
        for (const [x, z, w, d] of [[0, 2.1, 4.4, 0.15], [0, -2.1, 4.4, 0.15], [2.1, 0, 0.15, 4.4], [-2.1, 0, 0.15, 4.4]]) b('box', x, 9.3, z, w, 1.1, d, '#8b5a2b');
        for (const [x, z] of [[-2, -2], [2, -2], [-2, 2], [2, 2]]) b('box', x, 9.3, z, 0.2, 2.4, 0.2, c);
        b('pyr', 0, 11.7, 0, 5.4, 1.8, 5.4, o.roof || '#57534e', { mat: 'flat' });
        b('box', 1.9, 4.5, 2.6, 0.9, 0.12, 9.6, '#6b4226', { rx: 1.0 });
        return 3;
    },
    // Lápida
    grave(b, rng) {
        const c = pick(rng, ['#9ca3af', '#a8a29e', '#78716c', '#d6d3d1']);
        if (rng() < 0.3) { b('box', 0, 0, 0, 0.3, 1.8, 0.3, c); b('box', 0, 1.15, 0, 1.1, 0.28, 0.3, c); }
        else b('box', 0, 0, 0, 1.0, 1.0 + rng() * 0.5, 0.25, c, { rz: (rng() - 0.5) * 0.25 });
        b.g('rect', 0, 0.9, 1.0, 1.8, '#4b5a3a');
        return 1;
    },
    chapel(b, rng) {
        const [w, d] = b.fit(12, 16), h = 2 * WALL_H, th = 3 * WALL_H;
        const { r, hollow, roofUnder } = body(b, rng, w, d, 2, '#57534e', { mat: 'stone', furn: 'chapel', winP: 0.5, glass: '#a78bfa', frame: '#3f3f46', inner: '#a8a29e', floor: '#44403c', partition: false, doorColor: '#3f2a1d' });
        gableRoof(r, 0, h, 0, w + 0.8, 5, d + 0.6, '#1c1917', { ridge: 'z' });
        // Campanario torcido: un objeto apoyado en el tejado de la entrada; se inclina más cuanto más alto
        PROP_ON = roofUnder ? roofUnder(-1.9, d / 2 - 3.9, 1.9, d / 2 - 0.1) : null;
        try { asProp('bellTower', () => {
            const z = d / 2 - CELL / 2, N = { piece: null };
            let x = 0, y = hollow ? h : 0;
            for (const [s, hh, rz] of [[4, th + 3 - y, 0], [3.7, 3.4, -0.05], [3.4, 3.4, -0.1]]) { r('box', x, y, z, s, hh + 0.15, s, '#57534e', { ...N, rz }); r('box', x, y + hh - 0.1, z, s + 0.5, 0.35, s + 0.5, '#8c877e', { ...N, rz }); x += Math.sin(-rz) * hh; y += hh * Math.cos(rz); }
            for (const [ox, oz] of [[-1.3, -1.3], [1.3, -1.3], [-1.3, 1.3], [1.3, 1.3]]) r('box', x + ox, y - 0.3, z + oz, 0.5, 3.1, 0.5, '#6b665e', { ...N, rz: -0.12 });
            r('sphere', x + 0.2, y + 1.5, z, 1.5, 1.7, 1.5, '#b08a3c', { ...N, mat: 'metal' });
            r('box', x + 0.3, y + 2.7, z, 3.7, 0.35, 3.7, '#8c877e', { ...N, rz: -0.12 });
            r('pyr', x + 0.35, y + 2.95, z, 4.4, 7, 4.4, '#2a2333', { ...N, mat: 'flat', rz: -0.16 });
            for (const yy of [th + 0.4, th + 4.2]) for (const [ox, oz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) r('box', ox * 2.03 + (yy > th + 1 ? 0.1 : 0), yy, z + oz * 2.03, ox ? 0.12 : 0.9, 1.9, ox ? 0.9 : 0.12, '#a855f7', { ...N, mat: 'neon' });
        })(); } finally { PROP_ON = null; }
        if (!hollow) {
            b('box', 0, 0, d / 2 + 0.06, 1.8, 3.2, 0.12, '#3f2a1d');
            for (const z of [-4, 0, 4]) for (const s of [-1, 1]) b('box', s * (w / 2 + 0.06), 1.6, z, 0.08, 3, 1.2, '#a78bfa', { mat: 'glass' });
        }
        r('cylc', 0, 6, d / 2 + 0.2, 1.7, 0.1, 1.7, '#a855f7', { mat: 'neon', rx: PI / 2 });
        return 9;
    },
    // ===== Lugares concretos =====
    mansion(b, rng, o = {}) {
        const lr = localRng(b, 5);
        const wall = o.wall || pick(rng, PAL.posh), roof = o.roof || '#57534e', stone = '#ece6d8', trim = '#ffffff';
        const shut = lr() < 0.5 ? pick(lr, ['#14532d', '#1e3a8a', '#f8f5ee']) : null;
        // Cuerpo central de 6×3 casillas y 2 plantas; alas de 2×3 casillas y 1 planta, separadas una casilla
        // y unidas por columnatas
        b.fit(48, 12);
        const W = 24, D = 12, h = 2 * WALL_H, ww = 8, wx = W / 2 + CELL + ww / 2;
        b.g('rect', 0, D / 2 + 5, 30, 7, GC.gravel, { tex: 6 });   // explanada de grava delante
        const opts = { mat: 'stone', furn: 'home', frame: trim, inner: '#f5f0e6', doorColor: '#78350f', lintel: stone, shutters: shut };
        opts.attic = { ridge: 'hip', color: roof };
        const { r: m, hollow, wallAt, attic } = body(b, rng, W, D, 2, wall, opts);
        if (hollow) { ring(m, W, D, 0, 0.8, '#d6d3d1', 0.2); ring(m, W, D, WALL_H - 0.1, 0.3, stone, 0.15); }
        else { b('box', 0, 0, 0, W + 0.4, 0.8, D + 0.4, '#d6d3d1'); b('box', 0, WALL_H - 0.1, 0, W + 0.3, 0.3, D + 0.3, stone); }
        // Sillares en las esquinas y cornisa con canecillos (cuelgan de su pared)
        for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) for (let k = 0, y = 0.9; y < h - 0.9; k++, y += 0.6) {
            const lx = k % 2 ? 0.95 : 0.55, lz = k % 2 ? 0.55 : 0.95;
            m('box', sx * (W / 2 + 0.08 - lx / 2), y, sz * (D / 2 + 0.08 - lz / 2), lx, 0.55, lz, stone, { mat: 'ashlar' });
        }
        ring(m, W, D, h - 0.7, 0.45, stone, 0.2);
        ring(m, W, D, h - 0.25, 0.25, stone, 0.5);
        for (let i = 0; i < 15; i++) for (const sg of [-1, 1]) m('box', -W / 2 + 0.8 + i * (W - 1.6) / 14, h - 0.55, sg * (D / 2 + 0.35), 0.22, 0.25, 0.4, stone);
        if (!attic) hipRoof(m, 0, h, 0, W + 2, 4, D + 2, roof);
        for (const s of [-1, 1]) chimney(m, s * 6, h, -2, 1.2, attic, 4.6, '#a8a29e');
        if (!hollow) windowGrid(b, W, D, 2, WALL_H, 0, { spacing: 3, ww: 1.3, wh: 2.2, frame: trim, skipDoor: true });
        if (!hollow) b('box', 0, 0, D / 2 + 0.05, 2.2, 3.4, 0.15, '#78350f');
        // Pórtico (objeto de piedra: escalinata, columnas con basa y capitel, entablamento y frontón)
        PROP_ON = wallAt ? [wallAt(0, WALL_H + 1, D / 2)].filter(Boolean) : null;
        try {
            asProp('portico', () => {
                b('box', 0, 0, D / 2 + 1.7, 11, 0.25, 3.4, '#d6d3d1', { nr: true });
                b('box', 0, 0.25, D / 2 + 1.5, 10.4, 0.25, 3.0, '#e7e5e4', { nr: true });
                for (const x of [-4.5, -1.5, 1.5, 4.5]) {
                    b('box', x, 0.5, D / 2 + 2.4, 1.1, 0.3, 1.1, stone);
                    b('cyl', x, 0.8, D / 2 + 2.4, 0.8, h - 1.4, 0.8, '#f5f5f4');
                    b('box', x, h - 0.6, D / 2 + 2.4, 1.1, 0.3, 1.1, stone);
                }
                b('box', 0, h - 0.3, D / 2 + 1.6, 11, 0.6, 3.2, stone);
                b('gable', 0, h + 0.3, D / 2 + 1.6, 11, 2.3, 3.2, wall, { mat: 'flat' });
                b('box', 0, h + 0.3, D / 2 + 3.22, 11.2, 0.2, 0.1, stone);
                b('cylc', 0, h + 1.0, D / 2 + 3.25, 1.2, 0.05, 1.2, stone);   // óculo del frontón
            })();
        } finally { PROP_ON = null; }
        // Alas: huecas (se entra y tienen cofres), con su tejado
        for (const s of [-1, 1]) {
            const wb = sub(b, s * wx, 0);
            const { r: wr, hollow: wh, attic: wa } = body(wb, rng, ww, D, 1, wall, opts);
            if (wh) { ring(wr, ww, D, 0, 0.6, '#d6d3d1', 0.15); ring(wr, ww, D, WALL_H - 0.45, 0.4, stone, 0.25); }
            else windowGrid(wb, ww, D, 1, WALL_H, 0, { spacing: 2.8, ww: 1.3, wh: 2.2, frame: trim });
            if (!wa) hipRoof(wr, 0, WALL_H, 0, ww + 1, 2.6, D + 1, roof);
            // Columnata entre el cuerpo central y el ala
            const cx = s * (W / 2 + CELL / 2);
            asProp('colonnade', () => {
                for (const z of [-D / 2 + 1, D / 2 - 1]) for (const dx of [-1.2, 1.2]) b('cyl', cx + dx, 0, z, 0.5, WALL_H - 0.5, 0.5, '#f5f5f4');
                b('box', cx, WALL_H - 0.5, 0, CELL, 0.5, D - 1, stone);
                b('box', cx, WALL_H, 0, CELL + 0.3, 0.25, D - 0.6, '#a8a29e');
                for (let k = 0; k < 6; k++) b('cyl', cx - 1.5 + k * 0.6, WALL_H + 0.25, D / 2 - 0.6, 0.18, 0.6, 0.18, stone);
                b('box', cx, WALL_H + 0.85, D / 2 - 0.6, CELL, 0.15, 0.3, stone);
            })();
        }
        // Urnas en pedestales y faroles a los lados de la escalinata
        for (const x of [-7, 7]) asProp('planter', () => {
            b('box', x, 0, D / 2 + 3.6, 1.0, 1.1, 1.0, stone);
            b('cyl', x, 1.1, D / 2 + 3.6, 0.7, 0.5, 0.7, '#a8a29e');
            b('ico', x, 1.5, D / 2 + 3.6, 1.0, 0.9, 1.0, '#3f8a35', { mat: 'flat' });
        })();
        for (const x of [-9.5, 9.5]) A.cityLamp(sub(b, x, D / 2 + 3.6), lr);
        return 24;
    },
    // Jardín formal: parterres, setos bajos, fuente central y estatuas
    formalGarden(b, rng, o = {}) {
        const w = o.w || 34, d = o.d || 24, lr = localRng(b, 9);
        b.g('rect', 0, 0, w, d, GC.gravel, { tex: 6 });
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
            const pw = w / 2 - 4, pd = d / 2 - 4, px = sx * (pw / 2 + 2), pz = sz * (pd / 2 + 2);
            b.g('rect', px, pz, pw, pd, GC.lawnDark);
            const fc = pick(rng, ['#f472b6', '#facc15', '#f87171', '#a78bfa']);
            b.g('circle', px, pz, pd * 0.6, pd * 0.6, fc);
            asProp('hedge', () => {   // seto recortado del parterre
                for (const [x, z, ww, dd] of [[0, pd / 2, pw, 0.9], [0, -pd / 2, pw, 0.9], [pw / 2, 0, 0.9, pd], [-pw / 2, 0, 0.9, pd]])
                    if (Math.abs(z) > 0 ? true : true) hedgeBox(b, px + x, 0, pz + z, ww, 0.9, dd);
            })();
            for (let k = 0; k < 6; k++) { const a = k / 6 * PI * 2; b('ico', px + Math.sin(a) * pd * 0.18, 0, pz + Math.cos(a) * pd * 0.18, 0.7, 0.55, 0.7, fc, { mat: 'flat' }); }
            asProp('hedge', () => {   // ciprés recortado en la esquina
                b('cone', sx * (w / 2 - 1.5), 0, sz * (d / 2 - 1.5), 1.8, 3.6, 1.8, '#166534');
                b('cyl', sx * (w / 2 - 1.5), 0, sz * (d / 2 - 1.5), 0.9, 0.5, 0.9, '#a8a29e');
            })();
            asProp('statue', () => {   // estatua en la esquina interior del parterre
                const x = sx * 2.6, z = sz * 2.6 + sz * (pd / 2 + 2) * 0;
                const zz = sz * (d / 2 - 2.2);
                b('box', x, 0, zz, 1.0, 1.2, 1.0, '#e7e5e4');
                b('box', x, 1.2, zz, 1.2, 0.15, 1.2, '#d6d3d1');
                b('cyl', x, 1.35, zz, 0.55, 1.3, 0.45, '#f5f5f4');
                b('sphere', x, 2.85, zz, 0.42, 0.45, 0.42, '#f5f5f4');
                b('box', x + 0.35, 1.9, zz, 0.18, 0.7, 0.18, '#f5f5f4', { rz: 0.5 });
            })();
        }
        for (const sx of [-1, 1]) A.bench(sub(b, sx * (w / 2 - 1.2), 0, sx * PI / 2), lr);
        A.fountain(sub(b, 0, 0), rng, { r: 7 });
        return Math.max(w, d) / 2;
    },
    tennisCourt(b, rng, o = {}) {
        const k = o.k || 1;
        b = scaleSub(b, k);
        b.g('rect', 0, 0, 20, 36, '#2f7d5b');
        b.g('rect', 0, 0, 11, 24, '#3b82f6');
        for (const [x, z, w, d] of [[0, 12, 11, 0.12], [0, -12, 11, 0.12], [5.5, 0, 0.12, 24], [-5.5, 0, 0.12, 24], [4.1, 0, 0.12, 24], [-4.1, 0, 0.12, 24], [0, 6.4, 8.2, 0.12], [0, -6.4, 8.2, 0.12], [0, 0, 0.12, 12.8]]) b.g('rect', x, z, w, d, '#f8fafc');
        asProp('tennisNet', () => {
            b('box', 0, 0.1, 0, 12.8, 0.9, 0.08, '#1f2937', { mat: 'metal' });
            b('box', 0, 0.95, 0, 12.8, 0.08, 0.06, '#f8fafc');
            for (const x of [-6.4, 6.4]) b('cyl', x, 0, 0, 0.12, 1.1, 0.12, '#334155', { mat: 'metal' });
        })();
        asProp('lounger', () => {   // silla del juez
            for (const [x, z] of [[-0.4, -0.4], [0.4, -0.4], [-0.4, 0.4], [0.4, 0.4]]) b('box', 7.6 + x, 0, z, 0.08, 1.8, 0.08, '#14532d', { mat: 'metal' });
            b('box', 7.6, 1.8, 0, 0.9, 0.1, 0.9, '#14532d'); b('box', 7.95, 1.9, 0, 0.1, 0.8, 0.9, '#14532d');
        })();
        fenceRect(b, 20, 36, '#14532d', { h: 3, step: 3, rails: [2.9], post: 0.12, mat: 'metal', gap: 0.85 });
        return 18;
    },
    pool(b, rng, o = {}) {
        const w = o.w || 12, d = o.d || 6;
        b.g('rect', 0, 0, w + 4, d + 4, GC.poolDeck);
        for (const [x, z, ww, dd] of [[0, -d / 2 - 0.15, w + 0.6, 0.3], [0, d / 2 + 0.15, w + 0.6, 0.3], [-w / 2 - 0.15, 0, 0.3, d], [w / 2 + 0.15, 0, 0.3, d]]) b('box', x, 0, z, ww, 0.32, dd, '#e7e2d6');
        b('box', 0, 0.02, 0, w, 0.24, d, '#38bdf8', { mat: 'water' });
        for (const x of [w / 2 - 1.2, w / 2 - 0.8]) b('box', x, 0.16, -d / 2 + 0.2, 0.05, 0.8, 0.05, '#d4d4d8', { mat: 'metal' });
        for (let k = 0; k < 3; k++) asProp('lounger', () => {
            const lx = -w / 2 + 2 + k * 2, lz = d / 2 + 1.4;
            b('box', lx, 0.25, lz, 0.8, 0.12, 1.9, '#f8fafc');
            b('box', lx, 0.37, lz - 0.85, 0.8, 0.5, 0.14, '#f8fafc');
            for (const [a, c] of [[-0.3, -0.8], [0.3, -0.8], [-0.3, 0.8], [0.3, 0.8]]) b('box', lx + a, 0, lz + c, 0.06, 0.25, 0.06, '#9ca3af', { mat: 'metal' });
        })();
        return Math.max(w, d) / 2 + 2;
    },
    gazebo(b, rng, o = {}) {
        b('cyl', 0, 0, 0, 7.4, 0.3, 7.4, '#cfc5ae');
        b('cyl', 0, 0.3, 0, 7, 0.25, 7, '#e7e2d6');
        for (let k = 0; k < 6; k++) {
            const a = k * PI / 3, a2 = a + PI / 6;
            b('cyl', Math.sin(a) * 3, 0.55, Math.cos(a) * 3, 0.3, 2.9, 0.3, '#f8fafc');
            if (k) {   // barandilla entre columnas (la de delante, abierta)
                b('box', Math.sin(a2) * 2.6, 1.4, Math.cos(a2) * 2.6, 2.9, 0.08, 0.08, '#f8fafc', { ry: a2 + PI / 2 });
                for (const t of [-1, -0.5, 0, 0.5, 1]) b('box', Math.sin(a2) * 2.6 + Math.cos(a2) * t * 1.2, 0.55, Math.cos(a2) * 2.6 - Math.sin(a2) * t * 1.2, 0.05, 0.85, 0.05, '#f8fafc');
            }
        }
        b('cyl', 0, 3.4, 0, 7.2, 0.25, 7.2, '#f8fafc');
        b('cone', 0, 3.65, 0, 8, 2.4, 8, o.roof || '#b91c1c', { mat: 'flat' });
        b('sphere', 0, 6.1, 0, 0.35, 0.35, 0.35, '#facc15', { mat: 'metal' });
        b('box', 0, 0.55, 0, 1.4, 0.8, 0.7, '#7a4b2a');
        return 4.5;
    },
    playground(b, rng) {
        b.g('rect', 0, 0, 14, 12, '#d97757');
        // Tobogán
        b('box', -3, 0, -2, 2, 2.4, 2, '#facc15');
        b('box', -3, 0.1, 1.2, 1, 0.12, 4.4, '#ef4444', { rx: 0.48 });
        // Columpios
        for (const x of [1.5, 5.5]) b('box', x, 0, -2, 0.2, 3, 0.2, '#2563eb', { mat: 'metal' });
        b('box', 3.5, 3, -2, 4.4, 0.2, 0.2, '#2563eb', { mat: 'metal' });
        for (const x of [2.7, 4.3]) b('box', x, 0.6, -2, 0.7, 0.1, 0.4, '#111827');
        // Balancín y arenero
        b('box', 2, 0.4, 3.5, 0.3, 0.15, 4, '#16a34a', { rx: 0.12 });
        b('box', 2, 0, 3.5, 0.4, 0.4, 0.4, '#16a34a');
        b.g('rect', -3.5, 3.5, 4, 3, GC.sand);
        // Escalera del tobogán, cadenas de los columpios y borde del arenero
        for (let k = 0; k < 5; k++) b('box', -3, k * 0.48, -3.15, 1.0, 0.06, 0.25, '#9ca3af', { mat: 'metal' });
        for (const x of [2.45, 2.95, 4.05, 4.55]) b('box', x, 0.7, -2, 0.03, 2.3, 0.03, '#9ca3af', { mat: 'metal' });
        for (const [x, z, ww, dd] of [[-3.5, 1.9, 4.3, 0.2], [-3.5, 5.1, 4.3, 0.2], [-5.6, 3.5, 0.2, 3.2], [-1.4, 3.5, 0.2, 3.2]]) b('box', x, 0, z, ww, 0.3, dd, '#a16207');
        return 7;
    },
    // Parque con caminos, estanque, fuente, cenador, columpios, bancos y arboleda
    park(b, rng, o = {}) {
        const w = o.w || 30, d = o.d || 30;
        b.g('rect', 0, 0, w, d, GC.lawn);
        b.g('rect', 0, 0, 3.2, d, GC.pavingWarm); b.g('rect', 0, 0, w, 3.2, GC.pavingWarm);
        b.g('ring', 0, 0, Math.min(w, d) * 0.55, Math.min(w, d) * 0.55, GC.pavingWarm, { lw: 2.6 });
        A.fountain(sub(b, 0, 0), rng, { r: 7 });
        const qx = w / 4 + 1, qz = d / 4 + 1;
        A.gazebo(sub(b, qx, -qz), rng);
        if (w > 20 && d > 20) A.playground(sub(b, -qx, qz), rng);
        // Estanque con orilla
        b.g('circle', -qx, -qz, Math.min(w / 2 - 3, 12), Math.min(d / 2 - 3, 9), '#7dab55');
        const pr = localRng(b, 7), prx = Math.min(w / 2 - 4, 10) / 2, prz = Math.min(d / 2 - 4, 7) / 2;
        // Agua a la altura del suelo más alto del estanque (en cuesta, si no, queda tapada)
        let py = 0.05;
        if (b.toMap && b.base) for (let u = -1; u <= 1; u += 0.5) for (let v = -1; v <= 1; v += 0.5) {
            const [mx, my] = b.toMap(-qx + u * prx, -qz + v * prz);
            py = Math.max(py, ENV.groundAt(mx, my) - b.base() + 0.1);
        }
        py = Math.min(py, 1.5);
        b('cylc', -qx, py, -qz, prx * 2, 0.2, prz * 2, '#38bdf8', { mat: 'water' });
        for (let k = 0; k < 22; k++) {   // orilla de piedras
            const a = k / 22 * PI * 2, sz = 0.6 + pr() * 0.5;
            b('ico', -qx + Math.sin(a) * (prx + 0.2), py - 0.1, -qz + Math.cos(a) * (prz + 0.2), sz, sz * 0.6, sz, pick(pr, ['#a8a29e', '#9ca3af', '#b9b2a4']), { mat: 'flat' });
        }
        b('box', -qx + prx * 0.6, py + 0.15, -qz, 3.2, 0.12, 1.4, '#8b5a2b');   // embarcadero
        for (const [x, z] of [[0.4, -0.6], [0.4, 0.6], [1.9, -0.6], [1.9, 0.6]]) b('box', -qx + prx * 0.6 - 1.6 + x + 1.4, 0, -qz + z, 0.15, 0.35, 0.15, '#5b3a1e');
        b.g('rect', qx, qz, 6, 6, '#f472b6'); b.g('circle', qx, qz, 4, 4, '#facc15');
        for (const [x, z, a] of [[1.8, d / 2 - 6, -PI / 2], [-1.8, -d / 2 + 6, PI / 2], [w / 2 - 6, -1.8, 0], [-w / 2 + 6, 1.8, PI]]) A.bench(sub(b, x, z, a), rng);
        for (const [x, z] of [[-w / 2 + 2.5, -d / 2 + 2.5], [w / 2 - 2.5, d / 2 - 2.5], [-w / 2 + 2.5, d / 2 - 2.5], [w / 2 - 2.5, -d / 2 + 2.5], [-w / 2 + 2.5, 0], [w / 2 - 2.5, 0], [0, -d / 2 + 2.5], [0, d / 2 - 2.5]])
            A.tree(sub(b, x, z), rng);
        for (const [x, z] of [[2.2, 6], [-2.2, -6], [6, -2.2], [-6, 2.2]]) A.oldLamp(sub(b, x, z), rng);
        // Parterres de flores, papeleras y mesas de merendero (aleatorio propio)
        const fr = localRng(b, 11);
        for (const [x, z] of [[4.3, 4.3], [-4.3, -4.3]]) {
            b.g('circle', x, z, 2.8, 2.8, '#6b4f2e');
            for (let k = 0; k < 7; k++) { const a = k / 7 * PI * 2; b('ico', x + Math.sin(a) * 0.9, 0.15, z + Math.cos(a) * 0.9, 0.8, 0.7, 0.8, pick(fr, ['#ef4444', '#f472b6', '#facc15', '#a855f7', '#fb923c']), { mat: 'flat' }); }
        }
        for (const [x, z] of [[2.2, d / 2 - 4], [-2.2, -d / 2 + 4], [w / 2 - 4, 2.2], [-w / 2 + 4, -2.2]]) A.bin(sub(b, x, z), fr);
        if (w > 20) A.picnic(sub(b, 5.5, d / 2 - 3.5), fr);
        return Math.max(w, d) / 2;
    },
    // Árbol de fiesta en la plaza del pueblo nevado
    festiveTree(b, rng) {
        b('cyl', 0, 0, 0, 1, 1.5, 1, '#7c2d12');
        for (let k = 0; k < 4; k++) b('cone', 0, 1.2 + k * 2.6, 0, 7 - k * 1.5, 4, 7 - k * 1.5, '#14532d');
        for (let k = 0; k < 22; k++) {
            const y = 1.8 + rng() * 9.5, r = (7 - (y - 1.2) / 2.6 * 1.5) / 2 * 0.9 * (1 - ((y - 1.2) % 2.6) / 4 * 0.6), a = rng() * PI * 2;
            b('sphere', Math.sin(a) * r, y, Math.cos(a) * r, 0.5, 0.5, 0.5, pick(rng, ['#ef4444', '#facc15', '#38bdf8', '#f472b6']), { mat: 'neon' });
        }
        b('ico', 0, 12.5, 0, 1.2, 1.2, 1.2, '#fde047', { mat: 'neon' });
        return 4;
    },
    marketStall(b, rng) {
        const c = pick(rng, PAL.awnings);
        b('box', 0, 0, 0, 3.4, 1.0, 1.6, '#8b5a2b');
        for (const [x, z] of [[-1.6, -0.7], [1.6, -0.7], [-1.6, 0.7], [1.6, 0.7]]) b('box', x, 0, z, 0.12, 2.5, 0.12, '#6b4226');
        b('gable', 0, 2.5, 0, 2.2, 0.9, 3.8, c, { mat: 'flat', ry: PI / 2 });   // (cumbrera a lo largo del puesto)
        for (let k = 0; k < 3; k++) b('box', -1 + k, 1.0, 0.2, 0.7, 0.3, 0.7, pick(rng, ['#ef4444', '#f97316', '#84cc16', '#facc15']));
        return 2.2;
    },
    // Salinas: balsas de evaporación pintadas y montañas de sal
    saltworks(b, rng, o = {}) {
        const w = o.w || 30, d = o.d || 20;
        b.g('rect', 0, 0, w, d, '#d6d3d1');
        const nx = Math.max(2, Math.floor(w / 9)), nz = Math.max(1, Math.floor(d / 9));
        for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
            const x = -w / 2 + (i + 0.5) * w / nx, z = -d / 2 + (j + 0.5) * d / nz;
            b.g('rect', x, z, w / nx - 1.2, d / nz - 1.2, pick(rng, [GC.saltPan, '#e0f2fe', '#fce7f3', GC.salt]));
        }
        return Math.max(w, d) / 2;
    },
    saltPile(b, rng) {
        b('cone', 0, 0, 0, 8 + rng() * 3, 4 + rng() * 1.5, 8 + rng() * 3, '#f8fafc', { mat: 'flat' });
        return 5;
    },
    // ===== Instalación del borde del cráter (Socavón Soterrado) =====
    // Cafetería pequeña: caja encalada de azotea plana con una franja de neón y aparato de aire
    craterDiner(b, rng) {
        const [w, d] = b.fit(8, 8);
        const { r } = body(b, rng, w, d, 1, '#f5f5f4', { mat: 'stone', furn: 'shop', winP: 0.8, frame: '#d4d4d8', inner: '#fef3c7', floor: '#78716c', doorColor: '#334155', partition: false, backDoor: false });
        r('box', 0, WALL_H, 0, w + 0.4, 0.45, d + 0.4, '#e7e5e4');
        for (const sd of [-1, 1]) {
            r('box', 0, WALL_H + 0.2, sd * (d / 2 + 0.23), w + 0.5, 0.16, 0.06, '#ec4899', { mat: 'lamp', nr: true });
            r('box', sd * (w / 2 + 0.23), WALL_H + 0.2, 0, 0.06, 0.16, d + 0.5, '#ec4899', { mat: 'lamp', nr: true });
        }
        r('box', 1.6, WALL_H + 0.45, -1.2, 1.6, 0.9, 1.2, '#a1a1aa', { mat: 'metal' });
        return 6;
    },
    // Torre de perforación de celosía: cuatro pies, anillos y cruces, plataforma con barandilla
    // amarilla a media altura y cabina con pluma naranja arriba
    rigTower(b, rng) {
        const H = 16, W = 3, c = '#27272a', y = '#facc15', o = '#c2410c', M = { mat: 'metal' }, MN = { mat: 'metal', nr: true };
        for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b('box', x * W / 2, 0, z * W / 2, 0.3, H, 0.3, c, M);
        for (let h = 2; h < H; h += 2.5) for (const sd of [-1, 1]) {
            b('box', 0, h, sd * W / 2, W, 0.16, 0.16, c, MN);
            b('box', sd * W / 2, h, 0, 0.16, 0.16, W, c, MN);
            b('box', 0, h + 0.1, sd * W / 2, 0.12, 3.0, 0.12, c, { ...MN, rz: sd * 0.72 });
        }
        b('box', 0, 8, 0, W + 2.4, 0.2, W + 2.4, '#3f3f46', M);
        for (const sd of [-1, 1]) {
            b('box', 0, 9, sd * (W / 2 + 1.15), W + 2.4, 0.08, 0.08, y, MN);
            b('box', sd * (W / 2 + 1.15), 9, 0, 0.08, 0.08, W + 2.4, y, MN);
            for (const t of [-1, 1]) b('box', t * (W / 2 + 1.15), 8.2, sd * (W / 2 + 1.15), 0.08, 0.85, 0.08, y, MN);
        }
        b('box', 0, H, 0, W + 0.6, 2.2, W + 0.6, o, M);
        b('box', 0, H + 2.6, -3.2, 0.9, 0.7, 8.5, o, { ...M, rx: -0.4 });
        b('box', 0, H + 0.4, 2.8, 1.4, 1.4, 1.8, '#52525b', M);
        return 3;
    },
    // Letrero redondo de carretera sobre un poste, con una taza
    roadSign(b, rng) {
        b('cyl', 0, 0, 0, 0.35, 5, 0.35, '#3f3f46', { mat: 'metal' });
        b('cylc', 0, 6.4, 0, 4, 0.3, 4, '#f9a8d4', { rx: PI / 2 });
        b('cylc', 0, 6.4, 0.17, 3.3, 0.05, 3.3, '#7c3aed', { rx: PI / 2, mat: 'lamp', nr: true });
        b('box', 0, 5.7, 0.25, 1.4, 1.5, 0.12, '#f8fafc', { nr: true });
        b('box', 0.95, 6.0, 0.25, 0.4, 0.7, 0.1, '#f8fafc', { nr: true });
        b('box', 0, 7.0, 0.27, 1.2, 0.2, 0.08, '#7c2d12', { nr: true });
        return 2;
    },
    // Depósito de gas sobre patas
    gasTank(b, rng) {
        for (const x of [-1, 1]) b('box', x, 0, 0, 0.3, 0.8, 1.2, '#71717a', { mat: 'metal' });
        b('cylc', 0, 1.6, 0, 1.6, 3.6, 1.6, '#f5f5f4', { mat: 'metal', rz: PI / 2 });
        return 2.2;
    },
    longhouse(b, rng) {
        b.fit(8, 12);
        const { r, hollow, attic } = body(b, rng, 8, 12, 1, '#5b3a1e', { mat: 'wood', furn: 'home', frame: '#3f2a1d', inner: '#a16207', floor: '#6b4226', winP: 0.3, doorColor: '#27180e', partition: false, attic: { ridge: 'z', color: '#a16207', thatch: true, trim: '#3f2a1d', verge: 0.6 } });
        if (!attic) gableRoof(r, 0, WALL_H, 0, 9.6, 5.5, 13, '#a16207', { ridge: 'z' });
        for (const z of [-6.6, 6.6]) { const y = attic ? 7 : 8, x = attic ? 0.75 : 1.5; r('box', x, y, z, 0.3, 2.6, 0.3, '#3f2a1d', { rz: 0.78 }); r('box', -x, y, z, 0.3, 2.6, 0.3, '#3f2a1d', { rz: -0.78 }); }
        if (!hollow) b('box', 0, 0, 6.05, 2, 2.6, 0.15, '#27180e');
        for (const z of [-4, 0, 4]) r('cyl', 4.1, 1.6, z, 1.4, 0.15, 1.4, pick(rng, ['#dc2626', '#facc15', '#2563eb']), { rz: PI / 2 });
        return 9;
    },
    // Empalizada circular de troncos con puerta
    palisade(b, rng, o = {}) {
        const r = o.r || 18, n = Math.floor(2 * PI * r / 0.9);
        for (let k = 0; k < n; k++) {
            const a = k / n * PI * 2;
            if (Math.abs(((a - (o.gate ?? 0)) + PI * 3) % (PI * 2) - PI) < 4 / r) continue;
            b('cyl', Math.sin(a) * r, 0, Math.cos(a) * r, 0.85, 4 + (k % 3) * 0.3, 0.85, '#6b4423');
            b('cone', Math.sin(a) * r, 4 + (k % 3) * 0.3, Math.cos(a) * r, 0.85, 0.7, 0.85, '#6b4423');
        }
        return r;
    },
    ship(b, rng) {
        b('box', 0, -0.5, 0, 4.2, 2.4, 14, '#6b4423');
        b('box', 0, -0.5, 8, 2.4, 2.4, 2.4, '#6b4423', { ry: PI / 4 });
        b('box', 0, -0.5, -8, 2.4, 2.4, 2.4, '#6b4423', { ry: PI / 4 });
        b('cyl', 0, 1.9, 0, 0.5, 10, 0.5, '#3f2a1d');
        b('box', 0, 5, 0.3, 7, 5, 0.15, '#f5f5f4');
        b('box', 0, 6.5, 0.32, 7.05, 1.4, 0.15, '#dc2626');
        for (let k = -3; k <= 3; k++) for (const s of [-1, 1]) b('cylc', s * 2.15, 1.3, k * 1.8, 1.2, 0.15, 1.2, pick(rng, ['#dc2626', '#facc15', '#2563eb']), { rz: PI / 2 });
        b('box', 0, 1.2, 9.4, 0.4, 2.4, 0.4, '#3f2a1d', { rx: -0.4 });
        return 9;
    },
    runeStone(b, rng) {
        b('box', 0, 0, 0, 1.5, 2.7, 0.6, '#7d7a74', { rz: 0.04, mat: 'flat' }); b('pyr', -0.1, 2.65, 0, 1.5, 0.8, 0.6, '#7d7a74', { rz: 0.04, mat: 'flat' });
        for (let k = 0, p = null; k < 12; k++) { const a = k * 0.62, r = 0.5 - k * 0.036, q = [Math.cos(a) * r, 1.75 + Math.sin(a) * r, 0.33]; if (p) beam(b, p, q, 0.08, 0.04, '#e0a83a', { mat: 'flat' }); p = q; }   // espiral grabada
        for (let k = 0; k < 4; k++) b('box', -0.42 + k * 0.28, 0.6, 0.32, 0.07, 0.45, 0.04, '#e0a83a', { rz: k % 2 ? 0.45 : -0.25, mat: 'flat', nr: true });
        return 1;
    },
    disco(b, rng) {
        b.fit(24, 16);
        const h = 2 * WALL_H, g0 = b;
        const { r, hollow } = body(b, rng, 24, 16, 2, '#1e1b4b', { mat: 'stone', furn: 'disco', frame: '#312e81', inner: '#312e81', floor: '#18181b', glass: '#e879f9', winP: 0.2, doorColor: '#111827' });
        b = r;
        if (hollow) ring(g0, 24, 16, 0, 0.8, '#312e81', 0.15);
        else b('box', 0, 0, 0, 24.3, 0.8, 16.3, '#312e81');
        for (const [y, col] of [[2.2, '#e879f9'], [4.6, '#22d3ee'], [7.0, '#facc15']]) {
            if (!hollow || y > 3) b('box', 0, y, 8.08, 24.1, 0.35, 0.15, col, { mat: 'neon' });
            b('box', 0, y, -8.08, 24.1, 0.35, 0.15, col, { mat: 'neon' });
            b('box', 12.08, y, 0, 0.15, 0.35, 16.1, col, { mat: 'neon' });
            b('box', -12.08, y, 0, 0.15, 0.35, 16.1, col, { mat: 'neon' });
        }
        b('box', 0, h, 0, 24.4, 0.5, 16.4, '#312e81');
        b('sphere', 0, h + 4, 0, 7, 7, 7, '#e5e7eb', { mat: 'metal' });
        b('cyl', 0, h + 0.5, 0, 0.4, 0.8, 0.4, '#9ca3af');
        for (let k = 0; k < 4; k++) b('box', (k - 1.5) * 5, h + 0.5, -5, 0.25, 14, 0.25, pick(rng, ['#22d3ee', '#e879f9', '#a3e635']), { mat: 'neon', rz: (k - 1.5) * 0.25, rx: -0.3 });
        if (!hollow) b('box', 0, 0, 8.1, 4, 3, 0.2, '#111827');
        b('box', 0, 3.4, 9.1, 10, 1.6, 0.3, '#f472b6', { mat: 'neon' });
        b('box', 0, 3.2, 10, 7, 0.25, 3.6, '#18181b');
        b = g0;
        // Fila de la entrada: postes y cordón
        for (let k = 0; k < 6; k++) b('cyl', 4 + k * 1.4, 0, 11.4, 0.18, 1.0, 0.18, '#facc15', { mat: 'metal' });
        b('box', 7.5, 0.85, 11.4, 7, 0.08, 0.08, '#dc2626');
        b.g('rect', 0, 11.5, 6, 4, '#7f1d1d');
        return 15;
    },
    giantChair(b, rng) {
        const wood = '#a0522d', dark = '#6b4226';
        for (const x of [-6, 6]) for (const z of [-6, 6]) b('box', x, 0, z, 1.8, 12, 1.8, dark);
        for (const x of [-6, 6]) b('box', x, 3, 0, 1.2, 1.2, 12, dark);
        b('box', 0, 12, 0, 15, 1.8, 15, wood);
        b('box', 0, 13.8, -6.6, 15, 16, 1.8, wood);
        for (const x of [-4, 0, 4]) b('box', x, 16, -5.6, 1.2, 10, 0.4, dark);
        b('box', 0, 29.8, -6.6, 16, 1.4, 2.4, dark);
        return 10;
    },
    // Taller de carpintería con caballetes y tablones
    workshop(b, rng) {
        b.fit(12, 8);
        const { r, hollow, attic } = body(b, rng, 12, 8, 1, '#8b5a2b', { mat: 'wood', furn: 'store', attic: { ridge: 'x', color: '#57534e' }, bigDoor: 3.4, frame: '#3f2a1d', inner: '#c8a27a', floor: '#7a4b2a', winP: 0.4, glass: '#fde68a', doorColor: '#3f2a1d', partition: false });
        if (!attic) gableRoof(r, 0, 4, 0, 13, 2.6, 9, '#57534e');
        if (!hollow) {
            b('box', 0, 0, 4.05, 5, 3.4, 0.12, '#3f2a1d');
            b('box', -4, 1.6, 4.05, 1.6, 1.1, 0.1, '#fde68a', { mat: 'glass' });
        }
        for (const x of [-2, 2]) { b('box', x, 0, 7, 0.15, 0.8, 1.2, '#6b4226'); }
        b('box', 0, 0.8, 7, 5, 0.12, 0.4, '#d6a26a');
        for (let k = 0; k < 4; k++) b('box', 7.5, k * 0.25, (k % 2) * 0.2, 1.8, 0.22, 5, '#d6a26a');
        return 8;
    },
    // Fortaleza de sillares grises en la cumbre: muralla por tramos, cuatro torres cuadradas de alturas
    // distintas con tejado de pizarra nevado, portón con rastrillo y torre del homenaje de 4 plantas
    iceCastle(b, rng) {
        const st = '#8d9299', lt = '#9da3ab', dk = '#747a83', slate = '#3a4354', flag = '#2f4b9c', W = 24, wh = 7;
        b.fit(W, W);
        b.g('rect', 0, 3, W - 2, W - 6, '#a9afb7', { tex: 8 });
        b.g('rect', 0, W / 2 + 4, 6, 9, '#a9afb7', { tex: 8 });
        const merlons = (x, y, z, along, len, thick) => { const n = Math.max(2, Math.round(len / 1.7)); for (let k = 0; k < n; k++) { const t = (k + 0.5) / n * len - len / 2; b('box', x + (along ? t : 0), y, z + (along ? 0 : t), along ? 0.9 : thick, 1, along ? thick : 0.9, lt); } };
        // Muralla: cada tramo se rompe por separado
        const seg = (x, z, along) => asProp('castleWall', () => {
            b('box', x, 0, z, along ? 4.02 : 1.6, wh, along ? 1.6 : 4.02, st);
            b('box', x, 0, z, along ? 4.04 : 2, 0.9, along ? 2 : 4.04, dk);
            b('box', x, wh - 0.35, z, along ? 4.04 : 2, 0.4, along ? 2 : 4.04, lt);
            merlons(x, wh, z, along, 4, 1.7);
            b('box', x + (along ? 0 : Math.sign(x) * 0.82), 2.6, z + (along ? Math.sign(z) * 0.82 : 0), along ? 0.3 : 0.06, 1.7, along ? 0.06 : 0.3, '#20242b');
        })();
        for (let k = -1.5; k <= 1.5; k++) { seg(k * 4, -W / 2, true); for (const x of [-W / 2, W / 2]) seg(x, k * 4, false); if (Math.abs(k) > 1) seg(k * 4, W / 2, true); }
        // Torres de las esquinas
        const tower = (x, z, h, s) => asProp('castleTower', () => {
            b('box', x, 0, z, s + 0.7, 1.4, s + 0.7, dk);
            b('box', x, 1.4, z, s, h - 1.4, s, st);
            b('box', x, h - 1, z, s + 0.5, 0.4, s + 0.5, lt);
            b('box', x, h, z, s + 1.1, 1.2, s + 1.1, lt);
            for (const [ox, oz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) b('box', x + ox * (s / 2 + 0.2), h + 1.2, z + oz * (s / 2 + 0.2), 1.1, 1, 1.1, st);
            b('pyr', x, h + 1.2, z, s + 0.6, 6, s + 0.6, slate, { mat: 'flat' });
            b('pyr', x, h + 4.6, z, (s + 0.6) * 0.47, 2.75, (s + 0.6) * 0.47, '#f4f8fd', { mat: 'flat' });
            b('box', x, h + 7, z, 0.12, 2.4, 0.12, '#4b5563', { mat: 'metal' });
            b('box', x + 0.85, h + 8.4, z, 1.6, 0.9, 0.06, flag);
            for (let y = 3.5; y < h - 2; y += 4) for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) b('box', x + ox * (s / 2 + 0.01), y, z + oz * (s / 2 + 0.01), ox ? 0.1 : 0.4, 1.6, ox ? 0.4 : 0.1, '#ffd27a', { mat: 'neon' });
        })();
        tower(-W / 2, -W / 2, 16, 5.6); tower(W / 2, -W / 2, 12, 5); tower(-W / 2, W / 2, 10, 5); tower(W / 2, W / 2, 13, 5);
        // Portón: dos machones, arco y rastrillo levantado
        asProp('castleGate', () => {
            for (const x of [-3.6, 3.6]) { b('box', x, 0, W / 2, 2.2, 9, 3, st); b('box', x, 0, W / 2, 2.7, 1.2, 3.5, dk); b('box', x, 9, W / 2, 2.6, 0.9, 3.4, lt); }
            b('box', 0, 4.8, W / 2, 5.2, 3.6, 2.2, st);
            for (const s of [-1, 1]) b('box', s * 1.95, 3.9, W / 2, 1.5, 1.3, 1.9, st, { rz: s * -0.7 });
            merlons(0, 8.4, W / 2, true, 5, 2.2);
            for (let k = -2; k <= 2; k++) b('box', k * 0.9, 3.8, W / 2 + 0.2, 0.14, 1.4, 0.14, '#3f444d', { mat: 'metal' });
            for (const x of [-3.6, 3.6]) { b('box', x, 3.4, W / 2 + 1.56, 1.2, 4, 0.08, flag); b('pyr', x, 5.9, W / 2 + 1.62, 0.8, 0.8, 0.06, '#f4f8fd', { mat: 'flat' }); b('box', x, 2.4, W / 2 + 1.8, 0.35, 0.5, 0.35, '#ffb347', { mat: 'lamp' }); }
        })();
        // Torre del homenaje
        const { r: k, hollow, roofUnder } = body(sub(b, 0, -2), rng, 16, 12, 4, st, { mat: 'stone', furn: 'castle', inner: '#c9c5bc', floor: '#6b4f36', frame: dk, glass: '#ffd98a', lintel: lt, winP: 0.5, backDoor: false, doorColor: '#4a2f1d' });
        const H = 4 * WALL_H;
        ring(k, 16, 12, 0, 1.2, dk, 0.25);
        for (const y of [WALL_H, 3 * WALL_H]) ring(k, 16, 12, y - 0.2, 0.35, lt, 0.18);
        ring(k, 16, 12, H - 0.5, 0.7, lt, 0.5);
        for (const x of [-8, 8]) for (const z of [-6, 6]) k('box', x, 0, z, 1.3, H + 1.6, 1.3, dk);
        hipRoof(k, 0, H, 0, 15.4, 7, 11.4, slate);
        PROP_ON = roofUnder ? roofUnder(-6, -4, -4, -2) : null;
        try {
            asProp('castleTower', () => {   // torreón de guardia, en una esquina del tejado
                k('box', -5, H, -3, 4.2, 8, 4.2, st, { piece: null }); k('box', -5, H + 8, -3, 5, 1, 5, lt, { piece: null });
                k('pyr', -5, H + 9, -3, 4.8, 6, 4.8, slate, { mat: 'flat', piece: null }); k('pyr', -5, H + 12.4, -3, 2.2, 2.75, 2.2, '#f4f8fd', { mat: 'flat', piece: null });
                for (const [ox, oz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) k('box', -5 + ox * 2.12, H + 4.6, -3 + oz * 2.12, ox ? 0.1 : 0.7, 1.8, ox ? 0.7 : 0.1, '#ffd27a', { mat: 'neon', piece: null });
            })();
        } finally { PROP_ON = null; }
        for (const x of [-3.2, 3.2]) k('box', x, 5.4, 6.22, 1.5, 5.4, 0.08, flag);
        // Patio: braseros y cajas de provisiones
        for (const x of [-7.5, 7.5]) asProp('brazier', () => { b('cyl', x, 0, 8, 0.9, 1, 0.9, dk); b('cone', x, 1, 8, 0.8, 1.2, 0.8, '#ff9d2e', { mat: 'neon' }); })();
        return 18;
    },
    // Autocine: pantalla gigante, filas de coches, altavoces, cabina y bar
    driveInScreen(b, rng) {
        for (const x of [-12, -4, 4, 12]) b('box', x, 0, -0.8, 0.8, 9, 0.8, '#57534e');
        b('box', 0, 5, 0, 30, 13, 0.6, '#f8fafc');
        b('box', 0, 4.7, -0.4, 30.8, 13.6, 0.3, '#27272a');
        b('box', 0, 5.6, 0.31, 28, 11.6, 0.02, '#bfdbfe', { mat: 'neon' });
        return 16;
    },
    snackBar(b, rng) {
        b.fit(12, 8);
        const { r, hollow } = body(b, rng, 12, 8, 1, '#fef3c7', { mat: 'stone', furn: 'snack', winP: 0.8, frame: '#dc2626', doorColor: '#1f2937', partition: false });
        r('box', 0, WALL_H, 0, 12.6, 0.4, 8.6, '#dc2626');
        if (!hollow) b('box', 0, 0.9, 4.05, 7, 1.4, 0.1, '#1f2937', { mat: 'glass' });
        r('box', 0, 2.5, 4.9, 9, 0.15, 1.8, '#dc2626', { rx: -0.2 });
        r('cylc', 0, 6, 0, 3, 0.4, 3, '#facc15', { mat: 'neon', rx: PI / 2 });
        r('box', 0, 4, 0, 0.3, 2, 0.3, '#57534e');
        r('box', 3, WALL_H + 0.4, -1.5, 2.4, 1.6, 2, '#1f2937'); // cabina del proyector
        r('box', 3, WALL_H + 1.2, -2.55, 0.8, 0.6, 0.1, '#fef9c3', { mat: 'lamp' });
        return 6;
    },
    gasStation(b, rng) {
        b.fit(12, 8, 0, -12);
        b('box', 0, 5.2, 0, 16, 0.8, 10, '#f8fafc');
        b('box', 0, 5.3, 0, 16.1, 0.45, 10.1, '#dc2626');
        for (const x of [-6, 6]) for (const z of [-3.5, 3.5]) b('cyl', x, 0, z, 0.5, 5.2, 0.5, '#e5e7eb');
        for (const x of [-4, 0, 4]) { b('box', x, 0, 0, 1, 1.7, 0.7, '#ef4444'); b('box', x, 0, 0, 1.6, 0.25, 4, '#9ca3af'); b('box', x, 1.2, 0.36, 0.6, 0.35, 0.02, '#a3e635', { mat: 'neon' }); }
        b.g('rect', 0, 0, 22, 16, GC.paving);
        b.g('rect', 0, -11, 14, 10, GC.pavingDark);
        const { r: t, hollow } = body(sub(b, 0, -12), rng, 12, 8, 1, '#fef3c7', { mat: 'stone', furn: 'gas', winP: 0.9, frame: '#e5e7eb', doorColor: '#1f2937', partition: false });
        if (!hollow) b('box', 0, 0.3, -7.95, 8, 2.6, 0.12, PAL.glass, { mat: 'glass' });
        t('box', 0, WALL_H, 3.7, 8, 1.2, 0.4, '#f43f5e', { mat: 'neon' });
        t('box', 0, WALL_H, 0, 12.4, 0.35, 8.4, '#dc2626');
        b('cyl', 10, 0, 6, 0.4, 9, 0.4, '#9ca3af');
        b('box', 10, 9, 6, 3, 2, 0.4, '#facc15', { mat: 'neon' });
        b('box', 10, 8.3, 6, 3.2, 0.5, 0.42, '#111827');
        b('box', -7.5, 0, -11, 1, 1.6, 1.2, '#38bdf8'); // máquina de hielo
        return 14;
    },
    billboard(b, rng, o = {}) {
        for (const x of [-4, 4]) b('box', x, 0, 0, 0.5, 6, 0.5, '#57534e', { mat: 'metal' });
        b('box', 0, 6, 0, 12, 5, 0.4, '#111827');
        b('box', 0, 6.3, 0.21, 11.4, 4.4, 0.05, o.color || pick(rng, ['#f97316', '#0ea5e9', '#a3e635', '#f43f5e']), { mat: 'neon' });
        b('box', 0, 7.5, 0.25, 7, 1, 0.03, '#f8fafc', { mat: 'neon' });
        return 6;
    },
    motel(b, rng) {
        // En L: bloque de 8×2 casillas y ala de 2×7 casillas, ambos de 2 plantas
        const wall = '#fca5a5', h = 2 * WALL_H;
        b.fit(40, 28, -4, 10);
        const MO = { mat: 'stone', furn: 'motel', backDoor: false, frame: '#f8fafc', doorColor: '#0ea5e9' };
        const { r: m, hollow } = body(b, rng, 32, 8, 2, wall, { ...MO, noSides: true });
        if (hollow) {
            // Ala (2×5 casillas) girada hacia el patio y esquina maciza que cierra la L
            const { r: a } = body(sub(b, -20, 14, PI / 2), rng, 20, 8, 2, wall, MO);
            a('box', 0, h, 0, 20.4, 0.5, 8.4, '#7f1d1d');
            b('box', -20, 0, 0, 8, h, 8, wall);
            b('box', -20, h, 0, 8.4, 0.5, 8.4, '#7f1d1d');
            b('box', -14.9, WALL_H, 14, 2.2, 0.3, 20, '#e7e5e4');
        } else {
            b('box', -20, 0, 10, 8, h, 28, wall);
            b('box', -20, h, 10, 8.4, 0.5, 28.4, '#7f1d1d');
            b('box', -14.9, WALL_H, 10, 2.2, 0.3, 28, '#e7e5e4');
        }
        m('box', 0, h, 0, 32.4, 0.5, 8.4, '#7f1d1d');
        m('box', 0, WALL_H, 5.1, 32, 0.3, 2.2, '#e7e5e4');
        m('box', 0, WALL_H + 0.3, 6.15, 32, 1.0, 0.06, '#334155', { mat: 'metal' });
        if (!hollow) {
            for (let i = 0; i < 7; i++) for (let f = 0; f < 2; f++) {
                b('box', -13 + i * 4.3, f * WALL_H, 4.05, 1.2, 2.3, 0.15, pick(rng, ['#0ea5e9', '#14b8a6', '#f59e0b']));
                b('box', -11.8 + i * 4.3, f * WALL_H + 1.2, 4.05, 1.4, 1.0, 0.1, PAL.glass, { mat: 'glass' });
            }
            for (let i = 0; i < 5; i++) for (let f = 0; f < 2; f++) b('box', -15.95, f * WALL_H, 6 + i * 4.4, 0.15, 2.3, 1.2, pick(rng, ['#0ea5e9', '#14b8a6', '#f59e0b']));
        }
        b.g('rect', 2, 15, 16, 10, GC.poolDeck);
        b('box', 2, 0.02, 15, 11, 0.25, 5.5, '#38bdf8', { mat: 'water' });
        b('cyl', 14, 0, 12, 0.5, 11, 0.5, '#9ca3af');
        b('box', 14, 11, 12, 6, 2.6, 0.5, '#f43f5e', { mat: 'neon' });
        b('box', 14, 10.2, 12, 6.4, 0.8, 0.55, '#111827');
        b('box', 14, 13.8, 12, 2.6, 1.2, 0.4, '#facc15', { mat: 'neon' });
        b('box', 12, 0, 5.6, 1.2, 1.9, 0.8, '#ef4444'); // máquina expendedora
        b('box', 13.4, 0, 5.6, 1.2, 1.9, 0.8, '#2563eb');
        b.g('rect', 0, 9.5, 32, 3, GC.sidewalk);
        return 22;
    },
    // Campo de fútbol: líneas pintadas, porterías, gradas, focos y vestuarios
    pitch(b, rng) {
        // Pabellón cubierto: nave de ladrillo blanco con cubierta curva de chapa sobre cerchas, pista de césped con su valla
        // de carteles, grada, banquillos y, al fondo, los vestuarios con una galería encima. Todo en la cuadrícula
        b.fit(16, 8, 0, -32);
        // (antes aquí había un campo al aire libre con una caseta de vestuarios: se hace en vacío para gastar el mismo
        // azar del pueblo y que lo que viene detrás salga igual)
        if (MAP) {
            const p0 = MAP.pieces.length, i0 = MAP.indoor.length, mute = Object.assign(() => {}, b), props = PROPS ? PROPS.length : 0;
            body(sub(mute, 0, -32), rng, 16, 8, 1, '#e7e5e4', { mat: 'stone', furn: 'sport', frame: '#1e3a8a', doorColor: '#1e3a8a', partition: false });
            MAP.pieces.length = p0; MAP.indoor.length = i0; if (PROPS) PROPS.length = props;
        }
        const W = 40, D = 52, blue = '#2f6fb5', orange = '#e07b2c', white = '#eef0ee', grey = '#b9bec4', lr = localRng(b, 83);
        const HIGH = { w: 3, z0: 1.3, z1: 3.1, win: true, nx: 4, ny: 2 }, TALL = { w: 1.4, z0: 1.7, z1: 3.75, win: true, nx: 2, ny: 3 }, TALL2 = { ...TALL, z0: 0.3, z1: 2.9 };
        // Casillas: x de 0 a 9, z de 0 a 12. Vestuarios en las filas 0 y 1; pista, columnas 1-7 y filas 3-11; grada, columna 9
        const gate = (i) => i === 2 || i === 6, walls = [], fences = [];
        for (let i = 0; i < 10; i++) walls.push([i, 1, 'z', { 2: blue, 5: grey, 7: orange }[i] || null]);
        for (const i of [3, 5]) for (const j of [0, 1]) walls.push([i, j, 'x', null]);
        for (let j = 3; j <= 11; j++) if (j !== 7) fences.push([0, j, 'x'], [7, j, 'x']);
        for (let i = 1; i <= 7; i++) if (!gate(i)) fences.push([i, 2, 'z'], [i, 11, 'z']);
        const seat = (i, j) => i === 9 && j >= 4 && j <= 10, goal = (i, j) => i === 4 && (j === 3 || j === 11), dug = (i, j) => i === 0 && (j === 5 || j === 9);
        const hb = sub(b, 0, 2);
        const info = body(hb, lr, W, D, 2, white, { mat: 'stone', furn: 'sport', furnP: 1, inner: '#e9ebe8', floor: '#8d949c', frame: '#4b5563', glass: '#cfe6f2', corner: '#cfd3d2', doorColor: blue, bigDoor: 3.6, door: 6, partition: false,
            arch: { rise: 4, color: '#566069', trim: '#3a424b', truss: '#7f8a94', lamp: true },
            nave: { slab: (i, j) => j < 2, stair: [[4, 0], [5, 0]], back: 5, walls, fences, furn: (i, j, f) => f === 0 && j === 0 && i !== 5 && i !== 4,
                window: (face, k, f) => (face === 0 ? (k === 6 ? null : f ? TALL2 : TALL) : face === 1 ? (f && k % 2 ? HIGH : null) : f && k > 1 ? HIGH : null),
                floor: (i, j, lv) => (lv || j < 2 ? null : i >= 1 && i <= 7 && j >= 3 && j <= 11 ? (j % 2 ? '#4c9f43' : '#59b04e') : '#7d848c'),
                full: (i, j, f) => f === 0 && (seat(i, j) || goal(i, j) || (j === 1 && (i === 0 || i === 9))), aside: (i, j, f) => (f === 0 && dug(i, j) ? [0.9, 0] : null) } });
        b.g('rect', 0, 31, 24, 6, GC.paving);
        if (!info.hollow) { hb('box', 0, 8, 0, W, 1, D, '#566069', { mat: 'metal' }); return 32; }
        const s = info.r, on = (x, z) => ({ nr: true, piece: info.floorAt(x, z, 0) });
        const solid = (x, z, fn, lv = 0) => { PROP_ON = [info.floorAt(x, z, lv)].filter(Boolean); try { asProp('mueble', fn)(); } finally { PROP_ON = null; } };
        // Franjas azul y naranja por dentro y por fuera
        for (const [face, n] of [[0, 10], [1, 10], [2, 13], [3, 13]]) for (let k = 0; k < n; k++) {
            if ((face === 0 && k === 6) || (face === 1 && k === 5)) continue;
            const t = -n * 2 + (k + 0.5) * CELL, sg = face % 2 ? -1 : 1, e = (face < 2 ? D : W) / 2;
            const piece = face < 2 ? info.wallAt(t, 1, sg * e) : info.wallAt(sg * e, 1, t);
            for (const o of [0.17, -0.17]) for (const [y, h, c] of [[0.85, 0.36, blue], [1.27, 0.15, orange]]) {
                if (o < 0 && (face === 1 || (face > 1 && k < 2))) continue;   // (en los vestuarios, no)
                face < 2 ? s('box', t, y, sg * (e + o), CELL, h, 0.04, c, { nr: true, piece, mat: 'flat' }) : s('box', sg * (e + o), y, t, 0.04, h, CELL, c, { nr: true, piece, mat: 'flat' });
            }
        }
        // Líneas de la pista (centro en (-2, 4)), por casillas: caen con su trozo de suelo
        const px = -2, pz = 4, Y = 0.205, lh = 0.02;
        const line = (x0, z0, x1, z1) => {
            const v = Math.abs(x1 - x0) < 1e-6, a0 = Math.min(v ? z0 : x0, v ? z1 : x1), a1 = Math.max(v ? z0 : x0, v ? z1 : x1);
            for (let a = a0; a < a1 - 0.01;) {
                const n = Math.min(a1, (Math.floor(a / CELL + 1e-6) + 1) * CELL), m = (a + n) / 2;
                v ? s('box', x0, Y, m, 0.14, lh, n - a, '#f8fafc', { ...on(x0, m), mat: 'flat' }) : s('box', m, Y, z0, n - a, lh, 0.14, '#f8fafc', { ...on(m, z0), mat: 'flat' });
                a = n;
            }
        };
        const arc = (cx, cz, r, a0, a1, n) => { for (let k = 0; k < n; k++) { const a = a0 + (a1 - a0) * (k + 0.5) / n, x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r; s('box', x, Y, z, 0.14, lh, Math.abs(a1 - a0) * r / n + 0.05, '#f8fafc', { ...on(x, z), mat: 'flat', ry: -a }); } };
        const gx = 12.6, gz = 15.4;
        line(px - gx, pz - gz, px + gx, pz - gz); line(px - gx, pz + gz, px + gx, pz + gz); line(px - gx, pz - gz, px - gx, pz + gz); line(px + gx, pz - gz, px + gx, pz + gz);
        line(px - gx, pz, px + gx, pz); arc(px, pz, 4.2, 0, PI * 2, 28); s('box', px, Y, pz, 0.4, lh, 0.4, '#f8fafc', { ...on(px, pz + 0.1), mat: 'flat' });
        for (const e of [-1, 1]) {
            arc(px, pz + e * gz, 7, e > 0 ? PI : 0, e > 0 ? PI * 2 : PI, 18);
            // Portería: postes, larguero y red de cuerda
            const z = pz + e * gz, G = { mat: 'metal' };
            solid(px, z + e, () => {
                for (const x of [-3, 3]) { s('box', px + x, 0.2, z, 0.16, 2.6, 0.16, '#f8fafc', G); s('box', px + x, 0.2, z + e * 1.3, 0.08, 2, 0.08, '#cbd5e1', G); s('box', px + x, 0.2, z + e * 0.65, 0.08, 0.08, 1.3, '#cbd5e1', G); }
                s('box', px, 2.8, z, 6.16, 0.16, 0.16, '#f8fafc', G); s('box', px, 0.2, z + e * 1.3, 6, 0.08, 0.08, '#cbd5e1', G);
                for (let k = 1; k < 15; k++) s('box', px - 3 + k * 0.4, 0.2, z + e * 1.3, 0.03, 2, 0.03, '#e8ebee');
                for (let k = 1; k < 6; k++) s('box', px, 0.2 + k * 0.4, z + e * 1.3, 6, 0.03, 0.03, '#e8ebee');
            });
            for (let k = 0; k < 15; k++) s('box', px - 3 + k * 0.43, 2.45, z + e * 0.65, 0.03, 0.03, 1.45, '#e8ebee', { ...on(px, z + e), rx: e * 0.43 });
        }
        // Valla baja con carteles de marcas inventadas, a tramos de una casilla
        const FONT = { P: '111101111100100', I: '010010010010010', A: '010101111101101', S: '111100111001111', G: '111100101101111', O: '111101101101111', L: '100100100100111', Z: '111001010100111', C: '111100100100111', H: '101101111101101', U: '101101101101111', T: '111010010010010', M: '101111111101101', R: '110101110101101', N: '111101101101101', E: '111100110100111' };
        const word = (t, x, z, ry, y, c) => {   // letras de 3 × 5 puntos, uniendo los de una misma columna
            const u = Math.min(0.13, 3.3 / (t.length * 4)), q = sub(s, x, z, ry, y);
            [...t].forEach((ch, n) => { for (let i = 0; i < 3; i++) for (let j = 0; j < 5; j++) {
                if (FONT[ch][j * 3 + i] !== '1' || (j && FONT[ch][j * 3 - 3 + i] === '1')) continue;
                let h = 1; while (j + h < 5 && FONT[ch][(j + h) * 3 + i] === '1') h++;
                q('box', (n * 4 + i - (t.length * 4 - 2) / 2) * u, (5 - j - h) * u, 0, u, h * u, 0.03, c);
            } });
        };
        const ADS = [['PIPAS', '#f4c430', '#7a1f1f'], ['GOLAZO', '#1f4f8f', '#f8fafc'], ['CHUT', '#e07b2c', '#ffffff'], ['PISTA', '#1f7a5a', '#fef3c7'], ['TURRON', '#6b2f7a', '#fde68a']];
        let ad = 0;
        for (const [i, j, ax] of fences) {
            const cx = -W / 2 + (i + 0.5) * CELL, cz = -D / 2 + (j + 0.5) * CELL, v = ax === 'x', x = v ? cx + 2 : cx, z = v ? cz : cz + 2, [t, bg, fg] = ADS[ad++ % ADS.length];
            const into = v ? (i === 0 ? 1 : -1) : (j === 2 ? 1 : -1), ry = v ? into * PI / 2 : into > 0 ? 0 : PI;
            solid(cx, cz, () => {
                const q = sub(s, x, z, ry);
                q('box', 0, 0.2, 0, CELL, 1.0, 0.22, grey); q('box', 0, 1.2, 0, CELL, 0.08, 0.32, '#8b929a');
                q('box', 0, 0.3, 0.13, CELL - 0.24, 0.8, 0.05, bg);
                word(t, x + (v ? into * 0.17 : 0), z + (v ? 0 : into * 0.17), ry, 0.38, fg);
            });
        }
        // Grada: cuatro peldaños por tramo, con asientos rojos y azules y barandilla
        for (let j = 4; j <= 10; j++) solid(18, -D / 2 + (j + 0.5) * CELL, () => {
            const z = -D / 2 + (j + 0.5) * CELL, c = j % 2 ? '#c23a34' : '#2f5fae';
            for (let r = 0; r < 4; r++) {
                s('box', 16.55 + r * 0.9, 0.2, z, 0.9, 0.5 + r * 0.5, CELL, '#a9afb5');
                for (let k = 0; k < 5; k++) { const sz = z - 1.6 + k * 0.8; s('box', 16.75 + r * 0.9, 0.7 + r * 0.5, sz, 0.42, 0.1, 0.6, c); s('box', 16.95 + r * 0.9, 0.78 + r * 0.5, sz, 0.08, 0.36, 0.6, shade(c, 0.86)); }
            }
        });
        // Banquillos cubiertos
        for (const j of [5, 9]) { const z = -D / 2 + (j + 0.5) * CELL, c = j === 5 ? blue : orange; solid(-18, z, () => {
            s('box', -19.75, 0.2, z, 0.1, 2.1, 3.6, c); s('box', -19.3, 2.2, z, 1.1, 0.12, 3.8, c);
            for (const e of [-1, 1]) s('box', -19.3, 0.2, z + e * 1.8, 0.9, 2.0, 0.08, '#d7e3ea');
            for (let k = 0; k < 4; k++) { s('box', -19.35, 0.55, z - 1.2 + k * 0.8, 0.5, 0.12, 0.6, '#f1f5f9'); s('box', -19.62, 0.67, z - 1.2 + k * 0.8, 0.08, 0.6, 0.6, '#f1f5f9'); }
        }); }
        // Galería sobre los vestuarios: antepecho y rótulo; marcador en el testero de la entrada
        for (let i = 0; i < 10; i++) solid(-W / 2 + (i + 0.5) * CELL, -19, () => {
            const x = -W / 2 + (i + 0.5) * CELL;
            s('box', x, 4.2, -18.1, CELL, 0.9, 0.12, i % 2 ? white : '#dfe3e2'); s('box', x, 5.1, -18.1, CELL, 0.1, 0.2, i < 5 ? blue : orange);
        }, 1);
        for (let i = 0; i < 10; i++) s('box', -W / 2 + (i + 0.5) * CELL, 3.62, -17.86, CELL, 0.5, 0.06, i < 5 ? blue : orange, { nr: true, mat: 'flat', piece: info.floorAt(-W / 2 + (i + 0.5) * CELL, -19, 1) });
        { const piece = info.wallAt(4, 6, D / 2), T = { nr: true, piece };
            s('box', 6, 4.4, D / 2 - 0.32, 5.4, 2.2, 0.3, '#1b2027', T); s('box', 6, 4.55, D / 2 - 0.5, 5.1, 1.9, 0.05, '#2b323c', T);
            for (const [x, c] of [[4.6, '#fbbf24'], [7.4, '#fbbf24']]) for (const [dx, dy, w2, h2] of [[0, 0, 0.9, 0.14], [0, 1.26, 0.9, 0.14], [-0.4, 0, 0.14, 1.4], [0.4, 0, 0.14, 1.4]]) s('box', x + dx, 4.8 + dy, D / 2 - 0.55, w2, h2, 0.05, c, { ...T, mat: 'neon' });
            for (const y of [5.15, 5.75]) s('box', 6, y, D / 2 - 0.55, 0.16, 0.16, 0.05, '#ef4444', { ...T, mat: 'neon' }); }
        // Bancos largos de vestuario y un par de balones
        for (const x of [-17.6, 17.6]) solid(x, -20, () => { s('box', x, 0.55, -20.2, 0.6, 0.12, 3, '#b07a45'); for (const e of [-1, 1]) s('box', x, 0.2, -20.2 + e * 1.2, 0.5, 0.36, 0.1, '#4b5563', { mat: 'metal' }); });
        for (const x of [-15, -13, -6, 6, 13, 15]) solid(x, -19, () => {
            const D3 = FURN_DIMS.taquillas; CUR_MDL = 'taquillas:' + (x < 0 ? 0 : 1); CUR_MDLK = 0.9;
            try { s('box', x, 0.2, -18.55, D3[0] * 0.9, D3[1] * 0.9, D3[2] * 0.9, '#a8a29e', { ry: PI }); } finally { CUR_MDL = null; CUR_MDLK = 1; }
        });
        for (const [x, z] of [[px, pz], [-9, 14], [-17, 23]]) s('sphere', x, 0.4, z, 0.42, 0.42, 0.42, '#f8fafc', on(x, z + 0.1));
        // Fuera: pilastras, marquesina de la entrada y rótulo con un balón
        for (let j = 0; j <= 13; j++) if (j % 2 === 0 || j === 13) for (const e of [-1, 1]) for (const f of [0, 1]) s('box', e * (W / 2 + 0.32), f * 4, clamp(-D / 2 + j * CELL, -D / 2 + 0.3, D / 2 - 0.3), 0.5, f ? 3.6 : 4, 0.7, '#cfd3d2');
        s('box', 6, 3.75, D / 2 + 1.5, 7, 0.25, 3, blue); s('box', 6, 3.68, D / 2 + 3.02, 7.1, 0.4, 0.1, orange);
        for (const e of [-1, 1]) s('box', 6 + e * 3.2, 0, D / 2 + 2.8, 0.22, 3.75, 0.22, '#9ca3af', { mat: 'metal' });
        const sT = { nr: true, piece: info.wallAt(-6, 6, D / 2) };
        s('box', -6, 4.6, D / 2 + 0.3, 11, 2.4, 0.3, '#1f4f8f', sT); s('box', -6, 4.5, D / 2 + 0.34, 11.3, 0.12, 0.4, orange, sT);
        { const q = sub(s, -4.6, D / 2 + 0.5, 0, 4.98), u = 0.3; [...'GOLAZO'].forEach((ch, n) => { for (let i = 0; i < 3; i++) for (let j = 0; j < 5; j++) if (FONT[ch][j * 3 + i] === '1') q('box', (n * 4 + i - 11) * u, (4 - j) * u, 0, u, u, 0.12, '#fff7e0', { ...sT, mat: 'neon' }); }); }
        s('cylc', -10.2, 5.8, D / 2 + 0.5, 1.7, 0.12, 1.7, '#f8fafc', { ...sT, rx: PI / 2 }); s('cylc', -10.2, 5.8, D / 2 + 0.58, 0.6, 0.1, 0.6, '#1b2027', { ...sT, rx: PI / 2 });
        return 32;
    },
    grandstand(b, rng, o = {}) {
        const L = o.l || 40;
        for (let r = 0; r < 6; r++) b('box', 0, 0, -r * 1.8, L, 1.2 + r * 1.2, 1.8, r % 2 ? '#e5e7eb' : '#dc2626');
        b('box', 0, 9.5, -5, L + 1, 0.4, 12, '#475569');
        for (const x of [-L / 2 + 0.5, 0, L / 2 - 0.5]) b('box', x, 0, -10.5, 0.6, 9.5, 0.6, '#9ca3af', { mat: 'metal' });
        b('box', 0, 9.9, 0.8, L * 0.4, 1.6, 0.3, '#facc15', { mat: 'neon' });
        return L / 2 + 1;
    },
    pitGarages(b, rng, o = {}) {
        // Un box por casilla (4 m) y una planta; palco de control de cristal encima
        const n = o.n || 6, w = n * CELL, d = 3 * CELL;
        b.fit(w, d);
        const { r, hollow, doorX } = body(b, rng, w, d, 1, '#e5e7eb', { mat: 'metal', furn: 'store', bigDoor: 3.4, winP: 0.2, frontOnly: true, partition: false, frame: '#64748b', inner: '#d1d5db', floor: '#6b7280', doorColor: '#475569' });
        for (let i = 0; i < n; i++) {
            const x = -w / 2 + CELL / 2 + i * CELL;
            const c = pick(rng, ['#dc2626', '#1d4ed8', '#111827', '#f59e0b', '#16a34a']);
            if (!hollow || Math.abs(x - doorX) > 0.1) b('box', x, 0, d / 2 + 0.05, 3.2, 3.2, 0.15, c);
            b('box', x, 3.3, d / 2 + 0.06, 2.6, 0.5, 0.06, pick(rng, PAL.signs), { mat: 'neon' });
        }
        r('box', 0, WALL_H, 0, w + 0.4, 0.3, d + 0.4, '#475569');
        const cw = 2 * CELL * Math.max(1, Math.floor(n / 4)), cx = n % 2 ? CELL / 2 : 0;
        r('box', cx, WALL_H, -CELL / 2, cw, WALL_H, 2 * CELL, PAL.glass, { mat: 'glass' }); // palco de control
        r('box', cx, 2 * WALL_H, -CELL / 2, cw + 0.6, 0.3, 2 * CELL + 0.6, '#334155');
        b.g('rect', 0, 9, w, 8, GC.asphalt);
        return w / 2 + 1;
    },
    startGantry(b, rng) {
        for (const x of [-8, 8]) b('box', x, 0, 0, 0.8, 8, 0.8, '#f8fafc', { mat: 'metal' });
        b('box', 0, 7, 0, 17, 1.6, 0.8, '#111827');
        for (let k = 0; k < 5; k++) b('cylc', -4 + k * 2, 7.8, 0.42, 0.8, 0.1, 0.8, '#ef4444', { mat: 'neon', rx: PI / 2 });
        for (let k = 0; k < 8; k++) b.g('rect', -7 + k * 2, 0, 1, 1, k % 2 ? '#111827' : '#f8fafc');
        for (let k = 0; k < 8; k++) b.g('rect', -7 + k * 2, 1, 1, 1, k % 2 ? '#f8fafc' : '#111827');
        return 9;
    },
    raceCar(b, rng, o = {}) {
        const c = o.color || pick(rng, ['#dc2626', '#2563eb', '#facc15', '#16a34a', '#f97316']);
        b('box', 0, 0.25, 0, 1.6, 0.6, 4.6, c);
        b('box', 0, 0.85, -0.3, 0.8, 0.5, 1.2, '#111827');
        b('box', 0, 0.3, 2.5, 2, 0.08, 0.6, c);
        b('box', 0, 1.0, -2.2, 1.9, 0.08, 0.6, c);
        for (const x of [-0.95, 0.95]) for (const z of [-1.5, 1.5]) b('cylc', x, 0.35, z, 0.4, 0.7, 0.7, '#111827', { rz: PI / 2 });
        return 2.5;
    },
    tireWall(b, rng, o = {}) {
        const n = o.n || 8;
        for (let k = 0; k < n; k++) for (let l = 0; l < 3; l++) b('cyl', (k - n / 2) * 0.9, l * 0.35, 0, 0.85, 0.33, 0.85, l % 2 ? '#f8fafc' : '#dc2626');
        return n * 0.45;
    },
    // Letrero redondo de camping: tienda de campaña, luna y pinos sobre fondo azul noche
    campSign(b, rng) {
        for (const x of [-1.6, 1.6]) b('box', x, 0, 0, 0.5, 8, 0.5, '#6b4226');
        b('cylc', 0, 9, 0, 7, 0.5, 7, '#f1e4c6', { rx: PI / 2 });
        for (const s of [-1, 1]) {
            const at = (type, x, y, w, h, c, o = {}) => b(type, x * s, y, s * (0.3 + (o.k || 0)), w, h, 0.08, c, { mat: 'flat', ...o });
            b('cylc', 0, 9, s * 0.26, 6.2, 0.08, 6.2, '#24407a', { rx: PI / 2 });
            at('gable', -0.4, 7.6, 3.4, 2.6, '#f28c28', { k: 0.05 }); at('gable', -0.4, 7.6, 1.2, 1.7, '#3a2415', { k: 0.1 });
            at('gable', 1.9, 7.6, 1.1, 2.8, '#3f9a44', { k: 0.03 }); b('cylc', 1.2 * s, 10.9, s * 0.34, 1, 0.08, 1, '#ffe9a8', { rx: PI / 2, mat: 'neon' });
            b('box', 0, 7, s * 0.34, 5, 0.6, 0.1, '#6b4226');
        }
        return 3;
    },
    // Guirnalda de luces entre dos postes (a lo largo de x, len metros)
    lightString(b, rng, o = {}) {
        const len = o.len || 15, H = 4.6, n = 12, cols = ['#ffd45c', '#ff7a59', '#6fd3ff', '#b6f36a'], sag = (t) => H - 1.3 * 4 * t * (1 - t);
        for (const x of [-len / 2, len / 2]) b('box', x, 0, 0, 0.28, H + 0.2, 0.28, '#6b4226');
        for (let k = 0; k < n; k++) {
            const t0 = k / n, t1 = (k + 1) / n, y0 = sag(t0), y1 = sag(t1), dx = len / n;
            b('box', -len / 2 + (k + 0.5) * dx, (y0 + y1) / 2, 0, Math.hypot(dx, y1 - y0), 0.05, 0.05, '#2b2f36', { rz: Math.atan2(y1 - y0, dx) });
            if (k) b('sphere', -len / 2 + k * dx, y0 - 0.2, 0, 0.42, 0.5, 0.42, cols[k % 4], { mat: 'neon' });
        }
        return 0;
    },
    caravan(b, rng) {
        const c = pick(rng, ['#0ea5e9', '#f97316', '#84cc16', '#e11d48', '#a855f7', '#14b8a6']);
        b('box', 0, 0.6, 0, 3, 2.8, 7.5, '#f1f5f9');
        b('box', 0, 1.6, 0, 3.05, 0.5, 7.55, c);
        b('box', 0, 0, 0, 2.6, 0.6, 2, '#111827');
        b('box', 1.55, 1.6, 1.5, 0.1, 1.0, 1.6, PAL.glass, { mat: 'glass' });
        b('box', 1.55, 0.6, -1.4, 0.1, 2.1, 0.9, '#64748b');
        b('box', 3.2, 2.9, -0.5, 3.4, 0.1, 4.6, c, { rz: -0.15 });
        for (const z of [-2.6, 1.6]) b('box', 4.8, 0, z, 0.1, 2.6, 0.1, '#e5e7eb', { mat: 'metal' });
        b('box', 1.9, 0, -1.4, 0.8, 0.3, 1.0, '#a8a29e');
        b('cyl', -1.0, 0, 4.2, 0.4, 0.9, 0.4, '#e11d48', { mat: 'metal' });
        b.g('rect', 3.2, -0.5, 3.4, 4.6, pick(rng, ['#f59e0b', '#16a34a', '#2563eb']));
        A.picnic(sub(b, 3.4, -0.5, PI / 2), rng);
        return 5;
    },
    darkManor(b, rng) {
        // Planta baja de 6×3 casillas, planta alta de 4×2 y torre de 1×1 casillas y 2 plantas más
        b.fit(24, 12);
        const H = WALL_H;
        const { r, hollow } = body(b, rng, 24, 12, 1, '#27272a', { mat: 'stone', furn: 'home', winP: 0.85, glass: '#38bdf8', frame: '#18181b', inner: '#3f3f46', floor: '#27272a', doorColor: '#111827' });
        if (!hollow) b('box', 0, 0.4, 6.05, 20, 3.2, 0.12, '#38bdf8', { mat: 'glass' });
        r('box', 0, H, 0, 26, 0.3, 14, '#18181b');
        r('box', 4, H, 2, 16, H, 8, '#3f3f46');
        r('box', 4, H + 0.4, 6.05, 14, 3.2, 0.12, '#38bdf8', { mat: 'glass' });
        r('box', 4, 2 * H, 2, 18, 0.4, 10, '#18181b');
        r('box', -10, H, -4, CELL, 2 * H, CELL, '#3f3f46');
        r('box', -10, 3 * H, -4, 4.6, 0.4, 4.6, '#18181b');
        for (let k = 0; k < 3; k++) b('box', -6 + k * 6, 0.2, 6.9, 0.15, 3.6, 0.15, '#71717a', { mat: 'metal' });
        r('box', 0, H + 0.2, 7.1, 24, 0.12, 0.12, '#fde047', { mat: 'lamp' });
        b.g('rect', -6, 14, 14, 8, '#3f3f46');
        b('box', -6, 0.02, 14, 11, 0.25, 5, '#0ea5e9', { mat: 'water' });
        b('box', 14, 0, -1, 1.2, 0.8, 9, '#18181b'); // rampa del garaje
        b('box', 14, -0.3, 4, 6, 3.4, 0.2, '#111827');
        b.g('rect', 14, 9, 6, 12, '#27272a');
        b('box', 8, 0, 13, 1.6, 4.5, 1.6, '#52525b'); // escultura
        b('box', 8, 4.5, 13, 3.6, 0.8, 0.8, '#fde047', { mat: 'neon' });
        return 15;
    },
    tomatoDiner(b, rng) {
        b.fit(16, 12);
        const H = WALL_H;
        const { r, hollow, roofUnder } = body(b, rng, 16, 12, 1, '#fef3c7', { mat: 'stone', furn: 'snack', winP: 0.9, frame: '#16a34a', doorColor: '#dc2626' });
        if (!hollow) b('box', 0, 0.4, 6.05, 11, 2.6, 0.12, PAL.glass, { mat: 'glass' });
        ring(r, 16, 12, 0, 0.7, '#0f766e', 0.1);
        r('box', 0, H, 0, 16.4, 0.6, 12.4, '#0e7490');
        for (let i = 0; i < 6; i++) r('box', -6.5 + (i + 0.5) * 13 / 6, 3.2, 7, 13 / 6, 0.2, 2, i % 2 ? '#f8fafc' : '#16a34a', { rx: -0.25 });
        for (let i = 0; i < 5; i++) for (const sg of [-1, 1]) r('box', sg * 8.9, 3.2, -4.8 + i * 2.4, 2, 0.2, 2.4, i % 2 ? '#f8fafc' : '#16a34a', { rz: sg * 0.25 });
        // Pabellón de arriba (un objeto que cae con la azotea): tambor con ventanas, alero y tomate
        PROP_ON = roofUnder ? roofUnder(-4, -4, 4, 4) : null;
        try {
            asProp('bigTomato', () => {
                r('cyl', 0, H + 0.6, 0, 9, 2.6, 9, '#f8fafc', { piece: null });
                for (let k = 0; k < 10; k++) { const a = k / 10 * PI * 2; r('box', Math.sin(a) * 4.45, H + 1.2, Math.cos(a) * 4.45, 1.6, 1.4, 0.1, '#3b6e8f', { ry: a, mat: 'glass', piece: null }); }
                r('cone', 0, H + 3.2, 0, 11, 1.6, 11, '#0ea5e9', { mat: 'flat', piece: null });
                // Tomate de seis gajos sobre un pedestal: se ve por encima de los árboles
                r('cyl', 0, H + 4, 0, 3, 2.4, 3, '#f8fafc', { piece: null });
                const Y = H + 10.2;
                r('sphere', 0, Y, 0, 10.4, 7.8, 10.4, '#e23a2e', { piece: null });
                for (let k = 0; k < 6; k++) { const a = k / 6 * PI * 2; r('sphere', Math.sin(a) * 1.5, Y, Math.cos(a) * 1.5, 8.1, 8, 8.1, '#e23a2e', { piece: null }); }
                r('cyl', 0, Y + 3, 0, 0.9, 3.1, 0.9, '#2f7a34', { piece: null, rz: 0.12 });
                for (let k = 0; k < 6; k++) { const a = (k + 0.5) / 6 * PI * 2; r('box', Math.sin(a) * 1.8, Y + 3.75, Math.cos(a) * 1.8, 1.1, 0.25, 3.6, '#3f9a44', { ry: a, rx: 0.2, piece: null }); }
            })();
        } finally { PROP_ON = null; }
        asProp('bigTomato', () => {   // poste del letrero
            b('cyl', 9.5, 0, 5, 0.3, 7, 0.3, '#9ca3af', { mat: 'metal' });
            b('sphere', 9.5, 7.8, 5, 2.4, 2.2, 2.4, '#ef4444', { mat: 'neon' });
        })();
        return 10;
    },
    // Churrería de carretera: obrador y barra en una planta, soportal con toldo a rayas, y en la azotea una
    // rosca de churro gigante de pie junto a una taza de chocolate (se ven desde lejos)
    churreria(b, rng) {
        const W = 20, D = 12, H = WALL_H, CREAM = '#fff4dc', CHOC = '#5b3220', TEAL = '#1d7f86';
        b.fit(W, D);
        b.g('rect', 0, 2, W + 8, D + 12, GC.paving, { tex: 8 });
        const { r, hollow, doorX = 0, roofUnder } = body(b, rng, W, D, 1, CREAM, { mat: 'stone', furn: 'snack', winP: 0.95, frame: TEAL, doorColor: CHOC, backDoor: true });
        if (!hollow) b('box', 0, 0.4, D / 2 + 0.05, W * 0.7, 2.6, 0.12, PAL.glass, { mat: 'glass' });
        ring(r, W, D, 0, 0.7, TEAL, 0.1);
        ring(r, W, D, H - 0.5, 0.5, CHOC, 0.2);
        r('box', 0, H, 0, W, 0.2, D, '#8a5a3c');
        parapet(r, W, D, H, CREAM, 0.8);
        // Toldo a rayas alrededor de la fachada, abierto sobre la puerta
        for (let i = 0; i < 10; i++) r('box', -W / 2 + (i + 0.5) * W / 10, 3.15, D / 2 + 1.1, W / 10, 0.14, 2.3, i % 2 ? '#fdf6e6' : TEAL, { rx: -0.26 });
        // Rótulo: tres churros de neón en fila sobre la puerta
        r('box', doorX, H + 0.15, D / 2 + 0.2, 6.4, 1.5, 0.25, CHOC);
        for (let k = 0; k < 3; k++) r('box', doorX - 1.9 + k * 1.9, H + 0.6, D / 2 + 0.36, 1.5, 0.55, 0.08, '#ffc46b', { mat: 'neon' });
        // Azotea: la rosca (corona de tramos estriados con azúcar) y la taza humeante
        PROP_ON = roofUnder ? roofUnder(-8, -4, 0, 2) : null;
        try {
            asProp('bigChurro', () => {
                const x = -4, y = H + 6.1, R = 3.9, n = 22, o = { piece: null };
                r('box', x, H + 0.2, -1, 5, 0.9, 2.6, CHOC, o);
                for (const sx of [-1.7, 1.7]) r('box', x + sx, H + 1, -1, 0.35, 2.2, 0.35, '#9ca3af', { ...o, mat: 'metal' });
                for (let k = 0; k < n; k++) {
                    const a = k / n * PI * 2, px = x + Math.sin(a) * R, py = y + Math.cos(a) * R, L = 2 * PI * R / n * 1.12;
                    // (cada tramo, dos prismas girados 45°: sección de estrella, como la masa al salir de la churrera)
                    for (const q of [0, 1]) {
                        const s = q ? 1.02 : 1.42, dy = -Math.cos(-a) * s / 2, dx = -Math.sin(a) * s / 2;
                        r('box', px + dx, py + dy, -1, L, s, q ? 1.75 : 1.2, k % 2 ? '#d98a35' : '#e39a45', { ...o, rz: -a });
                    }
                    if (k % 2) r('box', x + Math.sin(a) * (R + 0.68), y + Math.cos(a) * (R + 0.68), -1 + (k % 4 ? 0.25 : -0.25), 0.5, 0.12, 0.5, '#fffaf0', { ...o, rz: -a });
                }
            })();
            PROP_ON = roofUnder ? roofUnder(2, -4, 8, 2) : null;
            asProp('bigChurro', () => {
                const x = 4.6, z = -1, o = { piece: null };
                r('cyl', x, H + 0.2, z, 5.6, 0.35, 5.6, '#fdf6e6', o);
                r('cyl', x, H + 0.55, z, 2.6, 0.5, 2.6, TEAL, o);
                r('cyl', x, H + 1.05, z, 4.0, 2.7, 4.0, '#fdf6e6', o);
                r('cyl', x, H + 2.0, z, 4.06, 0.5, 4.06, TEAL, o);
                r('cyl', x, H + 3.76, z, 3.5, 0.05, 3.5, CHOC, o);
                r('box', x + 2.5, H + 1.7, z, 1.1, 0.35, 0.4, '#fdf6e6', o); r('box', x + 2.5, H + 2.9, z, 1.1, 0.35, 0.4, '#fdf6e6', o); r('box', x + 2.95, H + 1.7, z, 0.35, 1.55, 0.4, '#fdf6e6', o);
                r('cyl', x - 0.5, H + 3.0, z, 0.7, 3.6, 0.7, '#d98a35', { ...o, rz: 0.38 });   // (el churro mojado)
            })();
        } finally { PROP_ON = null; }
        // Terraza: mesas con sombrilla a los lados de la puerta
        for (const x of [-8, -4, 5, 9]) if (Math.abs(x - doorX) > 2.4) asProp('parasol', () => {
            const z = D / 2 + 5;
            b('cyl', x, 0, z, 0.12, 0.75, 0.12, '#9ca3af', { mat: 'metal' });
            b('cyl', x, 0.75, z, 1.5, 0.08, 1.5, '#fdf6e6');
            b('cyl', x, 0.8, z, 0.08, 1.8, 0.08, '#e5e7eb');
            b('cone', x, 2.4, z, 3.0, 0.7, 3.0, x < 0 ? TEAL : '#e39a45');
            for (const a of [0, PI / 2, PI, 1.5 * PI]) b('box', x + Math.sin(a) * 1.25, 0, z + Math.cos(a) * 1.25, 0.5, 0.45, 0.5, CHOC);
        })();
        return 12;
    },
    // Poste de caminos de madera con flechas de colores
    guidepost(b) {
        b('cyl', 0, 0, 0, 0.7, 0.4, 0.7, '#a8a29e');
        b('cyl', 0, 0.3, 0, 0.22, 3.4, 0.22, '#6b4423');
        b('pyr', 0, 3.7, 0, 0.4, 0.35, 0.4, '#5b3220');
        for (const [y, ry, c] of [[3.0, 0.3, '#1d7f86'], [2.45, 2.0, '#e39a45'], [1.9, -1.2, '#b9694a']]) {
            const s = sub(b, 0, 0, ry, 0);
            s('box', 0.75, y, 0, 1.5, 0.4, 0.1, c); s('box', 1.42, y + 0.06, 0, 0.28, 0.28, 0.1, c, { rz: PI / 4 });
        }
        return 0.6;
    },
    // Frontón de pueblo: cancha con muro delantero y lateral, chapa abajo, rayas y un banco (cada tramo de muro se rompe)
    fronton(b, rng, o = {}) {
        const w = o.w || 12, d = o.d || 18, G = '#2f7d5b', L = 3;
        b.g('rect', 0, 0, w + 2, d + 2, GC.sidewalk);
        b.g('rect', 0, 0, w, d, '#b9694a');
        for (const z of [-d * 0.18, d * 0.12]) b.g('rect', 0, z, w, 0.14, GC.white, DECAL);
        for (const x of [-w / 2 + 0.1, w / 2 - 0.1]) b.g('rect', x, 0, 0.14, d, GC.white, DECAL);
        b.g('rect', 0, d / 2 - 0.1, w, 0.14, GC.white, DECAL);
        for (let k = 0; k < w / L; k++) asProp('brickWall', () => {
            const x = -w / 2 + (k + 0.5) * L;
            b('box', x, 0, -d / 2 - 0.3, L + 0.02, 6.2, 0.6, G);
            b('box', x, 0, -d / 2 + 0.02, L + 0.02, 0.8, 0.08, '#c0c7cf', { mat: 'metal' });
            b('box', x, 5.2, -d / 2 + 0.01, L + 0.02, 0.12, 0.06, GC.white);
            b('box', x, 6.2, -d / 2 - 0.3, L + 0.06, 0.25, 0.8, '#d8d2c4');
        })();
        for (let k = 0; k < d / L; k++) asProp('brickWall', () => {
            const z = -d / 2 + (k + 0.5) * L, h = Math.max(2.6, 6.2 - Math.max(0, k - 1) * 0.9);
            b('box', -w / 2 - 0.3, 0, z, 0.6, h, L + 0.02, G);
            b('box', -w / 2 - 0.3, h, z, 0.8, 0.25, L + 0.06, '#d8d2c4');
        })();
        A.bench(sub(b, w / 2 + 0.2, 2, -PI / 2), rng);
        A.bench(sub(b, w / 2 + 0.2, 6, -PI / 2), rng);
        return Math.max(w, d) / 2 + 1;
    },
    // Torre de farolillos (pagoda de jardín) en el jardín de la colina
    lanternTower(b, rng) {
        let y = 0;
        b('box', 0, 0, 0, 14, 1.2, 14, '#a8a29e');
        y = 1.2;
        for (let t = 0; t < 6; t++) {
            const s = 11 - t * 1.55;
            b('box', 0, y, 0, s, 3.0, s, '#fef2f2');
            for (const a of [0, PI / 2, PI, 1.5 * PI]) b('box', Math.sin(a) * s / 2, y + 0.4, Math.cos(a) * s / 2, s * 0.6, 2.2, 0.12, '#7f1d1d', { ry: a });
            b('pyr', 0, y + 3.0, 0, s + 4, 1.6, s + 4, t % 2 ? '#0f766e' : '#b91c1c', { mat: 'flat' });
            for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) b('sphere', x * (s / 2 + 1.6), y + 2.9, z * (s / 2 + 1.6), 0.6, 0.8, 0.6, '#fbbf24', { mat: 'lamp' });
            y += 4.2;
        }
        b('cone', 0, y, 0, 0.8, 4, 0.8, '#facc15');
        return 9;
    },
    teaHouse(b, rng) {
        b.fit(8, 8);
        const teaC = pick(localRng(b, 71), ['#b91c1c', '#0f766e']);
        const { r, hollow, attic } = body(b, rng, 8, 8, 1, '#fef2f2', { mat: 'wood', furn: 'tea', attic: { ridge: 'hip', color: teaC, eave: 0.9 }, frame: '#7f1d1d', inner: '#fef2f2', floor: '#a16207', winP: 0.6, doorColor: '#7f1d1d', partition: false });
        if (hollow) ring(b, 8, 8, 0, 0.6, '#78716c', 0.3);
        else b('box', 0, 0, 0, 9, 0.6, 9, '#78716c');
        for (const x of [-3, 0, 3]) if (!hollow || x) r('box', x, 0.6, 4.05, 0.25, WALL_H - 0.6, 0.15, '#7f1d1d');
        rng();   // (el color sale ahora de teaC: el reparto del pueblo, igual)
        if (!attic) hipRoof(r, 0, WALL_H, 0, 11, 2.2, 11, teaC);
        b('box', 0, 0, 5.2, 3, 0.4, 1.6, '#a8a29e');
        return 6;
    },
    stoneLantern(b, rng) {
        b('box', 0, 0, 0, 0.9, 0.3, 0.9, '#a8a29e');
        b('cyl', 0, 0.3, 0, 0.4, 1.0, 0.4, '#a8a29e');
        b('box', 0, 1.3, 0, 0.8, 0.6, 0.8, '#fde68a', { mat: 'lamp' });
        b('pyr', 0, 1.9, 0, 1.4, 0.6, 1.4, '#78716c', { mat: 'flat' });
        return 1;
    },
    archBridge(b, rng, o = {}) {
        const L = o.l || 10;
        for (let k = 0; k < 8; k++) {
            const t = (k + 0.5) / 8 - 0.5, y = (0.25 - t * t) * 3.2;
            b('box', 0, y, t * L, 2.4, 0.25, L / 8 + 0.1, '#b91c1c');
            for (const x of [-1.2, 1.2]) b('box', x, y + 0.25, t * L, 0.1, 0.8, L / 8 + 0.1, '#7f1d1d');
        }
        return L / 2;
    },
    // Estación de investigación: cúpula-búnker, laboratorios, antena y parabólica
    bunker(b, rng) {
        b('dome', 0, 0, 0, 16, 8, 16, '#64748b');
        b('cyl', 0, 0, 0, 16.4, 0.6, 16.4, '#475569');
        b('box', 0, 7.4, 0, 2.6, 0.8, 2.6, '#334155');
        b('box', 0, 0, 7.8, 3.6, 3, 2.6, '#334155');
        b('box', 0, 0, 9.12, 2.4, 2.6, 0.08, '#facc15');
        for (const a of [0, PI / 2, PI, 1.5 * PI]) b('box', Math.sin(a) * 7.9, 2.2, Math.cos(a) * 7.9, 1.8, 0.5, 0.2, '#fbbf24', { ry: a, mat: 'neon' });
        return 10;
    },
    dish(b, rng) {
        b('box', 0, 0, 0, 2, 3, 2, '#cbd5e1');
        b('cyl', 0, 3, 0, 0.6, 2, 0.6, '#94a3b8', { mat: 'metal' });
        b('dome', 0, 6.5, 0, 9, 2.4, 9, '#f8fafc', { rx: PI * 0.75 });
        b('cyl', 0, 5.5, 1.2, 0.15, 3, 0.15, '#94a3b8', { rx: 0.6 });
        return 5;
    },
    labModule(b, rng) {
        b.fit(8, 8);
        const { r, hollow } = body(b, rng, 8, 8, 1, '#f8fafc', { mat: 'metal', furn: 'store', glass: '#0ea5e9', frame: '#94a3b8', inner: '#e2e8f0', floor: '#3f3f46', winP: 0.6, backDoor: false, partition: false, doorColor: '#f59e0b' });
        if (hollow) ring(b, 8, 8, 0, 0.4, '#3f3f46', 0.1);
        else b('box', 1.52, 1.4, 4.05, 6, 0.8, 0.05, '#0ea5e9', { mat: 'glass' });
        r('box', 0, WALL_H, 0, 8.3, 0.3, 8.3, '#cbd5e1', { mat: 'metal' });
        r('box', -2, WALL_H + 0.3, -1.5, 1.4, 0.6, 1.4, '#c9ccd1', { mat: 'metal' });
        return 6;
    },
    // Vigía de tormentas (vigias.js): cajas de la física; se ven con su modelo (Vigia3D)
    vigia(b) {
        b('cyl', 0, 0, 0, 6.6, 0.6, 6.6, '#a8a29e');
        b('cyl', 0, 0.6, 0, 0.7, 9.6, 0.7, '#a8a29e');
        for (let k = 0; k < 3; k++) for (let y = 0.6; y < 16; y += 2.2) {   // (patas inclinadas: por tramos)
            const a = Math.PI / 3 + k * Math.PI * 2 / 3, r = Math.max(1.95, 2.7 - (y + 0.6) * 0.08);
            b('cyl', Math.sin(a) * r, y, Math.cos(a) * r, 0.8, 2.2, 0.8, '#a8a29e');
        }
        b('cyl', 0, 10.2, 0, 3.2, 4.2, 3.2, '#a8a29e');
        b('cyl', 0, 16.5, 0, 3.4, 6.5, 3.4, '#a8a29e');
        return 3;
    },
    vigiaConsola(b) { b('box', 0, 0, 0, 1.6, 1.25, 1, '#64748b', { mat: 'metal' }); return 1; },
    antennaMast(b, rng) {
        for (let y = 0; y < 22; y += 3) b('box', 0, y, 0, 0.9, 3, 0.9, y % 6 ? '#f8fafc' : '#dc2626', { mat: 'metal' });
        b('sphere', 0, 22.4, 0, 0.7, 0.7, 0.7, '#ef4444', { mat: 'neon' });
        return 1.5;
    },
    floodlight(b, rng) {
        b('cyl', 0, 0, 0, 0.3, 7, 0.3, '#3f3f46', { mat: 'metal' });
        b('box', 0, 7, 0, 2, 1, 0.5, '#f8fafc', { mat: 'lamp' });
        return 1;
    },
    // Faro de la isla
    lighthouse(b, rng) {
        b.fit(2 * CELL, 2 * CELL, 7, 0);
        b('cyl', 0, 0, 0, 6, 1, 6, '#a8a29e');
        for (let k = 0; k < 6; k++) b('cyl', 0, 1 + k * 2.6, 0, 4 - k * 0.25, 2.6, 4 - k * 0.25, k % 2 ? '#dc2626' : '#f8fafc');
        b('cyl', 0, 16.6, 0, 3.6, 0.4, 3.6, '#334155');
        b('cyl', 0, 17, 0, 2.4, 2.2, 2.4, '#fef9c3', { mat: 'lamp' });
        b('cone', 0, 19.2, 0, 3, 2, 3, '#1f2937');
        const { r } = body(sub(b, 7, 0), rng, 2 * CELL, 2 * CELL, 1, '#f8fafc', { mat: 'stone', furn: 'home', frame: '#dc2626', backDoor: false, partition: false, doorColor: '#dc2626' });
        r('box', 0, WALL_H, 0, 2 * CELL + 0.4, 0.3, 2 * CELL + 0.4, '#dc2626');
        return 11;
    },
    boathouse(b, rng) {
        b.fit(8, 12);
        b('box', 0, 0, 0, 8, WALL_H, 12, pick(rng, ['#1e3a8a', '#7f1d1d', '#14532d', '#f8fafc']));
        gableRoof(b, 0, WALL_H, 0, 9, 2.4, 13, '#f8fafc', { ridge: 'z' });
        b('box', 0, 0, 6.05, 5, 3.4, 0.12, '#e5e7eb');
        return 6;
    },
};

// ---------- Recetas por POI ----------
// Cada receta recibe "T", la herramienta de la zona (ver makeTown): coordenadas locales en metros con
// origen en el centro del POI (+X este, +Z sur), calles, manzanas, parcelas y colocación de piezas.
const lotPick = (rng, table) => { let r = rng() * table.reduce((s, e) => s + e[0], 0); for (const e of table) { r -= e[0]; if (r <= 0) return e; } return table[table.length - 1]; };

const RECIPES = {
    // Centro urbano denso: torres de oficinas en el centro, pisos y ladrillo alrededor, plaza del reloj
    'Pisos Picados': (T) => {
        T.base(GC.paving);
        T.streets({ minBlock: 22, maxBlock: 32, width: 8 });
        const blocks = T.blocks();
        const plaza = T.closestBlock(0, 0);
        // Edificios singulares: uno de cada como mucho (el resto de parcelas, la mezcla normal)
        const once = new Set([A.hotel, A.cinema, A.fireStation, A.parkingGarage]), used = new Set();
        for (const bk of blocks) {
            if (bk === plaza) { T.put(bk.cx, bk.cz, A.plaza, { w: bk.w, d: bk.d, center: 'clock' }, 0, true); continue; }
            for (const lot of T.lots(bk, { front: 16, depth: 14, gap: 4.5, perimeter: true })) {
                const dist = Math.hypot(lot.x, lot.z) / T.R0;
                let [, fn, opts] = lotPick(T.rng, dist < 0.55
                    ? [[3, A.officeTower, {}], [5, A.tenement, { floors: 6 + Math.floor(T.rng() * 2) }], [3, A.hotel, {}]]
                    : [[1, A.officeTower, { floors: 7 }], [7, A.tenement, {}], [2, A.shop, {}], [2, A.cinema, {}], [2, A.fireStation, {}], [2, A.parkingGarage, {}]]);
                if (once.has(fn) && (used.has(fn) || lot.w < 14)) [fn, opts] = [A.tenement, {}];
                if (!used.has(A.officeTower) && dist < 0.55 && lot.w >= 14) [fn, opts] = [A.officeTower, {}];   // (siempre una torre en el centro)
                used.add(fn);
                T.build(lot, fn, opts);
            }
            T.backfill(bk, { p: 0.55, buildings: [[4, A.tenement, { floors: 4 }], [2, A.shop, {}]] });
        }
        T.furnish({ lamps: 16, trees: 'autumn', cars: 0.4, lights: true, extras: 0.5, dress: 1, lamp: A.cityLamp,
            dressProps: [[3, A.bench], [2, A.planter], [2, A.newsBox], [1, A.bikeRack], [1, A.phoneBooth], [3, A.bin], [3, A.hydrant]] });
    },
    // Zona comercial: súper con aparcamiento, galería de tiendas, tiendas y algún bloque de pisos
    'Ciudad Comercio': (T) => {
        T.base(GC.paving);
        T.streets({ minBlock: 30, maxBlock: 46, width: 9 });
        const blocks = T.blocks().sort((a, b) => b.w * b.d - a.w * a.d), used = new Set();
        blocks.forEach((bk, i) => {
            if (i === 0) { T.build(T.lots(bk, { rows: 1, whole: true })[0], A.supermarket, {}, 1); return; }
            if (i === 1) { for (const lot of T.lots(bk, { front: 38, depth: 16, gap: 4 })) T.build(lot, lot.w > 26 ? A.stripMall : A.shop); return; }
            for (const lot of T.lots(bk, { front: 14, depth: 11.5, perimeter: true })) {
                let [, fn, opts] = lotPick(T.rng, [[5, A.shop, {}], [2, A.apartment, { floors: 3 + Math.floor(T.rng() * 2) }], [1, A.midrise, { floors: 3 }], [2, A.cinema, {}], [2, A.parkingGarage, { levels: 3 }]]);
                if ((fn === A.cinema || fn === A.parkingGarage) && (used.has(fn) || lot.w < 13)) [fn, opts] = [A.shop, {}];
                if (!used.has(A.parkingGarage) && lot.w >= 9 && lot.d >= 9) [fn, opts] = [A.parkingGarage, { levels: 3 }];   // (siempre un aparcamiento)
                used.add(fn);
                T.build(lot, fn, opts);
            }
            T.backfill(bk, { p: 0.5, buildings: [[3, A.shop, {}], [1, A.apartment, { floors: 3 }]] });
        });
        T.furnish({ lamps: 18, trees: 'green', cars: 0.45, lights: true, extras: 0.6, dress: 1,
            dressProps: [[3, A.bench], [3, A.planter], [2, A.newsBox], [2, A.bikeRack], [1, A.phoneBooth], [3, A.bin], [2, A.hydrant]] });
    },
    // Oasis de lujo: laguna con palmeras en el centro y villas modernas con piscina alrededor
    'Oasis Ostentoso': (T) => {
        // Pueblo del desierto: avenida con palmeras y calle cruzada, torre de hotel con piscina, bloques
        // bajos de hormigón con aparcamiento detrás y villas con tapia y piscina
        let sd = 4711; const lr = () => (sd = (sd * 16807) % 2147483647) / 2147483647;   // (detalles: no gastan el rng del pueblo)
        const L = T.hx * 2 + 24;
        T.base(GC.sand, 4);
        for (const g of [-1, 1]) { T.paintLocal(0, g * 5.3, L, 1.6, GC.sidewalk); T.paintLocal(g * 4.8, 0, 1.6, T.hz * 2, GC.sidewalk); }
        T.paintLocal(0, 0, L, 9, GC.asphalt);
        T.paintLocal(0, 0, 8, T.hz * 2, GC.asphalt);
        for (let x = -L / 2 + 2; x < L / 2; x += 5) if (Math.abs(x) > 6) T.paintLocal(x, 0, 2.6, 0.25, GC.yellow);
        for (let k = -3; k <= 3; k++) for (const g of [-1, 1]) T.paintLocal(k * 1.1, g * 7.4, 0.6, 2.4, GC.dash);   // pasos de cebra
        // Césped y grava en las parcelas
        T.paintLocal(17, -17, 26, 26, GC.gravel, 0, 6);
        T.paintLocal(-18.5, -12, 25, 12, GC.paving, 0, 8);
        // Hotel con piscina al lado
        T.put(14, -18, A.hotel, { w: 14, d: 14 }, 0, true);
        T.put(27.5, -17, A.pool, { w: 10, d: 5 }, PI / 2, true);
        // Bloques bajos y aparcamiento detrás
        T.put(-12, -12.5, A.desertBlock, { w: 10, d: 10 }, 0, true);
        T.put(-25, -12.5, A.desertBlock, { w: 10, d: 10, floors: 1 }, 0, true);
        T.paintLocal(-18.5, -26, 26, 10, GC.asphalt);
        for (let k = 0; k < 9; k++) T.paintLocal(-30 + k * 2.9, -26, 0.15, 4.6, GC.dash);
        for (let k = 0; k < 9; k++) if (lr() < 0.55) T.put(-28.55 + k * 2.9, -26, A.car, {}, lr() < 0.5 ? 0 : PI, true);
        // Villas con tapia mirando a la avenida
        T.put(-19, 19.5, A.villa, { w: 22, d: 18 }, PI, true);
        T.put(19, 19.5, A.villa, { w: 22, d: 18 }, PI, true);
        // Avenida: palmeras, setos, farolas, coches aparcados y un cartel a la entrada
        for (let x = -T.hx + 3; x < T.hx; x += 8.5) if (Math.abs(x) > 7) for (const g of [-1, 1]) T.put(x, g * 7.3, A.palm, {}, 0, true);
        for (let z = -T.hz + 4; z < T.hz; z += 8.5) if (Math.abs(z) > 8) for (const g of [-1, 1]) T.put(g * 6.6, z, A.palm, {}, 0, true);
        for (const x of [-26, -13, 13, 26]) T.put(x, 8.9, (b) => { asProp('hedge', () => hedgeBox(b, 0, 0, 0, 4.2, 1.0, 1.0))(); return 2; }, {}, 0, true);
        for (const x of [-22, -6, 10, 26]) for (const g of [-1, 1]) T.put(x, g * 5.6, A.lamp, {}, g > 0 ? PI : 0, true);
        T.put(-20, 3.2, A.car, {}, PI / 2, true);
        T.put(9, -3.2, A.car, {}, -PI / 2, true);
        T.put(-T.hx - 4, -12, A.billboard, { color: '#f97316' }, PI / 2, true);
        T.scatterRing(6, 40, A.palm);
    },
    'Parque Placentero': (T) => {
        T.base(GC.lawnDark);
        T.streets({ minBlock: 22, maxBlock: 34, width: 7.5 });
        const blocks = T.blocks();
        const park = T.closestBlock(0, 0);
        for (const bk of blocks) {
            if (bk === park) { T.put(bk.cx, bk.cz, A.park, { w: bk.w, d: bk.d }, 0, true); continue; }
            for (const lot of T.lots(bk, { front: 14, depth: 12.5 })) {
                if (T.rng() < 0.12 && lot.w > 12) T.build(lot, A.apartment, { floors: 3, wall: pick(T.rng, PAL.stucco) }, 4.5);
                else T.build(lot, A.house, { pool: true }, 0);
            }
        }
        T.furnish({ lamps: 12, trees: 'green', cars: 0.2, lights: false, extras: 0.3, dress: 0.6 });
    },
    // Salinas junto a una casa señorial: balsas de sal, montañas blancas, almacenes y casas de los salineros
    'Señorío de la Sal': (T) => {
        // Barrio residencial tranquilo: un camino de tierra entra por el oeste y se hace calle, que
        // serpentea entre las casas y acaba en una rotonda sin salida; casas con jardín, garaje (se entra)
        // y entrada hasta la acera, árboles (algunos ya otoñales), pinos y parada de autobús
        const AUTUMN = ['#e0892b', '#d9a521', '#c2571a', '#5cae45', '#4f9e3a'];
        const SW = 1.4, RW = 7;
        T.base(GC.lawn, 1);
        const seg = (a, c, wd, col, tex) => T.paintLocal((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, Math.hypot(c[0] - a[0], c[1] - a[1]) + 0.3, wd, col, -Math.atan2(c[1] - a[1], c[0] - a[0]), tex);
        const P = [[-T.hx - 2, 1], [-12, 1], [-2, -1.5], [9, -1.5], [20, 0]];
        seg([-T.hx - 40, 1], [-T.hx - 2, 1], 4, GC.dirt, 5);   // (camino de tierra hacia fuera)
        seg([-T.hx - 6, 1], [-T.hx + 1, 1], 5.5, GC.dirt, 5);
        for (let i = 0; i < P.length - 1; i++) seg(P[i], P[i + 1], RW + 2 * SW, GC.sidewalk);
        for (let i = 1; i < P.length - 1; i++) T.disc(P[i][0], P[i][1], RW + 2 * SW, RW + 2 * SW, GC.sidewalk);
        T.disc(20, 0, 21, 21, GC.sidewalk);
        for (let i = 0; i < P.length - 1; i++) seg(P[i], P[i + 1], RW, GC.asphalt);
        for (let i = 1; i < P.length - 1; i++) T.disc(P[i][0], P[i][1], RW, RW, GC.asphalt);
        T.disc(20, 0, 18, 18, GC.asphalt);
        T.disc(20, 0, 6, 6, GC.lawnDark);
        T.put(20, 0, A.tree, { color: '#c2571a', size: 1.1 }, 0, true);
        // Casas: mirando a la calle (la entrada llega hasta la acera)
        const ROOFS = ['#7c4a32', '#6b6f76', '#8b5a3c', '#4b5563', '#9a3412', '#5b4636'];
        const WALLS = ['#f5f1e8', '#e9e4d8', '#c9d3dc', '#8aa0b8', '#a0522d', '#e7d9bf', '#f8fafc', '#9fb7d0', PAL.brick[0], PAL.brick[1 % PAL.brick.length]];
        const HOUSE = () => ({ w: 13, d: 14, lw: 15, ld: 16, floors: T.rng() < 0.7 ? 2 : 1, wall: pick(T.rng, WALLS), roof: pick(T.rng, ROOFS), treeColor: pick(T.rng, AUTUMN), fence: T.rng() < 0.6, pool: true });
        for (const [x, z, r] of [[-19, -13, 0], [-3, -14, 0], [17, -18.5, 0], [-19, 13, PI], [-3, 12, PI], [17, 18.5, PI]]) T.put(x, z, A.house, HOUSE(), r, true);
        T.put(-24, -6.3, A.busStop, {}, 0, true);
        for (const [x, z] of [[-22, 5.3], [-9, -5.6], [4, 3.2], [12, -6.2], [28, 6], [28, -6]]) T.put(x, z, A.lamp, {}, 0, true);
        for (const [x, z] of [[-11, -12], [6.5, -13], [-11, 12], [6.5, 12], [-27, -12], [-27, 13]]) T.put(x, z, A.tree, { color: pick(T.rng, AUTUMN) }, 0, true);
        for (const [x, z] of [[-21, -25], [-5, -26], [14, -29], [-21, 25], [-5, 25], [14, 29], [33, 0], [31, -12], [31, 12]]) T.put(x, z, A.pine, {}, 0, true);
        T.put(-15, 3.4, A.car, {}, PI / 2, true);
        T.put(-7, -5.2, A.newsBox, {}, PI, true);
    },
    // Aldea alpina: plaza con árbol de fiesta y puestos, chalets en corro mirando a la plaza
    'Aldehuela Alegre': (T) => {
        // Aldea nevada: plaza empedrada con torre del reloj, lonja de madera, árbol de fiesta y puestos,
        // calle que la cruza y casas de entramado alrededor; chalés en las afueras
        T.base(GC.snowPacked);
        T.paintLocal(0, 0, T.hx * 2 + 16, 7, GC.snowPath);
        T.paintLocal(0, -T.hz / 2, 6, T.hz, GC.snowPath);
        T.paintLocal(0, 0, 24, 18, GC.paving, 0, 8);
        T.put(0, -12.5, A.alpineTower, {}, 0, true);
        T.put(-3, 4, A.festiveTree, {}, 0, true);
        T.put(8, 1, A.marketHall, {}, 0, true);
        for (let k = 0; k < 3; k++) T.put(-9, -5 + k * 4.5, A.marketStall, {}, PI / 2, true);
        for (const [x, z] of [[-11, -8], [11, -8], [-11, 8], [11, 8], [3, -8], [-6, 8]]) T.put(x, z, A.oldLamp, {}, 0, true);
        for (const [x, z, r] of [[-4, -7, 0], [4.5, 8.4, PI]]) T.put(x, z, A.bench, {}, r, true);
        // Casas de entramado: fila norte (a los lados de la torre), fila sur y lados este y oeste
        const H = (o = {}) => ({ w: 11, d: 9, ...o });
        for (const [x, z] of [[-12, -17], [12, -17], [-14, 16.5], [0, 16.5], [14, 16.5], [-21, -6], [-21, 7], [21, -6], [21, 7]]) T.putFacing(x, z, A.timberHouse, H(), true);
        T.put(-4, 12, A.car, {}, 1.4, true);
        T.put(16, 2.5, A.car, {}, PI / 2, true);
        for (let k = 0; k < 11; k++) { const a = k / 11 * PI * 2 + 0.1; if (T.reliefL(Math.sin(a) * 34, Math.cos(a) * 34, 6) <= 5) T.putFacing(Math.sin(a) * 34, Math.cos(a) * 34, A.chalet); }
        T.scatterRing(10, 40, A.pine, { snow: true });
    },
    // Desguace con chiringuito: valla perimetral, pilas de contenedores, prensa y grúa
    'Chiringuito Chatarra': (T) => {
        // Desguace tapiado: muro de ladrillo con pilastras y remate, portada con alambre de espino y vallas
        // de rejilla, pilas de contenedores de colores (los de Containers), nave de bóveda, oficina de ladrillo, grúa y prensa
        T.base(GC.dirt, 5);
        const W = T.hx * 2 - 2, D = T.hz * 2 - 2;
        T.paintLocal(0, T.hz + 6, 9, 12, GC.dirtDark, 0, 5);
        const wallRun = (x0, z0, x1, z1, skip) => brickWallRun(T, x0, z0, x1, z1, skip);
        wallRun(-W / 2, -D / 2, W / 2, -D / 2);
        wallRun(-W / 2, -D / 2, -W / 2, D / 2);
        wallRun(W / 2, -D / 2, W / 2, D / 2);
        wallRun(-W / 2, D / 2, W / 2, D / 2, (t) => Math.abs(t) < 5);
        // Portada: pilares, viga con alambre de espino y dos hojas de rejilla abiertas
        T.put(0, D / 2, (b) => {
            asProp('gatePost', () => {
                for (const x of [-4, 4]) b('box', x, 0, 0, 0.6, 4.2, 0.6, '#9ca3af', { mat: 'metal' });
                b('box', 0, 3.9, 0, 8.6, 0.5, 0.6, '#9ca3af', { mat: 'metal' });
                for (let k = 0; k < 9; k++) b('cylc', -3.6 + k * 0.9, 4.75, 0, 0.9, 0.06, 0.9, '#d4d4d8', { rx: PI / 2, mat: 'metal' });
            })();
            for (const sx of [-1, 1]) asProp('fence', () => {
                b('box', sx * 5.2, 0, 1.6, 0.08, 2.6, 3.2, '#52525b', { mat: 'metal', ry: sx * 0.3 });
                b('box', sx * 5.2, 2.6, 1.6, 0.1, 0.1, 3.2, '#3f3f46', { mat: 'metal', ry: sx * 0.3 });
            })();
            return 0;
        }, {}, 0, true);
        // Nave de bóveda, oficina, grúa y prensa
        T.put(-T.hx + 7, -T.hz + 8, A.hangar, { w: 8, l: 12, color: '#7a5a48' }, PI / 2, true);
        T.put(T.hx - 7, -T.hz + 6, A.junkOffice, {}, 0, true);
        T.put(-3, -T.hz + 5, A.crane, {}, 0, true);
        T.put(T.hx - 5, 5, A.crusher, {}, 0, true);
        // Pilas de contenedores, como las de Containers, con pasillos entre ellas (el paso de la entrada, libre):
        // [x, z, cuántos en fila, pisos como mucho, giro]
        for (const [x, z, n, layers, r] of [[-15.4, 10.6, 3, 3, 0], [8.6, 10.6, 2, 3, 0], [-16.4, 0, 2, 2, PI / 2], [-7, 0.8, 2, 3, 0], [4.6, -1.8, 2, 3, 0], [16.9, -1.9, 1, 2, PI / 2], [5.2, -10, 1, 1, 0.3]])
            T.put(x, z, A.containerStack, { n, layers, colors: CONT_COLORS }, r, true);
        T.put(2, 9, A.truck, { cab: '#c2410c', box: '#78716c' }, -0.2, true);
        T.put(5, D / 2 + 3, A.car, { color: '#a8a29e' }, 0.3, true);
        T.put(T.hx - 10, -2, A.tires, {}, 0, true);
        T.put(-T.hx + 9, 2.5, A.pallets, {}, 0, true);
        T.put(6, D / 2 + 1.5, A.lamp, {}, 0, true);
        T.put(T.hx + 4, D / 2 + 5, A.utilityPole, {}, 0, true);
        T.put(T.hx - 2, D / 2 + 7, (b) => { fence(b, -6, 0, 6, 0, '#8b5a2b', { h: 1.1, step: 2.2, rails: [0.5, 0.95] }); return 0; }, {}, 0, true);
        for (const [x, z] of [[-T.hx - 5, -4], [T.hx + 6, -6], [T.hx + 3, T.hz + 2]]) T.put(x, z, A.pine, {}, 0, true);
    },
    // Mina en la nieve: bocas de túnel en la roca, vías, vagonetas, castillete y casetas
    'Túneles Tortuosos': (T) => {
        // Campamento minero en la nieve: bocas de túnel en la roca, castillete, patio de tierra cerrado
        // con empalizada de troncos (con portón), casetas de chapa, camión, troncos, cajas y faroles
        T.base(GC.snowPacked, 3);
        T.paintLocal(0, 2, T.hx * 2 - 2, T.hz * 2 - 2, GC.dirt, 0, 5);
        T.paintLocal(0, T.hz + 8, 5, 18, GC.dirt, 0, 5);   // (camino que sale por el portón)
        T.put(0, -11, A.mina, {}, 0, true);
        T.put(0, 2, A.headframe, { bare: true }, PI, true);
        // Empalizada: delante (con portón) y a los lados
        T.put(-T.hx / 2 - 1.5, T.hz, (b) => { asProp('fence', () => A.logWall(b, null, { len: T.hx - 3 }))(); return 0; }, {}, 0, true);
        T.put(T.hx / 2 + 1.5, T.hz, (b) => { asProp('fence', () => A.logWall(b, null, { len: T.hx - 3 }))(); return 0; }, {}, 0, true);
        for (const sx of [-1, 1]) T.put(sx * T.hx, T.hz / 2 - 1, (b) => { asProp('fence', () => A.logWall(b, null, { len: T.hz + 2 }))(); return 0; }, {}, PI / 2, true);
        // Casetas, camión, troncos y cajas
        T.put(-T.hx * 0.72, T.hz * 0.35, A.shed, { w: 8, d: 6, wall: '#e5e7eb', roof: '#94a3b8' }, PI, true);
        T.put(T.hx * 0.72, T.hz * 0.35, A.shed, { w: 8, d: 6, wall: '#8b5a2b', roof: '#e2e8f0' }, PI, true);
        T.put(-6, 6, A.truck, {}, PI / 2 - 0.2, true);
        T.put(8, 6.5, A.logPile, {}, PI / 2, true);
        T.put(13, -2, A.crates, {}, 0.3, true);
        T.put(-13, -1, A.pallets, {}, 0, true);
        for (const x of [-10, 0, 10]) T.put(x, T.hz - 1.5, A.oldLamp, {}, 0, true);
        T.scatterRing(5, T.hx + 6, A.pine, { snow: true });
    },
    // Paseo ribereño elegante: hilera de casas adosadas de colores frente al agua, embarcaderos
    'Ribera Repipi': (T) => {
        // Fincas con tapia de piedra en fila junto al agua y una carretera que serpentea por detrás con
        // una entrada a cada una; embarcaderos abajo
        const ws = T.waterDir();   // -1: agua al oeste, 1: al este
        const rot = ws > 0 ? -PI / 2 : PI / 2;     // (fachada de las fincas hacia la carretera)
        T.base(GC.lawn, 1);
        const rx = (z) => -ws * (19 + Math.sin(z / 14) * 1.6);
        for (let z = -T.hz - 8; z < T.hz + 8; z += 4) T.paintLocal(rx(z + 2), z + 2, 6, 4.4, GC.asphalt, Math.atan2(rx(z + 4) - rx(z), 4) * ws * 0);
        const zs = [];
        for (let z = -T.hz + 10; z <= T.hz - 9; z += 19) zs.push(z);
        for (const z of zs) {
            T.put(-ws * 5.5, z, A.estate, { w: 17, d: 22 }, rot, true);
            T.paintLocal(-ws * 17.5, z, 5, 4, GC.asphalt);   // (entrada a la finca)
        }
        for (const z of zs.slice(0, -1)) T.put(-ws * 5.5, z + 9.5, A.pine, {}, 0, true);
        for (const z of [-T.hz * 0.4, T.hz * 0.35]) {
            T.put(ws * 10, z + 9.5, A.pier, { len: 14 }, ws > 0 ? PI / 2 : -PI / 2, true);
            T.put(ws * 18, z + 13, A.boat, {}, ws > 0 ? PI / 2 : -PI / 2, true);
        }
        for (const z of zs) T.put(rx(z) + ws * 3.6, z + 6, A.lamp, {}, 0, true);
    },
    // Aserradero en el bosque: nave abierta, troncos, cabañas, torre de vigilancia y camión
    'Soto Solitario': (T) => {
        // Refugio en el bosque junto al agua: casa grande de troncos con porche y canoas, cabañas, dos
        // caravanas y un coche, cercas de madera, manchas de tierra, una torre de vigilancia alta entre
        // los árboles y muchos árboles grandes de copa redonda con algún pino
        T.base(GC.lawn, 1);
        for (const [x, z, w, d] of [[-6, 10, 12, 8], [8, 4, 10, 7], [-14, -6, 8, 6], [16, 14, 9, 6], [0, -16, 7, 5]]) T.disc(x, z, w, d, GC.dirt, 5);
        T.paintLocal(-T.hx + 2, 4, 4, T.hz * 2, GC.dirt, 0, 5);
        T.put(-6, 2, A.logLodge, {}, 0, true);
        T.put(12, 14, A.cabin, { w: 7, d: 6 }, -0.3, true);
        T.put(-20, -10, A.cabin, { w: 7, d: 6 }, 0.4, true);
        T.put(8, 4, A.caravan, {}, 0.3, true);
        T.put(21, 3, A.caravan, {}, 1.4, true);
        T.put(13, 7, A.car, { color: '#f472b6' }, 0.9, true);
        T.put(-4, 16, (b) => { fence(b, -6, 0, 6, 0, '#7a4b2a', { h: 1.1, step: 2.2, rails: [0.5, 0.95] }); return 0; }, {}, 0, true);
        T.put(6, -2, (b) => { fence(b, -5, 0, 5, 0, '#7a4b2a', { h: 1.1, step: 2.2, rails: [0.5, 0.95] }); return 0; }, {}, PI / 2, true);
        T.put(18, -14, A.fireTower, {}, 0.2, true);
        T.put(-14, 12, A.logPile, {}, PI / 2, true);
        T.put(2, 12, A.campfire, {}, 0, true);
        T.scatterRing(12, T.hx - 4, A.tree, { size: 1.8, color: '#2f5f2a' });
        T.scatterRing(10, T.hx + 8, A.tree, { size: 2.0, color: '#355f2c' });
        T.scatterRing(6, T.hx + 2, A.pine);
    },
    // Jardín de la colina: torre de farolillos, estanque con puente y casas de té
    'Aterrizaje Afortunado': (T) => {
        // Pueblo oriental en lo alto: plaza enlosada con un cerezo en flor en medio, casas encaladas con
        // entramado y tejados de teja de puntas levantadas, pagoda de farolillos, portada y farolillos
        T.base(GC.lawn, 1);
        T.paintLocal(0, 0, 20, 20, GC.paving, 0, 8);
        T.paintLocal(0, 15, 5, 12, GC.paving, 0, 8);
        T.disc(0, 0, 6, 6, GC.gravel, 6);
        T.put(0, 0, A.tree, { kind: 'cerezo', color: '#f9a8d4', size: 1.6 }, 0, true);
        T.put(0, -15, A.orientalHouse, { w: 8, d: 8 }, 0, true);
        T.putFacing(-15, -1, A.orientalHouse, { w: 8, d: 12 }, true);
        T.putFacing(15, -4, A.orientalHouse, { w: 8, d: 8, floors: 1 }, true);
        T.putFacing(14, 11, A.teaHouse, {}, true);
        T.put(-15, -17, A.lanternTower, {}, 0, true);
        T.put(0, 11, A.orientalGate, {}, 0, true);
        for (const [x, z] of [[-6, -6], [6, -6], [-6, 6], [6, 6]]) T.put(x, z, A.stoneLantern, {}, 0, true);
        for (const [x, z] of [[-9.5, 9.5], [9.5, -9.5], [-9.5, -9.5], [9.5, 3]]) T.put(x, z, A.paperLantern, {}, T.rng() * PI, true);
        // Muro bajo de piedra con remate de teja a un lado
        T.put(-8, 13.5, (b) => { asProp('fence', () => { b('box', 0, 0, 0, 10, 1.4, 0.6, '#a8a29e'); b('box', 0, 1.4, 0, 10.4, 0.25, 0.9, '#9a3d22'); })(); return 0; }, {}, 0, true);
        for (const [x, z] of [[-11, 8], [11, -13], [-18, 10], [18, 14], [-4, -22]]) T.put(x, z, A.tree, { kind: 'cerezo', color: '#f9a8d4', size: 1.1 }, 0, true);
        T.put(9, -13, A.tree, { kind: 'cerezo', color: '#f9a8d4', size: 0.9 }, 0, true);
    },
    // Gran granja: casa, granero, silos, invernaderos, campos en surcos, tractor, balas de paja
    'Latifundio Letal': (T) => {
        T.paintLocal(0, -T.hz * 0.55, T.hx * 2, T.hz * 0.9, GC.dirt);
        T.paintLocal(2, 0, 5, T.hz * 2, GC.dirtDark);
        T.powerLine([[6, -T.hz - 24], [6, T.hz + 24]], { step: 26 });
        T.put(-12, -T.hz + 12, A.farmhouse, {}, 0, true);
        T.put(14, -T.hz + 16, A.barn, {}, -PI / 2, true);
        T.put(29, -T.hz + 6, A.silo, {}, 0, true);   // (no pegados al granero)
        T.put(29, -T.hz + 15, A.silo, { r: 4.5, h: 11 }, 0, true);
        T.put(-20, -T.hz * 0.35, A.waterTower, {}, 0, true);
        T.put(-8, -T.hz * 0.3, A.greenhouse, { w: 8, d: 16 }, PI / 2, true);
        T.put(-8, -T.hz * 0.12, A.greenhouse, { w: 8, d: 16 }, PI / 2, true);
        T.put(8, -T.hz * 0.25, A.tractor, {}, 0.6);
        T.put(16, -T.hz * 0.18, A.hayBales, { n: 6 });
        T.put(-T.hx + 3, -T.hz * 0.6, A.windmill, {}, 0, true);
        const fz0 = -T.hz * 0.02, fz1 = T.hz - 2, fh = (fz1 - fz0) / 2;
        for (const [sx, j] of [[-1, 0], [1, 0], [-1, 1], [1, 1]]) {
            const cx = sx * (T.hx / 2 + 1.5), cz = fz0 + fh * (j + 0.5);
            T.put(cx, cz, A.fieldRows, { w: T.hx - 6, d: fh - 3, crops: j === 1 && sx > 0 }, 0, true);
            T.put(cx, cz, (b) => { fenceRect(b, T.hx - 5, fh - 2, '#8b5a2b', { h: 1.1, step: 3, gap: 0.5, gapW: 4 }); return 0; }, {}, 0, true);
        }
    },
    // Refugio de cazadores entre álamos: cabaña, perrera, hoguera y álamos altos
    'Alameda Aullante': (T) => {
        // Laberinto de setos entre árboles grandes: dos anillos de seto con pasos y tabiques, un fuerte de
        // madera con empalizada en medio, portada de madera con tejadillo en la entrada y pacas de paja
        T.base(GC.lawn, 1);
        T.disc(0, 0, 9, 9, GC.dirt, 5);
        T.paintLocal(0, 13.5, 3, 4, GC.dirt, 0, 5);
        const ring2 = (R, gaps) => {
            for (const [ax, az, horiz, sg] of [[0, R, true, 1], [0, -R, true, -1], [R, 0, false, 1], [-R, 0, false, -1]])
                for (let t = -R; t < R - 0.01; t += 2) {
                    const m = t + 1, x = horiz ? m : ax, z = horiz ? az : m;
                    if (gaps.some(([gx, gz]) => Math.hypot(x - gx, z - gz) < 1.6)) continue;
                    T.put(x, z, (b) => { asProp('hedge', () => A.hedgeRun(b, null, { len: 2.05 }))(); return 0; }, {}, horiz ? 0 : PI / 2, true);
                }
        };
        ring2(13, [[1, 13], [-13, -5], [13, 7]]);
        ring2(8, [[-1, -8], [8, 5], [-8, 3]]);
        // Tabiques entre los anillos (callejones sin salida)
        for (const [x, z, horiz] of [[-10.5, -7, true], [10.5, -3, true], [5, 10.5, false], [-4, 10.5, false], [3, -10.5, false]])
            T.put(x, z, (b) => { asProp('hedge', () => A.hedgeRun(b, null, { len: 3 }))(); return 0; }, {}, horiz ? 0 : PI / 2, true);
        // Fuerte con empalizada (hueco hacia la salida del anillo interior)
        T.put(0, 0, A.treeFort, {}, PI, true);
        for (const [x, z, r] of [[0, -4.5, 0], [4.5, 0, PI / 2], [-4.5, 0, PI / 2]]) T.put(x, z, (b) => { asProp('fence', () => A.logWall(b, null, { len: 9 }))(); return 0; }, {}, r, true);
        T.put(-3, 4.5, (b) => { asProp('fence', () => A.logWall(b, null, { len: 3 }))(); return 0; }, {}, 0, true);
        T.put(3, 4.5, (b) => { asProp('fence', () => A.logWall(b, null, { len: 3 }))(); return 0; }, {}, 0, true);
        // Portada de madera con tejadillo en la entrada sur
        T.put(1, 14.6, (b) => {
            asProp('gatePost', () => {
                for (const x of [-1.8, 1.8]) for (const z of [-1, 1]) b('box', x, 0, z, 0.3, 2.8, 0.3, '#4a2f1d');
                b('pyr', 0, 2.8, 0, 5, 1.6, 3.4, '#6b4423', { mat: 'flat' });
                b('box', 1.5, 1.6, 1.1, 0.2, 0.3, 0.2, '#fbbf24', { mat: 'lamp' });
            })();
            return 0;
        }, {}, 0, true);
        T.put(3.5, 15.5, A.hayBales, {}, 0, true);
        T.scatterRing(9, 20, A.tree, { size: 1.8 });
        T.scatterRing(6, 28, A.poplar);
    },
    // Lomas tenebrosas: casas victorianas en un camino serpenteante, cementerio y capilla
    'Lomas Lúgubres': (T) => {
        // Lomas tenebrosas: camino serpenteante que sube a un castillo pequeño en ruinas; casas góticas de
        // piedra (casi todas medio derruidas), cementerio con capilla, árboles secos y faroles
        T.base('#4c5a3c');
        const px = (z) => Math.sin(z / 18) * 7;
        for (let z = -T.hz + 10; z < T.hz + 6; z += 5) T.paintLocal((px(z) + px(z + 5)) / 2, z + 2.5, 5.5, 6.2, '#5c5146', -Math.atan2(px(z + 5) - px(z), 5) * 0);
        for (let k = 0; k < 7; k++) T.disc((T.rng() - 0.5) * T.hx * 1.8, (T.rng() - 0.5) * T.hz * 1.8, 6 + T.rng() * 6, 5 + T.rng() * 5, '#5c5146', 5);
        // Castillo arriba (norte)
        T.put(0, -T.hz + 14, A.ruinCastle, {}, 0, true);
        // Cementerio y capilla
        const gx = T.hx * 0.5, gz = T.hz * 0.12;
        T.paintLocal(gx, gz, 26, 28, '#3f4a33');
        T.put(gx, gz - 9, A.chapel, {}, 0, true);
        for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) T.put(gx - 9 + i * 4.5, gz + 2 + j * 4, A.grave, {}, (T.rng() - 0.5) * 0.2, true);
        T.put(gx, gz, (b) => { fenceRect(b, 26, 28, '#111827', { h: 1.8, step: 0.6, post: 0.07, rails: [1.7], mat: 'metal', gapW: 4 }); return 0; }, {}, 0, true);
        // Casas a los lados del camino
        for (const [z, sd] of [[-14, -1], [-12, 1], [4, -1], [22, -1], [26, 1], [38, -1]]) {
            if (sd > 0 && Math.abs(z - gz) < 18) continue;
            const x = px(z) + sd * 16;
            T.put(x, z, T.rng() < 0.75 ? A.gothicHouse : A.spookyHouse, { w: 12, d: 10, lw: 18, ld: 16 }, sd > 0 ? -PI / 2 : PI / 2, true);
        }
        for (let z = -T.hz + 30; z < T.hz; z += 12) T.put(px(z) + 3.6, z, A.oldLamp, { light: '#a3e635' }, 0, true);
        T.scatter(8, A.deadTree);
    },
    // Finca de lujo: mansión, jardín formal con fuente, pista de tenis, piscina y puerta de entrada
    'Sociedad Sibarita': (T) => {
        T.base(GC.lawnDark, 1);
        T.paintLocal(0, T.hz * 0.6, 7, T.hz * 0.9, GC.gravel, 0, 6);
        T.put(0, -T.hz + 8.5, A.mansion, {}, 0, true);
        T.put(0, T.hz * 0.35 + 3, A.formalGarden, { w: 22, d: 18 }, 0, true);
        T.put(T.hx - 8, 7, A.tennisCourt, { k: 0.78 }, 0, true);
        T.put(-T.hx + 9, 9, A.pool, { w: 11, d: 6 }, PI / 2, true);
        T.put(-T.hx + 5, -2, A.shed, { w: 6, d: 5, wall: '#f8fafc', roof: '#57534e' }, PI / 2);
        for (const x of [-4.5, 4.5]) T.put(x, T.hz - 1, (b) => {
            asProp('gatePost', () => {   // pilar de la verja con remate y farol
                b('box', 0, 0, 0, 1.6, 0.5, 1.6, '#d6d3d1');
                b('box', 0, 0.5, 0, 1.4, 2.9, 1.4, '#e7e5e4', { mat: 'ashlar' });
                b('box', 0, 3.4, 0, 1.7, 0.25, 1.7, '#d6d3d1');
                b('sphere', 0, 3.65, 0, 1, 1, 1, '#e7e5e4');
                b('box', -Math.sign(x) * 0.75, 2.2, 0.75, 0.3, 0.5, 0.3, '#fff1c1', { mat: 'lamp' });
            })();
            return 1;
        }, {}, 0, true);
        // Verja de hierro entre los pilares (dos hojas abiertas)
        T.put(0, T.hz - 1, (b) => {
            for (const s of [-1, 1]) asProp('fence', () => {
                const x0 = s * 3.75, ang = s * 1.1, L = 3.4;
                for (let k = 0; k <= 10; k++) { const t = k / 10 * L; b('box', x0 - s * Math.cos(ang) * t, 0, Math.sin(ang) * t, 0.05, 2.6, 0.05, '#1f2937', { mat: 'metal' }); }
                for (const y of [0.3, 2.3]) b('box', x0 - s * Math.cos(ang) * L / 2, y, Math.sin(ang) * L / 2, L, 0.08, 0.06, '#1f2937', { mat: 'metal', ry: s * ang });
            })();
            return 0;
        }, {}, 0, true);
        T.put(0, T.hz - 1, (b) => { fence(b, -T.hx + 1, 0, -6, 0, GC.hedge, { h: 1.4, post: 0.9, solid: true, rails: [] }); fence(b, 6, 0, T.hx - 1, 0, GC.hedge, { h: 1.4, post: 0.9, solid: true, rails: [] }); return 0; }, {}, 0, true);
        T.scatterRing(8, T.hx + 2, A.tree, { color: '#3f8a35' });
    },
    // Autocine: pantalla gigante, filas de coches en abanico, altavoces, bar y taquilla
    'Carretes Comprometidos': (T) => {
        // Autocine en el campo: valla de tablones, pantalla sobre caballetes, filas de césped con coches
        // mirando a la pantalla y calles de asfalto entre ellas, altavoces, bar, cabina, granero de piedra,
        // taquilla en la entrada y un cartel grande con flecha junto al camino
        T.base(GC.lawn, 1);
        const W = T.hx * 2 + 4, D = T.hz * 2 + 4;
        T.put(0, -D / 2 + 2, A.driveInScreen, {}, 0, true);
        for (let r = 0; r < 3; r++) {
            const z = -D / 2 + 12 + r * 6.5;
            T.paintLocal(0, z + 3, W - 8, 2.6, GC.asphalt);
            for (let x = -W / 2 + 5; x <= W / 2 - 5; x += 3.4) {
                T.put(x - 1.2, z + 1.4, (b) => { b('box', 0, 0, 0, 0.15, 1.2, 0.15, '#57534e'); b('box', 0, 1.2, 0, 0.5, 0.4, 0.3, '#1f2937'); return 0; }, {}, 0, true);
                if (T.rng() < 0.7) T.put(x, z, A.car, {}, PI, true);
            }
        }
        T.paintLocal(-W / 2 + 3, 0, 3, D - 6, GC.asphalt);
        T.paintLocal(W / 2 - 3, 0, 3, D - 6, GC.asphalt);
        T.paintLocal(W / 2 - 6, D / 2 + 6, 4, 14, GC.asphalt);   // (camino de entrada)
        // Valla de tablones con la entrada en la esquina
        T.put(0, 0, (b) => { fenceRect(b, W, D, '#8b5a2b', { h: 2.6, step: 2.4, post: 0.3, solid: true, rails: [], mat: 'wood', gap: (W / 2 - 6 + W / 2) / W, gapW: 6 }); return 0; }, {}, 0, true);
        T.put(-W / 2 + 8, D / 2 - 6, A.snackBar, {}, PI, true);
        T.put(6, D / 2 - 5, A.shed, { w: 5, d: 4, wall: '#8b5a2b', roof: '#94a3b8' }, PI, true);
        T.put(W / 2 - 1.5, D / 2 + 2.5, A.shed, { w: 4, d: 4, wall: '#a16207', roof: '#94a3b8' }, PI, true);
        T.put(-W / 2 - 5, D / 2 - 5, A.stoneBarn, {}, PI / 2, true);
        T.put(W / 2 + 10, D / 2 + 2, A.cinemaSign, {}, -0.5, true);
        T.put(W / 2 + 3, D / 2 + 12, A.utilityPole, {}, 0, true);
        for (const [x, z] of [[-W / 2 - 3, -4], [-W / 2 - 4, 8], [W / 2 + 4, -10], [W / 2 + 5, 2], [-6, D / 2 + 4], [5, D / 2 + 5], [-W / 2 + 4, -D / 2 - 4], [W / 2 - 4, -D / 2 - 5]])
            T.put(x, z, A.tree, { color: pick(T.rng, ['#d9c234', '#c9b52c', '#e0c93a']) }, 0, true);
    },
    // Lago con isla: casas de la orilla con embarcaderos, faro en la isla
    'Balsa Botín': (T) => {
        // Lago con una isla en medio y fábricas en la orilla oeste: nave alta de ladrillo oscuro con
        // chimenea y taller de diente de sierra sobre una explanada, muelle largo hacia el agua, cajas,
        // sauces y pinos; en la isla, una casa grande oscura con entramado claro, anexo y pinos
        // (el lago se excava después de colocar el pueblo: todo lo de tierra va en la orilla oeste)
        T.put(0, 0, A.lakeHouse, { w: 12, d: 8, timber: true, roof: '#b8322a', lantern: true }, PI / 2, true);
        T.put(5.5, 6, A.shed, { w: 4, d: 4, wall: '#3f3f46', roof: '#1f2328' }, PI / 2, true);
        for (const [x, z] of [[-6, 6], [7, -6], [-6, -7], [-2, 9], [8, 1]]) T.put(x, z, A.pine, {}, 0, true);
        T.paintLocal(-36, 2, 22, 34, GC.asphalt, 0, 9);
        T.put(-40, -8, A.lakeFactory, {}, PI / 2, true);
        T.put(-38, 12, A.lakeWorkshop, {}, PI / 2, true);
        T.put(-21, 0, A.pier, { len: 16, w: 6 }, PI / 2, true);
        for (const [x, z] of [[-30, 4], [-31, -2], [-29, 16]]) T.put(x, z, A.crates, {}, T.rng(), true);
        T.put(-33, 20, A.truck, { cab: '#1f2937', box: '#57534e' }, 0, true);
        for (const [x, z] of [[-28, 22], [-46, -22], [-50, 6]]) T.put(x, z, A.pine, {}, 0, true);
        for (const [x, z] of [[-24, -14], [-26, 26], [-48, 22]]) T.put(x, z, A.willow, {}, 0, true);
        for (const z of [-18, 20]) T.put(-27, z, A.lamp, {}, 0, true);
    },
    // Pueblo del tomate: diner con tomate gigante, calle mayor, mercado de verduras e invernaderos
    'Pueblo Tomate': (T) => {
        // Cruce de carreteras en el campo: bar del tomate en medio de una explanada de grava, patio
        // tapiado con contenedores a un lado, puesto de comida al otro, remolque, cercas y barro
        let sd = 9137; const lr = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
        T.base(GC.lawn, 1);
        T.paintLocal(0, 2, T.hx * 2 + 12, 30, GC.gravel, 0, 6);
        for (let k = 0; k < 9; k++) T.disc((lr() - 0.5) * T.hx * 2.2, (lr() - 0.5) * T.hz * 2.6, 5 + lr() * 7, 4 + lr() * 5, GC.dirt, 5);
        T.paintLocal(0, 12, T.hx * 2 + 40, 8, GC.asphalt);
        T.paintLocal(0, 12, T.hx * 2 + 40, 0.35, GC.yellow);
        T.powerLine([[-T.hx - 30, 16.6], [T.hx + 30, 16.6]], { step: 22, lamp: true });
        T.put(0, -2, A.tomatoDiner, {}, 0, true);
        // Patio tapiado de ladrillo con garaje y contenedores
        T.put(-19, -3, (b) => {
            b.g('rect', 0, 0, 14, 12, GC.dirt, { tex: 5 });
            fenceRect(b, 14, 12, PAL.brick[0], { h: 2.2, step: 2.4, post: 0.4, solid: true, rails: [], gap: 0.5 });
            return 7;
        }, {}, 0, true);
        T.put(-21, -4, A.desertBlock, { w: 8, d: 8, floors: 1 }, 0, true);
        T.put(-17, 7, A.containerStack, { n: 2, layers: 1 }, PI / 2, true);
        T.put(-27, 6, A.containerStack, { n: 1, layers: 2 }, 0.3, true);
        T.put(-10, 7, A.pallets, {}, 0.4, true);
        T.put(-11.5, 5.5, A.crates, {}, 0, true);
        // Puesto de comida, remolque y coches
        T.put(18, -2, A.foodStand, {}, 0, true);
        T.put(9, 6, A.truck, {}, PI / 2, true);
        T.put(25, 6, A.car, {}, 0.3, true);
        T.put(-6, 7.5, A.car, {}, PI / 2 + 0.2, true);
        // Cerca de madera por detrás, farolas y pinos
        T.put(0, -T.hz - 2, (b) => { fence(b, -T.hx, 0, T.hx, 0, '#8b5a2b', { h: 1.2, step: 3 }); return 0; }, {}, 0, true);
        for (const x of [-8, 8]) T.put(x, -9.5, A.lamp, {}, 0, true);
        for (const [x, z] of [[-30, -10], [30, -11], [33, 2], [-34, -2], [24, -14], [-25, -15]]) T.put(x, z, A.pine, {}, 0, true);
    },
    // Estación de investigación en el cráter: cúpula, laboratorios, parabólica, antena y focos
    'Socavón Soterrado': (T) => {
        // Cráter (el relieve lo hace Terrain3D: CRATER): en el centro del fondo llano, el meteorito
        // medio enterrado con grietas moradas alrededor, vallado y rodeado de instrumentos; alrededor,
        // el campamento de investigación (laboratorios, cúpula, remolque, generadores, antena);
        // trozos del meteorito por las paredes; focos y torre de vigía en el borde y pista de tierra
        // para bajar por el oeste; al norte, el almacén
        const R = 3.4 * T.S, RF = 1.7 * T.S;     // borde y fondo (m)
        const face = (x, z) => Math.atan2(-x, -z);   // (giro para que el +z local mire al centro)
        T.disc(0, 0, R * 2 + 6, R * 2 + 6, '#7a5a3f');
        T.disc(0, 0, R * 2 - 4, R * 2 - 4, '#6b4a33');
        T.disc(0, 0, RF * 2 + 2, RF * 2 + 2, '#5a3d2b');
        // Pista de tierra que baja desde el borde oeste
        T.paintLocal(-R * 0.62, 0, R * 0.9, 4.5, '#8a6a48');
        // Campamento vallado en el fondo (puerta hacia la pista) con el meteorito en el centro: grietas
        // moradas que salen de él, cúpulas, remolques, banderas e instrumentos apuntándole
        T.paintLocal(0, 0, 20, 14, '#78716c');
        T.put(0, 0, (b) => {
            for (let k = 0; k < 11; k++) {
                const a = k * 0.571 + (k % 3) * 0.13, L = 2 + (k * 7 % 4), r0 = 3.6 + L / 2;
                b.g('rect', Math.sin(a) * r0, Math.cos(a) * r0, 0.45, L, '#a855f7', { ...DECAL, glow: true, ry: a });
                b.g('rect', Math.sin(a + 0.1) * (r0 + L / 2), Math.cos(a + 0.1) * (r0 + L / 2), 0.28, 1.6, '#7c3aed', { ...DECAL, glow: true, ry: a + 0.5 });   // (rama)
            }
            return 0;
        }, {}, 0, true);
        T.put(0, 0, (b) => { fenceRect(b, 20, 14, '#a1a1aa', { h: 2.2, step: 2.5, post: 0.12, mat: 'metal', gapW: 5 }); return 0; }, {}, -PI / 2, true);
        T.put(0, 0, A.meteorCore, {}, 0.4, true);
        T.put(-3.6, -6.4, A.researchDome, {}, 0, true);
        T.put(3.6, 6.4, A.researchDome, {}, PI, true);
        T.put(4.6, -6.2, A.siteTrailer, {}, 0, true);
        T.put(-4.6, 6.2, A.siteTrailer, {}, 0, true);
        for (const [x, z] of [[-6.6, -9.6], [6.6, -9.6], [-6.6, 9.6], [6.6, 9.6]]) T.put(x, z, A.siteFlag, {}, 0, true);
        for (const [x, z] of [[5.4, 1.2], [-5.4, -1.2], [1.6, 4.8], [-1.6, -4.8]]) T.put(x, z, A.probe, {}, face(x, z), true);
        // Fuera de la valla: torre de andamios, laboratorios, generadores, antena y cajas (el oeste, libre para la pista)
        T.put(10.8, 0, A.scaffoldTower, {}, 0, true);
        T.put(9.8, -9.6, A.fieldLab, {}, face(9.8, -9.6), true);
        T.put(-6.4, -11.4, A.generator, {}, 0.3, true);
        T.put(6.2, -11.6, A.cableReel, {}, 0.2, true);
        T.put(9.8, 9.6, A.fieldLab, {}, face(9.8, 9.6), true);
        T.put(7.2, 11.2, A.generator, {}, PI - 0.4, true);
        T.put(-5.6, 12.2, A.cableReel, {}, 1.1, true);
        T.put(-9.6, -8.6, A.dish, {}, 0.6, true);
        T.put(-9.6, 8.8, A.crates, {}, 0.2, true);
        // Trozos del meteorito por el fondo y las paredes (no en la pista del oeste)
        for (let k = 0; k < 16; k++) {
            const a = k * 2.4, rr = (0.55 + (k * 37 % 50) / 200) * R;
            if (Math.abs(Math.sin(a)) < 0.3 && Math.cos(a) < 0) continue;
            T.put(Math.cos(a) * rr, Math.sin(a) * rr, A.meteorShard, {}, a, true);
        }
        // Cajas sueltas por el fondo y la pared
        for (const [a, r] of [[0.4, 0.75], [1.3, 0.6], [2.2, 0.8], [3.0, 0.55], [3.9, 0.72], [4.6, 0.62], [5.4, 0.85]]) T.put(Math.cos(a) * R * r, Math.sin(a) * R * r, A.crates, {}, a, true);
        // Focos y torre de vigía en el borde, mirando hacia dentro
        for (const a of [0.1, 1.0, 2.1, 3.1]) T.put(Math.cos(a) * (R + 1.5), Math.sin(a) * (R + 1.5), A.floodlight, {}, -a - PI / 2, true);
        T.put(0, R + 3, A.watchtower, {}, PI, true);   // (al sur: al norte está el almacén)
        // Almacén del borde norte: dos naves de chapa en paralelo sobre una explanada de tierra; la de delante,
        // con el tejado hundido, medio colgando sobre el cráter. Dentro contenedores, estanterías y palés
        // (las naves caen en la cuadrícula de 4 m: centros ≡ 2 (mód. 4) para que su contenido quede centrado)
        T.paintLocal(0, -40, 50, 34, '#6b4a33', 0, 5);
        const barns = [[2, -26, true], [2, -42, false]];   // (largo en x; la primera, con el borde del socavón por la mitad)
        for (const [x, z, edge] of barns) {
            T.put(x, z, A.metalBarn, { w: 20, d: 12, broken: edge }, 0, true);
            // Contenedores contra la pared norte (en la que cuelga, lejos del hueco); estanterías y palés
            T.put(x - 4.5, z - 2.6, A.shipContainer, { open: edge ? 'one' : 'both' }, PI / 2, true);
            T.put(x + 3.5, z - 2.6, A.shipContainer, { open: edge ? null : 'one' }, PI / 2, true);
            if (!edge) for (const dx of [-7.4, -4, 4, 7.4]) T.put(x + dx, z + 4.4, A.rackShelf, { w: 3.2 }, 0, true);
            T.put(x - 6.5, z + 1.2, A.pallet, { n: 3 }, 0.3, true);
            T.put(x + 6.8, z + 1.4, A.pallet, { n: 1 }, -0.2, true);
        }
        // Fuera: contenedor verde, palés, camión, carretilla y farolas
        T.put(-17, -36, A.shipContainer, { color: '#15803d', open: 'one' }, 0.05, true);
        for (const [x, z, n] of [[17, -30, 2], [19, -34, 1], [17, -44, 4]]) T.put(x, z, A.pallet, { n }, x * 0.3, true);
        T.put(-16, -50, A.truck, { cab: '#f59e0b', box: '#e5e7eb' }, 0, true);
        T.put(18, -50, A.forklift, {}, 0.8, true);
        for (const x of [-22, 22]) T.put(x, -24, A.lamp, {}, 0, true);
    },
    // Aeródromo ártico: pista con marcas, calle de rodaje, hangares, torre, depósitos, avionetas y radar
    'Aeródromo Ártico': (T) => {
        // Aeródromo en el hielo: pista con marcas, explanada, dos naves con bóveda rojas, torre de
        // control roja con balcones, mástil de radio, contenedores rojos, depósito, avionetas y hielo
        const rz = T.hz * 0.5, len = T.hx * 2 + 30;
        T.base(GC.snowPacked, 3);
        T.paintLocal(0, rz, len, 16, '#3f3f46');
        for (let x = -len / 2 + 10; x < len / 2 - 10; x += 12) T.paintLocal(x, rz, 6, 0.6, GC.dash);
        for (const s of [-1, 1]) {
            for (let k = 0; k < 6; k++) T.paintLocal(s * (len / 2 - 5), rz - 6 + k * 2.4, 4, 1.2, GC.dash);
            T.paintLocal(s * (len / 2 - 12), rz, 1.2, 14, GC.dash);
        }
        T.paintLocal(0, rz - 8.3, len, 0.4, GC.dash); T.paintLocal(0, rz + 8.3, len, 0.4, GC.dash);
        T.paintLocal(0, -T.hz * 0.05, T.hx * 2, 20, '#5d6168');
        T.paintLocal(-T.hx * 0.15, rz - 11, 6, 8, '#5d6168');
        T.put(-T.hx * 0.45, -T.hz * 0.62, A.hangar, { w: 16, l: 20 }, 0, true);
        T.put(T.hx * 0.15, -T.hz * 0.62, A.hangar, { w: 16, l: 20 }, 0, true);
        T.put(T.hx * 0.72, -T.hz * 0.55, A.controlTower, {}, 0, true);
        T.put(-T.hx * 0.88, -T.hz * 0.55, A.antennaMast, {}, 0, true);
        T.put(T.hx * 0.8, -T.hz * 0.02, A.fuelTank, {}, 0, true);
        for (const [x, z, r, n] of [[-T.hx * 0.85, -T.hz * 0.12, 0, 2], [T.hx * 0.5, T.hz * 0.12, PI / 2, 2], [-T.hx * 0.05, -T.hz * 0.12, 0.1, 1]])
            T.put(x, z, A.containerStack, { n, layers: 2, colors: ['#a3261f', '#b91c1c', '#7f1d1d'] }, r, true);
        T.put(-T.hx * 0.35, -T.hz * 0.02, A.plane, {}, 0.3, true);
        T.put(T.hx * 0.15, T.hz * 0.05, A.plane, { color: '#dc2626' }, -0.4, true);
        T.put(T.hx * 0.95, rz - 11, A.windsock, {}, 0, true);
        for (const [x, z] of [[-T.hx - 4, -T.hz * 0.8], [-T.hx * 0.2, -T.hz - 3], [T.hx * 0.5, -T.hz - 4], [T.hx + 4, -T.hz * 0.3]]) T.put(x, z, A.iceBlock, {}, 0, true);
    },
    // Circuito en el desierto: boxes, tribunas, pórtico de salida, coches de carreras y barreras de neumáticos
    'Circuito': (T) => {
        // Circuito de karts en la meseta: pista en serpentina de cuatro rectas unidas por curvas y una
        // vuelta exterior, con pianos rojos y blancos, boxes, pórtico de salida, tribuna, neumáticos,
        // palmeras del desierto entre las rectas y camiones del equipo
        T.base(GC.sand, 4);
        const pts = [], line = (a, c) => { const n = Math.max(1, Math.round(Math.hypot(c[0] - a[0], c[1] - a[1]) / 3)); for (let i = 0; i < n; i++) pts.push([a[0] + (c[0] - a[0]) * i / n, a[1] + (c[1] - a[1]) * i / n]); };
        const arc = (cx, cz, r, a0, a1) => { const n = Math.max(2, Math.round(Math.abs(a1 - a0) * r / 3)); for (let i = 0; i < n; i++) { const a = a0 + (a1 - a0) * i / n; pts.push([cx + r * Math.cos(a), cz + r * Math.sin(a)]); } };
        const X = 20, R7 = 7;
        line([-X, -21], [X, -21]); arc(X, -14, R7, -PI / 2, PI / 2);
        line([X, -7], [-X, -7]); arc(-X, 0, R7, -PI / 2, -3 * PI / 2);
        line([-X, 7], [X, 7]); arc(X, 14, R7, -PI / 2, PI / 2);
        line([X, 21], [-30, 21]); arc(-30, 13, 8, PI / 2, PI);
        line([-38, 13], [-38, -13]); arc(-30, -13, 8, PI, 1.5 * PI);
        line([-30, -21], [-X, -21]);
        const N = pts.length;
        for (let i = 0; i < N; i++) {
            const a = pts[i], c = pts[(i + 1) % N], dx = c[0] - a[0], dz = c[1] - a[1], L = Math.hypot(dx, dz) || 1, nx = -dz / L, nz = dx / L;
            for (const sg of [-1, 1]) paintSeg(T, [a[0] + nx * sg * 4, a[1] + nz * sg * 4], [c[0] + nx * sg * 4, c[1] + nz * sg * 4], 0.9, i % 2 ? '#dc2626' : '#f8fafc');
        }
        for (let i = 0; i < N; i++) { const a = pts[i], c = pts[(i + 1) % N]; paintSeg(T, a, c, 7.2, GC.asphaltDark); T.disc(a[0], a[1], 7.2, 7.2, GC.asphaltDark); }
        paintSeg(T, [-2, -24.6], [-2, -17.4], 1.2, '#f8fafc');
        // Boxes, pórtico, tribuna, neumáticos y coches
        T.paintLocal(0, -33, 40, 12, GC.asphalt);
        T.put(-4, -34, A.pitGarages, { n: 6 }, 0, true);
        T.put(-2, -21, A.startGantry, {}, PI / 2, true);
        T.put(0, 30, A.grandstand, { l: 30 }, PI, true);
        T.put(16, -36, A.snackBar, {}, 0, true);
        for (let k = 0; k < 4; k++) T.put(4 + k * 4, -27.5, A.raceCar, {}, -PI / 2, true);
        for (const [x, z, r] of [[X + 12, -14, PI / 2], [X + 12, 14, PI / 2], [-X - 12, 0, PI / 2], [-43, 0, PI / 2]]) T.put(x, z, A.tireWall, { n: 9 }, r, true);
        T.put(-26, -34, A.truck, { cab: '#111827', box: '#dc2626' }, PI / 2, true);
        T.put(-26, -29, A.truck, { cab: '#1d4ed8', box: '#facc15' }, PI / 2, true);
        for (const [x, z] of [[-12, -14], [4, -14], [14, 0], [-6, 0], [-14, 14], [6, 14], [-30, 0], [26, 0], [-34, 30], [30, 30]]) T.put(x, z, A.palm, {}, 0, true);
    },
    'Gasolinera Desierto': (T) => {
        T.put(0, 2, A.gasStation, {}, 0, true);
        T.put(-T.hx - 3, 6, A.billboard, {}, PI / 2, true);
        T.put(T.hx + 4, 4, A.truck, {}, 0.1, true);
        T.put(T.hx - 2, -10, A.car, {}, 1.2, true);
    },
    // Patio de contenedores: pasillos pintados, pilas en filas, grúa pórtico, nave, carretillas y oficina
    'Containers': (T) => {
        // Patio de contenedores tapiado: muro de ladrillo, una gran grúa pórtico de celosía que pasa por
        // encima de las pilas de contenedores de colores, nave de ladrillo con bóveda y claraboyas, almacén
        // de dos plantas, aparcamiento con plazas delante y contenedores sueltos fuera
        const W = 38, D = 30, COLS = CONT_COLORS;
        T.base(GC.dirt, 5);
        T.paintLocal(0, 0, W, D, GC.asphalt);
        T.paintLocal(8, D / 2 + 8, 20, 16, GC.asphalt);
        for (let k = 0; k < 4; k++) T.paintLocal(1 + k * 4.4, D / 2 + 11, 0.3, 4.5, GC.dash);
        brickWallRun(T, -W / 2, -D / 2, W / 2, -D / 2);
        brickWallRun(T, -W / 2, -D / 2, -W / 2, D / 2);
        brickWallRun(T, W / 2, -D / 2, W / 2, D / 2);
        brickWallRun(T, -W / 2, D / 2, W / 2, D / 2, (t) => t > 0 && t < 14);
        // Pilas de contenedores en filas (pasillos entre ellas) bajo la grúa
        for (let z = -11; z <= 3; z += 7) for (let x = -14; x <= 8; x += 6.5)
            if (!(x > 5 && z > 0)) T.put(x, z, A.containerStack, { n: 2, layers: 3, colors: COLS }, 0, true);
        T.put(-3, -4, A.gantry, { span: 32, color: '#f2b705' }, 0, true);
        T.put(-10, 10.5, A.hangar, { w: 8, l: 12, color: '#8a4b3c' }, PI / 2, true);
        T.put(14, -9, A.junkOffice, {}, PI / 2, true);
        T.put(-16, 12, A.shed, { w: 4, d: 4, wall: '#8a4b3c', roof: '#d6d3d1' }, PI / 2, true);
        T.put(13, 9, A.pallets, {}, 0.3, true);
        T.put(5, 11, A.forklift, {}, 0.8, true);
        // Fuera: aparcamiento, contenedores sueltos, farolas y pinos
        T.put(8, D / 2 + 9, A.car, { color: '#2563eb' }, 0.1, true);
        for (const [x, z, r] of [[-12, D / 2 + 7, 0.2], [-8, D / 2 + 8, 0.1], [W / 2 + 8, 4, PI / 2], [W / 2 + 7, -10, PI / 2]]) T.put(x, z, A.containerStack, { n: 1, layers: 1, colors: COLS }, r, true);
        for (const [x, z] of [[-1, D / 2 + 3], [18, D / 2 + 14]]) T.put(x, z, A.lamp, {}, 0, true);
        for (const [x, z] of [[-W / 2 - 5, 10], [-W / 2 - 6, -6], [W / 2 + 4, D / 2 + 6], [-4, -D / 2 - 6], [12, -D / 2 - 7]]) T.put(x, z, A.pine, {}, 0, true);
    },
    'Casa Batman': (T) => {
        // Mansión de piedra sobre el mar: jardín cerrado por un muro bajo con setos por dentro, portada de
        // arco en el eje, césped a los lados del paseo, arbustos de bola, pinos y dos caminos que suben
        // por los lados
        T.base(GC.lawn, 1);
        // (todo el conjunto se gira 90º para que la mansión dé la espalda al mar, que está al este)
        const Rt = -PI / 2;
        const cR = Math.cos(Rt), sR = Math.sin(Rt), P = (x, z) => [x * cR + z * sR, -x * sR + z * cR];
        const put = (x, z, fn, o, r) => T.put(...P(x, z), fn, o, r + Rt, true);
        const paint = (x, z, w, d, c, r, tex) => T.paintLocal(...P(x, z), w, d, c, r + Rt, tex);
        const W = 32, D = 26, gz = 4;
        put(0, -12, A.stoneMansion, {}, 0);
        paint(0, gz + 4, 3.4, D - 10, GC.paving, 0, 8);
        for (const sx of [-1, 1]) paint(sx * (W / 2 + 5), -4, 7, 40, GC.asphalt, 0);
        put(0, gz, (b) => { fenceRect(b, W, D, '#9c9182', { h: 1.4, step: 2.4, post: 0.5, solid: true, rails: [], gapW: 3.6 }); return 0; }, {}, 0);
        for (const sx of [-1, 1]) for (let k = 0; k < 6; k++) put(sx * (W / 2 - 1.4), gz - D / 2 + 3 + k * 4, (b) => { asProp('hedge', () => hedgeBox(b, 0, 0, 0, 1.4, 1.6, 3.6))(); return 0; }, {}, 0);
        for (const sx of [-1, 1]) put(sx * 8.5, gz + D / 2 - 1.4, (b) => { asProp('hedge', () => hedgeBox(b, 0, 0, 0, 12, 1.3, 1.4))(); return 0; }, {}, 0);
        put(0, gz + D / 2, (b) => {
            asProp('gatePost', () => {
                for (const x of [-2.4, 2.4]) b('box', x, 0, 0, 1.4, 3.6, 1.4, '#9c9182');
                b('box', 0, 2.9, 0, 6.2, 1.0, 1.4, '#b8ad9a');
                b('cylc', 0, 2.6, 0, 3.4, 1.3, 1.6, '#9c9182', { rx: PI / 2 });
            })();
            return 0;
        }, {}, 0);
        for (const [x, z] of [[-9, gz + 4], [9, gz + 4]]) put(x, z, (b) => { asProp('hedge', () => b('sphere', 0, 1.1, 0, 2.6, 2.2, 2.6, GC.hedge))(); return 0; }, {}, 0);
        for (const [x, z] of [[-13, -4], [13, -4], [-6, gz + 13], [6, gz + 13], [-20, -18], [20, -18], [-22, 6], [22, 8], [-14, -22], [14, -22]]) put(x, z, A.pine, {}, 0);
    },
    // Camping de caravanas: calle central, parcelas con toldo y mesa, hoguera comunal y aseos
    'Carabanas': (T) => {
        T.base('#9fbf6a');
        T.paintLocal(0, 0, 6, T.hz * 2, GC.dirt);
        for (let z = -T.hz + 6; z < T.hz - 4; z += 10) {
            T.put(-7.5, z, A.caravan, {}, PI, true);
            T.put(7.5, z + 5, A.caravan, {}, 0, true);
        }
        T.put(5.5, T.hz + 9, A.campSign, {}, 0.25, true);
        for (let z = -T.hz + 11; z < T.hz - 4; z += 10) T.put(0, z, A.lightString, { len: 9 }, 0, true);
        T.put(0, T.hz + 6, A.campfire, {}, 0, true);
        T.put(0, -T.hz + 2, A.shed, { w: 8, d: 8, wall: '#e5e7eb', roof: '#16a34a' }, 0, true);
        for (let z = -T.hz + 8; z < T.hz; z += 16) T.put(3.4, z, A.oldLamp, {}, 0, true);
    },
    'Motel': (T) => {
        T.base(GC.asphaltDark);
        T.put(4, -4, A.motel, {}, 0, true);
        for (let k = 0; k < 5; k++) { T.paintLocal(-12 + k * 4, 13.5, 0.2, 5, GC.dash); if (T.rng() < 0.6) T.put(-10 + k * 4, 13.5, A.car, {}, PI, true); }
    },
    'Campo de Fútbol': (T) => {
        T.put(0, 0, A.pitch, {}, 0, true);
        T.paintLocal(T.hx + 16, -T.hz, 14, 22, GC.asphaltDark);
        for (let k = 0; k < 4; k++) T.put(T.hx + 13 + (k % 2) * 6, -T.hz - 6 + Math.floor(k / 2) * 8, A.car, {}, 0, true);
    },
    // Aldea de astilleros en lo alto de una peña: el barco a medio hacer en su grada, en medio, y alrededor casas largas de paja
    // de varios tamaños, una poza helada para pescar, secaderos, leña, piedras talladas y serbales rojos
    'Pueblo Vikingo': (T) => {
        T.base(GC.snowPacked, 3);
        const dirt = (x, z, w, d) => T.disc(x, z, w, d, GC.dirt, 5);
        // Suelo pisado: la era del astillero y sendas de una casa a otra
        dirt(1, 4, 15, 27); dirt(6, -6, 12, 9); dirt(-8, 9, 9, 7);
        for (const [a, c] of [[[-13, -7], [0, -8]], [[-13, 8], [-4, 6]], [[0, -13], [2, -4]], [[14, -10], [4, -6]], [[14, 6], [5, 8]], [[-3, 19], [0, 12]]]) paintSeg(T, a, c, 3, GC.dirt, 5);
        T.put(1, 4, A.slipShip, {}, 0.3, true);
        T.put(0, -20, A.vikingHall, { w: 12, d: 12 }, 0, true);              // la casa grande, mirando al astillero
        T.put(-18, -8, A.vikingHall, { w: 8, d: 12 }, PI / 2, true);
        T.put(-18, 7, A.vikingHall, { w: 12, d: 12 }, PI / 2, true);
        T.put(19, -11, A.vikingHall, { w: 8, d: 12 }, -PI / 2, true);
        T.put(19, 4, A.vikingHall, { w: 12, d: 8 }, -PI / 2, true);
        T.put(-7, 23, A.vikingHall, { w: 8, d: 8 }, PI, true);
        T.put(17, 19, A.icePool, {}, 0.3, true);
        for (const [x, z, r] of [[8, 21, 0.2], [10.5, 14.5, 1.3]]) T.put(x, z, A.fishRack, {}, r, true);
        for (const [x, z] of [[-8.5, 0], [10, -5]]) T.put(x, z, A.campfire, {}, 0, true);
        for (const [x, z, r] of [[-7.5, -13, 0.4], [8.5, -14.5, -0.3], [-10, 15.5, 0.9]]) T.put(x, z, A.runeStone, {}, r, true);
        T.put(21, -22, A.watchtower, { roof: '#9c7c48' }, 0.4, true);
        for (const [x, z, r] of [[-9.5, -19, 0], [11, 9.5, 0.3]]) T.put(x, z, A.logPile, {}, r, true);
        for (const [x, z, s] of [[-25, 0, 1.1], [11.5, -21, 1.0], [5, 28, 0.95], [-17, 18, 1.05]]) if (T.reliefL(x, z, 3) <= 3) T.put(x, z, A.tree, { kind: 'serbal', color: '#d2492b', size: s }, 0, true);
        // Peñas en el borde de la meseta
        const lr = T.rng;
        for (let k = 0; k < 18; k++) {
            const a = k / 18 * PI * 2 + lr() * 0.2, x = Math.sin(a) * 28, z = Math.cos(a) * 27, s = 1.4 + lr() * 1.6;
            if (T.reliefL(x, z, 2) <= 4 && Math.hypot(x - 17, z - 19) > 11) T.put(x, z, (b) => { asProp('stoneLantern', () => { b('rock', 0, -0.4, 0, s * 1.3, s, s, '#8d8a83', { mat: 'flat', ry: s * 9 }); b('rock', s * 0.8, -0.4, 0.4, s * 0.7, s * 0.6, s * 0.7, '#a09b91', { mat: 'flat', ry: s * 5 }); })(); return 0; }, {}, 0, true);
        }
        T.scatterRing(9, T.hz + 16, A.pine, { snow: true });
    },
    'Discoteca': (T) => {
        T.base(GC.asphaltDark);
        T.put(0, -T.hz * 0.3, A.disco, {}, 0, true);
        for (let k = 0; k < 6; k++) {
            T.paintLocal(-12 + k * 4.4, T.hz * 0.7, 0.2, 5, GC.dash);
            if (T.rng() < 0.65) T.put(-10 + k * 4.4, T.hz * 0.7, A.car, {}, PI, true);
        }
        for (const x of [-T.hx + 2, T.hx - 2]) T.put(x, T.hz * 0.4, A.lamp, {}, x > 0 ? PI : 0, true);
    },
    'Silla Madera': (T) => {
        T.disc(0, 0, 34, 40, GC.snowPath);
        // (la silla gigante está hecha con piezas de construcción, que se pueden editar: mapBuilds.js)
        T.put(-T.hx - 4, T.hz * 0.6, A.workshop, {}, PI / 2, true);
        T.put(T.hx + 3, T.hz * 0.5, A.logPile, {}, 0, true);
    },
    'Pico Polar': (T) => {
        T.disc(0, 0, 40, 40, '#e0f2fe');
        T.put(0, 0, A.iceCastle, {}, 0, true);
    },
    // Cruce de carretera en un claro verde entre la nieve: glorieta con la churrería delante, gasolinera,
    // tienda, casas con jardín, frontón y el silo de la harina
    'Caserío Colesterol': (T) => {
        const RW = 7.5, SW = 1.4, Z = 3, X = -1, CREAM = '#fff4dc';
        // Claro de hierba de borde irregular (más grande que el pueblo) con calvas de tierra
        T.disc(0, 0, T.hx * 2 + 18, T.hz * 2 + 12, GC.lawn, 1);
        for (const [x, z, w, d] of [[-32, -20, 26, 22], [32, -18, 28, 24], [-31, 20, 28, 22], [33, 19, 26, 24], [2, 27, 40, 16], [4, -27, 44, 14]]) T.disc(x, z, w, d, GC.lawn, 1);
        for (const [x, z, w, d] of [[-40, 8, 6, 4], [38, -8, 7, 5], [14, -30, 8, 4], [-12, 31, 7, 4]]) T.disc(x, z, w, d, GC.dirt, 5);
        // Carretera este-oeste (fuera del pueblo sigue como camino de tierra), calle al sur y glorieta
        for (const sx of [-1, 1]) T.paintLocal(sx * (T.hx + 11), Z, 18, 5, GC.dirt, 0, 5);
        const L = T.hx * 2 + 6, S0 = T.hz + 3 - Z;
        T.paintLocal(0, Z, L, RW + SW * 2, GC.sidewalk);
        T.paintLocal(X, Z + S0 / 2, RW + SW * 2, S0, GC.sidewalk);
        T.disc(X, Z, 23, 23, GC.sidewalk);
        T.paintLocal(0, Z, L, RW, GC.asphalt);
        T.paintLocal(X, Z + S0 / 2, RW, S0, GC.asphalt);
        T.disc(X, Z, 20.2, 20.2, GC.asphalt);
        T.disc(X, Z, 8, 8, GC.curb); T.disc(X, Z, 7.4, 7.4, GC.lawnDark, 1);
        T.put(0, 0, (b) => {   // (rayas, como pintura en 3D: nítidas)
            for (let x = 13; x < T.hx - 2; x += 7) for (const s of [-1, 1]) b.g('rect', X + s * x, Z, 3, 0.25, GC.dash, DECAL);
            for (let z = Z + 13; z < T.hz; z += 7) b.g('rect', X, z, 0.25, 3, GC.dash, DECAL);
            for (let k = 0; k <= 4; k++) b.g('rect', 20.9, -14.4 + k * 2.7, 5, 0.12, GC.dash, DECAL);
            return 0;
        }, {}, 0, true);
        // Glorieta: mojón de caminos entre flores
        T.put(X, Z, A.guidepost, {}, 0, true);
        for (let k = 0; k < 4; k++) { const a = k * PI / 2 + PI / 4; T.put(X + Math.sin(a) * 2.6, Z + Math.cos(a) * 2.6, A.planter, {}, a, true); }
        // Al norte: churrería con su silo, gasolinera al oeste y tienda al este, con aparcamiento en medio
        T.put(X, -15.5, A.churreria, {}, 0, true);
        T.paintLocal(X, -4.5, 9, 6, GC.paving, 0, 8);
        T.put(X - 7.5, -26, A.silo, { r: 4, h: 10 }, 0, true);
        T.put(X + 6, -25.5, A.crates, {}, 0.2, true);
        T.put(-26, -9.5, A.gasStation, {}, 0, true);
        T.paintLocal(18.5, -9, 10, 13, GC.asphaltDark);
        T.put(21, -13, A.car, { color: '#2f8f9d' }, PI / 2, true);
        T.put(21, -7.6, A.car, { color: '#d9a441' }, -PI / 2, true);
        T.put(32, -12, A.shop, { w: 12, d: 10, wall: CREAM }, 0, true);
        // Al sur: casas mirando a la carretera y a la calle, y el frontón
        T.put(-27, 18, A.house, { w: 13, d: 14, lw: 15, ld: 16, floors: 2, wall: '#e9e4d8', roof: '#8b5a3c', fence: true }, PI, true);
        T.put(-12.8, 18.5, A.house, { w: 12, d: 13, lw: 13, ld: 16, floors: 1, wall: '#c9d3dc', roof: '#4b5563' }, PI, true);
        T.put(12.5, 18.5, A.house, { w: 13, d: 14, lw: 14, ld: 16, floors: 2, wall: '#f0dcc0', roof: '#9a4a2c', fence: true }, PI, true);
        T.put(30, 18.5, A.fronton, { w: 12, d: 15 }, PI, true);
        // Calle: farolas, parada, coches, bancos y postes de la luz por detrás
        for (const [x, z, r] of [[-34, 8.4, PI / 2], [-15, 8.4, PI / 2], [13, 8.4, PI / 2], [23, 8.4, PI / 2], [-13.5, -2.4, -PI / 2], [12, -2.4, -PI / 2], [37, -2.4, -PI / 2]]) T.put(x, z, A.lamp, {}, r, true);
        T.put(18, 9.2, A.busStop, {}, PI, true);
        T.put(-20, 4.9, A.car, {}, PI / 2, true);
        T.put(29, 1.1, A.truck, {}, -PI / 2, true);
        T.put(-9.5, -4.2, A.bench, {}, 0, true);
        T.put(7.5, -4.2, A.bench, {}, 0, true);
        T.put(22.5, 27, A.dumpster, {}, 0, true);
        T.powerLine([[-T.hx - 14, -4.2], [-T.hx + 0.5, -4.2]], { step: 14 });
        // Árboles redondos en los jardines y abetos nevados donde vuelve la nieve
        for (const [x, z, s] of [[-37, 13, 1.2], [-20, 27, 1.1], [-5.8, 26, 0.9], [21.5, 12, 1], [21, 23, 1.2], [38, 27, 1.1], [38, -20, 1.2], [13, -21, 1.1], [24.5, -21, 1], [-15, -21, 1.1], [-38, -21, 1.2]]) T.put(x, z, A.tree, { size: s }, 0, true);
        for (const [x, z] of [[-52, -14], [-50, 14], [-44, 27], [-30, 36], [-8, 37], [12, 36], [30, 36], [47, 24], [52, -12], [46, -27], [20, -37], [-18, -36]]) T.put(x, z, A.pine, { snow: true }, 0, true);
    },
};

// ---------- Objetos rompibles ----------
// Cada llamada a uno de estos arquetipos (o a fence) es un objeto del mapa con vida: sus piezas se
// marcan con it.prop = grupo { name, items } y World.js las quita de la rejilla y las oculta al romperse.
// Si un objeto se dibuja dentro de otro (p. ej. un banco de una plaza), cuenta solo el de fuera.
// Muro de ladrillo de 3,2 m por tramos de 4 m (cada tramo, con su pilastra y remate, es un objeto
// rompible), de (x0, z0) a (x1, z1) en coordenadas del pueblo; skip(t) deja huecos (t: desde el centro)
function brickWallRun(T, x0, z0, x1, z1, skip, brick = '#8a4b3c', cap = '#a8a29e') {
    T.put((x0 + x1) / 2, (z0 + z1) / 2, (b) => {
        const L = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(L / 4)), ux = (x1 - x0) / L, uz = (z1 - z0) / L, ang = Math.atan2(ux, uz);
        for (let i = 0; i < n; i++) {
            const t = -L / 2 + (i + 0.5) * L / n;
            if (skip && skip(t)) continue;
            asProp('brickWall', () => {
                b('box', ux * t, 0, uz * t, 0.55, 3.2, L / n + 0.02, brick, { ry: ang });
                b('box', ux * t, 3.2, uz * t, 0.75, 0.22, L / n + 0.04, cap, { ry: ang });
                b('box', ux * (t - L / n / 2), 0, uz * (t - L / n / 2), 0.85, 3.5, 0.85, shade(brick, 0.88), { ry: ang });
            })();
        }
        return 0;
    }, {}, 0, true);
}
// Tramo de pista o calle pintado de a a c ([x, z] del pueblo)
function paintSeg(T, a, c, wd, col, tex) {
    T.paintLocal((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, Math.hypot(c[0] - a[0], c[1] - a[1]) + 0.3, wd, col, -Math.atan2(c[1] - a[1], c[0] - a[0]), tex);
}

const BREAKABLE = [
    'vigia', 'vigiaConsola', 'guidepost', 'slipShip', 'fishRack', 'icePool', 'watchtower',
    'dumpster', 'pallets', 'planter', 'kiosk', 'bench', 'streetTree', 'busStop', 'newsBox', 'bikeRack', 'phoneBooth',
    'hydrant', 'bin', 'deadTree', 'tractor', 'hayBales', 'car', 'truck', 'plane', 'boat', 'tree', 'poplar', 'pine', 'palm',
    'picnic', 'campfire', 'forklift', 'junkPile', 'carStack', 'tires', 'crates', 'logPile', 'grave', 'festiveTree',
    'marketStall', 'saltPile', 'runeStone', 'raceCar', 'tireWall', 'stoneLantern', 'caravan', 'fuelTank',
    'lamp', 'oldLamp', 'cityLamp', 'clockTower', 'iceBlock', 'alpineTower', 'marketHall', 'crane', 'crusher', 'driveInScreen', 'lanternTower', 'orientalGate', 'paperLantern', 'carCubes', 'cinemaSign', 'treeFort', 'utilityPole', 'fireTower', 'willow', 'scaffoldTower', 'researchDome', 'siteTrailer', 'siteFlag', 'meteorRock', 'gantry', 'gazebo', 'playground', 'gardenLight', 'trafficLight', 'streetSign', 'stopSign', 'bollard', 'fountain', 'campSign', 'lightString',
];
let KIT = null, PROPS = null, propDepth = 0, PROP_ON = null;   // (PROP_ON: piezas en las que se apoya el objeto: si caen, se rompe)
function asProp(name, fn) {
    return function (...args) {
        if (!KIT || propDepth) return fn.apply(this, args);
        const before = new Map();
        for (const [k, l] of KIT.items) before.set(k, l.length);
        propDepth++;
        let r;
        try { r = fn.apply(this, args); } finally { propDepth--; }
        const g = { name, items: [] };
        if (PROP_ON && PROP_ON.length) g.on = PROP_ON;
        for (const [k, l] of KIT.items) for (let i = before.get(k) || 0; i < l.length; i++) { l[i].prop = g; g.items.push(l[i]); }
        if (g.items.length) PROPS.push(g);
        return r;
    };
}
for (const n of BREAKABLE) if (A[n]) A[n] = asProp(n, A[n]);
fence = asProp('fence', fence);
gableRoof = asProp('roof', gableRoof);
hipRoof = asProp('roof', hipRoof);   // (los tejados se rompen enteros)

// ---------- Elementos (editor de mundo) ----------
// Cada llamada de fuera a un arquetipo (una casa, un coche, una farola...) es un elemento: se apunta
// todo lo que dibuja (cajas del kit, piezas físicas, interiores, suelo pintado) con su origen y giro,
// para poder moverlo, girarlo, copiarlo o quitarlo (applyElementEdits).
let ELS = null, elDepth = 0, elTown = null;
// Árboles de los pueblos: no son cajas del kit, sino árboles de la vegetación (los mismos modelos que en
// el campo, rompibles igual): { type, mx, my, y, s, ry }
let TREES = null;
function vegTree(b, type, s, ry, kind) {   // (kind: variante de color, p. ej. 'cerezo')
    if (!TREES || !b.toMap) return false;
    const [mx, my] = b.toMap(0, 0), [ux, uy] = b.toMap(1, 0);
    TREES.push({ type, mx, my, y: b.base(), s, ry: ry + Math.atan2(-(uy - my), ux - mx), ...(kind ? { kind } : {}) });
    return true;
}
function asElement(name, fn) {
    return function (b, ...rest) {
        if (!ELS || elDepth || typeof b !== 'function' || !b.toMap) return fn.call(this, b, ...rest);
        const k0 = new Map();
        for (const [k, l] of KIT.items) k0.set(k, l.length);
        const p0 = MAP.pieces.length, i0 = MAP.indoor.length, g0 = groundPlan.length, t0 = TREES ? TREES.length : 0;
        elDepth++;
        let r;
        try { r = fn.call(this, b, ...rest); } finally { elDepth--; }
        const items = [];
        for (const [k, l] of KIT.items) for (let i = k0.get(k) || 0; i < l.length; i++) items.push([k, l[i]]);
        const trees = TREES ? TREES.slice(t0) : [];
        if (items.length || trees.length) {
            const [ox, oy] = b.toMap(0, 0), [ux, uy] = b.toMap(1, 0);
            ELS.push({ name, town: elTown, mx: ox, my: oy, y: b.base(), rot: Math.atan2(-(uy - oy), ux - ox),
                items, trees, pieces: MAP.pieces.slice(p0), indoor: MAP.indoor.slice(i0), ground: groundPlan.slice(g0) });
        }
        return r;
    };
}
for (const n of Object.keys(A)) A[n] = asElement(n, A[n]);

const WATER_OK = new Set([A.pier, A.boat, A.lighthouse, A.ship]);

// ---------- Construcción ----------
// Distribución de los pueblos (sin crear mallas): devuelve las piezas y la ocupación
export function layoutTowns(env) {
    const { S, groundAt, toWorldX, toWorldZ, biomeAt, roadAt, isWaterAt, BIOME, mulberry32 } = env;
    ENV = { S, toWorldX, toWorldZ, groundAt, gridY0: env.gridY0 || 0 };
    MAP = { pieces: [], indoor: [] };
    groundPlan = [];
    const kit = new Kit();
    KIT = kit; PROPS = []; ELS = []; TREES = [];
    resetDoors(kit.items);   // (fuera las puertas de la generación anterior)
    const rng = mulberry32(2024);

    // Rejilla de ocupación (celdas de 0.5 unidades de mapa)
    const OCC = 200;
    const occ = new Uint8Array(OCC * OCC);
    const cellOf = (mx, my) => [Math.floor(mx * 2), Math.floor(my * 2)];
    const isFree = (mx, my, rMeters) => {
        const r = rMeters / S;
        const [i0, j0] = cellOf(mx - r, my - r), [i1, j1] = cellOf(mx + r, my + r);
        for (let j = Math.max(0, j0); j <= Math.min(OCC - 1, j1); j++)
            for (let i = Math.max(0, i0); i <= Math.min(OCC - 1, i1); i++) if (occ[j * OCC + i]) return false;
        return true;
    };
    const mark = (mx, my, rMeters) => {
        const r = rMeters / S;
        const [i0, j0] = cellOf(mx - r, my - r), [i1, j1] = cellOf(mx + r, my + r);
        for (let j = Math.max(0, j0); j <= Math.min(OCC - 1, j1); j++)
            for (let i = Math.max(0, i0); i <= Math.min(OCC - 1, i1); i++) occ[j * OCC + i] = 1;
    };
    const baseY = (mx, my, rMeters) => {
        const r = rMeters / S * 0.7;
        return Math.min(groundAt(mx, my), groundAt(mx + r, my), groundAt(mx - r, my), groundAt(mx, my + r), groundAt(mx, my - r)) - 0.2;
    };
    // Orientación para las casas sueltas: la fachada mira hacia la carretera más cercana
    const faceRoad = (mx, my) => {
        for (let d = 0.6; d <= 4; d += 0.4) for (let k = 0; k < 8; k++) {
            const a = k * PI / 4;
            if (roadAt(mx + Math.sin(a) * d, my + Math.cos(a) * d)) return Math.round(a / (PI / 2)) * PI / 2;
        }
        return Math.floor(rng() * 4) * PI / 2;
    };


    for (const [name, area] of Object.entries(CITY_AREAS)) {
        const c = SPOT_COORDS[name];
        const recipe = RECIPES[name];
        if (!c || !recipe) continue;
        // Cada pueblo con su propio azar (sembrado con su nombre, o con el primero que tuvo): cambiar uno no descoloca los demás
        let seed = 2024;
        for (const ch of area.seed || name) seed = (Math.imul(seed, 31) + ch.charCodeAt(0)) | 0;
        const T = makeTown({ kit, rng: mulberry32(seed), S, c, area, groundAt, roadAt, isWaterAt, baseY, isFree, mark });
        const n0 = kit.count();
        elTown = name;
        recipe(T);
        elTown = null;
        townStats[name] = kit.count() - n0;
    }

    // (Aquí había casas sueltas en las casillas 'BUILDING' de mapGrid, pero mapGrid solo lo rellena el
    // simulador (analyzeMap): en jugar.html y en el editor estaba vacío y el mapa salía distinto según la
    // página. El mapa es el del editor, igual en todas)
    // Vigías de tormentas, en campo abierto (sin vegetación alrededor)
    for (const v of VIGIAS) {
        const cx = v.x + Math.sin(v.rot) * CONSOLE_D / S, cy = v.y + Math.cos(v.rot) * CONSOLE_D / S;
        A.vigia(anchor(kit, v.x, v.y, groundAt(v.x, v.y) - 0.1, v.rot), rng);
        A.vigiaConsola(anchor(kit, cx, cy, groundAt(cx, cy) - 0.02, v.rot), rng);
        mark(v.x, v.y, 7);
    }

    const poiNames = Object.keys(CITY_AREAS).filter(n => SPOT_COORDS[n] && RECIPES[n]);

    // La vegetación no crece dentro de los pueblos ni encima de lo construido
    const zones = poiNames.map(n => { const c = SPOT_COORDS[n], a = CITY_AREAS[n]; return { x: c.x, y: c.y, rx: (a.radius || a.w / 2) * POI_VISUAL_SCALE + 0.4, ry: (a.radius || a.h / 2) * POI_VISUAL_SCALE + 0.4, round: !!a.radius }; });
    const isOccupied = (mx, my) => {
        const [i, j] = cellOf(mx, my);
        if (i >= 0 && j >= 0 && i < OCC && j < OCC && occ[j * OCC + i]) return true;
        // (los pueblos, ya medidos: la hierba pregunta por cientos de miles de puntos)
        for (const z of zones) { const dx = Math.abs(mx - z.x), dy = Math.abs(my - z.y); if (dx <= z.rx && dy <= z.ry && (!z.round || Math.hypot(dx, dy) <= z.rx)) return true; }
        return false;
    };
    // Nada rompible (árboles, bancos, coches, vallas...) en el paso de una puerta: no se podría entrar
    const X0 = toWorldX(0), Z0 = toWorldZ(0), doorSegs = [];
    for (const r of MAP.indoor) for (const dd of r.nav.doors) doorSegs.push(dd);
    const segD = (px, py, a, c) => {
        const ux = c[0] - a[0], uy = c[1] - a[1], L2 = ux * ux + uy * uy || 1e-9;
        const t = Math.max(0, Math.min(1, ((px - a[0]) * ux + (py - a[1]) * uy) / L2));
        return Math.hypot(px - a[0] - ux * t, py - a[1] - uy * t);
    };
    // (distancia, en u. de mapa, del paso de una puerta al rectángulo de una pieza: antes se medía con un
    //  círculo del lado más largo y una columnata o una red a 8 m de una puerta se quitaban)
    const rectD = (it, a, c) => {
        const cx = (it[0] - X0) / S, cz = (it[2] - Z0) / S, hw = it[3] / 2 / S, hd = it[5] / 2 / S, co = Math.cos(it[8] || 0), si = Math.sin(it[8] || 0);
        let best = Infinity;
        for (let k = 0; k <= 10; k++) {
            const t = k / 10, px = a[0] + (c[0] - a[0]) * t - cx, pz = a[1] + (c[1] - a[1]) * t - cz;
            const lx = px * co - pz * si, lz = px * si + pz * co;
            best = Math.min(best, Math.hypot(Math.max(0, Math.abs(lx) - hw), Math.max(0, Math.abs(lz) - hd)));
        }
        return best;
    };
    const drop = new Set();
    for (const g of PROPS) {
        if (['roof', 'villaTop', 'portico', 'bigTomato', 'bigChurro', 'terrace', 'deck', 'roofDome', 'controlTop', 'bellTower', 'roofLantern', 'mineRock', 'lightString'].includes(g.name)) continue;   // (en lo alto, o dejan paso a la puerta: no estorban)
        // (lo que queda en alto —brazo de una grúa, una pantalla sobre postes— no estorba el paso)
        const gy = Math.min(...g.items.map(it => it[1]));
        const hit = g.items.some(it => it[1] < gy + 3 && doorSegs.some(dd => rectD(it, dd.in, dd.out) < 0.2));
        if (hit) drop.add(g);
    }
    if (drop.size) {
        const gone = new Set();
        for (const g of drop) for (const it of g.items) gone.add(it);
        for (const [k, l] of kit.items) kit.items.set(k, l.filter(it => !gone.has(it)));
        PROPS = PROPS.filter(g => !drop.has(g));
        for (const e of ELS) e.items = e.items.filter(([, it]) => !gone.has(it));
    }
    const props = PROPS, elements = ELS.filter(e => e.items.length || e.trees.length), trees = TREES;
    KIT = PROPS = ELS = TREES = null;
    // Identificador estable de cada elemento: arquetipo y sitio (no depende del orden de generación)
    const seen = new Map();
    for (const e of elements) {
        let id = `${e.name}@${e.mx.toFixed(2)},${e.my.toFixed(2)}`;
        const n = seen.get(id) || 0;
        seen.set(id, n + 1);
        if (n) id += '#' + n;
        e.id = id;
        e.grid = e.pieces.length > 0;
    }
    const towns = { kit, parts: kit.items, isOccupied, ground: groundPlan, mapPieces: MAP.pieces, indoor: MAP.indoor, props, elements, trees };
    snapshotElements(towns);
    return towns;
}

// Copia intacta de lo generado, para aplicar los cambios del editor siempre desde el original
function snapshotElements(towns) {
    const mine = new Set(), pieceSet = new Set(), indoorSet = new Set(), groundSet = new Set(), treeSet = new Set();
    for (const e of towns.elements) {
        for (const t of e.trees) treeSet.add(t);
        for (const [, it] of e.items) mine.add(it);
        for (const q of e.pieces) pieceSet.add(q);
        for (const r of e.indoor) indoorSet.add(r);
        for (const g of e.ground) groundSet.add(g);
    }
    const base = new Map();
    for (const [k, l] of towns.kit.items) base.set(k, l.filter(it => !mine.has(it)));
    for (const e of towns.elements) for (const [, it] of e.items) it._p0 = it[12];
    towns._orig = {
        base,
        pieces: towns.mapPieces.filter(q => !pieceSet.has(q)),
        indoor: towns.indoor.filter(r => !indoorSet.has(r)),
        ground: towns.ground.filter(g => !groundSet.has(g)),
        props: towns.props.filter(g => !g.items.some(it => mine.has(it))),
        trees: towns.trees.filter(t => !treeSet.has(t)),
        byId: new Map(towns.elements.map(e => [e.id, e])),
    };
}

// Giro (a, radianes) alrededor de (px, pz) y traslado (dx, dy, dz) en metros de mundo. Sin pivote, el
// origen del elemento (en los de la rejilla, la esquina de casilla más cercana); con pivote { px, pz },
// ese punto (en las piezas, el centro de su casilla: girar una pared la pasa a otro lado de la casilla).
function makeXform(e, t, pivot) {
    const [dx = 0, dy = 0, dz = 0, a = 0] = t || [];
    const X0 = ENV.toWorldX(0), Z0 = ENV.toWorldZ(0), S = ENV.S;
    let px, pz;
    if (pivot) ({ px, pz } = pivot);
    else {
        px = ENV.toWorldX(e.mx); pz = ENV.toWorldZ(e.my);
        if (e.grid) { px = X0 + Math.round((px - X0) / CELL) * CELL; pz = Z0 + Math.round((pz - Z0) / CELL) * CELL; }
    }
    const c = Math.cos(a), s = Math.sin(a);
    const w = (x, z) => [px + (x - px) * c + (z - pz) * s + dx, pz - (x - px) * s + (z - pz) * c + dz];
    const m = (mx, my) => { const [x, z] = w(X0 + mx * S, Z0 + my * S); return [(x - X0) / S, (z - Z0) / S]; };
    const q = ((Math.round(a / (PI / 2)) % 4) + 4) % 4;
    const cx = (px - X0) / CELL, cy = (pz - Z0) / CELL, tx = Math.round(dx / CELL), ty = Math.round(dz / CELL);
    // Pieza de la rejilla (casillas de 4 m): giros de 90° alrededor de (cx, cy), esquina o centro de casilla
    const R = Math.round;
    const piece = (o) => {
        const p = { ...o };
        for (let k = 0; k < q; k++) {
            if (p.kind === 'wall') {
                const ex = p.ex, ey = p.ey;
                if (p.ax === 'h') { p.ax = 'v'; p.ex = R(cx + ey - cy); p.ey = R(cy - (ex - cx) - 1); p.dir = 3; if (p.poly) p.poly = p.poly.map(([u, v]) => [1 - u, v]); }
                else { p.ax = 'h'; p.ex = R(cx + ey - cy); p.ey = R(cy - (ex - cx)); p.dir = 0; }
                p.gx = p.ex; p.gy = p.ey;
            } else {
                const gx = p.gx, gy = p.gy;
                p.gx = R(cx + (gy - cy)); p.gy = R(cy - (gx - cx) - 1);
                if (p.kind === 'ramp') p.dir = (p.dir + 3) % 4;
                if (p.tj) p.tj = p.tj.map(d => (d + 3) % 4);
            }
        }
        p.gx += tx; p.gy += ty;
        if (p.kind === 'wall') { p.ex += tx; p.ey += ty; }
        p.base += dy;
        delete p._vis; delete p._setVis;
        return p;
    };
    return { w, m, a, dy, piece, px, pz };
}

// ---------- Partes de un elemento (editor: Piezas) ----------
// Cada pieza física (pared, suelo, escalera) con todo lo que dibuja; cada objeto rompible de dentro
// (tejado, valla...); y cada grupo de cajas que se tocan (muebles, adornos). Siempre en el mismo orden:
// los ids (p3, g0, o12...) valen entre sesiones.
const partsCache = new WeakMap();
const PART_NAMES = { wall: 'Pared', floor: 'Suelo', ramp: 'Escalera', roof: 'Tejado', fence: 'Valla', object: 'Objeto' };
export function elementParts(e) {
    let P = partsCache.get(e.items);
    if (P) return P;
    const X0 = ENV.toWorldX(0), Z0 = ENV.toWorldZ(0);
    const list = [], of = new Map(), byPiece = new Map();
    e.pieces.forEach((q, i) => {
        const part = { id: 'p' + i, kind: q.kind, grid: true, piece: q, items: [], lvl: q.lvl };
        // (centro de la casilla de la pieza; la de una pared, la de su lado sur o este)
        part.px = X0 + (q.gx + 0.5) * CELL; part.pz = Z0 + (q.gy + 0.5) * CELL;
        list.push(part); byPiece.set(q, part);
    });
    const groups = new Map(), rest = [];
    for (const [k, it] of e.items) {
        const p0 = it._p0 !== undefined ? it._p0 : it[12];
        if (p0 && byPiece.has(p0)) { byPiece.get(p0).items.push(it); continue; }
        if (it.prop && it.prop.name !== e.name) {
            if (!groups.has(it.prop)) { const part = { id: 'g' + groups.size, kind: it.prop.name, grid: false, items: [] }; groups.set(it.prop, part); list.push(part); }
            groups.get(it.prop).items.push(it);
            continue;
        }
        rest.push(it);
    }
    // Cajas que se tocan: un mismo objeto (unión de conjuntos con sus cajas alineadas)
    const box = (it) => {
        const quarter = Math.abs(it[8] / (PI / 2) - Math.round(it[8] / (PI / 2))) < 1e-3, odd = quarter && Math.round(it[8] / (PI / 2)) % 2 !== 0;
        const hx = quarter ? (odd ? it[5] : it[3]) / 2 : Math.max(it[3], it[5]) / 2, hz = quarter ? (odd ? it[3] : it[5]) / 2 : hx;
        return [it[0] - hx, it[1], it[2] - hz, it[0] + hx, it[1] + it[4], it[2] + hz];
    };
    const bx = rest.map(box), up = rest.map((_, i) => i);
    const find = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
    const T = 0.03;
    for (let i = 0; i < rest.length; i++) for (let j = i + 1; j < rest.length; j++) {
        const a = bx[i], b = bx[j];
        if (a[0] - T <= b[3] && b[0] - T <= a[3] && a[1] - T <= b[4] && b[1] - T <= a[4] && a[2] - T <= b[5] && b[2] - T <= a[5]) up[find(i)] = find(j);
    }
    const clusters = new Map();
    rest.forEach((it, i) => { const r = find(i); if (!clusters.has(r)) { const part = { id: 'o' + clusters.size, kind: 'object', grid: false, items: [] }; clusters.set(r, part); list.push(part); } clusters.get(r).items.push(it); });
    for (const part of list) {
        for (const it of part.items) of.set(it, part);
        if (part.grid) continue;
        let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity, y0 = Infinity;
        for (const it of part.items) { x0 = Math.min(x0, it[0]); x1 = Math.max(x1, it[0]); z0 = Math.min(z0, it[2]); z1 = Math.max(z1, it[2]); y0 = Math.min(y0, it[1]); }
        part.px = (x0 + x1) / 2; part.pz = (z0 + z1) / 2; part.y = y0;
    }
    for (const part of list) if (part.grid) part.y = part.piece.base + part.piece.lvl * WALL_H;
    for (const part of list) part.label = PART_NAMES[part.kind] || part.kind;
    P = { list, of, byPiece, byId: new Map(list.map(p => [p.id, p])) };
    partsCache.set(e.items, P);
    return P;
}

// Coloca un elemento con su transformación t; parts = { idParte: { del: 1 } | { t } } (respecto al sitio
// original de la parte, antes de mover el elemento) y only = las partes que se ponen (un prefabricado
// hecho con piezas sueltas: sin interior ni suelo pintado)
function placeElement(e, t, out, pieceMap, parts, only, tagParts) {
    const X = makeXform(e, t);
    const P = parts || only || tagParts ? elementParts(e) : null;
    const PX = new Map();   // parte -> transformación propia
    if (P && parts) for (const [id, ed] of Object.entries(parts)) {
        const part = P.byId.get(id);
        if (part && !ed.del && ed.t) PX.set(part, makeXform(e, ed.t, part));
    }
    const skip = (part) => part && ((only && !only.has(part.id)) || parts?.[part.id]?.del);
    const groups = new Map();
    const pieces = [];
    for (const q of e.pieces) {
        const part = P ? P.byPiece.get(q) : null;
        if (skip(part)) continue;
        const px = part && PX.get(part);
        const p = X.piece(px ? px.piece(q) : q);
        pieceMap.set(q, p);
        pieces.push(p);
    }
    for (const [k, it] of e.items) {
        const part = P ? P.of.get(it) : null;
        if (skip(part)) continue;
        const px = part && PX.get(part);
        const c = it.slice();
        let x = it[0], z = it[2], y = it[1], ry = it[8];
        if (px) { [x, z] = px.w(x, z); y += px.dy; ry += px.a; }
        [x, z] = X.w(x, z);
        c[0] = x; c[1] = y + X.dy; c[2] = z; c[8] = ry + X.a;
        const p0 = it._p0 !== undefined ? it._p0 : it[12];
        c[12] = p0 ? pieceMap.get(p0) || null : null;
        if (it.prop) {
            if (!groups.has(it.prop)) {
                const g = { name: it.prop.name, items: [] };
                if (it.prop.on) g.on = it.prop.on.map(q => pieceMap.get(q)).filter(Boolean);
                groups.set(it.prop, g); out.props.push(g);
            }
            c.prop = groups.get(it.prop);
            c.prop.items.push(c);
        }
        if (it.mdl) { c.mdl = it.mdl; c.mdlK = it.mdlK; }
        if (it.roof) c.roof = { ...it.roof, x: c[0], y: c[1], z: c[2], ry: c[8] };   // forma del tejado, para pisarlo (World.roofCells)
        if (it.door) c.door = { inward: it.door.inward, leaf: it.door.leaf, main: it.door.main };
        c.el = e.id;
        if (part) c.part = part.id;
        if (!out.items.has(k)) out.items.set(k, []);
        out.items.get(k).push(c);
    }
    for (const p of pieces) out.pieces.push(p);
    if (only) return;
    const mp = (pt) => { const [x, y] = X.m(pt[0], pt[1]); return [x, y]; };
    for (const r of e.indoor) {
        const [ax, ay] = X.m(r.x0, r.y0), [bx, by] = X.m(r.x1, r.y1);
        out.indoor.push({
            ...r, x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by), lo: r.lo + X.dy, top: r.top + X.dy,
            nav: {
                nodes: r.nav.nodes.map(n => { const [x, y] = X.m(n.x, n.y); return { ...n, x, y, z: n.z + X.dy }; }),
                edges: r.nav.edges.map(([a, b, path]) => [a, b, path && path.map(p => [...mp(p), p[2] + X.dy])]),
                doors: r.nav.doors.map(d => ({ ...d, in: mp(d.in), out: mp(d.out) })),
            },
            slots: (r.slots || []).map(sl => { const [x, y] = X.m(sl.x, sl.y); return { ...sl, x, y, z: sl.z + X.dy, rot: sl.rot + X.a }; }),
        });
    }
    for (const g of e.ground) { const [x, y] = X.m(g.x, g.y); out.ground.push({ ...g, x, y, r: g.r + X.a }); }
    for (const tr of e.trees) { const [mx, my] = X.m(tr.mx, tr.my); out.trees.push({ ...tr, mx, my, y: tr.y + X.dy, ry: tr.ry + X.a }); }
}

// Cambios del editor (metros de mundo y radianes, respecto al sitio original):
//   edits: { id: { del: 1 } | { t: [dx, dy, dz, giro], parts: { idParte: { del: 1 } | { t } } } }
//   add: [{ src: id, t, parts?, only?: [idParte] }]   (copias; only = solo esas partes)
//   prefabs: [{ name, src, only, parts }]              (prefabricados hechos con piezas, para poner copias)
// Siempre desde la copia intacta: se puede llamar cuantas veces haga falta. tagParts: marcar cada caja
// con su parte (el editor, para poder pulsarlas).
export function applyElementEdits(towns, edits, tagParts = false) {
    const O = towns._orig;
    if (!O) return towns;
    const out = { items: new Map(), pieces: O.pieces.slice(), indoor: O.indoor.slice(), ground: O.ground.slice(), props: O.props.slice(), trees: O.trees.slice() };
    for (const [k, l] of O.base) out.items.set(k, l.slice());
    const ed = edits?.edits || {};
    towns.editsAdd = edits?.add || [];
    for (const e of towns.elements) {
        const x = ed[e.id];
        if (x?.del) continue;
        placeElement(e, x?.t, out, new Map(), x?.parts, null, tagParts);
    }
    (edits?.add || []).forEach((a, i) => {
        const e = O.byId.get(a.src);
        if (e) placeElement({ ...e, id: 'add:' + i }, a.t, out, new Map(), a.parts, a.only ? new Set(a.only) : null, tagParts);
    });
    towns.kit.items = out.items;
    towns.parts = out.items;
    towns.mapPieces = out.pieces;
    towns.indoor = out.indoor;
    towns.props = out.props;
    towns.trees = out.trees;
    groundPlan.length = 0;
    groundPlan.push(...out.ground);
    towns.ground = groundPlan;
    towns._slabs = false;
    mergeSharedWalls(towns);
    return towns;
}

// Dos edificios pegados (el garaje y su casa, casas en hilera…) ponen cada uno su pared en el mismo borde
// de casilla: se queda una sola, lisa y con el acabado de dentro por los dos lados, que se rompe de una vez.
// También sobran los tramos de tapia pegados a la pared de un edificio. (Siempre sobre las copias de
// applyElementEdits, nunca sobre el original.)
function mergeSharedWalls(towns) {
    const X0 = ENV.toWorldX(0), Z0 = ENV.toWorldZ(0), at = new Map(), swap = new Map(), solid = new Set();
    const keyOf = (ax, ex, ey, y) => ax + ex + ',' + ey + ',' + Math.round(y);
    const isDoor = (q) => q.hole && q.hole.z0 < 0.2;
    for (const q of towns.mapPieces) {
        if (q.kind !== 'wall' || q.poly) continue;
        const k = keyOf(q.ax, q.ex, q.ey, q.base + q.lvl * WALL_H), p = at.get(k);
        if (!p) { at.set(k, q); continue; }
        // (una puerta entre los dos se respeta; si no, la más resistente)
        const keep = isDoor(q) && !isDoor(p) || (isDoor(q) === isDoor(p) && q.max > p.max) ? q : p, lose = keep === q ? p : q;
        at.set(k, keep); swap.set(lose, keep);
        if (!isDoor(keep)) solid.add(keep);
    }
    const last = (q) => { while (swap.has(q)) q = swap.get(q); return q; };
    // Lo que se dibuja en el plano de la pared (sus dos capas, marcos, cristales, postigos, zócalo…)
    const onWall = (it, q) => {
        if (it.mdl || it.prop || Math.max(it[3], it[4], it[5]) > CELL * 1.6) return false;
        const pl = q.ax === 'v' ? it[0] - X0 - q.ex * CELL : it[2] - Z0 - q.ey * CELL, y = q.base + q.lvl * WALL_H;
        return Math.abs(pl) < 0.7 && it[1] + it[4] < y + WALL_H + 0.05;
    };
    const inner = new Map();   // pared que queda -> una caja de su cara de dentro por cada lado
    const wall = new Set([...swap.keys(), ...solid]);
    for (const [k, list] of towns.kit.items) {
        const out = [];
        for (const it of list) {
            const q = it[12];
            if (!q || !wall.has(q)) { out.push(it); continue; }
            const to = last(q);
            if (onWall(it, q) && (solid.has(to) || q !== to)) {
                if (solid.has(to) && k === 'box|room') {
                    const off = to.ax === 'v' ? it[0] - X0 - to.ex * CELL : it[2] - Z0 - to.ey * CELL, s = off < 0 ? 0 : 1;
                    if (!inner.has(to)) inner.set(to, []);
                    inner.get(to)[s] ||= it;
                }
                continue;
            }
            it[12] = to;
            out.push(it);
        }
        towns.kit.items.set(k, out);
    }
    const room = towns.kit.items.get('box|room');
    for (const q of solid) {
        q.hole = null;
        const sides = inner.get(q) || [];
        for (const s of [0, 1]) {
            const from = sides[s] || sides[1 - s];
            if (!from) continue;
            const c = from.slice(), n = (s ? 1 : -1) * 0.075, m = (e) => (e + 0.5) * CELL;
            const v = q.ax === 'v';
            c[0] = X0 + (v ? q.ex * CELL + n : m(q.ex)); c[2] = Z0 + (v ? m(q.ey) : q.ey * CELL + n);
            c[1] = q.base + q.lvl * WALL_H; c[3] = v ? 0.15 : CELL; c[4] = WALL_H; c[5] = v ? CELL : 0.15;
            c[7] = c[8] = c[9] = 0; c[12] = q; c.el = from.el;
            room.push(c);
        }
    }
    towns.mapPieces = towns.mapPieces.filter(q => !swap.has(q));
    // Tapias: fuera el tramo que va pegado a la pared de un edificio
    const gone = new Set();
    for (const g of towns.props) {
        if (g.on) g.on = [...new Set(g.on.map(last))];
        if (g.name !== 'brickWall') continue;
        const it = g.items.reduce((a, b) => (b[3] * b[4] * b[5] > a[3] * a[4] * a[5] ? b : a));
        const n = Math.round(it[8] / (PI / 2));
        if (Math.abs(it[8] - n * PI / 2) > 0.01) continue;
        const w = n % 2 ? it[5] : it[3], d = n % 2 ? it[3] : it[5], ax = w > d ? 'h' : 'v', len = Math.max(w, d);
        const pl = (ax === 'v' ? it[0] - X0 : it[2] - Z0) / CELL, e = Math.round(pl), c = (ax === 'v' ? it[2] - Z0 : it[0] - X0) / CELL;
        if (Math.abs(pl - e) * CELL > 0.7) continue;
        let cover = 0;
        for (const q of towns.mapPieces) {
            if (q.kind !== 'wall' || q.ax !== ax || (ax === 'v' ? q.ex : q.ey) !== e || Math.abs(q.base + q.lvl * WALL_H + 2 - it[1] - it[4] / 2) > 3) continue;
            const t = ax === 'v' ? q.ey : q.ex, h = len / 2 / CELL;
            cover += Math.max(0, Math.min(t + 1, c + h) - Math.max(t, c - h)) * CELL;
        }
        if (cover > len * 0.8) gone.add(g);
    }
    if (gone.size) {
        towns.props = towns.props.filter(g => !gone.has(g));
        for (const [k, l] of towns.kit.items) towns.kit.items.set(k, l.filter(it => !gone.has(it.prop)));
        towns.parts = towns.kit.items;
    }
}
export const elementTransform = (e, t, pivot) => makeXform(e, t, pivot);

// Árboles de los pueblos en la lista de vegetación ({ tipo: [[mx, my, y, sx, sy, sz, rx, ry, rz]] }). Se
// reconocen por el sitio (las copias de la lista pierden cualquier marca): el editor no los guarda con la
// vegetación, salen de los pueblos cada vez
const treeKey = (type, mx, my) => type + '|' + mx.toFixed(4) + ',' + my.toFixed(4);
export function addTownTrees(veg, trees) {
    for (const tr of trees || []) veg[tr.type]?.push([tr.mx, tr.my, tr.y, tr.s, tr.s, tr.s, 0, tr.ry, 0, ...(tr.kind ? [tr.kind] : [])]);
    return veg;
}
export function withoutTownTrees(veg, trees) {
    const keys = new Set((trees || []).map(t => treeKey(t.type, t.mx, t.my)));
    const out = {};
    for (const [t, list] of Object.entries(veg)) out[t] = keys.size ? list.filter(it => !keys.has(treeKey(t, it[0], it[1]))) : list;
    return out;
}

// Grupo con las cajas de un elemento (o solo de algunas de sus partes), para las miniaturas del editor.
// Geometrías y materiales compartidos: al acabar, basta con mesh.dispose() en cada malla.
let THUMB_KIT = null;
export function elementGroup(e, only = null) {
    const kit = new Kit(), P = only ? elementParts(e) : null;
    for (const [k, it] of e.items) {
        if (P && !only.has(P.of.get(it)?.id)) continue;
        if (!kit.items.has(k)) kit.items.set(k, []);
        const c = it.slice();
        c[12] = null;
        c.prop = it.prop; c.el = it.el; c.mdl = it.mdl; c.mdlK = it.mdlK;   // (para saber qué lleva modelo)
        kit.items.get(k).push(c);
    }
    THUMB_KIT ||= { geos: makeGeometries(), mats: makeMaterials() };
    const g = new THREE.Group();
    kit.build(g, THUMB_KIT);
    attachModelsNow(g, { kit, elements: [e] });   // (coches, silos… con su modelo, como en el mapa)
    return g;
}

// Herramienta de una zona: coordenadas locales (metros) con origen en el centro del POI
function makeTown(ctx) {
    const { kit, rng, S, c, area, groundAt, roadAt, isWaterAt, baseY, isFree, mark } = ctx;
    const rx = (area.radius || area.w / 2) * POI_VISUAL_SCALE, ry = (area.radius || area.h / 2) * POI_VISUAL_SCALE;
    const hx = rx * S, hz = ry * S, R = area.radius ? rx * S : 0;
    const toMap = (lx, lz) => [c.x + lx / S, c.y + lz / S];
    const inside = (lx, lz, pad = 0) => R ? Math.hypot(lx, lz) <= R - pad : Math.abs(lx) <= hx - pad && Math.abs(lz) <= hz - pad;
    const root = anchor(kit, c.x, c.y, 0, 0);
    let net = null; // calles: { xs, zs, W, SW }

    const T = {
        rng, S, hx, hz, R, R0: R || Math.min(hx, hz),
        inside,
        isWaterL: (lx, lz, rad = 0) => {
            for (const [dx, dz] of [[0, 0], [rad, 0], [-rad, 0], [0, rad], [0, -rad]]) { const [mx, my] = toMap(lx + dx, lz + dz); if (isWaterAt(mx, my)) return true; }
            return false;
        },
        // Desnivel del terreno (m) en un cuadrado de lado 2·rad alrededor de un punto
        reliefL: (lx, lz, rad) => {
            let lo = Infinity, hi = -Infinity;
            for (let dx = -rad; dx <= rad; dx += rad / 2) for (let dz = -rad; dz <= rad; dz += rad / 2) { const [mx, my] = toMap(lx + dx, lz + dz); const g = groundAt(mx, my); lo = Math.min(lo, g); hi = Math.max(hi, g); }
            return hi - lo;
        },
        // ¿Hacia qué lado (x) está el agua? (-1 oeste, 1 este)
        waterDir: () => {
            let w = 0;
            for (let z = -hz; z <= hz; z += 6) for (let x = -hx * 1.6; x <= hx * 1.6; x += 4) { const [mx, my] = toMap(x, z); if (isWaterAt(mx, my)) w += Math.sign(x); }
            return w < 0 ? -1 : 1;
        },
        // Pintura del suelo
        // (tex: textura del terreno en vez del color, índice de PAINT_COLORS: 1 hierba, 4 arena, 5 tierra,
        //  6 grava, 8 adoquines, 9 asfalto, 10 ladrillos)
        paintLocal: (lx, lz, w, d, color, ry = 0, tex) => root.g('rect', lx, lz, w, d, color, { ry, tex }),
        disc: (lx, lz, w, d, color, tex) => root.g('circle', lx, lz, w, d, color, { tex }),
        ring: (lx, lz, w, d, color, lw, tex) => root.g('ring', lx, lz, w, d, color, { lw, tex }),
        base: (color, tex) => R ? root.g('circle', 0, 0, R * 2, R * 2, color, { tex }) : root.g('rect', 0, 0, hx * 2, hz * 2, color, { tex }),

        // Coloca una pieza en (lx, lz) girada rot. Devuelve false si cae al agua (salvo embarcaderos y
        // barcos) o, sin force, si el sitio ya está ocupado.
        put(lx, lz, fn, o = {}, rot = 0, force = false) {
            const [mx, my] = toMap(lx, lz);
            const est = Math.max(3, Math.min(14, Math.max(o.w || 0, o.d || 0) / 2 || 6));
            if (!WATER_OK.has(fn) && !T.dryCrater && isWaterAt(mx, my)) return false;
            if (!force && !isFree(mx, my, 2.5)) return false;
            const b = anchor(kit, mx, my, baseY(mx, my, est), rot);
            const r = fn(b, rng, o);
            if (r) mark(mx, my, r);
            return true;
        },
        // Igual, pero con la fachada mirando al centro de la zona
        putFacing(lx, lz, fn, o = {}, force = false) {
            return T.put(lx, lz, fn, o, Math.atan2(-lx, -lz), force);
        },
        // n piezas en posiciones aleatorias libres dentro de la zona
        scatter(n, fn, o = {}) {
            for (let k = 0, tries = 0; k < n && tries < n * 30; tries++) {
                const lx = (rng() * 2 - 1) * hx * 0.9, lz = (rng() * 2 - 1) * hz * 0.9;
                if (!inside(lx, lz, 3)) continue;
                const [mx, my] = toMap(lx, lz);
                if (!isFree(mx, my, 4) || isWaterAt(mx, my) || T.onStreet(lx, lz, 3)) continue;
                const b = anchor(kit, mx, my, baseY(mx, my, 4), rng() * PI * 2);
                mark(mx, my, (fn(b, rng, o) || 3) + 1);
                k++;
            }
        },
        // n piezas en un anillo de radio ~r alrededor del centro (árboles del borde)
        scatterRing(n, r, fn, o = {}) {
            for (let k = 0, tries = 0; k < n && tries < n * 20; tries++) {
                const a = rng() * PI * 2, rr = r * (0.9 + rng() * 0.25);
                const lx = Math.sin(a) * rr * (R ? 1 : hx / Math.max(hx, hz)), lz = Math.cos(a) * rr * (R ? 1 : hz / Math.max(hx, hz));
                const [mx, my] = toMap(lx, lz);
                if (!isFree(mx, my, 3) || isWaterAt(mx, my) || roadAt(mx, my) === 1) continue;
                const b = anchor(kit, mx, my, baseY(mx, my, 3), rng() * PI * 2);
                mark(mx, my, (fn(b, rng, o) || 3) * 0.8);
                k++;
            }
        },

        // ----- Calles -----
        // Elige ejes de calle (norte-sur en xs, este-oeste en zs) siguiendo las carreteras dibujadas en
        // mapa.png y rellenando con una cuadrícula regular donde la imagen no marca nada. Las pinta.
        streets(o = {}) {
            const W = o.width || 8, SW = o.sidewalk ?? 1.8, minB = o.minBlock || 24, maxB = o.maxBlock || 40;
            const choose = (h, ho, axis) => {
                const cand = [];
                for (let u = -h + minB * 0.7; u <= h - minB * 0.7; u += 1) {
                    let hit = 0, n = 0;
                    for (let v = -ho; v <= ho; v += 2) {
                        const [lx, lz] = axis === 'x' ? [u, v] : [v, u];
                        if (!inside(lx, lz)) continue;
                        n++;
                        const [mx, my] = toMap(lx, lz);
                        const r = roadAt(mx, my);
                        if (r) hit += r === 1 ? 1 : 0.5;
                    }
                    if (n >= 5) cand.push([u, hit / n]);
                }
                cand.sort((a, b) => b[1] - a[1]);
                const lines = [];
                for (const [u, sc] of cand) {
                    if (sc < 0.22) break;
                    if (lines.every(l => Math.abs(l - u) >= minB + W + SW * 2)) lines.push(u);
                }
                // Huecos demasiado grandes: calles intermedias regulares
                const edges = [-h, ...lines.sort((a, b) => a - b), h], out = [...lines];
                for (let i = 0; i < edges.length - 1; i++) {
                    const a = edges[i], bb = edges[i + 1], gap = bb - a;
                    const n = Math.max(0, Math.ceil(gap / (maxB + W + SW * 2)) - 1);
                    for (let k = 1; k <= n; k++) out.push(a + gap * k / (n + 1));
                }
                return out.sort((a, b) => a - b);
            };
            // Ejes de calle sobre líneas de la cuadrícula de construcción (calzada de 8 m = 2 casillas)
            const onGrid = (list, axis) => {
                const g0 = axis === 'x' ? ENV.toWorldX(0) : ENV.toWorldZ(0);
                const o0 = axis === 'x' ? ENV.toWorldX(c.x) : ENV.toWorldZ(c.y);
                return [...new Set(list.map(u => g0 + Math.round((o0 + u - g0) / CELL) * CELL - o0))].sort((a, b) => a - b);
            };
            const xs = onGrid(o.xs || choose(hx, hz, 'x'), 'x'), zs = onGrid(o.zs || choose(hz, hx, 'z'), 'z');
            net = { xs, zs, W, SW };
            const span = (u, h) => R ? Math.sqrt(Math.max(0, R * R - u * u)) : h;
            // Aceras, calzada, línea central, cruces y pasos de cebra
            for (const u of xs) root.g('rect', u, 0, W + SW * 2, span(u, hz) * 2 + 6, GC.sidewalk);
            for (const u of zs) root.g('rect', 0, u, span(u, hx) * 2 + 6, W + SW * 2, GC.sidewalk);
            for (const u of xs) root.g('rect', u, 0, W + 0.4, span(u, hz) * 2 + 8, GC.curb);
            for (const u of zs) root.g('rect', 0, u, span(u, hx) * 2 + 8, W + 0.4, GC.curb);
            for (const u of xs) root.g('rect', u, 0, W, span(u, hz) * 2 + 8, GC.asphalt);
            for (const u of zs) root.g('rect', 0, u, span(u, hx) * 2 + 8, W, GC.asphalt);
            const nearCross = (v, list, pad = 3) => list.some(l => Math.abs(v - l) < W / 2 + SW + pad);
            // Discontinua central (3 m de trazo, 4 m de hueco) y líneas de borde continuas a 0,45 m del
            // bordillo; todo se corta antes de los pasos de cebra
            const CUT = 5.6, eo = W / 2 - 0.45;
            const lines = (u, h, isX, list) => {
                const P = (a, b, w, l) => isX ? root.g('rect', u + a, b, w, l, GC.dash, DECAL) : root.g('rect', b, u + a, l, w, GC.dash, DECAL);
                for (let v = -h + 2; v < h - 2; v += 7) if (!nearCross(v - 1.5, list, CUT) && !nearCross(v + 1.5, list, CUT)) P(0, v, 0.3, 3);
                // Tramos continuos entre cruces
                const stops = [-h - 99, ...list.filter(l => Math.abs(l) < h + 99).sort((a, b) => a - b), h + 99];
                for (let i = 0; i < stops.length - 1; i++) {
                    const a = Math.max(-h, stops[i] + W / 2 + SW + CUT), b = Math.min(h, stops[i + 1] - W / 2 - SW - CUT);
                    if (b - a > 1) for (const sd of [-1, 1]) P(sd * eo, (a + b) / 2, 0.2, b - a);
                }
            };
            for (const u of xs) lines(u, span(u, hz), true, zs);
            for (const u of zs) lines(u, span(u, hx), false, xs);
            for (const x of xs) for (const z of zs) {
                if (!inside(x, z)) continue;
                root.g('rect', x, z, W, W, GC.asphalt);
                // Paso de cebra de bordillo a bordillo: franjas de 0,5 m con 0,5 m de hueco, 3,5 m de largo,
                // justo después de la esquina de la acera
                const n = Math.floor((W - 0.6) / 1.0), w0 = -(n - 1) * 0.5, d = W / 2 + SW + 2.1;
                for (const s of [-1, 1]) for (let k = 0; k < n; k++) {
                    const t = w0 + k * 1.0;
                    root.g('rect', x + t, z + s * d, 0.5, 3.5, GC.dash, DECAL);
                    root.g('rect', x + s * d, z + t, 3.5, 0.5, GC.dash, DECAL);
                }
            }
            // Ocupación: nada (árboles, casas sueltas) encima de las calles
            for (const u of xs) for (let v = -span(u, hz); v <= span(u, hz); v += 3) { const [mx, my] = toMap(u, v); mark(mx, my, W / 2); }
            for (const u of zs) for (let v = -span(u, hx); v <= span(u, hx); v += 3) { const [mx, my] = toMap(v, u); mark(mx, my, W / 2); }
            return net;
        },
        onStreet(lx, lz, pad = 0) {
            if (!net) return false;
            const h = net.W / 2 + net.SW + pad;
            return net.xs.some(u => Math.abs(lx - u) < h) || net.zs.some(u => Math.abs(lz - u) < h);
        },
        // Manzanas entre las calles; cada una sabe qué lados dan a una calle
        blocks() {
            if (net.blocks) return net.blocks;
            const { xs, zs, W, SW } = net, e = W / 2 + SW + 0.5;
            const iv = (list, h) => {
                const out = [];
                const bounds = [[-h, false], ...list.map(u => [u, true]), [h, false]];
                for (let i = 0; i < bounds.length - 1; i++) {
                    const [a, sa] = bounds[i], [b2, sb] = bounds[i + 1];
                    const lo = a + (sa ? e : 0), hi = b2 - (sb ? e : 0);
                    if (hi - lo > 8) out.push({ lo, hi, sLo: sa, sHi: sb });
                }
                return out;
            };
            const res = [];
            for (const X of iv(xs, hx)) for (const Z of iv(zs, hz)) {
                const bk = { x0: X.lo, x1: X.hi, z0: Z.lo, z1: Z.hi, sx0: X.sLo, sx1: X.sHi, sz0: Z.sLo, sz1: Z.sHi };
                bk.cx = (bk.x0 + bk.x1) / 2; bk.cz = (bk.z0 + bk.z1) / 2; bk.w = bk.x1 - bk.x0; bk.d = bk.z1 - bk.z0;
                if (R) {
                    // En zonas circulares se recorta la manzana al círculo (las parcelas que se salgan se descartan luego)
                    const near = (a, b2) => a <= 0 && b2 >= 0 ? 0 : Math.min(Math.abs(a), Math.abs(b2));
                    const lim = (v) => Math.sqrt(Math.max(0, R * R - v * v));
                    const lx = lim(near(bk.z0, bk.z1)) - 2, lz = lim(near(bk.x0, bk.x1)) - 2;
                    bk.x0 = Math.max(bk.x0, -lx); bk.x1 = Math.min(bk.x1, lx);
                    bk.z0 = Math.max(bk.z0, -lz); bk.z1 = Math.min(bk.z1, lz);
                    bk.cx = (bk.x0 + bk.x1) / 2; bk.cz = (bk.z0 + bk.z1) / 2; bk.w = bk.x1 - bk.x0; bk.d = bk.z1 - bk.z0;
                    if (bk.w < 10 || bk.d < 10 || !inside(bk.cx, bk.cz, 2)) continue;
                }
                res.push(bk);
            }
            net.blocks = res;
            return res;
        },
        closestBlock(lx, lz) {
            let best = null, bd = Infinity;
            for (const bk of T.blocks()) { const d = Math.hypot(bk.cx - lx, bk.cz - lz); if (d < bd) { bd = d; best = bk; } }
            return best;
        },
        // Parcelas de una manzana a lo largo de sus lados con calle (una o dos filas espalda con espalda)
        lots(bk, o = {}) {
            const front = o.front || 14, depth = o.depth || 14;
            // Manzana cerrada: parcelas en los cuatro frentes (los lados ±z se quedan las esquinas) y
            // patio en el centro, como un ensanche
            if (o.perimeter && bk.w >= depth * 1.6 && bk.d >= depth * 1.6) {
                const out = [], dz = Math.min(depth, bk.d / 2), dx = Math.min(depth, bk.w / 2);
                const row = (len, n, f) => { for (let i = 0; i < n; i++) out.push(f(-len / 2 + (i + 0.5) * len / n, len / n)); };
                const nz = Math.max(1, Math.round(bk.w / front));
                row(bk.w, nz, (t, lw) => ({ x: bk.cx + t, z: bk.z1 - dz / 2, rot: 0, w: lw, d: dz }));
                row(bk.w, nz, (t, lw) => ({ x: bk.cx + t, z: bk.z0 + dz / 2, rot: PI, w: lw, d: dz }));
                const side = bk.d - 2 * dz;
                if (side >= front * 0.7) {
                    const nx = Math.max(1, Math.round(side / front));
                    row(side, nx, (t, lw) => ({ x: bk.x1 - dx / 2, z: bk.cz + t, rot: PI / 2, w: lw, d: dx }));
                    row(side, nx, (t, lw) => ({ x: bk.x0 + dx / 2, z: bk.cz + t, rot: -PI / 2, w: lw, d: dx }));
                }
                return out.filter(l => !R || inside(l.x, l.z, 2));
            }
            const sides = [];
            if (bk.sz1) sides.push({ s: '+z', len: bk.w, dep: bk.d });
            if (bk.sz0) sides.push({ s: '-z', len: bk.w, dep: bk.d });
            if (bk.sx1) sides.push({ s: '+x', len: bk.d, dep: bk.w });
            if (bk.sx0) sides.push({ s: '-x', len: bk.d, dep: bk.w });
            if (!sides.length) sides.push({ s: '+z', len: bk.w, dep: bk.d });
            sides.sort((a, b) => b.len - a.len);
            const main = sides[0];
            const opp = { '+z': '-z', '-z': '+z', '+x': '-x', '-x': '+x' }[main.s];
            // Dos filas espalda con espalda si la manzana es profunda (la de atrás mira al lado opuesto)
            const rows = o.whole || o.rows === 1 || main.dep < depth * 1.7 ? [main.s] : [main.s, opp];
            const rowDep = main.dep / rows.length;
            const out = [];
            for (const s of rows) {
                const n = o.whole ? 1 : Math.max(1, Math.round(main.len / front)), lw = main.len / n;
                for (let i = 0; i < n; i++) {
                    const t = -main.len / 2 + (i + 0.5) * lw;
                    let lot;
                    if (s === '+z') lot = { x: bk.cx + t, z: bk.z1 - rowDep / 2, rot: 0 };
                    else if (s === '-z') lot = { x: bk.cx + t, z: bk.z0 + rowDep / 2, rot: PI };
                    else if (s === '+x') lot = { x: bk.x1 - rowDep / 2, z: bk.cz + t, rot: PI / 2 };
                    else lot = { x: bk.x0 + rowDep / 2, z: bk.cz + t, rot: -PI / 2 };
                    lot.w = lw; lot.d = rowDep;
                    if (R && !inside(lot.x, lot.z, 2)) continue;
                    out.push(lot);
                }
            }
            return out;
        },
        // Construye en una parcela: la pieza recibe la huella útil (parcela menos "gap")
        build(lot, fn, o = {}, gap = 4.5) {
            const [mx, my] = toMap(lot.x, lot.z);
            if (T.isWaterL(lot.x, lot.z, 3)) return false;
            const b = anchor(kit, mx, my, baseY(mx, my, Math.min(lot.w, lot.d) / 2), lot.rot);
            const r = fn(b, rng, { ...o, w: (o.w ?? lot.w) - gap, d: (o.d ?? lot.d) - gap, lw: o.lw ?? lot.w, ld: o.ld ?? lot.d });
            mark(mx, my, Math.min(r || 6, Math.max(lot.w, lot.d) / 2));
            return true;
        },
        // Detalle de calle: alcantarillas, rejillas, líneas de detención, plazas pintadas y objetos en
        // las aceras (bancos, jardineras, prensa, bicis, cabinas) y en las esquinas (placas, stop, bolardos)
        dress(p = 1, stops = false, extra = null) {
            if (!net) return;
            const { xs, zs, W, SW } = net;
            const nearCross = (v, list, pad) => list.some(l => Math.abs(v - l) < W / 2 + SW + pad);
            const place = (lx, lz, rot, fn) => {
                if (!inside(lx, lz, 2)) return;
                const [mx, my] = toMap(lx, lz);
                if (isWaterAt(mx, my)) return;
                fn(anchor(kit, mx, my, groundAt(mx, my) - 0.1, rot), rng, {});
            };
            const props = extra || [[3, A.bench], [3, A.planter], [2, A.newsBox], [2, A.bikeRack], [1, A.phoneBooth], [2, A.bin]];
            const street = (u, isX) => {
                const h = R ? Math.sqrt(Math.max(0, R * R - u * u)) : (isX ? hz : hx);
                const P = (a, b) => isX ? [u + a, b] : [b, u + a]; // a: a través de la calle, b: a lo largo
                for (let v = -h + 6; v < h - 6; v += 12) {
                    if (nearCross(v, isX ? zs : xs, 3)) continue;
                    // Tapa de alcantarilla en el centro de un carril y rejillas junto al bordillo
                    const [ax, az] = P(W / 4 * (rng() < 0.5 ? -1 : 1), v);
                    if (inside(ax, az)) { root.g('circle', ax, az, 1.1, 1.1, '#3b3f45'); root.g('ring', ax, az, 1.1, 1.1, '#6b7078', { lw: 0.12 }); }
                    for (const sd of [-1, 1]) { const [gx, gz] = P(sd * (W / 2 - 0.35), v + 4); if (inside(gx, gz)) root.g('rect', gx, gz, isX ? 0.5 : 1.0, isX ? 1.0 : 0.5, '#33363b'); }
                    // Objeto de acera (pegado a la fachada, sin estorbar farolas ni árboles)
                    for (const sd of [-1, 1]) {
                        if (rng() > p * 0.4) continue;
                        const [px, pz] = P(sd * (W / 2 + SW - 0.5), v + 6);
                        if (nearCross(v + 6, isX ? zs : xs, 3)) continue;
                        const rot = isX ? (sd > 0 ? -PI / 2 : PI / 2) : (sd > 0 ? PI : 0);
                        place(px, pz, rot, lotPick(rng, props)[1]);
                    }
                }
            };
            for (const u of xs) street(u, true);
            for (const u of zs) street(u, false);
            // Cruces: línea de detención antes de cada paso de cebra, placas, stop y bolardos
            for (const x of xs) for (const z of zs) {
                if (!inside(x, z, 6)) continue;
                const e = W / 2 + SW + 4.7, sl = W / 2 - 0.6;
                const dk = DECAL;
                root.g('rect', x - W / 4, z - e, sl, 0.5, GC.dash, dk);
                root.g('rect', x + W / 4, z + e, sl, 0.5, GC.dash, dk);
                root.g('rect', x + e, z - W / 4, 0.5, sl, GC.dash, dk);
                root.g('rect', x - e, z + W / 4, 0.5, sl, GC.dash, dk);
                const c = W / 2 + SW - 0.4;
                if (rng() < p) place(x + c, z - c, 0, A.streetSign);
                if (stops) { place(x + c, z + c, PI, A.stopSign); place(x - c, z - c, 0, A.stopSign); }
                if (rng() < p * 0.6) for (const [sx, sz] of [[-1, -1], [1, 1]]) for (const k of [0.9, 1.8]) place(x + sx * c, z + sz * (c - k - 0.6), 0, A.bollard);
            }
        },
        // Tendido eléctrico de postes de madera a lo largo de una polilínea (coordenadas locales)
        powerLine(pts, o = {}) {
            const step = o.step || 24, poles = [];
            for (let k = 0; k < pts.length - 1; k++) {
                const [x0, z0] = pts[k], [x1, z1] = pts[k + 1], len = Math.hypot(x1 - x0, z1 - z0);
                const n = Math.max(1, Math.round(len / step));
                for (let i = k ? 1 : 0; i <= n; i++) poles.push([x0 + (x1 - x0) * i / n, z0 + (z1 - z0) * i / n, Math.atan2(x1 - x0, z1 - z0)]);
            }
            const tops = [];
            for (const [lx, lz, a] of poles) {
                const [mx, my] = toMap(lx, lz);
                if (isWaterAt(mx, my)) { tops.push(null); continue; }
                const gy = groundAt(mx, my) - 0.2, b = anchor(kit, mx, my, gy, a);
                mark(mx, my, 1.5);
                b('cyl', 0, 0, 0, 0.32, 9, 0.32, '#6b4226');
                b('box', 0, 8.1, 0, 2.8, 0.18, 0.18, '#6b4226');
                for (const x of [-1.2, 0, 1.2]) b('cyl', x, 8.28, 0, 0.12, 0.35, 0.12, '#cbd5e1');
                if (o.lamp) b('box', 0.3, 6.2, 0.4, 0.4, 0.2, 0.6, '#fff7da', { mat: 'lamp' });
                const wx = ENV.toWorldX(mx), wz = ENV.toWorldZ(my);
                tops.push({ wx, wz, y: gy + 8.6, c: Math.cos(a), s: Math.sin(a) });
            }
            for (let k = 0; k < tops.length - 1; k++) {
                const p0 = tops[k], p1 = tops[k + 1];
                if (!p0 || !p1) continue;
                for (const off of [-1.2, 0, 1.2]) {
                    const ax = p0.wx + off * p0.c, az = p0.wz - off * p0.s, bx = p1.wx + off * p1.c, bz = p1.wz - off * p1.s;
                    const hl = Math.hypot(bx - ax, bz - az), dy = p1.y - p0.y, L = Math.hypot(hl, dy);
                    kit.add('box', 'metal', (ax + bx) / 2, (p0.y + p1.y) / 2 - 0.35, (az + bz) / 2, 0.05, 0.05, L, '#27272a', Math.atan2(bx - ax, bz - az), -Math.asin(dy / L));
                }
            }
        },
        // Rellena lo que quede libre dentro de una manzana (patios traseros, callejones) con
        // contenedores, palés, coches, jardineras y algún cobertizo, para que no queden solares vacíos
        backfill(bk, o = {}) {
            const step = o.step || 6, p = o.p ?? 0.5;
            // Solares grandes que hayan quedado vacíos: un edificio pequeño mirando a la calle más cercana
            if (o.buildings && net) for (let x = bk.x0 + 7; x <= bk.x1 - 7; x += 7) for (let z = bk.z0 + 7; z <= bk.z1 - 7; z += 7) {
                if (!inside(x, z, 7)) continue;
                const [mx, my] = toMap(x, z);
                if (!isFree(mx, my, 7.5)) continue;
                const nx = net.xs.reduce((a, u) => Math.abs(x - u) < Math.abs(x - a) ? u : a, Infinity);
                const nz = net.zs.reduce((a, u) => Math.abs(z - u) < Math.abs(z - a) ? u : a, Infinity);
                const rot = Math.abs(x - nx) < Math.abs(z - nz) ? (nx > x ? PI / 2 : -PI / 2) : (nz > z ? 0 : PI);
                const [, fn, opts] = lotPick(rng, o.buildings);
                T.put(x, z, fn, { w: 11, d: 11, ...opts }, rot);
            }
            const table = o.table || [[3, A.dumpster], [2, A.pallets], [2, A.car], [2, A.planter], [1, A.crates], [1, A.shed]];
            for (let x = bk.x0 + 3; x <= bk.x1 - 3; x += step) for (let z = bk.z0 + 3; z <= bk.z1 - 3; z += step) {
                if (rng() > p) continue;
                const lx = x + (rng() - 0.5) * 2, lz = z + (rng() - 0.5) * 2;
                if (!inside(lx, lz, 3)) continue;
                const [mx, my] = toMap(lx, lz);
                if (!isFree(mx, my, 3.2)) continue;
                const [, fn] = lotPick(rng, table);
                T.put(lx, lz, fn, fn === A.shed ? { w: 5, d: 4 } : {}, Math.floor(rng() * 4) * PI / 2);
            }
        },
        // Mobiliario urbano a lo largo de las calles: farolas, árboles, coches aparcados, semáforos...
        furnish(o = {}) {
            if (!net) return;
            const { xs, zs, W, SW } = net;
            const nearCross = (v, list, pad) => list.some(l => Math.abs(v - l) < W / 2 + SW + pad);
            const step = o.lampStep || 18;
            const place = (lx, lz, rot, fn, opts) => {
                if (!inside(lx, lz, 2)) return;
                const [mx, my] = toMap(lx, lz);
                if (isWaterAt(mx, my)) return;
                fn(anchor(kit, mx, my, groundAt(mx, my) - 0.1, rot), rng, opts);
            };
            const lampFn = o.lamp || (o.oldLamps ? A.oldLamp : A.lamp);
            const along = (u, isX) => {
                const h = R ? Math.sqrt(Math.max(0, R * R - u * u)) : (isX ? hz : hx);
                const off = W / 2 + SW / 2 + 0.1;
                for (const side of [-1, 1]) {
                    let k = 0;
                    for (let v = -h + 4 + (side > 0 ? step / 2 : 0); v < h - 4; v += step / 2, k++) {
                        if (nearCross(v, isX ? zs : xs, 2.5)) continue;
                        const lx = isX ? u + side * off : v, lz = isX ? v : u + side * off;
                        const rot = isX ? (side > 0 ? PI : 0) : (side > 0 ? PI / 2 : -PI / 2);
                        if (k % 2 === 0) place(lx, lz, rot, lampFn, {});
                        else if (o.trees) place(lx, lz, 0, A.streetTree, o.trees === 'autumn' ? undefined : pick(rng, PAL.leaves));
                        else if (o.extras && rng() < o.extras) place(lx, lz, rot, rng() < 0.5 ? A.bin : A.hydrant, {});
                        // Coches aparcados junto al bordillo
                        if (o.cars && rng() < o.cars) {
                            const cl = isX ? u + side * (W / 2 - 1.3) : v + 3, cz = isX ? v + 3 : u + side * (W / 2 - 1.3);
                            if (!nearCross(isX ? cz : cl, isX ? zs : xs, 4)) place(cl, cz, isX ? (side > 0 ? 0 : PI) : (side > 0 ? -PI / 2 : PI / 2), A.car, {});
                        }
                    }
                }
                if (o.extras && rng() < 0.6) {
                    const v = (rng() - 0.5) * h, side = rng() < 0.5 ? -1 : 1;
                    if (!nearCross(v, isX ? zs : xs, 5)) {
                        const off2 = W / 2 + SW + 1.2;
                        place(isX ? u + side * off2 : v, isX ? v : u + side * off2, isX ? (side > 0 ? -PI / 2 : PI / 2) : (side > 0 ? PI : 0), A.busStop, {});
                    }
                }
            };
            for (const u of xs) along(u, true);
            for (const u of zs) along(u, false);
            if (o.dress) T.dress(o.dress, !o.lights, o.dressProps);
            if (o.lights) for (const x of xs) for (const z of zs) {
                if (!inside(x, z, 6)) continue;
                const e = W / 2 + SW / 2;
                place(x - e, z - e, -PI / 2, A.trafficLight, {});
                place(x + e, z + e, PI / 2, A.trafficLight, {});
            }
        },
    };
    return T;
}

export function buildTownMeshes(scene, towns) {
    if (!towns._slabs) { towns._slabs = true; linkRoofSlabs(towns.kit, towns.mapPieces || []); }
    // (en un grupo: el editor lo quita y lo vuelve a montar al mover, copiar o quitar elementos)
    // (uno por escena: el simulador monta a la vez la vista de espectador y la del jugador)
    towns._groups ||= new WeakMap();
    const old = towns._groups.get(scene);
    if (old) {
        old.removeFromParent();
        const geos = new Set(), mats = new Set();
        old.traverse(o => { if (o.isInstancedMesh) { if (!o.userData.shared) { geos.add(o.geometry); mats.add(o.material); } o.dispose(); } });
        for (const g of geos) g.dispose();
        for (const m of mats) m.dispose();
    }
    const group = new THREE.Group();
    group.name = 'towns';
    towns.kit.build(group);
    scene.add(group);
    towns._groups.set(scene, group);
    attachTownModels(group, towns);   // (modelos de los packs encima de algunas cajas: Models3D.js)
    buildRoadDecals(group, towns);
    return group;
}

// Marcas viales nítidas: planos blancos pegados al suelo (los trazos largos, en trozos de 4 m para
// seguir el relieve). La textura del terreno no tiene resolución para líneas de 20-50 cm.
// (cada una con su color; las que llevan glow, que brillan: las grietas del meteorito de Socavón)
let decalMat = null, glowMat = null;
function buildRoadDecals(group, towns) {
    for (const glow of [false, true]) buildDecals(group, towns, glow);
}
function buildDecals(group, towns, glow) {
    const list = [];
    for (const p of towns.ground || []) {
        if (!p.decal || !!p.glow !== glow) continue;
        const long = Math.max(p.w, p.h), n = Math.max(1, Math.ceil(long / 4)), alongW = p.w >= p.h;
        const c = Math.cos(p.r), s = Math.sin(p.r);
        for (let k = 0; k < n; k++) {
            const t = (k + 0.5) / n - 0.5, dx = alongW ? t * p.w : 0, dz = alongW ? 0 : t * p.h;
            const wx = tWX(p.x) + dx * c + dz * s, wz = tWZ(p.y) - dx * s + dz * c;
            list.push([wx, wz, alongW ? p.w / n : p.w, alongW ? p.h : p.h / n, p.r, p.c]);
        }
    }
    if (!list.length) return;
    const off = { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 };
    decalMat ||= new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.75, ...off });
    glowMat ||= new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.5, emissive: '#9333ea', emissiveIntensity: 1.1, ...off });
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const mesh = new THREE.InstancedMesh(geo, glow ? glowMat : decalMat, list.length), col = new THREE.Color();
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), v = new THREE.Vector3(), sc = new THREE.Vector3();
    const S = 8, H = 400;
    list.forEach(([wx, wz, w, h, r, c], i) => {
        const gy = terrainGroundAt((wx + H) / S, (wz + H) / S);
        q.setFromAxisAngle(up, r); v.set(wx, gy + 0.03, wz); sc.set(w, 1, h);
        mesh.setMatrixAt(i, m.compose(v, q, sc));
        mesh.setColorAt(i, col.set(typeof c === 'string' ? c : '#f1eee4'));
    });
    mesh.receiveShadow = true;
    mesh.userData.shared = false;
    mesh.name = glow ? 'grietas' : 'marcas-viales';
    group.add(mesh);
}

// Losas de azotea, cornisas anchas y tapas que se pusieron enteras encima de los forjados de un
// edificio (no van con ninguna pieza): se parten por casillas y cada trozo va con la pieza de suelo
// de debajo, para que al romperla desaparezca también (si no, quedaba la losa flotando).
function linkRoofSlabs(kit, pieces) {
    const T = 4, H0 = 400;                     // casilla de construcción (m) y medio mapa (m)
    const floors = new Map();
    for (const q of pieces) if (q.kind === 'floor' && q.lvl >= 1) {
        const k = q.gx + ',' + q.gy;
        if (!floors.has(k)) floors.set(k, []);
        floors.get(k).push(q);
    }
    const pieceAt = (gx, gy, y0, y1) => {
        for (const q of floors.get(gx + ',' + gy) || []) {
            const h = q.base + q.lvl * T;
            if (y0 > h - 0.9 && y0 < h + 0.9 && y1 < h + 1.6) return q;
        }
        return null;
    };
    const right = (a) => Math.abs(a / (Math.PI / 2) - Math.round(a / (Math.PI / 2))) < 1e-3;
    let split = 0;
    for (const [key, list] of kit.items) {
        if (!key.startsWith('box|')) continue;
        const out = [];
        for (const it of list) {
            const [x, y, z, sx, sy, sz, color, rx, ry, rz, tone, nr, piece] = it;
            const swap = right(ry) && Math.round(ry / (Math.PI / 2)) % 2 !== 0;
            const W = swap ? sz : sx, D = swap ? sx : sz;
            if (piece || it.prop || sy > 0.8 || Math.abs(rx) > 1e-3 || Math.abs(rz) > 1e-3 || !right(ry) || W * D < 1.5 * T * T) { out.push(it); continue; }
            const x0 = x - W / 2 + H0, x1 = x + W / 2 + H0, z0 = z - D / 2 + H0, z1 = z + D / 2 + H0;
            const gx0 = Math.floor(x0 / T), gx1 = Math.floor((x1 - 1e-6) / T), gz0 = Math.floor(z0 / T), gz1 = Math.floor((z1 - 1e-6) / T);
            // ¿Encima de forjados de un edificio? (al menos dos casillas)
            let n = 0;
            for (let gz = gz0; gz <= gz1; gz++) for (let gx = gx0; gx <= gx1; gx++) if (pieceAt(gx, gz, y, y + sy)) n++;
            if (n < 2) { out.push(it); continue; }
            for (let gz = gz0; gz <= gz1; gz++) for (let gx = gx0; gx <= gx1; gx++) {
                const a0 = Math.max(x0, gx * T), a1 = Math.min(x1, (gx + 1) * T), b0 = Math.max(z0, gz * T), b1 = Math.min(z1, (gz + 1) * T);
                if (a1 - a0 < 1e-3 || b1 - b0 < 1e-3) continue;
                const q = pieceAt(gx, gz, y, y + sy);
                const c = [(a0 + a1) / 2 - H0, y, (b0 + b1) / 2 - H0, a1 - a0, sy, b1 - b0, color, 0, 0, 0, tone, nr, q || null];
                if (it.el) c.el = it.el;
                out.push(c);
            }
            split++;
        }
        kit.items.set(key, out);
    }
    // Lo pequeño que está apoyado encima (aparatos, muebles de la planta...) va con la pieza de debajo
    for (const [key, list] of kit.items) for (const it of list) {
        if (it[12] || it.prop || Math.max(it[3], it[5]) > T) continue;
        const gx = Math.floor((it[0] + H0) / T), gz = Math.floor((it[2] + H0) / T);
        for (const q of floors.get(gx + ',' + gz) || []) {
            const h = q.base + q.lvl * T;
            if (it[1] > h - 0.05 && it[1] < h + 0.8) { it[12] = q; break; }
        }
    }
    return split;
}
