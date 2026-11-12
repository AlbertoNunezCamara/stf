// Importador de heightmaps de 16 bits + material de splat mapping RGBA (hierba, roca, nieve, arena).
// Genérico: funciona con cualquier heightmap compatible, no depende del mapa del juego.
//
// Formatos de heightmap:
//  - PNG en escala de grises (o RGB/RGBA: se usa el canal R) de 1, 2, 4, 8 o 16 bits. Se decodifica a mano
//    porque el canvas del navegador reduce los PNG de 16 bits a 8 (se perdería precisión → escalones).
//  - RAW / R16: uint16 sin cabecera (little-endian por defecto). Si no se indica el ancho se asume cuadrado.
// Splat map: un PNG RGBA (R hierba, G roca, B nieve, A arena), o hasta 4 máscaras en escala de grises
// (una por material). Si no hay splat, se genera a partir de pendiente y altura.
//
// Uso:
//   const terrain = await loadHeightmapTerrain({ heightmap: fileOUrl, splat: fileOUrl, size: 800, heightScale: 120 });
//   scene.add(terrain.mesh);  terrain.heightAt(x, z) → altura en mundo
import * as THREE from 'three';
import { createSplatMaterial, createProceduralLayers } from './SplatMaterial.js';

// ---------- Lectura de fuentes ----------
async function toBuffer(src) {
    if (src instanceof ArrayBuffer) return src;
    if (ArrayBuffer.isView(src)) return src.buffer.slice(src.byteOffset, src.byteOffset + src.byteLength);
    if (src instanceof Blob) return src.arrayBuffer();
    if (typeof src === 'string') {
        const r = await fetch(src);
        if (!r.ok) throw new Error(`No se pudo cargar ${src} (${r.status})`);
        return r.arrayBuffer();
    }
    throw new Error('Fuente no soportada (usa File/Blob, ArrayBuffer o URL)');
}

const isPNG = (b) => b.byteLength > 8 && new Uint8Array(b, 0, 8).every((v, i) => v === [137, 80, 78, 71, 13, 10, 26, 10][i]);

// ---------- Decodificador PNG (sin entrelazado; gris, gris+alfa, RGB, RGBA; 1-16 bits) ----------
async function inflate(bytes) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function decodePNG(buffer) {
    const dv = new DataView(buffer), u8 = new Uint8Array(buffer);
    let p = 8, width = 0, height = 0, depth = 0, colorType = 0, interlace = 0;
    const idat = [];
    while (p + 8 <= u8.length) {
        const len = dv.getUint32(p), type = String.fromCharCode(...u8.subarray(p + 4, p + 8));
        const data = u8.subarray(p + 8, p + 8 + len);
        if (type === 'IHDR') {
            width = dv.getUint32(p + 8); height = dv.getUint32(p + 12);
            depth = u8[p + 16]; colorType = u8[p + 17]; interlace = u8[p + 20];
        } else if (type === 'IDAT') idat.push(data);
        else if (type === 'IEND') break;
        p += 12 + len;
    }
    const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
    if (!channels) throw new Error(`PNG con tipo de color ${colorType} no soportado (usa gris, RGB o RGBA)`);
    if (interlace) throw new Error('PNG entrelazado no soportado');

    const raw = await inflate(new Uint8Array(await new Blob(idat).arrayBuffer()));
    const bpp = Math.max(1, (channels * depth) >> 3);          // bytes por píxel (para los filtros)
    const stride = Math.ceil(width * channels * depth / 8);
    const img = new Uint8Array(stride * height);
    // Deshacer los filtros por fila (None, Sub, Up, Average, Paeth)
    for (let y = 0; y < height; y++) {
        const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, row = y * stride, prev = row - stride;
        for (let x = 0; x < stride; x++) {
            const a = x >= bpp ? img[row + x - bpp] : 0, b = y ? img[prev + x] : 0, c = y && x >= bpp ? img[prev + x - bpp] : 0;
            let v = raw[src + x];
            if (f === 1) v += a;
            else if (f === 2) v += b;
            else if (f === 3) v += (a + b) >> 1;
            else if (f === 4) { const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
            img[row + x] = v;
        }
    }
    // Muestras normalizadas 0..1
    const n = width * height * channels, out = new Float32Array(n), max = (1 << depth) - 1;
    if (depth === 16) for (let i = 0; i < n; i++) {
        const y = Math.floor(i / (width * channels)), o = y * stride + (i - y * width * channels) * 2;
        out[i] = (img[o] << 8 | img[o + 1]) / 65535;
    } else if (depth === 8) for (let i = 0; i < n; i++) {
        const y = Math.floor(i / (width * channels));
        out[i] = img[y * stride + i - y * width * channels] / 255;
    } else for (let i = 0; i < n; i++) { // 1, 2 o 4 bits (solo gris)
        const y = Math.floor(i / width), x = i - y * width, bit = x * depth;
        out[i] = (img[y * stride + (bit >> 3)] >> (8 - depth - (bit & 7)) & max) / max;
    }
    return { width, height, channels, depth, data: out };
}

// ---------- Heightmap ----------
// Devuelve { width, height, data: Float32Array (0..1, fila 0 = norte) }
export async function decodeHeightmap(src, { width, height, littleEndian = true } = {}) {
    const buf = await toBuffer(src);
    if (isPNG(buf)) {
        const png = await decodePNG(buf);
        const data = new Float32Array(png.width * png.height);
        for (let k = 0; k < data.length; k++) data[k] = png.data[k * png.channels];
        return { width: png.width, height: png.height, depth: png.depth, data };
    }
    // RAW / R16
    if (buf.byteLength % 2) throw new Error('RAW de 16 bits con tamaño impar');
    const count = buf.byteLength / 2;
    if (!width) {
        width = height || Math.round(Math.sqrt(count));
        if (width * width !== count && !height) throw new Error(`RAW de ${count} muestras no es cuadrado: indica width/height`);
    }
    height = height || count / width;
    if (width * height !== count || !Number.isInteger(height)) throw new Error(`RAW de ${count} muestras no encaja con ${width}×${height}`);
    const dv = new DataView(buf), data = new Float32Array(count);
    for (let k = 0; k < count; k++) data[k] = dv.getUint16(k * 2, littleEndian) / 65535;
    return { width, height, depth: 16, data };
}

// ---------- Splat map ----------
// Canales RGBA 0..1 de una imagen. PNG con el decodificador propio (canal alfa exacto, sin
// premultiplicar); otros formatos (JPG/WebP) con el navegador.
async function decodeImageRGBA(src) {
    const buf = await toBuffer(src);
    if (isPNG(buf)) {
        const png = await decodePNG(buf), n = png.width * png.height, out = new Float32Array(n * 4);
        for (let k = 0; k < n; k++) {
            const s = k * png.channels, o = k * 4;
            if (png.channels <= 2) { out[o] = out[o + 1] = out[o + 2] = png.data[s]; out[o + 3] = png.channels === 2 ? png.data[s + 1] : 1; }
            else { out[o] = png.data[s]; out[o + 1] = png.data[s + 1]; out[o + 2] = png.data[s + 2]; out[o + 3] = png.channels === 4 ? png.data[s + 3] : 1; }
        }
        return { width: png.width, height: png.height, data: out, hasAlpha: png.channels === 2 || png.channels === 4 };
    }
    const bmp = await createImageBitmap(new Blob([buf]), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const c = document.createElement('canvas');
    c.width = bmp.width; c.height = bmp.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(bmp, 0, 0);
    const d = ctx.getImageData(0, 0, c.width, c.height).data, out = new Float32Array(d.length);
    for (let i = 0; i < d.length; i++) out[i] = d[i] / 255;
    return { width: c.width, height: c.height, data: out, hasAlpha: true };
}

// Splat a partir de un RGBA o de 4 máscaras sueltas [hierba, roca, nieve, arena] (null = vacía).
// Sin alfa (RGB), la arena es lo que falta para sumar 1. Los pesos se normalizan.
export async function decodeSplat(src) {
    let width, height, w;
    if (Array.isArray(src)) {
        const masks = await Promise.all(src.slice(0, 4).map(m => m ? decodeImageRGBA(m) : null));
        const first = masks.find(Boolean);
        if (!first) throw new Error('Ninguna máscara de splat');
        ({ width, height } = first);
        w = new Float32Array(width * height * 4);
        masks.forEach((m, c) => {
            if (!m) return;
            if (m.width !== width || m.height !== height) throw new Error('Las máscaras de splat deben tener el mismo tamaño');
            for (let k = 0; k < width * height; k++) w[k * 4 + c] = m.data[k * 4];
        });
    } else {
        const img = await decodeImageRGBA(src);
        ({ width, height } = img);
        w = img.data;
        if (!img.hasAlpha) for (let k = 0; k < width * height; k++) w[k * 4 + 3] = Math.max(0, 1 - w[k * 4] - w[k * 4 + 1] - w[k * 4 + 2]);
    }
    return { width, height, data: normalizeWeights(w) };
}

function normalizeWeights(w) {
    for (let k = 0; k < w.length; k += 4) {
        const s = w[k] + w[k + 1] + w[k + 2] + w[k + 3];
        if (s > 1e-4) { w[k] /= s; w[k + 1] /= s; w[k + 2] /= s; w[k + 3] /= s; } else w[k] = 1; // sin datos → hierba
    }
    return w;
}

const smoothstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// Splat automático: roca en pendientes, nieve en lo alto, arena cerca del nivel del agua, hierba el resto
export function splatFromHeights(hm, { cell, heightScale, baseHeight = 0, seaLevel = 0, snowLine = 0.75, rockSlope = 0.8 }) {
    const { width: W, height: H, data } = hm, w = new Float32Array(W * H * 4);
    const h = (i, j) => baseHeight + data[Math.min(H - 1, Math.max(0, j)) * W + Math.min(W - 1, Math.max(0, i))] * heightScale;
    const top = baseHeight + heightScale;
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
        const y = h(i, j), slope = Math.hypot(h(i + 1, j) - h(i - 1, j), h(i, j + 1) - h(i, j - 1)) / (2 * cell);
        const rock = smoothstep(rockSlope * 0.7, rockSlope * 1.3, slope);
        const snow = smoothstep(snowLine - 0.06, snowLine + 0.06, (y - baseHeight) / (top - baseHeight)) * (1 - rock * 0.7);
        const sand = smoothstep(seaLevel + heightScale * 0.02, seaLevel, y) * (1 - rock) * (1 - snow);
        const o = (j * W + i) * 4;
        w[o] = Math.max(0, 1 - rock - snow - sand); w[o + 1] = rock; w[o + 2] = snow; w[o + 3] = sand;
    }
    return { width: W, height: H, data: normalizeWeights(w) };
}

// DataTexture RGBA8 del splat. Las filas se invierten: la fila 0 de la imagen (norte, -Z) queda en v = 1.
function splatTexture({ width: W, height: H, data }) {
    const out = new Uint8Array(W * H * 4);
    for (let j = 0; j < H; j++) {
        const src = j * W * 4, dst = (H - 1 - j) * W * 4;
        for (let x = 0; x < W * 4; x++) out[dst + x] = Math.round(data[src + x] * 255);
    }
    const t = new THREE.DataTexture(out, W, H, THREE.RGBAFormat);
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    return t;
}

// ---------- Material ----------
let sharedLayers = null;

// ---------- Malla ----------
// Un vértice por muestra del heightmap (W×H; `step` > 1 diezma heightmaps enormes), repartido en trozos
// de CHUNK×CHUNK celdas (cada uno un PlaneGeometry). Así Three.js descarta los trozos fuera de cámara y
// dibuja los cercanos primero (menos píxeles sombreados dos veces). Los bordes comparten alturas y
// normales, así que no hay costuras.
const CHUNK = 128;

// colors: multiplicador por capa [hierba, roca, nieve, arena] (sRGB); layers: texturas de SplatMaterial.js
export function buildHeightmapTerrain(hm, splat, { size = 800, sizeZ, heightScale = 100, baseHeight = 0, step = 1, colors, layers, tileMeters, blendDepth, seaLevel, snowLine, rockSlope } = {}) {
    const W = hm.width, H = hm.height;
    const sx = size, sz = sizeZ ?? size * (H - 1) / (W - 1);
    const cx = sx / (W - 1), cz = sz / (H - 1);
    const nx = Math.floor((W - 1) / step) + 1, nz = Math.floor((H - 1) / step) + 1; // vértices por lado
    const hAt = (i, j) => baseHeight + hm.data[Math.min(H - 1, Math.max(0, j)) * W + Math.min(W - 1, Math.max(0, i))] * heightScale;

    splat ??= splatFromHeights(hm, { cell: cx, heightScale, baseHeight, seaLevel: seaLevel ?? baseHeight, snowLine, rockSlope });
    layers ??= (sharedLayers ??= createProceduralLayers());
    const mat = createSplatMaterial({ splat: splatTexture(splat), layers, size: new THREE.Vector2(sx, sz), colors, tileMeters, blendDepth, vertexAligned: true });

    const mesh = new THREE.Group();
    mesh.name = 'heightmapTerrain';
    for (let r0 = 0; r0 < nz - 1; r0 += CHUNK) for (let c0 = 0; c0 < nx - 1; c0 += CHUNK) {
        const segX = Math.min(CHUNK, nx - 1 - c0), segZ = Math.min(CHUNK, nz - 1 - r0);
        const geo = new THREE.PlaneGeometry(segX * step * cx, segZ * step * cz, segX, segZ);
        geo.rotateX(-Math.PI / 2);   // fila 0 del plano = -Z = fila 0 de la imagen (norte)
        geo.translate(-sx / 2 + (c0 + segX / 2) * step * cx, 0, -sz / 2 + (r0 + segZ / 2) * step * cz);
        const pos = geo.attributes.position.array, nrm = geo.attributes.normal.array;
        // Alturas y normales directamente del heightmap (diferencias centradas)
        for (let r = 0, k = 0; r <= segZ; r++) for (let c = 0; c <= segX; c++, k++) {
            const i = (c0 + c) * step, j = (r0 + r) * step;
            pos[k * 3 + 1] = hAt(i, j);
            const dx = (hAt(i + step, j) - hAt(i - step, j)) / (2 * step * cx);
            const dz = (hAt(i, j + step) - hAt(i, j - step)) / (2 * step * cz);
            const l = Math.hypot(dx, 1, dz);
            nrm[k * 3] = -dx / l; nrm[k * 3 + 1] = 1 / l; nrm[k * 3 + 2] = -dz / l;
        }
        geo.computeBoundingBox();
        geo.computeBoundingSphere();
        const m = new THREE.Mesh(geo, mat);
        m.receiveShadow = true;
        m.matrixAutoUpdate = false;
        mesh.add(m);
    }

    // Altura bilineal en coordenadas locales del plano (x, z centrados en 0)
    const heightAt = (x, z) => {
        const u = Math.max(0, Math.min(W - 1.0001, (x / sx + 0.5) * (W - 1)));
        const v = Math.max(0, Math.min(H - 1.0001, (z / sz + 0.5) * (H - 1)));
        const i = Math.floor(u), j = Math.floor(v), fx = u - i, fy = v - j;
        return (hAt(i, j) * (1 - fx) + hAt(i + 1, j) * fx) * (1 - fy) + (hAt(i, j + 1) * (1 - fx) + hAt(i + 1, j + 1) * fx) * fy;
    };
    return { mesh, heightAt, width: W, height: H, sizeX: sx, sizeZ: sz };
}

// Todo en uno: heightmap (PNG16 / RAW) + splat RGBA o máscaras [hierba, roca, nieve, arena] (opcional)
export async function loadHeightmapTerrain({ heightmap, splat, raw, ...opts }) {
    const [hm, sp] = await Promise.all([decodeHeightmap(heightmap, raw), splat ? decodeSplat(splat) : null]);
    return buildHeightmapTerrain(hm, sp, opts);
}
