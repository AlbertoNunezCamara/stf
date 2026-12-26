// ===================== UNA PARTIDA A TODA VELOCIDAD (hilo) =====================
// Juega partidas enteras con el motor de siempre (Match, IA, construcciones...) sin esperar al reloj:
// el tiempo lo pone este hilo, de 50 en 50 ms, igual que el torneo en directo. Cada partida va en su hilo
// y va contando a la página (FastTournament.js) lo que cambia, con la hora de torneo a la que pasa.
self.window = self;
self.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() { }, createElement: () => ({ style: {} }) };

const TICK = 50;
let now = Date.now();
Date.now = () => now;

const ready = (async () => {
    const [W, CU, Builds, M, Lessons, Loot, copy] = await Promise.all([import('../World.js'), import('../constants_utils.js'),
        import('../Builds.js'), import('../matchFactory.js'), import('../ai/Lessons.js'), import('../Loot.js'), import('./worldCopy.js')]);
    return { World: W.World, restoreWorld: W.restoreWorld, CU, Builds, createMatch: M.createMatch, Lessons, Loot, copy };
})();

// El mapa llega por un canal común: se serializa una vez para todos los hilos
self.onmessage = async (e) => {
    const m = e.data;
    try {
        const L = await ready;
        if (m.t === 'init') {
            const ch = new BroadcastChannel(m.channel);
            ch.onmessage = ({ data }) => { ch.close(); try { mount(L, data); self.postMessage({ t: 'ready' }); } catch (err) { fail(err); } };
            self.postMessage({ t: 'listening' });
        } else if (m.t === 'match') play(L, m);
    } catch (err) { fail(err); }
};
const fail = (err) => self.postMessage({ t: 'error', error: String((err && err.stack) || err) });

function mount(L, c) {
    L.copy.applyTables(L.CU, c.tables);
    Object.assign(L.Loot.MAG_SIZE, c.mag);
    const W = L.restoreWorld(c.world, L.copy.groundFrom(c.ground));
    if (W.restoreObjects) W.restoreObjects();      // (entero, aunque se hubiera roto algo jugando)
    L.Builds.restoreMap();
    // Sin puertas (como el torneo visto en 2D: los huecos quedan abiertos) y con la forma común de las piezas
    const same = new Map();
    W.mapMatch = { builds: W.mapMatch.builds.map(q => { const p = L.Builds.pieceShape(q); p.shut = undefined; same.set(q, p); return p; }) };
    if (W.shots) W.shots.ob = W.shots.ob.map(o => same.get(o) || o);   // (línea de tiro: mismas piezas)
}

// Totales que cambian durante la partida: se mandan como sumas (lo que han subido), para que dé igual
// que el jugador ya esté en otra partida cuando se apunta algo de esta
const MAXED = ['bestWinKills', 'longestKill'];
const numbers = (o) => { const r = {}; for (const k in o) if (k !== 'id' && typeof o[k] === 'number') r[k] = o[k]; return r; };
function changes(o, last) {
    let c = null;
    for (const k in o) {
        const v = o[k];
        if (typeof v !== 'number' || k === 'id' || v === (last.n[k] || 0)) continue;
        (c || (c = {}))[k] = MAXED.includes(k) ? v : v - (last.n[k] || 0);
        last.n[k] = v;
    }
    const add = o.matchHistory.length - last.h;
    if (add > 0) { (c || (c = {})).$h = o.matchHistory.slice(0, add); last.h = o.matchHistory.length; }
    return c;
}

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
