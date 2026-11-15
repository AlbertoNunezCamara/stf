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

function lzDecompressRaw(length, resetValue, getNext) {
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
        dictionary[dictSize++] = w + entry.charAt(0);
        enlargeIn--;
        w = entry;
        if (enlargeIn === 0) { enlargeIn = Math.pow(2, numBits); numBits++; }
    }
}

export function lzCompress(str) {
    return lzCompressRaw(str, 15, (a) => String.fromCharCode(a + 32)) + ' ';
}

export function lzDecompress(str) {
    if (str == null || str === '') return '';
    return lzDecompressRaw(str.length, 16384, (i) => str.charCodeAt(i) - 32);
}

// ---- API ----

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
        return JSON.parse(v.startsWith(MARK) ? lzDecompress(v.slice(MARK.length)) : v);
    } catch (e) {
        return null;
    }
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
