// ===================== PARTIDAS DE UN TORNEO EN DIRECTO (hilo) =====================
// Juega a su hora varias partidas del torneo que se está viendo o jugando: las que nadie tiene delante. La página
// (LiveThreads.js) le manda cada una en texto (matchState.js) y le va diciendo qué hora es; el hilo da los pasos
// que tocan, los mismos que daría la página, y cuenta lo que cambia. Cuando alguien quiere ver una, la devuelve.
import { ready, receiveWorld, numbers, changes, fail } from './workerEnv.js';

const TICK = 50, SLICE = 30, REPORT = 500, LATE = 2000, BATCH = 5;
let now = Date.now(), target = now;
Date.now = () => now;

const live = new Map();       // id -> { match, track, mem, n, sent }
let L = null, rehydrate = null, toJson = null, busy = false;
let logs = [], pulled = [], snap = null;
const sim = self.sim = { logGlobal: (t) => { logs.push(t); }, deathHeatmap: [], killLog: [], allPlayers: [], teams: [], human: null, scoring: null };
let conf = {};
self.getCutoffTop = () => conf.cutoffTop || 0;
self.getCutoffs = () => conf.cuts || null;

const chan = new MessageChannel();
chan.port1.onmessage = () => run();

self.onmessage = async (e) => {
    const m = e.data;
    try {
        if (m.t === 'init') {
            L = await ready;
            const S = await import('../matchState.js');
            rehydrate = S.rehydrateMatch; toJson = S.matchJson;
            receiveWorld(L, m.channel);
        } else if (m.t === 'go') { target = Math.max(target, m.to); run(); }
        else if (m.t === 'conf') setConf(m.conf);
        else if (m.t === 'add') add(m);
        else if (m.t === 'pull') { const x = live.get(m.id); if (x) { report([x]); pulled.push({ id: m.id, json: toJson(x.match) }); live.delete(m.id); } flush(); }
        else if (m.t === 'snap') { report([...live.values()]); snap = { seq: m.seq, list: [...live].map(([id, x]) => [id, toJson(x.match)]) }; flush(); }
        else if (m.t === 'shift') { now += m.d; target += m.d; for (const x of live.values()) x.match.shiftTime(m.d); }
        else if (m.t === 'reset') { live.clear(); out = []; logs = []; pulled = []; snap = null; sim.deathHeatmap = []; sim.killLog = []; now = target = m.at; }
    } catch (err) { fail(err); }
};

function setConf(c) {
    conf = c;
    Object.assign(sim, c.sim);
    for (const x of live.values()) x.match.scoring = sim.scoring;
}

function add(m) {
    if (!live.size) now = target = Math.max(target, m.at);
    const mem = L.Lessons.memory();
    Object.assign(mem, m.lessons);
    // (los demás del torneo, solo con sus totales; los de esta partida, enteros)
    const byId = new Map(m.players.map(p => [p.id, p])), all = [];
    for (let i = 0; i < m.all.length; i += 6) {
        const id = m.all[i];
        all.push(byId.get(id) || { id, totalPoints: m.all[i + 1], totalKills: m.all[i + 2], totalWins: m.all[i + 3], gamesPlayed: m.all[i + 4], baseMicro: m.all[i + 5] });
    }
    sim.allPlayers = all;
    const teams = (m.teams || []).map(t => ({ ...t, player1: byId.get(t.p1), player2: byId.get(t.p2) }));
    const x = { mem: new Map(m.players.map(p => [p.id, JSON.stringify(mem[p.id])])), back: [], sent: now, alive: '', errors: 0 };
    x.match = rehydrate(JSON.parse(m.json), { allPlayers: all, teams, returnToQueue: (who, info) => x.back.push({ id: who.id, info: info || null }) }, byId);
    if (sim.scoring) x.match.scoring = sim.scoring;
    x.track = [...m.players.map(p => ['p', p]), ...teams.map(t => ['t', t])].map(([k, o]) => ({ k, o, last: { n: numbers(o), h: o.matchHistory.length } }));
    live.set(m.id, x);
}

// Da los pasos que faltan hasta la hora de la página, a ratos (para atender lo que pida entre medias)
function run() {
    if (busy) return;
    busy = true;
    const t0 = performance.now(), from = now, had = live.size;
    try {
        while (live.size && now < target) {
            const d = target - now;
            // (si el ordenador no da para más, pasos algo más largos, como hace la página: el torneo no se retrasa)
            const len = d > LATE ? d / 40 : TICK, n = Math.max(1, Math.min(BATCH, Math.round(d / len))), from = now;
            // Varios pasos seguidos de cada partida antes de pasar a la siguiente: saltando de una a otra en cada
            // paso, el procesador no tiene a mano los datos de ninguna y tardaba bastante más
            const at = (i) => i === n && d <= len * (BATCH + 0.5) ? target : Math.round(from + len * i);
            const end = at(n);
            for (const x of live.values()) {
                for (let i = 1; i <= n; i++) {
                    now = at(i);
                    // (un error suelto de la IA no para el torneo: solo se pierde ese paso)
                    try { x.match.update(); x.errors = 0; } catch (err) { if (++x.errors === 1) errs.push(String(err && err.stack || err).slice(0, 600)); if (x.errors > 400) throw err; }
                    const over = x.match.phaseIndex === -1;
                    if (x.back.length || over || now - x.sent >= REPORT) report([x]);
                    if (over) break;
                }
            }
            now = end;
            if (performance.now() - t0 > SLICE) break;
        }
        if (!live.size) now = Math.max(now, target);
        flush();
        // (para las pruebas: lo trabajado y los pasos dados)
        stat.ms += performance.now() - t0; stat.steps += had * (now - from) / TICK;
    } catch (err) { fail(err); } finally { busy = false; }
    if (live.size && now < target) chan.port2.postMessage(0);
}

// Lo que ha cambiado en cada partida desde la última vez
let out = [], errs = [];
const stat = { ms: 0, steps: 0 };
function report(list) {
    const mem = L.Lessons.memory();
    for (const x of list) {
        const { match } = x, end = match.phaseIndex === -1, r = { id: match.id, end };
        // Al caer, saca ya sus conclusiones (ai/Lessons.js): su próxima partida puede ir en otro hilo
        if (x.back.length) { match._lessonsAt = 0; L.Lessons.sweep(match, now); }
        for (const q of x.track) { const c = changes(q.o, q.last); if (c) (r.ch || (r.ch = [])).push([q.k, q.o.id, c]); }
        // Ficha de la partida: fase y cómo está cada uno (0 fuera, 1 vivo, 2 esperando para volver) con sus bajas
        r.ph = match.phaseIndex; r.ps = match.phaseState;
        r.st = match.participants.map(p => [p.id, p.alive ? 1 : p.respawn ? 2 : 0, p.kills || 0, p.respawn ? p.respawn.left : 0, p.landSpot || null]);
        if (x.back.length || end) {
            for (const [id, was] of x.mem) {
                const j = JSON.stringify(mem[id]);
                if (j !== was) { x.mem.set(id, j); (r.lessons || (r.lessons = {}))[id] = mem[id]; }
            }
            r.back = x.back; x.back = [];
        }
        if (end) { r.json = toJson(match); live.delete(match.id); }
        x.sent = now;
        out.push(r);
    }
}
function flush() {
    const r = { t: 'rep', at: now, m: out, stat };
    if (sim.deathHeatmap.length) { r.heat = sim.deathHeatmap; sim.deathHeatmap = []; }
    if (sim.killLog.length) { r.kills = sim.killLog; sim.killLog = []; }
    if (errs.length) { r.errs = errs; errs = []; }
    if (logs.length) { r.logs = logs; logs = []; }
    if (pulled.length) { r.pulled = pulled; pulled = []; }
    if (snap) { r.snap = snap; snap = null; }
    out = [];
    self.postMessage(r);
}
