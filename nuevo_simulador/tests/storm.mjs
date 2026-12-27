// Prueba del cierre final de la tormenta: cuando acaba, todo es tormenta, también el centro exacto.
//     node nuevo_simulador/tests/storm.mjs
// Sale con código 1 si algo no cuadra. Sin mundo 3D, como surge.mjs.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const js = (f) => import(pathToFileURL(path.join(ROOT, 'js', f)).href);
const { World } = await js('World.js');
Object.assign(World, { heightAt: () => 0, _groundAt: () => 0, isWalkable: () => true, isIndoor: () => false });   // (llano)
const { createMatch } = await js('matchFactory.js');
const { getPresetConfig } = await js('tournament-presets.js');
const { Player } = await js('Player.js');
const { stormClosed } = await js('stormConfig.js');
const Human = await js('play/Human.js');
globalThis.sim = { logGlobal() { }, killLog: [], deathHeatmap: null, activeMatches: [], startTime: 0, tick: 0 };

let bad = 0, now = Date.now();
Date.now = () => now;
const ok = (c, msg) => { console.log(c ? '  bien ' : '  MAL  ', msg); if (!c) bad++; };
for (const reload of [false, true]) for (const human of [false, true]) {
    const players = Array.from({ length: 4 }, (_, i) => new Player({ id: i + 1, nombre: `J${i + 1}`, microGame: 50, macroGame: 50, gameSens: 50 }));
    const m = createMatch({ id: 1, players, allPlayers: players, scoring: getPresetConfig('CASH_CUP_OPEN', 16).scoring, onReturnToQueue() { }, teams: null, reload });
    m.checkCombat = () => { };
    m.STORM_CONFIG.forEach(c => { c.surge = 99; });
    const p = m.participants[0], last = m.STORM_CONFIG.length - 1;
    if (human) Human.makeHuman(p);
    m.participants.forEach(q => { Object.assign(q, { inBus: false, isFlying: false, hp: 100 }); if (q !== p) q.takeDamage = () => { }; });
    m.phaseIndex = last; m.phaseState = 'CLOSING'; m.lastPhaseChange = m.lastUpdateTime = now;
    Object.assign(m.storm, { prevRadius: 2, radius: 2, targetRadius: 0, prevX: 50, prevY: 50, x: 50, y: 50, targetX: 50, targetY: 50 });
    const hit = [], hurt = p.takeDamage; p.takeDamage = (d) => { hit.push(d); };
    const run = (ms) => { for (let t = 0; t < ms; t += 50) { now += 50; for (const q of m.participants) { q.x = q.y = 50; q.vx = q.vy = 0; q.hp = 100; } m.update(50); } };
    const who = `${reload ? 'Reload' : 'Normal'}, ${human ? 'jugador' : 'bot'}`;
    run(m.STORM_CONFIG[last].close - 500);
    ok(!stormClosed(m.storm) && !hit.length, `${who}: mientras se cierra, el centro sigue a salvo`);
    run(4000);
    ok(stormClosed(m.storm), `${who}: al acabar queda cerrada del todo`);
    ok(hit.length >= 2 && p.inStorm, `${who}: y en el centro exacto quita vida (${hit.length} golpes)`);
}
console.log(bad ? `TORMENTA MAL: ${bad}` : 'TORMENTA OK');
process.exit(bad ? 1 : 0);
