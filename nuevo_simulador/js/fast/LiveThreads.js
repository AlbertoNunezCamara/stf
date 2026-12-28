// ===================== EL TORNEO EN DIRECTO, REPARTIDO EN HILOS =====================
// En un torneo con varias partidas a la vez, la página solo juega las que alguien tiene delante: la del jugador, la
// de cada invitado online y la que esté abierta en la pantalla. Las demás se juegan en hilos (liveWorker.js) con el
// mismo motor y a la misma hora, y aquí queda de cada una una ficha (Remote) con lo que enseña la lista. Al abrir
// una, su hilo la devuelve y sigue en la página por donde iba; al cerrarla, se vuelve a mandar.
// Simulation lo enciende al empezar (start) si hay más de un lobby. Si los hilos fallan, todo se juega en la página.
import * as Lessons from '../ai/Lessons.js';
import { matchJson, rehydrateMatch } from '../matchState.js';
import { worldCopy } from './worldCopy.js';
import { HUMAN_ID } from '../play/Human.js';
import { QuickLive } from './QuickLive.js';

const GO_MS = 250;             // cada cuánto se manda avanzar a cada hilo
const KEEP_MS = 4000;          // una que se deja de mirar se queda en la página un poco (por si se vuelve a abrir)
const MAX_LAG = 1500;          // a cámara rápida, lo más que se deja atrás a un hilo
const FULL_ENDED = 12;         // partidas acabadas que se guardan enteras (de las anteriores, sin construcciones ni objetos)
const EXTRA = new Set(['matchHistory', 'prevDay']);
const light = (o) => { const r = {}; for (const k of Object.keys(o)) if (!EXTRA.has(k) && typeof o[k] !== 'function') r[k] = o[k]; r.matchHistory = []; return r; };

export const cores = () => navigator.hardwareConcurrency || 4;
// Cuántos hilos: uno por cada dos partidas, dejando libres dos núcleos (el juego y el navegador). Si alguien está
// jugando, la mitad de los que quedan: el resto, para el juego y la gráfica (los "núcleos" van de dos en dos)
export const threadsFor = (lobbies, playing = false) => cores() <= 2 ? 0
    : Math.max(1, Math.min(8, playing ? Math.floor((cores() - 2) / 2) : cores() - 2, Math.ceil(lobbies * 1.6 / 3)));

// Partidas que lleva cada hilo si alguien está jugando: las que caben en LOAD de su tiempo, según lo que tarda este
// ordenador en dar un paso (se mide jugando y se recuerda; la primera vez, un número prudente). Las demás, ligeras
const LOAD = 0.6, STEPS = 20, COST_KEY = 'stf_play_ms_paso';
let stepMs = 6;
try { stepMs = Number(localStorage.getItem(COST_KEY)) || stepMs; } catch (e) { /* sin almacenamiento */ }

// ---------- Una partida del torneo que se va a otro hilo (las de aquí y las de play/awayMatch.js) ----------
// Lo que necesita para jugarla: la partida en texto, sus jugadores enteros y los totales de los demás
export function packMatch(s, m, json = matchJson(m)) {
    const mem = Lessons.memory(), lessons = {}, players = m.participants.map(p => p.globalPlayer).filter(Boolean);
    players.forEach(p => { if (mem[p.id]) lessons[p.id] = mem[p.id]; });
    return {
        id: m.id, json, at: Date.now(), lessons, players: players.map(light),
        teams: m.teamsInMatch ? m.teamsInMatch.map(t => ({ ...light(t), player1: null, player2: null, p1: t.player1.id, p2: t.player2.id })) : null,
        all: s.allPlayers.flatMap(p => [p.id, p.totalPoints || 0, p.totalKills || 0, p.totalWins || 0, p.gamesPlayed || 0, p.baseMicro || 0]),
    };
}
// Reglas y ajustes del torneo (algunos se cambian en directo)
export const simConf = (s) => ({
    sim: { lobbyType: s.lobbyType, presetId: s.presetId, maxGames: s.maxGames, totalGames: s.totalGames || 0, maxTime: s.maxTime, startTime: s.startTime, isDuos: s.isDuos, rebootMode: s.rebootMode, reload: !!s.reload, scoring: s.scoring },
    cutoffTop: globalThis.getCutoffTop ? globalThis.getCutoffTop() : 0, cuts: globalThis.getCutoffs ? globalThis.getCutoffs() : null,
});
// Lo que cuenta su hilo (workerEnv.matchNews), a los jugadores y equipos del torneo
export function addTotals(r, get) {
    for (const [kind, id, c] of r.ch || []) {
        const o = get(kind, id);
        if (!o) continue;
        for (const k in c) {
            if (k === '$h') o.matchHistory.unshift(...c.$h);
            else if (k === 'bestWinKills' || k === 'longestKill') o[k] = Math.max(o[k] || 0, c[k]);
            else o[k] = (o[k] || 0) + c[k];
        }
    }
}

// Ficha de una partida que se juega en un hilo (o que ha acabado en él)
class Remote {
    constructor(m, thread) {
        Object.assign(this, { id: m.id, _thin: true, _thread: thread, phaseIndex: m.phaseIndex, phaseState: m.phaseState, bornAt: m.bornAt, elimFinal: m.elimFinal, elimPerGame: m.elimPerGame, bounty: m.bounty, winsLeft: m.winsLeft, scoring: m.scoring, teamsInMatch: m.teamsInMatch });
        this.participants = m.participants.map(p => ({ id: p.id, nombre: p.nombre, spot: p.spot, landSpot: p.landSpot, alive: p.alive, kills: p.kills, isHuman: p.isHuman, team: p.team, teamRef: p.teamRef, globalPlayer: p.globalPlayer, respawn: p.respawn ? { left: p.respawn.left } : null }));
        this.sort();
    }
    sort() {
        this.alivePlayers = this.participants.filter(p => p.alive);
        this.deadPlayers = this.participants.filter(p => !p.alive && !p.respawn);
    }
    hasHumanPlayer() { return false; }
    update() { }          // (la juega su hilo)
    shiftTime() { }       // (LiveThreads.shift)
}

export class LiveThreads {
    constructor(sim) {
        this.sim = sim;
        this.workers = [];           // { w, at, n } — hora por la que va y partidas que lleva
        this.ready = false; this.dead = false;
        this.wanted = new Map();     // id -> hasta cuándo se queda en la página
        this.waits = new Map();      // id -> [avisos cuando vuelva a la página]
        this.snaps = new Map(); this.seq = 0;
        this.ticks = 0;
        this.t0 = performance.now();
        this.confKey = '';
        this.started = this.open().catch((err) => this.fail(err));
    }

    async open() {
        const s = this.sim, n = globalThis.__stfThreads ?? threadsFor(s.allPlayers.length / Math.max(1, s.playersPerMatch), this.playing());
        if (!n) { this.ready = true; return; }   // (ni para uno: las que nadie ve, todas ligeras)
        const channel = `stf-live-${Math.random().toString(36).slice(2)}`;
        const copy = await worldCopy();
        if (this.dead) return;
        const list = Array.from({ length: n }, () => ({ w: new Worker(new URL('./liveWorker.js', import.meta.url), { type: 'module' }), at: 0, n: 0 }));
        this.workers = list;
        const wait = (x, t) => new Promise((ok, no) => {
            x.w.onmessage = ({ data }) => { if (data.t === t) ok(); else if (data.t === 'error') no(new Error(data.error)); };
            x.w.onerror = (e) => no(new Error(e.message || 'No arranca el hilo de partidas'));
        });
        await Promise.all(list.map(x => { const p = wait(x, 'listening'); x.w.postMessage({ t: 'init', channel }); return p; }));
        const all = Promise.all(list.map(x => wait(x, 'ready')));
        const ch = new BroadcastChannel(channel);
        ch.postMessage(copy);
        try { await all; } finally { ch.close(); }
        if (this.dead) return;
        for (const x of list) {
            x.w.onmessage = ({ data }) => { try { if (data.t === 'error') this.fail(new Error(data.error)); else this.take(x, data); } catch (err) { console.error('[hilos]', err); } };
            x.w.onerror = (e) => this.fail(new Error(e.message || 'Error en un hilo de partidas'));
        }
        this.ready = true;
    }

    starting() { return !this.ready && !this.dead && performance.now() - this.t0 < 25000; }

    // ---------- qué se juega en la página ----------
    watched(m) {
        const person = globalThis.__netPerson;   // (online: también los jugadores de los invitados, aunque ahora los lleve la IA)
        if (m.participants.some(p => p.isHuman || p.id === HUMAN_ID || (person && person(p.id)))) return true;
        const open = globalThis.currentOpenMatchId, t = performance.now();
        if (m.id === open || (globalThis.__netWatched && globalThis.__netWatched().includes(m.id))) { this.wanted.set(m.id, t + KEEP_MS); return true; }
        const until = this.wanted.get(m.id);
        if (until > t) return true;
        if (until) this.wanted.delete(m.id);
        return false;
    }

    playing() { const s = this.sim; return !!s.human || s.online(); }
    // ¿Cabe otra partida en los hilos? (si nadie juega, siempre, salvo que ya no den abasto)
    fits() {
        const n = this.workers.reduce((a, x) => a + x.n, 0), late = this.workers.some(x => x.n && Date.now() - x.at > 3000);
        if (late && this.sim.effectiveSpeed() <= 1) return false;
        return !this.playing() || n < this.workers.length * Math.max(1, Math.min(12, Math.floor(LOAD * 1000 / (STEPS * stepMs))));
    }
    // Lo que tarda de verdad un paso de una partida en este ordenador
    measure() {
        let ms = 0, steps = 0;
        for (const x of this.workers) if (x.stat) { ms += x.stat.ms - (x.ms0 || 0); steps += x.stat.steps - (x.steps0 || 0); }
        if (steps < 6000) return;
        for (const x of this.workers) if (x.stat) { x.ms0 = x.stat.ms; x.steps0 = x.stat.steps; }
        stepMs = Math.max(0.5, Math.min(60, ms / steps));
        try { localStorage.setItem(COST_KEY, stepMs.toFixed(2)); } catch (e) { /* sin almacenamiento */ }
    }

    // Manda una partida de la página al hilo que menos lleve (o la hace ligera, si no caben más)
    send(m) {
        if (!this.ready || this.dead || m._thin || (globalThis.__away && globalThis.__away.has(m)) || m.phaseIndex === -1 || this.watched(m)) return false;
        const s = this.sim, i = s.activeMatches.indexOf(m);
        if (i < 0) return false;
        if (!(m.tickNo > 200) && !this.fits()) { s.activeMatches[i] = new QuickLive(s, m); return true; }   // (solo recién empezada)
        if (!this.workers.length) return false;
        const x = this.workers.reduce((a, b) => b.n < a.n ? b : a);
        const pack = packMatch(s, m), json = pack.json;
        this.config();
        x.w.postMessage({ t: 'add', ...pack });
        if (!x.n) x.at = Date.now();
        x.n++;
        const r = s.activeMatches[i] = new Remote(m, x);
        r._json = json;
        return true;
    }

    // Trae una partida a la página. Devuelve una promesa que se cumple cuando ya está (o si no hay nada que traer)
    want(id) {
        const m = this.sim.activeMatches.find(q => q.id === id);
        this.wanted.set(id, performance.now() + KEEP_MS * 2);
        if (!m || !m._thin || (m._quick && m.phaseIndex !== -1)) return Promise.resolve();
        if (m.phaseIndex === -1 || !m._thread) { this.mount(m, m._json); return Promise.resolve(); }
        return new Promise(ok => {
            const w = this.waits.get(id);
            if (w) { w.push(ok); return; }
            this.waits.set(id, [ok]);
            m._thread.w.postMessage({ t: 'pull', id });
        });
    }
    mount(r, json) {
        const s = this.sim, i = s.activeMatches.indexOf(r);
        if (i < 0 || !json) return null;
        const m = rehydrateMatch(JSON.parse(json), s, new Map(s.allPlayers.map(p => [p.id, p])));
        m.scoring = s.scoring;
        s.activeMatches[i] = m;
        return m;
    }

    // ---------- cada paso del torneo (Simulation.loop) ----------
    step() {
        if (this.dead || !this.ready) return;
        if (this.ticks++ % 10 === 0) this.config();
        if (this.ticks % 200 === 0) this.measure();
        const to = Date.now();
        // (por tandas de GO_MS y por turnos: así no se ponen todos los hilos a la vez, que le quitaba sitio al juego)
        this.workers.forEach((x, i) => {
            const turn = Math.floor((to + GO_MS * i / this.workers.length) / GO_MS);
            if (x.n && turn !== x.turn) { x.turn = turn; x.w.postMessage({ t: 'go', to }); }
        });
        // Las que ya nadie mira, a su hilo (una por paso: que no se note)
        for (const m of this.sim.activeMatches) if (!m._thin && m.phaseIndex !== -1 && this.send(m)) break;
        // (online: la que ha abierto un invitado)
        if (globalThis.__netWatched) for (const id of globalThis.__netWatched()) { const m = this.sim.activeMatches.find(q => q.id === id); if (m && m._thin && !m._quick) this.want(id); }
    }
    // ¿Va algún hilo demasiado por detrás? (a cámara rápida, se le espera)
    behind() { const t = Date.now(); return this.ready && this.workers.some(x => x.n && t - x.at > MAX_LAG); }
    shift(d) { for (const x of this.workers) { x.at += d; x.w.postMessage({ t: 'shift', d }); } }

    config() {
        const conf = simConf(this.sim);
        const key = JSON.stringify(conf);
        if (key === this.confKey) return;
        this.confKey = key;
        for (const x of this.workers) x.w.postMessage({ t: 'conf', conf });
    }

    // ---------- lo que cuentan los hilos ----------
    take(x, d) {
        if (this.dead || d.t !== 'rep') return;
        const s = this.sim;
        x.at = d.at; x.stat = d.stat;
        if (d.heat) s.deathHeatmap.push(...d.heat);
        if (d.kills) s.killLog.push(...d.kills);
        for (const t of d.logs || []) s.logGlobal(t);
        for (const t of d.errs || []) console.warn('[hilos] error en una partida:', t);
        for (const r of d.m) this.record(x, r);
        for (const p of d.pulled || []) {
            const m = s.activeMatches.find(q => q.id === p.id);
            if (m && m._thin) { this.mount(m, p.json); x.n--; }
            this.arrived(p.id);
        }
        if (d.snap) {
            for (const [id, json] of d.snap.list) { const m = s.activeMatches.find(q => q.id === id); if (m && m._thin) m._json = json; }
            const w = this.snaps.get(d.snap.seq);
            if (w && !--w.left) { this.snaps.delete(d.snap.seq); w.ok(); }
        }
    }
    arrived(id) { const w = this.waits.get(id); if (w) { this.waits.delete(id); w.forEach(f => f()); } }
    record(x, r) {
        const s = this.sim, m = s.activeMatches.find(q => q.id === r.id);
        if (!this._byId || this._byIdN !== s.allPlayers.length) { this._byId = new Map(s.allPlayers.map(p => [p.id, p])); this._byIdN = s.allPlayers.length; }
        const get = (k, id) => k === 't' ? s.teams.find(t => t.id === id) : this._byId.get(id);
        addTotals(r, get);
        if (m && m._thin) {
            const st = new Map(r.st.map(q => [q[0], q]));
            for (const p of m.participants) { const q = st.get(p.id); if (q) { p.alive = q[1] === 1; p.respawn = q[1] === 2 ? { left: q[3] } : null; p.kills = q[2]; p.landSpot = q[4]; } }
            m.sort();
            m.phaseIndex = r.ph; m.phaseState = r.ps;
        }
        if (r.lessons) { Object.assign(Lessons.memory(), r.lessons); this.learnt = true; }
        for (const b of r.back || []) { const o = get(s.isDuos ? 't' : 'p', b.id); if (o) s.returnToQueue(o, b.info); }
        if (r.end) {
            x.n--;
            if (m && m._thin) { m._json = r.json; m._thread = null; }
            if (this.waits.has(r.id)) { if (m && m._thin) this.mount(m, r.json); this.arrived(r.id); }
            if (this.learnt) { this.learnt = false; Lessons.keep(); }
            this.trim();
        }
    }

    // Las partidas acabadas hace rato pesan mucho en memoria y en el guardado: se quedan con la clasificación, el
    // registro y las estadísticas, sin construcciones, cofres ni objetos del suelo
    trim() {
        const done = this.sim.activeMatches.filter(m => m.phaseIndex === -1);
        for (const m of done.slice(0, -FULL_ENDED)) {
            if (!m._thin || m._slim || !m._json) continue;
            const o = JSON.parse(m._json);
            for (const k of ['builds', 'chests', 'floorLoot', 'bullets', 'noises', '_standings']) if (Array.isArray(o[k])) o[k] = []; else delete o[k];
            m._json = JSON.stringify(o);
            m._slim = true;
        }
    }

    // Pide a los hilos cómo está cada partida, para guardar el torneo (y apunta lo que haya cambiado hasta entonces)
    snapshot() {
        const list = this.ready && !this.dead ? this.workers.filter(x => x.n) : [];
        if (!list.length) return Promise.resolve();
        const seq = ++this.seq;
        return new Promise(ok => {
            this.snaps.set(seq, { left: list.length, ok });
            for (const x of list) x.w.postMessage({ t: 'snap', seq });
            setTimeout(() => { if (this.snaps.delete(seq)) ok(); }, 4000);   // (que el guardado no espere siempre)
        });
    }

    hasRemote() { return this.sim.activeMatches.some(m => m._thin && !m._quick && m.phaseIndex !== -1); }

    // Algo ha fallado: sus partidas siguen en la página desde lo último que se sabe de ellas
    fail(err) {
        if (this.dead) return;
        console.warn('[hilos] el torneo sigue en la página:', err);
        const s = this.sim;
        this.close();
        for (const r of [...s.activeMatches]) {
            if (!r._thin || r._quick || r.phaseIndex === -1) continue;
            const on = new Map(r.participants.map(p => [p.id, p])), m = this.mount(r, r._json);
            if (!m) continue;
            // (quien ya había caído y vuelto a la cola no resucita)
            for (const p of m.participants) if (p.alive && !on.get(p.id).alive && !on.get(p.id).respawn) p.alive = false;
            m.alivePlayers = m.participants.filter(p => p.alive);
            m.deadPlayers = m.participants.filter(p => !p.alive && !p.respawn);
            m.lastUpdateTime = Date.now();
        }
        for (const id of [...this.waits.keys()]) this.arrived(id);
    }
    close() {
        this.dead = true; this.ready = false;
        this.workers.forEach(x => x.w.terminate());
        this.workers = [];
        for (const w of this.snaps.values()) w.ok();
        this.snaps.clear();
        Lessons.keep();
    }
}
