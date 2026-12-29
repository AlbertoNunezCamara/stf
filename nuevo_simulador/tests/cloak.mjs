// Prueba de la bruma de bolsillo (Cloak.js) y del reparto por rareza de los consumibles de los cofres.
//     node nuevo_simulador/tests/cloak.mjs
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
const Cloak = await js('Cloak.js');
const Loot = await js('Loot.js');
const { ITEMS } = await js('constants_utils.js');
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

console.log('Cofres');
const N = 60000, seen = {};
for (let i = 0; i < N; i++) { const r = ITEMS[Loot.rollItem()].rarity; seen[r] = (seen[r] || 0) + 1; }
for (const [r, want] of Object.entries({ LEGENDARIO: 0, EPICO: 20, SUPERESPECIAL: 30, ESPECIAL: 35, COMUN: 15 }))
    ok(Math.abs((seen[r] || 0) / N * 100 - want) < 1, `${r}: ${((seen[r] || 0) / N * 100).toFixed(1)} %`);

World.hasLineOfSight = () => true;
put(bot); bot.x = 23;
for (const [q, foe, name] of [[p, bot, 'jugador'], [bot, p, 'bot']]) {
    console.log('Bruma: ' + name);
    Cloak.reveal(foe);
    const see = () => m.sightBetween(foe, q, now).visible;
    q.inventory = { rifle: { type: 'RIFLE', rarity: 'COMUN', mag: 30 }, shotgun: null, slot3: { key: 'CLOAK', count: 5 }, slot4: null, slot5: null };
    const use = () => {
        now += 3000;
        if (q !== p) return Cloak.use(q, now);
        Human.selectSlot(p, 'slot3'); now += 300; Human.primary(m, p, { o: [160, 1.6, 400], d: [1, 0, 0] }, now); return Cloak.left(p, now) > 0;
    };
    ok(see(), 'antes se le ve');
    ok(use() && !see() && q.inventory.slot3.count === 4, 'la usa: el rival no le ve y quedan 4');
    ok(m.sightBetween(q, foe, now).visible, 'pero él sí ve al rival');
    now += 9900; ok(!see(), 'a los 9,9 s sigue invisible'); now += 200; ok(see(), 'a los 10 s se acaba');
    use(); now += 100; q.lastShotTime = now; ok(see(), 'disparando se quita');
    use(); now += 100; q.takeDamage(1, true); ok(!see(), 'la tormenta no la quita');
    m.applyHit(foe, q, 5, 3, 'x', now); ok(see(), 'si le dan se quita');
    use(); now += 100; m.applyHit(q, foe, 5, 3, 'x', now); ok(see(), 'pegando con el pico también');
    use(); ok(!q.inventory.slot3, 'cinco usos y se acaba'); q.team = foe.team = 7; ok(see(), 'su compañero sí le ve'); q.team = foe.team = null;
}
// Un bot muy bueno al lado de un invisible, muchas veces: solo se entera por los pasos, y agachado ni eso
console.log('Lo que detecta un bot');
{
    const Brain = await js('ai/Brain.js');
    p.isHuman = true; put(p); put(bot); bot.isHuman = false; bot.x = p.x + 1.2; bot.y = p.y; bot.yaw = Math.PI;
    for (const k in bot.stats) if (typeof bot.stats[k] === 'number') bot.stats[k] = 99;
    m.alivePlayers = [p, bot]; m.noises = []; p.lastShotTime = p.lastAttackerTime = 0; p.airborne = p.isHealing = p.isFarming = false; p._swingAt = 0;
    const by = (o) => {
        const got = new Set();
        for (let i = 0; i < 300; i++) {
            now += 200; bot.brain = null; bot.lastThreat = null;
            Object.assign(p, { crouched: false, crouch: false, vx: 0, vy: 0, cloakAt: 0 }, o, o.cloaked ? { cloakAt: now - 100 } : {});
            Brain.perceive(m, bot, now);
            const r = bot.brain && bot.brain.mem.get(p.id); if (r) got.add(r.by);
        }
        return [...got].join(', ');
    };
    let r;
    ok(by({}).includes('vista'), 'a quien no es invisible, le ve');
    ok((r = by({ cloaked: true })) === '', `invisible y quieto: nada (${r})`);
    ok((r = by({ cloaked: true, vx: 0.04 })) === 'pasos', `invisible y andando: solo los pasos (${r})`);
    ok((r = by({ cloaked: true, vx: 0.02, crouched: true })) === '', `invisible y agachado: nada (${r})`);
    ok((r = by({ cloaked: true, vx: 0.02, crouch: true })) === '', `lo mismo si el invisible es un bot (${r})`);
}
console.log(bad ? `BRUMA MAL: ${bad}` : 'BRUMA OK');
process.exit(bad ? 1 : 0);
