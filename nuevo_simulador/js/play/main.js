// Modo Jugar: una partida en solitario contra 15 bots del simulador, en el mismo mapa 3D.
import { Player } from '../Player.js';
import { createMatch } from '../matchFactory.js';
import { initWorld, World } from '../World.js';
import { jugadoresDb } from '../localdb.js';
import { JUGADORES } from '../constants_utils.js';
import { getPresetConfig } from '../tournament-presets.js';
import { PlayView } from './PlayView.js';
import * as Human from './Human.js';
import { fillSpotSelect, chosenSpot } from './spot.js';
import * as Controls from './controls.js';
import { initOnline } from './net/online.js';
import { Team } from '../Team.js';
import { reloadRules } from '../reloadRules.js';
import { gpuNotice } from '../gpuNotice.js';
import * as LocalGame from './localGame.js';
import './awayMatch.js';   // (la partida con invitados, en su hilo)

const HUMAN_ID = 999999;
const BOTS = 15;                 // (por defecto: el jugador elige cuántos hay en la partida)
const MIN_PLAYERS = 2, MAX_PLAYERS = 100;
// Jugadores de la partida, contándote a ti (lo que ponga el jugador, guardado en el navegador)
function playerCount() {
    const v = Math.round(Number($('players') && $('players').value));
    return Number.isFinite(v) && v > 0 ? Math.max(MIN_PLAYERS, Math.min(MAX_PLAYERS, v)) : BOTS + 1;
}
const $ = (id) => document.getElementById(id);

let match = null, human = null, view = null, loop = null, ended = false;
// Partida online (js/play/net/): net.host = este navegador ejecuta la partida y la manda (sala de hasta 3 invitados);
// net.guest = este navegador solo la recibe y dibuja (no llama a match.update)
const net = { host: null, guest: null };
let local = null;                // la partida va en otro hilo (localGame.js) y aquí hay una copia

// La partida usa el objeto global del torneo para registrar bajas: aquí basta con un sustituto
window.sim = {
    logGlobal(msg) {
        const text = String(msg).replace(/\s*\(Partida #\d+\)\s*$/, '');
        if (view && /eliminó|derribó|noqueó|mató|eliminad/i.test(text)) { view.pushFeed(text); if (net.host) net.host.feed(text); }
    },
    maxGames: 1, maxTime: 0, startTime: Date.now(), isPaused: false,
    lobbyType: 'open', deathHeatmap: [], killLog: [], allPlayers: []
};

// Datos de los bots (registros del roster: con ellos el invitado crea los mismos jugadores)
function pickBots(n = BOTS) {
    let roster = [];
    try { roster = jugadoresDb.getJugadores() || []; } catch (e) { roster = []; }
    if (!roster.length) roster = JUGADORES;
    return [...roster].sort(() => Math.random() - 0.5).slice(0, n);
}

function setStatus(t) { $('status').textContent = t; }

async function boot() {
    setStatus('Generando el mapa…');
    view = new PlayView($('game'), () => match, () => human);
    view.start();
    if (!World.ready) initWorld();
    setTimeout(gpuNotice, 800);   // (¿va el navegador con la gráfica integrada?)
    while (!World.ready || !view.ready) await new Promise(r => setTimeout(r, 150));
    showMode();   // (ya con las reglas del editor de mundo)
    setStatus('');
    $('play').disabled = false;
    LocalGame.prepare();   // (el hilo de la partida, mientras estás en el menú)
}

let entering = false;
async function startMatch() {
    if (entering || match) return;
    entering = true;
    try { await enter(); } finally { entering = false; }
}
async function enter() {
    if (net.guest) return;   // en una sala como invitado, la partida la empieza el anfitrión
    const name = ($('name').value || '').trim().slice(0, 18) || 'Tú';
    try { localStorage.setItem('stf_play_name', name); } catch (e) { /* sin almacenamiento */ }
    // Con spot elegido salta y cae solo, como los bots; si no, salta con Espacio
    const meData = { id: HUMAN_ID, nombre: name, microGame: 80, macroGame: 80, gameSens: 80, spot: chosenSpot() };
    const guestData = net.host && net.host.guest ? net.host.playersData() : [];
    let n = playerCount();
    if ($('duo') && $('duo').checked && n % 2) n = n < MAX_PLAYERS ? n + 1 : n - 1;   // (en dúos, por parejas)
    try { localStorage.setItem('stf_play_players', String(n)); } catch (e) { /* nada */ }
    // (con invitados: que quepan todos y, en dúos, que haya un bot para cada uno por si va sin pareja)
    if (guestData.length) n = Math.max(n, (1 + guestData.length) * ($('duo') && $('duo').checked ? 2 : 1));
    const records = [...pickBots(n - 1 - guestData.length), meData, ...guestData];
    const players = records.map(j => new Player(j));
    const me = players.find(p => p.id === HUMAN_ID);
    const bots = players.filter(p => p !== me);
    window.sim.allPlayers = players;
    window.sim.startTime = Date.now();
    const scoring = getPresetConfig('CASH_CUP_OPEN').scoring;
    // Dúo: el primer bot es tu compañero (tú eres el IGL: te sigue, ai/Duo.js); el resto, por parejas
    const duo = !!($('duo') && $('duo').checked);
    try { localStorage.setItem('stf_play_duo', duo ? '1' : ''); } catch (e) { /* nada */ }
    let teams = null;
    if (duo && net.host && net.host.guest) teams = net.host.makeTeams(players, me);   // (online: cada uno con quien ha elegido en la sala, o con un bot)
    else if (duo) {
        teams = [new Team(1, me, bots[0], me.spot || null)];
        for (let i = 1; i + 1 < bots.length; i += 2) teams.push(new Team(teams.length + 1, bots[i], bots[i + 1], bots[i].spot || null));
    }
    const reload = $('mode-reload').checked;   // modo Reload: se muere y se vuelve (js/Reload.js)
    try { localStorage.setItem('stf_play_mode', reload ? 'reload' : ''); } catch (e) { /* nada */ }
    if (!guestData.length) {
        setStatus('Preparando la partida…');
        const ok = await LocalGame.prepare();
        setStatus('');
        if (net.guest) return;
        if (ok) {
            window.sim.startTime = Date.now();
            local = LocalGame.begin({
                records, me: HUMAN_ID, teams, scoring, reload, onLog: (t) => window.sim.logGlobal(t), onStart: enterLocal,
                sim: { maxGames: 1, maxTime: 0, startTime: window.sim.startTime, isPaused: false, lobbyType: 'open' },
                onFeed: (t) => view.pushFeed(t), onTakeOver: (playing) => { local = null; if (!playing) startMatch(); },
            });
            return;
        }
    }
    match = createMatch({ id: 1, players, allPlayers: players, scoring, rebootMode: false, teams, reload });
    human = match.participants.find(p => p.id === HUMAN_ID);
    Human.makeHuman(human);
    if (guestData.length) {
        net.host.begin(match, { hostId: HUMAN_ID, records });
        // Con invitados en la sala también va en su hilo (awayMatch.js); si no se puede, en la página
        if (await LocalGame.prepare()) { globalThis.__away.give(LocalGame.lend()); globalThis.__away.start(window.sim, match); }
    }
    lookAhead();
    beginPlay();
}

// La cámara empieza mirando en la dirección del dirigible
function lookAhead() {
    const b = match.bus;
    view.look.yaw = Math.atan2(-(b.endX - b.startX), -(b.endY - b.startY));
    view.look.pitch = -0.35;
}
// La partida va en el hilo: aquí, su copia (localGame.js)
function enterLocal(m, me) {
    match = m;
    human = me;
    lookAhead();
    beginPlay();
}

function beginPlay() {
    ended = false;
    $('menu').style.display = 'none';
    $('end').style.display = 'none';
    view.lockPointer();
    clearInterval(loop);
    loop = setInterval(tick, 50);
}

// Invitado: la partida (copia local) ya está montada con el estado del anfitrión (net/Guest.js)
function enterGuestMatch(m, me) {
    match = m;
    human = me;
    lookAhead();
    $('again').textContent = '↻ Volver al menú';
    beginPlay();
}

function tick() {
    if (!match) return;
    if (!net.guest && !local) {
        try { match.update(); } catch (e) { console.error(e); }
        if (net.host) net.host.tick();
    }
    if (ended) return;
    // En dúos la partida acaba para ti cuando caéis los dos (mientras, la vista sigue a tu compañero)
    // (Reload: quien espera para volver, p.respawn, sigue en la partida)
    const duo = human.team != null, mate = duo ? human.teammate : null, inGame = (p) => !!p && (p.alive || !!p.respawn);
    if (!inGame(human) && !inGame(mate)) {
        if (view.dying()) return;      // (primero, el farol se lo lleva: DeathDrone3D)
        ended = true;
        // (en la copia del invitado no hay lista de equipos: se cuentan aquí)
        const last = [human, mate].find(q => q && q.deathBy && q.deathBy.out);   // (el puesto, el de cuando cayó)
        const place = last ? last.deathBy.rank : (duo ? new Set(match.alivePlayers.map(p => p.team)).size : match.aliveTeamsUnits()) + 1;
        const killer = human.deathBy ? human.deathBy.name : human.lastAttacker ? (human.lastAttacker.nombre || human.lastAttacker) : null;
        showEnd(`#${place}`, duo ? 'Tu dúo ha sido eliminado' : killer ? `Te ha eliminado ${killer}` : 'Has sido eliminado', match.phaseIndex !== -1);
    } else if (match.phaseIndex === -1 || (human.team == null && match.aliveTeamsUnits() === 1) || (human.team != null && match.alivePlayers.every(p => p.team === human.team))) {
        ended = true;
        showEnd('#1', duo ? '¡Habéis ganado!' : '¡Último en pie!', false);
    }
}

function showEnd(place, title, canSpectate) {
    document.exitPointerLock?.();
    $('end-place').textContent = place;
    $('end-title').textContent = title;
    const mate = human.team != null ? human.teammate : null;
    const kills = human.kills + ((mate && mate.kills) || 0), damage = (human.matchDamageDealt || 0) + ((mate && mate.matchDamageDealt) || 0);
    $('end-stats').textContent = `${kills} bajas${mate ? ' del dúo' : ''} · ${Math.round(damage)} de daño`;
    $('spectate').style.display = canSpectate ? '' : 'none';
    $('end').style.display = 'flex';
}

// En mitad de la partida, cerrar o recargar la pestaña pide confirmación (Ctrl agacha y Ctrl+W no
// se puede bloquear: así un Ctrl+W sin querer no te saca de la partida)
window.addEventListener('beforeunload', (e) => {
    if (match && !ended && human && (human.alive || human.respawn)) { e.preventDefault(); e.returnValue = ''; }
});

$('play').addEventListener('click', startMatch);
$('again').addEventListener('click', () => { clearInterval(loop); location.reload(); });
$('spectate').addEventListener('click', () => { $('end').style.display = 'none'; view.spectate(); });
try { $('name').value = localStorage.getItem('stf_play_name') || ''; if ($('duo')) $('duo').checked = localStorage.getItem('stf_play_duo') === '1'; if (localStorage.getItem('stf_play_mode') === 'reload') $('mode-reload').checked = true; } catch (e) { /* nada */ }
// Modo elegido: su explicación, según sea en solos o en dúos
function showMode() {
    const duo = $('duo').checked, r = reloadRules(World.worldConfig?.reload);
    $('mode-info').textContent = !$('mode-reload').checked ? 'Una sola vida: el último en pie gana.'
        : duo ? `Si caes y tu compañero sigue en pie, vuelves a los ${r.duo.wait} s; con derribos, bajas y cofres él te trae antes. Si caéis los dos, se acabó.`
            : `Si caes, vuelves del cielo a los ${r.solo.wait} s: tienes ${r.solo.lives} vidas de más${r.solo.killLives ? ' y cada eliminación te devuelve una' : ''}. Al final ya no se vuelve y las que te sobren se hacen escudo.`;
}
for (const id of ['mode-normal', 'mode-reload', 'duo']) $(id).addEventListener('change', showMode);
// Número de jugadores: el de la última vez
{
    const saved = Number(localStorage.getItem('stf_play_players'));
    if (saved >= MIN_PLAYERS && saved <= MAX_PLAYERS) $('players').value = saved;
    const sub = () => { const n = playerCount(); $('sub').textContent = `Tú contra ${n - 1} jugador${n - 1 === 1 ? '' : 'es'} del simulador en el mismo mapa.`; };
    $('players').addEventListener('input', sub);
    $('players').addEventListener('change', () => { $('players').value = playerCount(); sub(); });
    sub();
}
showMode();
fillSpotSelect($('spot'));

// Resumen de los controles (configurables y guardados en el navegador: js/play/controls.js)
function renderKeys() {
    const groups = {};
    for (const a of Controls.ACTIONS) (groups[a.group] = groups[a.group] || []).push(`<b>${Controls.keyOf(a.id)}</b> ${a.label.toLowerCase()}`);
    $('keys').innerHTML = Object.entries(groups).map(([g, l]) => `<b>${g}</b><span>${l.join(' · ')}</span>`).join('')
        + '<b>Ratón</b><span>Mirar · rueda para cambiar de objeto o pieza</span><b>Esc</b><span>Soltar el ratón · ahí puedes ajustar la sensibilidad y los controles</span>';
}
renderKeys();
Controls.onChange(renderKeys);
$('controls').addEventListener('click', () => Controls.openControls());
// Acceso desde la consola (depuración)
window.__play = { get match() { return match; }, get human() { return human; }, get view() { return view; }, get local() { return local; }, net };
initOnline(net, {
    match: () => match,
    name: () => ($('name').value || '').trim().slice(0, 18) || 'Invitado',
    spot: () => chosenSpot(),
    feed: (t) => view && view.pushFeed(t),
    enterGuest: enterGuestMatch,
    guestLost: () => { if (!ended) { ended = true; showEnd('—', 'Se ha cortado la conexión con el anfitrión', false); } },
});
boot();
