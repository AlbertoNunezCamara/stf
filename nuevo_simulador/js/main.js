import { foreseen, vigiaFree } from './vigias.js';
import { mapGrid, heightGrid, RELIEVE_MAPA, charToHeight, charToType, getMapChar, CITY_AREAS, RARITIES, WEAPONS, ITEMS, CHEST_CHANCES, ITEM_POOL, SPOT_COORDS, isWithinSpotArea, getMapType, getHeight, isObstructed, analyzeMap, SPOTS, JUGADORES } from './constants_utils.js';
import { Player } from './Player.js';
import { MatchPlayer } from './MatchPlayer.js';
import { Match } from './Match.js';
import { Simulation } from './Simulation.js';
import { Team } from './Team.js';
import { duosDb, jugadoresDb } from './localdb.js';
import { initWorld, World } from './World.js';
import { PlayerCard } from './PlayerCard.js';
import * as TournamentPlay from './play/tournament.js';
import { initOnlineTourney } from './play/net/tourney.js';
import { normalizePlayerStats, ovrOf, createStatsEditor, parseStatsFromParts, exportLine } from './Stats.js';
import { writeJson, readJson } from './storage.js';
import { planTeams, isClosedDuos, spotsText, applyPick } from './spotPairs.js';
import { drawSpotMap, mapReady, pickSpots, loadPick } from './spotMap.js';
import { cupCompare, setReverse, winsLeft, isQualified, unitsLeft, BOUNTY_TIERS } from './cupRules.js';

// Duos: paleta de colores para distinguir cada equipo en el mapa de la partida en vivo
// (ambos miembros de un dúo comparten color; dúos distintos, colores distintos).
const DUO_TEAM_COLORS = ['#f87171', '#fb923c', '#facc15', '#4ade80', '#22d3ee', '#818cf8', '#e879f9', '#fb7185', '#a3e635', '#2dd4bf', '#60a5fa', '#f472b6'];
function getDuoTeamColor(p) {
    if (!p || !p.team) return null;
    const id = p.teamRef ? p.teamRef.id : p.team;
    return DUO_TEAM_COLORS[Math.abs(id) % DUO_TEAM_COLORS.length];
}
window.getDuoTeamColor = getDuoTeamColor; // también lo usa el visor 3D (Viewer3D.js)

// Helper to format seconds as MM:SS
function formatTime(seconds) {
    if (isNaN(seconds) || seconds === null || seconds === undefined) return '0:00';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
}

let isTimerCountdown = false;
globalThis.updateTimerUI = function(elapsed, maxTime = 0) {
    const timerEl = document.getElementById('tournament-timer');
    if (!timerEl) return;

    let displayTime = elapsed;
    if (isTimerCountdown && maxTime > 0) {
        displayTime = Math.max(0, maxTime - elapsed);
    }

    const totalSeconds = Math.floor(displayTime / 1000);
    const mins = Math.floor(totalSeconds / 60).toString().padStart(2, '0');
    const secs = (totalSeconds % 60).toString().padStart(2, '0');
    timerEl.textContent = `${mins}:${secs}`;

    if (maxTime > 0 && elapsed >= maxTime) {
        const timerContainer = document.getElementById('tournament-timer-container');
        if (timerContainer) {
            timerContainer.style.borderColor = '#ef4444';
            timerContainer.style.boxShadow = '0 4px 20px rgba(239, 68, 68, 0.4)';
        }
        timerEl.style.color = '#ef4444';
        timerEl.style.textShadow = '0 0 15px rgba(239, 68, 68, 0.8)';
    } else {
        const timerContainer = document.getElementById('tournament-timer-container');
        if (timerContainer) {
            timerContainer.style.borderColor = '';
            timerContainer.style.boxShadow = '';
        }
        timerEl.style.color = '';
        timerEl.style.textShadow = '';
    }
};

// --- APP LOGIC ---

// --- LOBBY PRESETS ---
// USER: Edit these defaults to change scoring and surge per match size
const LOBBY_DEFAULTS = {
    16: {
        kill: 2,
        placements: {
            1: 40, 2: 32, 3: 28, 4: 24, 5: 21, 6: 18, 7: 15, 8: 12, 9: 10, 10: 8, 11: 5, 12: 5, 13: 0, 14: 0, 15: 0, 16: 0
        },
        // Surge limit per phase (Phase 0 to 6)
        surge: [16, 16, 14, 12, 10, 8, 4]
    },
    20: {
        kill: 2,
        placements: {
            1: 40, 2: 32, 3: 28, 4: 24, 5: 21, 6: 18, 7: 16, 8: 14, 9: 12, 10: 10, 11: 8, 12: 8, 13: 5, 14: 5, 15: 0, 16: 0, 17: 0, 18: 0, 19: 0, 20: 0
        },
        // Surge limit per phase (Phase 0 to 6)
        surge: [20, 20, 18, 15, 12, 10, 6]
    },
    // Partida de 100 jugadores (lobby completo, como en una Battle Royale real) — solo el Top 25
    // puntúa por colocación (igual que un sistema de puntos de torneo real de Epic); el resto de
    // rangos caen a 0 automáticamente (this.scoring.placements[rank] || 0 en Match.js). Kill baja
    // a 1 punto porque con 100 jugadores hay muchas más eliminaciones por partida.
    100: {
        kill: 1,
        placements: {
            1: 60, 2: 48, 3: 42, 4: 38, 5: 35, 6: 32, 7: 29, 8: 27, 9: 25, 10: 23,
            11: 21, 12: 19, 13: 17, 14: 16, 15: 15, 16: 14, 17: 13, 18: 12, 19: 11, 20: 10,
            21: 9, 22: 8, 23: 7, 24: 6, 25: 5
        },
        // Surge limit per phase (Phase 0 to 6) — arranca en el lobby completo (100) para no
        // activarse nada más aterrizar, y va bajando hacia el mismo perfil que los lobbies
        // pequeños en las fases finales.
        surge: [100, 90, 65, 45, 28, 16, 8]
    }
};

// State
let allPlayersData = JUGADORES;
let sim = null;
window.sim = null; // Make it global for any legacy/inline access
window.launchTournament = null; // Set in init()
window.DEBUG_AI = false; // Flag for drawing target paths
let lastUIUpdate = 0;
let playersPerMatch = 20;
// Personalizar Torneo: Solo/Duos — ver setCustomTournamentMode/startTournament.
let customTournamentIsDuos = false;
let customSelectedDuoIds = new Set();

// --- LOCAL STORAGE AUTO-SAVE (continuar torneo) ---
// Se auto-guarda cualquier torneo en curso, tanto uno "suelto" como un evento de Carrera.
// isStandaloneTournament distingue el destino al terminar/volver: menú principal vs Carrera.
// currentCareerEventId es null para un torneo suelto, o el id del evento de Carrera en curso.
const TOURNAMENT_STORAGE_KEY = 'stf_last_tournament';
let isStandaloneTournament = false;
let currentCareerEventId = null;
let _lastCheckpointSave = 0;
let _lastCheckpointSig = '';
// Guardado automático: al empezar/terminar una partida (como mucho cada CHECKPOINT_MIN_GAP) y,
// si no, cada CHECKPOINT_EVERY. Además se guarda al instante con "Volver" y al salir de la página.
const CHECKPOINT_MIN_GAP = 3000;
const CHECKPOINT_EVERY = 20000;

// Global hotkeys
document.addEventListener('keydown', (e) => {
    if (window.__playOpen) return; // jugando: las teclas son del juego
    if (e.key.toLowerCase() === 'd') {
        window.DEBUG_AI = !window.DEBUG_AI;
    }
});
let scoringSystem = JSON.parse(JSON.stringify(LOBBY_DEFAULTS[20])); // Deep copy default

// Sistema de corte con 3 tramos independientes, cada uno con su propio interruptor:
//   - Ascenso 1: del top 1 al top "top"          (verde intenso)
//   - Ascenso 2: del top "top"+1 al top "ascend2Top"  (verde suave)
//   - Descenso: del top "descendFrom" al último  (rojo)
// Los tramos son independientes entre sí: puede quedar una "zona neutra" sin franja
// entre el final de Ascenso 2 y el inicio de Descenso si los valores no son contiguos.
// El cerebro de la IA mira el corte para decidir si juega a colocación o a kills
window.getCutoffTop = () => (cutoffConfig && cutoffConfig.enabled ? cutoffConfig.top : 0);
window.getCutoffs = () => cutoffConfig;   // (todos los tramos: ai/Situation.js)
// Posición y puntos de un jugador en la clasificación del torneo (en dúos, la de su equipo)
window.getTournamentStanding = (playerId) => {
    if (!sim) return null;
    if (sim.isDuos && sim.teams && sim.teams.length) {
        const rows = sim.teams.map(computeDuoStats).sort(compareDuoStats);
        const i = rows.findIndex(r => r.team.player1.id === playerId || r.team.player2.id === playerId);
        return i < 0 ? null : { rank: i + 1, total: rows.length, points: rows[i].totalPoints };
    }
    const rows = [...sim.allPlayers].sort(comparePlayersByRank);
    const i = rows.findIndex(p => p.id === playerId);
    return i < 0 ? null : { rank: i + 1, total: rows.length, points: rows[i].totalPoints || 0 };
};
let cutoffConfig = {
    enabled: false,          // Ascenso 1
    top: 16,                 // x
    ascend1Label: 'Ascenso 1',
    ascend2Enabled: false,   // Ascenso 2
    ascend2Top: 0,           // y
    ascend2Label: 'Ascenso 2',
    descendEnabled: false,   // Descenso
    descendFrom: 0,          // z
    descendLabel: 'Descenso'
};

const CUTOFF_COLORS = {
    ascend1: '#10b981', // verde intenso
    ascend2: '#6ee7b7', // verde suave
    descend: '#ef4444'  // rojo
};

// --- OVR (media de Micro/Macro/Sens) ---
const OVR_TIER_COLORS = { S: '#fbbf24', A: '#a78bfa', B: '#60a5fa', C: '#34d399', D: '#94a3b8' };
function getOvrInfo(p) {
    // Acepta tanto datos "crudos" de jugador (microGame/macroGame/gameSens) como
    // instancias de Player ya creadas para un torneo (baseMicro/baseMacro/baseGameSens).
    const micro = p.microGame ?? p.baseMicro ?? 0;
    const macro = p.macroGame ?? p.baseMacro ?? 0;
    const sens = p.gameSens ?? p.baseGameSens ?? 0;
    // OVR = 35% Micro + 35% Macro + 30% GameSense (ver Stats.js)
    const ovr = p.stats ? ovrOf(p.stats) : Math.round(micro * 0.35 + macro * 0.35 + sens * 0.30);
    const tier = ovr >= 80 ? 'S' : ovr >= 60 ? 'A' : ovr >= 40 ? 'B' : ovr >= 20 ? 'C' : 'D';
    return { ovr, color: OVR_TIER_COLORS[tier] };
}

// Hash determinista (no necesita ser random de verdad, solo estable entre renders y sin
// patrón visible) usado como último criterio de desempate de la clasificación.
function _idHash(id) {
    return ((id * 2654435761) % 2147483647 + 2147483647) % 2147483647;
}

// Criterios de desempate de la clasificación general del torneo, en este orden:
// 1) puntos totales, 2) victorias, 3) media de kills/partida, 4) media de posición
// (menor = mejor), 5) media de puntos/partida, 6) kills totales, 7) menos partidas
// jugadas, 8) menor OVR, 9) aleatorio (estable mientras dure el torneo).
function comparePlayersByRank(a, b) {
    const cup = cupCompare(a, b);   // Reverse Cup (gana el que menos tiene) y Winners Cup (los que tienen plaza, primero)
    if (cup) return cup;
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if ((b.totalWins || 0) !== (a.totalWins || 0)) return (b.totalWins || 0) - (a.totalWins || 0);
    const avgKillsA = a.gamesPlayed ? a.totalKills / a.gamesPlayed : 0;
    const avgKillsB = b.gamesPlayed ? b.totalKills / b.gamesPlayed : 0;
    if (avgKillsB !== avgKillsA) return avgKillsB - avgKillsA;
    const avgPosA = a.gamesPlayed ? a.sumOfPlacements / a.gamesPlayed : Infinity;
    const avgPosB = b.gamesPlayed ? b.sumOfPlacements / b.gamesPlayed : Infinity;
    if (avgPosA !== avgPosB) return avgPosA - avgPosB; // menos (mejor posición) primero
    const avgPtsA = a.gamesPlayed ? a.totalPoints / a.gamesPlayed : 0;
    const avgPtsB = b.gamesPlayed ? b.totalPoints / b.gamesPlayed : 0;
    if (avgPtsB !== avgPtsA) return avgPtsB - avgPtsA;
    if (b.totalKills !== a.totalKills) return b.totalKills - a.totalKills;
    if (a.gamesPlayed !== b.gamesPlayed) return a.gamesPlayed - b.gamesPlayed; // menos partidas primero
    const ovrA = getOvrInfo(a).ovr, ovrB = getOvrInfo(b).ovr;
    if (ovrA !== ovrB) return ovrA - ovrB; // menor OVR primero
    return _idHash(a.id) - _idHash(b.id); // aleatorio (estable)
}

// --- DUOS: estadísticas de EQUIPO para la Clasificación Global ---
// Deriva todo de los dos Player del equipo — nada nuevo que guardar aparte.
function computeDuoStats(team) {
    // USER REQUEST: el dúo tiene una puntuación conjunta (no se puntúa por separado y se
    // suma) — se lee directamente del EQUIPO (Team.js), no derivando de sumar dos jugadores.
    const gamesPlayed = team.gamesPlayed || 0;
    const totalPoints = team.totalPoints || 0;
    const totalKills = team.totalKills || 0;
    const totalWins = team.totalWins || 0;
    const avgPos = gamesPlayed > 0 ? (team.sumOfPlacements || 0) / gamesPlayed : 0;
    const avgKills = gamesPlayed > 0 ? totalKills / gamesPlayed : 0;
    const avgPts = gamesPlayed > 0 ? totalPoints / gamesPlayed : 0;
    // Avg Time: cuánto duró el EQUIPO vivo en cada partida — ya viene resuelto en
    // team.matchHistory (Match.js ya calcula ahí el máximo entre los dos miembros).
    const totalTime = (team.matchHistory || []).reduce((sum, h) => sum + (h.timeAlive || 0), 0);
    const avgTime = gamesPlayed > 0 ? totalTime / gamesPlayed : 0;
    return { team, totalPoints, totalKills, totalWins, gamesPlayed, avgPos, avgKills, avgPts, avgTime };
}

function compareDuoStats(a, b) {
    const cup = cupCompare(a.team, b.team);
    if (cup) return cup;
    if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
    if (b.avgKills !== a.avgKills) return b.avgKills - a.avgKills;
    if (a.avgPos !== b.avgPos) return a.avgPos - b.avgPos; // menos (mejor) primero
    return b.totalKills - a.totalKills;
}

function renderDuoGlobalLeaderboard() {
    // Clasificación pequeña (sidebar): igual de simple que la de Solo — Pos/Dúo/Pts/Kills/Partidas.
    // Las medias (Avg Pos/Kills/Pts/Time) van en la Clasificación Extendida (Full Stats), no aquí.
    if (globalLeaderboardHead) {
        globalLeaderboardHead.innerHTML = `
            <tr>
                <th style="padding: 0.75rem 0.5rem; width: 10%;">Pos</th>
                <th style="width: 40%;">Dúo</th>
                <th style="width: 15%;">Pts</th>
                <th style="width: 15%;">Kills</th>
                <th style="width: 20%;">Partidas</th>
            </tr>`;
    }
    const rows = sim.teams.map(computeDuoStats).sort(compareDuoStats);
    tableGlobal.innerHTML = '';
    rows.forEach((d, index) => {
        const rank = index + 1;
        // USER REQUEST: Corte por EQUIPO en Duos — "Top N" son N equipos, nunca separa un dúo.
        const zone = getCutoffZone(rank, rows.length);
        const tr = document.createElement('tr');
        tr.style.cursor = 'pointer';
        tr.style.background = 'rgba(236,72,153,0.05)';
        tr.style.borderBottom = '1px solid rgba(236,72,153,0.1)';
        if (zone) tr.style.boxShadow = `inset 3px 0 0 ${zone.color}`;
        tr.setAttribute('data-id', d.team.player1.id);
        tr.innerHTML = `
            <td>${rank}</td>
            <td>${d.team.player1.nombre} x ${d.team.player2.nombre}</td>
            <td><strong>${d.totalPoints}</strong></td>
            <td>${d.totalKills}</td>
            <td>${d.gamesPlayed}</td>
        `;
        tableGlobal.appendChild(tr);
    });
}

// Estado de filtro/orden de "Gestionar Competidores" (spot, rango de OVR, orden)
let playerModalFilterState = { spot: '', ovrMin: null, ovrMax: null, sortKey: 'ovr', sortDir: 'desc' };

// Filtra (nombre, spot, rango de OVR) y ordena (OVR/Nombre/cada media, asc o desc)
function filterAndSortPlayers(list, { search = '', spot = '', ovrMin = null, ovrMax = null, sortKey = 'ovr', sortDir = 'desc' } = {}) {
    let out = list;
    if (search) out = out.filter(p => p.nombre.toLowerCase().includes(search.toLowerCase()));
    if (spot) out = out.filter(p => p.spot === spot);
    if (ovrMin !== null && !isNaN(ovrMin)) out = out.filter(p => getOvrInfo(p).ovr >= ovrMin);
    if (ovrMax !== null && !isNaN(ovrMax)) out = out.filter(p => getOvrInfo(p).ovr <= ovrMax);

    out = [...out].sort((a, b) => {
        let valA, valB;
        if (sortKey === 'ovr') { valA = getOvrInfo(a).ovr; valB = getOvrInfo(b).ovr; }
        else if (sortKey === 'nombre') { valA = a.nombre.toLowerCase(); valB = b.nombre.toLowerCase(); }
        else { valA = a[sortKey] ?? 0; valB = b[sortKey] ?? 0; }

        if (typeof valA === 'string') {
            return sortDir === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
        }
        return sortDir === 'asc' ? valA - valB : valB - valA;
    });
    return out;
}

function updateSortDirIcon(btn, dir) {
    if (!btn) return;
    btn.innerHTML = dir === 'asc' ? '<i class="fas fa-arrow-up-wide-short"></i>' : '<i class="fas fa-arrow-down-wide-short"></i>';
    btn.title = dir === 'asc' ? 'Ascendente (cambiar a descendente)' : 'Descendente (cambiar a ascendente)';
}

// Devuelve el tramo de corte (si hay alguno) al que pertenece una posición del ranking.
function getCutoffZone(rank, totalPlayers) {
    if (cutoffConfig.enabled && cutoffConfig.top > 0 && rank <= cutoffConfig.top) {
        return { key: 'ascend1', label: cutoffConfig.ascend1Label || 'Ascenso 1', color: CUTOFF_COLORS.ascend1 };
    }
    if (cutoffConfig.ascend2Enabled && cutoffConfig.ascend2Top > 0) {
        const from = (cutoffConfig.top || 0) + 1;
        if (rank >= from && rank <= cutoffConfig.ascend2Top) {
            return { key: 'ascend2', label: cutoffConfig.ascend2Label || 'Ascenso 2', color: CUTOFF_COLORS.ascend2 };
        }
    }
    if (cutoffConfig.descendEnabled && cutoffConfig.descendFrom > 0 &&
        rank >= cutoffConfig.descendFrom && (!totalPlayers || rank <= totalPlayers)) {
        return { key: 'descend', label: cutoffConfig.descendLabel || 'Descenso', color: CUTOFF_COLORS.descend };
    }
    return null;
}
let editingPlayerId = null;
let currentSort = { key: 'totalPoints', direction: 'desc' };

// UI Elements
const setupUI = document.getElementById('setup-ui');
const gameUI = document.getElementById('game-ui');
const btnInit = document.getElementById('btn-init-tournament');
const listMatches = document.getElementById('active-matches-list');
const tableGlobal = document.getElementById('global-leaderboard-body');
const globalLeaderboardHead = document.getElementById('global-leaderboard-head');
const spanQueue = document.getElementById('colaleft');

// Theme toggle
const btnThemeToggle = document.getElementById('btn-theme-toggle');
const themeToggleIcon = document.getElementById('theme-toggle-icon');

function applyTheme(theme) {
    const t = (theme === 'light') ? 'light' : 'dark';
    document.body.dataset.theme = t;
    try { localStorage.setItem('stf_theme', t); } catch {}

    // Icon shows the *target* theme
    if (themeToggleIcon) {
        themeToggleIcon.className = (t === 'light') ? 'fas fa-moon' : 'fas fa-sun';
    }
}

function initTheme() {
    let saved = null;
    try { saved = localStorage.getItem('stf_theme'); } catch {}
    applyTheme(saved || 'dark'); // default is current (dark)
}

// Modal Elements
const modal = document.getElementById('match-modal');
const btnCloseModal = document.getElementById('btn-close-modal');
const modalTitle = document.getElementById('modal-match-title');
const modalLeaderboard = document.getElementById('modal-match-leaderboard');
const modalLog = document.getElementById('modal-match-log');

// Alert Modal Elements
const playerAlertModal = document.getElementById('player-alert-modal');
const playerAlertClose = document.getElementById('player-alert-close');
const playerAlertTitle = document.getElementById('player-alert-title');
const playerAlertMessage = document.getElementById('player-alert-message');
const playerAlertBtn = document.getElementById('player-alert-btn');

let currentOpenMatchId = null;
window.currentOpenMatchId = currentOpenMatchId;
let selectedPlayerId = null; // For the extended leaderboard detail view
let selectedDuoTeamId = null; // Duos: detalle de EQUIPO (ambos jugadores), en vez de uno solo
let selectedMapPlayerId = null;
// Mini modal del jugador seleccionado (el mismo en 2D y en 3D) — ver PlayerCard.js
let playerCard = null;
function getCardMatch() {
    if (!sim || !currentOpenMatchId) return null;
    return sim.activeMatches.find(m => m.id === currentOpenMatchId) || (sim.matchHistory || []).find(m => m.id === currentOpenMatchId) || null;
}
function selectMatchPlayer(id) {
    selectedMapPlayerId = id;
    const host = document.getElementById('match-map-zone');
    if (!playerCard && host) {
        playerCard = new PlayerCard(host, getCardMatch);
        playerCard.onClose = () => { selectedMapPlayerId = null; };
    }
    if (!playerCard) return;
    if (id == null) playerCard.hide(); else playerCard.show(id);
}
let mapDragMoved = false;
let mouseX = 0;
let mouseY = 0;

// Zoom & Pan for Match Map
let mapZoom = 1.0;
let mapPanX = 0;
let mapPanY = 0;
let isPanningMap = false;
let lastMouseX = 0;
let lastMouseY = 0;

// --- IMAGE CACHE for Player Card ---
const _imgCache = {};
function _getImg(src) {
    if (!_imgCache[src]) {
        const img = new Image();
        img.src = src;
        _imgCache[src] = img;
    }
    return _imgCache[src];
}
// Pre-load all weapon/consumable images
const _WEAPON_IMG = {
    // Rifles
    'RIFLE_COMUN': _getImg('img/armas/AR Comun.jpg'),
    'RIFLE_ESPECIAL': _getImg('img/armas/AR Especial.jpg'),
    'RIFLE_SUPERESPECIAL': _getImg('img/armas/AR Super Especial.jpg'),
    'RIFLE_EPICO': _getImg('img/armas/AR Epico.jpg'),
    'RIFLE_LEGENDARIO': _getImg('img/armas/AR Legendario.jpg'),
    // Shotguns
    'SHOTGUN_COMUN': _getImg('img/armas/Escopeta Comun.jpg'),
    'SHOTGUN_ESPECIAL': _getImg('img/armas/Escopeta Especial.jpg'),
    'SHOTGUN_SUPERESPECIAL': _getImg('img/armas/Escopeta Super Especial.jpg'),
    'SHOTGUN_EPICO': _getImg('img/armas/Escopeta Epica.jpg'),
    'SHOTGUN_LEGENDARIO': _getImg('img/armas/Escopeta Legendaria.jpg'),
};
const _HEAL_IMG = {
    'MINI_SHIELD': _getImg('img/Consumibles/Mini Escudo.jpg'),
    'BIG_SHIELD': _getImg('img/Consumibles/Escudo Grande.jpg'),
    'MEDKIT': _getImg('img/Consumibles/Botiquín.jpg'),
    'BANDAGE': _getImg('img/Consumibles/Vendaje.jpg'),
    'CHUG_SPLASH': _getImg('img/Consumibles/Salpicón Saludable.jpg'),
    'SHOCKWAVE': _getImg('img/Consumibles/Granada de Choque.jpg'),
};
// Rarity border colors
const _RARITY_COLOR = {
    COMUN: '#9ca3af',
    ESPECIAL: '#4ade80',
    SUPERESPECIAL: '#60a5fa',
    EPICO: '#c084fc',
    LEGENDARIO: '#fbbf24',
};

// Setup UI Summary Elements
const selectedCountBig = document.getElementById('selected-count-big');

// Player Selection Modal Elements
const playerModal = document.getElementById('player-modal');
const btnOpenPlayers = document.getElementById('btn-open-players');
const btnClosePlayers = document.getElementById('btn-close-players');
const btnConfirmPlayers = document.getElementById('btn-confirm-players');
const modalSelectedCount = document.getElementById('modal-selected-count');
const modalTotalCount = document.getElementById('modal-total-count');
const playerSearchInput = document.getElementById('player-search');
const btnCopyFormat = document.getElementById('btn-copy-format');
const listPlayers = document.getElementById('player-selection-list');
const tabSelectPlayers = document.getElementById('tab-select-players');
const tabCreatePlayers = document.getElementById('tab-create-players');
const tabContentSelect = document.getElementById('tab-content-select');
const tabContentCreate = document.getElementById('tab-content-create');
const subtabIndividual = document.getElementById('subtab-individual');
const subtabBulk = document.getElementById('subtab-bulk');
const subcontentIndividual = document.getElementById('subcontent-individual');
const subcontentBulk = document.getElementById('subcontent-bulk');
const createPlayerNameInput = document.getElementById('create-player-name');
const createPlayerStatsEl = document.getElementById('create-player-stats');
const createPlayerStats = createPlayerStatsEl ? createStatsEditor(createPlayerStatsEl) : null;
if (createPlayerStats) createPlayerStats.set(null);
const createPlayerSpotSelect = document.getElementById('create-player-spot');
const createPlayerMessage = document.getElementById('create-individual-message');
const btnAddIndividualPlayer = document.getElementById('btn-add-individual-player');
const btnCancelEdit = document.getElementById('btn-cancel-edit');
const btnAddBulkPlayers = document.getElementById('btn-add-bulk-players');
const btnClearBulk = document.getElementById('btn-clear-bulk');
const bulkPlayersTextarea = document.getElementById('bulk-players-textarea');
const bulkErrorsContainer = document.getElementById('bulk-errors');

// Scoring Modal Elements
const scoringModal = document.getElementById('scoring-modal');
const btnOpenScoring = document.getElementById('btn-open-scoring');
const btnCancelScoring = document.getElementById('btn-cancel-scoring');
const btnCancelScoringTop = document.getElementById('btn-cancel-scoring-top');
const btnSaveScoring = document.getElementById('btn-save-scoring');
const inputKillPts = document.getElementById('input-kill-pts');
const placementGrid = document.getElementById('placement-inputs-grid');
const scoringSummary = document.getElementById('scoring-summary');

// Full Leaderboard Modal Elements
const fullLeaderboardModal = document.getElementById('full-leaderboard-modal');
const btnOpenFullLeaderboard = document.getElementById('btn-open-full-leaderboard');
const btnCloseFullLeaderboard = document.getElementById('btn-close-full-leaderboard');
const btnBackLeaderboard = document.getElementById('btn-back-leaderboard');
const tableFullLeaderboard = document.getElementById('full-leaderboard-body');
const leaderboardTableContainer = document.getElementById('leaderboard-table-container');
const leaderboardFiltersBar = document.getElementById('leaderboard-filters');
const playerDetailContainer = document.getElementById('player-detail-container');
const leaderboardTitle = document.getElementById('full-leaderboard-title');
const leaderboardSubtitle = document.getElementById('full-leaderboard-subtitle');

// Live Config Modal Elements
const liveConfigModal = document.getElementById('live-config-modal');
const btnCloseLiveConfig = document.getElementById('btn-close-live-config');
const btnApplyLiveConfig = document.getElementById('btn-apply-live-config');

// Right Column Interactive Cards
const cardMap = document.getElementById('card-map');
const cardStats = document.getElementById('card-stats');
const cardSettings = document.getElementById('card-settings');
const cardCutoff = document.getElementById('card-cutoff');

// Stats Modal (locked)
const statsModal = document.getElementById('stats-modal');
const btnCloseStats = document.getElementById('btn-close-stats');

// Spot Map Modal Elements
const spotMapModal = document.getElementById('spot-map-modal');
const spotMapCanvas = document.getElementById('spot-map-canvas');
const btnCloseSpotMap = document.getElementById('btn-close-spot-map');

// Match Map Elements
const matchMapCanvas = document.getElementById('match-map-canvas');
const matchMapCtx = matchMapCanvas ? matchMapCanvas.getContext('2d') : null;
const mapImage = new Image();
mapImage.src = 'img/mapa.png';
mapImage.onload = () => {
    analyzeMap();
    // Mundo 3D para la IA (línea de visión, caminos, coberturas). Se genera en segundo plano.
    setTimeout(() => initWorld(), 300);
};
const busImage = new Image();
busImage.src = 'img/bus.png';
const chestImage = new Image();
chestImage.src = 'img/Cofre.png';
const rebootVanImage = new Image();
rebootVanImage.src = 'img/reboot_van.webp';
const LOOT_IMAGES = {
    RIFLE: {
        COMUN: new Image(),
        ESPECIAL: new Image(),
        SUPERESPECIAL: new Image(),
        EPICO: new Image(),
        LEGENDARIO: new Image()
    },
    SHOTGUN: {
        COMUN: new Image(),
        ESPECIAL: new Image(),
        SUPERESPECIAL: new Image(),
        EPICO: new Image(),
        LEGENDARIO: new Image()
    },
    ITEMS: {
        MINI_SHIELD: new Image(),
        BIG_SHIELD: new Image(),
        MEDKIT: new Image(),
        BANDAGE: new Image(),
        CHUG_SPLASH: new Image(),
        SHOCKWAVE: new Image()
    }
};
LOOT_IMAGES.RIFLE.COMUN.src = 'img/armas/AR Comun.jpg';
LOOT_IMAGES.RIFLE.ESPECIAL.src = 'img/armas/AR Especial.jpg';
LOOT_IMAGES.RIFLE.SUPERESPECIAL.src = 'img/armas/AR Super Especial.jpg';
LOOT_IMAGES.RIFLE.EPICO.src = 'img/armas/AR Epico.jpg';
LOOT_IMAGES.RIFLE.LEGENDARIO.src = 'img/armas/AR Legendario.jpg';
LOOT_IMAGES.SHOTGUN.COMUN.src = 'img/armas/Escopeta Comun.jpg';
LOOT_IMAGES.SHOTGUN.ESPECIAL.src = 'img/armas/Escopeta Especial.jpg';
LOOT_IMAGES.SHOTGUN.SUPERESPECIAL.src = 'img/armas/Escopeta Super Especial.jpg';
LOOT_IMAGES.SHOTGUN.EPICO.src = 'img/armas/Escopeta Epica.jpg';
LOOT_IMAGES.SHOTGUN.LEGENDARIO.src = 'img/armas/Escopeta Legendaria.jpg';

LOOT_IMAGES.ITEMS.MINI_SHIELD.src = 'img/Consumibles/Mini Escudo.jpg';
LOOT_IMAGES.ITEMS.BIG_SHIELD.src = 'img/Consumibles/Escudo Grande.jpg';
LOOT_IMAGES.ITEMS.MEDKIT.src = 'img/Consumibles/Botiquín.jpg';
LOOT_IMAGES.ITEMS.BANDAGE.src = 'img/Consumibles/Vendaje.jpg';
LOOT_IMAGES.ITEMS.CHUG_SPLASH.src = 'img/Consumibles/Salpicón Saludable.jpg';
LOOT_IMAGES.ITEMS.SHOCKWAVE.src = 'img/Consumibles/Granada de Choque.jpg';

const miniShieldImage = LOOT_IMAGES.ITEMS.MINI_SHIELD;

// Cutoff Widget Elements
const cutoffWidget = document.getElementById('cutoff-widget');
const cutoffInactiveMsg = document.getElementById('cutoff-inactive-msg');
const cutoffActiveContent = document.getElementById('cutoff-active-content');
const cutoffBlocksContainer = document.getElementById('cutoff-blocks');

// Escapa texto libre (p.ej. nombres de corte editados por el usuario) antes de insertarlo en innerHTML.
function escapeHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

// Lista de tramos activos, en el orden en que deben mostrarse en el widget.
function getActiveCutoffCuts() {
    const cuts = [];
    if (cutoffConfig.enabled && cutoffConfig.top > 0) {
        cuts.push({ key: 'ascend1', label: cutoffConfig.ascend1Label || 'Ascenso 1', color: CUTOFF_COLORS.ascend1, rank: cutoffConfig.top });
    }
    if (cutoffConfig.ascend2Enabled && cutoffConfig.ascend2Top > 0) {
        cuts.push({ key: 'ascend2', label: cutoffConfig.ascend2Label || 'Ascenso 2', color: CUTOFF_COLORS.ascend2, rank: cutoffConfig.ascend2Top });
    }
    if (cutoffConfig.descendEnabled && cutoffConfig.descendFrom > 0) {
        cuts.push({ key: 'descend', label: cutoffConfig.descendLabel || 'Descenso', color: CUTOFF_COLORS.descend, rank: cutoffConfig.descendFrom });
    }
    return cuts;
}

// Elimination Cup: en la tarjeta del CORTE (sin corte en este torneo) sale la eliminación: cuántos se
// eliminan por partida ahora, cuándo sube, cuántos siguen vivos y si el jugador está vivo o eliminado.
function cupPanelHtml(cup) {
    const line = (a, b) => `<div style="display:flex; justify-content:space-between; font-size:0.85rem; margin-bottom:0.3rem;"><span style="color:var(--text-secondary)">${a}</span><strong>${b}</strong></div>`;
    if (cup === 'bounty') return BOUNTY_TIERS.map(([to, pts], i) => line(`Top ${i ? BOUNTY_TIERS[i - 1][0] + 1 : 1}-${to}%`, `${pts} pts`)).join('') + line('Sin partidas jugadas', '2 pts');
    if (cup === 'reverse') return line('Puntos al empezar', `${sim.reverse.start}`) + line('Ganar la partida', `${sim.scoring.placements[1]} pts`) + line('Último puesto', 'no resta') + line('Cada baja', `${sim.scoring.kill} pt`);
    const left = winsLeft(sim), me = sim.human && sim.humanEntry(), ok = me && isQualified(sim, me), out = me && !ok && !left;
    const [bg, col, icon, text] = ok ? ['16,185,129', '#34d399', 'trophy', 'CLASIFICADO'] : out ? ['239,68,68', '#f87171', 'xmark', 'FUERA'] : ['234,179,8', '#facc15', 'hourglass-half', 'SIN PLAZA'];
    return `${me ? `<div style="display:flex; align-items:center; justify-content:space-between; padding:0.55rem 0.7rem; border-radius:10px; margin-bottom:0.6rem; font-weight:800; background:rgba(${bg},0.15); border:1px solid rgba(${bg},0.5); color:${col};">
            <span>${escapeHtml(sim.human.nombre)}</span><span><i class="fas fa-${icon}"></i> ${text}</span></div>` : ''}
        <div style="text-align:center; margin-bottom:0.5rem;"><div style="font-size:2.2rem; font-weight:900; line-height:1; color:${left ? '#facc15' : '#34d399'};">${left}</div>
            <div style="font-size:0.8rem; color:var(--text-secondary);">${left ? (left === 1 ? 'victoria para completar la final' : 'victorias para completar la final') : 'La final está completa'}</div></div>
        ${line('Clasificados', `${sim.winners.done.length} / ${sim.winners.seats}`)}${line(sim.isDuos ? 'Dúos en juego' : 'Jugadores en juego', Math.round(unitsLeft(sim)))}`;
}

function updateElimPanel() {
    const card = document.getElementById('card-cutoff');
    if (!card) return;
    let box = document.getElementById('elim-widget');
    const cup = sim && !sim.netGuest ? (sim.winners ? 'winners' : sim.bounty ? 'bounty' : sim.reverse ? 'reverse' : '') : '';   // (copas especiales: cupRules.js)
    const on = !!(sim && sim.elimination && typeof sim.elimPerGameAt === 'function') || !!cup;
    const title = card.querySelector('.right-card__title'), desc = card.querySelector('.right-card__desc');
    const cut = document.getElementById('cutoff-widget');
    if (!on) {
        if (box) { box.remove(); if (title) title.textContent = 'CORTE'; if (desc) desc.textContent = 'Puntos necesarios para entrar en el TOP.'; if (cut) cut.style.display = ''; }
        return;
    }
    if (!box) {
        box = document.createElement('div');
        box.id = 'elim-widget';
        box.className = 'cutoff-card';
        card.appendChild(box);
    }
    if (cut) cut.style.display = 'none';
    if (cup) {
        const T = { winners: ['CLASIFICACIÓN A LA FINAL', 'Ganando una partida se consigue plaza.'], bounty: ['PUNTOS POR BAJA', 'Según el puesto del rival en el torneo al empezar la partida.'], reverse: ['CUENTA ATRÁS', 'Los puestos y las bajas restan: gana quien menos puntos tiene.'] }[cup];
        if (title) title.textContent = T[0];
        if (desc) desc.textContent = T[1];
        box.innerHTML = cupPanelHtml(cup);
        return;
    }
    if (title) title.textContent = 'ELIMINACIÓN';
    if (desc) desc.textContent = 'Los últimos de cada partida quedan fuera del torneo.';
    const e = sim.elimination;
    const total = sim.allPlayers.length;
    const final = sim.elimFinalMatchId !== null;
    const out = final ? sim.allPlayers.length - Math.max(0, e.finalSize) : sim.finishedPlayers.length;
    const alive = Math.max(0, total - out);
    const next = !final && sim.isRunning ? sim.elimNextStep() : null;
    const fmt = (ms) => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
    const me = sim.human;   // (el jugador que lleva el usuario, si juega)
    const meOut = me && sim.isEliminated(me.id);
    box.innerHTML = `
        ${me ? `<div style="display:flex; align-items:center; justify-content:space-between; padding:0.55rem 0.7rem; border-radius:10px; margin-bottom:0.6rem; font-weight:800; background:${meOut ? 'rgba(239,68,68,0.15)' : 'rgba(16,185,129,0.15)'}; border:1px solid ${meOut ? 'rgba(239,68,68,0.5)' : 'rgba(16,185,129,0.5)'}; color:${meOut ? '#f87171' : '#34d399'};">
            <span>${escapeHtml(me.nombre)}</span><span><i class="fas fa-${meOut ? 'skull' : 'heart-pulse'}"></i> ${meOut ? 'ELIMINADO' : 'VIVO'}</span></div>` : ''}
        <div style="display:flex; justify-content:space-between; font-size:0.9rem; margin-bottom:0.35rem;"><span style="color:var(--text-secondary)">Se eliminan por partida</span><strong style="color:#f87171; font-size:1.1rem;">${final ? '—' : sim.elimPerGameAt()}</strong></div>
        ${next ? `<div style="display:flex; justify-content:space-between; font-size:0.85rem; margin-bottom:0.35rem;"><span style="color:var(--text-secondary)">Pasan a ${next.perGame}</span><strong>en ${fmt(next.inMs)}</strong></div>` : ''}
        <div style="display:flex; justify-content:space-between; font-size:0.85rem;"><span style="color:var(--text-secondary)">${final ? 'Jugando la final' : `Vivos (final con ${e.finalSize})`}</span><strong>${alive} / ${total}</strong></div>`;
}

function updateCutoffWidgetState() {
    if (!cutoffWidget) return;

    const activeCuts = getActiveCutoffCuts();

    if (activeCuts.length > 0) {
        if (cutoffInactiveMsg) cutoffInactiveMsg.style.display = 'none';
        if (cutoffActiveContent) cutoffActiveContent.style.display = 'block';
        if (cutoffBlocksContainer) {
            cutoffBlocksContainer.innerHTML = activeCuts.map(cut => `
                <div class="cutoff-block" data-cut="${cut.key}" style="border-left-color: ${cut.color};">
                    <div class="cutoff-block__label" style="color: ${cut.color};">${escapeHtml(cut.label)}</div>
                    <div class="cutoff-block__value">TOP <span data-cutoff-top>${cut.rank}</span>: <span data-cutoff-pts>0</span> PTS</div>
                    <div class="cutoff-block__sub" data-cutoff-player>-</div>
                </div>
            `).join('');
        }
        // Los puntos/nombre de cada bloque se recalculan en updateUI()
    } else {
        if (cutoffInactiveMsg) cutoffInactiveMsg.style.display = 'block';
        if (cutoffActiveContent) cutoffActiveContent.style.display = 'none';
    }
}

// Texto resumen para las tarjetas de "Corte" (setup y ajustes en vivo).
function getCutoffSummaryText() {
    const cuts = getActiveCutoffCuts();
    if (cuts.length === 0) return 'Sin tramos activos';
    return cuts.map(c => `${c.label} (Top ${c.rank})`).join(' · ');
}

function updateCutoffSummaryTexts() {
    const text = getCutoffSummaryText();
    const setupEl = document.getElementById('cutoff-summary-text-setup');
    const liveEl = document.getElementById('cutoff-summary-text-live');
    if (setupEl) setupEl.textContent = text;
    if (liveEl) liveEl.textContent = text;
    updateSetupSummary();
}

// Refresca la caja-resumen de la tarjeta "Ajustes Generales" (los valores en sí viven
// dentro del modal de Ajustes Avanzados).
function updateSetupSummary() {
    const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };

    const maxMatches = document.getElementById('config-max-matches')?.value || '10';
    const maxTime = document.getElementById('config-max-time')?.value || '40';
    setVal('summary-max-matches', maxMatches);
    setVal('summary-max-time', `${maxTime} min`);

    const teamsPerMatch = Math.max(1, Math.floor(playersPerMatch / 2));
    setVal('summary-players-label', customTournamentIsDuos ? 'Equipos por Partida' : 'Jugadores por Partida');
    setVal('summary-players', customTournamentIsDuos ? teamsPerMatch : playersPerMatch);

    setVal('summary-cutoff', getCutoffSummaryText());

    const rebootOn = document.getElementById('config-reboot-mode')?.checked;
    setVal('summary-reboot', rebootOn ? 'Activado' : 'Desactivado');
}

// --- MODAL DE CONFIGURACIÓN DE CORTE (pro UX, compartido entre setup y ajustes en vivo) ---

function initCutoffConfigModal() {
    const modal = document.getElementById('cutoff-config-modal');
    const btnOpenSetup = document.getElementById('btn-open-cutoff-config');
    const btnOpenLive = document.getElementById('btn-open-cutoff-config-live');
    const btnClose = document.getElementById('btn-close-cutoff-config');
    const btnCancel = document.getElementById('btn-cancel-cutoff-config');
    const btnApply = document.getElementById('btn-apply-cutoff-config');

    if (btnOpenSetup) btnOpenSetup.addEventListener('click', openCutoffConfigModal);
    if (btnOpenLive) btnOpenLive.addEventListener('click', openCutoffConfigModal);
    if (btnClose) btnClose.addEventListener('click', closeCutoffConfigModal);
    if (btnCancel) btnCancel.addEventListener('click', closeCutoffConfigModal);
    if (btnApply) btnApply.addEventListener('click', applyCutoffConfigModal);

    if (modal) {
        modal.addEventListener('click', (e) => { if (e.target === modal) closeCutoffConfigModal(); });
        // Vista previa en vivo mientras se edita (nombres, tops, interruptores)
        modal.addEventListener('input', renderCutoffPreviewBar);
        modal.addEventListener('change', renderCutoffPreviewBar);
    }
}

function openCutoffConfigModal() {
    populateCutoffConfigModal();
    const modal = document.getElementById('cutoff-config-modal');
    if (modal) modal.style.display = 'flex';
}

function closeCutoffConfigModal() {
    const modal = document.getElementById('cutoff-config-modal');
    if (modal) modal.style.display = 'none';
}

function populateCutoffConfigModal() {
    const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
    const setChecked = (id, val) => { const el = document.getElementById(id); if (el) el.checked = !!val; };

    setChecked('cutoff-modal-ascend1-enabled', cutoffConfig.enabled);
    setVal('cutoff-modal-ascend1-label', cutoffConfig.ascend1Label || 'Ascenso 1');
    setVal('cutoff-modal-ascend1-top', cutoffConfig.top || '');

    setChecked('cutoff-modal-ascend2-enabled', cutoffConfig.ascend2Enabled);
    setVal('cutoff-modal-ascend2-label', cutoffConfig.ascend2Label || 'Ascenso 2');
    setVal('cutoff-modal-ascend2-top', cutoffConfig.ascend2Top || '');

    setChecked('cutoff-modal-descend-enabled', cutoffConfig.descendEnabled);
    setVal('cutoff-modal-descend-label', cutoffConfig.descendLabel || 'Descenso');
    setVal('cutoff-modal-descend-from', cutoffConfig.descendFrom || '');

    renderCutoffPreviewBar();
}

// Total meramente visual para dibujar la barra de vista previa (no afecta al torneo real)
function getCutoffPreviewTotal(top, ascend2Top, descendFrom) {
    let contextTotal;
    if (sim) {
        contextTotal = (sim.isDuos && sim.teams) ? sim.teams.length : sim.allPlayers.length;
    } else {
        const configPlayers = parseInt(document.getElementById('config-players-per-match')?.value) || 20;
        contextTotal = customTournamentIsDuos ? Math.max(1, Math.floor(configPlayers / 2)) : configPlayers;
    }
    return Math.max(top, ascend2Top, descendFrom, contextTotal, 10);
}

function renderCutoffPreviewBar() {
    const bar = document.getElementById('cutoff-preview-bar');
    const totalLabel = document.getElementById('cutoff-preview-total-label');
    if (!bar) return;

    const ascend1Enabled = document.getElementById('cutoff-modal-ascend1-enabled')?.checked;
    const top = parseInt(document.getElementById('cutoff-modal-ascend1-top')?.value) || 0;
    const ascend2Enabled = document.getElementById('cutoff-modal-ascend2-enabled')?.checked;
    const ascend2Top = parseInt(document.getElementById('cutoff-modal-ascend2-top')?.value) || 0;
    const descendEnabled = document.getElementById('cutoff-modal-descend-enabled')?.checked;
    const descendFrom = parseInt(document.getElementById('cutoff-modal-descend-from')?.value) || 0;

    const total = getCutoffPreviewTotal(top, ascend2Top, descendFrom);
    if (totalLabel) totalLabel.textContent = `Top ${total}`;

    // Recorremos cada posición y coloreamos, luego colapsamos en tramos contiguos del mismo color
    const runs = [];
    for (let rank = 1; rank <= total; rank++) {
        let color = 'transparent';
        if (ascend1Enabled && top > 0 && rank <= top) color = CUTOFF_COLORS.ascend1;
        else if (ascend2Enabled && ascend2Top > 0 && rank > top && rank <= ascend2Top) color = CUTOFF_COLORS.ascend2;
        else if (descendEnabled && descendFrom > 0 && rank >= descendFrom) color = CUTOFF_COLORS.descend;

        const last = runs[runs.length - 1];
        if (last && last.color === color) last.count++;
        else runs.push({ color, count: 1 });
    }

    bar.innerHTML = runs.map(r => `<div style="flex: ${r.count}; background: ${r.color};"></div>`).join('');
}

function applyCutoffConfigModal() {
    cutoffConfig.enabled = document.getElementById('cutoff-modal-ascend1-enabled')?.checked || false;
    cutoffConfig.ascend1Label = (document.getElementById('cutoff-modal-ascend1-label')?.value || '').trim() || 'Ascenso 1';
    cutoffConfig.top = parseInt(document.getElementById('cutoff-modal-ascend1-top')?.value) || 0;

    cutoffConfig.ascend2Enabled = document.getElementById('cutoff-modal-ascend2-enabled')?.checked || false;
    cutoffConfig.ascend2Label = (document.getElementById('cutoff-modal-ascend2-label')?.value || '').trim() || 'Ascenso 2';
    cutoffConfig.ascend2Top = parseInt(document.getElementById('cutoff-modal-ascend2-top')?.value) || 0;

    cutoffConfig.descendEnabled = document.getElementById('cutoff-modal-descend-enabled')?.checked || false;
    cutoffConfig.descendLabel = (document.getElementById('cutoff-modal-descend-label')?.value || '').trim() || 'Descenso';
    cutoffConfig.descendFrom = parseInt(document.getElementById('cutoff-modal-descend-from')?.value) || 0;

    updateCutoffSummaryTexts();
    updateCutoffWidgetState();
    if (sim) updateUI();
    closeCutoffConfigModal();
}

// --- TU SKIN Y TU PICO (tarjeta "Participar yo") ---
// Botón con la skin y el pico actuales; al pulsarlo, una ventana con dos apartados (Skins y Picos)
// con las miniaturas de todos y el elegido marcado. Se eligen por separado, en cualquier
// combinación (los bots llevan siempre el pico de su skin). Lo guarda y lo aplica SkinStore.js,
// también en una partida en curso. Se carga con import() y solo aparece si SkinStore trae la API.
async function initLookPicker() {
    const btn = document.getElementById('play-join-look');
    if (!btn) return;
    let S;
    try { S = await import('./SkinStore.js'); } catch (e) { return; }
    if (typeof S.skinChoices !== 'function' || typeof S.chooseSkin !== 'function') return;

    const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const SMALL = { w: 96, h: 112 }, BIG = { w: 150, h: 180 };
    const thumbOf = (kind, id, size) => (kind === 'skin' ? S.skinThumb(id, size) : kind === 'glider' ? S.gliderThumb(id, size) : S.pickThumb(id, size)).catch(() => '');
    const nameOf = async (kind, id) => {
        const list = kind === 'skin' ? await S.skinChoices() : await S.pickChoices();
        return (list.find(x => x.id === id) || {}).name || id;
    };

    if (!document.getElementById('look-style')) {
        const st = document.createElement('style');
        st.id = 'look-style';
        st.textContent = `
.look-btn { display:flex; align-items:center; gap:8px; padding:4px 10px 4px 4px; border-radius:10px; border:1px solid rgba(148,163,184,0.4); background:rgba(15,23,42,0.6); color:inherit; cursor:pointer; font:inherit; }
.look-btn:hover { border-color:#f97316; }
.look-thumbs { display:flex; }
.look-thumbs img { width:38px; height:44px; object-fit:contain; border-radius:6px; background:rgba(255,255,255,0.05); }
.look-thumbs img + img { margin-left:-6px; }
.look-txt { display:flex; flex-direction:column; line-height:1.15; text-align:left; max-width:130px; }
.look-txt b, .look-txt small { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.look-txt small { opacity:0.75; font-size:0.75rem; }
.look-modal { position:fixed; inset:0; z-index:10050; display:flex; align-items:center; justify-content:center; background:rgba(2,6,23,0.72); padding:16px; }
.look-box { width:min(860px,100%); max-height:88vh; display:flex; flex-direction:column; border-radius:16px; border:1px solid rgba(139,92,246,0.45); background:#0f172a; color:#e2e8f0; box-shadow:0 20px 60px rgba(0,0,0,0.5); }
.look-head { display:flex; align-items:center; gap:10px; padding:14px 18px; border-bottom:1px solid rgba(148,163,184,0.2); }
.look-head h3 { margin:0; flex:1; font-size:1.1rem; }
.look-tab { padding:7px 14px; border-radius:8px; border:1px solid rgba(148,163,184,0.35); background:transparent; color:inherit; cursor:pointer; font:inherit; }
.look-tab.on { background:#8b5cf6; border-color:#8b5cf6; color:#fff; }
.look-close { background:none; border:none; color:inherit; font-size:1.5rem; cursor:pointer; padding:0 4px; }
.look-note { padding:8px 18px 0; font-size:0.82rem; opacity:0.75; }
.look-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(130px,1fr)); gap:10px; padding:14px 18px 18px; overflow:auto; }
.look-item { display:flex; flex-direction:column; align-items:center; gap:6px; padding:8px; border-radius:12px; border:2px solid rgba(148,163,184,0.2); background:rgba(30,41,59,0.6); color:inherit; cursor:pointer; font:inherit; }
.look-item:hover { border-color:rgba(249,115,22,0.7); }
.look-item.on { border-color:#f97316; background:rgba(249,115,22,0.14); }
.look-item .ph { width:100%; aspect-ratio:5/6; display:flex; align-items:center; justify-content:center; border-radius:8px; background:rgba(255,255,255,0.04); font-size:0.75rem; opacity:0.85; }
.look-item img { width:100%; height:100%; object-fit:contain; }
.look-item span { font-size:0.82rem; text-align:center; line-height:1.2; }
.look-item small { font-size:0.7rem; opacity:0.6; }`;
        document.head.appendChild(st);
    }

    // Botón de la tarjeta: miniaturas y nombres de lo elegido ahora
    let paint = 0;
    const refreshButton = async () => {
        const n = ++paint;
        const skin = S.chosenSkin(), pick = S.chosenPick();
        const [sName, pName, sImg, pImg] = await Promise.all([nameOf('skin', skin), nameOf('pick', pick), thumbOf('skin', skin, SMALL), thumbOf('pick', pick, SMALL)]);
        if (n !== paint) return;
        document.getElementById('play-join-look-skin-name').textContent = sName;
        document.getElementById('play-join-look-pick-name').textContent = '⛏ ' + pName;
        document.getElementById('play-join-look-skin').src = sImg || '';
        document.getElementById('play-join-look-pick').src = pImg || '';
    };
    btn.hidden = false;
    // Las miniaturas se hacen con WebGL: la del botón, cuando el navegador esté libre (no al cargar)
    (window.requestIdleCallback || ((f) => setTimeout(f, 1500)))(() => refreshButton());
    window.addEventListener('stf-skins', () => refreshButton());

    let tab = 'skin', modal = null;
    const close = () => { if (modal) { modal.remove(); modal = null; } };
    const render = async () => {
        if (!modal) return;
        const list = tab === 'skin' ? await S.skinChoices() : tab === 'glider' ? await S.gliderChoices() : await S.pickChoices();
        const cur = tab === 'skin' ? S.chosenSkin() : tab === 'glider' ? S.chosenGlider() : S.chosenPick();
        modal.querySelectorAll('.look-tab').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
        modal.querySelector('.look-note').textContent = tab === 'skin'
            ? 'Elige tu skin. El pico lo eliges aparte: cualquier pico con cualquier skin.'
            : tab === 'glider' ? 'Elige tu ala delta o paraguas para la caída. Los bots llevan siempre la de su skin.'
            : 'Elige tu pico. «El de mi skin» cambia contigo si cambias de skin. Los bots llevan siempre el de su skin.';
        const grid = modal.querySelector('.look-grid');
        grid.innerHTML = list.map(x => `<button type="button" class="look-item${x.id === cur ? ' on' : ''}" data-id="${esc(x.id)}">
            <div class="ph">Cargando…</div><span>${esc(x.name)}</span>${x.builtin ? '' : '<small>Subida</small>'}</button>`).join('');
        // Miniaturas de una en una (WebGL, con caché en SkinStore)
        const want = tab;
        for (const el of grid.querySelectorAll('.look-item')) {
            if (!modal || tab !== want) return;
            const src = await thumbOf(want, el.dataset.id, BIG);
            if (!modal || tab !== want) return;
            el.querySelector('.ph').innerHTML = src ? `<img alt="" src="${src}">` : 'Sin vista previa';
        }
    };
    const open = () => {
        close();
        modal = document.createElement('div');
        modal.className = 'look-modal';
        modal.innerHTML = `<div class="look-box" role="dialog" aria-label="Tu aspecto">
            <div class="look-head"><h3>Tu aspecto</h3>
                <button type="button" class="look-tab" data-tab="skin">Skins</button>
                <button type="button" class="look-tab" data-tab="pick">Picos</button>
                <button type="button" class="look-tab" data-tab="glider">Alas delta</button>
                <button type="button" class="look-close" title="Cerrar">×</button></div>
            <div class="look-note"></div>
            <div class="look-grid"></div></div>`;
        document.body.appendChild(modal);
        modal.addEventListener('click', (e) => {
            if (e.target === modal || e.target.closest('.look-close')) return close();
            const t = e.target.closest('.look-tab');
            if (t) { tab = t.dataset.tab; render(); return; }
            const it = e.target.closest('.look-item');
            if (!it) return;
            if (tab === 'skin') S.chooseSkin(it.dataset.id); else if (tab === 'glider') S.chooseGlider(it.dataset.id); else S.choosePick(it.dataset.id);
            modal.querySelectorAll('.look-item').forEach(b => b.classList.toggle('on', b === it));
        });
        render();
    };
    btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); open(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && modal) close(); });
}

function init() {
    initTheme();
    window.launchTournament = launchTournament;
    TournamentPlay.init(); // modo Jugar dentro del torneo (casilla "Participar yo", Listo, vista jugable)
    initOnlineTourney();   // menú ONLINE: torneo y carrera con un amigo (play/net/tourney.js)
    initLookPicker();      // tarjeta "Participar yo": tu skin y tu pico

    if (modalTotalCount) modalTotalCount.textContent = allPlayersData.length;
    renderPlayerSelection();
    updateSelectedCount();
    renderScoringInputs();
    updateHeaderSetupStats();
    updateCutoffSummaryTexts();
    updateSetupSummary();
    initCutoffConfigModal();

    // Add event listeners
    document.getElementById('btn-select-all').addEventListener('click', () => setAllPlayersSelection(true));
    document.getElementById('btn-deselect-all').addEventListener('click', () => setAllPlayersSelection(false));

    const btnToggleTimer = document.getElementById('btn-toggle-timer');
    if (btnToggleTimer) {
        btnToggleTimer.addEventListener('click', () => {
            isTimerCountdown = !isTimerCountdown;
            // Immediate update if sim is running
            if (sim && sim.isRunning) {
                let elapsed = 0;
                if (sim.isPaused) {
                    elapsed = sim.pauseStartTime - sim.startTime;
                } else {
                    elapsed = Date.now() - sim.startTime;
                }
                globalThis.updateTimerUI(elapsed, sim.maxTime);
            }
        });
    }

    const btnPauseResume = document.getElementById('btn-pause-resume');
    if (btnPauseResume) {
        btnPauseResume.addEventListener('click', () => {
            if (sim && sim.isRunning) {
                if (sim.isPaused) {
                    sim.resume();
                    btnPauseResume.innerHTML = '<i class="fas fa-pause"></i>';
                    btnPauseResume.title = 'Pausar Torneo';
                    btnPauseResume.style.color = 'var(--text-secondary)';
                } else {
                    sim.pause();
                    btnPauseResume.innerHTML = '<i class="fas fa-play"></i>';
                    btnPauseResume.title = 'Reanudar Torneo';
                    btnPauseResume.style.color = '#ef4444'; // Red to indicate pause
                }
            }
        });
    }

    document.getElementById('sim-speed')?.addEventListener('click', (e) => {
        const b = e.target.closest('[data-speed]');
        if (b && sim && sim.setSpeed) { sim.setSpeed(+b.dataset.speed); updateSpeedUI(); }
    });

    const btnBackTournament = document.getElementById('btn-back-tournament');
    if (btnBackTournament) {
        btnBackTournament.addEventListener('click', goBackFromTournament);
    }

    // Event Delegation for Match Buttons
    listMatches.addEventListener('click', (e) => {
        console.log('listMatches clicked', e.target);
        const btn = e.target.closest('.btn-view-match');
        if (btn) {
            console.log('Match button detected, ID:', btn.getAttribute('data-id'));
            const id = parseInt(btn.getAttribute('data-id'));
            openMatch(id);
        }
    });

    // Event Delegation for Global Leaderboard (Left)
    tableGlobal.addEventListener('click', (e) => {
        const tr = e.target.closest('tr');
        if (!tr) return;
        if (sim && sim.isDuos) {
            const p1Id = tr.getAttribute('data-id');
            if (!p1Id) return;
            const team = sim.teams.find(t => t.player1.id === parseInt(p1Id));
            if (!team) return;
            openFullLeaderboard();
            showDuoDetail(team.id);
        } else if (tr.getAttribute('data-id')) {
            const id = parseInt(tr.getAttribute('data-id'));
            openFullLeaderboard(); // Open the modal
            showPlayerDetail(id);  // Show specific player
        }
    });

    // Event Delegation for Full Leaderboard Modal
    tableFullLeaderboard.addEventListener('click', (e) => {
        const row = e.target.closest('tr');
        if (!row) return;
        if (row.hasAttribute('data-duo-team-id')) {
            showDuoDetail(parseInt(row.getAttribute('data-duo-team-id')));
        } else if (row.hasAttribute('data-id')) {
            showPlayerDetail(parseInt(row.getAttribute('data-id')));
        }
    });

    // Sorting functionality
    document.querySelectorAll('th[data-sort]').forEach(th => {
        th.style.transition = 'background 0.2s';
        th.addEventListener('mouseover', () => th.style.background = 'rgba(255,255,255,0.05)');
        th.addEventListener('mouseout', () => th.style.background = 'transparent');
        
        th.addEventListener('click', () => {
            const key = th.getAttribute('data-sort');
            if (currentSort.key === key) {
                currentSort.direction = currentSort.direction === 'desc' ? 'asc' : 'desc';
            } else {
                currentSort.key = key;
                currentSort.direction = 'desc';
            }
            
            // Update UI to show current sort
            document.querySelectorAll('th[data-sort]').forEach(header => {
                header.style.color = 'var(--text-secondary)';
                header.innerHTML = header.innerHTML.replace(/ (↑|↓)$/, '');
            });
            th.style.color = 'var(--accent-color)';
            th.innerHTML += currentSort.direction === 'asc' ? ' ↑' : ' ↓';
            
            updateFullLeaderboard();
        });
    });

    const sliderPlayers = document.getElementById('config-players-per-match');
    const valPlayers = document.getElementById('val-players-per-match');

    if (sliderPlayers) {
        sliderPlayers.addEventListener('input', () => {
            playersPerMatch = parseInt(sliderPlayers.value);
            valPlayers.textContent = playersPerMatch;

            // Sync with code defaults
            const defaults = LOBBY_DEFAULTS[playersPerMatch] || LOBBY_DEFAULTS[16];
            scoringSystem = JSON.parse(JSON.stringify(defaults));

            // Si Ascenso 1 sigue en un valor por defecto, lo sincronizamos — en Duos el Corte
            // es por EQUIPO (USER REQUEST), así que se sincroniza a nº de equipos, no jugadores.
            const teamsPerMatch = Math.max(1, Math.floor(playersPerMatch / 2));
            if (customTournamentIsDuos) {
                if (cutoffConfig.top === 8 || cutoffConfig.top === 10 || cutoffConfig.top === 16 || cutoffConfig.top === 20) {
                    cutoffConfig.top = teamsPerMatch;
                    updateCutoffSummaryTexts();
                }
            } else if (cutoffConfig.top === 16 || cutoffConfig.top === 20) {
                cutoffConfig.top = playersPerMatch;
                updateCutoffSummaryTexts();
            }
            renderScoringInputs();
            scoringSummary.textContent = `Kill: ${scoringSystem.kill} | Win: ${scoringSystem.placements[1]} | Top 2: ${scoringSystem.placements[2]}`;
            updateTeamsPerMatchHint();
            updateSetupSummary();
        });
    }

    const btnRand = document.getElementById('btn-random-players');
    if (btnRand) btnRand.addEventListener('click', () => setRandomPlayersSelection(playersPerMatch));
    
    if (btnCopyFormat) btnCopyFormat.addEventListener('click', copyPlayersToBulkFormat);

    const rebootModeCheck = document.getElementById('config-reboot-mode');
    if (rebootModeCheck) {
        rebootModeCheck.addEventListener('change', (e) => {
            if (e.target.checked) {
                scoringSystem.placements[1] = 1000;
                updateScoringSummary();
            }
            updateSetupSummary();
        });
    }

    btnInit.addEventListener('click', startTournament);

    // Map Mouse Tracking
    if (matchMapCanvas) {
        matchMapCanvas.addEventListener('mousemove', (e) => {
            const rect = matchMapCanvas.getBoundingClientRect();
            mouseX = e.clientX - rect.left;
            mouseY = e.clientY - rect.top;
        });

        matchMapCanvas.addEventListener('click', (e) => {
            if (mapDragMoved) return;
            const rect = matchMapCanvas.getBoundingClientRect();
            const clickX = e.clientX - rect.left;
            const clickY = e.clientY - rect.top;

            let clickedSomeone = false;
            let matchToRender = null;
            if (sim && currentOpenMatchId) {
                matchToRender = sim.activeMatches.find(m => m.id === currentOpenMatchId) || sim.matchHistory.find(m => m.id === currentOpenMatchId);
            }

            if (matchToRender && matchToRender.participants) {
                const w = matchMapCanvas.width;
                const h = matchMapCanvas.height;
                for (let p of matchToRender.participants) {
                    if (!p.alive || p.inBus) continue;

                    const px = (p.x / 100) * w;
                    const py = (p.y / 100) * h;
                    const sx = (px - w / 2) * mapZoom + w / 2 + mapPanX;
                    const sy = (py - h / 2) * mapZoom + h / 2 + mapPanY;
                    const dist = Math.sqrt((sx - clickX) ** 2 + (sy - clickY) ** 2);
                    if (dist < 15 * Math.max(1, mapZoom)) {
                        selectMatchPlayer(p.id);
                        clickedSomeone = true;
                        break;
                    }
                }
            }
            if (!clickedSomeone) {
                selectMatchPlayer(null);
            }

            if (matchToRender) {
                renderMatchMap(matchToRender);
            }
        });
    }

    updateHeaderSetupStats();
    updateScoringSummary();
    renderScoringInputs();

    // Configuration Listeners
    const playersPerMatchInput = document.getElementById('config-players-per-match');
    const playersPerMatchVal = document.getElementById('val-players-per-match');
    if (playersPerMatchInput) {
        playersPerMatchInput.addEventListener('input', (e) => {
            playersPerMatch = parseInt(e.target.value);
            if (playersPerMatchVal) playersPerMatchVal.textContent = playersPerMatch;
            updateHeaderSetupStats();
            renderScoringInputs();
            updateSetupSummary();
        });
    }

    const maxMatchesInput = document.getElementById('config-max-matches');
    if (maxMatchesInput) maxMatchesInput.addEventListener('input', updateSetupSummary);
    const maxTimeInput = document.getElementById('config-max-time');
    if (maxTimeInput) maxTimeInput.addEventListener('input', updateSetupSummary);

    // Advanced Settings Modal (Partidas Máximas, Tiempo Máximo, Jugadores por Partida, Corte, Reboot)
    const advancedSettingsModal = document.getElementById('advanced-settings-modal');
    const btnOpenAdvancedSettings = document.getElementById('btn-open-advanced-settings');
    const btnCloseAdvancedSettings = document.getElementById('btn-close-advanced-settings');
    if (btnOpenAdvancedSettings) {
        btnOpenAdvancedSettings.addEventListener('click', () => {
            if (advancedSettingsModal) advancedSettingsModal.style.display = 'flex';
        });
    }
    if (btnCloseAdvancedSettings) {
        btnCloseAdvancedSettings.addEventListener('click', () => {
            if (advancedSettingsModal) advancedSettingsModal.style.display = 'none';
            updateSetupSummary();
        });
    }
    if (advancedSettingsModal) {
        advancedSettingsModal.addEventListener('click', (e) => {
            if (e.target === advancedSettingsModal) {
                advancedSettingsModal.style.display = 'none';
                updateSetupSummary();
            }
        });
    }

    // Visor 3D de la partida (se carga bajo demanda)
    const btnToggle3D = document.getElementById('btn-toggle-3d');
    if (btnToggle3D) btnToggle3D.addEventListener('click', () => setMatch3DView(!match3DActive));

    // Modal
    btnCloseModal.addEventListener('click', () => {
        modal.style.display = 'none';
        currentOpenMatchId = null;
        window.currentOpenMatchId = currentOpenMatchId;
    });

    // Scoring Modal
    btnOpenScoring.addEventListener('click', () => {
        const rebootMode = document.getElementById('config-reboot-mode')?.checked;
        inputKillPts.value = scoringSystem.kill;
        for (let i = 1; i <= getScoringPositionsCount(); i++) {
            const inp = document.getElementById(`input-top-${i}`);
            if (inp) {
                inp.value = (scoringSystem.placements[i] !== undefined) ? scoringSystem.placements[i] : 0;
                if (i === 1 && rebootMode) {
                    inp.disabled = true;
                } else {
                    inp.disabled = false;
                }
            }
        }
        scoringModal.style.display = 'flex';
    });

    btnCancelScoring.addEventListener('click', () => {
        scoringModal.style.display = 'none';
    });
    if (btnCancelScoringTop) {
        btnCancelScoringTop.addEventListener('click', () => {
            scoringModal.style.display = 'none';
        });
    }

    btnSaveScoring.addEventListener('click', () => {
        const rebootMode = document.getElementById('config-reboot-mode')?.checked;
        scoringSystem.kill = parseInt(inputKillPts.value) || 0;
        for (let i = 1; i <= getScoringPositionsCount(); i++) {
            const inp = document.getElementById(`input-top-${i}`);
            if (inp) scoringSystem.placements[i] = parseInt(inp.value) || 0;
        }
        if (rebootMode) {
            scoringSystem.placements[1] = 1000;
        }
        updateScoringSummary();
        scoringModal.style.display = 'none';
    });

    // Player Modal
    btnOpenPlayers.addEventListener('click', () => {
        playerModal.style.display = 'flex';
        renderPlayerSelection();
    });

    // Personalizar Torneo: Solo/Duos
    const setupModeSolo = document.getElementById('setup-mode-solo');
    const setupModeDuos = document.getElementById('setup-mode-duos');
    if (setupModeSolo) setupModeSolo.addEventListener('click', () => setCustomTournamentMode(false));
    if (setupModeDuos) setupModeDuos.addEventListener('click', () => setCustomTournamentMode(true));

    const btnOpenDuosSetup = document.getElementById('btn-open-duos-setup');
    if (btnOpenDuosSetup) {
        btnOpenDuosSetup.addEventListener('click', () => {
            document.getElementById('custom-duo-modal').style.display = 'flex';
            renderCustomDuoSelection();
        });
    }
    const btnCloseCustomDuo = document.getElementById('btn-close-custom-duo');
    if (btnCloseCustomDuo) {
        btnCloseCustomDuo.addEventListener('click', () => {
            document.getElementById('custom-duo-modal').style.display = 'none';
        });
    }
    const customDuoSelectAll = document.getElementById('custom-duo-select-all');
    if (customDuoSelectAll) {
        customDuoSelectAll.addEventListener('click', () => {
            duosDb.getDuos().forEach(d => customSelectedDuoIds.add(d.id));
            renderCustomDuoSelection();
            updateCustomModeCount();
        });
    }
    const customDuoDeselectAll = document.getElementById('custom-duo-deselect-all');
    if (customDuoDeselectAll) {
        customDuoDeselectAll.addEventListener('click', () => {
            customSelectedDuoIds.clear();
            renderCustomDuoSelection();
            updateCustomModeCount();
        });
    }

    btnClosePlayers.addEventListener('click', () => {
        playerModal.style.display = 'none';
    });

    btnConfirmPlayers.addEventListener('click', () => {
        playerModal.style.display = 'none';
    });

    playerSearchInput.addEventListener('input', () => {
        renderPlayerSelection(playerSearchInput.value);
    });

    // Filtro/orden de "Gestionar Competidores" (spot, rango de OVR, orden)
    (() => {
        const spotSelect = document.getElementById('modal-filter-spot');
        const ovrMinInput = document.getElementById('modal-filter-ovr-min');
        const ovrMaxInput = document.getElementById('modal-filter-ovr-max');
        const sortKeySelect = document.getElementById('modal-sort-key');
        const sortDirBtn = document.getElementById('modal-sort-dir');
        const rerender = () => renderPlayerSelection(playerSearchInput.value);

        if (spotSelect) {
            Object.keys(CITY_AREAS).sort().forEach(spot => {
                const opt = document.createElement('option');
                opt.value = spot;
                opt.textContent = spot;
                spotSelect.appendChild(opt);
            });
            spotSelect.addEventListener('change', () => { playerModalFilterState.spot = spotSelect.value; rerender(); });
        }
        if (ovrMinInput) ovrMinInput.addEventListener('input', () => {
            playerModalFilterState.ovrMin = ovrMinInput.value === '' ? null : parseFloat(ovrMinInput.value);
            rerender();
        });
        if (ovrMaxInput) ovrMaxInput.addEventListener('input', () => {
            playerModalFilterState.ovrMax = ovrMaxInput.value === '' ? null : parseFloat(ovrMaxInput.value);
            rerender();
        });
        if (sortKeySelect) {
            sortKeySelect.value = playerModalFilterState.sortKey;
            sortKeySelect.addEventListener('change', () => { playerModalFilterState.sortKey = sortKeySelect.value; rerender(); });
        }
        if (sortDirBtn) {
            updateSortDirIcon(sortDirBtn, playerModalFilterState.sortDir);
            sortDirBtn.addEventListener('click', () => {
                playerModalFilterState.sortDir = playerModalFilterState.sortDir === 'asc' ? 'desc' : 'asc';
                updateSortDirIcon(sortDirBtn, playerModalFilterState.sortDir);
                rerender();
            });
        }
    })();

    const inputsToClearMessage = [createPlayerNameInput, ...(createPlayerStatsEl ? createPlayerStatsEl.querySelectorAll('input') : [])];
    inputsToClearMessage.forEach(input => {
        if (input) input.addEventListener('input', hideCreatePlayerMessage);
    });
    if (createPlayerSpotSelect) createPlayerSpotSelect.addEventListener('change', hideCreatePlayerMessage);
    if (bulkPlayersTextarea) bulkPlayersTextarea.addEventListener('input', () => {
        clearBulkErrors();
    });

    if (tabSelectPlayers) tabSelectPlayers.addEventListener('click', () => setPlayerModalTab('select'));
    if (tabCreatePlayers) tabCreatePlayers.addEventListener('click', () => setPlayerModalTab('create'));
    if (subtabIndividual) subtabIndividual.addEventListener('click', () => setPlayerCreateSubtab('individual'));
    if (subtabBulk) subtabBulk.addEventListener('click', () => setPlayerCreateSubtab('bulk'));
    if (btnAddIndividualPlayer) btnAddIndividualPlayer.addEventListener('click', addIndividualPlayer);
    if (btnCancelEdit) btnCancelEdit.addEventListener('click', cancelEditPlayer);
    if (btnAddBulkPlayers) btnAddBulkPlayers.addEventListener('click', addBulkPlayers);
    if (btnClearBulk) btnClearBulk.addEventListener('click', clearBulkInput);
    if (playerAlertClose) playerAlertClose.addEventListener('click', hidePlayerAlert);
    if (playerAlertBtn) playerAlertBtn.addEventListener('click', hidePlayerAlert);
    if (playerAlertModal) playerAlertModal.addEventListener('click', (e) => {
        if (e.target === playerAlertModal) hidePlayerAlert();
    });

    populateSpotOptions();
    setPlayerModalTab('select');
    setPlayerCreateSubtab('individual');

    // Presets
    document.querySelectorAll('.btn-preset').forEach(btn => {
        btn.addEventListener('click', () => {
            // UI Feedback
            document.querySelectorAll('.btn-preset').forEach(b => {
                b.classList.remove('active');
                b.style.background = 'rgba(255,255,255,0.03)';
                b.style.borderColor = 'rgba(255,255,255,0.1)';
                b.style.color = 'var(--text-secondary)';
            });
            btn.classList.add('active');
            btn.style.background = 'rgba(139, 92, 246, 0.1)';
            btn.style.borderColor = 'rgba(139, 92, 246, 0.3)';
            btn.style.color = 'white';

            const preset = btn.dataset.preset;
            let kill = 1;
            let pts = Array(playersPerMatch + 1).fill(0);

            if (preset === 'standard') {
                kill = 2;
                // Progresión competitiva típica de FN
                // 1st: 60, 2nd: 51, 3rd: 48, 4th: 45... (para 20 players)
                // Vamos a hacerlo dinámico basado en playersPerMatch
                for (let i = 1; i <= playersPerMatch; i++) {
                    if (i === 1) pts[i] = 60;
                    else if (i === 2) pts[i] = 51;
                    else if (i <= 10) pts[i] = 51 - (i - 2) * 3; // 48, 45, 42, 39, 36, 33, 30, 27
                    else pts[i] = Math.max(0, 27 - (i - 10) * 3); // 24, 21, 18, 15, 12, 9, 6...
                }
            } else if (preset === 'onlywin') {
                kill = 1;
                pts[1] = 50;
            } else if (preset === 'survival') {
                kill = 1;
                // En survival las eliminaciones valen poco, la posición mucho
                for (let i = 1; i <= playersPerMatch; i++) {
                    pts[i] = Math.max(0, 100 - (i - 1) * 5); // 100, 95, 90...
                }
            }

            inputKillPts.value = kill;
            for (let i = 1; i <= playersPerMatch; i++) {
                const inp = document.getElementById(`input-top-${i}`);
                if (inp) inp.value = pts[i] || 0;
            }
        });
    });

    // Full Leaderboard
    btnOpenFullLeaderboard.addEventListener('click', openFullLeaderboard);
    btnCloseFullLeaderboard.addEventListener('click', () => {
        fullLeaderboardModal.style.display = 'none';
        hidePlayerDetail();
    });
    btnBackLeaderboard.addEventListener('click', hidePlayerDetail);

    // Buscador / filtro de la Clasificación General Extendida
    const leaderboardSearchInput = document.getElementById('leaderboard-search');
    const leaderboardMinInput = document.getElementById('leaderboard-min-points');
    const leaderboardMaxInput = document.getElementById('leaderboard-max-points');
    const leaderboardClearBtn = document.getElementById('leaderboard-filters-clear');
    [leaderboardSearchInput, leaderboardMinInput, leaderboardMaxInput].filter(Boolean).forEach(el => {
        el.addEventListener('input', () => updateFullLeaderboard());
    });
    if (leaderboardClearBtn) {
        leaderboardClearBtn.addEventListener('click', () => {
            if (leaderboardSearchInput) leaderboardSearchInput.value = '';
            if (leaderboardMinInput) leaderboardMinInput.value = '';
            if (leaderboardMaxInput) leaderboardMaxInput.value = '';
            updateFullLeaderboard();
        });
    }

    // Right column: interactive cards
    if (cardMap) {
        cardMap.addEventListener('click', () => {
            if (typeof window.openSpotMapModal === 'function') window.openSpotMapModal();
        });
    }
    if (cardSettings) {
        cardSettings.addEventListener('click', openLiveConfigModal);
    }
    if (cardStats) {
        cardStats.addEventListener('click', () => {
            if (statsModal) statsModal.style.display = 'flex';
            renderTournamentStatsModal();
        });
    }
    if (cardCutoff) {
        cardCutoff.addEventListener('click', () => {
            openCutoffConfigModal();
        });
    }

    // Live Config Modal
    if (btnCloseLiveConfig) btnCloseLiveConfig.addEventListener('click', () => { if (liveConfigModal) liveConfigModal.style.display = 'none'; });
    if (btnApplyLiveConfig) btnApplyLiveConfig.addEventListener('click', applyLiveConfig);

    // Stats Modal (locked)
    if (btnCloseStats) btnCloseStats.addEventListener('click', () => { if (statsModal) statsModal.style.display = 'none'; });

    // Theme toggle click
    if (btnThemeToggle) {
        btnThemeToggle.addEventListener('click', () => {
            const current = document.body.dataset.theme || 'dark';
            applyTheme(current === 'light' ? 'dark' : 'light');
        });
    }

    // Spot Map Modal
    if (btnCloseSpotMap) {
        btnCloseSpotMap.addEventListener('click', () => {
            spotMapModal.style.display = 'none';
        });
    }
    if (spotMapModal) {
        spotMapModal.addEventListener('click', (e) => {
            if (e.target === spotMapModal) spotMapModal.style.display = 'none';
        });
    }

    // Global Modal Close Handlers
    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            modal.style.display = 'none';
            playerModal.style.display = 'none';
            scoringModal.style.display = 'none';
            fullLeaderboardModal.style.display = 'none';
            if (liveConfigModal) liveConfigModal.style.display = 'none';
            if (statsModal) statsModal.style.display = 'none';
            closeCutoffConfigModal();
            // El panel de ajustes es fijo (no se cierra con Escape)
            if (spotMapModal) spotMapModal.style.display = 'none';
            currentOpenMatchId = null;
            window.currentOpenMatchId = currentOpenMatchId;
        }
    });

    [modal, playerModal, scoringModal, fullLeaderboardModal, liveConfigModal, statsModal].filter(Boolean).forEach(m => {
        m.addEventListener('click', (e) => {
            if (e.target === m) {
                m.style.display = 'none';
                if (m === modal) {
                    currentOpenMatchId = null;
                    window.currentOpenMatchId = currentOpenMatchId;
                }
            }
        });
    });
}

function updateHeaderSetupStats() {
    const totalEl = document.getElementById('header-total-players');
    const formatEl = document.getElementById('header-format-label');
    if (totalEl) totalEl.textContent = allPlayersData.length;
    if (formatEl) formatEl.textContent = `${playersPerMatch} Per Match`;
}

function startTournament() {
    const playersPerMatchConfig = parseInt(document.getElementById('config-players-per-match').value) || 16;
    const max = parseInt(document.getElementById('config-max-matches').value) || 10;
    const maxTime = parseInt(document.getElementById('config-max-time').value) || 40;

    // El corte (Ascenso 1/2, Descenso) ya está al día en cutoffConfig: se edita
    // exclusivamente desde su propio modal ("🎯 Corte" → botón "Configurar Corte").

    if (customTournamentIsDuos) {
        const teamsPerMatch = Math.max(1, Math.floor(playersPerMatchConfig / 2));
        const allDuos = duosDb.getDuos();
        const chosenDuos = allDuos.filter(d => customSelectedDuoIds.has(d.id));

        const allPlayersRoster = jugadoresDb.getJugadores();
        const involvedIds = new Set();
        chosenDuos.forEach(d => { involvedIds.add(d.player1Id); involvedIds.add(d.player2Id); });
        const playerDataList = allPlayersRoster.filter(p => involvedIds.has(p.id));
        const duoPairs = chosenDuos.map(d => ({ player1Id: d.player1Id, player2Id: d.player2Id, spot: d.spot, spot2: d.spot2 || undefined }));

        // "Participar yo" y/o el invitado online: su dúo cuenta para el mínimo (ver addHumanDuo)
        const mine = humanDuoCount();
        if (mine && !addHumanDuo(playerDataList, duoPairs)) return;

        if (duoPairs.length < teamsPerMatch) {
            alert(`Mínimo ${teamsPerMatch} dúos${mine ? ' (contando el tuyo)' : ''}.`);
            return;
        }

        launchTournament(playerDataList, {
            playersPerMatch: playersPerMatchConfig,
            maxGames: max,
            maxTime: maxTime,
            rebootMode: false,
            isDuos: true,
            duoPairs: duoPairs,
            cutoff: { ...cutoffConfig },
            scoring: { ...scoringSystem }
        });
        return;
    }

    const selected = allPlayersData.filter(p => p.selected !== false);
    const ids = selected.map(p => p.id);
    // "Participar yo" (modo Jugar): el jugador humano cuenta como uno más del lobby
    const me = TournamentPlay.joinData();
    if (me && !ids.includes(me.id)) ids.push(me.id);

    const rebootMode = document.getElementById('config-reboot-mode')?.checked || false;

    if (rebootMode) {
        scoringSystem.placements[1] = 1000;
        updateScoringSummary();
    }

    if (!rebootMode && ids.length < playersPerMatchConfig) {
        alert(`Mínimo ${playersPerMatchConfig} jugadores.`);
        return;
    }
    if (rebootMode && ids.length > playersPerMatchConfig) {
        alert(`Con el Modo Reboot activo, no puedes tener más de ${playersPerMatchConfig} jugadores en el torneo.`);
        return;
    }

    const playerDataList = selected.map(d => {
        const cleanData = { ...d };
        delete cleanData.selected;
        return cleanData;
    });

    launchTournament(playerDataList, {
        playersPerMatch: playersPerMatchConfig,
        maxGames: max,
        maxTime: maxTime,
        rebootMode: rebootMode,
        cutoff: { ...cutoffConfig },
        scoring: { ...scoringSystem }
    });
}

// Dúos (personalizados y formatos de "Nuevo Torneo", no Carrera): "Participar yo" y/o el invitado
// de un torneo online juegan como un dúo más. Juntos si están los dos; si solo hay uno, su compañero
// es un bot libre del roster.
function duoHumans() {
    const me = TournamentPlay.joinData();
    const guest = typeof window.__netDuoGuest === 'function' ? window.__netDuoGuest() : null;
    return [me, guest].filter(Boolean);
}
// 1 si al lanzar un torneo de dúos se añadirá el dúo del jugador (para contarlo en el mínimo)
function humanDuoCount() { return duoHumans().length ? 1 : 0; }
window.humanDuoCount = humanDuoCount;

// Añade el dúo del jugador a playerDataList/duoPairs (no hace nada si ya está). false si no se pudo.
function addHumanDuo(playerDataList, duoPairs) {
    const humans = duoHumans();
    if (!humans.length) return true;
    const humanIds = new Set(humans.map(h => h.id));
    if (duoPairs.some(d => humanIds.has(d.player1Id) || humanIds.has(d.player2Id))) return true;
    if (humans.length === 1) {
        const used = new Set(duoPairs.flatMap(d => [d.player1Id, d.player2Id]));
        const free = jugadoresDb.getJugadores().filter(p => !used.has(p.id));
        if (!free.length) { alert('No queda ningún jugador libre en el roster para ser tu compañero de dúo.'); return false; }
        const mate = free[Math.floor(Math.random() * free.length)];
        humans.push({ id: mate.id, nombre: mate.nombre, microGame: mate.microGame, macroGame: mate.macroGame, gameSens: mate.gameSens, stats: mate.stats ? { ...mate.stats } : null, spot: mate.spot });
    }
    humans.forEach(h => { if (!playerDataList.some(p => p.id === h.id)) playerDataList.push(h); });
    // Spots marcados en el mapa: con dos jugadores reales en el dúo vale lo último que haya marcado cualquiera
    const HOST = 999999, net = window.__netDuoPick?.() || {}, mine = humanIds.has(HOST) ? loadPick() : null;
    const pick = (net.last && (net.last.by !== HOST || mine) && net.last) || (mine && { ...mine, by: HOST }) || net.guest;
    duoPairs.push({ player1Id: humans[0].id, player2Id: humans[1].id, spot: pick?.spot || humans[0].spot || humans[1].spot || null, spot2: pick?.spot2 || null, lead: pick?.by });
    return true;
}

// Grand Finals de la Carrera, Día 2: los jugadores siguen con lo que hicieron el Día 1 (carry = gfState de
// career.js). prevDay guarda los totales del Día 1 para poder separar la clasificación de cada día.
const PREV_DAY_FIELDS = ['gamesPlayed', 'totalKills', 'totalPoints', 'totalWins', 'sumOfPlacements', 'totalTimeAlive'];
function applyDayCarry(sim, carry) {
    sim.allPlayers.forEach(p => {
        const c = carry.players[p.id];
        if (!c) return;
        const { matchHistory, ...totals } = c;
        Object.assign(p, totals);
        p.matchHistory = (matchHistory || []).map(h => ({ ...h }));
        p.prevDay = Object.fromEntries(PREV_DAY_FIELDS.map(k => [k, c[k] || 0]));
    });
    sim.matchIdCounter = carry.matchCount || 0;
    sim.killLog = [...(carry.killLog || [])];
    // (la lucha por el liderato sigue donde se quedó: el Día 1 queda en tiempos negativos)
    sim.leaderLog = (carry.leaderLog || []).map(e => ({ id: e.id, at: e.at - (carry.leaderSeen || 0) }));
    sim.matchParticipants = [...(carry.matchParticipants || [])];
    sim.deathHeatmap = [...(carry.deathHeatmap || [])];
}

// Clasificación que se ve en el Día 2: 'global' (la que vale), 'd1' o 'd2'
let dayView = 'global';
const hasDays = () => !!(sim && !sim.isDuos && sim.allPlayers.some(p => p.prevDay));
function dayRows() {
    if (dayView === 'global' || !hasDays()) return sim.allPlayers;
    return sim.allPlayers.map(p => {
        const prev = p.prevDay || {}, row = Object.create(p);
        PREV_DAY_FIELDS.forEach(k => { row[k] = dayView === 'd1' ? (prev[k] || 0) : (p[k] || 0) - (prev[k] || 0); });
        return row;
    });
}
// Botones Global / Día 1 / Día 2 encima de la clasificación pequeña y de la extendida
function updateDayTabs() {
    const on = hasDays();
    if (!on) dayView = 'global';
    for (const [id, before] of [['day-tabs-small', tableGlobal?.closest('.scroll-area')], ['day-tabs-full', leaderboardFiltersBar]]) {
        let bar = document.getElementById(id);
        if (!on) { bar?.remove(); continue; }
        if (!bar && before) {
            bar = document.createElement('div');
            bar.id = id;
            bar.style.cssText = 'display:flex; gap:0.4rem; margin:0.5rem 0;';
            bar.innerHTML = [['global', 'Global'], ['d1', 'Día 1'], ['d2', 'Día 2']].map(([k, t]) =>
                `<button type="button" data-day="${k}" style="flex:1; max-width:140px; padding:0.35rem 0.5rem; border-radius:8px; border:1px solid rgba(255,255,255,0.12); color:var(--text-primary); font-weight:700; font-size:0.78rem; cursor:pointer;">${t}</button>`).join('');
            bar.onclick = (ev) => {
                const b = ev.target.closest('[data-day]');
                if (b) { dayView = b.dataset.day; updateUI(); }
            };
            before.parentNode.insertBefore(bar, before);
        }
        // (la extendida los esconde al ver la ficha de un jugador)
        if (id === 'day-tabs-full') bar.style.display = selectedPlayerId ? 'none' : 'flex';
        bar?.querySelectorAll('[data-day]').forEach(b => { b.style.background = b.dataset.day === dayView ? 'var(--accent-color)' : 'rgba(255,255,255,0.05)'; });
    }
}

// Simulation lista para empezar a partir de la configuración de un torneo. Sim: la clase (la simulación a
// cámara rápida de la Carrera usa la suya, fast/FastTournament.js)
function createTournamentSim(players, config, Sim = Simulation) {
    // Duos (básico): config.duoPairs = [{ player1Id, player2Id }, ...] — arma los Team a
    // partir de los Player recién creados (mismos ids que en el roster/duosDb).
    const isDuos = !!config.isDuos;
    const teams = isDuos
        ? (config.duoPairs || []).map((pair, idx) => Object.assign(new Team(
            idx + 1,
            players.find(p => p.id === pair.player1Id),
            players.find(p => p.id === pair.player2Id),
            pair.spot
        ), { chemistry: pair.chem ?? null, spot2: pair.spot2, leadId: pair.lead ?? null })).filter(t => t.player1 && t.player2) // chemistry: química del dúo (0-6, Carrera)
        : [];

    // Elimination Cup: no se acaba por partidas jugadas, sino por eliminación (ver Simulation._elimReturn)
    const s = new Sim(players, config.elimination || config.winners ? 999 : config.maxGames, { ...config.scoring }, config.playersPerMatch, isDuos ? false : config.rebootMode, isDuos, teams);
    s.lobbyType = config.lobbyType || 'open'; // la IA juega distinto en un open y en una final (ai/Brain.js)
    if (isDuos) planTeams(s);                  // dúos con dos spots pegados (spotPairs.js)
    s.presetId = config.presetId || null;      // (y con más cuidado cuanto más importante es el torneo)
    if (config.elimination) s.elimination = { ...config.elimination };
    if (config.winners) s.winners = { seats: config.winners.seats, done: [] };   // (copas especiales: cupRules.js)
    if (config.bounty) s.bounty = true;
    if (config.reverse) setReverse(s, true);
    s.totalGames = config.totalGames || 0;     // partidas de todo el evento (Grand Finals en dos días)
    if (config.carry) applyDayCarry(s, config.carry);
    return s;
}
window.createTournamentSim = createTournamentSim;
window.__inCareerTournament = () => currentCareerEventId != null;

function launchTournament(playerDataList, config) {
    // Formatos de dúos de "Nuevo Torneo" (menu.js): añade aquí el dúo del jugador (los personalizados ya lo traen)
    if (config.isDuos && !config.careerEvent) {
        playerDataList = [...playerDataList];
        config = { ...config, duoPairs: [...(config.duoPairs || [])] };
        if (!addHumanDuo(playerDataList, config.duoPairs)) { document.getElementById('menu-ui').style.display = ''; return; }
    }
    // config.careerEvent = { id } cuando el torneo es un evento de Carrera; si no está
    // presente, es un torneo "suelto" que vuelve al menú principal al terminar/volver.
    currentCareerEventId = config.careerEvent?.id || null;
    isStandaloneTournament = !currentCareerEventId;
    clearTournamentCheckpoint(); // cualquier checkpoint anterior (de otro torneo) queda obsoleto

    // Modo Jugar: "Participar yo" (solo torneos individuales sueltos, no Carrera ni Dúos)
    const joinData = (!config.isDuos && !config.careerEvent) ? TournamentPlay.joinData() : null;
    if (joinData && !playerDataList.some(d => d.id === joinData.id)) playerDataList = [...playerDataList, joinData];
    // Torneo / Carrera online: el invitado de la sala entra como un jugador más (play/net/tourney.js)
    if (typeof window.__netTournamentPlayers === 'function') playerDataList = window.__netTournamentPlayers(playerDataList, config);
    const players = playerDataList.map(d => new Player(d));

    cutoffConfig.enabled = config.cutoff?.enabled || false;
    cutoffConfig.top = config.cutoff?.top || config.playersPerMatch;
    cutoffConfig.ascend1Label = config.cutoff?.ascend1Label || 'Ascenso 1';
    cutoffConfig.ascend2Enabled = config.cutoff?.ascend2Enabled || false;
    cutoffConfig.ascend2Top = config.cutoff?.ascend2Top || 0;
    cutoffConfig.ascend2Label = config.cutoff?.ascend2Label || 'Ascenso 2';
    cutoffConfig.descendEnabled = config.cutoff?.descendEnabled || false;
    cutoffConfig.descendFrom = config.cutoff?.descendFrom || 0;
    cutoffConfig.descendLabel = config.cutoff?.descendLabel || 'Descenso';
    updateCutoffWidgetState();
    updateCutoffSummaryTexts();

    scoringSystem = JSON.parse(JSON.stringify(config.scoring));

    sim = createTournamentSim(players, config);
    window.sim = sim;

    // Finish button
    const finishBtn = document.getElementById('btn-finish-tournament');
    if (finishBtn) {
        finishBtn.disabled = true;
        finishBtn.onclick = null;
    }

    sim.onComplete = (simulation) => {
        if (finishBtn) {
            finishBtn.disabled = false;
            finishBtn.onclick = () => finishStandaloneOrCareerTournament(simulation);
        }
    };

    // Switch header view
    document.getElementById('header-setup-stats').style.display = 'none';
    document.getElementById('header-tournament-stats').style.display = 'flex';
    document.getElementById('header-status-text').textContent = 'LIVE SIMULATION';
    document.getElementById('header-status-dot').classList.add('active');

    const timerContainer = document.getElementById('tournament-timer-container');
    if (timerContainer) timerContainer.style.display = 'flex';

    sim.start(config.maxTime);
    setupUI.style.display = 'none';
    gameUI.style.display = 'flex';
    document.querySelector('.main-header').style.display = '';

    // Prepara el modal de ajustes (inputs dinámicos + valores actuales), sin abrirlo
    populateLiveConfigUI();

    // Mapa de spots: ahora se accede desde la columna derecha (sección "Mapa")
}

// --- CONTINUAR TORNEO (localStorage) ---
//
// Guardamos un "checkpoint" ligero del torneo (estadísticas globales de jugadores,
// config y cola), pero NO el estado exacto de las partidas en curso: al restaurar,
// cualquier jugador que estuviera jugando una partida simplemente vuelve a la cola
// (no se le cuenta esa partida, tal y como si nunca hubiera empezado), y la
// simulación crea nuevas partidas con normalidad. Así evitamos perder el progreso
// del torneo (puntos, kills, historial) al recargar la página, sin tener que
// reconstruir posiciones/inventario/IA de cada jugador en pleno combate.

// JSON.stringify replacer para serializar una Match: quita las referencias circulares/no
// serializables (globalPlayer/allPlayersInTournament duplicarían todo el roster dentro de
// cada partida; returnToQueueCallback es una función; lastAttacker es otro MatchPlayer y
// puede formar un ciclo real A<->B si se atacaron mutuamente) y las deja como IDs simples
// para poder re-enlazarlas en rehydrateMatch().
//
// Los campos de paso ('_...') de un jugador o de la partida pueden llevar dentro algo que no se puede guardar:
// un rival (_bf, _ninety), una casa con su mapa de puertas (_enter), la puerta que acaba de cruzar (_thru) o el
// objeto que está picando (_weakRef). Con la vista 3D montada, los del mundo llevan además sus mallas (vis /
// _vis) y el guardado entero fallaba por circular. Se quita el campo ENTERO y la IA lo vuelve a calcular: a
// medias (sin el rival o la puerta dentro) daba error al continuar.
function holdsLive(v, depth = 4) {
    if (!v || typeof v !== 'object') return false;
    if (v instanceof MatchPlayer || v instanceof Map || v instanceof Set) return true;
    if (v.isObject3D || v.vis || v._vis) return true;
    if (v.id !== undefined && World.objects && World.objects[v.id] === v) return true;   // árbol, roca, coche...
    if (v.static && v.kind) return true;                                                // pieza de un edificio
    if (depth <= 0) return false;
    for (const k in v) if (k !== 'lastAttacker' && holdsLive(v[k], depth - 1)) return true;   // (lastAttacker va como id)
    return false;
}

function matchCheckpointReplacer(key, value) {
    if (key === 'vis' || key === '_vis') return undefined;   // mallas de la vista 3D: nunca
    if (key === 'globalPlayer' || key === 'allPlayersInTournament' || key === 'returnToQueueCallback') return undefined;
    if (key === 'lastAttacker') return value ? value.id : null;
    // Cualquier otra referencia a un rival (la IA apunta en cada jugador a quién dispara, a quién presiona...):
    // no se vuelve a enlazar al restaurar y formaba ciclos, con lo que el guardado entero fallaba
    if (value instanceof MatchPlayer && !Array.isArray(this)) return undefined;
    if (value instanceof Map || value instanceof Set) return undefined;   // (en JSON quedan en {}: mejor que se vuelvan a crear)
    if (Array.isArray(value) && key !== 'participants' && key !== 'alivePlayers' && key !== 'deadPlayers' && value[0] instanceof MatchPlayer) return [];
    // Estado táctico temporal de la IA 3D (referencias a otros jugadores, caminos): se recalcula solo
    // (_coverShot: lleva al rival entero dentro, que lleva el suyo... era la mitad del checkpoint)
    if (key === '_coverShot' || key === 'lastThreat' || key === '_threat' || key === '_seekingCover' || key === '_nav' || key === '_bRoute' || key === '_noiseGoal' || key === '_highGround' || key === '_push' || key === '_buildGoal' || key === '_farm' || key === '_fight' || key === '_boxTile') return undefined;
    // Cerebro de la IA (memoria con referencias a otros jugadores, pizarra del dúo): se rehace solo
    if (key === 'brain' || key === 'shootTarget' || key === '_aimAt' || key === '_moveGoal' || key === '_byId' || key === '_boards') return undefined;
    if (key[0] === '_' && (this instanceof MatchPlayer || this instanceof Match) && holdsLive(value)) return undefined;
    // alivePlayers/deadPlayers son los mismos MatchPlayer que participants: se guardan solo sus ids
    // (antes se guardaba cada jugador dos veces). rehydrateMatch() acepta ids u objetos.
    if ((key === 'alivePlayers' || key === 'deadPlayers') && Array.isArray(value)) {
        return value.map(p => (p && typeof p === 'object' && p.id != null) ? p.id : p);
    }
    // Decimales de más (posiciones, ángulos, tiempos con fracción): 3 decimales sobran y el JSON pesa
    // mucho menos. Nunca en ids ni semillas (los cofres usan Math.random() como id).
    if (typeof value === 'number' && !Number.isInteger(value) && Number.isFinite(value) && !/(^id$|Id$|seed)/i.test(key)) return Math.round(value * 1000) / 1000;
    return value;
}

// Serializa las partidas en curso (activeMatches) a texto JSON para que "Volver" + "Continuar
// Torneo" las reanude tal cual estaban. Se mete tal cual en el JSON del checkpoint (sin el
// JSON.parse(JSON.stringify()) de antes, que serializaba cada partida dos veces).
const _endedMatchJson = new WeakMap();
function serializeActiveMatchesJson(matches) {
    return '[' + matches.map(m => {
        if (m.phaseIndex !== -1) return JSON.stringify(m, matchCheckpointReplacer);
        let j = _endedMatchJson.get(m);
        if (j === undefined) _endedMatchJson.set(m, j = JSON.stringify(m, matchCheckpointReplacer));
        return j;
    }).join(',') + ']';
}

// Reconstruye una Match (y sus MatchPlayer) a partir del JSON guardado: reasigna el
// prototipo (Object.create se salta el constructor, que reiniciaría todo el estado) y
// vuelve a enlazar las referencias que se quitaron al serializar.
// reuse = la misma partida ya montada (copia del invitado online): se actualizan sus objetos en vez de
// crear otros, para que el visor 3D y la ficha del jugador sigan con los mismos.
function rehydrateMatch(raw, sim, playersById, reuse = null) {
    const fill = (o, r) => { for (const k of Object.keys(o)) if (!(k in r)) delete o[k]; return Object.assign(o, r); };
    const old = reuse ? new Map(reuse.participants.map(p => [p.id, p])) : null;
    const match = reuse ? fill(reuse, raw) : Object.create(Match.prototype);
    if (!reuse) Object.assign(match, raw);
    match.allPlayersInTournament = sim.allPlayers;
    match.returnToQueueCallback = (p, info) => sim.returnToQueue(p, info);

    const byId = new Map();
    const rehydratePlayer = (rawP) => {
        const prev = old && old.get(rawP.id);
        const mp = prev ? fill(prev, rawP) : Object.assign(Object.create(MatchPlayer.prototype), rawP);
        mp.globalPlayer = playersById.get(rawP.id) || null;
        byId.set(mp.id, mp);
        return mp;
    };
    match.participants = (raw.participants || []).map(rehydratePlayer);
    // Guardados nuevos: ids de participants; guardados antiguos: el jugador entero
    const relink = rawP => (rawP && typeof rawP === 'object') ? (byId.get(rawP.id) || rehydratePlayer(rawP)) : byId.get(rawP);
    match.alivePlayers = (raw.alivePlayers || []).map(relink).filter(Boolean);
    match.deadPlayers = (raw.deadPlayers || []).map(relink).filter(Boolean);
    // lastAttacker se guardó como un id (ver matchCheckpointReplacer): re-enlazarlo al MatchPlayer real
    byId.forEach(mp => {
        if (typeof mp.lastAttacker === 'number') mp.lastAttacker = byId.get(mp.lastAttacker) || null;
        else mp.lastAttacker = null;
    });

    return match;
}

// Compresión del checkpoint en segundo plano (checkpointWorker.js). _ckSeq numera cada guardado:
// si llega una compresión vieja (después de un guardado inmediato, de borrar el checkpoint o de
// empezar otro torneo) se descarta, para no pisar un estado más nuevo.
let _ckSeq = 0;
let _ckWorker = null;
let _ckWorkerBusy = false;
let _ckWorkerFailed = false;

function getCheckpointWorker() {
    if (_ckWorker || _ckWorkerFailed) return _ckWorker;
    try {
        _ckWorker = new Worker(new URL('./checkpointWorker.js', import.meta.url), { type: 'module' });
        _ckWorker.onmessage = (e) => {
            _ckWorkerBusy = false;
            const { seq, packed, error } = e.data || {};
            if (error || seq !== _ckSeq) return;
            try { localStorage.setItem(TOURNAMENT_STORAGE_KEY, packed); }
            catch (err) { console.warn('No se pudo guardar el torneo: no cabe en localStorage ni comprimido'); }
        };
        _ckWorker.onerror = () => { _ckWorkerBusy = false; _ckWorkerFailed = true; _ckWorker = null; };
    } catch (e) {
        _ckWorkerFailed = true;
        _ckWorker = null;
    }
    return _ckWorker;
}

// Texto JSON del checkpoint ({ savedAt, state }), o null si no hay torneo que guardar.
function buildTournamentCheckpointJson(matchesJson = null) {
    // Duos (básico): sin soporte de Continuar Torneo por ahora — no se auto-guarda checkpoint.
    if (!sim || sim.isDuos) return null;
    {
        const state = {
            careerEventId: currentCareerEventId, // null = torneo suelto; si no, id del evento de Carrera
            allPlayers: sim.allPlayers.map(p => ({
                id: p.id, nombre: p.nombre,
                baseMicro: p.baseMicro, baseMacro: p.baseMacro, baseGameSens: p.baseGameSens,
                stats: p.stats,
                spot: p.spot, spotStars: p.spotStars || null,
                gamesPlayed: p.gamesPlayed, totalKills: p.totalKills,
                totalPoints: p.totalPoints, totalWins: p.totalWins,
                sumOfPlacements: p.sumOfPlacements, totalTimeAlive: p.totalTimeAlive,
                matchHistory: p.matchHistory,
                // Stats del modal "Estadísticas del torneo" (Rankings) — sin esto se perdían al volver/continuar
                totalDamageDealt: p.totalDamageDealt, totalDamageTaken: p.totalDamageTaken,
                totalDistanceTraveled: p.totalDistanceTraveled, totalTimeInStorm: p.totalTimeInStorm,
                totalHeadshots: p.totalHeadshots, totalChestsOpened: p.totalChestsOpened,
                totalStormSurgeDamageTaken: p.totalStormSurgeDamageTaken, bestWinKills: p.bestWinKills,
                longestKill: p.longestKill, timesRebooted: p.timesRebooted, matsSpent: p.matsSpent,
                // Cambios de spot durante el torneo (spotMoves.js): spot de siempre y "avisos" acumulados
                homeSpot: p._homeSpot || null, spotStrikes: p._spotStrikes || 0, spotMoves: p.spotMoves || 0,
                prevDay: p.prevDay || undefined, // (Grand Finals, Día 2: totales del Día 1)
                winSeat: p.winSeat || undefined // (Winners Cup: plaza en la final)
            })),
            spotMoveLog: sim.spotMoveLog || [],
            finishedPlayers: sim.finishedPlayers.map(p => p.id),
            maxGames: sim.maxGames,
            totalGames: sim.totalGames || 0,
            lobbyType: sim.lobbyType,
            presetId: sim.presetId || null,
            elimination: sim.elimination || null,
            elimFinalMatchId: sim.elimFinalMatchId,
            winners: sim.winners, bounty: sim.bounty, reverse: !!sim.reverse,
            scoring: sim.scoring,
            playersPerMatch: sim.playersPerMatch,
            rebootMode: sim.rebootMode,
            matchesStartedCount: sim.matchesStartedCount,
            matchIdCounter: sim.matchIdCounter,
            globalFeed: sim.globalFeed,
            elapsedTime: sim.isPaused ? (sim.pauseStartTime - sim.startTime) : (Date.now() - sim.startTime),
            maxTime: sim.maxTime,
            cutoffConfig: cutoffConfig,
            isTimerCountdown: isTimerCountdown,
            // Datos de "Estadísticas del torneo" que viven en el propio sim (no en cada jugador)
            deathHeatmap: sim.deathHeatmap,
            leaderLog: sim.leaderLog, leaderSeen: sim.leaderSeen,
            killLog: sim.killLog,
            matchParticipants: sim.matchParticipants,
            // Partidas en curso + cola, para que "Continuar Torneo" las reanude tal cual
            // estaban en vez de perderlas y crear otras nuevas con jugadores distintos.
            activeMatches: CK_MATCHES_SLOT,
            queue: sim.queue.map(p => p.id),
            isWaitingForMatch: sim.isWaitingForMatch,
            nextMatchTimer: sim.nextMatchTimer
        };
        const json = JSON.stringify({ savedAt: Date.now(), state });
        const slot = JSON.stringify(CK_MATCHES_SLOT);
        const at = json.indexOf(slot);
        return json.slice(0, at) + (matchesJson ?? serializeActiveMatchesJson(sim.activeMatches)) + json.slice(at + slot.length);
    }
}
const CK_MATCHES_SLOT = '\u0000activeMatches\u0000';

// Guarda el checkpoint del torneo.
// - immediate (Volver, salir de la página): en el acto; si hay que comprimir, comprime aquí mismo.
// - automático: sin comprimir si cabe (rápido); si no cabe, la compresión va al worker y no bloquea.
function saveTournamentCheckpoint({ immediate = true } = {}) {
    try {
        const json = buildTournamentCheckpointJson();
        if (json == null) return;
        if (immediate) {
            _ckSeq++; // invalida cualquier compresión en marcha (es más vieja)
            const res = writeJson(TOURNAMENT_STORAGE_KEY, json);
            if (!res.ok) console.warn('No se pudo guardar el torneo: no cabe en localStorage ni comprimido');
            return;
        }
        try { localStorage.setItem(TOURNAMENT_STORAGE_KEY, json); _ckSeq++; return; } catch (e) { /* no cabe: se comprime */ }
        const worker = getCheckpointWorker();
        if (worker) {
            if (_ckWorkerBusy) return; // ya hay una compresión en marcha: la siguiente vez
            _ckWorkerBusy = true;
            worker.postMessage({ seq: ++_ckSeq, raw: json });
        } else {
            // Sin workers (raro): compresión en el hilo principal, pero mucho menos a menudo
            if (Date.now() - _lastLzFallback < 120000) return;
            _lastLzFallback = Date.now();
            writeJson(TOURNAMENT_STORAGE_KEY, json);
        }
    } catch (e) {
        console.warn('No se pudo guardar el torneo en localStorage:', e.message);
    }
}
let _lastLzFallback = 0;

// Finaliza el torneo (botón "Finalizar", tanto en directo como tras restaurar un checkpoint):
// limpia el checkpoint y devuelve al menú principal, o resuelve el evento de Carrera.
function finishStandaloneOrCareerTournament(simulation) {
    const finishBtn = document.getElementById('btn-finish-tournament');
    if (finishBtn) finishBtn.disabled = true;
    gameUI.style.display = 'none';
    document.querySelector('.main-header').style.display = 'none';
    clearTournamentCheckpoint();

    if (currentCareerEventId && typeof window.__resolveCareerCheckpoint === 'function') {
        window.__resolveCareerCheckpoint(currentCareerEventId, simulation);
    } else {
        document.getElementById('menu-ui').style.display = '';
        if (typeof window.refreshContinueCards === 'function') window.refreshContinueCards();
    }
}

// Botón "Volver" durante un torneo en curso: pausa, guarda un checkpoint inmediato y sale
// sin perder nada — al menú principal (torneo suelto) o a la pantalla de Carrera, donde el
// evento queda marcado como "Continuar Torneo" en vez de "Jugar Evento".
function goBackFromTournament() {
    if (!sim) return;
    if (!sim.isPaused) sim.pause();
    saveTournamentCheckpoint();
    if (sim.loopId) clearInterval(sim.loopId);
    sim.isRunning = false;

    gameUI.style.display = 'none';
    document.querySelector('.main-header').style.display = 'none';

    if (currentCareerEventId && typeof window.__onCareerTournamentBack === 'function') {
        window.__onCareerTournamentBack(currentCareerEventId);
    } else {
        document.getElementById('menu-ui').style.display = '';
        if (typeof window.refreshContinueCards === 'function') window.refreshContinueCards();
    }
}

function clearTournamentCheckpoint() {
    _ckSeq++; // una compresión en marcha ya no debe volver a crear el checkpoint
    try { localStorage.removeItem(TOURNAMENT_STORAGE_KEY); } catch (e) { /* ignore */ }
}

// Monta la Simulation de un checkpoint (sin arrancarla): Continuar Torneo y la copia del invitado online
function checkpointToSim(saved) {
    const state = saved.state;
    currentCareerEventId = state.careerEventId || null;
    isStandaloneTournament = !currentCareerEventId;

    const players = state.allPlayers.map(d => {
        const p = new Player({ id: d.id, nombre: d.nombre, microGame: d.baseMicro, macroGame: d.baseMacro, gameSens: d.baseGameSens, stats: d.stats, spot: d.spot, spotStars: d.spotStars });
        p.gamesPlayed = d.gamesPlayed || 0;
        p.totalKills = d.totalKills || 0;
        p.totalPoints = d.totalPoints || 0;
        p.totalWins = d.totalWins || 0;
        p.sumOfPlacements = d.sumOfPlacements || 0;
        p.totalTimeAlive = d.totalTimeAlive || 0;
        p.matchHistory = d.matchHistory || [];
        p.totalDamageDealt = d.totalDamageDealt || 0;
        p.totalDamageTaken = d.totalDamageTaken || 0;
        p.totalDistanceTraveled = d.totalDistanceTraveled || 0;
        p.totalTimeInStorm = d.totalTimeInStorm || 0;
        p.totalHeadshots = d.totalHeadshots || 0;
        p.totalChestsOpened = d.totalChestsOpened || 0;
        p.totalStormSurgeDamageTaken = d.totalStormSurgeDamageTaken || 0;
        p.bestWinKills = d.bestWinKills || 0;
        p.longestKill = d.longestKill || 0;
        p.timesRebooted = d.timesRebooted || 0;
        p.matsSpent = d.matsSpent || 0;
        p._homeSpot = d.homeSpot || null;
        p._spotStrikes = d.spotStrikes || 0;
        p.spotMoves = d.spotMoves || 0;
        if (d.prevDay) p.prevDay = d.prevDay;
        if (d.winSeat) p.winSeat = d.winSeat;
        return p;
    });

    cutoffConfig.enabled = state.cutoffConfig?.enabled || false;
    cutoffConfig.top = state.cutoffConfig?.top || state.playersPerMatch;
    cutoffConfig.ascend1Label = state.cutoffConfig?.ascend1Label || 'Ascenso 1';
    cutoffConfig.ascend2Enabled = state.cutoffConfig?.ascend2Enabled || false;
    cutoffConfig.ascend2Top = state.cutoffConfig?.ascend2Top || 0;
    cutoffConfig.ascend2Label = state.cutoffConfig?.ascend2Label || 'Ascenso 2';
    cutoffConfig.descendEnabled = state.cutoffConfig?.descendEnabled || false;
    cutoffConfig.descendFrom = state.cutoffConfig?.descendFrom || 0;
    cutoffConfig.descendLabel = state.cutoffConfig?.descendLabel || 'Descenso';
    isTimerCountdown = !!state.isTimerCountdown;
    scoringSystem = JSON.parse(JSON.stringify(state.scoring));

    const sim = new Simulation(players, state.maxGames, { ...state.scoring }, state.playersPerMatch, state.rebootMode);
    sim.lobbyType = state.lobbyType || 'open';
    sim.presetId = state.presetId || null;
    sim.totalGames = state.totalGames || 0;
    sim.elimination = state.elimination || null;
    sim.elimFinalMatchId = state.elimFinalMatchId ?? null;
    sim.winners = state.winners || null;
    sim.bounty = !!state.bounty;
    if (state.reverse) setReverse(sim);
    sim.matchesStartedCount = state.matchesStartedCount || 0;
    sim.matchIdCounter = state.matchIdCounter || 0;
    sim.globalFeed = state.globalFeed || [];
    const finishedIds = new Set(state.finishedPlayers || []);
    sim.finishedPlayers = players.filter(p => finishedIds.has(p.id));
    // Datos de "Estadísticas del torneo" que no van por jugador: sin esto, Mapa de Calor,
    // Muertes por Fase de Tormenta y la lucha por el liderato se reiniciaban al continuar.
    sim.deathHeatmap = state.deathHeatmap || [];
    sim.leaderLog = state.leaderLog || [];
    sim.leaderSeen = state.leaderSeen || 0;
    sim.killLog = state.killLog || [];
    sim.matchParticipants = state.matchParticipants || [];
    sim.spotMoveLog = state.spotMoveLog || [];

    // Reanuda las partidas que estaban en curso tal cual estaban (en vez de perderlas y que
    // tryCreateMatch() cree otras nuevas con jugadores mezclados al azar).
    const playersById = new Map(players.map(p => [p.id, p]));
    if (Array.isArray(state.activeMatches) && state.activeMatches.length) {
        sim.activeMatches = state.activeMatches.map(raw => rehydrateMatch(raw, sim, playersById));
        // El tiempo pasado entre el "Volver" (guardado) y este "Continuar" no debe contar
        // como tiempo de partida: desplaza todos los timestamps internos de cada partida.
        const downtime = Date.now() - (saved.savedAt || Date.now());
        if (downtime) sim.activeMatches.forEach(m => m.shiftTime(downtime));
    }
    if (Array.isArray(state.queue)) {
        sim.queue = state.queue.map(id => playersById.get(id)).filter(Boolean);
    }
    sim.isWaitingForMatch = state.isWaitingForMatch || false;
    sim.nextMatchTimer = state.nextMatchTimer || 0;
    return sim;
}

function restoreTournament(saved) {
    const state = saved.state;
    sim = checkpointToSim(saved);
    sim.attachHuman(); // jugador humano (si participaba): vuelve a su partida o a esperar el "Listo"

    window.sim = sim;

    updateCutoffWidgetState();
    updateCutoffSummaryTexts();

    const finishBtn = document.getElementById('btn-finish-tournament');
    if (finishBtn) {
        finishBtn.disabled = true;
        finishBtn.onclick = null;
    }

    sim.onComplete = (simulation) => {
        if (finishBtn) {
            finishBtn.disabled = false;
            finishBtn.onclick = () => finishStandaloneOrCareerTournament(simulation);
        }
    };

    document.getElementById('header-setup-stats').style.display = 'none';
    document.getElementById('header-tournament-stats').style.display = 'flex';
    document.getElementById('header-status-text').textContent = 'LIVE SIMULATION';
    document.getElementById('header-status-dot').classList.add('active');

    const timerContainer = document.getElementById('tournament-timer-container');
    if (timerContainer) timerContainer.style.display = 'flex';

    const maxMinutes = state.maxTime != null ? state.maxTime / 60000 : 30; // 0 = sin límite (Elimination, un solo lobby)
    sim.start(maxMinutes);
    sim.startTime = Date.now() - (state.elapsedTime || 0); // conserva el tiempo transcurrido

    document.getElementById('menu-ui').style.display = 'none';
    setupUI.style.display = 'none';
    gameUI.style.display = 'flex';
    document.querySelector('.main-header').style.display = '';

    populateLiveConfigUI();
    updateUI();
}

// --- Torneo / Carrera online (play/net/tourney.js) ---------------------------------------------
// Anfitrión: el torneo en directo para el invitado. Las partidas van resumidas (lo que pinta la lista)
// y la que tiene abierta el invitado va entera aparte (__netTournamentMatch), más a menudo.
window.__netTournamentState = function () {
    if (!sim || sim.isDuos || sim._netView) return null;
    const light = '[' + sim.activeMatches.map(m => JSON.stringify({
        id: m.id, phaseIndex: m.phaseIndex, phaseState: m.phaseState, _light: true,
        participants: m.participants.map(p => ({ id: p.id, nombre: p.nombre, alive: p.alive, kills: p.kills })),
        alivePlayers: (m.alivePlayers || []).map(p => p.id), deadPlayers: []
    })).join(',') + ']';
    return buildTournamentCheckpointJson(light);
};
window.__netTournamentMatch = function (id) {
    const m = sim && !sim._netView && sim.activeMatches.find(x => x.id === id);
    return m ? JSON.stringify(m, matchCheckpointReplacer) : null;
};

// Invitado: copia del torneo que no se simula (se rehace con cada estado del anfitrión) y la misma
// pantalla de torneo que el anfitrión, para mirar partidas, clasificación y estadísticas a su aire.
let netPendingOpen = null, netShown = false, netPrev = null, netTimer = null, netLastModal = 0;
const netElapsed = () => sim ? (sim.isPaused ? sim.pauseStartTime : Date.now()) - sim.startTime : 0;
let baseOpenMatch = null;   // (window.openMatch se define más abajo: se envuelve al usarlo)
function netWrapOpen() {
    if (baseOpenMatch) return;
    baseOpenMatch = window.openMatch;
    window.openMatch = function (id) {
        const m = sim && sim._netView && sim.activeMatches.find(x => x.id === id);
        if (m && m._light) { netPendingOpen = id; return; }   // se abre al llegar la partida entera
        return baseOpenMatch(id);
    };
}
window.__netTournamentView = {
    // opts: { paused, done }
    apply(json, opts = {}) {
        netWrapOpen();
        const saved = JSON.parse(json);
        if (!saved || !saved.state) return;
        const prev = sim && sim._netView ? sim : null;
        if (sim && !prev) return;   // (no pisar un torneo de verdad)
        const open = prev && currentOpenMatchId && modal.style.display === 'flex'
            ? prev.activeMatches.find(m => m.id === currentOpenMatchId && !m._light) : null;
        const v = checkpointToSim(saved);
        v._netView = true;
        v.isRunning = !opts.done;
        v._completed = !!opts.done;
        v.maxTime = saved.state.maxTime || 0;
        v.startTime = Date.now() - (saved.state.elapsedTime || 0);
        if (opts.paused) { v.isPaused = true; v.pauseStartTime = Date.now(); }
        if (open) {
            const i = v.activeMatches.findIndex(m => m.id === open.id);
            const byId = new Map(v.allPlayers.map(p => [p.id, p]));
            open.allPlayersInTournament = v.allPlayers;
            open.participants.forEach(p => { p.globalPlayer = byId.get(p.id) || null; });
            if (i >= 0) v.activeMatches[i] = open;
        }
        sim = v;
        updateCutoffWidgetState();
        updateCutoffSummaryTexts();
        if (netShown) { updateUI(); globalThis.updateTimerUI(netElapsed(), sim.maxTime); }
    },
    // Partida entera (la que tiene abierta); shift = ms del reloj del anfitrión al suyo
    match(json, shift = 0) {
        if (!sim || !sim._netView) return;
        const raw = JSON.parse(json);
        const i = sim.activeMatches.findIndex(m => m.id === raw.id);
        const old = i >= 0 && !sim.activeMatches[i]._light ? sim.activeMatches[i] : null;
        const m = rehydrateMatch(raw, sim, new Map(sim.allPlayers.map(p => [p.id, p])), old);
        m.returnToQueueCallback = () => { };
        if (shift > 0) m.shiftTime(shift);
        if (i >= 0) sim.activeMatches[i] = m; else sim.activeMatches.push(m);
        if (netPendingOpen === m.id) { netPendingOpen = null; if (netShown) baseOpenMatch(m.id); return; }
        if (currentOpenMatchId === m.id && modal.style.display === 'flex') {
            renderMatchMap(m);
            if (Date.now() - netLastModal > 500) { netLastModal = Date.now(); renderModalHTML(m); }
        }
    },
    // Partida que quiere ver entera (la abierta o la que acaba de pedir)
    wanted() { return netPendingOpen ?? (currentOpenMatchId && modal.style.display === 'flex' ? currentOpenMatchId : null); },
    has() { return !!(sim && sim._netView); },
    shown() { return netShown; },
    show() {
        if (!sim || !sim._netView) return false;
        if (!netShown) {
            const ids = ['menu-ui', 'career-ui'];
            netPrev = ids.filter(id => { const el = document.getElementById(id); return el && el.style.display !== 'none' && getComputedStyle(el).display !== 'none'; });
            ids.forEach(id => { const el = document.getElementById(id); if (el) el.style.display = 'none'; });
        }
        netShown = true;
        document.getElementById('header-setup-stats').style.display = 'none';
        document.getElementById('header-tournament-stats').style.display = 'flex';
        document.getElementById('header-status-text').textContent = 'LIVE SIMULATION';
        document.getElementById('header-status-dot').classList.add('active');
        const timer = document.getElementById('tournament-timer-container');
        if (timer) timer.style.display = 'flex';
        setupUI.style.display = 'none';
        gameUI.style.display = 'flex';
        document.querySelector('.main-header').style.display = '';
        updateUI();
        clearInterval(netTimer);
        netTimer = setInterval(() => { if (sim && sim._netView) globalThis.updateTimerUI(netElapsed(), sim.maxTime); }, 500);
        return true;
    },
    hide() {
        if (!netShown) return;
        netShown = false;
        netPendingOpen = null;
        clearInterval(netTimer);
        if (match3DViewer) match3DViewer.stop();
        modal.style.display = 'none';
        currentOpenMatchId = null;
        window.currentOpenMatchId = null;
        if (fullLeaderboardModal) fullLeaderboardModal.style.display = 'none';
        if (statsModal) statsModal.style.display = 'none';
        gameUI.style.display = 'none';
        document.querySelector('.main-header').style.display = 'none';
        const back = netPrev && netPrev.length ? netPrev : ['menu-ui'];
        back.forEach(id => { const el = document.getElementById(id); if (el) el.style.display = id === 'career-ui' ? 'flex' : ''; });
    }
};

// Puente para career.js (no se importan entre sí para evitar dependencias circulares): usa
// los mismos criterios de desempate de la clasificación al cerrar un evento de Carrera.
window.comparePlayersByRank = comparePlayersByRank;
window.compareTeamsByRank = (a, b) => compareDuoStats(computeDuoStats(a), computeDuoStats(b));

// Solo para el menú principal: un torneo "suelto" guardado (no cuenta uno de Carrera, que
// se ofrece desde la propia pantalla de Carrera con "Continuar Torneo").
window.hasSavedTournament = function () {
    try {
        const saved = readJson(TOURNAMENT_STORAGE_KEY);
        if (!saved) return false;
        return !saved.state?.careerEventId;
    } catch (e) { return false; }
};

// Para la pantalla de Carrera: ¿hay un checkpoint guardado de ESTE evento en concreto?
window.hasResumableCareerTournament = function (eventId) {
    try {
        const saved = readJson(TOURNAMENT_STORAGE_KEY);
        if (!saved) return false;
        return saved.state?.careerEventId === eventId;
    } catch (e) { return false; }
};

// Al cerrar/recargar la pestaña (o ponerla en segundo plano) con un torneo en pantalla se guarda
// el estado exacto de ese momento; antes solo se guardaba cada 2 s (y al pulsar "Volver").
// Si el torneo ya se cerró (Volver/Finalizar) la pantalla de juego está oculta y no se guarda nada.
function saveTournamentNow() {
    try {
        if (sim && !sim.isDuos && !sim._netView && gameUI && gameUI.style.display !== 'none') saveTournamentCheckpoint();
    } catch (e) { /* ignore */ }
}
window.addEventListener('pagehide', saveTournamentNow);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveTournamentNow(); });

window.restoreTournamentFromStorage = function () {
    const saved = readJson(TOURNAMENT_STORAGE_KEY);
    if (!saved) return false;
    try {
        restoreTournament(saved);
        return true;
    } catch (e) {
        console.warn('No se pudo restaurar el torneo guardado:', e.message);
        return false;
    }
};



// Helper function to check if a player is currently in an active match (and alive)
function isPlayerInActiveMatch(playerId) {
    if (!sim) return false;
    return sim.activeMatches.some(m => 
        m.phaseIndex !== -1 && 
        m.alivePlayers && 
        m.alivePlayers.some(p => p.globalPlayer && p.globalPlayer.id === playerId)
    );
}

// Helper function to get the active match ID for a player
function getPlayerActiveMatchId(playerId) {
    if (!sim) return null;
    const match = sim.activeMatches.find(m => 
        m.phaseIndex !== -1 && 
        m.alivePlayers && 
        m.alivePlayers.some(p => p.globalPlayer && p.globalPlayer.id === playerId)
    );
    return match ? match.id : null;
}

// Botones de velocidad (cabecera de «Partidas en Curso»). Al lado, la que va de verdad si no es la elegida: el ordenador no
// da para más, o está jugando el usuario (siempre a velocidad normal)
function updateSpeedUI() {
    const box = document.getElementById('sim-speed');
    if (!box) return;
    box.style.display = sim && !sim._netView && !sim.online() ? '' : 'none';
    const want = sim.speed || 1, on = sim.effectiveSpeed();
    box.querySelectorAll('[data-speed]').forEach(b => b.classList.toggle('on', +b.dataset.speed === want));
    const real = Math.round(sim.realSpeed || 1);
    document.getElementById('sim-speed-now').textContent = want > 1 && sim.isRunning && !sim.isPaused
        ? (on === 1 ? 'Jugando: ×1' : real < want * 0.9 ? `va a ×${Math.max(1, real)}` : '') : '';
}

function updateUI() {
    if (!sim) return;
    updateSpeedUI();
    updateElimPanel();
    updateDayTabs();

    // Checkpoint automático, torneo suelto o evento de Carrera por igual: cuando empieza o termina
    // una partida (como mucho cada CHECKPOINT_MIN_GAP) y, si no, cada CHECKPOINT_EVERY. Antes era
    // cada 2 s y, con la compresión en el hilo principal, congelaba la pantalla en torneos grandes.
    const ckSig = sim.matchesStartedCount + '|' + sim.finishedPlayers.length + '|' + sim.activeMatches.map(m => m.id + (m.phaseIndex === -1 ? 'e' : '')).join(',');
    const sinceCk = performance.now() - _lastCheckpointSave;   // (reloj real: el del torneo puede ir a cámara rápida)
    // (jugando su partida, el guardado congela un momento la pantalla: solo cada CHECKPOINT_EVERY)
    const ckGap = window.__playOpen ? CHECKPOINT_EVERY : CHECKPOINT_MIN_GAP;
    if (!sim._netView && ((ckSig !== _lastCheckpointSig && sinceCk > ckGap) || sinceCk > CHECKPOINT_EVERY)) {
        _lastCheckpointSave = performance.now();
        _lastCheckpointSig = ckSig;
        saveTournamentCheckpoint({ immediate: false });
    }

    // 1. Queue Info
    // Only count players in matches that are NOT valid "END" (though logic keeps them, "Jugando" usually means active)
    const playingCount = sim.activeMatches.reduce((acc, m) => {
        if (m.phaseIndex === -1) return acc;
        return acc + m.alivePlayers.length;
    }, 0);
    spanQueue.textContent = `Cola: ${sim.queue.length} | Jugando: ${playingCount}`;

    // Update header stats
    const activeMatchesEl = document.getElementById('header-active-matches');
    const queueEl = document.getElementById('header-queue-players');
    if (activeMatchesEl) activeMatchesEl.textContent = sim.activeMatches.filter(m => m.phaseIndex !== -1).length;
    if (queueEl) queueEl.textContent = sim.queue.length;

    // 2. Matches List
    listMatches.innerHTML = '';
    // Reverse so new matches are at the top
    const matchesToShow = [...sim.activeMatches].reverse();
    matchesToShow.forEach(m => {
        const card = document.createElement('div');
        card.style.background = 'rgba(255,255,255,0.05)';
        card.style.padding = '10px';
        card.style.borderRadius = '8px';
        card.style.border = '1px solid rgba(255,255,255,0.1)';

        let color = "var(--text-primary)";
        if (m.phaseIndex >= 3 && m.phaseIndex <= 4) color = "#fca5a5";
        if (m.phaseIndex >= 5) color = "#ef4444";
        if (m.phaseIndex === -1) {
            color = "#888";
            card.style.opacity = "0.7";
            card.style.filter = "grayscale(100%)";
        }

        let statusText = `Vivos: ${m.alivePlayers.length} / ${sim.playersPerMatch}`;
        if (m.phaseIndex === -1) {
            statusText = "Partida Finalizada";
        } else {
            const stateText = m.phaseState === 'WAITING' ? 'AVISO' : 'CIERRE';
            statusText = `Vivos: ${m.alivePlayers.length} | ${stateText}`;
        }

        card.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:center;">
                <h4 style="margin:0;">Partida #${m.id}</h4>
                <span style="font-size:0.8rem; background:${color}; padding:2px 6px; border-radius:4px; color:black; font-weight:bold;">${m.phaseIndex === -1 ? 'FIN' : 'F' + m.phaseIndex}</span>
            </div>
            <div style="margin-top:0.5rem; font-size:0.9rem; color:var(--text-secondary);">
                ${statusText}
            </div>
            ${sim.elimination ? `<div style="margin-top:0.3rem; font-size:0.85rem; font-weight:700; color:#f87171;"><i class="fas fa-skull"></i> ${m.id === sim.elimFinalMatchId ? 'Partida final' : `Se eliminan ${m.elimPerGame ?? sim.elimPerGameAt()}`}</div>` : ''}
            <button class="btn btn-secondary btn-view-match" data-id="${m.id}" style="width:100%; margin-top:0.5rem; padding:0.25rem;">Ver Detalles</button>
        `;
        listMatches.appendChild(card);
    });

    // 3. Global Leaderboard
    // "sorted" se usa también más abajo para el Corte — se calcula siempre. USER REQUEST: en
    // Duos el Corte es por EQUIPO (Top N equipos, nunca separa a un dúo) — se construyen
    // objetos ligeros {nombre, totalPoints} por equipo para que el resto del código de Corte
    // (widget, gráfica de evolución...) funcione igual sin tener que tocarlo.
    const sorted = (sim.isDuos && sim.teams && sim.teams.length > 0)
        ? sim.teams.map(computeDuoStats).sort(compareDuoStats).map(d => d.team).map(t => ({
            id: t.id,
            nombre: `${t.player1.nombre} x ${t.player2.nombre}`,
            totalPoints: t.totalPoints || 0
        }))
        : [...sim.allPlayers].sort(comparePlayersByRank);
    if (sim.isDuos && sim.teams && sim.teams.length > 0) {
        renderDuoGlobalLeaderboard();
    } else {
        if (globalLeaderboardHead) {
            globalLeaderboardHead.innerHTML = `
                <tr>
                    <th style="padding: 0.75rem 0.5rem; width: 10%;">Pos</th>
                    <th style="width: 45%;">Jugador</th>
                    <th style="width: 15%;">Pts</th>
                    <th style="width: 15%;">Kills</th>
                    <th style="width: 15%;">Partidas</th>
                </tr>`;
        }
        tableGlobal.innerHTML = '';
        const shown = dayView === 'global' ? sorted : [...dayRows()].sort(comparePlayersByRank); // (Grand Finals: Día 1 / Día 2)
        shown.forEach((p, index) => {
            const rank = index + 1;
            const zone = getCutoffZone(rank, sorted.length);
            const tr = document.createElement('tr');
            tr.style.background = (p.id % 2 === 0) ? 'rgba(255,255,255,0.02)' : 'transparent';
            tr.style.cursor = 'pointer';
            tr.setAttribute('data-id', p.id);
            if (zone) tr.style.boxShadow = `inset 3px 0 0 ${zone.color}`;
            tr.innerHTML = `
                <td>${rank}</td>
                <td>${p.nombre}</td>
                <td><strong>${p.totalPoints}</strong></td>
                <td>${p.totalKills}</td>
                <td>${p.gamesPlayed}</td>
            `;
            tableGlobal.appendChild(tr);
        });
    }


    // 3.5 Update Cutoff Widget (un bloque por cada tramo activo)
    updateCutoffWidgetState();
    if (cutoffBlocksContainer) {
        cutoffBlocksContainer.querySelectorAll('.cutoff-block').forEach(block => {
            const rank = parseInt(block.querySelector('[data-cutoff-top]')?.textContent, 10);
            const playerAtCutoff = sorted[rank - 1];
            const ptsEl = block.querySelector('[data-cutoff-pts]');
            const playerEl = block.querySelector('[data-cutoff-player]');
            if (playerAtCutoff) {
                if (ptsEl) ptsEl.textContent = playerAtCutoff.totalPoints;
                if (playerEl) playerEl.textContent = `${playerAtCutoff.nombre} (#${rank})`;
            } else {
                if (playerEl) playerEl.textContent = '-';
            }
        });
    }

    // 4. Update Full Leaderboard if open (includes player detail updates)
    if (fullLeaderboardModal && fullLeaderboardModal.style.display === 'flex') {
        updateFullLeaderboard();
    }

    // 4.5 Update Tournament Stats modal if open (solo datos en vivo, no los controles)
    if (statsModal && statsModal.style.display === 'flex') {
        refreshStatsModalLiveData();
    }

    // 5. Update Modal if open (Leaderboard & Log only every 500ms)
    if (currentOpenMatchId) {
        const m = sim.activeMatches.find(x => x.id === currentOpenMatchId);
        if (m) renderModalHTML(m);
    }
}

// Make accessible for inline click
window.openMatch = function openMatch(id) {
    currentOpenMatchId = id;
    window.currentOpenMatchId = currentOpenMatchId;
    const m = sim.activeMatches.find(x => x.id === id);
    if (!m) return;

    modal.style.display = 'flex';
    mapZoom = 1;
    mapPanX = 0;
    mapPanY = 0;
    renderModalContent(m);
    if (match3DActive && match3DViewer) match3DViewer.start();
};

// --- Visor 3D ---
let match3DViewer = null;
let match3DActive = false;

function getOpenMatchFor3D() {
    if (!currentOpenMatchId || !sim || modal.style.display === 'none') return null;
    return sim.activeMatches.find(x => x.id === currentOpenMatchId) || null;
}

async function setMatch3DView(on) {
    const container = document.getElementById('match-3d-container');
    const btn = document.getElementById('btn-toggle-3d');
    if (!container) return;
    match3DActive = on;
    container.style.display = on ? 'block' : 'none';
    if (btn) btn.textContent = on ? '🗺️ Ver en 2D' : '🧊 Ver en 3D';
    if (!on) {
        if (match3DViewer) match3DViewer.stop();
        return;
    }
    try {
        if (!match3DViewer) {
            const { Viewer3D } = await import('./Viewer3D.js');
            match3DViewer = new Viewer3D(container, getOpenMatchFor3D);
            match3DViewer.onPick = (p) => selectMatchPlayer(p ? p.id : null);
        }
        if (match3DActive) match3DViewer.start();
    } catch (err) {
        console.error('No se pudo cargar el visor 3D', err);
        container.innerHTML = '<div style="color:#fca5a5; padding:2rem; text-align:center;">No se pudo cargar el visor 3D (¿sin conexión a internet para descargar Three.js?)</div>';
    }
}

function openFullLeaderboard() {
    updateFullLeaderboard();
    fullLeaderboardModal.style.display = 'flex';
}

function updateFullLeaderboard() {
    if (!sim) return;

    // Etiqueta de la columna "Jugador"/"Dúo" — se muda el texto sin recrear el <th> para no
    // perder el listener de ordenar que se enganchó una sola vez al arrancar la app.
    const nombreTh = document.querySelector('#leaderboard-table-container th[data-sort="nombre"]');
    if (nombreTh) nombreTh.textContent = sim.isDuos ? 'Dúo' : 'Jugador';

    if (selectedDuoTeamId != null) {
        renderDuoDetail(selectedDuoTeamId);
        return;
    }
    if (selectedPlayerId) {
        renderPlayerDetail(selectedPlayerId);
        return;
    }

    if (sim.isDuos && sim.teams && sim.teams.length > 0) {
        renderDuoFullLeaderboard();
        return;
    }

    // 1. Calculate absolute tournament rank (by points) for all players
    const source = dayRows(); // (Grand Finals, Día 2: global o la de un día)
    const playersByPoints = [...source].sort(comparePlayersByRank);
    const playerRanks = new Map();
    playersByPoints.forEach((p, i) => playerRanks.set(p.id, i + 1));

    const sorted = [...source].sort((a, b) => {
        // "Pos" y "Puntos" comparten el mismo criterio que el ranking real del torneo
        // (puntos, y en empate kills) para que el orden de las filas SIEMPRE coincida con
        // el número de "Pos" mostrado — si no, en un empate a puntos el desempate por kills
        // de playerRanks podía dejar las filas en un orden distinto al de sus números.
        if (currentSort.key === 'rank' || currentSort.key === 'totalPoints') {
            const cmp = comparePlayersByRank(a, b);
            return currentSort.direction === 'asc' ? -cmp : cmp;
        }

        let valA, valB;

        switch (currentSort.key) {
            case 'nombre':
                valA = a.nombre;
                valB = b.nombre;
                break;
            case 'avgPos':
                valA = a.gamesPlayed > 0 ? a.sumOfPlacements / a.gamesPlayed : 1000;
                valB = b.gamesPlayed > 0 ? b.sumOfPlacements / b.gamesPlayed : 1000;
                break;
            case 'avgKills':
                valA = a.gamesPlayed > 0 ? a.totalKills / a.gamesPlayed : 0;
                valB = b.gamesPlayed > 0 ? b.totalKills / b.gamesPlayed : 0;
                break;
            case 'avgPts':
                valA = a.gamesPlayed > 0 ? a.totalPoints / a.gamesPlayed : 0;
                valB = b.gamesPlayed > 0 ? b.totalPoints / b.gamesPlayed : 0;
                break;
            case 'avgTime':
                valA = a.gamesPlayed > 0 ? a.totalTimeAlive / a.gamesPlayed : 0;
                valB = b.gamesPlayed > 0 ? b.totalTimeAlive / b.gamesPlayed : 0;
                break;
            default:
                valA = a[currentSort.key];
                valB = b[currentSort.key];
        }

        if (typeof valA === 'string') {
            return currentSort.direction === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
        }

        return currentSort.direction === 'asc' ? valA - valB : valB - valA;
    });

    // Buscador / filtro por rango de puntos (columna General Extendida)
    const searchInput = document.getElementById('leaderboard-search');
    const minInput = document.getElementById('leaderboard-min-points');
    const maxInput = document.getElementById('leaderboard-max-points');
    const filterCountEl = document.getElementById('leaderboard-filter-count');
    const searchTerm = (searchInput?.value || '').trim().toLowerCase();
    const minPoints = minInput?.value !== '' && minInput?.value != null ? parseFloat(minInput.value) : null;
    const maxPoints = maxInput?.value !== '' && maxInput?.value != null ? parseFloat(maxInput.value) : null;

    let filtered = sorted;
    if (searchTerm) filtered = filtered.filter(p => p.nombre.toLowerCase().includes(searchTerm));
    if (minPoints !== null && !isNaN(minPoints)) filtered = filtered.filter(p => p.totalPoints >= minPoints);
    if (maxPoints !== null && !isNaN(maxPoints)) filtered = filtered.filter(p => p.totalPoints <= maxPoints);

    if (filterCountEl) {
        filterCountEl.textContent = (searchTerm || minPoints !== null || maxPoints !== null)
            ? `${filtered.length} / ${sorted.length} jugadores`
            : '';
    }

    // Las franjas/líneas de corte solo tienen sentido cuando las filas están en orden de
    // posición real (Pos o Puntos, que es el mismo orden) — con cualquier otro criterio de
    // orden (Avg Kills, Nombre...) la fila del corte ya no se correspondería con su sitio.
    const showRankVisuals = currentSort.key === 'rank' || currentSort.key === 'totalPoints';

    // Líneas divisorias donde termina cada tramo de corte (o donde empieza el Descenso).
    // La etiqueta es directamente el nombre del tramo (editable por el usuario), sin prefijos.
    const cutoffDividers = [];
    if (showRankVisuals) {
        if (cutoffConfig.enabled && cutoffConfig.top > 0) {
            cutoffDividers.push({ afterRank: cutoffConfig.top, label: cutoffConfig.ascend1Label || 'Ascenso 1', color: CUTOFF_COLORS.ascend1 });
        }
        if (cutoffConfig.ascend2Enabled && cutoffConfig.ascend2Top > 0) {
            cutoffDividers.push({ afterRank: cutoffConfig.ascend2Top, label: cutoffConfig.ascend2Label || 'Ascenso 2', color: CUTOFF_COLORS.ascend2 });
        }
        if (cutoffConfig.descendEnabled && cutoffConfig.descendFrom > 1) {
            cutoffDividers.push({ afterRank: cutoffConfig.descendFrom - 1, label: cutoffConfig.descendLabel || 'Descenso', color: CUTOFF_COLORS.descend });
        }
    }

    tableFullLeaderboard.innerHTML = '';
    filtered.forEach((p, index) => {
        const tournamentRank = playerRanks.get(p.id);
        const avgPos = p.gamesPlayed > 0 ? (p.sumOfPlacements / p.gamesPlayed).toFixed(1) : '-';
        const avgKills = p.gamesPlayed > 0 ? (p.totalKills / p.gamesPlayed).toFixed(1) : '-';
        const avgPts = p.gamesPlayed > 0 ? (p.totalPoints / p.gamesPlayed).toFixed(1) : '-';
        const avgTime = p.gamesPlayed > 0 ? formatTime(p.totalTimeAlive / p.gamesPlayed) : '-';

        const tr = document.createElement('tr');
        tr.style.borderBottom = '1px solid rgba(255,255,255,0.05)';
        tr.style.cursor = 'pointer';
        tr.className = 'hover-row';
        tr.setAttribute('data-id', p.id);

        // Highlight #1 y franja de corte: solo con las filas en orden de posición real
        if (showRankVisuals && tournamentRank === 1) {
            tr.style.background = 'rgba(251, 191, 36, 0.08)';
            tr.style.boxShadow = 'inset 4px 0 0 #fbbf24';
        } else if (showRankVisuals) {
            // Franja de color a la izquierda según el tramo de corte (Ascenso 1/2, Descenso)
            const zone = getCutoffZone(tournamentRank, playersByPoints.length);
            if (zone) tr.style.boxShadow = `inset 4px 0 0 ${zone.color}`;
        }

        const isInMatch = isPlayerInActiveMatch(p.id);
        const statusIndicator = isInMatch 
            ? '<span style="display: inline-block; width: 8px; height: 8px; border-radius: 50%; background-color: #ef4444; margin-left: 8px; vertical-align: middle;"></span>'
            : '';

        const isCrowned = showRankVisuals && tournamentRank === 1;
        tr.innerHTML = `
            <td style="padding: 1rem;">
                ${isCrowned ? '<span style="color:#fbbf24; font-size:1.2rem;">👑</span>' : tournamentRank + 'º'}
            </td>
            <td style="padding: 1rem; font-weight: 600; color: ${isCrowned ? '#fbbf24' : 'white'};">${p.nombre}${statusIndicator}</td>
            <td style="padding: 1rem; color: ${isCrowned ? '#fbbf24' : 'var(--accent-color)'}; font-weight: 800;">${p.totalPoints}</td>
            <td style="padding: 1rem;">${p.gamesPlayed}</td>
            <td style="padding: 1rem; color: var(--success-color);">${p.totalWins}</td>
            <td style="padding: 1rem;">${p.totalKills}</td>
            <td style="padding: 1rem;">${avgPos}</td>
            <td style="padding: 1rem;">${avgKills}</td>
            <td style="padding: 1rem;">${avgPts}</td>
            <td style="padding: 1rem; color: var(--text-secondary);">${avgTime}</td>
        `;

        tableFullLeaderboard.appendChild(tr);

        // Insert cutoff dividers (fin de Ascenso 1/2, inicio de Descenso)
        const activeDividers = cutoffDividers.filter(d => d.afterRank === tournamentRank);
        activeDividers.forEach(divider => {
            const divRow = document.createElement('tr');
            divRow.innerHTML = `<td colspan="10" style="padding:0.15rem 0.5rem;">
                <div style="display:flex;align-items:center;gap:0.5rem;">
                    <div style="flex:1;height:1px;background:${divider.color}40;"></div>
                    <span style="font-size:0.65rem;font-weight:700;color:${divider.color};text-transform:uppercase;letter-spacing:0.5px;white-space:nowrap;">${escapeHtml(divider.label)}</span>
                    <div style="flex:1;height:1px;background:${divider.color}40;"></div>
                </div>
            </td>`;
            tableFullLeaderboard.appendChild(divRow);
        });
    });
}

// --- MODAL DE ESTADÍSTICAS DEL TORNEO ---

const STATS_CHART_PALETTE = ['#8b5cf6', '#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#ec4899', '#06b6d4', '#84cc16'];

// Gráfica de líneas SVG reutilizable (evolución de puntos, evolución del corte...).
// series: [{ label, color, points: [{x, y}] }]. xFormat formatea las etiquetas del eje X.
// El mapa mide 100x100 unidades == 5km x 5km, así que 1 unidad = 0.05 km.
const MAP_UNIT_TO_KM = 0.05;

// Quién es "yo" en las estadísticas: el jugador humano si participa (o el invitado, viendo el torneo del
// anfitrión). Si solo se mira el torneo, null.
function statsMe() {
    if (!sim) return null;
    const id = sim._netView ? window.__netOnline?.S?.myId : sim.human?.id;
    return id == null ? null : sim.allPlayers.find(p => p.id === id) || null;
}

const statsRow = (pos, name, value, color, strong) => `
            <span style="font-size:0.82rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;"><strong style="color:${strong ? color : 'var(--text-secondary)'};">${pos}</strong> ${escapeHtml(name)}</span>
            <span style="font-size:0.82rem; font-weight:700; color:${color}; white-space:nowrap;">${value}</span>`;

// Tarjeta de un top 5. items: jugadores o equipos; me: el tuyo (o null si no juegas), que sale debajo con su puesto
function renderRankingCard(l, items, me, getName) {
    const ranked = items.filter(x => l.key(x) > 0).sort((a, b) => l.key(b) - l.key(a));
    const top5 = ranked.slice(0, 5), mine = me ? l.key(me) : 0;
    const pos = mine > 0 ? 1 + ranked.filter(x => l.key(x) > mine).length : 0;
    return `
    <div class="stats-top" style="display:flex; flex-direction:column; background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.06); border-radius:12px; padding:1rem; min-width:0;">
        <div style="font-weight:800; font-size:0.85rem; color:${l.color}; margin-bottom:0.75rem; display:flex; align-items:center; gap:0.5rem;">
            <i class="fas ${l.icon}"></i> ${l.title}
        </div>
        ${top5.length === 0 ? '<div style="font-size:0.78rem;color:var(--text-secondary);">Sin datos todavía</div>' : top5.map((item, i) => `
        <div style="display:flex; justify-content:space-between; gap:0.5rem; padding:0.4rem 0; ${i < top5.length - 1 ? 'border-bottom:1px solid rgba(255,255,255,0.05);' : ''}">${statsRow(`${i + 1}.`, getName(item), l.fmt(l.key(item)), l.color, i === 0)}
        </div>`).join('')}
        ${me ? `<div class="stats-me" style="margin-top:auto; padding-top:0.6rem;">
            <div title="Tu puesto" style="display:flex; justify-content:space-between; gap:0.5rem; padding:0.4rem 0.55rem; border-radius:8px; background:rgba(16,185,129,0.12); border:1px solid rgba(16,185,129,0.35);">${statsRow(pos ? `${pos}.` : '–', getName(me), l.fmt(mine), l.color, true)}
            </div>
        </div>` : ''}
    </div>`;
}

const statsDuos = () => !!(sim && sim.isDuos && sim.teams && sim.teams.length > 0);
const statsTeamName = (t) => `${t.player1.nombre} x ${t.player2.nombre}`;

// Puntos por colocación de un jugador (o dúo): lo sumado con sus puestos, sin las bajas
const placementPointsOf = (e) => (e.matchHistory || []).reduce((s, h) => s + (sim.scoring.placements[h.rank] || 0), 0);

// Las estadísticas del torneo: los tops 5, la ficha de cada jugador y el comparador.
// team: va por dúo en los torneos de dúos (la puntuación es conjunta); el resto, siempre por jugador.
// better: 1 si más es mejor, -1 si es peor (sin él, ni una cosa ni otra)
function statLists() {
    const isDuos = statsDuos(), minus = !!sim.reverse;   // (Reverse Cup: los puestos restan)
    const n = v => `${Math.round(v)}`;
    return [
        { title: 'Bajas en el Torneo', icon: 'fa-skull', color: '#fb7185', better: 1, key: p => p.totalKills || 0, fmt: n },
        { title: 'Baja Más Lejana', icon: 'fa-location-crosshairs', color: '#22d3ee', better: 1, key: p => p.longestKill || 0, fmt: v => `${Math.round(v)} m` },
        { title: minus ? 'Puntos Restados sin Bajas' : 'Puntos sin Contar Bajas', icon: 'fa-medal', color: '#34d399', team: true, better: 1, key: e => placementPointsOf(e) * (minus ? -1 : 1), fmt: v => `${minus && v > 0 ? '−' : ''}${Math.round(v)} pts` },
        { title: 'Materiales Gastados', icon: 'fa-cubes', color: '#d6a067', key: p => p.matsSpent || 0, fmt: n },
        isDuos && { title: 'Reanimados en Furgoneta', icon: 'fa-shuttle-van', color: '#38bdf8', key: p => p.timesRebooted || 0, fmt: v => `${v} ${v === 1 ? 'vez' : 'veces'}` },
        { title: 'Daño Infligido', icon: 'fa-hand-fist', color: '#ef4444', better: 1, key: p => p.totalDamageDealt || 0, fmt: n },
        { title: 'Daño Recibido', icon: 'fa-shield-alt', color: '#f59e0b', better: -1, key: p => p.totalDamageTaken || 0, fmt: n },
        { title: 'Distancia Recorrida', icon: 'fa-route', color: '#3b82f6', key: p => p.totalDistanceTraveled || 0, fmt: v => `${(v * MAP_UNIT_TO_KM).toFixed(2)} km` },
        { title: 'Tiempo en Tormenta', icon: 'fa-cloud-showers-heavy', color: '#8b5cf6', better: -1, key: p => p.totalTimeInStorm || 0, fmt: v => formatTime(v / 1000) },
        // Headshot %: requiere al menos 3 kills para entrar en el ranking, para que una sola
        // baja con suerte no aparezca como "100%" por delante de jugadores con más muestra.
        { title: 'Headshot %', icon: 'fa-crosshairs', color: '#f43f5e', better: 1, key: p => (p.totalKills || 0) >= 3 ? (p.totalHeadshots || 0) / p.totalKills * 100 : 0, fmt: v => `${v.toFixed(1)}%` },
        { title: 'Cofres Abiertos', icon: 'fa-box-open', color: '#eab308', better: 1, key: p => p.totalChestsOpened || 0, fmt: n },
        { title: 'Daño por Storm Surge', icon: 'fa-bolt', color: '#a855f7', better: -1, key: p => p.totalStormSurgeDamageTaken || 0, fmt: n },
        { title: 'High Kill Win', icon: 'fa-crown', color: '#fbbf24', team: true, better: 1, key: e => e.bestWinKills || 0, fmt: v => `${Math.round(v)} kills` }
    ].filter(Boolean);
}

function buildRankingsHTML() {
    if (!sim) return '';
    const isDuos = statsDuos(), lists = statLists();
    const me = statsMe(), myTeam = me && isDuos ? sim.teams.find(t => t.player1.id === me.id || t.player2.id === me.id) || null : null;

    return `<div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(230px,1fr)); gap:1rem;">
        ${lists.map(l => l.team && isDuos ? renderRankingCard(l, [...sim.teams], myTeam, statsTeamName) : renderRankingCard(l, [...sim.allPlayers], me, p => p.nombre)).join('')}
    </div>`;
}

// Cabecera: cifras generales del torneo y lucha por el liderato
function buildStatsHeaderHTML() {
    if (!sim) return '';
    const isDuos = statsDuos(), units = isDuos ? sim.teams : sim.allPlayers;
    // Partidas acabadas (las que tienen ganador), con lo que duraron
    const ended = new Map();
    units.forEach(u => (u.matchHistory || []).forEach(h => { if (h.rank === 1) ended.set(h.matchId, h.timeAlive || 0); }));
    const live = sim.activeMatches.filter(m => m.phaseIndex !== -1).length;
    const kills = sim.allPlayers.reduce((s, p) => s + (p.totalKills || 0), 0);
    const endedKills = (sim.killLog || []).filter(k => ended.has(k.matchId)).length;
    const avg = (v, d) => ended.size ? d(v / ended.size) : '–';
    const winners = units.filter(u => u.totalWins > 0).length;
    const ranked = isDuos ? sim.teams.map(computeDuoStats).sort(compareDuoStats).map(r => r.team) : [...sim.allPlayers].sort(comparePlayersByRank);
    const nameOf = (u) => isDuos ? statsTeamName(u) : u.nombre;
    const started = ended.size > 0 || kills > 0;
    const lead = started && ranked.length > 1 ? Math.abs((ranked[0].totalPoints || 0) - (ranked[1].totalPoints || 0)) : null;

    const box = (label, value, sub = '') => `
        <div style="background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.06); border-radius:12px; padding:0.8rem 1rem; min-width:0;">
            <div style="font-size:0.74rem; color:var(--text-secondary);">${label}</div>
            <div style="font-size:1.45rem; font-weight:800; line-height:1.3; font-variant-numeric:tabular-nums; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${value}</div>
            <div style="font-size:0.74rem; color:var(--text-secondary); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${sub || '&nbsp;'}</div>
        </div>`;

    // Liderato: tramos de sim.leaderLog (Simulation.noteLeader). El último sigue abierto mientras dure el torneo
    const log = sim.leaderLog || [], byId = new Map(units.map(u => [u.id, u]));
    const now = sim._completed ? sim.leaderSeen || 0 : Math.max(sim.leaderSeen || 0, sim.elapsedMs());
    const time = new Map();
    log.forEach((e, i) => time.set(e.id, (time.get(e.id) || 0) + Math.max(0, (log[i + 1]?.at ?? now) - e.at)));
    const [bestId, bestMs] = [...time].sort((a, b) => b[1] - a[1])[0] || [];
    const best = byId.get(bestId), current = log.length ? byId.get(log[log.length - 1].id) : null;
    const changes = Math.max(0, log.length - 1);

    return `
        <div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(145px,1fr)); gap:0.75rem;">
            ${box('Partidas', ended.size, live ? `y ${live} en juego` : ended.size === 1 ? 'terminada' : 'terminadas')}
            ${box('Bajas totales', kills)}
            ${box('Bajas por partida', avg(endedKills, v => v.toFixed(1)))}
            ${box('Duración media', avg([...ended.values()].reduce((a, b) => a + b, 0), formatTime), 'por partida')}
            ${box('Ganadores distintos', winners, ended.size ? `en ${ended.size} partida${ended.size === 1 ? '' : 's'}` : '')}
            ${box('Ventaja del líder', lead === null ? '–' : `${lead} pts`, lead === null ? '' : `sobre ${escapeHtml(nameOf(ranked[1]))}`)}
        </div>
        <h3 style="margin:1.25rem 0 0.75rem; font-size:1.05rem; color:var(--text-primary);">👑 Lucha por el Liderato</h3>
        ${log.length ? `<div style="display:grid; grid-template-columns:repeat(auto-fit,minmax(200px,1fr)); gap:0.75rem;">
            ${box('Cambios de líder', changes, `${time.size} ${isDuos ? 'dúo' : 'jugador'}${time.size === 1 ? '' : isDuos ? 's' : 'es'} ${time.size === 1 ? 'ha' : 'han'} ido en cabeza`)}
            ${box('Más tiempo en cabeza', best ? escapeHtml(nameOf(best)) : '–', best ? `${formatTime(bestMs / 1000)} (${Math.round(bestMs / Math.max(1, now - log[0].at) * 100)}% del tiempo)` : '')}
            ${box(sim._completed ? 'Líder final' : 'Líder ahora', current ? escapeHtml(nameOf(current)) : '–', current ? `${current.totalPoints || 0} pts` : '')}
        </div>` : '<div style="padding:1rem;color:var(--text-secondary);font-size:0.82rem;background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.06); border-radius:12px;">Todavía no ha puntuado nadie.</div>'}`;
}

// Puntos y bajas de media por partida según el spot en el que se cayó de verdad en cada una (historial).
// En Duos va por EQUIPO; si cada uno cayó en un spot, la partida cuenta en los dos.
function spotAverages(units) {
    const bySpot = {};
    units.forEach(u => (u.matchHistory || []).forEach(h => {
        const main = h.spot || u.spot;   // (partidas de guardados antiguos: su spot de ahora)
        new Set([main, h.spot2]).forEach(spot => {
            if (!spot) return;
            const b = bySpot[spot] || (bySpot[spot] = { count: 0, totalPts: 0, totalKills: 0 });
            b.count++;
            b.totalPts += h.points || 0;
            b.totalKills += h.kills || 0;
        });
    }));
    return Object.entries(bySpot).map(([spot, b]) => ({ spot, count: b.count, avgPts: b.totalPts / b.count, avgKills: b.totalKills / b.count }));
}

function buildSpotPerformanceHTML() {
    if (!sim) return '';
    const rows = spotAverages(statsDuos() ? sim.teams : sim.allPlayers).sort((a, b) => sim.reverse ? a.avgPts - b.avgPts : b.avgPts - a.avgPts);

    if (rows.length === 0) return '<div style="padding:1rem;color:var(--text-secondary);">Sin datos</div>';

    return `<div style="overflow-x:auto; background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.06); border-radius:12px;">
        <table style="width:100%; border-collapse:collapse; font-size:0.82rem;">
            <thead><tr style="border-bottom:2px solid var(--accent-color);">
                <th style="padding:0.6rem 0.75rem; text-align:left;">Spot</th>
                <th style="padding:0.6rem 0.75rem; text-align:right;">Caídas</th>
                <th style="padding:0.6rem 0.75rem; text-align:right;">Pts medios</th>
                <th style="padding:0.6rem 0.75rem; text-align:right;">Kills medias</th>
            </tr></thead>
            <tbody>${rows.map((r, i) => `
            <tr class="hover-row" style="border-bottom:1px solid rgba(255,255,255,0.05); ${i === 0 ? 'background:rgba(16,185,129,0.08);' : ''}">
                <td style="padding:0.55rem 0.75rem; font-weight:700;">${escapeHtml(r.spot)}</td>
                <td style="padding:0.55rem 0.75rem; text-align:right; color:var(--text-secondary);">${r.count}</td>
                <td style="padding:0.55rem 0.75rem; text-align:right; font-weight:700; color:var(--accent-color);">${r.avgPts.toFixed(1)}</td>
                <td style="padding:0.55rem 0.75rem; text-align:right;">${r.avgKills.toFixed(1)}</td>
            </tr>`).join('')}</tbody>
        </table>
    </div>`;
}

// --- Comparar dos jugadores o dos dúos (modal de estadísticas) ---
let compareSel = { mode: 'duos', a: null, b: null };
const compareDuos = () => statsDuos() && compareSel.mode === 'duos';
const compareRanked = () => compareDuos() ? sim.teams.map(computeDuoStats).sort(compareDuoStats).map(r => r.team)
    : statsDuos() ? [...sim.allPlayers].sort((a, b) => (b.totalKills || 0) - (a.totalKills || 0)) : [...sim.allPlayers].sort(comparePlayersByRank);

// Los dos datos de un dúo juntos, con la misma forma que un jugador (statLists)
function teamAsPlayer(t) {
    const P = [t.player1, t.player2], o = { matchHistory: t.matchHistory, bestWinKills: t.bestWinKills };
    ['totalKills', 'matsSpent', 'timesRebooted', 'totalDamageDealt', 'totalDamageTaken', 'totalDistanceTraveled', 'totalTimeInStorm', 'totalHeadshots', 'totalChestsOpened', 'totalStormSurgeDamageTaken']
        .forEach(k => { o[k] = P.reduce((s, p) => s + (p[k] || 0), 0); });
    o.longestKill = Math.max(...P.map(p => p.longestKill || 0));
    return o;
}

// Los selectores: al abrir el modal y al cambiar entre dúos y jugadores (no en cada refresco)
function renderCompareControls() {
    const box = document.getElementById('stats-compare-controls');
    if (!box) return;
    const list = compareRanked(), duos = compareDuos(), me = statsMe();
    const mine = me && (duos ? list.find(t => t.player1 === me || t.player2 === me) : list.find(p => p === me));
    const has = (id) => list.some(u => u.id === id);
    if (!has(compareSel.a)) compareSel.a = (mine || list[0])?.id ?? null;
    if (!has(compareSel.b) || compareSel.b === compareSel.a) compareSel.b = list.find(u => u.id !== compareSel.a)?.id ?? null;
    const opts = (sel) => [...list].map(u => ({ id: u.id, n: duos ? statsTeamName(u) : u.nombre })).sort((a, b) => a.n.localeCompare(b.n, 'es'))
        .map(o => `<option value="${o.id}"${o.id === sel ? ' selected' : ''}>${escapeHtml(o.n)}</option>`).join('');
    box.innerHTML = `${statsDuos() ? `<div class="cmp-mode">${[['duos', 'Dúos'], ['players', 'Jugadores']].map(([m, t]) => `<button type="button" class="${compareSel.mode === m ? 'active' : ''}" data-mode="${m}">${t}</button>`).join('')}</div>` : ''}
        <div class="cmp-pick"><select data-side="a" aria-label="Primero">${opts(compareSel.a)}</select><span>VS</span><select data-side="b" aria-label="Segundo">${opts(compareSel.b)}</select></div>`;
    box.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
        compareSel = { mode: b.dataset.mode, a: null, b: null };
        renderCompareControls(); renderCompareResult();
    }));
    box.querySelectorAll('select').forEach(s => s.addEventListener('change', () => {
        const side = s.dataset.side, other = side === 'a' ? 'b' : 'a', id = Number(s.value);
        if (compareSel[other] === id) compareSel[other] = compareSel[side];     // (elegir el del otro lado: se cambian)
        compareSel[side] = id;
        renderCompareControls(); renderCompareResult();
    }));
}

function renderCompareResult() {
    const el = document.getElementById('stats-compare-container');
    if (!el) return;
    const list = compareRanked(), duos = compareDuos(), loose = statsDuos() && !duos;   // loose: jugador suelto de un torneo de dúos (los puntos son del dúo)
    const A = list.find(u => u.id === compareSel.a), B = list.find(u => u.id === compareSel.b);
    if (!A || !B) { el.innerHTML = '<div class="pd-empty">Hacen falta al menos dos para comparar.</div>'; return; }
    const minus = !!sim.reverse, val = (u, k) => u[k] || 0;
    const time = (u) => duos ? computeDuoStats(u).avgTime : avgOf(u, 'totalTimeAlive') || 0;
    const base = [
        !loose && { title: 'Puesto', key: u => list.indexOf(u) + 1, fmt: statsOrd, better: -1, place: true },
        !loose && { title: 'Puntos', key: u => val(u, 'totalPoints'), fmt: v => `${v}`, better: minus ? -1 : 1 },
        { title: 'Partidas', key: u => val(u, 'gamesPlayed'), fmt: v => `${v}` },
        !loose && { title: 'Victorias', key: u => val(u, 'totalWins'), fmt: v => `${v}`, better: 1 },
        !loose && { title: 'Puesto medio', key: u => avgOf(u, 'sumOfPlacements') || 0, fmt: v => v ? v.toFixed(1) : '–', better: -1, place: true },
        { title: 'Bajas por partida', key: u => avgOf(u, 'totalKills') || 0, fmt: v => v.toFixed(1), better: 1 },
        { title: 'Tiempo medio', key: time, fmt: formatTime, better: 1 }
    ].filter(Boolean);
    const sA = duos ? teamAsPlayer(A) : A, sB = duos ? teamAsPlayer(B) : B;
    const row = (l, a, b) => buildVersusRow(l, l.key(a), l.key(b));
    // Entre ellos: partidas en las que han coincidido y bajas del uno al otro
    const ranks = new Map((B.matchHistory || []).map(h => [h.matchId, h.rank]));
    const met = (A.matchHistory || []).filter(h => ranks.has(h.matchId)), mates = loose && sim.teams.some(t => (t.player1 === A && t.player2 === B) || (t.player1 === B && t.player2 === A));
    const ids = (u) => new Set(duos ? [u.player1.id, u.player2.id] : [u.id]), iA = ids(A), iB = ids(B);
    const killed = (x, y) => (sim.killLog || []).filter(k => x.has(k.killerId) && y.has(k.victimId)).length;
    const vs = mates ? [] : [
        { title: `Por delante del otro (${met.length} partida${met.length === 1 ? '' : 's'} juntos)`, key: u => met.filter(h => u === A ? h.rank < ranks.get(h.matchId) : h.rank > ranks.get(h.matchId)).length, fmt: v => `${v}`, better: 1 },
        { title: 'Bajas al otro', key: u => u === A ? killed(iA, iB) : killed(iB, iA), fmt: v => `${v}`, better: 1 }
    ];
    el.innerHTML = [['General', base, A, B], ['Entre ellos', vs, A, B], ['Estadísticas', statLists().filter(l => !loose || !l.team), sA, sB]]
        .filter(g => g[1].length).map(([t, ls, a, b]) => `<h5>${t}</h5>${ls.map(l => row(l, a, b)).join('')}`).join('');
}

// Mapa de calor de muertes: bins de sim.deathHeatmap dibujados sobre el mapa del torneo.
function renderDeathHeatmapCanvas(container) {
    if (!container) return;
    const heatmap = (sim && sim.deathHeatmap) || [];
    container.innerHTML = `
        <canvas id="stats-heatmap-canvas" style="width:100%; max-width:480px; aspect-ratio:1; display:block; margin:0 auto; border-radius:12px; border:1px solid rgba(255,255,255,0.1);"></canvas>
        ${heatmap.length === 0 ? '<div style="text-align:center; color:var(--text-secondary); font-size:0.78rem; margin-top:0.5rem;">Todavía no hay muertes registradas.</div>' : ''}
    `;
    const canvas = container.querySelector('canvas');
    if (!canvas) return;
    const size = 480;
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');

    const draw = () => {
        ctx.clearRect(0, 0, size, size);
        try { ctx.drawImage(World.ready && World.topDown ? World.topDown : mapImage, 0, 0, size, size); } catch (e) { /* imagen aún no lista */ }
        if (heatmap.length === 0) return;

        const gridN = 25;
        const cellSize = size / gridN;
        const counts = new Array(gridN * gridN).fill(0);
        let max = 0;
        heatmap.forEach(d => {
            const gx = Math.min(gridN - 1, Math.max(0, Math.floor((d.x / 100) * gridN)));
            const gy = Math.min(gridN - 1, Math.max(0, Math.floor((d.y / 100) * gridN)));
            const idx = gy * gridN + gx;
            counts[idx]++;
            if (counts[idx] > max) max = counts[idx];
        });

        for (let gy = 0; gy < gridN; gy++) {
            for (let gx = 0; gx < gridN; gx++) {
                const c = counts[gy * gridN + gx];
                if (c === 0) continue;
                const intensity = c / max;
                const alpha = 0.18 + intensity * 0.55;
                const hue = 55 - intensity * 55; // amarillo (pocas) -> rojo (muchas)
                ctx.fillStyle = `hsla(${hue}, 90%, 50%, ${alpha})`;
                ctx.fillRect(gx * cellSize, gy * cellSize, cellSize, cellSize);
            }
        }

        // Leyenda (esquina inferior derecha), con fondo semitransparente para que se lea
        // bien tanto sobre el mapa como sobre las zonas de color.
        const legendW = 148, legendH = 48;
        const legendX = size - legendW - 12;
        const legendY = size - legendH - 12;
        ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
        if (ctx.roundRect) {
            ctx.beginPath();
            ctx.roundRect(legendX, legendY, legendW, legendH, 8);
            ctx.fill();
        } else {
            ctx.fillRect(legendX, legendY, legendW, legendH);
        }

        ctx.fillStyle = '#e2e8f0';
        ctx.font = '600 10px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('Muertes por zona', legendX + 10, legendY + 17);

        const gradX = legendX + 10, gradY = legendY + 25, gradW = legendW - 20, gradH = 9;
        const grad = ctx.createLinearGradient(gradX, 0, gradX + gradW, 0);
        grad.addColorStop(0, 'hsl(55, 90%, 50%)');
        grad.addColorStop(1, 'hsl(0, 90%, 50%)');
        ctx.fillStyle = grad;
        ctx.fillRect(gradX, gradY, gradW, gradH);

        ctx.fillStyle = '#94a3b8';
        ctx.font = '9px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText('1', gradX, gradY + gradH + 10);
        ctx.textAlign = 'right';
        ctx.fillText(`${max} muerte${max === 1 ? '' : 's'}`, gradX + gradW, gradY + gradH + 10);
    };

    if (mapImage.complete && mapImage.naturalWidth > 0) {
        draw();
    } else {
        mapImage.addEventListener('load', draw, { once: true });
    }
}

// Gráfico de barras SVG genérico. bars: [{ label, value, color }]. Muestra el valor exacto
// encima de cada barra.
function buildBarChartSVG(bars, { width = 480, height = 220 } = {}) {
    const usable = bars.filter(b => b && b.label != null);
    if (usable.length === 0 || usable.every(b => !b.value)) {
        return '<div style="padding:2rem;text-align:center;color:var(--text-secondary);">Todavía no hay muertes registradas.</div>';
    }

    const padL = 30, padR = 16, padT = 26, padB = 30;
    const plotW = width - padL - padR;
    const plotH = height - padT - padB;
    const maxVal = Math.max(...usable.map(b => b.value), 1);

    const barGap = 10;
    const barW = (plotW - barGap * (usable.length - 1)) / usable.length;

    const barsSVG = usable.map((b, i) => {
        const barH = (b.value / maxVal) * plotH;
        const x = padL + i * (barW + barGap);
        const y = padT + plotH - barH;
        return `
            <text x="${(x + barW / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" font-size="11" font-weight="700" fill="${b.color}">${b.value}</text>
            <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(0, barH).toFixed(1)}" rx="4" fill="${b.color}"/>
            <text x="${(x + barW / 2).toFixed(1)}" y="${(padT + plotH + 16).toFixed(1)}" text-anchor="middle" font-size="10" fill="var(--text-secondary)">${escapeHtml(b.label)}</text>
        `;
    }).join('');

    return `<svg viewBox="0 0 ${width} ${height}" style="width:100%; height:auto; display:block;">
        <line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.15)"/>
        ${barsSVG}
    </svg>`;
}

// Muertes por fase de tormenta (sim.deathHeatmap incluye la fase en la que ocurrió cada una).
function buildStormPhaseDeathsHTML() {
    if (!sim) return '';
    const heatmap = sim.deathHeatmap || [];
    const maxPhase = Math.max(0, ...heatmap.map(d => d.phase ?? -1));
    const phaseCount = Math.max(maxPhase + 1, 1);
    const counts = new Array(phaseCount).fill(0);
    heatmap.forEach(d => {
        if (typeof d.phase === 'number' && d.phase >= 0) counts[d.phase] = (counts[d.phase] || 0) + 1;
    });

    const bars = counts.map((value, phase) => ({ label: `F${phase}`, value, color: STATS_CHART_PALETTE[phase % STATS_CHART_PALETTE.length] }));

    return `<div style="background:rgba(0,0,0,0.25); border-radius:12px; padding:1rem; border:1px solid rgba(255,255,255,0.06);">
        ${buildBarChartSVG(bars)}
    </div>`;
}

// "1v1 más repetidos": parejas de jugadores que más veces han terminado un enfrentamiento
// con la muerte de alguno de los dos (sim.killLog), sin importar quién ganó cada vez.
function buildTop1v1RivalriesHTML() {
    if (!sim) return '';
    const log = sim.killLog || [];
    const byId = new Map(sim.allPlayers.map(p => [p.id, p]));

    const pairs = new Map(); // "minId-maxId" -> { aId, bId, aWins, bWins }
    log.forEach(({ killerId, victimId }) => {
        if (killerId === victimId || !byId.has(killerId) || !byId.has(victimId)) return;
        const aId = Math.min(killerId, victimId);
        const bId = Math.max(killerId, victimId);
        const key = `${aId}-${bId}`;
        if (!pairs.has(key)) pairs.set(key, { aId, bId, aWins: 0, bWins: 0 });
        const entry = pairs.get(key);
        if (killerId === aId) entry.aWins++; else entry.bWins++;
    });

    const top = [...pairs.values()]
        .map(e => ({ ...e, total: e.aWins + e.bWins }))
        .sort((a, b) => b.total - a.total)
        .slice(0, 6);

    if (top.length === 0) {
        return '<div style="padding:1rem;color:var(--text-secondary);font-size:0.82rem;background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.06); border-radius:12px;">Todavía no hay enfrentamientos registrados.</div>';
    }

    return `<div style="background:rgba(255,255,255,0.03); border:1px solid rgba(255,255,255,0.06); border-radius:12px; padding:0.5rem 0.75rem;">
        ${top.map((e, i) => {
            const a = byId.get(e.aId), b = byId.get(e.bId);
            return `<div style="display:flex; align-items:center; justify-content:space-between; gap:0.6rem; padding:0.5rem 0.15rem; ${i < top.length - 1 ? 'border-bottom:1px solid rgba(255,255,255,0.05);' : ''}">
                <span style="font-size:0.82rem; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
                    <strong style="color:${i === 0 ? '#ef4444' : 'var(--text-secondary)'};">${i + 1}.</strong>
                    ${escapeHtml(a.nombre)} <span style="color:var(--text-secondary);">vs</span> ${escapeHtml(b.nombre)}
                </span>
                <span style="font-size:0.78rem; white-space:nowrap; text-align:right;">
                    <strong style="color:#ef4444;">${e.total}</strong> <span style="color:var(--text-secondary);">(${e.aWins}-${e.bWins})</span>
                </span>
            </div>`;
        }).join('')}
    </div>`;
}

// Refresca el contenido del modal (cada ~500 ms mientras está abierto)
function refreshStatsModalLiveData() {
    if (!sim) return;
    const subtitle = document.getElementById('stats-modal-subtitle');
    if (subtitle) subtitle.textContent = `${sim.matchesStartedCount} partida${sim.matchesStartedCount === 1 ? '' : 's'} · ${sim.allPlayers.length} jugadores`;

    const headerEl = document.getElementById('stats-header-container');
    if (headerEl) headerEl.innerHTML = buildStatsHeaderHTML();

    const rankingsEl = document.getElementById('stats-rankings-container');
    if (rankingsEl) rankingsEl.innerHTML = buildRankingsHTML();

    renderCompareResult();

    const spotEl = document.getElementById('stats-spot-container');
    if (spotEl) spotEl.innerHTML = buildSpotPerformanceHTML();

    renderDeathHeatmapCanvas(document.getElementById('stats-heatmap-container'));

    const stormPhaseEl = document.getElementById('stats-storm-phase-container');
    if (stormPhaseEl) stormPhaseEl.innerHTML = buildStormPhaseDeathsHTML();

    const rivalriesEl = document.getElementById('stats-rivalries-container');
    if (rivalriesEl) rivalriesEl.innerHTML = buildTop1v1RivalriesHTML();
}

// Construcción completa del modal: las secciones, que luego rellena refreshStatsModalLiveData
function renderTournamentStatsModal() {
    const body = document.getElementById('stats-modal-body');
    const subtitle = document.getElementById('stats-modal-subtitle');
    if (!body) return;

    if (!sim) {
        body.innerHTML = '<div style="padding:2.5rem; text-align:center; color:var(--text-secondary);">Todavía no hay ningún torneo en curso.</div>';
        if (subtitle) subtitle.textContent = '';
        return;
    }

    if (subtitle) subtitle.textContent = `${sim.matchesStartedCount} partida${sim.matchesStartedCount === 1 ? '' : 's'} · ${sim.allPlayers.length} jugadores`;

    body.innerHTML = `
        <div>
            <h3 style="margin:0 0 0.75rem; font-size:1.05rem; color:var(--text-primary);">📋 Cifras Generales</h3>
            <div id="stats-header-container"></div>
        </div>

        <div>
            <h3 style="margin:0 0 0.75rem; font-size:1.05rem; color:var(--text-primary);">🏆 Rankings del Torneo</h3>
            <div id="stats-rankings-container"></div>
        </div>

        <div>
            <h3 style="margin:0 0 0.75rem; font-size:1.05rem; color:var(--text-primary);">⚖️ Comparar</h3>
            <div class="pd-box cmp"><div id="stats-compare-controls"></div><div id="stats-compare-container"></div></div>
        </div>

        <div style="display:grid; grid-template-columns: minmax(280px, 1fr) minmax(280px, 1.2fr); gap:1.5rem; align-items:start;">
            <div>
                <h3 style="margin:0 0 0.75rem; font-size:1.05rem; color:var(--text-primary);">🗺️ Mapa de Calor de Muertes</h3>
                <div id="stats-heatmap-container"></div>

                <h3 style="margin:1.25rem 0 0.75rem; font-size:1.05rem; color:var(--text-primary);">☠️ Muertes por Fase de Tormenta</h3>
                <div id="stats-storm-phase-container"></div>

                <h3 style="margin:1.25rem 0 0.75rem; font-size:1.05rem; color:var(--text-primary);">⚔️ 1v1 Más Repetidos</h3>
                <div id="stats-rivalries-container"></div>
            </div>
            <div>
                <h3 style="margin:0 0 0.75rem; font-size:1.05rem; color:var(--text-primary);">📍 Rendimiento por Spot</h3>
                <div id="stats-spot-container"></div>
            </div>
        </div>
    `;

    renderCompareControls();
    refreshStatsModalLiveData();
}

// Live Configuration Functions
function populateLiveConfigUI() {
    if (!sim) return;
    if (!liveConfigModal) return;
    
    document.getElementById('live-max-time').value = (sim.maxTime / 1000 / 60) || 30; // Convert ms to minutes
    document.getElementById('live-max-games').value = sim.maxGames || 10;
    updateCutoffSummaryTexts(); // El corte se configura desde su propio modal ("Configurar" → 🎯 Corte)

    // Populating scoring config
    const killPtsInput = document.getElementById('live-kill-pts');
    if (killPtsInput) killPtsInput.value = sim.scoring.kill;

    const placementsContainer = document.getElementById('live-placements-container');
    if (placementsContainer) {
        placementsContainer.innerHTML = '';
        // Create inputs for each possible placement up to playersPerMatch
        for (let i = 1; i <= sim.playersPerMatch; i++) {
            const val = sim.scoring.placements[i] || 0;
            const div = document.createElement('div');
            div.innerHTML = `
                <label style="display:block; font-size: 0.75rem; color: var(--text-secondary); margin-bottom: 0.25rem;">Top ${i}</label>
                <input type="number" class="live-placement-input" data-rank="${i}" value="${val}" min="0" max="500"
                    style="width:100%; padding:0.5rem; background:rgba(0,0,0,0.3); border:1px solid rgba(255,255,255,0.1); color:var(--text-primary); border-radius:6px; font-size: 0.9rem; outline: none;">
            `;
            placementsContainer.appendChild(div);
        }
    }

    // Populating individual spots
    const individualSpotsContainer = document.getElementById('live-individual-spots-container');
    if (individualSpotsContainer) {
        individualSpotsContainer.innerHTML = '';
        const allSpots = Object.keys(CITY_AREAS).sort();
        
        if (sim.isDuos) renderLiveDuoSpots(individualSpotsContainer);   // (en dúos, el spot es del equipo)
        else sim.allPlayers.forEach(p => {
            const div = document.createElement('div');
            div.className = 'player-spot-row hover-row';
            div.style.display = 'flex';
            div.style.alignItems = 'center';
            div.style.justifyContent = 'space-between';
            div.style.padding = '0.75rem 1rem';
            div.style.background = 'rgba(255,255,255,0.02)';
            div.style.marginBottom = '0.5rem';
            div.style.borderRadius = '8px';
            div.style.border = '1px solid rgba(255,255,255,0.05)';
            div.setAttribute('data-player-name', p.nombre.toLowerCase());
            
            const playerInfo = document.createElement('div');
            playerInfo.style.display = 'flex';
            playerInfo.style.alignItems = 'center';
            playerInfo.style.gap = '0.75rem';

            const avatar = document.createElement('div');
            avatar.style.width = '32px';
            avatar.style.height = '32px';
            avatar.style.borderRadius = '50%';
            avatar.style.background = 'var(--accent-color)';
            avatar.style.display = 'flex';
            avatar.style.alignItems = 'center';
            avatar.style.justifyContent = 'center';
            avatar.style.fontSize = '0.8rem';
            avatar.style.fontWeight = '800';
            avatar.style.color = 'white';
            avatar.textContent = p.nombre.charAt(0).toUpperCase();

            const nameSpan = document.createElement('span');
            nameSpan.textContent = p.nombre;
            nameSpan.style.fontSize = '0.95rem';
            nameSpan.style.fontWeight = '500';
            nameSpan.style.color = 'white';
            
            playerInfo.appendChild(avatar);
            playerInfo.appendChild(nameSpan);
            
            const selectContainer = document.createElement('div');
            selectContainer.style.display = 'flex';
            selectContainer.style.alignItems = 'center';
            selectContainer.style.gap = '0.5rem';

            const icon = document.createElement('span');
            icon.textContent = '📍';
            icon.style.opacity = '0.7';

            const select = document.createElement('select');
            select.className = 'live-individual-spot-select';
            select.setAttribute('data-player-id', p.id || p.nombre);
            select.style.padding = '0.4rem 0.75rem';
            select.style.background = 'rgba(0,0,0,0.4)';
            select.style.color = 'white';
            select.style.border = '1px solid rgba(255,255,255,0.1)';
            select.style.borderRadius = '6px';
            select.style.fontSize = '0.85rem';
            select.style.outline = 'none';
            select.style.cursor = 'pointer';
            
            allSpots.forEach(s => {
                const opt = document.createElement('option');
                opt.value = s;
                opt.textContent = s;
                if (p.spot === s) opt.selected = true;
                select.appendChild(opt);
            });
            
            selectContainer.appendChild(icon);
            selectContainer.appendChild(select);

            div.appendChild(playerInfo);
            div.appendChild(selectContainer);
            individualSpotsContainer.appendChild(div);
        });
    }

    // Populating bulk spot select
    const spotSelect = document.getElementById('live-change-all-spots');
    if (spotSelect) {
        const staticOptions = 2; // -- No cambiar -- and 🎲 Aleatorizar Todos
        while (spotSelect.options.length > staticOptions) {
            spotSelect.remove(staticOptions);
        }
        Object.keys(CITY_AREAS).sort().forEach(spot => {
            const option = document.createElement('option');
            option.value = spot;
            option.textContent = spot;
            spotSelect.appendChild(option);
        });
        spotSelect.value = ""; 
    }

    // Add search listener for spots
    const spotSearch = document.getElementById('live-player-spot-search');
    if (spotSearch) {
        spotSearch.value = '';
        spotSearch.oninput = () => {
            const term = spotSearch.value.toLowerCase();
            const rows = individualSpotsContainer.querySelectorAll('.player-spot-row');
            rows.forEach(r => {
                const name = r.getAttribute('data-player-name');
                r.style.display = name.includes(term) ? 'flex' : 'none';
            });
        };
    }
}

function openLiveConfigModal() {
    populateLiveConfigUI();
    if (liveConfigModal) liveConfigModal.style.display = 'flex';
}

function applyLiveConfig() {
    if (!sim) return;
    
    const newMaxTime = parseInt(document.getElementById('live-max-time').value) || 30;
    const newMaxGames = parseInt(document.getElementById('live-max-games').value) || 10;

    // Update max games (for when tournament ends)
    sim.maxGames = newMaxGames;

    // Update max time (convert minutes to ms)
    const newMaxTimeMs = newMaxTime * 60 * 1000;
    sim.maxTime = newMaxTimeMs;

    // El corte (Ascenso 1/2, Descenso) se configura y aplica desde su propio modal.

    // Update scoring configuration
    const killPts = parseInt(document.getElementById('live-kill-pts').value) || 0;
    sim.scoring.kill = killPts;

    const placementInputs = document.querySelectorAll('.live-placement-input');
    placementInputs.forEach(input => {
        const rank = parseInt(input.getAttribute('data-rank'));
        const val = parseInt(input.value) || 0;
        sim.scoring.placements[rank] = val;
    });

    // Update Spots if requested (Bulk)
    const spotChange = document.getElementById('live-change-all-spots').value;
    if (spotChange) {
        const spotList = Object.keys(CITY_AREAS);
        sim.allPlayers.forEach(p => {
            if (p.isHuman) return;   // el jugador humano conserva el spot (o la caída a mano) que eligió
            if (spotChange === "RANDOM") {
                p.spot = spotList[Math.floor(Math.random() * spotList.length)];
            } else {
                p.spot = spotChange;
            }
        });
        // En dúos se cae en el spot del equipo
        if (sim.isDuos) sim.teams.forEach(t => {
            if (t !== sim.humanTeam) applyPick(sim, null, { spot: spotChange === 'RANDOM' ? spotList[Math.floor(Math.random() * spotList.length)] : spotChange }, t);
        });
        console.log(`Spots updated for all players: ${spotChange}`);
    } else {
        // Update Individual Spots only if no bulk change was made
        const individualSelects = document.querySelectorAll('.live-individual-spot-select');
        individualSelects.forEach(select => {
            const playerId = select.getAttribute('data-player-id');
            const newSpot = select.value;
            // p.id may be a number; compare as strings to avoid type mismatch
            const player = sim.allPlayers.find(p => String(p.id) === playerId || p.nombre === playerId);
            if (player) {
                player.spot = newSpot;
            }
        });
    }
    
    // Actualizar estado del panel de corte (sección fija)
    updateCutoffWidgetState();

    // Refrescar UI
    updateUI();

    // Cerrar modal
    if (liveConfigModal) liveConfigModal.style.display = 'none';
}

function showPlayerDetail(id) {
    selectedPlayerId = id;
    selectedDuoTeamId = null;
    leaderboardTableContainer.style.display = 'none';
    if (leaderboardFiltersBar) leaderboardFiltersBar.style.display = 'none';
    playerDetailContainer.style.display = 'flex';
    btnBackLeaderboard.style.display = 'block';
    playerDetailContainer.nextElementSibling.style.display = 'none';   // (el aviso de "haz clic en un jugador")
    playerDetailContainer.scrollTop = 0;
    renderPlayerDetail(id);
}

function showDuoDetail(teamId) {
    selectedDuoTeamId = teamId;
    selectedPlayerId = null;
    leaderboardTableContainer.style.display = 'none';
    if (leaderboardFiltersBar) leaderboardFiltersBar.style.display = 'none';
    playerDetailContainer.style.display = 'flex';
    btnBackLeaderboard.style.display = 'block';
    playerDetailContainer.nextElementSibling.style.display = 'none';   // (el aviso de "haz clic en un jugador")
    playerDetailContainer.scrollTop = 0;
    renderDuoDetail(teamId);
}

function hidePlayerDetail() {
    selectedPlayerId = null;
    selectedDuoTeamId = null;
    leaderboardTableContainer.style.display = 'block';
    if (leaderboardFiltersBar) leaderboardFiltersBar.style.display = 'flex';
    playerDetailContainer.style.display = 'none';
    playerDetailContainer.nextElementSibling.style.display = '';
    btnBackLeaderboard.style.display = 'none';
    leaderboardTitle.textContent = "Clasificación General Extendida";
    leaderboardSubtitle.textContent = "Estadísticas detalladas de todos los competidores";
}

// --- DUOS: Clasificación Extendida agrupada por equipo (una fila por dúo, full stats) ---
function renderDuoFullLeaderboard() {
    if (!sim || !sim.teams) return;

    const rows = sim.teams.map(computeDuoStats).map(d => ({
        ...d,
        nombre: `${d.team.player1.nombre} x ${d.team.player2.nombre}`
    }));

    // Orden real por posición de equipo (independiente del criterio de columna elegido) —
    // se usa para el número de "Pos" mostrado en cada fila.
    const rankMap = new Map([...rows].sort(compareDuoStats).map((d, i) => [d.team.id, i + 1]));

    const sortKey = currentSort.key;
    const sorted = [...rows].sort((a, b) => {
        if (sortKey === 'rank' || sortKey === 'totalPoints') {
            const cmp = compareDuoStats(a, b);
            return currentSort.direction === 'asc' ? -cmp : cmp;
        }
        let valA = a[sortKey], valB = b[sortKey];
        if (valA === undefined || valB === undefined) { valA = a.totalPoints; valB = b.totalPoints; }
        if (typeof valA === 'string') {
            return currentSort.direction === 'asc' ? valA.localeCompare(valB) : valB.localeCompare(valA);
        }
        return currentSort.direction === 'asc' ? valA - valB : valB - valA;
    });

    // Buscador / filtro por rango de puntos (columna General Extendida) — sobre el nombre
    // combinado y los puntos del EQUIPO.
    const searchInput = document.getElementById('leaderboard-search');
    const minInput = document.getElementById('leaderboard-min-points');
    const maxInput = document.getElementById('leaderboard-max-points');
    const filterCountEl = document.getElementById('leaderboard-filter-count');
    const searchTerm = (searchInput?.value || '').trim().toLowerCase();
    const minPoints = minInput?.value !== '' && minInput?.value != null ? parseFloat(minInput.value) : null;
    const maxPoints = maxInput?.value !== '' && maxInput?.value != null ? parseFloat(maxInput.value) : null;

    let filtered = sorted;
    if (searchTerm) filtered = filtered.filter(d => d.nombre.toLowerCase().includes(searchTerm));
    if (minPoints !== null && !isNaN(minPoints)) filtered = filtered.filter(d => d.totalPoints >= minPoints);
    if (maxPoints !== null && !isNaN(maxPoints)) filtered = filtered.filter(d => d.totalPoints <= maxPoints);

    if (filterCountEl) {
        filterCountEl.textContent = (searchTerm || minPoints !== null || maxPoints !== null)
            ? `${filtered.length} / ${rows.length} equipos`
            : '';
    }

    tableFullLeaderboard.innerHTML = '';
    filtered.forEach(d => {
        const rank = rankMap.get(d.team.id);
        const tr = document.createElement('tr');
        tr.style.borderBottom = '1px solid rgba(255,255,255,0.05)';
        tr.style.cursor = 'pointer';
        tr.className = 'hover-row';
        tr.setAttribute('data-duo-team-id', d.team.id);

        // USER REQUEST: Corte por EQUIPO en Duos — solo tiene sentido con las filas en orden
        // de posición real (Pos/Puntos), igual que en Solo.
        const showRankVisuals = sortKey === 'rank' || sortKey === 'totalPoints';
        if (showRankVisuals && rank === 1) {
            tr.style.background = 'rgba(236,72,153,0.08)';
            tr.style.boxShadow = 'inset 4px 0 0 #ec4899';
        } else if (showRankVisuals) {
            const zone = getCutoffZone(rank, rows.length);
            if (zone) tr.style.boxShadow = `inset 4px 0 0 ${zone.color}`;
        }

        const inMatch = isPlayerInActiveMatch(d.team.player1.id) || isPlayerInActiveMatch(d.team.player2.id);
        const statusIndicator = inMatch
            ? '<span style="display: inline-block; width: 8px; height: 8px; border-radius: 50%; background-color: #ef4444; margin-left: 8px; vertical-align: middle;"></span>'
            : '';

        tr.innerHTML = `
            <td style="padding: 1rem;">${rank}</td>
            <td style="padding: 1rem; font-weight: 700;">${escapeHtml(d.nombre)}${statusIndicator}</td>
            <td style="padding: 1rem; font-weight: 800; color: var(--accent-color);">${d.totalPoints}</td>
            <td style="padding: 1rem;">${d.gamesPlayed}</td>
            <td style="padding: 1rem;">${d.totalWins}</td>
            <td style="padding: 1rem;">${d.totalKills}</td>
            <td style="padding: 1rem; color: var(--text-secondary);">${d.gamesPlayed > 0 ? d.avgPos.toFixed(1) : '-'}</td>
            <td style="padding: 1rem; color: var(--text-secondary);">${d.gamesPlayed > 0 ? d.avgKills.toFixed(1) : '-'}</td>
            <td style="padding: 1rem; color: var(--text-secondary);">${d.gamesPlayed > 0 ? d.avgPts.toFixed(1) : '-'}</td>
            <td style="padding: 1rem; color: var(--text-secondary);">${d.gamesPlayed > 0 ? formatTime(d.avgTime) : '-'}</td>
        `;
        tableFullLeaderboard.appendChild(tr);
    });
}

// --- ESTADÍSTICAS PERSONALIZADAS (detalle de jugador): Rival más frecuente
// e historial — se apoyan en sim.matchParticipants (ver Simulation.js/Match.js). ---

// Rival más frecuente: con quién coincide más veces en lobby (sim.matchParticipants), y el
// ratio de victorias entre ambos (quién saca mejor puesto más veces en esas partidas
// compartidas — solo cuenta partidas ya resueltas para los dos).
function getPlayerMostFrequentRival(p) {
    if (!sim) return null;
    const coCounts = new Map();
    (sim.matchParticipants || []).forEach(({ playerIds }) => {
        if (!playerIds.includes(p.id)) return;
        playerIds.forEach(id => {
            if (id === p.id) return;
            coCounts.set(id, (coCounts.get(id) || 0) + 1);
        });
    });
    let bestId = null, bestCount = 0;
    coCounts.forEach((count, id) => { if (count > bestCount) { bestCount = count; bestId = id; } });
    if (!bestId) return null;
    const rival = sim.allPlayers.find(x => x.id === bestId);
    if (!rival) return null;

    let pWins = 0, rivalWins = 0;
    (sim.matchParticipants || []).forEach(({ matchId, playerIds }) => {
        if (!playerIds.includes(p.id) || !playerIds.includes(bestId)) return;
        const pRank = p.matchHistory.find(h => h.matchId === matchId)?.rank;
        const rRank = rival.matchHistory.find(h => h.matchId === matchId)?.rank;
        if (pRank == null || rRank == null) return; // partida todavía en curso para alguno de los dos
        if (pRank < rRank) pWins++;
        else if (rRank < pRank) rivalWins++;
    });

    return { player: rival, together: bestCount, pWins, rivalWins };
}

// Historial de partidas: del jugador o, en Duos, del equipo entero
function buildHistorySectionHTML(history, activeMatchId) {
    const rows = (history || []).map(h => `<tr class="click" onclick="openMatch(${h.matchId}); fullLeaderboardModal.style.display='none';">
        <td>#${h.matchId}</td><td><span class="pd-place${h.rank === 1 ? ' win' : h.rank <= 3 ? ' top' : ''}">${statsOrd(h.rank)}</span></td>
        <td>${h.kills}</td><td><b>${h.points < 0 ? '' : '+'}${h.points}</b></td><td>${formatTime(h.timeAlive)}</td><td>${h.tourRank ? statsOrd(h.tourRank) : '–'}</td></tr>`).join('');
    const live = activeMatchId ? `<tr class="live"><td>#${activeMatchId}</td><td colspan="5">Jugando ahora</td></tr>` : '';
    return `<div class="pd-box"><h4>Historial de partidas</h4>${rows || live ? `<table class="pd-table pd-hist">
        <thead><tr><th>Partida</th><th>Puesto</th><th>Bajas</th><th>Puntos</th><th>Tiempo</th><th title="Puesto en la clasificación del torneo ${sim.lobbyType === 'closed' ? 'al acabar esa partida' : 'justo al caer en esa partida'}">Puesto en el torneo</th></tr></thead><tbody>${live}${rows}</tbody></table>` : '<div class="pd-empty">No hay partidas registradas.</div>'}</div>`;
}

// --- FICHA DE JUGADOR / DÚO (al pulsar una fila de la clasificación) ---

const statsOrd = (n) => `${n}.º`;
const detailPts = (n) => `${n} pto${n === 1 ? '' : 's'}`;

// Cabecera: puesto, cifras principales y la clasificación a su alrededor (el de delante, él y el de detrás), con el corte
function buildHeroHTML(unit, ranked, nameOf, cards, extra = '') {
    const i = ranked.indexOf(unit), pos = i + 1, pts = (u) => u.totalPoints || 0;
    const gap = (o) => Math.abs(pts(unit) - pts(o)), zone = getCutoffZone(pos, ranked.length);
    const from = Math.max(0, Math.min(i - 1, ranked.length - 3));
    const near = ranked.slice(from, from + 3).map((u, k) => {
        const p = from + k + 1, d = u === unit ? '' : gap(u) ? `${p < pos ? 'a' : 'le saca'} ${detailPts(gap(u))}` : 'empatados';
        return `<div class="${u === unit ? 'me' : ''}"><span>${statsOrd(p)}</span><b>${escapeHtml(nameOf(u))}</b><em>${d}</em><strong>${pts(u)}</strong></div>`;
    }).join('');
    const chips = [];
    if (sim.winners) { if (unit.winSeat) chips.push(['#fbbf24', 'Ya tiene plaza en la final']); }
    else getActiveCutoffCuts().forEach(c => {
        const inside = c.key === 'descend' ? pos < c.rank : pos <= c.rank;
        const edge = c.key === 'descend' ? c.rank - 1 : c.rank;      // último puesto a salvo
        const o = ranked[inside ? edge : edge - 1];                  // (dentro: el primero que se queda fuera; fuera: el último que entra)
        if (o) chips.push([c.color, `${escapeHtml(c.label)} · top ${edge}: ${inside ? `dentro por <b>${detailPts(gap(o))}</b>` : `le faltan <b>${detailPts(gap(o))}</b>`}`]);
    });
    return `<div class="pd-hero" style="--c:${zone ? zone.color : 'var(--accent-color)'}">
        <div class="pd-hero-rank"><b>${statsOrd(pos)}</b><span>de ${ranked.length}</span></div>
        <div class="pd-hero-main">
            <div class="pd-kpis">${cards.map(([label, value]) => `<div><b>${value}</b><span>${label}</span></div>`).join('')}</div>
            ${extra}
            ${chips.length ? `<div class="pd-chips">${chips.map(([c, t]) => `<span style="--c:${c}">${t}</span>`).join('')}</div>` : ''}
        </div>
        <div class="pd-near">${near}</div>
    </div>`;
}

// Anillo: de dónde salen los puntos (colocación y bajas)
function buildPointsDonutHTML(unit) {
    const minus = !!sim.reverse, total = unit.totalPoints || 0;
    const place = placementPointsOf(unit), kills = total - (sim.reverse?.start || 0) - place;
    const parts = [['Colocación', Math.abs(place), '#34d399'], ['Bajas', Math.abs(kills), '#fb7185']];
    const sum = parts[0][1] + parts[1][1], R = 52, L = 2 * Math.PI * R;
    let from = 0;
    const arcs = sum ? parts.filter(p => p[1] > 0).map(([, v, c]) => {
        const len = v / sum * L, cut = len < L ? 3 : 0;      // (hueco entre los dos tramos)
        const a = `<circle cx="70" cy="70" r="${R}" fill="none" stroke="${c}" stroke-width="16" stroke-dasharray="${Math.max(1, len - cut).toFixed(2)} ${L.toFixed(2)}" stroke-dashoffset="${(-from).toFixed(2)}" transform="rotate(-90 70 70)"/>`;
        from += len;
        return a;
    }).join('') : '';
    return `<div class="pd-box pd-ring">
        <h4>${minus ? 'Con qué resta puntos' : 'De dónde salen sus puntos'}</h4>
        <div class="pd-donut">
            <svg viewBox="0 0 140 140" role="img" aria-label="${parts.map(p => `${p[0]}: ${p[1]} puntos`).join(', ')}">
                <circle cx="70" cy="70" r="${R}" fill="none" stroke="rgba(255,255,255,0.07)" stroke-width="16"/>${arcs}
                <text x="70" y="74" text-anchor="middle" font-size="26" font-weight="800" fill="currentColor">${minus && sum ? '−' : ''}${sum}</text>
                <text x="70" y="91" text-anchor="middle" font-size="11" fill="var(--text-secondary)">puntos</text>
            </svg>
            <div class="pd-legend">${parts.map(([l, v, c]) => `<div><i style="background:${c}"></i><span>${l}</span><b>${minus && v ? '−' : ''}${v}</b><em>${sum ? (l === 'Bajas' ? 100 - Math.round(parts[0][1] / sum * 100) : Math.round(v / sum * 100)) : 0}%</em></div>`).join('')}</div>
        </div>
    </div>`;
}

// Puesto de x en una estadística (0 si no tiene nada)
const statPos = (l, x, items) => l.key(x) > 0 ? 1 + items.filter(o => l.key(o) > l.key(x)).length : 0;

// Cada estadística, con una barra respecto al que más tiene del torneo y su puesto
function buildStatGridHTML(title, lists, x, items) {
    return `<div class="pd-box"><h4>${title}<small>La barra compara con el que más tiene</small></h4><div class="pd-stats">${lists.map(l => {
        const pos = statPos(l, x, items), max = Math.max(...items.map(l.key)), pc = max > 0 ? Math.max(0, l.key(x)) / max * 100 : 0;
        return `<div class="${pos && pos <= 3 && l.better !== -1 ? 'top' : ''}${l.better === -1 ? ' bad' : ''}">
            <div><i class="fas ${l.icon}"></i><span>${l.title}</span><b>${l.fmt(l.key(x))}</b><em>${pos ? statsOrd(pos) : '–'}</em></div><u><i style="width:${pc.toFixed(1)}%"></i></u></div>`;
    }).join('')}</div></div>`;
}

// Fila de dos enfrentados: barras desde el centro, en proporción al mayor de los dos (place: puestos, el menor llena la suya)
function buildVersusRow(l, va, vb, noteA = '', noteB = '') {
    const m = Math.max(Math.abs(va), Math.abs(vb)), d = l.better && l.fmt(va) !== l.fmt(vb) && !(l.place && (!va || !vb)) ? (va - vb) * l.better : 0;
    const pc = (v) => l.place ? (v ? (Math.min(va || v, vb || v) / v) * 100 : 0) : m ? Math.abs(v) / m * 100 : 0;
    const side = (v, cls, note, win) => `<div class="vs-${cls}${d ? (win ? ' win' : ' lose') : ''}"><b>${l.fmt(v)}</b>${note ? `<em>${note}</em>` : ''}<u><i style="width:${pc(v).toFixed(1)}%"></i></u></div>`;
    return `<div class="vs-row">${side(va, 'a', noteA, d > 0)}<span>${l.title}</span>${side(vb, 'b', noteB, d < 0)}</div>`;
}

// Spots en los que ha caído, con su media por partida
function buildOwnSpotsHTML(unit) {
    const rows = spotAverages([unit]).sort((a, b) => b.count - a.count || b.avgPts - a.avgPts);
    return `<div class="pd-box"><h4>Dónde cae</h4>${rows.length ? `<table class="pd-table">
        <thead><tr><th>Spot</th><th>Caídas</th><th>Pts medios</th><th>Bajas medias</th></tr></thead>
        <tbody>${rows.map(r => `<tr><td>${escapeHtml(r.spot)}<u class="pd-mini"><i style="width:${r.count / rows[0].count * 100}%"></i></u></td><td>${r.count}</td><td>${r.avgPts.toFixed(1)}</td><td>${r.avgKills.toFixed(1)}</td></tr>`).join('')}</tbody>
    </table>` : '<div class="pd-empty">Todavía no ha acabado ninguna partida.</div>'}</div>`;
}

const buildSkillsLineHTML = (p) => {
    const o = getOvrInfo(p);
    return `<div class="pd-skills"><b style="--c:${o.color}">OVR ${o.ovr}</b><span>Micro <b>${p.baseMicro}</b></span><span>Macro <b>${p.baseMacro}</b></span><span>Game Sense <b>${p.baseGameSens}</b></span></div>`;
};

function buildRivalLineHTML(p) {
    const r = getPlayerMostFrequentRival(p);
    return `<div class="pd-rival"><i class="fas fa-users"></i> Rival más frecuente: ${r ? `<b>${escapeHtml(r.player.nombre)}</b> · ${r.together} partida${r.together === 1 ? '' : 's'} juntos · quedó por delante ${r.pWins}-${r.rivalWins}` : 'sin datos todavía'}</div>`;
}

const avgOf = (u, k) => u.gamesPlayed > 0 ? (u[k] || 0) / u.gamesPlayed : null;

function renderPlayerDetail(id) {
    const p = sim.allPlayers.find(x => x.id === id);
    if (!p) return;
    leaderboardTitle.textContent = p.nombre;
    leaderboardSubtitle.textContent = 'Estadísticas del jugador en el torneo';
    const g = p.gamesPlayed || 0, avg = (k, f) => g ? f(avgOf(p, k)) : '–';
    playerDetailContainer.innerHTML = `<div class="pd">
        ${buildHeroHTML(p, [...sim.allPlayers].sort(comparePlayersByRank), x => x.nombre, [['Puntos', p.totalPoints || 0], ['Partidas', g], ['Victorias', p.totalWins || 0], ['Bajas', p.totalKills || 0],
            ['Puesto medio', avg('sumOfPlacements', v => v.toFixed(1))], ['Tiempo medio', avg('totalTimeAlive', formatTime)]], buildSkillsLineHTML(p))}
        <div class="pd-two">${buildPointsDonutHTML(p)}${buildOwnSpotsHTML(p)}</div>
        ${buildStatGridHTML('Estadísticas y puesto en el torneo', statLists(), p, sim.allPlayers)}
        ${buildHistorySectionHTML(p.matchHistory, getPlayerActiveMatchId(p.id))}
        ${buildRivalLineHTML(p)}
    </div>`;
}

// Duos: lo del EQUIPO (puntos, puesto, spots, historial) y los dos jugadores enfrentados en columnas
function renderDuoDetail(teamId) {
    const team = sim.teams.find(t => t.id === teamId);
    if (!team) return;
    const d = computeDuoStats(team), name = statsTeamName(team), A = team.player1, B = team.player2;
    leaderboardTitle.textContent = name;
    leaderboardSubtitle.textContent = 'Estadísticas del dúo en el torneo';

    const all = statLists(), own = all.filter(l => !l.team);
    const extra = { title: 'Tiempo medio', icon: 'fa-clock', color: '#f59e0b', key: p => avgOf(p, 'totalTimeAlive') || 0, fmt: formatTime, better: 1 };
    const note = (l, x) => { const n = statPos(l, x, sim.allPlayers); return n ? statsOrd(n) : ''; };
    const share = (label, key) => {
        const a = key(A), b = key(B), pc = a + b > 0 ? Math.round(a / (a + b) * 100) : null;
        return `<div class="pd-share"><div><b>${pc === null ? '–' : pc + '%'}</b><span>${label}</span><b>${pc === null ? '–' : 100 - pc + '%'}</b></div>
            <div class="pd-bar">${pc === null ? '' : `<i style="width:${pc}%"></i><i></i>`}</div>
            <div class="pd-sub"><span>${Math.round(a)}</span><span>${Math.round(b)}</span></div></div>`;
    };
    const reb = (p) => `<div><span>${escapeHtml(p.nombre)}</span><b>${p.timesRebooted || 0} ${p.timesRebooted === 1 ? 'vez' : 'veces'}</b></div>`;

    playerDetailContainer.innerHTML = `<div class="pd">
        ${buildHeroHTML(team, sim.teams.map(computeDuoStats).sort(compareDuoStats).map(r => r.team), statsTeamName, [['Puntos', d.totalPoints], ['Partidas', d.gamesPlayed], ['Victorias', d.totalWins], ['Bajas', d.totalKills],
            ['Puesto medio', d.gamesPlayed ? d.avgPos.toFixed(1) : '–'], ['Tiempo medio', d.gamesPlayed ? formatTime(d.avgTime) : '–']])}
        <div class="pd-two">
            ${buildPointsDonutHTML(team)}
            <div class="pd-box"><h4>Reparto del dúo</h4>
                <div class="pd-names"><b>${escapeHtml(A.nombre)}</b><b>${escapeHtml(B.nombre)}</b></div>
                ${share('Bajas', p => p.totalKills || 0)}${share('Daño', p => p.totalDamageDealt || 0)}
                <div class="pd-reb"><h5><i class="fas fa-shuttle-van"></i> Devueltos en la furgoneta</h5>${reb(A)}${reb(B)}</div>
            </div>
        </div>
        <div class="pd-box"><h4>Cara a cara<small>Con el puesto de cada uno en el torneo</small></h4>
            <div class="vs-head"><div><b>${escapeHtml(A.nombre)}</b>${buildSkillsLineHTML(A)}</div><div><b>${escapeHtml(B.nombre)}</b>${buildSkillsLineHTML(B)}</div></div>
            ${[...own, extra].map(l => buildVersusRow(l, l.key(A), l.key(B), note(l, A), note(l, B))).join('')}
        </div>
        <div class="pd-two">${buildOwnSpotsHTML(team)}${buildStatGridHTML('El dúo en el torneo', all.filter(l => l.team), team, sim.teams)}</div>
        ${buildHistorySectionHTML(team.matchHistory, getPlayerActiveMatchId(A.id) || getPlayerActiveMatchId(B.id))}
    </div>`;
}

function renderModalContent(match) {
    renderModalHTML(match);
    renderMatchMap(match);
}

function renderMatchMap(match) {
    if (!matchMapCtx) return;
    const ctx = matchMapCtx;
    const w = matchMapCanvas.width = matchMapCanvas.offsetWidth;
    const h = matchMapCanvas.height = matchMapCanvas.offsetHeight;

    ctx.save();

    // APPLY ZOOM & PAN
    ctx.translate(w / 2 + mapPanX, h / 2 + mapPanY);
    ctx.scale(mapZoom, mapZoom);
    ctx.translate(-w / 2, -h / 2);

    ctx.clearRect(0, 0, w, h);

    // Draw Map Background (con el mundo 3D listo, su vista cenital: el 2D es un reflejo del 3D)
    if (World.ready && World.topDown) {
        ctx.drawImage(World.topDown, 0, 0, w, h);
    } else if (mapImage.complete) {
        ctx.drawImage(mapImage, 0, 0, w, h);
    } else {
        ctx.fillStyle = '#0c1220';
        ctx.fillRect(0, 0, w, h);
    }

    const pw = w / 100;

    // UI Update is now handled in updateStormSurge via HTML Overlay

    // Isolate context for map transforms
    ctx.save();
    // USER REQUEST: Transparency 0% (Hidden) for heights, but logic remains
    /* 
    if (mapGrid.length > 0) {
        const ph = h / 100;
        ctx.save();
        ctx.globalAlpha = 0.0; // 0% Visibility
        for (let gy = 0; gy < 100; gy++) {
            for (let gx = 0; gx < 100; gx++) {
                const height = heightGrid[gy][gx] || 0;
                const type = mapGrid[gy][gx];
                if (height > 0 && type !== 'CITY') {
                    const hue = Math.max(20, 60 - (height * 1.5));
                    ctx.fillStyle = `hsl(${hue}, 100%, 50%)`;
                    ctx.fillRect(gx * pw, gy * ph, pw + 0.5, ph + 0.5);
                }
            }
        }
        ctx.restore();
    }
    */
    ctx.restore(); // Restore grid isolation save

    // Draw Storm
    const stormX = (match.storm.x / 100) * w;
    const stormY = (match.storm.y / 100) * h;
    const stormR = (match.storm.radius / 100) * w;

    // Draw Storm Overlay (Purple with hole)
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    // Create the hole for the current safe zone
    ctx.arc(stormX, stormY, stormR, 0, Math.PI * 2, true);
    ctx.fillStyle = 'rgba(139, 92, 246, 0.55)'; // Deep Purple Storm
    ctx.fill();
    ctx.restore();

    // Draw Next Circle (White Dash - Prediction)
    // Drawn AFTER purple overlay to be on top
    if (match.phaseIndex > 0 && match.phaseIndex < match.STORM_CONFIG.length) {
        const nextX = (match.storm.targetX / 100) * w;
        const nextY = (match.storm.targetY / 100) * h;
        const nextR = (match.storm.targetRadius / 100) * w;

        ctx.beginPath();
        ctx.arc(nextX, nextY, nextR, 0, Math.PI * 2);
        // 90% opacity white as requested
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
        ctx.lineWidth = 3 / mapZoom; // Adjust line width for zoom
        ctx.setLineDash([10 / mapZoom, 8 / mapZoom]);
        ctx.stroke();
        ctx.setLineDash([]);
    }
    // El círculo de después: el del jugador si lo ha leído; sin jugador en la partida, el que ya conoce alguien
    {
        const me = match.participants.find(p => p.isHuman), seer = me || match.participants.find(p => p.alive && p.foresight);
        const far = foreseen(match, seer);
        if (far) {
            ctx.beginPath(); ctx.arc((far.x / 100) * w, (far.y / 100) * h, (far.radius / 100) * w, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(94, 234, 212, 0.95)'; ctx.lineWidth = 2.5 / mapZoom;
            ctx.setLineDash([5 / mapZoom, 5 / mapZoom]); ctx.stroke(); ctx.setLineDash([]);
        }
    }

    renderMatchPlayersOnMap(ctx, match, w, h);

    ctx.restore(); // Restore Outer zoom/pan save

    // --- STORM SURGE UI CARD ---
    if (match.stormSurge && match.stormSurge.status !== 'INACTIVE') {
        const cardW = 160;
        const cardH = 60;
        const margin = 20;
        const rx = w - cardW - margin;
        const ry = margin;

        ctx.save();
        ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
        ctx.strokeStyle = match.stormSurge.status === 'WARNING' ? '#facc15' : '#ef4444';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.roundRect(rx, ry, cardW, cardH, 8);
        ctx.fill();
        ctx.stroke();

        ctx.font = 'bold 12px Inter, sans-serif';
        ctx.fillStyle = match.stormSurge.status === 'WARNING' ? '#facc15' : '#ef4444';
        ctx.textAlign = 'left';
        ctx.fillText(match.stormSurge.status === 'WARNING' ? '⚠️ SURGE WARNING' : '⚡ SURGE ACTIVE', rx + 10, ry + 22);

        ctx.font = '11px Inter, sans-serif';
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(`Límite: ${match.stormSurge.limit} jugadores`, rx + 10, ry + 38);

        ctx.font = 'bold 12px Inter, sans-serif';
        ctx.fillStyle = 'white';
        ctx.fillText(`${match.stormSurge.playersToDie} eliminaciones`, rx + 10, ry + 52);
        ctx.restore();
    }
}

window.updateUI = updateUI;
window.renderMatchMap = renderMatchMap;

function renderMatchPlayersOnMap(ctx, match, w, h) {
    // 1. Draw Chests
    const pw_chest = w / 100;
    const chestSize = (pw_chest * 1.5) / mapZoom;
    match.chests.forEach(c => {
        if (!c.opened) {
            const rx = (c.x / 100) * w;
            const ry = (c.y / 100) * h;
            if (chestImage.complete) {
                ctx.drawImage(chestImage, rx - chestSize / 2, ry - chestSize / 2, chestSize, chestSize);
            } else {
                ctx.fillStyle = "#fbbf24";
                ctx.fillRect(rx - 1, ry - 1, 2, 2);
            }
        }
    });

    // 1.5 Draw Reboot Vans (Duos únicamente) — bastante más grandes que los cofres.
    if (match.teamsInMatch && match.rebootVans && match.rebootVans.length > 0) {
        const vanSize = (pw_chest * 2.2 * 2.5) / mapZoom;
        match.rebootVans.forEach(v => {
            const rx = (v.x / 100) * w;
            const ry = (v.y / 100) * h;
            if (rebootVanImage.complete && rebootVanImage.naturalWidth > 0) {
                ctx.drawImage(rebootVanImage, rx - vanSize / 2, ry - vanSize / 2, vanSize, vanSize);
            } else {
                ctx.fillStyle = "#22d3ee";
                ctx.fillRect(rx - 2, ry - 2, 4, 4);
            }
        });
    }

    // Vigías de tormentas (vigias.js): ámbar con el barómetro libre, gris si ya no
    for (const v of match.vigias || []) {
        const rx = (v.tx / 100) * w, ry = (v.ty / 100) * h, r = 6 / mapZoom;
        ctx.beginPath(); ctx.arc(rx, ry, r, 0, Math.PI * 2);
        ctx.fillStyle = '#141c26'; ctx.fill();
        ctx.strokeStyle = vigiaFree(v) ? '#ffb648' : '#94a3b8'; ctx.lineWidth = 2 / mapZoom; ctx.stroke();
        ctx.beginPath(); ctx.arc(rx, ry, r * 0.35, 0, Math.PI * 2); ctx.fillStyle = ctx.strokeStyle; ctx.fill();
    }

    // 2. Draw Storm Borders
    const stormX = (match.storm.x / 100) * w;
    const stormY = (match.storm.y / 100) * h;
    const stormR = (match.storm.radius / 100) * w;

    if (match.phaseIndex > 0 || stormR < w * 0.98) {
        ctx.beginPath();
        ctx.arc(stormX, stormY, stormR, 0, Math.PI * 2);
        ctx.strokeStyle = 'white';
        ctx.lineWidth = 3 / mapZoom;
        ctx.stroke();
    }

    // 3. Draw Battle Bus Path (only Phase 0)
    if (match.bus && match.phaseIndex === 0) {
        const sx = (match.bus.startX / 100) * w;
        const sy = (match.bus.startY / 100) * h;
        const ex = (match.bus.endX / 100) * w;
        const ey = (match.bus.endY / 100) * h;
        ctx.save();
        // THICKER AND MORE VISIBLE PATH
        ctx.strokeStyle = 'rgba(59, 130, 246, 0.8)';
        ctx.lineWidth = 4 / mapZoom;
        ctx.setLineDash([10 / mapZoom, 15 / mapZoom]);
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(ex, ey);
        ctx.stroke();

        // Direction Arrows along the path (Larger and more frequent)
        const arrowDist = 30 / mapZoom;
        const totalBusDist = Math.sqrt((ex - sx) ** 2 + (ey - sy) ** 2);
        const dirX = (ex - sx) / totalBusDist;
        const dirY = (ey - sy) / totalBusDist;
        const angle = Math.atan2(ey - sy, ex - sx);

        ctx.fillStyle = 'rgba(59, 130, 246, 1.0)';
        for (let d = arrowDist; d < totalBusDist; d += arrowDist) {
            const ax = sx + dirX * d;
            const ay = sy + dirY * d;
            ctx.save();
            ctx.translate(ax, ay);
            ctx.rotate(angle);
            ctx.beginPath();
            ctx.moveTo(-8 / mapZoom, -5 / mapZoom);
            ctx.lineTo(4 / mapZoom, 0);
            ctx.lineTo(-8 / mapZoom, 5 / mapZoom);
            ctx.fill();
            ctx.restore();
        }

        // Particle trail from the bus engines (Purely Visual)
        const bx = (match.bus.x / 100) * w;
        const by = (match.bus.y / 100) * h;
        for (let i = 0; i < 5; i++) {
            const pDist = (Math.random() * 20 + 5) / mapZoom;
            const px = bx - dirX * pDist + (Math.random() - 0.5) * 5 / mapZoom;
            const py = by - dirY * pDist + (Math.random() - 0.5) * 5 / mapZoom;
            ctx.fillStyle = `rgba(59, 130, 246, ${Math.random() * 0.4})`;
            ctx.beginPath();
            ctx.arc(px, py, (2 + Math.random() * 3) / mapZoom, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.restore();

        // Draw the Battle Bus image
        if (busImage.complete) {
            const bx = (match.bus.x / 100) * w;
            const by = (match.bus.y / 100) * h;
            // USER REQUEST: Duplicate bus size
            const busW = 44 / mapZoom;
            const busH = 72 / mapZoom;

            ctx.save();
            ctx.translate(bx, by);
            // Rotate bus to face direction of travel + 90deg because the image is vertical
            const angle = Math.atan2(match.bus.endY - match.bus.startY, match.bus.endX - match.bus.startX);
            ctx.rotate(angle + Math.PI / 2);
            ctx.drawImage(busImage, -busW / 2, -busH / 2, busW, busH);
            ctx.restore();

            // Draw "BOOM" or arrow indicator for progress
            ctx.fillStyle = "rgba(59, 130, 246, 0.8)";
            ctx.beginPath();
            ctx.arc(bx, by, 3 / mapZoom, 0, Math.PI * 2);
            ctx.fill();
        }
    }

    // 4. --- FOG OF WAR (Vision) --- (Deactivated by user request)
    /*
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.75)'; // High contrast fog
    ctx.fillRect(0, 0, w, h);

    ctx.globalCompositeOperation = 'destination-out';
    match.participants.forEach(p => {
        if (!p.alive || p.inBus || p.isFlying) return;
        const px = (p.x / 100) * w;
        const py = (p.y / 100) * h;

        const myInHouse = getMapType(p.x, p.y) === 'BUILDING';

        const baseVision = Math.max(4, 10 - (match.phaseIndex * 0.5));
        const macroFactor = 0.5 + (p.macroGame / 50);
        let dRange = baseVision * macroFactor;

        // USER REQUEST: If inside actual building tile, vision is restricted strictly to indoor range
        if (myInHouse) dRange = 5.0;

        if (getHeight(p.x, p.y) > 15) dRange *= 1.5;

        ctx.fillStyle = "white";
        ctx.beginPath();
        ctx.moveTo(px, py);

        const numRays = 180;
        const renderStep = 0.25;
        for (let i = 0; i <= numRays; i++) {
            const ang = (i / numRays) * Math.PI * 2;
            let finalD = dRange;
            for (let d = renderStep; d <= dRange; d += renderStep) {
                const cx = p.x + Math.cos(ang) * d;
                const cy = p.y + Math.sin(ang) * d;
                if (isObstructed(p.x, p.y, cx, cy)) {
                    finalD = d - renderStep;
                    break;
                }
            }
            ctx.lineTo(px + Math.cos(ang) * (finalD / 100) * w, py + Math.sin(ang) * (finalD / 100) * h);
        }
        ctx.closePath();
        ctx.fill();
    });
    ctx.restore();
    ctx.globalCompositeOperation = 'source-over';
    */

    // 4.5. Draw Bullets (Visual)
    match.bullets.forEach(bullet => {
        const currentX = bullet.x + (bullet.targetX - bullet.x) * bullet.progress;
        const currentY = bullet.y + (bullet.targetY - bullet.y) * bullet.progress;

        const bx = (currentX / 100) * w;
        const by = (currentY / 100) * h;

        // Draw bullet trail
        const startX = (bullet.x / 100) * w;
        const startY = (bullet.y / 100) * h;

        ctx.save();

        // Differentiate hit vs miss
        if (bullet.hit) {
            // HIT: Bright, thick, with glow
            const bulletColor = bullet.type === 'SHOTGUN' ? '#ef4444' : '#fbbf24';

            // Draw glow effect
            ctx.shadowBlur = 8 / mapZoom;
            ctx.shadowColor = bulletColor;

            // Draw trail
            ctx.beginPath();
            ctx.moveTo(startX, startY);
            ctx.lineTo(bx, by);
            ctx.strokeStyle = bulletColor;
            ctx.lineWidth = 3 / mapZoom;
            ctx.stroke();

            // Draw bullet point (larger)
            ctx.beginPath();
            ctx.arc(bx, by, 3 / mapZoom, 0, Math.PI * 2);
            ctx.fillStyle = bulletColor;
            ctx.fill();

            // Add white center for extra pop
            ctx.beginPath();
            ctx.arc(bx, by, 1.5 / mapZoom, 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff';
            ctx.fill();
        } else {
            // MISS: Dim, thin, no glow
            const bulletColor = bullet.type === 'SHOTGUN' ? '#ef444466' : '#fbbf2466';

            // Draw trail (thin and transparent)
            ctx.beginPath();
            ctx.moveTo(startX, startY);
            ctx.lineTo(bx, by);
            ctx.strokeStyle = bulletColor;
            ctx.lineWidth = 1 / mapZoom;
            ctx.stroke();

            // Draw bullet point (smaller)
            ctx.beginPath();
            ctx.arc(bx, by, 1.5 / mapZoom, 0, Math.PI * 2);
            ctx.fillStyle = bulletColor;
            ctx.fill();
        }

        ctx.restore();
    });

    // 5. Draw Players
    match.participants.forEach(p => {
        const px = (p.x / 100) * w;
        const py = (p.y / 100) * h;

        if (p.alive && !p.inBus) {
            // DRAW DEBUG TARGET LINE
            if (window.DEBUG_AI && p.targetX !== undefined && p.targetY !== undefined) {
                const targetPx = (p.targetX / 100) * w;
                const targetPy = (p.targetY / 100) * h;
                ctx.save();
                ctx.beginPath();
                ctx.moveTo(px, py);
                ctx.lineTo(targetPx, targetPy);
                ctx.strokeStyle = p.isBoxed ? 'rgba(0, 255, 0, 0.4)' : (p.intent === 'Combat' || p.intent === 'W-Keying' ? 'rgba(255, 0, 0, 0.4)' : 'rgba(255, 255, 255, 0.2)');
                ctx.lineWidth = 1 / mapZoom;
                ctx.setLineDash([4 / mapZoom, 4 / mapZoom]);
                ctx.stroke();
                ctx.restore();
            }

            const timeSinceKill = Date.now() - p.lastKillTime;
            if (timeSinceKill < 1000) {
                ctx.beginPath();
                ctx.arc(px, py, 6 + (timeSinceKill / 100), 0, Math.PI * 2);
                ctx.strokeStyle = `rgba(239, 68, 68, ${1 - timeSinceKill / 1000})`;
                ctx.stroke();
            }

            let iconRadius = 3 / mapZoom;
            ctx.save();
            if (p.isShockwaving) {
                // Pulse/Enlarge effect for the icon itself
                const pulse = 1 + Math.sin(Date.now() / 50) * 0.2;
                iconRadius = (5 * pulse) / mapZoom;
                ctx.shadowBlur = 15;
                ctx.shadowColor = '#a855f7';
                ctx.fillStyle = '#a855f7';
            } else {
                // Duos: cada equipo con su propio color; Solo (o sin match de equipos): blanco.
                // (El líder de kills ya no se pinta de dorado — USER REQUEST.)
                ctx.fillStyle = getDuoTeamColor(p) || 'white';
            }

            ctx.beginPath();
            ctx.arc(px, py, iconRadius, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();

            // Draw player name (Above player) - Constant screen size
            const fontSize = 11 / mapZoom;
            ctx.font = `bold ${fontSize}px Inter, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'bottom';

            // Draw Surge Status on Player
            // Draw Surge Status on Player with HIGH VISIBILITY
            if (match.stormSurge && match.stormSurge.status !== 'INACTIVE') {
                const diff = Math.floor(p.surgeDiff);
                const isBelow = p.surgeStatus !== 'SAFE';

                // Position above the name (Adjusted for new name position)
                const surgeY = py - (28 / mapZoom);

                // USER REQUEST: Same size as name (11px base), scaling with zoom
                const surgeFontSize = 11 / mapZoom;
                ctx.font = `bold ${surgeFontSize}px monospace`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';

                // Background Box for contrast
                const text = `${diff >= 0 ? "+" : ""}${diff}${isBelow ? " ⚠️" : ""}`;
                const textWidth = ctx.measureText(text).width;
                const boxPad = 3 / mapZoom;
                const boxHeight = 13 / mapZoom; // Slightly tighter box

                ctx.fillStyle = isBelow ? 'rgba(239, 68, 68, 0.9)' : 'rgba(16, 185, 129, 0.9)';

                // Draw rounded rect 
                ctx.fillRect(px - textWidth / 2 - boxPad, surgeY - boxHeight / 2, textWidth + boxPad * 2, boxHeight);

                ctx.strokeStyle = 'black';
                ctx.lineWidth = 0.5 / mapZoom; // Thinner border
                ctx.strokeRect(px - textWidth / 2 - boxPad, surgeY - boxHeight / 2, textWidth + boxPad * 2, boxHeight);

                // Text
                ctx.fillStyle = 'white';
                // Remove heavy shadow for cleaner look at small sizes
                ctx.fillText(text, px, surgeY);

                // Pulsing red circle for players in danger
                if (isBelow && match.stormSurge.status === 'ACTIVE' && Date.now() % 800 < 400) {
                    ctx.save();
                    ctx.beginPath();
                    ctx.arc(px, py, iconRadius + 6 / mapZoom, 0, Math.PI * 2);
                    ctx.strokeStyle = '#ef4444';
                    ctx.lineWidth = 2 / mapZoom;
                    ctx.stroke();
                    ctx.restore();
                }
            }

            if (World.ready && !p.isFlying) {
                // Hacia dónde mira (apunta al disparar, si no hacia donde camina)
                const now2d = Date.now();
                const sp = Math.hypot(p.vx || 0, p.vy || 0);
                const ang = p.aimUntil && now2d < p.aimUntil ? p.aimAngle : (sp > 0.004 ? Math.atan2(p.vy, p.vx) : p._face2d);
                if (typeof ang === 'number' && !Number.isNaN(ang)) {
                    p._face2d = ang;
                    const r0 = iconRadius + 1 / mapZoom, r1 = iconRadius + 5 / mapZoom;
                    ctx.save();
                    ctx.fillStyle = 'rgba(255,255,255,0.9)';
                    ctx.beginPath();
                    ctx.moveTo(px + Math.cos(ang) * r1, py + Math.sin(ang) * r1);
                    ctx.lineTo(px + Math.cos(ang + 0.6) * r0, py + Math.sin(ang + 0.6) * r0);
                    ctx.lineTo(px + Math.cos(ang - 0.6) * r0, py + Math.sin(ang - 0.6) * r0);
                    ctx.closePath();
                    ctx.fill();
                    ctx.restore();
                }
                // Subido a una construcción (rampa, suelo...): anillo amarillo
                if (typeof p.z === 'number' && p.z > World.heightAt(p.x, p.y) + 2.5) {
                    ctx.save();
                    ctx.strokeStyle = '#facc15';
                    ctx.lineWidth = 1.5 / mapZoom;
                    ctx.beginPath();
                    ctx.arc(px, py, iconRadius + 2.5 / mapZoom, 0, Math.PI * 2);
                    ctx.stroke();
                    ctx.restore();
                }
            }

            // Outline for legibility - Constant thin stroke
            ctx.strokeStyle = 'rgba(0, 0, 0, 0.9)';
            ctx.lineWidth = 2.5 / mapZoom;
            ctx.lineJoin = 'round';
            ctx.strokeText(p.nombre, px, py - (10 / mapZoom));

            // Name
            ctx.fillStyle = 'white'; // Use white as in original code
            ctx.fillText(p.nombre, px, py - (10 / mapZoom));

            // Draw Box if Boxed (con el mundo 3D la caja son piezas reales, que solo se ven en 3D)
            if (p.isBoxed && !World.ready) {
                ctx.strokeStyle = '#aaaaaa';
                ctx.lineWidth = 1;
                ctx.strokeRect(px - 6 / mapZoom, py - 6 / mapZoom, 12 / mapZoom, 12 / mapZoom);
            }

            // HP/Shield bars (Below player)
            let barW = 18 / mapZoom;
            let barH = 2.5 / mapZoom;
            let offY = 6 / mapZoom;

            // USER: "efecto como de ampliamiento"
            if (p.isShockwaving) {
                barW *= 1.5;
                barH *= 1.5;
                offY += 4;
            }

            // Background - Proportional to zoom to stay thin
            ctx.fillStyle = 'rgba(0,0,0,0.6)';
            const padding = 1 / mapZoom;
            ctx.fillRect(px - barW / 2 - padding, py + offY - padding, barW + padding * 2, (barH * 2) + padding * 2);

            // HP
            // Red chunk (visualHp)
            if (p.visualHp > p.hp) {
                ctx.fillStyle = '#b91c1c'; // Darker damage red
                ctx.fillRect(px - barW / 2, py + offY, barW * (p.visualHp / 100), barH);
            }
            // Real HP (green)
            ctx.fillStyle = '#00e676';
            ctx.fillRect(px - barW / 2, py + offY, barW * (p.hp / 100), barH);

            // Shield
            // Red chunk for shield
            if (p.visualShield > p.shield) {
                ctx.fillStyle = '#b91c1c'; // Darker damage red
                ctx.fillRect(px - barW / 2, py + offY + barH, barW * (p.visualShield / 100), barH);
            }
            // Real Shield (blue)
            ctx.fillStyle = '#2979ff';
            ctx.fillRect(px - barW / 2, py + offY + barH, barW * (p.shield / 100), barH);


        } else {
            ctx.strokeStyle = 'rgba(255,255,255,0.2)';
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(px - 2, py - 2); ctx.lineTo(px + 2, py + 2);
            ctx.moveTo(px + 2, py - 2); ctx.lineTo(px - 2, py + 2);
            ctx.stroke();
        }
    });

    // --- HIGH FIDELITY DEBUG HOVER (DRAWN LAST) ---
    if (selectedMapPlayerId) {
        const p = match.participants.find(p => p.id === selectedMapPlayerId);
        if (p && p.alive && !p.inBus) {
            const w = matchMapCanvas.width;
            const h = matchMapCanvas.height;
            const px = (p.x / 100) * w;
            const py = (p.y / 100) * h;

            // Draw target line
            if (p.targetX !== undefined && p.targetY !== undefined) {
                const tx = (p.targetX / 100) * w;
                const ty = (p.targetY / 100) * h;
                ctx.save();
                ctx.setLineDash([5 / mapZoom, 5 / mapZoom]);
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
                ctx.lineWidth = 1 / mapZoom;
                ctx.beginPath();
                ctx.moveTo(px, py);
                ctx.lineTo(tx, ty);
                ctx.stroke();
                ctx.restore();
            }

        }
    }
}

function renderModalHTML(match) {
    if (match.phaseIndex === -1) {
        modalTitle.innerHTML = `
            <div style="display: flex; align-items: center; justify-content: space-between; width: 100%;">
                <div style="display: flex; align-items: center; gap: 1rem;">
                    <div style="background: var(--success-color); color: black; padding: 0.25rem 0.75rem; border-radius: 6px; font-weight: 800; font-size: 0.9rem;">PARTIDA FINALIZADA</div>
                    <h2 style="margin: 0; font-size: 1.5rem; letter-spacing: -0.5px; color: var(--text-primary);">Resumen Partida #${match.id}</h2>
                </div>
                <div style="display: flex; align-items: center; gap: 0.5rem; background: rgba(255,255,255,0.05); padding: 0.4rem 0.8rem; border-radius: 8px; border: 1px solid var(--success-color);">
                    <span style="font-size: 1rem;">🏆</span>
                    <span style="font-weight: 800; font-size: 1.1rem; color: var(--text-primary);">Finalizada</span>
                </div>
            </div>
        `;
    } else {
        const config = match.STORM_CONFIG[match.phaseIndex];
        const duration = match.phaseState === 'WAITING' ? config.wait : config.close;
        const timeLeft = Math.max(0, Math.ceil((duration - (Date.now() - match.lastPhaseChange)) / 1000));
        const stateText = match.phaseState === 'WAITING' ? "AVISO" : "CIERRE";
        const statusColor = match.phaseState === 'WAITING' ? '#3b82f6' : '#ef4444';

        modalTitle.innerHTML = `
            <div style="display: flex; align-items: center; gap: 1.5rem; width: 100%;">
                <!-- Partida Info -->
                <div style="display: flex; flex-direction: column;">
                    <span style="font-size: 0.7rem; color: var(--text-secondary); text-transform: uppercase; letter-spacing: 1.5px; font-weight: 700; line-height: 1;">Partida #${match.id}</span>
                    <h2 style="margin: 0; font-size: 1.5rem; letter-spacing: -0.5px; color: var(--text-primary);">Fase ${match.phaseIndex}</h2>
                </div>

                <div style="width: 1px; height: 30px; background: rgba(255,255,255,0.1);"></div>

                <!-- Stats -->
                <div style="display: flex; align-items: center; gap: 1rem;">
                    <div style="display: flex; align-items: center; gap: 0.5rem; background: rgba(255,255,255,0.05); padding: 0.4rem 0.8rem; border-radius: 8px; border: 1px solid rgba(255,255,255,0.1);">
                        <span style="font-size: 1rem;">👤</span>
                        <span style="font-weight: 800; font-size: 1.1rem; color: var(--text-primary);">${match.alivePlayers.length}</span>
                        <span style="font-size: 0.7rem; color: var(--text-secondary); text-transform: uppercase; font-weight: 700;">Vivos</span>
                    </div>

                    ${match.teamsInMatch ? `
                    <div style="display: flex; align-items: center; gap: 0.5rem; background: rgba(236,72,153,0.1); padding: 0.4rem 0.8rem; border-radius: 8px; border: 1px solid rgba(236,72,153,0.3);">
                        <span style="font-size: 1rem;">🤝</span>
                        <span style="font-weight: 800; font-size: 1.1rem; color: var(--text-primary);">${match.aliveTeamsUnits()}</span>
                        <span style="font-size: 0.7rem; color: var(--text-secondary); text-transform: uppercase; font-weight: 700;">Dúos</span>
                    </div>` : ''}

                    <div style="display: flex; align-items: center; gap: 0.5rem; background: rgba(0,0,0,0.3); padding: 0.4rem 0.8rem; border-radius: 8px; border: 1px solid ${statusColor}44;">
                        <div style="width: 8px; height: 8px; border-radius: 50%; background: ${statusColor}; box-shadow: 0 0 10px ${statusColor};"></div>
                        <span style="font-weight: 700; font-size: 0.85rem; color: ${statusColor}; text-transform: uppercase; letter-spacing: 1px;">${stateText}</span>
                    </div>

                    <div style="display: flex; align-items: center; gap: 0.5rem; background: rgba(139, 92, 246, 0.1); padding: 0.4rem 0.8rem; border-radius: 8px; border: 1px solid rgba(139, 92, 246, 0.3);">
                        <span style="font-size: 1rem;">⏱️</span>
                        <span style="font-weight: 800; font-size: 1.1rem; color: var(--text-primary);">${timeLeft}s</span>
                    </div>
                </div>
            </div>
        `;
    }

    // 2. Leaderboard (Alive + Dead)
    // Calculate global ranking for current display
    const currentGlobalSorted = [...sim.allPlayers].sort(comparePlayersByRank);

    // Duos: los dos miembros de un equipo comparten SIEMPRE la misma posición (colocación
    // de equipo) — se muestra una sola vez, centrada entre sus dos filas (rowspan).
    let duoTeamRankMap = null;
    const modalHead = document.getElementById('modal-match-leaderboard-head');
    if (match.teamsInMatch && sim.teams) {
        const duoRows = sim.teams.map(computeDuoStats).sort(compareDuoStats);
        duoTeamRankMap = new Map(duoRows.map((d, i) => [d.team.id, i + 1]));
        if (modalHead) {
            modalHead.innerHTML = `
                <tr style="text-align: left; border-bottom: 1px solid rgba(255,255,255,0.1); color: var(--text-secondary);">
                    <th style="padding: 0.5rem 0.25rem; width: 8%; text-align: center;">Pos</th>
                    <th style="padding: 0.5rem 0.25rem;">Nombre</th>
                    <th style="padding: 0.5rem 0.25rem;">Salud</th>
                    <th style="padding: 0.5rem 0.25rem;">Inventario</th>
                    <th style="padding: 0.5rem 0.25rem; text-align: center;">Kills</th>
                </tr>`;
        }
    } else if (modalHead) {
        modalHead.innerHTML = `
            <tr style="text-align: left; border-bottom: 1px solid rgba(255,255,255,0.1); color: var(--text-secondary);">
                <th style="padding: 0.5rem 0.25rem;">Nombre</th>
                <th style="padding: 0.5rem 0.25rem;">Salud</th>
                <th style="padding: 0.5rem 0.25rem;">Inventario</th>
                <th style="padding: 0.5rem 0.25rem; text-align: center;">Kills</th>
            </tr>`;
    }

    let allInMatch = [...match.participants];
    if (match.teamsInMatch) {
        // Duos: agrupa a los dos miembros de cada equipo en filas consecutivas, ordenados
        // por equipos con algún miembro vivo primero, luego por kills combinadas del equipo.
        const teamKillsMap = new Map();
        match.teamsInMatch.forEach(t => {
            const mp1 = match.participants.find(p => p.id === t.player1.id);
            const mp2 = match.participants.find(p => p.id === t.player2.id);
            const teamAlive = (mp1 && mp1.alive) || (mp2 && mp2.alive);
            const teamKills = (mp1 ? mp1.kills : 0) + (mp2 ? mp2.kills : 0);
            teamKillsMap.set(t.id, { alive: teamAlive, kills: teamKills });
        });
        allInMatch.sort((a, b) => {
            const ta = teamKillsMap.get(a.team) || { alive: a.alive, kills: a.kills };
            const tb = teamKillsMap.get(b.team) || { alive: b.alive, kills: b.kills };
            if (ta.alive !== tb.alive) return ta.alive ? -1 : 1;
            if (ta.kills !== tb.kills) return tb.kills - ta.kills;
            if (a.team !== b.team) return (a.team || 0) - (b.team || 0);
            return b.kills - a.kills; // dentro del mismo equipo: más kills primero
        });
    } else {
        // Sort: Alive first, then kills
        allInMatch.sort((a, b) => (a.alive === b.alive) ? b.kills - a.kills : (a.alive ? -1 : 1));
    }

    modalLeaderboard.innerHTML = '';
    let _prevTeam = undefined;
    allInMatch.forEach(p => {
        const isNewTeamGroup = !!match.teamsInMatch && p.team !== _prevTeam;
        if (match.teamsInMatch && _prevTeam !== undefined && isNewTeamGroup) {
            const spacer = document.createElement('tr');
            spacer.innerHTML = `<td colspan="5" style="padding: 0; height: 10px; border: none;"></td>`;
            modalLeaderboard.appendChild(spacer);
        }
        _prevTeam = p.team;
        let globalRank = p.tournamentRankAtEnd;
        if (!globalRank) {
            // Update live rank based on current total points
            const currentPoints = p.globalPlayer.totalPoints + (p.kills * match.scoring.kill);
            // This is a rough estimate since we don't recalculate the entire global list every frame
            globalRank = currentGlobalSorted.findIndex(x => x.id === p.id) + 1;
        }
        // Duos: "va primero" = el EQUIPO del jugador está 1º en la clasificación, no su
        // ranking individual (ambos miembros del equipo comparten esta condición).
        const isTopRank = duoTeamRankMap ? (duoTeamRankMap.get(p.team) === 1) : (globalRank === 1);

        const tr = document.createElement('tr');
        tr.style.opacity = p.alive ? 1 : 0.4;
        tr.style.filter = p.alive ? "" : "grayscale(100%)";
        if (isTopRank) {
            tr.style.background = 'rgba(251, 191, 36, 0.04)';
        }

        const posCellHtml = (match.teamsInMatch && isNewTeamGroup)
            ? `<td rowspan="2" style="text-align: center; vertical-align: middle; font-weight: 800; font-size: 1rem; color: var(--accent-color); background: rgba(236,72,153,0.04);">${duoTeamRankMap && duoTeamRankMap.has(p.team) ? duoTeamRankMap.get(p.team) : '-'}</td>`
            : '';

        // Derribado: una sola barra roja con su "vida roja" (0-100, ver knockPlayer/update en
        // Match.js), en vez de las barras normales de salud/escudo.
        const hpBar = p.isKnocked
            ? `<div style="width: 50px; height: 5px; background: #333; border-radius: 2px; overflow: hidden; margin-bottom: 3px; position: relative;">
                <div style="position: absolute; left: 0; top: 0; width: ${Math.max(0, p.knockedHp)}%; height: 100%; background: #ef4444; transition: width 0.3s;"></div>
            </div>`
            : `<div style="width: 50px; height: 5px; background: #333; border-radius: 2px; overflow: hidden; margin-bottom: 3px; position: relative;">
                <div style="position: absolute; left: 0; top: 0; width: ${p.visualHp}%; height: 100%; background: #b91c1c;"></div>
                <div style="position: absolute; left: 0; top: 0; width: ${p.hp}%; height: 100%; background: #00e676; transition: width 0.3s;"></div>
            </div>`;
        const shBar = p.isKnocked ? '' : `
            <div style="width: 50px; height: 5px; background: #333; border-radius: 2px; overflow: hidden; position: relative;">
                <div style="position: absolute; left: 0; top: 0; width: ${p.visualShield}%; height: 100%; background: #b91c1c;"></div>
                <div style="position: absolute; left: 0; top: 0; width: ${p.shield}%; height: 100%; background: #2196f3; transition: width 0.3s;"></div>
            </div>`;

        const totalMats = p.totalMaterials;
        const lowMats = totalMats < 60;
        const matsHtml = `
            <div style="display:flex; gap:4px; margin-top:4px; font-size:0.6rem; font-weight:bold; font-family: monospace; ${lowMats ? 'animation: blinker 1s linear infinite; color: #ff5252;' : ''}">
                <span style="color:${lowMats ? '#ff5252' : '#b97a57'};">${Math.floor(p.materials.wood)}</span>
                <span style="color:${lowMats ? '#ff5252' : '#a3a3a3'};">${Math.floor(p.materials.stone)}</span>
                <span style="color:${lowMats ? '#ff5252' : '#fbbf24'};">${Math.floor(p.materials.metal)}</span>
                ${lowMats ? '<span style="font-size:0.5rem; margin-left:2px;">⚠️</span>' : ''}
            </div>
        `;

        // Detailed inventory slots ...
        const slotStyle = "width: 32px; height: 32px; border: 2px solid rgba(255,255,255,0.1); border-radius: 6px; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,0.2); overflow: hidden;";
        const emptySlot = `<div style="${slotStyle} border-style: solid; border-color: rgba(128,128,128,0.3);"></div>`;

        let rifleSlot = emptySlot;
        if (p.inventory.rifle) {
            rifleSlot = `<div style="${slotStyle} border-color: ${RARITIES[p.inventory.rifle.rarity].color}88;"><img src="${LOOT_IMAGES.RIFLE[p.inventory.rifle.rarity].src}" style="width:100%; height:100%; object-fit:contain;"></div>`;
        }

        let shotgunSlot = emptySlot;
        if (p.inventory.shotgun) {
            shotgunSlot = `<div style="${slotStyle} border-color: ${RARITIES[p.inventory.shotgun.rarity].color}88;"><img src="${LOOT_IMAGES.SHOTGUN[p.inventory.shotgun.rarity].src}" style="width:100%; height:100%; object-fit:contain;"></div>`;
        }

        let itemSlotsHtml = "";
        ['slot3', 'slot4', 'slot5'].forEach(sKey => {
            const item = p.inventory[sKey];
            if (item) {
                const img = LOOT_IMAGES.ITEMS[item.key];
                itemSlotsHtml += `<div style="${slotStyle} border-color: rgba(255,255,255,0.2); position: relative;">
                    <img src="${img.src}" style="width:100%; height:100%; object-fit:contain;">
                    <span style="position: absolute; bottom: 1px; right: 2px; font-size: 0.7rem; color: white; text-shadow: 1px 1px 2px black; font-weight:bold;">${item.count}</span>
                </div>`;
            } else {
                itemSlotsHtml += emptySlot;
            }
        });

        let actionTag = "";
        if (p.isKnocked) {
            actionTag = `<div style="color:#ef4444; font-size:0.6rem; font-weight:bold; margin-top: 2px; text-transform: uppercase;">⚠️ Derribado</div>`;
        } else if (p.isReviving) {
            actionTag = `<div style="color:#34d399; font-size:0.6rem; font-weight:bold; margin-top: 2px; text-transform: uppercase;">Reanimando...</div>`;
        } else if (p.isRebooting) {
            actionTag = `<div style="color:#22d3ee; font-size:0.6rem; font-weight:bold; margin-top: 2px; text-transform: uppercase;">🚐 Reboot Van...</div>`;
        } else if (p.isOpeningChest) {
            actionTag = `<div style="color:#fbbf24; font-size:0.6rem; font-weight:bold; margin-top: 2px; text-transform: uppercase;">Abriendo...</div>`;
        }

        tr.innerHTML = `
            ${posCellHtml}
            <td style="padding:0.4rem;">
                <div style="display:flex; align-items:center; gap:0.5rem;">
                    ${match.teamsInMatch ? '' : `<span style="font-size:0.7rem; background:${isTopRank ? '#fbbf24' : 'rgba(255,255,255,0.1)'}; color:${isTopRank ? 'black' : '#888'}; padding:1px 4px; border-radius:3px; font-weight:bold;">#${globalRank}</span>`}
                    <div>
                        <div style="font-weight: 700; color:${isTopRank ? '#fbbf24' : 'white'};">${p.nombre}</div>
                        <div style="font-size: 0.7rem; color: #aaa;">${p.spot}</div>
                    </div>
                </div>
            </td>
            <td>${hpBar}${shBar}${matsHtml}</td>
            <td>
                <div style="display:flex; flex-direction:column; align-items: flex-start;">
                    <div style="display:flex; gap:6px;">
                        ${rifleSlot}
                        ${shotgunSlot}
                        ${itemSlotsHtml}
                    </div>
                    ${actionTag}
                </div>
            </td>
            <td style="text-align: center; font-weight: 800; font-size: 1.1rem;">${p.kills}</td>
        `;
        modalLeaderboard.appendChild(tr);
    });

    // Log
    modalLog.innerHTML = '';
    match.events
        .filter(e => e.type === 'kill' || e.type === 'success')
        .forEach(e => {
            const d = document.createElement('div');
            let icon = "💀";
            if (e.type === 'success') icon = "🏆";
            d.innerHTML = `<span>${icon}</span> ${e.message} <small style="float:right; opacity:0.6">${e.time}</small>`;
            d.style.marginBottom = '8px';
            d.style.padding = '8px';
            d.style.background = 'rgba(255,255,255,0.03)';
            d.style.borderRadius = '6px';
            d.style.borderLeft = e.type === 'success' ? '3px solid var(--success-color)' : '3px solid var(--accent-color)';
            modalLog.appendChild(d);
        });
}

// Map Zoom/Pan Event Listeners
if (matchMapCanvas) {
    matchMapCanvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const delta = e.deltaY > 0 ? 0.9 : 1.1;
        mapZoom = Math.min(5, Math.max(1, mapZoom * delta));
        if (mapZoom === 1) { mapPanX = 0; mapPanY = 0; }
    });

    matchMapCanvas.addEventListener('mousedown', (e) => {
        mapDragMoved = false;
        if (mapZoom > 1) {
            isPanningMap = true;
            lastMouseX = e.clientX;
            lastMouseY = e.clientY;
        }
    });

    window.addEventListener('mousemove', (e) => {
        if (isPanningMap) {
            mapDragMoved = true;
            const dx = e.clientX - lastMouseX;
            const dy = e.clientY - lastMouseY;

            // Limit Pan based on Zoom
            const limitX = (matchMapCanvas.width * (mapZoom - 1)) / 2;
            const limitY = (matchMapCanvas.height * (mapZoom - 1)) / 2;

            mapPanX = Math.min(limitX, Math.max(-limitX, mapPanX + dx));
            mapPanY = Math.min(limitY, Math.max(-limitY, mapPanY + dy));

            lastMouseX = e.clientX;
            lastMouseY = e.clientY;
        }
    });

    window.addEventListener('mouseup', () => {
        isPanningMap = false;
    });
}

// Número de posiciones de puntuación a editar/usar: en Duos son equipos (menos posiciones
// que jugadores), en Solo es playersPerMatch tal cual.
function getScoringPositionsCount() {
    return customTournamentIsDuos ? Math.max(1, Math.floor(playersPerMatch / 2)) : playersPerMatch;
}

// Helpers for Setup
function updateScoringSummary() {
    if (!scoringSummary) return;
    scoringSummary.innerHTML = `
        <div style="display: flex; gap: 0.75rem; flex-wrap: wrap; margin-top: 0.5rem;">
            <div style="background: rgba(139, 92, 246, 0.1); padding: 0.4rem 0.8rem; border-radius: 8px; border: 1px solid rgba(139, 92, 246, 0.2); display: flex; align-items: center; gap: 0.5rem;">
                <i class="fas fa-crosshairs" style="color: #a78bfa; font-size: 0.7rem;"></i>
                <span style="font-size: 0.85rem; font-weight: 700; color: var(--text-primary);">${scoringSystem.kill} pts/kill</span>
            </div>
            <div style="background: rgba(251, 191, 36, 0.1); padding: 0.4rem 0.8rem; border-radius: 8px; border: 1px solid rgba(251, 191, 36, 0.2); display: flex; align-items: center; gap: 0.5rem;">
                <i class="fas fa-trophy" style="color: #fbbf24; font-size: 0.7rem;"></i>
                <span style="font-size: 0.85rem; font-weight: 700; color: var(--text-primary);">#1: ${scoringSystem.placements[1] || 0} pts</span>
            </div>
            <div style="background: rgba(255, 255, 255, 0.05); padding: 0.4rem 0.8rem; border-radius: 8px; border: 1px solid rgba(255, 255, 255, 0.1); display: flex; align-items: center; gap: 0.5rem;">
                <i class="fas fa-medal" style="color: var(--text-secondary); font-size: 0.7rem;"></i>
                <span style="font-size: 0.85rem; font-weight: 700; color: var(--text-primary);">#2: ${scoringSystem.placements[2] || 0} pts</span>
            </div>
        </div>
    `;
}

function renderScoringInputs() {
    placementGrid.innerHTML = '';
    const positionsCount = getScoringPositionsCount();
    for (let i = 1; i <= positionsCount; i++) {
        const div = document.createElement('div');
        div.style.display = 'flex';
        div.style.alignItems = 'center';
        div.style.gap = '0.5rem';
        div.style.background = 'rgba(255,255,255,0.02)';
        div.style.padding = '0.3rem 0.6rem';
        div.style.borderRadius = '8px';
        div.style.border = '1px solid rgba(255,255,255,0.05)';
        div.style.transition = 'all 0.2s';
        div.style.maxWidth = '160px';
        
        const val = scoringSystem.placements[i] !== undefined ? scoringSystem.placements[i] : 0;
        
        // Colores especiales para el top 3
        let iconBg = 'rgba(255,255,255,0.05)';
        let iconColor = 'var(--text-secondary)';
        if (i === 1) { iconBg = 'rgba(251, 191, 36, 0.2)'; iconColor = '#fbbf24'; }
        else if (i === 2) { iconBg = 'rgba(203, 213, 225, 0.2)'; iconColor = '#cbd5e1'; }
        else if (i === 3) { iconBg = 'rgba(180, 83, 9, 0.2)'; iconColor = '#b45309'; }

        div.innerHTML = `
            <div style="width: 24px; height: 24px; background: ${iconBg}; border-radius: 6px; display: flex; align-items: center; justify-content: center; font-size: 0.6rem; font-weight: 800; color: ${iconColor}; border: 1px solid rgba(255,255,255,0.05); flex-shrink: 0;">#${i}</div>
            <input type="number" id="input-top-${i}" value="${val}" min="0" style="flex: 1; min-width: 30px; padding: 0.2rem; background: transparent; border: none; color: var(--text-primary); font-weight: 800; font-size: 0.85rem; outline: none; text-align: right;">
            <span style="font-size: 0.5rem; color: var(--text-secondary); font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; opacity: 0.7;">pts</span>
        `;
        
        // Hover effect
        div.onmouseover = () => {
            div.style.background = 'rgba(255,255,255,0.05)';
            div.style.borderColor = 'rgba(139, 92, 246, 0.3)';
        };
        div.onmouseout = () => {
            div.style.background = 'rgba(255,255,255,0.02)';
            div.style.borderColor = 'rgba(255,255,255,0.05)';
        };

        placementGrid.appendChild(div);
    }
}

function renderPlayerSelection(filter = "") {
    listPlayers.innerHTML = '';
    const filtered = filterAndSortPlayers(allPlayersData, { search: filter, ...playerModalFilterState });

    filtered.forEach(p => {
        const isChecked = p.selected === undefined ? true : p.selected;
        const { ovr, color } = getOvrInfo(p);

        const d = document.createElement('div');
        d.className = `jugador-card${isChecked ? ' selected' : ''}`;
        d.style.cursor = 'pointer';

        d.innerHTML = `
            <input type="checkbox" class="jugador-card-checkbox" value="${p.id}" ${isChecked ? 'checked' : ''}>
            <div class="jugador-card-tier" title="OVR" style="background: ${color}20; color: ${color}; border-color: ${color}40">${ovr}</div>
            <div class="jugador-card-name" style="padding-left: 1.6rem;">${p.nombre}</div>
            <div class="jugador-card-stats">
                <span title="Micro Game"><i class="fas fa-crosshairs"></i> ${p.microGame||0}</span>
                <span title="Macro Game"><i class="fas fa-brain"></i> ${p.macroGame||0}</span>
                <span title="Game Sense"><i class="fas fa-eye"></i> ${p.gameSens||0}</span>
            </div>
            <div class="jugador-card-spot"><i class="fas fa-map-pin"></i> ${p.spot || 'Sin spot'}</div>
            <div class="jugador-card-actions">
                <button class="jugador-btn-edit" data-id="${p.id}" title="Editar"><i class="fas fa-pen"></i></button>
                <button class="jugador-btn-delete" data-id="${p.id}" title="Eliminar"><i class="fas fa-trash"></i></button>
            </div>
        `;

        const cb = d.querySelector('input[type=checkbox]');

        cb.addEventListener('change', (e) => {
            p.selected = e.target.checked;
            d.classList.toggle('selected', e.target.checked);
            updateSelectedCount();
        });

        d.addEventListener('click', (e) => {
            if (e.target.tagName === 'BUTTON' || e.target.closest('button')) return;
            if (e.target === cb) return;
            cb.checked = !cb.checked;
            p.selected = cb.checked;
            d.classList.toggle('selected', cb.checked);
            updateSelectedCount();
        });

        d.querySelector('.jugador-btn-edit').addEventListener('click', (e) => {
            e.stopPropagation();
            startEditPlayer(p.id);
        });

        d.querySelector('.jugador-btn-delete').addEventListener('click', (e) => {
            e.stopPropagation();
            deletePlayer(p.id);
        });

        listPlayers.appendChild(d);
    });
}

function updateSelectedCount() {
    // Collect all selected IDs from allPlayersData (which now tracks it)
    const selected = allPlayersData.filter(p => p.selected !== false);
    const count = selected.length;

    if (selectedCountBig) selectedCountBig.textContent = count;
    if (modalSelectedCount) modalSelectedCount.textContent = count;
}

function setCustomTournamentMode(isDuos) {
    customTournamentIsDuos = isDuos;

    const setupModeSolo = document.getElementById('setup-mode-solo');
    const setupModeDuos = document.getElementById('setup-mode-duos');
    if (setupModeSolo) setupModeSolo.classList.toggle('active', !isDuos);
    if (setupModeDuos) setupModeDuos.classList.toggle('active', isDuos);

    if (btnOpenPlayers) btnOpenPlayers.style.display = isDuos ? 'none' : '';
    const btnOpenDuosSetup = document.getElementById('btn-open-duos-setup');
    if (btnOpenDuosSetup) btnOpenDuosSetup.style.display = isDuos ? '' : 'none';

    const labelPlayersSelected = document.getElementById('label-players-selected');
    if (labelPlayersSelected) labelPlayersSelected.textContent = isDuos ? 'Dúos' : 'Jugadores';
    const labelPlayersReady = document.getElementById('label-players-ready');
    if (labelPlayersReady) labelPlayersReady.textContent = isDuos ? 'Dúos Listos' : 'Jugadores Listos';
    const labelPlayersPerMatch = document.getElementById('label-players-per-match');
    if (labelPlayersPerMatch) labelPlayersPerMatch.textContent = isDuos ? 'Jugadores por Partida (Dúos)' : 'Jugadores por Partida';

    // Cambiar de Solo a Duos (o viceversa) cambia lo que significa "Top N" en el Corte —
    // lo reajustamos al nuevo tamaño de lobby (equipos vs jugadores) para que la barra de
    // Corte no apunte a una posición que ya no existe.
    const teamsPerMatch = Math.max(1, Math.floor(playersPerMatch / 2));
    cutoffConfig.top = isDuos ? teamsPerMatch : playersPerMatch;
    updateCutoffSummaryTexts();

    updateCustomModeCount();
    updateTeamsPerMatchHint();
    renderScoringInputs();
    updateScoringSummary();
    updateSetupSummary();
}

function updateTeamsPerMatchHint() {
    const hint = document.getElementById('val-teams-per-match-hint');
    if (!hint) return;
    if (customTournamentIsDuos) {
        const teamsPerMatch = Math.max(1, Math.floor(playersPerMatch / 2));
        hint.textContent = `= ${teamsPerMatch} equipos por partida`;
        hint.style.display = '';
    } else {
        hint.style.display = 'none';
    }
}

function updateCustomModeCount() {
    if (customTournamentIsDuos) {
        if (selectedCountBig) selectedCountBig.textContent = customSelectedDuoIds.size;
    } else {
        updateSelectedCount();
    }
}

function renderCustomDuoSelection() {
    const grid = document.getElementById('custom-duo-grid');
    if (!grid) return;
    grid.innerHTML = '';

    const allDuos = duosDb.getDuos();
    const roster = jugadoresDb.getJugadores();
    const findPlayer = (id) => roster.find(p => p.id === id);

    const totalCountEl = document.getElementById('custom-duo-total-count');
    const selCountEl = document.getElementById('custom-duo-selected-count');
    if (totalCountEl) totalCountEl.textContent = allDuos.length;
    if (selCountEl) selCountEl.textContent = customSelectedDuoIds.size;

    allDuos.forEach(duo => {
        const p1 = findPlayer(duo.player1Id);
        const p2 = findPlayer(duo.player2Id);
        if (!p1 || !p2) return;

        const isSelected = customSelectedDuoIds.has(duo.id);
        const frame = document.createElement('div');
        frame.className = `duo-frame duo-frame-selectable${isSelected ? ' selected' : ''}`;
        frame.style.cursor = 'pointer';

        const renderMini = (p) => {
            const { ovr, color } = getOvrInfo(p);
            return `
                <div class="jugador-card duo-frame-player">
                    <div class="jugador-card-tier" title="OVR" style="background: ${color}20; color: ${color}; border-color: ${color}40">${ovr}</div>
                    <div class="jugador-card-name" style="padding-left: 1.6rem;">${p.nombre}</div>
                    <div class="jugador-card-stats">
                        <span title="Micro Game"><i class="fas fa-crosshairs"></i> ${p.microGame||0}</span>
                        <span title="Macro Game"><i class="fas fa-brain"></i> ${p.macroGame||0}</span>
                        <span title="Game Sense"><i class="fas fa-eye"></i> ${p.gameSens||0}</span>
                    </div>
                </div>
            `;
        };

        frame.innerHTML = `
            <div class="duo-frame-players">
                ${renderMini(p1)}
                ${renderMini(p2)}
            </div>
            <div class="duo-frame-footer">
                <div class="duo-card-spot"><i class="fas fa-map-pin"></i> ${spotsText(duo.spot, duo.spot2) || 'Sin spot'}</div>
            </div>
        `;

        frame.addEventListener('click', () => {
            if (customSelectedDuoIds.has(duo.id)) {
                customSelectedDuoIds.delete(duo.id);
            } else {
                customSelectedDuoIds.add(duo.id);
            }
            renderCustomDuoSelection();
            updateCustomModeCount();
        });

        grid.appendChild(frame);
    });
}

function copyPlayersToBulkFormat() {
    // Collect all players (not just selected, or maybe just selected?)
    // User said "all players in the format of bulk create"
    // Usually, you'd want all of them to back them up or transfer them.
    const text = allPlayersData.map(p => {
        return exportLine(p); // formato largo: Nombre, 12 sub-stats, Spot
    }).join('\n');

    navigator.clipboard.writeText(text).then(() => {
        showPlayerAlert("Formato copiado al portapapeles. Puedes pegarlo en la pestaña 'Crear Jugadores -> Agregar en Masa'.", "success", "Copiado");
    }).catch(err => {
        console.error('Error copying text: ', err);
        showPlayerAlert("No se pudo copiar el texto automáticamente.", "error", "Error");
    });
}

function updatePlayerModalSummary() {
    if (modalTotalCount) modalTotalCount.textContent = allPlayersData.length;
    updateSelectedCount();
}

function setPlayerModalTab(tab = 'select') {
    if (!tabSelectPlayers || !tabCreatePlayers || !tabContentSelect || !tabContentCreate) return;
    const isSelect = tab === 'select';
    tabSelectPlayers.style.background = isSelect ? 'var(--accent-color)' : 'transparent';
    tabSelectPlayers.style.color = isSelect ? 'white' : 'var(--text-secondary)';
    tabCreatePlayers.style.background = isSelect ? 'transparent' : 'var(--accent-color)';
    tabCreatePlayers.style.color = isSelect ? 'var(--text-secondary)' : 'white';
    tabContentSelect.style.display = isSelect ? 'flex' : 'none';
    tabContentCreate.style.display = isSelect ? 'none' : 'flex';
}

function setPlayerCreateSubtab(tab = 'individual') {
    if (!subtabIndividual || !subtabBulk || !subcontentIndividual || !subcontentBulk) return;
    const isIndividual = tab === 'individual';
    subtabIndividual.style.background = isIndividual ? 'var(--accent-color)' : 'transparent';
    subtabIndividual.style.color = isIndividual ? 'white' : 'var(--text-secondary)';
    subtabBulk.style.background = isIndividual ? 'transparent' : 'var(--accent-color)';
    subtabBulk.style.color = isIndividual ? 'var(--text-secondary)' : 'white';
    subcontentIndividual.style.display = isIndividual ? 'flex' : 'none';
    subcontentBulk.style.display = isIndividual ? 'none' : 'flex';
}

function getNextPlayerId() {
    return Math.max(0, ...allPlayersData.map(p => p.id || 0)) + 1;
}

function normalizeSpotName(value) {
    const normalized = value.trim().toLowerCase();
    return Object.keys(CITY_AREAS).find(spot => spot.toLowerCase() === normalized) || null;
}

function populateSpotOptions() {
    if (!createPlayerSpotSelect) return;
    createPlayerSpotSelect.innerHTML = '';
    Object.keys(CITY_AREAS).sort().forEach(spot => {
        const option = document.createElement('option');
        option.value = spot;
        option.textContent = spot;
        createPlayerSpotSelect.appendChild(option);
    });
}

function clearIndividualCreateForm() {
    if (!createPlayerNameInput) return;
    createPlayerNameInput.value = '';
    if (createPlayerStats) createPlayerStats.set(null);
    if (createPlayerSpotSelect && createPlayerSpotSelect.options.length > 0) createPlayerSpotSelect.selectedIndex = 0;
}

function showPlayerAlert(message, type = 'info', title = 'Aviso') {
    if (!playerAlertModal || !playerAlertTitle || !playerAlertMessage) return;

    const card = playerAlertModal.querySelector('.alert-modal-card');
    if (card) {
        card.classList.remove('error', 'success');
        if (type === 'error') card.classList.add('error');
        if (type === 'success') card.classList.add('success');
    }

    playerAlertTitle.textContent = title;
    playerAlertMessage.textContent = message;

    // Ocultar botón de aceptar en alertas de éxito
    if (playerAlertBtn) {
        playerAlertBtn.parentElement.style.display = (type === 'success') ? 'none' : 'flex';
    }

    playerAlertModal.style.display = 'flex';
    // Pequeño delay para que la transición de opacidad funcione
    setTimeout(() => {
        playerAlertModal.classList.remove('hiding');
        playerAlertModal.classList.add('active');
    }, 10);

    // Auto-ocultar alertas de éxito después de 0.8 segundos
    if (type === 'success') {
        setTimeout(() => {
            if (playerAlertModal.classList.contains('active') && card && card.classList.contains('success')) {
                hidePlayerAlert();
            }
        }, 800);
    }
}

function hidePlayerAlert() {
    if (!playerAlertModal) return;

    playerAlertModal.classList.add('hiding');
    playerAlertModal.classList.remove('active');

    // Esperar a que termine la animación de CSS antes de poner display: none
    setTimeout(() => {
        if (playerAlertModal.classList.contains('hiding')) {
            playerAlertModal.style.display = 'none';
            playerAlertModal.classList.remove('hiding');
        }
    }, 300);
}

function showCreatePlayerMessage(message, isError = false) {
    showPlayerAlert(message, isError ? 'error' : 'success', isError ? 'Error de validación' : 'Verificación');
}

function hideCreatePlayerMessage() {
    hidePlayerAlert();
}

function startEditPlayer(playerId) {
    const player = allPlayersData.find(p => p.id === playerId);
    if (!player || !createPlayerNameInput) return;
    editingPlayerId = playerId;
    setPlayerModalTab('create');
    setPlayerCreateSubtab('individual');
    createPlayerNameInput.value = player.nombre;
    normalizePlayerStats(player);
    if (createPlayerStats) createPlayerStats.set(player.stats);
    if (createPlayerSpotSelect) createPlayerSpotSelect.value = player.spot;
    if (btnAddIndividualPlayer) btnAddIndividualPlayer.textContent = 'Actualizar Jugador';
    if (btnCancelEdit) btnCancelEdit.style.display = 'block';
    showCreatePlayerMessage(`Editando ${player.nombre}. Haz cambios y pulsa actualizar.`, false);
}

function cancelEditPlayer() {
    editingPlayerId = null;
    if (btnAddIndividualPlayer) btnAddIndividualPlayer.textContent = '➕ Agregar Jugador';
    if (btnCancelEdit) btnCancelEdit.style.display = 'none';
    clearIndividualCreateForm();
    hideCreatePlayerMessage();
}

function deletePlayer(playerId) {
    const index = allPlayersData.findIndex(p => p.id === playerId);
    if (index === -1) return;
    allPlayersData.splice(index, 1);
    if (editingPlayerId === playerId) cancelEditPlayer();
    renderPlayerSelection(playerSearchInput.value);
    updatePlayerModalSummary();
    updateHeaderSetupStats();
}

function addIndividualPlayer() {
    if (!createPlayerNameInput || !createPlayerStats || !createPlayerSpotSelect) return;

    const nombre = createPlayerNameInput.value.trim();
    const stats = createPlayerStats.get();
    const tmp = { stats: { ...stats } };
    normalizePlayerStats(tmp);
    const { microGame, macroGame, gameSens } = tmp;
    const spotRaw = createPlayerSpotSelect.value;
    const spot = normalizeSpotName(spotRaw);
    const errors = [];

    if (!nombre) errors.push('El nombre no puede estar vacío.');
    if (Number.isNaN(microGame) || microGame < 0 || microGame > 100) errors.push('Micro Game debe ser un número entre 0 y 100.');
    if (Number.isNaN(macroGame) || macroGame < 0 || macroGame > 100) errors.push('Macro Game debe ser un número entre 0 y 100.');
    if (Number.isNaN(gameSens) || gameSens < 0 || gameSens > 100) errors.push('Game Sens debe ser un número entre 0 y 100.');
    if (!spot) errors.push('Spot no válido. Selecciona un spot de la lista.');

    if (errors.length) {
        showCreatePlayerMessage(errors.join(' '), true);
        return;
    }

    if (editingPlayerId !== null) {
        const player = allPlayersData.find(p => p.id === editingPlayerId);
        if (player) {
            player.nombre = nombre;
            player.stats = { ...stats };
            normalizePlayerStats(player);
            player.spot = spot;
            player.selected = true;
        }
        showCreatePlayerMessage(`Jugador "${nombre}" actualizado correctamente.`, false);
        editingPlayerId = null;
        if (btnAddIndividualPlayer) btnAddIndividualPlayer.textContent = '➕ Agregar Jugador';
        if (btnCancelEdit) btnCancelEdit.style.display = 'none';
    } else {
        const player = {
            id: getNextPlayerId(),
            nombre,
            microGame,
            macroGame,
            gameSens,
            stats: { ...stats },
            spot,
            selected: true
        };
        normalizePlayerStats(player);
        allPlayersData.push(player);
        showCreatePlayerMessage(`Jugador "${nombre}" agregado correctamente.`, false);
    }

    updatePlayerModalSummary();
    renderPlayerSelection(playerSearchInput.value);
    clearIndividualCreateForm();
    updateHeaderSetupStats();
}

function clearBulkErrors() {
    if (!bulkErrorsContainer) return;
    bulkErrorsContainer.style.display = 'none';
    bulkErrorsContainer.innerHTML = '';
}

function showBulkErrors(errors) {
    if (!bulkErrorsContainer) return;
    if (!errors.length) {
        clearBulkErrors();
        return;
    }
    bulkErrorsContainer.style.display = 'block';
    bulkErrorsContainer.innerHTML = errors.map(e => `<div>${e}</div>`).join('');
}

function parseBulkPlayers(text) {
    const added = [];
    const invalidLines = [];
    const errors = [];
    text.split(/\r?\n/).forEach((rawLine, index) => {
        const line = rawLine.trim();
        if (!line) return;
        const parts = line.split(',').map(p => p.trim());
        if (parts.length !== 5 && parts.length !== 14) {
            invalidLines.push(line);
            errors.push(`Línea ${index + 1}: formato inválido, se esperan 5 valores (Nombre, Micro, Macro, GameSens, Spot) o 14 (Nombre, 12 sub-stats, Spot).`);
            return;
        }
        const nombre = parts[0];
        const spotText = parts[parts.length - 1];
        const parsed = parseStatsFromParts(parts);
        const spot = normalizeSpotName(spotText);
        const lineErrors = [];
        if (!nombre) lineErrors.push('nombre vacío');
        if (parsed.error) lineErrors.push(parsed.error);
        if (!spot) lineErrors.push(`spot inválido (${spotText})`);

        if (lineErrors.length) {
            invalidLines.push(line);
            errors.push(`Línea ${index + 1}: ${lineErrors.join(', ')}.`);
            return;
        }

        const player = {
            id: getNextPlayerId(),
            nombre,
            ...parsed,
            spot,
            selected: true
        };
        normalizePlayerStats(player);
        added.push(player);
        allPlayersData.push(player);
    });
    return { added, invalidLines, errors };
}

function addBulkPlayers() {
    if (!bulkPlayersTextarea) return;
    const rawText = bulkPlayersTextarea.value;
    const { added, invalidLines, errors } = parseBulkPlayers(rawText);
    if (added.length) {
        renderPlayerSelection(playerSearchInput.value);
        updatePlayerModalSummary();
        updateHeaderSetupStats();
    }
    if (invalidLines.length) {
        bulkPlayersTextarea.value = invalidLines.join('\n');
    } else {
        bulkPlayersTextarea.value = '';
    }
    if (added.length && !invalidLines.length) {
        showCreatePlayerMessage(`${added.length} jugador(es) agregados correctamente.`, false);
    } else if (added.length) {
        showCreatePlayerMessage(`${added.length} jugador(es) agregados. Corrige las líneas restantes.`, false);
    } else if (errors.length) {
        showPlayerAlert(errors.join(' '), 'error', 'Error de validación');
    }
}

function clearBulkInput() {
    if (!bulkPlayersTextarea) return;
    bulkPlayersTextarea.value = '';
    clearBulkErrors();
}

function setAllPlayersSelection(val) {
    allPlayersData.forEach(p => p.selected = val);
    renderPlayerSelection(playerSearchInput.value);
    updateSelectedCount();
}

function setRandomPlayersSelection(n) {
    allPlayersData.forEach(p => p.selected = false);
    const shuffled = [...allPlayersData].sort(() => 0.5 - Math.random());
    shuffled.slice(0, n).forEach(p => {
        const original = allPlayersData.find(x => x.id === p.id);
        if (original) original.selected = true;
    });
    renderPlayerSelection(playerSearchInput.value);
    updateSelectedCount();
}

// =============================================
// SPOT MAP MODAL
// =============================================

window.openSpotMapModal = function openSpotMapModal() {
    if (!sim || !spotMapModal || !spotMapCanvas) return;
    spotMapModal.style.display = 'flex';
    // Wait one frame so the canvas has layout
    requestAnimationFrame(() => renderSpotMap());
};

// En dúos, un dúo por spot (o por sus dos spots); en solos, cada jugador. El dibujo, en spotMap.js
function duoLabel(t) { return `${t.player1.nombre} x ${t.player2.nombre}`; }
function duoUnits(except = null) {
    return sim.teams.filter(t => t !== except).map(t => ({ label: duoLabel(t), spot: t.spot, spot2: isClosedDuos(sim) ? t.spot2 : null, me: t === sim.humanTeam }));
}
function renderSpotMap() {
    if (!spotMapCanvas || !sim) return;
    const units = sim.isDuos && sim.teams?.length ? duoUnits() : sim.allPlayers.map(p => ({ label: p.nombre, spot: p.spot, me: p === sim.human }));
    mapReady.then(() => drawSpotMap(spotMapCanvas, units));
}
window.openDuoSpotPick = (team) => pickSpots({
    title: `Spots de ${duoLabel(team)}`, spot: team.spot, spot2: team.spot2, units: duoUnits(team), allow2: isClosedDuos(sim),
    note: isClosedDuos(sim) ? 'Vale desde la próxima partida.' : 'Torneo abierto: aquí solo cuenta un spot.',
});

// Ajustes en vivo, en dúos: una fila por dúo con su mapa (se aplica al guardar el mapa)
function renderLiveDuoSpots(box) {
    sim.teams.forEach(t => {
        const row = document.createElement('div');
        row.className = 'player-spot-row hover-row live-duo-row';
        row.setAttribute('data-player-name', duoLabel(t).toLowerCase());
        row.innerHTML = '<span></span><button type="button" class="spot-pick-btn"></button>';
        const btn = row.querySelector('button'), paint = () => { btn.textContent = '📍 ' + (spotsText(t.spot, t.spot2) || 'Sin spot'); };
        row.querySelector('span').textContent = duoLabel(t);
        paint();
        btn.addEventListener('click', async () => {
            const s = sim, p = await window.openDuoSpotPick(t);
            if (p && sim === s) { applyPick(s, null, p, t); paint(); }
        });
        box.appendChild(row);
    });
}

init();
updateHeaderSetupStats();
