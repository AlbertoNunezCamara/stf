// Skins y picos subidos por el jugador (editor.html → sección Skins). Se guardan en IndexedDB porque un .glb
// no cabe en localStorage. Cada skin: { id, name, data: ArrayBuffer, size, date }.
// Preferencias (localStorage): stf_play_skin = id de tu skin ('m' / 'f' = maniquíes del juego) y
// stf_play_bot_skins = 'maniqui' (bots con maniquí del color de su equipo) o 'todas' (al azar entre todas).
const DB = 'stf_skins', STORE = 'skins';

function open() {
    return new Promise((res, rej) => {
        const rq = indexedDB.open(DB, 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore(STORE, { keyPath: 'id' });
        rq.onsuccess = () => res(rq.result);
        rq.onerror = () => rej(rq.error);
    });
}
async function tx(mode, fn) {
    const db = await open();
    return new Promise((res, rej) => {
        const t = db.transaction(STORE, mode), st = t.objectStore(STORE);
        const rq = fn(st);
        t.oncomplete = () => { db.close(); res(rq && rq.result); };
        t.onerror = () => { db.close(); rej(t.error); };
    });
}

export const BUILTIN_SKINS = [
    { id: 'm', name: 'Maniquí', builtin: true },
    { id: 'f', name: 'Maniquí F', builtin: true },
];

// (en el mismo almacén van los picos subidos, con kind: 'pick')
async function listAll() {
    try { return (await tx('readonly', st => st.getAll())) || []; } catch (e) { console.warn('Skins: IndexedDB no disponible', e); return []; }
}
export const listSkins = async () => (await listAll()).filter(s => s.kind !== 'pick');
export const listPicks = async () => (await listAll()).filter(s => s.kind === 'pick');
export const getSkin = (id) => tx('readonly', st => st.get(id));
export const putSkin = (skin) => tx('readwrite', st => st.put(skin));
export const deleteSkin = (id) => tx('readwrite', st => st.delete(id));

export const mySkinId = () => localStorage.getItem('stf_play_skin') || 'm';
export const setMySkinId = (id) => localStorage.setItem('stf_play_skin', id);
export const botSkinMode = () => localStorage.getItem('stf_play_bot_skins') || 'maniqui';
export const setBotSkinMode = (m) => localStorage.setItem('stf_play_bot_skins', m);

// Picos: 'default' = el del juego. stf_play_bot_picks: 'default' o 'todas' (al azar entre los subidos)
export const myPickId = () => localStorage.getItem('stf_play_pick') || 'default';
export const setMyPickId = (id) => localStorage.setItem('stf_play_pick', id);
export const botPickMode = () => localStorage.getItem('stf_play_bot_picks') || 'default';
export const setBotPickMode = (m) => localStorage.setItem('stf_play_bot_picks', m);
