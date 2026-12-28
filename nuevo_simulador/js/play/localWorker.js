// ===================== LA PARTIDA DEL MODO JUGAR, EN SU HILO =====================
// Lleva la partida entera (bots, disparos, construcciones, tormenta) mientras la página solo mueve a tu jugador y
// dibuja: así, por mucho que piensen los bots, la imagen no espera. Habla con la página igual que el anfitrión de
// una sala con su invitado (net/Host.js y net/Guest.js), pero sin red: con mensajes entre hilos y el mismo reloj.
// El lado de la página es localGame.js.
import { ready, mount, fail } from '../fast/workerEnv.js';

const TICK = 50, SLICE = 4;   // ms por paso; jugadores que piensan entre rato y rato libre (para atender al jugador)
self.requestAnimationFrame = (f) => setTimeout(() => f(performance.now()), 16);   // (puertas: también con la pestaña oculta)

let L = null, X = null, match = null, host = null, me = null, toHost = () => { };
let mem = null, learnt = null, dead = -1, talk = 0, was = null, stat = { ms: 0, max: 0, ticks: 0, snap: 0 };
const post = (o) => self.postMessage(o);
const link = { bufferedAmount: 0, send: post, onMessage: (f) => { toHost = f; }, onClose() { }, close() { } };

const chan = new MessageChannel();
chan.port1.onmessage = () => pump();

self.onmessage = async ({ data: m }) => {
    try {
        if (m.t === 'init') {
            L = await ready;
            const [H, Human, D, P, T] = await Promise.all([import('./net/Host.js'), import('./Human.js'), import('../townDoors.js'), import('../Player.js'), import('../Team.js')]);
            X = { ...H, Human, ...P, ...T };
            H.seeAll();
            mount(L, m.world);
            D.mountDoors(m.doors);
            post({ t: 'ready' });
        } else if (m.t === 'begin') begin(m);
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
    setInterval(tick, TICK);
}

// ---------- Lo que manda la página: su estado (posición, mirada...) y lo que hace ----------
// Tras cada cosa que hace, se contesta ya, sin esperar al siguiente paso: disparar, construir o editar se ven enseguida
const BUSY = new Set(['primary', 'build', 'editAim']);   // (llegan en cada imagen mientras se mantiene el botón)
const mark = () => `${me._shotSeq}|${me._swingAt}|${me._buildAt}|${me._switchAt}|${me.isHealing}|${me._note && me._note.t}|${(match.builds || []).length}|${match.floorLoot.length}|${me.editing ? JSON.stringify([me.editing.view, me.editing.paint]) : ''}`;
function hear(m) {
    if (m.t !== 'c') {
        toHost(m);
        if (m.t === 'st') was = [me.x, me.y, me.z];
        return;
    }
    const k = BUSY.has(m.n) ? mark() : null;
    toHost(m);
    moved();
    if (m.n !== 'interact' && (k === null || mark() !== k)) send();
}

// El motor ha movido a tu jugador (una pared que te aparta, un suelo que te sube): se lo dice a la página, que es quien lo lleva
function moved() {
    const now = [me.x, me.y, me.z], d = now.map((v, i) => (v || 0) - (was[i] || 0));
    was = now;
    if (!me.alive || me.inBus || me.isFlying || me.isShockwaving || me.carriedBy != null) return;
    if (d.some(v => Math.abs(v) > 1e-6)) post({ t: 'mv', d });
}

// ---------- Los pasos de la partida ----------
let going = false, t0 = 0;
function tick() {
    if (!match) return;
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
    if (me.teammate && !me.teammate.isHuman) X.Human.dropTogether(me);
    moved();
    send();
    after();
}
function send() { const a = performance.now(); host.tick(true); stat.snap += performance.now() - a; }

// Lo que aprenden los bots al caer (se guarda en la página) y lo que dice tu compañero
function after() {
    if (match.deadPlayers.length !== dead || match.phaseIndex === -1 && learnt) {
        dead = match.deadPlayers.length;
        const now = Date.now(), end = match.phaseIndex === -1;
        match._lessonsAt = 0; L.Lessons.sweep(match, now);
        let out = null;
        for (const [id, j0] of learnt) { const j = JSON.stringify(mem[id]); if (j !== j0) { learnt.set(id, j); (out || (out = {}))[id] = mem[id]; } }
        if (out) post({ t: 'lessons', of: out });
        if (end) learnt = null;
    }
    const bd = me.team != null && match._boards && match._boards[me.team], last = bd && bd.log[0];
    if (last && last.t > talk) { post({ t: 'talk', team: me.team, log: bd.log.filter(l => l.t > talk).map(l => ({ t: l.t, from: l.from, text: l.text })) }); talk = last.t; }
    if (stat.ticks >= 40) { post({ t: 'stat', ...stat }); stat = { ms: 0, max: 0, ticks: 0, snap: 0 }; }
}
