// Prueba del movimiento: velocidades, estamina, salto esprintando y tormenta cayendo del cielo, en el jugador y en los bots.
//     node nuevo_simulador/tests/movement.mjs
// Sale con código 1 si algo no cuadra. Sin mundo 3D (llano y sin nada en medio).
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const js = (f) => import(pathToFileURL(path.join(ROOT, 'js', f)).href);
globalThis.window = globalThis;
globalThis.requestAnimationFrame = () => 0;
globalThis.sim = { logGlobal() { }, killLog: [], deathHeatmap: null, activeMatches: [], startTime: 0, tick: 0 };
const { World } = await js('World.js');
const { createMatch } = await js('matchFactory.js');
const { getPresetConfig } = await js('tournament-presets.js');
const { Player } = await js('Player.js');
const Human = await js('play/Human.js');
const Stamina = await js('Stamina.js');
World.ready = true;
World.isWalkable = () => true; World.isIndoor = () => false; World.heightAt = () => 0; World.solidSurfaceAt = () => -Infinity;

let bad = 0;
const ok = (c, msg) => { console.log(c ? '  bien ' : '  MAL  ', msg); if (!c) bad++; };
let now = Date.now();
Date.now = () => now;
const players = [1, 2].map(id => new Player({ id, nombre: `J${id}`, microGame: 50, macroGame: 50, gameSens: 50 }));
const m = createMatch({ id: 1, players, allPlayers: players, scoring: getPresetConfig('CASH_CUP_OPEN', 16).scoring, onReturnToQueue() { }, teams: null });
m.phaseIndex = 1;
const [p, bot] = m.participants;
Human.makeHuman(p);
const put = (q) => Object.assign(q, { inBus: false, isFlying: false, x: 20, y: 50, z: 0, _vel: [0, 0] });
put(p);

console.log('Jugador');
const DT = 1 / 60, run = (secs, each = () => { }) => { for (let t = 0; t < secs - 1e-9; t += DT) { now += DT * 1000; const x = p.x; Human.frame(p, m, DT, now); each((p.x - x) / DT * 8, t); } };
p.input = { dx: 1, dy: 0, sprint: false };
let v = 0; run(1, k => { v = k; });
ok(Math.abs(v - 5.48) < 0.03 && Stamina.left(p) === 100, `corriendo: ${v.toFixed(2)} m/s, sin gastar`);
p.input.sprint = true; let secs = 0;
run(1, k => { v = k; if (p.sprinting) secs += DT; });
ok(Math.abs(v - 7.39) < 0.03, `esprintando: ${v.toFixed(2)} m/s`);
run(7, () => { if (p.sprinting) secs += DT; });
ok(Math.abs(secs - 6.67) < 0.1, `la barra da para ${secs.toFixed(2)} s`);
p.input.sprint = false; run(6.3); ok(Stamina.left(p) === 100, 'y se rellena en unos 6 s');
const jump = (sprint) => {
    p.input.sprint = sprint; run(0.5); p.input.jump = true; let h = 0; run(1.2, () => { h = Math.max(h, p.z); }); return h;
};
const a = jump(false), b = jump(true);
ok(Math.abs(a - 1.8) < 0.1 && b > a * 1.25, `salto: ${a.toFixed(2)} m corriendo y ${b.toFixed(2)} m esprintando`);

console.log('Bots');
put(bot); Stamina.reset(bot); bot.sprint = true;
const speed = () => bot.getSpeed(null, [], {}) * 20 * 8;
ok(Math.abs(speed() - 7.39) < 0.01, 'esprintan a 7,39 m/s');
let t = 0; while (Stamina.ready(bot) && t < 20) { Stamina.tick(bot, true, 0.05); t += 0.05; }
ok(Math.abs(t - 6.67) < 0.1 && Math.abs(speed() - 5.48) < 0.01, `a los ${t.toFixed(2)} s se cansan y van a 5,48`);

console.log('Tormenta cayendo del cielo');
const S = { x: 80, y: 50, radius: 10, targetX: 80, targetY: 50, targetRadius: 10, dmgConfig: 5 };
for (const [q, name] of [[p, 'jugador'], [bot, 'bot']]) {
    Object.assign(q, { isFlying: true, airZ: 400, hp: 100, shield: 0, x: 20, y: 50, z: null, _airV: null, finalTargetX: 20, finalTargetY: 50, _landingSnapped: true, stormDamageTimer: 1 });
    q._frameAt = 0;
    const hit = (secs, storm) => { for (let k = 0; k < secs * 20; k++) { now += 50; if (q === p) Human.tick(p, m, 0.05, now, storm, m.bus); else bot.updatePosition(0.05, 'x', storm, m.participants, m.bus, m.chests, { match: m }); } };
    try { hit(3.02, S); } catch (e) { console.log(e); }
    ok(q.hp <= 90 && q.hp >= 80 && q.isFlying, `${name}: ${100 - q.hp} de daño en 3 s`);
    const h = q.hp; hit(2, { ...S, x: 20 }); ok(q.hp === h, `${name}: dentro de la zona, nada`);
}
console.log(bad ? `MOVIMIENTO MAL: ${bad}` : 'MOVIMIENTO OK');
process.exit(bad ? 1 : 0);
