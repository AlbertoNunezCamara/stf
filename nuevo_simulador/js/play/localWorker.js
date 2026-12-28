// ===================== LA PARTIDA DEL MODO JUGAR, EN SU HILO =====================
// Lleva la partida entera (bots, disparos, construcciones, tormenta) mientras la página solo mueve a tu jugador y
// dibuja: así, por mucho que piensen los bots, la imagen no espera. Habla con la página igual que el anfitrión de
// una sala con su invitado (net/Host.js y net/Guest.js), pero sin red: con mensajes entre hilos y el mismo reloj.
// El lado de la página es localGame.js. También lleva las partidas con personas de un torneo o de una sala, que llegan
// ya creadas (o empezadas) y con los invitados que estén jugándolas: su lado de la página es awayMatch.js.
import { ready, mount, joinMatch, matchNews, fail } from '../fast/workerEnv.js';

const TICK = 50, SLICE = 4;   // ms por paso; jugadores que piensan entre rato y rato libre (para atender al jugador)
self.requestAnimationFrame = (f) => setTimeout(() => f(performance.now()), 16);   // (puertas: también con la pestaña oculta)

let L = null, X = null, match = null, host = null, me = null, toHost = () => { };
let far = null, paused = false, beat = 0;   // (partida de un torneo o de una sala: { x, guests, news, conf })
let mem = null, learnt = null, dead = -1, talk = 0, was = null, stat = { ms: 0, max: 0, ticks: 0, snap: 0 };
const post = (o) => self.postMessage(o);
const link = { bufferedAmount: 0, send: post, onMessage: (f) => { toHost = f; }, onClose() { }, close() { } };

const chan = new MessageChannel();
chan.port1.onmessage = () => pump();

self.onmessage = async ({ data: m }) => {
    try {
        if (m.t === 'init') {
            L = await ready;
            const [H, Human, D, P, T, S] = await Promise.all([import('./net/Host.js'), import('./Human.js'), import('../townDoors.js'), import('../Player.js'), import('../Team.js'), import('../matchState.js')]);
            X = { ...H, Human, ...P, ...T, ...S };
            H.seeAll();
            mount(L, m.world);
            D.mountDoors(m.doors);
            post({ t: 'ready' });
        } else if (m.t === 'begin') begin(m);
        else if (m.t === 'adopt') adopt(m);
        else if (m.t === 'conf') { if (far) setConf(m.conf); }
        else if (m.t === 'pause') paused = m.on;
        else if (m.t === 'shift') { if (match) match.shiftTime(m.d); }
        else if (m.t === 'stop') { stop(); post({ t: 'idle' }); }
        else if (m.t === 'g') { const g = far && far.guests.get(m.pid); if (g) g.link.hear(m.m); }
        else if (m.t === 'join') { if (far) { drop(m.pid); guest(m.pid).begin(match, m.roster); } }
        else if (m.t === 'buf') { const g = far && far.guests.get(m.pid); if (g) g.link.bufferedAmount = m.n; }
        else if (m.t === 'leave') leave(m.pid);
        else if (m.t === 'name') { const p = match && match.participants.find(q => q.id === m.pid); if (p) p.nombre = m.name; }
        else if (host) hear(m);
    } catch (err) { fail(err); }
};

function begin(m) {
    self.sim = { ...m.sim, logGlobal: (text) => post({ t: 'log', text: String(text) }), deathHeatmap: [], killLog: [], allPlayers: [] };
    const players = m.records.map(j => new X.Player(j)), by = new Map(players.map(p => [p.id, p]));
    self.sim.allPlayers = players;
    mem = L.Lessons.memory();
    Object.assign(mem, m.lessons);
    learnt = new Map(players.map(p => [p.id, JSON.stringify(mem[p.id])]));
    const teams = m.teams ? m.teams.map(t => new X.Team(t.id, by.get(t.a), by.get(t.b), t.spot)) : null;
    match = L.createMatch({ id: 1, players, allPlayers: players, scoring: m.scoring, rebootMode: false, teams, reload: m.reload });
    host = new X.HostSession(link, { pid: m.me });
    host.begin(match, { records: m.records });
    me = host.gp;
    was = [me.x, me.y, me.z];
    run();
}
function run() { clearInterval(beat); beat = setInterval(tick, TICK); }

// ---------- Una partida que viene de la página (torneo o sala), por donde vaya ----------
const real = Date.now.bind(Date);
function adopt(m) {
    stop();
    Date.now = m.ahead ? () => real() + m.ahead : real;   // (la hora del torneo: simClock.js)
    // El mapa, entero, y luego con lo que ya esté roto y las puertas que estén abiertas
    L.World.restoreObjects(); L.Builds.restoreMap(); L.World.doors.closeAll();
    self.sim = { logGlobal: (t) => far.logs.push(String(t)), deathHeatmap: [], killLog: [], allPlayers: [] };
    far = { guests: new Map(), logs: [] };
    setConf(m.conf);
    const x = far.x = joinMatch(L, X.rehydrateMatch, self.sim, m.match);
    match = x.match;
    for (const p of match.participants) if (p.isHuman && !p.input) p.input = { dx: 0, dy: 0, sprint: false, jump: false };
    X.applyWorld(m.world);
    host = new X.HostSession(link, { pid: m.me });
    host.resume(match, true);
    me = host.gp;
    was = me ? [me.x, me.y, me.z] : null;
    for (const pid of m.guests) guest(pid).resume(match);
    paused = m.paused;
    send();
    run();
}
function stop() {
    clearInterval(beat);
    if (host) host.closed = true;
    if (far) for (const pid of [...far.guests.keys()]) drop(pid);
    host = me = match = far = learnt = null;
    going = paused = false; dead = -1; talk = 0; toHost = () => { };
    stat = { ms: 0, max: 0, ticks: 0, snap: 0 };
}
function setConf(c) {
    Object.assign(self.sim, c.sim);
    self.sim.winners = c.winners; self.sim.elimFinalMatchId = c.elimFinalMatchId;
    self.getCutoffTop = () => c.cutoffTop || 0;
    self.getCutoffs = () => c.cuts || null;
    if (match && c.sim.scoring) match.scoring = c.sim.scoring;
}
// Un invitado: su conexión está en la página, que pasa los mensajes
function guest(pid) {
    const l = { bufferedAmount: 0, hear: () => { }, send: (m) => post({ t: 'to', pid, m }), onMessage: (f) => { l.hear = f; }, onClose() { }, close() { } };
    const g = new X.HostSession(l, { pid });
    far.guests.set(pid, g);
    return g;
}
function drop(pid) { const g = far.guests.get(pid); if (g) { g.closed = true; far.guests.delete(pid); } }
function leave(pid) {   // (se ha ido: su jugador, con la IA)
    if (!far) return;
    drop(pid);
    const p = match.participants.find(q => q.id === pid);
    if (!p || !p.isHuman) return;
    X.Human.toBot(match, p);
    if (p.inBus && p.jumpProgress > 1) p.jumpProgress = 0.1 + Math.random() * 0.7;
}
// Lo que cambia en el torneo: totales, bajas, registro y quién vuelve a la cola
function news() {
    const r = matchNews(L, far.x, Date.now()), s = self.sim;
    if (s.deathHeatmap.length) { r.heat = s.deathHeatmap; s.deathHeatmap = []; }
    if (s.killLog.length) { r.kills = s.killLog; s.killLog = []; }
    if (far.logs.length) { r.logs = far.logs; far.logs = []; }
    return r.ch || r.back || r.end || r.heat || r.kills || r.logs || r.lessons ? r : null;
}

// ---------- Lo que manda la página: su estado (posición, mirada...) y lo que hace ----------
// Tras cada cosa que hace, se contesta ya, sin esperar al siguiente paso: disparar, construir o editar se ven enseguida
const BUSY = new Set(['primary', 'build', 'editAim']);   // (llegan en cada imagen mientras se mantiene el botón)
const mark = () => `${me._shotSeq}|${me._swingAt}|${me._buildAt}|${me._switchAt}|${me.isHealing}|${me._note && me._note.t}|${(match.builds || []).length}|${match.floorLoot.length}|${me.editing ? JSON.stringify([me.editing.view, me.editing.paint]) : ''}`;
function hear(m) {
    if (m.t !== 'c') {
        toHost(m);
        if (m.t === 'st' && me) was = [me.x, me.y, me.z];
        return;
    }
    const k = BUSY.has(m.n) ? mark() : null;
    toHost(m);
    moved();
    if (m.n !== 'interact' && (k === null || mark() !== k)) send();
}

// El motor ha movido a tu jugador (una pared que te aparta, un suelo que te sube): se lo dice a la página, que es quien lo lleva
function moved() {
    if (!me) return;
    const now = [me.x, me.y, me.z], d = now.map((v, i) => (v || 0) - (was[i] || 0));
    was = now;
    if (!me.alive || me.inBus || me.isFlying || me.isShockwaving || me.carriedBy != null) return;
    if (d.some(v => Math.abs(v) > 1e-6)) post({ t: 'mv', d });
}

// ---------- Los pasos de la partida ----------
let going = false, t0 = 0;
function tick() {
    if (!match || paused || (far && far.over)) return;
    t0 = performance.now();
    match.stepOn(0);         // (que empiece el paso y lo deje a medias: Match.update)
    try { match.update(); } catch (err) { console.error(err); }
    stat.ms += performance.now() - t0;
    going = true;
    pump();
}
function pump() {
    if (!going) return;
    const a = performance.now();
    const done = match.stepOn(SLICE);
    stat.ms += performance.now() - a;
    if (!done) { chan.port2.postMessage(0); return; }
    going = false;
    stat.ticks++; stat.max = Math.max(stat.max, performance.now() - t0);
    if (me && me.teammate && !me.teammate.isHuman) X.Human.dropTogether(me);
    moved();
    const r = far && news();
    if (r) post({ t: 'rep', r });      // (antes que la imagen: al caer, ya están el puesto y los puntos)
    send();
    after();
    // (se acabó: la página se queda con ella y este hilo, libre para otra)
    if (r && r.end) { far.over = true; post({ t: 'over' }); }
}
function send() { const a = performance.now(); host.tick(true); if (far) toGuests(); stat.snap += performance.now() - a; }

// (las diferencias, una vez para todos: Host.js; aparte, el que vaya atascado)
function toGuests() {
    let first = true;
    for (const g of far.guests.values()) if (g.own || first) { g.tick(true); first = first && !!g.own; }
}

// Lo que aprenden los bots al caer (se guarda en la página) y lo que dice tu compañero
function after() {
    if (!far) if (match.deadPlayers.length !== dead || match.phaseIndex === -1 && learnt) {
        dead = match.deadPlayers.length;
        const now = Date.now(), end = match.phaseIndex === -1;
        match._lessonsAt = 0; L.Lessons.sweep(match, now);
        let out = null;
        for (const [id, j0] of learnt) { const j = JSON.stringify(mem[id]); if (j !== j0) { learnt.set(id, j); (out || (out = {}))[id] = mem[id]; } }
        if (out) post({ t: 'lessons', of: out });
        if (end) learnt = null;
    }
    const bd = me && me.team != null && match._boards && match._boards[me.team], last = bd && bd.log[0];
    if (last && last.t > talk) { post({ t: 'talk', team: me.team, log: bd.log.filter(l => l.t > talk).map(l => ({ t: l.t, from: l.from, text: l.text })) }); talk = last.t; }
    if (stat.ticks >= 40) { post({ t: 'stat', ...stat }); stat = { ms: 0, max: 0, ticks: 0, snap: 0 }; }
}
