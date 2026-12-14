// Junta un glTF de varios archivos (scene.gltf + scene.bin + texturas, como los que se descargan de
// muchas webs) en un solo .glb (ArrayBuffer), sin tocar el contenido. files: File[] (de un <input>
// normal o de uno de carpeta: se buscan por su ruta relativa o por el nombre).
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', ktx2: 'image/ktx2' };
const pad4 = (n) => (n + 3) & ~3;

function findFile(files, uri) {
    const want = decodeURIComponent(uri).replace(/\\/g, '/').replace(/^\.\//, '').toLowerCase();
    const base = want.split('/').pop();
    const rel = (f) => (f.webkitRelativePath || f.name).replace(/\\/g, '/').toLowerCase();
    return files.find(f => rel(f).endsWith('/' + want) || rel(f) === want) || files.find(f => f.name.toLowerCase() === base) || null;
}
const dataUri = (uri) => {
    const m = /^data:[^;,]*(;base64)?,(.*)$/.exec(uri);
    if (!m) return null;
    if (!m[1]) return new TextEncoder().encode(decodeURIComponent(m[2]));
    const bin = atob(m[2]), out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
};
async function bytesOf(files, uri, what) {
    const d = dataUri(uri);
    if (d) return d;
    const f = findFile(files, uri);
    if (!f) throw new Error(`Falta el archivo «${decodeURIComponent(uri)}» (${what}): súbelo junto al .gltf o sube la carpeta entera`);
    return new Uint8Array(await f.arrayBuffer());
}

// ¿Hace falta empaquetar? (hay un .gltf entre los archivos)
export const gltfOf = (files) => files.find(f => /\.gltf$/i.test(f.name)) || null;

export async function packGltf(files) {
    const main = gltfOf(files);
    if (!main) throw new Error('No hay ningún .gltf');
    const json = JSON.parse(await main.text());
    const chunks = [];
    let offset = 0;
    const add = (bytes) => { const at = offset; chunks.push(bytes); offset = pad4(offset + bytes.byteLength); return at; };
    // Buffers -> un único buffer binario (cada uno empieza alineado a 4)
    const starts = [];
    for (const [i, b] of (json.buffers || []).entries()) {
        const bytes = b.uri ? await bytesOf(files, b.uri, 'datos') : new Uint8Array(0);
        if (!b.uri && i > 0) throw new Error('Buffer sin archivo');
        starts.push(add(bytes.subarray(0, b.byteLength ?? bytes.byteLength)));
    }
    for (const bv of json.bufferViews || []) { bv.byteOffset = (bv.byteOffset || 0) + starts[bv.buffer]; bv.buffer = 0; }
    // Imágenes con archivo -> dentro del buffer
    json.bufferViews = json.bufferViews || [];
    for (const img of json.images || []) {
        if (!img.uri) continue;
        const bytes = await bytesOf(files, img.uri, 'textura');
        const ext = (img.uri.split('?')[0].split('.').pop() || '').toLowerCase();
        img.mimeType = img.mimeType || MIME[ext] || 'image/png';
        img.bufferView = json.bufferViews.push({ buffer: 0, byteOffset: add(bytes), byteLength: bytes.byteLength }) - 1;
        delete img.uri;
    }
    json.buffers = [{ byteLength: offset }];
    // GLB: cabecera + JSON + BIN
    const js = new TextEncoder().encode(JSON.stringify(json));
    const jsLen = pad4(js.byteLength), binLen = pad4(offset);
    const out = new Uint8Array(12 + 8 + jsLen + 8 + binLen), dv = new DataView(out.buffer);
    dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.byteLength, true);
    dv.setUint32(12, jsLen, true); dv.setUint32(16, 0x4E4F534A, true);
    out.fill(0x20, 20, 20 + jsLen); out.set(js, 20);
    const b0 = 20 + jsLen;
    dv.setUint32(b0, binLen, true); dv.setUint32(b0 + 4, 0x004E4942, true);
    let p = b0 + 8;
    for (const c of chunks) { out.set(c, p); p += pad4(c.byteLength); }
    return out.buffer;
}
