// Material de terreno por splat map RGBA: R hierba, G roca, B nieve, A arena.
// Es un THREE.ShaderMaterial que parte de los shaders de MeshStandardMaterial (ShaderLib.standard), así
// conserva la luz PBR, las sombras, la niebla, la luz de entorno y el tone mapping; solo se sustituyen
// el color base, la rugosidad, la normal y la oclusión. Toca chunks estables (begin_vertex, map_fragment,
// roughnessmap_fragment, normal_fragment_maps y aomap_fragment), por eso funciona en Three.js r160 y r180.
//
// Del splat de 4 canales salen 6 materiales: la hierba se reparte en hierba clara, hierba oscura y
// tierra con ruido fractal, y la roca crece sola en las pendientes fuertes y en las cimas. Encima:
// variación sutil de tono/saturación/brillo a gran escala, relieve de detalle (normal a partir de la
// altura de cada capa), roca con proyección triplanar en las laderas (no se estira) y AO precalculado.
//
// Cada capa es una textura repetible: RGB = color (sRGB), A = relieve (0..1) para la mezcla por altura
// (en las transiciones asoma la capa con más relieve) y para el relieve de detalle.
//
// Uso:
//   const layers = createProceduralLayers();             // o await loadSplatLayers({ grass: 'img/hierba.jpg', ... })
//   const mat = createSplatMaterial({ splat, layers, size: new THREE.Vector2(800, 800) });
import * as THREE from 'three';
import { paintedLayer, PAINT_N } from './PaintedGround.js';

export const SPLAT_LAYERS = ['grass', 'rock', 'snow', 'sand']; // orden = canales R, G, B, A del splat
export const TEXTURE_LAYERS = [...SPLAT_LAYERS, 'dirt'];       // la tierra sale de la hierba (ruido + pendiente)
// Capas que solo salen pintadas (editor) o puestas solas (fondos del agua, calles y plazas de los pueblos).
// Van con la tierra en una textura de varias capas (una sola unidad de textura en la GPU).
// (el hielo no se pinta: es la roca de las zonas de nieve, según el canal G de la textura de AO)
export const EXTRA_LAYERS = ['gravel', 'ground', 'paving', 'asphalt', 'bricks', 'ice'];
const ARRAY_LAYERS = ['dirt', ...EXTRA_LAYERS];
const ARRAY_RES = 1024;
const EXTRA_TILE = [4, 6, 7, 9, 5, 13];   // metros por repetición: grava, fondo, adoquines, asfalto, ladrillos, hielo

// ---------- Texturas repetibles procedurales ----------
const TILE_RES = 512;

function hash(x, y) {
    let h = (x * 374761393 + y * 668265263) | 0;
    h = (h ^ (h >>> 13)) * 1274126177 | 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
// Ruido periódico (se repite cada "p" celdas) para texturas sin costuras
function tileNoise(x, y, p) {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const m = (v) => ((v % p) + p) % p;
    const a = hash(m(xi), m(yi)), b = hash(m(xi + 1), m(yi)), c = hash(m(xi), m(yi + 1)), d = hash(m(xi + 1), m(yi + 1));
    return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
}
function tileFbm(u, v, base, oct = 4) {
    let s = 0, amp = 0.5, tot = 0;
    for (let o = 0; o < oct; o++) { const p = base << o; s += tileNoise(u * p, v * p, p) * amp; tot += amp; amp *= 0.5; }
    return s / tot;
}

// Color lineal de cada capa (se multiplica por la luminancia del patrón). La hierba usa el tono de
// referencia de GRASS_REF para que el mapa de tono por bioma la pueda recolorear.
export const GRASS_REF = new THREE.Color('#6cbf47');
// Corros de hierba oscura y fresca, y seca (por cuánto se multiplica el color); los usa también la hierba de cerca (Grass3D.js)
export const GRASS_DARK = [0.6, 0.74, 0.7], GRASS_DRY = [1.5, 1.05, 0.95];
const v3 = (a) => `vec3(${a.map(x => x.toFixed(3)).join(', ')})`;
const LAYER_GEN = {
    grass: { color: GRASS_REF.clone().multiplyScalar(2.2), lum: (u, v, x, y) => 0.38 + tileFbm(u, v, 6) * 0.24 + (hash(x, y) > 0.82 ? 0.12 : 0), range: [0.38, 0.74] },
    rock: {
        color: new THREE.Color(1, 0.935, 0.79), range: [0.3, 0.76],
        lum: (u, v) => {
            const strata = Math.sin((v * 12 + tileFbm(u, v, 2, 3) * 3) * Math.PI * 2) * 0.5 + 0.5;
            const crack = Math.abs(tileFbm(u + 0.5, v, 5, 3) - 0.5) < 0.02 ? -0.18 : 0;
            return 0.42 + tileFbm(u, v, 4) * 0.26 + strata * 0.08 + crack;
        },
    },
    snow: { color: new THREE.Color(0.89, 0.956, 1), lum: (u, v, x, y) => 0.86 + tileFbm(u, v, 3) * 0.12 + (hash(x * 7, y * 3) > 0.995 ? 0.1 : 0), range: [0.86, 1] },
    sand: {
        color: new THREE.Color(1, 0.72, 0.35), range: [0.72, 0.92],
        lum: (u, v) => 0.72 + tileFbm(u, v, 5) * 0.14 + (Math.sin((u * 10 + tileFbm(u, v, 2, 3) * 2.5) * Math.PI * 2) * 0.5 + 0.5) * 0.06,
    },
    gravel: { color: new THREE.Color(0.45, 0.45, 0.43), range: [0.3, 0.75], lum: (u, v, x, y) => 0.4 + tileFbm(u, v, 24, 3) * 0.3 + (hash(x * 3, y * 5) > 0.9 ? 0.15 : 0) },
    ground: { color: new THREE.Color(0.55, 0.47, 0.36), range: [0.35, 0.7], lum: (u, v) => 0.45 + tileFbm(u, v, 8) * 0.2 },
    paving: { color: new THREE.Color(0.55, 0.52, 0.48), range: [0.3, 0.8], lum: (u, v) => 0.5 + tileFbm(u, v, 6) * 0.1 - ((u * 16 % 1) < 0.06 || (v * 16 % 1) < 0.06 ? 0.2 : 0) },
    asphalt: { color: new THREE.Color(0.3, 0.3, 0.3), range: [0.3, 0.6], lum: (u, v, x, y) => 0.4 + tileFbm(u, v, 32, 2) * 0.12 + (hash(x, y) > 0.97 ? 0.08 : 0) },
    bricks: { color: new THREE.Color(0.6, 0.5, 0.42), range: [0.3, 0.8], lum: (u, v) => 0.5 + tileFbm(u, v, 6) * 0.1 - ((v * 16 % 1) < 0.08 || ((u * 8 + (Math.floor(v * 16) % 2) * 0.5) % 1) < 0.04 ? 0.22 : 0) },
    ice: { color: new THREE.Color(0.5, 0.78, 0.92), range: [0.4, 0.9], lum: (u, v) => 0.6 + tileFbm(u, v, 5) * 0.25 },
    // Tierra: grumos y piedrecillas
    dirt: {
        color: new THREE.Color(0.62, 0.43, 0.27), range: [0.3, 0.7],
        lum: (u, v, x, y) => 0.38 + tileFbm(u, v, 8) * 0.22 + tileFbm(u + 0.3, v, 32, 2) * 0.1 + (hash(x * 5, y * 11) > 0.97 ? 0.14 : 0),
    },
};

function layerTexture(data, n, srgb = true) {
    const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4; // x8 cuesta ~5 ms a 1080p en una GPU integrada y apenas se nota
    t.needsUpdate = true;
    return t;
}

// { grass, rock, snow, sand, dirt }: texturas RGBA repetibles generadas (RGB color sRGB, A relieve)
export function createProceduralLayers(res = TILE_RES) {
    const toSRGB = (l) => Math.round(Math.pow(Math.max(0, Math.min(1, l)), 1 / 2.2) * 255);
    const layers = {};
    for (const name of [...TEXTURE_LAYERS, ...EXTRA_LAYERS]) {
        const { color, lum, range } = LAYER_GEN[name], data = new Uint8Array(res * res * 4);
        for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) {
            const l = lum(x / res, y / res, x, y), lin = Math.pow(Math.max(0, Math.min(1, l)), 2.2), o = (y * res + x) * 4;
            data[o] = toSRGB(color.r * lin); data[o + 1] = toSRGB(color.g * lin); data[o + 2] = toSRGB(color.b * lin);
            data[o + 3] = Math.round(Math.max(0, Math.min(1, (l - range[0]) / (range[1] - range[0]))) * 255);
        }
        layers[name] = layerTexture(data, res);
    }
    return layers;
}

// Ruido fractal repetible (lineal): R, G, B, A = fbm de frecuencia creciente. Una sola textura sirve para
// la variación de gran escala, las manchas de tierra/hierba oscura y los bordes irregulares.
export function createNoiseTexture(res = 256) {
    const data = new Uint8Array(res * res * 4);
    for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) {
        const u = x / res, v = y / res, o = (y * res + x) * 4;
        data[o] = tileFbm(u, v, 2, 5) * 255;
        data[o + 1] = tileFbm(u + 0.37, v + 0.11, 4, 5) * 255;
        data[o + 2] = tileFbm(u + 0.71, v + 0.53, 8, 4) * 255;
        data[o + 3] = tileFbm(u + 0.19, v + 0.83, 16, 3) * 255;
    }
    return layerTexture(data, res, false);
}

// Mapa de normales repetible (para el agua): ondas suaves a partir de un fbm
export function createNormalTexture(res = 256, base = 4, strength = 2.5) {
    const h = new Float32Array(res * res);
    for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) h[y * res + x] = tileFbm(x / res, y / res, base, 5);
    const at = (x, y) => h[((y + res) % res) * res + (x + res) % res];
    const data = new Uint8Array(res * res * 4);
    for (let y = 0; y < res; y++) for (let x = 0; x < res; x++) {
        const dx = (at(x + 1, y) - at(x - 1, y)) * strength * res / 64, dy = (at(x, y + 1) - at(x, y - 1)) * strength * res / 64;
        const l = Math.hypot(dx, dy, 1), o = (y * res + x) * 4;
        data[o] = (-dx / l * 0.5 + 0.5) * 255; data[o + 1] = (-dy / l * 0.5 + 0.5) * 255; data[o + 2] = (1 / l * 0.5 + 0.5) * 255; data[o + 3] = 255;
    }
    return layerTexture(data, res, false);
}

// Texturas de imagen (repetibles, sin costuras) para las capas indicadas; las que falten se generan.
// El alfa de un PNG se usa como relieve para la mezcla.
// Las fotos (JPG sin alfa) se ajustan al tono de la capa generada (la hierba del todo: el tono por bioma
// la recolorea respecto a GRASS_REF; el resto a medias, conservando algo de su color) y el relieve para
// la mezcla sale de su luminosidad.
const MATCH_TONE = { grass: 1, rock: 0.6, snow: 0.8, sand: 0.6, dirt: 0.5, gravel: 0, ground: 0, paving: 0, asphalt: 0, bricks: 0, ice: 0 };
export async function loadSplatLayers(urls = {}) {
    const loader = new THREE.ImageLoader(), layers = createProceduralLayers();
    for (const n of [...TEXTURE_LAYERS, ...EXTRA_LAYERS]) if (!urls[n]) { layers[n].dispose(); layers[n] = layerTexture(paintedLayer(n), PAINT_N); }   // (sin foto: pintada)
    const lin = (v) => Math.pow(v / 255, 2.2), srgb = (l) => Math.round(Math.pow(Math.max(0, Math.min(1, l)), 1 / 2.2) * 255);
    const avgLin = (d) => { const a = [0, 0, 0]; for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) a[c] += lin(d[i + c]); const n = d.length / 4; return a.map(v => v / n); };
    await Promise.all([...TEXTURE_LAYERS, ...EXTRA_LAYERS].filter(n => urls[n]).map(async (name) => {
        try {
            const img = await loader.loadAsync(urls[name]);
            const n = Math.min(1024, img.width), cv = document.createElement('canvas');
            cv.width = cv.height = n;
            const cx = cv.getContext('2d', { willReadFrequently: true });
            cx.drawImage(img, 0, 0, n, n);
            const data = new Uint8Array(cx.getImageData(0, 0, n, n).data.buffer);
            const k = MATCH_TONE[name] ?? 0.5, want = k ? avgLin(layers[name].image.data) : [1, 1, 1], have = k ? avgLin(data) : [1, 1, 1];
            const fac = want.map((w, c) => Math.pow(w / Math.max(1e-4, have[c]), k));
            let lo = 1, hi = 0;
            const L = new Float32Array(n * n);
            for (let i = 0, p = 0; i < data.length; i += 4, p++) {
                const r = lin(data[i]) * fac[0], g = lin(data[i + 1]) * fac[1], b = lin(data[i + 2]) * fac[2];
                data[i] = srgb(r); data[i + 1] = srgb(g); data[i + 2] = srgb(b);
                L[p] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
                lo = Math.min(lo, L[p]); hi = Math.max(hi, L[p]);
            }
            for (let p = 0; p < L.length; p++) data[p * 4 + 3] = Math.round((L[p] - lo) / Math.max(1e-4, hi - lo) * 255);
            layers[name].dispose();
            layers[name] = layerTexture(data, n);
        } catch (e) {
            console.warn(`[Terreno] No se pudo cargar la textura de ${name} (${urls[name]}), se usa la generada`, e);
        }
    }));
    layers.extra = buildArray(layers);
    return layers;
}
// Tierra + capas extra en una DataArrayTexture (todas a ARRAY_RES; las generadas, de 512, se amplían)
function buildArray(layers) {
    const N = ARRAY_RES, out = new Uint8Array(N * N * 4 * ARRAY_LAYERS.length);
    ARRAY_LAYERS.forEach((name, l) => {
        const t = layers[name] || layers.sand, src = t.image.data, n = t.image.width, o0 = l * N * N * 4;
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
            const si = ((Math.floor(y * n / N)) * n + Math.floor(x * n / N)) * 4, di = o0 + (y * N + x) * 4;
            out[di] = src[si]; out[di + 1] = src[si + 1]; out[di + 2] = src[si + 2]; out[di + 3] = src[si + 3];
        }
    });
    const tex = new THREE.DataArrayTexture(out, N, N, ARRAY_LAYERS.length);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
}

// ---------- Material ----------
const VERT_PARS = /* glsl */`
uniform vec2 uTerrainSize;
varying vec2 vTerrainUv;
varying vec3 vTerrainPos;
varying vec3 vTerrainNormal;
`;
const VERT_MAIN = /* glsl */`
#include <begin_vertex>
// Coordenadas del splat a partir de la posición del plano (no depende del atributo uv)
vTerrainUv = vec2(0.5 + position.x / uTerrainSize.x, 0.5 - position.z / uTerrainSize.y);
vTerrainPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
vTerrainNormal = normalize(mat3(modelMatrix) * objectNormal);
`;
const FRAG_PARS = /* glsl */`
uniform sampler2D tSplat, tGrass, tRock, tSnow, tSand, tNoise;
uniform highp sampler2DArray tExtra;   // 0 tierra, 1 grava, 2 fondo, 3 adoquines, 4 asfalto, 5 ladrillos, 6 hielo
uniform float uExtraScale[7];
uniform vec4 uTileScale;   // repeticiones por metro de cada capa (hierba, roca, nieve, arena)
uniform float uDirtScale;
uniform float uBlendDepth; // anchura de la transición en la mezcla por altura
uniform float uHeightBlend;
uniform vec2 uSplatRes;
uniform vec2 uFarRange;
uniform vec3 uLayerColors[4];
uniform vec3 uDarkGrass, uDirtColor;
uniform vec2 uSlopeRock;   // pendiente (1 - normal.y) desde la que empieza / domina la roca
uniform vec2 uPeakRock;    // altura (m) desde la que empieza / domina la roca en las cimas
uniform float uBump, uVariation;
uniform vec4 uRoughness;   // hierba, roca, nieve, arena (la tierra usa 1.0)
#ifdef USE_SPLAT_TINT
uniform sampler2D tTint;
uniform vec3 uGrassRef, uDesertRock;
#endif
#ifdef USE_SPLAT_OVERLAY
uniform sampler2D tOverlay;
#endif
#ifdef USE_SPLAT_PAINT
uniform sampler2D tPaint, tPaintDirt, tPaint2;
#endif
#ifdef USE_SPLAT_AO
uniform sampler2D tTerrainAO;
uniform float uAOStrength;
#endif
varying vec2 vTerrainUv;
varying vec3 vTerrainPos;
varying vec3 vTerrainNormal;

// Una capa a dos escalas y giros distintos para disimular la repetición; de lejos manda la grande
vec4 splatLayer(sampler2D t, vec2 p, float far) {
    vec4 a = texture(t, p);
    vec4 b = texture(t, mat2(0.8, -0.6, 0.6, 0.8) * p * 0.21 + vec2(0.37, 0.71));
    return mix(a, b, 0.35 + 0.65 * far);
}
vec4 splatLayerA(float layer, vec2 p, float far) {
    vec4 a = texture(tExtra, vec3(p, layer));
    vec4 b = texture(tExtra, vec3(mat2(0.8, -0.6, 0.6, 0.8) * p * 0.21 + vec2(0.37, 0.71), layer));
    return mix(a, b, 0.35 + 0.65 * far);
}
// Desgaste del asfalto: remiendos rectangulares más oscuros con su junta, grietas finas a trozos y manchas del uso.
// m: ruido a ~40 m, f: ruido a ~8 m. Devuelve cuánto se multiplica el color
float asphaltWear(vec2 p, vec4 m, vec4 f, float far) {
    float k = 1.0 + (m.r - 0.5) * 0.55 + (f.g - 0.5) * 0.3;
    vec2 q = p / vec2(9.0, 7.0), id = floor(q), u = fract(q) - 0.5;
    vec3 h = fract(sin(vec3(dot(id, vec2(127.1, 311.7)), dot(id, vec2(269.5, 183.3)), dot(id, vec2(419.2, 371.9)))) * 43758.5453);
    if (h.x > 0.72) {
        vec2 half2 = vec2(0.10 + 0.16 * h.y, 0.08 + 0.14 * h.z), d = (half2 - abs(u - (h.yz - 0.5) * 0.4)) * vec2(9.0, 7.0);
        float in1 = min(d.x, d.y) + (f.b - 0.5) * 0.12, aa = fwidth(in1) + 0.02;
        k *= mix(1.0, 0.76, smoothstep(0.0, aa, in1)) * (1.0 - 0.25 * (1.0 - smoothstep(0.05, 0.05 + aa, abs(in1))));
    }
    float n = texture(tNoise, p * 0.055 + 0.13).b + (texture(tNoise, p * 0.31).a - 0.5) * 0.10;
    float w = fwidth(n) * 0.8 + 0.0045, crack = (1.0 - smoothstep(w * 0.4, w, abs(n - 0.5))) * smoothstep(0.50, 0.60, m.a) * (1.0 - far);
    return k * (1.0 - 0.38 * crack);
}
// Proyección triplanar (para la roca de las laderas: desde arriba se estiraría)
vec4 triplanar(sampler2D t, vec3 p, vec3 n, float scale) {
    vec3 w = pow(abs(n), vec3(4.0));
    w /= dot(w, vec3(1.0));
    return texture(t, p.zy * scale) * w.x + texture(t, p.xz * scale) * w.y + texture(t, p.xy * scale) * w.z;
}
vec4 triplanarA(float layer, vec3 p, vec3 n, float scale) {
    vec3 w = pow(abs(n), vec3(4.0));
    w /= dot(w, vec3(1.0));
    return texture(tExtra, vec3(p.zy * scale, layer)) * w.x + texture(tExtra, vec3(p.xz * scale, layer)) * w.y + texture(tExtra, vec3(p.xy * scale, layer)) * w.z;
}
// Normal perturbada por una altura (derivadas en pantalla), como el bump map de Three.js
vec3 splatPerturb(vec3 surfPos, vec3 surfNorm, vec2 dHdxy, float faceDir) {
    vec3 sx = dFdx(surfPos), sy = dFdy(surfPos);
    // (un píxel sin derivada daría NaN, y el bloom lo extiende a toda la pantalla: imagen en negro)
    if (dot(sx, sx) < 1e-12 || dot(sy, sy) < 1e-12) return surfNorm;
    sx = normalize(sx); sy = normalize(sy);
    vec3 r1 = cross(sy, surfNorm), r2 = cross(surfNorm, sx);
    float det = dot(sx, r1) * faceDir;
    vec3 grad = sign(det) * (dHdxy.x * r1 + dHdxy.y * r2);
    vec3 n = abs(det) * surfNorm - grad;
    return dot(n, n) > 1e-10 ? normalize(n) : surfNorm;
}
`;
const FRAG_MAIN = /* glsl */`
#ifdef USE_SPLAT_VERTEX_ALIGNED
vec2 splatUv = (vTerrainUv * (uSplatRes - 1.0) + 0.5) / uSplatRes; // texel i <-> vértice i
#else
vec2 splatUv = vTerrainUv;
#endif
vec2 wp = vTerrainPos.xz;
float frost = 0.0;
float ice = 0.0;   // cuánto hielo hay aquí (bloques de la zona de nieve)
vec3 tN = normalize(vTerrainNormal);
float slope = 1.0 - tN.y;
// Ruido fractal a tres escalas (~300 m, ~40 m, ~8 m)
vec4 nMacro = texture(tNoise, wp * 0.0033);
vec4 nMid = texture(tNoise, wp * 0.025 + 0.31);
vec4 nFine = texture(tNoise, wp * 0.12 + 0.67);
float fractal = nMacro.r * 0.5 + nMid.g * 0.3 + nFine.b * 0.2;
float splatHeight = 0.0;
float splatRough = uRoughness.x;
vec3 ground = vec3(0.0);
vec4 pw = vec4(0.0);
float iceCut = 0.0;   // paredes de hielo: el fondo del mar y la arena no suben por ellas
#ifdef USE_SPLAT_AO
iceCut = smoothstep(0.2, 0.5, texture(tTerrainAO, splatUv).g) * smoothstep(0.2, 0.4, slope);
#endif
float pd = 0.0, pb = 0.0, painted = 0.0, manual = 0.0;
vec4 px = vec4(0.0);   // grava, fondo, adoquines, asfalto (pb: ladrillos)
#ifdef USE_SPLAT_PAINT
pw = texture(tPaint, splatUv);
vec3 pdb = texture(tPaintDirt, splatUv).rgb;
pd = pdb.r; pb = pdb.g; manual = pdb.b;
px = texture(tPaint2, splatUv);
iceCut *= 1.0 - manual;
pw *= 1.0 - iceCut; px *= 1.0 - iceCut; pd *= 1.0 - iceCut; pb *= 1.0 - iceCut;
painted = clamp(dot(pw, vec4(1.0)) + pd + dot(px, vec4(1.0)) + pb, 0.0, 1.0);
#endif
#ifdef USE_SPLAT_OVERLAY
vec4 ov = texture(tOverlay, vTerrainUv);
// Carreteras y explanadas (alfa 0,96 en el centro; el suelo de los pueblos es 1): borde irregular y
// suave, arcén de tierra y manchas de desgaste en vez de una línea gris plana
if (ov.a > 0.01 && ov.a < 0.985) {
    float e = ov.a / 0.96;
    ov.rgb *= 0.92 + 0.14 * nMid.b;
    ov.rgb = mix(uDirtColor * (0.8 + 0.4 * nFine.g), ov.rgb, smoothstep(0.45, 0.95, e + (nFine.a - 0.5) * 0.3));
    ov.a = smoothstep(0.12, 0.7, e + (nFine.a - 0.5) * 0.45);
}
ov.a *= 1.0 - iceCut;
ov.a *= 1.0 - manual;   // lo pintado a mano tapa carreteras y suelo de los pueblos (el automático va debajo)
if (ov.a < 0.995) {
#endif
    float far = smoothstep(uFarRange.x, uFarRange.y, distance(cameraPosition, vTerrainPos));
    vec4 sw = texture(tSplat, splatUv);
    sw /= max(dot(sw, vec4(1.0)), 1e-4);
    sw.zw = smoothstep(vec2(0.30), vec2(0.70), sw.zw + ((nFine.ab - 0.5) * 0.9 + (nMid.ba - 0.5) * 0.5) * 4.0 * sw.zw * (1.0 - sw.zw));   // nieve y arena con borde de pincel
    sw.xy *= (1.0 - min(1.0, sw.z + sw.w)) / max(sw.x + sw.y, 1e-4);
    // Roca automática: pendientes fuertes y cimas (umbrales rotos con ruido: sin bordes rectos)
    float torn = (nFine.a - 0.5) * 0.7 + (nFine.g - 0.5) * 0.5 + (nMid.a - 0.5) * 0.5;   // (bordes a mordiscos)
    float rockAdd = smoothstep(uSlopeRock.x, uSlopeRock.y, slope + (fractal - 0.5) * 0.18 + torn * 0.10);
    rockAdd = max(rockAdd, smoothstep(uPeakRock.x, uPeakRock.y, vTerrainPos.y + (fractal - 0.5) * 10.0) * (0.85 - 0.5 * sw.z));
    sw = vec4(sw.x, 0.0, sw.z, sw.w) * (1.0 - rockAdd) + vec4(0.0, sw.y * (1.0 - rockAdd) + rockAdd, 0.0, 0.0);
    // La hierba se reparte en hierba y tierra (manchas + laderas medias)
    float dirtT = smoothstep(0.66, 0.73, nMid.a * 0.55 + nFine.b * 0.25 + slope * 1.1 + (1.0 - fractal) * 0.15);
    float darkT = smoothstep(0.38, 0.66, nMacro.g + (nMid.r - 0.5) * 0.5);
    float wDirt = sw.x * dirtT;
    sw.x *= 1.0 - dirtT;
    // Lo pintado manda sobre la mezcla automática (y sobre la roca y la tierra que salen solas)
    sw = sw * (1.0 - painted) + pw;
    wDirt = wDirt * (1.0 - painted) + pd;
    // Solo se leen las capas presentes (casi siempre 1 o 2)
    vec4 c0 = vec4(0.0), c1 = vec4(0.0), c2 = vec4(0.0), c3 = vec4(0.0), c4 = vec4(0.0);
    if (sw.x > 0.003) c0 = splatLayer(tGrass, wp * uTileScale.x, far);
    if (sw.y > 0.003) c1 = slope > 0.22 ? mix(triplanar(tRock, vTerrainPos, tN, uTileScale.y), triplanar(tRock, vTerrainPos.zyx * vec3(1.0, 0.8, 1.0) + 3.7, tN.zyx, uTileScale.y * 0.31), 0.45 + 0.35 * far) : splatLayer(tRock, wp * uTileScale.y, far);
    ice = 0.0;
#ifdef USE_SPLAT_AO
    // En las zonas de nieve la roca es hielo: más oscuro y azul al pie, más claro arriba
    if (sw.y > 0.003) ice = smoothstep(0.25, 0.6, texture(tTerrainAO, splatUv).g + (nMid.b - 0.5) * 0.3) * (1.0 - painted * (1.0 - manual));   // (el suelo de los pueblos, no)
    if (ice > 0.003) {
        // Bloques lisos y grandes: azul hondo al pie y más claro arriba, con aguas muy anchas, cantos redondeados casi blancos y,
        // a trozos en las paredes, estrías verticales oscuras y claras con nieve metida
        // (en dos planos fijos, según hacia dónde mire la pared: si siguieran el giro de cada punto harían zigzag)
        float turn = smoothstep(0.42, 0.58, abs(tN.x) / (abs(tN.x) + abs(tN.z) + 1e-4) + (nMid.a - 0.47) * 0.1);
        vec2 pA = vec2(wp.x, vTerrainPos.y), pB = vec2(wp.y + 37.0, vTerrainPos.y);
        #define ICE(k, o) mix(texture(tNoise, pA * (k) + (o)), texture(tNoise, pB * (k) + (o)), turn)
        float broad = ICE(vec2(0.009, 0.013), 0.2).g * 0.6 + ICE(vec2(0.031, 0.022), 0.6).r * 0.4;
        float lift = smoothstep(0.0, 30.0, vTerrainPos.y + (nMid.r - 0.5) * 10.0);
        vec4 ci = vec4(mix(vec3(0.03, 0.20, 0.50), vec3(0.11, 0.42, 0.74), clamp(lift * 0.55 + (broad - 0.42) * 1.9, 0.0, 1.0)), 0.5);
        float edge = 1.0 - smoothstep(0.24, 0.52, slope + (nFine.g - 0.5) * 0.06);
        ci.rgb = mix(ci.rgb, vec3(0.52, 0.80, 0.93), edge * 0.75);
        float sheet = smoothstep(0.53, 0.58, ICE(vec2(0.021, 0.034), 0.45).g + (nFine.a - 0.47) * 0.12) * (1.0 - lift * 0.6) * (1.0 - edge);
        float groove = ICE(vec2(0.17, 0.016), (broad - 0.5) * 0.25).b;
        ci.rgb = mix(ci.rgb, mix(vec3(0.05, 0.13, 0.30), vec3(0.62, 0.78, 0.92), smoothstep(0.40, 0.54, groove)), sheet * 0.7);
        // Luz que atraviesa el hielo: más claro al mirarlo de refilón
        float rim = pow(1.0 - abs(dot(normalize(cameraPosition - vTerrainPos), tN)), 3.0);
        ci.rgb += vec3(0.06, 0.17, 0.22) * rim;
        ci.a = 0.35 + 0.3 * broad + 0.2 * groove * sheet;
        frost = max(edge * 0.8, sheet * 0.7);
        c1 = mix(c1, ci, ice);
    }
#endif
    if (sw.z > 0.003) {
        c2 = splatLayer(tSnow, wp * uTileScale.z, far);
        // Nieve blanda: dunas anchas de viento, claras y algo cálidas al sol, azuladas en las hondonadas y las laderas
        vec2 sq = vec2(wp.x * 0.8 + wp.y * 0.6, wp.y * 0.8 - wp.x * 0.6) + (nMid.rg - 0.5) * 14.0;
        float drift = texture(tNoise, sq * vec2(0.009, 0.026)).g * 0.7 + nMid.b * 0.3;
        float crest = smoothstep(0.34, 0.66, drift) * (1.0 - 0.7 * smoothstep(0.02, 0.24, slope));
        c2.rgb = mix(c2.rgb, vec3(0.90, 0.94, 0.98), 0.55) * mix(vec3(0.68, 0.79, 0.94), vec3(0.97, 0.95, 0.92), crest);
        c2.a = c2.a * 0.35 + drift * 0.9;
    }
    if (sw.w > 0.003) c3 = splatLayer(tSand, wp * uTileScale.w, far);
    // Grano fino: piedrecitas sueltas de dos tamaños. Pinta la tierra y deshace los bordes entre materiales
    float g1 = texture(tNoise, wp * 1.35).a, g2 = texture(tNoise, mat2(0.6, 0.8, -0.8, 0.6) * wp * 3.1 + 0.4).a, grit = mix(g1, g2, 0.45);
    if (wDirt > 0.003) {
        c4 = splatLayerA(0.0, wp * uDirtScale, far);
        // Tierra parda, con chinas claras y oscuras, y musgo a corros
        c4.rgb = mix(vec3(dot(c4.rgb, vec3(0.3, 0.6, 0.1))), c4.rgb, 0.72) * vec3(0.80, 0.74, 0.70) * (0.82 + 0.36 * nFine.g);
        float chip = (1.0 - far) * smoothstep(0.60, 0.64, g1), dot2 = (1.0 - far) * smoothstep(0.62, 0.67, g2);
        c4.rgb = mix(c4.rgb, vec3(0.36, 0.30, 0.24), chip * 0.55);
        c4.rgb *= 1.0 - 0.3 * dot2 * (1.0 - chip);
        float moss = smoothstep(0.50, 0.58, nFine.b * 0.6 + nMid.g * 0.4 + (g1 - 0.47) * 0.35);
        c4.rgb = mix(c4.rgb, vec3(0.085, 0.15, 0.03) * (0.7 + 0.9 * g2), moss * 0.55);
        c4.a = clamp(c4.a * 0.7 + chip * 0.4, 0.0, 1.0);
    }
    vec4 e0 = vec4(0.0), e1 = vec4(0.0), e2 = vec4(0.0), e3 = vec4(0.0), e4 = vec4(0.0);
    if (px.x > 0.003) e0 = splatLayerA(1.0, wp * uExtraScale[1], far);
    if (px.y > 0.003) e1 = splatLayerA(2.0, wp * uExtraScale[2], far);
    if (px.z > 0.003) e2 = splatLayerA(3.0, wp * uExtraScale[3], far);
    if (px.w > 0.003) { e3 = splatLayerA(4.0, wp * uExtraScale[4], far); e3.rgb *= asphaltWear(wp, nMid, nFine, far); }
    if (pb > 0.003) e4 = splatLayerA(5.0, wp * uExtraScale[5], far);
    // Aceras y plazas: losas con roña a trozos y zonas gastadas más claras
    float grime = 1.0 + (nMid.g - 0.5) * 0.45 - 0.16 * smoothstep(0.52, 0.72, nFine.r);
    e2.rgb *= mix(vec3(0.94, 0.90, 0.82), vec3(1.0), smoothstep(0.8, 1.05, grime)) * grime; e4.rgb *= grime;
    // Mezcla por altura: peso + relieve de la capa; solo cuentan las capas a menos de uBlendDepth de la
    // más alta (transición suave, sin el "fundido" borroso de una mezcla lineal)
    vec4 present = step(vec4(0.003), sw);
    float presentD = step(0.003, wDirt);
    vec4 h = (sw + vec4(c0.a, c1.a, c2.a, c3.a) * uHeightBlend) * present - (1.0 - present) * 10.0;
    float crumb = (grit - 0.47) * 1.1 * (1.0 - far);
    h.xz -= crumb * vec2(0.5, 1.0) * present.xz * step(0.02, 1.0 - max(sw.x, sw.z));
    float hD = (wDirt + c4.a * uHeightBlend + crumb * 0.6) * presentD - (1.0 - presentD) * 10.0;
    vec4 presentX = step(vec4(0.003), px);
    float presentB = step(0.003, pb);
    vec4 hX = (px + vec4(e0.a, e1.a, e2.a, e3.a) * uHeightBlend) * presentX - (1.0 - presentX) * 10.0;
    float hB = (pb + e4.a * uHeightBlend) * presentB - (1.0 - presentB) * 10.0;
    float top = max(max(max(max(h.x, h.y), max(h.z, h.w)), hD), max(max(max(hX.x, hX.y), max(hX.z, hX.w)), hB)) - uBlendDepth;
    vec4 b = max(h - top, 0.0);
    float bD = max(hD - top, 0.0);
    vec4 bX = max(hX - top, 0.0);
    float bB = max(hB - top, 0.0);
    float bSum = max(dot(b, vec4(1.0)) + bD + dot(bX, vec4(1.0)) + bB, 1e-5);
    vec3 col0 = c0.rgb * uLayerColors[0], col1 = c1.rgb * uLayerColors[1];
#ifdef USE_SPLAT_TINT
    vec4 tn = texture(tTint, splatUv);
    col0 *= tn.rgb / uGrassRef;                       // tono de la hierba de la zona (también la pintada: igual que la de alrededor)
    col1 *= mix(vec3(1.0), uDesertRock, tn.a);        // roca rojiza en el desierto
#endif
    col0 *= mix(vec3(1.0), uDarkGrass, darkT);        // hierba clara / oscura
    // Corros de hierba más oscura y fresca, claros secos y amarillentos (con borde de pincel), y las laderas algo más apagadas
    // (cada corro mezcla dos escalas giradas que no casan entre sí: con una sola se veía la repetición desde el aire)
    float brush = (nFine.a - 0.47) * 0.30 + (texture(tNoise, wp * 0.43).b - 0.45) * 0.16, calm = 1.0 - 0.5 * far;
    vec2 r1 = mat2(0.80, -0.60, 0.60, 0.80) * wp, r2 = mat2(0.39, 0.92, -0.92, 0.39) * wp;
    float dk = (texture(tNoise, r1 * 0.0317 + 0.2).g - 0.5) * 0.75 + (texture(tNoise, r2 * 0.0113 + 0.7).g - 0.5) * 0.75;
    float dr = (texture(tNoise, r2 * 0.0229 + 0.6).g - 0.5) * 0.75 + (texture(tNoise, r1 * 0.0083 + 0.4).b - 0.45) * 0.65;
    col0 *= mix(vec3(1.0), ${v3(GRASS_DARK)}, 0.8 * calm * smoothstep(0.03, 0.10, dk + brush));
    col0 *= mix(vec3(1.0), ${v3(GRASS_DRY)}, 0.75 * calm * smoothstep(0.05, 0.13, dr + brush));
    col0 *= 1.0 - 0.22 * smoothstep(0.04, 0.25, slope);
    vec3 col4 = c4.rgb * mix(vec3(1.0), vec3(1.08, 0.95, 0.85), nMid.r);
    ground = (col0 * b.x + col1 * b.y + c2.rgb * uLayerColors[2] * b.z + c3.rgb * uLayerColors[3] * b.w + col4 * bD
        + e0.rgb * bX.x + e1.rgb * bX.y + e2.rgb * bX.z + e3.rgb * bX.w + e4.rgb * bB) / bSum;
    splatHeight = (c0.a * b.x + c1.a * b.y + c2.a * b.z + c3.a * b.w + c4.a * bD + e0.a * bX.x + e1.a * bX.y + e2.a * bX.z + e3.a * bX.w + e4.a * bB) / bSum;
    splatRough = (uRoughness.x * b.x + mix(uRoughness.y, mix(0.26 + 0.25 * c1.a, 0.7, frost), ice) * b.y + uRoughness.z * b.z + uRoughness.w * b.w + bD + 0.9 * dot(bX, vec4(1.0)) + 0.85 * bB) / bSum;
    // Variación sutil de brillo, saturación y tono a gran escala (sin zonas uniformes)
    float lum = dot(ground, vec3(0.2126, 0.7152, 0.0722));
    ground = mix(vec3(lum), ground, 1.0 + (nMacro.b - 0.5) * 0.5 * uVariation);
    ground *= 1.0 + (fractal - 0.5) * 0.35 * uVariation;
    ground *= mix(vec3(1.0), vec3(1.05, 1.0, 0.92), (nMacro.a - 0.5) * uVariation);
#ifdef USE_SPLAT_OVERLAY
}
ground = mix(ground, ov.rgb, ov.a);  // carreteras, explanadas, fondos de agua, suelo de los pueblos
splatHeight *= 1.0 - ov.a;
splatRough = mix(splatRough, 0.9, ov.a);
#endif
diffuseColor.rgb *= ground;
`;
const ROUGH_MAIN = /* glsl */`
#include <roughnessmap_fragment>
roughnessFactor = splatRough;
`;
// Relieve de detalle: la altura de la capa (más un poco del ruido fino) inclina la normal. Se apaga con
// la distancia para que de lejos no haga "ruido" de píxel.
const NORMAL_MAIN = /* glsl */`
#include <normal_fragment_maps>
{
    float bumpH = splatHeight + nFine.a * 0.6;
    float fade = 1.0 - smoothstep(40.0, 220.0, distance(cameraPosition, vTerrainPos));
    // Bloques de hielo: caras planas y cantos marcados (la luz de la cara, no la suavizada entre vértices)
    if (ice > 0.01) {
        vec3 fN = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
        normal = normalize(mix(normal, fN * (dot(fN, normal) < 0.0 ? -1.0 : 1.0), ice * 0.3));
    }
    normal = splatPerturb(-vViewPosition, normal, vec2(dFdx(bumpH), dFdy(bumpH)) * uBump * fade, faceDirection);
}
`;
// AO precalculado del relieve (valles, pies de laderas, grietas): oscurece la luz indirecta y un poco la directa
const AO_MAIN = /* glsl */`
#include <aomap_fragment>
#ifdef USE_SPLAT_AO
{
    float tao = mix(1.0, texture(tTerrainAO, splatUv).r, uAOStrength);
    tao *= mix(1.0, 0.75 + 0.25 * smoothstep(0.2, 0.7, splatHeight), 0.6); // cavidades de la textura
    reflectedLight.indirectDiffuse *= tao;
    reflectedLight.indirectSpecular *= tao;
    reflectedLight.directDiffuse *= mix(1.0, tao, 0.45);
}
#endif
`;

// Opciones:
//  - splat: textura RGBA (R hierba, G roca, B nieve, A arena; se normaliza en el shader)
//  - layers: { grass, rock, snow, sand, dirt } texturas repetibles (createProceduralLayers / loadSplatLayers)
//  - size: Vector2 (ancho X, fondo Z) del plano del terreno, centrado en el origen
//  - tileMeters: metros que cubre una repetición de cada capa [hierba, roca, nieve, arena, tierra]
//  - blendDepth: suavidad de las transiciones (más alto = más suave); heightBlend: cuánto pesa el relieve
//  - colors: multiplicador de color por capa (sRGB), blanco = textura tal cual
//  - overlay: textura RGBA opcional pintada encima (alfa = cobertura; 0,96 = carretera)
//  - tint: textura opcional (RGB tono de la hierba, A cuánto desierto: roca rojiza)
//  - ao: textura opcional de oclusión del relieve (R), alineada con el splat
//  - slopeRock / peakRock: dónde aparece la roca sola (pendiente 1 - normal.y / altura en m)
//  - bump: fuerza del relieve de detalle; variation: fuerza de la variación de color a gran escala
//  - vertexAligned: el texel i del splat corresponde al vértice i (splat del mismo tamaño que el heightmap)
export function createSplatMaterial({ splat, layers, size, tileMeters = [4, 4, 4, 4, 4], blendDepth = 0.5, heightBlend = 0.35,
    colors = ['#ffffff', '#ffffff', '#ffffff', '#ffffff'], overlay = null, tint = null, ao = null, vertexAligned = false, paint = null,
    slopeRock = [0.32, 0.55], peakRock = [26, 36], bump = 0.45, variation = 1, aoStrength = 0.85,
    roughness = [0.95, 0.82, 0.55, 0.9], farRange = [60, 350] } = {}) {
    const base = THREE.ShaderLib.standard;
    // Se clonan solo los uniforms de MeshStandardMaterial (clonar los propios duplicaría las texturas en la GPU)
    const uniforms = {
        ...THREE.UniformsUtils.clone(base.uniforms),
        uTerrainSize: { value: size.clone() },
        tSplat: { value: splat },
        tGrass: { value: layers.grass }, tRock: { value: layers.rock }, tSnow: { value: layers.snow }, tSand: { value: layers.sand },
        tExtra: { value: layers.extra || buildArray(layers) },
        uExtraScale: { value: [1 / (tileMeters[4] || 4), ...(EXTRA_TILE).map(m => 1 / m)] },
        tNoise: { value: createNoiseTexture() },
        uTileScale: { value: new THREE.Vector4(...tileMeters.slice(0, 4).map(m => 1 / m)) },
        uDirtScale: { value: 1 / (tileMeters[4] || 4) },
        uBlendDepth: { value: blendDepth },
        uHeightBlend: { value: heightBlend },
        uSplatRes: { value: new THREE.Vector2(splat.image.width, splat.image.height) },
        uFarRange: { value: new THREE.Vector2(...farRange) },
        uLayerColors: { value: colors.map(c => new THREE.Color(c)) }, // Color convierte sRGB -> lineal
        uDarkGrass: { value: new THREE.Vector3(0.72, 0.86, 0.66) },
        uDirtColor: { value: new THREE.Color('#8a6a4a') },
        uSlopeRock: { value: new THREE.Vector2(...slopeRock) },
        uPeakRock: { value: new THREE.Vector2(...peakRock) },
        uBump: { value: bump },
        uVariation: { value: variation },
        uRoughness: { value: new THREE.Vector4(...roughness) },
        tTint: { value: tint },
        uGrassRef: { value: GRASS_REF.clone() },
        uDesertRock: { value: new THREE.Vector3(1, 0.556, 0.342) },
        tOverlay: { value: overlay },
        tTerrainAO: { value: ao },
        uAOStrength: { value: aoStrength },
    };
    uniforms.diffuse.value.set(0xffffff);
    uniforms.roughness.value = 1;
    uniforms.metalness.value = 0;

    const defines = {};
    if (tint) defines.USE_SPLAT_TINT = '';
    if (overlay) defines.USE_SPLAT_OVERLAY = '';
    if (paint) {
        uniforms.tPaint = { value: paint.weights };
        uniforms.tPaintDirt = { value: paint.dirt };
        uniforms.tPaint2 = { value: paint.extra };
        defines.USE_SPLAT_PAINT = '';
    }
    if (ao) defines.USE_SPLAT_AO = '';
    if (vertexAligned) defines.USE_SPLAT_VERTEX_ALIGNED = '';

    const mat = new THREE.ShaderMaterial({
        name: 'SplatTerrainMaterial',
        uniforms,
        defines,
        vertexShader: VERT_PARS + base.vertexShader.replace('#include <begin_vertex>', VERT_MAIN),
        fragmentShader: FRAG_PARS + base.fragmentShader
            .replace('#include <map_fragment>', FRAG_MAIN)
            .replace('#include <roughnessmap_fragment>', ROUGH_MAIN)
            .replace('#include <normal_fragment_maps>', NORMAL_MAIN)
            .replace('#include <aomap_fragment>', AO_MAIN),
        lights: true,
        fog: true,
    });
    // La luz de entorno (scene.environment) Three.js solo se la pone sola a MeshStandardMaterial: aquí se
    // copia a mano antes de dibujar (al cambiar, se recompila una vez).
    mat.onBeforeRender = (renderer, scene) => {
        const env = scene.environment || null;
        if (mat.envMap !== env) {
            mat.envMap = env;
            uniforms.envMap.value = env;
            mat.needsUpdate = true;
        }
    };
    return mat;
}
