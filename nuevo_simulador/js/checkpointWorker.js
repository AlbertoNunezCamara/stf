// Worker del checkpoint del torneo (main.js): comprime fuera del hilo principal, para que guardar un torneo grande
// (que no cabe en localStorage sin comprimir) no congele la pantalla. Recibe { seq, raw } y devuelve { seq, packed }
// (packed ya lleva la marca de storage.js, así que readJson lo lee igual que lo guardado con writeJson).
// Con el deflate del navegador; en los que no lo tienen, con LZ (más lento).
import { lzCompress, deflatePack, MARK } from './storage.js';

self.onmessage = async (e) => {
    const { seq, raw } = e.data;
    try {
        let packed = null;
        try { packed = await deflatePack(raw); } catch (err) { packed = MARK + lzCompress(raw); }
        self.postMessage({ seq, packed });
    } catch (err) {
        self.postMessage({ seq, error: String(err && err.message || err) });
    }
};
