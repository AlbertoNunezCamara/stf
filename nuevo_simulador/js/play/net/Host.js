// Partida en red, lado del anfitrión: su navegador ejecuta la partida entera (Match, bots, física,
// disparos) y manda instantáneas al invitado ~20 veces por segundo (cada tick de 50 ms, solo lo que
// ha cambiado: Sync.js).
//
// El jugador del invitado es un humano más (Human.makeHuman, isHuman), con otro id (GUEST_ID). En vez
// del teclado, su entrada llega por la red:
//  - estado ('st', 20 por segundo): posición y física de su propio movimiento (lo calcula su
//    navegador, que así no nota el retraso), mirada, arma en la mano, material, etc.
//  - órdenes ('c'): disparar, construir, editar, abrir, recargar, tirar objetos... que aquí se
//    ejecutan con las mismas funciones de Human.js que usa el teclado del anfitrión.
import * as Human from '../Human.js';
import { World } from '../../World.js';
import * as Reload from '../../Reload.js';
import * as Builds from '../../Builds.js';
import * as Duo from '../../ai/Duo.js';
import { KeyedDiff, PiecesDiff, mapKey } from './Sync.js';

export const GUEST_ID = 999998;
// Una sala admite hasta 3 invitados, cada uno con su jugador. (999999 es el humano de este ordenador,
// HUMAN_ID; los ids del roster y de la carrera son pequeños: no chocan.)
export const GUEST_IDS = [GUEST_ID, 999997, 999996];
export const isGuestId = (id) => GUEST_IDS.includes(id);

// Campos de los jugadores que no viajan: IA, enlaces y la entrada local
export const PLAYER_SKIP = ['brain', 'globalPlayer', 'input', 'netSend', 'timeAlive', 'distanceTraveled'];
// De los campos con _ (casi todos son memoria de la IA: _farm, _nav...) solo viajan los que usan
// la vista, el HUD o las funciones de Human.js que el invitado llama en local
const UNDER_OK = new Set(['_lastHit', '_lastKill', '_lastKnock', '_swingAt', '_vel', '_note', '_ammo', '_threat', '_slideAt', '_reloadUntil',
    '_buildAt', '_mantle', '_lastMuzzle', '_lastFarm', '_healTotal', '_healStart', '_impacts', '_shotSeq', '_slide', '_switchAt',
    '_editTarget', '_interact', '_pickAt', '_bloom', '_bloomAt', '_dryAt', '_edit',
    '_weak', '_critAt']);
// (partida en un hilo de este mismo ordenador, play/localWorker.js: no hay red que ahorrar y va todo lo que se dibuja)
export const seeAll = () => { for (const f of ['_airV', '_splash', '_lookAt', '_fall', '_landedAt']) UNDER_OK.add(f); };
const playerFields = (p) => Object.keys(p).filter(f => f[0] !== '_' || UNDER_OK.has(f));
// (para la página de este mismo ordenador: también lo que solo se dibuja y lo que cuenta para las estadísticas)
const HERE = new Set([...UNDER_OK, '_airV', '_splash', '_lookAt', '_fall', '_landedAt']);
const HERE_SKIP = ['brain', 'globalPlayer', 'teamRef', 'teammate', 'input', 'netSend'];
const hereFields = (p) => Object.keys(p).filter(f => f[0] !== '_' || HERE.has(f));
const ints = (o) => { if (!o || typeof o !== 'object') return o; const r = {}; for (const k in o) r[k] = typeof o[k] === 'number' ? Math.floor(o[k]) : o[k]; return r; };

// Estado del invitado que manda su navegador (su movimiento es suyo)
const STATE_FIELDS = ['x', 'y', 'z', 'airZ', 'isFlying', 'glider', 'airborne', 'vz', 'crouched', 'sliding', 'sprinting',
    '_vel', 'lookYaw', 'ads', 'buildMat', 'rampRot', 'buildMode', '_aimRay', 'finalTargetX', 'finalTargetY'];

const HELD_SKIP = new Set(['x', 'y', 'z', 'airborne', 'vz', '_vel']);

// Partidas que se juegan en su propio hilo (play/awayMatch.js): match -> quien la lleva desde aquí. Las conexiones
// de sus invitados siguen en la página, que solo pasa los mensajes de un lado a otro
export const away = new WeakMap();

const MAX_BUFFER = 512 * 1024;   // si el canal va atascado, se salta instantáneas (las diferencias se acumulan)

export class HostSession {
    // pid: id del jugador que lleva esta conexión (GUEST_ID; con anfitrión dedicado, también el del
    // propio anfitrión, HUMAN_ID, que lo juega alguien desde otro ordenador)
    constructor(link, { onHello = () => { }, onLeave = () => { }, pid = GUEST_ID } = {}) {
        this.link = link;
        this.pid = pid;
        this.guest = null;          // { name, spot }
        this.match = null;
        this.gp = null;             // el MatchPlayer del invitado
        this.closed = false;
        this.stats = { bytes: 0, msgs: 0, since: Date.now() };
        this.lastAt = Date.now();   // último mensaje del invitado (manda un ping cada segundo)
        link.onMessage((m) => { this.lastAt = Date.now(); this.onMessage(m, onHello); });
        link.onClose(() => {
            this.closed = true;
            if (this.gp && this.gp.input) { this.gp.input.dx = this.gp.input.dy = 0; this.gp.input.sprint = false; }
            onLeave();
        });
    }

    send(o) {
        if (this.closed) return;
        this.link.send(o);
    }

    onMessage(m, onHello) {
        if (!m || typeof m !== 'object') return;
        if (m.t === 'hello') { this.guest = { name: String(m.name || 'Invitado').slice(0, 18), spot: m.spot || null, duo: m.duo || null, token: m.token || null }; onHello(this.guest); return; }
        if (m.t === 'ping') { this.send({ t: 'pong', c: m.c, h: Date.now() }); return; }
        const far = this.match && away.get(this.match);
        if (far && (m.t === 'st' || m.t === 'c')) { far.hear(this, m); return; }
        if (m.t === 'st') { this.applyState(m); return; }
        if (m.t === 'c') { this.command(m); return; }
        if (this.onExtra) this.onExtra(m);
    }

    // Datos del jugador del invitado para crear la partida (main.js lo añade a la lista)
    guestPlayerData() {
        const g = this.guest || { name: 'Invitado', spot: null };
        return { id: this.pid, nombre: g.name, microGame: 80, macroGame: 80, gameSens: 80, spot: g.spot };
    }

    // Empieza la partida: el invitado la monta igual (mismos jugadores) y recibe el estado completo.
    // En un torneo se llama en cada partida del invitado (roster: lo saca de los participantes).
    begin(match, roster = null) {
        World.doors?.ensure?.();   // (aunque aquí no haya vista 3D, sus puertas se abren)
        this.match = match;
        this.gp = match.participants.find(p => p.id === this.pid) || null;
        const far = away.get(match);
        if (far) { far.join(this, roster); return; }
        // Vuelve a una partida en la que ya jugaba (se cortó y la llevaba la IA): sigue con lo que tenía
        // (makeHuman le vaciaría los cargadores y la munición y arreglaría todo el mapa)
        if (this.gp && !this.gp.isHuman) {
            if (this.gp._ammo && this.gp.ammoReserve) {
                Human.toHuman(this.gp);
            } else Human.makeHuman(this.gp);
        }
        const records = roster ? roster.records : match.participants.map(p => ({
            id: p.id, nombre: p.nombre, microGame: p.microGame, macroGame: p.macroGame, gameSens: p.gameSens, spot: p.spot || null,
        }));
        // Los que ya juegan esta partida reciben ya lo último: así el estado completo de este y lo que
        // se calcule desde ahora para todos parten del mismo punto
        const feed = feedOf(match);
        flush(feed, match, true);
        this.own = null;            // (diferencias propias solo si su conexión se atasca: ver flush)
        feed.subs.add(this); feed.all.add(this);
        this.send({
            t: 'start', now: Date.now(), guestId: this.pid, matchId: match.id,
            roster: records, scoring: match.scoring, snap: new Diffs(match).snapshot(match), vans: match.rebootVans,
            elim: match.elimPerGame ?? null,     // Elimination Cup: cuántos caen en esta partida (HUD)
            elimFinal: !!(window.sim && match.id === window.sim.elimFinalMatchId),
            bounty: match.bounty || null,        // Bounty Cup: lo que vale cada baja
            // Modo Reload: sus reglas, las de este ordenador (el mundo del invitado puede tener otras)
            reload: match.reload ? { rules: match.reload.rules, cutPhase: match.reload.cutPhase, off: !!match.reload.off } : null,
        });
    }

    // La partida cambia de hilo (o vuelve): sigue por donde iba, sin empezar otra vez. all: la página de este mismo
    // ordenador, que la guarda y la enseña (se lleva también lo que a un invitado no le hace falta)
    resume(match, all = false) {
        this.match = match;
        this.gp = match.participants.find(p => p.id === this.pid) || null;
        if (this.gp && !this.gp.input) this.gp.input = { dx: 0, dy: 0, sprint: false, jump: false };
        if (all) { this.own = new Diffs(match, true); this.own.told = match.events.length; return; }
        this.own = null;
        const feed = feedOf(match);
        feed.subs.add(this); feed.all.add(this);
    }

    // Cada tick de la partida (main.js, tras match.update). Con varios invitados en la misma partida,
    // las diferencias se calculan una vez y van a todos (la primera llamada del tick las manda)
    tick(force = false) {
        if (!this.match || this.closed || away.has(this.match)) return;
        if (!this.own) { flush(feedOf(this.match), this.match, force); return; }
        if ((this.link.bufferedAmount || 0) > MAX_BUFFER) return;   // (se acumulan: van todas juntas luego)
        const s = this.own.snapshot(this.match);
        if (s) { this.send(s); this.stats.msgs++; if (!this.own.all) this.stats.bytes += JSON.stringify(s).length; }
    }

    applyState(st) {
        const p = this.gp;
        if (!p || !p.alive || !this.match) return;
        // En el dirigible manda el anfitrión (y lo que mandó el invitado antes de saber que ya saltó, no vale)
        if (p.inBus || st.inBus || st.dead) return;   // (dead: aún no sabe que ha reaparecido)
        if (p.buildMode && 'buildMode' in st && !st.buildMode) Human.drawWeapon(p);   // (deja de construir: saca el arma)
        const held = p.carriedBy != null;   // (a cuestas: su sitio lo pone quien le lleva)
        for (const f of STATE_FIELDS) if (f in st && !(held && HELD_SKIP.has(f))) p[f] = st[f];
        if (p.input) { p.input.dx = +st.dx || 0; p.input.dy = +st.dy || 0; p.input.sprint = !!st.sprint; }
        p._frameAt = Date.now();    // su movimiento lo hace su navegador (Human.tick no lo mueve)
        if (st.held && st.held !== p.held) Human.selectSlot(p, st.held);
    }

    command(c) {
        const p = this.gp, m = this.match;
        if (!p || !m || !p.alive) return;
        const a = Array.isArray(c.a) ? c.a : [];
        if (c.aim) p._aimRay = c.aim;
        try {
            switch (c.n) {
                case 'jump': if (p.input) p.input.jump = true; break;
                case 'primary': Human.primary(m, p, a[0]); break;
                case 'build': Human.build(m, p, a[0], a[1], a[2]); break;
                case 'interact': Human.interact(m, p, a[0], a[1]); this.tick(true); break;   // (contesta ya: con la pestaña oculta los envíos se retrasan)
                case 'fall': if (m.fallDamage) m.fallDamage(p, Math.min(200, +a[0] || 0)); break;
                case 'carry': Human.carry(m, p); break;
                case 'revive': Human.setReviving(m, p, !!a[0]); break;
                case 'reload': Human.reload(p); break;
                case 'cancelUse': Human.cancelUse(p); break;
                case 'editAim': Human.editAim(m, p, a[0], !!a[1]); break;
                case 'editFront': Human.editFront(m, p, a[0]); break;
                case 'editReset': Human.editReset(m, p); break;
                case 'leaveEdit': Human.leaveEdit(m, p); break;
                case 'moveSlot': Human.moveSlot(p, a[0], a[1]); break;
                case 'slotWant': if (Array.isArray(a[0])) Human.setSlotWant(p, a[0]); break;   // (sus huecos reservados)
                case 'dropSlot': Human.dropSlot(m, p, a[0], a[1]); break;
                case 'dropAmmo': Human.dropAmmo(m, p, a[0], a[1]); break;
                case 'dropMat': Human.dropMat(m, p, a[0], a[1]); break;
                case 'order': { const t = Duo.order(m, p, a[0], { target: m.participants.find(q => q.id === a[1]) || null }); if (t) this.feed(t); break; }   // (al compañero bot)
                case 'finishSelf': if (Reload.canFinishSelf(m, p)) Reload.finishSelf(m, p); break;   // Reload: rematarse derribado
            }
        } catch (e) { console.error('[red] orden del invitado', c.n, e); }
    }

    feed(text) { this.send({ t: 'feed', text }); }
    close() { this.link.close(); }
}

// Diferencias de una partida (instantáneas 's'): lo que ha cambiado desde la anterior. Con estado
// nuevo (new Diffs) la primera es el estado completo.
class Diffs {
    constructor(match, all = false) {
        this.all = all; this.told = 0;
        // El equipo (Team) es una clase y no viaja: va su resumen, para los puntos del dúo en el HUD
        const team = (t) => t && { id: t.id, totalPoints: t.totalPoints, matchId: match.id, matchHistory: t.matchHistory.filter(h => h.matchId === match.id) };
        this.pDiff = new KeyedDiff(all ? HERE_SKIP : PLAYER_SKIP, { materials: ints, teamRef: team });
        this.mDiff = new KeyedDiff();
        this.bDiff = new PiecesDiff();
        this.lDiff = new KeyedDiff();
        this.cDiff = new KeyedDiff();
        this.wDiff = new KeyedDiff();
        this.oDiff = new KeyedDiff();
        this.aliveKey = '';
    }

    // Copia (un invitado se separa del grupo con lo que ya tenía)
    clone() {
        const c = Object.create(Diffs.prototype);
        for (const k in this) c[k] = this[k] instanceof KeyedDiff ? this[k].clone() : this[k];
        return c;
    }

    snapshot(m) {
        for (const n of m.noises || []) if (!n.n) n.n = m._noiseN = (m._noiseN || 0) + 1;   // (para que el invitado oiga cada uno una vez)
        const s = { t: 's' };
        let any = false;
        const put = (k, v) => { if (v) { s[k] = v; any = true; } };
        put('P', this.pDiff.diff(m.participants, p => p.id, this.all ? hereFields : playerFields));
        const md = this.mDiff.diff([{
            phaseIndex: m.phaseIndex, phaseState: m.phaseState, lastPhaseChange: m.lastPhaseChange,
            storm: m.storm, stormSurge: m.stormSurge, bus: m.bus, loading: m.loading || 0, vigias: m.vigias, bullets: m.bullets, noises: m.noises,
            ...(m.reload ? { reloadOff: !!m.reload.off } : {}),   // Reload: ya no se reaparece
            ...(window.sim && window.sim.winners ? { winsLeft: window.sim.winners.seats - window.sim.winners.done.length } : {}),   // Winners Cup
            ...(this.all ? { deadIds: m.deadPlayers.map(p => p.id), tickNo: m.tickNo, _buildSeq: m._buildSeq, startTime: m.startTime, lastUpdateTime: m.lastUpdateTime, zoneHistory: m.zoneHistory, bounty: m.bounty, _chestsPlaced: m._chestsPlaced } : {}),
        }], () => 'm');
        if (md && md.ch.m) put('m', md.ch.m);
        // (el registro de la partida, solo lo nuevo: lo último va primero)
        if (this.all && m.events.length > this.told) { put('E', m.events.slice(0, m.events.length - this.told)); this.told = m.events.length; }
        const aliveKey = m.alivePlayers.map(p => p.id).join(',');
        if (aliveKey !== this.aliveKey) { this.aliveKey = aliveKey; put('alive', m.alivePlayers.map(p => p.id)); }
        put('B', this.bDiff.diff(m.builds || [], q => q.id));
        put('L', this.lDiff.diff(m.floorLoot || [], it => it.id));
        put('C', this.cDiff.diff(m.chests || [], c => c.id));
        put('W', this.wDiff.diff(mapDamage(), d => d.k));
        put('O', this.oDiff.diff(objDamage(), d => d.k));
        if (s.P || s.B) s.now = Date.now();
        return any ? s : null;
    }
}

// Lo que se manda a los invitados de cada partida: unas diferencias comunes (subs: los que las
// reciben). Se calculan como mucho una vez por tick aunque cada invitado llame a tick().
const feeds = new WeakMap();
const TICK_GAP = 25;   // ms
function feedOf(match) {
    let f = feeds.get(match);
    if (!f) feeds.set(match, f = { diffs: new Diffs(match), subs: new Set(), all: new Set(), at: 0 });
    return f;
}
// Los invitados que están jugando una partida
export const sessionsOf = (match) => [...feedOf(match).all].filter(h => !h.closed && h.match === match);
export const resetFeed = (match) => { feeds.delete(match); };   // (lo siguiente que se mande es el estado completo)
function flush(feed, match, force = false) {
    const now = performance.now();
    if (!force && now - feed.at < TICK_GAP) return;
    for (const h of feed.subs) {
        if (h.closed || h.match !== match || h.own) { feed.subs.delete(h); continue; }
        // Conexión atascada: se separa del grupo con sus propias diferencias (desde lo último que
        // recibió) y se salta instantáneas hasta que se desatasque, sin frenar a los demás
        if ((h.link.bufferedAmount || 0) > MAX_BUFFER) { h.own = feed.diffs.clone(); feed.subs.delete(h); }
    }
    feed.at = now;
    const s = feed.diffs.snapshot(match);   // (aunque no quede nadie: el estado común sigue al día)
    if (!s || !feed.subs.size) return;
    const bytes = JSON.stringify(s).length;
    for (const h of feed.subs) { h.send(s); h.stats.msgs++; h.stats.bytes += bytes; }
}

// Mapa roto y puertas abiertas, para que un hilo siga desde ahí (los aplica applyWorld)
export const worldNow = () => ({ O: objDamage(), W: mapDamage() });
export function applyWorld(w) {
    for (const d of w.O) { const ob = World.objects[d.k]; if (ob && ob.alive) World.damageObject(ob, d.hp < 0 ? 1e9 : ob.hp - d.hp); }
    const by = new Map(World.mapMatch.builds.map(q => [mapKey(q), q])), doors = new Map([...(World.doors?.list() || [])].map(d => [d.q, d]));
    for (const c of w.W) {
        const q = by.get(c.k);
        if (!q) continue;
        if (c.hp < 0) { Builds.damageMap(q, 1e9); continue; }
        q.hp = c.hp;
        const d = c.door && doors.get(q);
        if (d && !d.open) World.doors.toggle(d, null, c.door);
    }
}

// Objetos del mapa (árboles, rocas, coches...) dañados (hp) o rotos (-1). Su id es el mismo en los dos
// navegadores (el mapa se genera igual)
function objDamage() {
    const out = [];
    for (const ob of World.objects || []) {
        if (!ob.alive) out.push({ k: ob.id, hp: -1 });
        else if (ob.hp < ob.maxHp) out.push({ k: ob.id, hp: Math.round(ob.hp) });
    }
    return out;
}

// Piezas de los edificios del mapa dañadas (hp) o rotas (-1)
function mapDamage() {
    const M = World.mapMatch;
    if (!M || !M.builds) return [];
    const out = [];
    const byK = new Map();
    for (const q of M.builds) if (q.hp < q.max) byK.set(q, { k: mapKey(q), hp: Math.round(q.hp) });
    for (const q of M.broken || []) byK.set(q, { k: mapKey(q), hp: -1 });
    // (y las puertas abiertas: Towns3D)
    for (const d of World.doors?.list() || []) if (d.open && d.q.hp > 0) { const e = byK.get(d.q) || { k: mapKey(d.q), hp: Math.round(d.q.hp) }; e.door = d.side || 1; byK.set(d.q, e); }
    return [...byK.values()];
}
