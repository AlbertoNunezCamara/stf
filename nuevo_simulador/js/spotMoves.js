// Cambios de spot de los jugadores (bots), en dos escalas:
//
//  1) DURANTE UN TORNEO (maybeMoveSpotAfterMatch, llamado desde Simulation.returnToQueue):
//     tras cada partida un jugador puede (a) huir de un spot donde le va mal y le disputan,
//     (b) probar un spot claramente mejor que se ha quedado libre, o (c) volver a su spot de
//     siempre si ya está menos disputado. Solo dura ese torneo: al terminar vuelven al de la carrera,
//     pero la carrera RECUERDA cómo les fue en cada spot probado (rememberTournamentMoves).
//
//  2) DURANTE LA CARRERA (dailySpotMoves, cada día): cualquier día un jugador puede revisar su
//     spot. Con el evento cerca revisan más (los participantes de un evento cerrado ya se conocen).
//
// Cómo puntúa un jugador cada spot (menor = mejor):
//     presión × miedo  +  aglomeración  −  valor  +  estilo  −  experiencia  −  prestigio (solo el actual)
//  · Presión: cada rival pesa por su nivel y por la probabilidad de coincidir con él en un lobby (en un
//    evento cerrado/final ambos clasificados = 1; en opens es baja). Un rival con prestigio en su spot
//    pesa más (el dueño del spot), y un rival que ya le quitó el spot a un top pesa mucho más (rivalidad).
//  · Miedo: agresividad + nivel. Los pacíficos de nivel bajo evitan los spots duros; los muy agresivos
//    los buscan aunque tengan poco nivel.
//  · Valor: loot (cofres) y centralidad. Estilo: los agresivos ganan puntos en spots de mucho valor/tráfico.
//  · Experiencia: datos reales de la carrera (cómo rindió ahí el jugador y todos los jugadores, y cómo
//    le fue al probarlo en un torneo) frente a lo esperable por su nivel.
//  · Prestigio: los eventos jugados en un spot (y más si salen bien) lo "consagran"; sueltan el spot a
//    regañadientes y los demás dudan en disputárselo si el dueño es de su nivel o mejor.
// La distancia al spot actual no cuenta (se lanzan desde el bus). El humano nunca se mueve solo.
//
// Estrellas de un spot (0-6, p.prestige en la Carrera; p.spotStars en un torneo): cuánto se lo sabe de
// memoria. Suben con cada evento jugado ahí (y un poco con cada partida que lo prueba en un torneo) y,
// en los spots que ya no son el suyo, bajan una por semana hasta olvidarlo. En partida se traducen en
// su preparación efectiva en ese spot (spotFamiliarity → MatchPlayer): sin estrellas no sabe dónde están
// los cofres ni la ruta de loot, y lotea y pica peor. Un spot nuevo a mitad de torneo no se lo sabe.
// También pesan al elegir spot: cambiarse a uno que no conoces sale caro, y más a los muy preparados.
//
// Pros (OVR ≥ TOP_LEVEL) en un torneo: los cabezotas (según su carácter) no huyen de su spot aunque
// caigan pronto una y otra vez; el resto solo se va tras dos earlys seguidos.
//
// Mínimo de cofres según el OVR (MIN_CHESTS_BY_OVR): un pro no se conforma con un spot pobre. Los spots
// por debajo de su mínimo no los elige nunca, y si su spot se le queda corto (porque ha subido de nivel o
// venía así de inicio) busca otro en los días siguientes.

import { CITY_AREAS, SPOT_COORDS } from './constants_utils.js';

const HUMAN_ID = 999999; // = play/Human.js (sin importarlo, para no arrastrar el modo Jugar)

export const spotList = () => Object.keys(CITY_AREAS).filter(k => SPOT_COORDS[k]);

// Valor de un spot (0-1): loot (nº de cofres, 60%) y centralidad (40%: rotaciones más cortas).
let _quality = null;
function spotQuality() {
    if (_quality) return _quality;
    const names = spotList();
    const chests = names.map(n => CITY_AREAS[n].chests || 5);
    const maxChests = Math.max(...chests), minChests = Math.min(...chests);
    const dist = names.map(n => Math.hypot(SPOT_COORDS[n].x - 50, SPOT_COORDS[n].y - 50));
    const maxDist = Math.max(...dist);
    _quality = {};
    names.forEach((n, i) => {
        const loot = (chests[i] - minChests) / Math.max(1, maxChests - minChests);
        const central = 1 - dist[i] / maxDist;
        _quality[n] = loot * 0.6 + central * 0.4;
    });
    return _quality;
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const ovrOfPlayer = (p) => p.ovr ?? Math.round(((p.microGame || 50) + (p.macroGame || 50) + (p.gameSens || 50)) / 3);
const isHumanPlayer = (p) => p.id === HUMAN_ID || (p.id >= 999996 && p.id <= 999998) || p.isHuman;   // (999996-999998: invitados de la Carrera online)
export const aggressionOf = (p) => (p.stats && typeof p.stats.aggression === 'number') ? p.stats.aggression : 50;
const validSpot = (s) => !!(s && CITY_AREAS[s]);

// Mínimo de cofres del spot según el OVR del jugador ([OVR desde, cofres mínimos], de mayor a menor).
// Por debajo del último tramo no hay mínimo. Cofres de los spots: de 4 a 44 (la mayoría entre 8 y 16).
const MIN_CHESTS_BY_OVR = [[85, 12], [75, 10], [65, 8], [55, 6]];
const chestsOf = (s) => (CITY_AREAS[s] && CITY_AREAS[s].chests) || 5;
export function minChestsFor(p) {
    const o = ovrOfPlayer(p);
    for (const [from, chests] of MIN_CHESTS_BY_OVR) if (o >= from) return chests;
    return 0;
}
// ¿Le vale este spot por loot a este jugador?
export const spotAllowedFor = (p, s) => validSpot(s) && chestsOf(s) >= minChestsFor(p);
const andAllowed = (p, filter) => (s) => spotAllowedFor(p, s) && (!filter || filter(s));
const FORCE_REVIEW_CHANCE = 0.3; // probabilidad diaria de buscar spot si el suyo está por debajo de su mínimo

// ---- Estrellas (memoria del spot)
export const STARS_MAX = 6;
const STARS_FORGET_PER_DAY = 1 / 7;  // una estrella por semana en los spots que ya no son el suyo
const STARS_PER_TRIAL_GAME = 0.15;   // lo que aprende de un spot por cada partida de torneo en él
const STARS_TRIAL_MAX = 2;           // (probarlo en un torneo no da para sabérselo de memoria)
const KNOW_WEIGHT = 2.2;             // cuánto pesa cada estrella al elegir spot (× preparación)
export const starsIn = (p, s) => ((p && (p.spotStars || p.prestige)) || {})[s] || 0;
// Preparación efectiva en un spot (multiplica la stat): 0 estrellas → 30 %, 5 o más → 100 %
export const spotFamiliarity = (stars) => 0.3 + 0.7 * Math.min(1, Math.max(0, stars || 0) / 5);
const prepOf = (p) => ((p.stats && typeof p.stats.preparation === 'number') ? p.stats.preparation : 50) / 100;

const PRESSURE_WEIGHT = 60;  // peso de la presión en la puntuación de un spot
const QUALITY_WEIGHT = 50;   // peso del valor (loot + centralidad)
const CROWD_WEIGHT = 10;     // coste por cada rival esperado en el lobby en el mismo spot
const EDGE_WEIGHT = 45;      // peso de la experiencia (datos reales)
const PRESTIGE_STAY = 5;     // cuánto cuesta dejar un spot por cada punto de prestigio
const PRESTIGE_MAX = 6;
const TOP_LEVEL = 65;        // desde este OVR un jugador es "top" (rivalidades)
const GRUDGE_MULT = 3;       // cuánto más pesa un rival que ya le quitó el spot a un top
const GRUDGE_FORGET_DAYS = 150;
const GRUDGE_IGNORE_CHANCE = 0.15; // a veces un top se atreve a volver a disputárselo

// Miedo a los spots difíciles. Estilo: 1.35 (muy pacífico) → 0.5 (muy agresivo). Nivel: los flojos temen
// más y los buenos menos, pero los muy agresivos (>60) van perdiendo el efecto del nivel (se atreven).
function fearOf(p) {
    const aggr = aggressionOf(p) / 100;
    const style = 1.35 - aggr * 0.85;
    const levelPen = clamp((60 - ovrOfPlayer(p)) / 60, -0.4, 0.5);
    const reckless = clamp((aggr - 0.6) / 0.4, 0, 1);
    return clamp(style * (1 + levelPen * 0.5 * (1 - reckless)), 0.4, 1.9);
}

// Coeficiente de estilo sobre el valor del spot (por jugador): negativo = le atraen los spots de mucho
// valor/tráfico (agresivos); positivo = los evita (pacíficos de poco nivel)
function styleCoef(p) {
    const a = (aggressionOf(p) - 50) / 50;
    const weak = clamp((55 - ovrOfPlayer(p)) / 55, 0, 1) * clamp((60 - aggressionOf(p)) / 60, 0, 1);
    return (-a + weak) * 14;
}

// Cuánto "molesta" un rival: su nivel (un 90 pesa mucho más que un 40); base 0.15 para que
// ni los flojos se amontonen sin límite en un spot.
const rivalWeight = (o) => 0.15 + Math.pow(Math.max(5, ovrOfPlayer(o)) / 100, 2);

// Presión por spot desde el punto de vista de p. meet(o) = probabilidad de coincidir con o en un lobby;
// mult(o) = multiplicador extra del peso (prestigio del dueño, rivalidades).
//  · p[spot]: presión por el nivel de los rivales (la que se teme; la modula el miedo)
//  · c[spot]: nº esperado de rivales en tu lobby en ese spot (aglomeración: se reparte el loot)
function pressureFor(p, pool, meet, mult) {
    const pr = { p: {}, c: {} };
    for (const o of pool) {
        if (o === p || !o.spot) continue;
        const m = meet(o);
        // Un rival temible lo es respecto a mí: los más flojos que yo me asustan menos y los más fuertes, más
        // (así entre dos tops en el mismo spot se queda el mejor y se va el otro)
        const g = clamp(1 + (ovrOfPlayer(o) - ovrOfPlayer(p)) / 25, 0.25, 2);
        pr.p[o.spot] = (pr.p[o.spot] || 0) + rivalWeight(o) * g * m * (mult ? mult(o) : 1);
        // Los rivales mucho más flojos que p no le suponen aglomeración (son kills fáciles); los mejores, más
        const rel = clamp(ovrOfPlayer(o) / Math.max(10, ovrOfPlayer(p)), 0.25, 1.4);
        pr.c[o.spot] = (pr.c[o.spot] || 0) + m * rel * rel;
    }
    return pr;
}

// Experiencia real en un spot frente a lo esperable (≈ -0.6 … +0.8)
function spotEdge(p, s, meta) {
    let e = 0;
    const st = p.spotStats && p.spotStats[s];
    // Los resultados de un evento son muy ruidosos: hace falta bastante muestra para fiarse
    if (st && st.n) e += (st.n / (st.n + 8)) * (st.sum / st.n);                     // mi rendimiento ahí
    const tr = p.spotTrials && p.spotTrials[s];
    if (tr && tr.n) e += 0.8 * (tr.n / (tr.n + 1.5)) * tr.mean;                      // cómo me fue al probarlo en un torneo
    const g = meta && meta[s];
    if (g && g.n) e += 0.4 * (g.n / (g.n + 25)) * (g.sum / g.n);                     // cómo les va a todos ahí
    return clamp(e, -0.4, 0.6);
}

// Puntuación de cada spot para p (menor = mejor). meta: datos globales de la carrera (o null en torneos)
function makeScorer(p, pr, quality, meta) {
    const fear = fearOf(p), k = styleCoef(p);
    return (s) => {
        let v = (pr.p[s] || 0) * PRESSURE_WEIGHT * fear + (pr.c[s] || 0) * CROWD_WEIGHT - quality[s] * QUALITY_WEIGHT + k * quality[s]
            - spotEdge(p, s, meta) * EDGE_WEIGHT;
        if (s === p.spot && p.prestige) v -= Math.min(PRESTIGE_MAX, p.prestige[s] || 0) * PRESTIGE_STAY;
        v -= Math.min(STARS_MAX, starsIn(p, s)) * KNOW_WEIGHT * (0.5 + prepOf(p)); // se lo sabe de memoria
        return v;
    };
}

// Mejores spots alternativos (con algo de azar), de mejor a peor
function rankedAlternatives(current, score, filter) {
    return spotList()
        .filter(s => s !== current && (!filter || filter(s)))
        .map(s => ({ s, score: score(s) + Math.random() * 6 }))
        .sort((a, b) => a.score - b.score);
}
const pickAmongTop = (ranked, n = 3) => ranked.length ? ranked[Math.floor(Math.random() * Math.min(n, ranked.length))] : null;

// ---------------------------------------------------------------- 1) Durante un torneo

const FLEE_STRIKES = 1;          // "avisos" acumulados para huir de un spot donde le va mal
const FLEE_CHANCE = 0.9;         // al llegar al límite, probabilidad de irse
const OPPORTUNIST_CHANCE = 0.12; // tras cada partida, probabilidad de mirar si hay un spot claramente mejor
const OPPORTUNIST_MARGIN = 8;    // cuánto mejor tiene que ser (en puntos de puntuación)
const RETURN_CHANCE = 0.4;       // si está fuera de su spot de siempre, probabilidad de mirar si volver
const HOME_BONUS = 5;            // familiaridad: el spot de siempre se valora algo más
const PRO_FLEE_STREAK = 2;       // pros no cabezotas: earlys seguidos antes de pensar en irse

// Pros cabezotas: no sueltan su spot a mitad de torneo. Depende del jugador (fijo) y de su agresividad
// (35 % de los pacíficos, 65 % de los muy agresivos)
function stubbornPro(p) {
    const h = ((Number(p.id) || 0) * 2654435761 >>> 0) % 100;
    return h < 35 + aggressionOf(p) * 0.3;
}

// sim: Simulation · player: Player (global) que acaba de terminar una partida (matchHistory[0])
export function maybeMoveSpotAfterMatch(sim, player) {
    if (!sim || !player || sim.isDuos || isHumanPlayer(player) || !player.spot) return;
    const last = player.matchHistory && player.matchHistory[0];
    if (!last) return;
    const match = sim.activeMatches.find(m => m.id === last.matchId);
    if (!match || !match.participants) return;

    const lobbySize = match.participants.length;
    const me = match.participants.find(mp => mp.id === player.id);
    const mySpot = me ? me.spot : player.spot;
    const rivals = match.participants.filter(mp => mp.id !== player.id && mp.spot === mySpot);
    // Rival de spot que le ha sobrevivido (sigue vivo ahora que él ha caído, o ganó)
    const outlasted = rivals.filter(mp => mp.alive || match.alivePlayers?.includes(mp));
    const early = last.rank > Math.ceil(lobbySize * 0.6);   // cae en el 40% peor del lobby
    const good = last.rank <= Math.ceil(lobbySize * 0.4);
    const fear = fearOf(player);

    // Contexto del torneo: closed (un lobby: siempre los mismos rivales) u open (rivales al azar)
    const total = sim.allPlayers.length;
    const closed = total <= sim.playersPerMatch;
    const active = sim.allPlayers.filter(p => !sim.finishedPlayers.includes(p) || p === player);
    const frac = closed ? 1 : Math.min(1, sim.playersPerMatch / Math.max(1, total));
    const pressure = pressureFor(player, active, () => frac);
    const quality = spotQuality();
    const score = makeScorer(player, pressure, quality, null);

    // Pros: los cabezotas no se van (lo intentan hasta hacerse con el spot); el resto, tras dos earlys seguidos
    const isPro = ovrOfPlayer(player) >= TOP_LEVEL;
    const stubborn = isPro && stubbornPro(player);
    let wantFlee = false;
    if (isPro) {
        player._earlyStreak = early ? (player._earlyStreak || 0) + 1 : 0;
        wantFlee = !stubborn && player._earlyStreak >= PRO_FLEE_STREAK && Math.random() < FLEE_CHANCE;
        if (wantFlee) player._earlyStreak = 0;
    } else {
        // Avisos por resultados malos con un rival al que no consigue ganar el spot (los agresivos
        // se lo toman con más calma)
        player._spotStrikes = player._spotStrikes || 0;
        if (good) player._spotStrikes = 0;
        else if (early) {
            let add = outlasted.length ? 1 : 0.5;
            if (outlasted.length && Math.max(...outlasted.map(ovrOfPlayer)) >= ovrOfPlayer(player) + 8) add += 1;
            player._spotStrikes += add * fear;
        }
        wantFlee = player._spotStrikes >= FLEE_STRIKES && Math.random() < FLEE_CHANCE;
    }

    let target = null;
    if (wantFlee) {
        // (a) Huir: a un spot menos disputado (en closed, mejor uno libre)
        const here = pressure.p[player.spot] || 0;
        const ranked = rankedAlternatives(player.spot, score, andAllowed(player, s => (pressure.p[s] || 0) < here * 0.8 + 0.001));
        target = pickAmongTop(ranked)?.s || null;
        player._spotStrikes = 0;
    } else if (player._homeSpot && player.spot !== player._homeSpot && Math.random() < RETURN_CHANCE) {
        // (b) Volver a su spot de siempre si ahora está mejor que el actual
        if (spotAllowedFor(player, player._homeSpot) && score(player._homeSpot) - HOME_BONUS < score(player.spot)) target = player._homeSpot;
    } else if (!stubborn && !(isPro && early) && Math.random() < OPPORTUNIST_CHANCE) { // (un pro no se va justo tras un early: eso sería huir)
        // (c) Oportunista: hay un spot claramente mejor (p. ej. uno libre con buen loot)
        const best = pickAmongTop(rankedAlternatives(player.spot, score, andAllowed(player)), 2);
        if (best && best.score < score(player.spot) - OPPORTUNIST_MARGIN) target = best.s;
    }
    if (!target) return;

    const old = player.spot;
    if (!player._homeSpot) player._homeSpot = old;
    player.spot = target;
    if (target === player._homeSpot) player._homeSpot = null; // ya está de vuelta
    player.spotMoves = (player.spotMoves || 0) + 1;
    // Registro del torneo: la Carrera lo copia a su tablón y lo usa para recordar cómo le fue (games = partidas
    // jugadas hasta el cambio)
    (sim.spotMoveLog = sim.spotMoveLog || []).push({ id: player.id, nombre: player.nombre, from: old, to: target, games: player.matchHistory.length });
    if (typeof sim.logGlobal === 'function') {
        sim.logGlobal(`🔀 ${player.nombre} cambia de spot: ${old} → ${target}${closed && !pressure.p[target] ? ' (libre)' : ''}`);
    }
}

// Al terminar un torneo de Carrera: cómo le fue a cada jugador en cada spot que probó, frente a cómo le iba
// justo antes (en percentil de posición por partida). Queda en player.spotTrials[spot] = { n, mean }.
export function rememberTournamentMoves(career, sim) {
    const log = sim && sim.spotMoveLog;
    if (!log || !log.length) return;
    const lobby = Math.max(2, sim.playersPerMatch || 16);
    const perc = (h) => 1 - (h.rank - 1) / (lobby - 1);
    const mean = (arr) => arr.reduce((s, h) => s + perc(h), 0) / arr.length;
    const byId = {};
    log.forEach(m => (byId[m.id] = byId[m.id] || []).push(m));
    for (const [id, moves] of Object.entries(byId)) {
        const cp = career.players.find(p => String(p.id) === id);
        const sp = sim.allPlayers.find(p => String(p.id) === id);
        if (!cp || !sp || isHumanPlayer(cp)) continue;
        const chrono = [...(sp.matchHistory || [])].reverse(); // de la primera a la última partida
        moves.sort((a, b) => a.games - b.games);
        moves.forEach((m, i) => {
            const end = i + 1 < moves.length ? moves[i + 1].games : chrono.length;
            const start = m.games;
            const prevStart = i === 0 ? 0 : moves[i - 1].games;
            const after = chrono.slice(start, end), before = chrono.slice(prevStart, start);
            // Memoria: cada partida en el spot probado le enseña un poco (sin llegar a sabérselo)
            if (after.length) {
                cp.prestige = cp.prestige || {};
                const cur = cp.prestige[m.to] || 0;
                if (cur < STARS_TRIAL_MAX) cp.prestige[m.to] = Math.min(STARS_TRIAL_MAX, cur + after.length * STARS_PER_TRIAL_GAME);
            }
            if (!after.length || !before.length) return;
            const delta = mean(after) - mean(before);
            cp.spotTrials = cp.spotTrials || {};
            const t = cp.spotTrials[m.to] || { n: 0, mean: 0 };
            t.mean = (t.mean * t.n + delta) / (t.n + 1);
            t.n += 1;
            cp.spotTrials[m.to] = t;
        });
    }
}

// ---------------------------------------------------------------- 2) Durante la carrera (día a día)

const DAILY_CHANCE = 0.025;   // probabilidad base, por jugador y día, de revisar su spot
const DAILY_MARGIN = 7;       // cuánto mejor tiene que ser el spot nuevo para cambiar
const REST_DECAY = 0.9;       // el "malestar" tras un mal evento decae cada día

// career: Career · nextEvent: próximo evento programado (o null) · daysToNext: días que faltan
// Devuelve la lista de cambios [{ player, from, to }].
export function dailySpotMoves(career, nextEvent, daysToNext = 99, skip = null) {
    const players = career.players;
    const total = players.length;
    if (total < 4) return [];
    career.spotDay = (career.spotDay || 0) + 1;
    const today = career.spotDay;
    career.spotMeta = career.spotMeta || {};

    // Ranking por nivel: los mejores juegan casi todos los eventos cerrados; el resto, sobre todo opens
    const byOvr = [...players].sort((a, b) => ovrOfPlayer(b) - ovrOfPlayer(a));
    const rank = new Map(byOvr.map((p, i) => [p, i + 1]));
    const closedShare = (p) => clamp(1 - (rank.get(p) - 12) / 60, 0.05, 1);
    const openFrac = Math.min(1, 16 / total);

    // Con el evento cerca y siendo cerrado (≤32 participantes) ya se sabe quién juega
    let closedSet = null;
    if (nextEvent && daysToNext <= 10) {
        const parts = career.getEventParticipants(nextEvent);
        if (parts.length && parts.length <= 32) closedSet = new Set(parts);
    }
    const timeBoost = daysToNext <= 3 ? 3 : daysToNext <= 7 ? 2 : 1;
    const quality = spotQuality();
    const moves = [];

    for (const p of players) {
        p._restless = (p._restless || 0) * REST_DECAY;
        // Memoria: en los spots que ya no son el suyo pierde una estrella por semana hasta olvidarlos
        if (p.prestige) for (const k of Object.keys(p.prestige)) if (k !== p.spot && k !== p.duoSpot && k !== p.duoSpot2) { p.prestige[k] -= STARS_FORGET_PER_DAY; if (p.prestige[k] <= 0.01) delete p.prestige[k]; }
        if (isHumanPlayer(p) || !validSpot(p.spot) || skip?.has(p)) continue;
        let chance = DAILY_CHANCE * timeBoost * (1 + p._restless);
        if (closedSet && closedSet.has(p)) chance *= 2;
        const tooPoor = !spotAllowedFor(p, p.spot); // su spot tiene menos cofres que su mínimo
        if (tooPoor) chance = Math.max(chance, FORCE_REVIEW_CHANCE);
        if (Math.random() > chance) continue;

        const inClosed = !!(closedSet && closedSet.has(p));
        const meet = (o) => {
            const q = (inClosed && closedSet.has(o)) ? 1 : closedShare(p) * closedShare(o);
            return q + (1 - q) * openFrac;
        };
        // Multiplicador del peso de un rival: dueño del spot (prestigio) y rivalidades (solo tops)
        const isTop = ovrOfPlayer(p) >= TOP_LEVEL;
        const ignoreGrudge = Math.random() < GRUDGE_IGNORE_CHANCE;
        const mult = (o) => {
            let m = 1;
            // El dueño de un spot impone a quien compite en eventos importantes (los de opens casi
            // no coinciden con él, así que no les frena)
            const pr = o.prestige && o.prestige[o.spot];
            if (pr && closedShare(p) >= 0.4 && ovrOfPlayer(o) >= ovrOfPlayer(p) - 3) m *= 1 + 0.3 * Math.min(PRESTIGE_MAX, pr);
            const g = isTop && !ignoreGrudge && p.lostTo && p.lostTo[o.id];
            if (g && today - g.t <= GRUDGE_FORGET_DAYS) m *= GRUDGE_MULT;
            return m;
        };
        const pressure = pressureFor(p, players, meet, mult);
        const score = makeScorer(p, pressure, quality, career.spotMeta);
        const cur = score(p.spot);
        const best = pickAmongTop(rankedAlternatives(p.spot, score, andAllowed(p)));
        const margin = DAILY_MARGIN - Math.min(4, p._restless * 3); // el descontento rebaja el listón
        // Con un spot por debajo de su mínimo se va al mejor que le valga, aunque no gane puntuación
        if (!best || (!tooPoor && best.score > cur - margin)) continue;

        const from = p.spot;
        // Rivalidad: si se va por culpa de un rival claramente mejor que ocupa el spot, lo recuerda
        if (!tooPoor && (isTop || ovrOfPlayer(p) >= 50)) {
            let culprit = null, cw = 0;
            for (const o of players) {
                if (o === p || o.spot !== from || ovrOfPlayer(o) < ovrOfPlayer(p) + 3) continue;
                const w = rivalWeight(o) * meet(o) * mult(o);
                if (w > cw) { cw = w; culprit = o; }
            }
            if (culprit && cw * PRESSURE_WEIGHT * fearOf(p) > 6) {
                p.lostTo = p.lostTo || {};
                const prev = p.lostTo[culprit.id];
                p.lostTo[culprit.id] = { spot: from, n: (prev ? prev.n : 0) + 1, t: today };
            }
        }
        p.spot = best.s;
        p._restless = 0;
        moves.push({ player: p, from, to: best.s, reason: tooPoor ? 'loot' : null });
    }
    return moves;
}

// Noche entre los dos días de las Grand Finals: cada finalista repasa cómo le fue el Día 1. Cuanto peor
// quedó para su nivel (y si un rival de su mismo spot acabó por delante), más se plantea cambiar; a los que
// van arriba no se les pasa por la cabeza. Solo cuentan los rivales de la final: son los que tendrá el Día 2.
// finalists: CareerPlayer[] · results: clasificación del Día 1 [{ id, rank }] → [{ player, from, to }]
export function grandsNightMoves(career, finalists, results) {
    const n = finalists.length;
    if (n < 4) return [];
    const rankOf = new Map(results.map(r => [r.id, r.rank]));
    const expected = new Map([...finalists].sort((a, b) => ovrOfPlayer(b) - ovrOfPlayer(a)).map((p, i) => [p, i + 1]));
    const quality = spotQuality();
    const moves = [];
    // Del último al primero: los que van peor deciden antes y los demás ya ven esos cambios
    for (const p of [...finalists].sort((a, b) => (rankOf.get(b.id) || n) - (rankOf.get(a.id) || n))) {
        if (isHumanPlayer(p) || !validSpot(p.spot)) continue;
        const rank = rankOf.get(p.id) || n;
        if (rank <= 3) continue;
        const under = clamp((rank - expected.get(p)) / n, 0, 1);       // cuánto peor que lo esperable
        const low = (rank - 1) / (n - 1);                               // lo abajo que va
        const beaten = finalists.some(o => o !== p && o.spot === p.spot && (rankOf.get(o.id) || n) < rank);
        let chance = 0.05 + low * 0.2 + under * 0.5 + (beaten ? 0.25 : 0);
        if (ovrOfPlayer(p) >= TOP_LEVEL && stubbornPro(p)) chance *= 0.5;
        if (Math.random() > chance) continue;
        // A estas alturas casi todos se saben su spot de memoria y eso los ataría siempre a él: ya que se
        // lo está replanteando, el apego pesa mucho menos (en la partida sí notará no saberse el nuevo)
        const open = { ...p, prestige: Object.fromEntries(Object.entries(p.prestige || {}).map(([k, v]) => [k, v * 0.3])) };
        const score = makeScorer(open, pressureFor(p, finalists, () => 1, null), quality, career.spotMeta);
        const unhappy = low * 22 + under * 40 + (beaten ? 12 : 0);      // lo que le pesa seguir donde está
        const best = pickAmongTop(rankedAlternatives(p.spot, score, andAllowed(p)));
        if (!best || best.score > score(p.spot) + unhappy - DAILY_MARGIN) continue;
        moves.push({ player: p, from: p.spot, to: best.s });
        p.spot = best.s;
        p._restless = 0;
    }
    return moves;
}

// Tras un evento: datos reales por spot (rendimiento frente a lo esperable), prestigio del spot y descontento.
// participants: CareerPlayer[] · results: [{ id, rank }]
// Spot de un dúo (duos.js): como el cambio diario de solos, pero para el líder del equipo y frente a los
// spots de dúo de los demás equipos. Devuelve { to, reason } o null si se queda.
export function pickDuoSpot(career, leader, leaders, restless = 0) {
    const proxy = { ...leader, spot: leader.duoSpot };
    const pool = leaders.filter(o => o !== leader && o.duoSpot).map(o => ({ ...o, spot: o.duoSpot }));
    const meet = () => Math.min(1, 10 / Math.max(10, pool.length + 1)); // lobbies de 10 equipos
    const pressure = pressureFor(proxy, pool, meet, null);
    const score = makeScorer(proxy, pressure, spotQuality(), career.spotMeta);
    const cur = score(proxy.spot);
    const tooPoor = !spotAllowedFor(proxy, proxy.spot);
    const best = pickAmongTop(rankedAlternatives(proxy.spot, score, andAllowed(proxy)));
    const margin = DAILY_MARGIN - Math.min(4, restless * 3);
    if (!best || (!tooPoor && best.score > cur - margin)) return null;
    return { to: best.s, reason: tooPoor ? 'loot' : null };
}

export function recordEventSpotData(career, participants, results, multiplier = 1) {
    if (!participants || participants.length < 4) return;
    career.spotMeta = career.spotMeta || {};
    const total = results.length;
    const rankOf = new Map(results.map(r => [r.id, r.rank]));
    const byOvr = [...participants].sort((a, b) => ovrOfPlayer(b) - ovrOfPlayer(a));
    byOvr.forEach((p, i) => {
        const r = rankOf.get(p.id);
        if (!r || !validSpot(p.spot)) return;
        const expected = 1 - i / Math.max(1, participants.length - 1);
        const actual = total > 1 ? 1 - (r - 1) / (total - 1) : 1;
        const delta = actual - expected;

        // Datos reales: rendimiento del jugador en ese spot, y de todos los jugadores en ese spot
        p.spotStats = p.spotStats || {};
        const st = p.spotStats[p.spot] || { n: 0, sum: 0 };
        st.n += 1; st.sum += delta;
        p.spotStats[p.spot] = st;
        const g = career.spotMeta[p.spot] || { n: 0, sum: 0 };
        g.n += 1; g.sum += delta;
        career.spotMeta[p.spot] = g;

        // Prestigio: cada evento jugado ahí lo consagra más (y más si sale bien / el evento es importante)
        p.prestige = p.prestige || {};
        const gain = (0.25 + 0.5 * actual) * Math.min(2, 0.7 + multiplier * 0.15);
        p.prestige[p.spot] = Math.min(PRESTIGE_MAX, (p.prestige[p.spot] || 0) + gain);
        if (p._second) p.prestige[p._second] = Math.min(PRESTIGE_MAX, (p.prestige[p._second] || 0) + gain * 0.6);   // (dúos con dos spots)

        // Descontento: rendir muy por debajo de su nivel
        if (actual < expected - 0.2) p._restless = Math.min(1.5, (p._restless || 0) + 0.6);
    });
}

// Con cuántos jugadores (de la lista) comparte spot p
export function spotSharedWith(p, players) {
    return players.filter(o => o !== p && o.spot && o.spot === p.spot);
}

// Depuración: puntuación de cada spot para un jugador (menor = mejor), tal y como la calcula dailySpotMoves
// con un evento cerrado cercano (closedIds = ids de los participantes) o sin él.
export function explainSpotScores(career, p, closedIds = null) {
    const players = career.players;
    const byOvr = [...players].sort((a, b) => ovrOfPlayer(b) - ovrOfPlayer(a));
    const rank = new Map(byOvr.map((q, i) => [q, i + 1]));
    const closedShare = (q) => clamp(1 - (rank.get(q) - 12) / 60, 0.05, 1);
    const openFrac = Math.min(1, 16 / players.length);
    const set = closedIds ? new Set(players.filter(q => closedIds.includes(q.id))) : null;
    const inClosed = !!(set && set.has(p));
    const meet = (o) => { const q = (inClosed && set.has(o)) ? 1 : closedShare(p) * closedShare(o); return q + (1 - q) * openFrac; };
    const pr = pressureFor(p, players, meet, null);
    const score = makeScorer(p, pr, spotQuality(), career.spotMeta);
    return spotList().map(s => ({ s, score: Math.round(score(s) * 10) / 10, press: Math.round((pr.p[s] || 0) * 100) / 100, crowd: Math.round((pr.c[s] || 0) * 100) / 100, q: Math.round(spotQuality()[s] * 100) / 100, chests: chestsOf(s), allowed: spotAllowedFor(p, s), here: (players.filter(o => o.spot === s && o !== p)).map(o => o.nombre + ' ' + o.ovr).slice(0, 4) })).sort((a, b) => a.score - b.score);
}
