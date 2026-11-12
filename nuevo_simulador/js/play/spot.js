// Spot de caída del jugador humano (modo Jugar y torneo). Se guarda en el navegador y se elige en
// un desplegable: "a mano" (salta con Espacio y planea él), "aleatorio" o un spot concreto, al que
// cae solo desde el dirigible como los bots (moviéndose en el aire recupera el control).
import { SPOTS } from '../constants_utils.js';

const KEY = 'stf_play_spot';
export const MANUAL = '', RANDOM = 'random';

const load = () => { try { return localStorage.getItem(KEY) ?? MANUAL; } catch (e) { return MANUAL; } };
const save = (v) => { try { localStorage.setItem(KEY, v); } catch (e) { /* sin almacenamiento */ } };

export const spotNames = () => Object.keys(SPOTS);

// Rellena un <select> con las opciones y lo deja guardando la elección
export function fillSpotSelect(sel) {
    if (!sel) return;
    const opts = [[MANUAL, '🪂 Saltar a mano (Espacio)'], [RANDOM, '🎲 Spot aleatorio']]
        .concat(spotNames().sort((a, b) => a.localeCompare(b, 'es')).map(n => [n, '📍 ' + n]));
    sel.innerHTML = opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
    const cur = load();
    sel.value = opts.some(([v]) => v === cur) ? cur : MANUAL;
    sel.addEventListener('change', () => save(sel.value));
}

// Spot elegido para la partida/torneo (null = caída manual). El aleatorio se resuelve aquí.
export function chosenSpot() {
    const v = load();
    if (v === RANDOM) { const n = spotNames(); return n[Math.floor(Math.random() * n.length)]; }
    return v && SPOTS[v] ? v : null;
}
