import { flagged } from './flags.js';
import { TOURNAMENT_PRESETS, getPresetConfig, cardText, calculatePR, calculateSeriesPoints } from './tournament-presets.js';
import { STAT_GROUPS, normalizePlayerStats, rebaseGroup, groupAverage, ovrOf } from './Stats.js';
import { HUMAN_ID } from './play/Human.js';
import { dailySpotMoves, grandsNightMoves, recordEventSpotData, rememberTournamentMoves, spotSharedWith, STARS_MAX } from './spotMoves.js';
import { Player } from './Player.js';
import { World } from './World.js';
import { InstantSimulation } from './fast/InstantTournament.js';
import { CITY_AREAS } from './constants_utils.js';
import { writeJson, readJson, storageReport } from './storage.js';
import { semisRounds, directSeats, SOLO_LOBBIES, DUO_LOBBIES, DEFAULT_DUO_LOBBY } from './careerFormat.js';
import { seasonRounds, cleanCircuit } from './circuit.js';
import { askCircuit, circuitHtml, formatTabs, passText } from './circuitUI.js';
import { jugadoresDb } from './localdb.js';
import { cupCompare, isReloadPreset } from './cupRules.js';
import { planSeconds, spotsText, cleanPick, canPair } from './spotPairs.js';
import { drawSpotMap, mapReady, pickSpots } from './spotMap.js';
import { currentDuoPairs, dailyDuoMoves, afterDuoEvent, chemistryOf, teamOf, CHEM_MAX, duoRequestsFor, sendDuoRequest, answerDuoRequest, leaveDuo, seedRosterDuos } from './duos.js';

// --- CONSTANTS ---

const MONTH_NAMES = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
const MONTH_SHORT = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
const DAY_SHORT = ['Dom','Lun','Mar','Mie','Jue','Vie','Sab'];
const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]; // non-leap always

// Minutos extra que la Carrera da a los torneos que no son de un solo lobby (closed lobby):
// los de varios lobbies (Opens, FNCS R1/R2, LCQ Open, DreamHack Open…) pasan de 35 a 40 min.
const CAREER_MULTI_LOBBY_EXTRA_MIN = 5;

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
        if (count > 400) break; // safety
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

function getChapterAndSeason(absoluteSeason) {
    return { chapter: Math.floor((absoluteSeason - 1) / 4) + 1, season: ((absoluteSeason - 1) % 4) + 1 };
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

// Imagen de un torneo en el calendario (las que no tienen la suya usan la de un torneo parecido) y fondo de su tarjeta
const TOURNAMENT_IMG = {
    ELIMINATION_CUP: 'ELIMINATION', FNCS_GRAND_FINALS_D1: 'FNCS_GRAND_FINALS', FNCS_GRAND_FINALS_D2: 'FNCS_GRAND_FINALS',
    FNCS_HEAT: 'FNCS_UPPER1', FNCS_HEAT_REBOOT: 'FNCS_UPPER3_REBOOT', FNCS_REPESCA: 'FNCS_LOWER3', DUOS_DREAMHACK: 'DREAMHACK_OPEN'
};
function tournamentImg(presetId) {
    const base = presetId.replace('DUOS_', '');
    const img = TOURNAMENT_IMG[presetId] || TOURNAMENT_IMG[base] || (/^(FNCS|DREAMHACK|KILL_RACE|SPRINT|WINNERS|REVERSE|BOUNTY|PR_CUP)/.test(base) ? base : /FINAL/.test(base) ? 'CASH_CUP_FINAL' : 'CASH_CUP_OPEN');
    return `img/torneos/${img}.png`;
}
const tournamentBg = (presetId) => `img/torneos/${['FNCS', 'DREAMHACK', 'ELIMINATION', 'KILL_RACE', 'SPRINT', 'WINNERS', 'REVERSE', 'BOUNTY', 'PR_CUP'].find(k => presetId.includes(k)) || 'CASH_CUP'}_bg.png`;
// Los fondos 16:9 se recortan mucho en la tarjeta: se encuadran por arriba para que se vean las caras
const tournamentBgPos = (presetId) => /SPRINT|WINNERS|REVERSE|BOUNTY|PR_CUP/.test(presetId) ? 'center 22%' : 'center';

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
const isGrandFinal = (e) => ['FNCS_GRAND_FINALS', 'FNCS_GRAND_FINALS_D2', 'DUOS_FNCS_GRAND_FINALS_D2'].includes(e?.presetId); // la que da el título
const GF_FIELDS = ['gamesPlayed', 'totalKills', 'totalPoints', 'totalWins', 'sumOfPlacements', 'totalTimeAlive',
    'totalDamageDealt', 'totalDamageTaken', 'totalDistanceTraveled', 'totalTimeInStorm', 'totalHeadshots',
    'totalChestsOpened', 'totalStormSurgeDamageTaken', 'bestWinKills', 'longestKill', 'matsSpent'];
const GF_TEAM_FIELDS = ['gamesPlayed', 'totalKills', 'totalPoints', 'totalWins', 'sumOfPlacements', 'bestWinKills'];   // lo que lleva un dúo
const GF_GAMES = 12;

// Mismo orden de desempate que la clasificación en vivo: puntos, victorias, media de kills y media de posición
function gfCompare(a, b) {
    const avg = (p, k) => p.gamesPlayed ? p[k] / p.gamesPlayed : 0;
    return b.totalPoints - a.totalPoints || b.totalWins - a.totalWins || avg(b, 'totalKills') - avg(a, 'totalKills')
        || avg(a, 'sumOfPlacements') - avg(b, 'sumOfPlacements');
}

function makeGrandFinals(saturday, sunday, opts = {}) {
    const D = opts.duos ? 'DUOS_' : '', N = opts.duos ? 'FNCS Dúos' : 'FNCS';
    const d1 = new CalendarEvent(saturday, `${D}FNCS_GRAND_FINALS_D1`, `${N} Grand Finals · Día 1`, 10);
    if (opts.id) d1.id = opts.id;
    const d2 = new CalendarEvent(sunday, `${D}FNCS_GRAND_FINALS_D2`, `${N} Grand Finals · Día 2`, 10, { qualifiesFrom: d1.id, qualifyTop: opts.size || 16 });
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

// --- CALENDARIO DE LA TEMPORADA ---
// Sale del circuito elegido (circuit.js: seasonRounds) y de los formatos (careerFormat.js). Cada evento lleva
// escrito todo lo que necesita para jugarse, así que cambiar un formato no afecta a una temporada empezada:
//   rk      ronda ('W1.R1', 'U1', 'DH.F', 'C3.O'...)        lobby   jugadores por partida     cfg  cambios sobre el preset
//   from    quién entra por clasificación: [{ id, a, b, step, offset }] = puestos a..b de ese evento (uno de cada step)
//   who     quién entra si no viene de otra ronda: { all } | { table: [a, b], step, offset } | { free } | { prTop }
//   to      cortes: [{ name, n, down }, ...] en orden de puesto
//   gf      [a, b]: esos puestos tienen plaza en la Gran Final     series / last   clasificatorios de la FNCS
// La Gran Final (Día 1) lleva direct: { n, weekTop } (careerFormat.directSeats).
function buildSeason(circuit, monday, lobbies) {
    const rounds = seasonRounds(circuit, lobbies), byId = {}, events = [];
    const dateOf = (r) => addDays(monday, (r.week - 1) * 7 + r.day);
    for (const r of rounds) {
        if (r.gf) {
            const days = makeGrandFinals(dateOf(r), addDays(dateOf(r), 1), { size: r.lobby, duos: r.duos });
            days.forEach(e => { e.lobby = r.lobby; e.direct = r.direct; });
            days[0].rk = 'GF'; days[1].rk = 'GF2';
            events.push(...days);
            continue;
        }
        const ev = byId[r.id] = new CalendarEvent(dateOf(r), r.preset, r.name, r.pr);
        ev.rk = r.id;
        for (const k of ['lobby', 'cfg', 'who', 'series', 'last', 'cup', 'fncsWeek', 'winSeats']) if (r[k] !== undefined) ev[k] = r[k];
        if (r.phase) ev.fncsPhase = r.phase;
        events.push(ev);
    }
    const weekTop = rounds.find(r => r.gf)?.direct.weekTop || 1;
    for (const r of rounds) {
        const ev = byId[r.id];
        if (!ev) continue;
        let at = 0;
        ev.to = (r.last ? [['GF', weekTop]] : r.to).map(([d, n, down]) => {
            const slice = [at, at + n];
            at += n;
            if (d === 'GF') { if (!r.last) ev.gf = slice; }
            else if (byId[d]) (byId[d].from = byId[d].from || []).push({ id: ev.id, a: slice[0], b: slice[1] });
            return { name: d === 'GF' ? 'Grand Finals' : byId[d]?.name || d, n, ...(down ? { down: true } : {}) };
        });
    }
    // (entradas repartidas, como las de los Heats de la DreamHack: mandan sobre las de antes)
    for (const r of rounds) if (r.from) byId[r.id].from = r.from.map(({ round, ...f }) => ({ id: byId[round].id, ...f }));
    return sortEvents(events);
}

// Carreras guardadas antes del circuito: la temporada en marcha sigue con su calendario de siempre (3 semanas de
// clasificatorios y Upper / Lower), con los datos que lleva ahora cada evento. La siguiente ya elige circuito.
function convertOldSeason(career) {
    const L = career.lobbySize, cal = career.calendar, by = (id) => cal.find(e => e.id === id);
    const ids = cal.find(e => e.fncsIds)?.fncsIds;
    for (const e of cal) {
        e.lobby = TOURNAMENT_PRESETS[e.presetId]?.isDuos ? DEFAULT_DUO_LOBBY : L;
        if (e.presetId === 'DUOS_CASH_CUP_FINALS' && e.status === 'SCHEDULED') e.qualifyTop = DEFAULT_DUO_LOBBY / 2;
        if (e.dhHeatNumber) e.from = [{ id: e.qualifiesFrom, a: 0, b: e.qualifyTop, step: 2, offset: e.dhHeatNumber - 1 }];
        else if (e.dhHeat1Id) e.from = [e.dhHeat1Id, e.dhHeat2Id].map(id => ({ id, a: 0, b: L / 2 }));
        else if (e.gfDay) continue;
        else if (e.qualifiesFrom) e.from = [{ id: e.qualifiesFrom, a: 0, b: e.presetId === 'SOLO_CASH_CUP_FINAL' ? L : e.qualifyTop }];
        else if (!e.fncsPhase || e.fncsPhase === 'QUALIFIER') e.who = { all: true };
        const kids = cal.filter(x => x.qualifiesFrom === e.id && !x.gfDay);
        e.to = e.dhHeatNumber ? [{ name: 'DreamHack Final', n: L / 2 }] : kids.length ? [{ name: kids.length > 1 ? 'DreamHack Heats' : kids[0].name, n: kids[0].presetId === 'SOLO_CASH_CUP_FINAL' ? L : kids[0].qualifyTop }] : [];
    }
    if (!ids) return;
    const old = { U1: ids.upper1, L1: ids.lower1, U2: ids.upper2, L2: ids.lower2, U3: ids.upper3, L3: ids.lower3, LCQO: ids.lcqOpen, LCQF: ids.lcqFinal };
    const evOf = (rk) => by(old[rk]);
    ids.r3.forEach((_, w) => ['r1', 'r2', 'r3'].forEach((k, i) => {
        const e = by(ids[k]?.[w]);
        if (!e) return;
        e.rk = `W${w + 1}.R${i + 1}`; e.series = `R${i + 1}`;
        if (i === 2) { e.last = true; e.to = [{ name: 'Grand Finals', n: 1 }]; }
    }));
    const rounds = semisRounds(L, 1);
    rounds.forEach(r => { const e = evOf(r.id); if (e) { e.rk = r.id; e.from = null; if (r.who) e.who = r.who; } });
    for (const r of rounds) {
        const e = evOf(r.id);
        if (!e) continue;
        let at = 0;
        e.to = r.to.map(([d, n, down]) => {
            if (d === 'GF') e.gf = [at, at + n];
            else if (evOf(d)) (evOf(d).from = evOf(d).from || []).push({ id: e.id, a: at, b: at + n });
            at += n;
            return { name: d === 'GF' ? 'Grand Finals' : evOf(d)?.name || d, n, ...(down ? { down: true } : {}) };
        });
    }
    cal.filter(e => e.fncsPhase === 'GRAND_FINALS').forEach(e => { e.rk = e.gfDay === 2 ? 'GF2' : 'GF'; e.direct = directSeats(L, 1); });
}

// Primer lunes a partir de una fecha (incluida)
const mondayFrom = (d) => addDays(d, (8 - dayOfWeek(d)) % 7);
const FIRST_SEASON = { year: 2026, month: 1, day: 5 };

// --- CAREER CLASS ---

class Career {
    // opts: lobbySize (solos) y lobbyDuos, jugadores por partida; circuit: el de la primera temporada (circuit.js)
    constructor(players, opts = {}) {
        this.lobbySize = SOLO_LOBBIES.includes(opts.lobbySize) ? opts.lobbySize : 16;
        this.lobbyDuos = DUO_LOBBIES.includes(opts.lobbyDuos) ? opts.lobbyDuos : DEFAULT_DUO_LOBBY;
        // Modo de la carrera: 'RELOAD' = todos los torneos en modo Reload (menos las Cash Cups)
        this.mode = opts.mode === 'RELOAD' ? 'RELOAD' : 'NORMAL';
        // Identificador de la carrera (para reconocerla al importar un archivo exportado)
        this.careerId = crypto.randomUUID();
        this.absoluteSeason = 1;
        this.seasonStart = { ...FIRST_SEASON };
        this.currentDate = { ...FIRST_SEASON };
        this.currentDay = 1; // day within the season (1-based)
        this.players = players.map(p => new CareerPlayer(p));
        this.eventHistory = [];
        this.seasonHistory = [];
        this.state = 'IDLE'; // IDLE | ADVANCING | EVENT_PENDING | EVENT_RUNNING | FAST_SIM
        this._currentEventId = null;
        this._onUIUpdate = null;
        this._advanceInterval = null;
        // Tablón de anuncios (más reciente primero): circuito, cambios de spot y mapas de spots previos a cada evento
        this.bulletin = [];
        this._newSeason(opts.circuit);

        // Check if there's an event on the start day
        this._checkNextTodayEvent();
    }

    // Calendario de una temporada nueva (desde seasonStart) con su circuito, y su anuncio en el tablón
    _newSeason(circuit) {
        this.circuit = cleanCircuit(circuit);
        this.calendar = buildSeason(this.circuit, this.seasonStart, { solo: this.lobbySize, duos: this.lobbyDuos });
        this.addBulletin({ type: 'circuit', circuit: this.circuit, lobby: { solo: this.lobbySize, duos: this.lobbyDuos } });
    }

    // Último día de la temporada: el de su último torneo
    get seasonEnd() { return this.calendar.length ? this.calendar[this.calendar.length - 1].date : this.seasonStart; }

    // Config del torneo de un evento: su preset con sus jugadores por partida, sus cambios y su corte
    eventConfig(event) {
        const cfg = getPresetConfig(event.presetId, event.lobby || (TOURNAMENT_PRESETS[event.presetId]?.isDuos ? this.lobbyDuos : this.lobbySize));
        if (!cfg) return null;
        Object.assign(cfg, event.cfg || {});
        if (isReloadPreset(event.presetId) || (this.mode === 'RELOAD' && !/CASH_CUP/.test(event.presetId))) cfg.reload = true;
        if (/^FNCS_LOWER[12]$/.test(event.presetId)) cfg.maxTime = TOURNAMENT_PRESETS.FNCS_OPEN.maxTime;   // (Lower 1 y 2: el tiempo de un open, también en carreras guardadas)   // (Reload Cup: main.js lo pasa a sim.reload)
        const top = this.getEventCutoffInfo(event).top;
        cfg.cutoff = { ...cfg.cutoff, enabled: top > 0, top };
        return cfg;
    }

    get info() {
        const s = getChapterAndSeason(this.absoluteSeason);
        const totalDays = dateToDayOfSeason(this.seasonEnd, this.seasonStart);
        return {
            ...s,
            label: `Capítulo ${s.chapter} — Temporada ${s.season}`,
            yearLabel: `${this.seasonStart.year}`,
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
            delete event.duoTeams;
            event.duoTeams = this._duoPairsFor(event).map(x => [...x]);
        }
        const participants = this.getEventParticipants(event);
        if (!participants.length) return;
        const existing = (this.bulletin || []).find(e => e.type === 'spotMap' && e.eventId === event.id);
        const snapshot = participants.map(p => [p.id, p.nombre, getOvr(p), (isDuos ? p.duoSpot || p.spot : p.spot) || '']);
        const duoTeams = isDuos ? event.duoTeams : undefined;
        if (isDuos) {   // (5º dato: el segundo spot del dúo)
            const second = this._duoSeconds(event, duoTeams);
            snapshot.forEach(x => { const t = duoTeams.find(d => d.includes(x[0])), s = t && second[t.join('-')]; if (s) x.push(s); });
        }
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

    // Puestos que ha subido (+) o bajado (-) cada uno en el PR respecto a como estaba antes del último torneo.
    // Se saca del historial: el PR de ese día sin lo que dio el torneo (si ese día hubo varios, sin todos ellos).
    // Vacío si no hay ningún torneo anterior con el que comparar.
    get prMoves() {
        const key = d => d.year * 10000 + d.month * 100 + d.day, moves = new Map();
        const all = this.players.flatMap(p => p.eventResults || []);
        if (!all.length) return moves;
        const last = all.reduce((a, r) => key(r.date) > key(a) ? r.date : a, all[0].date), day = key(last);
        const old = r => key(r.date) !== day;
        if (!all.some(old)) return moves;
        const before = this.players.map(p => ({
            id: p.id,
            pr: Math.round(p.eventResults.filter(old).reduce((s, r) => s + r.prEarned * prDecayFactor(monthsBetween(r.date, last)), 0) * 10) / 10,
            kills: Math.max(0, p.totalCareerKills - p.eventResults.reduce((s, r) => s + (old(r) ? 0 : r.kills || 0), 0))
        })).sort((a, b) => b.pr - a.pr || b.kills - a.kills);
        if (!before.some(b => b.pr > 0)) return moves;   // (todos empatados a 0: aún no había clasificación)
        const was = new Map(before.map((b, i) => [b.id, i]));
        this.prLeaderboard.forEach((p, i) => moves.set(p.id, was.get(p.id) - i));
        return moves;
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
        const multiplier = event.prMultiplier ?? preset?.prMultiplier ?? 1;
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
            for (const [a, b] of event.duoTeams || []) evPlayers.forEach(p => { if (p.id === a || p.id === b) p._second = event.duoSpots2?.[`${a}-${b}`]?.[1] || null; });
            recordEventSpotData(this, evPlayers, results, multiplier);
            evPlayers.forEach(p => { delete p._second; p.spot = p._soloSpot; p._restless = p._soloRestless; delete p._soloSpot; delete p._soloRestless; });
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
    _gfClose(event, players, extra = {}, teams = null) {
        if (event.gfDay === 1) {
            const state = { players: {}, matchCount: 0, ...extra };
            // (dúos: puntúa el equipo, así que también se guarda lo suyo)
            if (teams) state.teams = teams.map(t => ({ ids: [t.player1.id, t.player2.id], ...Object.fromEntries(GF_TEAM_FIELDS.map(k => [k, t[k] || 0])), matchHistory: (t.matchHistory || []).map(h => ({ ...h, prevDay: true })) }));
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
            if (teams) {
                // Dúos: dos filas por equipo (una por jugador), como en los resultados
                const list = teams.map(t => {
                    const c = carry.teams?.find(x => x.ids.includes(t.player1.id)) || {}, o = { ids: [t.player1.id, t.player2.id] };
                    GF_TEAM_FIELDS.forEach(k => { o[k] = (t[k] || 0) - (c[k] || 0); });
                    return o;
                }).sort(gfCompare);
                event.days = [(d1.results || []).map(r => [r.id, r.rank, r.points, r.kills]), list.flatMap((t, i) => t.ids.map(id => [id, i + 1, t.totalPoints, t.totalKills]))];
                delete d1.gfState;
                return;
            }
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
        if (isDuosEvent(d2)) return new Set(finalists);   // (dúos: su spot de solos no pinta nada aquí)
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
            const d = dateToDayOfSeason(next.date, this.seasonStart) - this.currentDay;
            if (Number.isFinite(d)) days = d;
        }
        this._spotDay(next, days);
    }

    // --- Simulación instantánea de un evento (para saltar días) ---
    // El torneo entero (cola, lobbies, partidas, tiempo, puntuación, eliminaciones...) como en directo, con
    // las partidas jugadas sin gráficos: ver fast/InstantTournament.js. Devuelve los resultados.
    simulateEventInstant(event) {
        const setup = this.getEventParticipants(event).length ? this._eventSetup(event, true) : null;
        if (!setup) { event.status = 'COMPLETED'; event.results = []; return []; }
        const sim = window.createTournamentSim(setup.playerDataList.map(d => new Player(d)), setup.launchConfig, InstantSimulation);
        sim.reload = !!setup.launchConfig.reload;
        sim.play(setup.launchConfig.maxTime);
        return this._applySim(sim, event);
    }

    // Dúos de un evento: los que había al empezarlo (event.duoTeams); la final, los de su Open; si aún no
    // se ha jugado, los dúos actuales de la carrera (duos.js)
    _duoPairsFor(event) {
        if (event.duoTeams) return event.duoTeams;
        // Los clasificados siguen con la pareja con la que se clasificaron
        const from = (event.from || []).flatMap(f => this._slice(f)).filter(u => u.length === 2);
        if (event.from && !event.who) return from;
        // (Día 2 de las Grand Finals: los mismos dúos del Día 1)
        const day1 = event.gfDay === 2 && this.calendar.find(e => e.id === event.qualifiesFrom)?.duoTeams;
        if (day1) return day1;
        if (!event.who || event.who.all) return currentDuoPairs(this);
        // Rondas con plazas por la tabla (o abiertas): sus dúos actuales, además de los que vienen de otra ronda
        const inEvent = new Set(this.getEventParticipants(event).map(p => p.id)), used = new Set(from.flat());
        return [...from, ...currentDuoPairs(this).filter(d => d.every(id => inEvent.has(id) && !used.has(id)))];
    }

    // Dos spots pegados en un lobby cerrado de dúos: { 'idA-idB': segundo spot o null }. Los de los jugadores reales los
    // marcan ellos (duoSpot2); los bots lo deciden al conocerse los rivales y lo mantienen si no cambia nada (spotPairs.js)
    _duoSeconds(event, pairs) {
        const cfg = this.eventConfig(event);
        if (!cfg || !(cfg.lobbyType === 'closed' || pairs.length <= Math.floor(cfg.playersPerMatch / 2))) return {};
        const old = event.duoSpots2 || {}, byId = new Map(this.players.map(p => [p.id, p]));
        const units = pairs.map(([a, b]) => {
            const pa = byId.get(a), pb = byId.get(b), key = `${a}-${b}`, spot = pa?.duoSpot || pa?.spot || null;
            const real = [pa, pb].find(p => p?.isHuman || p?.duoPicked), was = old[key];
            const spot2 = real ? (canPair(spot, real.duoSpot2) ? real.duoSpot2 : null) : was && was[0] === spot ? was[1] : undefined;
            return { key, spot, spot2, real, ovr: ((pa ? getOvr(pa) : 50) + (pb ? getOvr(pb) : 50)) / 2 };
        });
        // (si alguien se ha puesto donde un bot tenía su segundo, lo vuelve a pensar)
        const used = {};
        units.forEach(u => { for (const s of [u.spot, u.spot2]) if (s) used[s] = (used[s] || 0) + 1; });
        units.forEach(u => { if (!u.real && u.spot2 && used[u.spot2] > 1) u.spot2 = undefined; });
        planSeconds(units);
        event.duoSpots2 = Object.fromEntries(units.map(u => [u.key, [u.spot, u.spot2]]));
        return Object.fromEntries(units.map(u => [u.key, u.spot2]));
    }

    // --- Saltar días: avanza día a día hasta targetDay (día de la temporada), simulando los eventos que se
    // cruzan. El día destino NO se juega: si hoy hay evento queda pendiente. hooks: onStart/onEvent/onDay/onEnd.
    get isSkipping() { return !!this._skipTimer; }

    startSkipTo(targetDay, hooks = {}) {
        if (this._skipTimer) return false;
        if (this.state !== 'IDLE' && this.state !== 'EVENT_PENDING' && this.state !== 'ADVANCING') return false;
        if (this._advanceInterval) { clearInterval(this._advanceInterval); this._advanceInterval = null; }
        const target = Math.min(this.info.totalDays, targetDay);
        if (target <= this.currentDay) return false;
        this._skipTarget = target;
        this._skipFrom = this.currentDay;
        this._skipFeed = [];
        this._skipWait = 0;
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
        // Recién abierta la página, el mundo aún se está cargando y de él salen la tormenta y el surge de las
        // partidas: se le espera un poco (máx. ~20 s)
        if (todays.length && !World.ready && (this._skipWait = (this._skipWait || 0) + 1) < 140) return;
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
        if ((event.from || []).some(f => !done(f.id))) return false;
        const w = event.who || {}, before = this.calendar.filter(e => dateBefore(e.date, event.date));
        if (w.prTop) return before.every(e => e.status === 'COMPLETED');
        if (w.table || w.free || event.fncsPhase === 'GRAND_FINALS') return before.every(e => e.status === 'COMPLETED' || !(e.series || e.gf || e.last));
        return true;
    }

    // Datos para el panel de información del calendario
    eventPanelInfo(event) {
        const cfg = this.eventConfig(event);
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
        try { cut = cfg ? this.getEventCutoffInfo(event) : null; } catch (e) { cut = null; }
        const src = (event.from || []).map(f => ({ ...f, name: this.calendar.find(e => e.id === f.id)?.name || '' }));
        return { cfg, preset, completed, known, participants, humanIn, cut, src };
    }

    // --- Day advance animation ---

    startAdvancing() {
        if (this.state === 'EVENT_PENDING' || this.state === 'EVENT_RUNNING' || this.state === 'FAST_SIM') return;

        if (this.seasonOver) { this.startNextSeason(); return; }

        this.state = 'ADVANCING';
        this._notify();
        renderCareerUI(this);

        this._advanceInterval = setInterval(() => {
            this._advanceTick();
        }, 1000);
    }

    get seasonOver() { return this.calendar.every(e => e.status === 'COMPLETED'); }

    // Temporada acabada: se elige el circuito de la siguiente y empieza
    async startNextSeason() {
        if (this._choosing) return;
        this._choosing = true;
        this.state = 'IDLE';
        renderCareerUI(this);
        const c = await askCircuit({ title: 'Circuito de la próxima temporada', previous: this.circuit, start: mondayFrom(addDays(this.seasonEnd, 1)), lobby: { solo: this.lobbySize, duos: this.lobbyDuos }, cancel: 'Ahora no' });
        this._choosing = false;
        if (!c || !this.seasonOver) return;
        this.endSeason(c);
        saveCareerCheckpoint(this);
        renderCareerUI(this);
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
        // Advance one day
        this.currentDate = addDays(this.currentDate, 1);
        this.currentDay++;
        this._dailySpotTick();
        saveCareerCheckpoint(this); // cada día: al salir/cerrar se vuelve exactamente a este día

        // Always animate the slide first
        this._updateDateDisplay();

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
            this.startNextSeason();
            return null;
        }
        const target = dateToDayOfSeason(next.date, this.seasonStart);
        for (let d = this.currentDay + 1; d < target; d++) this._spotDay(next, target - d);
        this.currentDate = { ...next.date };
        this.currentDay = target;
        this.state = 'EVENT_PENDING';
        this._currentEventId = next.id;
        this._notify();
        return next;
    }

    // --- Event participants ---

    // Clasificados en un evento, en orden: los puestos a..b (uno de cada step) de sus resultados, por unidades
    // ([id], o [id, id] en dúos)
    _slice({ id, a = 0, b = Infinity, step = 1, offset = 0 }) {
        const parent = this.calendar.find(e => e.id === id);
        if (!parent?.results) return [];
        return resultRows(parent).slice(a, b).filter((_, i) => i % step === offset).map(r => r.ids);
    }

    // Ids de los clasificados que ya se conocen (de las rondas anteriores), sin los que entran por otra vía
    qualifiedIds(event) {
        return (event.from || []).flatMap(f => this._slice(f)).flat();
    }

    getEventParticipants(event) {
        let ids;
        if (event.status === 'COMPLETED' && event.results) ids = event.results.map(r => r.id);
        else if (event.gfDay === 2) ids = (this.calendar.find(e => e.id === event.qualifiesFrom)?.results || []).map(r => r.id);
        else if (event.fncsPhase === 'GRAND_FINALS') ids = this.grandsQualified().map(x => x.id).slice(0, event.lobby);
        else if (isDuosEvent(event) && !event.from && (!event.who || event.who.all)) ids = this._duoPairsFor(event).flat();   // juegan las parejas de la carrera
        else {
            const w = event.who || {};
            if (w.all || (!event.from && !event.who)) return [...this.players];
            if (w.free) {
                const seats = new Set(this.grandsQualified().map(x => x.id));
                return this.players.filter(p => !seats.has(p.id));
            }
            ids = this.qualifiedIds(event);
            if (w.prTop) ids.push(...this.prLeaderboard.slice(0, w.prTop).map(p => p.id));
            if (w.table) {
                // Puestos de la tabla acumulada, sin contar a los que tienen plaza directa
                const direct = new Set(this.directQualified().map(x => x.id));
                const u = isDuosEvent(event) ? 2 : 1;   // (dúos: puestos de dúo, dos filas cada uno)
                ids.push(...this.fncsTable().filter(p => !direct.has(p.id)).slice((w.table[0] - 1) * u, w.table[1] * u)
                    .filter((_, i) => Math.floor(i / u) % (w.step || 1) === (w.offset || 0)).map(p => p.id));
            }
        }
        const inn = new Set(ids);
        return this.players.filter(p => inn.has(p.id));
    }

    // --- FNCS ---

    get grandFinal() { return this.calendar.find(e => e.fncsPhase === 'GRAND_FINALS' && e.gfDay !== 2) || null; }

    // Rondas de clasificatorios: [[eventos de la semana 1], [semana 2], ...]
    get qualifierWeeks() {
        const out = [];
        this.calendar.filter(e => e.series).forEach(e => (out[e.fncsWeek - 1] = out[e.fncsWeek - 1] || []).push(e));
        return out.filter(Boolean);
    }

    // Tabla acumulada (Series Points): cada semana suma los puntos de la ronda más alta a la que se llegó.
    // [{ id, nombre, total, weeks: [puntos por semana], best: [ronda más alta], avg }], ordenada. Desempate: mejor
    // posición media, mejor puesto y nombre
    fncsTable() {
        const weeks = this.qualifierWeeks, map = new Map();
        weeks.forEach((evs, w) => evs.forEach(e => (e.results || []).forEach(r => {
            if (!this._samePair(e, r.id)) return;   // (dúos: separado de aquella pareja, esos puntos ya no cuentan)
            let p = map.get(r.id);
            if (!p) map.set(r.id, p = { id: r.id, nombre: r.nombre, total: 0, weeks: weeks.map(() => 0), best: weeks.map(() => null) });
            const pts = calculateSeriesPoints(e.series, r.rank, isDuosEvent(e) && e.lobby === 30 ? 'D30' : e.lobby || this.lobbySize);
            // (cada ronda está después de la anterior: quien la juega ha llegado más lejos)
            p.weeks[w] = Math.max(p.weeks[w], pts);
            p.best[w] = { round: e.rk.split('.')[1], rank: r.rank };
        })));
        const list = [...map.values()];
        list.forEach(p => {
            p.total = p.weeks.reduce((s, x) => s + x, 0);
            const played = p.best.filter(Boolean);
            p.avg = played.reduce((s, x) => s + x.rank, 0) / played.length;
            p.top = Math.min(...played.map(x => x.rank));
        });
        return list.sort((a, b) => b.total - a.total || a.avg - b.avg || a.top - b.top || a.nombre.localeCompare(b.nombre));
    }

    // Plazas directas: los primeros de cada semana y, hasta completar, la tabla. [{ id, nombre, via }]
    // La tabla solo cuenta cuando han acabado los clasificatorios (live: antes de acabar,
    // guardando las plazas de las semanas que faltan)
    // FNCS de dúos: cada plaza son dos jugadores (las filas de resultados y de la tabla van de dos en dos)
    // ¿Sigue con la pareja con la que jugó el evento de dúos e? (en solos, siempre)
    _samePair(e, id) {
        if (!isDuosEvent(e) || !e.duoTeams) return true;
        const t = e.duoTeams.find(x => x.includes(id)), cur = teamOf(this, id);
        return !t || (!!cur && t.includes(cur.a) && t.includes(cur.b));
    }

    get fncsUnit() { return isDuosEvent(this.grandFinal) ? 2 : 1; }

    directQualified(live = false) {
        const d = this.grandFinal?.direct, u = this.fncsUnit;
        if (!d) return [];
        const out = [], inn = new Set();
        const add = (r, via) => { if (!inn.has(r.id)) { inn.add(r.id); out.push({ id: r.id, nombre: r.nombre, via }); } };
        const lasts = this.calendar.filter(e => e.last);
        lasts.forEach(e => (e.results || []).slice(0, d.weekTop * u).forEach((r, i) => this._samePair(e, r.id) && add(r, `${i >= u ? `${Math.floor(i / u) + 1}º` : 'Ganador'} · Semana ${e.fncsWeek}`)));
        const left = lasts.filter(e => e.status !== 'COMPLETED').length;
        if (live || !left) for (const p of this.fncsTable()) {
            if (out.length >= (d.n - left * d.weekTop) * u || !p.total) break;
            add(p, 'Tabla acumulada');
        }
        return out;
    }

    // Todos los que tienen plaza en la Gran Final hasta ahora: [{ id, nombre, via }]
    grandsQualified() {
        const out = this.directQualified(), inn = new Set(out.map(x => x.id));
        const u = this.fncsUnit;
        this.calendar.filter(e => e.gf && e.results).forEach(e => e.results.slice(e.gf[0] * u, e.gf[1] * u).forEach(r => {
            if (!inn.has(r.id)) { inn.add(r.id); out.push({ id: r.id, nombre: r.nombre, via: e.name.replace('FNCS Dúos ', '').replace('FNCS ', '') }); }
        }));
        return out;
    }

    // --- Corte (clasificación) de un evento ---
    // { top, label } y, si hay más de un destino, el segundo tramo (ascend2) y quién baja o queda fuera (descend).
    getEventCutoffInfo(event) {
        const to = (event.to || []).filter(t => t.n > 0);
        if (!to.length || TOURNAMENT_PRESETS[event.presetId]?.winners) return { top: 0, label: '' };
        const semi = event.fncsPhase === 'SEMI', up = to.filter(t => !t.down), down = to.find(t => t.down), mark = (s, n) => semi ? `${s} ${n}` : n;
        const info = { top: up[0].n, label: mark('↑', up[0].name) };
        if (up[1]) { info.ascend2Top = up[0].n + up[1].n; info.ascend2Label = mark('↑', up[1].name); }
        if (semi) {
            info.descendFrom = up.reduce((s, t) => s + t.n, 0) + 1;
            info.descendLabel = down ? `↓ ${down.name}` : 'Eliminados';
        }
        return info;
    }

    // --- Start full event (launches game-ui) ---

    startEvent() {
        const event = this.currentEvent;
        if (!event) return null;

        this.state = 'EVENT_RUNNING';
        this.postSpotMap(event); // foto de los spots justo antes de empezar
        const setup = this._eventSetup(event);
        if (!setup) return null;

        const menuUI = document.getElementById('menu-ui');
        const careerUI = document.getElementById('career-ui');
        if (menuUI) menuUI.style.display = 'none';
        if (careerUI) careerUI.style.display = 'none';
        if (typeof window.launchTournament === 'function') window.launchTournament(setup.playerDataList, setup.launchConfig);

        return event;
    }

    // Jugadores y configuración del torneo de un evento (para main.js createTournamentSim): los mismos en
    // directo y en la simulación rápida. fast: el jugador del usuario lo lleva la IA (cae en su spot)
    _eventSetup(event, fast = false) {
        const participants = this.getEventParticipants(event);
        const config = this.eventConfig(event);
        if (!config) return null;

        const playerDataList = participants.map(p => ({
            id: p.id,
            nombre: p.nombre,
            microGame: p.microGame,
            macroGame: p.macroGame,
            gameSens: p.gameSens,
            stats: p.stats ? { ...p.stats } : null,
            // En directo, el usuario (id HUMAN_ID → Simulation lo trata como humano) cae según su
            // preferencia del modo Jugar: null = salta a mano; si no, cae solo en ese spot.
            spot: p.isHuman ? (resolveHumanSpot(p.spot) || (fast ? p.spot : null)) : (config.isDuos ? (p.duoSpot || p.spot) : p.spot),
            spotStars: { ...(p.prestige || {}) } // memoria de cada spot (preparación en partida)
        }));


        const launchConfig = { ...config };
        if (config.fixedTime) {
            launchConfig.maxTime = config.maxTime; // (Sprint y Reverse Cup: su tiempo es parte del formato)
        } else if (playerDataList.length <= config.playersPerMatch || config.elimination || config.winners) {
            launchConfig.maxTime = 0; // (Elimination y Winners: sin límite de tiempo)
        } else {
            launchConfig.maxTime = (config.maxTime || 0) + CAREER_MULTI_LOBBY_EXTRA_MIN;
        }
        const cutoffInfo = this.getEventCutoffInfo(event);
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
            const pairs = this._duoPairsFor(event).filter(([a, b]) => inEvent.has(a) && inEvent.has(b));
            const second = this._duoSeconds(event, pairs);
            launchConfig.duoPairs = pairs
                .map(([a, b]) => {
                    const pa = this.players.find(p => p.id === a), pb = this.players.find(p => p.id === b);
                    // chem (0-6): química del dúo, para que la IA se entienda mejor en partida
                    return { player1Id: a, player2Id: b, spot: pa?.duoSpot || pa?.spot, spot2: second[`${a}-${b}`] || null, lead: pa?.duoLead ?? pb?.duoLead ?? null, chem: pa && pb ? Math.round(chemistryOf(this, pa, pb) * 10) / 10 : 0 };
                });
        }
        return { playerDataList, launchConfig };
    }

    // --- Fast simulation ---

    // El mismo torneo que en directo (mismo motor, mismos jugadores y reglas) a cámara rápida: ver
    // fast/FastTournament.js. El jugador del usuario lo lleva la IA.
    async fastSimulateEvent(event) {
        if (!event || this.state === 'FAST_SIM') return;
        const config = this.eventConfig(event);
        if (!config) return;
        this.state = 'FAST_SIM';
        this._currentEventId = event.id;
        this._notify();
        this.postSpotMap(event);
        const { playerDataList, launchConfig } = this._eventSetup(event, true);
        const cutoffInfo = this.getEventCutoffInfo(event);
        const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
        const standings = (sim) => sim.isDuos
            ? [...sim.teams].sort(duoTeamCompare).map(t => ({ nombre: `${t.player1.nombre} / ${t.player2.nombre}`, points: t.totalPoints || 0, kills: t.totalKills || 0 }))
            : [...sim.allPlayers].sort(window.comparePlayersByRank);
        // Cuánto lleva: partidas jugadas, eliminados o tiempo de torneo, según lo que lo acaba
        const progress = (sim) => {
            if (sim.elimination) return sim.finishedPlayers.length / sim.allPlayers.length;
            if (sim.winners) return sim.winners.done.length / sim.winners.seats;
            if (sim.maxTime > 0) return sim.elapsedMs() / (sim.maxTime + 4 * 60000);
            const list = sim.isDuos ? sim.teams : sim.allPlayers, from = Math.min(...list.map(p => p.prevDay?.gamesPlayed || 0));
            const playing = sim._playing[0] ? Math.min(1, (sim.vt - sim._playing[0]._from) / (6 * 60000)) : 0;
            return (sim._created - (sim._playing.length ? 1 : 0) + playing) / Math.max(1, sim.maxGames - from);
        };

        _showFastSimOverlayLive(event.name);
        try {
            const { FastSimulation } = await import('./fast/FastTournament.js');
            const sim = window.createTournamentSim(playerDataList.map(d => new Player(d)), launchConfig, FastSimulation);
            sim.reload = !!launchConfig.reload;
            sim.cutoffTop = launchConfig.cutoff?.enabled ? launchConfig.cutoff.top : 0;
            sim.cuts = launchConfig.cutoff || null;   // (los demás tramos: ai/Situation.js)
            await sim.run(launchConfig.maxTime, (s) => {
                const active = s.activeMatches.filter(m => m.phaseIndex !== -1).length;
                _updateFastSimOverlayLive(clock(s.elapsedMs()), active, s.queue.length, s._created, standings(s), Math.min(99, Math.round(progress(s) * 100)), false, cutoffInfo);
            });
            this._closeEvent(sim, event);
            _updateFastSimOverlayLive('', 0, 0, sim._created, standings(sim), 100, true, cutoffInfo);
            _showFastSimCloseButton(() => {
                _hideFastSimOverlay();
                renderCareerUI(this);
            });
        } catch (err) {
            // Sin hilos (navegador antiguo) o con un fallo: el evento queda pendiente, como estaba
            console.error('Simulación rápida:', err);
            _hideFastSimOverlay();
            if (event.status !== 'COMPLETED') this.state = 'EVENT_PENDING';
            this._notify();
            renderCareerUI(this);
            alert('No se ha podido simular el torneo. Puedes volver a intentarlo o verlo en directo con «Jugar».');
        }
    }

    // --- Event completion (from full sim) ---

    onEventComplete(sim, event) {
        this._closeEvent(sim, event);
        setTimeout(() => {
            this.showCareerScreen();
        }, 500);
    }

    // Resultados de un torneo terminado (en directo o a cámara rápida) y qué toca después
    _closeEvent(sim, event) {
        this._applySim(sim, event);
        this._currentEventId = null;
        if (!this._checkNextTodayEvent()) {
            this.state = 'IDLE';
        }
        saveCareerCheckpoint(this); // sin esperar a que se pinte la pantalla
    }

    // Apunta en la carrera lo que ha pasado en el torneo. Devuelve los resultados
    _applySim(sim, event) {
        // Mismos criterios de desempate que la clasificación en vivo (ver main.js
        // comparePlayersByRank): puntos, victorias, media de kills, media de posición, media
        // de puntos, kills, menos partidas, menor OVR y por último aleatorio (estable).
        const comparator = typeof window.comparePlayersByRank === 'function'
            ? window.comparePlayersByRank
            : (a, b) => (b.totalPoints || 0) - (a.totalPoints || 0) || (b.totalKills || 0) - (a.totalKills || 0);
        let results;
        if (sim.isDuos && sim.teams?.length) {
            // Duos: puntúa el dúo. Los dos comparten puesto, puntos y kills del equipo.
            const teams = [...sim.teams].sort(duoTeamCompare);
            results = [];
            teams.forEach((t, i) => [t.player1, t.player2].forEach(p => {
                if (p) results.push({ id: p.id, nombre: p.nombre, rank: i + 1, points: t.totalPoints || 0, kills: t.totalKills || 0 });
            }));
        } else results = winSeatsFirst([...sim.allPlayers].sort(comparator), event.winSeats).map((p, i) => ({
            id: p.id,
            nombre: p.nombre,
            rank: i + 1,
            points: p.totalPoints || 0,
            kills: p.totalKills || 0
        }));

        event.results = results;
        event.status = 'COMPLETED';
        if (event.gfDay) this._gfClose(event, sim.allPlayers, { matchCount: sim.matchIdCounter, killLog: sim.killLog, matchParticipants: sim.matchParticipants, deathHeatmap: sim.deathHeatmap, leaderLog: sim.leaderLog, leaderSeen: sim.leaderSeen }, sim.isDuos ? sim.teams : null);

        // Cambios de spot que hicieron los jugadores durante el torneo (solo valieron para ese torneo),
        // y cómo les fue en cada spot probado: la carrera lo recuerda
        rememberTournamentMoves(this, sim);
        if (sim.spotMoveLog && sim.spotMoveLog.length) {
            this.addBulletin({ type: 'spotMoves', kind: 'torneo', eventName: event.name, moves: sim.spotMoveLog.map(m => ({ ...m })) });
        }

        this.applyEventResults(event, results);
        return results;
    }

    // --- Season end ---

    // circuit: el de la temporada que empieza (sin él, uno al azar)
    endSeason(circuit = null) {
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
        this.seasonStart = mondayFrom(addDays(this.seasonEnd, 1));   // el lunes siguiente al último torneo
        this.currentDate = { ...this.seasonStart };
        this.currentDay = 1;
        this.players.forEach(p => {
            // Solo se resetean las stats "de temporada". El PR (con su decaimiento) y las
            // stats "de por vida" viven en eventResults/lifetime* y NUNCA se vacían, así se
            // conservan íntegras al pasar de temporada.
            p.eventsPlayed = 0;
            p.totalCareerKills = 0;
            p.totalCareerPoints = 0;
        });
        this.eventHistory = [];
        this._newSeason(circuit);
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
            lobbySize: this.lobbySize,
            lobbyDuos: this.lobbyDuos,
            mode: this.mode,
            circuit: this.circuit,
            seasonStart: this.seasonStart
        };
    }

    static deserialize(data) {
        const c = new Career([]);
        if (data.careerId) c.careerId = data.careerId; // los guardados antiguos se quedan con uno nuevo
        c.duo = data.duo || null; // dúos y química (duos.js)
        c.absoluteSeason = data.absoluteSeason;
        c.circuit = data.circuit || null;      // (null: temporada de antes del circuito)
        // Antes cada temporada eran tres meses desde el día 1
        const oldStart = { year: 2026 + Math.floor((data.absoluteSeason - 1) / 4), month: ((data.absoluteSeason - 1) % 4) * 3 + 1, day: 1 };
        c.seasonStart = data.seasonStart || oldStart;
        c.currentDate = data.currentDate || { ...c.seasonStart };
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
        c.lobbySize = data.lobbySize || 16;
        c.lobbyDuos = data.lobbyDuos || DEFAULT_DUO_LOBBY;
        c.mode = data.mode === 'RELOAD' ? 'RELOAD' : 'NORMAL';
        migrateGrandFinals(c);
        sortEvents(c.calendar);
        if (!c.circuit) convertOldSeason(c);
        // La PR Cup era el miércoles antes de la DreamHack: si no se ha jugado, pasa al martes de después
        const pr = c.calendar.find(e => e.rk === 'PR' && e.status !== 'COMPLETED'), dh = pr && c.calendar.find(e => e.rk === 'DH.F');
        const time = (d) => new Date(d.year, d.month - 1, d.day).getTime();
        if (dh && time(pr.date) < time(dh.date)) {
            pr.date = addDays(dh.date, 2);
            sortEvents(c.calendar);
        }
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
        lobbySize: data.lobbySize || 16,
        lobbyDuos: data.lobbyDuos || DEFAULT_DUO_LOBBY,
        mode: data.mode || 'NORMAL',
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

// Rondas con plazas por victoria (winSeats): los que han ganado alguna partida van delante (hasta winSeats,
// por su orden en la clasificación); el resto sigue por puntos. Si hay menos ganadores, las plazas van por puntos.
function winSeatsFirst(sorted, winSeats) {
    if (!winSeats) return sorted;
    const winners = sorted.filter(p => (p.totalWins || 0) > 0).slice(0, winSeats), set = new Set(winners);
    return [...winners, ...sorted.filter(p => !set.has(p))];
}

// Clasificación de los dúos: puntos, kills y victorias del equipo
function duoTeamCompare(a, b) {
    return cupCompare(a, b) || (b.totalPoints || 0) - (a.totalPoints || 0) || (b.totalKills || 0) - (a.totalKills || 0) || (b.totalWins || 0) - (a.totalWins || 0);
}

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
            <span id="fastsim-timer">Preparando el mapa…</span>
            <span id="fastsim-matches"></span>
            <span id="fastsim-queue"></span>
        </div>
        <div class="career-fastsim-leaderboard scroll-area" id="fastsim-leaderboard"></div>
    </div>
    `;
    overlay.style.display = 'flex';
}

// clock: hora del torneo (texto)
function _updateFastSimOverlayLive(clock, activeCount, queueCount, matchesCreated, standings, pct, isFinal, cutoffInfo) {
    const cutoffTop = cutoffInfo?.top || 0;
    const cutoffLabel = cutoffInfo?.label || '';
    const bar = document.getElementById('fastsim-bar');
    const timer = document.getElementById('fastsim-timer');
    const matches = document.getElementById('fastsim-matches');
    const queueEl = document.getElementById('fastsim-queue');
    const lb = document.getElementById('fastsim-leaderboard');
    if (!bar) return;

    bar.style.width = pct + '%';

    if (timer) timer.textContent = isFinal ? 'Completado' : `⏱ ${clock}`;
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
                <span class="fastsim-lb-name">${flagged(p.nombre)}</span>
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

// --- CAREER UI ---

function youLineHtml(career, human, rank) {
    return `<i class="fas fa-gamepad"></i> ${escapeHtmlCareer(human.nombre)} · OVR ${getOvr(human)} · #${rank} PR (${human.prPoints}) · <i class="fas fa-map-pin"></i> ${escapeHtmlCareer(spotLabel(human.spot))}${_youDuoHtml(career, human)}`;
}

// Partidas de un torneo (config de getPresetConfig)
function _gamesText(cfg) {
    if (!cfg) return '';
    return cfg.elimination || cfg.winners ? 'sin límite de partidas' : `${cfg.maxGames} partida${cfg.maxGames === 1 ? '' : 's'}${cfg.fixedTime ? ` en ${cfg.maxTime} min` : ''}`;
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

    const nextCfg = nextUpcoming ? career.eventConfig(nextUpcoming) : null;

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
                <div class="career-event-card-big" style="background-image: linear-gradient(to right, rgba(15,23,42,0.9) 0%, rgba(15,23,42,0.6) 50%, rgba(15,23,42,0) 100%), url('${tournamentBg(nextUpcoming.presetId)}'); background-size: cover; background-position: ${tournamentBgPos(nextUpcoming.presetId)}; border: 1px solid rgba(255,255,255,0.1);">
                    <div class="career-event-main-info">
                        <div class="career-event-label">PROXIMO EVENTO</div>
                        <div class="career-event-name-big">${nextUpcoming.name}</div>
                        <div class="career-event-desc-big">${cardText(nextUpcoming.presetId)}<p><i class="fas fa-arrow-right-to-bracket"></i> ${passText(career, nextUpcoming)}</p></div>
                        <div class="career-event-meta"><div class="career-event-day-big">${dateToLongString(nextUpcoming.date)}</div>
                        <div class="career-event-stats">
                            <span>${nextCfg?.playersPerMatch || 16} jug/lobby</span>
                            <span>${_gamesText(nextCfg)}</span>
                        </div>
                        ${nextUpcoming.from || nextUpcoming.gfDay || nextUpcoming.who && !nextUpcoming.who.all ? '<div class="career-event-qualify"><i class="fas fa-lock"></i> Solo clasificados</div>' : '<div class="career-event-qualify career-event-open"><i class="fas fa-lock-open"></i> Abierto</div>'}
                        ${human ? (humanInNext
                            ? '<div class="career-you-chip career-you-in"><i class="fas fa-gamepad"></i> Participas</div>'
                            : `<div class="career-you-chip career-you-out"><i class="fas fa-ban"></i> ${nextUpcoming.from || nextUpcoming.fncsPhase || nextUpcoming.who?.prTop ? 'No te has clasificado' : 'No participas'}</div>`) : ''}</div>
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
                <button class="career-bulletin-chip" data-filter="circuit">Circuito</button>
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
                <div class="career-spotmap-legend"><span><i style="background:rgba(255,255,255,0.4)"></i> Libre</span><span><i style="background:rgba(250,204,21,0.8)"></i> Ocupado</span><span><i style="background:rgba(239,68,68,0.8)"></i> Compartido</span></div>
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
                <button class="career-format-tab active" data-tab="cashcup"><i class="fas fa-coins"></i> Copas</button>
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
            career.startNextSeason();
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
    if (e.type === 'circuit') return `Circuito de la temporada ${e.season}`;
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
        if (e.type === 'circuit') return `<div class="career-bulletin-item">
                <div class="career-bulletin-icon" style="color:#fbbf24;"><i class="fas fa-trophy"></i></div>
                <div class="career-bulletin-main">
                    <div class="career-bulletin-title">${_bulletinHeadline(e)}</div>
                    <div class="career-bulletin-sub">${when}</div>
                    ${circuitHtml(e.circuit, e.lobby)}
                </div>
            </div>`;
        if (e.type === 'spotMap') {
            const n = (e.participants || []).length;
            const units = _spotMapEntries(e.participants || [], e.duoTeams);
            const duos = units.filter(u => u.ids.length === 2).length;
            const counts = {};
            units.forEach(u => { for (const s of [u.spot, u.spot2]) if (s) counts[s] = (counts[s] || 0) + 1; });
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


function _openSpotMapModal(career, entry) {
    const modal = document.getElementById('career-spotmap-modal');
    const canvas = document.getElementById('career-spotmap-canvas');
    if (!modal || !canvas) return;
    document.getElementById('career-spotmap-title').innerHTML = `<i class="fas fa-map"></i> Mapa de spots · ${escapeHtmlCareer(entry.eventName || '')}`;
    modal.classList.add('active');
    const units = _spotMapEntries(entry.participants || [], entry.duoTeams).sort((a, b) => b.ovr - a.ovr)
        .map(x => ({ label: x.nombre, spot: x.spot, spot2: x.spot2, me: x.ids.includes(career.human?.id) }));
    mapReady.then(() => requestAnimationFrame(() => drawSpotMap(canvas, units)));
}

// Lo que se pinta en el mapa de spots: un jugador, o un dúo entero ("A x B", con el spot de dúo)
function _spotMapEntries(participants, duoTeams) {
    const byId = new Map(participants.map(([id, nombre, ovr, spot, spot2]) => [id, { id, nombre, ovr, spot, spot2 }]));
    const out = [], used = new Set();
    for (const [a, b] of duoTeams || []) {
        const pa = byId.get(a), pb = byId.get(b);
        if (!pa || !pb || used.has(a) || used.has(b)) continue;
        used.add(a); used.add(b);
        out.push({ ids: [a, b], nombre: `${pa.nombre} x ${pb.nombre}`, ovr: (pa.ovr + pb.ovr) / 2, spot: pa.spot || pb.spot, spot2: pa.spot2 || null });
    }
    for (const p of byId.values()) if (!used.has(p.id)) out.push({ ids: [p.id], nombre: p.nombre, ovr: p.ovr, spot: p.spot });
    return out;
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
    const fmt = info.cfg ? `${info.cfg.playersPerMatch} jug./partida · ${_gamesText(info.cfg)} · PR ×${mult}${ev.gfDay === 1 ? ' (al acabar el Día 2)' : ''}` : '';
    let who = '';
    if (info.participants === null) who = '<div class="cal-side-line cal-side-muted">Participantes por determinar (depende de rondas anteriores)</div>';
    else who = `<div class="cal-side-line">${info.participants} participantes${isDuosEvent(ev) ? ` (${Math.floor(info.participants / 2)} dúos)` : ''}${human ? (info.humanIn ? ' · <b class="cal-side-you">Participas</b>' : ' · No participas') : ''}</div>`;
    const src = ev.gfDay === 2 ? '<div class="cal-side-line cal-side-muted">Siguen los mismos jugadores, con los puntos del Día 1</div>' : info.src.map(f => `<div class="cal-side-line cal-side-muted">${f.step > 1 ? `Uno de cada ${f.step} entre el ${f.a + 1}º y el ${f.b}º` : `${f.a + 1}º-${f.b}º`} de ${escapeHtmlCareer(f.name)}</div>`).join('');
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
    const { seasonStart, seasonEnd } = career;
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

    const lb = career.prLeaderboard, moves = career.prMoves;
    const moveTag = (id) => {
        const n = moves.get(id) || 0;
        if (!n) return '';
        const txt = `${n > 0 ? 'Ha subido' : 'Ha bajado'} ${Math.abs(n)} puesto${Math.abs(n) === 1 ? '' : 's'} con el último torneo`;
        return `<span class="pr-move ${n > 0 ? 'up' : 'down'}" title="${txt}" aria-label="${txt}">${Math.abs(n)} <i class="fas fa-arrow-${n > 0 ? 'up' : 'down'}"></i></span>`;
    };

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
                    <th style="width: 52px;"></th>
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
                            <td class="pr-move-cell">${['pr', 'name'].includes(sortKey) ? moveTag(p.id) : ''}</td>
                            <td style="font-weight: 800; color: ${i < 3 ? '#fbbf24' : 'var(--text-secondary)'};">${i + 1}</td>
                            <td style="font-weight: 700;">${flagged(p.nombre)}${p.isHuman ? ' <span class="career-you-tag">TÚ</span>' : ''}</td>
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
        if (currentFilter === 'cashcup') filtered = filtered.filter(r => !/FNCS|DreamHack/.test(r.eventName));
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
                    if (!mate) html = `<div class="player-detail-spot-moves"><i class="fas fa-user-group"></i> Duos: sin pareja</div>`;
                    else {
                        const ch = Math.round(chemistryOf(career, player, mate));
                        html = `<div class="player-detail-spot-moves" title="Química: crece con cada torneo juntos y se olvida al separarse"><i class="fas fa-user-group"></i> Dúo con <b>${escapeHtmlCareer(mate.nombre)}</b> · química ${'★'.repeat(ch)}${'☆'.repeat(Math.max(0, CHEM_MAX - ch))} · ${t.events} torneo${t.events === 1 ? '' : 's'} juntos${t.established ? ' (dúo del roster)' : t.events <= 2 ? ' (a prueba)' : ''}</div>`;
                    }
                    html += `<div class="player-detail-spot-moves"><i class="fas fa-map-location-dot"></i> Spot de dúo: <b>${escapeHtmlCareer(spotsText(player.duoSpot, player.duoSpot2) || 'el mismo que en solos')}</b>${canEditSpot ? ' <button class="career-bulletin-btn" data-duospots>Marcar en el mapa</button>' : ''}</div>`;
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
        if (e.target.closest('[data-duospots]')) { _pickDuoSpots(career, player); return; }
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
                    <button class="player-filter-btn${currentFilter === 'cashcup' ? ' active' : ''}" data-filter="cashcup">Copas</button>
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

    const formats = formatTabs(career);

    const showTab = (tabKey) => {
        body.innerHTML = formats[tabKey];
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
        rows = resultRows(event, event.days[view === 'd1' ? 0 : 1].map(d => ({ id: d[0], rank: d[1], nombre: nameOf.get(d[0]) || '', points: d[2], kills: d[3] })));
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
                    <td style="padding: 0.5rem; font-weight: 700;">${flagged(r.nombre)}</td>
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

    const short = (n) => n.replace('FNCS ', '');
    const cutRow = (text, cols, color = '') => `<tr class="fncs-row"><td colspan="${cols}" style="padding:0.2rem 0;"><div class="fastsim-lb-cutoff"><span${color ? ` style="color:${color};"` : ''}>${escapeHtmlCareer(text)}</span></div></td></tr>`;

    // --- TABLA ACUMULATIVA ---
    function renderCumulativeTab() {
        const weeks = career.qualifierWeeks, table = career.fncsTable(), cols = 4 + weeks.length * 2;
        const direct = career.directQualified(true), dIds = new Set(direct.map(x => x.id)), byId = new Map(table.map(p => [p.id, p]));
        const sorted = [...direct.map(x => byId.get(x.id)), ...table.filter(p => !dIds.has(p.id) && p.total > 0)].filter(Boolean);
        // A qué ronda de semifinales va cada puesto de la tabla (los Heats se reparten los puestos)
        const ranges = career.calendar.filter(e => e.who?.table).map(e => ({ name: short(e.name), ...e.who, a: e.who.table[0], b: e.who.table[1] }));
        const dest = (pos) => ranges.find(r => pos >= r.a && pos <= r.b && (pos - r.a) % (r.step || 1) === (r.offset || 0))?.name || '';
        const cuts = new Map(ranges.map(r => [r.b, r.step > 1 ? 'Heats' : r.name]));

        const rows = sorted.map((p, i) => {
            const isDirect = i < direct.length, pos = i - direct.length + 1, d = isDirect ? '' : dest(pos);
            const tag = isDirect ? direct[i].via : d;
            return `<tr class="hover-row fncs-row" data-nombre="${escapeHtmlCareer(p.nombre.toLowerCase())}">
                <td style="font-weight:900; ${isDirect ? 'color:#fbbf24; font-size:0.7rem;' : d ? 'color:#10b981;' : 'color:var(--text-secondary);'}">${isDirect ? 'Grands' : pos}</td>
                <td style="font-weight:700;">${escapeHtmlCareer(p.nombre)}${tag ? ` <small style="color:var(--text-secondary); font-weight:500;">${escapeHtmlCareer(tag)}</small>` : ''}</td>
                <td style="text-align:right; font-weight:800; color:var(--accent-color);">${p.total}</td>
                <td style="text-align:right; color:var(--text-secondary);">${p.avg.toFixed(1)}</td>
                ${weeks.map((_, w) => `<td style="text-align:right; color:var(--text-secondary);">${p.best[w] ? `${p.best[w].rank} <span style="font-size:0.65rem;opacity:0.6;">(${p.best[w].round})</span>` : '-'}</td>
                <td style="text-align:right; color:#a78bfa; font-weight:700;">${p.weeks[w]}</td>`).join('')}
            </tr>${isDirect ? (pos === 0 ? cutRow(`Grand Finals (${direct.length})`, cols) : '') : cuts.has(pos) ? cutRow(cuts.get(pos), cols) : ''}`;
        }).join('');

        body.innerHTML = `
            <input type="text" class="fncs-search" id="fncs-cum-search" placeholder="Buscar jugador...">
            <table class="pr-modal-table">
                <thead><tr><th style="width:50px;">#</th><th style="text-align:left;">Jugador</th><th style="text-align:right;">Puntos</th><th style="text-align:right;">Top Medio</th>
                    ${weeks.map((_, w) => `<th style="text-align:right;">S${w + 1}</th><th style="text-align:right;">PTS S${w + 1}</th>`).join('')}</tr></thead>
                <tbody>${rows || `<tr><td colspan="${cols}" style="text-align:center; color:var(--text-secondary); padding:2rem;">Aún no se ha jugado ningún clasificatorio</td></tr>`}</tbody>
            </table>`;
        document.getElementById('fncs-cum-search')?.addEventListener('input', (e) => {
            const q = e.target.value.toLowerCase();
            body.querySelectorAll('.fncs-row').forEach(row => { row.style.display = !q || (row.dataset.nombre || '').includes(q) ? '' : 'none'; });
        });
    }

    // --- CLASIFICADOS A GRANDS: una casilla por plaza ---
    function renderQualifiedTab() {
        const COLORS = { directa: '#8b5cf6', SEMI: '#10b981', LCQ: '#f43f5e' };
        const direct = career.directQualified(true), n = career.grandFinal?.direct?.n || 0;
        const slots = Array.from({ length: n }, (_, i) => ({ src: 'Directa', color: COLORS.directa, label: direct[i]?.via || 'Semanas y tabla', nombre: direct[i]?.nombre }));
        career.calendar.filter(e => e.gf).forEach(e => {
            for (let i = e.gf[0]; i < e.gf[1]; i++) slots.push({ src: short(e.name), color: COLORS[e.fncsPhase] || COLORS.directa, label: `#${i + 1}`, nombre: e.results?.[i]?.nombre });
        });
        body.innerHTML = `<div class="grands-slots">${slots.map(s => `
            <div class="grands-slot${s.nombre ? ' grands-slot-filled' : ''}" style="border-color:${s.nombre ? s.color : 'rgba(255,255,255,0.08)'};">
                <div class="grands-slot-source" style="color:${s.color};">${escapeHtmlCareer(s.src)}</div>
                <div class="grands-slot-name">${escapeHtmlCareer(s.nombre || '')}</div>
                <div class="grands-slot-label">${escapeHtmlCareer(s.label)}</div>
            </div>`).join('')}</div>`;
    }

    // --- SEMIFINALES (y LCQ) ---
    function renderSemisTab() {
        const evs = career.calendar.filter(e => e.fncsPhase === 'SEMI' || e.fncsPhase === 'LCQ');
        const days = [...new Set(evs.map(e => dateToString(e.date)))];
        body.innerHTML = days.map(d => `<div style="font-weight:800; font-size:0.9rem; color:var(--accent-color); margin:0.8rem 0 0.5rem;"><i class="fas fa-calendar-day"></i> ${d}</div>
            <div class="semis-grid">${evs.filter(e => dateToString(e.date) === d).map(renderRound).join('')}</div>`).join('');
    }

    function renderRound(e) {
        // dorado = Gran Final, verde = sigue o sube, ámbar = baja
        let at = 0;
        const lines = (e.to || []).filter(t => t.n).map(t => {
            const from = at + 1;
            at += t.n;
            return { pos: at, text: `${t.down ? '↓' : '↑'} ${from === at ? `${at}º` : `${from}º-${at}º`} a ${short(t.name)}`, color: t.name === 'Grand Finals' ? '#fbbf24' : t.down ? '#f59e0b' : '#10b981' };
        });
        const res = e.status === 'COMPLETED' ? e.results || [] : [];
        const rows = res.length ? res.map(r => `<tr>
                <td style="font-weight:800; color:${r.rank <= 3 ? '#fbbf24' : 'var(--text-secondary)'};">${r.rank}</td><td style="font-weight:600;">${escapeHtmlCareer(r.nombre)}</td>
                <td style="text-align:right; color:var(--accent-color); font-weight:700;">${r.points}</td><td style="text-align:right; color:var(--text-secondary);">${r.kills}</td></tr>${lines.filter(l => l.pos === r.rank).map(l => cutRow(l.text, 4, l.color)).join('')}`).join('')
            : lines.map(l => cutRow(l.text, 4, l.color)).join('');
        return `<div class="semi-bracket-card">
            <div class="semi-bracket-title">${escapeHtmlCareer(short(e.name))}${res.length ? ' <span style="color:#10b981;font-size:0.7rem;">✓</span>' : ''}</div>
            <table class="pr-modal-table semi-table"><thead><tr><th>#</th><th>Jugador</th><th style="text-align:right;">Pts</th><th style="text-align:right;">Kills</th></tr></thead><tbody>${rows}</tbody></table>
        </div>`;
    }

    const TABS = { cumulative: renderCumulativeTab, qualified: renderQualifiedTab, semis: renderSemisTab };
    const showTab = (tab) => {
        modal.querySelectorAll('[data-fncs-tab]').forEach(t => t.classList.toggle('active', t.dataset.fncsTab === tab));
        TABS[tab]();
    };
    modal.querySelectorAll('[data-fncs-tab]').forEach(t => { t.onclick = () => showTab(t.dataset.fncsTab); });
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

// Spots de dúo marcados en el mapa: son del dúo entero, y el que los marca cae en el principal
async function _pickDuoSpots(career, player) {
    const ev = [career.todayEvent, career.nextEvent].find(e => e && isDuosEvent(e) && e.from), t = teamOf(career, player.id);
    let units = [];
    if (ev) {   // la final que viene: se ve dónde caen los demás
        const map = (career.bulletin || []).find(e => e.type === 'spotMap' && e.eventId === ev.id);
        const byId = new Map(career.players.map(p => [p.id, p])), shown = new Map((map?.participants || []).map(x => [x[0], x[4]]));
        units = career._duoPairsFor(ev).filter(p => !p.includes(player.id))
            .map(([a, b]) => ({ label: `${byId.get(a)?.nombre} x ${byId.get(b)?.nombre}`, spot: byId.get(a)?.duoSpot || byId.get(a)?.spot, spot2: shown.get(a) }));
    }
    const mate = t && career.players.find(p => p.id === (t.a === player.id ? t.b : t.a));
    const pick = await pickSpots({
        title: `Spots de ${player.nombre}${mate ? ' x ' + mate.nombre : ' (dúo)'}`, spot: player.duoSpot || player.spot, spot2: player.duoSpot2, units,
        note: 'El segundo solo cuenta en lobbies cerrados (finales).',
    });
    if (!pick) return;
    window.__careerSetDuoSpots(player.id, pick);
    window.__netDuoPicked?.(pick);
    if (document.getElementById('career-player-modal')?.classList.contains('active')) _openPlayerDetailModal(career, player.id);
}
window.__careerSetDuoSpots = function (id, raw) {
    const c = activeCareer, p = c?.players.find(x => x.id === id), pick = cleanPick(raw);
    if (!p || !pick) return;
    const t = teamOf(c, id), mate = t && c.players.find(x => x.id === (t.a === id ? t.b : t.a));
    const from = spotsText(p.duoSpot || p.spot, p.duoSpot2) || '🪂 A mano', to = spotsText(pick.spot, pick.spot2), both = [p, mate].filter(Boolean);
    both.forEach(x => { x.duoSpot = pick.spot; x.duoSpot2 = pick.spot2; x.duoLead = id; delete x.duoPicked; });
    p.duoPicked = true;
    // (si el mapa del próximo torneo ya está en el tablón, se vuelve a hacer)
    for (const e of c.calendar) if (e.status !== 'COMPLETED' && isDuosEvent(e) && c.bulletin.some(x => x.type === 'spotMap' && x.eventId === e.id)) c.postSpotMap(e);
    if (from !== to) c.addBulletin({ type: 'spotMoves', kind: mate ? 'duos' : 'manual', moves: both.map(x => ({ id: x.id, nombre: x.nombre, from, to })) });
    saveCareerCheckpoint(c);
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
    FIRST_SEASON,
    Career, startNewCareer, getActiveCareer, setActiveCareer, renderCareerUI,
    hasSavedCareer, getSavedCareerInfo, continueSavedCareer, clearSavedCareer,
    exportCareerToFile, parseCareerFile, importCareerData, describeCareerData,
    saveCareerCheckpoint   // (Carrera online: play/net/tourney.js)
};
