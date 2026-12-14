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

// Skins y picos activos, por separado para ti ('me') y para los bots ('bots'): en cada partida cada
// jugador lleva uno al azar de los activos. Listas de ids en localStorage (stf_play_skins_me, …);
// 'm' / 'f' = maniquíes del juego, 'default' = el pico del juego.
const SETS = {
    skins: { me: () => [localStorage.getItem('stf_play_skin') || 'm'], bots: () => localStorage.getItem('stf_play_bot_skins') === 'todas' ? null : ['m', 'f'] },
    picks: { me: () => [localStorage.getItem('stf_play_pick') || 'default'], bots: () => ['default'] },
};
// null = «todas» (lo que había antes con el modo «al azar entre todas»)
export function activeIds(kind, who) {
    try { const v = JSON.parse(localStorage.getItem(`stf_play_${kind}_${who}`)); if (Array.isArray(v)) return v; } catch (e) { /* por defecto */ }
    return SETS[kind][who]();
}
export async function activeList(kind, who) {
    const ids = activeIds(kind, who);
    if (ids) return ids;
    return kind === 'skins' ? ['m', 'f', ...(await listSkins()).map(s => s.id)] : ['default', ...(await listPicks()).map(p => p.id)];
}
export async function setActive(kind, who, id, on) {
    const ids = new Set(await activeList(kind, who));
    if (on) ids.add(id); else ids.delete(id);
    localStorage.setItem(`stf_play_${kind}_${who}`, JSON.stringify([...ids]));
}
// Elige uno de los activos para un jugador (mismo resultado durante toda la partida: seed de la partida)
export function pickActive(list, pid, seed) {
    if (!list.length) return null;
    const h = Math.abs(Math.imul((pid | 0) ^ (seed | 0), 2654435761) ^ (seed >>> 7)) >>> 0;
    return list[h % list.length];
}

export const mySkinId = () => localStorage.getItem('stf_play_skin') || 'm';
export const setMySkinId = (id) => localStorage.setItem('stf_play_skin', id);
export const botSkinMode = () => localStorage.getItem('stf_play_bot_skins') || 'maniqui';
export const setBotSkinMode = (m) => localStorage.setItem('stf_play_bot_skins', m);

// Picos: 'default' = el del juego. stf_play_bot_picks: 'default' o 'todas' (al azar entre los subidos)
export const myPickId = () => localStorage.getItem('stf_play_pick') || 'default';
export const setMyPickId = (id) => localStorage.setItem('stf_play_pick', id);
export const botPickMode = () => localStorage.getItem('stf_play_bot_picks') || 'default';
export const setBotPickMode = (m) => localStorage.setItem('stf_play_bot_picks', m);
