// Prueba del modo Reload (js/Reload.js): reglas sueltas y partidas enteras, en solos y en dúos.
//     node nuevo_simulador/tests/reload.mjs [partidas=6]
// Sale con código 1 si algo no cuadra. Sin mundo 3D (World sin cargar), como parity.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const js = (f) => import(pathToFileURL(path.join(ROOT, 'js', f)).href);
const { World } = await js('World.js');
const { createMatch } = await js('matchFactory.js');
const { getPresetConfig } = await js('tournament-presets.js');
const { Player } = await js('Player.js');
const { Team } = await js('Team.js');
const Reload = await js('Reload.js');
const { unitsLeft } = await js('reloadRules.js');
globalThis.sim = { logGlobal() { }, killLog: [], deathHeatmap: null, activeMatches: [], startTime: 0, tick: 0 };
World.worldConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'mundo.json'), 'utf8')).config ?? null;
const scoring = getPresetConfig('CASH_CUP_OPEN', 16).scoring;

let bad = 0;
const ok = (c, msg) => { if (!c) { bad++; console.log('  MAL ', msg); } };
let now = Date.now();
Date.now = () => now;

function make(duos, n = 16) {
    const players = Array.from({ length: n }, (_, i) => new Player({ id: i + 1, nombre: `J${i + 1}`, microGame: 50, macroGame: 50, gameSens: 50 }));
    const teams = duos ? players.filter((_, i) => i % 2 === 0).map((p, i) => new Team(i + 1, p, players[i * 2 + 1], null)) : null;
    const back = [];
    const m = createMatch({ id: 1, players, allPlayers: players, scoring, onReturnToQueue: (e) => back.push(e), teams, reload: true });
    m.lastUpdateTime = now;
    m.participants.forEach(p => { p.inBus = false; });   // (en el suelo ya)
    return { m, P: m.participants, players, teams, back };
}
const wait = (m, s) => Reload.tick(m, s);
const toPhase = (m, i) => { while (m.phaseIndex < i) m.goToNextPhase(); };

const CUT = World.worldConfig.reload?.cutPhase ?? 5;   // (la que tenga puesta el mapa)
// Llega el corte: al empezar la fase o, si el mapa lo pide así, cuando su zona empieza a cerrarse
const toCut = (m) => {
    m.goToNextPhase();
    if (!m.reload.rules.cutClosing) return;
    ok(!m.reload.off, 'durante la espera de esa fase aún se reaparece');
    m.phaseState = 'CLOSING'; Reload.onPhase(m);
};
console.log('Reglas en solos');
{
    const { m, P } = make(false), [a, b, c, d] = P;
    ok(m.reload.cutPhase === CUT, `corte en la fase ${m.reload.cutPhase}, no en la ${CUT}`);
    ok(a.gliderAt === 30, 'altura del ala');
    b.inventory.rifle = { type: 'RIFLE', rarity: 'EPICO' };
    m.processKill(a, b, 'x');
    ok(b.respawn && !b.alive && b.lives === 1 && a.kills === 1, 'primera muerte: espera y gasta vida');
    ok(!m.deadPlayers.includes(b) && !m.alivePlayers.includes(b) && m.aliveTeamsUnits() === 16, 'quien espera no está vivo ni eliminado');
    ok(unitsLeft(m) === 16, 'si va a volver, no sube el puesto de nadie');
    m.processKill(a, b, 'x');
    ok(a.kills === 1 && b.lives === 1, 'no se le puede matar mientras espera');
    wait(m, 4.9); ok(b.respawn, 'a los 4,9 s aún espera');
    const from = { x: b.respawn.x, y: b.respawn.y };
    wait(m, 0.2); ok(b.alive && b.isFlying && b.airZ === 420 && b.hp === 100 && b.shield === 0, 'vuelve cayendo');
    ok(Math.hypot(b.x - from.x, b.y - from.y) * 8 >= 100, 'a 100 m o más');
    ok(b.materials.wood === 100 && b.materials.stone === 0 && b.inventory.rifle.rarity === 'COMUN' && !b.inventory.shotgun && b._ammo.RIFLE + b.ammoReserve.RIFLE === 80, 'botín de la fase 0');
    ok(a.lives === 2 && !a.lifeGain, 'con todas las vidas, una baja no suma');
    m.processKill(b, c, 'x'); ok(b.lives === 2 && b.lifeGain && c.lives === 1, 'una baja devuelve una vida');
    wait(m, 5); b.lives = 1; c.lives = 2;
    toPhase(m, 2);
    m.processStormDeath(b); wait(m, 5);
    ok(b.alive && b.lives === 0 && b.materials.wood === 150 && b.inventory.shotgun.rarity === 'ESPECIAL' && b.ammoReserve.SHOTGUN + b._ammo.SHOTGUN === 20 && b.inventory.slot3.count === 3, 'botín de la fase 2');
    const games = b.globalPlayer.gamesPlayed;
    m.processKill(a, b, 'x');
    ok(!b.respawn && m.deadPlayers.includes(b) && a.kills === 2 && b.globalPlayer.gamesPlayed === games + 1 && b.globalPlayer.matchHistory[0].rank === 16, 'tercera muerte: eliminado (puesto 16)');
    ok(unitsLeft(m) === 15, 'eliminado del todo: ahora sí, top 15');
    toPhase(m, CUT - 1);
    m.processKill(a, c, 'x');
    toCut(m);
    ok(m.reload.off && a.extraShield === 100 && a.lives === 0 && c.extraShield === 50 && !b.extraShield, 'corte: vidas a escudo extra');
    wait(m, 5); ok(c.alive && c.extraShield === 50 && c.inventory.slot4?.key === 'CHUG_SPLASH' && c.inventory.rifle.rarity === 'SUPERESPECIAL', 'quien esperaba en el corte vuelve, con su escudo');
    a.shield = 50; a.takeDamage(20, true);
    ok(a.extraShield === 100 && a.hp === 80, 'la tormenta ignora el extra');
    a.takeDamage(120);
    ok(a.extraShield === 0 && a.shield === 30 && a.hp === 80, 'el extra va primero');
    m.processKill(a, d, 'x'); ok(a.lives === 0, 'tras el corte las bajas no dan vidas'); ok(!d.respawn && m.deadPlayers.includes(d), 'tras el corte no se vuelve');
}

console.log('Reglas en dúos');
{
    const { m, P } = make(true), [a, a2, b, b2, c, c2] = P;
    m.knockPlayer(b, a); ok(b.isKnocked && Reload.canFinishSelf(m, b), 'derribado: puede rematarse');
    ok(Reload.finishSelf(m, b) && b.respawn && a.kills === 1, 'se remata: la baja, de quien le derribó');
    wait(m, 14.9); ok(b.respawn, 'dúos: 15 s');
    b2.x = 40; b2.y = 40;
    wait(m, 0.2); ok(b.alive && b.lives === 0 && Math.hypot(b.x - b2.x, b.y - b2.y) * 8 <= 41, 'vuelve cerca del compañero');
    m.processKill(c, a, 'x');
    const L0 = a.respawn.left;
    m.knockPlayer(c, a2); ok(a.respawn.left === L0 - 2000, 'derribar: -2');
    m.processKill(a2, c, 'Remate'); ok(a.respawn.left === L0 - 5000, 'eliminar: -3');
    ok(c.respawn && unitsLeft(m) === 8, 'c espera: siguen los 8 dúos');
    a2.targetChest = { x: 1, y: 1, opened: false }; m.finishOpeningChest(a2);
    ok(a.respawn.left === L0 - 7000, 'cofre: -2');
    m.processKill(a2, c2, 'x');
    ok(a.respawn.left === L0 - 15000 && a.respawn.cuts.length === 5, `dúo entero: -3 y -5 (${a.respawn.left - L0})`);
    ok(!c.respawn && m.deadPlayers.includes(c) && m.deadPlayers.includes(c2) && c.globalPlayer.gamesPlayed === 1 && c2.teamRef.matchHistory[0].rank === 8 && unitsLeft(m) === 7, 'caen los dos: eliminados, top 7');
    wait(m, 0.05); ok(a.alive, 'vuelve antes');
    toPhase(m, CUT - 1); m.processKill(b, a, 'x'); ok(a.respawn, 'espera antes del corte');
    toCut(m); ok(!a.respawn && m.deadPlayers.includes(a) && a2.alive && !a2.extraShield, 'corte: quien espera, fuera; sin escudo extra');
    ok(!m.rebootVans.length, 'sin Reboot Vans');
}

console.log('Surge volando');
{
    const { m, P } = make(false), [a, b, c] = P;
    m.checkCombat = () => { }; P.forEach(p => { p.update = () => { }; p.x = p.y = 50; p.shield = 0; p.damageDealt = 500; });
    m.phaseIndex = 2; m.phaseState = 'CLOSING'; m.lastPhaseChange = now;
    m.STORM_CONFIG.forEach(f => { f.surge = 14; f.dmg = 0; f.wait = f.close = 1e9; });
    m.storm = { ...m.storm, radius: 200, x: 50, y: 50 };
    m.processKill(c, b, 'x'); wait(m, 5); ok(b.isFlying && b.hp === 100, 'b vuelve cayendo');
    const hit = () => { m.stormSurge.lastDmgTime = 0; now += 50; m.lastUpdateTime = now - 50; m._update(); };
    P.forEach(p => { p.damageDealt = 500; }); a.damageDealt = b.damageDealt = -30; b.airZ = 300;
    hit(); ok(a.hp === 75 && b.isFlying && b.hp === 75, `surge: en el suelo ${a.hp}, volando ${b.hp}`);
    b.hp = 20; hit(); hit(); ok(!b.alive, 'y volando también mata');
}

// Volver con la zona moviéndose: ni al salir, ni cayendo, ni al llegar al suelo se está en la tormenta
console.log('Dónde se vuelve');
for (const duos of [false, true]) {
    let n = 0, out = 0, near = 0;
    for (let k = 0; k < 40; k++) {
        const { m, P } = make(duos), T = Reload.fallSeconds(m.reload.rules.glider) + 2;
        for (let i = 1; i <= CUT; i++) {
            m.goToNextPhase();
            const C = m.STORM_CONFIG[i], s = m.storm;
            for (const f of [0, 0.3, 0.7, 1]) {   // (parte de la espera y del cierre que ha pasado)
                for (const closing of [false, true]) {
                    if (closing && i === CUT && f > 0.15) continue;   // (después del corte ya solo vuelven los que esperaban)
                    m.phaseState = closing ? 'CLOSING' : 'WAITING'; m.lastPhaseChange = now - f * (closing ? C.close : C.wait);
                    const z0 = Reload.zoneIn(m, 0, now), p = P[(k * 7 + i) % P.length], a = Math.random() * 6.283, q = z0.r * Math.sqrt(Math.random());
                    p.respawn = { x: z0.x + Math.cos(a) * q, y: z0.y + Math.sin(a) * q };
                    if (duos) { p.teammate.x = p.respawn.x; p.teammate.y = p.respawn.y; }
                    const at = Reload.spawnPoint(m, p);
                    n++;
                    for (let t = 0; t <= T; t += T / 8) { const z = Reload.zoneIn(m, t, now); if (Math.hypot(at.x - z.x, at.y - z.y) > z.r + 0.01) { out++; break; } }
                    if (!duos && i < 5 && Math.hypot(at.x - p.respawn.x, at.y - p.respawn.y) * 8 < m.reload.rules.solo.minDist) near++;
                    p.respawn = null;
                }
            }
            Object.assign(s, { x: s.targetX, y: s.targetY, radius: s.targetRadius });
        }
    }
    console.log(`  ${duos ? 'dúos' : 'solos'}: ${n} puntos, ${out} con tormenta en algún momento de la caída, ${near} demasiado cerca de la muerte`);
    ok(!out, 'se vuelve a la tormenta'); ok(near <= n * 0.02, 'se vuelve demasiado cerca');
}

console.log('Partidas enteras');
const N = Number(process.argv[2] || 6);
for (const duos of [false, true]) for (let k = 0; k < N; k++) {
    const { m, P, players, teams, back } = make(duos);
    P.forEach(p => { p.inBus = true; });
    let errs = 0, t = 0;
    const err = console.error;
    for (; t < 9 * 60000 && m.phaseIndex !== -1; t += 50) {
        now += 50;
        try { m._update(); } catch (e) { if (!errs++) console.log(e.stack.split('\n').slice(0, 4).join('\n')); }
        for (const p of P) if (p.respawnedAt === now && m.reload.off === false) {
            const z = Reload.zoneIn(m, Reload.fallSeconds(m.reload.rules.glider) + 2, now);   // (cuando toque el suelo, como spawnPoint)
            if (Math.hypot(p.x - z.x, p.y - z.y) > z.r + 0.01) ok(false, `vuelve fuera de zona (fase ${m.phaseIndex})`);
            if (Math.hypot(p.x - m.storm.x, p.y - m.storm.y) > m.storm.radius + 0.01) ok(false, `vuelve dentro de la tormenta (fase ${m.phaseIndex})`);
        }
    }
    console.error = err;
    const name = `${duos ? 'dúos' : 'solos'} ${k + 1}`;
    const deaths = P.reduce((s, p) => s + (p.reloadDeaths || 0), 0);
    ok(!errs, `${name}: ${errs} errores`);
    ok(m.phaseIndex === -1, `${name}: no acaba`);
    const units = duos ? teams : players;
    ok(units.every(u => u.matchHistory.length === 1), `${name}: cada uno, un resultado`);
    ok(players.every(p => p.gamesPlayed === 1), `${name}: una partida jugada cada uno (${players.map(p => p.gamesPlayed)})`);
    ok(new Set(back).size === units.length, `${name}: vuelven a la cola ${back.length}`);
    ok(units.filter(u => u.matchHistory[0].rank === 1).length === 1, `${name}: un ganador`);
    console.log(`  ${name}: ${(t / 60000).toFixed(1)} min, ${deaths} reapariciones, ${P.reduce((s, p) => s + p.kills, 0)} bajas`);
}
console.log(bad ? `RELOAD: ${bad} fallos` : 'RELOAD OK');
process.exit(bad ? 1 : 0);
