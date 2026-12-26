// ===================== TORNEO A CÁMARA RÁPIDA =====================
// El mismo torneo que se ve en directo (Simulation: cola, partidas, puntos, eliminaciones, cambios de
// spot...) con el mismo motor de partidas, pero sin esperar al reloj: cada partida se juega entera en su
// propio hilo (worker.js) y aquí se lleva la cola en orden de hora de torneo. El reloj del torneo solo
// avanza hasta donde han llegado ya todas las partidas en juego, así que todo pasa en el mismo orden que
// en directo aunque unos hilos vayan más rápido que otros.
import { Simulation } from '../Simulation.js';
import * as Lessons from '../ai/Lessons.js';
import { worldCopy } from './worldCopy.js';

const TICK = 50;
const IDLE_MS = 90000;        // los hilos se cierran si no se usan en un rato (cada uno guarda su copia del mapa)

// ---------- hilos ----------
const pool = { workers: [], free: [], timer: 0 };
const maxWorkers = () => Math.max(1, Math.min(14, (navigator.hardwareConcurrency || 4) - 2));

function drop() {
    clearTimeout(pool.timer);
    pool.workers.forEach(w => w.terminate());
    pool.workers = []; pool.free = [];
}
async function openPool(n) {
    clearTimeout(pool.timer);
    n = Math.min(n, maxWorkers());
    const fresh = [];
    while (pool.workers.length + fresh.length < n) fresh.push(new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }));
    if (!fresh.length) return;
    const channel = `stf-fast-${Math.random().toString(36).slice(2)}`;
    const wait = (w, t) => new Promise((ok, no) => {
        w.onmessage = (e) => { if (e.data.t === t) ok(); else if (e.data.t === 'error') no(new Error(e.data.error)); };
        w.onerror = (e) => no(new Error(e.message || 'No arranca el hilo de simulación'));
    });
    try {
        const copy = worldCopy();
        await Promise.all(fresh.map(w => { const p = wait(w, 'listening'); w.postMessage({ t: 'init', channel }); return p; }));
        const ready = Promise.all(fresh.map(w => wait(w, 'ready')));
        const ch = new BroadcastChannel(channel);
        ch.postMessage(await copy);
        await ready;
        ch.close();
    } catch (err) { fresh.forEach(w => w.terminate()); throw err; }
    pool.workers.push(...fresh); pool.free.push(...fresh);
}

// ---------- torneo ----------
const PLAYER_EXTRA = new Set(['matchHistory', 'prevDay']);
const light = (o) => { const r = {}; for (const k of Object.keys(o)) if (!PLAYER_EXTRA.has(k) && typeof o[k] !== 'function') r[k] = o[k]; r.matchHistory = []; return r; };

export class FastSimulation extends Simulation {
    // El jugador del usuario juega como uno más, llevado por la IA
    attachHuman() {
        this.human = null; this.humanTeam = null;
        const mine = this.isDuos ? this.teams.find(t => Simulation.hasHuman(t)) : this.allPlayers.find(p => !this.queue.includes(p) && (p.gamesPlayed || 0) < this.maxGames);
        if (mine && !this.queue.includes(mine)) this.queue.splice(Math.floor(Math.random() * (this.queue.length + 1)), 0, mine);
    }
    startHumanMatch() { }
    elapsedMs() { return this.vt - this.startTime; }
    timeUp() { return this.maxTime > 0 && this.elapsedMs() >= this.maxTime; }

    // En vez de una Match de verdad, una ficha con lo que usa Simulation; la partida la juega un hilo
    makeMatch(players, teams) {
        const ps = players.map(p => ({ id: p.id, nombre: p.nombre, spot: p.spot, alive: true }));
        if (teams) teams.forEach(t => ps.forEach(p => { if (t.spot && (p.id === t.player1.id || p.id === t.player2.id)) p.spot = t.spot; }));
        return { id: this.matchIdCounter, participants: ps, alivePlayers: [...ps], deadPlayers: [], phaseIndex: 0, _players: players, _teams: teams };
    }
    createMatch() {
        super.createMatch();
        const m = this.activeMatches[this.activeMatches.length - 1];
        this._created++;
        m._from = this.vt;
        m._at = this.vt - 1;          // hasta qué hora de torneo se ha jugado ya
        m._log = [];                  // lo que ha contado su hilo y aún no toca apuntar
        this._playing.push(m);
        this._send(m);
    }
    // Manda la partida a un hilo
    _send(m) {
        const mem = Lessons.memory(), lessons = {};
        m._players.forEach(p => { if (mem[p.id]) lessons[p.id] = mem[p.id]; });
        m._job = {
            t: 'match', id: m.id, at: this.vt, elimFinal: m.elimFinal || false, elimPerGame: m.elimPerGame || 0, bounty: m.bounty || null, winsLeft: m.winsLeft || 0, lessons,
            players: m._players.map(light),
            teams: m._teams ? m._teams.map(t => ({ ...light(t), player1: null, player2: null, p1: t.player1.id, p2: t.player2.id })) : null,
            all: this.allPlayers.map(p => ({ id: p.id, totalPoints: p.totalPoints, totalKills: p.totalKills, totalWins: p.totalWins, gamesPlayed: p.gamesPlayed, baseMicro: p.baseMicro })),
            sim: {
                board: this.isDuos ? this.teams.map(t => ({ id: t.id, totalPoints: t.totalPoints, gamesPlayed: t.gamesPlayed, totalWins: t.totalWins, totalKills: t.totalKills })) : null,   // (clasificación: ai/Situation.js)
                lobbyType: this.lobbyType, presetId: this.presetId, maxGames: this.maxGames, totalGames: this.totalGames || 0, maxTime: this.maxTime,
                startTime: this.startTime, isDuos: this.isDuos, rebootMode: this.rebootMode, reload: this.reload, scoring: this.scoring, cutoffTop: this.cutoffTop || 0, cuts: this.cuts || null,
            },
        };
        this._waiting.push(m);
        this._deal();
    }
    _deal() {
        while (this._waiting.length && pool.free.length) {
            const m = this._waiting.shift(), w = pool.free.pop();
            w.onerror = (e) => this._fail(new Error(e.message || 'Error en el hilo de simulación'));
            w.onmessage = ({ data }) => {
                if (data.t === 'error') { this._fail(new Error(data.error)); return; }
                m._at = data.at;
                m._log.push(data);
                if (data.end) { m._at = Infinity; pool.free.push(w); this._deal(); }
                this._advance();
            };
            w.postMessage(m._job);
            m._job = null;
        }
    }

    // Apunta lo que cuentan las partidas hasta la hora del torneo (until incluido o no)
    _apply(inclusive) {
        for (const m of [...this._playing]) {
            while (m._log.length && (m._log[0].at < this.vt || (inclusive && m._log[0].at === this.vt))) this._record(m, m._log.shift());
        }
    }
    _record(m, r) {
        for (const [kind, id, c] of r.ch || []) {
            const o = kind === 't' ? this.teams.find(t => t.id === id) : this._byId.get(id);
            for (const k in c) {
                if (k === '$h') o.matchHistory.unshift(...c.$h);
                else if (k === 'bestWinKills' || k === 'longestKill') o[k] = Math.max(o[k] || 0, c[k]);
                else o[k] = (o[k] || 0) + c[k];
            }
        }
        if (r.alive) {
            const on = new Set(r.alive), wait = new Set(r.wait || []);   // (wait: Reload, esperan para volver: ni vivos ni eliminados)
            m.participants.forEach(p => { p.alive = on.has(p.id); p.respawn = wait.has(p.id) || null; });
            m.alivePlayers = m.participants.filter(p => p.alive);
            m.deadPlayers = m.participants.filter(p => !p.alive && !p.respawn);
        }
        if (r.heat) this.deathHeatmap.push(...r.heat);
        if (r.kills) this.killLog.push(...r.kills);
        if (r.lessons) Object.assign(Lessons.memory(), r.lessons);
        for (const b of r.back || []) this.returnToQueue(this.isDuos ? this.teams.find(t => t.id === b.id) : this._byId.get(b.id), b.info);
        if (r.end) { m.phaseIndex = -1; this._playing = this._playing.filter(x => x !== m); }
    }

    // Avanza el reloj del torneo hasta donde han llegado todas las partidas
    _advance() {
        if (this._completed || this._error) return;
        const before = this.vt;
        while (!this._completed) {
            let until = Infinity;
            for (const m of this._playing) if (m._at < until) until = m._at;
            if (this.vt + TICK > until) break;
            this.vt += TICK;
            this._apply(false);
            this.tryCreateMatch(this.elapsedMs());
            this._apply(true);
            this.checkCompleted(this.elapsedMs());
            if (!this._playing.length && this.vt - before > 3 * 3600000) { this._fail(new Error('El torneo no puede seguir: no hay partidas en juego')); return; }
        }
        const t = performance.now();
        if (this.onProgress && (this._completed || t - (this._shown || 0) > 200)) { this._shown = t; this.onProgress(this); }
    }
    _fail(err) {
        if (this._completed || this._error) return;
        this._error = err;
        drop();
        this.onError(err);
    }

    _begin() {
        this.vt = this.startTime = Date.now();
        this.isRunning = true;
        this._playing = []; this._waiting = []; this._created = 0;
        this._byId = new Map(this.allPlayers.map(p => [p.id, p]));
    }

    // Juega el torneo entero. Devuelve la propia Simulation, ya terminada (como la recibe onComplete)
    async run(maxMinutes, onProgress) {
        const size = this.isDuos ? Math.max(1, Math.floor(this.playersPerMatch / 2)) : this.playersPerMatch;
        const lobbies = this.queue.length / size;
        // (en un open, mientras acaban unas partidas los que ya han caído empiezan otras)
        await openPool(lobbies < 2 ? 1 : Math.ceil(lobbies * 1.7));
        this.maxTime = maxMinutes * 60000;
        this._begin();
        this.onProgress = onProgress;
        try {
            await new Promise((ok, no) => { this.onComplete = ok; this.onError = no; this._advance(); });
        } finally {
            // (si aún quedaba alguna partida acabándose, su hilo ya no sirve para la siguiente)
            if (pool.free.length !== pool.workers.length) drop();
            else pool.timer = setTimeout(drop, IDLE_MS);
        }
        Lessons.keep();
        return this;
    }
}
