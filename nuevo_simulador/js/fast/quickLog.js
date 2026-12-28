// ===================== UNA PARTIDA LIGERA, SUCESO A SUCESO =====================
import { playMatch } from './quickMatch.js';

const TICK = 50;
// Lo que aquí no se juega tiro a tiro (para las estadísticas del torneo): a cuántos metros fue la baja y los materiales
// gastados, como salen en el motor real
const killDist = () => Math.max(1, Math.min(160, Math.round(13 * Math.exp(0.85 * Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random())))));
const MATS = 5;

// Lo que pasa en una partida, ya con su hora y sus puntos: lo mismo que cuenta un hilo del motor real, para irlo
// apuntando. m: { id, players, teams, scoring, reload, world, bounty, elimPerGame, from }. También la usa el torneo
// en directo para las partidas que no le caben al ordenador (QuickLive.js)
export function quickLog(m) {
    const S = m.scoring, duos = !!m.teams, size = m.players.length, log = [], byId = new Map(m.players.map(p => [p.id, p]));
    const { events, end, units } = playMatch(m.players, m.teams, S, m.world, m.reload);
    const at = (s) => m.from + Math.round((s + Math.random()) * 1000 / TICK) * TICK;
    const U = new Map(units.map(u => [u.id, { u, kills: 0, kp: 0, t: 0 }]));
    const teamOf = new Map();
    (m.teams || []).forEach(t => { teamOf.set(t.player1.id, t); teamOf.set(t.player2.id, t); });
    let alive = m.players.map(p => p.id), last = m.from;

    const personal = (x, t) => ({
        gamesPlayed: 1, totalTimeAlive: Math.max(0, t), totalDamageDealt: Math.round(x.u.dealt), totalDamageTaken: Math.round(x.u.taken),
        totalDistanceTraveled: x.u.dist, totalTimeInStorm: x.u.storm * 1000, matsSpent: Math.round(x.u.spent * MATS / 10) * 10,
    });
    const entry = (rank, kills, points, when, t, ids) => {
        const [spot, spot2] = ids.map(i => U.get(i).u.spot);
        return { matchId: m.id, rank, kills, points, spot, ...(spot2 && spot2 !== spot ? { spot2 } : {}), timestamp: when, timeAlive: Math.max(0, t) };
    };
    // Puesto de un jugador (o de su dúo entero, al caer el segundo): puntos, historial y vuelta a la cola
    const place = (r, id, rank, t) => {
        const pts = S.placements[rank] || 0, team = teamOf.get(id), win = rank === 1;
        const ids = team ? [team.player1.id, team.player2.id] : [id];
        const kills = ids.reduce((s, i) => s + U.get(i).kills, 0), kp = ids.reduce((s, i) => s + U.get(i).kp, 0);   // (kp: puntos por bajas)
        const c = { totalPoints: pts, sumOfPlacements: rank, $h: [entry(rank, kills, pts + kp, r.at, t, ids)] };
        if (win) { c.totalWins = 1; c.bestWinKills = kills; }
        r.ch.push([team ? 't' : 'p', team ? team.id : id, c]);
        if (team) ids.forEach(i => {
            const x = U.get(i), o = { $h: [entry(rank, x.kills, pts + x.kp, r.at, x.t || t, [i])] };
            if (win) o.bestWinKills = x.kills;
            r.ch.push(['p', i, o]);
        });
        r.back.push({ id: team ? team.id : id, info: team || win ? null : { rank, lobbySize: size, elimPerGame: m.elimPerGame } });
    };

    for (const e of events) {
        const r = { at: Math.max(last + TICK, at(e.t)), ch: [], back: [], heat: [{ x: e.x, y: e.y, phase: e.phase }] };
        last = r.at;
        const v = U.get(e.victim), team = teamOf.get(e.victim);
        if (e.killer !== null) {
            const k = U.get(e.killer), kt = teamOf.get(e.killer);
            const kp = m.bounty ? m.bounty[e.victim] ?? 0 : S.kill;
            k.kills++; k.kp += kp;
            r.kills = [{ killerId: e.killer, victimId: e.victim, matchId: m.id }];
            const hs = { longestKill: killDist() };
            if (Math.random() < 0.12 + ((byId.get(e.killer).baseMicro ?? 50) / 100) * 0.28) hs.totalHeadshots = 1;
            if (kt) r.ch.push(['t', kt.id, { totalKills: 1, totalPoints: kp }], ['p', e.killer, { totalKills: 1, ...hs }]);
            else r.ch.push(['p', e.killer, { totalKills: 1, totalPoints: kp, ...hs }]);
        }
        if (e.wait) { log.push(r); continue; }   // (Reload: muere pero vuelve; la baja ya cuenta)
        v.t = e.t;
        r.ch.push(['p', e.victim, personal(v, e.t)]);
        const rank = duos ? new Set(alive.map(i => teamOf.get(i))).size : alive.length;
        alive = alive.filter(i => i !== e.victim);
        r.alive = alive;
        if (!team) place(r, e.victim, rank, e.t);
        else if (!alive.some(i => teamOf.get(i) === team)) place(r, e.victim, rank, e.t);
        log.push(r);
    }
    // Los que quedan ganan
    const r = { at: Math.max(last + TICK, at(end)), end: true, ch: [], back: [] };
    alive.forEach(i => { const x = U.get(i); x.t = end; r.ch.push(['p', i, personal(x, end)]); });
    if (alive.length) place(r, alive[0], 1, end);
    log.push(r);
    return log;
}
