// ===================== UNA PARTIDA A TODA VELOCIDAD (hilo) =====================
// Juega partidas enteras con el motor de siempre (Match, IA, construcciones...) sin esperar al reloj:
// el tiempo lo pone este hilo, de 50 en 50 ms, igual que el torneo en directo. Cada partida va en su hilo
// y va contando a la página (FastTournament.js) lo que cambia, con la hora de torneo a la que pasa.
import { ready, receiveWorld, numbers, changes, fail } from './workerEnv.js';

const TICK = 50;
let now = Date.now();
Date.now = () => now;

self.onmessage = async (e) => {
    const m = e.data;
    try {
        const L = await ready;
        if (m.t === 'init') {
            receiveWorld(L, m.channel);
        } else if (m.t === 'match') play(L, m);
    } catch (err) { fail(err); }
};

function play(L, job) {
    const { createMatch, Lessons } = L;
    now = job.at;
    const S = job.sim;
    const sim = self.sim = {
        ...S, logGlobal() { }, deathHeatmap: [], killLog: [], allPlayers: job.all, human: null,
    };
    self.getCutoffTop = () => S.cutoffTop;
    self.getCutoffs = () => S.cuts;
    const mem = Lessons.memory();
    for (const id of Object.keys(job.lessons)) mem[id] = job.lessons[id];

    const byId = new Map(job.players.map(p => [p.id, p]));
    const teams = job.teams ? job.teams.map(t => ({ ...t, player1: byId.get(t.p1), player2: byId.get(t.p2) })) : null;
    const all = job.all.map(p => byId.get(p.id) || p);
    let back = [];
    const match = createMatch({
        id: job.id, players: job.players, allPlayers: all, scoring: S.scoring, rebootMode: S.rebootMode, teams, reload: S.reload,
        onReturnToQueue: (who, info) => back.push({ id: who.id, info: info || null }),
    });
    match.elimFinal = job.elimFinal;
    match.elimPerGame = job.elimPerGame;
    if (job.bounty) match.bounty = job.bounty;
    match.winsLeft = job.winsLeft;

    const track = [...job.players.map(p => ['p', p]), ...(teams || []).map(t => ['t', t])]
        .map(([k, o]) => ({ k, o, last: { n: numbers(o), h: o.matchHistory.length } }));
    const learnt = new Map(job.players.map(p => [p.id, JSON.stringify(mem[p.id])]));
    const aliveKey = () => match.alivePlayers.length + '/' + match.participants.filter(p => p.respawn).length;   // (Reload: quien espera no está ni vivo ni eliminado)
    let heat = 0, kills = 0, alive = aliveKey(), n = 0, errors = 0;

    for (; ; now += TICK, n++) {
        // (un error suelto de la IA no para el torneo, como en directo: allí solo se pierde ese paso)
        try { match.update(); errors = 0; } catch (err) { if (++errors === 1) console.error(err); if (errors > 400) throw err; }
        const end = match.phaseIndex === -1;
        if (!back.length && !end && n % 20) continue;
        // Al caer, saca ya sus conclusiones (ai/Lessons.js lo hace a los 0,4 s): su próxima partida va en otro hilo
        if (back.length) { match._lessonsAt = 0; Lessons.sweep(match, now); }
        const r = { t: 'go', at: now, end };
        for (const x of track) { const c = changes(x.o, x.last); if (c) (r.ch || (r.ch = [])).push([x.k, x.o.id, c]); }
        if (aliveKey() !== alive) { alive = aliveKey(); r.alive = match.alivePlayers.map(p => p.id); r.wait = match.participants.filter(p => p.respawn).map(p => p.id); }
        if (sim.deathHeatmap.length > heat) { r.heat = sim.deathHeatmap.slice(heat); heat = sim.deathHeatmap.length; }
        if (sim.killLog.length > kills) { r.kills = sim.killLog.slice(kills); kills = sim.killLog.length; }
        if (back.length || end) {
            for (const p of job.players) {
                const j = JSON.stringify(mem[p.id]);
                if (j !== learnt.get(p.id)) { learnt.set(p.id, j); (r.lessons || (r.lessons = {}))[p.id] = mem[p.id]; }
            }
            r.back = back; back = [];
        }
        self.postMessage(r);
        if (end) return;
    }
}
