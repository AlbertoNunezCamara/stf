// Prueba del online: lo que cambia en la partida del anfitrión tiene que verlo el invitado (js/play/net/).
//     node nuevo_simulador/tests/net.mjs
// Sale con código 1 si algo no llega. Sin mundo 3D: un HostSession y un GuestSession de verdad, unidos por
// un canal de mentira, con el reloj del invitado 5 s adelantado.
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
const { HostSession, GUEST_ID, GUEST_IDS } = await js('play/net/Host.js');
const { GuestSession } = await js('play/net/Guest.js');
const V = await js('vigias.js');
World.ready = true;

let bad = 0;
const ok = (c, msg) => { console.log(c ? '  bien ' : '  MAL  ', msg); if (!c) bad++; };
const OFF = 5000;   // ms que va adelantado el reloj del invitado

function play(reload) {
    console.log(reload ? 'Partida Reload' : 'Partida normal');
    const players = [1, 2, 3, GUEST_ID].map(id => new Player({ id, nombre: `J${id}`, microGame: 50, macroGame: 50, gameSens: 50 }));
    const m = createMatch({ id: 1, players, allPlayers: players, scoring: getPresetConfig('CASH_CUP_OPEN', 16).scoring, onReturnToQueue() { }, teams: null, reload });
    // Canal: todo pasa por JSON, como en la red
    const ends = [{}, {}];
    const link = (i) => ({ onMessage: (f) => { ends[i].f = f; }, onClose() { }, close() { }, bufferedAmount: 0, send: (o) => { const s = JSON.stringify(o); ends[1 - i].f?.(JSON.parse(s)); } });
    const host = new HostSession(link(0)), guest = new GuestSession(link(1));
    guest.pong = () => { };
    host.begin(m);
    guest.off = OFF;
    const g = guest.match;

    // Vigía de tormentas: el jugador 1 lo lee
    m.phaseIndex = 1;
    const p = m.participants[0], v = m.vigias[0], gv = () => g.vigias.find(o => o.id === v.id);
    Object.assign(p, { alive: true, inBus: false, isFlying: false, x: v.x, y: v.y });
    host.tick(true);
    ok(V.vigiaFree(gv()), 'el barómetro empieza libre');
    const t0 = Date.now();
    ok(V.startVigia(m, p, v, t0), 'el anfitrión empieza a leerlo');
    host.tick(true);
    ok(guest.byId.get('1').vigia?.id === v.id, 'el invitado ve que lo están leyendo');
    V.tickVigias(m, t0 + V.USE_MS);
    host.tick(true);
    ok(gv().usedBy === 1 && !V.vigiaFree(gv()), 'el invitado lo ve cogido (torre girando y gris en el mapa)');
    ok(gv().usedAt === v.usedAt + OFF, 'la hora llega en el reloj del invitado');
    ok(g.vigias.filter(V.vigiaFree).length === 2, 'los otros dos siguen libres');

    // Disparos y ruidos de los demás
    m.bullets.push({ x: 1, y: 2, t: t0 }); m.noises.push({ x: 1, y: 2, t: t0, id: 1, kind: 'shot' });
    host.tick(true);
    ok(g.bullets.length === m.bullets.length && g.bullets.length > 0, 'llegan las balas de los demás');
    ok(g.noises.length === m.noises.length && g.noises.length > 0, 'llegan los ruidos de los demás');
    if (reload) { m.reload.off = true; host.tick(true); ok(g.reload.off === true, 'llega que ya no se reaparece'); }
    guest.stopLoops();
}

// Sala de 4: tres invitados en la misma partida; uno se atasca y se pone al día; al acabar, todos lo saben
function room() {
    console.log('Sala con tres invitados');
    const players = [1, 2, 3, ...GUEST_IDS].map(id => new Player({ id, nombre: `J${id}`, microGame: 50, macroGame: 50, gameSens: 50 }));
    const m = createMatch({ id: 2, players, allPlayers: players, scoring: getPresetConfig('CASH_CUP_OPEN', 16).scoring, onReturnToQueue() { }, teams: null, reload: false });
    const all = GUEST_IDS.map(pid => {
        const ends = [{}, {}];
        const link = (i) => ({ onMessage: (f) => { ends[i].f = f; }, onClose() { }, close() { }, bufferedAmount: 0, send: (o) => { const s = JSON.stringify(o); ends[1 - i].f?.(JSON.parse(s)); } });
        const l = link(0), host = new HostSession(l, { pid }), guest = new GuestSession(link(1));
        guest.pong = () => { };
        host.begin(m);
        return { pid, l, host, guest };
    });
    const tick = () => all.forEach((h, i) => h.host.tick(i === 0));
    const hp = (h) => h.guest.byId.get('1').hp, p = m.participants[0];
    ok(all.every(h => h.guest.me.id === h.pid), 'cada uno lleva a su jugador');
    p.hp = 61; tick();
    ok(all.every(h => hp(h) === 61), 'un cambio llega a los tres');
    all[1].l.bufferedAmount = 1e9;
    p.hp = 47; tick();
    ok(hp(all[0]) === 47 && hp(all[2]) === 47 && hp(all[1]) === 61, 'si uno se atasca, los demás siguen');
    all[1].l.bufferedAmount = 0;
    tick();
    ok(hp(all[1]) === 47, 'y al desatascarse se pone al día');
    m.phaseIndex = -1; tick();
    ok(all.every(h => h.guest.match.phaseIndex === -1), 'a los tres les llega el final');
    ok(all.every(h => h.guest.match._buildsClearAt), 'y los tres limpian el suelo al minuto');
    all.forEach(h => h.guest.stopLoops());
}
// Una partida que viene de un hilo o de un guardado: los objetos y piezas nuevos no repiten números, y se sabe el orden de caída
async function handBack() {
    console.log('Partida que cambia de manos');
    World._groundAt = () => 0; World.isWalkable = () => true; World.isIndoor = () => false;   // (sin mapa)
    const Loot = await js('Loot.js'), Builds = await js('Builds.js'), { takeOver } = await js('play/localGame.js');
    const { matchJson, rehydrateMatch } = await js('matchState.js');
    const players = [1, 2, 3].map(id => new Player({ id, nombre: `J${id}`, microGame: 50, macroGame: 50, gameSens: 50 }));
    const m = createMatch({ id: 1, players, allPlayers: players, scoring: getPresetConfig('CASH_CUP_OPEN', 16).scoring, onReturnToQueue() { }, teams: null });
    const piece = (gx) => Builds.addPiece(m, { kind: 'floor', gx, gy: 50, lvl: 0, dir: 0, base: 0, hp: 100, max: 100 });
    m.floorLoot = [{ id: 5000, x: 50, y: 50, z: 0, loot: {} }];
    piece(50); m.builds[0].id = 900; m._buildSeq = 0;
    const [a, b] = m.participants;
    b.alive = false; a.alive = false; m.deadPlayers = [b];
    takeOver(m, null);
    ok(m._buildSeq === 900, 'las piezas siguen a partir de la última');
    ok(m.deadPlayers[0] === b && m.deadPlayers[1] === a, 'los caídos, en su orden');
    Loot.drop(m, 50, 50, 0, { kind: 'mat', type: 'wood', n: 1 });
    ok(m.floorLoot[1].id > 5000, 'y los objetos del suelo también');
    m.floorLoot[0].id = 9000;
    const r = rehydrateMatch(JSON.parse(matchJson(m)), { allPlayers: players, teams: [], returnToQueue() { } }, new Map(players.map(p => [p.id, p])));
    Loot.drop(r, 50, 50, 0, { kind: 'mat', type: 'wood', n: 1 });
    ok(new Set(r.floorLoot.map(i => i.id)).size === r.floorLoot.length && r.floorLoot.at(-1).id > 9000, 'también al recuperar una guardada');
}
play(false);
play(true);
room();
await handBack();
console.log(bad ? `ONLINE MAL: ${bad}` : 'ONLINE OK');
process.exit(bad ? 1 : 0);
