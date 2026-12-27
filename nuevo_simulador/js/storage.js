// Guardado en localStorage con red de seguridad: si un valor no cabe (límite ~5 MB por origen, compartido
// por la carrera, el torneo en curso, el roster...), se guarda COMPRIMIDO (LZ, como LZ-String
// compressToUTF16, MIT). El JSON se comprime ~6-10x. Se intenta siempre primero sin comprimir (rápido).
// Lectura transparente: readJson detecta si el valor está comprimido.

export const MARK = '\u0001z:';

// ---- LZ (compressToUTF16 / decompressFromUTF16) ----

function lzCompressRaw(uncompressed, bitsPerChar, getChar) {
    if (uncompressed == null) return '';
    const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    const dict = {}, toCreate = {};
    let c = '', wc = '', w = '', enlargeIn = 2, dictSize = 3, numBits = 2;
    const data = [];
    let val = 0, pos = 0;

    const writeBit = (bit) => {
        val = (val << 1) | bit;
        if (pos === bitsPerChar - 1) { pos = 0; data.push(getChar(val)); val = 0; } else pos++;
    };
    const writeBits = (value, n) => { for (let i = 0; i < n; i++) { writeBit(value & 1); value >>= 1; } };
    const grow = () => { enlargeIn--; if (enlargeIn === 0) { enlargeIn = Math.pow(2, numBits); numBits++; } };
    const emitW = () => {
        if (has(toCreate, w)) {
            if (w.charCodeAt(0) < 256) {
                writeBits(0, numBits);
                writeBits(w.charCodeAt(0), 8);
            } else {
                writeBits(1, numBits);
                writeBits(w.charCodeAt(0), 16);
            }
            grow();
            delete toCreate[w];
        } else {
            writeBits(dict[w], numBits);
        }
        grow();
    };

    for (let ii = 0; ii < uncompressed.length; ii++) {
        c = uncompressed.charAt(ii);
        if (!has(dict, c)) { dict[c] = dictSize++; toCreate[c] = true; }
        wc = w + c;
        if (has(dict, wc)) {
            w = wc;
        } else {
            emitW();
            dict[wc] = dictSize++;
            w = String(c);
        }
    }
    if (w !== '') emitW();
    writeBits(2, numBits); // fin del flujo
    // vaciar el último carácter
    while (true) {
        val = val << 1;
        if (pos === bitsPerChar - 1) { data.push(getChar(val)); break; } else pos++;
    }
    return data.join('');
}

function lzDecompressRaw(length, resetValue, getNext, max = Infinity) {
    const dictionary = [];
    let enlargeIn = 4, dictSize = 4, numBits = 3, entry = '', w, c, bits, power, maxpower, resb;
    const result = [];
    const data = { val: getNext(0), position: resetValue, index: 1 };
    for (let i = 0; i < 3; i++) dictionary[i] = i;

    const readBits = (n) => {
        let b = 0; maxpower = Math.pow(2, n); power = 1;
        while (power !== maxpower) {
            resb = data.val & data.position;
            data.position >>= 1;
            if (data.position === 0) { data.position = resetValue; data.val = getNext(data.index++); }
            b |= (resb > 0 ? 1 : 0) * power;
            power <<= 1;
        }
        return b;
    };

    switch (bits = readBits(2)) {
        case 0: c = String.fromCharCode(readBits(8)); break;
        case 1: c = String.fromCharCode(readBits(16)); break;
        case 2: return '';
    }
    dictionary[3] = c; w = c; result.push(c);
    let size = c.length;
    while (true) {
        if (data.index > length) return '';
        switch (c = readBits(numBits)) {
            case 0: dictionary[dictSize++] = String.fromCharCode(readBits(8)); c = dictSize - 1; enlargeIn--; break;
            case 1: dictionary[dictSize++] = String.fromCharCode(readBits(16)); c = dictSize - 1; enlargeIn--; break;
            case 2: return result.join('');
        }
        if (enlargeIn === 0) { enlargeIn = Math.pow(2, numBits); numBits++; }
        if (dictionary[c]) entry = dictionary[c];
        else if (c === dictSize) entry = w + w.charAt(0);
        else return null;
        result.push(entry);
        if ((size += entry.length) >= max) return result.join('');   // (solo el principio)
        dictionary[dictSize++] = w + entry.charAt(0);
        enlargeIn--;
        w = entry;
        if (enlargeIn === 0) { enlargeIn = Math.pow(2, numBits); numBits++; }
    }
}

export function lzCompress(str) {
    return lzCompressRaw(str, 15, (a) => String.fromCharCode(a + 32)) + ' ';
}

export function lzDecompress(str, max = Infinity) {
    if (str == null || str === '') return '';
    return lzDecompressRaw(str.length, 16384, (i) => str.charCodeAt(i) - 32, max);
}

// ---- Deflate del navegador (para lo muy grande) ----
// Un torneo de cientos de jugadores son decenas de MB: con LZ tarda muchos segundos y así, uno o dos. Comprimir es
// asíncrono (solo desde checkpointWorker.js); leerlo es inmediato, con el descompresor de abajo.
// Formato: MARK_Z + bytes sin comprimir + ':' + los comprimidos, de 15 en 15 bits por carácter
export const MARK_Z = '\u0001d:';

export async function deflatePack(str) {
    const raw = new TextEncoder().encode(str);
    const z = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    const n = Math.ceil(z.length * 8 / 15), codes = new Uint16Array(n);
    let acc = 0, bits = 0, k = 0;
    for (let i = 0; i < z.length; i++) {
        acc |= z[i] << bits; bits += 8;
        if (bits >= 15) { codes[k++] = (acc & 32767) + 32; acc >>>= 15; bits -= 15; }
    }
    if (bits > 0) codes[k++] = (acc & 32767) + 32;
    const parts = [MARK_Z + raw.length + ':'];
    for (let i = 0; i < k; i += 8192) parts.push(String.fromCharCode.apply(null, codes.subarray(i, Math.min(k, i + 8192))));
    return parts.join('');
}

// max: solo los primeros bytes (basta con el principio del texto guardado)
export function deflateUnpack(str, max = Infinity) {
    const at = str.indexOf(':', MARK_Z.length), size = Math.min(max, Number(str.slice(MARK_Z.length, at)));
    const n = str.length - at - 1, z = new Uint8Array(Math.ceil(n * 15 / 8) + 4);
    let acc = 0, bits = 0, k = 0;
    for (let i = 0; i < n; i++) {
        acc |= (str.charCodeAt(at + 1 + i) - 32) << bits; bits += 15;
        while (bits >= 8) { z[k++] = acc & 255; acc >>>= 8; bits -= 8; }
    }
    if (bits > 0) z[k++] = acc & 255;
    return new TextDecoder().decode(inflate(z, size));
}

const LEN = [], DIST = [];      // [base, bits de más] de cada código de largo y de distancia
for (let i = 0, b = 3; i < 28; i++) { const x = i < 8 ? 0 : (i >> 2) - 1; LEN.push([b, x]); b += 1 << x; }
LEN.push([258, 0]);
for (let i = 0, b = 1; i < 30; i++) { const x = i < 4 ? 0 : (i >> 1) - 1; DIST.push([b, x]); b += 1 << x; }
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

// Tabla de 15 bits: los próximos bits -> símbolo << 4 | cuántos ocupa
function table(lens) {
    const count = new Uint16Array(16), next = new Uint16Array(16), t = new Uint16Array(32768);
    for (const l of lens) count[l]++;
    count[0] = 0;
    for (let i = 1, c = 0; i < 16; i++) { c = (c + count[i - 1]) << 1; next[i] = c; }
    lens.forEach((l, sym) => {
        if (!l) return;
        let c = next[l]++, r = 0;
        for (let i = 0; i < l; i++) { r = r << 1 | (c & 1); c >>= 1; }
        for (let j = r; j < 32768; j += 1 << l) t[j] = sym << 4 | l;
    });
    return t;
}
let fixed = null;
function inflate(z, size) {
    const out = new Uint8Array(size);
    let p = 0, acc = 0, bits = 0, o = 0;
    const need = (n) => { while (bits < n) { acc |= (z[p++] || 0) << bits; bits += 8; } };
    const take = (n) => { if (!n) return 0; need(n); const v = acc & ((1 << n) - 1); acc >>>= n; bits -= n; return v; };
    const sym = (t) => { need(15); const e = t[acc & 32767], l = e & 15; if (!l) throw new Error('Guardado dañado'); acc >>>= l; bits -= l; return e >> 4; };
    for (let last = 0; !last && o < size;) {
        last = take(1);
        const type = take(2);
        if (type === 0) {
            take(bits & 7);
            const n = take(8) | take(8) << 8;
            take(8); take(8);
            for (let i = 0; i < n && o < size; i++) out[o++] = take(8);
            continue;
        }
        let lit, dist;
        if (type === 1) {
            fixed = fixed || [table(Array.from({ length: 288 }, (_, i) => i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8)), table(new Array(30).fill(5))];
            [lit, dist] = fixed;
        } else if (type === 2) {
            const nl = take(5) + 257, nd = take(5) + 1, nc = take(4) + 4, cl = new Array(19).fill(0), lens = [];
            for (let i = 0; i < nc; i++) cl[ORDER[i]] = take(3);
            const ct = table(cl);
            while (lens.length < nl + nd) {
                const s = sym(ct);
                if (s < 16) lens.push(s);
                else { const v = s === 16 ? lens[lens.length - 1] : 0; for (let r = s === 16 ? 3 + take(2) : s === 17 ? 3 + take(3) : 11 + take(7); r > 0; r--) lens.push(v); }
            }
            lit = table(lens.slice(0, nl)); dist = table(lens.slice(nl));
        } else throw new Error('Guardado dañado');
        while (o < size) {
            const s = sym(lit);
            if (s < 256) { out[o++] = s; continue; }
            if (s === 256) break;
            const [lb, lx] = LEN[s - 257], n = lb + take(lx), [db, dx] = DIST[sym(dist)], d = db + take(dx);
            for (let i = 0; i < n && o < size; i++, o++) out[o] = out[o - d];
        }
    }
    return out;
}

// ---- API ----

// El texto de un valor guardado, esté como esté (max: solo el principio)
const unpackValue = (v, max = Infinity) => v.startsWith(MARK_Z) ? deflateUnpack(v, max) : v.startsWith(MARK) ? lzDecompress(v.slice(MARK.length), max) : v.slice(0, max);

// Guarda un objeto como JSON. Devuelve { ok, mode: 'raw' | 'lz' }.
export function writeJson(key, obj) {
    const raw = typeof obj === 'string' ? obj : JSON.stringify(obj);
    try { localStorage.setItem(key, raw); return { ok: true, mode: 'raw' }; } catch (e) { /* sin sitio: se comprime */ }
    try { localStorage.setItem(key, MARK + lzCompress(raw)); return { ok: true, mode: 'lz' }; } catch (e) { /* sigue sin caber */ }
    return { ok: false, mode: null };
}

// Lee un objeto guardado con writeJson (o con setItem(JSON.stringify) a secas). null si no hay / está roto.
export function readJson(key) {
    try {
        const v = localStorage.getItem(key);
        if (v == null) return null;
        return JSON.parse(unpackValue(v));
    } catch (e) {
        return null;
    }
}

// Del torneo guardado, solo lo que miran los menús: { savedAt, careerEventId }, o null si no hay. Entero puede pesar
// decenas de MB y descomprimirlo congela la pantalla: se lee solo el principio (main.js lo escribe con eso delante)
export function peekTournament(key = 'stf_last_tournament') {
    try {
        const v = localStorage.getItem(key);
        if (v == null) return null;
        const head = unpackValue(v.slice(0, 6000), 300);
        const m = /^\{"savedAt":(\d+),"state":\{"careerEventId":(null|"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?)/.exec(head);
        if (m) return { savedAt: Number(m[1]), careerEventId: JSON.parse(m[2]) };
        const o = readJson(key);      // (escrito de otra forma: entero)
        return o ? { savedAt: o.savedAt, careerEventId: o.state?.careerEventId ?? null } : null;
    } catch (e) { return null; }
}

// Qué ocupa el almacenamiento (KB por clave), para avisar al usuario cuando no cabe algo
export function storageReport() {
    const out = {};
    try {
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            out[k] = Math.round(((localStorage.getItem(k) || '').length + k.length) * 2 / 1024);
        }
    } catch (e) { /* ignore */ }
    return out;
}
