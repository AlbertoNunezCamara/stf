// Almacenamiento 100% local (localStorage) del roster de jugadores.
// Sustituye a supabase.js: la app ya no depende de ningún servicio en la nube.
// La forma de los datos es idéntica a la que usaba Supabase (dbToJugador),
// así que el resto del código (Player.js, Simulation.js, etc.) no cambia.

import { JUGADORES, JUGADORES_CLASICO } from './constants_utils.js';
import { DUOS_REALES } from './rosterReal.js';
import { normalizePlayerStats } from './Stats.js';

const JUGADORES_KEY = 'stf_jugadores';

// Cambio al roster de jugadores reales (una sola vez): el roster y los dúos guardados se copian
// en stf_jugadores_clasico / stf_duos_clasico y se siembra el roster nuevo.
const ROSTER_REAL_KEY = 'stf_roster_real_v1';
function switchToRealRoster() {
    try {
        if (localStorage.getItem(ROSTER_REAL_KEY)) return;
        const old = localStorage.getItem(JUGADORES_KEY);
        if (old) {
            localStorage.setItem('stf_jugadores_clasico', old);
            const duos = localStorage.getItem('stf_duos');
            if (duos) localStorage.setItem('stf_duos_clasico', duos);
            localStorage.removeItem(JUGADORES_KEY);
            localStorage.removeItem('stf_duos');
        }
        localStorage.setItem(ROSTER_REAL_KEY, '1');
    } catch (e) { /* sin almacenamiento */ }
}

function loadAll() {
    switchToRealRoster();
    try {
        const raw = localStorage.getItem(JUGADORES_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                // Migración: los jugadores antiguos (solo 3 stats) reciben sus 12 sub-stats
                let changed = addNewSeedPlayers(parsed);
                changed = syncRealRoster(parsed) || changed;
                changed = renameSeedPlayers(parsed) || changed;
                parsed.forEach(j => { changed = normalizePlayerStats(j) || changed; });
                if (changed) saveAll(parsed);
                return parsed;
            }
        }
    } catch (e) {
        console.warn('No se pudo leer el roster de localStorage, se reinicia con el roster de ejemplo:', e.message);
    }
    // Primera vez (o dato corrupto): sembramos con el roster de ejemplo de constants_utils.js
    try { localStorage.setItem(SEED_ADDED_KEY, JSON.stringify(SEED_ADDITIONS.map(a => a.key))); } catch (e) { /* sin almacenamiento */ }
    try { localStorage.setItem(REAL_ADDED_KEY, JSON.stringify(['Pgod', 'Jelty', '-ghost', '-ShotGunB'])); } catch (e) { /* sin almacenamiento */ }
    const seeded = JSON.parse(JSON.stringify(JUGADORES));
    seeded.forEach(j => normalizePlayerStats(j));
    saveAll(seeded);
    return seeded;
}

// Jugadores añadidos al roster de ejemplo después de que el navegador ya tuviera su roster guardado:
// se añaden una sola vez (si luego se borran, no vuelven). Si su id ya lo usa otro jugador, reciben uno
// nuevo; si ya hay uno con el mismo nombre, no se duplica.
const SEED_ADDITIONS = [
    { key: 'uni', ids: [125, 126, 127, 128, 129, 130] },
    { key: 'tanda2', ids: [131, 132, 133, 134, 135, 136, 137, 138] },
    { key: 'tanda3', ids: [139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151] },
    { key: 'tanda4', ids: [152, 153, 154, 155, 156, 157, 158, 159, 160, 161, 162, 163, 164, 165, 166, 167, 168, 169, 170, 171] }
];
const SEED_ADDED_KEY = 'stf_jugadores_seed_added';

function addNewSeedPlayers(list) {
    let done = [];
    try { done = JSON.parse(localStorage.getItem(SEED_ADDED_KEY) || '[]'); } catch (e) { done = []; }
    let changed = false;
    for (const add of SEED_ADDITIONS) {
        if (done.includes(add.key)) continue;
        for (const id of add.ids) {
            const seed = JUGADORES_CLASICO.find(j => j.id === id);
            if (!seed || list.some(j => j.nombre === seed.nombre)) continue;
            const copy = JSON.parse(JSON.stringify(seed));
            if (list.some(j => j.id === copy.id)) copy.id = list.reduce((m, j) => Math.max(m, j.id || 0), 0) + 1;
            list.push(copy);
            changed = true;
        }
        done.push(add.key);
    }
    try { localStorage.setItem(SEED_ADDED_KEY, JSON.stringify(done)); } catch (e) { /* sin almacenamiento */ }
    return changed;
}

// Roster real ya guardado: rellena el país de los jugadores que no lo tienen (por nombre) y añade
// una sola vez los jugadores reales nuevos (Pgod, Jelty...)
const REAL_ADDED_KEY = 'stf_roster_real_added';
function syncRealRoster(list) {
    let changed = false;
    const byName = new Map(JUGADORES.map(j => [j.nombre.toLowerCase(), j]));
    for (const j of list) {
        const r = byName.get(String(j.nombre).toLowerCase());
        if (r && r.pais && !j.pais) { j.pais = r.pais; changed = true; }
    }
    let done = [];
    try { done = JSON.parse(localStorage.getItem(REAL_ADDED_KEY) || '[]'); } catch (e) { done = []; }
    for (const n of ['Pgod', 'Jelty']) {
        if (done.includes(n)) continue;
        done.push(n);
        const seed = byName.get(n.toLowerCase());
        if (!seed || list.some(j => j.nombre.toLowerCase() === n.toLowerCase())) continue;
        const copy = JSON.parse(JSON.stringify(seed));
        if (list.some(j => j.id === copy.id)) copy.id = list.reduce((m, j) => Math.max(m, j.id || 0), 0) + 1;
        list.push(copy); changed = true;
    }
    try { localStorage.setItem(REAL_ADDED_KEY, JSON.stringify(done)); } catch (e) { /* sin almacenamiento */ }
    // Quitados del roster real (una vez): fuera el jugador y su dúo
    for (const n of ['ghost', 'ShotGunB']) {
        if (done.includes('-' + n)) continue;
        done.push('-' + n);
        const i = list.findIndex(j => j.nombre === n && !byName.has(n.toLowerCase()));
        if (i < 0) continue;
        const id = list[i].id;
        list.splice(i, 1); changed = true;
        try {
            const duos = JSON.parse(localStorage.getItem(DUOS_KEY) || '[]');
            const left = duos.filter(d => d.player1Id !== id && d.player2Id !== id);
            if (left.length !== duos.length) localStorage.setItem(DUOS_KEY, JSON.stringify(left));
        } catch (e) { /* nada */ }
    }
    try { localStorage.setItem(REAL_ADDED_KEY, JSON.stringify(done)); } catch (e) { /* sin almacenamiento */ }
    return changed;
}

// Nombres corregidos del roster de ejemplo: se cambian en el roster guardado solo si el jugador
// sigue llamándose como antes (si el usuario le ha puesto otro nombre, no se toca)
const SEED_RENAMES = [{ from: 'Salas LVF', to: 'Salas NVL' }];
function renameSeedPlayers(list) {
    let changed = false;
    for (const r of SEED_RENAMES) {
        const j = list.find(x => x.nombre === r.from);
        if (j && !list.some(x => x.nombre === r.to)) { j.nombre = r.to; changed = true; }
    }
    return changed;
}

function saveAll(list) {
    try {
        localStorage.setItem(JUGADORES_KEY, JSON.stringify(list));
    } catch (e) {
        console.warn('No se pudo guardar el roster en localStorage:', e.message);
    }
}

function cleanJugador(j) {
    const out = {
        nombre: j.nombre,
        microGame: j.microGame,
        macroGame: j.macroGame,
        gameSens: j.gameSens,
        stats: j.stats ? { ...j.stats } : null,
        spot: j.spot
    };
    if (j.pais) out.pais = j.pais;
    normalizePlayerStats(out); // sub-stats + medias (micro/macro/gameSens) coherentes
    return out;
}

export const jugadoresDb = {
    getJugadores() {
        return loadAll();
    },

    addJugador(jugador) {
        const list = loadAll();
        const maxId = list.reduce((m, j) => Math.max(m, j.id || 0), 0);
        const nuevo = { id: maxId + 1, ...cleanJugador(jugador) };
        list.push(nuevo);
        saveAll(list);
        return nuevo;
    },

    updateJugador(id, jugador) {
        const list = loadAll();
        const idx = list.findIndex(j => j.id === id);
        if (idx === -1) return null;
        list[idx] = { id, ...cleanJugador({ pais: list[idx].pais, ...jugador }) };
        saveAll(list);
        return list[idx];
    },

    deleteJugador(id) {
        const list = loadAll().filter(j => j.id !== id);
        saveAll(list);
        return true;
    }
};

// --- DÚOS (roster de parejas, permanente e independiente del spot individual) ---
// Un dúo = { id, player1Id, player2Id, spot }. El spot del dúo es propio (no toca el
// spot individual de cada jugador, usado en Torneo Solo) y varios dúos pueden compartirlo.
const DUOS_KEY = 'stf_duos';

function loadAllDuos() {
    switchToRealRoster();
    try {
        const raw = localStorage.getItem(DUOS_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed) && (parsed.length || localStorage.getItem('stf_duos_reales_v1'))) return parsed;
        }
    } catch (e) {
        console.warn('No se pudo leer los dúos de localStorage:', e.message);
    }
    // Primera vez con el roster real: se siembran los dúos reales (una sola vez; si luego se
    // borran todos, no vuelven)
    try {
        if (!localStorage.getItem('stf_duos_reales_v1')) {
            localStorage.setItem('stf_duos_reales_v1', '1');
            const seeded = JSON.parse(JSON.stringify(DUOS_REALES));
            saveAllDuos(seeded);
            return seeded;
        }
    } catch (e) { /* sin almacenamiento */ }
    return [];
}

function saveAllDuos(list) {
    try {
        localStorage.setItem(DUOS_KEY, JSON.stringify(list));
    } catch (e) {
        console.warn('No se pudo guardar los dúos en localStorage:', e.message);
    }
}

export const duosDb = {
    getDuos() {
        return loadAllDuos();
    },

    addDuo(duo) {
        const list = loadAllDuos();
        const maxId = list.reduce((m, d) => Math.max(m, d.id || 0), 0);
        const nuevo = { id: maxId + 1, player1Id: duo.player1Id, player2Id: duo.player2Id, spot: duo.spot, spot2: duo.spot2 || null };
        list.push(nuevo);
        saveAllDuos(list);
        return nuevo;
    },

    updateDuo(id, duo) {
        const list = loadAllDuos();
        const idx = list.findIndex(d => d.id === id);
        if (idx === -1) return null;
        list[idx] = { id, player1Id: duo.player1Id, player2Id: duo.player2Id, spot: duo.spot, spot2: duo.spot2 || null };
        saveAllDuos(list);
        return list[idx];
    },

    deleteDuo(id) {
        const list = loadAllDuos().filter(d => d.id !== id);
        saveAllDuos(list);
        return true;
    }
};

// --- EXPORTAR / IMPORTAR ROSTER (jugadores + dúos) ---
// Archivo: { format: 'stf-roster', version: 1, exportedAt, jugadores: [...], duos: [...] }
export const ROSTER_FORMAT = 'stf-roster';

export function exportRosterData() {
    return { format: ROSTER_FORMAT, version: 1, exportedAt: new Date().toISOString(), jugadores: loadAll(), duos: loadAllDuos() };
}

// Valida un archivo de roster (texto JSON). Devuelve { ok, data, error }.
export function parseRosterFile(text) {
    let data;
    try { data = JSON.parse(text); } catch (e) { return { ok: false, error: 'El archivo no es un JSON válido' }; }
    if (!data || data.format !== ROSTER_FORMAT || !Array.isArray(data.jugadores)) return { ok: false, error: 'No es un archivo de roster de STF' };
    const ids = new Set();
    for (const j of data.jugadores) {
        if (!j || typeof j.nombre !== 'string' || !Number.isFinite(j.id) || ids.has(j.id)) return { ok: false, error: 'Hay jugadores sin nombre o con id repetido' };
        ids.add(j.id);
    }
    const duos = (Array.isArray(data.duos) ? data.duos : []).filter(d => d && ids.has(d.player1Id) && ids.has(d.player2Id) && d.player1Id !== d.player2Id);
    return { ok: true, data: { jugadores: data.jugadores, duos } };
}

// Sustituye el roster y los dúos guardados por los del archivo (ya validado con parseRosterFile)
export function importRosterData(data) {
    const jugadores = JSON.parse(JSON.stringify(data.jugadores));
    jugadores.forEach(j => normalizePlayerStats(j));
    saveAll(jugadores);
    saveAllDuos(data.duos.map((d, i) => ({ id: Number.isFinite(d.id) ? d.id : i + 1, player1Id: d.player1Id, player2Id: d.player2Id, spot: d.spot || null, spot2: d.spot2 || null })));
    // Los jugadores de ejemplo que falten se borraron a propósito: que no vuelvan a añadirse
    try { localStorage.setItem(SEED_ADDED_KEY, JSON.stringify(SEED_ADDITIONS.map(a => a.key))); } catch (e) { /* sin almacenamiento */ }
    return { jugadores: jugadores.length, duos: data.duos.length };
}
