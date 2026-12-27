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
const { HostSession, GUEST_ID } = await js('play/net/Host.js');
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
    host.tick();
    ok(V.vigiaFree(gv()), 'el barómetro empieza libre');
    const t0 = Date.now();
    ok(V.startVigia(m, p, v, t0), 'el anfitrión empieza a leerlo');
    host.tick();
    ok(guest.byId.get('1').vigia?.id === v.id, 'el invitado ve que lo están leyendo');
    V.tickVigias(m, t0 + V.USE_MS);
    host.tick();
    ok(gv().usedBy === 1 && !V.vigiaFree(gv()), 'el invitado lo ve cogido (torre girando y gris en el mapa)');
    ok(gv().usedAt === v.usedAt + OFF, 'la hora llega en el reloj del invitado');
    ok(g.vigias.filter(V.vigiaFree).length === 2, 'los otros dos siguen libres');

    // Disparos y ruidos de los demás
    m.bullets.push({ x: 1, y: 2, t: t0 }); m.noises.push({ x: 1, y: 2, t: t0, id: 1, kind: 'shot' });
    host.tick();
    ok(g.bullets.length === m.bullets.length && g.bullets.length > 0, 'llegan las balas de los demás');
    ok(g.noises.length === m.noises.length && g.noises.length > 0, 'llegan los ruidos de los demás');
    if (reload) { m.reload.off = true; host.tick(); ok(g.reload.off === true, 'llega que ya no se reaparece'); }
    guest.stopLoops();
}
play(false);
play(true);
console.log(bad ? `ONLINE MAL: ${bad}` : 'ONLINE OK');
process.exit(bad ? 1 : 0);
