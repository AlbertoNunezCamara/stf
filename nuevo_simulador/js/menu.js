import { withFlag, flagBg, countryOptions, myCountry, setMyCountry } from './flags.js';
import { jugadoresDb, duosDb, exportRosterData, parseRosterFile, importRosterData } from './localdb.js';
import { ovrOf, createStatsEditor, parseStatsFromParts, normalizePlayerStats, generateSubStats } from './Stats.js';
import { HUMAN_ID } from './play/Human.js';
import { SPOT_COORDS } from './constants_utils.js';
import { PRESET_LIST, PRESET_LIST_DUOS, getPresetConfig } from './tournament-presets.js';
import { SOLO_LOBBIES, DUO_LOBBIES, DEFAULT_DUO_LOBBY } from './careerFormat.js';
import { askCircuit } from './circuitUI.js';
import { startNewCareer, hasSavedCareer, getSavedCareerInfo, continueSavedCareer, exportCareerToFile, parseCareerFile, importCareerData, describeCareerData, FIRST_SEASON } from './career.js';
import { joinData } from './play/tournament.js';
import { peekTournament } from './storage.js';
import { spotsText } from './spotPairs.js';
import { pickSpots, wirePickButton } from './spotMap.js';

// "Participar yo" (modo Jugar): en torneos sueltos de Solo el humano cuenta como uno más del lobby
// (launchTournament lo añade a la lista); en Carrera no participa.
const humanCount = () => (!_careerMode && joinData()) ? 1 : 0;

// --- OVR (media de Micro/Macro/Sens) ---
const OVR_TIER_COLORS = { S: '#fbbf24', A: '#a78bfa', B: '#60a5fa', C: '#34d399', D: '#94a3b8' };
function getOvrInfo(j) {
    // OVR = 35% Micro + 35% Macro + 30% GameSense (ver Stats.js)
    const ovr = j.stats ? ovrOf(j.stats) : Math.round(j.microGame * 0.35 + j.macroGame * 0.35 + j.gameSens * 0.30);
    const tier = ovr >= 80 ? 'S' : ovr >= 60 ? 'A' : ovr >= 40 ? 'B' : ovr >= 20 ? 'C' : 'D';
    return { ovr, color: OVR_TIER_COLORS[tier] };
}

// Filtra (nombre, spot, rango de OVR) y ordena (OVR/Nombre/cada media, asc o desc) una
// lista de jugadores. Compartido por el roster y las 2 rejillas de selección de jugadores.
function filterAndSortJugadores(list, { search = '', spot = '', ovrMin = null, ovrMax = null, sortKey = 'ovr', sortDir = 'desc' } = {}) {
    let out = list;
    if (search) out = out.filter(j => j.nombre.toLowerCase().includes(search));
    if (spot) out = out.filter(j => j.spot === spot);
    if (ovrMin !== null && !isNaN(ovrMin)) out = out.filter(j => getOvrInfo(j).ovr >= ovrMin);
    if (ovrMax !== null && !isNaN(ovrMax)) out = out.filter(j => getOvrInfo(j).ovr <= ovrMax);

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

// Rellena un <select> de spots con las opciones de SPOT_COORDS (una vez).
function populateSpotFilterSelect(selectEl) {
    if (!selectEl || selectEl.dataset.populated) return;
    Object.keys(SPOT_COORDS).sort().forEach(spot => {
        const opt = document.createElement('option');
        opt.value = spot;
        opt.textContent = spot;
        selectEl.appendChild(opt);
    });
    selectEl.dataset.populated = '1';
}

// Conecta una fila de filtros (.player-filter-row) a un objeto de estado mutable + callback
// de re-render. Reutilizado por el roster y las 2 rejillas de selección de jugadores.
function wirePlayerFilterRow({ spotSelectId, ovrMinId, ovrMaxId, sortKeyId, sortDirId, state, onChange }) {
    const spotSelect = document.getElementById(spotSelectId);
    const ovrMinInput = document.getElementById(ovrMinId);
    const ovrMaxInput = document.getElementById(ovrMaxId);
    const sortKeySelect = document.getElementById(sortKeyId);
    const sortDirBtn = document.getElementById(sortDirId);

    populateSpotFilterSelect(spotSelect);
    if (sortKeySelect) sortKeySelect.value = state.sortKey;
    updateSortDirIcon(sortDirBtn, state.sortDir);

    if (spotSelect) spotSelect.addEventListener('change', () => { state.spot = spotSelect.value; onChange(); });
    if (ovrMinInput) ovrMinInput.addEventListener('input', () => {
        state.ovrMin = ovrMinInput.value === '' ? null : parseFloat(ovrMinInput.value);
        onChange();
    });
    if (ovrMaxInput) ovrMaxInput.addEventListener('input', () => {
        state.ovrMax = ovrMaxInput.value === '' ? null : parseFloat(ovrMaxInput.value);
        onChange();
    });
    if (sortKeySelect) sortKeySelect.addEventListener('change', () => { state.sortKey = sortKeySelect.value; onChange(); });
    if (sortDirBtn) sortDirBtn.addEventListener('click', () => {
        state.sortDir = state.sortDir === 'asc' ? 'desc' : 'asc';
        updateSortDirIcon(sortDirBtn, state.sortDir);
        onChange();
    });
}

function updateSortDirIcon(btn, dir) {
    if (!btn) return;
    btn.innerHTML = dir === 'asc' ? '<i class="fas fa-arrow-up-wide-short"></i>' : '<i class="fas fa-arrow-down-wide-short"></i>';
    btn.title = dir === 'asc' ? 'Ascendente (cambiar a descendente)' : 'Descendente (cambiar a ascendente)';
}

let currentSection = null;
let menuJugadores = [];
let editingMenuPlayerId = null;
let jugadoresLoaded = false;
let selectedPreset = null;
let presetSelectedPlayers = new Set();
let _careerMode = false;
// Nuevo Torneo Duos: reutiliza el selector de formato (preset-select-modal); tras elegir
// formato, en vez de la rejilla de jugadores sueltos se abre la de dúos guardados.
let duosTournamentMode = false;
let duoTournamentSelected = new Set();

// Estado de filtro/orden del roster
let menuFilterState = { spot: '', ovrMin: null, ovrMax: null, sortKey: 'ovr', sortDir: 'desc' };
// Estado de filtro/orden de la rejilla de selección (Nuevo Torneo / Nueva Carrera)
let presetFilterState = { spot: '', ovrMin: null, ovrMax: null, sortKey: 'ovr', sortDir: 'desc' };

// --- MODO DUOS (roster de parejas) ---
let duosModeActive = false;
let duosList = [];
// Mientras se está formando/editando un dúo: { editingId: number|null, selectedIds: number[] }
let duoPicking = null;
// Selección de jugadores confirmada, esperando que se elija el spot en el mapa

export function initMenu(onStartTournamentSetup) {
    wireJoinBlock();
    const menuUI = document.getElementById('menu-ui');
    const setupUI = document.getElementById('setup-ui');
    const menuItems = document.querySelectorAll('.menu-nav-item:not(.menu-nav-link)');
    const menuPanels = document.querySelectorAll('.menu-panel');
    const btnBack = document.getElementById('btn-menu-back');

    menuItems.forEach(item => {
        item.addEventListener('click', () => {
            const section = item.dataset.section;
            if (currentSection === section) return;

            menuItems.forEach(i => i.classList.remove('active'));
            item.classList.add('active');

            menuPanels.forEach(p => {
                p.classList.remove('active');
                if (p.id === `menu-panel-${section}`) {
                    p.classList.add('active');
                }
            });

            currentSection = section;

            if (section === 'jugadores' && !jugadoresLoaded) {
                loadJugadores();
            }
            if (section === 'torneo' || section === 'carrera') {
                refreshContinueCards();
            }
        });
    });

    // Torneo sub-options
    document.getElementById('menu-btn-personalizar').addEventListener('click', () => {
        menuUI.style.display = 'none';
        setupUI.style.display = 'flex';
        document.querySelector('.main-header').style.display = '';
        document.getElementById('header-status-text').textContent = 'CONFIGURATION';
    });

    document.getElementById('menu-btn-cargar-torneo').addEventListener('click', () => {
        if (typeof window.hasSavedTournament === 'function' && window.hasSavedTournament()) {
            window.restoreTournamentFromStorage();
        } else {
            alert('No hay ningún torneo en curso guardado. Empieza uno nuevo para poder continuarlo más tarde.');
        }
    });

    const btnCargarCarrera = document.getElementById('menu-btn-cargar-carrera');
    if (btnCargarCarrera) {
        btnCargarCarrera.addEventListener('click', () => {
            if (hasSavedCareer()) {
                continueSavedCareer();
            } else {
                alert('No hay ninguna carrera en curso guardada. Empieza una nueva para poder continuarla más tarde.');
            }
        });
    }

    setupCareerImportExport();
    refreshContinueCards();

    // Nuevo Torneo flow
    document.getElementById('menu-btn-nuevo-torneo').addEventListener('click', () => {
        duosTournamentMode = false;
        openPresetSelector();
    });
    document.getElementById('preset-mode-solo').addEventListener('click', () => {
        if (!duosTournamentMode) return;
        duosTournamentMode = false;
        updatePresetModeButtons();
        renderPresetGrid();
    });
    document.getElementById('preset-mode-duos').addEventListener('click', () => {
        if (duosTournamentMode) return;
        duosTournamentMode = true;
        updatePresetModeButtons();
        renderPresetGrid();
    });
    document.getElementById('preset-select-close').addEventListener('click', () => {
        document.getElementById('preset-select-modal').classList.remove('active');
    });
    document.getElementById('preset-players-close').addEventListener('click', () => {
        document.getElementById('preset-players-modal').classList.remove('active');
    });
    document.getElementById('preset-select-all').addEventListener('click', () => {
        presetSelectedPlayers.clear();
        menuJugadores.forEach(j => presetSelectedPlayers.add(j.id));
        renderPresetPlayersGrid();
    });
    // Los N mejores por OVR (N = jugadores por partida; en dúos, equipos por partida)
    document.getElementById('preset-select-best').addEventListener('click', () => {
        const n = selectedPreset?.playersPerMatch || 16;
        presetSelectedPlayers.clear();
        [...menuJugadores].sort((a, b) => getOvrInfo(b).ovr - getOvrInfo(a).ovr).slice(0, n).forEach(j => presetSelectedPlayers.add(j.id));
        renderPresetPlayersGrid();
    });
    document.getElementById('preset-deselect-all').addEventListener('click', () => {
        presetSelectedPlayers.clear();
        renderPresetPlayersGrid();
    });
    document.getElementById('preset-player-search').addEventListener('input', renderPresetPlayersGrid);
    document.getElementById('preset-players-confirm').addEventListener('click', confirmPresetTournament);

    // Nuevo Torneo Duos: selección de dúos guardados
    const duoTournModal = document.getElementById('duo-tournament-select-modal');
    if (duoTournModal) {
        document.getElementById('duo-tournament-close').addEventListener('click', () => {
            duoTournModal.classList.remove('active');
        });
        document.getElementById('duo-tournament-select-all').addEventListener('click', () => {
            duosDb.getDuos().forEach(d => duoTournamentSelected.add(d.id));
            renderDuoTournamentGrid();
        });
        document.getElementById('duo-tournament-select-best').addEventListener('click', () => {
            const n = Math.max(1, Math.floor((selectedPreset?.playersPerMatch || 16) / 2));
            duoTournamentSelected.clear();
            bestDuos(duosDb.getDuos(), jugadoresDb.getJugadores(), getOvrInfo, n).forEach(d => duoTournamentSelected.add(d.id));
            renderDuoTournamentGrid();
        });
        document.getElementById('duo-tournament-deselect-all').addEventListener('click', () => {
            duoTournamentSelected.clear();
            renderDuoTournamentGrid();
        });
        document.getElementById('duo-tournament-confirm').addEventListener('click', confirmDuoTournament);
    }

    // Filtro/orden de la rejilla de selección (Nuevo Torneo / Nueva Carrera)
    wirePlayerFilterRow({
        spotSelectId: 'preset-filter-spot',
        ovrMinId: 'preset-filter-ovr-min',
        ovrMaxId: 'preset-filter-ovr-max',
        sortKeyId: 'preset-sort-key',
        sortDirId: 'preset-sort-dir',
        state: presetFilterState,
        onChange: renderPresetPlayersGrid
    });

    // Nueva Carrera
    const btnNuevaCarrera = document.getElementById('menu-btn-nueva-carrera');
    if (btnNuevaCarrera) {
        btnNuevaCarrera.addEventListener('click', () => {
            if (!jugadoresLoaded) {
                loadJugadores().then(() => btnNuevaCarrera.click());
                return;
            }
            _careerMode = true;
            selectedPreset = { playersPerMatch: 16, name: 'Nueva Carrera' };
            presetSelectedPlayers.clear();
            menuJugadores.forEach(j => presetSelectedPlayers.add(j.id));
            document.getElementById('preset-players-subtitle').textContent = 'Selecciona los jugadores para la carrera';
            showCareerMeBlock(true);
            document.getElementById('preset-player-search').value = '';
            renderPresetPlayersGrid();
            document.getElementById('preset-players-modal').classList.add('active');
        });
    }

    // Back button from setup to menu
    if (btnBack) {
        btnBack.addEventListener('click', () => {
            setupUI.style.display = 'none';
            document.getElementById('game-ui').style.display = 'none';
            document.querySelector('.main-header').style.display = 'none';
            menuUI.style.display = '';
        });
    }

    // Jugadores panel buttons
    document.getElementById('menu-btn-add-jugador').addEventListener('click', openAddJugadorForm);
    document.getElementById('menu-jugador-form-cancel').addEventListener('click', closeJugadorForm);
    document.getElementById('menu-jugador-form-save').addEventListener('click', saveJugadorForm);

    // Bulk import buttons
    document.getElementById('menu-btn-bulk-jugador').addEventListener('click', openBulkForm);
    document.getElementById('menu-bulk-form-cancel').addEventListener('click', closeBulkForm);
    document.getElementById('menu-bulk-form-clear').addEventListener('click', () => {
        document.getElementById('menu-bulk-textarea').value = '';
        const errDiv = document.getElementById('menu-bulk-errors');
        errDiv.style.display = 'none';
        errDiv.innerHTML = '';
    });
    document.getElementById('menu-bulk-form-save').addEventListener('click', processBulkImport);

    // Search
    document.getElementById('menu-jugador-search').addEventListener('input', renderJugadoresGrid);

    // Populate spot select
    const spotSelect = document.getElementById('menu-jugador-spot');
    Object.keys(SPOT_COORDS).forEach(s => {
        const opt = document.createElement('option');
        opt.value = s;
        opt.textContent = s;
        spotSelect.appendChild(opt);
    });

    // Filtro/orden del roster
    wirePlayerFilterRow({
        spotSelectId: 'menu-jugador-filter-spot',
        ovrMinId: 'menu-jugador-filter-ovr-min',
        ovrMaxId: 'menu-jugador-filter-ovr-max',
        sortKeyId: 'menu-jugador-sort-key',
        sortDirId: 'menu-jugador-sort-dir',
        state: menuFilterState,
        onChange: renderJugadoresGrid
    });

    // --- Modo Duos ---
    document.getElementById('menu-btn-toggle-duos').addEventListener('click', toggleDuosMode);
    document.getElementById('menu-btn-export-roster').addEventListener('click', exportRosterToFile);
    document.getElementById('menu-btn-import-roster').addEventListener('click', () => document.getElementById('menu-import-roster-file').click());
    document.getElementById('menu-import-roster-file').addEventListener('change', importRosterFromFile);
    document.getElementById('menu-duo-picking-cancel').addEventListener('click', cancelDuoPicking);
    document.getElementById('menu-duo-picking-confirm').addEventListener('click', confirmDuoPicking);
    wirePickButton(document.getElementById('play-join-duospots'));
    wirePickButton(document.getElementById('net-t-duospots'));

    // Menu theme toggle
    const btnMenuTheme = document.getElementById('btn-menu-theme');
    if (btnMenuTheme) {
        btnMenuTheme.addEventListener('click', () => {
            const current = document.body.dataset.theme;
            const next = current === 'light' ? 'dark' : 'light';
            document.body.dataset.theme = next;
            try { localStorage.setItem('stf_theme', next); } catch {}
            const menuIcon = document.getElementById('menu-theme-icon');
            const mainIcon = document.getElementById('theme-toggle-icon');
            if (menuIcon) menuIcon.className = next === 'light' ? 'fas fa-moon' : 'fas fa-sun';
            if (mainIcon) mainIcon.className = next === 'light' ? 'fas fa-moon' : 'fas fa-sun';
        });

        const saved = localStorage.getItem('stf_theme') || 'dark';
        document.body.dataset.theme = saved;
        const menuIcon = document.getElementById('menu-theme-icon');
        if (menuIcon) menuIcon.className = saved === 'light' ? 'fas fa-moon' : 'fas fa-sun';
    }

    // Auto-select Torneo on load
    document.querySelector('[data-section="torneo"]').click();
}

// --- JUGADORES MANAGEMENT ---

// --- Exportar / importar el roster (jugadores + dúos) ---
function exportRosterToFile() {
    const data = exportRosterData();
    const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `roster-STF-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function importRosterFromFile(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const parsed = parseRosterFile(await file.text());
    if (!parsed.ok) { alert(`No se pudo importar: ${parsed.error}`); return; }
    const { jugadores, duos } = parsed.data;
    if (!confirm(`Se sustituirá tu roster actual por el del archivo: ${jugadores.length} jugadores y ${duos.length} dúos.\n\nLas carreras y torneos guardados no cambian. ¿Continuar?`)) return;
    const res = importRosterData(parsed.data);
    await loadJugadores();
    if (duosModeActive) renderDuosGrid();
    alert(`Roster importado: ${res.jugadores} jugadores y ${res.duos} dúos.`);
}

async function loadJugadores() {
    menuJugadores = jugadoresDb.getJugadores();
    jugadoresLoaded = true;
    renderJugadoresGrid();
}

// Contenido interno (tier, nombre, stats, spot) de una jugador-card. Compartido por el
// roster, la rejilla de selección de dúo y las mini-tarjetas dentro del marco de cada dúo.
function jugadorCardInnerHTML(j, { showSpot = true } = {}) {
    const { ovr, color } = getOvrInfo(j);
    return `
        <div class="jugador-card-tier" title="OVR" style="background: ${color}20; color: ${color}; border-color: ${color}40">${ovr}</div>
        ${flagBg(j.nombre)}<div class="jugador-card-name">${withFlag(j.nombre)}</div>
        <div class="jugador-card-stats">
            <span title="Micro Game"><i class="fas fa-crosshairs"></i> ${j.microGame}</span>
            <span title="Macro Game"><i class="fas fa-brain"></i> ${j.macroGame}</span>
            <span title="Game Sense"><i class="fas fa-eye"></i> ${j.gameSens}</span>
        </div>
        ${showSpot ? `<div class="jugador-card-spot"><i class="fas fa-map-pin"></i> ${j.spot}</div>` : ''}`;
}

function renderJugadoresGrid() {
    const grid = document.getElementById('menu-jugadores-grid');
    const search = (document.getElementById('menu-jugador-search').value || '').toLowerCase();
    const count = document.getElementById('menu-jugadores-count');

    const filtered = filterAndSortJugadores(menuJugadores, { search, ...menuFilterState });

    count.textContent = `${filtered.length} jugadores`;

    if (filtered.length === 0) {
        grid.innerHTML = '<div class="menu-empty">No se encontraron jugadores</div>';
        return;
    }

    const isPicking = !!duoPicking;
    // Jugadores ya usados por OTROS dúos (no el que estamos editando ahora mismo)
    const takenByOtherDuo = new Set();
    if (isPicking) {
        duosDb.getDuos().forEach(d => {
            if (d.id === duoPicking.editingId) return;
            takenByOtherDuo.add(d.player1Id);
            takenByOtherDuo.add(d.player2Id);
        });
    }

    grid.innerHTML = filtered.map(j => {
        const selected = isPicking && duoPicking.selectedIds.includes(j.id);
        const taken = isPicking && !selected && takenByOtherDuo.has(j.id);
        const classes = ['jugador-card'];
        if (selected) classes.push('selected');
        if (taken) classes.push('duo-taken');

        return `
        <div class="${classes.join(' ')}" data-id="${j.id}" ${isPicking ? 'style="cursor:pointer;"' : ''}>
            ${jugadorCardInnerHTML(j)}
            ${isPicking ? '' : `
            <div class="jugador-card-actions">
                <button class="jugador-btn-edit" data-id="${j.id}" title="Editar"><i class="fas fa-pen"></i></button>
                <button class="jugador-btn-delete" data-id="${j.id}" title="Eliminar"><i class="fas fa-trash"></i></button>
            </div>`}
        </div>`;
    }).join('');

    if (isPicking) {
        grid.querySelectorAll('.jugador-card').forEach(card => {
            card.addEventListener('click', () => toggleDuoPlayerSelection(parseInt(card.dataset.id)));
        });
        return;
    }

    grid.querySelectorAll('.jugador-btn-edit').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            openEditJugadorForm(parseInt(btn.dataset.id));
        });
    });

    grid.querySelectorAll('.jugador-btn-delete').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            deleteJugador(parseInt(btn.dataset.id));
        });
    });
}

function openAddJugadorForm() {
    editingMenuPlayerId = null;
    document.getElementById('menu-jugador-form-title').textContent = 'Nuevo Jugador';
    document.getElementById('menu-jugador-name').value = '';
    menuStatsEditor().set(null);
    document.getElementById('menu-jugador-spot').value = Object.keys(SPOT_COORDS)[0];
    document.getElementById('menu-jugador-country').innerHTML = countryOptions('');
    document.getElementById('menu-jugador-form').classList.add('active');
}

function openEditJugadorForm(id) {
    const j = menuJugadores.find(p => p.id === id);
    if (!j) return;

    editingMenuPlayerId = id;
    document.getElementById('menu-jugador-form-title').textContent = 'Editar Jugador';
    document.getElementById('menu-jugador-name').value = j.nombre;
    normalizePlayerStats(j);
    menuStatsEditor().set(j.stats);
    document.getElementById('menu-jugador-spot').value = j.spot;
    document.getElementById('menu-jugador-country').innerHTML = countryOptions(j.pais || '');
    document.getElementById('menu-jugador-form').classList.add('active');
}

// Editor de las 12 sub-stats de la ficha (se crea la primera vez que se abre)
let _menuStatsEditor = null;
function menuStatsEditor() {
    if (!_menuStatsEditor) _menuStatsEditor = createStatsEditor(document.getElementById('menu-jugador-stats'));
    return _menuStatsEditor;
}

function closeJugadorForm() {
    document.getElementById('menu-jugador-form').classList.remove('active');
    editingMenuPlayerId = null;
}

function saveJugadorForm() {
    const nombre = document.getElementById('menu-jugador-name').value.trim();
    const spot = document.getElementById('menu-jugador-spot').value;

    if (!nombre) return;

    // Las medias (micro/macro/gameSens) se recalculan a partir de las 12 sub-stats
    const pais = document.getElementById('menu-jugador-country')?.value || '';
    const jugador = { nombre, stats: menuStatsEditor().get(), spot, pais };
    normalizePlayerStats(jugador);

    if (editingMenuPlayerId) {
        jugadoresDb.updateJugador(editingMenuPlayerId, jugador);
    } else {
        jugadoresDb.addJugador(jugador);
    }
    reloadJugadores();
    closeJugadorForm();
}

function deleteJugador(id) {
    const j = menuJugadores.find(p => p.id === id);
    if (!j || !confirm(`Eliminar a "${j.nombre}"?`)) return;

    jugadoresDb.deleteJugador(id);
    reloadJugadores();
}

function reloadJugadores() {
    menuJugadores = jugadoresDb.getJugadores();
    renderJugadoresGrid();
}

// --- BULK IMPORT ---

function openBulkForm() {
    document.getElementById('menu-bulk-textarea').value = '';
    const errDiv = document.getElementById('menu-bulk-errors');
    errDiv.style.display = 'none';
    errDiv.innerHTML = '';
    document.getElementById('menu-bulk-form').classList.add('active');
}

function closeBulkForm() {
    document.getElementById('menu-bulk-form').classList.remove('active');
}

async function processBulkImport() {
    const textarea = document.getElementById('menu-bulk-textarea');
    const errDiv = document.getElementById('menu-bulk-errors');
    const rawText = textarea.value.trim();

    if (!rawText) return;

    const validSpots = Object.keys(SPOT_COORDS);
    const added = [];
    const errors = [];
    const invalidLines = [];

    const lines = rawText.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;

        const parts = line.split(',').map(p => p.trim());
        if (parts.length !== 5 && parts.length !== 14) {
            errors.push(`Linea ${i + 1}: formato invalido, se esperan 5 valores (Nombre, Micro, Macro, GameSens, Spot) o 14 (Nombre, 12 sub-stats, Spot).`);
            invalidLines.push(line);
            continue;
        }

        const nombre = parts[0];
        const spotText = parts[parts.length - 1];
        const parsed = parseStatsFromParts(parts);
        const lineErrors = [];

        if (!nombre) lineErrors.push('nombre vacio');
        if (parsed.error) lineErrors.push(parsed.error);

        // Match spot case-insensitively
        const spotMatch = validSpots.find(s => s.toLowerCase() === spotText.trim().toLowerCase());
        if (!spotMatch) lineErrors.push(`spot invalido (${spotText})`);

        if (lineErrors.length) {
            errors.push(`Linea ${i + 1}: ${lineErrors.join(', ')}.`);
            invalidLines.push(line);
            continue;
        }

        const jugador = { nombre, ...parsed, spot: spotMatch };
        normalizePlayerStats(jugador);

        jugadoresDb.addJugador(jugador);
        added.push(nombre);
    }

    // Show errors if any
    if (errors.length) {
        errDiv.style.display = 'block';
        errDiv.innerHTML = errors.map(e => `<div style="margin-bottom: 0.3rem;">${e}</div>`).join('');
        textarea.value = invalidLines.join('\n');
    } else {
        errDiv.style.display = 'none';
        errDiv.innerHTML = '';
        textarea.value = '';
    }

    if (added.length) {
        await reloadJugadores();
        if (!errors.length) {
            closeBulkForm();
        }
    }
}

// --- NUEVO TORNEO (Presets) ---

// USER REQUEST: un solo "Nuevo Torneo" — primero eliges Solo o Duos (arriba del modal),
// luego se filtran los formatos disponibles para ese modo.
function openPresetSelector() {
    _careerMode = false;
    if (!jugadoresLoaded) {
        loadJugadores().then(() => openPresetSelector());
        return;
    }
    updatePresetModeButtons();
    renderPresetGrid();
    document.getElementById('preset-select-modal').classList.add('active');
}

function updatePresetModeButtons() {
    const btnSolo = document.getElementById('preset-mode-solo');
    const btnDuos = document.getElementById('preset-mode-duos');
    if (btnSolo) btnSolo.classList.toggle('active', !duosTournamentMode);
    if (btnDuos) btnDuos.classList.toggle('active', duosTournamentMode);
}

// Jugadores por partida de un torneo suelto (solos y dúos por separado). Vale cualquier número (par en dúos): los
// puntos por puesto y los cortes se calculan (tournament-presets.js: getPresetConfig)
const PRESET_LOBBIES = { solo: [8, 12, 16, 20, 24, 30], duos: [8, 12, 16, 20, 24, 30] };
const presetLobbyKey = () => duosTournamentMode ? 'stf_preset_lobby_duos' : 'stf_preset_lobby';
function readPresetLobby() {
    const list = PRESET_LOBBIES[duosTournamentMode ? 'duos' : 'solo'];
    let v = 0;
    try { v = Number(localStorage.getItem(presetLobbyKey())); } catch (e) {}
    return list.includes(v) ? v : duosTournamentMode ? DEFAULT_DUO_LOBBY : 16;
}

function renderPresetLobby() {
    const box = document.getElementById('preset-lobby');
    if (!box) return;
    const L = readPresetLobby();
    box.innerHTML = `<span>Jugadores por partida</span>${PRESET_LOBBIES[duosTournamentMode ? 'duos' : 'solo'].map(n => `<button type="button" class="preset-mode-btn${n === L ? ' active' : ''}" data-n="${n}">${n}${duosTournamentMode ? ` (${n / 2} dúos)` : ''}</button>`).join('')}`;
    box.querySelectorAll('[data-n]').forEach(b => b.addEventListener('click', () => {
        try { localStorage.setItem(presetLobbyKey(), b.dataset.n); } catch (e) {}
        renderPresetGrid();
    }));
}

function renderPresetGrid() {
    renderPresetLobby();
    const grid = document.getElementById('preset-grid');
    const lobby = readPresetLobby();
    // (copias: el preset original no se toca)
    const list = (duosTournamentMode ? PRESET_LIST_DUOS : PRESET_LIST).map(p => ({ ...p, playersPerMatch: lobby, cutoff: getPresetConfig(p.id, lobby).cutoff }));
    grid.innerHTML = list.map(p => `
        <div class="preset-card" data-preset="${p.id}">
            <div class="preset-card-icon" style="background: ${p.color}20; color: ${p.color};"><i class="${p.icon}"></i></div>
            <div class="preset-card-name">${p.name}</div>
            <div class="preset-card-desc">${p.description}</div>
            <div class="preset-card-stats">
                <span class="preset-card-stat">${p.playersPerMatch} jug/lobby</span>
                <span class="preset-card-stat">${p.elimination || p.winners ? 'Sin límite' : `${p.maxGames} partida${p.maxGames === 1 ? '' : 's'}`}</span>
                <span class="preset-card-stat">${p.bounty ? '0-10' : p.scoring.kill} pts/kill</span>
                ${p.cutoff.enabled ? `<span class="preset-card-stat" style="color: #fbbf24;">Top ${p.cutoff.top}</span>` : ''}
            </div>
        </div>
    `).join('');

    grid.querySelectorAll('.preset-card').forEach(card => {
        card.addEventListener('click', () => {
            const presetId = card.dataset.preset;
            selectedPreset = list.find(p => p.id === presetId);
            document.getElementById('preset-select-modal').classList.remove('active');
            if (duosTournamentMode) {
                openDuoTournamentSelection();
            } else {
                openPresetPlayerSelection();
            }
        });
    });
}

function openPresetPlayerSelection() {
    if (!selectedPreset) return;

    presetSelectedPlayers.clear();
    menuJugadores.forEach(j => presetSelectedPlayers.add(j.id));

    document.getElementById('preset-players-subtitle').textContent =
        `${selectedPreset.name} — Mínimo ${selectedPreset.playersPerMatch} jugadores`;
    showCareerMeBlock(false);
    mountJoinBlock(document.getElementById('preset-players-grid'));
    labelBest(selectedPreset.playersPerMatch);
    document.getElementById('preset-player-search').value = '';

    renderPresetPlayersGrid();
    document.getElementById('preset-players-modal').classList.add('active');
}

function renderPresetPlayersGrid() {
    const grid = document.getElementById('preset-players-grid');
    const search = (document.getElementById('preset-player-search').value || '').toLowerCase();
    const filtered = filterAndSortJugadores(menuJugadores, { search, ...presetFilterState });

    const countEl = document.getElementById('preset-selected-count');
    const me = humanCount();
    countEl.textContent = `${presetSelectedPlayers.size + me} / ${selectedPreset?.playersPerMatch || 16}${me ? ' (contigo)' : ''}`;

    grid.innerHTML = filtered.map(j => {
        const sel = presetSelectedPlayers.has(j.id);
        const { ovr, color } = getOvrInfo(j);
        return `
        <div class="jugador-card${sel ? ' selected' : ''}" data-id="${j.id}" style="cursor:pointer;">
            <input type="checkbox" class="jugador-card-checkbox" ${sel ? 'checked' : ''} data-id="${j.id}">
            <div class="jugador-card-tier" title="OVR" style="background: ${color}20; color: ${color}; border-color: ${color}40">${ovr}</div>
            ${flagBg(j.nombre)}<div class="jugador-card-name" style="padding-left: 1.6rem;">${withFlag(j.nombre)}</div>
            <div class="jugador-card-stats">
                <span><i class="fas fa-crosshairs"></i> ${j.microGame}</span>
                <span><i class="fas fa-brain"></i> ${j.macroGame}</span>
                <span><i class="fas fa-eye"></i> ${j.gameSens}</span>
            </div>
            <div class="jugador-card-spot"><i class="fas fa-map-pin"></i> ${j.spot}</div>
        </div>`;
    }).join('');

    grid.querySelectorAll('.jugador-card').forEach(card => {
        card.addEventListener('click', (e) => {
            if (e.target.tagName === 'INPUT') return;
            const id = parseInt(card.dataset.id);
            if (presetSelectedPlayers.has(id)) {
                presetSelectedPlayers.delete(id);
            } else {
                presetSelectedPlayers.add(id);
            }
            renderPresetPlayersGrid();
        });

        const cb = card.querySelector('input[type=checkbox]');
        if (cb) {
            cb.addEventListener('change', () => {
                const id = parseInt(cb.dataset.id);
                if (cb.checked) presetSelectedPlayers.add(id);
                else presetSelectedPlayers.delete(id);
                renderPresetPlayersGrid();
            });
        }
    });
}

// --- NUEVO TORNEO DUOS ---

function openDuoTournamentSelection() {
    if (!selectedPreset) return;

    duoTournamentSelected.clear();
    duosDb.getDuos().forEach(d => duoTournamentSelected.add(d.id)); // preseleccionados, como en Solo

    const minTeams = Math.max(1, Math.floor(selectedPreset.playersPerMatch / 2));
    document.getElementById('duo-tournament-subtitle').textContent =
        `${selectedPreset.name} — Mínimo ${minTeams} equipos`;

    renderDuoTournamentGrid();
    mountJoinBlock(document.querySelector('#duo-tournament-select-modal .menu-modal-header')?.nextElementSibling);
    labelBest(selectedPreset?.playersPerMatch);
    document.getElementById('duo-tournament-select-modal').classList.add('active');
}

function renderDuoTournamentGrid() {
    const grid = document.getElementById('duo-tournament-grid');
    const allDuos = duosDb.getDuos();
    const jugadores = jugadoresDb.getJugadores(); // fresco: el roster puede no estar cargado aún
    const minTeams = Math.max(1, Math.floor((selectedPreset?.playersPerMatch || 16) / 2));

    document.getElementById('duo-tournament-selected-count').textContent =
        `${duoTournamentSelected.size} / ${minTeams} equipos`;

    if (allDuos.length === 0) {
        grid.innerHTML = '<div class="menu-empty">No has formado ningún dúo todavía. Ve a Jugadores → Duos para crear alguno.</div>';
        return;
    }

    grid.innerHTML = allDuos.map(d => {
        const p1 = jugadores.find(j => j.id === d.player1Id);
        const p2 = jugadores.find(j => j.id === d.player2Id);
        const sel = duoTournamentSelected.has(d.id);
        return `
        <div class="duo-frame duo-frame-selectable${sel ? ' selected' : ''}" data-duo-id="${d.id}">
            <div class="duo-frame-players">
                <div class="jugador-card duo-frame-player">${p1 ? jugadorCardInnerHTML(p1, { showSpot: false }) : '<div class="jugador-card-name">???</div>'}</div>
                <div class="jugador-card duo-frame-player">${p2 ? jugadorCardInnerHTML(p2, { showSpot: false }) : '<div class="jugador-card-name">???</div>'}</div>
            </div>
            <div class="duo-frame-footer">
                <div class="duo-card-spot"><i class="fas fa-map-pin"></i> ${spotsText(d.spot, d.spot2) || 'Sin spot'}</div>
            </div>
        </div>`;
    }).join('');

    grid.querySelectorAll('.duo-frame').forEach(card => {
        card.addEventListener('click', () => {
            const id = parseInt(card.dataset.duoId);
            if (duoTournamentSelected.has(id)) duoTournamentSelected.delete(id);
            else duoTournamentSelected.add(id);
            renderDuoTournamentGrid();
        });
    });
}

function confirmDuoTournament() {
    if (!selectedPreset) return;

    const minTeams = Math.max(1, Math.floor(selectedPreset.playersPerMatch / 2));
    // (con "Participar yo" o invitado online, su dúo cuenta como uno más: main.js addHumanDuo)
    const mine = typeof window.humanDuoCount === 'function' ? window.humanDuoCount() : 0;
    if (duoTournamentSelected.size + mine < minTeams) {
        alert(`Necesitas al menos ${minTeams} equipos${mine ? ' (contando el tuyo)' : ''}.`);
        return;
    }

    const jugadores = jugadoresDb.getJugadores();
    const chosenDuos = duosDb.getDuos().filter(d => duoTournamentSelected.has(d.id));

    const duoPairs = [];
    const playerDataList = [];
    const seenPlayerIds = new Set();
    chosenDuos.forEach(d => {
        const p1 = jugadores.find(j => j.id === d.player1Id);
        const p2 = jugadores.find(j => j.id === d.player2Id);
        if (!p1 || !p2) return; // dúo con jugador borrado del roster — se ignora
        duoPairs.push({ player1Id: p1.id, player2Id: p2.id, spot: d.spot, spot2: d.spot2 || undefined });
        [p1, p2].forEach(p => {
            if (!seenPlayerIds.has(p.id)) {
                seenPlayerIds.add(p.id);
                playerDataList.push({
                    id: p.id, nombre: p.nombre,
                    microGame: p.microGame, macroGame: p.macroGame, gameSens: p.gameSens,
                    stats: p.stats ? { ...p.stats } : null,
                    spot: p.spot
                });
            }
        });
    });

    document.getElementById('duo-tournament-select-modal').classList.remove('active');

    const config = getPresetConfig(selectedPreset.id, selectedPreset.playersPerMatch);
    config.isDuos = true;
    config.duoPairs = duoPairs;

    document.getElementById('menu-ui').style.display = 'none';

    if (typeof window.launchTournament === 'function') {
        window.launchTournament(playerDataList, config);
    }
}

async function confirmPresetTournament() {
    if (!selectedPreset) return;

    const careerLobby = _careerMode ? readCareerLobby() : 16;
    const minPlayers = _careerMode ? careerLobby : selectedPreset.playersPerMatch;
    // Carrera: ¿juegas tú? (jugador nuevo o uno del roster controlado por ti)
    const me = _careerMode ? readCareerMe() : null;
    if (me === false) return; // datos incompletos (ya se ha avisado)
    if (me?.mode === 'roster') presetSelectedPlayers.add(me.rosterId);
    // humanCount(): "Participar yo" en torneos sueltos (en Carrera vale 0)
    const total = presetSelectedPlayers.size + (me?.mode === 'new' ? 1 : 0) + humanCount();
    if (total < minPlayers) {
        alert(`Necesitas al menos ${minPlayers} jugadores.`);
        return;
    }

    let playerDataList = menuJugadores
        .filter(j => presetSelectedPlayers.has(j.id))
        .map(j => ({
            id: j.id,
            nombre: j.nombre,
            microGame: j.microGame,
            macroGame: j.macroGame,
            gameSens: j.gameSens,
            stats: j.stats ? { ...j.stats } : null,
            spot: j.spot
        }));

    if (_careerMode) {
        // Circuito de la primera temporada (circuit.js); al cancelar se vuelve a la selección de jugadores
        const lobby = { solo: careerLobby, duos: readCareerLobby('duos') };
        const circuit = await askCircuit({ title: 'Circuito de la temporada 1', lobby, start: FIRST_SEASON });
        if (!circuit) return;
        document.getElementById('preset-players-modal').classList.remove('active');
        _careerMode = false;
        if (me?.mode === 'roster') {
            // Pasas a controlar a ese jugador: dentro de la carrera usa el id del humano
            playerDataList = playerDataList.map(d => d.id === me.rosterId ? { ...d, id: HUMAN_ID, rosterId: d.id, isHuman: true } : d);
        } else if (me?.mode === 'new') {
            const stats = generateSubStats(CAREER_NEW_PLAYER_BASE, CAREER_NEW_PLAYER_BASE, CAREER_NEW_PLAYER_BASE, me.nombre);
            playerDataList.push({
                id: HUMAN_ID, nombre: me.nombre, isHuman: true, spot: me.spot, stats,
                microGame: CAREER_NEW_PLAYER_BASE, macroGame: CAREER_NEW_PLAYER_BASE, gameSens: CAREER_NEW_PLAYER_BASE
            });
        }
        // Los dúos del roster son las parejas con las que empieza la carrera
        startNewCareer(playerDataList, { lobbySize: lobby.solo, lobbyDuos: lobby.duos, mode: readCareerMode(), circuit, rosterDuos: duosDb.getDuos() });
        return;
    }
    document.getElementById('preset-players-modal').classList.remove('active');

    const config = getPresetConfig(selectedPreset.id, selectedPreset.playersPerMatch);
    document.getElementById('menu-ui').style.display = 'none';

    if (typeof window.launchTournament === 'function') {
        window.launchTournament(playerDataList, config);
    }
}

// --- NUEVA CARRERA: TU JUGADOR ---
// Bloque dentro del modal de selección de jugadores (solo en "Nueva Carrera"): no jugar, crear un
// jugador nuevo o controlar uno del roster. En la carrera ese jugador lleva el id HUMAN_ID, así
// que sus eventos en directo se juegan en 3D (modo Jugar) y en simulación rápida juega como un bot.

const CAREER_NEW_PLAYER_BASE = 60; // medias iniciales de un jugador nuevo (OVR 60)
const CAREER_ME_KEY = 'stf_career_me_mode';
// Jugadores por partida de la carrera nueva, en solos y en dúos. Las opciones salen de careerFormat.js
const CAREER_LOBBY = {
    solo: { key: 'stf_career_lobby', list: SOLO_LOBBIES, def: 16, text: (n) => `${n}` },
    duos: { key: 'stf_career_lobby_duos', list: DUO_LOBBIES, def: DEFAULT_DUO_LOBBY, text: (n) => `${n} (${Math.floor(n / 2)} dúos)` },
};
const CAREER_MODE_KEY = 'stf_career_mode';
function readCareerMode() {
    let v = document.querySelector('#career-me-block input[name="career-mode"]:checked')?.value;
    if (!v) try { v = localStorage.getItem(CAREER_MODE_KEY); } catch (e) {}
    return v === 'RELOAD' ? 'RELOAD' : 'NORMAL';
}
function readCareerLobby(kind = 'solo') {
    const c = CAREER_LOBBY[kind];
    let v = Number(document.querySelector(`#career-me-block input[name="career-lobby-${kind}"]:checked`)?.value);
    if (!v) try { v = Number(localStorage.getItem(c.key)); } catch (e) {}
    return c.list.includes(v) ? v : c.def;
}
const escMenu = (str) => String(str ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// «Participar yo» del torneo: ya no está en el menú, sale en la ventana de elegir jugadores
// (como «Tu jugador» en Nueva carrera). Se mueve el mismo elemento, así sus ids siguen valiendo.
// Los n dúos con más OVR medio (los dos jugadores tienen que existir)
export function bestDuos(duos, roster, ovrOf, n) {
    const byId = new Map(roster.map(p => [p.id, p]));
    return duos.map(d => ({ d, a: byId.get(d.player1Id), b: byId.get(d.player2Id) }))
        .filter(x => x.a && x.b)
        .map(x => ({ d: x.d, o: (ovrOf(x.a).ovr + ovrOf(x.b).ovr) / 2 }))
        .sort((x, y) => y.o - x.o).slice(0, n).map(x => x.d);
}
// Pone «Mejores N» en los botones según el tamaño de partida
export function labelBest(ppm) {
    const n = Math.max(1, ppm || 16), t = Math.max(1, Math.floor(n / 2));
    [['preset-select-best', n], ['btn-best-players', n], ['duo-tournament-select-best', t], ['custom-duo-select-best', t]]
        .forEach(([id, k]) => { const b = document.getElementById(id); if (b) b.textContent = `Mejores ${k}`; });
}

window.__stfBest = { bestDuos, labelBest };   // (main.js, Personalizar torneo)

function mountJoinBlock(beforeEl) {
    const label = document.querySelector('label.play-join');
    if (!label || !beforeEl) return;
    let block = document.getElementById('join-block');
    if (!block) {
        block = document.createElement('div');
        block.id = 'join-block';
        block.className = 'career-me-block join-block';
        block.innerHTML = '<div class="career-me-title"><i class="fas fa-gamepad"></i> Tu jugador</div>';
        block.appendChild(label);
        // Compacto: una fila con casilla, nombre, spot (lista + mapa), spots del dúo y skin
        const sel = label.querySelector('#play-join-spot');
        if (sel && !label.querySelector('#play-join-solospot')) {
            const btn = document.createElement('button');
            btn.type = 'button'; btn.id = 'play-join-solospot'; btn.className = 'spot-pick-btn';
            btn.title = 'Elegir tu spot en el mapa (solos)';
            btn.innerHTML = '<i class="fas fa-map-location-dot"></i> Mapa';
            btn.addEventListener('click', async (e) => {
                e.preventDefault();
                const cur = [...sel.options].some(o => o.value === sel.value && o.textContent.startsWith('📍')) ? sel.value : null;
                let note = 'Al jugar tú puedes caer en los pueblos con nombre.';
                for (;;) {
                    const p = await pickSpots({ title: 'Tu spot (solos)', spot: cur, allow2: false, note });
                    if (!p) return;
                    if ([...sel.options].some(o => o.value === p.spot)) { sel.value = p.spot; break; }
                    note = `«${p.spot}» es un sitio pequeño: elige un pueblo con nombre.`;
                }
                sel.dispatchEvent(new Event('change'));
                return;
                sel.value = p.spot; sel.dispatchEvent(new Event('change'));
            });
            sel.after(btn);
        }
        const nm = label.querySelector('#play-join-name');
        if (nm) nm.title = 'Tu nombre';
        if (nm && !label.querySelector('#play-join-country')) {
            const cs = document.createElement('select');
            cs.id = 'play-join-country'; cs.className = 'play-join-country'; cs.title = 'Tu país (sale tu bandera)';
            cs.innerHTML = countryOptions(myCountry());
            cs.addEventListener('change', () => setMyCountry(cs.value));
            nm.after(cs);
            const chk = label.querySelector('input[type="checkbox"]');
            chk?.addEventListener('change', () => {
                if (chk.checked && !myCountry()) { alert('Elige tu país para que salga tu bandera.'); cs.focus(); }
            });
        }
    }
    beforeEl.parentNode.insertBefore(block, beforeEl);
    block.style.display = '';
}
function hideJoinBlock() { const b = document.getElementById('join-block'); if (b) b.style.display = 'none'; }
export function wireJoinBlock() {
    mountJoinBlock(document.getElementById('preset-players-grid')); hideJoinBlock();   // (fuera del menú desde el principio)
    document.getElementById('btn-open-players')?.addEventListener('click', () => {
        const t = document.getElementById('tab-content-select'); if (t) mountJoinBlock(t.firstElementChild);
    });
    document.getElementById('btn-open-duos-setup')?.addEventListener('click', () => {
        const head = document.querySelector('#custom-duo-modal .modal-content > div:first-child');
        if (head && head.nextElementSibling) mountJoinBlock(head.nextElementSibling);
    });
}

function showCareerMeBlock(show) {
    if (show) hideJoinBlock();
    const confirmBtn = document.getElementById('preset-players-confirm');
    if (confirmBtn) confirmBtn.textContent = show ? 'COMENZAR CARRERA' : 'COMENZAR TORNEO';
    let block = document.getElementById('career-me-block');
    if (!show) { if (block) block.style.display = 'none'; return; }

    if (!block) {
        block = document.createElement('div');
        block.id = 'career-me-block';
        block.className = 'career-me-block';
        const grid = document.getElementById('preset-players-grid');
        grid.parentNode.insertBefore(block, grid);
    }
    let saved = 'new';
    try { saved = localStorage.getItem(CAREER_ME_KEY) || 'new'; } catch (e) {}
    let savedName = '';
    try { savedName = localStorage.getItem('stf_play_name') || ''; } catch (e) {}
    const spots = Object.keys(SPOT_COORDS).sort((a, b) => a.localeCompare(b, 'es'));
    const roster = [...menuJugadores].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));

    const lobby0 = { solo: readCareerLobby('solo'), duos: readCareerLobby('duos') };
    const lobbyRadios = (kind) => CAREER_LOBBY[kind].list.map(n => `<label><input type="radio" name="career-lobby-${kind}" value="${n}"${n === lobby0[kind] ? ' checked' : ''}> ${CAREER_LOBBY[kind].text(n)}</label>`).join('');

    block.innerHTML = `
        <div class="career-me-title"><i class="fas fa-user"></i> Jugadores por partida en solos</div>
        <div class="career-me-modes">${lobbyRadios('solo')}</div>
        <div class="career-me-title" style="margin-top:0.4rem;"><i class="fas fa-user-friends"></i> Jugadores por partida en dúos</div>
        <div class="career-me-modes">${lobbyRadios('duos')}</div>
        <div><span class="career-me-hint">Los formatos de los torneos cambian según lo que elijas. Al continuar eliges el circuito de la temporada.</span></div>
        <div class="career-me-title" style="margin-top:0.4rem;"><i class="fas fa-parachute-box"></i> Modo de la carrera</div>
        <div class="career-me-modes">${['NORMAL', 'RELOAD'].map(m => `<label><input type="radio" name="career-mode" value="${m}"${m === readCareerMode() ? ' checked' : ''}> ${m === 'NORMAL' ? 'Normal' : 'Reload'}</label>`).join('')}</div>
        <div><span class="career-me-hint">Todos los torneos se juegan en ese modo, menos las Reload Cups (siempre Reload) y, en una carrera Reload, las Cash Cups (siempre normales).</span></div>
        <div class="career-me-title" style="margin-top:0.4rem;"><i class="fas fa-gamepad"></i> Tu jugador</div>
        <div class="career-me-modes">
            <label><input type="radio" name="career-me-mode" value="none"> Solo ver (no juego)</label>
            <label><input type="radio" name="career-me-mode" value="new"> Crear uno nuevo</label>
            <label><input type="radio" name="career-me-mode" value="roster"> Controlar uno del roster</label>
        </div>
        <div class="career-me-fields" data-for="new">
            <label>Nombre <input type="text" id="career-me-name" maxlength="18" placeholder="Tu nombre" value="${escMenu(savedName)}"></label>
            <label>País <select id="career-me-country" class="career-me-country">${countryOptions(myCountry())}</select></label>
            <label>Spot habitual <select id="career-me-spot">${spots.map(sp => `<option value="${escMenu(sp)}">${escMenu(sp)}</option>`).join('')}</select></label>
            <span class="career-me-hint">Empieza con OVR ${CAREER_NEW_PLAYER_BASE} y mejora con tus resultados.</span>
        </div>
        <div class="career-me-fields" data-for="roster">
            <label>Jugador <select id="career-me-roster">${roster.map(j => `<option value="${j.id}">${escMenu(j.nombre)} (OVR ${getOvrInfo(j).ovr})</option>`).join('')}</select></label>
            <span class="career-me-hint">Juegas con su nombre, spot y stats.</span>
        </div>
        <div class="career-me-fields" data-for="play">
            <span class="career-me-hint">Los eventos en los que participes puedes jugarlos en 3D o simularlos. Podrás cambiar tu spot (o saltar a mano) cuando quieras desde tu ficha, en la Carrera y en el torneo.</span>
        </div>`;
    // El mínimo de jugadores de la carrera es una partida de solos
    block.querySelectorAll('input[name="career-mode"]').forEach(r => r.addEventListener('change', () => { try { localStorage.setItem(CAREER_MODE_KEY, r.value); } catch (e) {} }));
    Object.keys(CAREER_LOBBY).forEach(kind => block.querySelectorAll(`input[name="career-lobby-${kind}"]`).forEach(r => r.addEventListener('change', () => {
        try { localStorage.setItem(CAREER_LOBBY[kind].key, r.value); } catch (e) {}
        if (selectedPreset) selectedPreset.playersPerMatch = readCareerLobby();
        renderPresetPlayersGrid();
    })));
    if (selectedPreset) selectedPreset.playersPerMatch = readCareerLobby();
    renderPresetPlayersGrid();

    const radios = block.querySelectorAll('input[name="career-me-mode"]');
    const sync = () => {
        const mode = block.querySelector('input[name="career-me-mode"]:checked')?.value || 'none';
        block.querySelectorAll('.career-me-fields').forEach(f => {
            const fo = f.dataset.for;
            f.style.display = (fo === mode || (fo === 'play' && mode !== 'none')) ? '' : 'none';
        });
        try { localStorage.setItem(CAREER_ME_KEY, mode); } catch (e) {}
    };
    radios.forEach(r => { r.checked = r.value === saved; r.addEventListener('change', sync); });
    if (![...radios].some(r => r.checked)) radios[1].checked = true;
    sync();
    block.style.display = '';
}

// { mode: 'none' } · { mode: 'new', nombre, spot } · { mode: 'roster', rosterId } · false si falta algo
function readCareerMe() {
    const block = document.getElementById('career-me-block');
    const mode = block?.querySelector('input[name="career-me-mode"]:checked')?.value || 'none';
    if (mode === 'new') {
        const nombre = (document.getElementById('career-me-name').value || '').trim().slice(0, 18);
        if (!nombre) { alert('Escribe un nombre para tu jugador.'); return false; }
        if (menuJugadores.some(j => j.nombre.toLowerCase() === nombre.toLowerCase())) {
            alert('Ya hay un jugador del roster con ese nombre: elige otro o contrólalo con "Controlar uno del roster".');
            return false;
        }
        const pais = document.getElementById('career-me-country')?.value || '';
        if (!pais) { alert('Elige tu país (sale tu bandera en las clasificaciones).'); return false; }
        setMyCountry(pais);
        try { localStorage.setItem('stf_play_name', nombre); } catch (e) {}
        return { mode, nombre, spot: document.getElementById('career-me-spot').value };
    }
    if (mode === 'roster') {
        const rosterId = parseInt(document.getElementById('career-me-roster').value);
        if (!menuJugadores.some(j => j.id === rosterId)) { alert('Elige el jugador que vas a controlar.'); return false; }
        return { mode, rosterId };
    }
    return { mode: 'none' };
}

// --- CONTINUAR TORNEO / CARRERA (localStorage) ---

function formatSavedDate(timestamp) {
    if (!timestamp) return '';
    return new Date(timestamp).toLocaleDateString('es-ES', {
        day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'
    });
}

function refreshContinueCards() {
    // Torneo
    const torneoCard = document.getElementById('menu-btn-cargar-torneo');
    const torneoDesc = document.getElementById('menu-torneo-continue-desc');
    const torneoBadge = document.getElementById('menu-torneo-continue-badge');
    let torneoSavedAt = null;
    try {
        const parsed = peekTournament();
        // Un torneo ligado a un evento de Carrera no se ofrece aquí: se continúa desde
        // la propia pantalla de Carrera ("Continuar Torneo" en la tarjeta del evento).
        if (parsed && !parsed.careerEventId) torneoSavedAt = parsed.savedAt;
    } catch (e) { /* ignore */ }

    if (torneoCard) {
        torneoCard.classList.toggle('disabled', !torneoSavedAt);
        if (torneoDesc) {
            torneoDesc.textContent = torneoSavedAt
                ? `Guardado automáticamente · ${formatSavedDate(torneoSavedAt)}`
                : 'No hay ningún torneo en curso';
        }
        if (torneoBadge) torneoBadge.style.display = torneoSavedAt ? '' : 'none';
    }

    // Carrera
    const carreraCard = document.getElementById('menu-btn-cargar-carrera');
    const carreraDesc = document.getElementById('menu-carrera-continue-desc');
    const carreraBadge = document.getElementById('menu-carrera-continue-badge');
    const savedCareer = getSavedCareerInfo();

    if (carreraCard) {
        carreraCard.classList.toggle('disabled', !savedCareer);
        if (carreraDesc) {
            carreraDesc.textContent = savedCareer
                ? `Guardado automáticamente · ${formatSavedDate(savedCareer.savedAt)}`
                : 'No hay ninguna carrera en curso';
        }
        if (carreraBadge) carreraBadge.style.display = savedCareer ? '' : 'none';
    }
    const exportCard = document.getElementById('menu-btn-exportar-carrera');
    if (exportCard) {
        exportCard.classList.toggle('disabled', !savedCareer);
        const info = savedCareer && describeCareerData(savedCareer.data);
        const desc = document.getElementById('menu-carrera-export-desc');
        if (desc) desc.textContent = info ? `${info.label} · ${info.date}` : 'No hay ninguna carrera que exportar';
    }
}

// --- EXPORTAR / IMPORTAR CARRERA ---
// Tarjetas del panel de Carrera (se crean aquí para no tocar index.html). El archivo .json
// permite llevarse la carrera a otro navegador u ordenador (career.js: exportCareerToFile/parseCareerFile).
function _careerOptionCard(id, icon, color, title, desc, descId) {
    const card = document.createElement('div');
    card.className = 'menu-option-card';
    card.id = id;
    card.innerHTML = `
        <div class="menu-option-icon" style="background: ${color}26; color: ${color};"><i class="fas ${icon}"></i></div>
        <div class="menu-option-info"><h3>${title}</h3><p${descId ? ` id="${descId}"` : ''}>${desc}</p></div>
        <div class="menu-option-arrow"><i class="fas fa-chevron-right"></i></div>`;
    return card;
}

function setupCareerImportExport() {
    const grid = document.querySelector('#menu-panel-carrera .menu-panel-grid');
    if (!grid || document.getElementById('menu-btn-exportar-carrera')) return;
    const exportCard = _careerOptionCard('menu-btn-exportar-carrera', 'fa-file-export', '#f59e0b', 'Exportar Carrera', 'Descarga la carrera en un archivo .json', 'menu-carrera-export-desc');
    const importCard = _careerOptionCard('menu-btn-importar-carrera', 'fa-file-import', '#a855f7', 'Importar Carrera', 'Carga una carrera desde un archivo .json exportado');
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.json,application/json';
    input.style.display = 'none';
    input.id = 'menu-input-importar-carrera';
    grid.append(exportCard, importCard, input);

    exportCard.addEventListener('click', () => {
        if (!exportCareerToFile()) alert('No hay ninguna carrera guardada que exportar.');
        refreshContinueCards();
    });
    importCard.addEventListener('click', () => { input.value = ''; input.click(); });
    input.addEventListener('change', async () => {
        const f = input.files && input.files[0];
        if (!f) return;
        let text;
        try { text = await f.text(); } catch (e) { _careerMsgDialog('No se pudo leer el archivo', 'El navegador no ha podido abrir el archivo seleccionado.'); return; }
        let parsed;
        try { parsed = parseCareerFile(text); } catch (e) {
            _careerMsgDialog('Archivo no válido', `${e.message}<br><br>Tu carrera guardada no se ha tocado.`);
            return;
        }
        _confirmCareerImport(parsed);
    });
}

function _careerSummaryHtml(info) {
    if (!info) return '';
    return `<b>${escMenu(info.label)}</b> · ${escMenu(info.date)}<br>${info.players} jugadores · solos de ${info.lobbySize} y dúos de ${info.lobbyDuos}${info.mode === 'RELOAD' ? ' · modo Reload' : ''}${info.human ? ` · juegas con <b>${escMenu(info.human)}</b>` : ' · solo ver'}`;
}

function _confirmCareerImport(parsed) {
    const saved = getSavedCareerInfo();
    const cur = saved && describeCareerData(saved.data);
    const incoming = `<div class="cie-box"><div class="cie-k">Archivo</div>${_careerSummaryHtml(parsed.summary)}</div>`;
    const doImport = (asCopy, backupFirst) => {
        if (backupFirst) exportCareerToFile();
        const res = importCareerData(parsed, { asCopy });
        refreshContinueCards();
        if (!res.ok) { _careerMsgDialog('No se pudo importar', res.error); return; }
        let extra = '';
        if (res.tournamentRestored) extra = '<br><br>También se ha recuperado el torneo que estaba a medio jugar: continúalo desde la tarjeta del evento.';
        else if (res.tournamentSkipped) extra = '<br><br>El archivo traía un torneo a medio jugar, pero no se ha recuperado para no borrar el torneo suelto que tienes guardado. El evento se puede volver a jugar o simular.';
        _careerMsgDialog('Carrera importada', `${_careerSummaryHtml(parsed.summary)}${extra}`, [
            { label: 'Continuar la carrera', primary: true, run: () => continueSavedCareer() },
            { label: 'Cerrar' }
        ]);
    };
    if (!cur) {
        _careerMsgDialog('Importar carrera', `${incoming}¿Quieres importarla?`, [
            { label: 'Importar', primary: true, run: () => doImport(false, false) },
            { label: 'Cancelar' }
        ]);
        return;
    }
    // Solo hay una carrera guardada a la vez: importar siempre la sustituye. Si es la misma
    // carrera (mismo id) se puede sustituir tal cual o importarla como copia con id nuevo.
    const same = cur.careerId && cur.careerId === parsed.summary.careerId;
    const current = `<div class="cie-box"><div class="cie-k">Guardada ahora</div>${_careerSummaryHtml(cur)}</div>`;
    const text = same
        ? `${incoming}${current}Ya tienes guardada <b>esta misma carrera</b>. Solo se puede tener una carrera guardada a la vez, así que la que tienes se sustituirá.`
        : `${incoming}${current}Ya tienes otra carrera guardada. Solo se puede tener una a la vez, así que se sustituirá por la del archivo.`;
    const buttons = same
        ? [
            { label: 'Sustituirla', primary: true, run: () => doImport(false, false) },
            { label: 'Importar como copia', run: () => doImport(true, false) },
            { label: 'Exportar la actual y sustituir', run: () => doImport(false, true) },
            { label: 'Cancelar' }
        ]
        : [
            { label: 'Exportar la actual y sustituir', primary: true, run: () => doImport(false, true) },
            { label: 'Sustituir sin copia', run: () => doImport(false, false) },
            { label: 'Cancelar' }
        ];
    _careerMsgDialog('Importar carrera', text, buttons);
}

// Diálogo sencillo (sin depender de estilos de otros temas)
function _careerMsgDialog(title, html, buttons = [{ label: 'Aceptar', primary: true }]) {
    document.getElementById('career-io-dialog')?.remove();
    const ov = document.createElement('div');
    ov.id = 'career-io-dialog';
    ov.style.cssText = 'position:fixed;inset:0;z-index:10000;background:rgba(2,6,23,0.72);display:flex;align-items:center;justify-content:center;padding:16px;';
    ov.innerHTML = `
        <style>
            #career-io-dialog .cie-card{background:#0f172a;color:#e2e8f0;border:1px solid rgba(148,163,184,0.25);border-radius:14px;max-width:480px;width:100%;padding:20px 22px;box-shadow:0 20px 50px rgba(0,0,0,0.5);font-size:0.92rem;line-height:1.45;}
            #career-io-dialog h3{margin:0 0 10px;font-size:1.1rem;color:#fff;}
            #career-io-dialog .cie-box{background:rgba(148,163,184,0.08);border-radius:10px;padding:8px 12px;margin:0 0 10px;}
            #career-io-dialog .cie-k{font-size:0.72rem;text-transform:uppercase;letter-spacing:0.05em;color:#94a3b8;margin-bottom:2px;}
            #career-io-dialog .cie-btns{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end;margin-top:16px;}
            #career-io-dialog button{border:1px solid rgba(148,163,184,0.35);background:transparent;color:#e2e8f0;border-radius:8px;padding:7px 12px;font-weight:600;cursor:pointer;}
            #career-io-dialog button.primary{background:#3b82f6;border-color:#3b82f6;color:#fff;}
        </style>
        <div class="cie-card" role="dialog" aria-modal="true">
            <h3>${escMenu(title)}</h3>
            <div>${html}</div>
            <div class="cie-btns"></div>
        </div>`;
    const box = ov.querySelector('.cie-btns');
    buttons.forEach(b => {
        const btn = document.createElement('button');
        btn.textContent = b.label;
        if (b.primary) btn.className = 'primary';
        btn.addEventListener('click', () => { ov.remove(); if (b.run) b.run(); });
        box.appendChild(btn);
    });
    ov.addEventListener('click', (e) => { if (e.target === ov) ov.remove(); });
    document.body.appendChild(ov);
}

// Puente global: main.js llama a esto al volver al menú (botón "Volver" o fin de torneo)
// para que las tarjetas "Continuar Torneo/Carrera" se refresquen aunque la sección del menú
// no haya cambiado (un simple click de navegación no dispara refreshContinueCards en ese caso).
window.refreshContinueCards = refreshContinueCards;

export function getMenuJugadores() {
    return menuJugadores;
}

// --- MODO DUOS ---

function toggleDuosMode() {
    duosModeActive = !duosModeActive;
    if (!duosModeActive) cancelDuoPicking();

    const btn = document.getElementById('menu-btn-toggle-duos');
    if (btn) btn.classList.toggle('active', duosModeActive);
    const label = document.getElementById('menu-btn-toggle-duos-label');
    if (label) label.textContent = duosModeActive ? 'Solos' : 'Duos';

    document.getElementById('menu-jugadores-grid').style.display = duosModeActive ? 'none' : '';
    document.getElementById('menu-duos-grid').style.display = duosModeActive ? '' : 'none';

    if (duosModeActive) renderDuosGrid();
}

function renderDuosGrid() {
    duosList = duosDb.getDuos();
    const grid = document.getElementById('menu-duos-grid');
    if (!grid) return;

    const cards = duosList.map(d => {
        const p1 = menuJugadores.find(j => j.id === d.player1Id);
        const p2 = menuJugadores.find(j => j.id === d.player2Id);
        return `
        <div class="duo-frame" data-duo-id="${d.id}">
            <div class="duo-frame-players">
                <div class="jugador-card duo-frame-player">${p1 ? jugadorCardInnerHTML(p1, { showSpot: false }) : '<div class="jugador-card-name">???</div>'}</div>
                <div class="jugador-card duo-frame-player">${p2 ? jugadorCardInnerHTML(p2, { showSpot: false }) : '<div class="jugador-card-name">???</div>'}</div>
            </div>
            <div class="duo-frame-footer">
                <div class="duo-card-spot"><i class="fas fa-map-pin"></i> ${spotsText(d.spot, d.spot2) || 'Sin spot'}</div>
                <div class="duo-frame-actions">
                    <button class="jugador-btn-edit duo-btn-edit" data-duo-id="${d.id}" title="Cambiar spot"><i class="fas fa-map-pin"></i></button>
                    <button class="jugador-btn-delete duo-btn-delete" data-duo-id="${d.id}" title="Eliminar dúo"><i class="fas fa-trash"></i></button>
                </div>
            </div>
        </div>`;
    }).join('');

    const addCard = `
        <div class="jugador-card duo-card-add" id="menu-duo-add-card">
            <i class="fas fa-plus"></i>
            <span>Duo ${duosList.length + 1}</span>
        </div>`;

    grid.innerHTML = cards + addCard;

    document.getElementById('menu-duo-add-card').addEventListener('click', () => startDuoPicking(null));

    grid.querySelectorAll('.duo-btn-edit').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const duo = duosList.find(d => d.id === parseInt(btn.dataset.duoId));
            if (duo) openDuoSpotPicker(duo.id, duo.player1Id, duo.player2Id);
        });
    });

    grid.querySelectorAll('.duo-btn-delete').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const id = parseInt(btn.dataset.duoId);
            const duo = duosList.find(d => d.id === id);
            const p1 = duo && menuJugadores.find(j => j.id === duo.player1Id);
            const p2 = duo && menuJugadores.find(j => j.id === duo.player2Id);
            const label = p1 && p2 ? `${p1.nombre} x ${p2.nombre}` : 'este dúo';
            if (!confirm(`¿Eliminar el dúo ${label}?`)) return;
            duosDb.deleteDuo(id);
            renderDuosGrid();
        });
    });
}

function startDuoPicking(editingDuo) {
    duoPicking = {
        editingId: editingDuo ? editingDuo.id : null,
        selectedIds: editingDuo ? [editingDuo.player1Id, editingDuo.player2Id] : []
    };

    document.getElementById('menu-duos-grid').style.display = 'none';
    document.getElementById('menu-jugadores-grid').style.display = '';
    document.getElementById('menu-duo-picking-banner').style.display = 'flex';

    updateDuoPickingBanner();
    renderJugadoresGrid();
}

function toggleDuoPlayerSelection(id) {
    if (!duoPicking) return;
    const idx = duoPicking.selectedIds.indexOf(id);
    if (idx !== -1) {
        duoPicking.selectedIds.splice(idx, 1);
    } else if (duoPicking.selectedIds.length < 2) {
        duoPicking.selectedIds.push(id);
    }
    updateDuoPickingBanner();
    renderJugadoresGrid();
}

function updateDuoPickingBanner() {
    if (!duoPicking) return;
    const n = duoPicking.selectedIds.length;
    document.getElementById('menu-duo-picking-text').textContent =
        `Elige 2 jugadores para el dúo (${n}/2)`;
    const confirmBtn = document.getElementById('menu-duo-picking-confirm');
    confirmBtn.textContent = `Confirmar (${n}/2)`;
    confirmBtn.disabled = n !== 2;
}

function cancelDuoPicking() {
    duoPicking = null;
    document.getElementById('menu-duo-picking-banner').style.display = 'none';
    if (duosModeActive) {
        document.getElementById('menu-jugadores-grid').style.display = 'none';
        document.getElementById('menu-duos-grid').style.display = '';
        renderDuosGrid();
    } else {
        renderJugadoresGrid();
    }
}

function confirmDuoPicking() {
    if (!duoPicking || duoPicking.selectedIds.length !== 2) return;
    const [player1Id, player2Id] = duoPicking.selectedIds;
    const editingId = duoPicking.editingId;
    document.getElementById('menu-duo-picking-banner').style.display = 'none';
    document.getElementById('menu-jugadores-grid').style.display = 'none';
    duoPicking = null;
    openDuoSpotPicker(editingId, player1Id, player2Id);
}

// --- Mapa de spots del dúo ---

async function openDuoSpotPicker(editingId, player1Id, player2Id) {
    const nameOf = (id) => menuJugadores.find(j => j.id === id)?.nombre || '?';
    const duos = duosDb.getDuos(), old = duos.find(d => d.id === editingId);
    const pick = await pickSpots({
        title: `${nameOf(player1Id)} x ${nameOf(player2Id)}`, spot: old?.spot, spot2: old?.spot2,
        units: duos.filter(d => d.id !== editingId).map(d => ({ label: `${nameOf(d.player1Id)} x ${nameOf(d.player2Id)}`, spot: d.spot, spot2: d.spot2 })),
        note: 'El segundo solo cuenta en lobbies cerrados (finales).',
    });
    if (pick) {
        const duo = { player1Id, player2Id, ...pick };
        if (editingId) duosDb.updateDuo(editingId, duo); else duosDb.addDuo(duo);
    }
    if (!pick && !duosModeActive) return;
    document.getElementById('menu-jugadores-grid').style.display = 'none';
    document.getElementById('menu-duos-grid').style.display = '';
    renderDuosGrid();
}
