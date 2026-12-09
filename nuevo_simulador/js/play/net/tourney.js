// Torneo y Carrera online (index.html): dos personas, cada una en su ordenador.
//
// Anfitrión: crea la sala desde el menú ONLINE y luego monta el torneo o lleva su carrera como
// siempre. Mientras el invitado esté conectado, cada torneo que lance (suelto, o de su carrera si él
// juega ese evento) lleva también al invitado como un jugador más de la cola: según el sorteo de
// cada lobby, a veces coinciden en la misma partida y casi siempre no. Todas las partidas se
// ejecutan en el navegador del anfitrión; la del invitado se le manda como en el modo Jugar online
// (Host.js / Guest.js). Si el invitado no está conectado, su jugador lo lleva la IA.
//
// Invitado: no puede tocar nada del torneo ni de la carrera; ve los menús del anfitrión (Mirror.js)
// y, cuando le sale partida, la juega a pantalla completa.
import { openRoom, joinRoom, cleanCode, localMode } from './Link.js';
import { HostSession, GUEST_ID } from './Host.js';
import { GuestSession } from './Guest.js';
import { captureUI, pack, unpack, showUI, makeReadOnly } from './Mirror.js';
import { PlayView } from '../PlayView.js';
import { HUMAN_ID } from '../Human.js';
import { fillSpotSelect, chosenSpot } from '../spot.js';
import { initWorld } from '../../World.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const KILL = /eliminó|derribó|noqueó|mató|eliminad/i;
const MODES = { torneo: 'Torneo online', carrera: 'Carrera online' };

const S = {
    role: null,         // 'host' | 'guest'
    mode: 'torneo',
    room: null,         // anfitrión: sala abierta (Link.openRoom)
    host: null,         // anfitrión: HostSession del invitado conectado
    guest: null,        // invitado: GuestSession
    code: '',
};

export function initOnlineTourney() {
    if (!$('net-panel')) return;
    injectStyle();
    fillSpotSelect($('net-t-spot'));
    try { $('net-t-name').value = localStorage.getItem('stf_play_name') || ''; } catch (e) { /* nada */ }
    $('net-t-name').addEventListener('input', () => { try { localStorage.setItem('stf_play_name', $('net-t-name').value.trim().slice(0, 18)); } catch (e) { /* nada */ } });
    for (const b of document.querySelectorAll('[data-net-create]')) b.addEventListener('click', () => createRoom(b.dataset.netCreate));
    $('net-t-join').addEventListener('click', () => join());
    $('net-t-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') join(); });
    if (localMode()) status('Modo de prueba local (?net=local): solo entre pestañas de este navegador');

    // Simulation.createMatch avisa de cada partida nueva con el invitado dentro
    globalThis.onGuestMatch = (match) => hostGuestMatch(match);
    // main.js (launchTournament): añade al invitado a la lista de jugadores
    window.__netTournamentPlayers = (list, config) => addGuestTo(list, config);
    // Depuración desde la consola
    window.__netOnline = { S, get view() { return view; }, get match() { return gMatch; }, get me() { return gMe; } };
}

const status = (t, err = false) => { const el = $('net-t-status'); if (el) { el.textContent = t; el.classList.toggle('err', !!err); } };
const playerName = () => ($('net-t-name').value || '').trim().slice(0, 18) || (S.role === 'host' ? 'Anfitrión' : 'Invitado');

// ====================================================================================
// Anfitrión
// ====================================================================================
async function createRoom(mode) {
    if (S.role) return;
    S.mode = mode;
    setBusy(true);
    status('Creando la sala…');
    try {
        S.room = await openRoom({ onGuest: onGuestLink, onStatus: (t) => status(t, true) });
    } catch (e) { setBusy(false); status(e.message || String(e), true); return; }
    S.role = 'host';
    S.code = S.room.code;
    status(`Sala creada: ${S.code}. Pásale el código a tu amigo.`);
    showBadge();
    setInterval(hostTick, 50);
    setInterval(hostUI, 1000);
    // Al torneo o a la carrera, como siempre
    const nav = document.querySelector(`.menu-nav-item[data-section="${mode}"]`);
    if (nav) nav.click();
}

function onGuestLink(link) {
    const h = new HostSession(link, {
        onHello: (g) => {
            S.lastUI = null;          // que le llegue la pantalla ya
            S.lastUIAt = 0;
            S.sentPause = S.sentPts = null;   // y la pausa y sus puntos
            S.mirrorOn = true;
            showBadge();
            link.send({ t: 'room', mode: S.mode, code: S.code, host: hostName() });
            // Si vuelve a entrar con una partida suya en marcha, la retoma
            const m = guestActiveMatch();
            if (m) h.begin(m);
        },
        onLeave: () => {
            if (h.gp && h.gp.alive) h.gp.isHuman = false;   // su jugador sigue, con la IA
            if (S.host === h) S.host = null;
            if (S.room && S.room.reopen) S.room.reopen();
            showBadge();
        },
    });
    h.onExtra = (m) => {
        if (m.t === 'mv') { S.mirrorOn = !!m.on; if (m.on) S.lastUI = null; }
    };
    S.host = h;
    showBadge();
}

const hostName = () => { const s = window.sim; const me = s && s.allPlayers && s.allPlayers.find(p => p.id === HUMAN_ID); return me ? me.nombre : playerName(); };
const connected = () => !!(S.host && S.host.guest && !S.host.closed);

function guestActiveMatch() {
    const s = window.sim;
    if (!s || !s.activeMatches) return null;
    return s.activeMatches.find(m => m.phaseIndex !== -1 && m.alivePlayers.some(p => p.id === GUEST_ID)) || null;
}

// Lista de jugadores de un torneo que va a empezar: con el invitado (individual; en Carrera, solo
// en los eventos que juega el anfitrión)
function addGuestTo(list, config) {
    if (S.role !== 'host' || !connected() || config.isDuos) return list;
    if (list.some(d => d.id === GUEST_ID)) return list;
    if (config.careerEvent && !list.some(d => d.id === HUMAN_ID)) return list;
    return [...list, { ...S.host.guestPlayerData(), isHuman: true }];
}

// Partida nueva del torneo con el invitado: si está conectado, la juega él; si no, la IA
function hostGuestMatch(match) {
    const g = match.participants.find(p => p.id === GUEST_ID);
    if (!g) return;
    if (g.globalPlayer) g.globalPlayer.isHuman = true;   // (que no le cambien el spot: spotMoves.js)
    if (S.role === 'host' && connected()) S.host.begin(match);
}

function hostTick() {
    const h = S.host;
    // Jugando su partida, el aviso de la sala va arriba en el centro (abajo a la derecha tapa el inventario)
    const badge = $('net-badge');
    if (badge) badge.classList.toggle('in-play', !!window.__playOpen);
    hookFeed();
    if (connected()) hostStatus();
    if (!h || h.closed || !h.match) return;
    h.tick();
    if (h.match.phaseIndex === -1) h.match = null;   // (la última instantánea ya lleva el final)
}

// Pausa del torneo y puntos del invitado (total y puesto en la clasificación), cuando cambian
function hostStatus() {
    const s = window.sim;
    const paused = !!(s && s.isRunning && s.isPaused);
    if (paused !== S.sentPause) { S.sentPause = paused; S.host.send({ t: 'pause', on: paused }); }
    const all = (s && s.allPlayers) || [];
    const g = all.find(p => p.id === GUEST_ID);
    if (!g) return;
    const total = g.totalPoints || 0;
    const rank = 1 + all.filter(p => (p.totalPoints || 0) > total).length;
    const key = `${total}|${rank}|${all.length}`;
    if (key !== S.sentPts) { S.sentPts = key; S.host.send({ t: 'pts', total, rank, of: all.length }); }
}

// Bajas de la partida del invitado, a su HUD
function hookFeed() {
    const s = window.sim;
    if (!s || s._netFeedHooked || typeof s.logGlobal !== 'function') return;
    s._netFeedHooked = true;
    const orig = s.logGlobal.bind(s);
    s.logGlobal = (msg) => {
        orig(msg);
        const h = S.host;
        if (!h || !h.match) return;
        const m = String(msg).match(/^(.*)\s*\(Partida #(\d+)\)\s*$/);
        if (m && Number(m[2]) === h.match.id && KILL.test(m[1])) h.feed(m[1].trim());
    };
}

// Pantalla del anfitrión para el invitado (si ha cambiado; como mucho una vez por segundo)
async function hostUI() {
    if (!connected() || S.uiBusy || S.mirrorOn === false) return;   // (jugando su partida no la mira)
    S.uiBusy = true;
    try {
        const { html, meta } = await captureUI();
        const key = html + JSON.stringify(meta);
        if (key !== S.lastUI) {
            S.lastUI = key;
            S.host.send({ t: 'ui', ...(await pack(html)), meta });
        }
    } catch (e) { console.warn('[red] copia de la pantalla', e); }
    S.uiBusy = false;
}

function showBadge() {
    let b = $('net-badge');
    if (!b) {
        b = document.createElement('div');
        b.id = 'net-badge';
        b.className = 'net-badge';
        document.body.appendChild(b);
        b.addEventListener('click', (e) => {
            if (e.target.closest('[data-net-copy]')) navigator.clipboard?.writeText(S.code);
        });
    }
    const g = S.host && S.host.guest;
    const who = connected() ? `✅ ${esc(g.name)} conectado` : (S.host ? 'Alguien se está uniendo…' : 'Esperando a tu amigo…');
    b.innerHTML = `<b>🌐 ${MODES[S.mode]}</b> · Sala <span class="net-code" data-net-copy title="Copiar">${esc(S.code)}</span><span class="nb-who">${who}</span>`;
    status(connected() ? `${g.name} se ha unido. Monta el torneo o entra en tu carrera: jugará contigo.` : `Sala ${S.code} abierta. Esperando al invitado…`);
}

// ====================================================================================
// Invitado
// ====================================================================================
let view = null, gMatch = null, gMe = null, endShown = false, playOpen = false;

async function join() {
    if (S.role) return;
    const code = cleanCode($('net-t-code').value);
    if (!code) { status('Escribe el código que te ha pasado el anfitrión', true); return; }
    setBusy(true);
    status('Conectando…');
    let link;
    try { link = await joinRoom(code); } catch (e) { setBusy(false); status(e.message || String(e), true); return; }
    S.role = 'guest';
    S.code = code;
    initWorld();   // el mapa 3D, para cuando salga su primera partida
    S.guest = new GuestSession(link, {
        onStart: (match, me) => enterMatch(match, me),
        onFeed: (t) => view && view.pushFeed(t),
        onStatus: (t) => setBar(t),
        onClose: () => { setBar('⚠️ Se ha cortado la conexión con el anfitrión'); S.guest = null; },
    });
    S.guest.onExtra = (m) => onGuestExtra(m);
    S.guest.hello(playerName(), chosenSpot());
    enterMirror();
    setInterval(guestWatch, 250);
}

// En el invitado no corre ningún torneo: window.sim es un sustituto con lo que miran Human.js y
// PlayView (isPaused, y human = su jugador, para los puntos del torneo en el HUD)
function guestSim() {
    if (window.sim && window.sim.netGuest) return window.sim;
    if (window.sim && window.sim.isRunning && typeof window.sim.pause === 'function') window.sim.pause();
    window.sim = { netGuest: true, isPaused: false, isRunning: false, human: null, allPlayers: [], lobbyType: 'open', logGlobal() { } };
    return window.sim;
}

function enterMirror() {
    guestSim();
    document.body.classList.add('net-guest');
    const bar = document.createElement('div');
    bar.id = 'net-bar';
    bar.className = 'net-bar net-keep';
    document.body.appendChild(bar);
    bar.addEventListener('click', (e) => {
        const a = e.target.closest('[data-net-act]');
        if (!a) return;
        if (a.dataset.netAct === 'play') openPlay();
        if (a.dataset.netAct === 'leave') { if (S.guest) S.guest.close(); location.reload(); }
    });
    const mirror = document.createElement('div');
    mirror.id = 'net-mirror';
    mirror.className = 'net-mirror net-keep';
    mirror.innerHTML = '<div class="net-wait">Conectado. Esperando la pantalla del anfitrión…</div>';
    document.body.appendChild(mirror);
    makeReadOnly(mirror);
    setBar();
}

async function onGuestExtra(m) {
    if (m.t === 'room') { S.mode = m.mode in MODES ? m.mode : 'torneo'; S.hostName = m.host; setBar(); return; }
    if (m.t === 'pause') {
        guestSim().isPaused = !!m.on;
        if (m.on && view) { view.firing = false; view.keys.clear(); }
        setBar();
        return;
    }
    if (m.t === 'pts') {
        S.pts = m;
        const h = guestSim().human;
        if (h) h.totalPoints = m.total;
        setBar();
        return;
    }
    if (m.t === 'ui') {
        const seq = (S.uiSeq = (S.uiSeq || 0) + 1);
        try {
            const html = await unpack(m);
            if (seq !== S.uiSeq) return;   // ya ha llegado otra más nueva
            showUI($('net-mirror'), html, m.meta || {});
        } catch (e) { console.warn('[red] pantalla del anfitrión', e); }
    }
}

function setBar(note) {
    const bar = $('net-bar');
    if (!bar) return;
    if (note !== undefined) S.barNote = note;
    const live = gMatch && gMe && gMe.alive && gMatch.phaseIndex !== -1;
    const btn = live && !playOpen ? `<button class="net-btn ok" data-net-act="play">🎮 Volver a mi partida</button>` : '';
    const pts = S.pts ? ` · 🏆 <b>${S.pts.total} pts</b> (${S.pts.rank}º de ${S.pts.of})` : '';
    const pause = window.sim && window.sim.netGuest && window.sim.isPaused ? ' · <b>⏸ Torneo en pausa</b>' : '';
    const html = `<span>🌐 <b>${MODES[S.mode] || 'Online'}</b> · Sala ${esc(S.code)}${S.hostName ? ` · anfitrión: ${esc(S.hostName)}` : ''}${pts}${pause}`
        + `${S.barNote ? ` · ${esc(S.barNote)}` : ''} · <i>ves la pantalla del anfitrión (él controla el torneo y la carrera)</i></span>`
        + `${btn}<button class="net-btn" data-net-act="leave">Salir</button>`;
    if (bar._html !== html) { bar._html = html; bar.innerHTML = html; }
    const mirror = $('net-mirror');
    if (mirror && bar.offsetHeight && mirror._top !== bar.offsetHeight) { mirror._top = bar.offsetHeight; mirror.style.top = bar.offsetHeight + 'px'; }
}

// Le sale partida: a pantalla completa
function enterMatch(match, me) {
    gMatch = match; gMe = me; endShown = false;
    const sim = guestSim();
    sim.human = me.globalPlayer || null;   // puntos del torneo en el HUD (PlayView.updatePoints)
    if (sim.human && S.pts) sim.human.totalPoints = S.pts.total;
    S.barNote = '';
    ensurePlay();
    openPlay();
    view.playMatch();
    $('net-play-end').style.display = 'none';
}

function ensurePlay() {
    if (view) return;
    const o = document.createElement('div');
    o.id = 'net-play';
    o.className = 'net-play net-keep';
    o.innerHTML = `<div id="net-game" class="net-game"></div>
        <button class="net-back" data-net-act="close" title="Tu partida sigue en marcha">← Torneo</button>
        <div id="net-play-end" class="net-end" style="display:none"><div class="net-endpanel">
            <div id="net-end-place" class="net-place"></div><h2 id="net-end-title"></h2><p id="net-end-stats"></p>
            <div class="net-endbtns"><button class="net-btn" data-net-act="spectate">👁️ Espectar</button>
            <button class="net-btn" data-net-act="close">← Volver al torneo</button></div></div></div>`;
    document.body.appendChild(o);
    o.addEventListener('click', (e) => {
        const a = e.target.closest('[data-net-act]');
        if (!a) return;
        e.stopPropagation();
        if (a.dataset.netAct === 'close') closePlay();
        if (a.dataset.netAct === 'spectate') { $('net-play-end').style.display = 'none'; view.spectate(); }
    });
    view = new PlayView($('net-game'), () => gMatch, () => gMe);
}

function openPlay() {
    if (!view) return;
    $('net-play').style.display = 'block';
    playOpen = true;
    if (S.guest) S.guest.send({ t: 'mv', on: false });   // jugando no hace falta la copia de la pantalla
    window.__playOpen = true;
    view.start();
    setBar();
}

function closePlay() {
    $('net-play').style.display = 'none';
    playOpen = false;
    if (S.guest) S.guest.send({ t: 'mv', on: true });
    window.__playOpen = false;
    document.exitPointerLock?.();
    if (view) { view.firing = false; view.keys.clear(); view.stop(); }
    setBar();
}

function guestWatch() {
    setBar();
    if (!view || !gMatch || !gMe || endShown) return;
    const won = gMe.alive && gMatch.phaseIndex === -1;
    if (gMe.alive && !won) return;
    endShown = true;
    const place = won ? 1 : gMatch.alivePlayers.length + 1;
    const killer = gMe.lastAttacker && gMe.lastAttacker.nombre;
    setBar(won ? `🏆 ¡Has ganado tu partida! Esperando la siguiente…` : `💀 Has caído (#${place}${killer ? `, ${killer}` : ''}). Tu siguiente partida se abrirá sola`);
    if (!playOpen) return;
    document.exitPointerLock?.();
    view.firing = false;
    $('net-end-place').textContent = `#${place}`;
    $('net-end-title').textContent = won ? '¡Último en pie!' : (killer ? `Te ha eliminado ${killer}` : 'Has sido eliminado');
    $('net-end-stats').textContent = `${gMe.kills || 0} bajas · ${Math.round(gMe.matchDamageDealt || 0)} de daño · la siguiente partida se abre sola cuando te toque`;
    $('net-play-end').style.display = 'flex';
}

// ====================================================================================
function setBusy(on) {
    for (const b of document.querySelectorAll('[data-net-create], #net-t-join')) b.disabled = on;
    $('net-t-code').disabled = on;
}

function injectStyle() {
    const css = `
    .net-online-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 14px; }
    .net-online-box { padding: 16px 18px; border-radius: 14px; border: 1px solid rgba(148,163,184,0.25); background: rgba(15,23,42,0.35); }
    .net-online-box h3 { margin: 0 0 8px; font-size: 1rem; }
    .net-online-box p { margin: 0 0 12px; font-size: 0.85rem; opacity: 0.75; }
    .net-online-row { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; margin-bottom: 10px; }
    .net-online-row input, .net-online-row select { flex: 1 1 140px; padding: 9px 11px; border-radius: 8px; border: 1px solid #334155; background: #0f172a; color: #fff; font: inherit; }
    #net-t-code { text-transform: uppercase; letter-spacing: 0.15em; font-family: monospace; }
    .net-btn { padding: 9px 14px; border-radius: 8px; border: 1px solid #475569; background: #1e293b; color: #fff; font-weight: 700; cursor: pointer; font: inherit; font-weight: 700; }
    .net-btn.ok, .net-btn.main { background: #f97316; border-color: #f97316; color: #111; }
    .net-btn:disabled { opacity: 0.45; cursor: wait; }
    #net-t-status { margin-top: 12px; font-size: 0.9rem; color: #fbbf24; min-height: 1.2em; }
    #net-t-status.err { color: #fca5a5; }
    .net-badge { position: fixed; right: 14px; bottom: 14px; z-index: 9000; padding: 9px 13px; border-radius: 10px; background: rgba(15,23,42,0.92); border: 1px solid #f97316; color: #fff; font: 13px Inter, sans-serif; line-height: 1.45; box-shadow: 0 8px 24px rgba(0,0,0,0.4); }
    .net-badge .nb-who { display: block; }
    .net-badge.in-play { right: auto; bottom: auto; top: 10px; left: 50%; transform: translateX(-50%); padding: 4px 11px; font-size: 12px; white-space: nowrap; opacity: 0.9; }
    .net-badge.in-play .nb-who { display: inline; margin-left: 8px; }
    .net-code { font-family: monospace; font-weight: 900; letter-spacing: 0.12em; color: #fdba74; cursor: copy; }
    body.net-guest > *:not(.net-keep):not(.ctl-modal) { display: none !important; }
    .net-bar { position: fixed; left: 0; right: 0; top: 0; z-index: 9500; display: flex; gap: 10px; align-items: center; padding: 7px 14px; background: rgba(15,23,42,0.96); border-bottom: 1px solid #f97316; color: #fff; font: 13px Inter, sans-serif; }
    .net-bar > span { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .net-bar .net-btn { padding: 5px 11px; }
    .net-mirror { position: fixed; inset: 38px 0 0 0; overflow: auto; z-index: 1; transform: translateZ(0); }   /* (los position:fixed de la copia quedan dentro) */
    .net-mirror * { cursor: default !important; }
    .net-mirror *, .net-mirror *::before, .net-mirror *::after { animation: none !important; transition: none !important; }   /* (se repinta cada segundo: sin parpadeos) */
    .net-wait { padding: 60px; text-align: center; color: #94a3b8; font: 16px Inter, sans-serif; }
    .net-play { position: fixed; inset: 0; z-index: 9800; display: none; background: #0b1020; }
    .net-game { position: absolute; inset: 0; }
    .net-back { position: absolute; top: 12px; left: 12px; z-index: 5; padding: 6px 12px; border-radius: 8px; border: 1px solid #475569; background: rgba(15,23,42,0.85); color: #fff; cursor: pointer; font: 13px Inter, sans-serif; }
    .net-end { position: absolute; inset: 0; z-index: 6; display: flex; align-items: center; justify-content: center; background: rgba(5,8,20,0.6); }
    .net-endpanel { background: rgba(15,23,42,0.96); border: 1px solid #f97316; border-radius: 14px; padding: 24px 30px; text-align: center; color: #fff; font-family: Inter, sans-serif; max-width: 92vw; }
    .net-place { font: 800 3.6rem Outfit, Inter, sans-serif; color: #f97316; line-height: 1; }
    .net-endbtns { display: flex; gap: 10px; justify-content: center; margin-top: 14px; }`;
    const st = document.createElement('style');
    st.textContent = css;
    document.head.appendChild(st);
}
