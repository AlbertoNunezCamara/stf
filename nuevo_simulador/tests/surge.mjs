// Prueba del Storm Surge (Match.js): a quién le toca, cuántos son, el número que se ve y el daño.
//     node nuevo_simulador/tests/surge.mjs [casos=3000]
// Sale con código 1 si algo no cuadra. Sin mundo 3D (World sin cargar), como parity.mjs.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const js = (f) => import(pathToFileURL(path.join(ROOT, 'js', f)).href);
await js('World.js');
const { createMatch } = await js('matchFactory.js');
const { getPresetConfig } = await js('tournament-presets.js');
const { Player } = await js('Player.js');
const { Team } = await js('Team.js');
globalThis.sim = { logGlobal() { }, killLog: [], deathHeatmap: null, activeMatches: [], startTime: 0, tick: 0 };
const scoring = getPresetConfig('CASH_CUP_OPEN', 16).scoring;
const N = Number(process.argv[2]) || 3000;

let bad = 0;
const ok = (c, msg) => { if (!c && ++bad <= 15) console.log('  MAL ', msg); };
let now = Date.now();
Date.now = () => now;
const rnd = (n) => Math.floor(Math.random() * n);

function make(duos, limit) {
    const players = Array.from({ length: 16 }, (_, i) => new Player({ id: i + 1, nombre: `J${i + 1}`, microGame: 50, macroGame: 50, gameSens: 50 }));
    const teams = duos ? players.filter((_, i) => i % 2 === 0).map((p, i) => new Team(i + 1, p, players[i * 2 + 1], null)) : null;
    const m = createMatch({ id: 1, players, allPlayers: players, scoring, onReturnToQueue() { }, teams });
    m.participants.forEach(p => { p.inBus = false; p.x = p.y = 50; p.update = () => { }; });
    m.phaseIndex = 2; m.phaseState = 'CLOSING'; m.lastPhaseChange = now; m.lastUpdateTime = now;
    m.STORM_CONFIG.forEach(c => { c.surge = limit; c.dmg = 0; c.wait = c.close = 1e9; });
    m.storm = { ...m.storm, radius: 200, x: 50, y: 50 };
    m.checkCombat = () => { };
    return m;
}
const set = (p, dealt, taken) => { p.damageDealt = dealt - 30; p.damageTaken = taken; };
const step = (m, ms = 50) => { now += ms; m.update(ms); };

console.log('Casos al azar: cuántos caen y qué hay que hacer para salir');
for (let c = 0; c < N; c++) {
    const duos = c % 2 === 1, limit = 4 + rnd(11), m = make(duos, limit);
    // (algunos eliminados: en dúos quedan jugadores sin compañero)
    const dead = m.participants.filter(() => Math.random() < 0.25).slice(0, 10);
    dead.forEach(p => { p.alive = false; m.deadPlayers.push(p); });
    m.alivePlayers = m.participants.filter(p => p.alive);
    m.participants.forEach(p => set(p, Math.random() < 0.3 ? rnd(31) : 31 + rnd(500), rnd(400) + Math.random()));
    m.stormSurge.lastDmgTime = now;   // (sin descarga en este paso)
    const units = () => { const u = new Map(); m.alivePlayers.forEach(p => { const k = duos ? p.team : p.id; u.set(k, [...(u.get(k) || []), p]); }); return [...u.values()]; };
    const all = (u) => duos ? m.participants.filter(p => p.team === u[0].team) : u;
    const dealt = (u) => all(u).reduce((s, p) => s + p.damageDealt + 30, 0);
    step(m);
    const A = m.alivePlayers.length, over = Math.max(0, A - limit), U = units();
    const below = U.filter(u => u[0].surgeStatus === 'BELOW');
    const tag = `${duos ? 'dúos' : 'solos'} vivos ${A} límite ${limit}`;
    if (!over) { ok(!below.length && m.stormSurge.status === 'INACTIVE', `${tag}: no toca surge`); continue; }
    ok(m.stormSurge.status === 'ACTIVE', `${tag}: activo`);
    ok(U.every(u => u.every(p => p.surgeStatus === u[0].surgeStatus)), `${tag}: los dos del dúo, igual`);
    ok(U.every(u => dealt(u) > 30 || u[0].surgeStatus === 'BELOW'), `${tag}: sin 30 de daño, por debajo`);
    const nB = below.reduce((s, u) => s + u.length, 0), lazy = below.filter(u => dealt(u) <= 30).reduce((s, u) => s + u.length, 0);
    ok(nB >= over, `${tag}: por debajo ${nB}, sobran ${over}`);
    // Quien ha hecho sus 30 solo cae si los que no los han hecho no bastan (en dúos, equipos enteros: hasta 1 más)
    ok(nB - lazy <= Math.max(0, over - lazy) + (duos ? 1 : 0), `${tag}: de más (${nB} por debajo, ${lazy} sin sus 30, sobran ${over})`);
    // El número: haciendo ese daño (y una bala más) se sale; con menos, no
    const u = below[rnd(below.length)], p = u[0], need = -p.surgeDiff;
    ok(need >= 1, `${tag}: número ${p.surgeDiff}`);
    if (need > 2) { p.damageDealt += need - 2; step(m); ok(p.surgeStatus === 'BELOW' && -p.surgeDiff <= 3, `${tag}: aún le faltaban 2 y pone ${p.surgeDiff}`); p.damageDealt += 3; } else p.damageDealt += need + 1;
    step(m); ok(p.surgeStatus === 'SAFE', `${tag}: hizo lo que ponía (${need}) y sigue por debajo (${p.surgeDiff})`);
}

console.log('Ejemplos del número (dado, recibido, corte)');
{
    // (corte: el que hay que superar; los demás, iguales a él)
    const m = make(false, 10), p = m.alivePlayers[0];
    for (const [d, r, cut, want] of [[0, 0, 100, -100], [0, 0, 0, -30], [0, 0, 20, -30], [50, 20, 10, 20], [0, 0, -100, -30], [0, 30, 100, -130], [0, 20, 20, -40], [50, 60, 100, -110], [50, 60, -20, 10]]) {
        m.alivePlayers.forEach(q => set(q, 500, 500 - cut));
        set(p, d, r);
        m.applySurgeStatus(6);
        ok(p.surgeDiff === want && (p.surgeStatus === 'BELOW') === want < 0, `dado ${d}, recibido ${r}, corte ${cut}: ${p.surgeDiff}, no ${want}`);
    }
    m.alivePlayers.forEach(q => set(q, 0, 0));
    m.applySurgeStatus(6);
    ok(m.alivePlayers.every(q => q.surgeStatus === 'BELOW' && q.surgeDiff === -30), 'si nadie hace daño, todos por debajo');
}

console.log('Daño: 25 cada 5 s, primero el escudo, y se apaga al llegar al límite');
{
    const m = make(false, 14);
    m.participants.forEach((p, i) => { p.hp = 100; p.shield = 40; set(p, i < 14 ? 100 : 0, 0); });
    const a = m.participants[0], z = m.participants[15], log = [];
    m.stormSurge.lastDmgTime = now;
    for (let i = 0; i < 1300 && z.alive; i++) { const t = z.hp + z.shield; step(m); if (z.hp + z.shield !== t || !z.alive) log.push(i * 0.05); }
    ok(a.hp === 100 && a.shield === 40, 'a salvo no pierde vida');
    ok(log.length === 6 && log.every((t, i) => !i || Math.abs(t - log[i - 1] - 5) < 0.11), `descargas: ${log}`);
    ok(!z.alive && m.alivePlayers.length === 14, `mueren los dos que sobran (quedan ${m.alivePlayers.length})`);
    step(m);
    ok(m.stormSurge.status === 'INACTIVE' && m.alivePlayers.every(p => p.surgeStatus === 'SAFE'), 'se apaga en el límite');
}
{
    const m = make(false, 14); m.phaseState = 'WAITING'; m.stormSurge.lastDmgTime = 0;
    const p = m.participants[0], t = p.hp + p.shield;
    for (let i = 0; i < 200; i++) step(m);
    ok(m.stormSurge.status === 'WARNING' && p.surgeStatus === 'BELOW' && p.hp + p.shield === t, 'en el aviso aún no quita vida');
}
console.log(bad ? `SURGE MAL: ${bad} fallos` : 'SURGE OK');
process.exit(bad ? 1 : 0);
