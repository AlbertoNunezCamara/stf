// Cambios hechos con el editor de mundo (editor.html) sobre el mapa base.
// El mapa publicado es data/mundo.json; mientras se edita hay un borrador en localStorage, que el juego
// usa en lugar del publicado si la página se abre con ?borrador=1 ("Probar" en el editor).
//
// { version: 1,
//   relief: { nv, data } | null,   // diferencia de altura por vértice: Int16 en cm, gzip + base64
//   vegetation: {...} | null }     // lista completa en el formato de data/vegetacion.json
export const WORLD_URL = 'data/mundo.json';
export const DRAFT_KEY = 'stf_editor_borrador';

let source = null;   // 'draft' | 'published'
export function setEditsSource(s) { source = s; }

export function readDraft() {
    try { return JSON.parse(localStorage.getItem(DRAFT_KEY)); } catch { return null; }
}

export async function readPublished() {
    try {
        const r = await fetch(WORLD_URL, { cache: 'no-cache' });
        return r.ok ? await r.json() : null;
    } catch (e) {
        console.warn(`[Mundo] No se pudo leer ${WORLD_URL}:`, e);
        return null;
    }
}

export async function loadWorldEdits() {
    const useDraft = source ? source === 'draft' : typeof location !== 'undefined' && new URLSearchParams(location.search).has('borrador');
    return (useDraft && readDraft()) || readPublished();
}

const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

// delta: Float32Array en metros (NV×NV) -> texto, o null si no hay ningún cambio
export async function encodeRelief(delta, nv) {
    const cm = new Int16Array(delta.length);
    let any = false;
    for (let k = 0; k < delta.length; k++) { cm[k] = Math.round(delta[k] * 100); any = any || cm[k] !== 0; }
    if (!any) return null;
    const gz = await pipe(cm, new CompressionStream('gzip'));
    let bin = '';
    for (let i = 0; i < gz.length; i += 0x8000) bin += String.fromCharCode.apply(null, gz.subarray(i, i + 0x8000));
    return { nv, data: btoa(bin) };
}

export async function decodeRelief(relief, nv) {
    if (!relief || relief.nv !== nv) return null;
    const bytes = await pipe(Uint8Array.from(atob(relief.data), c => c.charCodeAt(0)), new DecompressionStream('gzip'));
    const cm = new Int16Array(bytes.buffer);
    return Float32Array.from(cm, v => v / 100);
}
