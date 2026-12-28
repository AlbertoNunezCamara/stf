// Partida en red, lado del invitado: no ejecuta la partida. Monta una copia (los mismos jugadores,
// creada con Match para que la vista 3D y el HUD funcionen igual) y la mantiene al día con las
// instantáneas del anfitrión, sin llamar nunca a match.update().
//
// Su propio jugador sí se mueve aquí (Human.frame, cada frame de la vista): predicción completa de
// su movimiento, sin esperar a la red. Lo demás (disparos, construcción, daño, loot, tormenta, bots)
// lo decide el anfitrión: las acciones de su jugador salen por p.netSend (ver Human.js).
// Los demás jugadores se dibujan con el suavizado de la vista (Viewer3D), que interpola entre
// instantáneas.
import { Player } from '../../Player.js';
import { createMatch } from '../../matchFactory.js';
import { World, initWorld } from '../../World.js';
import * as Builds from '../../Builds.js';
import * as Human from '../Human.js';
import * as Stamina from '../../Stamina.js';
import { applyFields, mapKey } from './Sync.js';

// Campos de su jugador que son suyos (física local): las instantáneas no los pisan
const OWN = new Set(['x', 'y', 'z', 'vx', 'vy', 'vz', '_vel', 'airZ', 'airborne', 'crouched', 'sliding', 'sprinting', 'glider',
    'isFlying', '_ducked', '_coyote', '_crouchQueued', '_drop', '_manualFly', '_fallFrom', '_frameAt', '_landedAt', '_mantle', '_slide',
    '_slideAt', 'finalTargetX', 'finalTargetY', 'rotation', 'input', 'lookYaw', 'ads', 'held', '_switchAt', 'buildMat', 'stamina',
    'rampRot', 'buildMode', '_aimRay', 'jump', 'jumpAt', 'netSend']);
const THROTTLE = { primary: 40, build: 40, editAim: 45 };   // ms: estas se llaman cada frame mientras pulsas

export class GuestSession {
    constructor(link, { onStart = () => { }, onFeed = () => { }, onClose = () => { }, onStatus = () => { } } = {}) {
        this.link = link;
        this.match = null;
        this.me = null;
        this.off = 0;               // ms: reloj del invitado - reloj del anfitrión
        this.rtt = null;
        this.samples = [];
        this.closed = false;
        this.last = {};
        this.onStart = onStart; this.onFeed = onFeed; this.onStatus = onStatus;
        link.onMessage((m) => { this.lastAt = Date.now(); this.onMessage(m); });
        this.lastAt = Date.now();   // último mensaje del anfitrión (contesta al ping cada segundo)
        link.onClose(() => { this.closed = true; this.stopLoops(); onClose(); });
        this.pingT = setInterval(() => this.send({ t: 'ping', c: Date.now() }), 1000);
        this.send({ t: 'ping', c: Date.now() });
    }

    send(o) { if (!this.closed) this.link.send(o); }
    hello(name, spot, token = null) { this.send({ t: 'hello', name, spot, token }); }
    stopLoops() { clearInterval(this.pingT); clearInterval(this.stT); }
    close() { this.stopLoops(); this.link.close(); }

    onMessage(m) {
        if (!m || typeof m !== 'object') return;
        if (m.t === 'pong') return this.pong(m);
        if (m.t === 'start') return this.startWhenReady(m);
        if (m.t === 's') {
            if (this.pending) this.pending.buf.push(m);   // (mapa aún generándose: se aplican al montar)
            else if (this.match) this.apply(m);
            return;
        }
        if (m.t === 'feed') return this.onFeed(m.text);
        if (m.t === 'full') return this.onStatus('La sala está llena');
        if (this.onExtra) this.onExtra(m);
    }

    // Hace falta el mapa generado (World) para montar la partida: mientras tanto se guardan las
    // instantáneas que lleguen (son diferencias: no se puede perder ninguna)
    startWhenReady(m) {
        if (World.ready) {
            const buf = this.pending ? this.pending.buf : [];
            this.pending = null;
            this.build(m);
            for (const s of buf) this.apply(s);
            return;
        }
        if (!this.pending || this.pending.msg !== m) this.pending = { msg: m, buf: [] };
        initWorld();
        setTimeout(() => { if (this.pending && this.pending.msg === m) this.startWhenReady(m); }, 300);
    }

    // Diferencia de relojes: la muestra con menos retardo de las últimas 10
    pong(m) {
        const now = Date.now(), rtt = now - m.c;
        this.samples.push({ rtt, off: m.c + rtt / 2 - m.h });
        if (this.samples.length > 10) this.samples.shift();
        const best = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
        this.off = best.off;
        this.rtt = rtt;
    }

    // La partida empieza: copia local con los mismos jugadores y el estado completo
    build(msg) {
        if (!this.samples.length) this.off = Date.now() - msg.now;
        const players = msg.roster.map(j => new Player(j));
        if (window.sim) window.sim.allPlayers = players;
        const match = this.copyOf(msg, players);
        // Reload: las reglas del anfitrión, no las del mundo de este ordenador (vidas, esperas y demás llegan por jugador)
        if (msg.reload) match.reload = { rules: msg.reload.rules, cutPhase: msg.reload.cutPhase, off: !!msg.reload.off };
        this.byId = new Map(match.participants.map(p => [String(p.id), p]));
        this.matchId = msg.matchId ?? null;
        const me = this.byId.get(String(msg.guestId));
        World.doors?.ensure?.();    // (las puertas, ya: la vista 3D aún no está montada y la primera instantánea trae las abiertas)
        this.openDoors = new Map();
        Human.makeHuman(me);
        me.netSend = (n, a) => this.cmd(n, a);
        this.match = match;
        this.me = me;
        this.builds = new Map();
        this.loot = new Map();
        this.chests = new Map();
        this.mapPieces = null;
        World.restoreObjects();     // (los rotos de antes: la primera instantánea trae los que hay rotos ahora)
        this.adopt = true;          // la primera instantánea lo pone todo (también su posición)
        // Cofres: el estado completo antes de que la vista los vea (ChestsView se crea una vez)
        match.chests = [];
        match.elimPerGame = msg.elim ?? null;
        match.elimFinal = !!msg.elimFinal;
        if (msg.bounty) match.bounty = msg.bounty;
        match.rebootVans = msg.vans || [];   // (la copia se monta sin equipos: no las crea)
        this.apply(msg.snap);
        match.chests = [...this.chests.values()];
        clearInterval(this.stT);
        this.stT = setInterval(() => { this.sendState(); this.syncDoors(); }, 50);
        this.onStart(match, me);
    }

    copyOf(msg, players) { return createMatch({ id: 1, players, allPlayers: players, scoring: msg.scoring, rebootMode: false, teams: null, reload: !!msg.reload }); }
    ctx() { return { off: this.off, player: (id) => this.byId.get(String(id)) }; }

    apply(s) {
        const match = this.match, me = this.me, ctx = this.ctx();
        // En el dirigible (y al saltar) manda el anfitrión; luego su movimiento es suyo
        const adopt = this.adopt || me.inBus || !me.alive;   // (al reaparecer en una van o en Reload, también)
        const wasDead = !me.alive;
        this.adopt = false;
        if (s.P) {
            for (const k in s.P.ch) {
                const p = this.byId.get(k);
                if (!p) continue;
                applyFields(p, s.P.ch[k], ctx, p === me ? (f => adopt ? (f === 'input' || f === 'netSend' || f === '_frameAt') : OWN.has(f)) : null);
            }
        }
        if (wasDead && me.alive && match.reload) this.respawned();
        if (s.m) {
            applyFields(match, s.m, ctx);
            if (match.reload && s.m.reloadOff !== undefined) match.reload.off = !!s.m.reloadOff;
            if (match.phaseIndex === -1) Builds.clearLater(match);   // (en torneo el anfitrión ya no manda más: la limpieza del minuto, aquí también)
        }
        if (s.alive) match.alivePlayers = s.alive.map(id => this.byId.get(String(id))).filter(Boolean);
        if (s.B) this.applyBuilds(s.B, ctx);
        if (s.L) { applyColl(this.loot, s.L, ctx); match.floorLoot = [...this.loot.values()]; }
        if (s.C) {
            const before = this.chests.size;
            applyColl(this.chests, s.C, ctx);
            if (this.chests.size !== before && match.chests.length) match.chests = [...this.chests.values()];
        }
        if (me.isShockwaving && me.sw) this.flySelf();
        if (s.W) this.applyMap(s.W);
        if (s.O) this.applyObjects(s.O);
        // Se le acabó lo que tenía en la mano (lo decide el anfitrión): a la piqueta
        if (me.held !== 'PICKAXE' && me.inventory && !me.inventory[me.held] && !me.isHealing) me.held = 'PICKAXE';
    }

    // Construcciones: las que cambian, en su sitio, y las nuevas y las rotas, una a una (al final hay miles: rehacer la
    // lista y su índice 20 veces por segundo costaba más que dibujarlas)
    applyBuilds(B, ctx) {
        const match = this.match, mine = this.builds;
        const fresh = Object.keys(B.ch).filter(k => !mine.has(k)), gone = B.gone.filter(k => mine.has(k)).map(k => mine.get(k));
        applyColl(mine, B, ctx);
        if (!match.builds || fresh.length + gone.length > 60) { match.builds = [...mine.values()]; return; }   // (array nuevo: Builds reindexa)
        for (const q of gone) Builds.dropPiece(match, q);
        for (const k of fresh) Builds.addPiece(match, mine.get(k));
    }

    // Reload: vuelve a caer del cielo (sitio, altura, vida y botín ya los ha puesto la instantánea). Lo que
    // Reload.comeBack le hace a un humano en local: la caída es suya desde ya, sin restos de antes de morir
    respawned() {
        const me = this.me, now = Date.now();
        me.held = 'PICKAXE'; me._switchAt = now;
        me._drop = null; me._manualFly = true; me._landingSnapped = true; me._fallFrom = null;
        me._mantle = me._slide = null; me._swZ = undefined;
        me.vz = 0; me._vel = [0, 0]; me.airborne = me.crouched = me.sliding = me.sprinting = false;
        me.glider = false; me.isFlying = true; Stamina.reset(me);
        if (me.input) { me.input.jump = false; me.input.dx = me.input.dy = 0; }
        me._respawnSnap = now;   // (la vista: salto de cámara, sin suavizar desde donde murió)
    }

    // Granada de impulso de su jugador: el lanzamiento lo decide el anfitrión (llegan sw e isShockwaving),
    // pero el vuelo es suyo, como el resto de su movimiento (Human.frame no lo mueve mientras vuela y la
    // posición de las instantáneas no se la pisa): aquí, cada frame, con la misma parábola (sw.t0 ya va
    // en su reloj). Así también le manda al anfitrión su posición en el aire y no lo devuelve al sitio.
    flySelf() {
        if (this._swRaf) return;
        const step = () => {
            const me = this.me;
            if (!me || this.closed || !me.isShockwaving || !me.sw) { this._swRaf = 0; return; }
            me.tickShockwave(Date.now(), this.match, true);
            if (typeof me._swZ === 'number') me.z = me._swZ;
            me.vz = 0; me.airborne = false; me._fallFrom = null;
            this._swRaf = requestAnimationFrame(step);
        };
        this._swRaf = requestAnimationFrame(step);
    }

    // Golpes y roturas de los objetos del mapa (árboles, rocas...): con World.damageObject, para que
    // tiemblen, salga la vida que les queda (Builds.damagedNear) y al romperse desaparezcan
    applyObjects(O) {
        const objs = World.objects;
        if (!objs) return;
        for (const k in O.ch) {
            const ob = objs[k], c = O.ch[k];
            if (!ob || typeof c.hp !== 'number' || !ob.alive) continue;
            if (c.hp < 0) World.damageObject(ob, 1e9);
            else if (c.hp < ob.hp) World.damageObject(ob, ob.hp - c.hp);
            else ob.hp = c.hp;
        }
        for (const k of O.gone) { const ob = objs[k]; if (ob && ob.alive) ob.hp = ob.maxHp; }
    }

    // Daños y roturas de los edificios del mapa
    applyMap(W) {
        const M = World.mapMatch;
        if (!M || !M.builds) return;
        if (!this.mapPieces) {
            this.mapPieces = new Map();
            for (const q of [...M.builds, ...(M.broken || [])]) this.mapPieces.set(mapKey(q), q);
        }
        for (const k in W.ch) {
            const q = this.mapPieces.get(k), c = W.ch[k];
            if (!q) continue;
            if (c.door !== undefined || (c.$del && c.$del.includes('door'))) this.setDoor(k, c.door || 0);
            if (typeof c.hp !== 'number') continue;
            if (c.hp < 0) { if (M.builds.includes(q)) Builds.damageMap(q, 1e9); }
            else q.hp = c.hp;
        }
        for (const k of W.gone) {
            const q = this.mapPieces.get(k);
            if (q && M.builds.includes(q)) q.hp = q.max;
            this.setDoor(k, 0);
        }
    }

    // Puertas abiertas en el anfitrión (clave -> lado al que abre). Las suyas se ponen siempre igual, no solo
    // cuando llega el cambio: si se quedara una distinta, su «abrir» no haría nada (allí ya lo está)
    setDoor(k, side) {
        if (side) this.openDoors.set(k, side); else this.openDoors.delete(k);
        const q = this.mapPieces.get(k);
        for (const d of World.doors?.list() || []) if (d.q === q && d.open !== !!side) World.doors.toggle(d, null, side);
    }
    syncDoors() {
        const now = Date.now();
        if (!World.doors || now - (this._doorsAt || 0) < 500) return;
        this._doorsAt = now;
        for (const d of World.doors.list()) {
            if (now - (d.at || 0) < 3000) continue;   // (recién abierta aquí: el anfitrión aún no ha contestado)
            const side = this.openDoors.get(d.key || (d.key = mapKey(d.q))) || 0;
            if (d.open !== !!side) World.doors.toggle(d, null, side);
        }
    }

    // Su estado, 20 veces por segundo (posición, mirada, arma, material...)
    sendState() {
        const p = this.me;
        if (!p || this.closed) return;
        if (p.input && p.input.jump) { p.input.jump = false; this.cmd('jump', []); }
        const inp = p.input || {};
        this.send({
            t: 'st', inBus: !!p.inBus, dead: !p.alive, x: p.x, y: p.y, z: p.z, airZ: p.airZ, isFlying: !!p.isFlying, glider: !!p.glider,
            airborne: !!p.airborne, vz: p.vz || 0, crouched: !!p.crouched, sliding: !!p.sliding, sprinting: !!p.sprinting,
            _vel: p._vel || [0, 0], lookYaw: p.lookYaw || 0, ads: !!p.ads, held: p.held, buildMat: p.buildMat,
            rampRot: p.rampRot || 0, buildMode: p.buildMode || false, _aimRay: p._aimRay || null,
            finalTargetX: p.finalTargetX, finalTargetY: p.finalTargetY,
            dx: inp.dx || 0, dy: inp.dy || 0, sprint: !!inp.sprint,
        });
    }

    // Una acción de su jugador (Human.js -> p.netSend): al anfitrión
    cmd(n, a) {
        if (n === 'interact') this.sendState();   // (que el anfitrión sepa ya dónde está: mira si llega a la puerta)
        const now = Date.now(), th = THROTTLE[n];
        if (th && now - (this.last[n] || 0) < th) return;
        this.last[n] = now;
        this.send({ t: 'c', n, a, aim: this.me && this.me._aimRay ? this.me._aimRay : null });
    }
}

// Colección con clave (construcciones, loot del suelo, cofres): crea, actualiza o quita
function applyColl(map, d, ctx) {
    for (const k in d.ch) {
        let o = map.get(k);
        if (!o) map.set(k, o = {});
        applyFields(o, d.ch[k], ctx);
    }
    for (const k of d.gone) map.delete(k);
}

