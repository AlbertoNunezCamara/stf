// Torneo y Carrera online (index.html): dos personas, cada una en su ordenador.
//
// Anfitrión: crea la sala desde el menú ONLINE y luego monta el torneo o lleva su carrera como
// siempre. Mientras el invitado esté conectado, cada torneo que lance (suelto, o de su carrera si él
// juega ese evento) lleva también al invitado como un jugador más de la cola: según el sorteo de
// cada lobby, a veces coinciden en la misma partida y casi siempre no. Todas las partidas se
// ejecutan en el navegador del anfitrión; la del invitado se le manda como en el modo Jugar online
// (Host.js / Guest.js). Si el invitado no está conectado, su jugador lo lleva la IA.
//
// Invitado: usa los menús con los datos del anfitrión (sin poder avanzar días, simular...). Cuando el
// anfitrión empieza un torneo entra en su pantalla de torneo, con una copia que le manda el anfitrión
// (partidas, clasificación, estadísticas: main.js __netTournamentView), y cuando le sale partida la
// juega a pantalla completa.
import { openRoom, joinRoom, cleanCode, localMode } from './Link.js';
import { HostSession, GUEST_ID } from './Host.js';
import { GuestSession } from './Guest.js';
import { captureUI, pack, unpack, showUI, makeReadOnly } from './Mirror.js';
import { PlayView } from '../PlayView.js';
import { HUMAN_ID } from '../Human.js';
import { fillSpotSelect, chosenSpot, spotNames } from '../spot.js';
import { generateSubStats } from '../../Stats.js';
import { initWorld } from '../../World.js';
import { makeDataSender, applyData, dropData, lockGuest, lockCareerSettings, toast } from './shared.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const KILL = /eliminó|derribó|noqueó|mató|eliminad/i;
const MODES = { torneo: 'Torneo online', carrera: 'Carrera online' };

// Para volver si te sales sin querer: la sala se recuerda en esta pestaña (al recargar se vuelve
// sola) y en el navegador (al abrir la página otra vez sale "Volver a la sala"), durante 3 horas
const AUTO = 'stf_net_auto', LAST = 'stf_net_last', TOKEN = 'stf_net_token', KEEP_MS = 3 * 3600e3;
const HEARTBEAT_MS = 10000;   // sin noticias del otro en este tiempo: conexión perdida
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

function remember() {
    const o = JSON.stringify({ role: S.role, code: S.code, mode: S.mode, at: Date.now() });
    try { sessionStorage.setItem(AUTO, o); localStorage.setItem(LAST, o); } catch (e) { /* sin almacenamiento */ }
}
function forget() {
    try { sessionStorage.removeItem(AUTO); localStorage.removeItem(LAST); } catch (e) { /* nada */ }
}
function recall(store, key) {
    try {
        const o = JSON.parse(store.getItem(key));
        return o && o.code && (o.role === 'host' || o.role === 'guest') && Date.now() - o.at < KEEP_MS ? o : null;
    } catch (e) { return null; }
}
// Identifica al invitado: si vuelve a entrar (recarga, corte), el anfitrión sabe que es el mismo
function myToken() {
    try {
        let t = localStorage.getItem(TOKEN);
        if (!t) { t = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem(TOKEN, t); }
        return t;
    } catch (e) { return S.tmpToken || (S.tmpToken = Math.random().toString(36).slice(2)); }
}

const S = {
    role: null,         // 'host' | 'guest'
    mode: 'torneo',
    room: null,         // anfitrión: sala abierta (Link.openRoom)
    data: makeDataSender(),   // anfitrión: datos compartidos ya enviados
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
    // Dentro de la sala, el invitado puede cambiar su nombre y su spot cuando quiera
    // (el spot solo viaja cuando cambia el spot: "aleatorio" sortea uno nuevo cada vez)
    const sendMe = (spot) => { if (S.role === 'guest' && S.guest) { S.guest.send({ t: 'me', name: playerName(), ...(spot ? { spot: chosenSpot() } : {}) }); toast('✅ Guardado: ' + playerName()); } };
    $('net-t-name').addEventListener('change', () => sendMe(false));
    $('net-t-spot').addEventListener('change', () => sendMe(true));
    // Carrera online: los ajustes del torneo en directo no los cambia nadie
    lockCareerSettings(() => S.role === 'host' && S.mode === 'carrera');
    document.body.classList.remove('net-lock-career');
    if (localMode()) status('Modo de prueba local (?net=local): solo entre pestañas de este navegador');

    // ¿Se había salido de una sala? Recargando la pestaña se vuelve solo; si no, botón para volver
    const auto = recall(sessionStorage, AUTO);
    if (auto) setTimeout(() => resume(auto), 300);
    else showResume(recall(localStorage, LAST));

    // Simulation.createMatch avisa de cada partida nueva con el invitado dentro
    globalThis.onGuestMatch = (match) => hostGuestMatch(match);
    // main.js (launchTournament): añade al invitado a la lista de jugadores
    window.__netTournamentPlayers = (list, config) => addGuestTo(list, config);
    // Torneo personalizado de dúos (main.js startTournament): el invitado conectado juega en el dúo del anfitrión
    window.__netDuoGuest = () => (S.role === 'host' && connected()) ? { ...S.host.guestPlayerData(), isHuman: true } : null;
    // Depuración desde la consola
    window.__netOnline = { S, get view() { return view; }, get match() { return gMatch; }, get me() { return gMe; } };
}

function resume(o) {
    const r = $('net-t-resume');
    if (r) r.remove();
    if (o.role === 'host') createRoom(o.mode, o.code);
    else { $('net-t-code').value = o.code; join(o.code, true); }
}

function showResume(o) {
    if (!o || $('net-t-resume')) return;
    const box = document.createElement('div');
    box.id = 'net-t-resume';
    box.className = 'net-online-box net-resume';
    box.innerHTML = `<h3>🔄 Te saliste de una sala</h3>
        <p>${esc(MODES[o.mode] || 'Online')} · sala <b class="net-code">${esc(o.code)}</b> · ${o.role === 'host' ? 'eras el anfitrión' : 'eras el invitado'}</p>
        <div class="net-online-row"><button type="button" class="net-btn main" data-net-resume>Volver a la sala</button>
        <button type="button" class="net-btn" data-net-forget>Olvidar</button></div>`;
    $('net-panel').prepend(box);
    box.querySelector('[data-net-resume]').addEventListener('click', () => resume(o));
    box.querySelector('[data-net-forget]').addEventListener('click', () => { forget(); box.remove(); });
}

let careerMod = null;
import('../../career.js').then(m => { careerMod = m; }).catch(() => { });
const activeCareer = () => (careerMod && careerMod.getActiveCareer()) || null;
const NEW_PLAYER_BASE = 60;   // como "Jugador nuevo" al empezar una carrera (menu.js)
const careerSpot = (s) => { const names = spotNames(); return s && names.includes(s) ? s : names[Math.floor(Math.random() * names.length)]; };

const status = (t, err = false) => { const el = $('net-t-status'); if (el) { el.textContent = t; el.classList.toggle('err', !!err); } };
const playerName = () => ($('net-t-name').value || '').trim().slice(0, 18) || (S.role === 'host' ? 'Anfitrión' : 'Invitado');

// ====================================================================================
// Anfitrión
// ====================================================================================
// code: reabrir una sala de antes con el mismo código (el invitado reintenta con ese)
async function createRoom(mode, code = null) {
    if (S.role) return;
    S.mode = mode in MODES ? mode : 'torneo';
    setBusy(true);
    status(code ? `Recuperando la sala ${code}…` : 'Creando la sala…');
    try {
        S.room = await openRoom({ onGuest: onGuestLink, onStatus: (t) => status(t, true), code, takeover: true });
    } catch (e) { setBusy(false); status(e.message || String(e), true); return; }
    S.role = 'host';
    S.code = S.room.code;
    remember();
    setInterval(remember, 30000);   // (las 3 horas cuentan desde la última vez que estuvo abierta)
    showBadge();
    if (code && code === S.code) status(`Sala ${S.code} recuperada. Tu amigo volverá a entrar solo. Si había un torneo, sigue con «Continuar torneo».`);
    else if (code) status(`No se pudo recuperar la sala ${code}: la nueva es ${S.code}. Pásale el código a tu amigo.`, true);
    setInterval(hostTick, 50);
    setInterval(hostUI, 1000);
    setInterval(hostTour, 250);
    setInterval(hostTourMatch, 500);
    setInterval(hostData, 2000);
    setInterval(hostCareer, 1000);
    document.body.classList.toggle('net-lock-career', S.mode === 'carrera');
    setRoomPanel();
    // Al torneo o a la carrera, como siempre
    const nav = document.querySelector(`.menu-nav-item[data-section="${mode}"]`);
    if (nav) nav.click();
}

function onGuestLink(link) {
    const h = new HostSession(link, {
        onHello: (g) => {
            if (S.pending === h) S.pending = null;
            // Ya hay un invitado: si es el mismo que vuelve (recargó, se le cortó), la conexión
            // nueva sustituye a la vieja; si es otro, la sala está llena
            const old = S.host;
            if (old && old !== h && !old.closed) {
                if (!(old.guest && old.guest.token && old.guest.token === g.token)) {
                    h.send({ t: 'full' });
                    setTimeout(() => h.link.close(), 300);
                    return;
                }
                S.host = h;
                old.link.close();
            }
            S.host = h;
            S.lastUI = null;          // que le llegue la pantalla ya (si la mira)
            S.lastUIAt = 0;
            S.sentPause = S.sentPts = S.sentLive = null;   // y la pausa, sus puntos y si hay torneo en directo
            S.mirrorOn = false;
            S.tv = null;              // (dirá si está mirando el torneo)
            S.tourLast = null;
            showBadge();
            link.send({ t: 'room', mode: S.mode, code: S.code, host: hostName() });
            // Todos los datos compartidos (carrera, roster...): los menús del invitado son los tuyos
            S.data.reset();
            hostData(true);
            // Si vuelve a entrar con una partida suya en marcha, la retoma
            const m = guestActiveMatch();
            if (m) h.begin(m);
        },
        onLeave: () => {
            if (S.pending === h) S.pending = null;
            if (S.host !== h) { showBadge(); return; }      // (sustituida por otra, o rechazada)
            if (h.gp && h.gp.alive) h.gp.isHuman = false;   // su jugador sigue, con la IA
            if (S.host === h) S.host = null;
            if (S.room && S.room.reopen) S.room.reopen();
            showBadge();
        },
    });
    h.onExtra = (m) => {
        if (m.t === 'mv') { S.mirrorOn = !!m.on; if (m.on) S.lastUI = null; }
        if (m.t === 'tv' && S.host === h) {
            const was = S.tv && S.tv.on;
            S.tv = { on: !!m.on, open: m.open ?? null };
            if (m.on && !was) { S.tourAt = 0; if (!S.sentLive && S.tourLast === 'done') S.tourLast = 'live'; }   // (ya: también el último estado)
        }
        if (m.t === 'me' && S.host === h) renameGuest(m);
    };
    S.pending = h;   // (cuenta como invitado cuando diga hola)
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
    if (config.careerEvent) {
        const c = activeCareer();
        if (c && c.players.some(p => p.id === GUEST_ID)) return list;   // es de la carrera: juega si le toca
        if (!list.some(d => d.id === HUMAN_ID)) return list;
    }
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
    // Sin noticias del invitado (cerró la pestaña, se fue la red): fuera, y la IA lleva su jugador
    if (h && !h.closed && Date.now() - h.lastAt > HEARTBEAT_MS) { h.link.close(); return; }
    if (connected()) hostStatus();
    // Su partida en marcha sin mandársela (ha vuelto a entrar, o el torneo se ha recuperado con
    // «Continuar torneo»): se la manda y la vuelve a jugar él
    if (connected() && !h.match) { const m = guestActiveMatch(); if (m) h.begin(m); }
    if (!h || h.closed || !h.match) return;
    h.tick();
    if (h.match.phaseIndex === -1) h.match = null;   // (la última instantánea ya lleva el final)
}

// Carrera online: el invitado es un jugador más de la carrera (entra con la fecha de hoy, como
// "Jugadores" de la carrera, con OVR 60 como un jugador nuevo, y juega los eventos que le toquen)
function hostCareer() {
    if (S.mode !== 'carrera' || !connected()) return;
    const c = activeCareer();
    if (!c || !['IDLE', 'EVENT_PENDING'].includes(c.state) || c.players.some(p => p.id === GUEST_ID)) return;
    const g = S.host.guest;
    const b = NEW_PLAYER_BASE;
    const added = c.addPlayers([{ id: GUEST_ID, nombre: g.name, microGame: b, macroGame: b, gameSens: b, stats: generateSubStats(b, b, b, g.name), spot: careerSpot(g.spot) }]);
    if (!added.length) return;
    saveCareer(c);
    toast(`🎮 ${g.name} se ha unido a la carrera`);
}

function saveCareer(c) {
    try { careerMod.saveCareerCheckpoint(c); } catch (e) { console.warn('[red] guardar la carrera', e); }
    const ui = $('career-ui');
    const modalOpen = !!document.querySelector('.menu-modal-overlay.active');
    if (ui && ui.style.display !== 'none' && !modalOpen && activeCareer() === c) c.showCareerScreen();
}

// Datos compartidos que han cambiado (cada 2 s)
// La conexión va atascada (lo que falta por salir): lo pesado espera
const congested = () => !!(S.host && S.host.link && S.host.link.bufferedAmount > 256 * 1024);

function hostData(full = false) {
    if (!connected() || (!full && congested())) return;
    const m = S.data.next(full);
    if (m) S.host.send(m);
}

// El invitado cambia su nombre o su spot: en la sala y en el torneo en curso
function renameGuest(m) {
    const g = S.host.guest;
    const name = (m.name != null && String(m.name).trim().slice(0, 18)) || g.name;   // (solo spot: el nombre no cambia)
    g.name = name;
    if (m.spot !== undefined) g.spot = m.spot || null;
    const s = window.sim;
    for (const p of (s && s.allPlayers) || []) if (p.id === GUEST_ID) { p.nombre = name; if (m.spot !== undefined) p.spot = g.spot; }
    for (const match of (s && s.activeMatches) || []) for (const p of match.participants) if (p.id === GUEST_ID) p.nombre = name;
    const c = activeCareer();
    const cp = c && c.players.find(p => p.id === GUEST_ID);
    if (cp && (cp.nombre !== name || (m.spot !== undefined && m.spot !== cp.spot))) {
        cp.nombre = name;
        if (m.spot !== undefined && m.spot !== cp.spot) cp.spot = careerSpot(m.spot);
        saveCareer(c);
    }
    showBadge();
}

// El torneo en directo para la pantalla de torneo del invitado, solo mientras la tiene delante:
// estado completo cada 1,5 s (al acabar, una última vez) y la partida que tenga abierta, entera, cada 0,5 s
async function hostTour() {
    if (!connected() || S.tourBusy || !S.tv || !S.tv.on || congested()) return;
    const live = !!S.sentLive;
    if (!live && S.tourLast !== 'live') return;
    if (Date.now() - (S.tourAt || 0) < 1500) return;
    const s = window.sim;
    S.tourBusy = true;
    try {
        const json = typeof window.__netTournamentState === 'function' ? window.__netTournamentState() : null;
        S.tourAt = Date.now();
        S.tourLast = live ? 'live' : 'done';
        if (!json) { S.host.send({ t: 'tour', none: true }); return; }   // (dúos: solo la pantalla del anfitrión)
        S.host.send({ t: 'tour', ...(await pack(json)), at: Date.now(), paused: !!(s && s.isPaused), done: !live });
    } catch (e) { console.warn('[red] torneo para el invitado', e); }
    finally { S.tourBusy = false; }
}

async function hostTourMatch() {
    if (!connected() || S.tmBusy || !S.tv || !S.tv.on || S.tv.open == null || !S.sentLive || congested()) return;
    const json = typeof window.__netTournamentMatch === 'function' ? window.__netTournamentMatch(S.tv.open) : null;
    if (!json) return;
    S.tmBusy = true;
    try { S.host.send({ t: 'tm', ...(await pack(json)), at: Date.now() }); }
    catch (e) { console.warn('[red] partida para el invitado', e); }
    finally { S.tmBusy = false; }
}

// Pausa del torneo y puntos del invitado (total y puesto en la clasificación), cuando cambian
function hostStatus() {
    const s = window.sim;
    const gameUi = $('game-ui');
    const live = !!(s && s.isRunning && gameUi && gameUi.style.display !== 'none');
    if (live !== S.sentLive) { S.sentLive = live; S.host.send({ t: 'live', on: live }); }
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
    if (!connected() || S.uiBusy || S.mirrorOn === false || congested()) return;   // (jugando su partida no la mira)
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
    const who = connected() ? `✅ ${esc(g.name)} conectado` : (S.pending ? 'Alguien se está uniendo…' : 'Esperando a tu amigo…');
    b.innerHTML = `<b>🌐 ${MODES[S.mode]}</b> · Sala <span class="net-code" data-net-copy title="Copiar">${esc(S.code)}</span><span class="nb-who">${who}</span>`;
    status(connected() ? `${g.name} se ha unido. Monta el torneo o entra en tu carrera: jugará contigo.` : `Sala ${S.code} abierta. Esperando al invitado…`);
}

// ====================================================================================
// Invitado
// ====================================================================================
let view = null, gMatch = null, gMe = null, endShown = false, playOpen = false;

// again: vuelve a una sala de antes (el anfitrión puede estar recargando: lo intenta un rato)
async function join(codeArg = null, again = false) {
    if (S.role || S.joining) return;
    const code = cleanCode(codeArg || $('net-t-code').value);
    if (!code) { status('Escribe el código que te ha pasado el anfitrión', true); return; }
    S.joining = true;
    setBusy(true);
    let link = null, err = null;
    for (let i = 1; i <= (again ? 10 : 1) && !link; i++) {
        status(again ? `Volviendo a la sala ${code}… (intento ${i})` : 'Conectando…');
        try { link = await joinRoom(code); } catch (e) { err = e; if (again) await sleep(3000); }
    }
    S.joining = false;
    if (!link) {
        setBusy(false);
        status((err && err.message) || String(err), true);
        if (again) showResume({ role: 'guest', code, mode: S.mode, at: Date.now() });
        return;
    }
    S.role = 'guest';
    S.code = code;
    remember();
    setInterval(remember, 30000);
    initWorld();   // el mapa 3D, para cuando salga su primera partida
    attachGuest(link);
    enterGuestUI();
    setInterval(guestWatch, 250);
}

function attachGuest(link) {
    const g = new GuestSession(link, {
        onStart: (match, me) => enterMatch(match, me),
        onFeed: (t) => view && view.pushFeed(t),
        onStatus: (t) => { if (/dos jugadores/.test(t)) S.full = true; setBar(t); },
        onClose: () => {
            if (S.guest !== g) return;
            S.guest = null;
            if (S.full) setBar('⛔ La sala ya tiene otro invitado');
            else if (!S.leaving) reconnect();
        },
    });
    g.onExtra = (m) => onGuestExtra(m);
    g.send({ t: 'hello', name: playerName(), spot: chosenSpot(), token: myToken() });
    S.guest = g;
}

// Se ha cortado: vuelve a entrar solo (la partida, si estaba en una, la retoma donde vaya; mientras
// tanto su jugador lo lleva la IA en el ordenador del anfitrión)
async function reconnect() {
    if (S.reconnecting) return;
    S.reconnecting = true;
    for (let i = 1; !S.leaving && !S.guest; i++) {
        setBar(`⚠️ Conexión perdida con el anfitrión. Reconectando… (intento ${i})`);
        try { attachGuest(await joinRoom(S.code)); } catch (e) { await sleep(3000); }
    }
    S.reconnecting = false;
    if (S.guest) {
        setBar('✅ Reconectado');
        setTimeout(() => { if (S.barNote === '✅ Reconectado') setBar(''); }, 4000);
    }
}

// En el invitado no corre ningún torneo: window.sim es un sustituto con lo que miran Human.js y
// PlayView (isPaused, y human = su jugador, para los puntos del torneo en el HUD)
function guestSim() {
    if (window.sim && window.sim.netGuest) return window.sim;
    if (window.sim && window.sim.isRunning && typeof window.sim.pause === 'function') window.sim.pause();
    window.sim = { netGuest: true, isPaused: false, isRunning: false, human: null, allPlayers: [], lobbyType: 'open', logGlobal() { } };
    return window.sim;
}

// El invitado usa los menús como siempre (con los datos del anfitrión: boot.js / shared.js), con
// lo que cambia el torneo o la carrera bloqueado. Abajo, una barra con la sala; "Pantalla del
// anfitrión" enseña lo que ve él (el torneo en directo, que solo corre en su ordenador).
function enterGuestUI() {
    guestSim();
    lockGuest();
    import('../../career.js').then(C => {
        const orig = C.Career.deserialize;
        C.Career.deserialize = function (data) {
            const c = orig.call(this, data);
            const me = c.players.find(p => p.id === GUEST_ID);
            if (me) c.players.forEach(p => { p.isHuman = p === me; });
            return c;
        };
    });
    document.addEventListener('change', (e) => {
        if (e.target.id === 'career-player-spot' && S.guest) S.guest.send({ t: 'me', spot: e.target.value });
    }, true);
    // "Volver" en la pantalla del torneo: a sus menús (el torneo sigue; vuelve con «Ver el torneo»)
    document.addEventListener('click', (e) => {
        if (!e.target.closest || !e.target.closest('#btn-back-tournament') || !tv() || !tv().shown()) return;
        e.stopImmediatePropagation();
        e.preventDefault();
        S.tourWant = false;
        tv().hide();
        S.careerDirty = true;
        refreshGuestScreens();
        setBar();
    }, true);
    document.body.classList.add('net-guest-ui');
    setRoomPanel();
    const bar = document.createElement('div');
    bar.id = 'net-bar';
    bar.className = 'net-bar net-keep';
    document.body.appendChild(bar);
    bar.addEventListener('click', (e) => {
        const a = e.target.closest('[data-net-act]');
        if (!a) return;
        if (a.dataset.netAct === 'play') openPlay();
        if (a.dataset.netAct === 'mirror') { if (S.mirrorOpen) closeMirror(); else openMirror(); }
        if (a.dataset.netAct === 'tour') openTour();
        if (a.dataset.netAct === 'leave') { S.leaving = true; forget(); dropData(); if (S.guest) S.guest.close(); location.reload(); }
    });
    const mirror = document.createElement('div');
    mirror.id = 'net-mirror';
    mirror.className = 'net-mirror net-keep';
    mirror.innerHTML = '<div class="net-wait">Esperando la pantalla del anfitrión…</div>';
    document.body.appendChild(mirror);
    makeReadOnly(mirror);
    setBar();
}

function openMirror() {
    S.mirrorOpen = true;
    $('net-mirror').style.display = 'block';
    if (S.guest) S.guest.send({ t: 'mv', on: true });
    setBar();
}

function closeMirror() {
    S.mirrorOpen = false;
    $('net-mirror').style.display = 'none';
    if (S.guest) S.guest.send({ t: 'mv', on: false });
    setBar();
}

// Panel ONLINE ya dentro de una sala: sin "Crear" ni "Unirse"; el nombre y el spot se pueden cambiar
function setRoomPanel() {
    const p = $('net-panel');
    if (!p) return;
    p.classList.add('in-room');
    const t = p.querySelector('.net-me-title');
    if (t) t.textContent = S.role === 'guest' ? 'Tú (puedes cambiar tu nombre y tu spot cuando quieras)' : 'Tú';
}

// Datos del anfitrión: la primera vez la página se recarga para arrancar con ellos; luego la
// pantalla de carrera se rehace sola (si no hay una ventana abierta: entonces al cerrarla)
function onGuestData(m) {
    const r = applyData(m, S.code);
    if (r === 'error') { setBar('⚠️ Los datos del anfitrión no caben en este navegador: solo verás su pantalla'); return; }
    if (r === 'reload') {
        let n = 0;
        try { n = Number(sessionStorage.getItem('stf_net_reloads') || 0); sessionStorage.setItem('stf_net_reloads', String(n + 1)); } catch (e) { /* nada */ }
        if (n > 3) { setBar('⚠️ No se pudieron cargar los datos del anfitrión'); return; }
        S.leaving = true;
        if (S.guest) S.guest.close();
        location.reload();
        return;
    }
    try { sessionStorage.removeItem('stf_net_reloads'); } catch (e) { /* nada */ }
    if (r.includes('stf_last_career')) S.careerDirty = true;
    if (r.includes('stf_jugadores')) S.rosterDirty = true;
    refreshGuestScreens();
}

async function refreshGuestScreens() {
    const modalOpen = !!document.querySelector('.menu-modal-overlay.active, .modal-overlay.active');
    if (S.careerDirty && !modalOpen) {
        S.careerDirty = false;
        const ui = $('career-ui');
        if (ui && ui.style.display !== 'none') {
            const C = await import('../../career.js');
            const saved = C.getSavedCareerInfo();
            if (saved) {
                const scroll = [...ui.querySelectorAll('*')].filter(el => el.id && el.scrollTop > 0).map(el => [el.id, el.scrollTop]);
                const c = C.Career.deserialize(saved.data);
                C.setActiveCareer(c);
                c.showCareerScreen();
                for (const [id, top] of scroll) { const el = $(id); if (el) el.scrollTop = top; }
            }
        }
    }
    if (S.rosterDirty && !modalOpen) {
        S.rosterDirty = false;
        const panel = $('menu-panel-jugadores');
        if (panel && panel.classList.contains('active')) document.querySelector('.menu-nav-item[data-section="jugadores"]')?.click();
    }
}

async function onGuestExtra(m) {
    if (m.t === 'room') { S.mode = m.mode in MODES ? m.mode : 'torneo'; S.hostName = m.host; setBar(); return; }
    if (m.t === 'data') { onGuestData(m); return; }
    if (m.t === 'live') {
        S.hostLive = !!m.on;
        // Empieza un torneo: a su pantalla de torneo (la partida, cuando le toque, se abre encima)
        if (m.on && !S.hostLiveSeen) { toast('🔴 Empieza el torneo'); openTour(); }
        if (!m.on && S.hostLiveSeen) toast('🏁 El torneo se ha parado o ha terminado');
        S.hostLiveSeen = !!m.on;
        setBar();
        return;
    }
    if (m.t === 'tour') {
        if (m.none) { S.tourNone = true; setBar(); return; }
        S.tourNone = false;
        const seq = (S.tourSeq = (S.tourSeq || 0) + 1);
        try {
            const json = await unpack(m);
            if (seq !== S.tourSeq || !tv()) return;   // ya ha llegado otro más nuevo
            tv().apply(json, { paused: !!m.paused, done: !!m.done });
            if (S.tourWant && !tv().shown() && !playOpen) tv().show();
        } catch (e) { console.warn('[red] torneo del anfitrión', e); }
        setBar();
        return;
    }
    if (m.t === 'tm') {
        const seq = (S.tmSeq = (S.tmSeq || 0) + 1);
        try {
            const json = await unpack(m);
            if (seq === S.tmSeq && tv()) tv().match(json, Date.now() - m.at);
        } catch (e) { console.warn('[red] partida del torneo', e); }
        return;
    }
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
    // Su pantalla de torneo (copia del torneo del anfitrión); la pantalla del anfitrión solo si el
    // torneo no se puede copiar (dúos)
    const tvShown = tv() && tv().shown();
    const tourBtn = !tvShown && (S.hostLive || (tv() && tv().has())) && !S.tourNone
        ? `<button class="net-btn${S.hostLive ? ' ok' : ''}" data-net-act="tour">${S.hostLive ? '🏆 Ver el torneo' : '🏆 Último torneo'}</button>` : '';
    const mirrorBtn = (S.tourNone && S.hostLive) || S.mirrorOpen
        ? `<button class="net-btn${S.mirrorOpen ? ' on' : ''}" data-net-act="mirror">${S.mirrorOpen ? '✕ Cerrar pantalla del anfitrión' : '📺 Pantalla del anfitrión'}</button>` : '';
    const pts = S.pts ? ` · 🏆 <b>${S.pts.total} pts</b> (${S.pts.rank}º de ${S.pts.of})` : '';
    const pause = window.sim && window.sim.netGuest && window.sim.isPaused ? ' · <b>⏸ Torneo en pausa</b>' : '';
    const html = `<span>🌐 <b>${MODES[S.mode] || 'Online'}</b> · Sala ${esc(S.code)}${S.hostName ? ` · anfitrión: ${esc(S.hostName)}` : ''}${pts}${pause}`
        + `${S.barNote ? ` · ${esc(S.barNote)}` : ''}</span>`
        + `${btn}${tourBtn}${mirrorBtn}<button class="net-btn" data-net-act="leave">Salir</button>`;
    if (bar._html !== html) { bar._html = html; bar.innerHTML = html; }
    const h = bar.offsetHeight;
    if (h && S.barH !== h) {
        S.barH = h;
        document.body.style.paddingBottom = h + 'px';
        const mirror = $('net-mirror');
        if (mirror) mirror.style.bottom = h + 'px';
    }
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
    if (S.guest) S.guest.send({ t: 'mv', on: !!S.mirrorOpen });
    window.__playOpen = false;
    document.exitPointerLock?.();
    if (view) { view.firing = false; view.keys.clear(); view.stop(); }
    setBar();
}

const tv = () => window.__netTournamentView || null;

function openTour() {
    S.tourWant = true;
    if (S.mirrorOpen) closeMirror();
    if (playOpen && !(gMe && gMe.alive && gMatch && gMatch.phaseIndex !== -1)) closePlay();
    if (tv() && tv().has() && !playOpen) tv().show();
    sendTv();
    setBar();
}

// Le dice al anfitrión si está mirando el torneo (y qué partida tiene abierta): solo entonces se lo manda
function sendTv() {
    const t = tv();
    if (!S.guest || !t) return;
    const on = !!((t.shown() || S.tourWant) && !playOpen && document.visibilityState !== 'hidden');
    const open = on ? t.wanted() : null;
    const key = `${on}|${open}`;
    if (S.guest._tv === key) return;
    S.guest._tv = key;
    S.guest.send({ t: 'tv', on, open });
}

function guestWatch() {
    // Quiere ver el torneo y ya tiene la copia (al cerrar su partida, o al llegar la primera): a la pantalla
    const t = tv();
    if (S.tourWant && t && t.has() && !t.shown() && !playOpen) t.show();
    setBar();
    sendTv();
    if (S.careerDirty || S.rosterDirty) refreshGuestScreens();
    // Sin noticias del anfitrión (contesta al ping cada segundo): conexión perdida, a reconectar
    if (S.guest && !S.guest.closed && Date.now() - S.guest.lastAt > HEARTBEAT_MS) S.guest.close();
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
    .net-resume { border-color: #f97316; background: rgba(249,115,22,0.1); }
    #net-t-status { margin-top: 12px; font-size: 0.9rem; color: #fbbf24; min-height: 1.2em; }
    #net-t-status.err { color: #fca5a5; }
    .net-badge { position: fixed; right: 14px; bottom: 14px; z-index: 9000; padding: 9px 13px; border-radius: 10px; background: rgba(15,23,42,0.92); border: 1px solid #f97316; color: #fff; font: 13px Inter, sans-serif; line-height: 1.45; box-shadow: 0 8px 24px rgba(0,0,0,0.4); }
    .net-badge .nb-who { display: block; }
    .net-badge.in-play { right: auto; bottom: auto; top: 10px; left: 50%; transform: translateX(-50%); padding: 4px 11px; font-size: 12px; white-space: nowrap; opacity: 0.9; }
    .net-badge.in-play .nb-who { display: inline; margin-left: 8px; }
    .net-code { font-family: monospace; font-weight: 900; letter-spacing: 0.12em; color: #fdba74; cursor: copy; }
    .net-bar { position: fixed; left: 0; right: 0; bottom: 0; z-index: 9500; display: flex; gap: 10px; align-items: center; padding: 6px 14px; background: rgba(15,23,42,0.96); border-top: 1px solid #f97316; color: #fff; font: 13px Inter, sans-serif; }
    .net-bar .net-btn.on { border-color: #f97316; }
    #net-panel.in-room .net-box-create, #net-panel.in-room .net-box-join { display: none; }
    .net-bar > span { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .net-bar .net-btn { padding: 5px 11px; }
    .net-mirror { display: none; position: fixed; inset: 0 0 40px 0; overflow: auto; z-index: 9400; transform: translateZ(0); background: #0b1020; }   /* (los position:fixed de la copia quedan dentro) */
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
