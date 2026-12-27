// ===================== PANTALLA DE INICIO (STF 4.2) =====================
// Lo primero que se ve: tres tarjetas grandes (Online, Offline, Editar) y, detrás, las pantallas que llevan al
// torneo o a la carrera. No sustituye a menu.js: usa sus paneles (Torneo, Carrera, Jugadores) y, para las salas,
// los controles de play/net/tourney.js (que siguen en la página, ocultos), así que todo lo de antes sigue igual.
//   Inicio  → Online  → Crear sala → Torneo | Carrera   (crea la sala y abre su panel)
//                     → Unirse     → código            (entra en la sala; al recargar se vuelve solo)
//           → Offline → Torneo | Carrera | Jugar
//           → Editar  → editor.html
// En el panel de Torneo o Carrera: Nuevo, Continuar, Personalizar e Importar / Exportar.
import { readJson, writeJson, peekTournament } from './storage.js';
import { gpuNotice } from './gpuNotice.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const TOURNAMENT_KEY = 'stf_last_tournament';

const card = (id, icon, title, sub, color, extra = '') =>
    `<button type="button" class="home-card" id="${id}" style="--c:${color}" ${extra}><i class="fas ${icon}"></i><b>${title}</b><small>${sub}</small></button>`;

const SCREENS = {
    home: () => `<div class="home-cards three">
        ${card('home-online', 'fa-globe', 'ONLINE', 'Crea una sala o únete a la de un amigo', '#7c3aed')}
        ${card('home-offline', 'fa-gamepad', 'OFFLINE', 'Torneo, carrera o jugar tú', '#0891b2')}
        ${card('home-edit', 'fa-pen-ruler', 'EDITAR', 'Editor de mundo', '#d97706')}</div>`,
    online: () => `<div class="home-cards two">
        ${card('home-create', 'fa-plus', 'CREAR SALA', 'Tú llevas el torneo o la carrera', '#7c3aed')}
        ${card('home-join', 'fa-right-to-bracket', 'UNIRSE', 'Con el código de la sala', '#0891b2')}</div>
        <div class="home-slot" id="home-online-extra"></div>`,
    create: () => `<div class="home-cards two">
        ${card('home-create-torneo', 'fa-trophy', 'TORNEO', 'Nuevo, continuar, personalizar o importar', '#7c3aed')}
        ${card('home-create-carrera', 'fa-road', 'CARRERA', 'Nueva, continuar o importar', '#16a34a')}</div>
        <div class="home-slot" id="home-create-extra"></div>`,
    join: () => `<div class="home-join">
        <input id="home-code" maxlength="8" placeholder="CÓDIGO" autocomplete="off" spellcheck="false">
        <button type="button" id="home-join-go" class="home-go">Unirse</button></div>
        <div class="home-slot" id="home-join-extra"></div>`,
    offline: () => `<div class="home-cards three">
        ${card('home-off-torneo', 'fa-trophy', 'TORNEO', 'Nuevo, continuar, personalizar o importar', '#7c3aed')}
        ${card('home-off-carrera', 'fa-road', 'CARRERA', 'Nueva, continuar o importar', '#16a34a')}
        ${card('home-off-play', 'fa-crosshairs', 'JUGAR', 'Juega tú una partida', '#dc2626')}</div>`,
};
const TITLES = { home: '', online: 'Online', create: 'Crear sala', join: 'Unirse a una sala', offline: 'Offline' };
const BACK = { online: 'home', create: 'online', join: 'online', offline: 'home' };

let screen = 'home', from = 'home';
const net = () => window.__netOnline?.S || null;

function meName() {
    const n = ($('net-t-name')?.value || $('play-join-name')?.value || localStorage.getItem('stf_play_name') || '').trim();
    return n || 'Jugador';
}

function build() {
    const ui = document.createElement('div');
    ui.id = 'home-ui';
    ui.innerHTML = `<div class="home-top">
            <div class="home-brand"><span class="home-logo">STF</span><span class="home-ver">4.2</span></div>
            <div class="home-me"><i class="fas fa-user"></i> <span id="home-me-name"></span></div>
            <button type="button" class="home-small" id="home-players"><i class="fas fa-users"></i> Jugadores</button>
        </div>
        <div class="home-head"><button type="button" class="home-back" id="home-back"><i class="fas fa-arrow-left"></i> Atrás</button><h2 id="home-title"></h2></div>
        <div class="home-body" id="home-body"></div>
        <div class="home-status" id="home-status"></div>`;
    $('menu-ui').appendChild(ui);
    // Volver al inicio desde el panel de Torneo / Carrera / Jugadores
    const back = document.createElement('button');
    back.type = 'button'; back.id = 'home-panel-back'; back.className = 'home-back';
    back.innerHTML = '<i class="fas fa-arrow-left"></i> Inicio';
    back.addEventListener('click', () => show(net()?.role ? 'home' : from));
    document.querySelector('#menu-ui .menu-content').prepend(back);
    $('home-back').addEventListener('click', () => show(BACK[screen] || 'home'));
    $('home-players').addEventListener('click', () => openPanel('jugadores', screen));
}

// Mueve un control de la página (con sus eventos) a un hueco de la pantalla
function lend(slotId, ids) {
    const slot = $(slotId);
    if (!slot) return;
    for (const id of ids) { const el = $(id); if (el) slot.appendChild(el.closest('.net-ded-row') || el); }
}
function giveBack() {
    const home = $('net-panel');
    if (!home) return;
    const keep = $('home-keep') || Object.assign(document.createElement('div'), { id: 'home-keep', hidden: true });
    home.appendChild(keep);
    for (const id of ['net-t-name', 'net-t-spot', 'net-t-duospots', 'net-t-resume', 'net-t-status']) { const el = $(id); if (el && el.closest('#home-ui')) keep.appendChild(el); }
    const ded = $('net-t-dedicated')?.closest('.net-ded-row');
    if (ded && ded.closest('#home-ui')) keep.appendChild(ded);
}

function show(name) {
    giveBack();
    screen = name;
    document.body.classList.add('home-on');
    document.body.classList.remove('home-panel');
    $('home-title').textContent = TITLES[name] || '';
    $('home-back').hidden = name === 'home';
    $('home-me-name').textContent = meName();
    $('home-body').innerHTML = SCREENS[name]();
    $('home-status').textContent = '';
    const on = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', fn); };
    on('home-online', () => show('online'));
    on('home-offline', () => show('offline'));
    on('home-edit', () => { location.href = 'editor.html'; });
    on('home-create', () => show('create'));
    on('home-join', () => show('join'));
    on('home-off-torneo', () => openPanel('torneo', 'offline'));
    on('home-off-carrera', () => openPanel('carrera', 'offline'));
    on('home-off-play', () => { location.href = 'jugar.html'; });
    on('home-create-torneo', () => createRoom('torneo'));
    on('home-create-carrera', () => createRoom('carrera'));
    if (name === 'online') lend('home-online-extra', ['net-t-resume', 'net-t-name', 'net-t-status']);
    if (name === 'create') lend('home-create-extra', ['net-t-name', 'net-t-spot', 'net-t-dedicated', 'net-t-status']);
    if (name === 'join') {
        lend('home-join-extra', ['net-t-name', 'net-t-status']);
        const code = $('home-code');
        const go = () => {
            const c = code.value.trim();
            if (!c) { $('home-status').textContent = 'Escribe el código de la sala.'; code.focus(); return; }
            $('net-t-code').value = c;
            $('net-t-join').click();
        };
        $('home-join-go').addEventListener('click', go);
        code.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
        code.focus();
    }
}

function createRoom(mode) {
    const b = document.querySelector(`[data-net-create="${mode}"]`);
    if (b) b.click();
}

// Panel de menu.js (torneo, carrera, jugadores) a pantalla completa, sin la barra de secciones de antes
function openPanel(section, back = 'home') {
    giveBack();
    from = back;
    document.body.classList.remove('home-on');
    document.body.classList.add('home-panel');
    // Color de cada tarjeta: el de su icono
    document.querySelectorAll('#menu-ui .menu-option-card').forEach(c => {
        const ic = c.querySelector('.menu-option-icon');
        if (ic && !c.style.getPropertyValue('--c')) c.style.setProperty('--c', ic.style.color || getComputedStyle(ic).color);
    });
    const nav = document.querySelector(`.menu-nav-item[data-section="${section}"]`);
    if (nav && !nav.classList.contains('active')) nav.click();
    else if (nav) { nav.classList.remove('active'); nav.click(); }
}

// ---------- Importar / exportar torneo ----------
function optionCard(id, icon, color, title, desc) {
    const el = document.createElement('div');
    el.className = 'menu-option-card';
    el.id = id;
    el.innerHTML = `<div class="menu-option-icon" style="background:${color}26;color:${color}"><i class="fas ${icon}"></i></div>
        <div class="menu-option-info"><h3>${esc(title)}</h3><p>${esc(desc)}</p></div><div class="menu-option-arrow"><i class="fas fa-chevron-right"></i></div>`;
    return el;
}
function savedTournament() {
    try { const t = readJson(TOURNAMENT_KEY); return t && !t.state?.careerEventId ? t : null; } catch (e) { return null; }
}
function setupTournamentFiles() {
    const grid = document.querySelector('#menu-panel-torneo .menu-panel-grid');
    if (!grid || $('home-export-torneo')) return;
    const exp = optionCard('home-export-torneo', 'fa-file-export', '#f59e0b', 'Exportar torneo', 'Descarga el torneo en curso en un archivo .json');
    const imp = optionCard('home-import-torneo', 'fa-file-import', '#a855f7', 'Importar torneo', 'Carga un torneo exportado y continúalo');
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json', hidden: true, id: 'home-import-torneo-file' });
    grid.append(imp, exp, input);
    exp.addEventListener('click', () => {
        const t = savedTournament();
        if (!t) { alert('No hay ningún torneo en curso que exportar.'); return; }
        const blob = new Blob([JSON.stringify({ stf: 'torneo', version: 1, data: t })], { type: 'application/json' });
        const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: `torneo-stf-${new Date().toISOString().slice(0, 10)}.json` });
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    });
    imp.addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
        const f = input.files[0];
        input.value = '';
        if (!f) return;
        let data;
        try { const o = JSON.parse(await f.text()); data = o && o.stf === 'torneo' ? o.data : null; } catch (e) { data = null; }
        if (!data || !data.state) { alert('Ese archivo no es un torneo exportado.'); return; }
        if (savedTournament() && !confirm('Ya hay un torneo en curso guardado. ¿Sustituirlo por el del archivo?')) return;
        const res = writeJson(TOURNAMENT_KEY, data);
        if (res === false) { alert('No se ha podido guardar el torneo (no hay sitio).'); return; }
        if (typeof window.restoreTournamentFromStorage === 'function') window.restoreTournamentFromStorage();
    });
    const refresh = () => {
        if (exp.offsetParent === null && exp._seen) return;   // (con el menú escondido no hace falta)
        exp._seen = true;
        const t = peekTournament(TOURNAMENT_KEY);
        exp.classList.toggle('disabled', !t || !!t.careerEventId);
    };
    refresh();
    setInterval(refresh, 3000);
}

export function initHome() {
    if (!$('menu-ui') || $('home-ui')) return;
    document.body.classList.add('stf42');
    build();
    setupTournamentFiles();
    show(location.hash === '#offline' ? 'offline' : 'home');   // (jugar.html vuelve a Offline)
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    // Al entrar en una sala (creada, unida, o al volver solo tras recargar): a su torneo o carrera
    let inRoom = false;
    setInterval(() => {
        const S = net(), now = !!(S && S.role && S.code);
        if (now && !inRoom && document.body.classList.contains('home-on')) openPanel(S.mode === 'carrera' ? 'carrera' : 'torneo', 'online');
        inRoom = now;
        const st = $('net-t-status');
        if (st && st.closest('#home-ui')) st.classList.add('home-net-status');
    }, 400);
    setTimeout(gpuNotice, 800);   // (¿va el navegador con la gráfica integrada?)
}
