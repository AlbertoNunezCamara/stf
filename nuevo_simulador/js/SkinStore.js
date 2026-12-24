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
    { id: 'm', name: 'Reparto al azar', builtin: true },
    { id: 'f', name: 'Reparto al azar (cuerpo F)', builtin: true },
];

// (en el mismo almacén van los picos subidos, con kind: 'pick')
async function listAll() {
    try { return (await tx('readonly', st => st.getAll())) || []; } catch (e) { console.warn('Skins: IndexedDB no disponible', e); return []; }
}
export const listSkins = async () => (await listAll()).filter(s => s.kind !== 'pick');
export const listPicks = async () => (await listAll()).filter(s => s.kind === 'pick');

// Skins publicadas con el juego: models/skins/skins.json, [{ id, name, file }] (ver LEEME.md de esa carpeta).
// Aquí su id lleva delante 'pub:'. El .glb solo se descarga cuando hace falta esa skin.
const PUB = 'pub:', PUB_DIR = new URL('../models/skins/', import.meta.url).href;
let pubP = null;
export const publishedSkins = () => pubP || (pubP = (async () => {
    try {
        const r = await fetch(PUB_DIR + 'skins.json', { cache: 'no-cache' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const seen = new Set(), out = [];
        for (const s of await r.json()) {
            const ok = s && /^[\w-]+$/.test(s.id) && /^[^/\\]+\.glb$/i.test(s.file) && !seen.has(s.id);
            if (!ok) { console.warn('skins.json: entrada no válida o repetida', s); continue; }
            seen.add(s.id);
            out.push({ id: PUB + s.id, name: String(s.name || s.id), file: s.file, builtin: true, published: true });
        }
        return out;
    } catch (e) { console.warn('No se pudo leer models/skins/skins.json', e); return []; }
})());
async function getPublished(id) {
    const s = (await publishedSkins()).find(x => x.id === id);
    if (!s) return undefined;
    const r = await fetch(PUB_DIR + encodeURIComponent(s.file));
    if (!r.ok) throw new Error(`No está el archivo models/skins/${s.file}`);
    return { ...s, data: await r.arrayBuffer() };
}
export const getSkin = (id) => String(id).startsWith(PUB) ? getPublished(id) : tx('readonly', st => st.get(id));
export const putSkin = (skin) => tx('readwrite', st => st.put(skin));
export const deleteSkin = (id) => tx('readwrite', st => st.delete(id));

// Reparto propio (mismo orden que Outfit3D.CAST). Cada personaje es una skin (su id) y tiene su pico
// (CastPicks3D.js), con id 'pico:' + el del personaje. body: maniquí sobre el que va.
export const CAST_LIST = [['brasa', 'Brasa', 'f', 'Martillo de fragua', 'Ala de fragua'], ['marejada', 'Marejada', 'm', 'Ancla de cobre', 'Raya de cobre'], ['farolero', 'Farolero', 'm', 'Vara de farolero', 'Paraguas farol'],
    ['zumbia', 'Zumbia', 'f', 'Cuchara de miel', 'Alas de panal'], ['estafeta', 'Estafeta', 'm', 'Hélice postal', 'Correo aéreo'], ['maceta', 'Maceta', 'm', 'Azadilla trepadora', 'Flor del revés'], ['nimbo', 'Nimbo', 'f', 'Luna afilada', 'Nube de paseo'],
    ['tictac', 'Tictac', 'm', 'Agujas de reloj', 'Paraguas de las doce'], ['voltio', 'Voltio', 'm', 'Ecualizador', 'Ala ecualizador'], ['musgo', 'Musgo', 'm', 'Cuña del bosque', 'Seta voladora'],
    ['cornisa', 'Cornisa', 'f', 'Gancho de azotea', 'Toldo de ático']].map(([id, name, body, pick, glider]) => ({ id, name, body, pick, glider }));
// Personaje de una skin: el suyo o, con los maniquíes 'm' / 'f' (reparto al azar), el que toca por el id del
// jugador. null = skin subida
export const castOf = (skinId, pid = 0) => CAST_LIST.find(c => c.id === skinId) || (skinId === 'm' || skinId === 'f' || !skinId ? CAST_LIST[Math.abs(pid | 0) % CAST_LIST.length] : null);

// ---------- Para los selectores (menú de torneos, Jugar…) ----------
// Lo que elige el jugador vale para todos los modos y se aplica al momento, también en una partida en curso.
const HUMAN_ID = 999999;   // = Human.HUMAN_ID
const changed = () => { if (typeof window !== 'undefined') window.dispatchEvent(new Event('stf-skins')); };
// [{ id, name, builtin }]: el reparto, las skins publicadas con el juego y las subidas
export const skinChoices = async () => [...CAST_LIST.map(c => ({ id: c.id, name: c.name, builtin: true })), ...(await publishedSkins()), ...(await listSkins()).map(s => ({ id: s.id, name: s.name, builtin: false }))];
// Picos: el primero, 'default', es «el de mi skin»
export const pickChoices = async () => [{ id: 'default', name: 'El de mi skin', builtin: true }, ...CAST_LIST.map(c => ({ id: 'pico:' + c.id, name: c.pick, builtin: true })), ...(await listPicks()).map(p => ({ id: p.id, name: p.name, builtin: false }))];
// Alas delta y paraguas (Gliders3D.js), igual que los picos
export const gliderChoices = async () => [{ id: 'default', name: 'El de mi skin', builtin: true }, ...CAST_LIST.map(c => ({ id: 'ala:' + c.id, name: c.glider, builtin: true }))];
export const chosenGlider = () => (activeIds('gliders', 'me') || ['default'])[0] || 'default';
export function chooseGlider(id) { localStorage.setItem('stf_play_gliders_me', JSON.stringify([id])); changed(); }
export const chosenSkin = () => { const id = (activeIds('skins', 'me') || ['m'])[0] || 'm'; return castOf(id, HUMAN_ID)?.id || id; };
export const chosenPick = () => (activeIds('picks', 'me') || ['default'])[0] || 'default';
export function chooseSkin(id) { localStorage.setItem('stf_play_skins_me', JSON.stringify([id])); changed(); }
export function choosePick(id) { localStorage.setItem('stf_play_picks_me', JSON.stringify([id])); changed(); }
// Miniaturas (data URL). El 'default' de los picos: el de la skin elegida
const thumbs = new Map();
const thumb = (key, make) => { if (!thumbs.has(key)) thumbs.set(key, make().catch(e => { thumbs.delete(key); throw e; })); return thumbs.get(key); };
export const skinThumb = (id, opt = {}) => thumb('s' + id + JSON.stringify(opt), async () => {
    const [{ renderPreview }, S] = await Promise.all([import('./SkinPreview.js'), import('./Skins3D.js')]);
    await S.skinsReady;
    if (!S.loadedSkinIds().includes(id)) await S.loadStoredSkin(id);
    return renderPreview(id, { w: 260, h: 320, anims: ['idle'], ...opt });
});
export const pickThumb = (id, opt = {}) => {
    if (id === 'default') id = 'pico:' + (castOf(chosenSkin(), HUMAN_ID)?.id || CAST_LIST[0].id);
    return thumb('p' + id + JSON.stringify(opt), async () => {
        const [{ renderObject }, P] = await Promise.all([import('./SkinPreview.js'), import('./Picks3D.js')]);
        return renderObject((await P.loadPick(id)).clone(true), { w: 260, h: 260, ...opt });
    });
};

export const gliderThumb = (id, opt = {}) => {
    if (id === 'default') id = 'ala:' + (castOf(chosenSkin(), HUMAN_ID)?.id || CAST_LIST[0].id);
    return thumb('g' + id + JSON.stringify(opt), async () => {
        const [{ renderObject }, G] = await Promise.all([import('./SkinPreview.js'), import('./Gliders3D.js')]);
        // (renderObject tumba y gira lo que recibe, para ver los picos: aquí se deshace, y se mira un poco desde arriba)
        const g = G.gliderModel(id), w = g.clone(false), { Quaternion, Euler } = await import('three'), R = (x, y) => new Quaternion().setFromEuler(new Euler(x, y, 0));
        g.quaternion.copy(R(0, Math.PI / 2 + 0.35).multiply(R(-Math.PI / 2, 0)).invert().multiply(R(0.5, 0.6)));
        w.add(g);
        return renderObject(w, { w: 260, h: 260, ...opt });
    });
};

// Skins y picos activos, por separado para ti ('me') y para los bots ('bots'): en cada partida cada
// jugador lleva uno al azar de los activos. Listas de ids en localStorage (stf_play_skins_me, …);
// 'm' / 'f' = reparto del juego al azar, 'default' = el pico de su skin (los bots llevan siempre ese).
const SETS = {
    skins: { me: () => [localStorage.getItem('stf_play_skin') || 'm'], bots: () => localStorage.getItem('stf_play_bot_skins') === 'todas' ? null : ['m', 'f'] },
    picks: { me: () => [localStorage.getItem('stf_play_pick') || 'default'], bots: () => ['default'] },
    gliders: { me: () => ['default'], bots: () => ['default'] },
};
// null = «todas» (lo que había antes con el modo «al azar entre todas»)
export function activeIds(kind, who) {
    try { const v = JSON.parse(localStorage.getItem(`stf_play_${kind}_${who}`)); if (Array.isArray(v)) return v; } catch (e) { /* por defecto */ }
    return SETS[kind][who]();
}
export async function activeList(kind, who) {
    const ids = activeIds(kind, who);
    if (ids) return ids;
    if (kind === 'gliders') return ['default'];
    return kind === 'skins' ? ['m', 'f', ...(await publishedSkins()).map(s => s.id), ...(await listSkins()).map(s => s.id)] : ['default', ...(await listPicks()).map(p => p.id)];
}
export async function setActive(kind, who, id, on) {
    const ids = new Set(await activeList(kind, who));
    if (on) ids.add(id); else ids.delete(id);
    localStorage.setItem(`stf_play_${kind}_${who}`, JSON.stringify([...ids]));
    changed();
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
