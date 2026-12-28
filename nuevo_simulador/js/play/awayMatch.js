// ===================== PARTIDAS CON PERSONAS, CADA UNA EN SU HILO (lado de la página) =====================
// Las partidas de un torneo en las que juega alguien (tú o un invitado de la sala) y las del modo Jugar con invitados.
// La partida es el mismo objeto de siempre: el torneo la tiene en su lista, se dibuja, se guarda y se consulta igual,
// pero quien da los pasos es un hilo (localWorker.js) y aquí se va poniendo al día (como la del modo Jugar,
// localGame.js). Así los bots no le quitan tiempo a la imagen.
//  · Lo que cambia en el torneo (puntos, bajas, quién vuelve a la cola) llega aparte y se apunta aquí ('rep').
//  · Los invitados siguen conectados a la página, que pasa los mensajes entre cada uno y el hilo (net/Host.js).
//  · Si el hilo falla, o el torneo se pone a cámara rápida, la partida sigue en la página por donde iba (back).
// Simulation avisa por globalThis.__away: step (cada paso), pause, back. Con ?sinhilo, todo en la página.
import * as Lessons from '../ai/Lessons.js';
import * as Builds from '../Builds.js';
import { World } from '../World.js';
import { ahead } from '../simClock.js';
import { packMatch, simConf, addTotals, cores } from '../fast/LiveThreads.js';
import { LocalSession, openWorker, usable, takeOver } from './localGame.js';
import { HUMAN_ID } from './Human.js';
import { away, sessionsOf, resetFeed, worldNow } from './net/Host.js';

const DEAD_MS = 5000;   // sin noticias del hilo en este rato, se da por parado
const free = [];        // hilos preparados y sin partida
const list = new Set(); // partidas que van en su hilo
let opening = false, broken = false, front = null, ticks = 0;   // front: la que juegas tú (la que se ve en el mapa)
const NOBODY = { id: null, alive: true, inBus: true, held: 'PICKAXE' };   // (partida solo de invitados)

const inPlay = (p) => p.alive || !!p.respawn;
const people = (m) => m.participants.some(p => p.isHuman && inPlay(p));
// El jugador de este ordenador en una partida (con anfitrión dedicado no hay: ese lo lleva alguien desde fuera)
const localIn = (m) => {
    const S = window.__netOnline && window.__netOnline.S;
    return S && S.role === 'host' && S.dedicated ? null : m.participants.find(p => p.id === HUMAN_ID && p.isHuman) || null;
};
const can = () => !broken && World.ready && cores() > 2 && !globalThis.__stfNoThreads && usable();

class Away extends LocalSession {
    constructor(sim, match, w) {
        let hearIt = () => { };
        super({ send: (o) => w.postMessage(o), onMessage: (f) => { hearIt = f; }, onClose() { }, close() { } }, {});
        this.w = w; this.sim = sim; this.match = match;
        this.guests = new Map();   // pid -> HostSession de la página
        this.bufs = new Map();
        this.onExtra = (m) => this.extra(m);
        w.onmessage = ({ data }) => {
            if (this.closed) return;
            if (data.t === 'error') return this.fail(data.error);
            try { hearIt(data); } catch (err) { console.error('[partida]', err); }
        };
        w.onerror = (e) => this.fail(e.message || 'error');

        const me = localIn(match);
        this.me = me || NOBODY;
        this.local = !!me;
        this.adopt = false;
        this.byId = new Map(match.participants.map(p => [String(p.id), p]));
        this.openDoors = new Map(); this.mapPieces = null;
        const keyed = (l) => new Map((l || []).map(o => [String(o.id), o]));
        for (const h of sessionsOf(match)) { h.tick(true); this.guests.set(h.pid, h); }   // (ya tienen todo hasta aquí)
        w.postMessage({
            t: 'adopt', match: packMatch(sim, match), conf: this.conf(true), me: me ? me.id : null, guests: [...this.guests.keys()],
            world: this.mapFor(me), ahead: ahead(), paused: !!sim.isPaused,
        });
        this.builds = keyed(match.builds); this.loot = keyed(match.floorLoot); this.chests = keyed(match.chests);
        this.W = new Map(); this.O = new Map();   // (lo roto del mapa en esta partida)
        // Desde aquí los pasos los da el hilo
        match.update = match.spread = () => { };
        match.shiftTime = (d) => { Object.getPrototypeOf(match).shiftTime.call(match, d); w.postMessage({ t: 'shift', d }); };
        if (me) { me.netSend = (n, a) => this.cmd(n, a); if (front) front.shown = false; front = this; }
        this.shown = !!me;
        away.set(match, this);
        list.add(this);
        this.runLoops();
        let quiet = 0, seen = this.lastAt;
        this.watch = setInterval(() => {
            if (window.sim !== sim || sim.isRunning === false) { this.back(); return; }   // (otro torneo, o se ha salido de este)
            this.buffers();
            if (this.lastAt !== seen || document.hidden) { seen = this.lastAt; quiet = 0; } else if ((quiet += 500) >= DEAD_MS) this.fail('no contesta');
        }, 500);
    }
    // Lo que ya está roto en el mapa: en la página hay un solo mapa, el de la partida que juegas (una nueva, entero)
    mapFor(me) { return me || !front ? worldNow() : { O: [], W: [] }; }

    // Reglas del torneo (algunas se cambian en directo)
    conf(first = false) {
        const s = this.sim, c = { ...simConf(s), winners: s.winners ? { seats: s.winners.seats, done: [...s.winners.done] } : null, elimFinalMatchId: s.elimFinalMatchId ?? null };
        const key = JSON.stringify(c);
        if (key !== this.confKey && !first) this.send({ t: 'conf', conf: c });
        this.confKey = key;
        return c;
    }

    // ---------- lo que manda el hilo ----------
    apply(s) {
        const m = this.match;
        if (s.W) this.keep(this.W, s.W);
        if (s.O) this.keep(this.O, s.O);
        if (!this.shown) { delete s.W; delete s.O; }
        super.apply(s);
        if (s.m && s.m.deadIds) { m.deadPlayers = m.deadIds.map(id => this.byId.get(String(id))).filter(Boolean); delete m.deadIds; }
        if (s.E) m.events.unshift(...s.E);
    }
    keep(map, d) {
        for (const k in d.ch) { const o = map.get(k) || {}; for (const f in d.ch[k]) if (f !== '$del') o[f] = d.ch[k][f]; if (d.ch[k].$del) for (const f of d.ch[k].$del) delete o[f]; map.set(k, o); }
        for (const k of d.gone) map.delete(k);
    }
    // Lo que se ve roto en el mapa es lo de la partida que se mira
    show(on) {
        if (on === this.shown) return;
        this.shown = on;
        if (!on) return;
        World.restoreObjects(); Builds.restoreMap(); World.doors?.closeAll();
        this.openDoors.clear(); this.mapPieces = null;
        this.applyMap({ ch: Object.fromEntries(this.W), gone: [] });
        this.applyObjects({ ch: Object.fromEntries(this.O), gone: [] });
    }
    syncDoors() { if (this.shown) super.syncDoors(); }

    extra(m) {
        if (m.t === 'to') { const h = this.guests.get(m.pid); if (h) h.send(m.m); }
        else if (m.t === 'mv') this.pushed(m.d);
        else if (m.t === 'talk') this.match._boards = { [m.team]: { log: m.log } };
        else if (m.t === 'stat') this.stat = m;
        else if (m.t === 'rep') this.news(m.r);
        else if (m.t === 'over') this.end();
    }
    news(r) {
        const s = this.sim;
        const get = (k, id) => k === 't' ? (s.teams || []).find(t => t.id === id) : s.allPlayers.find(p => p.id === id);
        if (r.heat) s.deathHeatmap.push(...r.heat);
        if (r.kills) s.killLog.push(...r.kills);
        for (const t of r.logs || []) s.logGlobal(t);
        addTotals(r, get);
        if (r.lessons) { Object.assign(Lessons.memory(), r.lessons); Lessons.keep(); }
        if (s.returnToQueue) for (const b of r.back || []) { const o = get(s.isDuos ? 't' : 'p', b.id); if (o) s.returnToQueue(o, b.info); }
    }

    // ---------- invitados (net/Host.js) ----------
    hear(h, m) { if (this.guests.get(h.pid) === h) this.send({ t: 'g', pid: h.pid, m }); }
    join(h, roster) { this.guests.set(h.pid, h); this.send({ t: 'join', pid: h.pid, roster }); }
    leave(pid) { this.guests.delete(pid); this.send({ t: 'leave', pid }); }
    rename(pid, name) { this.send({ t: 'name', pid, name }); }
    buffers() {   // (lo que le queda por salir a cada uno: si va atascado, el hilo le espacia los envíos)
        for (const [pid, h] of this.guests) {
            const n = h.link.bufferedAmount || 0;
            if (n !== (this.bufs.get(pid) || 0)) { this.bufs.set(pid, n); this.send({ t: 'buf', pid, n }); }
        }
    }

    // ---------- la partida vuelve a la página ----------
    // Deja de llevarla el hilo; aquí queda la partida, con todo lo que había
    release() {
        this.stopLoops(); clearInterval(this.watch);
        this.closed = true;
        list.delete(this); away.delete(this.match);
        if (front === this) front = null;
        for (const k of ['update', 'spread', 'shiftTime']) delete this.match[k];
        resetFeed(this.match);
        takeOver(this.match, this.local ? this.me : null);
    }
    // Ha terminado: el hilo queda para la siguiente
    end() {
        this.send({ t: 'stop' });
        this.release();
        for (const h of this.guests.values()) if (h.match === this.match) h.match = null;   // (el final ya lo tienen)
        idle(this.w);
    }
    back(w = this.w) {
        if (this.closed) return;
        if (w) this.send({ t: 'stop' });
        this.release();
        for (const h of this.guests.values()) if (!h.closed) h.resume(this.match);
        if (w) idle(w);
    }
    fail(why) {
        if (this.closed) return;
        console.error('[partida] el hilo se ha parado; sigue en la página:', why);
        broken = true;   // (las siguientes, en la página)
        this.w.terminate();
        this.back(null);
    }
}

// Un hilo que se queda sin partida: cuando conteste que ya ha parado (que no lleguen a la siguiente mensajes de esta), a
// la lista. Con uno esperando basta
function idle(w) {
    w.onmessage = ({ data }) => { if (data.t !== 'idle') return; if (free.length) w.terminate(); else free.push(w); };
    w.onerror = () => w.terminate();
}

// Pasa una partida a un hilo. Devuelve si ya va en él (si no hay ninguno preparado, lo prepara y se vuelve a intentar)
function start(sim, m) {
    if (away.has(m)) return true;
    if (!can()) return false;
    if (front && localIn(m)) { front.shown = false; front = null; }   // (empiezas otra: el mapa ya es el suyo)
    const w = free.pop();
    if (w) { new Away(sim, m, w); return true; }
    if (!opening) {
        opening = true;
        openWorker().then(x => { free.push(x); }, (err) => { broken = true; console.warn('[partida] sin hilo:', err); }).finally(() => { opening = false; });
    }
    return false;
}

globalThis.__away = {
    has: (m) => away.has(m),
    list,
    start,
    give(w) { free.push(w); },   // (un hilo ya preparado: play/main.js)
    // Cada paso del torneo: las partidas en las que juega alguien, a su hilo
    step(sim) {
        for (const m of sim.activeMatches) if (m.phaseIndex !== -1 && !m._thin && !away.has(m) && people(m)) start(sim, m);
        if (ticks++ % 10) return;
        for (const a of list) if (a.sim === sim) a.conf();
        // El mapa roto que se ve: el de tu partida; si no juegas, el de la que tengas abierta
        for (const a of [...list]) if (a !== front) a.show(!front && globalThis.currentOpenMatchId === a.match.id);
    },
    pause(sim, on) { for (const a of list) if (a.sim === sim) a.send({ t: 'pause', on }); },
    back(sim) { for (const a of [...list]) if (a.sim === sim) a.back(); },
    // (pruebas)
    kill() { for (const a of [...list]) a.fail('prueba'); broken = false; },
};
