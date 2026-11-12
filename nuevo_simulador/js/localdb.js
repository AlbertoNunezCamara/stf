// Almacenamiento 100% local (localStorage) del roster de jugadores.
// Sustituye a supabase.js: la app ya no depende de ningún servicio en la nube.
// La forma de los datos es idéntica a la que usaba Supabase (dbToJugador),
// así que el resto del código (Player.js, Simulation.js, etc.) no cambia.

import { JUGADORES } from './constants_utils.js';
import { normalizePlayerStats } from './Stats.js';

const JUGADORES_KEY = 'stf_jugadores';

function loadAll() {
    try {
        const raw = localStorage.getItem(JUGADORES_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                // Migración: los jugadores antiguos (solo 3 stats) reciben sus 12 sub-stats
                let changed = false;
                parsed.forEach(j => { changed = normalizePlayerStats(j) || changed; });
                if (changed) saveAll(parsed);
                return parsed;
            }
        }
    } catch (e) {
        console.warn('No se pudo leer el roster de localStorage, se reinicia con el roster de ejemplo:', e.message);
    }
    // Primera vez (o dato corrupto): sembramos con el roster de ejemplo de constants_utils.js
    const seeded = JSON.parse(JSON.stringify(JUGADORES));
    seeded.forEach(j => normalizePlayerStats(j));
    saveAll(seeded);
    return seeded;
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
        list[idx] = { id, ...cleanJugador(jugador) };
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
    try {
        const raw = localStorage.getItem(DUOS_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) return parsed;
        }
    } catch (e) {
        console.warn('No se pudo leer los dúos de localStorage:', e.message);
    }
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
        const nuevo = { id: maxId + 1, player1Id: duo.player1Id, player2Id: duo.player2Id, spot: duo.spot };
        list.push(nuevo);
        saveAllDuos(list);
        return nuevo;
    },

    updateDuo(id, duo) {
        const list = loadAllDuos();
        const idx = list.findIndex(d => d.id === id);
        if (idx === -1) return null;
        list[idx] = { id, player1Id: duo.player1Id, player2Id: duo.player2Id, spot: duo.spot };
        saveAllDuos(list);
        return list[idx];
    },

    deleteDuo(id) {
        const list = loadAllDuos().filter(d => d.id !== id);
        saveAllDuos(list);
        return true;
    }
};
