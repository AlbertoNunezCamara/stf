// Modo Jugar dentro de un torneo del simulador (individual y dúos personalizados):
//  · Casilla "Participar yo" en el menú de Torneo: añade al jugador humano a la lista.
//  · Cuenta como un jugador más del lobby y empieza ya en la cola. Durante el torneo, un recuadro
//    con su estado. Al caer en una partida vuelve solo a la cola (Simulation.returnToQueue).
//  · Cuando sale su partida se abre la vista jugable (PlayView) a pantalla completa. Al morir
//    puede espectar o volver al torneo; la siguiente partida se abre sola cuando le toque.
import { PlayView } from './PlayView.js';
import { HUMAN_ID, canBeRebooted } from './Human.js';
import { fillSpotSelect, chosenSpot, MANUAL, RANDOM } from './spot.js';
import { applyPick, spotsText } from '../spotPairs.js';
import { savePick } from '../spotMap.js';
import { SPOT_COORDS } from '../constants_utils.js';
import { isQualified, winsLeft } from '../cupRules.js';
import { openLook } from '../lookPicker.js';
import './awayMatch.js';   // (tu partida, en su hilo)

// Mismos spots que usa la Carrera y los bots (spot.js solo lista los 20 del modo Jugar)
const spotNames = () => Object.keys(SPOT_COORDS);

const KEY_JOIN = 'stf_play_join', KEY_NAME = 'stf_play_name';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* sin almacenamiento */ } },
};

let view = null, current = null, me = null, endShown = false, overlayOpen = false, spotSim = null;

const sim = () => window.sim || null;
const playerName = () => ((store.get(KEY_NAME) || '').trim().slice(0, 18) || 'Tú');

// Datos del jugador humano para launchTournament (o null si no participa)
export function joinData() {
    if (store.get(KEY_JOIN) !== '1') return null;
    // Con spot elegido salta y cae solo en todas sus partidas, como los bots (null = a mano)
    return { id: HUMAN_ID, nombre: playerName(), microGame: 80, macroGame: 80, gameSens: 80, spot: chosenSpot() };
}

export function init() {
    // Casilla del menú
    const box = $('play-join'), name = $('play-join-name');
    if (box) {
        box.checked = store.get(KEY_JOIN) === '1';
        box.addEventListener('change', () => store.set(KEY_JOIN, box.checked ? '1' : '0'));
    }
    if (name) {
        name.value = store.get(KEY_NAME) || '';
        name.addEventListener('input', () => store.set(KEY_NAME, name.value.trim().slice(0, 18)));
    }
    fillSpotSelect($('play-join-spot'));
    buildDom();
    globalThis.onHumanMatch = (match, mp) => {
        current = match; me = mp; endShown = false;
        match.startLoading();       // pantalla de carga: el autocar espera
        hookFeed();
        openOverlay();
        view.playMatch();
        $('tp-end').style.display = 'none';
    };
    setInterval(watch, 250);
}

function buildDom() {
    const w = document.createElement('div');
    w.id = 'tp-widget';
    w.className = 'tp-widget';
    w.style.display = 'none';
    // Parte dinámica (texto y botones) + selector de spot persistente (no se reconstruye con el texto)
    const opts = [[MANUAL, '🪂 A mano (Espacio)'], [RANDOM, '🎲 Aleatorio']]
        .concat(spotNames().sort((a, b) => a.localeCompare(b, 'es')).map(n => [n, '📍 ' + n]));
    w.innerHTML = `<div id="tp-wmain" style="display:contents"></div>
        <label class="tp-spotlabel" id="tp-spotlabel" title="Spot al que caerás en tu próxima partida">Spot <select id="tp-spot" class="tp-spot">${opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>
        <button class="tp-btn" id="tp-duospots" data-act="duospots" title="Spots a los que caerá tu dúo en la próxima partida" style="display:none"></button>
        <button class="tp-btn" data-act="look" title="Cambiar tu skin, tu pico y tu ala delta">👕 Aspecto</button>`;
    document.body.appendChild(w);
    w.addEventListener('click', (e) => {
        const a = e.target.closest('[data-act]');
        if (a) act(a.dataset.act);
    });
    // Cambiar de spot entre partidas (el cambio vale para las siguientes y, en Carrera, se guarda)
    w.addEventListener('change', (e) => {
        if (e.target.id !== 'tp-spot') return;
        const s = sim(); if (!s || !s.human) return;
        const raw = e.target.value;
        const names = spotNames();
        s.human.spot = raw === RANDOM ? names[Math.floor(Math.random() * names.length)] : (raw || null);
        if (typeof window.__careerSetHumanSpot === 'function') window.__careerSetHumanSpot(raw);
    });

    const o = document.createElement('div');
    o.id = 'tp-overlay';
    o.className = 'tp-overlay';
    o.innerHTML = `
        <div id="tp-game" class="tp-game"></div>
        <button class="tp-back" data-act="close" title="Tu partida sigue en marcha">← Torneo</button>
        <div id="tp-clock" class="tp-back" style="display:none;top:52px;cursor:default;font-variant-numeric:tabular-nums" title="Tiempo que queda de torneo"></div>
        <div id="tp-spec" class="tp-spec" style="display:none"></div>
        <div id="tp-end" class="tp-end" style="display:none">
            <div class="tp-panel">
                <div id="tp-end-place" class="tp-place"></div>
                <h2 id="tp-end-title"></h2>
                <p id="tp-end-stats"></p>
                <p id="tp-end-standing" class="tp-standing"></p>
                <div id="tp-end-btns" class="tp-btns"></div>
            </div>
        </div>`;
    document.body.appendChild(o);
    o.addEventListener('click', (e) => {
        const a = e.target.closest('[data-act]');
        if (a) { e.stopPropagation(); act(a.dataset.act); }
    });
}

function ensureView() {
    if (view) return;
    view = new PlayView($('tp-game'), () => current, () => me);
}

function openOverlay() {
    ensureView();
    $('tp-overlay').style.display = 'block';
    overlayOpen = true;
    window.__playOpen = true;
    view.start();
}

function closeOverlay() {
    $('tp-overlay').style.display = 'none';
    overlayOpen = false;
    window.__playOpen = false;
    document.exitPointerLock?.();
    if (view) { view.firing = false; view.keys.clear(); view.stop(); }
}

// Entre partidas: marcar en el mapa los spots de tu dúo (vale desde la siguiente)
async function pickMine() {
    const s = sim(), t = s && s.humanTeam;
    if (!t || !window.openDuoSpotPick) return;
    const p = await window.openDuoSpotPick(t);
    if (!p || sim() !== s) return;
    applyPick(s, HUMAN_ID, p);
    if (window.__inCareerTournament?.()) window.__careerSetDuoSpots?.(HUMAN_ID, p);
    else { savePick(p); document.dispatchEvent(new Event('stf-duo-pick')); }
    window.__netDuoPicked?.(p);
}

function act(what) {
    if (what === 'duospots') { pickMine(); return; }
    if (what === 'look') { openLook(); return; }
    if (what === 'close') closeOverlay();
    if (what === 'open' && current) openOverlay();
    if (what === 'spectate' && view) {
        $('tp-end').style.display = 'none';
        view.spectate();
    }
    watch();
}

// Las bajas de su partida, en el HUD (el torneo las registra con sim.logGlobal)
function hookFeed() {
    const s = sim();
    if (!s || s._playFeedHooked) return;
    s._playFeedHooked = true;
    const orig = s.logGlobal.bind(s);
    s.logGlobal = (msg) => {
        orig(msg);
        if (!view || !current) return;
        const m = String(msg).match(/^(.*)\s*\(Partida #(\d+)\)\s*$/);
        if (m && Number(m[2]) === current.id && /eliminó|derribó|noqueó|mató|eliminad/i.test(m[1])) view.pushFeed(m[1].trim());
    };
}

// Modo Reload: mientras espera a reaparecer sigue en la partida
const waiting = () => !!(me && me.respawn && current && current.phaseIndex !== -1);

function statusText(s) {
    const h = s.human;
    const entry = s.humanTeam || h;   // (dúos: en la cola va el equipo)
    const games = s.elimination || s.winners ? `${entry.gamesPlayed || 0} partida${entry.gamesPlayed === 1 ? '' : 's'}` : `${entry.gamesPlayed || 0}/${s.maxGames} partidas`;
    if (s.winners && s.humanState === 'done') return isQualified(s, entry) ? `🏆 ¡Clasificado para la final! · faltan ${winsLeft(s)} victorias` : '🏁 La final ya está completa';
    if (s._completed) return `🏁 Torneo terminado · ${games}`;
    switch (s.humanState) {
        case 'queued': {
            const pos = s.queue.indexOf(entry) + 1;
            return s.holdFrom != null ? `🎯 Buscando rivales con tus puntos · ${games}` : `⏳ En cola (${pos}º de ${s.queue.length}) · ${games}`;   // (pointsQueue.js)
        }
        case 'cooldown': return `⏳ Vuelves a la cola en ${Math.ceil(s.humanRejoinLeft() / 1000)} s · ${games}`;
        case 'playing': return waiting() ? `🪂 Reapareces en ${Math.max(0, Math.ceil(me.respawn.left / 1000))} s · ${games}` : `🎮 En partida · ${games}`;
        case 'done': return s.rebootMode && h.totalPoints >= 1000 ? `🏆 Has llegado a 1000 pts · ¡fuera del torneo!` : `🏁 Has jugado todas tus partidas`;
        default: return s.timeUp() ? `⏱ Se acabó el tiempo del torneo · ${games}` : `⏳ Esperando partida · ${games}`;
    }
}

function setHtml(el, html) { if (el._html !== html) { el._html = html; el.innerHTML = html; } }

function watch() {
    const s = sim();
    const w = $('tp-widget');
    if (!w) return;
    if (!s || !s.human || !s.isRunning && !s._completed) { w.style.display = 'none'; return; }

    // Partida en curso tras "Continuar torneo" (sin pasar por onHumanMatch)
    if (s.humanState === 'playing' && !current) {
        const m = s.humanMatch();
        if (m) { current = m; me = m.participants.find(p => p.id === HUMAN_ID); endShown = false; hookFeed(); }
    }

    const st = window.getTournamentStanding ? window.getTournamentStanding(HUMAN_ID) : null;
    const stand = st ? ` · #${st.rank}/${st.total} · ${st.points} pts` : '';
    w.style.display = overlayOpen ? 'none' : 'flex';
    const mateAlive = !!(me && me.teammate && me.teammate.alive);   // (dúos: la partida sigue siendo tuya)
    const back = s.humanState === 'playing' && current && me && (me.alive || waiting() || mateAlive) ? `<button class="tp-btn ok" data-act="open">🎮 Volver a mi partida</button>` : '';
    // El selector de spot solo entre partidas, y se sincroniza una vez por torneo
    const sel = $('tp-spot'), lab = $('tp-spotlabel');
    if (sel && lab) {
        if (spotSim !== s) { spotSim = s; sel.value = s.human.spot || MANUAL; }
        const off = s.humanState === 'playing' || s._completed, duo = s.humanTeam;   // (en dúos, los spots son del dúo y se marcan en el mapa)
        lab.style.display = off || duo ? 'none' : '';
        $('tp-duospots').style.display = off || !duo ? 'none' : '';
        if (duo) setHtml($('tp-duospots'), `🗺️ ${esc(spotsText(duo.spot, duo.spot2) || 'Elegir spots')}`);
    }
    setHtml($('tp-wmain'), `<div class="tp-wtxt"><b>${esc(s.human.nombre)}</b>${stand}<br>${statusText(s)}</div>${back}`);

    if (!overlayOpen || !view) return;

    // Torneo con límite de tiempo: cuánto queda, bajo el botón de volver
    const clock = $('tp-clock'), left = s.timeLeft();
    if (left === null || s._completed) clock.style.display = 'none';
    else {
        const t = Math.ceil(left / 1000), hh = Math.floor(t / 3600), mm = Math.floor(t / 60) % 60, ss = t % 60;
        const txt = (hh ? `${hh}:${String(mm).padStart(2, '0')}` : `${mm}`) + `:${String(ss).padStart(2, '0')}`;
        clock.style.display = 'block';
        clock.style.color = t <= 60 ? '#f87171' : '#fff';
        clock.textContent = left > 0 ? `⏱ ${txt}${s.isPaused ? ' · en pausa' : ''}` : '⏱ Tiempo agotado';
    }

    // Fin de su partida: eliminado o ganador. En dúos, cuando caen los dos (mientras tanto la vista
    // se queda con el compañero) y con el puesto y los puntos del equipo
    if (me && current && !endShown) {
        const duo = !!me.team, mate = duo ? me.teammate : null;
        const standing = me.alive || !!(mate && mate.alive) || waiting();
        const won = standing && current.phaseIndex === -1;
        if ((!standing || won) && !view.dying(me)) {   // (primero, el farol se lo lleva: DeathDrone3D)
            endShown = true;
            document.exitPointerLock?.();
            view.firing = false;
            const team = duo ? me.teamRef || s.humanTeam : null;
            const hist = ((team || s.human).matchHistory || []).find(x => x.matchId === current.id);
            const left = current.aliveTeamsUnits();
            const place = hist ? hist.rank : (won ? 1 : me.deathBy && me.deathBy.out ? me.deathBy.rank : left + 1);
            const kills = me.kills + ((mate && mate.kills) || 0);
            const damage = (me.matchDamageDealt || 0) + ((mate && mate.matchDamageDealt) || 0);
            const killer = me.deathBy ? me.deathBy.name : me.lastAttacker && me.lastAttacker.nombre;
            $('tp-end-place').textContent = `#${place}`;
            $('tp-end-title').textContent = duo ? (place === 1 ? '¡Habéis ganado!' : 'Tu dúo ha sido eliminado')
                : won || place === 1 ? '¡Último en pie!' : (killer ? `Te ha eliminado ${killer}` : 'Has sido eliminado');
            $('tp-end-stats').textContent = `${kills} bajas${duo ? ' del dúo' : ''} · ${Math.round(damage)} de daño` + (hist ? ` · ${hist.points < 0 ? '' : '+'}${hist.points} pts` : '');
            $('tp-end').style.display = 'flex';
        }
    }
    if (endShown) {
        $('tp-end-standing').textContent = (st ? `Torneo: #${st.rank} de ${st.total} · ${st.points} pts · ` : '') + statusText(s);
        const spec = current && current.phaseIndex !== -1 ? `<button class="tp-btn" data-act="spectate">👁️ Espectar</button>` : '';
        setHtml($('tp-end-btns'), `${spec}<button class="tp-btn" data-act="look">👕 Aspecto</button><button class="tp-btn" data-act="close">← Volver al torneo</button>`);
    }

    // Barra mientras espectas: estado y salir
    const sb = $('tp-spec');
    if (view.spectating && !view.mateCam && !waiting()) {   // (mirando a tu dúo sigues en tu partida: sin barra)
        sb.style.display = 'flex';
        setHtml(sb, `<span>👁️ Espectando · ${statusText(s)}</span><button class="tp-btn" data-act="close">← Salir</button>`);
    } else sb.style.display = 'none';
}
