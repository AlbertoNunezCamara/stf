// Skins y picos subidos por el jugador (editor.html → sección Skins). Se guardan en IndexedDB porque un .glb
// no cabe en localStorage. Cada skin: { id, name, data: ArrayBuffer, size, date }.
// Preferencias (localStorage): stf_play_skin = id de tu skin ('m' / 'f' = maniquíes del juego) y
// stf_play_bot_skins = 'maniqui' (bots con maniquí del color de su equipo) o 'todas' (al azar entre todas).
// Estilos: una skin puede tener varios. El id completo es 'skin@estilo' ('brasa@escarcha'); sin '@', el original.
import { CAST_STYLES } from './castStyles.js';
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
// Skins subidas en el editor: son borradores para ver cómo quedan, no salen en el juego.
// (los estilos de una skin subida son registros aparte: { id: 'skin@estilo', styleOf: 'skin', … })
export const listSkins = async () => {
    const all = (await listAll()).filter(s => s.kind !== 'pick');
    return all.filter(s => !s.styleOf).map(s => ({ ...s, styles: withBase(s.id, all.filter(x => x.styleOf === s.id).map(x => ({ id: x.id, name: x.name }))) }));
};
// ---------- Estilos ----------
export const baseOf = (id) => String(id).split('@')[0];
const suffix = (id) => { const i = String(id).indexOf('@'); return i < 0 ? '' : String(id).slice(i); };
const withBase = (id, list, name = 'Original') => list.length ? [{ id, name }, ...list] : [];
const castStyles = (id) => withBase(id, (CAST_STYLES[id] || []).map(([s, name]) => ({ id: `${id}@${s}`, name })));
const styleMemo = () => { try { return JSON.parse(localStorage.getItem('stf_play_styles')) || {}; } catch (e) { return {}; } };
// Último estilo usado de una skin de skinChoices() (id completo)
export const lastStyle = (s) => { const id = s.id + (styleMemo()[s.id] || ''); return s.styles?.some(x => x.id === id) ? id : s.id; };
const rememberStyle = (id) => localStorage.setItem('stf_play_styles', JSON.stringify({ ...styleMemo(), [baseOf(id)]: suffix(id) }));
// Cambia el estilo de una skin (si la llevas activa, al momento)
export async function setStyle(id) {
    rememberStyle(id);
    const l = await activeList('skins', 'me');
    if (l.some(x => baseOf(x) === baseOf(id))) localStorage.setItem('stf_play_skins_me', JSON.stringify(l.map(x => baseOf(x) === baseOf(id) ? id : x)));
    changed();
}
export const listPicks = async () => (await listAll()).filter(s => s.kind === 'pick');

// ---------- La lista de skins: models/skins/skins.json ----------
// Es la única: lo que no está ahí, o tiene "visible": false, no aparece en el juego (ver LEEME.md de esa carpeta).
// [{ id, name, visible, file, styles }]. Sin file: un personaje del reparto (CAST_LIST). Con file: un .glb de esa
// carpeta, que solo se descarga cuando hace falta; aquí su id lleva delante 'pub:'.
const PUB = 'pub:', PUB_DIR = new URL('../models/skins/', import.meta.url).href;
const GLB = /^[^/\\]+\.glb$/i, IMG = /^[^/\\]+\.(png|jpe?g|webp)$/i;
let LISTED = null;      // la lista ya leída (null: aún no, o no se pudo leer)
let listP = null;
export const listedSkins = () => listP || (listP = (async () => {
    try {
        const r = await fetch(PUB_DIR + 'skins.json', { cache: 'no-cache' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const seen = new Set(), out = [];
        for (const s of await r.json()) {
            const cast = s && !s.file && CAST_LIST.some(c => c.id === s.id);
            const ok = s && /^[\w-]+$/.test(s.id) && (cast || GLB.test(s.file)) && !seen.has(s.id);
            if (!ok) { console.warn('skins.json: entrada no válida o repetida', s); continue; }
            seen.add(s.id);
            const id = cast ? s.id : PUB + s.id, defs = (Array.isArray(s.styles) ? s.styles : []).filter((x, i, l) => {
                const good = x && /^[\w-]+$/.test(x.id) && l.findIndex(y => y?.id === x.id) === i
                    && (cast ? (CAST_STYLES[s.id] || []).some(q => q[0] === x.id) : x.file ? GLB.test(x.file) : x.textures && Object.values(x.textures).every(f => IMG.test(f)));
                if (!good) console.warn(`skins.json: estilo no válido o repetido en «${s.id}»`, x);
                return good && x.visible !== false;
            });
            out.push({ id, name: String(s.name || s.id), visible: s.visible !== false, file: s.file, builtin: true, published: !cast, defs,
                styles: withBase(id, defs.map(x => ({ id: `${id}@${x.id}`, name: String(x.name || x.id) })), String(s.styleName || 'Original')) });
        }
        return LISTED = out;
    } catch (e) {       // (sin lista no habría personajes: el reparto propio, que no necesita archivos)
        console.warn('No se pudo leer models/skins/skins.json: solo el reparto', e);
        return CAST_LIST.map(c => ({ id: c.id, name: c.name, visible: true, builtin: true, published: false, defs: [], styles: castStyles(c.id) }));
    }
})());
const inGame = async () => (await listedSkins()).filter(s => s.visible);
// ¿Puede salir en el juego? Con su estilo. 'm' / 'f' (reparto al azar), si queda algún personaje del reparto
const allowed = (l, id) => id === 'm' || id === 'f' ? l.some(s => !s.published) : l.some(s => s.id === id || s.styles.some(e => e.id === id));
// Deja solo las que pueden salir (de un estilo quitado, su original); si no queda ninguna, el reparto o lo que haya
async function onlyInGame(ids) {
    const l = await inGame();
    const out = [...new Set(ids.map(id => allowed(l, id) ? id : baseOf(id)).filter(id => allowed(l, id)))];
    return out.length ? out : allowed(l, 'm') || !l.length ? ['m'] : l.map(s => s.id);
}
const listedCast = () => { const l = LISTED && CAST_LIST.filter(c => LISTED.some(s => s.visible && s.id === c.id)); return l && l.length ? l : CAST_LIST; };
async function getPublished(id) {
    const s = (await listedSkins()).find(x => x.id === baseOf(id));
    if (!s) return undefined;
    // (un estilo es otro .glb, o el mismo con otros dibujos: textures = { material: imagen })
    const st = s.defs.find(x => '@' + x.id === suffix(id)), file = st?.file || s.file, url = (f) => PUB_DIR + encodeURIComponent(f);
    const r = await fetch(url(file));
    if (!r.ok) throw new Error(`No está el archivo models/skins/${file}`);
    return { ...s, data: await r.arrayBuffer(), textures: st?.textures && Object.fromEntries(Object.entries(st.textures).map(([m, f]) => [m, url(f)])) };
}
export const getSkin = (id) => String(id).startsWith(PUB) ? getPublished(id) : tx('readonly', st => st.get(id));
export const putSkin = (skin) => tx('readwrite', st => st.put(skin));
export async function deleteSkin(id) {   // (con sus estilos)
    for (const s of await listAll()) if (s.styleOf === id) await tx('readwrite', st => st.delete(s.id));
    return tx('readwrite', st => st.delete(id));
}

// Reparto propio (mismo orden que Outfit3D.CAST). Cada personaje es una skin (su id) y tiene su pico
// (CastPicks3D.js), con id 'pico:' + el del personaje. body: maniquí sobre el que va.
export const CAST_LIST = [['brasa', 'Brasa', 'f', 'Martillo de fragua', 'Ala de fragua'], ['marejada', 'Marejada', 'm', 'Ancla de cobre', 'Raya de cobre'], ['farolero', 'Farolero', 'm', 'Vara de farolero', 'Paraguas farol'],
    ['zumbia', 'Zumbia', 'f', 'Cuchara de miel', 'Alas de panal'], ['estafeta', 'Estafeta', 'm', 'Hélice postal', 'Correo aéreo'], ['maceta', 'Maceta', 'm', 'Azadilla trepadora', 'Flor del revés'], ['nimbo', 'Nimbo', 'f', 'Luna afilada', 'Nube de paseo'],
    ['tictac', 'Tictac', 'm', 'Agujas de reloj', 'Paraguas de las doce'], ['voltio', 'Voltio', 'm', 'Ecualizador', 'Ala ecualizador'], ['musgo', 'Musgo', 'm', 'Cuña del bosque', 'Seta voladora'],
    ['cornisa', 'Cornisa', 'f', 'Gancho de azotea', 'Toldo de ático']].map(([id, name, body, pick, glider]) => ({ id, name, body, pick, glider }));
// Personaje de una skin: el suyo o, con los maniquíes 'm' / 'f' (reparto al azar), el que toca por el id del
// jugador. null = skin subida
export const castOf = (skinId, pid = 0) => CAST_LIST.find(c => c.id === baseOf(skinId)) || (skinId === 'm' || skinId === 'f' || !skinId ? listedCast()[Math.abs(pid | 0) % listedCast().length] : null);

// ---------- Para los selectores (menú de torneos, Jugar…) ----------
// Lo que elige el jugador vale para todos los modos y se aplica al momento, también en una partida en curso.
const HUMAN_ID = 999999;   // = Human.HUMAN_ID
// De qué personaje son el pico y el ala que van con una skin, con su estilo (una skin subida: uno del reparto por su id)
export const gearOf = (skinId, pid = 0) => { const c = castOf(skinId, pid); return c ? c.id + (c.id === baseOf(skinId) ? suffix(skinId) : '') : castOf('m', pid).id; };
let mine = ['m'];         // tus skins activas, ya filtradas (activeList)
const changed = async () => { mine = await activeList('skins', 'me'); if (typeof window !== 'undefined') window.dispatchEvent(new Event('stf-skins')); };
// Las que salen en el juego: [{ id, name, builtin, styles }]
export const skinChoices = inGame;
// Picos: el primero, 'default', es «el de mi skin»
export const pickChoices = async () => [{ id: 'default', name: 'El de mi skin', builtin: true }, ...CAST_LIST.map(c => ({ id: 'pico:' + c.id, name: c.pick, builtin: true })), ...(await listPicks()).map(p => ({ id: p.id, name: p.name, builtin: false }))];
// Alas delta y paraguas (Gliders3D.js), igual que los picos
export const gliderChoices = async () => [{ id: 'default', name: 'El de mi skin', builtin: true }, ...CAST_LIST.map(c => ({ id: 'ala:' + c.id, name: c.glider, builtin: true }))];
export const chosenGlider = () => (activeIds('gliders', 'me') || ['default'])[0] || 'default';
export function chooseGlider(id) { localStorage.setItem('stf_play_gliders_me', JSON.stringify([id])); changed(); }
// (hace falta haber esperado a skinChoices() o a skinsReady)
export const chosenSkin = () => { const id = mine[0] || 'm'; return castOf(id, HUMAN_ID) ? gearOf(id, HUMAN_ID) : id; };
export const chosenPick = () => (activeIds('picks', 'me') || ['default'])[0] || 'default';
export function chooseSkin(id) { mine = [id]; rememberStyle(id); localStorage.setItem('stf_play_skins_me', JSON.stringify([id])); changed(); }
export function choosePick(id) { localStorage.setItem('stf_play_picks_me', JSON.stringify([id])); changed(); }
// Miniaturas (data URL). El 'default' de los picos: el de la skin elegida
const thumbs = new Map();
const thumb = (key, make) => { if (!thumbs.has(key)) thumbs.set(key, make().catch(e => { thumbs.delete(key); throw e; })); return thumbs.get(key); };
export const skinThumb = (id, opt = {}) => thumb('s' + id + JSON.stringify(opt), async () => {
    const [{ renderPreview }, S] = await Promise.all([import('./SkinPreview.js'), import('./Skins3D.js')]);
    await S.skinsReady;
    if (!S.skinLoaded(id)) await S.loadStoredSkin(id);
    return renderPreview(id, { w: 260, h: 320, anims: ['idle'], ...opt });
});
export const pickThumb = (id, opt = {}) => {
    if (id === 'default') id = 'pico:' + gearOf(chosenSkin(), HUMAN_ID);
    return thumb('p' + id + JSON.stringify(opt), async () => {
        const [{ renderObject }, P] = await Promise.all([import('./SkinPreview.js'), import('./Picks3D.js')]);
        return renderObject((await P.loadPick(id)).clone(true), { w: 260, h: 260, ...opt });
    });
};

export const gliderThumb = (id, opt = {}) => {
    if (id === 'default') id = 'ala:' + gearOf(chosenSkin(), HUMAN_ID);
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
    // (los bots, siempre todas las visibles de skins.json)
    if (kind === 'skins' && who === 'bots') { const l = await inGame(); return l.length ? l.map(s => s.id) : ['m']; }
    const ids = activeIds(kind, who);
    if (kind === 'skins') {
        const l = await onlyInGame(ids || ['m', 'f', ...(await inGame()).filter(s => s.published).map(s => s.id)]);
        return mine = l;
    }
    if (ids) return ids;
    return kind === 'gliders' ? ['default'] : ['default', ...(await listPicks()).map(p => p.id)];
}
export async function setActive(kind, who, id, on) {
    // (de cada skin, un solo estilo)
    const ids = new Set((await activeList(kind, who)).filter(x => baseOf(x) !== baseOf(id)));
    if (on) ids.add(id);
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
