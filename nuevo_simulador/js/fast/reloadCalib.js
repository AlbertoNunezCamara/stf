// ===================== CALIBRAR EL MODELO RELOAD DE LA SIMULACIÓN INSTANTÁNEA =====================
// Juega la misma copa Reload con el motor real (FastSimulation: cada partida en un hilo) y con el modelo
// sin gráficos (InstantSimulation: quickMatch.js) y saca las mismas medidas de las dos. Si la IA de Reload
// cambia, se vuelve a pasar y se tocan los números de RELOAD (y, si hace falta, SOLO / DUO) en quickMatch.js.
// En la consola de index.html:
//   C = await import('/js/fast/reloadCalib.js')
//   await C.compare({ duos: false })   (y lo mismo con duos: true; players: jugadores del roster, 100 por defecto;
//   noReload: true para ver la misma copa sin Reload)
import { FastSimulation } from './FastTournament.js';
import { InstantSimulation } from './InstantTournament.js';
import { getPresetConfig } from '../tournament-presets.js';
import { Player } from '../Player.js';
import { jugadoresDb } from '../localdb.js';
import '../cupRules.js';

const ovr = (p) => { const s = Object.values(p.stats || {}).filter(v => typeof v === 'number'); return s.length ? s.reduce((a, b) => a + b, 0) / s.length : 50; };

function corr(xs, ys) {
    const n = xs.length, mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
    let a = 0, b = 0, c = 0;
    for (let i = 0; i < n; i++) { a += (xs[i] - mx) * (ys[i] - my); b += (xs[i] - mx) ** 2; c += (ys[i] - my) ** 2; }
    return b && c ? a / Math.sqrt(b * c) : 0;
}

// Medidas de un torneo terminado
export function measure(sim) {
    const ents = sim.isDuos ? sim.teams : sim.allPlayers;
    const games = new Map();      // matchId -> { kills, end }
    for (const p of sim.allPlayers) for (const h of p.matchHistory || []) {
        const g = games.get(h.matchId) || { kills: 0, end: 0 };
        g.end = Math.max(g.end, h.timeAlive || 0);
        games.set(h.matchId, g);
    }
    const kills = sim.allPlayers.reduce((s, p) => s + (p.totalKills || 0), 0);
    const strong = ents.map(e => e.player1 ? (ovr(e.player1) + ovr(e.player2)) / 2 : ovr(e));
    const ppg = ents.map(e => (e.totalPoints || 0) / Math.max(1, e.gamesPlayed || 0));
    const top = [...ents].map((e, i) => [strong[i], ppg[i]]).sort((a, b) => b[0] - a[0]);
    const q = Math.max(1, Math.floor(top.length / 4)), avg = (a) => a.reduce((s, x) => s + x[1], 0) / a.length;
    const best = new Set(ents.map((e, i) => [e, strong[i]]).sort((a, b) => b[1] - a[1]).slice(0, q).map(x => x[0]));
    const wins = ents.reduce((s, e) => s + (e.totalWins || 0), 0), bestWins = [...best].reduce((s, e) => s + (e.totalWins || 0), 0);
    return {
        partidas: games.size,
        bajasPorPartida: +(kills / Math.max(1, games.size)).toFixed(1),
        bajasPorJugadorPartida: +(kills / Math.max(1, sim.allPlayers.reduce((s, p) => s + (p.gamesPlayed || 0), 0))).toFixed(2),
        maxBajasJugador: Math.max(...sim.allPlayers.map(p => p.totalKills || 0)),
        duracionMin: +([...games.values()].reduce((s, g) => s + g.end, 0) / Math.max(1, games.size) / 60).toFixed(1),
        nivelVsPuntos: +corr(strong, ppg).toFixed(2),                          // ventaja de los mejores
        puntosTop25VsResto: +(avg(top.slice(0, q)) / Math.max(0.1, avg(top.slice(q)))).toFixed(2),
        victoriasDelTop25: +(bestWins / Math.max(1, wins)).toFixed(2),        // de las victorias, las del mejor 25 %
    };
}

function setup({ duos = false, players = 100, games = 0, noReload = false }) {
    const preset = duos ? 'DUOS_RELOAD_CUP_OPEN' : 'RELOAD_CUP_OPEN';
    const cfg = getPresetConfig(preset, duos ? 24 : 20);
    cfg.reload = !noReload; if (games) cfg.maxGames = games;
    const all = jugadoresDb.getJugadores().filter(p => p && p.stats).slice(0, players);
    if (duos) {
        cfg.isDuos = true;
        cfg.duoPairs = [];
        for (let i = 0; i + 1 < all.length; i += 2) cfg.duoPairs.push({ player1Id: all[i].id, player2Id: all[i + 1].id, spot: all[i].spot });
    }
    return { cfg, all };
}

export async function run(Class, opts) {
    const { cfg, all } = setup(opts);
    const sim = window.createTournamentSim(all.map(d => new Player(d)), cfg, Class);
    sim.reload = !!cfg.reload;
    if (Class === InstantSimulation) sim.play(cfg.maxTime);
    else await sim.run(cfg.maxTime);
    return measure(sim);
}

// Tabla motor real contra instantánea
export async function compare(opts = {}) {
    const real = await run(FastSimulation, opts), fast = await run(InstantSimulation, opts);
    const rows = Object.keys(real).map(k => ({ medida: k, motorReal: real[k], instantanea: fast[k] }));
    console.table(rows);
    return rows;
}
