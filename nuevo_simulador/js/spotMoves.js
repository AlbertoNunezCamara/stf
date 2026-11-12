// Cambios de spot de los jugadores (bots), en dos escalas:
//
//  1) DURANTE UN TORNEO (maybeMoveSpotAfterMatch, llamado desde Simulation.returnToQueue):
//     tras cada partida un jugador puede (a) huir de un spot donde le va mal y le disputan,
//     (b) probar un spot claramente mejor que se ha quedado libre, o (c) volver a su spot de
//     siempre si ya está menos disputado. Solo dura ese torneo: al terminar vuelven al de la carrera.
//
//  2) DURANTE LA CARRERA (dailySpotMoves, cada día): cualquier día un jugador puede revisar su
//     spot. Con el evento cerca revisan más (los participantes de un evento cerrado ya se conocen).
//     Así hay varios cambios por evento: se liberan spots, se disputan otros...
//
// Cómo decide un jugador: puntúa cada spot por
//     valor (loot y centralidad)  −  presión (rivales que caen ahí) × miedo
//  · Presión: cada rival en el spot pesa según su nivel y según la probabilidad de coincidir con él
//    en un lobby. En un evento cerrado/final (ambos clasificados) es 1; en opens es baja. Un
//    jugador que casi solo juega opens apenas teme a un crack en su spot, porque le toca pocas veces.
//  · Miedo: depende de la agresividad (los agresivos no temen a los spots difíciles; hasta los buscan).
//  · La distancia al spot actual no cuenta (se lanzan desde el bus).
// El jugador humano nunca se mueve (elige él), pero sí cuenta como ocupante de su spot.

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
const isHumanPlayer = (p) => p.id === HUMAN_ID || p.isHuman;
export const aggressionOf = (p) => (p.stats && typeof p.stats.aggression === 'number') ? p.stats.aggression : 50;

// Miedo a los spots difíciles: 1.35 (muy pacífico) → 0.93 (normal) → 0.5 (muy agresivo)
const fearOf = (p) => 1.35 - aggressionOf(p) / 100 * 0.85;

const PRESSURE_WEIGHT = 60;  // peso de la presión en la puntuación de un spot
const QUALITY_WEIGHT = 50;   // peso del valor (loot + centralidad)

// Cuánto "molesta" un rival: su nivel (un 90 pesa mucho más que un 40); base 0.15 para que
// ni los flojos se amontonen sin límite en un spot.
const rivalWeight = (o) => 0.15 + Math.pow(Math.max(5, ovrOfPlayer(o)) / 100, 2);

const CROWD_WEIGHT = 10;      // coste por cada rival esperado en el lobby en el mismo spot (loot compartido, más peleas)

// Presión por spot desde el punto de vista de p. meet(o) = probabilidad de coincidir con o en un lobby.
//  · p[spot]: presión por el nivel de los rivales (la que se teme; la modula la agresividad)
//  · c[spot]: nº esperado de rivales en tu lobby en ese spot (aglomeración: se reparte el loot)
function pressureFor(p, pool, meet) {
    const pr = { p: {}, c: {} };
    for (const o of pool) {
        if (o === p || !o.spot) continue;
        const m = meet(o);
        pr.p[o.spot] = (pr.p[o.spot] || 0) + rivalWeight(o) * m;
        // Los rivales mucho más flojos que p no le suponen aglomeración (son kills fáciles); los mejores, más
        const rel = clamp(ovrOfPlayer(o) / Math.max(10, ovrOfPlayer(p)), 0.25, 1.4);
        pr.c[o.spot] = (pr.c[o.spot] || 0) + m * rel * rel;
    }
    return pr;
}

const spotScore = (spot, pr, fear, quality) =>
    (pr.p[spot] || 0) * PRESSURE_WEIGHT * fear + (pr.c[spot] || 0) * CROWD_WEIGHT - quality[spot] * QUALITY_WEIGHT;

// Mejores spots alternativos (con algo de azar), de mejor a peor
function rankedAlternatives(current, pressure, fear, quality, filter) {
    return spotList()
        .filter(s => s !== current && (!filter || filter(s)))
        .map(s => ({ s, score: spotScore(s, pressure, fear, quality) + Math.random() * 6 }))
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

    // Avisos por resultados malos con un rival al que no consigue ganar el spot (los agresivos
    // se lo toman con más calma)
    player._spotStrikes = player._spotStrikes || 0;
    if (good) player._spotStrikes = 0;
    else if (early) {
        let add = outlasted.length ? 1 : 0.5;
        if (outlasted.length && Math.max(...outlasted.map(ovrOfPlayer)) >= ovrOfPlayer(player) + 8) add += 1;
        player._spotStrikes += add * fear;
    }

    let target = null;
    if (player._spotStrikes >= FLEE_STRIKES && Math.random() < FLEE_CHANCE) {
        // (a) Huir: a un spot menos disputado (en closed, mejor uno libre)
        const here = pressure.p[player.spot] || 0;
        const ranked = rankedAlternatives(player.spot, pressure, fear, quality, s => (pressure.p[s] || 0) < here * 0.8 + 0.001);
        target = pickAmongTop(ranked)?.s || null;
        player._spotStrikes = 0;
    } else if (player._homeSpot && player.spot !== player._homeSpot && Math.random() < RETURN_CHANCE) {
        // (b) Volver a su spot de siempre si ahora está mejor que el actual
        const home = spotScore(player._homeSpot, pressure, fear, quality) - HOME_BONUS;
        if (home < spotScore(player.spot, pressure, fear, quality)) target = player._homeSpot;
    } else if (Math.random() < OPPORTUNIST_CHANCE) {
        // (c) Oportunista: hay un spot claramente mejor (p. ej. uno libre con buen loot)
        const cur = spotScore(player.spot, pressure, fear, quality);
        const best = pickAmongTop(rankedAlternatives(player.spot, pressure, fear, quality), 2);
        if (best && best.score < cur - OPPORTUNIST_MARGIN) target = best.s;
    }
    if (!target) return;

    const old = player.spot;
    if (!player._homeSpot) player._homeSpot = old;
    player.spot = target;
    if (target === player._homeSpot) player._homeSpot = null; // ya está de vuelta
    player.spotMoves = (player.spotMoves || 0) + 1;
    // Registro del torneo (la Carrera lo copia a su tablón de anuncios al terminar el evento)
    (sim.spotMoveLog = sim.spotMoveLog || []).push({ id: player.id, nombre: player.nombre, from: old, to: target });
    if (typeof sim.logGlobal === 'function') {
        sim.logGlobal(`🔀 ${player.nombre} cambia de spot: ${old} → ${target}${closed && !pressure.p[target] ? ' (libre)' : ''}`);
    }
}

// ---------------------------------------------------------------- 2) Durante la carrera (día a día)

const DAILY_CHANCE = 0.025;   // probabilidad base, por jugador y día, de revisar su spot
const DAILY_MARGIN = 7;       // cuánto mejor tiene que ser el spot nuevo para cambiar
const REST_DECAY = 0.9;       // el "malestar" tras un mal evento decae cada día

// career: Career · nextEvent: próximo evento programado (o null) · daysToNext: días que faltan
// Devuelve la lista de cambios [{ player, from, to }].
export function dailySpotMoves(career, nextEvent, daysToNext = 99) {
    const players = career.players;
    const total = players.length;
    if (total < 4) return [];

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
        if (isHumanPlayer(p) || !p.spot) continue;
        let chance = DAILY_CHANCE * timeBoost * (1 + p._restless);
        if (closedSet && closedSet.has(p)) chance *= 2;
        if (Math.random() > chance) continue;

        const inClosed = !!(closedSet && closedSet.has(p));
        const meet = (o) => {
            const q = (inClosed && closedSet.has(o)) ? 1 : closedShare(p) * closedShare(o);
            return q + (1 - q) * openFrac;
        };
        const pressure = pressureFor(p, players, meet);
        const fear = fearOf(p);
        const cur = spotScore(p.spot, pressure, fear, quality);
        const best = pickAmongTop(rankedAlternatives(p.spot, pressure, fear, quality));
        const margin = DAILY_MARGIN - Math.min(4, p._restless * 3); // el descontento rebaja el listón
        if (!best || best.score > cur - margin) continue;

        const from = p.spot;
        p.spot = best.s;
        p._restless = 0;
        moves.push({ player: p, from, to: best.s });
    }
    return moves;
}

// Tras un evento: quien rinde claramente por debajo de su nivel queda "descontento" (cambia antes de spot)
export function markRestless(participants, results) {
    if (!participants || participants.length < 4) return;
    const total = results.length;
    const rankOf = new Map(results.map(r => [r.id, r.rank]));
    const byOvr = [...participants].sort((a, b) => ovrOfPlayer(b) - ovrOfPlayer(a));
    byOvr.forEach((p, i) => {
        const expected = 1 - i / Math.max(1, participants.length - 1);
        const r = rankOf.get(p.id);
        if (!r) return;
        const actual = total > 1 ? 1 - (r - 1) / (total - 1) : 1;
        if (actual < expected - 0.2) p._restless = Math.min(1.5, (p._restless || 0) + 0.6);
    });
}

// Con cuántos jugadores (de la lista) comparte spot p
export function spotSharedWith(p, players) {
    return players.filter(o => o !== p && o.spot && o.spot === p.spot);
}
