import { TOURNAMENT_PRESETS, getPresetConfig, calculatePR, calculateSeriesPoints } from './tournament-presets.js';
import { STAT_GROUPS, normalizePlayerStats, rebaseGroup, groupAverage, ovrOf } from './Stats.js';
import { HUMAN_ID } from './play/Human.js';
import { dailySpotMoves, grandsNightMoves, recordEventSpotData, rememberTournamentMoves, spotSharedWith, starsIn, spotFamiliarity, STARS_MAX } from './spotMoves.js';
import { CITY_AREAS, SPOT_COORDS } from './constants_utils.js';
import { writeJson, readJson, storageReport } from './storage.js';
import { getFormat, fncsCutoffTiers } from './careerFormat.js';
import { jugadoresDb } from './localdb.js';
import { currentDuoPairs, dailyDuoMoves, afterDuoEvent, chemistryOf, teamOf, CHEM_MAX, duoRequestsFor, sendDuoRequest, answerDuoRequest, leaveDuo, seedRosterDuos } from './duos.js';

// --- CONSTANTS ---

const MONTH_NAMES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
const MONTH_SHORT = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
const DAY_SHORT = ['Dom','Lun','Mar','Mie','Jue','Vie','Sab'];
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; // non-leap always

// Minutos extra que la Carrera da a los torneos que no son de un solo lobby (closed lobby):
// los de varios lobbies (Opens, FNCS R1/R2, LCQ Open, DreamHack Open…) pasan de 35 a 40 min.
const CAREER_MULTI_LOBBY_EXTRA_MIN = 5;

// Etiquetas de corte para eventos cuya siguiente ronda no se resuelve mediante el
// enlace simple "qualifiesFrom" (brackets de semifinales FNCS, LCQ Final, Heats de
// DreamHack) — ver Career.getEventCutoffInfo().
const CUTOFF_LABEL_OVERRIDES = {
    FNCS_R3: 'Grand Finals',
    FNCS_UPPER1: 'Grand Finals',
    FNCS_LOWER1: 'FNCS Upper 2',
    FNCS_UPPER2: 'Grand Finals',
    FNCS_LOWER2: 'FNCS Upper 3',
    FNCS_UPPER3_REBOOT: 'Grand Finals',
    FNCS_LOWER3: 'Grand Finals',
    FNCS_LCQ_FINAL: 'Grand Finals',
    DREAMHACK_OPEN: 'DreamHack Heats',
    DREAMHACK_HEAT1: 'DreamHack Final',
    DREAMHACK_HEAT2: 'DreamHack Final'
};

// Cortes de 2-3 tramos para las semifinales FNCS (Upper/Lower 1-3): el corte "top 1" a solas
// no basta, porque en Upper 1 y Upper 2 hay una segunda barra real (quién se mantiene arriba
// vs. quién desciende a Lower). Dependen de los jugadores por partida: ver fncsCutoffTiers
// (careerFormat.js) y la vista "Formato FNCS" (renderBracketTable más abajo).

// --- DATE HELPERS ---

function dateToString(d) {
    return `${d.day} ${MONTH_SHORT[d.month - 1]}`;
}

function dateToLongString(d) {
    return `${d.day} ${MONTH_NAMES[d.month - 1]} ${d.year}`;
}

function daysInMonth(month, _year) {
    // All years treated as non-leap (365 days)
    return DAYS_IN_MONTH[month - 1];
}

function addDays(date, n) {
    let { year, month, day } = { ...date };
    let remaining = n;
    while (remaining > 0) {
        const dim = daysInMonth(month, year);
        const daysLeftInMonth = dim - day;
        if (remaining <= daysLeftInMonth) {
            day += remaining;
            remaining = 0;
        } else {
            remaining -= (daysLeftInMonth + 1);
            day = 1;
            month++;
            if (month > 12) {
                month = 1;
                year++;
            }
        }
    }
    while (remaining < 0) {
        if (day + remaining >= 1) {
            day += remaining;
            remaining = 0;
        } else {
            remaining += day;
            month--;
            if (month < 1) {
                month = 12;
                year--;
            }
            day = daysInMonth(month, year);
        }
    }
    return { year, month, day };
}

function dateToDayOfSeason(date, seasonStart) {
    // Returns 1-based day number within the season
    let count = 1;
    let cur = { ...seasonStart };
    while (cur.year !== date.year || cur.month !== date.month || cur.day !== date.day) {
        cur = addDays(cur, 1);
        count++;
        if (count > 100) break; // safety
    }
    return count;
}

function dayOfWeek(d) {
    // Zeller-ish: JS Date gives 0=Sun..6=Sat
    return new Date(d.year, d.month - 1, d.day).getDay();
}

function dateEquals(a, b) {
    return a.year === b.year && a.month === b.month && a.day === b.day;
}

function dateBefore(a, b) {
    if (a.year !== b.year) return a.year < b.year;
    if (a.month !== b.month) return a.month < b.month;
    return a.day < b.day;
}

function dateBeforeOrEqual(a, b) {
    return dateEquals(a, b) || dateBefore(a, b);
}

// --- SEASON / CHAPTER MAPPING ---

function getSeasonStartDate(absoluteSeason) {
    // Season 1 starts Jan 1 2026
    // Each season = 3 months. Season 1 = Jan-Mar, Season 2 = Apr-Jun, etc.
    // absoluteSeason 1 → Jan 2026, 2 → Apr 2026, 3 → Jul 2026, 4 → Oct 2026
    // absoluteSeason 5 → Jan 2027 (Chapter 2), etc.
    const zeroIdx = absoluteSeason - 1;
    const totalMonthsOffset = zeroIdx * 3; // each season is 3 months
    const startMonth = (totalMonthsOffset % 12) + 1; // 1-based month
    const startYear = 2026 + Math.floor(totalMonthsOffset / 12);
    return { year: startYear, month: startMonth, day: 1 };
}

function getSeasonEndDate(absoluteSeason) {
    // End date = last day of the 3rd month
    const start = getSeasonStartDate(absoluteSeason);
    // 3rd month of the season
    let endMonth = start.month + 2;
    let endYear = start.year;
    if (endMonth > 12) {
        endMonth -= 12;
        endYear++;
    }
    const endDay = daysInMonth(endMonth, endYear);
    return { year: endYear, month: endMonth, day: endDay };
}

function getSeasonDayCount(absoluteSeason) {
    const start = getSeasonStartDate(absoluteSeason);
    let total = 0;
    for (let i = 0; i < 3; i++) {
        let m = start.month + i;
        let y = start.year;
        if (m > 12) { m -= 12; y++; }
        total += daysInMonth(m, y);
    }
    return total;
}

function getChapterAndSeason(absoluteSeason) {
    const chapter = Math.floor((absoluteSeason - 1) / 4) + 1;
    const season = ((absoluteSeason - 1) % 4) + 1;
    const startDate = getSeasonStartDate(absoluteSeason);
    return { chapter, season, year: startDate.year };
}

// --- DATA MODELS ---

class CareerPlayer {
    constructor(base) {
        this.id = base.id;
        this.nombre = base.nombre;
        this.microGame = base.microGame;
        this.macroGame = base.macroGame;
        this.gameSens = base.gameSens;
        this.spot = base.spot;
        // Jugador controlado por el usuario (id HUMAN_ID). rosterId = id original si era del roster.
        this.isHuman = !!base.isHuman || base.id === HUMAN_ID;
        this.rosterId = base.rosterId ?? null;
        // 12 sub-stats (Stats.js). microGame/macroGame/gameSens guardan la media "exacta" con
        // decimales (la progresión sube de 0.05 en 0.05); las sub-stats siguen a su redondeo.
        this.stats = base.stats ? { ...base.stats } : null;
        syncCareerStats(this);

        // Stats "de temporada" (se resetean en endSeason)
        this.prPoints = 0; // se recalcula cada render vía Career.recomputeAllPR() — ver más abajo
        this.totalCareerKills = 0;
        this.totalCareerPoints = 0;
        this.eventsPlayed = 0;

        // Stats "de por vida" (nunca se resetean entre temporadas)
        this.lifetimeKills = 0;
        this.lifetimePoints = 0;
        this.lifetimeEventsPlayed = 0;
        this.titles = 0; // nº de Grand Finals ganadas

        // Historial completo de eventos jugados (de TODAS las temporadas, nunca se vacía:
        // hace falta entero para el decaimiento de PR y para la pantalla de historial).
        this.eventResults = [];
    }
}

// Deja las sub-stats de un CareerPlayer coherentes con sus medias (que pueden tener decimales):
// si faltan (carreras guardadas antiguas) se generan; si el redondeo de una media ya no cuadra
// con la de su grupo, se desplazan las sub-stats de ese grupo. No toca las medias con decimales.
function syncCareerStats(cp) {
    const tmp = {
        id: cp.id, nombre: cp.nombre, stats: cp.stats,
        microGame: Math.round(cp.microGame ?? 50), macroGame: Math.round(cp.macroGame ?? 50), gameSens: Math.round(cp.gameSens ?? 50)
    };
    normalizePlayerStats(tmp); // genera sub-stats si no hay y limpia valores fuera de rango
    cp.stats = tmp.stats;
    for (const g of STAT_GROUPS) {
        if (typeof cp[g.field] !== 'number') cp[g.field] = groupAverage(cp.stats, g);
        const target = Math.round(cp[g.field]);
        if (groupAverage(cp.stats, g) !== target) rebaseGroup(cp.stats, g.id, target);
    }
    cp.ovr = ovrOf(cp.stats);
}

// Spot de caída del jugador humano: '' = salta a mano (null), 'random' = uno al azar, o el nombre
function resolveHumanSpot(spot) {
    if (spot === 'random') {
        const names = Object.keys(CITY_AREAS);
        return names[Math.floor(Math.random() * names.length)];
    }
    return spot && CITY_AREAS[spot] ? spot : null;
}

const spotLabel = (spot) => spot === 'random' ? '🎲 Aleatorio' : (spot ? spot : '🪂 A mano');

// --- OVR (35% Micro + 35% Macro + 30% GameSense, igual que en el resto de la app: Stats.ovrOf) ---

function getOvr(p) {
    if (p.stats) return ovrOf(p.stats);
    return Math.round(p.microGame * 0.35 + p.macroGame * 0.35 + p.gameSens * 0.30);
}

function getOvrTier(ovr) {
    return ovr >= 80 ? 'S' : ovr >= 60 ? 'A' : ovr >= 40 ? 'B' : ovr >= 20 ? 'C' : 'D';
}

const OVR_TIER_COLORS = { S: '#fbbf24', A: '#a78bfa', B: '#60a5fa', C: '#34d399', D: '#94a3b8' };

// --- Progresión lenta de OVR (solo en Carrera) ---
//
// Tras cada evento se compara el percentil de posición del jugador (1 = ganó, 0 = último)
// con la media de sus últimos eventos. Si supera claramente su nivel habitual, sube; si
// decepciona claramente, baja. El cambio total en la media (OVR) es pequeño y fijo
// (+0.05 / -0.03), pero se reparte de forma DESIGUAL entre Micro/Macro/Sens (no todas las
// stats suben/bajan lo mismo). Solo vive en la copia de Carrera (CareerPlayer), nunca toca
// el roster global.
const OVR_PROGRESSION_WINDOW = 5;      // nº de eventos previos usados como "media reciente"
const OVR_PROGRESSION_THRESHOLD = 0.12; // margen mínimo sobre la media para considerar buen/mal torneo
const OVR_PROGRESSION_GOOD = 0.05;      // subida media de OVR en un buen torneo
const OVR_PROGRESSION_BAD = -0.03;      // bajada media de OVR en un mal torneo

function rankPercentile(rank, totalPlayers) {
    if (!totalPlayers || totalPlayers <= 1) return 1;
    return 1 - (rank - 1) / (totalPlayers - 1); // 1 = ganador, 0 = último
}

function applyOvrProgression(cp, rank, totalPlayers) {
    const priorResults = cp.eventResults.slice(-OVR_PROGRESSION_WINDOW);
    if (priorResults.length === 0) return; // sin histórico previo, no hay "media reciente" con la que comparar

    const baseline = priorResults.reduce((sum, r) => sum + rankPercentile(r.rank, r.totalPlayers || 16), 0) / priorResults.length;
    const current = rankPercentile(rank, totalPlayers);
    const diff = current - baseline;

    let avgDelta = 0;
    if (diff >= OVR_PROGRESSION_THRESHOLD) avgDelta = OVR_PROGRESSION_GOOD;
    else if (diff <= -OVR_PROGRESSION_THRESHOLD) avgDelta = OVR_PROGRESSION_BAD;
    if (avgDelta === 0) return;

    // Reparto desigual entre las 3 stats (mismo sentido, distinta magnitud)
    const totalRawDelta = avgDelta * 3;
    const weights = [Math.random() + 0.15, Math.random() + 0.15, Math.random() + 0.15];
    const sumW = weights[0] + weights[1] + weights[2];
    const clampStat = v => Math.max(0, Math.min(100, Math.round(v * 100) / 100));

    cp.microGame = clampStat(cp.microGame + totalRawDelta * (weights[0] / sumW));
    cp.macroGame = clampStat(cp.macroGame + totalRawDelta * (weights[1] / sumW));
    cp.gameSens = clampStat(cp.gameSens + totalRawDelta * (weights[2] / sumW));
    syncCareerStats(cp); // las sub-stats siguen a la nueva media (sin regenerarse al azar)
}

// --- Decaimiento de PR ---
//
// El PR de cada torneo empieza a decaer a los 12 meses de jugado y llega a 0 a los 18 meses
// (decaimiento lineal en ese tramo). El PR total de un jugador es la suma de los PR de todos
// sus eventos (de TODAS las temporadas) ya decaídos según la fecha actual de la carrera.
const PR_DECAY_START_MONTHS = 12;
const PR_DECAY_END_MONTHS = 18;

function monthsBetween(dateA, dateB) {
    return (dateB.year - dateA.year) * 12 + (dateB.month - dateA.month) + (dateB.day - dateA.day) / 30;
}

function prDecayFactor(monthsAge) {
    if (monthsAge <= PR_DECAY_START_MONTHS) return 1;
    if (monthsAge >= PR_DECAY_END_MONTHS) return 0;
    return 1 - (monthsAge - PR_DECAY_START_MONTHS) / (PR_DECAY_END_MONTHS - PR_DECAY_START_MONTHS);
}

class CalendarEvent {
    constructor(date, presetId, name, prMultiplier, opts = {}) {
        this.id = crypto.randomUUID();
        this.date = date; // { year, month, day }
        this.presetId = presetId;
        this.name = name;
        this.prMultiplier = prMultiplier;
        this.status = 'SCHEDULED'; // SCHEDULED | COMPLETED
        this.qualifiesFrom = opts.qualifiesFrom || null;
        this.qualifyTop = opts.qualifyTop || 0;
        this.results = null;
    }
}

// Imagen de un torneo en el calendario. Las Cash Cup Solo/Duos usan las de la Cash Cup; Kill Race usa la suya (KILL_RACE.png).
const TOURNAMENT_IMG = {
    SOLO_CASH_CUP_OPEN: 'CASH_CUP_OPEN', DUOS_CASH_CUP_OPEN: 'CASH_CUP_OPEN', ELIMINATION_CUP: 'ELIMINATION',
    SOLO_CASH_CUP_FINAL: 'CASH_CUP_FINAL', DUOS_CASH_CUP_FINALS: 'CASH_CUP_FINAL',
    FNCS_GRAND_FINALS_D1: 'FNCS_GRAND_FINALS', FNCS_GRAND_FINALS_D2: 'FNCS_GRAND_FINALS'
};
const tournamentImg = (presetId) => `img/torneos/${TOURNAMENT_IMG[presetId] || presetId}.png`;

// Para la línea "tu jugador": con quién juega Duos y si tiene peticiones de dúo por contestar
function _youDuoHtml(career, human) {
    if (!career.duo) return '';
    const t = teamOf(career, human.id);
    const mate = t ? career.players.find(p => p.id === (t.a === human.id ? t.b : t.a)) : null;
    const n = duoRequestsFor(career, human.id).incoming.length;
    return ` · <i class="fas fa-user-group"></i> ${mate ? escapeHtmlCareer(mate.nombre) : 'sin dúo'}${n ? ` · <b style="color:#fbbf24">${n} petición${n === 1 ? '' : 'es'} de dúo</b>` : ''}`;
}

// ¿Es un torneo de Duos? (por preset; los eventos del historial guardan presetId o al menos el nombre)
const isDuosEvent = (e) => !!(TOURNAMENT_PRESETS[e?.presetId]?.isDuos || /\bduos?\b/i.test(e?.name || ''));

// Filas de una clasificación: en Duos, una por dúo (los dos jugadores comparten puesto y puntos) con
// nombre "A / B" e ids de los dos; en solitario, una por jugador.
function resultRows(event, results = event?.results || []) {
    if (!isDuosEvent(event)) return results.map(r => ({ ...r, ids: [r.id] }));
    const rows = [];
    for (const r of results) {
        const last = rows[rows.length - 1];
        if (last && last.rank === r.rank && last.ids.length < 2) { last.ids.push(r.id); last.nombre += ` / ${r.nombre}`; continue; }
        rows.push({ ...r, ids: [r.id] });
    }
    return rows;
}

// --- SEASON CALENDAR GENERATION ---

// --- GRAND FINALS EN DOS DÍAS ---
// Son dos eventos: el Día 1 (sábado) y el Día 2 (domingo, gfDay 2, qualifiesFrom = Día 1). Al acabar el Día 1
// se guarda en él gfState (puntos, kills, victorias, historial... de cada finalista) y el Día 2 empieza con
// eso. Lo que vale (PR, campeón) es la clasificación global al acabar el Día 2, que además guarda en days
// las de cada día: [[id, puesto, puntos, kills], ...]. Las carreras antiguas pueden tener una final de un solo
// evento ya jugada (FNCS_GRAND_FINALS).
const isGrandFinal = (e) => e?.presetId === 'FNCS_GRAND_FINALS' || e?.presetId === 'FNCS_GRAND_FINALS_D2'; // la que da el título
const GF_FIELDS = ['gamesPlayed', 'totalKills', 'totalPoints', 'totalWins', 'sumOfPlacements', 'totalTimeAlive',
    'totalDamageDealt', 'totalDamageTaken', 'totalDistanceTraveled', 'totalTimeInStorm', 'totalHeadshots',
    'totalChestsOpened', 'totalStormSurgeDamageTaken', 'bestWinKills'];
const GF_GAMES = 12;

// Mismo orden de desempate que la clasificación en vivo: puntos, victorias, media de kills y media de posición
function gfCompare(a, b) {
    const avg = (p, k) => p.gamesPlayed ? p[k] / p.gamesPlayed : 0;
    return b.totalPoints - a.totalPoints || b.totalWins - a.totalWins || avg(b, 'totalKills') - avg(a, 'totalKills')
        || avg(a, 'sumOfPlacements') - avg(b, 'sumOfPlacements');
}

function newGfPlayer(p, carry) {
    const c = carry?.players[p.id] || {};
    const out = { id: p.id, nombre: p.nombre, matchHistory: [...(c.matchHistory || [])] };
    GF_FIELDS.forEach(k => { out[k] = c[k] || 0; });
    return out;
}

// Apunta una partida simulada (rápida o instantánea) a un finalista
function gfAddGame(s, { matchId, rank, kills, points }) {
    s.sumOfPlacements += rank;
    if (rank === 1) { s.totalWins++; s.bestWinKills = Math.max(s.bestWinKills, kills); }
    s.matchHistory.unshift({ matchId, rank, kills, points, timestamp: Date.now() - (1000 - matchId) * 1000, timeAlive: 0 });
}

function makeGrandFinals(saturday, sunday, opts = {}) {
    const d1 = new CalendarEvent(saturday, 'FNCS_GRAND_FINALS_D1', 'FNCS Grand Finals · Día 1', 10);
    if (opts.id) d1.id = opts.id;
    const d2 = new CalendarEvent(sunday, 'FNCS_GRAND_FINALS_D2', 'FNCS Grand Finals · Día 2', 10, { qualifiesFrom: d1.id, qualifyTop: opts.size || 16 });
    d1.gfDay = 1; d2.gfDay = 2;
    d1.fncsPhase = d2.fncsPhase = 'GRAND_FINALS';
    return [d1, d2];
}

// Carreras guardadas con la Grand Finals aún por jugar en un solo evento: pasa a ser de dos días
function migrateGrandFinals(career) {
    const i = career.calendar.findIndex(e => e.presetId === 'FNCS_GRAND_FINALS' && e.status === 'SCHEDULED');
    if (i < 0) return;
    const old = career.calendar[i];
    // (si está a medias en directo se termina como empezó)
    if (dateBefore(old.date, career.currentDate) || window.hasResumableCareerTournament?.(old.id)) return;
    const days = makeGrandFinals(old.date, addDays(old.date, 1), { id: old.id, size: career.lobbySize });
    days.forEach(e => { e.fncsIds = old.fncsIds; });
    career.calendar.splice(i, 1, ...days);
    sortEvents(career.calendar);
}

function sortEvents(events) {
    return events.sort((a, b) => {
        if (a.date.year !== b.date.year) return a.date.year - b.date.year;
        if (a.date.month !== b.date.month) return a.date.month - b.date.month;
        return a.date.day - b.date.day;
    });
}

// Copas especiales (PR x0,5): martes de las semanas de FNCS. En la temporada 1: Elimination 20 ene y
// 17 feb, Kill Race 3 feb y 10 mar. [tipo, semana de la temporada]
const SPECIAL_CUPS = [['ELIMINATION', 3], ['KILL_RACE', 5], ['ELIMINATION', 7], ['KILL_RACE', 10]];
const SPECIAL_PR = 0.5;

// Eventos de una cup: Elimination y Kill Race son un solo día; las Cash Cup, Open (martes) + Final (miércoles)
const DUO_FINAL_TOP = 12; // dúos que pasan del Open a la Final (lobbies de 24 = 12 dúos)

function cupEvents(kind, n, tueDate, wedDate) {
    if (kind === 'ELIMINATION') return [new CalendarEvent(tueDate, 'ELIMINATION_CUP', `Elimination Cup #${n}`, SPECIAL_PR)];
    if (kind === 'KILL_RACE') return [new CalendarEvent(tueDate, 'KILL_RACE', `Kill Race #${n}`, SPECIAL_PR)];
    const isDuos = kind === 'DUOS';
    const label = isDuos ? 'Duos Cash Cup' : 'Solo Cash Cup';
    const open = new CalendarEvent(tueDate, isDuos ? 'DUOS_CASH_CUP_OPEN' : 'SOLO_CASH_CUP_OPEN', `${label} Open #${n}`, 1);
    const final = new CalendarEvent(wedDate, isDuos ? 'DUOS_CASH_CUP_FINALS' : 'SOLO_CASH_CUP_FINAL', `${label} Final #${n}`, 1.5, {
        qualifiesFrom: open.id,
        qualifyTop: isDuos ? DUO_FINAL_TOP : 20 // duos: 12 equipos (un lobby); solo: 20 jugadores
    });
    return [open, final];
}

// Todos los torneos que han ido ocupando los huecos de cups (formatos antiguos incluidos)
const CUP_PRESETS = new Set(['CASH_CUP_OPEN', 'CASH_CUP_FINAL', 'SOLO_CASH_CUP_OPEN', 'SOLO_CASH_CUP_FINAL',
    'DUOS_CASH_CUP_OPEN', 'DUOS_CASH_CUP_FINALS', 'ELIMINATION_CUP', 'KILL_RACE']);

// Carreras guardadas con un calendario de cups anterior: las cups aún por jugar (de mañana en adelante)
// se cambian por las del calendario actual. Lo ya jugado (o de hoy) se queda como estaba, igual que una
// final cuyo Open ya se jugó.
function migrateCupCalendar(career) {
    const key = (d) => d.year * 10000 + d.month * 100 + d.day;
    const sig = (list) => list.map(e => `${e.presetId}@${key(e.date)}`).sort().join(',');
    const today = key(career.currentDate || { year: 0, month: 0, day: 0 });
    // Finales de dúos por jugar: ahora pasan DUO_FINAL_TOP dúos (antes 10)
    career.calendar.forEach(e => { if (e.presetId === 'DUOS_CASH_CUP_FINALS' && e.status === 'SCHEDULED') e.qualifyTop = DUO_FINAL_TOP; });
    const cur = career.calendar.filter(e => CUP_PRESETS.has(e.presetId));
    const parentDone = (e) => e.qualifiesFrom && career.calendar.find(x => x.id === e.qualifiesFrom)?.status === 'COMPLETED';
    const kept = cur.filter(e => e.status !== 'SCHEDULED' || key(e.date) <= today || parentDone(e));
    const keptDays = new Set(kept.map(e => key(e.date)));
    const add = [];
    const gen = generateSeasonCalendar(career.absoluteSeason, career.lobbySize);
    for (const e of gen) {
        if (!CUP_PRESETS.has(e.presetId) || keptDays.has(key(e.date))) continue;
        if (e.qualifiesFrom && !add.some(x => x.id === e.qualifiesFrom)) {
            // Su Open ya está en el calendario (es de hoy o ya se jugó): la final se engancha a ese Open.
            // (Antes se descartaba y la carrera se quedaba sin la final de esa cup.)
            const genOpen = gen.find(x => x.id === e.qualifiesFrom);
            const keptOpen = genOpen && kept.find(x => x.presetId === genOpen.presetId && key(x.date) === key(genOpen.date));
            if (!keptOpen || key(e.date) < today || kept.some(x => x.qualifiesFrom === keptOpen.id)) continue;
            e.qualifiesFrom = keptOpen.id;
        } else if (key(e.date) <= today) continue;
        add.push(e);
    }
    const target = [...kept, ...add];
    if (sig(target) === sig(cur)) return 0;
    career.calendar = [...career.calendar.filter(e => !CUP_PRESETS.has(e.presetId)), ...target];
    sortEvents(career.calendar);
    return add.length;
}

function generateSeasonCalendar(absoluteSeason, lobby = 16) {
    const F = getFormat(lobby);
    const seasonStart = getSeasonStartDate(absoluteSeason);
    
    // Find the first Monday of the season's month to use as a reliable base
    const jsDate = new Date(seasonStart.year, seasonStart.month - 1, 1);
    let firstDayJS = jsDate.getDay(); // 0=Sun, 1=Mon, ..., 6=Sat
    if (firstDayJS === 0) firstDayJS = 7; // make Sunday = 7
    const daysToFirstMonday = (8 - firstDayJS) % 7;
    const baseMonday = addDays(seasonStart, daysToFirstMonday);

    const events = [];

    // --- EVALUATION CUP (Jan 2nd) ---
    const evalDate = addDays(seasonStart, 1);
    const evalCup = new CalendarEvent(evalDate, 'EVALUATION_CUP', 'Evaluation Cup', 0.5);
    events.push(evalCup);

    // --- 6 DUOS CASH CUPS POR TEMPORADA (Open martes + Final miércoles, lobbies de 24 = 12 dúos) ---
    const excludedCashCupWeeks = [1, 3, 5, 7, 10, 12];
    const cupWeeks = [];
    for (let week = 1; week <= 12; week++) if (!excludedCashCupWeeks.includes(week)) cupWeeks.push(week);
    cupWeeks.forEach((week, idx) => {
        const weekOffset = (week - 1) * 7;
        events.push(...cupEvents('DUOS', idx + 1, addDays(baseMonday, weekOffset + 1), addDays(baseMonday, weekOffset + 2)));
    });

    // --- COPAS ESPECIALES (martes de semanas de FNCS, PR x0,5) ---
    const specialCount = { ELIMINATION: 0, KILL_RACE: 0 };
    for (const [kind, week] of SPECIAL_CUPS) {
        const tue = addDays(baseMonday, (week - 1) * 7 + 1);
        events.push(...cupEvents(kind, ++specialCount[kind], tue, tue));
    }

    // --- FNCS: 3 weeks of qualifiers + semi-finals + grand finals ---
    // Qualifier weeks: weeks 3, 5, 7 of the season
    const fncsWeeks = [3, 5, 7];
    const fncsR1Events = [];
    const fncsR2Events = [];
    const fncsR3Events = [];

    for (let i = 0; i < fncsWeeks.length; i++) {
        const weekOffset = (fncsWeeks[i] - 1) * 7;

        // R1 (Open) - Viernes (+4)
        const r1Date = addDays(baseMonday, weekOffset + 4);
        const r1 = new CalendarEvent(r1Date, 'FNCS_OPEN', `FNCS R1 Semana ${i + 1}`, 1.5);
        r1.fncsPhase = 'QUALIFIER';
        r1.fncsWeek = i + 1;
        events.push(r1);
        fncsR1Events.push(r1);

        // R2 - Sábado (+5)
        const r2Date = addDays(baseMonday, weekOffset + 5);
        const r2 = new CalendarEvent(r2Date, 'FNCS_R2', `FNCS R2 Semana ${i + 1}`, 2, {
            qualifiesFrom: r1.id,
            qualifyTop: F.r1Top
        });
        r2.fncsPhase = 'QUALIFIER';
        r2.fncsWeek = i + 1;
        events.push(r2);
        fncsR2Events.push(r2);

        // R3 - Domingo (+6)
        const r3Date = addDays(baseMonday, weekOffset + 6);
        const r3 = new CalendarEvent(r3Date, 'FNCS_R3', `FNCS R3 Semana ${i + 1}`, 3, {
            qualifiesFrom: r2.id,
            qualifyTop: F.r2Top
        });
        r3.fncsPhase = 'QUALIFIER';
        r3.fncsWeek = i + 1;
        events.push(r3);
        fncsR3Events.push(r3);
    }

    // FNCS Semi-Finals - Week 9
    const semiWeekOffset = 8 * 7;

    // Day 1 (Viernes): Upper 1 & Lower 1
    const semiDay1 = addDays(baseMonday, semiWeekOffset + 4);
    const upper1 = new CalendarEvent(semiDay1, 'FNCS_UPPER1', 'FNCS Upper 1', 3);
    upper1.fncsPhase = 'SEMI';
    upper1.fncsBracket = 'UPPER1';
    upper1.fncsR3Ids = fncsR3Events.map(e => e.id);
    events.push(upper1);

    const lower1 = new CalendarEvent(semiDay1, 'FNCS_LOWER1', 'FNCS Lower 1', 2);
    lower1.fncsPhase = 'SEMI';
    lower1.fncsBracket = 'LOWER1';
    lower1.fncsR3Ids = fncsR3Events.map(e => e.id);
    events.push(lower1);

    // Day 2 (Sábado): Upper 2 & Lower 2
    const semiDay2 = addDays(baseMonday, semiWeekOffset + 5);
    const upper2 = new CalendarEvent(semiDay2, 'FNCS_UPPER2', 'FNCS Upper 2', 3);
    upper2.fncsPhase = 'SEMI';
    upper2.fncsBracket = 'UPPER2';
    events.push(upper2);

    const lower2 = new CalendarEvent(semiDay2, 'FNCS_LOWER2', 'FNCS Lower 2', 2);
    lower2.fncsPhase = 'SEMI';
    lower2.fncsBracket = 'LOWER2';
    events.push(lower2);

    // Day 3 (Domingo): Upper 3 & Lower 3
    const semiDay3 = addDays(baseMonday, semiWeekOffset + 6);
    const upper3 = new CalendarEvent(semiDay3, 'FNCS_UPPER3_REBOOT', 'FNCS Upper 3', 3);
    upper3.fncsPhase = 'SEMI';
    upper3.fncsBracket = 'UPPER3';
    events.push(upper3);

    const lower3 = new CalendarEvent(semiDay3, 'FNCS_LOWER3', 'FNCS Lower 3', 2);
    lower3.fncsPhase = 'SEMI';
    lower3.fncsBracket = 'LOWER3';
    events.push(lower3);

    // LCQ - Week 10
    const lcqWeekOffset = 9 * 7;
    const lcqOpenDate = addDays(baseMonday, lcqWeekOffset + 5); // Sábado
    const lcqOpen = new CalendarEvent(lcqOpenDate, 'FNCS_LCQ_OPEN', 'FNCS LCQ Open', 1.5);
    lcqOpen.fncsPhase = 'LCQ';
    events.push(lcqOpen);

    const lcqFinalDate = addDays(baseMonday, lcqWeekOffset + 6); // Domingo
    const lcqFinal = new CalendarEvent(lcqFinalDate, 'FNCS_LCQ_FINAL', 'FNCS LCQ Final', 2, {
        qualifiesFrom: lcqOpen.id,
        qualifyTop: F.lcqTop
    });
    lcqFinal.fncsPhase = 'LCQ';
    events.push(lcqFinal);

    // Grand Finals - Week 11: Día 1 (sábado) y Día 2 (domingo)
    const gfWeekOffset = 10 * 7;
    const gfDate = addDays(baseMonday, gfWeekOffset + 5); // Sábado
    const [grandFinals, grandFinals2] = makeGrandFinals(gfDate, addDays(gfDate, 1), { size: F.L });
    events.push(grandFinals, grandFinals2);

    // Store bracket event IDs for participant resolution
    upper1._semiIds = { upper2: upper2.id, lower2: lower2.id };
    upper2._semiIds = { upper3: upper3.id, lower3: lower3.id };
    lower1._semiIds = { upper2: upper2.id, lower2: lower2.id };
    lower2._semiIds = { upper3: upper3.id, lower3: lower3.id };

    // Store all FNCS event IDs for bracket resolution
    const fncsIds = {
        r1: fncsR1Events.map(e => e.id),
        r2: fncsR2Events.map(e => e.id),
        r3: fncsR3Events.map(e => e.id),
        upper1: upper1.id, lower1: lower1.id,
        upper2: upper2.id, lower2: lower2.id,
        upper3: upper3.id, lower3: lower3.id,
        lcqOpen: lcqOpen.id, lcqFinal: lcqFinal.id,
        grandFinals: grandFinals.id
    };
    [upper1, lower1, upper2, lower2, upper3, lower3, lcqOpen, lcqFinal, grandFinals, grandFinals2].forEach(e => {
        e.fncsIds = fncsIds;
    });

    // --- DREAMHACK: Después de la FNCS, Week 12 (Viernes, Sábado, Domingo) ---
    const dhWeekOffset = 11 * 7; // Week 12
    
    // Open (Viernes)
    const dhOpenDate = addDays(baseMonday, dhWeekOffset + 4);
    const dhOpen = new CalendarEvent(dhOpenDate, 'DREAMHACK_OPEN', 'DreamHack Open', 1.5);
    events.push(dhOpen);

    // Heats (Sábado)
    const dhHeatsDate = addDays(baseMonday, dhWeekOffset + 5);
    const dhHeat1 = new CalendarEvent(dhHeatsDate, 'DREAMHACK_HEAT1', 'DreamHack Heat 1', 2);
    dhHeat1.qualifiesFrom = dhOpen.id;
    dhHeat1.qualifyTop = F.dhOpenTop;
    dhHeat1.dhHeatNumber = 1;
    events.push(dhHeat1);

    const dhHeat2 = new CalendarEvent(dhHeatsDate, 'DREAMHACK_HEAT2', 'DreamHack Heat 2', 2);
    dhHeat2.qualifiesFrom = dhOpen.id;
    dhHeat2.qualifyTop = F.dhOpenTop;
    dhHeat2.dhHeatNumber = 2;
    events.push(dhHeat2);

    // Final (Domingo)
    const dhFinalDate = addDays(baseMonday, dhWeekOffset + 6);
    const dhFinal = new CalendarEvent(dhFinalDate, 'DREAMHACK_FINAL', 'DreamHack Final', 3);
    dhFinal.dhHeat1Id = dhHeat1.id;
    dhFinal.dhHeat2Id = dhHeat2.id;
    events.push(dhFinal);

    return sortEvents(events);
}

// --- FAST SIMULATION ---

// --- SIMULACIÓN INSTANTÁNEA DE UNA PARTIDA (avanzar el calendario) ---
// Cada lobby se juega "por eliminaciones", como un battle royale: hasta que queda uno, se elige una pelea
// (al principio casi siempre entre los que caen en el mismo spot), la gana uno según su nivel con bastante
// azar (terceros, loot, zona...) y el que gana se lleva la kill. Algunas muertes no son de nadie (tormenta,
// caídas). Así el puesto y las kills salen coherentes, y el mejor gana mucho pero no siempre.
//  · Nivel en la partida: OVR + forma del día del evento (form, ver simulateEventInstant) + saberse el spot
//    + variación de la partida (menor con mucha compostura).
//  · Los agresivos pelean más (más kills y más muertes pronto); los que sobreviven bien evitan peleas.
const FS_FIGHT_T = 12;         // escala del azar en una pelea: +10 de nivel ≈ 70 % de ganarla, +20 ≈ 84 %
const FS_MATCH_SD = 8;         // variación de nivel de una partida a otra (con compostura 0; con 100, la mitad)
const FS_EARLY = 0.3;          // primera parte de la partida: peleas por el spot
const FS_SPOT_FIGHT = 0.75;    // en early, probabilidad de que la pelea sea con alguien de su spot
const FS_NO_KILLER = 0.07;     // muertes sin asesino (tormenta, caídas)
const FS_FORM_SD = 7;          // forma del día (todo el evento), en puntos de nivel
const FS_ELITE = 80, FS_ELITE_K = 0.55; // compresión del nivel en la élite (ver fastSimMatch)
const fsGauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
const fsPick = (arr, w) => {
    let t = 0; const ws = arr.map(x => { const v = Math.max(0.001, w(x)); t += v; return v; });
    let r = Math.random() * t;
    for (let i = 0; i < arr.length; i++) { r -= ws[i]; if (r <= 0) return arr[i]; }
    return arr[arr.length - 1];
};

function fastSimMatch(players, scoring, playersPerMatch, form = null) {
    // Lobbies equilibrados (nunca uno casi vacío): n = ceil(jugadores / lobby), reparto por turnos
    const shuffled = [...players].sort(() => Math.random() - 0.5);
    const lobbyCount = Math.max(1, Math.ceil(shuffled.length / playersPerMatch));
    const lobbies = Array.from({ length: lobbyCount }, () => []);
    shuffled.forEach((p, i) => lobbies[i % lobbyCount].push(p));

    // Results map: id → { points, kills }
    const matchResults = new Map();
    const stat = (p, k) => ((p.stats && typeof p.stats[k] === 'number') ? p.stats[k] : 50) / 100;

    for (const lobby of lobbies) {
        const S = lobby.map(p => {
            const raw = p.ovr ?? Math.round(((p.microGame || 50) + (p.macroGame || 50) + (p.gameSens || 50)) / 3);
            // En la élite las diferencias son más pequeñas de lo que dice el OVR: un 99 y un 94 están mucho
            // más cerca entre sí que un 60 y un 55 (por encima de FS_ELITE cuenta FS_ELITE_K de cada punto)
            const ovr = raw <= FS_ELITE ? raw : FS_ELITE + (raw - FS_ELITE) * FS_ELITE_K;
            const know = (spotFamiliarity(starsIn(p, p.spot)) - 0.65) * 6;
            const day = fsGauss() * FS_MATCH_SD * (1 - stat(p, 'composure') * 0.5);
            return {
                p, skill: ovr + (form ? form.get(p.id) || 0 : 0) + know + day,
                aggr: stat(p, 'aggression'), surv: stat(p, 'survival'), kills: 0
            };
        });
        const total = S.length;
        const alive = [...S];
        const deathOrder = []; // del primero en caer al último
        const kill = (victim, killer) => {
            alive.splice(alive.indexOf(victim), 1);
            deathOrder.push(victim);
            if (killer) killer.kills++;
        };
        while (alive.length > 1) {
            const early = 1 - alive.length / total < FS_EARLY;
            if (Math.random() < FS_NO_KILLER) { kill(fsPick(alive, x => 1.3 - x.surv), null); continue; }
            // Quién busca pelea (agresivos más) y contra quién (en early, su spot; los que sobreviven bien se esconden)
            const a = fsPick(alive, x => 0.4 + x.aggr);
            const sameSpot = early && a.p.spot ? alive.filter(x => x !== a && x.p.spot === a.p.spot) : [];
            const pool = sameSpot.length && Math.random() < FS_SPOT_FIGHT ? sameSpot : alive.filter(x => x !== a);
            const b = fsPick(pool, x => (0.5 + x.aggr * 0.5) * (1.3 - x.surv * 0.6));
            const pA = 1 / (1 + Math.exp(-(a.skill - b.skill) / FS_FIGHT_T));
            if (Math.random() < pA) kill(b, a); else kill(a, b);
        }
        const ranking = [...alive, ...deathOrder.reverse()];
        ranking.forEach((x, i) => {
            const rank = i + 1;
            const pts = (scoring.placements[rank] || 0) + x.kills * scoring.kill;
            const prev = matchResults.get(x.p.id) || { points: 0, kills: 0 };
            matchResults.set(x.p.id, { points: prev.points + pts, kills: prev.kills + x.kills, rank });
        });
    }

    return matchResults;
}

// --- CAREER CLASS ---

class Career {
    // opts.lobbySize: jugadores por partida (16 o 20): cambia el formato de todos los eventos (careerFormat.js)
    constructor(players, opts = {}) {
        this.lobbySize = opts.lobbySize === 20 ? 20 : 16;
        // Identificador de la carrera (para reconocerla al importar un archivo exportado)
        this.careerId = crypto.randomUUID();
        this.absoluteSeason = 1;
        this.currentDate = getSeasonStartDate(1);
        this.currentDay = 1; // day within the season (1-based)
        this.players = players.map(p => new CareerPlayer(p));
        this.calendar = generateSeasonCalendar(1, this.lobbySize);
        this.eventHistory = [];
        this.seasonHistory = [];
        this.state = 'IDLE'; // IDLE | ADVANCING | EVENT_PENDING | EVENT_RUNNING | FAST_SIM
        this._currentEventId = null;
        this._onUIUpdate = null;
        this._advanceInterval = null;
        // Tablón de anuncios (más reciente primero): cambios de spot y mapas de spots previos a cada evento
        this.bulletin = [];

        // Check if there's an event on the start day
        this._checkNextTodayEvent();
    }

    // Formato de eventos según los jugadores por partida (cortes, plazas...)
    get format() {
        return getFormat(this.lobbySize);
    }

    // Config del preset con el lobby de esta carrera
    presetConfig(presetId) {
        return getPresetConfig(presetId, this.lobbySize);
    }

    get info() {
        const s = getChapterAndSeason(this.absoluteSeason);
        const totalDays = getSeasonDayCount(this.absoluteSeason);
        return {
            ...s,
            label: `Capítulo ${s.chapter} — Temporada ${s.season}`,
            yearLabel: `${s.year}`,
            date: this.currentDate,
            dateString: dateToLongString(this.currentDate),
            day: this.currentDay,
            totalDays
        };
    }

    get nextEvent() {
        return this.calendar.find(e =>
            e.status === 'SCHEDULED' && dateBefore(this.currentDate, e.date)
        ) || null;
    }

    get todayEvent() {
        return this.calendar.find(e =>
            e.status === 'SCHEDULED' && dateEquals(this.currentDate, e.date)
        ) || null;
    }

    get currentEvent() {
        return this.calendar.find(e => e.id === this._currentEventId) || null;
    }

    _checkNextTodayEvent() {
        const next = this.todayEvent;
        if (next) {
            this.state = 'EVENT_PENDING';
            this._currentEventId = next.id;
            this._notify();
            return true;
        }
        return false;
    }

    // Jugador controlado por el usuario (o null si la carrera es solo para ver)
    get human() {
        return this.players.find(p => p.isHuman) || null;
    }

    // --- Tablón de anuncios ---
    // Tipos: 'spotMoves' { kind: 'carrera'|'torneo'|'manual', moves: [{id, nombre, from, to}] }
    //        'spotMap' { eventId, participants: [[id, nombre, ovr, spot], ...] }
    addBulletin(entry) {
        this.bulletin = this.bulletin || [];
        this._bulletinSeq = (this._bulletinSeq || this.bulletin.reduce((m, e) => Math.max(m, e.id || 0), 0)) + 1;
        const stamp = { id: this._bulletinSeq, date: { ...this.currentDate }, dateString: dateToString(this.currentDate), season: this.absoluteSeason };
        const full = { ...stamp, ...entry };
        this.bulletin.unshift(full);
        if (this.bulletin.length > 400) this.bulletin.length = 400;
        return full;
    }

    // Mapa de spots de los participantes de un evento (se refresca si ya existía: los spots
    // pueden haber cambiado a mano antes de empezar).
    postSpotMap(event) {
        if (!event) return;
        const isDuos = !!TOURNAMENT_PRESETS[event.presetId]?.isDuos;
        if (isDuos && event.status !== 'COMPLETED') {
            const parent = event.qualifiesFrom ? this.calendar.find(e => e.id === event.qualifiesFrom) : null;
            event.duoTeams = (parent ? parent.duoTeams || [] : currentDuoPairs(this)).map(x => [...x]);
        }
        const participants = this.getEventParticipants(event);
        if (!participants.length) return;
        const existing = (this.bulletin || []).find(e => e.type === 'spotMap' && e.eventId === event.id);
        const snapshot = participants.map(p => [p.id, p.nombre, getOvr(p), (isDuos ? p.duoSpot || p.spot : p.spot) || '']);
        const duoTeams = isDuos ? event.duoTeams : undefined;
        if (existing) { existing.participants = snapshot; if (duoTeams) existing.duoTeams = duoTeams; return; }
        this.addBulletin({ type: 'spotMap', eventId: event.id, eventName: event.name, presetId: event.presetId, participants: snapshot, ...(duoTeams ? { duoTeams } : {}) });
    }

    // ¿El jugador del usuario está entre los participantes de este evento?
    isHumanInEvent(event) {
        if (!event || !this.human) return false;
        return this.getEventParticipants(event).some(p => p.isHuman);
    }

    // Añade jugadores (del roster) a una carrera ya empezada. Entran con la fecha de hoy: los eventos
    // ya jugados cuentan como no jugados (sin resultados, PR 0) y juegan a partir de los siguientes.
    // Se ignoran los que ya están (por id o porque los controla el humano). Devuelve los añadidos.
    addPlayers(list) {
        const taken = new Set([String(HUMAN_ID)]);
        this.players.forEach(p => { taken.add(String(p.id)); if (p.rosterId != null) taken.add(String(p.rosterId)); });
        const added = [];
        for (const d of list || []) {
            if (!d || d.id == null || taken.has(String(d.id))) continue;
            const cp = new CareerPlayer({ ...d, isHuman: false });
            cp.joinedDate = { ...this.currentDate };
            cp.joinedDateString = dateToString(this.currentDate);
            cp.joinedSeason = this.absoluteSeason;
            this.players.push(cp);
            taken.add(String(d.id));
            added.push(cp);
        }
        if (added.length) {
            this.addBulletin({ type: 'playersJoined', players: added.map(p => ({ id: p.id, nombre: p.nombre, ovr: p.ovr, spot: p.spot })) });
            this.recomputeAllPR();
        }
        return added;
    }

    get prLeaderboard() {
        return [...this.players].sort((a, b) => b.prPoints - a.prPoints || b.totalCareerKills - a.totalCareerKills);
    }

    // PR de un jugador a día de hoy: suma de los PR de todo su historial de eventos
    // (de todas las temporadas), cada uno decaído según su antigüedad respecto a currentDate.
    getPlayerPR(cp) {
        return cp.eventResults.reduce((sum, r) => {
            const age = monthsBetween(r.date, this.currentDate);
            return sum + r.prEarned * prDecayFactor(age);
        }, 0);
    }

    // Refresca cp.prPoints de todos los jugadores. Se llama en cada render de la UI de
    // carrera para que el PR "vaya bajando solo" con el paso del tiempo, sin necesidad de
    // recordar hacerlo en cada sitio que avanza currentDate.
    recomputeAllPR() {
        this.players.forEach(p => {
            p.prPoints = Math.round(this.getPlayerPR(p) * 10) / 10;
        });
    }

    // --- Resultados de un evento terminado (torneo en vivo o simulación rápida) ---
    // Único punto de entrada usado por onEventComplete() y por fastSimulateEvent(): PR,
    // historial, progresión de OVR y palmarés de campeón.
    applyEventResults(event, results) {
        const preset = TOURNAMENT_PRESETS[event.presetId];
        const multiplier = event.prMultiplier || preset?.prMultiplier || 1;
        const totalPlayers = resultRows(event, results).length; // en Duos, número de dúos (los puestos son por dúo)

        // (Día 1 de las Grand Finals: PR, kills... se dan al acabar el Día 2, con la clasificación global)
        if (event.gfDay !== 1) results.forEach(r => {
            const cp = this.players.find(p => p.id === r.id);
            if (!cp) return;

            const prEarned = calculatePR(r.rank, totalPlayers, multiplier);

            // Progresión de OVR (usa el historial ANTES de añadir este evento)
            applyOvrProgression(cp, r.rank, totalPlayers);

            cp.prPoints += prEarned; // valor "optimista" inmediato; recomputeAllPR() lo corrige con el decaimiento en el próximo render
            cp.totalCareerKills += r.kills;
            cp.totalCareerPoints += r.points;
            cp.eventsPlayed++;
            cp.lifetimeKills += r.kills;
            cp.lifetimePoints += r.points;
            cp.lifetimeEventsPlayed++;
            if (isGrandFinal(event) && r.rank === 1) cp.titles++;

            cp.eventResults.push({
                eventId: event.id,
                eventName: event.name,
                date: event.date,
                dateString: dateToString(event.date),
                season: this.absoluteSeason,
                rank: r.rank,
                totalPlayers,
                points: r.points,
                kills: r.kills,
                prEarned
            });
        });

        this.eventHistory.push({
            eventId: event.id,
            name: event.name,
            date: event.date,
            dateString: dateToString(event.date),
            presetId: event.presetId,
            results,
            ...(event.days ? { days: event.days } : {})
        });

        // Datos reales por spot (rendimiento frente a lo esperable), prestigio del spot y descontento
        const evPlayers = results.map(r => this.players.find(p => p.id === r.id)).filter(Boolean);
        if (preset?.isDuos) {
            // En Duos cuenta para su spot de dúo (y no altera el descontento con su spot de solos)
            evPlayers.forEach(p => { p._soloSpot = p.spot; p._soloRestless = p._restless; p.spot = p.duoSpot || p.spot; });
            recordEventSpotData(this, evPlayers, results, multiplier);
            evPlayers.forEach(p => { p.spot = p._soloSpot; p._restless = p._soloRestless; delete p._soloSpot; delete p._soloRestless; });
            afterDuoEvent(this, event, results);
        } else if (event.gfDay) {
            // Cada día cuenta para el spot con el que se jugó, con la clasificación de ese día
            const day = event.days ? event.days[1].map(d => ({ id: d[0], rank: d[1] })) : results;
            recordEventSpotData(this, evPlayers, day, multiplier / 2);
        } else {
            recordEventSpotData(this, evPlayers, results, multiplier);
        }
    }

    // Lo que trae cada finalista del Día 1 (null si no es el Día 2 de las Grand Finals)
    _gfCarry(event) {
        if (event.gfDay !== 2) return null;
        return this.calendar.find(e => e.id === event.qualifiesFrom)?.gfState || null;
    }

    // Fin de un día de las Grand Finals. players: finalistas con sus totales (GF_FIELDS + matchHistory).
    // Día 1: lo guarda para mañana. Día 2: saca la clasificación de cada día (la global son los results).
    _gfClose(event, players, extra = {}) {
        if (event.gfDay === 1) {
            const state = { players: {}, matchCount: 0, ...extra };
            players.forEach(p => {
                const s = { matchHistory: (p.matchHistory || []).map(h => ({ ...h, prevDay: true })) };
                GF_FIELDS.forEach(k => { s[k] = p[k] || 0; });
                state.players[p.id] = s;
                state.matchCount = Math.max(state.matchCount, ...s.matchHistory.map(h => h.matchId || 0));
            });
            event.gfState = state;
        } else if (event.gfDay === 2) {
            const d1 = this.calendar.find(e => e.id === event.qualifiesFrom);
            const carry = d1?.gfState;
            if (!carry) return;
            const rows = (list) => list.sort(gfCompare).map((p, i) => [p.id, i + 1, p.totalPoints, p.totalKills]);
            const day2 = players.map(p => {
                const c = carry.players[p.id] || {}, o = { id: p.id };
                ['gamesPlayed', 'totalKills', 'totalPoints', 'totalWins', 'sumOfPlacements'].forEach(k => { o[k] = (p[k] || 0) - (c[k] || 0); });
                return o;
            });
            event.days = [(d1.results || []).map(r => [r.id, r.rank, r.points, r.kills]), rows(day2)];
            delete d1.gfState; // ya no hace falta (ocupaba sitio en el guardado)
        }
    }

    // Noche del sábado al domingo de las Grand Finals: algún finalista se replantea su spot
    _grandsNight() {
        const d2 = this.calendar.find(e => e.gfDay === 2 && e.status === 'SCHEDULED' && !e.nightDone);
        const d1 = d2 && this.calendar.find(e => e.id === d2.qualifiesFrom && e.status === 'COMPLETED');
        if (!d1) return null;
        d2.nightDone = true;
        const finalists = this.getEventParticipants(d2);
        const moves = grandsNightMoves(this, finalists, d1.results || []);
        if (moves.length) {
            this._logSpotMoves(moves, 'FNCS Grand Finals');
            this.addBulletin({ type: 'spotMoves', kind: 'noche', eventName: 'FNCS Grand Finals', moves: moves.map(m => ({ id: m.player.id, nombre: m.player.nombre, from: m.from, to: m.to })) });
        }
        return new Set(finalists);
    }

    _logSpotMoves(moves, eventName = '') {
        moves.forEach(m => {
            m.player.spotHistory = m.player.spotHistory || [];
            m.player.spotHistory.push({ date: { ...this.currentDate }, dateString: dateToString(this.currentDate), from: m.from, to: m.to, eventName });
        });
    }

    // --- Cambios de spot día a día ---
    // Cualquier día un jugador puede revisar su spot (ver spotMoves.dailySpotMoves). Se anota en el
    // tablón (un anuncio por día con cambios) y en el historial de spots de cada jugador.
    _spotDay(nextEvent, daysToNext) {
        dailyDuoMoves(this); // dúos: nuevos, splits, fichajes y spot de dúo (duos.js)
        const finalists = this._grandsNight(); // (los finalistas ya han decidido esa noche)
        const moves = dailySpotMoves(this, nextEvent, daysToNext, finalists);
        if (!moves.length) return;
        this._logSpotMoves(moves);
        this.addBulletin({ type: 'spotMoves', kind: 'dia', moves: moves.map(m => ({ id: m.player.id, nombre: m.player.nombre, from: m.from, to: m.to, ...(m.reason ? { reason: m.reason } : {}) })) });
    }

    // Un día más en el calendario (currentDate/currentDay ya actualizados)
    _dailySpotTick() {
        const next = this.nextEvent;
        let days = 99;
        if (next) {
            const d = dateToDayOfSeason(next.date, getSeasonStartDate(this.absoluteSeason)) - this.currentDay;
            if (Number.isFinite(d)) days = d;
        }
        this._spotDay(next, days);
    }

    // --- Simulación instantánea de un evento (para saltar días) ---
    // Mismo modelo que la simulación rápida (fastSimMatch) pero sin esperas: una ronda por partida,
    // todos los participantes juegan todas las partidas del evento.
    simulateEventInstant(event) {
        const participants = this.getEventParticipants(event);
        const config = this.presetConfig(event.presetId);
        if (!config || !participants.length) { event.status = 'COMPLETED'; event.results = []; return []; }
        // Forma del día: hay días en que uno está fino y otros en que no le sale nada (los de mucha
        // compostura varían menos). Dura todo el evento.
        const form = new Map(participants.map(p => [p.id, fsGauss() * FS_FORM_SD * (1 - ((p.stats?.composure ?? 50) / 100) * 0.4)]));
        let results;
        if (config.elimination) {
            results = this._simulateEliminationInstant(participants, config, form);
        } else if (config.isDuos) {
            results = this._simulateDuosInstant(event, participants, config, form);
        } else if (event.gfDay) {
            const carry = this._gfCarry(event);
            const acc = new Map(participants.map(p => [p.id, newGfPlayer(p, carry)]));
            for (let g = 1; g <= config.maxGames; g++) {
                fastSimMatch(participants, config.scoring, config.playersPerMatch, form).forEach((v, id) => {
                    const a = acc.get(id);
                    a.totalPoints += v.points; a.totalKills += v.kills; a.gamesPlayed++;
                    gfAddGame(a, { matchId: (carry?.matchCount || 0) + g, rank: v.rank, kills: v.kills, points: v.points });
                });
            }
            const list = [...acc.values()].sort(gfCompare);
            results = list.map((r, i) => ({ id: r.id, nombre: r.nombre, points: r.totalPoints, kills: r.totalKills, gamesPlayed: r.gamesPlayed, rank: i + 1 }));
            this._gfClose(event, list);
        } else {
            const acc = new Map(participants.map(p => [p.id, { id: p.id, nombre: p.nombre, points: 0, kills: 0, gamesPlayed: 0 }]));
            for (let g = 0; g < config.maxGames; g++) {
                fastSimMatch(participants, config.scoring, config.playersPerMatch, form).forEach((v, id) => {
                    const a = acc.get(id);
                    a.points += v.points; a.kills += v.kills; a.gamesPlayed++;
                });
            }
            results = [...acc.values()]
                .sort((a, b) => b.points - a.points || b.kills - a.kills || Math.random() - 0.5)
                .map((r, i) => ({ ...r, rank: i + 1 }));
        }
        event.results = results;
        event.status = 'COMPLETED';
        this.applyEventResults(event, results);
        return results;
    }

    // Dúos de un evento: los que había al empezarlo (event.duoTeams); la final, los de su Open; si aún no
    // se ha jugado, los dúos actuales de la carrera (duos.js)
    _duoPairsFor(event) {
        if (event.duoTeams) return event.duoTeams;
        if (event.qualifiesFrom) {
            const parent = this.calendar.find(e => e.id === event.qualifiesFrom);
            if (parent?.duoTeams) return parent.duoTeams;
        }
        return currentDuoPairs(this);
    }

    // Equipos (parejas) en el orden de los resultados, hasta n. Sirve para clasificar a la final de Duos.
    _duoTeamsFrom(results, pairs, n) {
        const partner = new Map();
        pairs.forEach(([a, b]) => { partner.set(a, b); partner.set(b, a); });
        const out = [];
        const seen = new Set();
        for (const r of results) {
            if (out.length >= n) break;
            const b = partner.get(r.id);
            if (b === undefined || seen.has(r.id)) continue;
            seen.add(r.id); seen.add(b);
            out.push([r.id, b]);
        }
        return out;
    }

    // Duos: cada pareja es un "jugador" con la media de sus dos miembros; los dos suman lo mismo.
    _simulateDuosInstant(event, participants, config, form) {
        const ids = new Set(participants.map(p => p.id));
        const byId = new Map(participants.map(p => [p.id, p]));
        const teams = this._duoPairsFor(event)
            .filter(([a, b]) => ids.has(a) && ids.has(b))
            .map(([a, b], i) => {
                const pa = byId.get(a), pb = byId.get(b);
                const avg = k => ((pa[k] ?? 50) + (pb[k] ?? 50)) / 2;
                const stats = {};
                for (const k of Object.keys(pa.stats || {})) stats[k] = ((pa.stats[k] ?? 50) + (pb.stats?.[k] ?? 50)) / 2;
                return { id: `T${i}`, members: [pa, pb], nombre: `${pa.nombre} / ${pb.nombre}`, microGame: avg('microGame'), macroGame: avg('macroGame'), gameSens: avg('gameSens'), stats, spot: pa.duoSpot || pa.spot, spotStars: pa.prestige || {}, chem: chemistryOf(this, pa, pb) };
            });
        // Forma del día del dúo + química (0-6): un dúo que se entiende rinde más (hasta ~+4 de nivel)
        const teamForm = new Map(teams.map(t => [t.id, (form.get(t.members[0].id) + form.get(t.members[1].id)) / 2 + (t.chem - 2) * 1.0]));
        const acc = new Map(teams.map(t => [t.id, { points: 0, kills: 0, gamesPlayed: 0 }]));
        for (let g = 0; g < config.maxGames; g++) {
            // lobbies de 12 equipos (= 24 jugadores)
            fastSimMatch(teams, config.scoring, config.playersPerMatch / 2, teamForm).forEach((v, id) => {
                const a = acc.get(id);
                // Cada dúo eliminado son 2 jugadores: 2 kills (y sus puntos de kill)
                a.points += v.points + v.kills * (config.scoring.kill || 0); a.kills += v.kills * 2; a.gamesPlayed++;
            });
        }
        const ranked = teams.map(t => ({ t, a: acc.get(t.id) }))
            .sort((x, y) => y.a.points - x.a.points || y.a.kills - x.a.kills || Math.random() - 0.5);
        const results = [];
        ranked.forEach(({ t, a }, i) => t.members.forEach(m => results.push({ id: m.id, nombre: m.nombre, points: a.points, kills: a.kills, gamesPlayed: a.gamesPlayed, rank: i + 1 })));
        return results;
    }

    // Elimination Cup: cada partida reparte a los que quedan en lobbies de 20; en cada lobby salen los
    // peores de esa partida (perGame, y uno más cada stepMin minutos: una ronda son unos ELIM_ROUND_MIN),
    // sin bajar de 20. Los 20 que quedan juegan la última partida.
    _simulateEliminationInstant(participants, config, form) {
        const { finalSize, stepMin } = config.elimination;
        const ELIM_ROUND_MIN = 6; // (autobús + tormenta de una partida)
        const acc = new Map(participants.map(p => [p.id, { id: p.id, nombre: p.nombre, points: 0, kills: 0, gamesPlayed: 0 }]));
        const playLobby = (lobby) => {
            const res = fastSimMatch(lobby, config.scoring, lobby.length, form);
            res.forEach((v, id) => { const a = acc.get(id); a.points += v.points; a.kills += v.kills; a.gamesPlayed++; });
            return res;
        };
        let alive = [...participants];
        let game = 0;
        while (alive.length > finalSize) {
            game++;
            const perGame = config.elimination.perGame + (stepMin > 0 ? Math.floor((game - 1) * ELIM_ROUND_MIN / stepMin) : 0);
            const n = Math.max(1, Math.ceil(alive.length / config.playersPerMatch));
            const shuffled = [...alive].sort(() => Math.random() - 0.5);
            const lobbies = Array.from({ length: n }, () => []);
            shuffled.forEach((p, i) => lobbies[i % n].push(p));
            const candidates = [];
            for (const lobby of lobbies) {
                const res = playLobby(lobby);
                lobby.map(p => ({ p, pts: res.get(p.id)?.points ?? 0, kills: res.get(p.id)?.kills ?? 0 }))
                    .sort((x, y) => x.pts - y.pts || x.kills - y.kills || Math.random() - 0.5)
                    .slice(0, perGame)
                    .forEach(c => candidates.push(c));
            }
            const cut = Math.min(candidates.length, alive.length - finalSize);
            const out = new Set(candidates
                .sort((x, y) => x.pts - y.pts || x.kills - y.kills || Math.random() - 0.5)
                .slice(0, cut)
                .map(c => c.p.id));
            alive = alive.filter(p => !out.has(p.id));
        }
        playLobby(alive); // última partida: los que quedan
        return [...acc.values()]
            .sort((a, b) => b.points - a.points || b.kills - a.kills || Math.random() - 0.5)
            .map((r, i) => ({ ...r, rank: i + 1 }));
    }

    // --- Saltar días: avanza día a día hasta targetDay (día de la temporada), simulando los eventos que se
    // cruzan. El día destino NO se juega: si hoy hay evento queda pendiente. hooks: onStart/onEvent/onDay/onEnd.
    get isSkipping() { return !!this._skipTimer; }

    startSkipTo(targetDay, hooks = {}) {
        if (this._skipTimer) return false;
        if (this.state !== 'IDLE' && this.state !== 'EVENT_PENDING' && this.state !== 'ADVANCING') return false;
        if (this._advanceInterval) { clearInterval(this._advanceInterval); this._advanceInterval = null; }
        const target = Math.min(getSeasonDayCount(this.absoluteSeason), targetDay);
        if (target <= this.currentDay) return false;
        this._skipTarget = target;
        this._skipFrom = this.currentDay;
        this._skipFeed = [];
        this._skipHooks = hooks;
        this.state = 'SKIPPING';
        this._skipTimer = setInterval(() => this._skipTick(), 140);
        if (hooks.onStart) hooks.onStart();
        return true;
    }

    cancelSkip() {
        if (this._skipTimer) this._finishSkip(true);
    }

    _skipTick() {
        const h = this._skipHooks || {};
        // Eventos de hoy (el día de hoy ya no es el destino): se simulan
        const todays = this.calendar.filter(e => e.status === 'SCHEDULED' && dateEquals(e.date, this.currentDate));
        for (const ev of todays) {
            this._currentEventId = ev.id;
            this.postSpotMap(ev);
            const results = this.simulateEventInstant(ev);
            const human = this.human;
            const mine = human ? results.find(r => r.id === human.id) : null;
            const entry = {
                eventId: ev.id, name: ev.name, presetId: ev.presetId, dateString: dateToString(ev.date),
                total: resultRows(ev, results).length, winner: resultRows(ev, results)[0]?.nombre || '—', winnerId: results[0]?.id ?? null,
                human: !!human, myRank: mine ? mine.rank : null
            };
            this._skipFeed.push(entry);
            if (h.onEvent) h.onEvent(entry, ev);
        }
        this._currentEventId = null;
        // Un día más
        this.currentDate = addDays(this.currentDate, 1);
        this.currentDay++;
        this._dailySpotTick();
        saveCareerCheckpoint(this);
        if (h.onDay) h.onDay(this.currentDay, this._skipTarget);
        if (this.currentDay >= this._skipTarget) this._finishSkip(false);
    }

    _finishSkip(cancelled) {
        clearInterval(this._skipTimer);
        this._skipTimer = null;
        this.state = 'IDLE';
        this._checkNextTodayEvent(); // si hoy hay evento, queda pendiente de jugar
        saveCareerCheckpoint(this);
        const h = this._skipHooks || {};
        this._skipHooks = null;
        if (h.onEnd) h.onEnd({ cancelled });
    }

    // ¿Ya se conocen los participantes de este evento (los eventos de los que depende están terminados)?
    _eventDependenciesDone(event) {
        if (event.status === 'COMPLETED') return true;
        const done = (id) => this.calendar.find(e => e.id === id)?.status === 'COMPLETED';
        if (event.qualifiesFrom && !done(event.qualifiesFrom)) return false;
        if (event.dhHeat1Id && !(done(event.dhHeat1Id) && done(event.dhHeat2Id))) return false;
        const ids = event.fncsIds;
        if (ids) {
            const all = (arr) => arr.every(done);
            const semis = [ids.upper1, ids.lower1, ids.upper2, ids.lower2, ids.upper3, ids.lower3];
            switch (event.presetId) {
                case 'FNCS_UPPER1': case 'FNCS_LOWER1': return all(ids.r3);
                case 'FNCS_UPPER2': case 'FNCS_LOWER2': return done(ids.upper1) && done(ids.lower1);
                case 'FNCS_UPPER3_REBOOT': return done(ids.upper2) && done(ids.lower2);
                case 'FNCS_LOWER3': return done(ids.upper2) && done(ids.lower2) && done(ids.upper3);
                case 'FNCS_LCQ_OPEN': return all(semis);
                case 'FNCS_GRAND_FINALS': case 'FNCS_GRAND_FINALS_D1': return all(semis) && done(ids.lcqFinal);
            }
        }
        return true;
    }

    // Datos para el panel de información del calendario
    eventPanelInfo(event) {
        const cfg = this.presetConfig(event.presetId);
        const preset = TOURNAMENT_PRESETS[event.presetId];
        const completed = event.status === 'COMPLETED';
        const known = this._eventDependenciesDone(event);
        let participants = null, humanIn = null;
        if (completed && event.results) {
            participants = event.results.length;
            humanIn = this.human ? event.results.some(r => r.id === this.human.id) : null;
        } else if (known) {
            const parts = this.getEventParticipants(event);
            participants = parts.length;
            humanIn = this.human ? parts.some(p => p.isHuman) : null;
        }
        let cut = null;
        try { cut = cfg ? this.getEventCutoffInfo(event, cfg) : null; } catch (e) { cut = null; }
        const src = event.qualifiesFrom ? this.calendar.find(e => e.id === event.qualifiesFrom) : null;
        return { cfg, preset, completed, known, participants, humanIn, cut, src };
    }

    // --- Day advance animation ---

    startAdvancing() {
        if (this.state === 'EVENT_PENDING' || this.state === 'EVENT_RUNNING' || this.state === 'FAST_SIM') return;

        // Check if season is over
        if (this.calendar.every(e => e.status === 'COMPLETED')) {
            this.endSeason();
            renderCareerUI(this);
            return;
        }

        this.state = 'ADVANCING';
        this._notify();
        renderCareerUI(this);

        this._advanceInterval = setInterval(() => {
            this._advanceTick();
        }, 1000);
    }

    stopAdvancing() {
        if (this._advanceInterval) {
            clearInterval(this._advanceInterval);
            this._advanceInterval = null;
        }
        if (this.state === 'ADVANCING') {
            this.state = 'IDLE';
            this._notify();
            renderCareerUI(this);
        }
    }

    _advanceTick() {
        const seasonEnd = getSeasonEndDate(this.absoluteSeason);

        // Advance one day
        this.currentDate = addDays(this.currentDate, 1);
        this.currentDay++;
        this._dailySpotTick();
        saveCareerCheckpoint(this); // cada día: al salir/cerrar se vuelve exactamente a este día

        // Always animate the slide first
        this._updateDateDisplay();

        // Check if we passed the season end
        if (dateBefore(seasonEnd, this.currentDate)) {
            if (this._advanceInterval) {
                clearInterval(this._advanceInterval);
                this._advanceInterval = null;
            }
            setTimeout(() => {
                this.state = 'IDLE';
                this.endSeason();
                renderCareerUI(this);
            }, 450);
            return;
        }

        // Check if an event falls on this day
        const todayEv = this.todayEvent;
        if (todayEv) {
            if (this._advanceInterval) {
                clearInterval(this._advanceInterval);
                this._advanceInterval = null;
            }
            setTimeout(() => {
                this.state = 'EVENT_PENDING';
                this._currentEventId = todayEv.id;
                this._notify();
                renderCareerUI(this);
            }, 450);
            return;
        }
    }

    _updateDateDisplay() {
        const track = document.querySelector('.cal-strip-track');
        if (!track) return;

        // Build the new day that's entering from the right (offset +2 from new current)
        const newFarDate = addDays(this.currentDate, 2);
        const evts = this.calendar.filter(e => dateEquals(e.date, newFarDate));
        const dow = DAY_SHORT[dayOfWeek(newFarDate)];
        const evtDots = evts.map(e => {
            const preset = TOURNAMENT_PRESETS[e.presetId];
            const color = preset?.color || '#8b5cf6';
            const done = e.status === 'COMPLETED';
            return `<span class="cal-strip-dot${done ? ' cal-strip-dot-done' : ''}" style="background:${color}" title="${e.name}"></span>`;
        }).join('');

        const newDayHtml = `<div class="cal-strip-day" data-offset="3">
            <div class="cal-strip-dow">${dow}</div>
            <div class="cal-strip-num">${newFarDate.day}</div>
            <div class="cal-strip-month">${MONTH_SHORT[newFarDate.month - 1]}</div>
            <div class="cal-strip-dots">${evtDots}</div>
        </div>`;
        track.insertAdjacentHTML('beforeend', newDayHtml);

        // Slide left
        track.classList.add('cal-strip-slide');

        setTimeout(() => {
            track.classList.remove('cal-strip-slide');
            // Remove the first day (slid out)
            const first = track.querySelector('.cal-strip-day');
            if (first) first.remove();
            // Update offsets and today class
            track.querySelectorAll('.cal-strip-day').forEach((el, i) => {
                const off = i - 2;
                el.setAttribute('data-offset', off);
                el.classList.toggle('cal-strip-today', off === 0);
            });
        }, 400);
    }

    // --- Legacy advance (jump to next event) ---

    advanceToNextEvent() {
        const next = this.nextEvent || this.todayEvent;
        if (!next) {
            this.endSeason();
            return null;
        }
        const seasonStart = getSeasonStartDate(this.absoluteSeason);
        const target = dateToDayOfSeason(next.date, seasonStart);
        for (let d = this.currentDay + 1; d < target; d++) this._spotDay(next, target - d);
        this.currentDate = { ...next.date };
        this.currentDay = target;
        this.state = 'EVENT_PENDING';
        this._currentEventId = next.id;
        this._notify();
        return next;
    }

    // --- Event participants ---

    getEventParticipants(event) {
        // DreamHack heats: distribute equitably from Open results
        if (event.dhHeatNumber && event.qualifiesFrom) {
            const parent = this.calendar.find(e => e.id === event.qualifiesFrom);
            if (parent?.results) {
                const top = parent.results.slice(0, event.qualifyTop);
                const heatPlayers = top.filter((_, i) => (i % 2) === (event.dhHeatNumber === 1 ? 0 : 1));
                const ids = heatPlayers.map(r => r.id);
                return this.players.filter(p => ids.includes(p.id));
            }
        }

        // DreamHack final: top 8 (10 con lobbies de 20) de cada heat
        if (event.dhHeat1Id && event.dhHeat2Id) {
            const h1 = this.calendar.find(e => e.id === event.dhHeat1Id);
            const h2 = this.calendar.find(e => e.id === event.dhHeat2Id);
            const ids = [];
            const heatTop = this.format.dhHeatTop;
            if (h1?.results) ids.push(...h1.results.slice(0, heatTop).map(r => r.id));
            if (h2?.results) ids.push(...h2.results.slice(0, heatTop).map(r => r.id));
            return this.players.filter(p => ids.includes(p.id));
        }

        // Duos: juegan las parejas fijas de la temporada; la final, solo los equipos clasificados
        if (TOURNAMENT_PRESETS[event.presetId]?.isDuos) {
            const pairs = this._duoPairsFor(event);
            let ids;
            if (event.qualifiesFrom) {
                const parent = this.calendar.find(e => e.id === event.qualifiesFrom);
                ids = this._duoTeamsFrom(parent?.results || [], pairs, event.qualifyTop).flat();
            } else {
                ids = pairs.flat();
            }
            return this.players.filter(p => ids.includes(p.id));
        }

        // FNCS bracket resolution
        if (event.fncsPhase === 'SEMI' || event.fncsPhase === 'LCQ' || event.fncsPhase === 'GRAND_FINALS') {
            return this._getFncsParticipants(event);
        }

        // Standard qualification
        if (event.qualifiesFrom) {
            const parentEvent = this.calendar.find(e => e.id === event.qualifiesFrom);
            if (parentEvent?.results) {
                const qualifiedIds = parentEvent.results
                    .slice(0, event.qualifyTop)
                    .map(r => r.id);
                return this.players.filter(p => qualifiedIds.includes(p.id));
            }
        }
        return [...this.players];
    }

    _getFncsParticipants(event) {
        const ids = event.fncsIds;
        if (!ids) return [...this.players];
        const getResults = (evtId) => this.calendar.find(e => e.id === evtId)?.results || [];
        const grandsQualified = this._fncsGrandsQualified || [];
        const F = this.format;

        if (event.fncsBracket === 'UPPER1') {
            // Top players from R3 cumulative: fill 16 (20) for upper bracket
            const cumulativeIds = this._getFncsCumulativeUpper(ids);
            return this.players.filter(p => cumulativeIds.includes(p.id)).slice(0, F.u1Size);
        }
        if (event.fncsBracket === 'LOWER1') {
            const grandsIds = this._getPreBracketGrandsIds(ids);
            const upperIds = new Set(this._getFncsCumulativeUpper(ids));
            const cumulative = this._getFncsCumulativeRanking(ids);
            const lowerIds = cumulative.filter(id => !grandsIds.has(id) && !upperIds.has(id)).slice(0, F.l1Size);
            return this.players.filter(p => lowerIds.includes(p.id));
        }
        if (event.fncsBracket === 'UPPER2') {
            const u1 = getResults(ids.upper1);
            const l1 = getResults(ids.lower1);
            const fromU1 = u1.slice(F.u1Gf, F.u1Gf + F.u1ToU2).map(r => r.id); // #2-13 (#3-17 con 20)
            const fromL1 = l1.slice(0, F.l1ToU2).map(r => r.id); // #1-4 (#1-5)
            const combined = [...fromU1, ...fromL1].slice(0, F.L);
            return this.players.filter(p => combined.includes(p.id));
        }
        if (event.fncsBracket === 'LOWER2') {
            const u1 = getResults(ids.upper1);
            const l1 = getResults(ids.lower1);
            const fromU1 = u1.slice(F.u1Gf + F.u1ToU2, F.u1Size).map(r => r.id); // #14-16 (#18-20)
            const fromL1 = l1.slice(F.l1ToU2, F.l1Size).map(r => r.id); // #5-32 (#6-40)
            const combined = [...fromU1, ...fromL1];
            return this.players.filter(p => combined.includes(p.id));
        }
        if (event.fncsBracket === 'UPPER3') {
            const u2 = getResults(ids.upper2);
            const l2 = getResults(ids.lower2);
            const fromU2 = u2.slice(F.u2Gf, F.u2Gf + F.u2ToU3).map(r => r.id); // #2-13 (#3-17)
            const fromL2 = l2.slice(0, F.l2ToU3).map(r => r.id); // #1-4 (#1-5)
            const combined = [...fromU2, ...fromL2].slice(0, F.L);
            return this.players.filter(p => combined.includes(p.id));
        }
        if (event.fncsBracket === 'LOWER3') {
            // OJO: los #14-16 de Upper 1 NO entran aquí — ya se resolvieron el Día 2 (caen a
            // Lower 2, ver más arriba), así que traerlos de vuelta con su resultado de Upper 1
            // (del Día 1) sería duplicar gente y ademas ignorar lo que hicieron en Lower 2.
            const u2 = getResults(ids.upper2);
            const u3 = getResults(ids.upper3);
            const l2 = getResults(ids.lower2);
            const fromU2 = u2.slice(F.u2Gf + F.u2ToU3, F.L).map(r => r.id); // #14-16 (#18-20) de Upper 2 (bajan directos, se saltan Lower 2)
            const fromL2 = l2.slice(F.l2ToU3, F.l2ToU3 + F.l2ToL3).map(r => r.id); // #5-9 (#6-11) de Lower 2
            const fromU3 = u3.slice(F.u3Gf, F.u3Gf + F.u3ToL3).map(r => r.id); // #6-13 (#7-17) de Upper 3 (no clasifican directos, pero tampoco quedan eliminados)
            const combined = [...fromU2, ...fromL2, ...fromU3];
            return this.players.filter(p => combined.includes(p.id));
        }
        if (event.presetId === 'FNCS_LCQ_OPEN') {
            // El LCQ es la "última oportunidad" para quien AÚN no tiene plaza en Grand
            // Finals — quien ya la aseguró (ganadores semanales de R3, top 2 del acumulado,
            // ganadores de Upper 1/2, top 5 de Upper 3 y top 2 de Lower 3) no compite aquí.
            const grandsIds = new Set(this._collectGrandsQualified(ids));
            return this.players.filter(p => !grandsIds.has(p.id));
        }
        if (event.presetId === 'FNCS_LCQ_FINAL') {
            // Antes esto no se aplicaba nunca: getEventParticipants() enruta las fases LCQ a
            // _getFncsParticipants(), que no tenía caso para LCQ Final, así que qualifiesFrom/
            // qualifyTop (definidos en el calendario) se ignoraban y pasaba TODO el roster del
            // Open a la Final en vez de solo el Top 16.
            const grandsIds = new Set(this._collectGrandsQualified(ids));
            const openResults = getResults(ids.lcqOpen).filter(r => !grandsIds.has(r.id));
            const topIds = openResults.slice(0, event.qualifyTop || F.lcqTop).map(r => r.id);
            return this.players.filter(p => topIds.includes(p.id));
        }
        if (event.gfDay === 2) {
            // Día 2: los mismos del Día 1
            const day1 = this.calendar.find(e => e.id === event.qualifiesFrom);
            if (day1?.status === 'COMPLETED' && day1.results) {
                const inDay1 = new Set(day1.results.map(r => r.id));
                return this.players.filter(p => inDay1.has(p.id));
            }
        }
        if (event.fncsPhase === 'GRAND_FINALS') {
            // Collect all grands qualifiers from brackets
            const qualified = this._collectGrandsQualified(ids);
            // Add LCQ top 2
            const lcqResults = getResults(ids.lcqFinal);
            if (lcqResults.length >= 2) {
                qualified.push(lcqResults[0].id, lcqResults[1].id);
            }
            const unique = [...new Set(qualified)].slice(0, F.L);
            return this.players.filter(p => unique.includes(p.id));
        }

        return [...this.players];
    }

    _collectGrandsQualified(ids) {
        const getResults = (evtId) => this.calendar.find(e => e.id === evtId)?.results || [];
        const qualified = [];
        const alreadyIn = new Set();

        // Phase 1: R3 winners (top 1 each week) → Grands
        for (const r3Id of ids.r3) {
            const r = getResults(r3Id);
            if (r.length > 0 && !alreadyIn.has(r[0].id)) {
                qualified.push(r[0].id);
                alreadyIn.add(r[0].id);
            }
        }

        // Phase 2: Cumulative top 2 (excluding weekly winners) → Grands
        const cumulative = this._getFncsCumulativeRanking(ids);
        for (const id of cumulative) {
            if (!alreadyIn.has(id) && qualified.length < this.format.direct) {
                qualified.push(id);
                alreadyIn.add(id);
            }
        }

        // Phase 3: Bracket winners (from semi-finals)
        const F = this.format;
        const u1 = getResults(ids.upper1);
        for (const r of u1.slice(0, F.u1Gf)) { if (!alreadyIn.has(r.id)) { qualified.push(r.id); alreadyIn.add(r.id); } }

        const u2 = getResults(ids.upper2);
        for (const r of u2.slice(0, F.u2Gf)) { if (!alreadyIn.has(r.id)) { qualified.push(r.id); alreadyIn.add(r.id); } }

        const u3 = getResults(ids.upper3);
        for (const r of u3.slice(0, F.u3Gf)) {
            if (!alreadyIn.has(r.id)) { qualified.push(r.id); alreadyIn.add(r.id); }
        }

        const l3 = getResults(ids.lower3);
        for (const r of l3.slice(0, F.l3Gf)) {
            if (!alreadyIn.has(r.id)) { qualified.push(r.id); alreadyIn.add(r.id); }
        }

        return qualified;
    }

    // Returns IDs for Grands from qualifiers only (pre-brackets)
    _getPreBracketGrandsIds(ids) {
        const getResults = (evtId) => this.calendar.find(e => e.id === evtId)?.results || [];
        const grandsIds = new Set();

        // Weekly R3 winners
        for (const r3Id of ids.r3) {
            const r = getResults(r3Id);
            if (r.length > 0) grandsIds.add(r[0].id);
        }

        // Cumulative top (excluding weekly winners) hasta completar las 5 plazas directas.
        // Debe coincidir con la Fase 2 de _collectGrandsQualified: antes aquí se añadían siempre 2,
        // y si un mismo jugador ganaba varias semanas (menos de 3 ganadores distintos) la 3ª plaza
        // directa de la tabla acumulativa jugaba además Upper 1 y entraba dos veces en la cuenta
        // de la Grand Finals (que se quedaba en 15 jugadores en vez de 16).
        const cumulative = this._getFncsCumulativeRanking(ids);
        for (const id of cumulative) {
            if (grandsIds.size >= this.format.direct) break;
            if (!grandsIds.has(id)) grandsIds.add(id);
        }

        return grandsIds;
    }

    // Upper 1 = Top 16 de la tabla acumulativa (excluyendo a quien ya está en Grands).
    _getFncsCumulativeUpper(ids) {
        const grandsIds = this._getPreBracketGrandsIds(ids);
        const cumulative = this._getFncsCumulativeRanking(ids);
        return cumulative.filter(id => !grandsIds.has(id)).slice(0, this.format.u1Size);
    }

    // Tabla acumulativa "de verdad": para cada una de las 3 semanas de clasificatorios,
    // cada jugador se queda con los Series Points de la fase MÁS ALTA a la que llegó esa
    // semana (R1/R2/R3, ver SERIES_POINTS en tournament-presets.js — el mismo sistema que ya
    // usa la pestaña "Tabla Acumulativa" del leaderboard extendido). Antes esto solo sumaba
    // puntos de R3 (top 16 de 3 semanas = 48 huecos como mucho, y con jugadores repitiendo en
    // R3 varias semanas el pool real solía quedarse muy por debajo), dejando a Lower 1 con muy
    // pocos jugadores en vez de los 32 que le corresponden. Al usar TODO el campo de R1
    // (roster completo) el pool ya no se queda corto.
    _getFncsCumulativeRanking(ids) {
        const getResults = (evtId) => this.calendar.find(e => e.id === evtId)?.results || [];
        const pointsMap = {};

        const weekCount = ids.r3.length;
        for (let w = 0; w < weekCount; w++) {
            const weekBest = {};
            const phases = [
                { phase: 'R1', results: ids.r1 ? getResults(ids.r1[w]) : [] },
                { phase: 'R2', results: ids.r2 ? getResults(ids.r2[w]) : [] },
                { phase: 'R3', results: getResults(ids.r3[w]) }
            ];
            for (const { phase, results } of phases) {
                for (const r of results) {
                    const pts = calculateSeriesPoints(phase, r.rank, this.lobbySize);
                    if (weekBest[r.id] === undefined || pts > weekBest[r.id]) weekBest[r.id] = pts;
                }
            }
            for (const [id, pts] of Object.entries(weekBest)) {
                pointsMap[id] = (pointsMap[id] || 0) + pts;
            }
        }

        // Weekly R3 winners go to Grands, exclude from this ranking
        const weeklyWinners = new Set();
        for (const r3Id of ids.r3) {
            const results = getResults(r3Id);
            if (results.length > 0) weeklyWinners.add(results[0].id);
        }

        return Object.entries(pointsMap)
            .filter(([id]) => !weeklyWinners.has(parseInt(id)))
            .sort((a, b) => b[1] - a[1])
            .map(([id]) => parseInt(id));
    }

    // Old name kept as alias for compatibility
    _getFncsCumulativeAll(ids) {
        return this._getFncsCumulativeRanking(ids);
    }

    // --- Corte (clasificación) de un evento ---
    //
    // Las rondas simples (Cash Cup Open→Final, FNCS R1→R2→R3, LCQ Open→LCQ Final)
    // enlazan con la siguiente ronda mediante "qualifiesFrom", así que su nombre
    // (incluido el número de semana/edición) se resuelve solo.
    //
    // Las rondas de bracket (semifinales FNCS, LCQ Final, Heats de DreamHack) no usan
    // ese enlace porque su clasificación se calcula con reglas propias
    // (ver _getFncsParticipants/_collectGrandsQualified), así que aquí se les da
    // una etiqueta explícita para que el corte no muestre el genérico "siguiente ronda".
    getEventCutoffInfo(event, config) {
        if (!config?.cutoff?.enabled) return { top: 0, label: '' };
        // Las overrides tienen prioridad: cubren tanto los casos sin enlace (brackets, LCQ
        // Final) como los casos donde el enlace "qualifiesFrom" existe pero es ambiguo
        // (el Open de DreamHack enlaza con AMBOS Heats; find() solo devolvería el primero).
        const override = CUTOFF_LABEL_OVERRIDES[event.presetId];
        if (override) {
            // Flechitas de dirección SOLO en los brackets de semifinales (Upper/Lower 1-3):
            // ↑ = sigue vivo/sube de bracket, ↓ = desciende de bracket o queda eliminado.
            const isBracket = !!event.fncsBracket;
            const extraTiers = fncsCutoffTiers(this.format)[event.presetId];
            const tiers = extraTiers ? { ...extraTiers } : {};
            if (isBracket) {
                if (tiers.ascend2Label) tiers.ascend2Label = `↑ ${tiers.ascend2Label}`;
                if (tiers.descendLabel) tiers.descendLabel = `↓ ${tiers.descendLabel}`;
            }
            return { top: config.cutoff.top || 0, label: isBracket ? `↑ ${override}` : override, ...tiers };
        }
        const childEvent = this.calendar.find(e => e.qualifiesFrom === event.id);
        return {
            top: childEvent?.qualifyTop || config.cutoff.top || 0,
            label: childEvent ? childEvent.name : ''
        };
    }

    // --- Start full event (launches game-ui) ---

    startEvent() {
        const event = this.currentEvent;
        if (!event) return null;

        this.state = 'EVENT_RUNNING';
        this.postSpotMap(event); // foto de los spots justo antes de empezar
        const participants = this.getEventParticipants(event);
        const config0 = this.presetConfig(event.presetId);

        const playerDataList = participants.map(p => ({
            id: p.id,
            nombre: p.nombre,
            microGame: p.microGame,
            macroGame: p.macroGame,
            gameSens: p.gameSens,
            stats: p.stats ? { ...p.stats } : null,
            // En directo, el usuario (id HUMAN_ID → Simulation lo trata como humano) cae según su
            // preferencia del modo Jugar: null = salta a mano; si no, cae solo en ese spot.
            spot: p.isHuman ? resolveHumanSpot(p.spot) : (config0?.isDuos ? (p.duoSpot || p.spot) : p.spot),
            spotStars: { ...(p.prestige || {}) } // memoria de cada spot (preparación en partida)
        }));

        const config = this.presetConfig(event.presetId);
        if (!config) return null;

        const menuUI = document.getElementById('menu-ui');
        const careerUI = document.getElementById('career-ui');
        if (menuUI) menuUI.style.display = 'none';
        if (careerUI) careerUI.style.display = 'none';

        if (typeof window.launchTournament === 'function') {
            const launchConfig = { ...config };
            if (playerDataList.length <= config.playersPerMatch || config.elimination) {
                launchConfig.maxTime = 0; // (Elimination: sin límite de tiempo)
            } else {
                launchConfig.maxTime = (config.maxTime || 0) + CAREER_MULTI_LOBBY_EXTRA_MIN;
            }
            const cutoffInfo = this.getEventCutoffInfo(event, config);
            if (cutoffInfo.label) {
                launchConfig.cutoff = { ...launchConfig.cutoff, ascend1Label: cutoffInfo.label };
                // Tramos extra (ver FNCS_CUTOFF_TIERS): en Upper 1/2 hay una segunda barra real
                // (quién se mantiene arriba vs. quién desciende) que antes no se mostraba.
                if (cutoffInfo.ascend2Top) {
                    launchConfig.cutoff.ascend2Enabled = true;
                    launchConfig.cutoff.ascend2Top = cutoffInfo.ascend2Top;
                    launchConfig.cutoff.ascend2Label = cutoffInfo.ascend2Label || 'Ascenso 2';
                }
                if (cutoffInfo.descendFrom) {
                    launchConfig.cutoff.descendEnabled = true;
                    launchConfig.cutoff.descendFrom = cutoffInfo.descendFrom;
                    launchConfig.cutoff.descendLabel = cutoffInfo.descendLabel || 'Descenso';
                }
            }
            // Marca el torneo como perteneciente a este evento de Carrera: así main.js sabe
            // que al terminar (o al pulsar "Volver") debe resolverlo aquí, no en el menú.
            launchConfig.careerEvent = { id: event.id };
            if (event.gfDay) {
                // Grand Finals en dos días: el Día 2 sigue con lo del Día 1 (main.js aplica carry)
                launchConfig.totalGames = GF_GAMES;
                const carry = this._gfCarry(event);
                if (carry) {
                    launchConfig.carry = carry;
                    launchConfig.maxGames = config.maxGames + Math.max(...Object.values(carry.players).map(p => p.gamesPlayed));
                }
            }
            if (config.isDuos) {
                const inEvent = new Set(playerDataList.map(p => p.id));
                launchConfig.duoPairs = this._duoPairsFor(event)
                    .filter(([a, b]) => inEvent.has(a) && inEvent.has(b))
                    .map(([a, b]) => {
                        const pa = this.players.find(p => p.id === a), pb = this.players.find(p => p.id === b);
                        // chem (0-6): química del dúo, para que la IA se entienda mejor en partida
                        return { player1Id: a, player2Id: b, spot: pa?.duoSpot || pa?.spot, chem: pa && pb ? Math.round(chemistryOf(this, pa, pb) * 10) / 10 : 0 };
                    });
            }
            window.launchTournament(playerDataList, launchConfig);
        }

        return event;
    }

    // --- Fast simulation ---

    fastSimulateEvent(event) {
        if (!event) return;
        // Duos y Elimination no tienen la vista de partidas en ritmo rápido: se simulan de una vez
        const quick = this.presetConfig(event.presetId);
        if (quick?.isDuos || quick?.elimination) {
            this._currentEventId = event.id;
            this.postSpotMap(event);
            this.simulateEventInstant(event);
            this._currentEventId = null;
            if (!this._checkNextTodayEvent()) this.state = 'IDLE';
            saveCareerCheckpoint(this);
            this._notify();
            // Sin pantalla de simulación: hay que repintar (si no, sigue saliendo el evento ya jugado
            // con «Jugar» activo pero sin hacer nada) y enseñar los resultados
            renderCareerUI(this);
            showEventResults(event);
            return;
        }

        this.state = 'FAST_SIM';
        this._notify();

        this.postSpotMap(event);
        const participants = this.getEventParticipants(event);
        const preset = TOURNAMENT_PRESETS[event.presetId];
        const config = this.presetConfig(event.presetId);
        if (!config || !preset) return;

        const playerDataList = participants.map(p => ({
            id: p.id, nombre: p.nombre,
            microGame: p.microGame, macroGame: p.macroGame,
            gameSens: p.gameSens, spot: p.spot,
            stats: p.stats ? { ...p.stats } : null,
            know: spotFamiliarity(starsIn(p, p.spot)) // 0,3-1: cuánto se sabe su spot
        }));

        const scoring = config.scoring;
        const playersPerMatch = config.playersPerMatch;
        // Grand Finals, Día 2: cada uno sigue con lo que hizo el Día 1
        const carry = this._gfCarry(event);
        const maxGames = config.maxGames + (carry ? Math.max(...Object.values(carry.players).map(p => p.gamesPlayed)) : 0);
        const singleLobby = playerDataList.length <= playersPerMatch;
        // 30 s de simulación rápida equivalen a 25 min de torneo; se suman los minutos extra de la Carrera
        const SIM_DURATION = singleLobby ? Infinity : Math.round(30000 * ((config.maxTime || 35) + CAREER_MULTI_LOBBY_EXTRA_MIN) / 25);
        const MATCH_DURATION = 5000;
        const TICK = 100;

        // Player tournament state
        const pState = new Map();
        playerDataList.forEach(p => {
            pState.set(p.id, { ...p, gamesPlayed: 0, totalPoints: 0, totalKills: 0, ...(event.gfDay ? newGfPlayer(p, carry) : {}), inMatch: false });
        });

        // Queue (shuffled)
        const queue = playerDataList.map(p => p.id).sort(() => Math.random() - 0.5);
        const activeMatches = [];
        let matchCounter = carry?.matchCount || 0;
        let totalMatchesCreated = 0;
        const simStart = Date.now();
        let noMoreMatches = false;

        // Cutoff info for the leaderboard divider (puede traer hasta 3 tramos: ver FNCS_CUTOFF_TIERS)
        const cutoffInfo = this.getEventCutoffInfo(event, config);
        const cutoffTop = cutoffInfo.top, cutoffLabel = cutoffInfo.label;

        _showFastSimOverlayLive(event.name);

        console.log(`%c══════════════════════════════════════════`, 'color:#8b5cf6;font-weight:bold');
        console.log(`%c  ⚡ SIMULACION RAPIDA — ${event.name}`, 'color:#8b5cf6;font-weight:bold;font-size:14px');
        console.log(`%c  Max ${maxGames} partidas/jugador · ${playerDataList.length} jugadores · ${playersPerMatch} jug/lobby · 30s`, 'color:#a78bfa');
        console.log(`%c══════════════════════════════════════════`, 'color:#8b5cf6;font-weight:bold');

        // --- Fast Match logic ---
        function createMatch() {
            const count = Math.min(queue.length, playersPerMatch);
            const matchPlayers = [];
            for (let i = 0; i < count; i++) {
                const id = queue.shift();
                const ps = pState.get(id);
                ps.gamesPlayed++;
                ps.inMatch = true;
                matchPlayers.push(ps);
            }
            matchCounter++;
            totalMatchesCreated++;
            const m = {
                id: matchCounter,
                alive: matchPlayers.map(p => ({ ...p, matchKills: 0 })),
                eliminated: [],
                kills: new Map(),
                startTime: Date.now(),
                finished: false,
                winnerLogged: false
            };
            matchPlayers.forEach(p => m.kills.set(p.id, 0));
            activeMatches.push(m);

            const elapsed = ((Date.now() - simStart) / 1000).toFixed(1);
            console.log(`%c[${elapsed}s] Partida #${m.id} — ${count} jugadores en lobby`, 'color:#60a5fa;font-weight:bold');
        }

        function tickMatch(m) {
            if (m.finished) return;
            const elapsed = Date.now() - m.startTime;
            const progress = Math.min(elapsed / MATCH_DURATION, 1);

            if (m.alive.length <= 1 || progress >= 1) {
                finishMatch(m);
                return;
            }

            // Kill probability curve: most deaths at seconds 3-5
            let killChance;
            if (progress < 0.2) killChance = 0.10;
            else if (progress < 0.4) killChance = 0.12;
            else if (progress < 0.6) killChance = 0.22;
            else if (progress < 0.8) killChance = 0.40;
            else killChance = 0.55;

            // Force kills near end
            if (progress > 0.85 && m.alive.length > 4) killChance = 0.65;
            if (progress > 0.92 && m.alive.length > 2) killChance = 0.85;

            if (Math.random() < killChance && m.alive.length > 1) {
                doKill(m);
            }
        }

        function doKill(m) {
            const progress = Math.min((Date.now() - m.startTime) / MATCH_DURATION, 1);

            // MacroGame dodge: smart players avoid fights early/mid
            const vulnerable = m.alive.filter(p => {
                if (progress > 0.7) return true;
                const dodgeChance = (p.macroGame / 100) * 0.4 * (1 - progress);
                return Math.random() > dodgeChance;
            });
            if (vulnerable.length < 2) return;

            // Killer selection: skill is a small edge, randomness dominates
            // A 100-skill player vs 50-skill: ~30 vs ~15 base, but random adds 0-80
            const killerWeights = vulnerable.map(p => {
                const base = p.microGame * 0.15 + p.gameSens * 0.1 + p.macroGame * 0.05;
                return base + Math.random() * 80;
            });
            const killerIdx = killerWeights.indexOf(Math.max(...killerWeights));
            const killer = vulnerable[killerIdx];

            // Victim selection: low skill = slightly more likely, but very noisy
            const candidates = vulnerable.filter((_, i) => i !== killerIdx);
            const victimWeights = candidates.map(p => {
                // (saberse el spot = mejor loot y materiales: algo menos expuesto)
                const skill = p.microGame * 0.15 + p.gameSens * 0.1 + p.macroGame * 0.15 + ((p.know ?? 0.65) - 0.65) * 12;
                return Math.max(10, 60 - skill + Math.random() * 80);
            });
            const totalW = victimWeights.reduce((a, b) => a + b, 0);
            let r = Math.random() * totalW;
            let victimIdx = 0;
            for (let i = 0; i < victimWeights.length; i++) {
                r -= victimWeights[i];
                if (r <= 0) { victimIdx = i; break; }
            }
            const victim = candidates[victimIdx];

            // Record kill
            killer.matchKills++;
            m.kills.set(killer.id, (m.kills.get(killer.id) || 0) + 1);

            // Eliminate victim
            const placement = m.alive.length;
            m.alive = m.alive.filter(p => p.id !== victim.id);
            m.eliminated.push({ ...victim, placement });

            // Award placement points
            const placementPts = scoring.placements[placement] || 0;
            const ps = pState.get(victim.id);
            ps.totalPoints += placementPts;
            ps.inMatch = false;

            // Return to queue if under max games
            if (ps.gamesPlayed < maxGames) {
                queue.push(victim.id);
            }

            const elapsed = ((Date.now() - simStart) / 1000).toFixed(1);
            console.log(`%c[${elapsed}s] #${m.id}  ${killer.nombre} eliminó a ${victim.nombre} (${m.alive.length} vivos)`, 'color:#94a3b8');
        }

        function finishMatch(m) {
            if (m.finished) return;
            m.finished = true;

            // Force-eliminate remaining alive except winner
            while (m.alive.length > 1) {
                doKill(m);
            }

            const winner = m.alive[0];
            if (winner) {
                // Winner gets 1st placement
                const placementPts = scoring.placements[1] || 0;
                const killPts = winner.matchKills * scoring.kill;
                const ps = pState.get(winner.id);
                ps.totalPoints += placementPts + killPts;
                ps.totalKills += winner.matchKills;
                if (event.gfDay) gfAddGame(ps, { matchId: m.id, rank: 1, kills: winner.matchKills, points: placementPts + killPts });
                ps.inMatch = false;
                if (ps.gamesPlayed < maxGames) queue.push(winner.id);
            }

            // Award kill points to all eliminated players
            m.eliminated.forEach(e => {
                const ps = pState.get(e.id);
                const kills = m.kills.get(e.id) || 0;
                ps.totalKills += kills;
                ps.totalPoints += kills * scoring.kill;
                if (event.gfDay) gfAddGame(ps, { matchId: m.id, rank: e.placement, kills, points: (scoring.placements[e.placement] || 0) + kills * scoring.kill });
            });

            const elapsed = ((Date.now() - simStart) / 1000).toFixed(1);
            if (winner) {
                console.log(`%c[${elapsed}s] #${m.id}  🏆 Victoria: ${winner.nombre} — ${winner.matchKills} kills`, 'color:#10b981;font-weight:bold');
            }
        }

        // --- Main tick loop ---
        const career = this;
        const tickLoop = setInterval(() => {
            const now = Date.now();
            const simElapsed = now - simStart;

            if (simElapsed >= SIM_DURATION) noMoreMatches = true;

            // Single lobby: stop when all players hit maxGames
            if (singleLobby && !noMoreMatches) {
                const allMaxed = [...pState.values()].every(p => p.gamesPlayed >= maxGames);
                if (allMaxed) noMoreMatches = true;
            }

            // Create matches when enough players in queue
            if (!noMoreMatches) {
                while (queue.length >= playersPerMatch) {
                    createMatch();
                }
            }

            // Tick all active matches
            activeMatches.forEach(m => tickMatch(m));

            // Update overlay every 3 ticks (~300ms)
            if (Math.floor(simElapsed / TICK) % 3 === 0) {
                const standings = [...pState.values()]
                    .sort((a, b) => b.totalPoints - a.totalPoints || b.totalKills - a.totalKills);
                const activeCount = activeMatches.filter(m => !m.finished).length;
                const pctVal = singleLobby
                    ? Math.round((Math.max(...[...pState.values()].map(p => p.gamesPlayed)) / maxGames) * 100)
                    : Math.min(100, Math.round((simElapsed / SIM_DURATION) * 100));
                _updateFastSimOverlayLive(simElapsed, singleLobby ? 0 : SIM_DURATION, activeCount, queue.length, totalMatchesCreated, standings, pctVal, false, cutoffInfo);
            }

            // Check completion: time/games up + all active matches finished
            const allDone = activeMatches.every(m => m.finished);
            if (noMoreMatches && allDone) {
                clearInterval(tickLoop);
                finishTournament();
            }
        }, TICK);

        const finishTournament = () => {
            const results = [...pState.values()]
                .sort(event.gfDay ? gfCompare : (a, b) => b.totalPoints - a.totalPoints || b.totalKills - a.totalKills)
                .map((r, i) => ({ id: r.id, nombre: r.nombre, points: r.totalPoints, kills: r.totalKills, rank: i + 1, gamesPlayed: r.gamesPlayed }));

            event.results = results;
            event.status = 'COMPLETED';
            career._gfClose(event, [...pState.values()]);

            career.applyEventResults(event, results);

            console.log(`%c\n══════════════════════════════════════════`, 'color:#10b981;font-weight:bold');
            console.log(`%c  🏁 RESULTADOS FINALES — ${event.name}`, 'color:#10b981;font-weight:bold;font-size:13px');
            console.log(`%c  ${totalMatchesCreated} partidas creadas`, 'color:#10b981');
            console.log(`%c══════════════════════════════════════════`, 'color:#10b981;font-weight:bold');
            results.slice(0, 10).forEach(r => {
                const medal = r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : r.rank === 3 ? '🥉' : `#${r.rank}`;
                console.log(`%c  ${medal} ${r.nombre} — ${r.points} pts · ${r.kills} kills · ${r.gamesPlayed} partidas`, r.rank <= 3 ? 'color:#fbbf24;font-weight:bold' : 'color:#94a3b8');
            });
            if (results.length > 10) console.log(`%c  ... y ${results.length - 10} jugadores mas`, 'color:#64748b');

            career._currentEventId = null;
            if (!career._checkNextTodayEvent()) {
                career.state = 'IDLE';
            }
            saveCareerCheckpoint(career); // el resultado ya cuenta aunque se cierre sin pulsar "Cerrar"

            const finalStandings = results.map(r => ({ id: r.id, nombre: r.nombre, points: r.points, kills: r.kills }));
            _updateFastSimOverlayLive(SIM_DURATION, SIM_DURATION, 0, 0, totalMatchesCreated, finalStandings, 100, true, cutoffInfo);
            _showFastSimCloseButton(() => {
                _hideFastSimOverlay();
                renderCareerUI(career);
            });
        };
    }

    // --- Event completion (from full sim) ---

    onEventComplete(sim, event) {
        // Mismos criterios de desempate que la clasificación en vivo (ver main.js
        // comparePlayersByRank): puntos, victorias, media de kills, media de posición, media
        // de puntos, kills, menos partidas, menor OVR y por último aleatorio (estable).
        const comparator = typeof window.comparePlayersByRank === 'function'
            ? window.comparePlayersByRank
            : (a, b) => (b.totalPoints || 0) - (a.totalPoints || 0) || (b.totalKills || 0) - (a.totalKills || 0);
        let results;
        if (sim.isDuos && sim.teams?.length) {
            // Duos: puntúa el dúo. Los dos comparten puesto, puntos y kills del equipo.
            const teams = [...sim.teams].sort((a, b) => (b.totalPoints || 0) - (a.totalPoints || 0) || (b.totalKills || 0) - (a.totalKills || 0) || (b.totalWins || 0) - (a.totalWins || 0));
            results = [];
            teams.forEach((t, i) => [t.player1, t.player2].forEach(p => {
                if (p) results.push({ id: p.id, nombre: p.nombre, rank: i + 1, points: t.totalPoints || 0, kills: t.totalKills || 0 });
            }));
        } else results = [...sim.allPlayers].sort(comparator).map((p, i) => ({
            id: p.id,
            nombre: p.nombre,
            rank: i + 1,
            points: p.totalPoints || 0,
            kills: p.totalKills || 0
        }));

        event.results = results;
        event.status = 'COMPLETED';
        if (event.gfDay) this._gfClose(event, sim.allPlayers, { matchCount: sim.matchIdCounter, killLog: sim.killLog, matchParticipants: sim.matchParticipants, deathHeatmap: sim.deathHeatmap });

        // Cambios de spot que hicieron los jugadores durante el torneo (solo valieron para ese torneo),
        // y cómo les fue en cada spot probado: la carrera lo recuerda
        rememberTournamentMoves(this, sim);
        if (sim.spotMoveLog && sim.spotMoveLog.length) {
            this.addBulletin({ type: 'spotMoves', kind: 'torneo', eventName: event.name, moves: sim.spotMoveLog.map(m => ({ ...m })) });
        }

        this.applyEventResults(event, results);

        this._currentEventId = null;
        if (!this._checkNextTodayEvent()) {
            this.state = 'IDLE';
        }
        saveCareerCheckpoint(this); // sin esperar a que se pinte la pantalla

        setTimeout(() => {
            this.showCareerScreen();
        }, 500);
    }

    // --- Season end ---

    endSeason() {
        this.recomputeAllPR();

        // Campeón de la temporada: el ganador de la Grand Finals si se completó.
        const gfEvent = this.calendar.find(e => isGrandFinal(e) && e.status === 'COMPLETED');
        const champion = gfEvent?.results?.[0]
            ? { id: gfEvent.results[0].id, nombre: gfEvent.results[0].nombre }
            : null;

        this.seasonHistory.push({
            absoluteSeason: this.absoluteSeason,
            info: { ...this.info },
            champion,
            finalStandings: this.prLeaderboard.map((p, i) => ({
                rank: i + 1, id: p.id, nombre: p.nombre, prPoints: p.prPoints,
                kills: p.totalCareerKills, points: p.totalCareerPoints, eventsPlayed: p.eventsPlayed
            })),
            // Se archivan los torneos jugados con sus clasificaciones completas (no solo el
            // conteo): cada uno queda etiquetado con esta temporada, y la temporada nueva
            // arranca con un calendario fresco sin que esto la afecte para nada.
            events: this.eventHistory
        });

        this.absoluteSeason++;
        this.currentDate = getSeasonStartDate(this.absoluteSeason);
        this.currentDay = 1;
        this.players.forEach(p => {
            // Solo se resetean las stats "de temporada". El PR (con su decaimiento) y las
            // stats "de por vida" viven en eventResults/lifetime* y NUNCA se vacían, así se
            // conservan íntegras al pasar de temporada.
            p.eventsPlayed = 0;
            p.totalCareerKills = 0;
            p.totalCareerPoints = 0;
        });
        this.calendar = generateSeasonCalendar(this.absoluteSeason, this.lobbySize);
        this.eventHistory = [];
        this.state = 'IDLE';
        this._currentEventId = null;
        this._notify();
    }

    // --- Show career screen ---

    showCareerScreen() {
        // Clear any running advance interval
        if (this._advanceInterval) {
            clearInterval(this._advanceInterval);
            this._advanceInterval = null;
        }

        document.getElementById('menu-ui').style.display = 'none';
        const mainHeader = document.querySelector('.main-header');
        if (mainHeader) mainHeader.style.display = 'none';
        document.getElementById('setup-ui').style.display = 'none';
        document.getElementById('game-ui').style.display = 'none';
        document.getElementById('career-ui').style.display = 'flex';
        renderCareerUI(this);
    }

    _notify() {
        if (typeof this._onUIUpdate === 'function') this._onUIUpdate();
    }

    // --- Serialization ---

    // slim: versión reducida para cuando el almacenamiento está lleno (quita lo más prescindible)
    serialize({ slim = false } = {}) {
        const eventIndex = {};
        const players = this.players.map(p => {
            const { eventResults, ...rest } = p;
            return {
                ...rest,
                eventResults: (eventResults || []).map(r => {
                    eventIndex[r.eventId] = [r.eventName, r.date, r.dateString];
                    return [r.eventId, r.season, r.rank, r.totalPlayers, r.points, r.kills, r.prEarned];
                })
            };
        });
        // Mapas del tablón: solo los más recientes conservan la lista de participantes
        let keepMaps = slim ? 0 : 12;
        let bulletin = (this.bulletin || []).map(e => {
            if (e.type !== 'spotMap') return e;
            if (keepMaps-- > 0) return e;
            return { ...e, participants: [], archived: true };
        });
        if (slim) bulletin = bulletin.slice(0, 40);
        return {
            careerId: this.careerId,
            duo: this.duo || null,
            absoluteSeason: this.absoluteSeason,
            currentDate: this.currentDate,
            currentDay: this.currentDay,
            state: this.state,
            players,
            eventIndex,
            calendar: this.calendar.map(packEventLike),
            eventHistory: this.eventHistory.map(packEventLike),
            seasonHistory: this.seasonHistory.map(s => ({
                ...s,
                events: Array.isArray(s.events) ? s.events.map(ev => slim ? { ...packEventLike(ev), results: (packResults(ev.results) || []).slice(0, 20) } : packEventLike(ev)) : s.events
            })),
            bulletin,
            spotDay: this.spotDay || 0,
            spotMeta: this.spotMeta || {},
            lobbySize: this.lobbySize
        };
    }

    static deserialize(data) {
        const c = new Career([]);
        if (data.careerId) c.careerId = data.careerId; // los guardados antiguos se quedan con uno nuevo
        c.duo = data.duo || null; // dúos y química (duos.js)
        c.absoluteSeason = data.absoluteSeason;
        c.currentDate = data.currentDate || getSeasonStartDate(data.absoluteSeason);
        c.currentDay = data.currentDay || 1;
        const eventIndex = data.eventIndex || {};
        c.players = data.players.map(p => {
            const cp = Object.assign(new CareerPlayer(p), p);
            // Resultados compactados ([eventId, season, rank, totalPlayers, points, kills, prEarned]) → objetos
            if (Array.isArray(cp.eventResults) && cp.eventResults.length && Array.isArray(cp.eventResults[0])) {
                cp.eventResults = cp.eventResults.map(a => {
                    const ix = eventIndex[a[0]] || [];
                    return { eventId: a[0], eventName: ix[0] || '', date: ix[1], dateString: ix[2] || '', season: a[1], rank: a[2], totalPlayers: a[3], points: a[4], kills: a[5], prEarned: a[6] };
                });
            }
            syncCareerStats(cp);
            return cp;
        });
        const nameOf = (id) => c.players.find(p => p.id === id)?.nombre || '';
        c.calendar = data.calendar.map(e => {
            const evt = new CalendarEvent(e.date || { year: 2026, month: 1, day: e.day || 1 }, e.presetId, e.name, e.prMultiplier);
            Object.assign(evt, e);
            evt.results = unpackResults(evt.results, nameOf);
            return evt;
        });
        c.eventHistory = (data.eventHistory || []).map(ev => ({ ...ev, results: unpackResults(ev.results, nameOf) }));
        c.seasonHistory = (data.seasonHistory || []).map(s => ({
            ...s,
            events: Array.isArray(s.events) ? s.events.map(ev => ({ ...ev, results: unpackResults(ev.results, nameOf) })) : s.events
        }));
        c.bulletin = data.bulletin || [];
        c.lobbySize = data.lobbySize === 20 ? 20 : 16;
        const migrated = migrateCupCalendar(c); // calendario de cups anterior → el actual (sin tocar lo jugado)
        migrateGrandFinals(c);
        if (migrated) console.log(`Carrera: calendario de cups actualizado (${migrated} eventos nuevos)`);
        c.spotDay = data.spotDay || 0;
        c.spotMeta = data.spotMeta || {};
        // El estado y el evento actual se recalculan siempre a partir del calendario:
        // los checkpoints solo se guardan en puntos seguros (nunca a mitad de un evento en vivo),
        // así que esto reconstruye correctamente si hoy toca un evento pendiente o no.
        c.state = 'IDLE';
        c._currentEventId = null;
        c._checkNextTodayEvent();
        return c;
    }
}

// --- Compactación del guardado ---
// El guardado de la carrera crecía ~650 KB por temporada (cada resultado repetía nombre del evento, fecha,
// nombre del jugador...) y al llegar al límite de localStorage (~5 MB) el guardado fallaba EN SILENCIO: al
// volver, la carrera aparecía en el último punto que sí se pudo guardar. Ahora los resultados se guardan en
// arrays cortos y el nombre/fecha de cada evento una sola vez (eventIndex). Los guardados antiguos
// (objetos completos) se siguen leyendo.

function packResults(results) {
    if (!Array.isArray(results)) return results;
    return results.map(r => [r.id, r.rank, r.points, r.kills, r.gamesPlayed ?? null]);
}

function unpackResults(arr, nameOf) {
    if (!Array.isArray(arr) || !arr.length || !Array.isArray(arr[0])) return arr;
    return arr.map(a => {
        const r = { id: a[0], nombre: nameOf(a[0]), rank: a[1], points: a[2], kills: a[3] };
        if (a[4] != null) r.gamesPlayed = a[4];
        return r;
    });
}

function packEventLike(e) {
    return (e && Array.isArray(e.results)) ? { ...e, results: packResults(e.results) } : e;
}

// --- LOCAL STORAGE PERSISTENCE (auto-continue) ---

const CAREER_STORAGE_KEY = 'stf_last_career';

let _careerSaveWarned = false;

function _toastCareer(msg) {
    try {
        let t = document.getElementById('career-save-toast');
        if (!t) {
            t = document.createElement('div');
            t.id = 'career-save-toast';
            t.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:99999;background:#7f1d1d;color:#fff;padding:10px 16px;border-radius:10px;font:600 0.85rem Inter,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.5);max-width:90vw;';
            document.body.appendChild(t);
        }
        t.textContent = msg;
        t.style.display = 'block';
        clearTimeout(t._h);
        t._h = setTimeout(() => { t.style.display = 'none'; }, 9000);
    } catch (e) { /* sin DOM */ }
}

// Guarda la carrera. Antes un fallo (almacenamiento lleno) se tragaba en silencio y la carrera volvía
// a un punto antiguo; ahora se reintenta con una versión reducida y, si tampoco cabe, se avisa en pantalla.
function saveCareerCheckpoint(career) {
    // 1) Completa: sin comprimir y, si no cabe, comprimida (storage.js); 2) reducida (también con compresión)
    let res = writeJson(CAREER_STORAGE_KEY, { savedAt: Date.now(), data: career.serialize() });
    if (res.ok) {
        _careerSaveWarned = false;
        return true;
    }
    res = writeJson(CAREER_STORAGE_KEY, { savedAt: Date.now(), data: career.serialize({ slim: true }) });
    if (res.ok) {
        if (!_careerSaveWarned) {
            _careerSaveWarned = true;
            _toastCareer('Almacenamiento casi lleno: la carrera se guarda en versión reducida (tablón e historial recortados).');
        }
        return true;
    }
    if (!_careerSaveWarned) {
        _careerSaveWarned = true;
        const rep = storageReport();
        const detail = Object.entries(rep).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, kb]) => `${k.replace('stf_', '')} ${kb >= 1024 ? (kb / 1024).toFixed(1) + ' MB' : kb + ' KB'}`).join(' · ');
        _toastCareer(`⚠ No se pudo guardar la carrera (almacenamiento lleno). Ocupan: ${detail}. Borra datos guardados que no necesites.`);
    }
    console.warn('No se pudo guardar la carrera (ni comprimida ni reducida)', storageReport());
    return false;
}

function getSavedCareerInfo() {
    return readJson(CAREER_STORAGE_KEY);
}

function hasSavedCareer() {
    return !!getSavedCareerInfo();
}

function continueSavedCareer() {
    const saved = getSavedCareerInfo();
    if (!saved) return null;
    const career = Career.deserialize(saved.data);
    setActiveCareer(career);
    career.showCareerScreen();
    return career;
}

// Al cerrar/recargar la pestaña o ponerla en segundo plano se guarda la carrera tal cual está
// (la carrera activa siempre está en un estado recuperable: el estado se recalcula al cargar).
function _saveActiveCareerNow() {
    try { if (activeCareer && activeCareer.calendar) saveCareerCheckpoint(activeCareer); } catch (e) { /* ignore */ }
}
window.addEventListener('pagehide', _saveActiveCareerNow);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') _saveActiveCareerNow(); });

function clearSavedCareer() {
    try { localStorage.removeItem(CAREER_STORAGE_KEY); } catch (e) {}
}

// --- EXPORTAR / IMPORTAR CARRERA (archivo .json) ---
// Los datos viven en el localStorage de cada navegador: para llevarse una carrera a otro
// ordenador se exporta a un archivo y se importa allí. El archivo lleva la carrera completa
// (mismo formato que el guardado) y, si había un evento de esa carrera a medio jugar, también
// su torneo guardado para poder continuarlo.

const CAREER_FILE_FORMAT = 'stf-career';
const CAREER_FILE_VERSION = 1;
const TOURNAMENT_STORAGE_KEY_CAREER = 'stf_last_tournament'; // el mismo que usa main.js

// Datos de la carrera guardada, asegurando que tiene careerId (los guardados antiguos no lo traían)
function _savedCareerDataWithId() {
    if (activeCareer && activeCareer.calendar) saveCareerCheckpoint(activeCareer);
    const saved = getSavedCareerInfo();
    if (!saved || !saved.data) return null;
    if (!saved.data.careerId) {
        saved.data.careerId = crypto.randomUUID();
        writeJson(CAREER_STORAGE_KEY, saved);
        if (activeCareer) activeCareer.careerId = saved.data.careerId;
    }
    return saved;
}

// Resumen legible de unos datos de carrera (para el menú y los avisos al importar)
function describeCareerData(data) {
    if (!data) return null;
    const s = getChapterAndSeason(data.absoluteSeason || 1);
    const d = data.currentDate;
    const human = (data.players || []).find(p => p.isHuman || p.id === HUMAN_ID);
    return {
        careerId: data.careerId || null,
        label: `Capítulo ${s.chapter} — Temporada ${s.season}`,
        date: d ? dateToLongString(d) : '',
        players: (data.players || []).length,
        lobbySize: data.lobbySize === 20 ? 20 : 16,
        human: human ? human.nombre : null
    };
}

function _careerFileName(data) {
    const s = getChapterAndSeason(data.absoluteSeason || 1);
    const d = data.currentDate || {};
    const pad = (n) => String(n || 0).padStart(2, '0');
    return `carrera-STF-C${s.chapter}T${s.season}-${d.year || ''}-${pad(d.month)}-${pad(d.day)}.json`;
}

// Descarga la carrera guardada como .json. Devuelve false si no hay carrera.
function exportCareerToFile() {
    const saved = _savedCareerDataWithId();
    if (!saved) return false;
    const file = {
        format: CAREER_FILE_FORMAT,
        version: CAREER_FILE_VERSION,
        app: 'STF V4.1',
        exportedAt: new Date().toISOString(),
        savedAt: saved.savedAt || Date.now(),
        summary: describeCareerData(saved.data),
        career: saved.data
    };
    // Torneo a medio jugar de un evento de ESTA carrera
    const tour = readJson(TOURNAMENT_STORAGE_KEY_CAREER);
    const evId = tour && tour.state && tour.state.careerEventId;
    if (evId && (saved.data.calendar || []).some(e => e && e.id === evId)) file.tournament = tour;

    const blob = new Blob([JSON.stringify(file)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = _careerFileName(saved.data);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return true;
}

// Lee y valida el texto de un archivo exportado. Lanza un Error con un mensaje claro si no vale.
// Devuelve { file, data, summary }.
function parseCareerFile(text) {
    let file;
    try { file = JSON.parse(text); } catch (e) { throw new Error('El archivo no es un JSON válido (¿está incompleto o es otro tipo de archivo?).'); }
    if (!file || typeof file !== 'object') throw new Error('El archivo está vacío o no tiene el formato esperado.');
    if (file.format !== CAREER_FILE_FORMAT) throw new Error('Este archivo no es una carrera exportada desde el simulador.');
    if (typeof file.version !== 'number' || file.version < 1) throw new Error('El archivo no indica una versión de carrera válida.');
    if (file.version > CAREER_FILE_VERSION) throw new Error(`El archivo es de una versión más nueva (v${file.version}) que la que entiende este simulador (v${CAREER_FILE_VERSION}). Actualiza el simulador para importarlo.`);
    const data = file.career;
    if (!data || typeof data !== 'object') throw new Error('El archivo no contiene ninguna carrera.');
    if (!Number.isFinite(data.absoluteSeason) || data.absoluteSeason < 1) throw new Error('La carrera del archivo no tiene una temporada válida.');
    if (!Array.isArray(data.players) || data.players.length === 0) throw new Error('La carrera del archivo no tiene jugadores.');
    if (!Array.isArray(data.calendar) || data.calendar.length === 0) throw new Error('La carrera del archivo no tiene calendario.');
    if (data.players.some(p => !p || p.id == null || !p.nombre)) throw new Error('Hay jugadores sin id o sin nombre en la carrera del archivo.');
    // Prueba de carga completa (sin tocar nada guardado): si falla, el archivo está dañado
    try { Career.deserialize(JSON.parse(JSON.stringify(data))); } catch (e) {
        console.warn('Carrera importada no válida', e);
        throw new Error('La carrera del archivo está dañada y no se puede cargar.');
    }
    if (!data.careerId) data.careerId = crypto.randomUUID();
    return { file, data, summary: describeCareerData(data) };
}

// Guarda en el navegador una carrera ya validada con parseCareerFile, sustituyendo la guardada.
// asCopy: le da un id nuevo. Devuelve { ok, error?, tournamentRestored, tournamentSkipped }.
// Si no cabe en el almacenamiento, la carrera que había se queda como estaba.
function importCareerData(parsed, { asCopy = false } = {}) {
    const data = JSON.parse(JSON.stringify(parsed.data));
    if (asCopy) data.careerId = crypto.randomUUID();
    let career;
    try { career = Career.deserialize(data); } catch (e) { return { ok: false, error: 'La carrera del archivo está dañada y no se puede cargar.' }; }
    if (!saveCareerCheckpoint(career)) return { ok: false, error: 'No hay sitio en el almacenamiento del navegador para guardar la carrera importada. La carrera que tenías no se ha tocado.' };
    activeCareer = null;

    // Torneo a medio jugar que venía en el archivo: solo si no pisa un torneo suelto guardado
    let tournamentRestored = false, tournamentSkipped = false;
    const tour = parsed.file.tournament;
    if (tour && tour.state && tour.state.careerEventId) {
        const current = readJson(TOURNAMENT_STORAGE_KEY_CAREER);
        const standalone = current && current.state && !current.state.careerEventId;
        if (standalone) tournamentSkipped = true;
        else tournamentRestored = writeJson(TOURNAMENT_STORAGE_KEY_CAREER, tour).ok;
        if (!standalone && !tournamentRestored) tournamentSkipped = true;
    }
    return { ok: true, tournamentRestored, tournamentSkipped };
}

// --- FAST SIM OVERLAY ---

function _showFastSimOverlayLive(eventName) {
    let overlay = document.getElementById('career-fastsim-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'career-fastsim-overlay';
        overlay.className = 'career-fastsim-overlay';
        document.getElementById('career-ui').appendChild(overlay);
    }

    overlay.innerHTML = `
    <div class="career-fastsim-card">
        <div class="career-fastsim-title"><i class="fas fa-bolt"></i> Simulacion Rapida</div>
        <div class="career-fastsim-status" id="fastsim-event-name">${eventName}</div>
        <div class="career-fastsim-progress">
            <div class="career-fastsim-bar" id="fastsim-bar" style="width: 0%;"></div>
        </div>
        <div class="career-fastsim-info" id="fastsim-info">
            <span id="fastsim-timer">00:00</span>
            <span id="fastsim-matches"></span>
            <span id="fastsim-queue"></span>
        </div>
        <div class="career-fastsim-leaderboard scroll-area" id="fastsim-leaderboard"></div>
    </div>
    `;
    overlay.style.display = 'flex';
}

function _updateFastSimOverlayLive(elapsed, total, activeCount, queueCount, matchesCreated, standings, pct, isFinal, cutoffInfo) {
    const cutoffTop = cutoffInfo?.top || 0;
    const cutoffLabel = cutoffInfo?.label || '';
    const bar = document.getElementById('fastsim-bar');
    const timer = document.getElementById('fastsim-timer');
    const matches = document.getElementById('fastsim-matches');
    const queueEl = document.getElementById('fastsim-queue');
    const lb = document.getElementById('fastsim-leaderboard');
    if (!bar) return;

    bar.style.width = pct + '%';

    if (timer) {
        const secs = Math.floor(elapsed / 1000);
        const ms = Math.floor((elapsed % 1000) / 100);
        timer.textContent = isFinal ? `Completado` : total === 0 ? `${secs}.${ms}s` : `${secs}.${ms}s / ${Math.round(total/1000)}s`;
    }
    if (matches) {
        matches.innerHTML = isFinal
            ? `<i class="fas fa-flag-checkered"></i> ${matchesCreated} partidas`
            : `<i class="fas fa-crosshairs"></i> ${activeCount} activa${activeCount !== 1 ? 's' : ''} · ${matchesCreated} total`;
    }
    if (queueEl) {
        queueEl.innerHTML = isFinal ? '' : `<i class="fas fa-users"></i> ${queueCount} en cola`;
    }

    if (lb) {
        const ascend2Top = cutoffInfo?.ascend2Top || 0;
        const descendFrom = cutoffInfo?.descendFrom || 0;
        let html = '';
        standings.forEach((p, i) => {
            const rank = i + 1;
            const aboveCut = cutoffTop && rank <= cutoffTop;
            html += `<div class="fastsim-lb-row${i < 3 ? ' fastsim-top3' : ''}${aboveCut ? ' fastsim-lb-qualified' : ''}">
                <span class="fastsim-lb-rank">${rank}</span>
                <span class="fastsim-lb-name">${p.nombre}</span>
                <span class="fastsim-lb-pts">${p.totalPoints ?? p.points ?? 0} pts</span>
                <span class="fastsim-lb-kills">${p.totalKills ?? p.kills ?? 0} kills</span>
            </div>`;
            if (cutoffTop && rank === cutoffTop) {
                html += `<div class="fastsim-lb-cutoff"><span>Clasificado a ${cutoffLabel || 'siguiente ronda'}</span></div>`;
            }
            // Tramos extra de las semifinales FNCS (ver FNCS_CUTOFF_TIERS): quién se mantiene
            // arriba vs. quién desciende — antes solo se dibujaba el corte de arriba.
            if (ascend2Top && rank === ascend2Top) {
                html += `<div class="fastsim-lb-cutoff"><span>${cutoffInfo.ascend2Label || 'Ascenso 2'}</span></div>`;
            }
            if (descendFrom && rank === descendFrom - 1) {
                html += `<div class="fastsim-lb-cutoff"><span>${cutoffInfo.descendLabel || 'Descenso'}</span></div>`;
            }
        });
        lb.innerHTML = html;
    }
}

function _showFastSimCloseButton(onClose) {
    const card = document.querySelector('.career-fastsim-card');
    if (!card) return;
    const existing = card.querySelector('.fastsim-close-btn');
    if (existing) return;
    const btn = document.createElement('button');
    btn.className = 'fastsim-close-btn';
    btn.innerHTML = '<i class="fas fa-times"></i> Cerrar';
    btn.addEventListener('click', onClose);
    card.appendChild(btn);
}

function _hideFastSimOverlay() {
    const overlay = document.getElementById('career-fastsim-overlay');
    if (overlay) overlay.style.display = 'none';
}

// --- CALENDAR GRID GENERATION ---

function _getCalendarViewMonth(career) {
    return career._calViewMonth || career.currentDate.month;
}

function _getCalendarViewYear(career) {
    return career._calViewYear || career.currentDate.year;
}

function _generateCalendarGrid(career, viewMonth, viewYear) {
    const dim = daysInMonth(viewMonth, viewYear);
    // Day of week for first day (0=Mon, 6=Sun) using Zeller-like approach
    // JS Date: 0=Sun, 1=Mon...6=Sat. We want Mon=0.
    const firstDayJS = new Date(viewYear, viewMonth - 1, 1).getDay();
    const firstDayMon = firstDayJS === 0 ? 6 : firstDayJS - 1; // Convert to Mon=0

    // Build event map for this month
    const eventMap = {};
    career.calendar.forEach(e => {
        if (e.date.month === viewMonth && e.date.year === viewYear) {
            if (!eventMap[e.date.day]) eventMap[e.date.day] = [];
            eventMap[e.date.day].push(e);
        }
    });

    const dayNames = ['Lun', 'Mar', 'Mie', 'Jue', 'Vie', 'Sab', 'Dom'];
    let html = '<div class="cal-grid">';
    html += '<div class="cal-grid-header">';
    dayNames.forEach(d => { html += `<div class="cal-grid-dayname">${d}</div>`; });
    html += '</div>';
    html += '<div class="cal-grid-body">';

    let dayNum = 1;
    const totalCells = Math.ceil((dim + firstDayMon) / 7) * 7;

    for (let i = 0; i < totalCells; i++) {
        if (i % 7 === 0) html += '<div class="cal-grid-week">';

        if (i < firstDayMon || dayNum > dim) {
            html += '<div class="cal-grid-cell cal-grid-empty"></div>';
        } else {
            const isToday = viewMonth === career.currentDate.month &&
                            viewYear === career.currentDate.year &&
                            dayNum === career.currentDate.day;
            const events = eventMap[dayNum] || [];
            const sel = career._calSel;
            const isSel = sel && sel.year === viewYear && sel.month === viewMonth && sel.day === dayNum;
            const cellClass = `cal-grid-cell${isToday ? ' cal-grid-today' : ''}${events.length > 0 ? ' cal-grid-has-events' : ''}${isSel ? ' cal-grid-selected' : ''}`;

            html += `<div class="${cellClass}" data-day="${dayNum}">`;
            html += `<div class="cal-grid-num">${dayNum}</div>`;
            if (events.length > 0) {
                html += '<div class="cal-grid-events">';
                events.forEach(e => {
                    const preset = TOURNAMENT_PRESETS[e.presetId];
                    const color = preset?.color || '#8b5cf6';
                    const isDone = e.status === 'COMPLETED';
                    const isPast = isDone;
                    html += `<div class="cal-grid-event${isPast ? ' cal-grid-event-past' : ''}" data-event-id="${e.id}" style="--evt-color: ${color};">`;
                    html += `<img src="${tournamentImg(e.presetId)}" class="cal-event-img" title="${e.name}" alt="${e.name}">`;
                    if (isDone) html += '<div class="cal-event-done-overlay"><i class="fas fa-check"></i></div>';
                    html += '</div>';
                });
                html += '</div>';
            }
            html += '</div>';
            dayNum++;
        }

        if (i % 7 === 6) html += '</div>';
    }

    html += '</div></div>';
    return html;
}

// --- FORMAT DESCRIPTIONS ---

// Tarjeta de una ronda de bracket (Upper/Lower 1-3 de las semifinales FNCS): sustituye la
// antigua línea de texto plano ("Upper 2 - #2-13 de U1 + Top 4 de L1 - Top 1 to Grand
// Finals") por una tarjeta legible con de dónde vienen los jugadores y, en píldoras de
// color, a dónde va cada tramo del resultado — mismo código de color que la barra de corte
// en directo y el modal FNCS > Semifinales: dorado = Grand Finals, verde = sube/se mantiene,
// ámbar = sigue vivo en el Lower, rojo = desciende del Upper o queda eliminado.
function _formatRoundCard({ day, name, count, source, pills }) {
    const pillsHtml = pills.map(p => {
        const arrow = p.dir === 'up' ? 'fa-arrow-up' : 'fa-arrow-down';
        return `<span class="format-pill" style="color:${p.color}; border-color:${p.color}33; background:${p.color}1a;"><i class="fas ${arrow}"></i> ${p.text}</span>`;
    }).join('');
    return `<div class="format-round-card">
        <div class="format-round-head">
            <span class="format-round-day">DÍA ${day}</span>
            <span class="format-round-name">${name}</span>
            <span class="format-round-count">${count} jug.</span>
        </div>
        <div class="format-round-source"><i class="fas fa-level-up-alt fa-rotate-90"></i> ${source}</div>
        <div class="format-round-outcomes">${pillsHtml}</div>
    </div>`;
}

const _ord = (a, b) => (a === b ? `${a}º` : `${a}º-${b}º`);

// Tarjetas del cuadro Upper/Lower de la FNCS según los jugadores por partida (F = careerFormat.getFormat)
function _fncsBracketHtml(F) {
    const L = F.L;
    const u2in = F.u1Gf + F.u1ToU2, u3in = F.u2Gf + F.u2ToU3;
    return `
                        <div class="format-bracket-col">
                            <div class="format-bracket-label"><i class="fas fa-arrow-up"></i> Upper Bracket</div>
                            ${_formatRoundCard({ day: 1, name: 'Upper 1', count: F.u1Size, source: `Top ${F.u1Size} del acumulado`, pills: [
                                { dir: 'up', color: '#fbbf24', text: `${_ord(1, F.u1Gf)} → Grand Finals` },
                                { dir: 'up', color: '#10b981', text: `${_ord(F.u1Gf + 1, u2in)} se mantienen en Upper 2` },
                                { dir: 'down', color: '#ef4444', text: `${_ord(u2in + 1, F.u1Size)} descienden a Lower 2` }
                            ] })}
                            ${_formatRoundCard({ day: 2, name: 'Upper 2', count: L, source: `#${F.u1Gf + 1}-${u2in} de Upper 1 + Top ${F.l1ToU2} de Lower 1`, pills: [
                                { dir: 'up', color: '#fbbf24', text: `${_ord(1, F.u2Gf)} → Grand Finals` },
                                { dir: 'up', color: '#10b981', text: `${_ord(F.u2Gf + 1, u3in)} suben a Upper 3` },
                                { dir: 'down', color: '#ef4444', text: `${_ord(u3in + 1, L)} descienden a Lower 3` }
                            ] })}
                            ${_formatRoundCard({ day: 3, name: 'Upper 3 (Reboot)', count: L, source: `#${F.u2Gf + 1}-${u3in} de Upper 2 + Top ${F.l2ToU3} de Lower 2`, pills: [
                                { dir: 'up', color: '#fbbf24', text: `${_ord(1, F.u3Gf)} → Grand Finals` },
                                { dir: 'down', color: '#ef4444', text: `${_ord(F.u3Gf + 1, F.u3Gf + F.u3ToL3)} pasan a Lower 3` },
                                { dir: 'down', color: '#ef4444', text: `${_ord(F.u3Gf + F.u3ToL3 + 1, L)} eliminados` }
                            ] })}
                        </div>
                        <div class="format-bracket-col">
                            <div class="format-bracket-label"><i class="fas fa-arrow-down"></i> Lower Bracket</div>
                            ${_formatRoundCard({ day: 1, name: 'Lower 1', count: F.l1Size, source: `Siguientes ${F.l1Size} del acumulado`, pills: [
                                { dir: 'up', color: '#10b981', text: `${_ord(1, F.l1ToU2)} ascienden a Upper 2` },
                                { dir: 'down', color: '#f59e0b', text: `${_ord(F.l1ToU2 + 1, F.l1Size)} continúan en Lower 2` }
                            ] })}
                            ${_formatRoundCard({ day: 2, name: 'Lower 2', count: F.l2Size, source: `#${u2in + 1}-${F.u1Size} de Upper 1 + #${F.l1ToU2 + 1}-${F.l1Size} de Lower 1`, pills: [
                                { dir: 'up', color: '#10b981', text: `${_ord(1, F.l2ToU3)} ascienden a Upper 3` },
                                ...(F.l2ToL3 > 0 ? [{ dir: 'down', color: '#f59e0b', text: `${_ord(F.l2ToU3 + 1, F.l2ToU3 + F.l2ToL3)} continúan en Lower 3` }] : []),
                                { dir: 'down', color: '#ef4444', text: `${F.l2ToU3 + F.l2ToL3 + 1}º en adelante eliminados` }
                            ] })}
                            ${_formatRoundCard({ day: 3, name: 'Lower 3', count: L, source: `#${u3in + 1}-${L} de Upper 2${F.l2ToL3 > 0 ? ` + #${F.l2ToU3 + 1}-${F.l2ToU3 + F.l2ToL3} de Lower 2` : ''} + ${_ord(F.u3Gf + 1, F.u3Gf + F.u3ToL3)} de Upper 3`, pills: [
                                { dir: 'up', color: '#fbbf24', text: `${_ord(1, F.l3Gf)} → Grand Finals` },
                                { dir: 'down', color: '#ef4444', text: `${F.l3Gf + 1}º en adelante eliminados` }
                            ] })}
                        </div>`;
}

function _getFormatDescriptions(F) {
    return {
        cashcup: {
            title: 'Cash Cup',
            icon: 'fas fa-coins',
            color: '#10b981',
            html: `
                <div class="format-desc">
                    <div class="format-phase">
                        <div class="format-phase-icon" style="background: rgba(16,185,129,0.15); color: #10b981;"><i class="fas fa-door-open"></i></div>
                        <div>
                            <div class="format-phase-title">Open (Abierto)</div>
                            <div class="format-phase-text">Torneo abierto a todos los jugadores. 10 partidas en lobbies de ${F.L}. Los <strong>${F.ccFinal} mejores</strong> clasifican a la Final.</div>
                        </div>
                    </div>
                    <div class="format-arrow"><i class="fas fa-arrow-down"></i> Top ${F.ccFinal} clasifican</div>
                    <div class="format-phase">
                        <div class="format-phase-icon" style="background: rgba(245,158,11,0.15); color: #f59e0b;"><i class="fas fa-medal"></i></div>
                        <div>
                            <div class="format-phase-title">Final</div>
                            <div class="format-phase-text">Los ${F.ccFinal} clasificados compiten en 10 partidas. Puntos de PR multiplicados x1.5. Premios en efectivo para el top.</div>
                        </div>
                    </div>
                    <div class="format-note"><i class="fas fa-info-circle"></i> Seis Duos Cash Cup por temporada (lobbies de 24 = 12 dúos; los 12 mejores dúos del Open juegan la Final). Además, copas especiales con PR x0,5: Elimination Cup y Kill Race.</div>
                </div>
            `
        },
        fncs: {
            title: 'FNCS',
            icon: 'fas fa-crown',
            color: '#8b5cf6',
            html: `
                <div class="format-desc">
                    <div class="format-subtitle">Clasificatorios (3 semanas)</div>
                    <div class="format-phase">
                        <div class="format-phase-icon" style="background: rgba(139,92,246,0.15); color: #8b5cf6;"><i class="fas fa-door-open"></i></div>
                        <div>
                            <div class="format-phase-title">R1 (Abierto)</div>
                            <div class="format-phase-text">Abierto a todos. Top ${F.r1Top} clasifican a R2.</div>
                        </div>
                    </div>
                    <div class="format-arrow"><i class="fas fa-arrow-down"></i></div>
                    <div class="format-phase">
                        <div class="format-phase-icon" style="background: rgba(167,139,250,0.15); color: #a78bfa;"><i class="fas fa-filter"></i></div>
                        <div>
                            <div class="format-phase-title">R2</div>
                            <div class="format-phase-text">${F.r1Top} jugadores. Top ${F.r2Top} clasifican a R3.</div>
                        </div>
                    </div>
                    <div class="format-arrow"><i class="fas fa-arrow-down"></i></div>
                    <div class="format-phase">
                        <div class="format-phase-icon" style="background: rgba(192,132,252,0.15); color: #c084fc;"><i class="fas fa-star"></i></div>
                        <div>
                            <div class="format-phase-title">R3</div>
                            <div class="format-phase-text">${F.L} jugadores, 6 partidas. El ganador clasifica directo a Grand Finals.</div>
                        </div>
                    </div>

                    <div class="format-divider"></div>
                    <div class="format-subtitle">Semi-Finals (3 dias)</div>

                    <div class="format-bracket">
${_fncsBracketHtml(F)}
                    </div>

                    <div class="format-divider"></div>
                    <div class="format-subtitle">LCQ (Last Chance Qualifier)</div>
                    <div class="format-phase">
                        <div class="format-phase-icon" style="background: rgba(139,92,246,0.15); color: #8b5cf6;"><i class="fas fa-redo"></i></div>
                        <div>
                            <div class="format-phase-title">Ultima oportunidad</div>
                            <div class="format-phase-text">Abierto solo a quien todavía no tiene plaza en Grand Finals. Open + Final (top ${F.lcqTop} del Open). Los ${F.lcqGf} mejores de la Final clasifican a Grand Finals.</div>
                        </div>
                    </div>

                    <div class="format-divider"></div>
                    <div class="format-subtitle">Grand Finals</div>
                    <div class="format-phase">
                        <div class="format-phase-icon" style="background: rgba(251,191,36,0.15); color: #fbbf24;"><i class="fas fa-trophy"></i></div>
                        <div>
                            <div class="format-phase-title">La Gran Final</div>
                            <div class="format-phase-text">${F.L} jugadores, 12 partidas en 2 dias: 6 el sabado y 6 el domingo. Los puntos del Dia 1 se conservan y gana el primero de la clasificacion global. Entre un dia y otro los jugadores pueden cambiar de spot. PR multiplicado x10. El torneo mas importante de la temporada.</div>
                        </div>
                    </div>
                </div>
            `
        },
        dreamhack: {
            title: 'DreamHack',
            icon: 'fas fa-gamepad',
            color: '#ec4899',
            html: `
                <div class="format-desc">
                    <div class="format-phase">
                        <div class="format-phase-icon" style="background: rgba(236,72,153,0.15); color: #ec4899;"><i class="fas fa-door-open"></i></div>
                        <div>
                            <div class="format-phase-title">Open (Abierto)</div>
                            <div class="format-phase-text">Torneo abierto. 10 partidas, lobbies de ${F.L}. Los <strong>${F.dhOpenTop} mejores</strong> clasifican a los Heats.</div>
                        </div>
                    </div>
                    <div class="format-arrow"><i class="fas fa-arrow-down"></i> Top ${F.dhOpenTop} clasifican</div>
                    <div class="format-phase">
                        <div class="format-phase-icon" style="background: rgba(244,63,94,0.15); color: #f43f5e;"><i class="fas fa-fire"></i></div>
                        <div>
                            <div class="format-phase-title">Heats (2 heats simultaneos)</div>
                            <div class="format-phase-text">Los ${F.dhOpenTop} clasificados se reparten equitativamente en 2 Heats de ${F.L} jugadores cada uno (alternando posiciones: 1o, 3o, 5o... al Heat 1; 2o, 4o, 6o... al Heat 2). 6 partidas. Top ${F.dhHeatTop} de cada Heat a la Final.</div>
                        </div>
                    </div>
                    <div class="format-arrow"><i class="fas fa-arrow-down"></i> Top ${F.dhHeatTop} de cada Heat</div>
                    <div class="format-phase">
                        <div class="format-phase-icon" style="background: rgba(225,29,72,0.15); color: #e11d48;"><i class="fas fa-star"></i></div>
                        <div>
                            <div class="format-phase-title">Final</div>
                            <div class="format-phase-text">${F.L} jugadores (${F.dhHeatTop} de cada Heat), 8 partidas. Las kills valen mas en esta fase. PR multiplicado x3.</div>
                        </div>
                    </div>
                    <div class="format-note"><i class="fas fa-info-circle"></i> Se juega 1 DreamHack por temporada, alrededor de la semana 6.</div>
                </div>
            `
        }
    };
}

// --- CAREER UI ---

function youLineHtml(career, human, rank) {
    return `<i class="fas fa-gamepad"></i> ${escapeHtmlCareer(human.nombre)} · OVR ${getOvr(human)} · #${rank} PR (${human.prPoints}) · <i class="fas fa-map-pin"></i> ${escapeHtmlCareer(spotLabel(human.spot))}${_youDuoHtml(career, human)}`;
}

function renderCareerUI(career) {
    const container = document.getElementById('career-ui');
    if (!container) return;

    // El PR decae con el tiempo: se recalcula en cada render para que siempre esté al día
    // (incluye eventos de temporadas anteriores, ya decaídos según currentDate).
    career.recomputeAllPR();

    // Checkpoint automático: renderCareerUI solo se llama en puntos seguros
    // (nunca a mitad de un evento en vivo, que usa game-ui), así que es un
    // buen punto para persistir el progreso de la carrera en localStorage.
    saveCareerCheckpoint(career);

    const info = career.info;
    const pendingEvent = career.state === 'EVENT_PENDING' ? career.currentEvent : null;
    const nextUpcoming = pendingEvent || career.todayEvent || career.nextEvent;
    if (pendingEvent) career.postSpotMap(pendingEvent); // "mapa de spots" del evento, antes de jugarlo
    // ¿Este evento se abandonó a mitad de partida con "Volver"? Si es así, se ofrece
    // "Continuar Torneo" en vez de "Jugar Evento" (ver btn-back-tournament en main.js).
    const resumableEventId = (pendingEvent && typeof window.hasResumableCareerTournament === 'function' && window.hasResumableCareerTournament(pendingEvent.id))
        ? pendingEvent.id
        : null;
    const lb = career.prLeaderboard;
    const human = career.human;
    const humanRank = human ? lb.indexOf(human) + 1 : 0;
    const humanInNext = !!(human && nextUpcoming && career.isHumanInEvent(nextUpcoming));
    const completedEvents = career.calendar.filter(e => e.status === 'COMPLETED');
    const allDone = career.calendar.every(e => e.status === 'COMPLETED');
    const isAdvancing = career.state === 'ADVANCING';

    // Build advance button
    let advanceBtnContent, advanceBtnClass, advanceBtnDisabled;
    if (allDone) {
        advanceBtnContent = '<i class="fas fa-flag-checkered"></i> Fin de Temporada';
        advanceBtnClass = 'career-btn-advance';
        advanceBtnDisabled = false;
    } else if (isAdvancing) {
        advanceBtnContent = '<i class="fas fa-pause"></i> Pausar';
        advanceBtnClass = 'career-btn-advance career-btn-pause';
        advanceBtnDisabled = false;
    } else {
        advanceBtnContent = '<i class="fas fa-play"></i> Avanzar';
        advanceBtnClass = 'career-btn-advance';
        advanceBtnDisabled = career.state === 'EVENT_PENDING' || career.state === 'EVENT_RUNNING' || career.state === 'FAST_SIM' || career.state === 'SKIPPING';
    }

    // Build calendar strip (2 past + today + 2 future)
    function buildCalendarStrip(centerDate, calendar) {
        const days = [];
        for (let i = -2; i <= 2; i++) {
            const d = i < 0 ? addDays(centerDate, i) : i === 0 ? centerDate : addDays(centerDate, i);
            const evts = calendar.filter(e => dateEquals(e.date, d));
            days.push({ date: d, offset: i, events: evts });
        }
        return days.map(({ date, offset, events }) => {
            const dow = DAY_SHORT[dayOfWeek(date)];
            const isCurrent = offset === 0;
            const evtDots = events.map(e => {
                const preset = TOURNAMENT_PRESETS[e.presetId];
                const color = preset?.color || '#8b5cf6';
                const done = e.status === 'COMPLETED';
                return `<span class="cal-strip-dot${done ? ' cal-strip-dot-done' : ''}" style="background:${color}" title="${e.name}"></span>`;
            }).join('');
            return `<div class="cal-strip-day${isCurrent ? ' cal-strip-today' : ''}" data-offset="${offset}">
                <div class="cal-strip-dow">${dow}</div>
                <div class="cal-strip-num">${date.day}</div>
                <div class="cal-strip-month">${MONTH_SHORT[date.month - 1]}</div>
                <div class="cal-strip-dots">${evtDots}</div>
            </div>`;
        }).join('');
    }

    const calendarStripHtml = buildCalendarStrip(career.currentDate, career.calendar);

    // PR summary for panel card
    const prTop3 = lb.slice(0, 3);
    const totalEvents = completedEvents.length;

    container.innerHTML = `
    <div class="career-header">
        <div class="career-header-left">
            <div class="career-title"><i class="fas fa-road"></i> MODO CARRERA</div>
            <div class="career-season">${info.label} — ${info.yearLabel}</div>
            ${human ? `<div class="career-you-line" id="career-you-line" data-player-id="${human.id}" title="Ver tu ficha">${youLineHtml(career, human, humanRank)}</div>` : ''}
        </div>
        <div class="career-header-center">
            <div class="cal-strip-container">
                <div class="cal-strip-track">${calendarStripHtml}</div>
            </div>
        </div>
        <div class="career-header-right">
            <button id="career-btn-advance" class="${advanceBtnClass}"${advanceBtnDisabled ? ' disabled' : ''}>${advanceBtnContent}</button>
            <button id="career-btn-add-players" class="career-btn-back"${['IDLE', 'EVENT_PENDING'].includes(career.state) ? '' : ' disabled style="opacity:0.45;cursor:default;"'} title="Añadir jugadores del roster a esta carrera"><i class="fas fa-user-plus"></i> Jugadores</button>
            <button id="career-btn-back" class="career-btn-back"><i class="fas fa-arrow-left"></i> Menu</button>
        </div>
    </div>
    <div class="career-body career-panel-grid">
        <!-- PROXIMO EVENTO (prominent, top center) -->
        <div class="career-panel-main">
            ${nextUpcoming ? `
            <div class="career-next-event-panel panel">
                <div class="career-event-card-big" style="background-image: linear-gradient(to right, rgba(15,23,42,0.9) 0%, rgba(15,23,42,0.6) 50%, rgba(15,23,42,0) 100%), url('img/torneos/${nextUpcoming.presetId.startsWith('FNCS') ? 'FNCS' : nextUpcoming.presetId.includes('CASH_CUP') ? 'CASH_CUP' : nextUpcoming.presetId === 'ELIMINATION_CUP' ? 'ELIMINATION' : nextUpcoming.presetId.startsWith('DREAMHACK') ? 'DREAMHACK' : nextUpcoming.presetId}_bg.png'); background-size: cover; background-position: center; border: 1px solid rgba(255,255,255,0.1);">
                    <div class="career-event-main-info">
                        <div class="career-event-label">PROXIMO EVENTO</div>
                        <div class="career-event-name-big">${nextUpcoming.name}</div>
                        <div class="career-event-day-big">${dateToLongString(nextUpcoming.date)}</div>
                        <div class="career-event-stats">
                            <span>${career.presetConfig(nextUpcoming.presetId)?.playersPerMatch || 16} jug/lobby</span>
                            <span>${TOURNAMENT_PRESETS[nextUpcoming.presetId]?.elimination ? 'Sin límite de partidas' : `${TOURNAMENT_PRESETS[nextUpcoming.presetId]?.maxGames || 6} partidas`}</span>
                        </div>
                        ${nextUpcoming.qualifiesFrom || nextUpcoming.gfDay ? '<div class="career-event-qualify"><i class="fas fa-lock"></i> Solo clasificados</div>' : '<div class="career-event-qualify career-event-open"><i class="fas fa-lock-open"></i> Abierto</div>'}
                        ${human ? (humanInNext
                            ? '<div class="career-you-chip career-you-in"><i class="fas fa-gamepad"></i> Participas</div>'
                            : `<div class="career-you-chip career-you-out"><i class="fas fa-ban"></i> ${nextUpcoming.qualifiesFrom || nextUpcoming.fncsPhase ? 'No te has clasificado' : 'No participas'}</div>`) : ''}
                    </div>
                    <div class="career-event-buttons-big">
                        <button id="career-btn-play" class="career-btn-play"${career.state === 'EVENT_PENDING' ? '' : ' disabled'}>
                            <i class="fas fa-play"></i> ${resumableEventId ? 'Continuar Torneo' : (human && !humanInNext ? 'Ver Evento' : 'Jugar Evento')}
                        </button>
                        <button id="career-btn-fastsim" class="career-btn-fastsim"${(career.state === 'EVENT_PENDING' && !resumableEventId) ? '' : ' disabled'} title="${resumableEventId ? 'No disponible: hay un torneo en directo pendiente de continuar' : ''}">
                            <i class="fas fa-bolt"></i> Simulacion Rapida
                        </button>
                    </div>
                </div>
            </div>` : `
            <div class="career-next-event-panel panel">
                <div class="career-event-card-big" style="text-align: center; justify-content: center;">
                    <div style="font-size: 2.5rem; margin-bottom: 1rem;">&#127942;</div>
                    <div style="font-weight: 800; font-size: 1.2rem; color: var(--text-primary);">No quedan mas eventos</div>
                    <div style="color: var(--text-secondary); margin-top: 0.5rem;">Pulsa "Fin de Temporada" para pasar a la siguiente</div>
                </div>
            </div>`}
        </div>

        <!-- 3 CLICKABLE PANELS below -->
        <div class="career-panel-cards">
            <!-- CALENDARIO -->
            <div class="career-card interactive-card panel right-card" id="career-panel-calendar">
                <div class="right-card__row">
                    <div class="right-card__left">
                        <div class="right-card__icon"><i class="fas fa-calendar-alt"></i></div>
                        <div class="right-card__text">
                            <div class="right-card__title">CALENDARIO</div>
                            <div class="right-card__desc">${totalEvents} eventos completados de ${career.calendar.length}</div>
                        </div>
                    </div>
                    <div class="right-card__arrow"><i class="fas fa-chevron-right"></i></div>
                </div>
            </div>

            <!-- POWER RANKING -->
            <div class="career-card interactive-card panel right-card" id="career-panel-pr">
                <div class="right-card__row">
                    <div class="right-card__left">
                        <div class="right-card__icon" style="background: rgba(251,191,36,0.12); border-color: rgba(251,191,36,0.3); color: #fbbf24;"><i class="fas fa-chart-line"></i></div>
                        <div class="right-card__text">
                            <div class="right-card__title">POWER RANKING</div>
                            <div class="right-card__desc">${prTop3.length > 0 ? `#1 ${prTop3[0].nombre} (${prTop3[0].prPoints} PR)` : 'Sin datos aun'}</div>
                        </div>
                    </div>
                    <div class="right-card__arrow"><i class="fas fa-chevron-right"></i></div>
                </div>
            </div>

            <!-- FORMATOS -->
            <div class="career-card interactive-card panel right-card" id="career-panel-formats">
                <div class="right-card__row">
                    <div class="right-card__left">
                        <div class="right-card__icon" style="background: rgba(236,72,153,0.12); border-color: rgba(236,72,153,0.3); color: #ec4899;"><i class="fas fa-book"></i></div>
                        <div class="right-card__text">
                            <div class="right-card__title">FORMATOS</div>
                            <div class="right-card__desc">Cash Cup, FNCS, DreamHack</div>
                        </div>
                    </div>
                    <div class="right-card__arrow"><i class="fas fa-chevron-right"></i></div>
                </div>
            </div>

            <!-- FNCS -->
            <div class="career-card interactive-card panel right-card" id="career-panel-fncs">
                <div class="right-card__row">
                    <div class="right-card__left">
                        <div class="right-card__icon" style="background: rgba(139,92,246,0.12); border-color: rgba(139,92,246,0.3); color: #8b5cf6;"><i class="fas fa-list-ol"></i></div>
                        <div class="right-card__text">
                            <div class="right-card__title">FNCS</div>
                            <div class="right-card__desc">Acumulativo, Clasificados, Semifinales</div>
                        </div>
                    </div>
                    <div class="right-card__arrow"><i class="fas fa-chevron-right"></i></div>
                </div>
            </div>

            <!-- HISTORIAL -->
            <div class="career-card interactive-card panel right-card" id="career-panel-history">
                <div class="right-card__row">
                    <div class="right-card__left">
                        <div class="right-card__icon" style="background: rgba(16,185,129,0.12); border-color: rgba(16,185,129,0.3); color: #10b981;"><i class="fas fa-clock-rotate-left"></i></div>
                        <div class="right-card__text">
                            <div class="right-card__title">HISTORIAL</div>
                            <div class="right-card__desc">${career.seasonHistory.length} temporada${career.seasonHistory.length === 1 ? '' : 's'} archivada${career.seasonHistory.length === 1 ? '' : 's'}</div>
                        </div>
                    </div>
                    <div class="right-card__arrow"><i class="fas fa-chevron-right"></i></div>
                </div>
            </div>

            <!-- TABLÓN DE ANUNCIOS -->
            <div class="career-card interactive-card panel right-card" id="career-panel-bulletin">
                <div class="right-card__row">
                    <div class="right-card__left">
                        <div class="right-card__icon" style="background: rgba(244,114,182,0.12); border-color: rgba(244,114,182,0.3); color: #f472b6;"><i class="fas fa-bullhorn"></i></div>
                        <div class="right-card__text">
                            <div class="right-card__title">TABLÓN DE ANUNCIOS</div>
                            <div class="right-card__desc">${(career.bulletin || []).length ? `${career.bulletin.length} anuncio${career.bulletin.length === 1 ? '' : 's'}: ${escapeHtmlCareer(_bulletinHeadline(career.bulletin[0]))}` : 'Cambios de spot y mapas de cada torneo'}</div>
                        </div>
                    </div>
                    <div class="right-card__arrow"><i class="fas fa-chevron-right"></i></div>
                </div>
            </div>
        </div>
    </div>

    <!-- HISTORY MODAL -->
    <div id="career-history-modal" class="menu-modal-overlay">
        <div class="menu-modal-card career-modal-wide">
            <div class="menu-modal-header">
                <h3 id="career-history-title"><i class="fas fa-clock-rotate-left"></i> Historial de Temporadas</h3>
                <button id="career-history-close" class="menu-modal-close">&times;</button>
            </div>
            <div id="career-history-body" class="scroll-area" style="padding: 1rem; max-height: 65vh;">
            </div>
        </div>
    </div>

    <!-- BULLETIN MODAL -->
    <div id="career-bulletin-modal" class="menu-modal-overlay">
        <div class="menu-modal-card career-modal-wide">
            <div class="menu-modal-header">
                <h3><i class="fas fa-bullhorn"></i> Tablón de Anuncios</h3>
                <button id="career-bulletin-close" class="menu-modal-close">&times;</button>
            </div>
            <div class="career-bulletin-filters" id="career-bulletin-filters">
                <button class="career-bulletin-chip active" data-filter="all">Todo</button>
                <button class="career-bulletin-chip" data-filter="spotMoves">Cambios de spot</button>
                <button class="career-bulletin-chip" data-filter="spotMap">Mapas de spots</button>
                <button class="career-bulletin-chip" data-filter="duos">Dúos</button>
            </div>
            <div id="career-bulletin-body" class="scroll-area" style="padding: 1rem; max-height: 62vh;"></div>
        </div>
    </div>
    <div id="career-spotmap-modal" class="menu-modal-overlay">
        <div class="menu-modal-card" style="max-width: min(820px, calc(100vh - 6rem)); max-height: 96vh; overflow: hidden;">
            <div class="menu-modal-header">
                <h3 id="career-spotmap-title"><i class="fas fa-map"></i> Mapa de spots</h3>
                <button id="career-spotmap-close" class="menu-modal-close">&times;</button>
            </div>
            <div style="padding: 0.75rem 1rem 0.9rem;">
                <canvas id="career-spotmap-canvas" style="width: min(100%, calc(96vh - 9.5rem)); aspect-ratio: 1 / 1; border-radius: 10px; display: block; margin: 0 auto;"></canvas>
                <div class="career-spotmap-legend"><span><i style="background:rgba(255,255,255,0.4)"></i> Libre</span><span><i style="background:rgba(250,204,21,0.8)"></i> 1 jugador</span><span><i style="background:rgba(239,68,68,0.8)"></i> Compartido</span></div>
            </div>
        </div>
    </div>

    <!-- CALENDAR MODAL -->
    <div id="career-calendar-modal" class="menu-modal-overlay">
        <div class="menu-modal-card career-modal-wide">
            <div class="menu-modal-header">
                <h3><i class="fas fa-calendar-alt"></i> Calendario</h3>
                <div class="cal-nav">
                    <button id="cal-prev" class="cal-nav-btn"><i class="fas fa-chevron-left"></i></button>
                    <span id="cal-month-label" class="cal-month-label"></span>
                    <button id="cal-next" class="cal-nav-btn"><i class="fas fa-chevron-right"></i></button>
                </div>
                <button id="career-calendar-close" class="menu-modal-close">&times;</button>
            </div>
            <div class="cal-layout">
                <div id="career-calendar-body" class="career-calendar-body">
                </div>
                <aside id="career-calendar-side" class="cal-side"></aside>
            </div>
        </div>
    </div>

    <!-- POWER RANKING MODAL -->
    <div id="career-pr-modal" class="menu-modal-overlay">
        <div class="menu-modal-card career-modal-wide">
            <div class="menu-modal-header">
                <h3><i class="fas fa-chart-line"></i> Power Ranking</h3>
                <button id="career-pr-close" class="menu-modal-close">&times;</button>
            </div>
            <div id="career-pr-body" class="scroll-area" style="padding: 1rem; max-height: 65vh;">
            </div>
        </div>
    </div>

    <!-- PLAYER DETAIL MODAL -->
    <div id="career-player-modal" class="menu-modal-overlay">
        <div class="menu-modal-card career-modal-wide">
            <div class="menu-modal-header">
                <h3 id="career-player-title"><i class="fas fa-user"></i> Jugador</h3>
                <button id="career-player-close" class="menu-modal-close">&times;</button>
            </div>
            <div id="career-player-body" class="scroll-area" style="padding: 1rem; max-height: 65vh;">
            </div>
        </div>
    </div>

    <!-- FORMATOS MODAL -->
    <div id="career-formats-modal" class="menu-modal-overlay">
        <div class="menu-modal-card career-modal-wide">
            <div class="menu-modal-header">
                <h3><i class="fas fa-book"></i> Formatos de Torneos</h3>
                <button id="career-formats-close" class="menu-modal-close">&times;</button>
            </div>
            <div class="career-formats-tabs">
                <button class="career-format-tab active" data-tab="cashcup"><i class="fas fa-coins"></i> Cash Cup</button>
                <button class="career-format-tab" data-tab="fncs"><i class="fas fa-crown"></i> FNCS</button>
                <button class="career-format-tab" data-tab="dreamhack"><i class="fas fa-gamepad"></i> DreamHack</button>
            </div>
            <div id="career-formats-body" class="scroll-area" style="padding: 1.5rem; max-height: 60vh;">
            </div>
        </div>
    </div>

    <!-- FNCS MODAL -->
    <div id="career-fncs-modal" class="menu-modal-overlay">
        <div class="menu-modal-card career-modal-wide">
            <div class="menu-modal-header">
                <h3><i class="fas fa-crown"></i> FNCS</h3>
                <button id="career-fncs-close" class="menu-modal-close">&times;</button>
            </div>
            <div class="career-formats-tabs" id="career-fncs-tabs">
                <button class="career-format-tab active" data-fncs-tab="cumulative"><i class="fas fa-list-ol"></i> Tabla Acumulativa</button>
                <button class="career-format-tab" data-fncs-tab="qualified"><i class="fas fa-trophy"></i> Clasificados a Grands</button>
                <button class="career-format-tab" data-fncs-tab="semis"><i class="fas fa-sitemap"></i> Semifinales</button>
            </div>
            <div id="career-fncs-body" class="scroll-area" style="padding: 1rem; max-height: 60vh;">
            </div>
        </div>
    </div>

    <!-- Event results modal -->
    <div id="career-results-modal" class="menu-modal-overlay">
        <div class="menu-modal-card" style="max-width: 700px; max-height: 80vh;">
            <div class="menu-modal-header">
                <h3 id="career-results-title"><i class="fas fa-trophy"></i> Resultados</h3>
                <button id="career-results-close" class="menu-modal-close">&times;</button>
            </div>
            <div id="career-results-body" class="scroll-area" style="padding: 1rem;">
            </div>
        </div>
    </div>
    `;

    // --- Wire events ---

    // Advance / Pause button
    document.getElementById('career-btn-advance')?.addEventListener('click', () => {
        if (allDone) {
            career.endSeason();
            renderCareerUI(career);
        } else if (isAdvancing) {
            career.stopAdvancing();
        } else {
            career.startAdvancing();
        }
    });

    // Play event (full sim) — o "Continuar Torneo" si se dejó a mitad con "Volver"
    document.getElementById('career-btn-play')?.addEventListener('click', () => {
        if (career.state !== 'EVENT_PENDING') return;
        if (resumableEventId && typeof window.restoreTournamentFromStorage === 'function') {
            const careerUiEl = document.getElementById('career-ui');
            if (careerUiEl) careerUiEl.style.display = 'none';
            window.restoreTournamentFromStorage();
        } else {
            career.startEvent();
        }
    });

    // Fast sim
    document.getElementById('career-btn-fastsim')?.addEventListener('click', () => {
        if (career.state === 'EVENT_PENDING' && !resumableEventId) {
            const event = career.currentEvent;
            if (event) career.fastSimulateEvent(event);
        }
    });

    document.getElementById('career-btn-add-players')?.addEventListener('click', () => _openAddPlayersModal(career));

    // Back to menu
    document.getElementById('career-btn-back')?.addEventListener('click', () => {
        if (career._advanceInterval) {
            clearInterval(career._advanceInterval);
            career._advanceInterval = null;
        }
        if (career.state === 'ADVANCING') {
            career.state = 'IDLE';
        }
        saveCareerCheckpoint(career); // antes solo se guardaba al pintar: los días avanzados se perdían
        document.getElementById('career-ui').style.display = 'none';
        document.getElementById('menu-ui').style.display = '';
    });

    // --- Calendar panel ---
    document.getElementById('career-panel-calendar')?.addEventListener('click', () => {
        _openCalendarModal(career);
    });

    // --- PR panel ---
    document.getElementById('career-panel-pr')?.addEventListener('click', () => {
        _openPRModal(career);
    });

    // Línea "tu jugador" de la cabecera → su ficha
    document.getElementById('career-you-line')?.addEventListener('click', () => {
        if (career.human) _openPlayerDetailModal(career, career.human.id);
    });

    // --- Formats panel ---
    document.getElementById('career-panel-formats')?.addEventListener('click', () => {
        _openFormatsModal(career);
    });

    // --- FNCS panel ---
    document.getElementById('career-panel-fncs')?.addEventListener('click', () => {
        _openFNCSModal(career);
    });

    // --- Tablón de anuncios ---
    document.getElementById('career-panel-bulletin')?.addEventListener('click', () => _openBulletinModal(career));

    // --- Historial de temporadas panel ---
    document.getElementById('career-panel-history')?.addEventListener('click', () => {
        _openHistoryModal(career);
    });

    // Close modals
    document.getElementById('career-calendar-close')?.addEventListener('click', () => {
        document.getElementById('career-calendar-modal').classList.remove('active');
    });
    document.getElementById('career-pr-close')?.addEventListener('click', () => {
        document.getElementById('career-pr-modal').classList.remove('active');
    });
    document.getElementById('career-formats-close')?.addEventListener('click', () => {
        document.getElementById('career-formats-modal').classList.remove('active');
    });
    document.getElementById('career-results-close')?.addEventListener('click', () => {
        document.getElementById('career-results-modal').classList.remove('active');
    });

    document.getElementById('career-fncs-close')?.addEventListener('click', () => {
        document.getElementById('career-fncs-modal').classList.remove('active');
    });

    // Close modals on overlay click
    document.getElementById('career-player-close')?.addEventListener('click', () => {
        document.getElementById('career-player-modal').classList.remove('active');
    });

    document.getElementById('career-history-close')?.addEventListener('click', () => {
        document.getElementById('career-history-modal').classList.remove('active');
    });
    document.getElementById('career-bulletin-close')?.addEventListener('click', () => {
        document.getElementById('career-bulletin-modal').classList.remove('active');
    });
    document.getElementById('career-spotmap-close')?.addEventListener('click', () => {
        document.getElementById('career-spotmap-modal').classList.remove('active');
    });

    ['career-calendar-modal', 'career-pr-modal', 'career-formats-modal', 'career-results-modal', 'career-fncs-modal', 'career-player-modal', 'career-history-modal', 'career-bulletin-modal', 'career-spotmap-modal'].forEach(id => {
        document.getElementById(id)?.addEventListener('click', (e) => {
            if (e.target.id === id) e.target.classList.remove('active');
        });
    });
}

// --- TABLÓN DE ANUNCIOS ---

function _bulletinHeadline(e) {
    if (!e) return '';
    if (e.type === 'spotMap') return `Mapa de spots: ${e.eventName}`;
    if (e.type === 'playersJoined') {
        const n = (e.players || []).length;
        return n === 1 ? `${e.players[0].nombre} se une a la carrera` : `${n} jugadores se unen a la carrera`;
    }
    if (e.type === 'duos') {
        const items = e.items || [];
        const nNew = items.filter(i => i.kind === 'new').length, nSplit = items.filter(i => i.kind === 'split').length;
        const nReq = items.filter(i => i.kind === 'request').length;
        if (e.kind === 'inicio') return `${nNew} dúos formados`;
        if (!nNew && !nSplit && nReq) return nReq === 1 ? `${items.find(i => i.kind === 'request').a.nombre} te pide jugar juntos` : `${nReq} peticiones de dúo`;
        const ans = items.find(i => i.kind === 'answer');
        if (!nNew && !nSplit && ans) return `${ans.a.nombre} ${ans.accepted ? 'acepta' : 'rechaza'} jugar con ${ans.b.nombre}`;
        if (items.length === 1) {
            const i = items[0];
            return i.kind === 'new' ? `Nuevo dúo: ${i.a.nombre} y ${i.b.nombre}` : `Split: ${i.a.nombre} y ${i.b.nombre}`;
        }
        return [nNew ? `${nNew} dúo${nNew === 1 ? '' : 's'} nuevo${nNew === 1 ? '' : 's'}` : '', nSplit ? `${nSplit} split${nSplit === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ');
    }
    if (e.type === 'spotMoves') {
        const n = (e.moves || []).length;
        if (e.kind === 'manual') return `${e.moves[0]?.nombre} cambia de spot`;
        const g = _groupDuoMoves(activeCareer, e).length;
        if (e.kind === 'duos') return `${g} cambio${g === 1 ? '' : 's'} de spot de dúo`;
        return `${g} cambio${g === 1 ? '' : 's'} de spot${e.eventName ? ' · ' + e.eventName : ''}`;
    }
    return '';
}

// Cambios de spot de un anuncio, con los dos de un dúo juntos ({...move, mate}): en los de dúo
// (kind 'duos') van seguidos de dos en dos con el mismo cambio; en los demás, si son pareja ahora.
function _groupDuoMoves(career, e) {
    const moves = e.moves || [], out = [];
    for (let i = 0; i < moves.length; i++) {
        const m = moves[i], nx = moves[i + 1];
        const same = nx && nx.from === m.from && nx.to === m.to;
        const pair = same && (e.kind === 'duos' || (career && teamOf(career, m.id) && [teamOf(career, m.id).a, teamOf(career, m.id).b].includes(nx.id)));
        if (pair) { out.push({ ...m, mate: nx }); i++; } else out.push(m);
    }
    return out;
}

function _openBulletinModal(career, filter = 'all') {
    const modal = document.getElementById('career-bulletin-modal');
    const body = document.getElementById('career-bulletin-body');
    if (!modal || !body) return;

    const entries = (career.bulletin || []).filter(e => filter === 'all' || e.type === filter);
    document.querySelectorAll('#career-bulletin-filters .career-bulletin-chip').forEach(b => {
        b.classList.toggle('active', b.dataset.filter === filter);
        b.onclick = () => _openBulletinModal(career, b.dataset.filter);
    });

    const mine = career.human?.id;
    const nameHtml = (m) => `${escapeHtmlCareer(m.nombre)}${m.id === mine ? ' <span class="career-you-tag">TÚ</span>' : ''}`;
    const sp = (s) => escapeHtmlCareer(s || '—');

    body.innerHTML = entries.length ? entries.map(e => {
        const when = `${escapeHtmlCareer(e.dateString || '')} · Temporada ${e.season ?? '-'}`;
        if (e.type === 'spotMap') {
            const n = (e.participants || []).length;
            const units = _spotMapEntries(e.participants || [], e.duoTeams);
            const duos = units.filter(u => u.ids.length === 2).length;
            const counts = {};
            units.forEach(u => { if (u.spot) counts[u.spot] = (counts[u.spot] || 0) + 1; });
            const shared = Object.values(counts).filter(c => c > 1).length;
            return `<div class="career-bulletin-item">
                <div class="career-bulletin-icon" style="color:#60a5fa;"><i class="fas fa-map"></i></div>
                <div class="career-bulletin-main">
                    <div class="career-bulletin-title">Mapa de spots · ${escapeHtmlCareer(e.eventName || '')}</div>
                    <div class="career-bulletin-sub">${when} · ${duos ? `${duos} dúos` : `${n} participantes`} · ${shared} spot${shared === 1 ? '' : 's'} compartido${shared === 1 ? '' : 's'}</div>
                </div>
                ${n ? `<button class="career-bulletin-btn" data-map="${e.id}"><i class="fas fa-map-location-dot"></i> Ver mapa</button>` : '<span class="career-bulletin-sub">mapa archivado</span>'}
            </div>`;
        }
        if (e.type === 'duos') {
            const why = { prueba: 'no cuajó en su periodo de prueba', resultados: 'no dan el resultado esperado', cabreo: 'se han cabreado', fichaje: '' };
            const list = (e.items || []).map(i => {
                if (i.kind === 'request') return `<div class="career-bulletin-move"><i class="fas fa-envelope" style="color:#fbbf24"></i> ${nameHtml(i.a)} le pide jugar juntos a ${nameHtml(i.b)} <small>(contéstale desde tu ficha)</small></div>`;
                if (i.kind === 'answer') return `<div class="career-bulletin-move"><i class="fas fa-${i.accepted ? 'check' : 'xmark'}" style="color:${i.accepted ? '#34d399' : '#f87171'}"></i> ${nameHtml(i.a)} ${i.accepted ? 'acepta' : 'rechaza'} la petición de ${nameHtml(i.b)}</div>`;
                if (i.kind === 'split' && i.reason === 'decision') return `<div class="career-bulletin-move"><i class="fas fa-heart-crack" style="color:#f87171"></i> Split: ${nameHtml(i.a)} y ${nameHtml(i.b)} · ${escapeHtmlCareer(i.leaver?.nombre || '')} decide separarse</div>`;
                if (i.kind === 'new') return `<div class="career-bulletin-move"><i class="fas fa-handshake" style="color:#34d399"></i> ${nameHtml(i.a)} y ${nameHtml(i.b)} · química ${'★'.repeat(Math.round(i.chem || 0))}${'☆'.repeat(Math.max(0, 6 - Math.round(i.chem || 0)))}${i.spot ? ` · <b>${sp(i.spot)}</b>` : ''}${i.reason === 'fichaje' ? ' <small>(ya lo tenían hablado)</small>' : i.reason === 'peticion' ? ' <small>(por petición)</small>' : i.reason === 'roster' ? ' <small>(dúo del roster)</small>' : ''}</div>`;
                const reason = i.reason === 'fichaje' && i.leaver && i.to
                    ? `${escapeHtmlCareer(i.leaver.nombre)} se va con ${escapeHtmlCareer(i.to.nombre)}`
                    : (why[i.reason] || '');
                return `<div class="career-bulletin-move"><i class="fas fa-heart-crack" style="color:#f87171"></i> Split: ${nameHtml(i.a)} y ${nameHtml(i.b)}${i.events ? ` <span>tras ${i.events} torneo${i.events === 1 ? '' : 's'}</span>` : ''}${reason ? ` · ${reason}` : ''}</div>`;
            }).join('');
            const sub = e.kind === 'inicio' ? 'Primeros dúos de la carrera' : e.kind === 'peticion' ? 'Decisión de un jugador' : e.kind === 'evento' ? `Tras ${escapeHtmlCareer(e.eventName || 'el torneo')}` : 'Durante la temporada';
            return `<div class="career-bulletin-item">
                <div class="career-bulletin-icon" style="color:#a78bfa;"><i class="fas fa-user-group"></i></div>
                <div class="career-bulletin-main">
                    <div class="career-bulletin-title">${escapeHtmlCareer(_bulletinHeadline(e))}</div>
                    <div class="career-bulletin-sub">${when} · ${sub}</div>
                    <div class="career-bulletin-moves">${list}</div>
                </div>
            </div>`;
        }
        if (e.type === 'playersJoined') {
            const list = (e.players || []).map(p => `<div class="career-bulletin-move">${nameHtml(p)} <span>OVR ${p.ovr ?? '-'}</span> · <b>${sp(p.spot)}</b></div>`).join('');
            return `<div class="career-bulletin-item">
                <div class="career-bulletin-icon" style="color:#34d399;"><i class="fas fa-user-plus"></i></div>
                <div class="career-bulletin-main">
                    <div class="career-bulletin-title">${escapeHtmlCareer(_bulletinHeadline(e))}</div>
                    <div class="career-bulletin-sub">${when} · los eventos anteriores cuentan como no jugados</div>
                    <div class="career-bulletin-moves">${list}</div>
                </div>
            </div>`;
        }
        const label = e.kind === 'duos' ? 'Spot de dúo' : e.kind === 'torneo' ? 'Durante el torneo' : e.kind === 'manual' ? 'Cambio manual' : e.kind === 'dia' ? 'Durante la temporada' : e.kind === 'noche' ? 'Entre el Día 1 y el Día 2' : e.kind === 'previo' ? 'Antes del evento' : 'Tras el evento';
        const moves = _groupDuoMoves(career, e).map(m => `<div class="career-bulletin-move">${m.mate ? `${nameHtml(m)} x ${nameHtml(m.mate)}` : nameHtml(m)}: <span>${sp(m.from)}</span> <i class="fas fa-arrow-right"></i> <b>${sp(m.to)}</b>${m.reason === 'loot' ? ' <small title="Su spot tenía menos cofres de los que pide su nivel">(poco loot para su nivel)</small>' : ''}</div>`).join('');
        return `<div class="career-bulletin-item">
            <div class="career-bulletin-icon" style="color:#f472b6;"><i class="fas fa-shuffle"></i></div>
            <div class="career-bulletin-main">
                <div class="career-bulletin-title">${e.kind === 'duos' ? 'Cambios de spot de dúo' : e.kind === 'manual' || !e.eventName ? 'Cambios de spot' : `Cambios de spot · ${escapeHtmlCareer(e.eventName)}`}</div>
                <div class="career-bulletin-sub">${when} · ${label}</div>
                <div class="career-bulletin-moves">${moves}</div>
            </div>
        </div>`;
    }).join('') : `<div style="text-align:center; color:var(--text-secondary); padding:2.5rem 1rem;">Todavía no hay anuncios. Antes de cada evento aparecerá el mapa de spots de sus participantes, y aquí se irán anotando los cambios de spot.</div>`;

    body.onclick = (ev) => {
        const btn = ev.target.closest('[data-map]');
        if (!btn) return;
        const entry = (career.bulletin || []).find(x => x.id === Number(btn.dataset.map));
        if (entry) _openSpotMapModal(career, entry);
    };
    modal.classList.add('active');
}

let _spotMapImg = null;

function _openSpotMapModal(career, entry) {
    const modal = document.getElementById('career-spotmap-modal');
    const canvas = document.getElementById('career-spotmap-canvas');
    if (!modal || !canvas) return;
    document.getElementById('career-spotmap-title').innerHTML = `<i class="fas fa-map"></i> Mapa de spots · ${escapeHtmlCareer(entry.eventName || '')}`;
    modal.classList.add('active');
    if (!_spotMapImg) { _spotMapImg = new Image(); _spotMapImg.src = 'img/mapa.png'; }
    const draw = () => requestAnimationFrame(() => _drawSpotMap(canvas, entry.participants || [], career.human?.id, entry.duoTeams));
    if (_spotMapImg.complete) draw(); else _spotMapImg.onload = draw;
}

// Lo que se pinta en el mapa de spots: un jugador, o un dúo entero ("A x B", con el spot de dúo)
function _spotMapEntries(participants, duoTeams) {
    const byId = new Map(participants.map(([id, nombre, ovr, spot]) => [id, { id, nombre, ovr, spot }]));
    const out = [], used = new Set();
    for (const [a, b] of duoTeams || []) {
        const pa = byId.get(a), pb = byId.get(b);
        if (!pa || !pb || used.has(a) || used.has(b)) continue;
        used.add(a); used.add(b);
        out.push({ ids: [a, b], nombre: `${pa.nombre} x ${pb.nombre}`, ovr: (pa.ovr + pb.ovr) / 2, spot: pa.spot || pb.spot });
    }
    for (const p of byId.values()) if (!used.has(p.id)) out.push({ ids: [p.id], nombre: p.nombre, ovr: p.ovr, spot: p.spot });
    return out;
}

// Mismo aspecto que el "Mapa de spots" del torneo: zonas libres / 1 jugador / compartidas
// duoTeams ([[idA, idB], ...], mapas de Duos): cada dúo sale una vez, como "A x B", en su spot de dúo.
function _drawSpotMap(canvas, participants, humanId, duoTeams = null) {
    const size = Math.max(240, Math.round(canvas.offsetWidth || 700));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(size * dpr); canvas.height = Math.round(size * dpr);
    const w = size, h = size;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (_spotMapImg && _spotMapImg.complete && _spotMapImg.naturalWidth > 0) ctx.drawImage(_spotMapImg, 0, 0, w, h);
    else { ctx.fillStyle = '#0c1220'; ctx.fillRect(0, 0, w, h); }
    ctx.fillStyle = 'rgba(0,0,0,0.30)';
    ctx.fillRect(0, 0, w, h);

    const bySpot = {};
    _spotMapEntries(participants, duoTeams).forEach(x => { if (x.spot) (bySpot[x.spot] = bySpot[x.spot] || []).push(x); });
    const pw = w / 100;

    Object.entries(SPOT_COORDS).forEach(([name, c]) => {
        const area = CITY_AREAS[name];
        if (!area) return;
        const list = (bySpot[name] || []).sort((a, b) => b.ovr - a.ovr);
        const n = list.length;
        const fill = n === 0 ? 'rgba(255,255,255,0.22)' : n === 1 ? 'rgba(250,204,21,0.50)' : 'rgba(239,68,68,0.52)';
        const stroke = n === 0 ? 'rgba(255,255,255,0.45)' : n === 1 ? 'rgba(250,204,21,0.9)' : 'rgba(239,68,68,0.9)';
        const cx = c.x * pw, cy = c.y * pw;
        ctx.beginPath();
        if (area.radius) ctx.arc(cx, cy, area.radius * pw, 0, Math.PI * 2);
        else ctx.roundRect(cx - (area.w / 2) * pw, cy - (area.h / 2) * pw, area.w * pw, area.h * pw, 3);
        ctx.fillStyle = fill; ctx.fill();
        ctx.strokeStyle = stroke; ctx.lineWidth = n ? 2 : 1; ctx.stroke();
        if (!n) return;

        const fontSize = Math.max(8, Math.min(12, pw * 1.05));
        ctx.font = `bold ${fontSize}px 'Outfit', 'Inter', sans-serif`;
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        const lineH = fontSize + 2;
        const startY = cy - (lineH * n) / 2 + lineH / 2;
        list.forEach((p, i) => {
            const y = startY + i * lineH;
            // (que no se corte en los bordes del mapa)
            const half = ctx.measureText(p.nombre).width / 2 + 3;
            const x = Math.min(w - half, Math.max(half, cx));
            ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.75)';
            ctx.strokeText(p.nombre, x, y);
            ctx.fillStyle = p.ids.includes(humanId) ? '#c4b5fd' : n === 1 ? '#fef08a' : '#fca5a5';
            ctx.fillText(p.nombre, x, y);
        });
    });
}

// --- CALENDAR MODAL ---

function _openCalendarModal(career) {
    const modal = document.getElementById('career-calendar-modal');
    if (!modal) return;

    // Initialize view to current date
    career._calViewMonth = career.currentDate.month;
    career._calViewYear = career.currentDate.year;
    // Día seleccionado: hoy si hay evento; si no, el próximo evento
    const focus = career.todayEvent ? career.currentDate : (career.nextEvent ? career.nextEvent.date : career.currentDate);
    career._calSel = { year: focus.year, month: focus.month, day: focus.day };
    if (focus !== career.currentDate) { career._calViewMonth = focus.month; career._calViewYear = focus.year; }

    _renderCalendarMonth(career);
    modal.classList.add('active');

    // Nav buttons (only attach once)
    const prevBtn = document.getElementById('cal-prev');
    const nextBtn = document.getElementById('cal-next');

    if (prevBtn && !prevBtn.dataset.listener) {
        prevBtn.addEventListener('click', () => {
            if (!activeCareer) return;
            activeCareer._calViewMonth--;
            if (activeCareer._calViewMonth < 1) { activeCareer._calViewMonth = 12; activeCareer._calViewYear--; }
            _renderCalendarMonth(activeCareer);
        });
        prevBtn.dataset.listener = 'true';
    }

    if (nextBtn && !nextBtn.dataset.listener) {
        nextBtn.addEventListener('click', () => {
            if (!activeCareer) return;
            activeCareer._calViewMonth++;
            if (activeCareer._calViewMonth > 12) { activeCareer._calViewMonth = 1; activeCareer._calViewYear++; }
            _renderCalendarMonth(activeCareer);
        });
        nextBtn.dataset.listener = 'true';
    }
}

function _renderCalendarMonth(career) {
    const m = _getCalendarViewMonth(career);
    const y = _getCalendarViewYear(career);
    const label = document.getElementById('cal-month-label');
    const body = document.getElementById('career-calendar-body');
    if (!label || !body) return;

    label.textContent = `${MONTH_NAMES[m - 1]} ${y}`;
    body.innerHTML = _generateCalendarGrid(career, m, y);

    // Clic en un día (o en un evento) = seleccionarlo: el panel de la derecha muestra su información
    body.querySelectorAll('.cal-grid-cell[data-day]').forEach(cell => {
        cell.addEventListener('click', () => {
            career._calSel = { year: y, month: m, day: parseInt(cell.dataset.day) };
            _renderCalendarMonth(career);
        });
    });
    _renderCalendarSide(career);
}

const _calStatusText = (career, ev) => ev.status === 'COMPLETED' ? 'Completado' : (dateEquals(ev.date, career.currentDate) ? 'Hoy' : 'Pendiente');

function _calCutsHtml(cut) {
    if (!cut || (!cut.top && !cut.descendFrom)) return '';
    const arrow = (t) => (/^[↑↓]/.test(t || '') ? '' : '→ ');
    const rows = [];
    if (cut.top) rows.push(`<li><b>Top ${cut.top}</b> ${cut.label ? arrow(cut.label) + escapeHtmlCareer(cut.label) : ''}</li>`);
    if (cut.ascend2Top) rows.push(`<li>Hasta el ${cut.ascend2Top}º ${arrow(cut.ascend2Label)}${escapeHtmlCareer(cut.ascend2Label || '')}</li>`);
    if (cut.descendFrom) rows.push(`<li>Desde el ${cut.descendFrom}º ${arrow(cut.descendLabel)}${escapeHtmlCareer(cut.descendLabel || '')}</li>`);
    return `<ul class="cal-side-cuts">${rows.join('')}</ul>`;
}

function _calEventCardHtml(career, ev) {
    const info = career.eventPanelInfo(ev);
    const human = career.human;
    const color = info.preset?.color || '#8b5cf6';
    const mult = ev.prMultiplier ?? info.preset?.prMultiplier ?? 1;
    const fmt = info.cfg ? `${info.cfg.playersPerMatch} jug./partida · ${info.cfg.elimination ? 'sin límite de partidas' : `${info.cfg.maxGames} partidas`} · PR ×${mult}${ev.gfDay === 1 ? ' (al acabar el Día 2)' : ''}` : '';
    let who = '';
    if (info.participants === null) who = '<div class="cal-side-line cal-side-muted">Participantes por determinar (depende de rondas anteriores)</div>';
    else who = `<div class="cal-side-line">${info.participants} participantes${isDuosEvent(ev) ? ` (${Math.floor(info.participants / 2)} dúos)` : ''}${human ? (info.humanIn ? ' · <b class="cal-side-you">Participas</b>' : ' · No participas') : ''}</div>`;
    const src = ev.gfDay === 2 ? '<div class="cal-side-line cal-side-muted">Siguen los mismos jugadores, con los puntos del Día 1</div>' : info.src ? `<div class="cal-side-line cal-side-muted">Clasifican los ${ev.qualifyTop} mejores de ${escapeHtmlCareer(info.src.name)}</div>` : '';
    let top5 = '';
    if (info.completed && ev.results && ev.results.length) {
        const cutTop = info.cut?.top || 0;
        const evRows = resultRows(ev);
        const isMe = (r) => human && r.ids.includes(human.id);
        const rows = evRows.slice(0, 5).map(r => `<tr class="${isMe(r) ? 'cal-side-me' : ''}">
            <td>${r.rank}</td><td>${escapeHtmlCareer(r.nombre)}${isMe(r) ? ' <span class="career-you-tag">TÚ</span>' : ''}</td>
            <td style="text-align:right">${r.points}</td><td style="text-align:right">${r.kills}</td></tr>`).join('');
        const mine = human ? ev.results.find(r => r.id === human.id) : null;
        const mineRow = mine && mine.rank > 5 ? `<div class="cal-side-line"><b class="cal-side-you">Tu puesto: #${mine.rank}</b> de ${evRows.length} · ${mine.points} pts</div>` : '';
        top5 = `<table class="cal-side-top"><thead><tr><th>#</th><th>${isDuosEvent(ev) ? 'Dúo' : 'Jugador'}</th><th style="text-align:right">Pts</th><th style="text-align:right">K</th></tr></thead><tbody>${rows}</tbody></table>
            ${mineRow}
            ${cutTop ? `<div class="cal-side-line cal-side-muted">Corte: top ${cutTop}${info.cut.label ? ' → ' + escapeHtmlCareer(info.cut.label.replace(/^[↑↓]\s*/, '')) : ''}</div>` : ''}
            <button class="cal-side-btn" data-results="${ev.id}"><i class="fas fa-list-ol"></i> Clasificación completa</button>`;
    }
    return `<div class="cal-side-card" style="--evt-color:${color};">
        <div class="cal-side-card-head"><span class="cal-side-card-name">${escapeHtmlCareer(ev.name)}</span><span class="cal-side-chip">${_calStatusText(career, ev)}</span></div>
        <div class="cal-side-line cal-side-muted">${fmt}</div>
        ${who}${src}
        ${info.completed ? '' : _calCutsHtml(info.cut)}
        ${top5}
    </div>`;
}

function _calFeedHtml(career) {
    const feed = career._skipFeed || [];
    if (!feed.length) return '';
    const human = career.human;
    return `<div class="cal-side-section">Eventos saltados</div><div class="cal-feed">${[...feed].reverse().slice(0, 40).map(f => {
        const main = human
            ? (f.myRank ? `Tu puesto: <b class="cal-side-you">#${f.myRank}</b> de ${f.total}` : 'No participaste')
            : `Ganador: <b>${escapeHtmlCareer(f.winner)}</b>`;
        const sub = human ? `<span class="cal-side-muted"> · Ganó ${escapeHtmlCareer(f.winner)}</span>` : '';
        return `<div class="cal-feed-item"><div class="cal-feed-name">${escapeHtmlCareer(f.name)} <span class="cal-side-muted">· ${escapeHtmlCareer(f.dateString)}</span></div><div>${main}${sub}</div></div>`;
    }).join('')}</div>`;
}

// Panel de la derecha del calendario: información del día seleccionado, botón de saltar y resultados del salto
function _renderCalendarSide(career) {
    const side = document.getElementById('career-calendar-side');
    if (!side) return;
    const sel = career._calSel || career.currentDate;
    const evs = career.calendar.filter(e => dateEquals(e.date, sel));
    const seasonStart = getSeasonStartDate(career.absoluteSeason), seasonEnd = getSeasonEndDate(career.absoluteSeason);
    const inSeason = dateBeforeOrEqual(seasonStart, sel) && dateBeforeOrEqual(sel, seasonEnd);
    const selDay = inSeason ? dateToDayOfSeason(sel, seasonStart) : 0;
    const resumable = career.currentEvent && typeof window.hasResumableCareerTournament === 'function' && window.hasResumableCareerTournament(career.currentEvent.id);
    const canSkip = inSeason && selDay > career.currentDay && !career.isSkipping && (career.state === 'IDLE' || career.state === 'EVENT_PENDING') && !resumable;

    let html = '';
    if (career.isSkipping) {
        const total = Math.max(1, career._skipTarget - career._skipFrom);
        const done = Math.min(total, career.currentDay - career._skipFrom);
        html += `<div class="cal-skip-box">
            <div class="cal-skip-title"><i class="fas fa-forward"></i> Saltando días…</div>
            <div class="cal-side-line">Día ${career.currentDay} de ${career._skipTarget} · ${escapeHtmlCareer(dateToLongString(career.currentDate))}</div>
            <div class="cal-skip-bar"><div class="cal-skip-fill" style="width:${Math.round(done / total * 100)}%"></div></div>
            <button class="cal-side-btn cal-side-btn-danger" id="cal-skip-cancel"><i class="fas fa-stop"></i> Parar aquí</button>
        </div>`;
    }
    const isToday = dateEquals(sel, career.currentDate);
    html += `<div class="cal-side-date">${escapeHtmlCareer(dateToLongString(sel))}${isToday ? ' · <span class="cal-side-you">Hoy</span>' : ''}</div>`;
    if (!career.isSkipping) {
        if (canSkip) {
            const n = selDay - career.currentDay;
            html += `<button class="cal-side-btn cal-side-btn-primary" id="cal-skip-go"><i class="fas fa-forward"></i> Saltar hasta aquí (${n} día${n === 1 ? '' : 's'})</button>
                <div class="cal-side-line cal-side-muted">Va día a día simulando los eventos que se crucen${career.human ? ' (verás tu puesto en cada uno)' : ' (verás el ganador de cada uno)'}. ${evs.some(e => e.status === 'SCHEDULED') ? 'Los eventos de ese día quedan pendientes.' : ''}${career.state === 'EVENT_PENDING' ? ' El evento de hoy también se simulará.' : ''}</div>`;
        } else if (resumable) {
            html += '<div class="cal-side-line cal-side-muted">Hay un torneo a medias: termínalo antes de saltar días.</div>';
        } else if (inSeason && selDay <= career.currentDay && !isToday) {
            html += '<div class="cal-side-line cal-side-muted">Día pasado.</div>';
        }
    }
    html += evs.length ? evs.map(ev => _calEventCardHtml(career, ev)).join('') : '<div class="cal-side-empty">Sin eventos este día.</div>';
    html += _calFeedHtml(career);
    side.innerHTML = html;

    side.querySelectorAll('[data-results]').forEach(b => b.addEventListener('click', () => {
        const ev = career.calendar.find(e => e.id === b.dataset.results);
        if (ev && ev.results) showEventResults(ev);
    }));
    document.getElementById('cal-skip-cancel')?.addEventListener('click', () => career.cancelSkip());
    document.getElementById('cal-skip-go')?.addEventListener('click', () => {
        career.startSkipTo(selDay, {
            onStart: () => _renderCalendarSide(career),
            onEvent: () => _renderCalendarSide(career),
            onDay: () => {
                // El mes visible sigue a la fecha actual mientras se salta
                career._calViewMonth = career.currentDate.month; career._calViewYear = career.currentDate.year;
                _renderCalendarMonth(career);
            },
            onEnd: () => {
                // renderCareerUI reconstruye la pantalla (y con ella los modales): se vuelve a abrir el calendario
                const wasOpen = document.getElementById('career-calendar-modal')?.classList.contains('active');
                const feed = career._skipFeed;
                renderCareerUI(career);
                career._skipFeed = feed;
                if (wasOpen) _openCalendarModal(career);
            }
        });
    });
}

// --- POWER RANKING MODAL ---

function _openPRModal(career) {
    const modal = document.getElementById('career-pr-modal');
    const body = document.getElementById('career-pr-body');
    if (!modal || !body) return;

    const lb = career.prLeaderboard;

    // Compute 1st/2nd/3rd counts
    // Podios de por vida (de todo el historial del jugador, no solo la temporada actual)
    const podiumCounts = {};
    career.players.forEach(p => {
        const pc = { first: 0, second: 0, third: 0 };
        (p.eventResults || []).forEach(r => {
            if (r.rank === 1) pc.first++;
            else if (r.rank === 2) pc.second++;
            else if (r.rank === 3) pc.third++;
        });
        podiumCounts[p.id] = pc;
    });

    let currentSort = 'pr'; // Default sort
    const renderTable = (sortKey) => {
        let sorted = [...lb];
        if (sortKey === 'kills') sorted.sort((a, b) => b.totalCareerKills - a.totalCareerKills);
        else if (sortKey === 'events') sorted.sort((a, b) => b.eventsPlayed - a.eventsPlayed);
        else if (sortKey === 'first') sorted.sort((a, b) => (podiumCounts[b.id]?.first || 0) - (podiumCounts[a.id]?.first || 0));
        else if (sortKey === 'second') sorted.sort((a, b) => (podiumCounts[b.id]?.second || 0) - (podiumCounts[a.id]?.second || 0));
        else if (sortKey === 'third') sorted.sort((a, b) => (podiumCounts[b.id]?.third || 0) - (podiumCounts[a.id]?.third || 0));
        // default: pr (already sorted)

        body.innerHTML = `
            <input type="text" class="fncs-search" id="pr-search" placeholder="Buscar jugador...">
            <table class="pr-modal-table">
                <thead><tr>
                    <th style="width: 40px;">#</th>
                    <th class="pr-sortable${sortKey === 'name' ? ' pr-sorted' : ''}" data-sort="name">Jugador</th>
                    <th class="pr-sortable${sortKey === 'pr' ? ' pr-sorted' : ''}" data-sort="pr" style="text-align: right;">PR</th>
                    <th class="pr-sortable${sortKey === 'kills' ? ' pr-sorted' : ''}" data-sort="kills" style="text-align: right;">Kills</th>
                    <th class="pr-sortable${sortKey === 'events' ? ' pr-sorted' : ''}" data-sort="events" style="text-align: right;">Eventos</th>
                    <th class="pr-sortable${sortKey === 'first' ? ' pr-sorted' : ''}" data-sort="first" style="text-align: right;">1&ordm;</th>
                    <th class="pr-sortable${sortKey === 'second' ? ' pr-sorted' : ''}" data-sort="second" style="text-align: right;">2&ordm;</th>
                    <th class="pr-sortable${sortKey === 'third' ? ' pr-sorted' : ''}" data-sort="third" style="text-align: right;">3&ordm;</th>
                </tr></thead>
                <tbody>
                    ${sorted.map((p, i) => {
                        const pc = podiumCounts[p.id] || { first: 0, second: 0, third: 0 };
                        return `
                        <tr class="hover-row pr-player-row${p.isHuman ? ' pr-row-human' : ''}" data-player-id="${p.id}" data-nombre="${p.nombre.toLowerCase()}" style="cursor:pointer;">
                            <td style="font-weight: 800; color: ${i < 3 ? '#fbbf24' : 'var(--text-secondary)'};">${i + 1}</td>
                            <td style="font-weight: 700;">${p.nombre}${p.isHuman ? ' <span class="career-you-tag">TÚ</span>' : ''}</td>
                            <td style="text-align: right; font-weight: 800; color: var(--accent-color);">${p.prPoints}</td>
                            <td style="text-align: right; color: var(--text-secondary);">${p.totalCareerKills}</td>
                            <td style="text-align: right; color: var(--text-secondary);">${p.eventsPlayed}</td>
                            <td style="text-align: right; color: #fbbf24; font-weight: 700;">${pc.first || '-'}</td>
                            <td style="text-align: right; color: #cbd5e1; font-weight: 700;">${pc.second || '-'}</td>
                            <td style="text-align: right; color: #d97706; font-weight: 700;">${pc.third || '-'}</td>
                        </tr>`;
                    }).join('')}
                </tbody>
            </table>
        `;

        // Wire sortable headers
        body.querySelectorAll('.pr-sortable').forEach(th => {
            th.style.cursor = 'pointer';
            th.addEventListener('click', () => {
                const newSort = th.dataset.sort;
                currentSort = newSort;
                renderTable(newSort);
            });
        });

        // Wire player detail click
        body.querySelectorAll('.pr-player-row').forEach(row => {
            row.addEventListener('click', (e) => {
                e.stopPropagation();
                const playerId = parseInt(row.dataset.playerId);
                _openPlayerDetailModal(career, playerId);
            });
        });

        // Wire search
        document.getElementById('pr-search')?.addEventListener('input', (e) => {
            const q = e.target.value.toLowerCase();
            body.querySelectorAll('.pr-player-row').forEach(row => {
                const name = row.dataset.nombre || '';
                row.style.display = !q || name.includes(q) ? '' : 'none';
            });
        });
    };

    renderTable(currentSort);
    modal.classList.add('active');
}

// --- HISTORIAL DE TEMPORADAS MODAL ---

function _openHistoryModal(career) {
    const modal = document.getElementById('career-history-modal');
    const body = document.getElementById('career-history-body');
    if (!modal || !body) return;

    const seasons = [...career.seasonHistory].reverse(); // más reciente primero

    if (seasons.length === 0) {
        body.innerHTML = `<div style="text-align:center; color:var(--text-secondary); padding:2.5rem 1rem;">
            Todavía no se ha completado ninguna temporada. Cuando termine la actual (Temporada ${career.absoluteSeason}) aparecerá aquí, con su calendario, su campeón y la evolución del Power Ranking.
        </div>`;
        modal.classList.add('active');
        return;
    }

    body.innerHTML = seasons.map(s => {
        const label = `Capítulo ${s.info?.chapter ?? '?'} — Temporada ${s.info?.season ?? '?'}`;
        const top5 = (s.finalStandings || []).slice(0, 5);
        // Compatibilidad con guardados antiguos donde "events" era solo un número (recuento)
        const completedEvents = Array.isArray(s.events) ? s.events.filter(e => e.results && e.results.length > 0) : [];

        return `
        <div class="career-history-season" style="background: rgba(0,0,0,0.2); border: 1px solid rgba(255,255,255,0.06); border-radius: 12px; padding: 1.1rem; margin-bottom: 1rem;">
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:1rem; flex-wrap:wrap; margin-bottom: 0.85rem;">
                <div>
                    <div style="font-size:0.7rem; color:var(--text-secondary); text-transform:uppercase; letter-spacing:0.5px;">Temporada ${s.absoluteSeason}</div>
                    <div style="font-weight:800; font-size:1.15rem;">${label}</div>
                </div>
                ${s.champion ? `
                <div style="display:flex; align-items:center; gap:0.5rem; background:rgba(251,191,36,0.1); border:1px solid rgba(251,191,36,0.3); border-radius:10px; padding:0.5rem 0.85rem;">
                    <span style="font-size:1.1rem;">🏆</span>
                    <div>
                        <div style="font-size:0.65rem; color:#fbbf24; text-transform:uppercase; letter-spacing:0.5px;">Campeón Grand Finals</div>
                        <div style="font-weight:700;">${escapeHtmlCareer(s.champion.nombre)}</div>
                    </div>
                </div>` : `<div style="font-size:0.8rem; color:var(--text-secondary);">Sin Grand Finals completada</div>`}
            </div>

            <table class="pr-modal-table" style="margin-bottom: 0.75rem;">
                <thead><tr>
                    <th style="width:40px;">#</th><th>Jugador</th>
                    <th style="text-align:right;">PR</th><th style="text-align:right;">Eventos</th>
                </tr></thead>
                <tbody>
                    ${top5.map(p => `
                    <tr>
                        <td style="font-weight:800; color:${p.rank <= 3 ? '#fbbf24' : 'var(--text-secondary)'};">${p.rank}</td>
                        <td style="font-weight:700;">${escapeHtmlCareer(p.nombre)}</td>
                        <td style="text-align:right; font-weight:700; color:var(--accent-color);">${Math.round(p.prPoints)}</td>
                        <td style="text-align:right; color:var(--text-secondary);">${p.eventsPlayed}</td>
                    </tr>`).join('')}
                </tbody>
            </table>

            <div class="career-history-events-toggle" data-season="${s.absoluteSeason}" style="font-size:0.8rem; color:var(--accent-color); cursor:pointer; font-weight:700; display:flex; align-items:center; gap:0.4rem;">
                <i class="fas fa-chevron-right"></i> ${completedEvents.length} torneo${completedEvents.length === 1 ? '' : 's'} jugado${completedEvents.length === 1 ? '' : 's'} esta temporada
            </div>
            <div class="career-history-events-list" data-season-list="${s.absoluteSeason}" style="display:none; margin-top:0.6rem; flex-direction:column; gap:0.4rem;">
                ${completedEvents.map(e => `
                <div class="career-history-event-row hover-row" data-event-id="${e.eventId}" style="display:flex; justify-content:space-between; align-items:center; padding:0.5rem 0.7rem; background:rgba(255,255,255,0.03); border-radius:8px; cursor:pointer;">
                    <div>
                        <div style="font-weight:600;">${escapeHtmlCareer(e.name)}</div>
                        <div style="font-size:0.68rem; color:var(--text-secondary); text-transform:uppercase; letter-spacing:0.5px;">Temporada ${s.absoluteSeason} · ${e.dateString}</div>
                    </div>
                    <div style="font-size:0.75rem; color:var(--text-secondary);">
                        🥇 ${escapeHtmlCareer(resultRows(e)[0]?.nombre || '-')}
                    </div>
                </div>`).join('')}
            </div>
        </div>`;
    }).join('');

    // Toggle de la lista de torneos de cada temporada
    body.querySelectorAll('.career-history-events-toggle').forEach(toggle => {
        toggle.addEventListener('click', () => {
            const season = toggle.dataset.season;
            const list = body.querySelector(`.career-history-events-list[data-season-list="${season}"]`);
            if (!list) return;
            const isOpen = list.style.display === 'flex';
            list.style.display = isOpen ? 'none' : 'flex';
            const icon = toggle.querySelector('i');
            if (icon) icon.className = isOpen ? 'fas fa-chevron-right' : 'fas fa-chevron-down';
        });
    });

    // Click en un torneo archivado -> reutiliza el modal de resultados existente
    body.querySelectorAll('.career-history-event-row').forEach(row => {
        row.addEventListener('click', (e) => {
            e.stopPropagation();
            const eventId = row.dataset.eventId;
            let found = null;
            for (const s of seasons) {
                found = (s.events || []).find(ev => ev.eventId === eventId);
                if (found) break;
            }
            if (found) showEventResults(found);
        });
    });

    modal.classList.add('active');
}

function escapeHtmlCareer(str) {
    return String(str ?? '').replace(/[&<>"']/g, c => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
}

// --- PLAYER DETAIL MODAL ---

// --- AÑADIR JUGADORES A UNA CARRERA EN CURSO ---
// Lista del roster (menú Jugadores) con los que aún no están en la carrera. Entran hoy con sus stats
// del roster; los eventos ya jugados cuentan como no jugados (Career.addPlayers).
function _openAddPlayersModal(career) {
    if (!['IDLE', 'EVENT_PENDING'].includes(career.state)) return;
    let roster = [];
    try { roster = jugadoresDb.getJugadores() || []; } catch (e) { roster = []; }
    const inCareer = new Set();
    career.players.forEach(p => { inCareer.add(String(p.id)); if (p.rosterId != null) inCareer.add(String(p.rosterId)); });
    const available = roster
        .filter(j => j && j.id != null && !inCareer.has(String(j.id)))
        .map(j => ({ j, ovr: ovrOf(j.stats || {}) || Math.round(((j.microGame || 0) + (j.macroGame || 0) + (j.gameSens || 0)) / 3) }))
        .sort((a, b) => b.ovr - a.ovr || String(a.j.nombre).localeCompare(String(b.j.nombre), 'es'));
    const selected = new Set();

    document.getElementById('career-add-players')?.remove();
    const ov = document.createElement('div');
    ov.id = 'career-add-players';
    ov.style.cssText = 'position:fixed;inset:0;z-index:10000;background:rgba(2,6,23,0.72);display:flex;align-items:center;justify-content:center;padding:16px;';
    ov.innerHTML = `
        <style>
            #career-add-players .cap-card{background:#0f172a;color:#e2e8f0;border:1px solid rgba(148,163,184,0.25);border-radius:14px;max-width:560px;width:100%;max-height:min(720px,92vh);display:flex;flex-direction:column;padding:18px 20px;box-shadow:0 20px 50px rgba(0,0,0,0.5);font-size:0.9rem;}
            #career-add-players h3{margin:0 0 4px;font-size:1.1rem;color:#fff;}
            #career-add-players .cap-hint{color:#94a3b8;font-size:0.8rem;margin:0 0 10px;line-height:1.4;}
            #career-add-players .cap-tools{display:flex;gap:8px;margin-bottom:8px;}
            #career-add-players input[type=search]{flex:1;min-width:0;background:rgba(148,163,184,0.1);border:1px solid rgba(148,163,184,0.3);border-radius:8px;color:#e2e8f0;padding:7px 10px;}
            #career-add-players .cap-list{overflow:auto;flex:1;min-height:120px;border:1px solid rgba(148,163,184,0.15);border-radius:10px;}
            #career-add-players label.cap-row{display:flex;align-items:center;gap:10px;padding:7px 10px;border-bottom:1px solid rgba(148,163,184,0.08);cursor:pointer;}
            #career-add-players label.cap-row:hover{background:rgba(148,163,184,0.08);}
            #career-add-players .cap-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;}
            #career-add-players .cap-ovr{font-weight:800;width:34px;text-align:right;}
            #career-add-players .cap-spot{color:#94a3b8;font-size:0.78rem;width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}
            #career-add-players .cap-empty{padding:18px;color:#94a3b8;text-align:center;line-height:1.5;}
            #career-add-players .cap-btns{display:flex;gap:8px;justify-content:flex-end;margin-top:12px;}
            #career-add-players button{border:1px solid rgba(148,163,184,0.35);background:transparent;color:#e2e8f0;border-radius:8px;padding:7px 12px;font-weight:600;cursor:pointer;}
            #career-add-players button.primary{background:#10b981;border-color:#10b981;color:#fff;}
            #career-add-players button:disabled{opacity:0.45;cursor:default;}
            @media (max-width:520px){#career-add-players .cap-spot{display:none;}}
        </style>
        <div class="cap-card" role="dialog" aria-modal="true">
            <h3><i class="fas fa-user-plus"></i> Añadir jugadores a la carrera</h3>
            <p class="cap-hint">Entran hoy (${escapeHtmlCareer(dateToString(career.currentDate))}) con sus stats del roster. Los eventos ya jugados cuentan como no jugados: empiezan con 0 PR y juegan a partir del próximo evento al que puedan entrar.</p>
            <div class="cap-tools">
                <input type="search" id="cap-search" placeholder="Buscar jugador…" autocomplete="off">
                <button id="cap-all" type="button">Todos</button>
            </div>
            <div class="cap-list" id="cap-list"></div>
            <div class="cap-btns">
                <button id="cap-cancel" type="button">Cancelar</button>
                <button id="cap-ok" type="button" class="primary" disabled>Añadir</button>
            </div>
        </div>`;
    document.body.appendChild(ov);
    const listEl = ov.querySelector('#cap-list');
    const okBtn = ov.querySelector('#cap-ok');
    const search = ov.querySelector('#cap-search');
    const visible = () => {
        const q = search.value.trim().toLowerCase();
        return q ? available.filter(a => String(a.j.nombre).toLowerCase().includes(q)) : available;
    };
    const update = () => {
        okBtn.disabled = selected.size === 0;
        okBtn.textContent = selected.size ? `Añadir ${selected.size}` : 'Añadir';
    };
    const draw = () => {
        if (!available.length) {
            listEl.innerHTML = '<div class="cap-empty">Todos los jugadores del roster ya están en la carrera.<br>Crea jugadores nuevos en el menú <b>Jugadores</b> y vuelve aquí para añadirlos.</div>';
            return;
        }
        const rows = visible();
        listEl.innerHTML = rows.length ? rows.map(({ j, ovr }) => `
            <label class="cap-row">
                <input type="checkbox" data-id="${escapeHtmlCareer(String(j.id))}"${selected.has(String(j.id)) ? ' checked' : ''}>
                <span class="cap-name">${escapeHtmlCareer(j.nombre)}</span>
                <span class="cap-spot">${escapeHtmlCareer(j.spot || '—')}</span>
                <span class="cap-ovr" style="color:${OVR_TIER_COLORS[getOvrTier(ovr)]};">${ovr}</span>
            </label>`).join('') : '<div class="cap-empty">Ningún jugador coincide con la búsqueda.</div>';
    };
    listEl.addEventListener('change', (e) => {
        const id = e.target?.dataset?.id;
        if (!id) return;
        if (e.target.checked) selected.add(id); else selected.delete(id);
        update();
    });
    search.addEventListener('input', draw);
    ov.querySelector('#cap-all').addEventListener('click', () => {
        const rows = visible();
        const allOn = rows.length && rows.every(a => selected.has(String(a.j.id)));
        rows.forEach(a => allOn ? selected.delete(String(a.j.id)) : selected.add(String(a.j.id)));
        draw(); update();
    });
    const close = () => ov.remove();
    ov.querySelector('#cap-cancel').addEventListener('click', close);
    ov.addEventListener('click', (e) => { if (e.target === ov) close(); });
    okBtn.addEventListener('click', () => {
        const list = available.filter(a => selected.has(String(a.j.id))).map(({ j }) => ({
            id: j.id, nombre: j.nombre,
            microGame: j.microGame, macroGame: j.macroGame, gameSens: j.gameSens,
            stats: j.stats ? { ...j.stats } : null,
            spot: j.spot
        }));
        const added = career.addPlayers(list);
        close();
        if (!added.length) return;
        saveCareerCheckpoint(career);
        renderCareerUI(career);
        _toastCareer(added.length === 1 ? `${added[0].nombre} se une a la carrera` : `${added.length} jugadores se unen a la carrera`);
    });
    draw(); update();
    search.focus();
}

function _openPlayerDetailModal(career, playerId) {
    const modal = document.getElementById('career-player-modal');
    const title = document.getElementById('career-player-title');
    const body = document.getElementById('career-player-body');
    if (!modal || !body) return;

    const player = career.players.find(p => p.id === playerId);
    if (!player) return;

    const lb = career.prLeaderboard;
    const rank = lb.findIndex(p => p.id === playerId) + 1;

    // Podium counts (de por vida)
    let first = 0, second = 0, third = 0;
    (player.eventResults || []).forEach(r => {
        if (r.rank === 1) first++;
        else if (r.rank === 2) second++;
        else if (r.rank === 3) third++;
    });

    // Average placement
    const results = player.eventResults || [];
    const avgTop = results.length > 0 ? (results.reduce((s, r) => s + r.rank, 0) / results.length).toFixed(1) : '-';
    const ovr = getOvr(player);
    const ovrColor = OVR_TIER_COLORS[getOvrTier(ovr)];

    title.innerHTML = `<i class="fas fa-${player.isHuman ? 'gamepad' : 'user'}"></i> ${escapeHtmlCareer(player.nombre)}${player.isHuman ? ' <span class="career-you-tag">TÚ</span>' : ''}`;

    let currentSort = 'date';
    let currentFilter = 'all';

    const renderEvents = () => {
        let filtered = [...results];
        if (currentFilter === 'cashcup') filtered = filtered.filter(r => r.eventName.includes('Cash Cup'));
        else if (currentFilter === 'fncs') filtered = filtered.filter(r => r.eventName.includes('FNCS'));
        else if (currentFilter === 'dreamhack') filtered = filtered.filter(r => r.eventName.includes('DreamHack'));

        if (currentSort === 'rank') filtered.sort((a, b) => a.rank - b.rank);

        return filtered.map(r => `
            <tr>
                <td style="font-weight:700; color:${r.rank <= 3 ? '#fbbf24' : 'var(--text-secondary)'};">${r.rank}</td>
                <td>
                    ${r.eventName}
                    <div style="font-size:0.68rem; color:var(--text-secondary); text-transform:uppercase; letter-spacing:0.5px;">Temporada ${r.season || '-'}</div>
                </td>
                <td style="text-align:right; color:var(--accent-color); font-weight:700;">${r.points}</td>
                <td style="text-align:right; color:var(--text-secondary);">${r.kills}</td>
                <td style="text-align:right; color:#10b981; font-weight:600;">+${Math.round(r.prEarned)}</td>
            </tr>
        `).join('');
    };

    // Spot: con quién lo comparte (los más fuertes primero) y sus últimos cambios
    const sharers = spotSharedWith(player, career.players).sort((a, b) => (b.ovr || 0) - (a.ovr || 0));
    const moves = (player.spotHistory || []).slice(-3).reverse();
    // Editable si es tu jugador, o si solo observas la carrera (sin jugador propio)
    const canEditSpot = player.isHuman || !career.human;
    const spotNamesSorted = Object.keys(CITY_AREAS).sort((a, b) => a.localeCompare(b, 'es'));
    const spotOptions = (player.isHuman ? [['', '🪂 A mano (Espacio)'], ['random', '🎲 Aleatorio']] : [])
        .concat(spotNamesSorted.map(n => [n, '📍 ' + n]))
        .map(([v, t]) => `<option value="${escapeHtmlCareer(v)}"${(player.spot || '') === v ? ' selected' : ''}>${escapeHtmlCareer(t)}</option>`)
        .join('');
    const spotEditor = canEditSpot
        ? `<label class="player-detail-spot-edit">Cambiar spot <select id="career-player-spot">${spotOptions}</select></label>`
        : '';
    // Datos reales del spot: prestigio y rendimiento frente a lo esperable por su nivel
    const stHere = player.spotStats && player.spotStats[player.spot];
    const prest = Math.round(((player.prestige && player.prestige[player.spot]) || 0) * 10) / 10;
    const spotExp = (stHere && stHere.n) || prest
        ? `<div class="player-detail-spot-moves" title="Estrellas: cuánto se sabe el spot (cofres, ruta de loot y de picar). Bajan una por semana en los spots que deja">Estrellas ${'★'.repeat(Math.round(prest))}${'☆'.repeat(Math.max(0, 6 - Math.round(prest)))} · ${stHere ? `${stHere.n} evento${stHere.n === 1 ? '' : 's'} ahí · rendimiento ${stHere.sum / stHere.n >= 0 ? '+' : ''}${Math.round(stHere.sum / stHere.n * 100)}% sobre lo esperado` : 'sin eventos aún'}</div>`
        : '';
    const spotHtml = `
            <div class="player-detail-spot">
                <div><i class="fas fa-map-pin"></i> <b>${escapeHtmlCareer(spotLabel(player.spot))}</b>
                    ${sharers.length
                        ? `<span class="player-detail-spot-shared">compartido con ${sharers.slice(0, 4).map(o => escapeHtmlCareer(o.nombre)).join(', ')}${sharers.length > 4 ? ` y ${sharers.length - 4} más` : ''}</span>`
                        : '<span class="player-detail-spot-free">en solitario</span>'}
                </div>
                ${spotEditor}
                ${spotExp}
                ${(() => {
                    const t = teamOf(career, player.id);
                    const mate = t ? career.players.find(p => p.id === (t.a === player.id ? t.b : t.a)) : null;
                    let html;
                    if (!mate) html = `<div class="player-detail-spot-moves"><i class="fas fa-user-group"></i> Duos: sin pareja${player.duoSpot ? ` · spot de dúo ${escapeHtmlCareer(player.duoSpot)}` : ''}</div>`;
                    else {
                        const ch = Math.round(chemistryOf(career, player, mate));
                        html = `<div class="player-detail-spot-moves" title="Química: crece con cada torneo juntos y se olvida al separarse"><i class="fas fa-user-group"></i> Dúo con <b>${escapeHtmlCareer(mate.nombre)}</b> · química ${'★'.repeat(ch)}${'☆'.repeat(Math.max(0, CHEM_MAX - ch))} · ${t.events} torneo${t.events === 1 ? '' : 's'} juntos${t.established ? ' (dúo del roster)' : t.events <= 2 ? ' (a prueba)' : ''} · spot de dúo <b>${escapeHtmlCareer(player.duoSpot || '—')}</b></div>`;
                    }
                    // Jugador real: elige su pareja con peticiones (y contesta las que le llegan)
                    const me = career.human;
                    if (!me) return html;
                    const btn = (act, label, extra = '') => `<button class="career-bulletin-btn" data-duo="${act}" ${extra}>${label}</button>`;
                    const { incoming, outgoing } = duoRequestsFor(career, me.id);
                    const nameOf = (id) => escapeHtmlCareer(career.players.find(p => p.id === id)?.nombre || '');
                    if (player.id === me.id) {
                        const rows = incoming.map(r => `<div class="player-detail-spot-moves"><i class="fas fa-envelope"></i> <b>${nameOf(r.from)}</b> (OVR ${getOvr(career.players.find(p => p.id === r.from) || {})}) quiere jugar contigo ${btn('accept', 'Aceptar', `data-req="${r.id}"`)} ${btn('reject', 'Rechazar', `data-req="${r.id}"`)}</div>`).join('')
                            + outgoing.map(r => `<div class="player-detail-spot-moves"><i class="fas fa-paper-plane"></i> Esperando respuesta de <b>${nameOf(r.to)}</b></div>`).join('');
                        return html + rows + `<div class="player-detail-spot-moves">${t ? btn('leave', 'Separarse') + ' · ' : ''}Para pedirle dúo a alguien, abre su ficha.</div>`;
                    }
                    if (mate && mate.id === me.id) return html + '<div class="player-detail-spot-moves">Es tu pareja.</div>';
                    const theirs = incoming.find(r => r.from === player.id);
                    if (theirs) return html + `<div class="player-detail-spot-moves">Te ha pedido jugar juntos ${btn('accept', 'Aceptar', `data-req="${theirs.id}"`)} ${btn('reject', 'Rechazar', `data-req="${theirs.id}"`)}</div>`;
                    if (outgoing.some(r => r.to === player.id)) return html + '<div class="player-detail-spot-moves"><i class="fas fa-paper-plane"></i> Petición enviada: contestará mañana.</div>';
                    return html + `<div class="player-detail-spot-moves">${btn('ask', '<i class="fas fa-handshake"></i> Pedirle dúo', `data-pid="${player.id}"`)}${mate ? ' <small>(tendría que dejar a su pareja)</small>' : ''}</div>`;
                })()}
                ${(() => {
                    const others = Object.entries(player.prestige || {}).filter(([k, v]) => k !== player.spot && v >= 0.5).sort((a, b) => b[1] - a[1]);
                    return others.length ? `<div class="player-detail-spot-moves">Recuerda: ${others.slice(0, 5).map(([k, v]) => `${escapeHtmlCareer(k)} ${'★'.repeat(Math.min(STARS_MAX, Math.round(v)))}`).join(' · ')}</div>` : '';
                })()}
                ${player.joinedDateString ? `<div class="player-detail-spot-moves"><i class="fas fa-user-plus"></i> Se unió a la carrera el ${escapeHtmlCareer(player.joinedDateString)} (Temporada ${player.joinedSeason ?? '-'}): los eventos anteriores cuentan como no jugados</div>` : ''}
                ${moves.length ? `<div class="player-detail-spot-moves">${moves.map(m => `${m.dateString}: ${escapeHtmlCareer(m.from)} → ${escapeHtmlCareer(m.to)}`).join(' · ')}</div>` : ''}
            </div>`;

    // Dúos del jugador real: pedir, aceptar, rechazar, separarse
    body.onclick = (e) => {
        const b = e.target.closest('[data-duo]');
        if (!b || !career.human) return;
        const act = b.dataset.duo, req = Number(b.dataset.req);
        const res = act === 'ask' ? sendDuoRequest(career, career.human.id, player.id)
            : act === 'accept' ? answerDuoRequest(career, req, true)
            : act === 'reject' ? answerDuoRequest(career, req, false)
            : act === 'leave' ? leaveDuo(career, career.human.id) : null;
        if (res && !res.ok) { window.alert(res.error); return; }
        saveCareerCheckpoint(career);
        _openPlayerDetailModal(career, playerId);
        const you = document.getElementById('career-you-line');
        if (you) you.innerHTML = youLineHtml(career, career.human, career.prLeaderboard.indexOf(career.human) + 1);
    };

    // Cambio manual de spot (tu jugador, o cualquiera si solo observas)
    body.onchange = (e) => {
        if (e.target.id !== 'career-player-spot') return;
        const to = e.target.value;
        if (to === (player.spot || '')) return;
        const from = player.spot || '';
        player.spot = to;
        player.spotHistory = player.spotHistory || [];
        player.spotHistory.push({ date: career.currentDate, dateString: dateToString(career.currentDate), from: spotLabel(from), to: spotLabel(to), eventName: 'Manual' });
        career.addBulletin({ type: 'spotMoves', kind: 'manual', moves: [{ id: player.id, nombre: player.nombre, from: spotLabel(from), to: spotLabel(to) }] });
        saveCareerCheckpoint(career);
        _openPlayerDetailModal(career, playerId);
        // La línea "tu jugador" de la cabecera se actualiza a mano (renderCareerUI cerraría el modal)
        const you = document.getElementById('career-you-line');
        if (you && career.human) you.innerHTML = youLineHtml(career, career.human, career.prLeaderboard.indexOf(career.human) + 1);
    };

    const render = () => {
        body.innerHTML = `
            <div class="player-detail-stats">
                <div class="player-detail-stat">
                    <div class="player-detail-stat-val" style="color:${ovrColor};">${ovr}</div>
                    <div class="player-detail-stat-label">OVR</div>
                </div>
                <div class="player-detail-stat">
                    <div class="player-detail-stat-val">#${rank}</div>
                    <div class="player-detail-stat-label">Posicion</div>
                </div>
                <div class="player-detail-stat">
                    <div class="player-detail-stat-val" style="color:var(--accent-color);">${Math.round(player.prPoints)}</div>
                    <div class="player-detail-stat-label">PR Points</div>
                </div>
                <div class="player-detail-stat">
                    <div class="player-detail-stat-val">${player.lifetimeKills}</div>
                    <div class="player-detail-stat-label">Kills (vida)</div>
                </div>
                <div class="player-detail-stat">
                    <div class="player-detail-stat-val">${avgTop}</div>
                    <div class="player-detail-stat-label">Top Medio</div>
                </div>
                <div class="player-detail-stat">
                    <div class="player-detail-stat-val" style="color:#a78bfa;">${player.titles}</div>
                    <div class="player-detail-stat-label">T&iacute;tulos</div>
                </div>
                <div class="player-detail-stat">
                    <div class="player-detail-stat-val" style="color:#fbbf24;">${first}</div>
                    <div class="player-detail-stat-label">1&ordm;</div>
                </div>
                <div class="player-detail-stat">
                    <div class="player-detail-stat-val" style="color:#cbd5e1;">${second}</div>
                    <div class="player-detail-stat-label">2&ordm;</div>
                </div>
                <div class="player-detail-stat">
                    <div class="player-detail-stat-val" style="color:#d97706;">${third}</div>
                    <div class="player-detail-stat-label">3&ordm;</div>
                </div>
            </div>
            ${spotHtml}

            <div class="player-detail-controls">
                <div class="player-detail-filters">
                    <button class="player-filter-btn${currentFilter === 'all' ? ' active' : ''}" data-filter="all">Todos</button>
                    <button class="player-filter-btn${currentFilter === 'cashcup' ? ' active' : ''}" data-filter="cashcup">Cash Cup</button>
                    <button class="player-filter-btn${currentFilter === 'fncs' ? ' active' : ''}" data-filter="fncs">FNCS</button>
                    <button class="player-filter-btn${currentFilter === 'dreamhack' ? ' active' : ''}" data-filter="dreamhack">DreamHack</button>
                </div>
                <div class="player-detail-sort">
                    <button class="player-filter-btn${currentSort === 'date' ? ' active' : ''}" data-sort="date">Cronologia</button>
                    <button class="player-filter-btn${currentSort === 'rank' ? ' active' : ''}" data-sort="rank">Por Top</button>
                </div>
            </div>

            <table class="pr-modal-table" style="margin-top:0.5rem;">
                <thead><tr>
                    <th style="width:40px;">Top</th>
                    <th>Evento</th>
                    <th style="text-align:right;">Pts</th>
                    <th style="text-align:right;">Kills</th>
                    <th style="text-align:right;">PR</th>
                </tr></thead>
                <tbody>${renderEvents()}</tbody>
            </table>
            ${results.length === 0 ? '<div style="text-align:center;color:var(--text-secondary);padding:2rem;">Sin eventos completados</div>' : ''}
        `;

        body.querySelectorAll('.player-filter-btn[data-filter]').forEach(btn => {
            btn.addEventListener('click', () => { currentFilter = btn.dataset.filter; render(); });
        });
        body.querySelectorAll('.player-filter-btn[data-sort]').forEach(btn => {
            btn.addEventListener('click', () => { currentSort = btn.dataset.sort; render(); });
        });
    };

    render();
    modal.classList.add('active');
}

// --- FORMATOS MODAL ---

function _openFormatsModal(career) {
    const modal = document.getElementById('career-formats-modal');
    const body = document.getElementById('career-formats-body');
    if (!modal || !body) return;

    const formats = _getFormatDescriptions(career.format);

    const showTab = (tabKey) => {
        body.innerHTML = formats[tabKey].html;
        modal.querySelectorAll('.career-format-tab').forEach(t => {
            t.classList.toggle('active', t.dataset.tab === tabKey);
        });
    };

    // Wire tabs
    modal.querySelectorAll('.career-format-tab').forEach(tab => {
        tab.addEventListener('click', () => {
            showTab(tab.dataset.tab);
        });
    });

    showTab('cashcup');
    modal.classList.add('active');
}

// --- EVENT RESULTS ---

function showEventResults(event, view = 'global') {
    const title = document.getElementById('career-results-title');
    const body = document.getElementById('career-results-body');
    if (!title || !body) return;

    title.innerHTML = `<i class="fas fa-trophy"></i> ${event.name} — ${dateToLongString(event.date)}`;
    // Grand Finals en dos días: clasificación global, del Día 1 y del Día 2
    let rows = resultRows(event);
    if (event.days && view !== 'global') {
        const nameOf = new Map((event.results || []).map(r => [r.id, r.nombre]));
        rows = event.days[view === 'd1' ? 0 : 1].map(d => ({ rank: d[1], nombre: nameOf.get(d[0]) || '', points: d[2], kills: d[3] }));
    }
    const tabs = event.days ? `<div style="display:flex; gap:0.5rem; margin-bottom:0.75rem;">${[['global', 'Global'], ['d1', 'Día 1'], ['d2', 'Día 2']]
        .map(([k, t]) => `<button class="career-bulletin-chip${k === view ? ' active' : ''}" data-gf-view="${k}">${t}</button>`).join('')}</div>` : '';
    body.innerHTML = `
        ${tabs}
        <table style="width: 100%; border-collapse: collapse;">
            <thead><tr style="border-bottom: 2px solid var(--accent-color);">
                <th style="padding: 0.5rem; text-align: left;">Pos</th>
                <th style="padding: 0.5rem; text-align: left;">${isDuosEvent(event) ? 'Dúo' : 'Jugador'}</th>
                <th style="padding: 0.5rem; text-align: right;">Puntos</th>
                <th style="padding: 0.5rem; text-align: right;">Kills</th>
            </tr></thead>
            <tbody>
                ${rows.map(r => `
                <tr class="hover-row" style="border-bottom: 1px solid rgba(255,255,255,0.05);">
                    <td style="padding: 0.5rem; font-weight: 800; color: ${r.rank <= 3 ? '#fbbf24' : 'var(--text-secondary)'};">${r.rank}</td>
                    <td style="padding: 0.5rem; font-weight: 700;">${r.nombre}</td>
                    <td style="padding: 0.5rem; text-align: right; font-weight: 700; color: var(--accent-color);">${r.points}</td>
                    <td style="padding: 0.5rem; text-align: right; color: var(--text-secondary);">${r.kills}</td>
                </tr>`).join('')}
            </tbody>
        </table>
    `;

    body.querySelectorAll('[data-gf-view]').forEach(b => { b.onclick = () => showEventResults(event, b.dataset.gfView); });
    document.getElementById('career-results-modal').classList.add('active');
}

// --- FNCS CUMULATIVE MODAL ---

function _openFNCSModal(career) {
    const modal = document.getElementById('career-fncs-modal');
    const body = document.getElementById('career-fncs-body');
    if (!modal || !body) return;

    let activeTab = 'cumulative';

    const showTab = (tab) => {
        activeTab = tab;
        modal.querySelectorAll('[data-fncs-tab]').forEach(t => t.classList.toggle('active', t.dataset.fncsTab === tab));
        if (tab === 'cumulative') renderCumulativeTab();
        else if (tab === 'qualified') renderQualifiedTab();
        else if (tab === 'semis') renderSemisTab();
    };

    // Wire tabs
    modal.querySelectorAll('[data-fncs-tab]').forEach(t => {
        t.addEventListener('click', () => showTab(t.dataset.fncsTab));
    });

    // --- HELPERS ---
    function buildCumulativeData() {
        const playerStats = {};
        career.players.forEach(p => {
            playerStats[p.id] = {
                id: p.id, nombre: p.nombre,
                S1_pos: '-', PTS_S1: 0, S1_phase: '',
                S2_pos: '-', PTS_S2: 0, S2_phase: '',
                S3_pos: '-', PTS_S3: 0, S3_phase: '',
                totalPoints: 0, bestTop: 999
            };
        });

        career.calendar.forEach(e => {
            if (e.status === 'COMPLETED' && e.fncsPhase === 'QUALIFIER' && e.results) {
                const week = e.fncsWeek;
                const phase = e.presetId === 'FNCS_R3' ? 'R3' : (e.presetId === 'FNCS_R2' ? 'R2' : 'R1');
                e.results.forEach(r => {
                    const stat = playerStats[r.id];
                    if (!stat) return;
                    const pts = calculateSeriesPoints(phase, r.rank, career.lobbySize);
                    if (week === 1 && pts >= stat.PTS_S1) { stat.S1_pos = r.rank; stat.PTS_S1 = pts; stat.S1_phase = phase; }
                    if (week === 2 && pts >= stat.PTS_S2) { stat.S2_pos = r.rank; stat.PTS_S2 = pts; stat.S2_phase = phase; }
                    if (week === 3 && pts >= stat.PTS_S3) { stat.S3_pos = r.rank; stat.PTS_S3 = pts; stat.S3_phase = phase; }
                });
            }
        });

        return Object.values(playerStats).map(stat => {
            stat.totalPoints = stat.PTS_S1 + stat.PTS_S2 + stat.PTS_S3;
            const positions = [stat.S1_pos, stat.S2_pos, stat.S3_pos].filter(p => p !== '-');
            stat.weeksPlayed = positions.length;
            stat.sumPositions = positions.reduce((a, b) => a + b, 0);
            stat.topMedio = stat.weeksPlayed > 0 ? (stat.sumPositions / stat.weeksPlayed) : 999;
            stat.topMedioStr = stat.weeksPlayed > 0 ? stat.topMedio.toFixed(1) : '-';
            stat.bestTop = positions.length > 0 ? Math.min(...positions) : 999;
            return stat;
        });
    }

    function getWeeklyWinners() {
        const r3Events = career.calendar.filter(e => e.fncsPhase === 'QUALIFIER' && e.presetId === 'FNCS_R3' && e.status === 'COMPLETED');
        const winners = [];
        r3Events.forEach(e => {
            if (e.results?.length >= 1) winners.push({ id: e.results[0].id, week: e.fncsWeek });
        });
        return winners;
    }

    function getQualificationSets(leaderboard) {
        const winners = getWeeklyWinners();
        const weeklyWinnerIds = new Set(winners.map(w => w.id));
        // Nota: ya no hay slots "garantizados" por acabar #2/#3 en R3 — Upper 1 es
        // simplemente el Top 16 de la tabla acumulativa (ver Career._getFncsCumulativeUpper),
        // y Lower 1 los siguientes 32. Se mantiene por compatibilidad con quien llame a esto.
        const guaranteed = new Set();

        const cumulativeGrandsIds = new Set();
        const sortedByPts = leaderboard.filter(p => !weeklyWinnerIds.has(p.id) && p.totalPoints > 0)
            .sort((a, b) => b.totalPoints - a.totalPoints || a.topMedio - b.topMedio || a.bestTop - b.bestTop || a.nombre.localeCompare(b.nombre));
        // Plazas directas: ganadores semanales + los mejores de la tabla hasta completar F.direct (5)
        // Las semanas sin jugar aún aportarán su ganador: no se adelantan plazas acumulativas
        const r3Done = career.calendar.filter(e => e.fncsPhase === 'QUALIFIER' && e.presetId === 'FNCS_R3' && e.status === 'COMPLETED').length;
        const r3Total = career.calendar.filter(e => e.fncsPhase === 'QUALIFIER' && e.presetId === 'FNCS_R3').length;
        const nCum = Math.max(0, career.format.direct - weeklyWinnerIds.size - (r3Total - r3Done));
        for (let i = 0; i < nCum && i < sortedByPts.length; i++) cumulativeGrandsIds.add(sortedByPts[i].id);

        const allGrandsIds = new Set([...weeklyWinnerIds, ...cumulativeGrandsIds]);

        // Upper bracket: Top 16 de la tabla acumulativa (excluyendo a Grands)
        const upperIds = new Set();
        const restSorted = leaderboard.filter(p => !allGrandsIds.has(p.id) && p.totalPoints > 0)
            .sort((a, b) => b.totalPoints - a.totalPoints || a.topMedio - b.topMedio || a.bestTop - b.bestTop || a.nombre.localeCompare(b.nombre));
        for (const p of restSorted) { if (upperIds.size >= career.format.u1Size) break; upperIds.add(p.id); }

        // Lower bracket: siguientes 32
        const lowerIds = new Set();
        for (const p of restSorted) { if (!upperIds.has(p.id) && lowerIds.size < career.format.l1Size) lowerIds.add(p.id); }

        return { weeklyWinnerIds, cumulativeGrandsIds, allGrandsIds, guaranteed, upperIds, lowerIds, winners };
    }

    // --- TAB 1: TABLA ACUMULATIVA ---
    function renderCumulativeTab() {
        const leaderboard = buildCumulativeData();
        const q = getQualificationSets(leaderboard);

        // Sort: weekly winners first (by week), then by points, then avg top, then best top, then alphabetical
        const sorted = [...leaderboard].sort((a, b) => {
            const aWinner = q.winners.find(w => w.id === a.id);
            const bWinner = q.winners.find(w => w.id === b.id);
            if (aWinner && !bWinner) return -1;
            if (!aWinner && bWinner) return 1;
            if (aWinner && bWinner) return aWinner.week - bWinner.week;
            if (b.totalPoints !== a.totalPoints) return b.totalPoints - a.totalPoints;
            if (a.topMedio !== b.topMedio) return a.topMedio - b.topMedio;
            if (a.bestTop !== b.bestTop) return a.bestTop - b.bestTop;
            return a.nombre.localeCompare(b.nombre);
        });

        // Determine where to place the Upper cutoff bar
        // Find the last player who qualifies for Upper (either by points or guaranteed)
        let lastUpperIdx = -1;
        let upperCount = 0;
        sorted.forEach((p, i) => {
            if (q.allGrandsIds.has(p.id)) return;
            if (q.upperIds.has(p.id)) { upperCount++; lastUpperIdx = i; }
        });

        let lastLowerIdx = -1;
        let lowerCount = 0;
        sorted.forEach((p, i) => {
            if (q.allGrandsIds.has(p.id) || q.upperIds.has(p.id)) return;
            if (q.lowerIds.has(p.id)) { lowerCount++; lastLowerIdx = i; }
        });

        // Build rank labels: players with guaranteed Upper who are below cutoff by points
        // get their points-based rank, not their actual position
        let ptsRank = 0;
        const rows = sorted.map((p, i) => {
            const isGrands = q.allGrandsIds.has(p.id);
            const isUpper = q.upperIds.has(p.id);
            const isLower = q.lowerIds.has(p.id);
            const isGuaranteed = q.guaranteed.has(p.id);

            let rankLabel, rankColor;
            if (isGrands) {
                rankLabel = 'Grands';
                rankColor = 'color:#fbbf24; font-size:0.7rem;';
            } else {
                ptsRank++;
                rankLabel = ptsRank.toString();
                rankColor = isUpper ? 'color:#10b981;' : isLower ? 'color:#f59e0b;' : 'color:var(--text-secondary);';
            }

            let row = `<tr class="hover-row fncs-row" data-nombre="${p.nombre.toLowerCase()}"${isGuaranteed ? ' style="background:rgba(16,185,129,0.06);"' : ''}>
                <td style="font-weight:900; ${rankColor}">${rankLabel}</td>
                <td style="font-weight:700;">${p.nombre}${isGuaranteed ? ' <span style="font-size:0.6rem;color:#10b981;">★</span>' : ''}</td>
                <td style="text-align:right; font-weight:800; color:var(--accent-color);">${p.totalPoints}</td>
                <td style="text-align:right; color:var(--text-secondary);">${p.topMedioStr}</td>
                <td style="text-align:right; color:var(--text-secondary);">${p.S1_pos !== '-' ? `${p.S1_pos} <span style="font-size:0.65rem;opacity:0.6;">(${p.S1_phase})</span>` : '-'}</td>
                <td style="text-align:right; color:#a78bfa; font-weight:700;">${p.PTS_S1}</td>
                <td style="text-align:right; color:var(--text-secondary);">${p.S2_pos !== '-' ? `${p.S2_pos} <span style="font-size:0.65rem;opacity:0.6;">(${p.S2_phase})</span>` : '-'}</td>
                <td style="text-align:right; color:#a78bfa; font-weight:700;">${p.PTS_S2}</td>
                <td style="text-align:right; color:var(--text-secondary);">${p.S3_pos !== '-' ? `${p.S3_pos} <span style="font-size:0.65rem;opacity:0.6;">(${p.S3_phase})</span>` : '-'}</td>
                <td style="text-align:right; color:#a78bfa; font-weight:700;">${p.PTS_S3}</td>
            </tr>`;

            if (i === lastUpperIdx) {
                row += `<tr class="fncs-row"><td colspan="10" style="padding:0.2rem 0;"><div class="fastsim-lb-cutoff"><span>Upper Bracket (${upperCount})</span></div></td></tr>`;
            }
            if (i === lastLowerIdx) {
                row += `<tr class="fncs-row"><td colspan="10" style="padding:0.2rem 0;"><div class="fastsim-lb-cutoff"><span>Lower Bracket (${lowerCount})</span></div></td></tr>`;
            }

            return row;
        }).join('');

        // Insert Grands divider
        const grandsCount = q.allGrandsIds.size;
        let finalRows = '';
        let grandsInserted = false;
        sorted.forEach((p, i) => {
            if (!q.allGrandsIds.has(p.id) && !grandsInserted && grandsCount > 0) {
                grandsInserted = true;
                finalRows += `<tr class="fncs-row"><td colspan="10" style="padding:0.2rem 0;"><div class="fastsim-lb-cutoff"><span>Grand Finals (${grandsCount})</span></div></td></tr>`;
            }
            // Find the row for this index
            const rowParts = rows.split('</tr>');
            // Actually let's just rebuild with dividers inline
        });

        // Simpler approach: rebuild with dividers inline
        let tableHtml = '';
        let grandsDiv = false;
        ptsRank = 0;
        sorted.forEach((p, i) => {
            const isGrands = q.allGrandsIds.has(p.id);
            const isUpper = q.upperIds.has(p.id);
            const isLower = q.lowerIds.has(p.id);
            const isGuaranteed = q.guaranteed.has(p.id);

            if (!isGrands && !grandsDiv && grandsCount > 0) {
                grandsDiv = true;
                tableHtml += `<tr class="fncs-row"><td colspan="10" style="padding:0.2rem 0;"><div class="fastsim-lb-cutoff"><span>Grand Finals (${grandsCount})</span></div></td></tr>`;
            }

            let rankLabel, rankColor;
            if (isGrands) {
                rankLabel = 'Grands';
                rankColor = 'color:#fbbf24; font-size:0.7rem;';
            } else {
                ptsRank++;
                rankLabel = ptsRank.toString();
                rankColor = isUpper ? 'color:#10b981;' : isLower ? 'color:#f59e0b;' : 'color:var(--text-secondary);';
            }

            tableHtml += `<tr class="hover-row fncs-row" data-nombre="${p.nombre.toLowerCase()}"${isGuaranteed ? ' style="background:rgba(16,185,129,0.06);"' : ''}>
                <td style="font-weight:900; ${rankColor}">${rankLabel}</td>
                <td style="font-weight:700;">${p.nombre}${isGuaranteed ? ' <span style="font-size:0.6rem;color:#10b981;">★</span>' : ''}</td>
                <td style="text-align:right; font-weight:800; color:var(--accent-color);">${p.totalPoints}</td>
                <td style="text-align:right; color:var(--text-secondary);">${p.topMedioStr}</td>
                <td style="text-align:right; color:var(--text-secondary);">${p.S1_pos !== '-' ? `${p.S1_pos} <span style="font-size:0.65rem;opacity:0.6;">(${p.S1_phase})</span>` : '-'}</td>
                <td style="text-align:right; color:#a78bfa; font-weight:700;">${p.PTS_S1}</td>
                <td style="text-align:right; color:var(--text-secondary);">${p.S2_pos !== '-' ? `${p.S2_pos} <span style="font-size:0.65rem;opacity:0.6;">(${p.S2_phase})</span>` : '-'}</td>
                <td style="text-align:right; color:#a78bfa; font-weight:700;">${p.PTS_S2}</td>
                <td style="text-align:right; color:var(--text-secondary);">${p.S3_pos !== '-' ? `${p.S3_pos} <span style="font-size:0.65rem;opacity:0.6;">(${p.S3_phase})</span>` : '-'}</td>
                <td style="text-align:right; color:#a78bfa; font-weight:700;">${p.PTS_S3}</td>
            </tr>`;

            if (i === lastUpperIdx) {
                tableHtml += `<tr class="fncs-row"><td colspan="10" style="padding:0.2rem 0;"><div class="fastsim-lb-cutoff"><span>Upper Bracket (${upperCount})</span></div></td></tr>`;
            }
            if (i === lastLowerIdx) {
                tableHtml += `<tr class="fncs-row"><td colspan="10" style="padding:0.2rem 0;"><div class="fastsim-lb-cutoff"><span>Lower Bracket (${lowerCount})</span></div></td></tr>`;
            }
        });

        body.innerHTML = `
            <input type="text" class="fncs-search" id="fncs-cum-search" placeholder="Buscar jugador...">
            <table class="pr-modal-table">
                <thead><tr>
                    <th style="width:50px;">#</th>
                    <th style="text-align:left;">Jugador</th>
                    <th style="text-align:right;">Puntos</th>
                    <th style="text-align:right;">Top Medio</th>
                    <th style="text-align:right;">S1</th>
                    <th style="text-align:right;">PTS S1</th>
                    <th style="text-align:right;">S2</th>
                    <th style="text-align:right;">PTS S2</th>
                    <th style="text-align:right;">S3</th>
                    <th style="text-align:right;">PTS S3</th>
                </tr></thead>
                <tbody>${tableHtml}</tbody>
            </table>
        `;

        document.getElementById('fncs-cum-search')?.addEventListener('input', (e) => {
            const q = e.target.value.toLowerCase();
            body.querySelectorAll('.fncs-row').forEach(row => {
                const name = row.dataset.nombre || '';
                row.style.display = !q || name.includes(q) ? '' : 'none';
            });
        });
    }

    // --- TAB 2: CLASIFICADOS A GRANDS ---
    function renderQualifiedTab() {
        const leaderboard = buildCumulativeData();
        const q = getQualificationSets(leaderboard);

        const F = career.format;
        const mk = (n, f) => Array.from({ length: n }, (_, i) => f(i));
        const slots = [
            ...mk(3, i => ({ label: `Ganador S${i + 1}`, source: 'Qualifiers', id: null })),
            ...mk(F.direct - 3, i => ({ label: `Acumulativo #${i + 1}`, source: 'Qualifiers', id: null })),
            ...mk(F.u1Gf, i => ({ label: F.u1Gf === 1 ? 'Upper 1 Winner' : `Upper 1 #${i + 1}`, source: 'Upper', id: null })),
            ...mk(F.u2Gf, i => ({ label: F.u2Gf === 1 ? 'Upper 2 Winner' : `Upper 2 #${i + 1}`, source: 'Upper', id: null })),
            ...mk(F.u3Gf, i => ({ label: `Upper 3 #${i + 1}`, source: 'Upper', id: null })),
            ...mk(F.l3Gf, i => ({ label: `Lower 3 #${i + 1}`, source: 'Lower', id: null })),
            ...mk(F.lcqGf, i => ({ label: `LCQ #${i + 1}`, source: 'LCQ', id: null })),
        ];

        // Fill weekly winners
        q.winners.forEach(w => {
            const idx = w.week - 1;
            if (idx < 3) { slots[idx].id = w.id; }
        });

        // Fill cumulative
        const cumSorted = leaderboard.filter(p => !q.weeklyWinnerIds.has(p.id) && p.totalPoints > 0)
            .sort((a, b) => b.totalPoints - a.totalPoints);
        for (let i = 0; i < F.direct - 3 && i < cumSorted.length; i++) slots[3 + i].id = cumSorted[i].id;

        // Fill bracket winners from completed events
        const fncsIds = career.calendar.find(e => e.fncsIds)?.fncsIds;
        if (fncsIds) {
            const getRes = (evtId) => career.calendar.find(e => e.id === evtId)?.results || [];
            let pos = F.direct;
            const fill = (res, n) => { for (let i = 0; i < n && i < res.length; i++) slots[pos + i].id = res[i].id; pos += n; };
            fill(getRes(fncsIds.upper1), F.u1Gf);
            fill(getRes(fncsIds.upper2), F.u2Gf);
            fill(getRes(fncsIds.upper3), F.u3Gf);
            fill(getRes(fncsIds.lower3), F.l3Gf);
            fill(getRes(fncsIds.lcqFinal), F.lcqGf);
        }

        const sourceColors = { Qualifiers: '#8b5cf6', Upper: '#10b981', Lower: '#f59e0b', LCQ: '#f43f5e' };

        body.innerHTML = `
            <div class="grands-slots">
                ${slots.map(s => {
                    const player = s.id ? career.players.find(p => p.id === s.id) : null;
                    const color = sourceColors[s.source] || '#8b5cf6';
                    return `<div class="grands-slot${player ? ' grands-slot-filled' : ''}" style="border-color:${player ? color : 'rgba(255,255,255,0.08)'};">
                        <div class="grands-slot-source" style="color:${color};">${s.source}</div>
                        <div class="grands-slot-name">${player ? player.nombre : ''}</div>
                        <div class="grands-slot-label">${player ? '' : s.label}</div>
                    </div>`;
                }).join('')}
            </div>
        `;
    }

    // --- TAB 3: SEMIFINALES ---
    function renderSemisTab() {
        const fncsIds = career.calendar.find(e => e.fncsIds)?.fncsIds;
        if (!fncsIds) { body.innerHTML = '<div style="text-align:center;color:var(--text-secondary);padding:2rem;">Semifinales no disponibles todavia</div>'; return; }

        // ↑ = sigue vivo/sube de bracket (verde u oro si es a Grand Finals), ↓ = desciende de
        // bracket o queda eliminado (naranja si sigue vivo en el Lower, rojo si es un descenso
        // real desde el Upper o una eliminación definitiva) — ver petición de "flechitas" y
        // "descensos y eliminaciones en rojo".
        const F = career.format, L = F.L;
        const u2in = F.u1Gf + F.u1ToU2, u3in = F.u2Gf + F.u2ToU3;
        const topTxt = (n, tail) => (n === 1 ? `↑ 1º ${tail}` : `↑ Top ${n} ${tail}`);
        const brackets = [
            { id: fncsIds.upper1, label: 'Upper 1', lines: [
                { pos: F.u1Gf, text: topTxt(F.u1Gf, 'a Grand Finals'), color: '#fbbf24' },
                { pos: u2in, text: `↑ Top ${u2in} se mantienen en Upper 2`, color: '#10b981' },
                { pos: F.u1Size, text: '↓ Descienden a Lower 2', color: '#ef4444' }
            ] },
            { id: fncsIds.upper2, label: 'Upper 2', lines: [
                { pos: F.u2Gf, text: topTxt(F.u2Gf, 'a Grand Finals'), color: '#fbbf24' },
                { pos: u3in, text: `↑ Top ${u3in} a Upper 3`, color: '#10b981' },
                { pos: L, text: '↓ Descienden a Lower 3', color: '#ef4444' }
            ] },
            { id: fncsIds.upper3, label: 'Upper 3 (Reboot)', lines: [
                { pos: F.u3Gf, text: `↑ Top ${F.u3Gf} a Grand Finals`, color: '#fbbf24' },
                { pos: F.u3Gf + F.u3ToL3, text: `↓ ${_ord(F.u3Gf + 1, F.u3Gf + F.u3ToL3)} a Lower 3`, color: '#ef4444' },
                { pos: L, text: '↓ Eliminados', color: '#ef4444' }
            ] },
            { id: fncsIds.lower1, label: 'Lower 1', lines: [
                { pos: F.l1ToU2, text: `↑ Top ${F.l1ToU2} ascienden a Upper 2`, color: '#10b981' },
                { pos: F.l1Size, text: '↓ Resto a Lower 2', color: '#f59e0b' }
            ] },
            { id: fncsIds.lower2, label: 'Lower 2', lines: [
                { pos: F.l2ToU3, text: `↑ Top ${F.l2ToU3} ascienden a Upper 3`, color: '#10b981' },
                ...(F.l2ToL3 > 0 ? [{ pos: F.l2ToU3 + F.l2ToL3, text: `↓ ${_ord(F.l2ToU3 + 1, F.l2ToU3 + F.l2ToL3)} a Lower 3`, color: '#f59e0b' }] : []),
                { pos: F.l2Size, text: '↓ Eliminados', color: '#ef4444' }
            ] },
            { id: fncsIds.lower3, label: 'Lower 3', lines: [
                { pos: F.l3Gf, text: `↑ Top ${F.l3Gf} a Grand Finals`, color: '#fbbf24' },
                { pos: L, text: '↓ Eliminados', color: '#ef4444' }
            ] },
        ];

        const upperHtml = brackets.slice(0, 3).map(b => renderBracketTable(b)).join('');
        const lowerHtml = brackets.slice(3).map(b => renderBracketTable(b)).join('');

        body.innerHTML = `
            <div style="font-weight:800; font-size:0.9rem; color:var(--accent-color); margin-bottom:0.5rem;"><i class="fas fa-arrow-up"></i> UPPER BRACKET</div>
            <div class="semis-grid">${upperHtml}</div>
            <div style="font-weight:800; font-size:0.9rem; color:#6366f1; margin:1rem 0 0.5rem;"><i class="fas fa-arrow-down"></i> LOWER BRACKET</div>
            <div class="semis-grid">${lowerHtml}</div>
        `;
    }

    function renderBracketTable(bracket) {
        const evt = career.calendar.find(e => e.id === bracket.id);
        const results = evt?.results || [];
        const completed = evt?.status === 'COMPLETED';

        let rows = '';
        if (completed && results.length > 0) {
            results.forEach((r, i) => {
                const rank = i + 1;
                const line = bracket.lines.find(l => l.pos === rank);
                rows += `<tr>
                    <td style="font-weight:800; color:${rank <= 3 ? '#fbbf24' : 'var(--text-secondary)'};">${rank}</td>
                    <td style="font-weight:600;">${r.nombre}</td>
                    <td style="text-align:right; color:var(--accent-color); font-weight:700;">${r.points}</td>
                    <td style="text-align:right; color:var(--text-secondary);">${r.kills}</td>
                </tr>`;
                if (line) {
                    rows += `<tr><td colspan="4" style="padding:0.15rem 0;"><div class="fastsim-lb-cutoff"><span style="color:${line.color};">${line.text}</span></div></td></tr>`;
                }
            });
        } else {
            bracket.lines.forEach(l => {
                for (let j = 0; j < l.pos - (rows.split('<tr>').length - 1); j++) {
                    rows += `<tr><td colspan="4" style="padding:0.3rem; color:var(--text-secondary); opacity:0.3;">—</td></tr>`;
                }
                rows += `<tr><td colspan="4" style="padding:0.15rem 0;"><div class="fastsim-lb-cutoff"><span style="color:${l.color};">${l.text}</span></div></td></tr>`;
            });
        }

        return `<div class="semi-bracket-card">
            <div class="semi-bracket-title">${bracket.label}${completed ? ' <span style="color:#10b981;font-size:0.7rem;">✓</span>' : ''}</div>
            <table class="pr-modal-table semi-table">
                <thead><tr><th>#</th><th>Jugador</th><th style="text-align:right;">Pts</th><th style="text-align:right;">Kills</th></tr></thead>
                <tbody>${rows}</tbody>
            </table>
        </div>`;
    }

    showTab('cumulative');
    modal.classList.add('active');
}

// --- GLOBAL CAREER STATE ---

let activeCareer = null;

function startNewCareer(playerDataList, opts = {}) {
    activeCareer = new Career(playerDataList, opts);
    if (Array.isArray(opts.rosterDuos)) seedRosterDuos(activeCareer, opts.rosterDuos); // parejas iniciales = dúos del roster
    activeCareer.showCareerScreen();
    return activeCareer;
}

function getActiveCareer() {
    return activeCareer;
}

function setActiveCareer(career) {
    activeCareer = career;
}

// --- PUENTES GLOBALES CON main.js PARA EL BOTÓN "VOLVER" DE UN TORNEO ---
//
// main.js no importa career.js (evita import circular), así que usa estos dos puentes
// globales para avisar cuando el usuario abandona o termina un torneo de Carrera:
//   - window.__onCareerTournamentBack(eventId): el usuario pulsó "Volver" a mitad de partida.
//   - window.__resolveCareerCheckpoint(eventId, sim): el torneo terminó normalmente.
// A su vez, career.js expone window.hasResumableCareerTournament (definida en main.js) para
// saber si el evento actual tiene un checkpoint pendiente y mostrar "Continuar Torneo".

window.__onCareerTournamentBack = function (eventId) {
    const career = activeCareer;
    if (!career) return;
    if (career._currentEventId === eventId) {
        career.state = 'EVENT_PENDING';
    }
    career.showCareerScreen();
};

// El jugador humano cambió su spot desde el widget del torneo: se guarda también en la carrera
window.__careerSetHumanSpot = function (spot) {
    const h = activeCareer?.human;
    if (!h) return;
    const from = h.spot || '';
    h.spot = spot;
    if (from !== spot) activeCareer.addBulletin({ type: 'spotMoves', kind: 'manual', moves: [{ id: h.id, nombre: h.nombre, from: spotLabel(from), to: spotLabel(spot) }] });
    saveCareerCheckpoint(activeCareer);
};

window.__resolveCareerCheckpoint = function (eventId, simulation) {
    if (!activeCareer) {
        // El torneo se restauró sin haber entrado antes en Carrera esta sesión (p.ej. tras
        // recargar la página y pulsar "Continuar Torneo" desde el menú principal).
        continueSavedCareer();
    }
    const career = activeCareer;
    if (!career) {
        document.getElementById('menu-ui').style.display = '';
        return;
    }
    const event = career.calendar.find(e => e.id === eventId);
    if (event) {
        career.onEventComplete(simulation, event);
    } else {
        career.showCareerScreen();
    }
};

// --- EXPORTS ---

export {
    Career, startNewCareer, getActiveCareer, setActiveCareer, renderCareerUI,
    hasSavedCareer, getSavedCareerInfo, continueSavedCareer, clearSavedCareer,
    exportCareerToFile, parseCareerFile, importCareerData, describeCareerData,
    saveCareerCheckpoint   // (Carrera online: play/net/tourney.js)
};
