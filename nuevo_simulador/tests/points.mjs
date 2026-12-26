// Emparejamiento por puntos de los open (js/pointsQueue.js): juega torneos con la simulación instantánea, con y sin
// él, y compara las esperas en cola y lo parejas que salen las partidas.
//     node nuevo_simulador/tests/points.mjs [torneos=4] [espera máxima en s, varias separadas por comas] [FORMATO:jugadores,...]
// Sale con código 1 si algo no cuadra (partidas a medias, alguien repetido, esperas pasadas de tope).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const js = (f) => import(pathToFileURL(path.join(ROOT, 'js', f)).href);
const RUNS = Number(process.argv[2] || 4), HOLDS = (process.argv[3] || '40').split(',').map(Number);
const { World } = await js('World.js');
const { InstantSimulation } = await js('fast/InstantTournament.js');
const { Player } = await js('Player.js');
const { Team } = await js('Team.js');
const { getPresetConfig } = await js('tournament-presets.js');
const { JUGADORES } = await js('constants_utils.js');
const { POINTS_QUEUE } = await js('pointsQueue.js');
World.worldConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'mundo.json'), 'utf8')).config ?? null;
globalThis.document = { getElementById: () => null };   // (la cola mira la cuenta atrás de la pantalla)

const avg = (a) => a.reduce((s, x) => s + x, 0) / (a.length || 1);
const pct = (a, q) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(q * a.length))] ?? 0;
const bad = new Set();

function play(preset, units, hold, mins, closed = false) {
    const cfg = getPresetConfig(preset, 20), duos = cfg.isDuos, n = duos ? units * 2 : units;
    const ps = Array.from({ length: n }, (_, i) => new Player({ ...JUGADORES[i % JUGADORES.length], id: i + 1 }));
    const teams = duos ? Array.from({ length: units }, (_, i) => new Team(i + 1, ps[2 * i], ps[2 * i + 1], null)) : [];
    const s = new InstantSimulation(ps, cfg.maxGames, cfg.scoring, 20, false, duos, teams);
    s.lobbyType = closed || hold === null ? 'closed' : 'open'; s.reload = cfg.reload; s.logGlobal = () => { };
    POINTS_QUEUE.HOLD_MS = (hold || 0) * 1000; if (process.env.MORE) POINTS_QUEUE.MORE_MS = process.env.MORE * 1000;
    const since = new Map(), waits = [], spread = [], all = duos ? teams : ps, size = duos ? 10 : 20;
    let waved = 0, total = 0;
    const back = s._backToQueue.bind(s), create = s.createMatch.bind(s);
    s._backToQueue = (e, i) => { back(e, i); if (s.queue.includes(e)) since.set(e, s.vt); };
    let full = null;
    const tick = s.tryCreateMatch.bind(s);
    s.tryCreateMatch = (t) => { if (s.queue.length < size || t >= s.maxTime) full = null; else full ??= s.vt; tick(t); if (s.queue.length < size) full = null; else if (full !== null && s.lobbyType === 'open' && s.vt - full > (hold || 0) * 1000 + 1500) bad.add(`${preset}: la cola aguanta más del tope`); };
    s.createMatch = () => {
        full = null;
        const lobby = s.queue.slice(0, size), wave = s._wave > 0 || s._inWave;
        s._inWave = s._wave > 0;
        lobby.forEach(e => { if (since.has(e)) waits.push((s.vt - since.get(e)) / 1000); since.delete(e); });
        if (new Set(lobby).size !== lobby.length) bad.add(`${preset}: alguien repetido en una partida`);
        if (lobby.length < Math.min(size, units)) bad.add(`${preset}: partida con ${lobby.length}`);
        if (s.vt - s.startTime > 60000) {
            // cuánto se separan en la clasificación (0 = seguidos, 1 = de punta a punta) los de una misma partida
            const order = [...all].sort((a, b) => b.totalPoints - a.totalPoints), pos = lobby.map(e => order.indexOf(e) / units);
            const m = avg(pos); spread.push(Math.sqrt(avg(pos.map(x => (x - m) ** 2))));
            total++; if (wave) waved++;
        }
        create();
    };
    s.play(mins);
    const g = all.map(e => e.gamesPlayed);
    return { waits, spread, waved, total, games: avg(g), min: Math.min(...g), mins: s.elapsedMs() / 60000 };
}

const CASES = (process.argv[4] || 'SOLO_CASH_CUP_OPEN:100,RELOAD_CUP:100,DUOS_RELOAD_CUP:50').split(',').map(c => [c.split(':')[0], Number(c.split(':')[1])]);
for (const [preset, units] of CASES) {
    console.log(`\n${preset}, ${units} ${preset.startsWith('DUOS') ? 'dúos' : 'jugadores'}, 1 h`);
    for (const hold of [null, ...HOLDS]) {
        const r = Array.from({ length: RUNS }, () => play(preset, units, hold, 60));
        const w = r.flatMap(x => x.waits), all = (k) => r.reduce((s, x) => s + x[k], 0);
        console.log(`  ${hold === null ? 'como antes ' : `tope ${String(hold).padStart(2)} s `}  espera media ${avg(w).toFixed(0).padStart(3)} s · p90 ${pct(w, 0.9).toFixed(0).padStart(3)} · máx ${Math.max(...w).toFixed(0).padStart(3)}  |  por puntos ${(100 * all('waved') / all('total')).toFixed(0).padStart(3)} %  |  separación ${avg(r.flatMap(x => x.spread)).toFixed(3)}  |  partidas por cabeza ${avg(r.map(x => x.games)).toFixed(2)}`);
    }
}
if (bad.size) { console.log('\nMAL:\n  ' + [...bad].join('\n  ')); process.exit(1); }
console.log('\nPUNTOS OK');
