// Cambios hechos con el editor de mundo (editor.html) sobre el mapa base.
// El mapa publicado es data/mundo.json; mientras se edita hay un borrador en localStorage, que el juego
// usa en lugar del publicado si la página se abre con ?borrador=1 ("Probar" en el editor).
//
// { version: 1,
//   relief: { nv, data } | null,   // diferencia de altura por vértice: Int16 en cm, gzip + base64
//   vegetation: {...} | null,      // lista completa en el formato de data/vegetacion.json
//   sea: metros | null,            // nivel del mar
//   paint: { n, data } | null }    // texturas pintadas: un byte por celda (0 = sin pintar), gzip + base64
export const WORLD_URL = 'data/mundo.json';
export const DRAFT_KEY = 'stf_editor_borrador';

let source = null;   // 'draft' | 'published'
export function setEditsSource(s) { source = s; }
// El editor carga el borrador con setEditsSource; el juego nunca lo llama
export const isEditor = () => source === 'draft';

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

// Huella del mapa publicado del que sale el borrador (draft.pubStamp): si data/mundo.json cambia después
// (otro mapa publicado, cambios subidos a main…), el editor avisa en vez de seguir con el borrador viejo
export let publishedStamp = null;
const stampOf = (o) => { const t = JSON.stringify(o || null); let h = 2166136261; for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619); return (h >>> 0).toString(36) + ':' + t.length; };
export async function loadWorldEdits() {
    const useDraft = source ? source === 'draft' : typeof location !== 'undefined' && new URLSearchParams(location.search).has('borrador');
    const draft = useDraft ? readDraft() : null;
    if (!draft) { const pub = await readPublished(); publishedStamp = stampOf(pub); return pub; }
    if (source !== 'draft') return draft;   // (el juego con ?borrador=1)
    const pub = await readPublished();
    publishedStamp = stampOf(pub);
    if (pub && draft.pubStamp !== publishedStamp && typeof confirm === 'function' &&
        confirm('El mapa publicado (data/mundo.json) ha cambiado desde que empezaste este borrador.\n\nAceptar: abrir el mapa publicado (se descarta el borrador).\nCancelar: seguir con el borrador.')) {
        localStorage.removeItem(DRAFT_KEY);
        return pub;
    }
    return draft;
}

const pipe = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());

async function pack(typed) {
    const gz = await pipe(typed, new CompressionStream('gzip'));
    let bin = '';
    for (let i = 0; i < gz.length; i += 0x8000) bin += String.fromCharCode.apply(null, gz.subarray(i, i + 0x8000));
    return btoa(bin);
}
const unpack = (text) => pipe(Uint8Array.from(atob(text), c => c.charCodeAt(0)), new DecompressionStream('gzip'));

// delta: Float32Array en metros (NV×NV) -> texto, o null si no hay ningún cambio
export async function encodeRelief(delta, nv) {
    const cm = new Int16Array(delta.length);
    let any = false;
    for (let k = 0; k < delta.length; k++) { cm[k] = Math.round(delta[k] * 100); any = any || cm[k] !== 0; }
    return any ? { nv, data: await pack(cm) } : null;
}

export async function decodeRelief(relief, nv) {
    if (!relief || relief.nv !== nv) return null;
    const cm = new Int16Array((await unpack(relief.data)).buffer);
    return Float32Array.from(cm, v => v / 100);
}

export async function encodePaint(cells, n) {
    return cells.some(v => v) ? { n, data: await pack(cells) } : null;
}

export async function decodePaint(paint, n) {
    if (!paint || paint.n !== n) return null;
    const cells = await unpack(paint.data);
    return cells.length === n * n ? cells : null;
}
