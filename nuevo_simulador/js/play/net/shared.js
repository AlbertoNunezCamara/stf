// Torneo / Carrera online: el invitado ve la misma información que el anfitrión y se mueve por los
// menús a su aire, pero lo que cambia el torneo o la carrera solo lo hace el anfitrión.
//
// Datos: el anfitrión manda sus guardados (carrera, roster, dúos, torneo en curso...) cuando
// cambian; el invitado los usa en lugar de los suyos (boot.js) y su pantalla de carrera se
// actualiza sola. Bloqueos: avanzar de día, añadir o cambiar jugadores, simular o empezar torneos,
// jugar el evento y los ajustes (en la carrera online, los ajustes tampoco los cambia el anfitrión).

import { readJson } from '../../storage.js';

export const SHARED_KEYS = ['stf_last_career', 'stf_last_tournament', 'stf_jugadores', 'stf_jugadores_seed_added', 'stf_duos', 'stf_career_lobby', 'stf_career_me_mode'];
const DATA_CACHE = 'stf_net_data';
const SLOW_KEYS = { stf_last_tournament: 10000 };   // el torneo en curso se guarda a menudo: se mira como mucho cada 10 s
const $ = (id) => document.getElementById(id);

// Del torneo guardado (varios MB) solo viaja lo que miran los menús del invitado: si hay uno y de qué
// evento de la carrera es ("Continuar torneo"). El torneo en sí lo ve con su copia (__netTournamentView).
// Mandarlo entero cada 10 s llenaba la conexión y la memoria del anfitrión hasta cerrarle la pestaña.
function tournamentStub() {
    let raw = null;
    try { raw = localStorage.getItem('stf_last_tournament'); } catch (e) { /* nada */ }
    if (raw == null) return null;
    const m = /^\{"savedAt":(\d+),"state":\{"careerEventId":(null|"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?)/.exec(raw.slice(0, 300));
    let savedAt, ev;
    if (m) { savedAt = Number(m[1]); ev = JSON.parse(m[2]); }
    else {   // (guardado comprimido: hay que leerlo entero)
        const o = readJson('stf_last_tournament');
        if (!o) return null;
        savedAt = o.savedAt; ev = o.state ? o.state.careerEventId ?? null : null;
    }
    return JSON.stringify({ savedAt, state: { careerEventId: ev }, netStub: true });
}

// ------------------------------------------------------------------------------------
// Anfitrión: cambios de los datos compartidos desde el último envío (full: todos)
// ------------------------------------------------------------------------------------
export function makeDataSender() {
    let sent = {}, sentAt = {};
    return {
        reset() { sent = {}; sentAt = {}; },
        // (lo de la partida/torneo va antes: con la conexión atascada, los datos esperan)
        next(full = false) {
            const set = {}, del = [];
            let any = false;
            const now = Date.now();
            for (const k of SHARED_KEYS) {
                if (!full && SLOW_KEYS[k] && now - (sentAt[k] || 0) < SLOW_KEYS[k]) continue;
                if (SLOW_KEYS[k]) sentAt[k] = now;
                let v = null;
                if (k === 'stf_last_tournament') v = tournamentStub();
                else try { v = localStorage.getItem(k); } catch (e) { /* nada */ }
                if (!full && v === sent[k]) continue;
                sent[k] = v; any = true;
                if (v == null) del.push(k); else set[k] = v;
            }
            return any || full ? { t: 'data', full, set, del } : null;
        },
    };
}

// ------------------------------------------------------------------------------------
// Invitado: guarda los datos para el arranque (boot.js) y dice qué ha cambiado.
// Devuelve 'reload' si la página aún no arrancó con los datos del anfitrión, 'error' si no caben,
// o la lista de claves cambiadas.
// ------------------------------------------------------------------------------------
export function applyData(m, code) {
    let cache = null;
    try { cache = JSON.parse(sessionStorage.getItem(DATA_CACHE)); } catch (e) { /* nada */ }
    if (!cache || cache.code !== code || m.full) cache = { code, v: {} };
    const changed = [];
    for (const k in m.set || {}) { if (cache.v[k] !== m.set[k]) changed.push(k); cache.v[k] = m.set[k]; }
    for (const k of m.del || []) { if (k in cache.v) changed.push(k); delete cache.v[k]; }
    try { sessionStorage.setItem(DATA_CACHE, JSON.stringify(cache)); } catch (e) { return 'error'; }
    const shared = window.__netShared;
    if (!shared || shared.code !== code) return 'reload';
    for (const k of SHARED_KEYS) {
        if (k in cache.v) { if (shared.mem.get(k) !== cache.v[k]) { shared.mem.set(k, cache.v[k]); if (!changed.includes(k)) changed.push(k); } }
        else if (shared.mem.has(k)) { shared.mem.delete(k); if (!changed.includes(k)) changed.push(k); }
    }
    return changed;
}

export function dropData() { try { sessionStorage.removeItem(DATA_CACHE); } catch (e) { /* nada */ } }

// ------------------------------------------------------------------------------------
// Bloqueos
// ------------------------------------------------------------------------------------
// act: con anfitrión dedicado, ese botón no se bloquea: se le pide al anfitrión (tourney.js hostDo)
const GUEST_RULES = [
    { sel: '#career-btn-advance', act: 'advance', msg: 'Solo el anfitrión puede avanzar de día' },
    { sel: '#cal-skip-go', act: 'skip', msg: 'Solo el anfitrión puede avanzar de día' },
    { sel: '#cal-skip-cancel', act: 'skip-stop', msg: 'Solo el anfitrión puede avanzar de día' },
    { sel: '#career-btn-add-players, #menu-btn-add-jugador, .jugador-btn-edit, .jugador-btn-delete', msg: 'Solo el anfitrión puede añadir o cambiar jugadores' },
    { sel: '#career-btn-play', act: 'play', msg: 'Solo el anfitrión puede darle a jugar el evento' },
    { sel: '#career-btn-fastsim', act: 'fastsim', msg: 'Solo el anfitrión puede simular o empezar torneos' },
    { sel: '#menu-btn-cargar-torneo', act: 'resume-tour', msg: 'Solo el anfitrión puede simular o empezar torneos' },
    { sel: '#menu-btn-nuevo-torneo, #menu-btn-personalizar, #preset-players-confirm, #duo-tournament-confirm, #btn-init-tournament', msg: 'Solo el anfitrión puede simular o empezar torneos' },
    { sel: '#menu-btn-nueva-carrera, #menu-btn-importar-carrera', msg: 'Solo el anfitrión puede empezar o cargar otra carrera' },
    { sel: '#card-settings', msg: 'Solo el anfitrión puede cambiar los ajustes' },
    { sel: '#btn-pause-resume', act: 'pause', msg: 'Solo el anfitrión puede pausar el torneo' },
    { sel: '#btn-finish-tournament', act: 'finish', msg: 'Solo el anfitrión puede finalizar el torneo' },
    { sel: 'a[href="jugar.html"]', msg: 'Para jugar una partida suelta, sal antes de la sala' },
];
const CAREER_RULES = [
    { sel: '#card-settings', msg: 'En la carrera online nadie puede cambiar los ajustes' },
];

function installRules(rules, cls, active = () => true, forward = null) {
    const all = rules.map(r => r.sel).join(', ');
    document.addEventListener('click', (e) => {
        if (!active() || !e.target.closest) return;
        const el = e.target.closest(all);
        if (!el || el.closest('#net-mirror')) return;
        const rule = rules.find(r => el.matches(r.sel));
        e.preventDefault();
        e.stopImmediatePropagation();
        if (rule.act && forward && forward(rule.act, el)) return;
        toast('🔒 ' + rule.msg);
    }, true);
    const st = document.createElement('style');
    const fwd = rules.filter(r => r.act).map(r => r.sel).join(', ');
    const locked = rules.filter(r => !r.act).map(r => r.sel).join(', ');
    const dim = 'opacity: 0.45 !important; filter: grayscale(0.7); cursor: not-allowed !important;';
    st.textContent = `body.${cls} :is(${locked}) { ${dim} }` + (fwd ? ` body.${cls}:not(.net-ctrl) :is(${fwd}) { ${dim} }` : '');
    document.head.appendChild(st);
    document.body.classList.add(cls);
}

// forward(act, el): con anfitrión dedicado, manda la orden y devuelve true
export function lockGuest(forward = null) {
    installRules(GUEST_RULES, 'net-lock-guest', () => true, forward);
    // (por si algo intenta empezar un torneo por otro camino)
    window.launchTournament = () => toast('🔒 Solo el anfitrión puede simular o empezar torneos');
}

export function lockCareerSettings(active) { installRules(CAREER_RULES, 'net-lock-career', active); }

// ------------------------------------------------------------------------------------
let toastT = null;
export function toast(text) {
    let el = $('net-toast');
    if (!el) {
        el = document.createElement('div');
        el.id = 'net-toast';
        el.className = 'net-keep';
        el.style.cssText = 'position:fixed;left:50%;top:18px;transform:translateX(-50%);z-index:9900;padding:9px 16px;border-radius:10px;background:rgba(15,23,42,0.95);border:1px solid #f97316;color:#fff;font:600 14px Inter,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,0.45);pointer-events:none;transition:opacity .2s';
        document.body.appendChild(el);
    }
    el.textContent = text;
    el.style.opacity = '1';
    clearTimeout(toastT);
    toastT = setTimeout(() => { el.style.opacity = '0'; }, 2600);
}
