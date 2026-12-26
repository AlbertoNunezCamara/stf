// Prueba de paridad entre modos (fase 2 del refactor de partidas).
//
// Comprueba que todas las partidas, vengan del modo que vengan (Jugar, torneo, online anfitrión,
// online invitado), reciben la misma configuración: la tormenta y los límites del storm surge salen de
// matchRules.js con el mismo World.worldConfig y el mismo número de jugadores, y que el resultado de una
// simulación no cambia por el modo de creación.
//
// Ejecutar (desde la raíz del repo, sin dependencias):
//     node nuevo_simulador/tests/parity.mjs [segundos=60] [semilla=7]
// Sale con código 1 si algún modo se desvía. No cambia nada del juego ni escribe en disco.
//
// Qué compara:
//   1. Argumentos de createMatch: las claves de cada llamada real (Simulation.js, play/main.js,
//      play/net/Guest.js) leídas del código fuente, frente a las de este script.
//   2. Configuración: STORM_CONFIG (fases, espera, cierre, radio, daño, tipo), límites del surge y
//      duraciones de fase, con el mundo de data/mundo.json (editor) y con la serie (sin editor).
//   3. Simulación: N segundos con reloj falso y Math.random sembrado; resumen de vivos por fase,
//      fase alcanzada y muertes por tormenta / surge. Con la misma semilla, todos los modos deben dar
//      el mismo resumen (si el motor no fuera determinista, saldría distinto también dentro de un modo:
//      se comprueba repitiendo el primero).
//
// Qué NO compara: el modo carrera (js/career.js) no usa Match ni createMatch (simula sus propias
// partidas con otro modelo), así que no entra. El modo online invitado no simula: recibe la partida
// del anfitrión; aquí se compara solo la creación (Guest.js) con los datos serializados como en la red.
// Los modos "online-host" y "jugar" usan la misma llamada (play/main.js); se listan por separado.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const SIM_SECONDS = Number(process.argv[2] || 60);
const SEED = Number(process.argv[3] || 7);
const TICK_MS = 100;           // paso del reloj falso por update()
const N_PLAYERS = 16;          // tamaño del lobby de las pruebas
const jsUrl = (f) => pathToFileURL(path.join(ROOT, 'js', f)).href;

let failures = [];
const fail = (msg) => failures.push(msg);

// ---------------------------------------------------------------- 1. fuentes: claves de createMatch
const CALL_SITES = [
    { file: 'js/Simulation.js', label: 'torneo' },
    { file: 'js/play/main.js', label: 'jugar / online-host' },
    { file: 'js/play/net/Guest.js', label: 'online-guest' },
];
const EXPECTED_KEYS = ['id', 'players', 'allPlayers', 'scoring', 'rebootMode', 'teams', 'onReturnToQueue', 'reload'];

function callSiteKeys(file) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const keys = new Set();
    const re = /createMatch\(\{([^}]*)\}\)/g;   // opciones literales (sin llaves dentro)
    let m, calls = 0;
    while ((m = re.exec(src))) {
        calls++;
        // Separa las propiedades por comas de nivel 0 (las funciones flecha llevan comas entre paréntesis)
        // y toma la clave: «clave: valor» o el nombre suelto («players» = «players: players»).
        let depth = 0, cur = '';
        for (const ch of m[1] + ',') {
            if ('([{'.includes(ch)) depth++;
            if (')]}'.includes(ch)) depth--;
            if (ch === ',' && depth === 0) {
                const seg = cur.trim();
                if (seg) keys.add((seg.match(/^(\w+)/) || [])[1]);
                cur = '';
            } else cur += ch;
        }
    }
    return { keys: [...keys].sort(), calls };
}

const sourceRows = CALL_SITES.map((s) => ({ ...s, ...callSiteKeys(s.file) }));
for (const r of sourceRows) {
    if (!r.calls) fail(`${r.file}: no se encuentra ninguna llamada createMatch({…})`);
    for (const k of r.keys) if (!EXPECTED_KEYS.includes(k)) fail(`${r.file}: clave nueva en createMatch «${k}» (actualiza EXPECTED_KEYS y los modos)`);
}

// ---------------------------------------------------------------- 2. cargar el motor (Node)
// World y las fábricas no necesitan DOM para construir una partida; si algo del navegador hace falta
// durante la simulación, la prueba lo dirá al fallar.
const { World } = await import(jsUrl('World.js'));
const { createMatch } = await import(jsUrl('matchFactory.js'));
const { matchStorm, matchSurgeLimits } = await import(jsUrl('matchRules.js'));
const { getPresetConfig } = await import(jsUrl('tournament-presets.js'));
const { Player } = await import(jsUrl('Player.js'));
const { Team } = await import(jsUrl('Team.js'));

// El motor escribe en el torneo global (`sim` en el navegador: index.html / jugar.html). Aquí basta un
// stub con lo que usa la partida; el registro de muertes y de eventos se descarta.
globalThis.sim = { logGlobal() { }, killLog: [], deathHeatmap: null, activeMatches: [], startTime: 0, tick: 0 };

const mundo = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'mundo.json'), 'utf8'));
const WORLDS = [
    { name: 'editor (mundo.json)', config: mundo.config ?? null },
    { name: 'serie (sin editor)', config: null },
];
const scoring = getPresetConfig('CASH_CUP_OPEN', 16).scoring;

// ---------------------------------------------------------------- 3. modos: opciones como en cada sitio
// Jugadores reales (Player): el motor lee globalPlayer.matchHistory, totalPoints, etc.
function makePlayers(n) {
    return Array.from({ length: n }, (_, i) => new Player({ id: i + 1, nombre: `Jugador ${i + 1}`, microGame: 50, macroGame: 50, gameSens: 50 }));
}
function makeTeams(players) {
    const teams = [];
    for (let i = 0; i + 1 < players.length; i += 2) teams.push(new Team(teams.length + 1, players[i], players[i + 1], null));
    return teams;
}
// Cada modo devuelve las opciones que pasa a createMatch en su sitio del código.
const MODES = [
    { name: 'jugar', site: 'play/main.js', opts: (p) => ({ id: 1, players: p, allPlayers: p, scoring, rebootMode: false, teams: null }) },
    { name: 'jugar (duos)', site: 'play/main.js', opts: (p) => ({ id: 1, players: p, allPlayers: p, scoring, rebootMode: false, teams: makeTeams(p) }) },
    { name: 'torneo', site: 'Simulation.js', opts: (p) => ({ id: 1, players: p, allPlayers: p, scoring, onReturnToQueue: () => { }, rebootMode: false }) },
    { name: 'torneo (duos)', site: 'Simulation.js', opts: (p) => ({ id: 1, players: p, allPlayers: p, scoring, onReturnToQueue: () => { }, rebootMode: false, teams: makeTeams(p) }) },
    { name: 'online-host', site: 'play/main.js (mismo que jugar)', opts: (p) => ({ id: 1, players: p, allPlayers: p, scoring, rebootMode: false, teams: null }) },
    // El invitado recibe el lobby y el scoring del anfitrión por la red: se serializa y vuelve a leer.
    // (Guest.js hace new Player(j) con los datos recibidos: aquí, el mismo viaje por JSON y de vuelta a Player)
    { name: 'online-guest', site: 'play/net/Guest.js', opts: (p) => { const wire = JSON.parse(JSON.stringify(p)).map((j) => new Player({ id: j.id, nombre: j.nombre, microGame: 50, macroGame: 50, gameSens: 50 })); return { id: 1, players: wire, allPlayers: wire, scoring: JSON.parse(JSON.stringify(scoring)), rebootMode: false, teams: null }; } },
];

// Claves que pasa cada modo (para cotejar con el código fuente)
const modeKeys = (mode) => Object.keys(mode.opts(makePlayers(2))).sort();
for (const mode of MODES) {
    const src = sourceRows.find((r) => mode.site.includes(r.file.replace(/^js\//, '')));
    if (!src) { fail(`modo ${mode.name}: no se encuentra su llamada en el código`); continue; }
    const extra = modeKeys(mode).filter((k) => !src.keys.includes(k));
    if (extra.length) fail(`modo ${mode.name}: el código no pasa «${extra.join(', ')}» que el modo sí pasa`);
}

// ---------------------------------------------------------------- 4. configuración por modo
// Una foto de lo que decide la partida: fases de tormenta, límites de surge y duraciones.
function configSnapshot(match) {
    return {
        storm: match.STORM_CONFIG.map((ph) => ({ wait: ph.wait, close: ph.close, radius: ph.radius, dmg: ph.dmg, moveDist: ph.moveDist ?? null, kind: ph.kind, surge: ph.surge })),
        surge: match.surgeLimits.slice(),
        durations: match.STORM_CONFIG.map((ph) => [ph.wait, ph.close]),
        teams: !!match.teamsInMatch,
        reboot: !!match.rebootMode,
        players: match.participants.length,
    };
}
const hash = (obj) => {
    let h = 0x811c9dc5;
    for (const c of JSON.stringify(obj)) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0;
    return h.toString(16).padStart(8, '0');
};

// ---------------------------------------------------------------- 5. simulación con semilla
function mulberry32(a) {
    return function () {
        a |= 0; a = a + 0x6D2B79F5 | 0;
        let t = Math.imul(a ^ a >>> 15, 1 | a);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}
const realRandom = Math.random;
const realNow = Date.now;
let fakeNow = 0;

function simulate(match, seconds) {
    const ticks = Math.round(seconds * 1000 / TICK_MS);
    const deaths = { tormenta: 0, surge: 0 };
    const origStorm = match.processStormDeath.bind(match);
    match.processStormDeath = (victim, msg = null) => {
        if (!match.deadPlayers.includes(victim)) {
            const surge = match.stormSurge?.status === 'ACTIVE' && victim.surgeStatus === 'BELOW';
            deaths[surge ? 'surge' : 'tormenta']++;
        }
        return origStorm(victim, msg);
    };
    const aliveAt = {};
    let lastPhase = match.phaseIndex;
    let maxPhase = match.phaseIndex;
    for (let t = 0; t < ticks && match.phaseIndex !== -1; t++) {
        fakeNow += TICK_MS;
        match.update();
        if (match.phaseIndex !== lastPhase) {
            aliveAt[lastPhase] = match.participants.filter((p) => p.alive).length;
            lastPhase = match.phaseIndex;
        }
        maxPhase = Math.max(maxPhase, match.phaseIndex);
    }
    aliveAt[lastPhase] = match.participants.filter((p) => p.alive).length;
    return { alive: aliveAt, maxPhase, deaths, ended: match.phaseIndex === -1, ticks };
}

function runMode(mode, worldConfig, seconds) {
    World.worldConfig = worldConfig;
    const savedRandom = Math.random;
    Math.random = mulberry32(SEED);
    fakeNow = realNow();
    Date.now = () => fakeNow;
    try {
        const players = makePlayers(N_PLAYERS);
        const opts = mode.opts(players);
        const match = createMatch(opts);
        const cfg = configSnapshot(match);
        match.lastUpdateTime = fakeNow;
        const sim = seconds > 0 ? simulate(match, seconds) : null;
        return { cfg, sim };
    } finally {
        Math.random = savedRandom;
        Date.now = realNow;
    }
}

// ---------------------------------------------------------------- 6. ejecutar y comparar
const rows = [];
for (const world of WORLDS) {
    // Referencia independiente del modo: lo que deben dar matchRules.js directamente.
    const refStorm = matchStorm(world.config?.storm);
    const refSurge = matchSurgeLimits(scoring, N_PLAYERS, false, refStorm.length, world.config?.surge);
    const refCfg = {
        storm: refStorm.map((ph, i) => ({ wait: ph.wait, close: ph.close, radius: ph.radius, dmg: ph.dmg, moveDist: ph.moveDist ?? null, kind: ph.kind, surge: refSurge[Math.min(i, refSurge.length - 1)] })),
        surge: refSurge.slice(),
    };
    const refHash = hash({ storm: refCfg.storm, surge: refCfg.surge });

    let baseline = null;
    for (const mode of MODES) {
        const out = runMode(mode, world.config, 0);
        const cfg = out.cfg;
        const h = hash({ storm: cfg.storm, surge: cfg.surge });
        if (h !== refHash) fail(`[${world.name}] ${mode.name}: STORM_CONFIG/surge no coincide con matchRules.js`);
        if (cfg.players !== N_PLAYERS) fail(`[${world.name}] ${mode.name}: ${cfg.players} participantes, se esperaban ${N_PLAYERS}`);
        if (baseline) {
            const dif = [];
            if (hash(baseline.cfg.storm) !== hash(cfg.storm)) dif.push('tormenta');
            if (hash(baseline.cfg.surge) !== hash(cfg.surge)) dif.push('surge');
            if (dif.length) fail(`[${world.name}] ${mode.name} difiere de ${baseline.mode.name}: ${dif.join(', ')}`);
        } else baseline = { mode, cfg };
        rows.push({ world: world.name, mode: mode.name, site: mode.site, cfgHash: h, phases: cfg.storm.length, surge: cfg.surge.join('/'), teams: cfg.teams, durations: cfg.durations.reduce((s, [w, c]) => s + w + c, 0) });
    }
}

// Simulación: mismo mundo y semilla para todos los modos; repetimos el primero para medir determinismo.
const simRows = [];
if (SIM_SECONDS > 0) {
    for (const mode of MODES) {
        let res;
        try {
            res = runMode(mode, mundo.config ?? null, SIM_SECONDS).sim;
        } catch (e) {
            simRows.push({ mode: mode.name, error: String(e.stack || e).split("\n").slice(0, 3).join(" <- ") });
            fail(`simulación ${mode.name}: ${String(e.message || e).split('\n')[0]}`);
            continue;
        }
        simRows.push({ mode: mode.name, res, sig: hash(res) });
    }
    // Los duos son otro formato (equipos de 2: 8 unidades en vez de 16), así que se comparan entre sí;
    // solo se comparan los modos con la misma estructura de lobby.
    const ok = simRows.filter((r) => r.sig);
    for (const grupo of [false, true]) {
        const same = ok.filter((r) => /duos/.test(r.mode) === grupo);
        const ref = same[0];
        if (!ref) continue;
        for (const r of same.slice(1)) if (r.sig !== ref.sig) fail(`simulación: ${r.mode} da un resultado distinto de ${ref.mode}`);
    }
    if (ok.length) {
        const ref = ok[0];
        const again = runMode(MODES[0], mundo.config ?? null, SIM_SECONDS).sim;
        if (hash(again) !== ref.sig) fail('simulación: el motor no es determinista (repetir "jugar" da otro resultado)');
    }
}

// ---------------------------------------------------------------- 7. salida
const pad = (s, n) => String(s).padEnd(n);
console.log(`\nParidad de partidas — ${N_PLAYERS} jugadores, semilla ${SEED}, simulación ${SIM_SECONDS} s\n`);
console.log('Llamadas createMatch en el código:');
for (const r of sourceRows) console.log(`  ${pad(r.file, 24)} ${r.calls} llamada(s): ${r.keys.join(', ')}`);
console.log('\nConfiguración por modo (hash de tormenta + surge; debe ser igual en cada mundo):');
console.log(`  ${pad('mundo', 22)}${pad('modo', 16)}${pad('sitio', 32)}${pad('fases', 7)}${pad('surge', 36)}${pad('equipos', 9)}config`);
for (const r of rows) console.log(`  ${pad(r.world, 22)}${pad(r.mode, 16)}${pad(r.site, 32)}${pad(r.phases, 7)}${pad(r.surge, 36)}${pad(r.teams ? 'sí' : 'no', 9)}${r.cfgHash}`);
if (simRows.length) {
    console.log(`\nSimulación (mundo editor, ${SIM_SECONDS} s, semilla ${SEED}):`);
    console.log(`  ${pad('modo', 16)}${pad('vivos al entrar en cada fase', 40)}${pad('fase máx.', 11)}${pad('muertes tormenta/surge', 24)}${pad('resumen', 10)}`);
    for (const r of simRows) {
        if (r.error) { console.log(`  ${pad(r.mode, 16)}ERROR: ${r.error}`); continue; }
        const alive = Object.entries(r.res.alive).map(([k, v]) => `F${k}:${v}`).join(' ');
        console.log(`  ${pad(r.mode, 16)}${pad(alive, 40)}${pad(r.res.maxPhase, 11)}${pad(`${r.res.deaths.tormenta}/${r.res.deaths.surge}`, 24)}${r.sig}`);
    }
}
console.log('\nNo comparado: carrera (no usa Match), online invitado (solo recibe la partida; aquí se compara la creación).');
if (failures.length) {
    console.log('\nDIFERENCIAS:');
    for (const f of failures) console.log('  - ' + f);
    process.exitCode = 1;
} else {
    console.log('\nPARIDAD OK: todos los modos reciben la misma configuración y dan el mismo resultado.');
}
