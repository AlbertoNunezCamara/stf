// ===================== REGLAS DE LAS COPAS ESPECIALES =====================
// Winners Cup, Bounty Cup y Reverse Cup: lo que cambia en el torneo (Simulation.js llama aquí). Valen igual en
// directo, en la simulación rápida y en la instantánea del calendario. (La Elimination Cup está en Simulation.js)
//   sim.winners = { seats, done: [ids] }   plazas de la final y quién la tiene ya (jugadores, o equipos en dúos)
//   sim.bounty  = true                     cada partida nace con match.bounty = { id: puntos que da su baja }
//   sim.reverse = { last, games }          los puestos restan puntos: gana quien menos pierde

// ---------- Bounty Cup ----------
export const BOUNTY_NEW = 2;                                                  // sin partidas jugadas
export const BOUNTY_TIERS = [[5, 10], [20, 8], [40, 6], [60, 4], [90, 2], [100, 0]];   // [hasta el top %, puntos]

// Lo que vale cada jugador de una partida, según su puesto en el torneo al empezarla
function bountyOf(sim, players) {
    const order = [...sim.allPlayers].sort(globalThis.comparePlayersByRank || ((a, b) => b.totalPoints - a.totalPoints));
    const pos = new Map(order.map((p, i) => [p.id, (i + 1) / order.length * 100]));
    return Object.fromEntries(players.map(p => [p.id, p.gamesPlayed ? BOUNTY_TIERS.find(t => pos.get(p.id) <= t[0] + 1e-9)[1] : BOUNTY_NEW]));
}

// Al crear una partida
export function onMatch(sim, match, players) {
    if (sim.bounty) match.bounty = bountyOf(sim, players);
    if (sim.winners) match.winsLeft = winsLeft(sim);    // (las que faltan al empezar; el HUD enseña las de ahora)
}

// ---------- Winners Cup ----------
export const winsLeft = (sim) => sim.winners ? Math.max(0, sim.winners.seats - sim.winners.done.length) : 0;
const membersOf = (e) => (e.player1 ? [e.player1, e.player2] : [e]).filter(Boolean);
export const isQualified = (sim, entity) => !!(sim.winners && entity && sim.winners.done.includes(entity.id));

const finish = (sim, e) => membersOf(e).forEach(p => sim._finishPlayer(p));
function seat(sim, e) {
    const W = sim.winners;
    W.done.push(e.id);
    e.winSeat = W.done.length;      // (orden de la clasificación: main.js comparePlayersByRank)
    finish(sim, e);
    sim.logGlobal(`🏆 ${membersOf(e).map(p => p.nombre).join(' y ')} a la final (${W.done.length} de ${W.seats}).`);
}
// Jugadores (o dúos) que siguen en el torneo
export const unitsLeft = (sim) => (sim.allPlayers.length - sim.finishedPlayers.length) / (sim.isDuos ? 2 : 1);

// Vuelve de una partida. Devuelve true si ya no vuelve a la cola
export function winnersReturn(sim, e) {
    if (membersOf(e).every(p => sim.finishedPlayers.includes(p))) return true;
    if (!winsLeft(sim)) { finish(sim, e); return true; }        // la final ya estaba llena
    // (el único que queda sin plaza pasa también: no tiene con quién jugar)
    if (!(e.totalWins > 0) && unitsLeft(sim) > 1) return false;
    seat(sim, e);
    // Si queda uno solo sin plaza, también pasa
    if (winsLeft(sim) && unitsLeft(sim) === 1) {
        const waiting = sim.human && (sim.humanState === 'cooldown' || sim.humanState === 'idle') ? sim.humanEntry() : null;
        const last = sim.queue.pop() || waiting;
        if (last) seat(sim, last);      // (si aún está acabando su partida, pasa al volver)
    }
    if (!winsLeft(sim)) {
        sim.logGlobal('La final está completa: no empiezan más partidas.');
        sim.queue.splice(0).forEach(q => finish(sim, q));
        // El jugador del usuario puede estar esperando para volver a la cola
        if (sim.human && (sim.humanState === 'cooldown' || sim.humanState === 'idle')) finish(sim, sim.humanEntry());
    }
    return true;
}

// ---------- Reverse Cup ----------
// Las partidas sin jugar cuentan como un último puesto: si no, ganaría quien no juega. Mientras dura el torneo
// solo cuentan para ordenar; al acabar se restan de los puntos.
// (asc: torneos guardados de cuando los puestos sumaban y ganaba quien menos tenía)
export function setReverse(sim) {
    const n = Object.keys(sim.scoring.placements).length;
    sim.reverse = { last: sim.scoring.placements[n] || 0, games: sim.maxGames, asc: sim.scoring.placements[n] > 0 };
    sim.allPlayers.forEach(p => { p.reverse = sim.reverse; });
}
const reversePts = (p) => (p.totalPoints || 0) + Math.max(0, p.reverse.games - (p.gamesPlayed || 0)) * p.reverse.last;

export function onComplete(sim) {
    if (!sim.reverse) return;
    sim.allPlayers.forEach(p => { p.totalPoints = reversePts(p); p.reverse = { last: 0, games: 0, asc: p.reverse.asc }; });
}

// Lo que va antes de los puntos al ordenar la clasificación (0 = nada que decir)
export function cupCompare(a, b) {
    if (a.reverse && b.reverse) return (reversePts(b) - reversePts(a)) * (a.reverse.asc ? -1 : 1) || (b.gamesPlayed || 0) - (a.gamesPlayed || 0);
    return (a.winSeat || Infinity) === (b.winSeat || Infinity) ? 0 : (a.winSeat || Infinity) - (b.winSeat || Infinity);
}
