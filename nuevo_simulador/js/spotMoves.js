// Cambios de spot de los jugadores (bots), en dos escalas:
//
//  1) DURANTE UN TORNEO (maybeMoveSpotAfterMatch, llamado desde Simulation.returnToQueue):
//     si a un jugador le va mal en su spot (le disputan el spot y cae pronto), acumula "avisos";
//     al llegar al límite se va a otro spot. En un torneo CLOSED (un solo lobby: siempre los
//     mismos rivales) busca un spot libre; en uno OPEN (muchos lobbies, rivales al azar) busca
//     uno con menos jugadores y más flojos. Solo dura ese torneo.
//     Entre las opciones elige el spot de más valor: lo que importa es el loot, los jugadores que
//     caen y la centralidad; la distancia al spot actual no cuenta (se lanzan desde el bus).
//
//  2) DURANTE LA CARRERA (consolidateCareerSpots, tras cada evento): en cada spot compartido
//     por varios participantes del evento, el más flojo (OVR + resultado en el evento) puede
//     irse a otro spot menos disputado. Así, poco a poco, los buenos se quedan su spot en
//     solitario, sobre todo en los eventos importantes (Grand Finals), donde el cambio es más
//     probable y se busca un spot libre entre los participantes de ese evento.
//
// El jugador humano nunca se mueve (elige él), pero sí cuenta como ocupante de su spot.

import { CITY_AREAS, SPOT_COORDS } from './constants_utils.js';

const HUMAN_ID = 999999; // = play/Human.js (sin importarlo, para no arrastrar el modo Jugar)

export const spotList = () => Object.keys(CITY_AREAS).filter(k => SPOT_COORDS[k]);

// Valor de un spot (0-1): loot (nº de cofres) y centralidad (cerca del centro del mapa: rotaciones
// más cortas y menos riesgo con la tormenta). Los dos se normalizan entre todos los spots.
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


const ovrOfPlayer = (p) => p.ovr ?? Math.round(((p.microGame || 50) + (p.macroGame || 50) + (p.gameSens || 50)) / 3);
const isHumanPlayer = (p) => p.id === HUMAN_ID || p.isHuman;

// "Presión" de cada spot: cuánto se espera tener que pelearlo. Cada ocupante cuenta según su
// nivel (un rival de OVR 90 pesa mucho más que uno de 40) y según la probabilidad de coincidir
// con él en el lobby (lobbyFraction: 1 en closed, playersPerMatch / total en open).
function spotPressure(players, exclude, lobbyFraction) {
    const pressure = {};
    for (const p of players) {
        if (p === exclude || !p.spot) continue;
        // base 0.15: hasta un jugador flojo molesta algo (evita que todos los flojos se amontonen en un spot)
        const w = (0.15 + Math.pow(Math.max(5, ovrOfPlayer(p)) / 100, 2)) * lobbyFraction;
        pressure[p.spot] = (pressure[p.spot] || 0) + w;
    }
    return pressure;
}

// Elige el spot nuevo: poca presión (rivales que caen ahí) y mucho valor (loot + centralidad), con algo de azar
// (entre los 3 mejores candidatos). preferFree: en closed, si hay spots libres solo mira esos.
function pickNewSpot(current, pressure, { preferFree = false, maxPressure = Infinity } = {}) {
    let candidates = spotList().filter(s => s !== current);
    if (preferFree) {
        const free = candidates.filter(s => !pressure[s]);
        if (free.length) candidates = free;
    }
    candidates = candidates.filter(s => (pressure[s] || 0) < maxPressure);
    if (!candidates.length) return null;
    const quality = spotQuality();
    const scored = candidates
        .map(s => ({ s, score: (pressure[s] || 0) * 60 - quality[s] * 50 + Math.random() * 8 }))
        .sort((a, b) => a.score - b.score);
    return scored[Math.floor(Math.random() * Math.min(3, scored.length))].s;
}

// ---------------------------------------------------------------- 1) Durante un torneo

const STRIKES_TO_MOVE = 2;   // partidas malas en su spot antes de irse
const MOVE_CHANCE = 0.75;    // al llegar al límite, probabilidad de irse (no todos reaccionan igual)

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

    player._spotStrikes = player._spotStrikes || 0;
    if (good) { player._spotStrikes = 0; return; }
    if (!early) return;
    if (outlasted.length) {
        player._spotStrikes += 1;
        // Si quien le gana el spot es claramente mejor, se convence antes
        const best = Math.max(...outlasted.map(ovrOfPlayer));
        if (best >= ovrOfPlayer(player) + 8) player._spotStrikes += 1;
    } else {
        player._spotStrikes += 0.5;  // le va mal aunque nadie le dispute el spot: menos motivo
    }
    // Nunca tras una sola partida: hace falta ver que la cosa va mal
    if (player.matchHistory.length < 2 || player._spotStrikes < STRIKES_TO_MOVE || Math.random() > MOVE_CHANCE) return;

    const total = sim.allPlayers.length;
    const closed = total <= sim.playersPerMatch;
    const active = sim.allPlayers.filter(p => !sim.finishedPlayers.includes(p) || p === player);
    const pressure = spotPressure(active, player, closed ? 1 : Math.min(1, sim.playersPerMatch / Math.max(1, total)));
    const newSpot = pickNewSpot(player.spot, pressure, {
        preferFree: closed,
        maxPressure: (pressure[player.spot] || 0) * 0.8 + 0.001 // solo si de verdad está menos disputado
    });
    player._spotStrikes = 0;
    if (!newSpot) return;
    const old = player.spot;
    player.spot = newSpot;
    player.spotMoves = (player.spotMoves || 0) + 1;
    // Registro del torneo (la Carrera lo copia a su tablón de anuncios al terminar el evento)
    (sim.spotMoveLog = sim.spotMoveLog || []).push({ id: player.id, nombre: player.nombre, from: old, to: newSpot });
    if (typeof sim.logGlobal === 'function') {
        sim.logGlobal(`🔀 ${player.nombre} cambia de spot: ${old} → ${newSpot}${closed ? ' (libre)' : ''}`);
    }
}

// ---------------------------------------------------------------- 2) Durante la carrera

// career: Career · participants: CareerPlayer[] del evento · results: [{ id, rank }] · multiplier: PR del evento
// Devuelve la lista de cambios [{ player, from, to }].
export function consolidateCareerSpots(career, participants, results, multiplier = 1) {
    if (!participants || participants.length < 2) return [];
    const total = results.length || participants.length;
    const rankOf = new Map(results.map(r => [r.id, r.rank]));
    // Fuerza en el spot: nivel + cómo le ha ido en este evento
    const strengthMap = new Map(participants.map(p => {
        const rank = rankOf.get(p.id) ?? total;
        const perc = total > 1 ? 1 - (rank - 1) / (total - 1) : 1;
        return [p, ovrOfPlayer(p) * 0.7 + perc * 30 + Math.random() * 6];
    }));
    const strength = (p) => strengthMap.get(p);
    // Eventos importantes → más movimiento (los jugadores se toman más en serio el spot)
    const importance = Math.min(1, 0.3 + 0.07 * multiplier); // x1 → 0.37 · x3 → 0.51 · Grand Finals x10 → 1
    const isFinal = participants.length <= 20; // closed / final: se busca spot libre entre ellos

    const bySpot = {};
    participants.forEach(p => { if (p.spot) (bySpot[p.spot] = bySpot[p.spot] || []).push(p); });

    const moves = [];
    for (const [spot, holders] of Object.entries(bySpot)) {
        if (holders.length < 2) continue;
        const sorted = [...holders].sort((a, b) => strength(b) - strength(a));
        // Solo se va uno por spot y evento (cambio gradual): el más flojo que no sea el humano
        const loser = [...sorted].reverse().find(p => !isHumanPlayer(p) && p !== sorted[0]);
        if (!loser) continue;
        const gap = strength(sorted[0]) - strength(loser);
        const chance = importance * Math.min(0.3, 0.04 + gap / 200); // gradual: unos pocos cambios por evento
        if (Math.random() > chance) continue;

        // Destino: libre entre los participantes de este evento si es una final; si no, el menos
        // disputado contando a todos los jugadores de la carrera (los fuertes pesan más).
        const pool = isFinal ? participants : career.players;
        const frac = isFinal ? 1 : Math.min(1, 16 / Math.max(1, career.players.length));
        const pressure = spotPressure(pool, loser, frac);
        const to = pickNewSpot(spot, pressure, { preferFree: isFinal, maxPressure: (pressure[spot] || 0) * 0.85 + 0.001 });
        if (!to) continue;
        loser.spot = to;
        moves.push({ player: loser, from: spot, to });
    }
    return moves;
}

// Con cuántos jugadores (de la lista) comparte spot p
export function spotSharedWith(p, players) {
    return players.filter(o => o !== p && o.spot && o.spot === p.spot);
}

// ---------------------------------------------------------------- 3) Justo antes de un evento

// Los participantes de un evento (ya conocidos: los clasificados) ven con quién comparten spot y
// los más flojos se adelantan: si un rival claramente mejor cae en su mismo spot, buscan otro
// menos disputado. En una final (pocos participantes) buscan un spot libre entre los que juegan.
// participants: CareerPlayer[] · devuelve [{ player, from, to }]
export function adjustSpotsBeforeEvent(career, participants, multiplier = 1) {
    if (!participants || participants.length < 2) return [];
    const importance = Math.min(1, 0.4 + 0.1 * multiplier);
    const isFinal = participants.length <= 20;
    const strength = new Map(participants.map(p => [p, ovrOfPlayer(p) + Math.random() * 4]));
    const moves = [];

    const bySpot = {};
    participants.forEach(p => { if (p.spot) (bySpot[p.spot] = bySpot[p.spot] || []).push(p); });

    for (const [spot, holders] of Object.entries(bySpot)) {
        if (holders.length < 2) continue;
        const sorted = [...holders].sort((a, b) => strength.get(b) - strength.get(a));
        const best = sorted[0];
        for (const p of sorted.slice(1)) {
            if (isHumanPlayer(p)) continue;
            const gap = strength.get(best) - strength.get(p);
            // Un rival parecido no asusta; uno mucho mejor, sí
            if (gap < 3 || Math.random() > importance * Math.min(0.85, 0.15 + gap / 25)) continue;
            const pool = isFinal ? participants : career.players;
            const frac = isFinal ? 1 : Math.min(1, 16 / Math.max(1, career.players.length));
            const pressure = spotPressure(pool, p, frac);
            const to = pickNewSpot(spot, pressure, { preferFree: isFinal, maxPressure: (pressure[spot] || 0) * 0.85 + 0.001 });
            if (!to) continue;
            p.spot = to;
            moves.push({ player: p, from: spot, to });
        }
    }
    return moves;
}
