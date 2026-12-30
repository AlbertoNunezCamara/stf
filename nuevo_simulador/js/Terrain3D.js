// Generación procedural del mundo 3D (terreno, biomas, ríos, carreteras, vegetación y pueblos).
// Fuentes de datos (las mismas que usa la simulación + la imagen del mapa como "plano"):
//  - mapGrid (casillas de agua de la simulación)
//  - img/mapa.png: NO se pinta tal cual; se lee para clasificar cada zona en un bioma
//    (agua, nieve, desierto, hierba, hierba seca, bosque), detectar ríos y carreteras,
//    y con eso se generan el heightmap, el splat map de materiales y la capa de calles.
import * as THREE from 'three';
import { mapGrid, CITY_AREAS, SPOT_COORDS } from './constants_utils.js';
import { layoutTowns, buildTownMeshes, getGroundPlan, applyElementEdits, addTownTrees } from './Towns3D.js';
import { VegetationSystem, loadDetailModels, fetchVegetationJSON, itemsFromJSON, itemsToJSON, stringifyVegetation, VEGETATION_URL } from './Vegetation3D.js';
import { installRenderHooks } from './FpsMeter.js';
import { kerbFigures, kerbField } from './Sidewalks.js';
import { buildSidewalks } from './Sidewalks3D.js';
import { decodeHeightmap } from './HeightmapImport.js';
import { createSplatMaterial, loadSplatLayers } from './SplatMaterial.js';
import { loadWorldEdits, decodeRelief, decodePaint, isEditor } from './WorldEdits.js';
import { applyItemEdits } from './itemEdits.js';
import { applyAreaEdits } from './townAreas.js';

// Heightmap propio (opcional). Si existe el archivo, sustituye al relieve procedural; si no, se usa el
// procedural. Manda el relieve Y la costa: por debajo de seaLevel es mar, por encima tierra.
// Formatos: PNG de 8/16 bits o RAW .r16 (uint16 little-endian, cuadrado).
//  - rotation: grados antihorarios que hay que girar la imagen para que el norte quede arriba (0/90/180/270)
//  - rect: dónde cae el mapa (0-100) dentro de la imagen ya girada, en fracciones de la imagen
//    (ajustado por mínimos cuadrados con la costa de img/mapa.png)
//  - seaLevel: valor (0-1) de la orilla (por debajo, agua)
//  - shoreLevel/shoreHeight: entre seaLevel y shoreLevel la imagen solo tiene la rampa difuminada de la
//    costa; se comprime a una playa de 0,5 a shoreHeight metros (si no, toda la isla queda en acantilado)
//  - heightScale: metros entre shoreLevel y el blanco
export const CUSTOM_HEIGHTMAP = {
    urls: ['img/heightmap.png', 'img/heightmap.r16'],
    rotation: 90,
    rect: { x: 0.0177, y: -0.015, w: 0.813, h: 0.8133 },
    seaLevel: 0.38,
    shoreLevel: 0.56,
    shoreHeight: 2.5,
    heightScale: 40,
};

// Valor (0-1) del heightmap propio en coordenadas de mapa, con el giro/recorte de CUSTOM_HEIGHTMAP
function sampleCustom(hm, mx, my) {
    const { rotation, rect } = CUSTOM_HEIGHTMAP;
    const u = rect.x + mx / 100 * rect.w, v = rect.y + my / 100 * rect.h;
    // (u, v) en la imagen girada -> (x, y) en la imagen original
    const [x, y] = rotation === 90 ? [1 - v, u] : rotation === 180 ? [1 - u, 1 - v] : rotation === 270 ? [v, 1 - u] : [u, v];
    const W = hm.width, H = hm.height, d = hm.data;
    const px = Math.max(0, Math.min(W - 1.001, x * (W - 1))), py = Math.max(0, Math.min(H - 1.001, y * (H - 1)));
    const x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0;
    return (d[y0 * W + x0] * (1 - fx) + d[y0 * W + x0 + 1] * fx) * (1 - fy) + (d[(y0 + 1) * W + x0] * (1 - fx) + d[(y0 + 1) * W + x0 + 1] * fx) * fy;
}

async function loadCustomHeightmap() {
    for (const url of CUSTOM_HEIGHTMAP.urls) {
        try {
            const r = await fetch(url, { cache: 'no-cache' });
            if (!r.ok) continue;
            const hm = await decodeHeightmap(await r.arrayBuffer());
            console.info(`[Terreno] Heightmap propio: ${url} (${hm.width}×${hm.height}, ${hm.depth} bits)`);
            return hm;
        } catch (e) {
            console.warn(`[Terreno] No se pudo leer ${url}, se usa el relieve procedural:`, e);
        }
    }
    return null;
}

// Escala: 1 unidad del mapa (0-100) = S metros. El relieve es un heightmap de NV×NV muestras.
export const S = 8;
export const HALF = 50 * S;
const RES = 512;              // segmentos del terreno por lado (heightmap de NV×NV muestras)
const NV = RES + 1;           // vértices por lado
const K = RES / 100;          // vértices por unidad de mapa
const BRES = 256;             // resolución de la clasificación de biomas
const MRES = 1024;            // resolución de las máscaras (ríos, carreteras) = la de la imagen
const TEX_RES = 4096;         // resolución de la textura generada del terreno (~5 px/m: calles nítidas)
const WATER_DEPTH = -3.2;
const RIVER_DEPTH = -2.2;
const SEA_FLOOR = '#1d5a80';

// Los pueblos 3D ocupan algo más que la zona de la simulación (se parecen más a la imagen)
export const POI_VISUAL_SCALE = 1.35;
// Socavón Soterrado (u. de mapa desde su centro): fondo llano hasta floor, pared hasta el borde
// (rise metros por encima del fondo) y fuera, hasta out, vuelta al terreno de alrededor
export const CRATER = { floor: 1.7, rim: 3.4, out: 6.2, rise: 8, shelf: [3.0, 7.2, 3.6] };   // shelf: explanada llana del almacén al norte (distancia al norte desde, hasta, medio ancho en x; u. de mapa)

export const toWorldX = (mx) => mx * S - HALF;
export const toWorldZ = (my) => my * S - HALF;

let heights = null;   // Float32Array NV*NV (altura en mundo)
let biomes = null;    // Uint8Array BRES*BRES
let roadMask = null;  // Uint8Array MRES*MRES: 0 nada, 1 carretera, 2 explanada/asfalto urbano
let riverField = null; // Float32Array MRES*MRES (0..1, suavizado)
let mapPixels = null;  // RGBA de la imagen a MRES (para el relieve por sombreado)
let poiMask = null;    // Uint8Array MRES*MRES: 1 dentro de un pueblo (zona visual)

export const BIOME = { WATER: 0, SNOW: 1, SAND: 2, GRASS: 3, DRY: 4, FOREST: 5, PAVED: 6 };

// ---------- Agua de los ríos y lagos de tierra adentro ----------
// El mar es un plano a SEA_LEVEL; los ríos y lagos tienen su propia superficie, a DROP metros por
// debajo de la orilla (media de las alturas de alrededor), que baja con pendiente hasta el mar.
// waterSurf[k]: altura del agua en el vértice k (NaN si no hay agua de interior).
export const BASE_SEA = -0.4;
export let SEA_LEVEL = BASE_SEA;   // el editor puede cambiarlo (applySeaLevel)
const WATER_DROP = 0.45;
let waterSurf = null;
function buildWaterSurface(h) {
    const N = NV, NN = N * N, WL = BASE_SEA;
    const river = (k) => riverField[maskIdx((k % N) / K, Math.floor(k / N) / K)];
    const wet = new Uint8Array(NN), sea = new Uint8Array(NN), inland = new Uint8Array(NN);
    for (let k = 0; k < NN; k++) wet[k] = h[k] < WL + 0.1 || river(k) > 0.12 ? 1 : 0;
    // Mar: el agua unida al borde del mapa sin pasar por cauces de río
    const stack = [];
    for (let i = 0; i < N; i++) for (const k of [i, (N - 1) * N + i, i * N, i * N + N - 1]) {
        if (wet[k] && river(k) <= 0.05 && !sea[k]) { sea[k] = 1; stack.push(k); }
    }
    while (stack.length) {
        const k = stack.pop(), i = k % N, j = (k - i) / N;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const a = i + di, b = j + dj;
            if (a < 0 || b < 0 || a >= N || b >= N) continue;
            const n = b * N + a;
            if (!sea[n] && wet[n] && river(n) <= 0.05) { sea[n] = 1; stack.push(n); }
        }
    }
    let count = 0;
    for (let k = 0; k < NN; k++) if (wet[k] && !sea[k]) { inland[k] = 1; count++; }
    // Hoyos sueltos del relieve (agua de interior sin río ni lago dibujado en el mapa): se rellenan
    // hasta la orilla más baja que los rodea y dejan de ser agua
    const nb4 = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const seen = new Uint8Array(NN);
    for (let k0 = 0; k0 < NN; k0++) {
        if (!inland[k0] || seen[k0]) continue;
        const comp = [k0];
        seen[k0] = 1;
        let real = false, rim = Infinity;
        for (let c = 0; c < comp.length; c++) {
            const k = comp[c], i = k % N, j = (k - i) / N;
            if (river(k) > 0.12 || biomeAt(i / K, j / K) === BIOME.WATER) real = true;
            for (const [di, dj] of nb4) {
                const a = i + di, b = j + dj;
                if (a < 0 || b < 0 || a >= N || b >= N) continue;
                const q = b * N + a;
                if (inland[q]) { if (!seen[q]) { seen[q] = 1; comp.push(q); } } else if (!sea[q]) rim = Math.min(rim, h[q]);
            }
        }
        if (real) continue;
        const fill = Math.max(WL + 0.3, Number.isFinite(rim) ? rim + 0.05 : WL + 0.3);
        for (const k of comp) { h[k] = Math.max(h[k], fill); inland[k] = 0; count--; }
    }
    const out = new Float32Array(NN).fill(NaN);
    out.inland = inland;
    if (!count) return out;
    // Orilla: alturas de lo seco que toca el agua (el mar cuenta como orilla a su nivel)
    const bv = new Float32Array(NN), bm = new Float32Array(NN);
    for (let k = 0; k < NN; k++) {
        if (inland[k]) continue;
        const i = k % N, j = (k - i) / N;
        let touch = false;
        for (const [di, dj] of nb4) { const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && a < N && b < N && inland[b * N + a]) { touch = true; break; } }
        if (!touch) continue;
        bv[k] = sea[k] ? WL + WATER_DROP : h[k]; bm[k] = 1;
    }
    // Media de la orilla más cercana (convolución normalizada con radios crecientes)
    const F = new Float32Array(NN).fill(NaN);
    let left = count;
    for (const r of [2, 4, 8, 16, 32, 64]) {
        const num = boxBlur(bv, N, r), den = boxBlur(bm, N, r);
        for (let k = 0; k < NN; k++) if (inland[k] && isNaN(F[k]) && den[k] > 1e-6) { F[k] = num[k] / den[k]; left--; }
        if (!left) break;
    }
    // Suavizado (sin escalones entre radios): Gauss-Seidel con la orilla fija
    for (let it = 0; it < 60; it++) for (let k = 0; k < NN; k++) {
        if (!inland[k]) continue;
        const i = k % N, j = (k - i) / N;
        let s = 0, n = 0;
        for (const [di, dj] of nb4) {
            const a = i + di, b = j + dj;
            if (a < 0 || b < 0 || a >= N || b >= N) continue;
            const q = b * N + a;
            if (inland[q]) { if (!isNaN(F[q])) { s += F[q]; n++; } } else if (bm[q]) { s += bv[q]; n++; }
        }
        if (n) F[k] = s / n;
    }
    for (let k = 0; k < NN; k++) if (inland[k]) out[k] = Math.max(WL, (isNaN(F[k]) ? WL + WATER_DROP : F[k]) - WATER_DROP);
    // Fondo poco hondo: como mucho BED_RIVER m bajo el agua (BED_LAKE en los lagos del mapa), menos en
    // la orilla. Antes los cauces se excavaban hasta -2,2 m aunque la orilla estuviera a 20 m (gargantas)
    const BED_RIVER = 1.5, BED_LAKE = 2.2;
    const inF = new Float32Array(NN);
    for (let k = 0; k < NN; k++) inF[k] = inland[k];
    const frac = boxBlur(inF, N, 2);
    for (let k = 0; k < NN; k++) {
        if (!inland[k]) continue;
        const i = k % N, j = (k - i) / N;
        const maxD = biomeAt(i / K, j / K) === BIOME.WATER ? BED_LAKE : BED_RIVER;
        const t = Math.max(0, Math.min(1, (frac[k] - 0.45) / 0.5));
        h[k] = Math.max(h[k], out[k] - (0.35 + (maxD - 0.35) * t));
    }
    // Un anillo más (8 vecinos) para que la malla del agua se meta bajo la orilla; en el mar, a su nivel
    const ring = new Float32Array(NN).fill(NaN);
    for (let k = 0; k < NN; k++) {
        if (inland[k]) continue;
        const i = k % N, j = (k - i) / N;
        let s = 0, n = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
            const a = i + di, b = j + dj;
            if (a < 0 || b < 0 || a >= N || b >= N || !inland[b * N + a]) continue;
            s += out[b * N + a]; n++;
        }
        if (n) ring[k] = sea[k] ? WL : s / n;
    }
    for (let k = 0; k < NN; k++) if (!isNaN(ring[k])) out[k] = ring[k];
    out.inland = inland;
    return out;
}
// Cambia el nivel del mar. Los ríos y lagos que quedan por debajo pasan a ser mar; el resto de lo que
// quede bajo el nivel se llena de agua y lo que quede por encima, seco.
let baseWater = null;   // { surf, inland } de ríos y lagos con el mar en su nivel original
export function applySeaLevel(level) {
    SEA_LEVEL = level;
    if (waterSurf) refreshWater();
}

// ---------- Ríos y lagos del editor ----------
// Se guardan como nodos (mundo.json: water). Ríos: [x, y, anchura m, altura del agua m] por nodo, unidos
// con una curva suave; el terreno se adapta solo (cauce y orillas). Lagos: un polígono de nodos [x, y] y
// una sola altura de agua; el terreno no se toca (lo que quede por encima del agua son islas).
// `sculpted` es el relieve con los cambios del pincel; `heights` = sculpted + los cauces de los ríos.
let sculpted = null;
let bodies = { rivers: [], lakes: [] }, bodyCache = { rivers: [], lakes: [] };
let bodyMask = null;   // 1 donde hay agua de un río o lago del editor
export const RIVER_SUB = 8;   // tramos de curva entre dos nodos
const riverBank = (w) => Math.max(6, w * 0.6);   // metros de orilla que se adaptan
export const getSculpted = () => sculpted;
export const getWaterBodies = () => bodies;
export function sculptedAt(mx, my) {
    if (!sculpted) return groundAt(mx, my);
    const x = Math.max(0, Math.min(99.999, mx)) * K, y = Math.max(0, Math.min(99.999, my)) * K;
    const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
    return (sculpted[j * NV + i] * (1 - fx) + sculpted[j * NV + i + 1] * fx) * (1 - fy) + (sculpted[(j + 1) * NV + i] * (1 - fx) + sculpted[(j + 1) * NV + i + 1] * fx) * fy;
}
// Curva del río (Catmull-Rom por los nodos): puntos [x, y, w, h]
export function riverPath(nodes) {
    const out = [], n = nodes.length, P = (i) => nodes[Math.max(0, Math.min(n - 1, i))];
    for (let i = 0; i < n - 1; i++) {
        const p0 = P(i - 1), p1 = P(i), p2 = P(i + 1), p3 = P(i + 2);
        for (let s = 0; s < RIVER_SUB; s++) {
            const t = s / RIVER_SUB, t2 = t * t, t3 = t2 * t;
            const cr = (a, b, c, d) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3);
            out.push([cr(p0[0], p1[0], p2[0], p3[0]), cr(p0[1], p1[1], p2[1], p3[1]), p1[2] + (p2[2] - p1[2]) * t, p1[3] + (p2[3] - p1[3]) * t]);
        }
    }
    if (n) out.push(nodes[n - 1].slice(0, 4));
    return out;
}
function boxOf(pts, padM) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p[0]); y0 = Math.min(y0, p[1]); x1 = Math.max(x1, p[0]); y1 = Math.max(y1, p[1]); }
    const pad = padM / S;
    return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
}
function prepBodies() {
    bodyCache = {
        rivers: bodies.rivers.filter(r => r.nodes.length >= 2).map(r => {
            const pts = riverPath(r.nodes), wMax = Math.max(...pts.map(p => p[2]));
            return { pts, box: boxOf(pts, wMax / 2 + riverBank(wMax) + 6) };
        }),
        lakes: bodies.lakes.filter(l => l.nodes.length >= 3 && Number.isFinite(l.level)).map(l => ({ nodes: l.nodes, level: l.level, depth: l.depth > 0 ? l.depth : 0, islands: (l.islands || []).filter(p => p.length >= 3), box: boxOf(l.nodes, 6) })),
    };
}
// Punto del río más cercano: distancia (m), anchura y altura del agua ahí
function riverNear(pts, mx, my) {
    let best = null, bd = Infinity;
    for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i], b = pts[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
        const t = l2 ? Math.max(0, Math.min(1, ((mx - a[0]) * dx + (my - a[1]) * dy) / l2)) : 0;
        const d = Math.hypot(mx - a[0] - dx * t, my - a[1] - dy * t) * S, w = a[2] + (b[2] - a[2]) * t;
        if (d - w / 2 < bd) { bd = d - w / 2; best = { d, w, h: a[3] + (b[3] - a[3]) * t }; }
    }
    return best;
}
function inPolygon(nodes, x, y) {
    let inside = false;
    for (let i = 0, j = nodes.length - 1; i < nodes.length; j = i++) {
        const [xi, yi] = nodes[i], [xj, yj] = nodes[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}
// Dentro del lago (y fuera de sus islas)
const inLakeWater = (l, x, y) => inPolygon(l.nodes, x, y) && !l.islands.some(p => inPolygon(p, x, y));
function polyDist(nodes, x, y) {   // distancia (m) al borde
    let bd = Infinity;
    for (let i = 0, j = nodes.length - 1; i < nodes.length; j = i++) {
        const a = nodes[j], b = nodes[i], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
        const t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)) : 0;
        bd = Math.min(bd, Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t));
    }
    return bd * S;
}
const vbox = (b) => [Math.max(0, Math.floor(b[0] * K)), Math.max(0, Math.floor(b[1] * K)), Math.min(RES, Math.ceil(b[2] * K)), Math.min(RES, Math.ceil(b[3] * K))];
// Vértices que toca un río o lago (para repintar solo esa zona), o null
export function waterBodyBox(kind, body) {
    if (kind === 'river') {
        if (body.nodes.length < 2) return null;
        const pts = riverPath(body.nodes), wMax = Math.max(...pts.map(p => p[2]));
        return vbox(boxOf(pts, wMax / 2 + riverBank(wMax) + 6));
    }
    return body.nodes.length >= 3 ? vbox(boxOf(body.nodes, 6)) : null;
}
// Relieve final en una zona de vértices: lo esculpido más los cauces y orillas de los ríos
// Donde se tocan dos ríos, o un río y un lago, no se levanta orilla: el cauce de uno no se rellena con la
// orilla del otro y dentro de un lago el río solo puede ahondar.
export function recomputeHeights(i0, j0, i1, j1) {
    const banks = [];
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const k = j * NV + i, mx = i / K, my = j / K;
        let h = sculpted[k], chan = Infinity;
        banks.length = 0;
        for (const r of bodyCache.rivers) {
            if (mx < r.box[0] || mx > r.box[2] || my < r.box[1] || my > r.box[3]) continue;
            const { d, w, h: s } = riverNear(r.pts, mx, my), hw = w / 2, bank = riverBank(w);
            if (d < hw) chan = Math.min(chan, s - 0.3 - 1.2 * (1 - (d / hw) ** 2));     // cauce (1,5 m en el centro)
            else if (d < hw + 2) chan = Math.min(chan, s - 0.3 + 0.8 * (d - hw) / 2);   // borde
            else if (d < hw + 2 + bank) banks.push(s + 0.5, 1 - smoothstep(hw + 2, hw + 2 + bank, d));   // orilla
        }
        // Lagos con fondo (depth): se excava el vaso, más hondo cuanto más lejos de la orilla y de las islas
        for (const l of bodyCache.lakes) {
            if (mx < l.box[0] || mx > l.box[2] || my < l.box[1] || my > l.box[3]) continue;
            // Islas: el suelo sube por encima del agua (una loma suave desde la orilla)
            const isl = l.islands.find(p => inPolygon(p, mx, my));
            if (isl) { h = Math.max(h, l.level + 0.6 + 2.2 * smoothstep(0, 14, polyDist(isl, mx, my))); continue; }
            if (!l.depth || !inPolygon(l.nodes, mx, my)) continue;
            let d = polyDist(l.nodes, mx, my);
            for (const p of l.islands) d = Math.min(d, polyDist(p, mx, my));
            h = Math.min(h, l.level - 0.35 - l.depth * smoothstep(0, 14, d));
        }
        if (chan === Infinity && !banks.length) { heights[k] = h; continue; }
        let inLake = false;
        for (const l of bodyCache.lakes) {
            if (mx >= l.box[0] && mx <= l.box[2] && my >= l.box[1] && my <= l.box[3] && inLakeWater(l, mx, my)) { inLake = true; break; }
        }
        // En el mar (el suelo ya está bajo el agua) el río no levanta terreno: solo puede ahondar
        const atSea = h <= SEA_LEVEL + 0.15;
        if (chan < Infinity) h = inLake || atSea ? Math.min(h, chan) : chan;
        else if (!inLake && !atSea) for (let n = 0; n < banks.length; n += 2) h += (banks[n] - h) * banks[n + 1];
        heights[k] = h;
    }
}
export function setWaterBodies(b) {
    bodies = { original: !!b?.original, rivers: (b?.rivers || []).map(r => ({ nodes: r.nodes.map(n => n.slice(0, 4)) })), lakes: (b?.lakes || []).map(l => ({ nodes: l.nodes.map(n => n.slice(0, 2)), level: l.level, depth: +l.depth || 0, islands: (l.islands || []).map(p => p.map(n => n.slice(0, 2))) })) };
    prepBodies();
}
// Superficie del agua: ríos y lagos del mapa, recortados por el nivel del mar, y los del editor
export function refreshWater() {
    waterSurf.set(baseWater.surf);
    waterSurf.inland.set(baseWater.inland);
    if (SEA_LEVEL > BASE_SEA) for (let k = 0; k < waterSurf.length; k++) if (waterSurf[k] <= SEA_LEVEL) { waterSurf[k] = NaN; waterSurf.inland[k] = 0; }
    bodyMask = new Uint8Array(NV * NV);
    const cell = 100 * S / RES;
    const put = (k, v, wet) => {
        if (v <= SEA_LEVEL) return;
        if (wet) { waterSurf[k] = v; waterSurf.inland[k] = 1; bodyMask[k] = 1; }
        else if (!waterSurf.inland[k]) waterSurf[k] = v;   // anillo: que la malla del agua se meta bajo la orilla
    };
    for (const r of bodyCache.rivers) {
        const [i0, j0, i1, j1] = vbox(r.box);
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
            const { d, w, h } = riverNear(r.pts, i / K, j / K);
            if (d < w / 2 + cell * 0.5) put(j * NV + i, h, true);
            else if (d < w / 2 + 2 + cell) put(j * NV + i, h, false);
        }
    }
    for (const l of bodyCache.lakes) {
        const [i0, j0, i1, j1] = vbox(l.box);
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
            if (inLakeWater(l, i / K, j / K)) put(j * NV + i, l.level, true);
            else if (polyDist(l.nodes, i / K, j / K) < cell * 1.5) put(j * NV + i, l.level, false);
        }
    }
    refreshAutoPaint();   // (fondos de grava y tierra donde está ahora el agua)
}
// ---------- Ríos y lagos del mapa como ríos y lagos del editor ----------
// Para poder editarlos, los ríos y lagos del mapa base (cauces y lagos de la imagen del mapa) se pasan a
// nodos: los lagos, por su contorno; los ríos, por el camino más centrado de punta a punta (y sus afluentes
// aparte). Sus cauces se rellenan en el relieve base y el agua la pone después la versión con nodos.
// Solo lo usan el editor y los mundos publicados desde él (mundo.json con water.original).
function maskComponents(mask) {
    const N = NV, label = new Int32Array(N * N).fill(-1), comps = [];
    for (let k0 = 0; k0 < N * N; k0++) {
        if (!mask[k0] || label[k0] >= 0) continue;
        const comp = [k0];
        label[k0] = comps.length;
        for (let c = 0; c < comp.length; c++) {
            const k = comp[c], i = k % N, j = (k - i) / N;
            for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const a = i + di, b = j + dj;
                if (a < 0 || b < 0 || a >= N || b >= N) continue;
                const q = b * N + a;
                if (mask[q] && label[q] < 0) { label[q] = comps.length; comp.push(q); }
            }
        }
        comps.push(comp);
    }
    return comps;
}
// Douglas-Peucker sobre puntos [i, j]
function simplify(pts, eps) {
    if (pts.length < 3) return pts.slice();
    const keep = new Uint8Array(pts.length);
    keep[0] = keep[pts.length - 1] = 1;
    const stack = [[0, pts.length - 1]];
    while (stack.length) {
        const [a, b] = stack.pop();
        const [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1;
        let best = -1, bd = eps;
        for (let i = a + 1; i < b; i++) {
            const d = Math.abs((pts[i][0] - ax) * dy - (pts[i][1] - ay) * dx) / L;
            if (d > bd) { bd = d; best = i; }
        }
        if (best > 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
    }
    return pts.filter((_, i) => keep[i]);
}
// Contorno exterior (8 vecinos) de una zona; empieza en su primer vértice en orden de filas
function traceOutline(inside, start) {
    const D = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
    const out = [];
    let cur = start, dir = 0;
    for (let n = 0; n < 200000; n++) {
        const i = cur % NV, j = (cur - i) / NV;
        out.push([i, j]);
        let moved = false;
        for (let t = 0; t < 8; t++) {
            const d = (dir + 6 + t) % 8, a = i + D[d][0], b = j + D[d][1];
            if (a < 0 || b < 0 || a >= NV || b >= NV || !inside(b * NV + a)) continue;
            cur = b * NV + a; dir = d; moved = true;
            break;
        }
        if (!moved || (cur === start && out.length > 2)) break;
    }
    return out;
}
// Montículo binario mínimo para Dijkstra
function heapPush(h, k, d) { h.push([d, k]); let i = h.length - 1; while (i) { const p = (i - 1) >> 1; if (h[p][0] <= h[i][0]) break; [h[p], h[i]] = [h[i], h[p]]; i = p; } }
function heapPop(h) {
    const top = h[0], last = h.pop();
    if (h.length) {
        h[0] = last;
        let i = 0;
        for (;;) {
            const l = 2 * i + 1, r = l + 1;
            let m = i;
            if (l < h.length && h[l][0] < h[m][0]) m = l;
            if (r < h.length && h[r][0] < h[m][0]) m = r;
            if (m === i) break;
            [h[m], h[i]] = [h[i], h[m]]; i = m;
        }
    }
    return top;
}
// Camino más centrado (paso caro cerca de la orilla) dentro de `inside` desde src: distancias y padres
function centeredPaths(inside, dt, src) {
    const dist = new Float64Array(NV * NV).fill(Infinity), par = new Int32Array(NV * NV).fill(-1), h = [];
    dist[src] = 0;
    heapPush(h, src, 0);
    let far = src;
    while (h.length) {
        const [d, k] = heapPop(h);
        if (d > dist[k]) continue;
        far = k;
        const i = k % NV, j = (k - i) / NV;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
            if (!di && !dj) continue;
            const a = i + di, b = j + dj;
            if (a < 0 || b < 0 || a >= NV || b >= NV) continue;
            const q = b * NV + a;
            if (!inside(q)) continue;
            const nd = d + Math.hypot(di, dj) / (dt[q] * dt[q]);
            if (nd < dist[q]) { dist[q] = nd; par[q] = k; heapPush(h, q, nd); }
        }
    }
    return { far, par };
}
export function traceOriginalWater() {
    const N = NV, inl = baseWater.inland, surf = baseWater.surf, cell = 100 * S / RES;
    const isLake = new Uint8Array(N * N), isRiver = new Uint8Array(N * N);
    for (let k = 0; k < N * N; k++) {
        if (!inl[k]) continue;
        if (biomeAt((k % N) / K, Math.floor(k / N) / K) === BIOME.WATER) isLake[k] = 1; else isRiver[k] = 1;
    }
    const lakes = [], rivers = [];
    // Lagos: contorno (un vértice más ancho, para que el agua se meta bajo la orilla) y su altura media
    for (const comp of maskComponents(isLake)) {
        if (comp.length < 12) { for (const k of comp) isRiver[k] = 1; continue; }
        const zone = new Uint8Array(N * N);
        for (const k of comp) {
            const i = k % N, j = (k - i) / N;
            for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && a < N && b < N) zone[b * N + a] = 1; }
        }
        let start = N * N;
        for (const k of comp) start = Math.min(start, k);
        start = Math.max(0, start - N - 1);
        while (!zone[start]) start++;
        const ring = simplify(traceOutline((q) => zone[q], start), 0.9);
        if (ring.length > 3 && ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]) ring.pop();
        const levels = comp.map(k => surf[k]).filter(v => v === v).sort((a, b) => a - b);
        if (ring.length >= 3 && levels.length) lakes.push({ nodes: ring.map(([i, j]) => [+(i / K).toFixed(3), +(j / K).toFixed(3)]), level: +levels[levels.length >> 1].toFixed(2) });
    }
    // Ríos: camino más centrado entre sus dos puntas; lo que quede sin cubrir (afluentes), aparte
    const dt = new Float32Array(N * N);   // distancia a la orilla, en vértices
    {
        const q = [];
        for (let k = 0; k < N * N; k++) {
            if (!isRiver[k]) continue;
            const i = k % N, j = (k - i) / N;
            let edge = false;
            for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const a = i + di, b = j + dj; if (a < 0 || b < 0 || a >= N || b >= N || !isRiver[b * N + a]) edge = true; }
            if (edge) { dt[k] = 1; q.push(k); }
        }
        for (let c = 0; c < q.length; c++) {
            const k = q[c], i = k % N, j = (k - i) / N;
            for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]) {
                const a = i + di, b = j + dj, n = b * N + a;
                if (a >= 0 && b >= 0 && a < N && b < N && isRiver[n] && !dt[n]) { dt[n] = dt[k] + 1; q.push(n); }
            }
        }
    }
    const covered = new Uint8Array(N * N);
    const node = (k) => {
        const i = k % N, j = (k - i) / N;
        const w = Math.max(4, (2 * dt[k] - 1) * cell), h = surf[k] === surf[k] ? surf[k] : SEA_LEVEL + 0.3;
        return [+(i / K).toFixed(3), +(j / K).toFixed(3), +w.toFixed(1), +h.toFixed(2)];
    };
    const pathOf = (par, a, b) => { const out = []; for (let k = b; k >= 0; k = k === a ? -1 : par[k]) out.push(k); return out.reverse(); };
    let queue = maskComponents(isRiver).filter(c => c.length >= 20);
    for (let guard = 0; queue.length && guard < 400; guard++) {
        const comp = queue.shift(), set = new Uint8Array(N * N);
        for (const k of comp) set[k] = 1;
        const inside = (q) => set[q] === 1;
        const A = centeredPaths(inside, dt, comp[0]).far, { far: B, par } = centeredPaths(inside, dt, A);
        const path = pathOf(par, A, B);
        if (path.length < 4) continue;
        // Afluente: se une al río que ya hay por la punta que lo toca
        const touching = (k) => { const i = k % N, j = (k - i) / N; for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) { const a = i + di, b = j + dj; if (a >= 0 && b >= 0 && a < N && b < N && covered[b * N + a] === 2) return b * N + a; } return -1; };
        const pts = simplify(path.map(k => [k % N, Math.floor(k / N), k]), 1.2);
        const nodes = pts.map(p => node(p[2]));
        const tA = touching(path[0]), tB = touching(path[path.length - 1]);
        if (tA >= 0) nodes.unshift(node(tA));
        if (tB >= 0) nodes.push(node(tB));
        rivers.push({ nodes });
        // Cubre el cauce de este río; lo que quede suelto se traza aparte
        for (const k of path) {
            const i = k % N, j = (k - i) / N, r = Math.ceil(dt[k]) + 2;
            for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
                const a = i + di, b = j + dj;
                if (a >= 0 && b >= 0 && a < N && b < N && di * di + dj * dj <= r * r && set[b * N + a]) covered[b * N + a] = 2;
            }
        }
        const rest = new Uint8Array(N * N);
        for (const k of comp) if (covered[k] !== 2) rest[k] = 1;
        queue.push(...maskComponents(rest).filter(c => c.length >= 20 && c.some(k => dt[k] >= 2)));
    }
    return { rivers, lakes };
}
// Rellena los cauces de los ríos del mapa (a la altura de su orilla) y quita su agua: la pondrán los nodos.
// Lo mismo con el agua de los lagos (su fondo se queda: el lago con nodos tiene la misma altura).
function dropOriginalWater(hs) {
    const surf = baseWater.surf, inl = baseWater.inland;
    for (let k = 0; k < hs.length; k++) {
        if (!inl[k]) continue;
        const i = k % NV, j = (k - i) / NV;
        if (biomeAt(i / K, j / K) !== BIOME.WATER && surf[k] === surf[k]) hs[k] = Math.max(hs[k], surf[k] + WATER_DROP);
    }
    baseWater.surf.fill(NaN);
    baseWater.inland.fill(0);
}

// Agua de un río o lago del editor en (mx, my): su altura, o NaN
export function bodyWaterAt(mx, my) {
    if (!bodyMask) return NaN;
    const i = Math.max(0, Math.min(RES, Math.round(mx * K))), j = Math.max(0, Math.min(RES, Math.round(my * K))), k = j * NV + i;
    return bodyMask[k] ? waterSurf[k] : NaN;
}

// Altura del agua de ríos y lagos en (mx, my), o NaN si ahí no hay (el mar: SEA_LEVEL)
export function waterSurfaceAt(mx, my) {
    if (!waterSurf) return NaN;
    const i = Math.max(0, Math.min(RES, Math.round(mx * K))), j = Math.max(0, Math.min(RES, Math.round(my * K)));
    const k = j * NV + i;
    return waterSurf.inland[k] ? waterSurf[k] : NaN;
}

let kerb = null;   // aceras con bordillo (Sidewalks.js); se activan con el mundo ya colocado
// Altura del suelo (mundo) en coordenadas de mapa, interpolada bilinealmente, con lo que suben las aceras
export function groundAt(mx, my) {
    if (!heights) return 0;
    const x = Math.max(0, Math.min(99.999, mx)) * K, y = Math.max(0, Math.min(99.999, my)) * K;
    const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
    const h00 = heights[j * NV + i], h10 = heights[j * NV + i + 1];
    const h01 = heights[(j + 1) * NV + i], h11 = heights[(j + 1) * NV + i + 1];
    const h = (h00 * (1 - fx) + h10 * fx) * (1 - fy) + (h01 * (1 - fx) + h11 * fx) * fy;
    // en el agua, "flotan" cerca del nivel del agua (en ríos y lagos, con el agua por la cintura)
    const ws = waterSurf ? waterSurfaceAt(mx, my) : NaN;
    return Math.max(h, SEA_LEVEL + 0.1, ws === ws ? ws - 1.0 : -Infinity) + (kerb ? kerb.at(mx, my) : 0);
}

// Altura real del terreno (incluido el fondo del agua)
export function terrainAt(mx, my) {
    if (!heights) return 0;
    const i = Math.max(0, Math.min(RES, Math.round(mx * K))), j = Math.max(0, Math.min(RES, Math.round(my * K)));
    return heights[j * NV + i];
}

export function biomeAt(mx, my) {
    if (!biomes) return BIOME.GRASS;
    const i = Math.max(0, Math.min(BRES - 1, Math.floor(mx * BRES / 100)));
    const j = Math.max(0, Math.min(BRES - 1, Math.floor(my * BRES / 100)));
    return biomes[j * BRES + i];
}

const maskIdx = (mx, my) => {
    const i = Math.max(0, Math.min(MRES - 1, Math.floor(mx * MRES / 100)));
    const j = Math.max(0, Math.min(MRES - 1, Math.floor(my * MRES / 100)));
    return j * MRES + i;
};
export const roadAt = (mx, my) => roadMask ? roadMask[maskIdx(mx, my)] : 0;
// Agua: el mar (fondo bajo -0,5) y los ríos y lagos con algo de fondo
export const isWaterAt = (mx, my) => { const t = terrainAt(mx, my), ws = waterSurfaceAt(mx, my); return t < SEA_LEVEL - 0.1 || (ws === ws && ws - t > 0.6); };

// ---------- Ruido determinista ----------
export function hash(x, y) {
    let h = (x * 374761393 + y * 668265263) | 0;
    h = (h ^ (h >>> 13)) * 1274126177 | 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function valueNoise(x, y) {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
    return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
}
export function fbm(x, y) {
    return valueNoise(x, y) * 0.55 + valueNoise(x * 2.1, y * 2.1) * 0.3 + valueNoise(x * 4.3, y * 4.3) * 0.15;
}
export function mulberry32(seed) {
    return () => {
        seed |= 0; seed = seed + 0x6D2B79F5 | 0;
        let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}
const smoothstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Caja promedio (box blur) sobre un array cuadrado, radio r — con imagen integral
function boxBlur(src, n, r) {
    const integ = new Float64Array((n + 1) * (n + 1));
    for (let y = 0; y < n; y++) {
        let row = 0;
        for (let x = 0; x < n; x++) {
            row += src[y * n + x];
            integ[(y + 1) * (n + 1) + x + 1] = integ[y * (n + 1) + x + 1] + row;
        }
    }
    const out = new Float32Array(n * n);
    for (let y = 0; y < n; y++) {
        const y0 = Math.max(0, y - r), y1 = Math.min(n, y + r + 1);
        for (let x = 0; x < n; x++) {
            const x0 = Math.max(0, x - r), x1 = Math.min(n, x + r + 1);
            const sum = integ[y1 * (n + 1) + x1] - integ[y0 * (n + 1) + x1] - integ[y1 * (n + 1) + x0] + integ[y0 * (n + 1) + x0];
            out[y * n + x] = sum / ((x1 - x0) * (y1 - y0));
        }
    }
    return out;
}

// ---------- Lectura de la imagen: biomas + máscaras ----------
async function loadMapPixels(size) {
    // fetch + createImageBitmap: también funciona con la pestaña en segundo plano (un <img>
    // puede quedarse sin decodificar y el mapa no terminaría de generarse)
    let img;
    try {
        img = await createImageBitmap(await (await fetch('img/mapa.png')).blob());
    } catch (e) {
        img = new Image();
        img.src = 'img/mapa.png';
        await img.decode();
    }
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, size, size);
    return ctx.getImageData(0, 0, size, size).data;
}

function classifyBiomes(data) {
    const out = new Uint8Array(BRES * BRES);
    for (let k = 0; k < BRES * BRES; k++) {
        const r = data[k * 4], g = data[k * 4 + 1], b = data[k * 4 + 2];
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        const lum = 0.3 * r + 0.59 * g + 0.11 * b;
        let t;
        if (b > r + 35 && b > g - 5) t = BIOME.WATER;
        else if (min > 150 && b >= r - 15) t = BIOME.SNOW;
        else if (r > g + 12 && g > b + 25 && r > 140) t = BIOME.SAND;
        else if (b < 70 && r > 95 && g > 105 && Math.abs(r - g) < 45) t = BIOME.DRY;
        else if (max - min < 28 && lum > 85) t = BIOME.PAVED;
        else if (g >= r && g >= b && lum < 95) t = BIOME.FOREST;
        else t = BIOME.GRASS;
        out[k] = t;
    }
    // Filtro de moda 3×3 para quitar píxeles sueltos; lo "pavimentado" se reasigna al bioma vecino
    // (las carreteras y plazas van en su propia máscara)
    const clean = new Uint8Array(out);
    const counts = new Uint8Array(7);
    for (let y = 1; y < BRES - 1; y++) {
        for (let x = 1; x < BRES - 1; x++) {
            counts.fill(0);
            for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
                const yy = Math.max(0, Math.min(BRES - 1, y + dy)), xx = Math.max(0, Math.min(BRES - 1, x + dx));
                counts[out[yy * BRES + xx]]++;
            }
            counts[BIOME.PAVED] = 0;
            let best = out[y * BRES + x] === BIOME.PAVED ? BIOME.GRASS : out[y * BRES + x];
            for (let t = 0; t < 7; t++) if (counts[t] > counts[best]) best = t;
            if (counts[best] >= 13 || out[y * BRES + x] === BIOME.PAVED) clean[y * BRES + x] = best;
        }
    }
    return clean;
}

function buildMasks(data) {
    const N = MRES;
    mapPixels = data;
    poiMask = new Uint8Array(N * N);
    for (const [name, area] of Object.entries(CITY_AREAS)) {
        const c = SPOT_COORDS[name];
        if (!c) continue;
        const rx = (area.radius || area.w / 2) * POI_VISUAL_SCALE, ry = (area.radius || area.h / 2) * POI_VISUAL_SCALE;
        for (let y = Math.max(0, Math.floor((c.y - ry) * N / 100)); y <= Math.min(N - 1, Math.ceil((c.y + ry) * N / 100)); y++)
            for (let x = Math.max(0, Math.floor((c.x - rx) * N / 100)); x <= Math.min(N - 1, Math.ceil((c.x + rx) * N / 100)); x++) {
                const mx = x * 100 / N, my = y * 100 / N;
                if (!area.radius || Math.hypot(mx - c.x, my - c.y) <= rx) poiMask[y * N + x] = 1;
            }
    }
    const river = new Float32Array(N * N);
    const road = new Uint8Array(N * N);
    for (let k = 0; k < N * N; k++) {
        const r = data[k * 4], g = data[k * 4 + 1], b = data[k * 4 + 2];
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        const lum = 0.3 * r + 0.59 * g + 0.11 * b;
        const x = k % N, y = Math.floor(k / N);
        const biome = biomes[Math.floor(y * BRES / N) * BRES + Math.floor(x * BRES / N)];
        // Río: azul verdoso oscuro (distinto del mar, que es más saturado y claro)
        if (b > g && g >= r - 5 && b > 70 && b < 135 && r < 80 && b - r > 28 && !(b > r + 60 && g > 85)) river[k] = 1;
        // Carretera: gris poco saturado (en la nieve solo el asfalto oscuro)
        else if (biome !== BIOME.SNOW && max - min < 24 && lum > 95 && lum < 185 && min < 160) road[k] = 1;
        else if (max - min < 22 && lum < 80 && lum > 18 && biome === BIOME.SAND) road[k] = 1; // asfalto oscuro (desierto, circuito)
    }
    // Limpieza: fuera píxeles de carretera aislados
    const cleaned = new Uint8Array(road);
    for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) {
        if (!road[y * N + x]) continue;
        let n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) n += road[(y + dy) * N + x + dx];
        if (n < 4) cleaned[y * N + x] = 0;
    }
    // Fuera manchas sueltas (bordes de rocas, sombras): solo sobreviven trazos conectados grandes
    const label = new Int32Array(N * N);
    const stack = new Int32Array(N * N);
    for (let start = 0; start < N * N; start++) {
        if (!cleaned[start] || label[start]) continue;
        let sp = 0, size = 0;
        const comp = [];
        stack[sp++] = start; label[start] = 1;
        while (sp) {
            const k = stack[--sp];
            comp.push(k); size++;
            const x = k % N, y = (k / N) | 0;
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
                const xx = x + dx, yy = y + dy;
                if (xx < 0 || yy < 0 || xx >= N || yy >= N) continue;
                const kk = yy * N + xx;
                if (cleaned[kk] && !label[kk]) { label[kk] = 1; stack[sp++] = kk; }
            }
        }
        if (size < 60) for (const k of comp) cleaned[k] = 0;
    }
    // Carretera fina (1) vs. explanada urbana (2), según la densidad alrededor
    const density = boxBlur(cleaned, N, 5);
    for (let k = 0; k < N * N; k++) if (cleaned[k]) cleaned[k] = density[k] > 0.5 ? 2 : 1;
    roadMask = cleaned;
    riverField = boxBlur(river, N, 2);
}

// ---------- Relieve (heightmap) ----------
// El terreno es un heightmap propio de NV×NV muestras (una por vértice del PlaneGeometry), generado de
// forma determinista a partir de la imagen del mapa: la tierra firme se eleva sobre la costa hasta una
// meseta, con más altura en la nieve; encima, colinas redondeadas, mesetas y macizos dispersos (sin
// pisar pueblos, ríos ni carreteras); valles anchos en los ríos, carreteras suavizadas y explanadas
// llanas en los pueblos.
const HILL_SEED = 1207;
const MAX_HILLS = 260;

// Distancia (en u. de mapa) de un punto al borde de la zona visual de un pueblo (0 dentro)
function poiDistance(mx, my) {
    let best = Infinity;
    for (const [name, area] of Object.entries(CITY_AREAS)) {
        const c = SPOT_COORDS[name];
        if (!c || area.added) continue;   // (los añadidos después no recolocan las colinas)
        const rx = (area.radius || area.w / 2) * POI_VISUAL_SCALE, ry = (area.radius || area.h / 2) * POI_VISUAL_SCALE;
        const d = area.radius ? Math.max(0, Math.hypot(mx - c.x, my - c.y) - rx)
            : Math.hypot(Math.max(0, Math.abs(mx - c.x) - rx), Math.max(0, Math.abs(my - c.y) - ry));
        if (d < best) best = d;
    }
    return best;
}

// Colinas, mesetas y macizos: posiciones y formas (deterministas)
function placeHills(land) {
    const rng = mulberry32(HILL_SEED);
    const landAt = (mx, my) => {
        const i = Math.round(mx * K), j = Math.round(my * K);
        return i >= 0 && j >= 0 && i <= RES && j <= RES && land[j * NV + i] > 0.5;
    };
    const clear = (mx, my) => landAt(mx, my) && riverField[maskIdx(mx, my)] < 0.05 && !roadAt(mx, my);
    const hills = [];
    for (let t = 0; t < 14000 && hills.length < MAX_HILLS; t++) {
        const mx = 2 + rng() * 96, my = 2 + rng() * 96;
        const b = biomeAt(mx, my);
        if (b === BIOME.WATER) continue;
        // Muchas lomas pequeñas y algunas grandes
        const big = rng() < 0.3;
        let r = big ? 3 + rng() * 2.6 : 1.2 + rng() * 1.6, h = big ? 7 + rng() * 9 : 3 + rng() * 5, type = rng() < 0.22 ? 'plateau' : 'dome';
        if (b === BIOME.SNOW) { h *= 1.7; r *= 1.2; }
        if (b === BIOME.SAND && rng() < 0.65) { type = 'mesa'; h = 7 + rng() * 9; }
        if ((b === BIOME.SNOW && rng() < 0.15) || (b === BIOME.FOREST && rng() < 0.05)) { type = 'massif'; r = 6 + rng() * 5; h = 22 + rng() * 18; }
        if (poiDistance(mx, my) < r * 0.9 + 2.5) continue;
        if (!clear(mx, my)) continue;
        let ok = true;
        for (let a = 0; a < 8 && ok; a++) {
            const ax = Math.cos(a * Math.PI / 4), ay = Math.sin(a * Math.PI / 4);
            if (!clear(mx + ax * r * 0.65, my + ay * r * 0.65) || !landAt(mx + ax * r, my + ay * r)) ok = false;
        }
        if (!ok || hills.some(o => Math.hypot(o.mx - mx, o.my - my) < (o.r + r) * 0.72)) continue;
        hills.push({ mx, my, r, h, type, seed: rng() * 97 });
    }
    return hills;
}

// Perfil radial de cada tipo de colina (d = distancia normalizada, 0 centro, 1 borde)
function hillProfile(type, d) {
    if (d >= 1) return 0;
    if (type === 'plateau') return smoothstep(1, 0.5, d);                                  // cima plana
    if (type === 'mesa') return 0.45 * smoothstep(1, 0.86, d) + 0.55 * smoothstep(0.66, 0.56, d); // dos escalones
    if (type === 'massif') return Math.pow(1 - d * d, 1.6);
    const t = 1 - d * d; return t * t;                                                    // cúpula
}

function buildHeights(custom) {
    // 2-4) Relieve base: el heightmap propio si lo hay (con su costa), si no el procedural.
    // 5-8) Ajustes que necesita el juego (se aplican siempre)
    if (custom) return fitToGame(customRelief(custom));
    // 1) Tierra / agua
    const land = new Float32Array(NV * NV);
    for (let j = 0; j < NV; j++) for (let i = 0; i < NV; i++) {
        const mx = i / K, my = j / K, b = biomeAt(mx, my);
        const simWater = (mapGrid[Math.min(99, Math.floor(my))] || [])[Math.min(99, Math.floor(mx))] === 'WATER';
        land[j * NV + i] = b === BIOME.WATER || (simWater && b !== BIOME.SNOW && b !== BIOME.SAND) ? 0 : 1;
    }
    return fitToGame(proceduralRelief(land));
}

// Relieve desde un heightmap externo (CUSTOM_HEIGHTMAP): manda también la costa y los lagos (lo que
// queda bajo seaLevel es agua, con el fondo bajando poco a poco desde la orilla).
function customRelief(hm) {
    const { heightScale, seaLevel, shoreLevel, shoreHeight } = CUSTOM_HEIGHTMAP;
    const h = new Float32Array(NV * NV);
    for (let j = 0; j < NV; j++) for (let i = 0; i < NV; i++) {
        const s = sampleCustom(hm, i / K, j / K);
        h[j * NV + i] = s >= shoreLevel ? shoreHeight + (s - shoreLevel) / (1 - shoreLevel) * heightScale
            : s >= seaLevel ? 0.5 + (shoreHeight - 0.5) * (s - seaLevel) / (shoreLevel - seaLevel)
            : -0.6 + (WATER_DEPTH + 0.6) * smoothstep(seaLevel, seaLevel - 0.06, s);
    }
    return boxBlur(h, NV, 1);
}

function proceduralRelief(land) {
    // 2) Perfil de la costa: la tierra sube desde la playa hasta la meseta (~5 u. de mapa tierra adentro)
    const rc = Math.round(2.5 * K);
    const inland = boxBlur(boxBlur(land, NV, rc), NV, rc);
    // 3) Altura regional por bioma, muy suavizada (la nieve más alta, el desierto con mesetas)
    const BIAS = { [BIOME.SNOW]: 10, [BIOME.SAND]: 3, [BIOME.GRASS]: 1.5, [BIOME.DRY]: 0.5, [BIOME.FOREST]: 3.5, [BIOME.PAVED]: 1, [BIOME.WATER]: 0 };
    let bias = new Float32Array(NV * NV);
    for (let j = 0; j < NV; j++) for (let i = 0; i < NV; i++) bias[j * NV + i] = BIAS[biomeAt(i / K, j / K)];
    const rb = Math.round(4 * K);
    bias = boxBlur(boxBlur(bias, NV, rb), NV, rb);

    let h = new Float32Array(NV * NV);
    for (let j = 0; j < NV; j++) for (let i = 0; i < NV; i++) {
        const k = j * NV + i, mx = i / K, my = j / K;
        if (!land[k]) { h[k] = WATER_DEPTH; continue; }
        const coast = smoothstep(0.5, 0.93, inland[k]);
        const regional = (fbm(mx * 0.055 + 3.1, my * 0.055 + 8.7) - 0.45) * 12;  // ondulación amplia
        const detail = (fbm(mx * 0.45, my * 0.45) - 0.5) * 1.8;                  // irregularidad suave
        h[k] = Math.max(0.5, 0.6 + coast * Math.max(0.5, 3 + bias[k] + regional) + detail * coast);
    }
    h = boxBlur(h, NV, 2);
    h = boxBlur(h, NV, 1);

    // 4) Colinas, mesetas y macizos (bordes irregulares con ruido)
    for (const hl of placeHills(land)) {
        const R = hl.r * 1.25;
        const i0 = Math.max(0, Math.floor((hl.mx - R) * K)), i1 = Math.min(RES, Math.ceil((hl.mx + R) * K));
        const j0 = Math.max(0, Math.floor((hl.my - R) * K)), j1 = Math.min(RES, Math.ceil((hl.my + R) * K));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
            const k = j * NV + i;
            if (h[k] < 0.3) continue;
            const mx = i / K, my = j / K;
            const warp = 1 + (valueNoise(mx * 0.8 + hl.seed, my * 0.8 - hl.seed) - 0.5) * 0.5;
            const p = hillProfile(hl.type, Math.hypot(mx - hl.mx, my - hl.my) / hl.r * warp);
            if (p <= 0) continue;
            let add = hl.h * p;
            if (hl.type === 'massif') add *= 0.85 + 0.3 * valueNoise(mx * 1.3 + hl.seed, my * 1.3); // crestas
            h[k] += add * smoothstep(0.5, 2.5, h[k]);
        }
    }
    return h;
}

function fitToGame(h) {
    // 5) Valles fluviales anchos (el cauce se excava al final)
    const riv = new Float32Array(NV * NV);
    for (let j = 0; j < NV; j++) for (let i = 0; i < NV; i++) riv[j * NV + i] = riverField[maskIdx(i / K, j / K)];
    const valley = boxBlur(riv, NV, Math.round(2 * K));
    for (let k = 0; k < NV * NV; k++) {
        const w = smoothstep(0.02, 0.3, valley[k]) * 0.85;
        if (w > 0 && h[k] > 1.2) h[k] = h[k] * (1 - w) + 1.2 * w;
    }

    // 6) Carreteras: sin baches ni cuestas bruscas
    const hb = boxBlur(h, NV, 3);
    for (let j = 0; j < NV; j++) for (let i = 0; i < NV; i++) {
        const k = j * NV + i;
        if (h[k] > 0.3 && roadAt(i / K, j / K)) h[k] = h[k] * 0.2 + hb[k] * 0.8;
    }

    // 7) Explanadas en los pueblos (los edificios necesitan suelo llano), a la altura media de la zona
    // redondeada a la rejilla de las construcciones (medias paredes de 2 m: Builds.HALF_H), para que
    // un suelo o una pared puestos en la calle queden a ras del suelo y a la altura de los edificios.
    // Llana hasta FLAT_PAD fuera de la zona (las casas de las afueras) y luego una transición suave.
    // Con pueblos vecinos, en cada punto manda el que más pesa (antes la transición de uno se comía
    // la explanada del otro y la dejaba fuera de la rejilla)
    // Todos los pueblos en la MISMA rejilla de pisos (GRID_Y0 + 4 m·k): el desfase común (0 o 2 m, las
    // dos bases de Builds) es el que menos mueve los pueblos en total.
    const FLAT_PAD = 1, BLEND = 4;
    const bestW = new Float32Array(NV * NV), bestT = new Float32Array(NV * NV);
    const towns = [];
    for (const [name, area] of Object.entries(CITY_AREAS)) {
        const c = SPOT_COORDS[name];
        if (!c) continue;
        const rx = (area.radius || area.w / 2) * POI_VISUAL_SCALE, ry = (area.radius || area.h / 2) * POI_VISUAL_SCALE;
        const crater = name === 'Socavón Soterrado';
        const M = crater ? CRATER.out : FLAT_PAD + (area.blend || BLEND);
        const i0 = Math.max(0, Math.floor((c.x - rx - M) * K)), i1 = Math.min(RES, Math.ceil((c.x + rx + M) * K));
        const j0 = Math.max(0, Math.floor((c.y - ry - (crater ? CRATER.shelf[1] + 1.2 : M)) * K)), j1 = Math.min(RES, Math.ceil((c.y + ry + M) * K));
        let sum = 0, n = 0;
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
            const mx = i / K, my = j / K;
            if (Math.abs(mx - c.x) <= rx && Math.abs(my - c.y) <= ry && h[j * NV + i] > 0) { sum += h[j * NV + i]; n++; }
        }
        towns.push({ c, area, rx, ry, crater, M, i0, i1, j0, j1, avg: n ? sum / n : 0 });
    }
    const onGrid = (v, y0) => { let t = y0 + Math.round((v - y0) / LEVEL_M) * LEVEL_M; if (t < 2) t += LEVEL_M; return t; };
    let bestCost = Infinity;
    for (const y0 of [0, LEVEL_M / 2]) {
        const cost = towns.reduce((a, t) => t.area.added ? a : a + Math.abs(onGrid(t.avg, y0) - t.avg), 0);
        if (cost < bestCost) { bestCost = cost; GRID_Y0 = y0; }
    }
    for (const { c, rx, ry, crater, M, i0, i1, j0, j1, avg } of towns) {
        const target = onGrid(avg, GRID_Y0);
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
            const mx = i / K, my = j / K, k = j * NV + i;
            let w, t = target;
            if (crater) {
                // Fondo llano (en la rejilla), pared hasta el borde levantado y fuera vuelve al terreno
                const d = Math.hypot(mx - c.x, my - c.y);
                // Explanada del almacén (al norte, a la altura del borde): llana, y se funde con lo de alrededor
                const [s0, s1, sh] = CRATER.shelf, sx = c.y - my, sy = Math.abs(mx - c.x);
                const out = Math.hypot(Math.max(0, s0 - sx, sx - s1), Math.max(0, sy - sh));
                if (d > CRATER.rim && out < 1.2) {
                    const ws = 1 - smoothstep(0, 1.2, out);
                    t = target + CRATER.rise;
                    w = d <= M ? Math.max(ws, 1 - smoothstep(CRATER.rim, M, d)) : ws;
                    if (w > bestW[k]) { bestW[k] = w; bestT[k] = t; }
                    continue;
                }
                if (d > M) continue;
                t = target + CRATER.rise * smoothstep(CRATER.floor, CRATER.rim, d);
                w = 1 - smoothstep(CRATER.rim, M, d);
            } else {
                // (los cauces de río se vuelven a excavar después, en el paso 8: en Balsa Botín la plaza
                // del faro queda en una isla rodeada de agua)
                const dx = Math.max(0, Math.abs(mx - c.x) - rx), dy = Math.max(0, Math.abs(my - c.y) - ry);
                w = 1 - smoothstep(FLAT_PAD, M, Math.hypot(dx, dy));
            }
            if (w > bestW[k]) { bestW[k] = w; bestT[k] = t; }
        }
    }
    for (let k = 0; k < NV * NV; k++) if (bestW[k] > 0) h[k] = h[k] * (1 - bestW[k]) + bestT[k] * bestW[k];

    // 8) Cauces de los ríos (después del suavizado, para que no se rellenen)
    for (let j = 0; j < NV; j++) for (let i = 0; i < NV; i++) {
        const f = riverField[maskIdx(i / K, j / K)];
        if (f <= 0.12) continue;
        const k = j * NV + i;
        const w = smoothstep(0.12, 0.55, f);
        h[k] = Math.min(h[k], h[k] * (1 - w) + RIVER_DEPTH * w);
    }
    return h;
}

// Rejilla de alturas de las construcciones, igual en todo el mapa: pisos de LEVEL_M (4 m) a partir de
// GRID_Y0 (0 o 2 m; lo fija fitToGame para que los pueblos se muevan lo mínimo). Builds usa la misma.
export const LEVEL_M = 4;
export let GRID_Y0 = 0;
export const gridLevel = (y) => GRID_Y0 + Math.round((y - GRID_Y0) / LEVEL_M) * LEVEL_M;

// Altura sin recortar con interpolación bilineal (para el splat map)
function heightAt(mx, my) {
    const x = Math.max(0, Math.min(99.999, mx)) * K, y = Math.max(0, Math.min(99.999, my)) * K;
    const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
    return (heights[j * NV + i] * (1 - fx) + heights[j * NV + i + 1] * fx) * (1 - fy) +
           (heights[(j + 1) * NV + i] * (1 - fx) + heights[(j + 1) * NV + i + 1] * fx) * fy;
}

// Heightmap en escala de grises (PNG) para revisarlo o editarlo fuera: negro = H_MIN, blanco = H_MAX
const H_MIN = WATER_DEPTH, H_MAX = 60;
export function exportHeightmapPNG() {
    if (!heights) return null;
    const c = document.createElement('canvas');
    c.width = c.height = NV;
    const ctx = c.getContext('2d'), img = ctx.createImageData(NV, NV);
    for (let k = 0; k < NV * NV; k++) {
        const v = Math.round(Math.max(0, Math.min(1, (heights[k] - H_MIN) / (H_MAX - H_MIN))) * 255);
        img.data[k * 4] = img.data[k * 4 + 1] = img.data[k * 4 + 2] = v; img.data[k * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    return c.toDataURL('image/png');
}

// ---------- Materiales del terreno: splat map RGBA + texturas repetibles ----------
// El color del suelo natural sale de mezclar 4 capas repetibles (hierba, roca, nieve, arena) con los
// pesos de un splat map RGBA (R hierba, G roca, B nieve, A arena) calculado a partir del bioma, la
// altura y la pendiente (ShaderMaterial de SplatMaterial.js). Encima va una capa "overlay" con alfa:
// carreteras, explanadas, fondos de agua y el suelo de los pueblos (calles, aceras, césped...).
const SPLAT_RES = 1024;        // splat map (≈0,8 m/px)

// Texturas de las capas: null = generada; o la ruta de una imagen repetible (sin costuras). En un PNG,
// el alfa se usa como relieve para la mezcla. tileMeters: metros que cubre una repetición de cada capa.
// blendDepth: suavidad de las transiciones; heightBlend: cuánto se nota el relieve de la capa en ellas.
export const TERRAIN_LAYERS = {
    // Pintadas por código (PaintedGround.js). Para usar una foto: { grass: 'img/terreno/hierba.jpg', ... }
    textures: {},
    tileMeters: [5, 9, 7, 7, 6],   // hierba, roca, nieve, arena, tierra
    blendDepth: 0.24,
    heightBlend: 0.45,
};

const BIOME_COLORS = {          // tono de la hierba según el bioma (recolorea la capa de hierba, hecha con GRASS_REF)
    [BIOME.WATER]: '#6cbf47',
    [BIOME.SNOW]: '#7fb36a',
    [BIOME.SAND]: '#c9b45a',
    [BIOME.GRASS]: '#93b83c',
    [BIOME.DRY]: '#cdb443',
    [BIOME.FOREST]: '#6f9a34',
    [BIOME.PAVED]: '#8ab53e',
};
const ROAD_COLOR = new THREE.Color('#5f6773');
const PLAZA_COLOR = new THREE.Color('#b9b6ae');
const SIDEWALK_COLOR = new THREE.Color('#cfcac0');
const SEA_COLOR = new THREE.Color(SEA_FLOOR);
const RIVERBED_COLOR = new THREE.Color('#2f6f86');

// Suelo de los pueblos (calles, aceras, pasos de cebra, césped, piscinas, campos...) que genera
// Towns3D: figuras planas en coordenadas de mapa, con tamaños en metros
// mode 'overlay': la capa de color (lo que va con textura se borra: ahí se ve el pintado automático);
// mode 'auto': cada figura con su clase de textura en el canal R (clase * 20; 0 = la de la capa)
function paintGroundPlan(ctx, size, mode = 'overlay') {
    const pu = size / 100, ppm = pu / S;
    for (const p of getGroundPlan()) {
        if (p.decal) continue;   // (marcas viales en 3D: Towns3D.buildRoadDecals)
        const w = p.w * ppm, h = p.h * ppm, cls = p.tex ?? (p.t === 'ring' ? 0 : groundClass(p.c));
        let col = p.c;
        if (mode === 'auto') col = `rgb(${cls * 20},0,0)`;
        ctx.globalCompositeOperation = mode === 'overlay' && cls ? 'destination-out' : 'source-over';
        ctx.setTransform(1, 0, 0, 1, p.x * pu, p.y * pu);
        ctx.rotate(-p.r);
        if (p.t === 'rect') { ctx.fillStyle = col; ctx.fillRect(-w / 2, -h / 2, w, h); }
        else {
            ctx.beginPath();
            ctx.ellipse(0, 0, w / 2, h / 2, 0, 0, Math.PI * 2);
            if (p.t === 'ring') { ctx.strokeStyle = col; ctx.lineWidth = (p.lw || 0.3) * ppm; ctx.stroke(); }
            else { ctx.fillStyle = col; ctx.fill(); }
        }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.setTransform(1, 0, 0, 1, 0, 0);
}
// Textura del suelo de los pueblos según el color de la figura: gris oscuro asfalto (9), gris claro
// adoquines (8), marrón tierra (5), arena (4), verdes de césped la hierba del mapa (1); el resto (marcas blancas, césped, pistas de colores…) se
// queda con su color. Una figura con `tex` (índice de PAINT_COLORS, 0 = su color) manda sobre esto.
const GC_CACHE = new Map(), _hsl = {};
function groundClass(hex) {
    if (GC_CACHE.has(hex)) return GC_CACHE.get(hex);
    new THREE.Color(hex).getHSL(_hsl, THREE.SRGBColorSpace);
    const { h, s, l } = _hsl;
    let c = 0;
    if (h > 0.17 && h < 0.38 && s > 0.08 && l < 0.62) c = 1;   // (césped: siempre la hierba normal del mapa)
    else if (s < 0.14 && l < 0.4) c = 9;
    else if (s < 0.2 && l >= 0.55 && l < 0.86) c = 8;
    else if (h > 0.05 && h < 0.13 && s < 0.35 && l < 0.45) c = 5;
    else if (h > 0.09 && h < 0.13 && s > 0.45 && l > 0.6 && l < 0.85) c = 4;
    GC_CACHE.set(hex, c);
    return c;
}

// Textura de datos RGBA. Las filas se guardan de sur a norte para que coincidan con la UV del plano
// (en las CanvasTexture lo resuelve flipY).
function dataTexture(data, n, srgb) {
    const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.needsUpdate = true;
    return t;
}

// Dentro de la zona de nieve no quedan claros de hierba: en la imagen del mapa hay sombras azuladas y manchas sueltas que
// salían como agua o hierba (y el suelo, verde). Todo es nieve, menos Caserío Colesterol, que es la excepción.
const GREEN_TOWN = 'Caserío Colesterol';
const inGreenTown = (x, y) => { const c = SPOT_COORDS[GREEN_TOWN], a = CITY_AREAS[GREEN_TOWN]; return !!c && Math.abs(x - c.x) < (a.w / 2) * POI_VISUAL_SCALE + 0.3 && Math.abs(y - c.y) < (a.h / 2) * POI_VISUAL_SCALE + 0.3; };
function fillSnow() {
    const n = BRES, sea = new Uint8Array(n * n), run = [];
    for (let i = 0; i < n; i++) for (const k of [i, (n - 1) * n + i, i * n, i * n + n - 1]) if (biomes[k] === BIOME.WATER && !sea[k]) { sea[k] = 1; run.push(k); }
    for (let q = 0; q < run.length; q++) { const k = run[q], x = k % n; for (const [d, ok] of [[-1, x > 0], [1, x < n - 1], [-n, k >= n], [n, k < n * (n - 1)]]) if (ok && !sea[k + d] && biomes[k + d] === BIOME.WATER) { sea[k + d] = 1; run.push(k + d); } }
    for (let pass = 0; pass < 2; pass++) {
        const cold = new Float32Array(n * n), warm = new Float32Array(n * n);
        for (let k = 0; k < n * n; k++) { cold[k] = biomes[k] === BIOME.SNOW ? 1 : 0; warm[k] = biomes[k] === BIOME.SNOW || biomes[k] === BIOME.WATER ? 0 : 1; }
        const c = boxBlur(cold, n, 8), w = boxBlur(warm, n, 8);
        for (let k = 0; k < n * n; k++) if (biomes[k] !== BIOME.SNOW && c[k] > (sea[k] ? 0.12 : 0.05) && c[k] > w[k] && !inGreenTown((k % n + 0.5) * 100 / n, (Math.floor(k / n) + 0.5) * 100 / n)) biomes[k] = BIOME.SNOW;
    }
    coldCache = null; iceNow = null;
}
const snowyLawn = (x, y) => biomeAt(x, y) === BIOME.SNOW && !inGreenTown(x, y);
// Los árboles que quedan en la nieve, nevados
function snowTrees(items) {
    for (const t of ['pine', 'round']) items[t] = (items[t] || []).filter(it => { if (!snowyLawn(it[0], it[1])) return true; (items.snowPine || (items.snowPine = [])).push(it); return false; });
}

// Splat map: R hierba, G roca, B nieve, A arena (suman 255)
let splatCtx = null;   // (para repintar solo una zona desde el editor)
function buildSplatMap() {
    const N = SPLAT_RES;
    // Pesos de nieve y arena por bioma, suavizados para transiciones graduales
    const snowB = new Float32Array(BRES * BRES), sandB = new Float32Array(BRES * BRES);
    for (let k = 0; k < BRES * BRES; k++) { snowB[k] = biomes[k] === BIOME.SNOW ? 1 : 0; sandB[k] = biomes[k] === BIOME.SAND ? 1 : 0; }
    const snowW = boxBlur(snowB, BRES, 2), sandW = boxBlur(sandB, BRES, 2);
    const atB = (arr, mx, my) => {
        const u = Math.max(0, Math.min(BRES - 1.001, mx * BRES / 100 - 0.5)), v = Math.max(0, Math.min(BRES - 1.001, my * BRES / 100 - 0.5));
        const i = Math.floor(u), j = Math.floor(v), fx = u - i, fy = v - j;
        return (arr[j * BRES + i] * (1 - fx) + arr[j * BRES + i + 1] * fx) * (1 - fy) + (arr[(j + 1) * BRES + i] * (1 - fx) + arr[(j + 1) * BRES + i + 1] * fx) * fy;
    };
    const out = new Uint8Array(N * N * 4);
    splatCtx = { atB, snowW, sandW, out };
    paintSplat(0, 0, N, N);
    splatCtx.texture = dataTexture(out, N, false);
    return splatCtx.texture;
}

function paintSplat(x0, y0, x1, y1) {
    const N = SPLAT_RES, { atB, snowW, sandW, out } = splatCtx;
    const e = 0.3, run = 2 * e * S; // diferencias centradas a ±0,3 u. de mapa (2,4 m)
    for (let y = y0; y < y1; y++) {
        const my = (y + 0.5) * 100 / N;
        for (let x = x0; x < x1; x++) {
            const mx = (x + 0.5) * 100 / N;
            const h = heightAt(mx, my);
            const slope = Math.hypot(heightAt(mx + e, my) - heightAt(mx - e, my), heightAt(mx, my + e) - heightAt(mx, my - e)) / run;
            const n = fbm(mx * 1.7, my * 1.7) - 0.5;
            const rock = smoothstep(0.62, 1.05, slope + n * 0.3); // solo laderas fuertes (las lomas suaves quedan verdes)
            const snow = Math.min(1, atB(snowW, mx, my) + smoothstep(24, 34, h + n * 6)) * (1 - rock * 0.7);
            // (playa junto a la orilla; si se baja el mar, todo el fondo que queda al aire es arena)
            const shift = SEA_LEVEL - BASE_SEA, up = h - Math.max(0, shift);
            const beach = up < 1.2 && (shift < 0 || h - shift > -1) ? smoothstep(1.2, 0.5, up + n * 0.6) : 0;
            const sand = Math.min(1, atB(sandW, mx, my) + beach) * (1 - rock) * (1 - snow);
            const grass = Math.max(0, 1 - rock - snow - sand);
            const sum = grass + rock + snow + sand || 1;
            const o = ((N - 1 - y) * N + x) * 4;
            out[o] = grass / sum * 255; out[o + 1] = rock / sum * 255; out[o + 2] = snow / sum * 255; out[o + 3] = sand / sum * 255;
        }
    }
}

// Tono por zona: RGB = color de la hierba del bioma, A = cuánto "desierto" hay (la roca se vuelve rojiza)
function buildTintMap() {
    const N = BRES, ch = [0, 1, 2, 3].map(() => new Float32Array(N * N));
    const cols = Object.fromEntries(Object.entries(BIOME_COLORS).map(([k, v]) => [k, new THREE.Color(v)]));
    for (let k = 0; k < N * N; k++) {
        const c = cols[biomes[k]], x = k % N, y = (k / N) | 0, v = 0.9 + fbm(x * 0.35, y * 0.35) * 0.2;
        ch[0][k] = c.r * v; ch[1][k] = c.g * v; ch[2][k] = c.b * v; ch[3][k] = biomes[k] === BIOME.SAND ? 1 : 0;
    }
    const bl = ch.map(a => boxBlur(a, N, 2));
    const out = new Uint8Array(N * N * 4);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const k = y * N + x, o = ((N - 1 - y) * N + x) * 4;
        // Lineal -> sRGB al guardar (la textura se declara sRGB)
        for (let c = 0; c < 3; c++) out[o + c] = Math.round(Math.pow(Math.min(1, bl[c][k]), 1 / 2.2) * 255);
        out[o + 3] = bl[3][k] * 255;
    }
    return dataTexture(out, N, true);
}

// Oclusión ambiental del relieve (NV×NV, un texel por vértice): cuánto queda cada punto por debajo de
// la altura media de su entorno a 3 escalas (valles, pies de laderas, hondonadas)
let aoTexture = null, contact = null;   // contact: sombra suave al pie de edificios y árboles (NV×NV, 0..1)
// Mancha oscura y difusa donde algo toca el suelo: así nada parece flotar, también de lejos
function buildContact(towns, vegetation) {
    const m = new Float32Array(NV * NV), cell = 100 * S / RES;
    for (const list of towns?.kit?.items.values() || []) for (const [x, y, z, sx, sy, sz, , , ry = 0] of list) {
        if (sy < 1.2 || Math.max(sx, sz) < 1.5) continue;
        const mx = (x + HALF) / S, my = (z + HALF) / S;
        if (y - groundAt(mx, my) > 1.2) continue;
        const c = Math.cos(ry), s = Math.sin(ry);
        for (let u = -sx / 2; u <= sx / 2 + 0.01; u += Math.min(cell, Math.max(0.3, sx))) for (let w = -sz / 2; w <= sz / 2 + 0.01; w += Math.min(cell, Math.max(0.3, sz))) {
            const i = Math.round((x + u * c + w * s + HALF) / cell), j = Math.round((z - u * s + w * c + HALF) / cell);
            if (i >= 0 && j >= 0 && i < NV && j < NV) m[j * NV + i] = 1;
        }
    }
    const out = boxBlur(boxBlur(m, NV, 1), NV, 1);
    const R0 = { round: 3.2, pine: 2.6, snowPine: 2.6, rock: 2.4, cactus: 1.2, bush: 2.6 };
    for (const [type, list] of Object.entries(vegetation || {})) for (const it of list) {
        const x = (it[0] * S) / cell, y = (it[1] * S) / cell, r = (R0[type] || 2) * Math.max(it[3], it[5]) / cell;
        for (let j = Math.ceil(y - r); j <= y + r; j++) for (let i = Math.ceil(x - r); i <= x + r; i++) {
            if (i < 0 || j < 0 || i >= NV || j >= NV) continue;
            const d = Math.hypot(i - x, j - y) / r;
            if (d < 1) out[j * NV + i] = Math.max(out[j * NV + i], 0.75 * (1 - d * d));
        }
    }
    return out;
}
// Zona de nieve (0..1) en la rejilla de biomas: nieve frente a bosque, arena..., sin contar el agua, la hierba suelta
// ni el asfalto, para que los acantilados de la costa nevada también cuenten
let coldCache = null;
function coldField() {
    if (coldCache) return coldCache;
    const cold = new Float32Array(BRES * BRES), warm = new Float32Array(BRES * BRES);
    for (let k = 0; k < cold.length; k++) { const b = biomes[k]; cold[k] = b === BIOME.SNOW ? 1 : 0; warm[k] = b === BIOME.WATER ? 0 : b === BIOME.SNOW ? 1 : b === BIOME.PAVED || b === BIOME.GRASS ? 0.45 : 1; }
    const coldW = boxBlur(boxBlur(cold, BRES, 5), BRES, 5), warmW = boxBlur(boxBlur(warm, BRES, 5), BRES, 5);
    for (let k = 0; k < coldW.length; k++) coldW[k] = coldW[k] > 0.004 ? Math.min(1, coldW[k] / warmW[k]) : 0;
    return (coldCache = coldW);
}
// Bloques de hielo: las paredes casi verticales de la zona de nieve (están talladas en el relieve de data/mundo.json).
// Las laderas más suaves y los montículos sueltos (paredes de menos de ICE_MIN vértices seguidos) se quedan de roca.
// Solo las del macizo de Pico Polar (2): las demás montañas son laderas de roca normales, sin paredes talladas.
// iceCells: los vértices que son pared; iceMask: 0..1 con su borde
const ICE_SLOPE = 1.5, ICE_MIN = 320;
let iceNow = null;
function iceWall(i, j) {
    if (i < 1 || j < 1 || i >= RES || j >= RES) return false;
    const k = j * NV + i, c = 2 * 100 * S / RES;
    if (Math.hypot(heights[k + 1] - heights[k - 1], heights[k + NV] - heights[k - NV]) / c < ICE_SLOPE) return false;
    return coldField()[Math.min(BRES - 1, Math.floor(j / NV * BRES)) * BRES + Math.min(BRES - 1, Math.floor(i / NV * BRES))] > 0.5;
}
function iceCells() {
    const on = new Uint8Array(NV * NV), seen = new Uint8Array(NV * NV);
    for (let j = 1; j < RES; j++) for (let i = 1; i < RES; i++) if (iceWall(i, j)) on[j * NV + i] = 1;
    for (let k = 0; k < on.length; k++) {
        if (!on[k] || seen[k]) continue;
        const run = [k];
        seen[k] = 1;
        for (let n = 0; n < run.length; n++) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
            const q = run[n] + b * NV + a;
            if (on[q] && !seen[q]) { seen[q] = 1; run.push(q); }
        }
        const P = SPOT_COORDS['Pico Polar'], polar = P && run.some(q => Math.hypot((q % NV) / K - P.x, Math.floor(q / NV) / K - P.y) < 6);
        for (const q of run) on[q] = polar && run.length >= ICE_MIN ? 2 : 0;
    }
    return (iceNow = on);
}
function iceMask() {
    const m = new Float32Array(NV * NV), out = new Float32Array(NV * NV), on = iceCells();
    for (let j = 1; j < RES; j++) for (let i = 1; i < RES; i++) if (on[j * NV + i]) for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) m[(j + b) * NV + i + a] = 1;
    const w = boxBlur(m, NV, 1);
    for (let k = 0; k < out.length; k++) out[k] = Math.min(1, w[k] * 1.3);
    return out;
}
// ¿Pared de hielo ahí? (por ella no se sube andando: World.iceStep)
export const iceAt = (mx, my) => !!(iceNow || iceCells())[Math.max(0, Math.min(RES, Math.round(my * K))) * NV + Math.max(0, Math.min(RES, Math.round(mx * K)))];

function buildTerrainAO() {
    const ao = new Float32Array(NV * NV).fill(1);
    for (const [r, k] of [[2, 0.06], [6, 0.035], [16, 0.02]]) {
        const avg = boxBlur(heights, NV, r);
        for (let i = 0; i < NV * NV; i++) if (heights[i] > SEA_LEVEL - 0.1) ao[i] *= 1 - Math.min(0.5, Math.max(0, avg[i] - heights[i]) * k);
    }
    if (contact) for (let i = 0; i < NV * NV; i++) ao[i] *= 1 - 0.55 * Math.min(1, contact[i] * 1.3);
    const out = new Uint8Array(NV * NV * 4), ice = iceMask();   // (R: sombra; G: bloques de hielo, donde la roca es hielo)
    for (let y = 0; y < NV; y++) for (let x = 0; x < NV; x++) {
        const o = ((NV - 1 - y) * NV + x) * 4, v = Math.round(ao[y * NV + x] * 255);
        out[o] = out[o + 2] = v; out[o + 1] = Math.round(ice[y * NV + x] * 255); out[o + 3] = 255;
    }
    if (aoTexture) { aoTexture.image.data.set(out); aoTexture.needsUpdate = true; return aoTexture; }
    return (aoTexture = dataTexture(out, NV, false));
}

// Capa superior con alfa: carreteras, explanadas, fondos de agua y el suelo de los pueblos. Las
// carreteras van con alfa ROAD_ALPHA (el shader las reconoce y les da borde irregular y desgaste).
const ROAD_ALPHA = 0.96;
function hilly(mx, my) {
    for (const r of [0.35, 1]) for (let a = 0; a < 8; a++) {
        const x = mx + Math.cos(a * Math.PI / 4) * r, y = my + Math.sin(a * Math.PI / 4) * r;
        if (Math.hypot(heightAt(x + 0.3, y) - heightAt(x - 0.3, y), heightAt(x, y + 0.3) - heightAt(x, y - 0.3)) > 0.6 * 4.8) return true;
    }
    return false;
}
function buildOverlay() {
    const N = MRES;
    const img = new ImageData(N, N), d = img.data, c = new THREE.Color();
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
        const mx = (x + 0.5) * 100 / N, my = (y + 0.5) * 100 / N, hC = heightAt(mx, my);
        let a = 0;
        if (hC <= SEA_LEVEL - 0.1) { /* (fondo del mar: textura del pintado automático) */ }
        else if (!poiMask[y * N + x] && hilly(mx, my)) { /* (roca gris de la montaña, que en la imagen del mapa parece calzada) */ }
        else if (poiMask[y * N + x] && roadMask[y * N + x]) { /* (calles y plazas de los pueblos: asfalto, aceras y adoquines automáticos) */ }
        else {
            const rd = roadMask[y * N + x];
            if (rd === 1) {
                // En los pueblos, el borde de la calzada es acera
                let edge = false;
                if (poiMask[y * N + x]) for (let k = -2; k <= 2 && !edge; k++)
                    if (!roadMask[y * N + Math.min(N - 1, Math.max(0, x + k))] || !roadMask[Math.min(N - 1, Math.max(0, y + k)) * N + x]) edge = true;
                c.copy(edge ? SIDEWALK_COLOR : ROAD_COLOR).multiplyScalar(0.95 + hash(x * 3, y * 7) * 0.1); a = ROAD_ALPHA;
            } else if (rd === 2) { c.copy(PLAZA_COLOR).multiplyScalar(0.95 + hash(x * 5, y * 3) * 0.1); a = ROAD_ALPHA; }
        }
        const o = (y * N + x) * 4;
        const q = (v) => Math.pow(Math.min(1, v), 1 / 2.2) * 255;   // (THREE.Color es lineal y la textura va en sRGB)
        d[o] = q(c.r); d[o + 1] = q(c.g); d[o + 2] = q(c.b); d[o + 3] = a * 255;
    }
    const small = document.createElement('canvas');
    small.width = small.height = N;
    small.getContext('2d').putImageData(img, 0, 0);
    const big = document.createElement('canvas');
    big.width = big.height = TEX_RES;
    const bctx = big.getContext('2d');
    bctx.imageSmoothingEnabled = true;
    bctx.imageSmoothingQuality = 'high';
    bctx.drawImage(small, 0, 0, TEX_RES, TEX_RES);
    paintGroundPlan(bctx, TEX_RES);
    const tex = new THREE.CanvasTexture(big);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
}

// ---------- Texturas pintadas en el editor ----------
// Una celda por píxel del splat: 0 = sin pintar; 1..5 = hierba, roca, nieve, arena, tierra; 6..10 = grava,
// fondo, adoquines, asfalto, ladrillos. El shader usa tres texturas de pesos (RGBA: 1-4; RG: tierra y
// ladrillos; RGBA: 6-9), así los bordes quedan suaves.
// Además de lo pintado en el editor hay un "pintado automático" (autoCells, no se guarda): el fondo de los
// ríos (grava), del mar y de los lagos (fondo), las calles de los pueblos (asfalto, con acera de ladrillo)
// y sus plazas (adoquines). Lo pintado a mano manda; quitar la pintura deja ver el automático.
export const PAINT_RES = SPLAT_RES;
export const PAINT_COLORS = [null, '#6cbf47', '#9a948c', '#eef4f8', '#e2cc8f', '#8a6a48', '#77756f', '#7a6b55', '#8d857a', '#454543', '#8a7564'];
let paintCells = new Uint8Array(PAINT_RES * PAINT_RES), autoCells = new Uint8Array(PAINT_RES * PAINT_RES);
let paintTex = null, paintDirtTex = null, paintTex2 = null;
export const getPaintCells = () => paintCells;
export const paintAt = (mx, my) => {
    const i = Math.max(0, Math.min(PAINT_RES - 1, Math.floor(mx * PAINT_RES / 100)));
    const j = Math.max(0, Math.min(PAINT_RES - 1, Math.floor(my * PAINT_RES / 100)));
    return paintCells[j * PAINT_RES + i];
};
function setTexel(k) {
    const x = k % PAINT_RES, y = (k / PAINT_RES) | 0, o = ((PAINT_RES - 1 - y) * PAINT_RES + x), v = paintCells[k] || autoCells[k];
    for (let c = 0; c < 4; c++) paintTex.image.data[o * 4 + c] = v === c + 1 ? 255 : 0;
    for (let c = 0; c < 4; c++) paintTex2.image.data[o * 4 + c] = v === c + 6 ? 255 : 0;
    paintDirtTex.image.data[o * 4] = v === 5 ? 255 : 0;
    paintDirtTex.image.data[o * 4 + 1] = v === 10 ? 255 : 0;
    paintDirtTex.image.data[o * 4 + 2] = paintCells[k] ? 255 : 0;   // (pintado a mano: tapa también la capa de color)
}
const touchPaint = () => { paintTex.needsUpdate = paintDirtTex.needsUpdate = paintTex2.needsUpdate = true; };
function buildPaintTextures() {
    paintTex = dataTexture(new Uint8Array(PAINT_RES * PAINT_RES * 4), PAINT_RES, false);
    paintTex2 = dataTexture(new Uint8Array(PAINT_RES * PAINT_RES * 4), PAINT_RES, false);
    paintDirtTex = dataTexture(new Uint8Array(PAINT_RES * PAINT_RES * 4), PAINT_RES, false);
    computeAutoPaint();
    for (let k = 0; k < paintCells.length; k++) if (paintCells[k] || autoCells[k]) setTexel(k);
    touchPaint();
}
// Pintado automático (ver arriba). Se rehace al cambiar el agua (refreshWater).
function computeAutoPaint() {
    const n = PAINT_RES, auto = new Uint8Array(n * n), rk = MRES / n;
    // Suelo de los pueblos (figuras del plano con textura)
    let gp = null;
    if (typeof document !== 'undefined' && getGroundPlan().length) {
        const cv = document.createElement('canvas');
        cv.width = cv.height = n;
        const cx = cv.getContext('2d', { willReadFrequently: true });
        paintGroundPlan(cx, n, 'auto');
        gp = cx.getImageData(0, 0, n, n).data;
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
        const mx = (i + 0.5) * 100 / n, my = (j + 0.5) * 100 / n;
        const vi = Math.min(NV - 1, Math.round(mx * K)), vj = Math.min(NV - 1, Math.round(my * K)), vk = vj * NV + vi;
        const h = heights ? heights[vk] : 0;
        let v = 0;
        if (waterSurf && waterSurf.inland[vk] && h < waterSurf[vk] + 0.3) {
            const lake = bodyCache?.lakes.some(l => mx >= l.box[0] && mx <= l.box[2] && my >= l.box[1] && my <= l.box[3] && inPolygon(l.nodes, mx, my));
            v = lake ? 7 : 6;
        } else if (h <= SEA_LEVEL + 0.2) v = 7;
        else if (roadMask && poiMask) {
            const ri = Math.min(MRES - 1, Math.floor(i * rk)), rj = Math.min(MRES - 1, Math.floor(j * rk)), rm = rj * MRES + ri, rd = roadMask[rm];
            if (rd && poiMask[rm]) {
                if (rd === 2) v = 8;
                else {
                    let edge = false;
                    for (let q = -2; q <= 2 && !edge; q++) if (!roadMask[rj * MRES + Math.min(MRES - 1, Math.max(0, ri + q))] || !roadMask[Math.min(MRES - 1, Math.max(0, rj + q)) * MRES + ri]) edge = true;
                    v = edge ? 10 : 9;
                }
            }
        }
        if (gp && h > SEA_LEVEL + 0.2 && !(waterSurf && waterSurf.inland[vk])) {
            const o = (j * n + i) * 4;
            if (gp[o + 3] >= 128) { const cls = Math.round(gp[o] / 20 * 255 / gp[o + 3]); v = cls >= 1 && cls <= 10 ? cls : 0; }
            if (v === 1 && snowyLawn(mx, my)) v = 3;   // (el césped de los pueblos nevados, nevado)
        }
        auto[j * n + i] = v;
    }
    const old = autoCells;
    autoCells = auto;
    return old;
}
function refreshAutoPaint() {
    if (!paintTex) return;
    const old = computeAutoPaint();
    for (let k = 0; k < autoCells.length; k++) if (old[k] !== autoCells[k] && !paintCells[k]) setTexel(k);
    touchPaint();
}
// Pinta un círculo de radio rm metros en (mx, my) con la textura idx (0 = quitar la pintura). En `before`
// guarda el valor anterior de cada celda cambiada. Devuelve si cambió algo.
export function paintCircle(mx, my, rm, idx, before) {
    const k = PAINT_RES / 100, r = rm / S * k, cx = mx * k, cy = my * k;
    let changed = false;
    for (let j = Math.max(0, Math.floor(cy - r)); j <= Math.min(PAINT_RES - 1, Math.ceil(cy + r)); j++) {
        for (let i = Math.max(0, Math.floor(cx - r)); i <= Math.min(PAINT_RES - 1, Math.ceil(cx + r)); i++) {
            const c = j * PAINT_RES + i;
            if (paintCells[c] === idx || Math.hypot(i + 0.5 - cx, j + 0.5 - cy) > r) continue;
            if (before && !before.has(c)) before.set(c, paintCells[c]);
            paintCells[c] = idx;
            setTexel(c);
            changed = true;
        }
    }
    if (changed) touchPaint();
    return changed;
}
// Remover: deforma los bordes de lo pintado con un ruido suave (cada celda copia la de un vecino según un
// campo de desplazamiento que cambia en cada pasada) y quita la pintura a manchas, más en el centro del
// pincel: bordes irregulares, calvas naturales y menos "pintado a mano"
const vhash = (x, y, s) => { let h = (x * 374761393 + y * 668265263 + s * 2246822519) | 0; h = (h ^ (h >>> 13)) * 1274126177 | 0; return ((h ^ (h >>> 16)) >>> 0) / 4294967295; };
function vnoise(x, y, s) {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = vhash(xi, yi, s), b = vhash(xi + 1, yi, s), c = vhash(xi, yi + 1, s), d = vhash(xi + 1, yi + 1, s);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
let lastStir = 0;
export function stirPaint(mx, my, rm, before) {
    const now = performance.now();
    if (now - lastStir < 90) return false;   // (unas 11 pasadas por segundo al mantener el clic)
    lastStir = now;
    const k = PAINT_RES / 100, r = rm / S * k, cx = mx * k, cy = my * k, reach = Math.max(2, r * 0.22);
    const seed = (Math.random() * 1e6) | 0, sc = 1 / Math.max(3, r * 0.18);
    const i0 = Math.max(0, Math.floor(cx - r)), i1 = Math.min(PAINT_RES - 1, Math.ceil(cx + r));
    const j0 = Math.max(0, Math.floor(cy - r)), j1 = Math.min(PAINT_RES - 1, Math.ceil(cy + r));
    const src = new Map();   // (se leen los valores de antes de esta pasada)
    const at = (i, j) => { i = Math.max(0, Math.min(PAINT_RES - 1, i)); j = Math.max(0, Math.min(PAINT_RES - 1, j)); const c = j * PAINT_RES + i; return src.has(c) ? src.get(c) : paintCells[c]; };
    let changed = false;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(i + 0.5 - cx, j + 0.5 - cy) / r;
        if (d > 1) continue;
        const f = (1 - d * d) * 0.35;   // (fuerza por pasada: se nota poco a poco al mantener)
        const c = j * PAINT_RES + i, old = paintCells[c];
        const ox = (vnoise(i * sc, j * sc, seed) - 0.5) * 2 * reach * f * 2.5, oy = (vnoise(i * sc, j * sc, seed + 7) - 0.5) * 2 * reach * f * 2.5;
        let v = at(Math.round(i + ox), Math.round(j + oy));
        if (v && vnoise(i * sc * 1.7, j * sc * 1.7, seed + 13) > 0.97 - 0.4 * f) v = 0;   // (calvas: vuelve el suelo de siempre)
        if (v === old) continue;
        src.set(c, old);
        if (before && !before.has(c)) before.set(c, old);
        paintCells[c] = v;
        setTexel(c);
        changed = true;
    }
    if (changed) touchPaint();
    return changed;
}
// Deshacer / rehacer: pone los valores de `cells` y devuelve los que había
export function restorePaint(cells) {
    const back = new Map();
    for (const [c, v] of cells) { back.set(c, paintCells[c]); paintCells[c] = v; setTexel(c); }
    touchPaint();
    return back;
}

// Malla del terreno: un vértice por muestra del heightmap (NV×NV), repartida en trozos de
// TERRAIN_CHUNK×TERRAIN_CHUNK celdas para que Three.js descarte los que quedan fuera de cámara (en la
// vista, en el AO y en la sombra). Cada trozo es un THREE.LOD: de lejos se usa una malla con 1 de cada
// 2, 4 u 8 muestras (los triángulos más pequeños que un píxel son lo más caro para la GPU). Un faldón
// vertical en el borde de cada malla tapa las grietas entre trozos de distinto nivel. Normales
// calculadas sobre la malla entera: sin costuras entre trozos.
const TERRAIN_CHUNK = 64; // celdas (100 m)
const TERRAIN_LODS = [[1, 0], [2, 160], [4, 320], [8, 560]]; // [paso en muestras, distancia desde la que se usa (m)]
const SKIRT = 4;          // metros que baja el faldón

// Geometría de un trozo con paso `step`, en coordenadas del mundo (el splat se lee de la posición)
function terrainChunkGeometry(i0, j0, sx, sz, step, normals) {
    const cell = 100 * S / RES, nx = sx / step + 1, nz = sz / step + 1, grid = nx * nz, edge = 2 * (nx + nz) - 4;
    const pos = new Float32Array((grid + edge) * 3), nrm = new Float32Array((grid + edge) * 3), index = [];
    const put = (k, g, dy) => {
        const i = g % NV, j = (g - i) / NV;
        pos[k * 3] = -HALF + i * cell; pos[k * 3 + 1] = heights[g] - dy; pos[k * 3 + 2] = -HALF + j * cell;
        nrm[k * 3] = normals[g * 3]; nrm[k * 3 + 1] = normals[g * 3 + 1]; nrm[k * 3 + 2] = normals[g * 3 + 2];
    };
    for (let r = 0; r < nz; r++) for (let c = 0; c < nx; c++) put(r * nx + c, (j0 + r * step) * NV + i0 + c * step, 0);
    for (let r = 0; r < nz - 1; r++) for (let c = 0; c < nx - 1; c++) {
        const a = r * nx + c, b = a + 1, d = a + nx, e = d + 1;
        index.push(a, d, b, b, d, e);
    }
    // Faldón: recorre el borde y baja cada vértice SKIRT m (caras por los dos lados)
    const ring = [];
    for (let c = 0; c < nx; c++) ring.push(c);
    for (let r = 1; r < nz; r++) ring.push(r * nx + nx - 1);
    for (let c = nx - 2; c >= 0; c--) ring.push((nz - 1) * nx + c);
    for (let r = nz - 2; r > 0; r--) ring.push(r * nx);
    ring.forEach((v, n) => put(grid + n, (j0 + Math.floor(v / nx) * step) * NV + i0 + (v % nx) * step, SKIRT));
    for (let n = 0; n < ring.length; n++) {
        const a = ring[n], b = ring[(n + 1) % ring.length], a2 = grid + n, b2 = grid + (n + 1) % ring.length;
        index.push(a, b, a2, b, b2, a2, a, a2, b, b, a2, b2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    geo.setIndex(index);
    geo.computeBoundingSphere();
    return geo;
}

let terrainChunks = [], terrainNormals = null, overlayTexture = null;
function buildTerrainMesh(layers) {
    terrainChunks = [];
    const full = new THREE.PlaneGeometry(100 * S, 100 * S, NV - 1, NV - 1);
    full.rotateX(-Math.PI / 2);
    const fpos = full.attributes.position;
    for (let k = 0; k < fpos.count; k++) fpos.setY(k, heights[k]);
    full.computeVertexNormals();
    const fnrm = terrainNormals = full.attributes.normal.array;

    buildPaintTextures();
    const mat = createSplatMaterial({
        paint: { weights: paintTex, dirt: paintDirtTex, extra: paintTex2 },
        splat: buildSplatMap(),
        layers,
        size: new THREE.Vector2(100 * S, 100 * S),
        tileMeters: TERRAIN_LAYERS.tileMeters,
        blendDepth: TERRAIN_LAYERS.blendDepth,
        heightBlend: TERRAIN_LAYERS.heightBlend,
        overlay: overlayTexture = buildOverlay(),
        tint: buildTintMap(),
        ao: buildTerrainAO(),
    });
    const terrain = new THREE.Group();
    terrain.name = 'terrain';
    const cell = 100 * S / RES;
    for (let j0 = 0; j0 < RES; j0 += TERRAIN_CHUNK) for (let i0 = 0; i0 < RES; i0 += TERRAIN_CHUNK) {
        const sx = Math.min(TERRAIN_CHUNK, RES - i0), sz = Math.min(TERRAIN_CHUNK, RES - j0);
        // El LOD se coloca en el centro del trozo (desde ahí mide la distancia) y sus mallas se
        // desplazan al revés, así la geometría sigue en coordenadas del mundo
        const lod = new THREE.LOD();
        lod.position.set(-HALF + (i0 + sx / 2) * cell, 0, -HALF + (j0 + sz / 2) * cell);
        for (const [step, dist] of TERRAIN_LODS) {
            if (sx % step || sz % step) continue;
            const mesh = new THREE.Mesh(terrainChunkGeometry(i0, j0, sx, sz, step, fnrm), mat);
            mesh.position.copy(lod.position).negate();
            mesh.receiveShadow = true;
            lod.addLevel(mesh, dist);
            terrainChunks.push({ i0, j0, sx, sz, step, mesh });
        }
        terrain.add(lod);
    }
    full.dispose();
    return terrain;
}

// ---------- Editor de mundo ----------
// El editor cambia `heights` (el mismo array que usan groundAt y compañía) y luego llama a estas
// funciones con la zona tocada, en índices de vértice [i0, i1] × [j0, j1].
export function refreshTerrainShape(i0, j0, i1, j1) {
    const cell = 100 * S / RES, n = terrainNormals;
    const at = (i, j) => heights[Math.max(0, Math.min(RES, j)) * NV + Math.max(0, Math.min(RES, i))];
    for (let j = Math.max(0, j0 - 1); j <= Math.min(RES, j1 + 1); j++) for (let i = Math.max(0, i0 - 1); i <= Math.min(RES, i1 + 1); i++) {
        const x = (at(i - 1, j) - at(i + 1, j)) / (2 * cell), z = (at(i, j - 1) - at(i, j + 1)) / (2 * cell), l = Math.hypot(x, 1, z), g = (j * NV + i) * 3;
        n[g] = x / l; n[g + 1] = 1 / l; n[g + 2] = z / l;
    }
    for (const c of terrainChunks) {
        if (c.i0 > i1 + 1 || c.i0 + c.sx < i0 - 1 || c.j0 > j1 + 1 || c.j0 + c.sz < j0 - 1) continue;
        const geo = terrainChunkGeometry(c.i0, c.j0, c.sx, c.sz, c.step, n), old = c.mesh.geometry;
        c.mesh.geometry = geo;
        old.dispose();
    }
}

// Texturas (roca en las laderas, nieve en lo alto, sombra de los valles): al soltar el pincel
export function refreshTerrainPaint(i0, j0, i1, j1) {
    const k = (SPLAT_RES / RES), pad = 4 * k;
    const clampS = (v) => Math.max(0, Math.min(SPLAT_RES, Math.round(v)));
    paintSplat(clampS(i0 * k - pad), clampS(j0 * k - pad), clampS(i1 * k + pad), clampS(j1 * k + pad));
    splatCtx.texture.needsUpdate = true;
    buildTerrainAO();
}

// Todo el mapa de nuevo (al cambiar el nivel del mar): texturas y la capa del fondo del agua
export function refreshTerrainAll() {
    refreshTerrainPaint(0, 0, RES, RES);
    refreshAutoPaint();   // (el suelo de los pueblos y los fondos, por si han cambiado)
    const fresh = buildOverlay();
    overlayTexture.image = fresh.image;
    overlayTexture.needsUpdate = true;
    fresh.dispose();
}

// ---------- Vegetación y rocas ----------
// Se lee de data/vegetacion.json (posición, rotación y escala de cada ejemplar; ver Vegetation3D.js).
// Si no existe, se genera de forma procedural (layoutVegetation). Los ejemplares son datos puros:
// los usa también la IA para ver y cubrirse.
const VEG_ENV = { toWorldX, toWorldZ, toMapX: (x) => (x + HALF) / S, toMapZ: (z) => (z + HALF) / S, groundAt, half: HALF, isSnow: (mx, my) => biomeAt(mx, my) === BIOME.SNOW, isDesert: (mx, my) => biomeAt(mx, my) === BIOME.SAND };

// Sitios sin vegetación aunque la haya en data/vegetacion.json: dentro del cráter del Socavón (solo
// los árboles que pone Towns3D) y la explanada de la instalación de su borde este
function vegAllowed(x, y) {
    const c = SPOT_COORDS['Socavón Soterrado'];
    if (!c) return true;
    if (Math.hypot(x - c.x, y - c.y) < CRATER.rim + 0.9) return false;
    if (x > c.x + CRATER.rim && x < c.x + CRATER.out + 0.8 && Math.abs(y - c.y) < 2.6) return false;
    return true;
}

async function loadVegetation(isOccupied) {
    const json = await fetchVegetationJSON();
    if (json) {
        const items = itemsFromJSON(json, VEG_ENV);
        for (const k of Object.keys(items)) items[k] = items[k].filter(it => vegAllowed(it[0], it[1]));
        addExtraVegetation(items, isOccupied);
        console.info(`[Vegetación] ${VEGETATION_URL} + extra: ${Object.values(items).reduce((n, l) => n + l.length, 0)} ejemplares`);
        return items;
    }
    console.info(`[Vegetación] Sin ${VEGETATION_URL}: se genera la procedural (exportVegetationJSON() la guarda)`);
    return layoutVegetation(isOccupied);
}

// Más piedras (sobre todo) y árboles repartidos por el mapa, además de los del JSON: siempre los
// mismos (semilla fija), lejos de los que ya hay, de pueblos, carreteras y agua
function addExtraVegetation(items, isOccupied) {
    const rand = mulberry32(90210);
    const CELLG = 1, GN = 100 / CELLG, grid = new Map();
    const key = (x, y) => Math.floor(x / CELLG) * 1000 + Math.floor(y / CELLG);
    const addGrid = (x, y) => { const k = key(x, y); (grid.get(k) || grid.set(k, []).get(k)).push(x, y); };
    for (const list of Object.values(items)) for (const it of list) addGrid(it[0], it[1]);
    const free = (x, y, d) => {
        for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
            const l = grid.get(key(x + a * CELLG, y + b * CELLG));
            if (l) for (let i = 0; i < l.length; i += 2) if (Math.hypot(l[i] - x, l[i + 1] - y) < d) return false;
        }
        return true;
    };
    const ok = (x, y) => {
        if (x < 1 || y < 1 || x > 99 || y > 99) return false;
        const b = biomeAt(x, y);
        if (b === BIOME.WATER || b === BIOME.PAVED || isOccupied(x, y) || roadAt(x, y) || !vegAllowed(x, y)) return false;
        const ws = waterSurfaceAt(x, y);
        if (ws === ws || riverField[maskIdx(x, y)] > 0.05) return false;
        return terrainAt(x, y) >= 0.4;
    };
    const put = (kind, x, y, s0, s1) => {
        const sc = s0 + rand() * (s1 - s0);
        items[kind].push([x, y, groundAt(x, y), sc, sc * (0.8 + rand() * 0.4), sc * (0.85 + rand() * 0.3), 0, rand() * Math.PI * 2, 0]);
        addGrid(x, y);
    };
    let rocks = 0, trees = 0;
    const STEP = 0.5;
    for (let my = 0.5; my < 99.5; my += STEP) for (let mx = 0.5; mx < 99.5; mx += STEP) {
        const x = mx + (rand() - 0.5) * STEP, y = my + (rand() - 0.5) * STEP;
        const r = rand(), r2 = rand();
        if (!ok(x, y)) continue;
        const b = biomeAt(x, y), g = terrainAt(x, y);
        // Piedras: más en montaña, nieve y secano; a veces en grupitos de 2-3
        const pRock = 0.011 + (g > 12 ? 0.012 : 0) + (b === BIOME.DRY || b === BIOME.SNOW || b === BIOME.SAND ? 0.008 : 0);
        if (r < pRock && free(x, y, 0.7)) {
            put('rock', x, y, 0.6, 2.0); rocks++;
            const extra = r2 < 0.35 ? 1 + Math.floor(rand() * 2) : 0;
            for (let e = 0; e < extra; e++) {
                const a = rand() * Math.PI * 2, d = 0.35 + rand() * 0.35, ex = x + Math.cos(a) * d, ey = y + Math.sin(a) * d;
                if (ok(ex, ey) && free(ex, ey, 0.3)) { put('rock', ex, ey, 0.5, 1.2); rocks++; }
            }
            continue;
        }
        // Árboles: algunos más donde ya pega (bosque, pradera, nieve)
        const clump = fbm(x * 0.4 + 11, y * 0.4);
        const pTree = b === BIOME.FOREST ? 0.14 * clump : b === BIOME.SNOW ? 0.06 * clump : b === BIOME.GRASS || b === BIOME.DRY ? 0.03 * clump : 0;
        if (r2 < pTree && free(x, y, 0.9)) {
            if (b === BIOME.SNOW) put('snowPine', x, y, 0.9, 1.4);
            else put(clump > 0.55 ? 'pine' : 'round', x, y, 0.85, 1.4);
            trees++;
        }
    }
    console.info(`[Vegetación] +${rocks} piedras y +${trees} árboles`);
}

// Arbustos grandes para esconderse (caben varios), repartidos por el campo, el bosque, la nieve y los pueblos (siempre en los mismos sitios). No van en el JSON:
// se colocan aquí, sobre el mapa ya editado, donde no estorben a árboles, rocas, calles ni edificios
function addBigBushes(items, towns) {
    const R = 3.4 / S, { isOccupied } = towns;   // (lo que ocupa a escala 1)
    // En los pueblos: entre las casas, sin pisar ninguna pieza ni la calle
    const boxes = new Map(), at = (x, y) => Math.floor(x) + ',' + Math.floor(y);
    for (const l of towns.parts.values()) for (const it of l) {
        const x = VEG_ENV.toMapX(it[0]), y = VEG_ENV.toMapX(it[2]), r = Math.hypot(it[3], it[5]) / 2 / S;
        if (!(it[4] > 0.2) || !(r < 6)) continue;
        for (let j = Math.floor(y - r); j <= Math.floor(y + r); j++) for (let i = Math.floor(x - r); i <= Math.floor(x + r); i++) { const k = i + ',' + j; if (!boxes.has(k)) boxes.set(k, []); boxes.get(k).push([x, y, it[3] / 2 / S, it[5] / 2 / S, Math.cos(it[8] || 0), Math.sin(it[8] || 0)]); }
    }
    const free = (x, y) => {
        for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) for (const [bx, by, hw, hd, co, si] of boxes.get(at(x + a, y + b)) || []) {
            const dx = x - bx, dy = y - by;
            if (Math.hypot(Math.max(0, Math.abs(dx * co - dy * si) - hw), Math.max(0, Math.abs(dx * si + dy * co) - hd)) < R + 0.12) return false;
        }
        for (const r of towns.indoor) if (x > r.x0 - R - 0.25 && x < r.x1 + R + 0.25 && y > r.y0 - R - 0.25 && y < r.y1 + R + 0.25) return false;
        return !groundKind.some(p => p.no && Math.hypot(Math.max(0, Math.abs((x - p.x) * p.co - (y - p.y) * p.si) - p.hw), Math.max(0, Math.abs((x - p.x) * p.si + (y - p.y) * p.co) - p.hd)) < R);
    };
    // (figuras del suelo que no son césped, tierra ni nieve: calles, aceras, plazas, agua)
    const groundKind = getGroundPlan().filter(p => !p.decal && !p.glow).map(p => { const c = new THREE.Color(p.c), h = c.getHSL({}); return { x: p.x, y: p.y, co: Math.cos(p.r || 0), si: Math.sin(p.r || 0), hw: (p.w || 0) / (p.t === 'rect' ? 2 : 1) / S, hd: (p.h || p.w || 0) / (p.t === 'rect' ? 2 : 1) / S, no: !(h.h > 0.17 && h.h < 0.42 && h.s > 0.2) && Math.max(p.w || 0, p.h || 0) < 60 }; });
    const rand = mulberry32(90210), list = items.bush || (items.bush = []), near = new Map(), key = (x, y) => Math.floor(x) + ',' + Math.floor(y);
    for (const l of Object.values(items)) for (const it of l) { const k = key(it[0], it[1]); if (!near.has(k)) near.set(k, []); near.get(k).push(it); }
    const clear = (x, y, d) => { for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const it of near.get(key(x + a, y + b)) || []) if (Math.hypot(it[0] - x, it[1] - y) < d) return false; return true; };
    for (let gy = 2; gy < 98; gy += 2) for (let gx = 2; gx < 98; gx += 2) {
        const go = rand() < 0.55, s = 0.9 + rand() * 0.3, ry = rand() * Math.PI * 2;
        for (let t = 0; t < 8; t++) {
            const x = gx + rand() * 1.8, y = gy + rand() * 1.8;
            if (!go) continue;
            const b = biomeAt(x, y), e = 0.3;
            if (b === BIOME.WATER || b === BIOME.SAND || !vegAllowed(x, y) || !clear(x, y, 0.5)) continue;
            const g = groundAt(x, y), h = [[e, 0], [-e, 0], [0, e], [0, -e]].map(([a, c]) => groundAt(x + a, y + c));
            if (terrainAt(x, y) < 0.6 || Math.max(...h) - Math.min(...h) > 1.6) continue;
            const town = isOccupied(x, y);
            if (town && !free(x, y)) continue;
            let ok = true;
            for (let a = 0; a < 8 && ok; a++) { const u = x + Math.cos(a * Math.PI / 4) * 0.48, v = y + Math.sin(a * Math.PI / 4) * 0.48; ok = isOccupied(u, v) === town && !roadAt(u, v) && !isWaterAt(u, v); }
            if (!ok) continue;
            list.push([x, y, g, s, s * (0.95 + rand() * 0.12), s, 0, ry, 0]);
            break;
        }
    }
    console.info(`[Vegetación] ${list.length} arbustos grandes`);
}

// JSON de la vegetación actual (para guardarlo como data/vegetacion.json y editarlo a mano o con otra herramienta)
export async function exportVegetationJSON() {
    const data = await generateWorldData();
    return stringifyVegetation(itemsToJSON(data.vegetation, VEG_ENV));
}

// Distribución procedural: [mx, my, y, sx, sy, sz, rx, ry, rz] por ejemplar
function layoutVegetation(isOccupied) {
    const rand = mulberry32(1337);
    const items = { pine: [], snowPine: [], round: [], cactus: [], rock: [] };
    const STEP = 0.42;
    for (let my = 0.5; my < 99.5; my += STEP) {
        for (let mx = 0.5; mx < 99.5; mx += STEP) {
            const x = mx + (rand() - 0.5) * STEP, y = my + (rand() - 0.5) * STEP;
            const b = biomeAt(x, y);
            if (b === BIOME.WATER || isOccupied(x, y) || roadAt(x, y)) continue;
            if (!vegAllowed(x, y)) continue;
            const g = terrainAt(x, y);
            if (g < 0.4 || riverField[maskIdx(x, y)] > 0.05) continue;
            const r = rand();
            const clump = fbm(x * 0.4 + 11, y * 0.4); // los árboles se agrupan en manchas
            if (b === BIOME.FOREST && r < 0.5 * clump * 1.6) items[clump > 0.55 ? 'pine' : 'round'].push([x, y, g]);
            else if (b === BIOME.GRASS && r < 0.05 * clump) items.round.push([x, y, g]);
            else if (b === BIOME.DRY && r < 0.035 * clump) items.round.push([x, y, g]);
            else if (b === BIOME.SNOW && r < 0.09 * clump) items.snowPine.push([x, y, g]);
            else if (b === BIOME.SAND && r < 0.02) items.cactus.push([x, y, g]);
            else if (r > 0.994) items.rock.push([x, y, g]);
        }
    }
    // Escala y giro de cada elemento (deterministas)
    const srand = mulberry32(4242);
    const ranges = { pine: [0.9, 1.45], snowPine: [0.9, 1.4], round: [0.8, 1.4], cactus: [0.8, 1.3], rock: [0.7, 2.2] };
    for (const [kind, list] of Object.entries(items)) {
        const [a, b] = ranges[kind];
        list.forEach(it => { const sc = a + srand() * (b - a); it.push(sc, sc * (0.85 + srand() * 0.3), sc, 0, srand() * Math.PI * 2, 0); });
    }
    return items;
}

const copyItems = (items) => Object.fromEntries(Object.entries(items).map(([k, list]) => [k, list.map(it => it.slice(0, 9))]));

// Datos del mundo (relieve, máscaras, distribución de pueblos y vegetación). Se generan una sola
// vez y los comparten la vista 3D y la IA de la simulación (World.js).
let worldData = null;
// Paredes de las montañas sin estrías ni dientes: se alisan un poco (medio metro como mucho) las laderas
// fuertes que no son de ningún pueblo. Cambia `heights`, así que lo ven igual los jugadores, los bots y las balas.
function softenCliffs(isOccupied) {
    const cell = 100 * S / RES, w = new Float32Array(NV * NV), first = heights.slice(), ice = iceMask(), sm = (t) => t * t * (3 - 2 * t);
    for (let j = 2; j < RES - 1; j++) for (let i = 2; i < RES - 1; i++) {
        const k = j * NV + i, s = Math.hypot(heights[k + 1] - heights[k - 1], heights[k + NV] - heights[k - NV]) / (2 * cell);
        if (s < 0.6 || heights[k] < SEA_LEVEL + 1) continue;
        if (ice[k]) continue;   // (los bloques de hielo, con sus cantos)
        const mx = i / K, my = j / K;
        if (isOccupied(mx, my) || roadAt(mx, my) || waterSurf[k] === waterSurf[k]) continue;
        w[k] = sm(Math.min(1, (s - 0.6) / 0.5));
    }
    for (let n = 0; n < 4; n++) {
        const h = heights.slice();
        for (let k = NV; k < w.length - NV; k++) if (w[k]) {
            const avg = (h[k - 1] + h[k + 1] + h[k - NV] + h[k + NV]) / 6 + (h[k - NV - 1] + h[k - NV + 1] + h[k + NV - 1] + h[k + NV + 1]) / 12;
            heights[k] = Math.max(first[k] - 0.5, Math.min(first[k] + 0.5, h[k] + (avg - h[k]) * 0.6 * w[k]));
        }
    }
}

export function generateWorldData() {
    if (!worldData) {
        worldData = (async () => {
            biomes = classifyBiomes(await loadMapPixels(BRES));
            buildMasks(await loadMapPixels(MRES));
            heights = buildHeights(await loadCustomHeightmap());
            waterSurf = buildWaterSurface(heights);
            baseWater = { surf: waterSurf.slice(), inland: waterSurf.inland.slice() };
            // Los pueblos y la vegetación se colocan sobre el relieve base; los cambios del editor van
            // después, así que editar el terreno nunca recoloca nada
            const towns = layoutTowns({ gridY0: GRID_Y0, S, groundAt, terrainAt, toWorldX, toWorldZ, biomeAt, roadAt, isWaterAt, BIOME, mulberry32 });
            let vegetation = await loadVegetation(towns.isOccupied);
            const baseHeights = heights.slice(), baseVegetation = copyItems(vegetation);
            const edits = await loadWorldEdits();
            try { applyItemEdits(edits?.items); } catch (e) { console.warn('[Mundo] Items editados ilegibles:', e); }
            try { applyAreaEdits(edits?.config?.areas); } catch (e) { console.warn('[Mundo] Áreas de ciudades ilegibles:', e); }
            // Casas y objetos movidos, copiados o quitados en el editor
            // (y, aunque no haya cambios, se quitan las paredes dobles de los edificios pegados)
            try { applyElementEdits(towns, edits?.elements); } catch (e) { console.warn('[Mundo] Elementos editados ilegibles:', e); }
            try {
                const delta = await decodeRelief(edits?.relief, NV);
                if (delta) for (let k = 0; k < heights.length; k++) heights[k] += delta[k];
            } catch (e) { console.warn('[Mundo] Relieve editado ilegible:', e); }
            // Ríos y lagos del mapa: en el editor (y en los mundos guardados con él) son ríos y lagos con nodos
            let water = edits?.water;
            if (water?.original || isEditor()) {
                const traced = water?.original ? null : traceOriginalWater();
                const before = heights.slice();
                dropOriginalWater(heights);
                for (let k = 0; k < heights.length; k++) baseHeights[k] += heights[k] - before[k];
                if (traced) water = { original: true, rivers: [...traced.rivers, ...(water?.rivers || [])], lakes: [...traced.lakes, ...(water?.lakes || [])] };
            }
            sculpted = heights.slice();
            setWaterBodies(water);
            const hasBodies = bodyCache.rivers.length + bodyCache.lakes.length > 0 || bodies.original;
            if (hasBodies) recomputeHeights(0, 0, RES, RES);
            fillSnow();
            if (!isEditor()) softenCliffs(towns.isOccupied);   // (el editor trabaja con el relieve tal cual)
            if (edits?.vegetation) {
                vegetation = itemsFromJSON(edits.vegetation, VEG_ENV);
                for (const k of Object.keys(vegetation)) vegetation[k] = vegetation[k].filter(it => vegAllowed(it[0], it[1]));   // (nada en el cráter)
            } else if (edits?.relief || hasBodies) for (const list of Object.values(vegetation)) for (const it of list) it[2] = groundAt(it[0], it[1]);
            try {
                const cells = await decodePaint(edits?.paint, PAINT_RES);
                if (cells) paintCells = cells;
                if (cells && !isEditor()) for (let k = 0; k < cells.length; k++) if (cells[k] === 1 && snowyLawn((k % PAINT_RES + 0.5) * 100 / PAINT_RES, (Math.floor(k / PAINT_RES) + 0.5) * 100 / PAINT_RES)) cells[k] = 3;
            } catch (e) { console.warn('[Mundo] Pintura del terreno ilegible:', e); }
            if (!isEditor()) { snowTrees(vegetation); addBigBushes(vegetation, towns); }
            addTownTrees(vegetation, towns.trees);   // (los de los pueblos, con los modelos del pack)
            // El mar, al final: pueblos y vegetación se han colocado con el nivel original
            const sea = Number.isFinite(edits?.sea) ? edits.sea : BASE_SEA;
            applySeaLevel(sea);
            // (en la partida no salen los árboles y rocas que quedan bajo el agua; el editor los conserva)
            if ((sea > BASE_SEA || hasBodies) && !isEditor()) for (const t of Object.keys(vegetation)) vegetation[t] = vegetation[t].filter(it => terrainAt(it[0], it[1]) > sea - 0.6 && !(bodyWaterAt(it[0], it[1]) - terrainAt(it[0], it[1]) > 0.3));
            // (en el editor, no: allí el terreno y los edificios se mueven)
            const kerbFigs = isEditor() ? null : kerbFigures(getGroundPlan(), towns.indoor);
            kerb = kerbField(kerbFigs);
            return { kerbFigs, gridY0: GRID_Y0, bodyWaterAt, waterSurfaceAt, iceAt, heights, baseHeights, baseVegetation, edits, waterSurf, seaLevel: sea, paintAt, NV, HALF, S, towns, vegetation, vegEnv: VEG_ENV, isOccupied: towns.isOccupied, groundAt, terrainAt, biomeAt, roadAt, isWaterAt, BIOME };
        })();
        worldData.catch(() => { worldData = null; });
    }
    return worldData;
}

// Genera todo el mundo y lo añade a la escena
export async function buildWorld3D(scene) {
    const [data, layers] = await Promise.all([generateWorldData(), loadSplatLayers(TERRAIN_LAYERS.textures)]);
    contact = isEditor() ? null : buildContact(data.towns, data.vegetation);   // (en el editor las cosas se mueven)
    scene.add(buildTerrainMesh(layers));
    // Fondo marino más allá del borde del terreno (si no, se ve el "cuadrado" del mapa bajo el agua)
    const seaFloor = new THREE.Mesh(new THREE.PlaneGeometry(6000, 6000), new THREE.MeshStandardMaterial({ color: SEA_FLOOR, roughness: 1 }));
    seaFloor.rotation.x = -Math.PI / 2;
    seaFloor.position.y = WATER_DEPTH - 0.05;
    scene.add(seaFloor);

    buildTownMeshes(scene, data.towns);
    buildSidewalks(scene, kerb, data.heights, NV);
    const vegetation = new VegetationSystem(scene, data.vegetation, VEG_ENV, await loadDetailModels()); // InstancedMesh + recorte por chunks de 128 m (de cerca, modelos detallados)
    installRenderHooks(scene); // contador de FPS + recorte por distancia de piezas pequeñas
    return { ...data, vegetationSystem: vegetation };
}
