// ===================== MODO JUGAR CON LA PARTIDA EN OTRO HILO (lado de la página) =====================
// La partida la lleva localWorker.js; aquí queda una copia que se mantiene al día (LocalSession, el mismo sistema que
// usa el invitado de una sala, net/Guest.js), tu jugador, que se mueve sin esperar a nadie, y el dibujo.
// Si el hilo no arranca se juega como antes, con la partida en la página; y si se para a media partida, la página
// sigue con ella desde donde estaba (takeOver). Con ?sinhilo en la dirección, siempre en la página.
import { World } from '../World.js';
import { worldCopy } from '../fast/worldCopy.js';
import { doorsCopy } from '../townDoors.js';
import { createMatch } from '../matchFactory.js';
import { Team } from '../Team.js';
import * as Lessons from '../ai/Lessons.js';
import * as Loot from '../Loot.js';
import { GuestSession } from './net/Guest.js';

const START_MS = 15000, DEAD_MS = 5000;   // lo que se espera a que arranque; sin noticias en este rato, se da por parado
let worker = null, starting = null;

// Deja el hilo preparado, con su copia del mapa (se llama al cargar la página). Devuelve si se puede usar
export function prepare() {
    return starting || (starting = open().catch((err) => { console.warn('[partida] sin hilo:', err); drop(); return false; }));
}
// (con invitados en la sala lo usa awayMatch.js)
export function lend() { const w = worker; worker = null; return w; }
function drop() { if (worker) worker.terminate(); worker = null; }
async function open() {
    if (!usable()) return false;
    worker = await openWorker();
    return true;
}
export const usable = () => typeof Worker !== 'undefined' && !new URLSearchParams(location.search).has('sinhilo');
export async function openWorker() {
    const world = await worldCopy(), doors = doorsCopy();
    const worker = new Worker(new URL('./localWorker.js', import.meta.url), { type: 'module' });
    await new Promise((ok, no) => {
        const t = setTimeout(() => { worker.terminate(); no(new Error('El hilo de la partida tarda demasiado en arrancar')); }, START_MS);
        worker.onmessage = ({ data }) => { if (data.t === 'ready') { clearTimeout(t); ok(); } else if (data.t === 'error') { clearTimeout(t); no(new Error(data.error)); } };
        worker.onerror = (e) => { clearTimeout(t); no(new Error(e.message || 'No arranca el hilo de la partida')); };
        worker.postMessage({ t: 'init', world, doors });
    });
    return worker;
}

export class LocalSession extends GuestSession {
    constructor(link, opts) {
        super(link, opts);
        this.samples = [{ rtt: 0, off: 0 }];   // (mismo ordenador, mismo reloj)
        this.teams = opts.teams;
        this.seen = 0;                         // (estados mandados)
        this.stat = null;
        this.onExtra = (m) => {
            if (m.t === 'mv') this.pushed(m.d);
            else if (m.t === 'log') opts.onLog(m.text);
            else if (m.t === 'lessons') { Object.assign(Lessons.memory(), m.of); Lessons.keep(); }
            else if (m.t === 'talk') this.match._boards = { [m.team]: { log: m.log } };
            else if (m.t === 'stat') this.stat = m;
        };
    }
    pong(m) { this.rtt = Date.now() - m.c; }

    // La copia lleva también los equipos (en una sala no se mandan): el HUD cuenta dúos y no jugadores
    copyOf(msg, players) {
        const by = new Map(players.map(p => [p.id, p]));
        const teams = this.teams && this.teams.map(t => new Team(t.id, by.get(t.a), by.get(t.b), t.spot));
        return createMatch({ id: 1, players, allPlayers: players, scoring: msg.scoring, rebootMode: false, teams, reload: !!msg.reload });
    }
    build(msg) {
        super.build(msg);
        this.runLoops();
    }
    runLoops() {
        clearInterval(this.stT);
        this.stT = setInterval(() => { this.sendState(); this.syncDoors(); }, 50);   // (con la pestaña oculta)
        const step = () => { if (this.closed) return; this.sendState(); this.raf = requestAnimationFrame(step); };
        this.raf = requestAnimationFrame(step);
    }
    stopLoops() { super.stopLoops(); cancelAnimationFrame(this.raf); }

    // ¿Mueve la vista a tu jugador? Si no se dibuja (vista cerrada, pestaña oculta), lo mueve la partida, como los tuyos
    // de siempre (Human.tick), y aquí se copia dónde está
    driven() { return !!this.me && Date.now() - (this.me._frameAt || 0) < 250; }
    sendState() {
        const p = this.me;
        if (this.driven()) return super.sendState();
        if (p && p.input && p.input.jump) { p.input.jump = false; this.cmd('jump', []); }
    }
    apply(s) {
        if (!this.driven()) this.adopt = true;
        super.apply(s);
    }

    // Sin red no hace falta espaciar las órdenes, y antes de cada una va dónde estás y a dónde miras ahora mismo
    cmd(n, a) {
        if (n !== 'jump') this.sendState();
        this.send({ t: 'c', n, a, aim: this.me && this.me._aimRay ? this.me._aimRay : null });
    }

    // La partida te ha movido (una pared que te aparta, un suelo recién puesto que te sube encima)
    pushed([dx, dy, dz]) {
        const p = this.me;
        if (!p || !p.alive || !this.driven()) return;
        p.x += dx; p.y += dy;
        if ((dx || dy) && p._vel) p._vel = [0, 0];
        if (dz) { p.z += dz; if (dz > 0) { p.vz = 0; p.airborne = false; p._fallFrom = null; } }
    }
}

// Empieza la partida en el hilo. o = { records, me (id), teams, scoring, reload, sim, onLog, onStart, onTakeOver }
export function begin(o) {
    const w = worker;
    let msg = () => { }, over = false;
    const link = { send: (x) => { if (!over) w.postMessage(x); }, onMessage: (f) => { msg = f; }, onClose() { }, close() { over = true; w.terminate(); } };
    const teams = o.teams && o.teams.map(t => ({ id: t.id, a: t.player1.id, b: t.player2.id, spot: t.spot }));
    const mem = Lessons.memory(), lessons = {};
    for (const r of o.records) if (mem[r.id]) lessons[r.id] = mem[r.id];
    w.postMessage({ t: 'begin', records: o.records, me: o.me, teams, scoring: o.scoring, reload: o.reload, sim: o.sim, lessons });
    const s = new LocalSession(link, { teams, onStart: o.onStart, onFeed: o.onFeed, onLog: o.onLog });
    const lost = (why) => {
        if (over) return;
        console.error('[partida] el hilo se ha parado; sigue en la página:', why);
        clearInterval(s.watch);
        s.closed = true; s.stopLoops(); link.close();
        worker = null; starting = Promise.resolve(false);   // (la siguiente, en la página)
        if (s.match) takeOver(s.match, s.me);
        o.onTakeOver(!!s.match);
    };
    w.onmessage = ({ data }) => { if (over) return; if (data.t === 'error') lost(data.error); else try { msg(data); } catch (err) { console.error('[partida]', err); } };
    w.onerror = (e) => lost(e.message || 'error');
    // (contesta cada segundo; con la pestaña oculta o el ordenador dormido, no cuenta)
    let quiet = 0, seen = s.lastAt;
    s.watch = setInterval(() => {
        if (s.lastAt !== seen || document.hidden) { seen = s.lastAt; quiet = 0; } else if ((quiet += 500) >= DEAD_MS) lost('no contesta');
    }, 500);
    s.kill = () => lost('prueba');
    return s;
}

// La copia pasa a ser la partida de verdad: tu jugador deja de mandar órdenes y los bots piensan aquí. Lo que no
// llegaba (lo que tenían en la cabeza) lo vuelven a pensar
export function takeOver(match, me) {
    if (me) delete me.netSend;
    if (me && me.editing) me.editing = me._editTarget = null;
    for (const q of match.builds || []) if (q._edit) delete q._edit;
    // (en el orden en que cayeron, si se sabe)
    const out = (p) => !p.alive && !p.respawn, was = (match.deadPlayers || []).filter(out);
    match.deadPlayers = [...was, ...match.participants.filter(p => out(p) && !was.includes(p))];
    // (lo que se ponga desde ahora, con números que no tenga nadie)
    match._buildSeq = (match.builds || []).reduce((n, q) => Math.max(n, q.id), match._buildSeq || 0);
    Loot.keepIds(match);
    match.lastUpdateTime = Date.now();
    match._chestsPlaced = true;
    delete match._boards;
}
