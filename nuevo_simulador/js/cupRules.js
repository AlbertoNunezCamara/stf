// ===================== REGLAS DE LAS COPAS ESPECIALES =====================
// Winners Cup, Bounty Cup y Reverse Cup: lo que cambia en el torneo (Simulation.js llama aquí). Valen igual en
// directo, en la simulación rápida y en la instantánea del calendario. (La Elimination Cup está en Simulation.js)
//   sim.winners = { seats, done: [ids] }   plazas de la final y quién la tiene ya (jugadores, o equipos en dúos)
//   sim.bounty  = true                     cada partida nace con match.bounty = { id: puntos que da su baja }
//   sim.reverse = { perGame, start }        se empieza con todos los puntos y se van restando: gana quien menos tiene

import { TOURNAMENT_PRESETS } from './tournament-presets.js';

// ---------- Reload Cup ----------
// Copas de la Carrera en modo Reload (Reload.js, docs/RELOAD.md: se vuelve a caer al morir). La configuración del
// torneo lleva reload: true (Career.eventConfig) y main.js lo pasa a sim.reload. No es el formato «Heats Reboot» de
// las FNCS (rebootMode: quien gana deja de jugar). Si tournament-presets.js ya trae alguno con el mismo id, vale el suyo.
const RELOAD_TEXT = {
    open: 'Al caer vuelves a saltar: dos vidas en solitario y vuelta junto a tu compañero en dúos, hasta el corte. Suma para llegar a la Final.',
    final: 'Los mejores del Open en la misma partida. Aquí morir no te echa hasta el corte: cada baja cuenta, aunque sea al mismo rival.',
};
for (const [d, open, final] of [['', 'SOLO_CASH_CUP_OPEN', 'SOLO_CASH_CUP_FINAL'], ['DUOS_', 'DUOS_CASH_CUP_OPEN', 'DUOS_CASH_CUP_FINALS']]) {
    const pre = d ? 'Duos ' : '';
    for (const [id, from, name, short, lobbyType, text] of [
        [`${d}RELOAD_CUP_OPEN`, open, `${pre}Reload Cup Open`, `${pre}Reload Open`, 'open', RELOAD_TEXT.open],
        [`${d}RELOAD_CUP_FINAL`, final, `${pre}Reload Cup Final`, `${pre}Reload Final`, 'closed', RELOAD_TEXT.final],
    ]) TOURNAMENT_PRESETS[id] ??= { ...TOURNAMENT_PRESETS[from], id, name, shortName: short, lobbyType, icon: 'fas fa-heartbeat', color: '#f43f5e', reload: true, description: text };
}
export const isReloadPreset = (presetId) => !!TOURNAMENT_PRESETS[presetId]?.reload;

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
// Se empieza con los puntos de quedar último en todas las partidas. Cada partida resta según el puesto (ganar, lo que
// más; quedar último, nada) y cada baja resta 1. Gana quien menos tiene, y lo que no se juega se queda sin restar.
// fresh: torneo nuevo (en uno cargado, los puntos ya vienen puestos)
export function setReverse(sim, fresh) {
    const perGame = -(sim.scoring.placements[1] || 0);      // lo que vale un último puesto: lo que resta ganar
    sim.reverse = { perGame, start: perGame * sim.maxGames };
    sim.allPlayers.forEach(p => { p.reverse = sim.reverse; if (fresh) p.totalPoints = sim.reverse.start; });
}

// Lo que va antes de los puntos al ordenar la clasificación (0 = nada que decir)
export function cupCompare(a, b) {
    if (a.reverse && b.reverse) return (a.totalPoints || 0) - (b.totalPoints || 0);
    return (a.winSeat || Infinity) === (b.winSeat || Infinity) ? 0 : (a.winSeat || Infinity) - (b.winSeat || Infinity);
}
