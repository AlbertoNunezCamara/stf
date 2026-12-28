// Torneo y Carrera online (index.html): dos personas, cada una en su ordenador.
//
// Anfitrión dedicado (casilla al crear la sala): el ordenador del anfitrión solo ejecuta el torneo o
// la carrera y no juega; entran dos invitados desde otros ordenadores, uno con el jugador del
// anfitrión (HUMAN_ID, el suyo de la carrera) y otro con el de invitado. Los dos pueden avanzar de
// día, jugar el evento, pausar... desde su pantalla (se lo piden al anfitrión: 'do').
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
import { openRoom, joinRoom, cleanCode, localMode, deviceToken } from './Link.js';
import { HostSession, GUEST_ID, GUEST_IDS, isGuestId, away } from './Host.js';
import { GuestSession } from './Guest.js';
import { captureUI, pack, unpack, showUI, makeReadOnly } from './Mirror.js';
import { PlayView } from '../PlayView.js';
import { HUMAN_ID, canBeRebooted, toBot } from '../Human.js';
import { fillSpotSelect, chosenSpot, spotNames } from '../spot.js';
import { cleanPick, applyPick, spotsText } from '../../spotPairs.js';
import { loadPick } from '../../spotMap.js';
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
    const o = JSON.stringify({ role: S.role, code: S.code, mode: S.mode, ded: !!S.dedicated, at: Date.now() });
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
const myToken = () => deviceToken(TOKEN);

const S = {
    role: null,         // 'host' | 'guest'
    mode: 'torneo',
    room: null,         // anfitrión: sala abierta (Link.openRoom)
    dedicated: false,   // anfitrión: este ordenador no juega (hasta cuatro invitados)
    sessions: [],       // anfitrión: HostSession de cada invitado (cada una con su pid, su estado .st y sus datos .data)
    pending: new Set(), // anfitrión: conexiones que aún no han dicho hola
    slotOf: {},         // anfitrión: token del invitado -> id de su jugador
    mate: {},           // anfitrión: dúos de la sala, pid -> pid del compañero (mateSet: alguien los ha elegido)
    mateSet: false,
    guest: null,        // invitado: GuestSession
    myId: GUEST_ID,     // invitado: id de su jugador (con anfitrión dedicado puede ser HUMAN_ID)
    code: '',
};

export function initOnlineTourney() {
    if (!$('net-panel')) return;
    window.__stfDedicatedHost = () => S.role === 'host' && S.dedicated && S.mode === 'carrera';   // (circuitUI.js: sale un circuito al azar)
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

    // Hilos del torneo (fast/LiveThreads.js): las partidas de las personas de la sala y las que un invitado tiene
    // abiertas en su pantalla se juegan en la página, que es quien se las manda
    window.__netPerson = (id) => S.role === 'host' && (id === HUMAN_ID || isGuestId(id));
    window.__netWatched = () => S.role === 'host' ? live().filter(h => h.st && h.st.tv && h.st.tv.on && h.st.tv.open != null).map(h => h.st.tv.open) : [];
    // Simulation.createMatch avisa de cada partida nueva con el invitado dentro
    globalThis.onGuestMatch = (match) => hostGuestMatch(match);
    // main.js (launchTournament): añade al invitado a la lista de jugadores
    window.__netTournamentPlayers = (list, config) => addGuestTo(list, config);
    // Torneo personalizado de dúos (main.js startTournament): el invitado conectado juega en el dúo del anfitrión
    window.__netDuoGuest = () => (S.role === 'host' && connected()) ? { ...live()[0].guestPlayerData(), isHuman: true } : null;
    // Lo mismo con varios invitados: los dúos de las personas de la sala (me = el jugador del anfitrión o null)
    window.__netDuoTeams = (me) => netDuoTeams(me);
    // Spots del dúo: los marca cualquiera de los dos y vale lo último (el invitado se lo pide al anfitrión)
    window.__netDuoPicked = (pick) => {
        if (S.role === 'guest' && S.guest) S.guest.send({ t: 'duospots', pick });
        else if (S.role === 'host') duoPicked(HUMAN_ID, pick);
    };
    window.__netDuoPick = () => {
        const h = S.role === 'host' && connected() ? (bySlot(mateOf(HUMAN_ID)) || live()[0]) : null, g = h && cleanPick(h.guest?.duo);
        const last = h && S.duoPick && [HUMAN_ID, h.pid].includes(S.duoPick.by) ? S.duoPick : null;   // (lo de su dúo, no lo de otro)
        return { last, guest: g && { ...g, by: h.pid } };
    };
    // Depuración desde la consola
    window.__netOnline = { S, get view() { return view; }, get match() { return gMatch; }, get me() { return gMe; } };
}

function resume(o) {
    const r = $('net-t-resume');
    if (r) r.remove();
    if (o.role === 'host') createRoom(o.mode, o.code, !!o.ded);
    else { $('net-t-code').value = o.code; join(o.code, true); }
}

function showResume(o) {
    if (!o || $('net-t-resume')) return;
    const box = document.createElement('div');
    box.id = 'net-t-resume';
    box.className = 'net-online-box net-resume';
    box.innerHTML = `<h3>🔄 Te saliste de una sala</h3>
        <p>${esc(MODES[o.mode] || 'Online')} · sala <b class="net-code">${esc(o.code)}</b> · ${o.role === 'host' ? (o.ded ? 'eras el anfitrión dedicado' : 'eras el anfitrión') : 'eras el invitado'}</p>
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
// Cada invitado lleva un jugador (pid). Sala normal: hasta tres, GUEST_IDS. Con anfitrión dedicado
// (este ordenador no juega, solo ejecuta el torneo): también el jugador del propio anfitrión
// (HUMAN_ID: el suyo de la carrera, o el de «Participar yo»), que es el del primero que entra. Cada
// invitado vuelve siempre a su mismo jugador (se le reconoce por su token, guardado con el código de la sala).
const SLOTS = 'stf_net_slots';
const slots = () => S.dedicated ? [HUMAN_ID, ...GUEST_IDS] : GUEST_IDS;
const live = () => S.sessions.filter(h => h.guest && !h.closed);
const bySlot = (pid, not = null) => live().find(h => h.pid === pid && h !== not) || null;
const connected = (pid = null) => pid == null ? live().length > 0 : !!bySlot(pid);
const slotLabel = (pid) => pid === HUMAN_ID ? 'jugador del anfitrión' : 'invitado';

// Dúos entre las personas de la sala: el anfitrión (o el jugador del anfitrión, si es dedicado) y los
// invitados conectados. Si nadie ha elegido, por orden de llegada (el anfitrión con el primero, el
// segundo con el tercero); si se elige, cada uno con el suyo y los demás con un bot.
const people = () => [HUMAN_ID, ...GUEST_IDS.filter(id => bySlot(id))];
function duoPairs() {
    const ids = people(), out = [], used = new Set();
    for (const id of ids) {
        if (used.has(id)) continue;
        used.add(id);
        const m = mateOf(id);
        if (m != null) used.add(m);
        out.push([id, m]);
    }
    return out;
}
function mateOf(pid) {
    const ids = people();
    if (!ids.includes(pid)) return null;
    if (!S.mateSet) { const i = ids.indexOf(pid); return ids[i % 2 ? i - 1 : i + 1] ?? null; }
    const m = S.mate[pid];
    return m != null && S.mate[m] === pid && ids.includes(m) ? m : null;
}
function setMate(a, b) {
    if (!S.mateSet) { S.mate = {}; for (const id of people()) { const m = mateOf(id); if (m != null) S.mate[id] = m; } S.mateSet = true; }
    for (const id of [a, b]) { if (id == null) continue; const o = S.mate[id]; if (o != null && S.mate[o] === id) delete S.mate[o]; delete S.mate[id]; }
    if (b != null && b !== a) { S.mate[a] = b; S.mate[b] = a; }
    showBadge();
}
// Para main.js (torneo de dúos): un dúo por pareja, con los datos de sus jugadores y sus spots (lo
// último que haya marcado cualquiera de los dos). Sin compañero humano, main.js le pone un bot.
function netDuoTeams(me) {
    if (S.role !== 'host') return null;
    const data = (pid) => pid === HUMAN_ID ? me || null : bySlot(pid) ? { ...bySlot(pid).guestPlayerData(), isHuman: true } : null;
    const out = [];
    for (const pair of duoPairs()) {
        const players = pair.map(data).filter(Boolean);
        if (!players.length) continue;
        const picks = pair.filter(id => id != null).map(id => (S.picks && S.picks[id]) || (id === HUMAN_ID ? (loadPick() && { pick: { ...loadPick(), by: id }, at: 0 }) : null)
            || (bySlot(id) && cleanPick(bySlot(id).guest.duo) && { pick: { ...cleanPick(bySlot(id).guest.duo), by: id }, at: 0 })).filter(Boolean);
        const pick = picks.sort((x, y) => y.at - x.at)[0]?.pick || null;
        out.push({ players, spot: pick?.spot || null, spot2: pick?.spot2 || null, lead: pick?.by ?? null });
    }
    return out;
}

function loadSlots() {
    try { const o = JSON.parse(localStorage.getItem(SLOTS)); return o && o.code === S.code ? o.map || {} : {}; } catch (e) { return {}; }
}
function saveSlots() { try { localStorage.setItem(SLOTS, JSON.stringify({ code: S.code, map: S.slotOf })); } catch (e) { /* nada */ } }

// code: reabrir una sala de antes con el mismo código (los invitados reintentan con ese)
async function createRoom(mode, code = null, dedicated = null) {
    if (S.role) return;
    S.mode = mode in MODES ? mode : 'torneo';
    S.dedicated = dedicated ?? !!($('net-t-dedicated') && $('net-t-dedicated').checked);
    setBusy(true);
    status(code ? `Recuperando la sala ${code}…` : 'Creando la sala…');
    try {
        S.room = await openRoom({ onGuest: onGuestLink, onStatus: (t) => status(t, true), code, takeover: true });
    } catch (e) { setBusy(false); status(e.message || String(e), true); return; }
    S.role = 'host';
    S.code = S.room.code;
    S.slotOf = loadSlots();
    remember();
    setInterval(remember, 30000);   // (las 3 horas cuentan desde la última vez que estuvo abierta)
    if (S.dedicated) startDedicated();
    showBadge();
    if (code && code === S.code) status(`Sala ${S.code} recuperada. Los invitados volverán a entrar solos. Si había un torneo, sigue con «Continuar torneo».`);
    else if (code) status(`No se pudo recuperar la sala ${code}: la nueva es ${S.code}. Pasad el código otra vez.`, true);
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
        pid: null,
        onHello: (g) => {
            S.pending.delete(h);
            // Su jugador: el de la otra vez (mismo token) o uno libre (antes los que no son de nadie)
            let pid = S.slotOf[g.token];
            const holder = pid != null ? bySlot(pid, h) : null;
            if (pid == null || !slots().includes(pid) || (holder && holder.guest.token !== g.token)) {
                const free = slots().filter(id => !bySlot(id, h));
                const mine = new Set(Object.values(S.slotOf));
                pid = free.find(id => !mine.has(id)) ?? free[0] ?? null;
            }
            if (pid == null) {   // sala llena
                h.send({ t: 'full' });
                setTimeout(() => h.link.close(), 300);
                return;
            }
            // Si es el mismo que vuelve (recargó, se le cortó), la conexión nueva sustituye a la vieja
            const old = bySlot(pid, h);
            if (old) { S.sessions = S.sessions.filter(x => x !== old); old.link.close(); }
            if (g.token) {
                for (const t in S.slotOf) if (S.slotOf[t] === pid) delete S.slotOf[t];
                S.slotOf[g.token] = pid;
                saveSlots();
            }
            h.pid = pid;
            h.st = { mirrorOn: false, tv: null, tourLast: null };   // (lo que se le ha mandado)
            h.data = makeDataSender();
            S.sessions.push(h);
            link.send({ t: 'room', mode: S.mode, code: S.code, host: S.dedicated ? '' : hostName(), pid, ctrl: !!S.dedicated });
            // Todos los datos compartidos (carrera, roster...): los menús del invitado son los tuyos
            sendData(h, true);
            showBadge();
            // Si vuelve a entrar con una partida suya en marcha, la retoma
            const m = activeMatchFor(pid);
            if (m) h.begin(m);
        },
        onLeave: () => {
            S.pending.delete(h);
            if (!S.sessions.includes(h)) { showBadge(); return; }      // (sustituida por otra, o rechazada)
            if (h.gp && (h.gp.alive || h.gp.respawn)) toAI(h.gp, h.match);   // su jugador sigue, con la IA (Reload: también si espera para volver)
            S.sessions = S.sessions.filter(x => x !== h);
            if (S.room && S.room.reopen) S.room.reopen();
            showBadge();
        },
    });
    h.onExtra = (m) => {
        if (!S.sessions.includes(h)) return;
        if (m.t === 'mv') { h.st.mirrorOn = !!m.on; if (m.on) h.st.lastUI = null; }
        if (m.t === 'tv') {
            const was = h.st.tv && h.st.tv.on;
            h.st.tv = { on: !!m.on, open: m.open ?? null };
            if (m.on && !was) { h.st.tourAt = 0; if (!h.st.sentLive && h.st.tourLast === 'done') h.st.tourLast = 'live'; }   // (ya: también el último estado)
        }
        if (m.t === 'me') renameGuest(h, m);
        if (m.t === 'duospots') duoPicked(h.pid, m.pick, h);
        if (m.t === 'do' && S.dedicated) hostDo(h, m);
        if (m.t === 'duo') hostDuo(h, m);
    };
    S.pending.add(h);   // (cuenta como invitado cuando diga hola)
    showBadge();
}

// Su jugador lo lleva la IA (sin spot, el humano no salta del autobús hasta que pulsa: la IA sí)
function toAI(p, match = null) {
    const far = match && away.get(match);
    if (far) { far.leave(p.id); return; }   // (su partida va en un hilo: allí)
    toBot(match, p);
    if (p.inBus && p.jumpProgress > 1) p.jumpProgress = 0.1 + Math.random() * 0.7;
}

const hostName = () => { const s = window.sim; const me = s && s.allPlayers && s.allPlayers.find(p => p.id === HUMAN_ID); return me ? me.nombre : playerName(); };

function activeMatchFor(pid) {
    const s = window.sim;
    if (!s || !s.activeMatches) return null;
    return s.activeMatches.find(m => m.phaseIndex !== -1 && m.participants.some(p => p.id === pid && (p.alive || p.respawn))) || null;   // (Reload: esperando para volver sigue en ella)
}

// Lista de jugadores de un torneo que va a empezar: con los invitados (individual). En Carrera, el
// invitado que es de la carrera juega si le toca; si no, solo en los eventos que juega el anfitrión.
function addGuestTo(list, config) {
    if (S.role !== 'host' || config.isDuos) return list;
    let out = list;
    for (const h of live()) {
        const pid = h.pid;
        if (out.some(d => d.id === pid)) continue;
        if (config.careerEvent) {
            const c = activeCareer();
            if (c && c.players.some(p => p.id === pid)) continue;
            if (pid === HUMAN_ID || !out.some(d => d.id === HUMAN_ID)) continue;
        }
        out = [...out, { ...h.guestPlayerData(), isHuman: true }];
    }
    return out;
}

// Partida nueva del torneo con el invitado: si está conectado, la juega él; si no, la IA
function hostGuestMatch(match) {
    let loading = false;
    for (const g of match.participants) {
        if (!isGuestId(g.id)) continue;
        if (g.globalPlayer) g.globalPlayer.isHuman = true;   // (que no le cambien el spot: spotMoves.js)
        const h = S.role === 'host' && bySlot(g.id);
        if (!h) continue;
        if (!loading) { match.startLoading(); loading = true; }
        h.begin(match);
    }
}

// ------------------------------------------------------------------------------------
// Anfitrión dedicado: el jugador del anfitrión lo juega alguien desde otro ordenador (si no está
// conectado, la IA); la pantalla no se apaga mientras la pestaña esté a la vista
// ------------------------------------------------------------------------------------
function startDedicated() {
    document.body.classList.add('net-dedicated');
    const orig = globalThis.onHumanMatch;
    globalThis.onHumanMatch = (match, mp) => {
        if (!S.dedicated) return orig && orig(match, mp);
        const h = bySlot(HUMAN_ID);
        if (h) { match.startLoading(); h.begin(match); }
        else toAI(mp);   // nadie lo juega ahora: la IA (al conectarse, lo retoma él)
    };
    const lock = async () => {
        if (document.visibilityState !== 'visible' || !navigator.wakeLock || S.wake) return;
        try { S.wake = await navigator.wakeLock.request('screen'); S.wake.addEventListener('release', () => { S.wake = null; }); } catch (e) { /* sin permiso */ }
    };
    lock();
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') { lock(); if (S.hiddenAt && Date.now() - S.hiddenAt > 5000) toast('⚠️ Con la pestaña oculta el torneo va a trompicones: déjala a la vista'); S.hiddenAt = 0; }
        else S.hiddenAt = Date.now();
    });
}

// Órdenes de los jugadores al anfitrión dedicado (botones que en su pantalla no hacen nada por sí
// solos: avanzar de día, jugar o simular el evento, pausar...). Se hacen aquí con los mismos botones.
function hostDo(h, m) {
    const s = window.sim;
    const gameUi = $('game-ui');
    const liveTour = !!(s && s.isRunning && gameUi && gameUi.style.display !== 'none');
    const click = (id) => { const b = $(id); if (!b || b.disabled) return false; b.click(); return true; };
    const who = h.guest.name;
    const say = (t) => { toast(t); for (const x of live()) if (x !== h) x.send({ t: 'note', text: t }); };
    switch (m.what) {
        case 'pause':
            if (liveTour && click('btn-pause-resume')) say(`${s.isPaused ? '⏸' : '▶️'} ${who} ha ${s.isPaused ? 'pausado' : 'reanudado'} el torneo`);
            return;
        case 'finish':
            if (click('btn-finish-tournament')) say(`🏁 ${who} ha cerrado el torneo`);
            return;
        case 'resume-tour':
            if (!liveTour && S.mode === 'torneo' && window.hasSavedTournament && window.hasSavedTournament()) { window.restoreTournamentFromStorage(); say(`▶️ ${who} ha continuado el torneo`); }
            return;
    }
    // Carrera: con su pantalla a la vista en el anfitrión (los botones son los de esa pantalla)
    const c = activeCareer();
    if (S.mode !== 'carrera' || liveTour || !c) return;
    // Torneo terminado sin cerrar (p. ej. Upper 3 acabado y nadie ha pulsado «Finalizar»): antes se
    // pasaba a la pantalla de la carrera con el evento aún «en juego» (Jugar y Avanzar bloqueados y el
    // torneo escondido) y no había forma de jugar el siguiente (Lower 3). Se cierra y luego se hace.
    if (s && s._completed && gameUi && gameUi.style.display !== 'none') {
        if (!click('btn-finish-tournament')) return;
        say(`🏁 ${who} ha cerrado el torneo`);
        setTimeout(() => hostDo(h, m), 900);   // (la carrera vuelve a su pantalla a los 500 ms)
        return;
    }
    if (c.state === 'EVENT_RUNNING') return;   // (torneo en marcha: sin tocar la pantalla)
    const ui = $('career-ui');
    if (!ui || ui.style.display === 'none') { const menu = $('menu-ui'); if (menu) menu.style.display = 'none'; c.showCareerScreen(); }
    if (m.what === 'advance') {
        const was = c.state;
        if (click('career-btn-advance')) say(was === 'ADVANCING' ? `⏸ ${who} ha parado los días` : `⏩ ${who} avanza los días`);
    }
    if (m.what === 'play' && click('career-btn-play')) say(`🎮 ${who} ha empezado el evento`);
    if (m.what === 'fastsim' && click('career-btn-fastsim')) say(`⚡ ${who} ha simulado el evento`);
    if (m.what === 'skip') {
        const n = Math.floor(Number(m.days));
        if (n > 0 && c.startSkipTo(c.currentDay + n, { onEnd: () => { saveCareer(c); } })) say(`⏩ ${who} salta ${n} día${n === 1 ? '' : 's'}`);
    }
    if (m.what === 'skip-stop') c.cancelSkip();
}

// Peticiones de dúo de la carrera desde la ficha de un invitado: se hacen aquí, con su jugador
async function hostDuo(h, m) {
    const c = activeCareer();
    if (S.mode !== 'carrera' || !c) return;
    const D = await import('../../duos.js');
    const req = Number(m.req);
    const r = (c.duo && c.duo.requests || []).find(x => x.id === req);
    const res = m.act === 'ask' ? D.sendDuoRequest(c, h.pid, Number(m.to))
        : m.act === 'accept' || m.act === 'reject' ? (r && r.to === h.pid ? D.answerDuoRequest(c, req, m.act === 'accept') : { ok: false, error: 'La petición ya no está disponible' })
        : m.act === 'leave' ? D.leaveDuo(c, h.pid) : null;
    if (!res) return;
    if (!res.ok) { h.send({ t: 'note', text: '⚠️ ' + res.error }); return; }
    saveCareer(c);
    const to = m.act === 'ask' ? c.players.find(p => p.id === Number(m.to)) : null;
    const t = m.act === 'ask' ? `📨 ${h.guest.name} le ha pedido dúo a ${to ? to.nombre : 'un jugador'}`
        : m.act === 'accept' ? `🤝 ${h.guest.name} ha aceptado una petición de dúo`
        : m.act === 'reject' ? `✋ ${h.guest.name} ha rechazado una petición de dúo` : `👋 ${h.guest.name} ha dejado su dúo`;
    toast(t);
    for (const x of live()) if (x !== h) x.send({ t: 'note', text: t });
}

function hostTick() {
    // Jugando su partida, el aviso de la sala va arriba en el centro (abajo a la derecha tapa el inventario)
    const badge = $('net-badge');
    if (badge) badge.classList.toggle('in-play', !!window.__playOpen);
    hookFeed();
    for (const h of [...S.sessions, ...S.pending]) {
        // Sin noticias del invitado (cerró la pestaña, se fue la red): fuera, y la IA lleva su jugador
        if (!h.closed && Date.now() - h.lastAt > HEARTBEAT_MS) { h.link.close(); continue; }
        if (!S.sessions.includes(h) || !h.guest || h.closed) continue;
        hostStatus(h);
        // Su partida en marcha sin mandársela (ha vuelto a entrar, o el torneo se ha recuperado con
        // «Continuar torneo»): se la manda y la vuelve a jugar él
        if (!h.match) { const m = activeMatchFor(h.pid); if (m) h.begin(m); }
        if (!h.match) continue;
        h.tick(h.match.phaseIndex === -1);   // (el final sale siempre, aunque se acabe de mandar otra)
        if (h.match.phaseIndex === -1) h.match = null;   // (la última instantánea ya lleva el final)
    }
}

// Carrera online: el invitado es un jugador más de la carrera (entra con la fecha de hoy, como
// "Jugadores" de la carrera, con OVR 60 como un jugador nuevo, y juega los eventos que le toquen).
// (El jugador del anfitrión ya es de la carrera: es el suyo.)
function hostCareer() {
    if (S.mode !== 'carrera') return;
    const c = activeCareer();
    if (!c || !['IDLE', 'EVENT_PENDING'].includes(c.state)) return;
    for (const h of live()) {
        const pid = h.pid;
        if (!isGuestId(pid) || c.players.some(p => p.id === pid)) continue;
        const g = h.guest;
        const b = NEW_PLAYER_BASE;
        const added = c.addPlayers([{ id: pid, nombre: g.name, microGame: b, macroGame: b, gameSens: b, stats: generateSubStats(b, b, b, g.name), spot: careerSpot(g.spot) }]);
        if (!added.length) continue;
        saveCareer(c);
        toast(`🎮 ${g.name} se ha unido a la carrera`);
    }
}

function saveCareer(c) {
    try { careerMod.saveCareerCheckpoint(c); } catch (e) { console.warn('[red] guardar la carrera', e); }
    const ui = $('career-ui');
    const modalOpen = !!document.querySelector('.menu-modal-overlay.active');
    if (ui && ui.style.display !== 'none' && !modalOpen && activeCareer() === c) c.showCareerScreen();
}

// La conexión va atascada (lo que falta por salir): lo pesado espera
const congested = (h) => !!(h && h.link && h.link.bufferedAmount > 256 * 1024);

// Datos compartidos que han cambiado (cada 2 s)
function hostData() { for (const h of live()) sendData(h, false); }
function sendData(h, full) {
    if (!full && congested(h)) return;
    const m = h.data.next(full);
    if (m) h.send(m);
}

// Alguien ha marcado los spots de su dúo: a su equipo en el torneo y en la carrera, y aviso a los demás
function duoPicked(pid, raw, h = null) {
    const pick = cleanPick(raw);
    if (!pick) return;
    S.duoPick = { ...pick, by: pid };
    (S.picks || (S.picks = {}))[pid] = { pick: { ...pick, by: pid }, at: Date.now() };
    if (h) {
        if (h.guest) h.guest.duo = pick;
        if (window.sim?.isDuos) applyPick(window.sim, pid, pick);
        if (S.mode === 'carrera') window.__careerSetDuoSpots?.(pid, pick);
    }
    const name = h ? h.guest?.name || 'Tu compañero' : playerName(), text = `🗺️ ${name} ha marcado ${spotsText(pick.spot, pick.spot2)} para su dúo`;
    if (h) toast(text);
    for (const x of live()) if (x !== h) x.send({ t: 'note', text });
}

// Un invitado cambia su nombre o su spot: en la sala y en el torneo en curso
function renameGuest(h, m) {
    const g = h.guest, pid = h.pid;
    const name = (m.name != null && String(m.name).trim().slice(0, 18)) || g.name;   // (solo spot: el nombre no cambia)
    g.name = name;
    if (m.spot !== undefined) g.spot = m.spot || null;
    showBadge();
    // El jugador del anfitrión es el suyo de siempre (de la carrera, con su nombre): solo cambia el spot
    if (pid === HUMAN_ID) {
        if (m.spot === undefined) return;
        const s = window.sim;
        if (s && s.human) s.human.spot = g.spot;
        if (S.mode === 'carrera' && typeof window.__careerSetHumanSpot === 'function') window.__careerSetHumanSpot(g.spot || '');
        return;
    }
    const s = window.sim;
    for (const p of (s && s.allPlayers) || []) if (p.id === pid) { p.nombre = name; if (m.spot !== undefined) p.spot = g.spot; }
    for (const match of (s && s.activeMatches) || []) for (const p of match.participants) if (p.id === pid) { p.nombre = name; away.get(match)?.rename(pid, name); }
    const c = activeCareer();
    const cp = c && c.players.find(p => p.id === pid);
    if (cp && (cp.nombre !== name || (m.spot !== undefined && m.spot !== cp.spot))) {
        cp.nombre = name;
        if (m.spot !== undefined && m.spot !== cp.spot) cp.spot = careerSpot(m.spot);
        saveCareer(c);
    }
}

// El torneo en directo para la pantalla de torneo de cada invitado, solo mientras la tiene delante:
// estado completo cada 1,5 s (al acabar, una última vez) y la partida que tenga abierta, entera, cada 0,5 s
async function hostTour() {
    if (S.tourBusy) return;
    const s = window.sim;
    const due = live().filter(h => {
        const st = h.st;
        if (!st.tv || !st.tv.on || congested(h)) return false;
        if (!st.sentLive && st.tourLast !== 'live') return false;
        return Date.now() - (st.tourAt || 0) >= 1500;
    });
    if (!due.length) return;
    S.tourBusy = true;
    try {
        const json = typeof window.__netTournamentState === 'function' ? window.__netTournamentState() : null;
        const packed = json ? await pack(json) : null;
        for (const h of due) {
            const live = !!h.st.sentLive;
            h.st.tourAt = Date.now();
            h.st.tourLast = live ? 'live' : 'done';
            if (!packed) h.send({ t: 'tour', none: true });   // (dúos: solo la pantalla del anfitrión)
            else h.send({ t: 'tour', ...packed, at: Date.now(), paused: !!(s && s.isPaused), done: !live, reload: !!(s && s.reload) });
        }
    } catch (e) { console.warn('[red] torneo para el invitado', e); }
    finally { S.tourBusy = false; }
}

async function hostTourMatch() {
    if (S.tmBusy) return;
    const due = live().filter(h => h.st.tv && h.st.tv.on && h.st.tv.open != null && h.st.sentLive && !congested(h));
    if (!due.length) return;
    S.tmBusy = true;
    try {
        const packs = new Map();   // (los dos mirando la misma partida: se prepara una vez)
        for (const h of due) {
            const id = h.st.tv.open;
            if (!packs.has(id)) {
                const json = typeof window.__netTournamentMatch === 'function' ? window.__netTournamentMatch(id) : null;
                packs.set(id, json ? await pack(json) : null);
            }
            const p = packs.get(id);
            if (p) h.send({ t: 'tm', ...p, at: Date.now() });
        }
    } catch (e) { console.warn('[red] partida para el invitado', e); }
    finally { S.tmBusy = false; }
}

// Pausa del torneo y puntos del invitado (total y puesto en la clasificación), cuando cambian
function hostStatus(h) {
    const st = h.st;
    const s = window.sim;
    const gameUi = $('game-ui');
    const live = !!(s && s.isRunning && gameUi && gameUi.style.display !== 'none');
    if (live !== st.sentLive) { st.sentLive = live; h.send({ t: 'live', on: live }); }
    const paused = !!(s && s.isRunning && s.isPaused);
    if (paused !== st.sentPause) { st.sentPause = paused; h.send({ t: 'pause', on: paused }); }
    const all = (s && s.allPlayers) || [];
    const g = all.find(p => p.id === h.pid);
    if (!g) return;
    // En dúos puntúa el equipo: su total y su puesto entre dúos (main.js)
    const duo = (s.isDuos || s.reverse) && window.getTournamentStanding ? window.getTournamentStanding(h.pid) : null;
    const total = duo ? duo.points : g.totalPoints || 0;
    const rank = duo ? duo.rank : 1 + all.filter(p => (p.totalPoints || 0) > total).length;
    const of = duo ? duo.total : all.length;
    const key = `${total}|${rank}|${of}`;
    if (key !== st.sentPts) { st.sentPts = key; h.send({ t: 'pts', total, rank, of }); }
}

// Bajas de la partida de cada invitado, a su HUD
function hookFeed() {
    const s = window.sim;
    if (!s || s._netFeedHooked || typeof s.logGlobal !== 'function') return;
    s._netFeedHooked = true;
    const orig = s.logGlobal.bind(s);
    s.logGlobal = (msg) => {
        orig(msg);
        const m = String(msg).match(/^(.*)\s*\(Partida #(\d+)\)\s*$/);
        if (!m || !KILL.test(m[1])) return;
        for (const h of live()) if (h.match && Number(m[2]) === h.match.id) h.feed(m[1].trim());
    };
}

// Pantalla del anfitrión para quien la mire (si ha cambiado; como mucho una vez por segundo)
async function hostUI() {
    const want = live().filter(h => h.st.mirrorOn && !congested(h));   // (jugando su partida no la mira)
    if (S.uiBusy || !want.length) return;
    S.uiBusy = true;
    try {
        const { html, meta } = await captureUI();
        const key = html + JSON.stringify(meta);
        let packed = null;
        for (const h of want) {
            if (key === h.st.lastUI) continue;
            h.st.lastUI = key;
            packed = packed || await pack(html);
            h.send({ t: 'ui', ...packed, meta });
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
        b.addEventListener('change', (e) => {
            const s = e.target.closest('select[data-mate]');
            if (s) setMate(+s.dataset.mate, s.value === '' ? null : +s.value);
        });
        b.addEventListener('click', (e) => {
            if (e.target.closest('[data-net-copy]')) navigator.clipboard?.writeText(S.code);
            if (e.target.closest('[data-net-swap]')) swapSlots();
            if (e.target.closest('[data-net-close]')) closeRoom();
        });
    }
    const who = (pid) => { const h = bySlot(pid); return h ? `✅ ${esc(h.guest.name)}` : '⏳ sin conectar (lo lleva la IA)'; };
    if (S.dedicated) {
        b.classList.add('ded');
        b.innerHTML = `<b>🖥️ Anfitrión dedicado · ${MODES[S.mode]}</b> · Sala <span class="net-code" data-net-copy title="Copiar">${esc(S.code)}</span>`
            + `<span class="nb-who">🎮 Jugador del anfitrión: ${who(HUMAN_ID)}</span>`
            + GUEST_IDS.map((id, i) => i === 0 || bySlot(id) ? `<span class="nb-who">🎮 Invitado${i ? ' ' + (i + 1) : ''}: ${who(id)}</span>` : '').join('')
            + (live().length < 4 ? `<span class="nb-who nb-n">Caben ${4 - live().length} más</span>` : '')
            + duoBox()
            + `<span class="nb-who nb-note">Este ordenador no juega: no cierres ni ocultes esta pestaña${S.pending.size ? ' · alguien se está uniendo…' : ''}</span>`
            + (live().length === 2 ? `<button type="button" class="net-btn" data-net-swap title="Si cada uno ha entrado con el jugador del otro">⇄ Intercambiar jugadores</button>` : '')
            + CLOSE_BTN;
        status(`Sala ${S.code} abierta. Entrad desde vuestros ordenadores con «Unirse»: el primero juega con el jugador del anfitrión.`);
    } else {
        const gs = GUEST_IDS.map(id => bySlot(id)).filter(Boolean);
        const w = gs.length ? gs.map(h => `✅ ${esc(h.guest.name)}`).join(' · ') + ` <span class="nb-n">(${gs.length + 1}/4)</span>` : '';
        const wait = S.pending.size ? 'Alguien se está uniendo…' : gs.length ? '' : 'Esperando a tus amigos (hasta 3)…';
        b.innerHTML = `<b>🌐 ${MODES[S.mode]}</b> · Sala <span class="net-code" data-net-copy title="Copiar">${esc(S.code)}</span>`
            + (w ? `<span class="nb-who">${w}</span>` : '') + (wait ? `<span class="nb-who">${wait}</span>` : '') + duoBox() + CLOSE_BTN;
        status(gs.length ? `${gs.map(h => h.guest.name).join(', ')} ${gs.length === 1 ? 'se ha unido' : 'se han unido'}. Monta el torneo o entra en tu carrera: ${gs.length === 1 ? 'jugará' : 'jugarán'} contigo.` : `Sala ${S.code} abierta. Esperando a los invitados…`);
    }
    // Quién hay en la sala (y con quién va cada uno en dúos), a cada uno
    const list = live().map(h => ({ pid: h.pid, name: h.guest.name, mate: mateOf(h.pid) }));
    const key = JSON.stringify(list);
    if (key !== S.whoKey) { S.whoKey = key; for (const h of live()) h.send({ t: 'who', list }); }
}

// Dúos de la sala (solo si hay más de dos personas: con dos, van juntos como siempre)
function duoBox() {
    const ids = people();
    if (ids.length < 3) return '';
    const name = (pid) => pid === HUMAN_ID ? (S.dedicated ? 'Jugador del anfitrión' : 'Tú') : esc(bySlot(pid)?.guest.name || '');
    return `<span class="nb-who nb-duos"><b>Dúos</b>` + ids.map(id => {
        const m = mateOf(id);
        return `<span class="nb-duo">${name(id)} con <select data-mate="${id}"><option value="">🤖 un bot</option>`
            + ids.filter(x => x !== id).map(x => `<option value="${x}"${m === x ? ' selected' : ''}>${name(x)}</option>`).join('') + `</select></span>`;
    }).join('') + `</span>`;
}

const CLOSE_BTN = `<button type="button" class="net-btn nb-close" data-net-close title="Cerrar la sala y volver al menú (el torneo o la carrera quedan guardados)">✕ Cerrar sala</button>`;

// El anfitrión cierra la sala: avisa a los invitados, la olvida y recarga la página (al recargar se
// guarda el torneo en curso: se sigue con «Continuar torneo»; los jugadores de los invitados, la IA)
function closeRoom() {
    const n = live().length;
    if (!confirm(`¿Cerrar la sala ${S.code}?${n ? ` ${n === 1 ? 'El invitado saldrá' : 'Los invitados saldrán'} de la sala.` : ''} El torneo o la carrera quedan guardados.`)) return;
    S.leaving = true;
    forget();
    try { localStorage.removeItem(SLOTS); } catch (e) { /* nada */ }
    for (const h of live()) h.send({ t: 'closed' });
    setTimeout(() => {
        for (const h of [...S.sessions, ...S.pending]) try { h.link.close(); } catch (e) { /* nada */ }
        try { S.room && S.room.close(); } catch (e) { /* nada */ }
        location.reload();
    }, 500);
}

// Cada uno entró con el jugador del otro: se cambian (los dos vuelven a entrar solos en un momento)
function swapSlots() {
    const a = bySlot(HUMAN_ID), b = bySlot(GUEST_ID);
    if (!a || !b || !a.guest.token || !b.guest.token) return;
    S.slotOf[a.guest.token] = GUEST_ID;
    S.slotOf[b.guest.token] = HUMAN_ID;
    saveSlots();
    for (const h of [a, b]) h.send({ t: 'note', text: '⇄ Cambio de jugador: vuelves a entrar en un momento' });
    setTimeout(() => { a.link.close(); b.link.close(); }, 400);
    toast('⇄ Jugadores intercambiados: vuelven a entrar solos');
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
            if (S.full) setBar('⛔ La sala está llena');
            else if (!S.leaving) reconnect();
        },
    });
    g.onExtra = (m) => onGuestExtra(m);
    g.send({ t: 'hello', name: playerName(), spot: chosenSpot(), duo: loadPick(), token: myToken() });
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
    lockGuest(guestForward);
    import('../../career.js').then(C => {
        const orig = C.Career.deserialize;
        C.Career.deserialize = function (data) {
            const c = orig.call(this, data);
            const me = c.players.find(p => p.id === S.myId);
            if (me) c.players.forEach(p => { p.isHuman = p === me; });
            return c;
        };
    });
    document.addEventListener('change', (e) => {
        if (e.target.id === 'career-player-spot' && S.guest) S.guest.send({ t: 'me', spot: e.target.value });
    }, true);
    // Peticiones de dúo desde las fichas de la carrera: las hace el anfitrión (en esta copia no valdrían)
    document.addEventListener('click', (e) => {
        const b = e.target.closest && e.target.closest('[data-duo]');
        if (!b || !S.guest || S.mode !== 'carrera') return;
        e.stopImmediatePropagation();
        e.preventDefault();
        S.guest.send({ t: 'duo', act: b.dataset.duo, req: b.dataset.req ? Number(b.dataset.req) : null, to: b.dataset.pid ? Number(b.dataset.pid) : null });
        toast('📨 Enviado: se verá en tu carrera en un momento');
        $('career-player-modal')?.classList.remove('active');   // (la ficha se rehace con los datos nuevos)
        S.careerDirty = true;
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

// Anfitrión dedicado: los botones de la carrera y del torneo se los pide al anfitrión
function guestForward(act, el) {
    if (!S.ctrl || !S.guest) return false;
    const m = { t: 'do', what: act };
    if (act === 'skip') {
        const n = /\((\d+) d[ií]a/.exec(el.textContent || '');
        if (!n) return false;
        m.days = Number(n[1]);
        $('career-calendar-modal')?.classList.remove('active');   // (verá los días pasar en su pantalla)
    }
    S.guest.send(m);
    toast('📨 Enviado al anfitrión');
    return true;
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
    if (m.t === 'room') {
        S.mode = m.mode in MODES ? m.mode : 'torneo'; S.hostName = m.host;
        const id = m.pid ?? GUEST_ID;
        if (id !== S.myId) { S.myId = id; S.careerDirty = true; refreshGuestScreens(); }
        S.ctrl = !!m.ctrl;   // anfitrión dedicado: sus botones de carrera y torneo se los pide al anfitrión
        document.body.classList.toggle('net-ctrl', S.ctrl);
        setBar();
        return;
    }
    if (m.t === 'who') { S.who = m.list || []; setBar(); return; }
    if (m.t === 'note') { toast(m.text); return; }
    if (m.t === 'closed') {   // el anfitrión ha cerrado la sala: fuera (sin intentar reconectar)
        S.leaving = true;
        forget();
        dropData();
        setBar('🚪 El anfitrión ha cerrado la sala');
        toast('🚪 El anfitrión ha cerrado la sala');
        if (S.guest) S.guest.close();
        setTimeout(() => location.reload(), 2500);
        return;
    }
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
        S.tourDone = !!m.done;
        const seq = (S.tourSeq = (S.tourSeq || 0) + 1);
        try {
            const json = await unpack(m);
            if (seq !== S.tourSeq || !tv()) return;   // ya ha llegado otro más nuevo
            guestSim().reload = !!m.reload;   // (torneo Reload: el HUD y la pantalla lo saben)
            tv().apply(json, { paused: !!m.paused, done: !!m.done, reload: !!m.reload });
            const fin = $('btn-finish-tournament');
            if (fin && S.ctrl) fin.disabled = !m.done;   // (anfitrión dedicado: cerrar el torneo acabado)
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
    const live = gMatch && teamStanding() && gMatch.phaseIndex !== -1;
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
    const others = (S.who || []).filter(x => x.pid !== S.myId);
    const me = (S.who || []).find(x => x.pid === S.myId);
    const mate = me && me.mate != null && others.length > 1 ? (S.who.find(x => x.pid === me.mate)?.name || (me.mate === HUMAN_ID && !S.ctrl ? S.hostName : null)) : null;
    const host = (S.ctrl ? ' · 🖥️ anfitrión dedicado' : (S.hostName ? ` · anfitrión: ${esc(S.hostName)}` : ''))
        + (others.length ? ` · con ${others.map(x => esc(x.name)).join(', ')}` : '') + (mate ? ` · dúo: ${esc(mate)}` : '');
    const html = `<span>🌐 <b>${MODES[S.mode] || 'Online'}</b> · Sala ${esc(S.code)}${host}${pts}${pause}`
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
    // Al salir de su partida, a la pantalla del torneo (clasificación, partidas...), no a la carrera
    if (!S.mirrorOpen && !S.tourNone && (S.hostLive || (tv() && tv().has()))) openTour();
    setBar();
}

const tv = () => window.__netTournamentView || null;

function openTour() {
    S.tourWant = true;
    if (S.mirrorOpen) closeMirror();
    if (playOpen && !(teamStanding() && gMatch && gMatch.phaseIndex !== -1)) closePlay();
    if (tv() && tv().has() && !playOpen) tv().show();
    sendTv();
    setBar();
}

// Su jugador o, en dúos, su compañero siguen en pie
// (Reload: quien espera para volver no está eliminado)
const inGame = (p) => !!(p && (p.alive || p.respawn));
const teamStanding = () => !!(gMe && (inGame(gMe) || inGame(gMe.teammate)));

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
    // En dúos, cuando caen los dos (mientras tanto la vista se queda con el compañero), con el
    // puesto del equipo
    const duo = !!gMe.team, mate = duo ? gMe.teammate : null;
    const won = teamStanding() && gMatch.phaseIndex === -1;
    if (teamStanding() && !won) return;
    if (playOpen && view.dying(gMe)) return;   // (primero, el farol se lo lleva: DeathDrone3D)
    endShown = true;
    const hist = duo && gMe.teamRef && (gMe.teamRef.matchHistory || []).find(x => x.matchId === gMe.teamRef.matchId);
    const left = duo ? new Set(gMatch.alivePlayers.map(q => q.team)).size : gMatch.alivePlayers.length;
    const place = hist ? hist.rank : won ? 1 : gMe.deathBy && gMe.deathBy.out ? gMe.deathBy.rank : left + 1;
    const kills = (gMe.kills || 0) + ((mate && mate.kills) || 0);
    const damage = (gMe.matchDamageDealt || 0) + ((mate && mate.matchDamageDealt) || 0);
    const killer = gMe.deathBy ? gMe.deathBy.name : gMe.lastAttacker && gMe.lastAttacker.nombre;
    setBar(won ? `🏆 ¡Has ganado tu partida! Esperando la siguiente…` : `💀 Has caído (#${place}${killer ? `, ${killer}` : ''}). Tu siguiente partida se abrirá sola`);
    if (!playOpen) return;
    document.exitPointerLock?.();
    view.firing = false;
    $('net-end-place').textContent = `#${place}`;
    $('net-end-title').textContent = duo ? (place === 1 ? '¡Habéis ganado!' : 'Tu dúo ha sido eliminado')
        : won ? '¡Último en pie!' : (killer ? `Te ha eliminado ${killer}` : 'Has sido eliminado');
    $('net-end-stats').textContent = `${kills} bajas${duo ? ' del dúo' : ''} · ${Math.round(damage)} de daño · la siguiente partida se abre sola cuando te toque`;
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
    .net-endbtns { display: flex; gap: 10px; justify-content: center; margin-top: 14px; }
    .net-ded-row { display: flex; gap: 8px; align-items: flex-start; font-size: 0.82rem; opacity: 0.85; cursor: pointer; line-height: 1.4; }
    .net-ded-row input { margin-top: 3px; accent-color: #f97316; }
    .net-badge.ded { font-size: 14px; padding: 12px 16px; max-width: 420px; }
    .net-badge .nb-duos { margin-top: 4px; } .net-badge .nb-duo { display: block; font-size: 12px; }
    .net-badge .nb-duo select { font-size: 12px; padding: 1px 3px; background: #0f172a; color: #fff; border: 1px solid #475569; border-radius: 4px; }
    .net-badge.in-play .nb-duos { display: none; }
    .net-badge.ded .nb-note { margin-top: 4px; font-size: 12px; color: #fbbf24; }
    .net-badge.ded .net-btn { margin-top: 8px; padding: 5px 10px; font-size: 12px; }
    .net-badge .nb-close { display: block; margin-top: 7px; padding: 4px 10px; font-size: 12px; }
    .net-badge.ded .nb-close { display: inline-block; margin-left: 6px; }
    .net-badge.in-play .nb-close { display: none; }
    body.net-dedicated #tp-widget { display: none !important; }   /* (su jugador lo juega otro ordenador) */`;
    const st = document.createElement('style');
    st.textContent = css;
    document.head.appendChild(st);
}
