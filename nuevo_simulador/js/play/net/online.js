// Partida en red: el recuadro "Jugar online" del menú de jugar.html y el enganche con main.js.
//
// Anfitrión: "Crear sala" -> código -> se unen hasta 3 amigos -> "Empezar partida" (como siempre,
// ahora con bots + los humanos). Invitado: código -> "Unirse" -> espera a que el anfitrión empiece.
// net = { host, guest } lo comparte main.js: net.host es la sala (Room, abajo: una HostSession de
// Host.js por invitado) y net.guest la GuestSession (Guest.js).
import { openRoom, joinRoom, cleanCode, localMode, deviceToken } from './Link.js';
import { HostSession, GUEST_IDS, away } from './Host.js';
import { GuestSession } from './Guest.js';
import { HUMAN_ID, toBot } from '../Human.js';
import { Team } from '../../Team.js';

const $ = (id) => document.getElementById(id);
const TOKEN = 'stf_net_jtoken';
const REJOIN = 'stf_net_jrejoin';   // invitado: sala a la que volver a entrar solo tras un corte (sessionStorage)
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// La sala del anfitrión. main.js la usa como net.host: guest (hay alguien), playersData() (sus
// jugadores para la partida), makeTeams() (dúos), begin(), tick() y feed().
class Room {
    constructor(api, ui) {
        this.api = api;
        this.ui = ui;               // { status, list }
        this.sessions = [];         // HostSession que ya han dicho hola (cada una con su pid)
        this.slotOf = {};           // token -> pid: cada uno vuelve a su plaza y a su jugador
        this.mate = {};             // dúos: pid -> pid del compañero humano (sin entrada: un bot)
        this.match = null;
    }

    get guest() { return this.live().length ? this.live()[0].guest : null; }
    live() { return this.sessions.filter(h => h.guest && !h.closed); }
    bySlot(pid, not = null) { return this.live().find(h => h.pid === pid && h !== not) || null; }

    link(link) {
        const h = new HostSession(link, { pid: null, onHello: (g) => this.hello(h, g), onLeave: () => this.leave(h) });
        this.ui.status('Alguien se está uniendo…');
    }

    hello(h, g) {
        // Su plaza: la de la otra vez (mismo token) o una libre (antes las que no son de nadie)
        let pid = g.token ? this.slotOf[g.token] : null;
        const holder = pid != null ? this.bySlot(pid, h) : null;
        if (pid == null || (holder && holder.guest.token !== g.token)) {
            const free = GUEST_IDS.filter(id => !this.bySlot(id, h));
            const taken = new Set(Object.values(this.slotOf));
            pid = free.find(id => !taken.has(id)) ?? free.find(id => !this.inMatch(id)) ?? null;
        }
        if (pid == null) {   // sala llena
            h.send({ t: 'full' });
            setTimeout(() => h.link.close(), 300);
            return;
        }
        const old = this.bySlot(pid, h);   // (el mismo que vuelve: la conexión nueva sustituye a la vieja)
        if (old) { this.sessions = this.sessions.filter(x => x !== old); old.link.close(); }
        if (g.token) { for (const t in this.slotOf) if (this.slotOf[t] === pid) delete this.slotOf[t]; this.slotOf[g.token] = pid; }
        h.pid = pid;
        this.sessions.push(h);
        // Con la partida en marcha: si ya jugaba en ella (se le cortó), vuelve a su jugador; si no, a la siguiente
        const m = this.api.match();
        if (m && this.inMatch(pid)) { h.begin(m, this.roster); this.api.feed(`${g.name} ha vuelto`); }
        else if (m) h.send({ t: 'note', text: 'La partida ya ha empezado: juegas la siguiente' });
        this.changed(m && !this.inMatch(pid) ? `${g.name} se ha unido, pero la partida ya ha empezado: empezad otra.` : `✅ ${g.name} se ha unido. Pulsa «Empezar partida» cuando estéis todos.`);
    }

    leave(h) {
        if (!this.sessions.includes(h)) return;   // (sustituida por otra, o rechazada)
        this.sessions = this.sessions.filter(x => x !== h);
        const name = h.guest ? h.guest.name : 'Un invitado';
        // Su jugador sigue, con la IA (si vuelve, lo retoma: HostSession.begin)
        const p = h.gp;
        if (p && (p.alive || p.respawn) && this.api.match()) {
            const far = away.get(this.api.match());
            if (far) far.leave(p.id);   // (la partida va en su hilo: allí)
            else {
                toBot(this.api.match(), p);
                if (p.inBus && p.jumpProgress > 1) p.jumpProgress = 0.1 + Math.random() * 0.7;
            }
            this.api.feed(`${name} se ha desconectado (le lleva la IA)`);
        }
        this.changed(`${name} se ha ido. La sala sigue abierta: código ${this.code}`);
    }

    inMatch(pid) { const m = this.api.match(); return !!(m && m.participants.some(p => p.id === pid)); }

    // Jugadores de los invitados para crear la partida
    playersData() { return this.live().map(h => h.guestPlayerData()); }

    // Dúos: los humanos que se han emparejado en la sala van juntos; los demás, con un bot
    makeTeams(players, me) {
        const humans = new Set([HUMAN_ID, ...this.live().map(h => h.pid)]);
        const byId = new Map(players.map(p => [p.id, p]));
        const bots = players.filter(p => !humans.has(p.id));
        const teams = [], used = new Set();
        const add = (a, b) => { teams.push(new Team(teams.length + 1, a, b, a.spot || b.spot || null)); used.add(a.id); used.add(b.id); };
        for (const id of [HUMAN_ID, ...this.live().map(h => h.pid)]) {
            if (used.has(id) || !byId.has(id)) continue;
            const m = this.mateOf(id);
            if (m != null && byId.has(m) && !used.has(m)) add(byId.get(id), byId.get(m));
            else { const bot = bots.find(b => !used.has(b.id)); if (bot) add(byId.get(id), bot); }
        }
        const rest = bots.filter(b => !used.has(b.id));
        for (let i = 0; i + 1 < rest.length; i += 2) add(rest[i], rest[i + 1]);
        return teams;
    }

    mateOf(pid) {
        const m = this.mate[pid];
        return m != null && this.mate[m] === pid && (m === HUMAN_ID || this.bySlot(m)) ? m : null;
    }
    setMate(a, b) {
        for (const id of [a, b]) { const o = this.mate[id]; if (o != null && this.mate[o] === id) delete this.mate[o]; delete this.mate[id]; }
        if (b != null && b !== a) { this.mate[a] = b; this.mate[b] = a; }
        this.changed();
    }

    begin(match, roster) {
        this.match = match;
        this.roster = roster;
        for (const h of this.live()) h.begin(match, roster);
    }
    tick() { for (const h of this.live()) h.tick(); }   // (las diferencias se calculan una vez: Host.js)
    feed(text) { for (const h of this.live()) h.feed(text); }

    // Lista de la sala (aquí y en la pantalla de cada invitado)
    changed(text = null) {
        if (text) this.ui.status(text);
        const people = [{ pid: HUMAN_ID, name: this.api.name() + ' (anfitrión)' }, ...this.live().map(h => ({ pid: h.pid, name: h.guest.name }))];
        const list = people.map(p => ({ ...p, mate: this.mateOf(p.pid) }));
        this.ui.list(list, true, (a, b) => this.setMate(a, b));
        for (const h of this.live()) h.send({ t: 'lobby', list, me: h.pid });
    }
}

// Lista de la sala: quién está y, para los dúos, con quién va cada uno
function renderList(el, list, me, edit = null) {
    if (!list || list.length < 2) { el.innerHTML = ''; return; }
    const name = (pid) => (list.find(p => p.pid === pid) || {}).name || '';
    el.innerHTML = `<b>En la sala (${list.length}/4)</b>` + list.map(p => {
        const opts = edit ? `<select data-mate="${p.pid}" title="Compañero en dúos"><option value="">🤖 un bot</option>${list.filter(q => q.pid !== p.pid).map(q => `<option value="${q.pid}"${p.mate === q.pid ? ' selected' : ''}>${esc(q.name)}</option>`).join('')}</select>`
            : `<span>${p.mate != null ? 'con ' + esc(name(p.mate)) : 'con un bot'}</span>`;
        return `<div class="net-row"><span>${p.pid === me ? '👉 ' : '🎮 '}${esc(p.name)}</span><span class="net-mate">dúo ${opts}</span></div>`;
    }).join('');
    if (edit) for (const s of el.querySelectorAll('select[data-mate]')) s.onchange = () => edit(+s.dataset.mate, s.value === '' ? null : +s.value);
}

export function initOnline(net, api) {
    const box = $('net');
    if (!box) return;
    const status = (t, err = false) => { $('net-status').textContent = t; $('net-status').classList.toggle('err', !!err); };
    let room = null;
    if (localMode()) status('Modo de prueba local (?net=local): solo entre pestañas de este navegador');
    const listEl = document.createElement('div');
    listEl.id = 'net-list';
    $('net-status').after(listEl);
    const st = document.createElement('style');
    st.textContent = '#net-list{margin-top:8px;font-size:.85rem}#net-list>b{display:block;margin-bottom:4px}.net-row{display:flex;justify-content:space-between;gap:8px;padding:3px 0;border-top:1px solid #1e293b}.net-mate{color:#94a3b8}.net-mate select{width:auto;padding:2px 4px;font-size:.8rem}';
    document.head.appendChild(st);

    const busy = (on) => { $('net-host').disabled = on; $('net-join').disabled = on; $('net-code').disabled = on; };

    $('net-host').addEventListener('click', async () => {
        if (room || net.guest) return;
        busy(true);
        status('Creando la sala…');
        const r = new Room(api, { status, list: (l, ed, set) => renderList(listEl, l, HUMAN_ID, set) });
        try {
            // (todas las conexiones entran: la sala decide quién vuelve a su plaza y quién no cabe)
            room = await openRoom({ onGuest: (link) => r.link(link), onStatus: (t) => status(t, true), takeover: true, max: GUEST_IDS.length });
            r.code = room.code;
            net.host = r;
            $('net-code').value = room.code;
            $('net-code').readOnly = true;
            $('net-host').textContent = '📋 Copiar código';
            $('net-host').disabled = false;
            $('net-host').onclick = (e) => {
                e.stopImmediatePropagation();
                navigator.clipboard?.writeText(room.code).then(() => status(`Código ${room.code} copiado. Pásaselo a tus amigos.`), () => { });
            };
            status(`Sala creada. Código: ${room.code} — pásaselo a tus amigos (hasta 3) y espera a que se unan.`);
            // (los que se unan con la pestaña oculta también cuentan: sin noticias en 6 s, fuera)
            setInterval(() => { for (const h of r.sessions) if (!h.closed && Date.now() - h.lastAt > 6000) h.link.close(); }, 1000);
        } catch (e) {
            busy(false);
            status(e.message || String(e), true);
        }
    });

    const join = async (codeArg = null) => {
        if (room || net.guest) return;
        const code = cleanCode(codeArg || $('net-code').value);
        if (!code) { status('Escribe el código que te ha pasado el anfitrión', true); return; }
        busy(true);
        status('Conectando…');
        try {
            const link = await joinRoom(code);
            const gs = new GuestSession(link, {
                onStart: (match, me) => api.enterGuest(match, me),
                onFeed: (t) => api.feed(t),
                onStatus: (t) => status(t, true),
                onClose: () => {
                    if (api.match()) {
                        try { sessionStorage.setItem(REJOIN, JSON.stringify({ code, at: Date.now() })); } catch (e) { /* nada */ }
                        api.guestLost();
                    }
                    else { status('Se ha cortado la conexión con el anfitrión', true); busy(false); }
                    net.guest = null;
                },
            });
            gs.onExtra = (m) => {
                if (m.t === 'lobby') renderList(listEl, m.list, m.me);
                if (m.t === 'note') { status(m.text); api.feed(m.text); }
            };
            net.guest = gs;
            gs.hello(api.name(), api.spot(), deviceToken(TOKEN));
            $('play').disabled = true;
            $('play').textContent = '⏳ Esperando al anfitrión';
            status('✅ Conectado. La partida empieza cuando el anfitrión pulse «Empezar partida».');
        } catch (e) {
            busy(false);
            status(e.message || String(e), true);
        }
    };
    $('net-join').addEventListener('click', () => join());
    $('net-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('net-join').click(); });

    // Se le cortó en mitad de una partida y ha vuelto al menú: vuelve a entrar solo (a su mismo jugador)
    try {
        const r = JSON.parse(sessionStorage.getItem(REJOIN) || 'null');
        sessionStorage.removeItem(REJOIN);
        if (r && Date.now() - r.at < 15 * 60 * 1000) { $('net-code').value = r.code; setTimeout(() => join(r.code), 300); }
    } catch (e) { /* nada */ }
}
