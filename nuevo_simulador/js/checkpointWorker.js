// Worker del checkpoint del torneo (main.js): comprime con LZ fuera del hilo principal, para que
// guardar un torneo grande (que no cabe en localStorage sin comprimir) no congele la pantalla.
// Recibe { seq, raw } y devuelve { seq, packed } (packed ya lleva la marca de storage.js, así
// que readJson lo lee igual que lo guardado con writeJson).
import { lzCompress, MARK } from './storage.js';

self.onmessage = (e) => {
    const { seq, raw } = e.data;
    try {
        self.postMessage({ seq, packed: MARK + lzCompress(raw) });
    } catch (err) {
        self.postMessage({ seq, error: String(err && err.message || err) });
    }
};
