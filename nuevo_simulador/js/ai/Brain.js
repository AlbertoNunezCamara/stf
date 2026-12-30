// ===================== CEREBRO DE LA IA =====================
// Cada jugador solo sabe lo que ha visto u oído (y lo recuerda un rato), más una intuición
// vaga de dónde hay gente. Con eso decide, cada pocos cientos de ms, qué objetivo le compensa
// más (lootear, recolectar, curarse, rotar, pelear, tercerear, huir, dar balas por el surge,
// aguantar, reanimar...). Cómo lo valora depende de sus sub-stats y de su estilo; comete
// errores humanos (lecturas equivocadas, tilt, rotaciones tarde) y piensa en los puntos del
// torneo. En dúos los compañeros comparten lo que ven y se coordinan (comunicación).
//
// Salidas para el resto del juego:
//   p.brain.goal          objetivo actual { type, x, y, target, why }
//   p.shootTarget         a quién dispara ahora (Match lo resuelve con worldShot)
//   p.shootMode           'commit' | 'tag' | 'defend'
//   p._threat             enemigo visible más relevante (para Builds.think)
//   p.isBoxed             quiere protegerse con construcciones
//   p.isFarming           está picando materiales
//   p.intent / p.lastDecision   para la interfaz

import { unitsLeft } from '../reloadRules.js';
import { World } from '../World.js';
import * as Builds from '../Builds.js';
import * as Cloak from '../Cloak.js';
import * as LongGun from './LongGun.js';
import * as Mags from './Mags.js';
import * as Pulse from './Pulse.js';
import * as Breaks from './Breaks.js';
import * as Stamina from '../Stamina.js';
import * as Loot from '../Loot.js';
import { REVIVE_R } from '../reach.js';
import * as Edits from './Edits.js';
import * as Boxfight from './Boxfight.js';
import * as Counter from './Counter.js';
import * as Height from './Height.js';
import * as LowHp from './LowHp.js';
import * as NoMats from './NoMats.js';
import * as Peek from './Peek.js';
import * as Prefire from './Prefire.js';
import * as Nerves from './Nerves.js';
import * as Look from './Look.js';
import * as Ambush from './Ambush.js';
import * as Siege from './Siege.js';
import * as Harass from './Harass.js';
import * as Cubes from './Cubes.js';
import * as Endgame from './Endgame.js';
import * as Mist from './Mist.js';
import * as Bush from './Bush.js';
import * as Lead from './Lead.js';
import * as Gaps from './Gaps.js';
import * as ThirdParty from './ThirdParty.js';
import * as High from './High.js';
import * as Plan from './Plan.js';
import * as Read from './Read.js';
import * as Hunch from './Hunch.js';
import * as Danger from './Danger.js';
import * as Lessons from './Lessons.js';
import * as Duo from './Duo.js';
import * as Pair from './Pair.js';
import * as Situation from './Situation.js';
import * as Awake from './Awake.js';
import * as Reboot from './Reboot.js';
import * as Heal from './Heal.js';
import * as Choice from './Choice.js';
import * as Foresee from './Foresee.js';
import * as Ahead from './Ahead.js';
import * as Vigia from './Vigia.js';
import * as Shock from './Shock.js';
import * as Surge from './Surge.js';
import * as Targets from './Targets.js';
import { rangeOf } from './Range.js';
import { WEAPONS, ITEMS } from '../constants_utils.js';
import { inZone } from '../spotPairs.js';
import { STYLES } from '../Stats.js';
import { TOURNAMENT_PRESETS } from '../tournament-presets.js';
import * as Phase from './Phase.js';
import * as Thrift from './Thrift.js';
import { shapeBrain } from './shapes.js';
import * as Early from './Early.js';
import * as Priority from './Priority.js';
import * as Calm from './Calm.js';
import * as Respawn from './Respawn.js';
import * as Marks from './Marks.js';
import * as Doors from './Doors.js';
import { BODY } from '../ballistics.js';

// ---------- utilidades ----------
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const rnd = Math.random;
const gauss = () => (rnd() + rnd() + rnd() - 1.5) / 1.5; // aprox. [-1, 1], centrada
const rawSt = (p, k) => k === 'gameSense' ? Builds.rawStat(p, k) : ((p.stats && p.stats[k] != null ? p.stats[k] : 50) / 100);   // (gameSense: media de su grupo)
// Habilidad efectiva (Builds.skillCurve): la diferencia entre un 30 y un 85 se nota mucho
export const st = (p, k) => k === 'aggression' ? rawSt(p, k) : Builds.skillCurve(rawSt(p, k));
// Nivel "pro" de un sub-stat, gradual (sin umbral): ~0,03 en 30, ~0,13 en 50, ~0,27 en 65, ~0,51 en 80,
// ~0,73 en 90 y 1 en 100. Cuanto mejor, más se dispara la ventaja. Lo que hace a los
// mejores mucho mejores (reflejos, lectura, percepción, puntería, esquiva)
export const pro = (p, k) => Math.pow(clamp(rawSt(p, k)), 3);
const isFoe = (p, e) => e && e !== p && e.alive && !e.pendingDeath && !e.inBus && !e.isFlying && !(p.team != null && e.team === p.team);
const angDiff = (a, b) => { let d = Math.abs(a - b) % (Math.PI * 2); return d > Math.PI ? Math.PI * 2 - d : d; };
const WALK = 0.78; // unidades de mapa por segundo de media (corriendo 0,69; esprintando 0,92 mientras dura la estamina: Stamina.js)

const GOAL_LABEL = {
    VIGIA: 'Al Vigía de tormentas', LOOT: 'Looteando', FARM: 'Recolectando', HEAL: 'Curándose', ROTATE: 'Rotando', STORM: 'Saliendo de la tormenta',
    FIGHT: 'Peleando', THIRD: 'Terceando', CHASE: 'Persiguiendo', DISENGAGE: 'Retirándose', TAG: 'Dando balas (surge)', SURGE_POS: 'Posición para el surge',
    HOLD: 'Aguantando posición', REVIVE: 'Reanimando', REBOOT: 'Reboot', REGROUP: 'Reagrupando', IDLE: 'Esperando',
    PICKUP: 'Recogiendo botín', FOLLOW: 'Con su compañero', COVER: 'Cubriendo al compañero', PAIRBOX: 'Caja doble con su compañero', PAIR: 'Pegado a su compañero', RAID: 'Dando balas a un spot (surge)', HIGH: 'A por el high', WATCH: 'Vigila mientras su compañero lootea', AMBUSH: 'Emboscada: espera tapado', STALK: 'Espera para tercear'
};
const INTENT = { VIGIA: 'Rotating', HIGH: 'Combat', FIGHT: 'Combat', THIRD: 'Combat', CHASE: 'Combat', TAG: 'Combat', RAID: 'Combat', AMBUSH: 'Combat', STALK: 'Combat', STORM: 'Run to Zone', DISENGAGE: 'Flee', LOOT: 'Looting', PICKUP: 'Looting', ROTATE: 'Rotating', FOLLOW: 'Rotating', PAIR: 'Rotating' };

export function brainOf(p) {
    if (p.brain) return p.brain;
    const seed = ((p.id || 1) * 9301 + 49297) % 233280 / 233280;
    p.brain = {
        mem: new Map(),          // id enemigo -> { ref, x, y, t, seenT, err, by, hpEst, noise }
        nextPerceive: 0, nextThink: 0, nextHunch: 0, heardUpTo: 0,
        goal: null, thought: 'En el autobús', why: '', tilt: 0,
        lastHpT: p.hp + p.shield + (p.extraShield || 0), lastShotSeen: 0,
        rot: null, tagShots: 0, tagUntil: 0, tagCd: 0,
        seedA: seed, seedB: (seed * 7.13) % 1, seedC: (seed * 3.77) % 1,
        saidAt: {}, history: [],
        lessons: Lessons.recall(p)   // lo que recuerda de otras partidas (ai/Lessons.js)
    };
    shapeBrain(p.brain);
    const L = p.brain.lessons;
    if (L.length) {
        const txt = { area: (l) => `no pasar por ${l.name || 'donde le mataron rotando'}`, late: () => 'rotar antes', mats: () => 'picar más', heal: () => 'cerrar la caja antes de curarse', peek: () => 'no abrir por cualquiera', fight: () => 'elegir mejor las peleas' };
        p.brain.history.unshift({ t: Date.now(), text: 'Recuerda de otras partidas: ' + [...new Set(L.map(l => txt[l.k](l)))].join(', ') });
    }
    return p.brain;
}

// ---------- comunicación del dúo ----------
function boardOf(match, p) {
    if (p.team == null) return null;
    const boards = match._boards || (match._boards = {});
    return boards[p.team] || (boards[p.team] = { mem: new Map(), log: [], focus: null, focusT: 0, rot: null, leader: null });
}
function say(match, p, key, text, now, every = 6000) {
    const b = brainOf(p);
    if (now - (b.saidAt[key] || 0) < every) return;
    b.saidAt[key] = now;
    const board = boardOf(match, p);
    if (!board) return;
    board.log.unshift({ t: now, from: p.nombre, text });
    if (board.log.length > 8) board.log.length = 8;
}
const compass = (dx, dy) => {
    const a = Math.atan2(dy, dx) * 180 / Math.PI; // 0 = este, 90 = sur (y crece hacia abajo)
    return ['este', 'sureste', 'sur', 'suroeste', 'oeste', 'noroeste', 'norte', 'noreste'][((Math.round(a / 45) % 8) + 8) % 8];
};

// ---------- memoria ----------
function remember(b, e, x, y, now, by, err, seen, p = null, match = null) {
    let m = b.mem.get(e.id);
    if (!m) { m = { ref: e, noise: gauss(), seenT: 0 }; b.mem.set(e.id, m); }
    // Un "visto" nuevo manda; una pista peor no pisa lo que se vio hace un momento
    if (!seen && m.seenT && now - m.seenT < 1500 && err > (m.err || 0)) return m;
    if (seen && p) Read.observe(p, b, e, m, now);   // (se va haciendo una idea de cómo juega: ai/Read.js)
    m.x = clamp(x, 0, 100); m.y = clamp(y, 0, 100); m.t = now; m.err = err; m.by = by;
    if (seen) {
        if (p && match) Read.gauge(match, p, m, e, now);   // (vida y materiales que le calcula)
        m.seenT = now; m.fighting = e.shootTarget && now - (e.lastShotTime || 0) < 1500 ? e.shootTarget : null;
        // Hacia dónde iba (unidades/s, suavizado): para adivinar por dónde sale si se le pierde
        // (vx/vy van por tick de 50 ms; tope por si el humano los lleva en otra escala)
        let vx = (e.vx || 0) * 20, vy = (e.vy || 0) * 20;
        const sp = Math.hypot(vx, vy);
        if (sp > 1.6) { vx *= 1.6 / sp; vy *= 1.6 / sp; }
        m.vx = m.vx != null && now - (m.vT || 0) < 1500 ? m.vx * 0.6 + vx * 0.4 : vx;
        m.vy = m.vy != null && now - (m.vT || 0) < 1500 ? m.vy * 0.6 + vy * 0.4 : vy;
        m.vT = now;
        m.reloading = Mags.reloading(e, now);
    }
    return m;
}
// Dónde estará ahora quien se ha perdido de vista: los que leen bien las peleas extrapolan su
// carrera (hasta ~2 s); los demás van a donde le vieron por última vez
function predictPos(p, m, now) {
    if (!m.vT || m.vx == null) return { x: m.x, y: m.y };
    const read = (st(p, 'fightPick') + st(p, 'perception')) / 2;
    const dt = Math.min(2 + read * 2, (now - m.vT) / 1000) * clamp(read * 1.3 - 0.15);
    const x = clamp(m.x + m.vx * dt, 0, 100), y = clamp(m.y + m.vy * dt, 0, 100);
    if (World.ready && !World.hasLineOfSight(m.x, m.y, x, y)) return { x: m.x, y: m.y };
    return { x, y };
}
// Posición estimada y lo seguro que está (crece la duda con el tiempo)
const memErr = (m, now) => (m.err || 0) + (now - m.t) / 1000 * 0.6;
const memVisible = (m, now) => m.seenT && now - m.seenT < 700 && !(m.ref.cloakAt && Cloak.left(m.ref, now) > 0);   // (la bruma le borra al momento: Cloak.js)

// ---------- percepción ----------
export function perceive(match, p, now) {
    const b = brainOf(p);
    const per = st(p, 'perception');
    // Quien te dispara se delata siempre (ves de dónde vienen los tiros)
    if (p.lastThreat && now - (p.lastThreatTime || 0) < 400 && isFoe(p, p.lastThreat) && !Mist.lost(p, p.lastThreat, now)) {
        const e = p.lastThreat;
        const fresh = !b.mem.has(e.id) || now - b.mem.get(e.id).t > 2500;
        remember(b, e, e.x, e.y, now, 'disparo', 0.3, hyp(p.x, p.y, e.x, e.y) < 14, p, match);
        if (fresh && b.lastSurprise !== p.lastThreatTime) {
            // Le disparan sin haberle visto: susto (tilt) y reacción más lenta
            b.lastSurprise = p.lastThreatTime;
            b.surprisedAt = now;
            b.tilt = clamp(b.tilt + 0.12 * (1.2 - st(p, 'composure')));
            b.nextThink = Math.min(b.nextThink, now + 120);
        }
    }
    if (now < b.nextPerceive) return;
    const perP = pro(p, 'perception');
    b.nextPerceive = now + 360 - per * 180 - perP * 90 + rnd() * 80 * (1 - perP * 0.7);

    const busy = p.isHealing || p.isOpeningChest || p.isFarming;
    const range = 11 + per * 12 + perP * 5;             // 90-185 m (los pros, hasta 225 m)
    const half = (68 + per * 32 + perP * 20) * Math.PI / 180 * (busy ? 0.65 + perP * 0.2 : 1);
    let facing = typeof p.yaw === 'number' ? p.yaw : p.aimUntil && now < p.aimUntil ? p.aimAngle : (typeof p.rotation === 'number' ? p.rotation : 0);
    // (gira la cabeza de verdad: vistazos, ruidos y barridos en ai/Look.js. Picando o abriendo un cofre no
    // aparta el cuerpo, pero levanta la vista de vez en cuando, hacia donde oye algo o al azar)
    if ((p.isFarming || p.isOpeningChest) && !(p.aimUntil && now < p.aimUntil) && rnd() < 0.5 + per * 0.4) {
        let cue = null, cd = 14;
        for (const m of b.mem.values()) {
            if (m.by === 'vista' || m.by === 'intuición' || now - m.t > 1500) continue;
            const d = hyp(p.x, p.y, m.x, m.y);
            if (d < cd) { cd = d; cue = m; }
        }
        if (cue && rnd() < 0.45 + per * 0.5) facing = Math.atan2(cue.y - p.y, cue.x - p.x);
        else facing += (rnd() - 0.5) * Math.PI * 1.6;
    }
    for (const e of match.alivePlayers) {
        if (!isFoe(p, e)) continue;
        const d = hyp(p.x, p.y, e.x, e.y);
        if (d > range) continue;
        const m0 = b.mem.get(e.id);
        // Oído (igual para bots y jugador; mejor cuanta más percepción): pasos si se mueve (sprintando
        // o deslizándose se oyen lejos, agachado nada; también los de quien va invisible), picar materiales y curarse
        if (!memVisible(m0 || {}, now)) {
            const spd = Math.hypot(e.vx || 0, e.vy || 0) * 20;
            const hm = 0.75 + per * 0.45 + perP * 0.2;
            let hr = 0, what = 'pasos';
            if (spd > 0.15 && !e.airborne) hr = 2.6 * hm * (e._slide || e.sliding ? 1.3 : e.crouch || e.crouched ? 0 : e.sprint || spd > 0.88 ? 1.5 : 1);
            const farming = e.isFarming || now - (e._swingAt || 0) < 700;
            if (farming && 5.5 * hm > hr) { hr = 5.5 * hm; what = 'ruido de picar'; }
            if (e.isHealing && 2.4 * hm > hr) { hr = 2.4 * hm; what = 'ruido de curarse'; }
            if (hr && d < hr) {
                const err = 0.2 + d * (0.16 - per * 0.1) * (1 - perP * 0.6);
                remember(b, e, e.x + gauss() * err, e.y + gauss() * err, now, what, err, false);
            }
        }
        if (d > 2 && angDiff(Math.atan2(e.y - p.y, e.x - p.x), facing) > half) continue;
        let s = match.sightBetween(p, e, now);
        if (!s.visible && m0 && Mist.lost(p, e, now)) Mist.vanish(match, p, b, m0, now);   // (se le acaba de esfumar: ai/Mist.js)
        if (!s.visible) continue;
        // Editando su rampa o su cono: ve a través (solo él; Builds.seeThrough)
        if (s.piece && Builds.seeThrough(s.piece, p)) {
            const pz = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y), ez = typeof e.z === 'number' ? e.z : World.heightAt(e.x, e.y);
            const h2 = Builds.segmentHit(match, p.x, p.y, pz + BODY.eye, e.x, e.y, ez + (e.crouch || e.crouched ? BODY.chestLow : BODY.chest), now, Builds.sightSkip(p));
            s = { visible: true, piece: h2 ? h2.piece : null, through: true };
        }
        if (s.piece) {
            // Desde su propia caja: va asomándose y vigilando, así que ve venir a la gente (algo peor)
            const pc = Builds.pieceCenter(s.piece);
            const own = (s.piece.owner === p.id || (p.team != null && s.piece.team === p.team)) && hyp(pc.x, pc.y, p.x, p.y) < 0.6;
            if (own && p.isBoxed) {
                const pr = (1 - d / range) * (0.35 + per * 0.5) + (now - (e.lastShotTime || 0) < 1200 ? 0.4 : 0);
                if ((m0 && m0.seenT && now - m0.seenT < 2000) || rnd() < pr) remember(b, e, e.x, e.y, now, 'vista', 0, true, p, match);
                continue;
            }
            // Tras sus construcciones: se le "ve" construir/editar, pero no se le puede leer
            if (m0) remember(b, e, e.x, e.y, now, 'construcciones', 0.6, false);
            continue;
        }
        const loud = now - (e.lastShotTime || 0) < 1200;
        const moving = Math.hypot(e.vx || 0, e.vy || 0) > 0.01;
        let pr = (1 - d / range) * (0.5 + per * 0.65 + perP * 0.35) * ((e.crouch || e.crouched) && !moving ? 0.7 : 1) + (loud ? 0.5 : 0) + (moving ? 0.12 : 0) + (e.z > World.heightAt(e.x, e.y) + 3 ? 0.15 : 0);
        if (m0 && m0.seenT && now - m0.seenT < 2000) pr = 1; // ya le está siguiendo con la mira
        if (s.through) pr = Math.max(pr, 0.9);              // (está mirando a propósito)
        if (rnd() < pr) {
            const m = remember(b, e, e.x, e.y, now, 'vista', 0, true, p, match);
            if (!m0 || now - (m0.t || 0) > 8000) {
                say(match, p, 'spot' + e.id, `${e.nombre} ${Math.round(d * 8)} m al ${compass(e.x - p.x, e.y - p.y)}`, now, 9000);
            }
        }
    }
    // Oído: disparos lejos, construcciones y cofres más cerca
    const hearMul = 0.75 + per * 0.5;
    for (const n of (match.noises || [])) {
        if (n.t <= b.heardUpTo || n.id === p.id || (p.team != null && n.team === p.team)) continue;
        // (el reboot es una furgoneta a todo volumen: se oye desde mucho más lejos que un tiro)
        const hr = (n.kind === 'build' ? 11 : n.kind === 'chest' ? 6 : n.kind === 'reboot' ? 45 : 22) * hearMul;
        const d = hyp(p.x, p.y, n.x, n.y);
        if (d > hr) continue;
        const ref = match._byId ? match._byId.get(n.id) : null;
        if (!ref || !isFoe(p, ref)) continue;
        const err = d * (0.22 - per * 0.16) * (1 - perP * 0.6);
        remember(b, ref, n.x + gauss() * err, n.y + gauss() * err, now, n.kind === 'build' ? 'ruido de construir' : n.kind === 'chest' ? 'cofre' : n.kind === 'reboot' ? 'reboot' : 'disparos', err, false);
        const m = b.mem.get(ref.id);
        if (m && n.kind === 'reboot') heardReboot(match, p, b, m, n, d, now);
        if (m && n.kind === 'shot' && n.target && n.target !== p.id) m.heardFight = { t: now, other: n.target };
    }
    b.heardUpTo = now;

    // Dúos: lo que ve el compañero (llega con un pequeño retraso de "callout")
    const board = boardOf(match, p);
    if (board) {
        for (const [id, m] of b.mem) if (m.by === 'vista' || m.by === 'disparo') {
            const bm = board.mem.get(id);
            if (!bm || bm.t < m.t) board.mem.set(id, { ref: m.ref, x: m.x, y: m.y, t: m.t, from: p.id, lost: null });
        }
        // (los compenetrados se lo cantan al momento y bien; los demás, tarde, peor o ni se lo dicen)
        const sy = Duo.sync(p), lag = 300 + (1 - sy) * 1500, cerr = 0.3 + (1 - sy) * 1.4;
        for (const [id, bm] of board.mem) {
            if (bm.from === p.id || now - bm.t < lag || !isFoe(p, bm.ref)) continue;
            const m = b.mem.get(id);
            if (m && m.t >= bm.t) continue;
            if (bm.lost == null) bm.lost = rnd() < (1 - sy) * 0.35;
            if (bm.lost) continue;
            remember(b, bm.ref, bm.x + gauss() * cerr * 0.5, bm.y + gauss() * cerr * 0.5, bm.t, 'compañero', cerr, false);
        }
    }

    // Olvido: cuánto recuerda depende de la percepción
    const memMs = 6000 + per * 10000 + perP * 8000;
    for (const [id, m] of b.mem) if (!m.ref.alive || m.ref.pendingDeath || now - m.t > memMs) b.mem.delete(id);

    // Intuición: "seguro que hay alguien por ahí" (vago, sin saber quién está exactamente)
    if (now >= b.nextHunch) {
        const g = (per + st(p, 'fightPick')) / 2;
        b.nextHunch = now + 1200 + (1 - g) * 3000 + rnd() * 1500;
        for (const e of match.alivePlayers) {
            if (!isFoe(p, e) || b.mem.has(e.id) || Cloak.hides(e, p, now) || Bush.inside(e)) continue;   // (de un invisible o de uno metido en un arbusto, solo lo que se oiga)
            const d = hyp(p.x, p.y, e.x, e.y);
            if (d > 24 || rnd() > 0.1 + g * 0.4) continue;
            const err = 2.5 + (1 - g) * 6;
            remember(b, e, e.x + gauss() * err, e.y + gauss() * err, now, 'intuición', err, false);
        }
    }
    Hunch.reason(match, p, b, now, remember);
}

// ---------- contexto de decisión ----------
// Cuánto tarda el borde de la tormenta en llegar a (x, y) en ms (Infinity si no le llega esta fase)
export function stormEdgeTime(match, x, y, now) {
    const s = match.storm, cfg = match.STORM_CONFIG[match.phaseIndex];
    if (!cfg || !cfg.close) return Infinity;
    const el = now - match.lastPhaseChange;
    let wait = 0, f0 = 0;
    if (match.phaseState === 'WAITING') wait = Math.max(0, cfg.wait - el);
    else f0 = Math.min(1, el / cfg.close);
    for (let i = 0; i <= 16; i++) {
        const f = f0 + (1 - f0) * i / 16;
        const cx = s.prevX + (s.targetX - s.prevX) * f, cy = s.prevY + (s.targetY - s.prevY) * f;
        const r = s.prevRadius + (s.targetRadius - s.prevRadius) * f;
        if (hyp(x, y, cx, cy) > r) return wait + (f - f0) * cfg.close;
    }
    return Infinity;
}

// Importancia del torneo 0..1: un open, poca; las finales, rondas y heats (lobby cerrado), bastante;
// una Grand Final (lo que más puntos de ranking da) con un lobby de mucho nivel, el máximo.
function stakesOf(match) {
    if (match._stakes != null) return match._stakes;
    const sim = typeof window !== 'undefined' ? window.sim : null;
    const closed = match.lobbyType === 'closed';
    const preset = sim && sim.presetId ? TOURNAMENT_PRESETS[sim.presetId] : null;
    const pr = preset ? (preset.prMultiplier || 0) : (closed ? 2 : 1);
    const ovrs = match.participants.map(q => q.ovr || 60);
    const avg = ovrs.reduce((a, v) => a + v, 0) / Math.max(1, ovrs.length);
    const k = (closed ? 0.45 : 0.1) + clamp(Math.log(1 + pr) / Math.log(11)) * 0.4 + clamp((avg - 70) / 20) * 0.25;
    return (match._stakes = clamp(k));
}

// Cuidado que pone en esta partida: lo importante que es (para todos: nadie quiere tirar una
// final) y algo más los que sobreviven y eligen bien las peleas. 0 = open, ~1 = Grand Final
export function caution(match, p) {
    const k = stakesOf(match), S = Situation.read(match, p, Date.now());
    const c = k ? clamp(k * (0.75 + st(p, 'survival') * 0.15 + st(p, 'fightPick') * 0.1)) : 0;
    // (y lo que le pide el torneo: ai/Situation.js. Solo baja: subirla al que asegura le dejaba sin
    // responder a los tiros y sumaba menos)
    return clamp(c * (1 - S.risk * 0.65)) * Respawn.calm(match, p);   // (Reload: con vidas de sobra, menos prudencia)
}

// Qué partida quiere jugar según el torneo. En un lobby cerrado (final) todos tienen nivel y un
// mal pelea te saca de la partida: se juega a colocación y la partida llega muy stacked al
// final (salvo kills fáciles). En un open el nivel es muy desigual: el que es claramente mejor
// que su lobby (y tiene ganas) va a por una high kill win.
function mindset(match, p) {
    const type = match.lobbyType || 'open';
    if (type === 'closed') return { type, highKill: false, edge: 0, label: 'Final (lobby cerrado): juega a colocación y solo coge kills fáciles' };
    const ovrs = match.participants.map(q => q.ovr || 60);
    const avg = ovrs.reduce((a, v) => a + v, 0) / ovrs.length;
    const edge = ((p.ovr || 60) - avg) / 10; // >0: mejor que la media de su lobby
    const want = clamp(edge * 0.6 + (st(p, 'aggression') - 0.5) * 0.6 + st(p, 'fightPick') * 0.2 + (rnd() - 0.5) * 0.3);
    const better = ovrs.filter(o => o > (p.ovr || 60)).length; // solo los 2 mejores de su lobby
    const highKill = better < 2 && edge > 0.5 && want > 0.55;
    return { type, highKill, edge, label: highKill ? `Open: tiene nivel para una high kill win (+${Math.round(edge * 10)} sobre su lobby)` : 'Open: juega su partida' };
}

// ¿Cómo va en el torneo? +1 = necesita kills (no le llega para el corte), -1 = jugar a colocación
function pointsBias(match, p) {
    const S = Situation.read(match, p, Date.now());
    if (S.why && (S.risk > 0.5 || S.safe > 0.5)) say(match, p, 'sit' + (S.risk > 0.5 ? 'r' : 's'), S.why, Date.now(), 90000);
    return Situation.bias(S);
}

// Ha oído un reboot de otro equipo: lo recuerda (y quién vuelve, si acaba) y lo avisa a su dúo
function heardReboot(match, p, b, m, n, d, now) {
    const first = !m.reboot || now - m.reboot.t > 15000;
    m.reboot = { t: now, done: !!n.done, x: n.x, y: n.y };
    m.rebootUntil = now + 15000;
    if (n.done) {
        // (el compañero que vuelve está en el mismo sitio: también lo recuerda)
        const mate = m.ref.teammate;
        if (mate && mate.alive && isFoe(p, mate)) {
            remember(b, mate, n.x + gauss() * 0.3, n.y + gauss() * 0.3, now, 'reboot', 0.4, false);
            const mm = b.mem.get(mate.id);
            if (mm) mm.reboot = { t: now, done: true, x: n.x, y: n.y };
        }
    }
    if (first || n.done) {
        const dir = compass(n.x - p.x, n.y - p.y), mts = Math.round(d * 8);
        say(match, p, 'reboot' + m.ref.team, n.done ? `Han vuelto con el reboot al ${dir} (${mts} m): salen sin escudo` : `Están rebooteando al ${dir}, ${mts} m`, now, 10000);
    }
}

// Storm surge: ¿le toca dar daño? (+1 muy por debajo, 0 tranquilo, <0 bien por encima)
function surgeNeed(match, p) {
    // (y el objetivo de daño: no basta con ir justo por encima del corte; ai/Surge.js)
    const v = Math.max(surgeNeed0(match, p), Surge.need(match, p));
    // Dúos: el que está mejor para dar daño tira más; el otro, menos (ai/Duo.js)
    return v > 0 && match.teamsInMatch && p.teammate ? clamp(v * Duo.surgeRole(match, p)) : v;
}
function surgeNeed0(match, p) {
    const ss = match.stormSurge;
    const alive = match.alivePlayers.length;
    const duo = !!(match.teamsInMatch && p.teammate);
    if (ss && ss.status !== 'INACTIVE') {
        // (surgeDiff: lo que le falta o le sobra, del equipo en dúos; Below puede ser por daño recibido)
        if (p.surgeStatus === 'BELOW') return clamp(0.7 + Math.min(0.3, -p.surgeDiff / (duo ? 220 : 150)));
        return clamp(0.45 - (p.surgeDiff || 0) / (duo ? 170 : 120), -0.5, 0.45);
    }
    // Previsión: si la siguiente fase va a tener surge, ir dando alguna bala antes
    const next = match.STORM_CONFIG[match.phaseIndex + 1];
    if (!next || alive <= (next.surge || 100)) return 0;
    let margin;
    if (duo) margin = Duo.surgeForecast(match, p, next.surge || 100) / 1.5;   // (daño de equipo: dos jugadores)
    else {
        // (puntuación dado − recibido; el corte es la del primero que no cabe, y hacen falta sus 30)
        const sorted = Surge.sortedScores(match);
        const lim = next.surge || 100, cut = sorted[Math.min(sorted.length - 1, lim)];
        margin = -Surge.shortOf(match, p, cut, sorted[Math.min(sorted.length - 1, lim - 1)]);
    }
    const soon = clamp(1 - Math.max(0, (match.STORM_CONFIG[match.phaseIndex].wait || 0) - (Date.now() - match.lastPhaseChange)) / 40000);
    return clamp((0.35 - margin / 150) * (0.4 + soon * 0.6), -0.3, 0.6) * (0.6 + st(p, 'survival') * 0.6);
}

const healCount = (p) => ['slot3', 'slot4', 'slot5'].reduce((n, s) => n + (p.inventory[s] && Loot.isHeal(p.inventory[s].key) ? p.inventory[s].count || 0 : 0), 0);
const hasGun = (p) => !!(p.inventory.rifle || p.inventory.shotgun);
const weaponQ = (p) => typeof p.calculateLootQuality === 'function' ? p.calculateLootQuality() : 0.4;

// Vida que le costaría abrir ese cofre por la tormenta (0: le da tiempo de sobra a volver). walk: lo que anda hasta él
function lootToll(match, ch, walk, now) {
    const s = match.storm, S = match.STORM_CONFIG, cfg = S[match.phaseIndex];
    if (!cfg || cfg.kind === 'start') return 0;
    const el = now - match.lastPhaseChange, end = Math.max(0, (match.phaseState === 'WAITING' ? (cfg.wait || 0) : 0) + (cfg.close || 0) - el);
    const back = Math.max(0, hyp(ch.x, ch.y, s.targetX, s.targetY) - s.targetRadius * 0.95) / WALK * 1000;
    const leave = walk / WALK * 1000 + 2500, tS = stormEdgeTime(match, ch.x, ch.y, now);
    const late = leave + back > end, out = leave > tS ? leave - tS + back : late && tS !== Infinity ? leave + back - end : 0;
    const next = S[match.phaseIndex + 1];
    return out / 1000 * Math.max(cfg.dmg || 1, late && next ? next.dmg || 1 : 0);
}

// ---------- rotación ----------
function inNextZone(match, x, y, k = 0.95) {
    const s = match.storm;
    return hyp(x, y, s.targetX, s.targetY) <= Math.max(0.4, s.targetRadius * k);
}
// (el sitio que quiere, y dónde puede estar ya sin morir en la tormenta: ai/Ahead.js)
const planRotation = (match, p, b) => Ahead.settle(match, p, b, wantRotation(match, p, b), Date.now());
const needyNow = (p) => !hasGun(p) || Early.short(p) > 0.2 || (p.totalMaterials || 0) < 150;
function wantRotation(match, p, b) {
    const s = match.storm, phase = Phase.stage(match);
    const moving = Phase.isMoving(match);
    const key = phase + ':' + s.targetX.toFixed(2) + ':' + s.targetY.toFixed(2);
    // El segundo círculo, si ha leído un Vigía (ai/Vigia.js): rota pensando en él
    if (b.rot && b.rot.key === key && Priority.taken(match, p, b, b.rot, Date.now())) b.rot = null;   // (le han cogido el sitio: ai/Priority.js)
    // Llega pronto: no se queda en la entrada, se abre hacia el lado muerto (en dúo lo dice el que marca la rotación)
    if (b.rot && b.rot.key === key && !b.rot.wide && !b.rot.ahead && b.rot.by === p.id) {
        const W = Priority.widen(match, p, b, key, Date.now());
        if (W) {
            const w = World.nearestWalkable(W.x, W.y, 2) || W;
            b.rot = { ...b.rot, x: w.x, y: w.y, x0: w.x, y0: w.y, wide: true };
            const bd = boardOf(match, p);
            if (bd && bd.rot && bd.rot.key === key) bd.rot = b.rot;
            return b.rot;
        }
    }
    const F = Vigia.foreseen(match, p), mb = !F && boardOf(match, p), told = !!(mb && mb.rot && mb.rot.key === key && mb.rot.seen && p.teammate && p.teammate.alive);
    if (b.rot && b.rot.key === key && !moving && !!b.rot.seen === (!!F || told)) return b.rot;
    // Rompiendo la pared de otro para entrar: acaba esa. (Si cambiaba de sitio a cada momento, empezaba con otra pared
    // sin haber tirado la primera y se quedaba en la tormenta rodeado de paredes a medias)
    const W = p._blockWall, tn = Date.now();
    if (b.rot && b.rot.key === key && W && W.hp > 0 && !W.static && !Builds.isMine(W, p) && tn - (p._blockLast || 0) < 400 && tn - (b.rotAt || 0) < 5000) return b.rot;
    b.rotAt = tn;
    const pos = st(p, 'positioning'), rotS = st(p, 'positioning'), surv = st(p, 'survival');
    // Dúos: el que mejor rota marca la rotación; el otro le sigue
    const board = boardOf(match, p);
    // (los dos ven el segundo círculo: el primero que lo piensa marca el sitio y el otro va a su lado)
    if (board && board.rot && (!F || board.rot.seen) && board.rot.key === key && board.rot.by !== p.id && p.teammate && p.teammate.alive && !moving) {
        const r = board.rot;
        // (al lado del IGL, en fuego cruzado hacia donde vendrán los rivales: ai/Duo.js)
        const sp = Duo.pairSpot(match, p, { ...r, x: r.x0 ?? r.x, y: r.y0 ?? r.y }, b), x0 = clamp(sp.x, 1, 99), y0 = clamp(sp.y, 1, 99);
        b.rot = { ...r, x: x0, y: y0, x0, y0 };
        return b.rot;
    }
    // Zona que se mueve: no va a donde está ahora sino a donde estará cuando llegue (y un poco
    // más allá: los que rotan bien se adelantan más), y bien por dentro
    let zx = s.targetX, zy = s.targetY, zr = Math.max(0.3, s.targetRadius);
    if (moving) {
        const cfg = match.STORM_CONFIG[match.phaseIndex] || {};
        const el = Date.now() - match.lastPhaseChange;
        const lead = (hyp(p.x, p.y, s.x, s.y) / WALK) * 1000 + 3000 + rotS * 5000;
        const f = cfg.close ? clamp((el + lead) / cfg.close) : 1;
        const px0 = s.prevX ?? s.x, py0 = s.prevY ?? s.y, pr0 = s.prevRadius ?? s.radius;
        zx = px0 + (s.targetX - px0) * f; zy = py0 + (s.targetY - py0) * f;
        zr = Math.max(0.3, Math.min(s.radius, pr0 + (s.targetRadius - pr0) * f));
    }
    // Entra por "su" lado (el más corto); los malos rotando entran por cualquier sitio
    let ang = Math.atan2(p.y - zy, p.x - zx) + (b.seedA - 0.5) * (1.7 - rotS * 1.4);
    // Zona que se mueve: todo el lobby llega por el mismo lado (de donde estaba la anterior) y,
    // si todos van al mismo punto, se pegan unos a otros por el camino y acaban a tiros. Cada uno
    // se abre hacia su lado del borde (en una final, más)
    if (moving) ang += (b.seedA - 0.5) * 2.2 * (0.5 + caution(match, p) * 0.5);
    const styleDepth = { wkey: 0.85, fragger: 0.75, smartAggro: 0.6, balanced: 0.55, rotator: 0.3, passive: 0.5 }[p.style] ?? 0.55;
    let depth = clamp(styleDepth - (pos - 0.5) * 0.35 + (b.seedB - 0.5) * 0.2, 0.08, 0.9);
    // En las últimas zonas (mucho daño por segundo) nadie se queda en el borde
    if (phase >= 4) depth = Math.min(depth, moving ? 0.4 : 0.6);
    // Los que rotan bien eligen un lado de la zona con menos gente conocida (aunque den algo de
    // rodeo); los agresivos que buscan peleas no se molestan
    if (rotS > 0.3 && p.style !== 'wkey' && phase >= 1) {
        const now = Date.now();
        const foes = [...b.mem.values()].filter(m => Hunch.weight(p, m, now, 15000) > 0);
        const dFoes = Danger.threats(p, b, now);
        const pzR = phase <= 4 ? Calm.peace(match, p, now) : 0;     // (primeras zonas: cruzarse con gente solo quita)
        const G = phase >= 1 && !moving && (!(p.teammate && p.teammate.alive) || pzR > 0.3) ? Foresee.gather(match, p, b, zx, zy, zr, now) : null;   // (por dónde vendrá la gente y dónde quedará hueco)
        if (foes.length || G) {
            let bestA = ang, bestC = Infinity;
            for (const da of pzR > 0.3 ? [0, -0.6, 0.6, -1.1, 1.1, -1.7, 1.7] : [0, -0.6, 0.6, -1.1, 1.1]) {
                const a = ang + da;
                const ex = zx + Math.cos(a) * zr * depth, ey = zy + Math.sin(a) * zr * depth;
                let crowd = 0;
                for (const m of foes) crowd += Math.max(0, 1 - hyp(m.x, m.y, ex, ey) / 7) * Hunch.weight(p, m, now, 15000) * (1 + NoMats.level(p) * 0.6);
                // (y que no le vean ahí: mapa de peligro)
                crowd += Danger.at(ex, ey, dFoes) * (0.5 + rotS * 0.5);
                if (G) crowd += G(ex, ey) * (0.6 + pzR * 0.35);
                // (y que por el camino no tenga que pasar por delante de nadie)
                if (pzR > 0.1) {
                    const lx = ex - p.x, ly = ey - p.y, L2 = lx * lx + ly * ly || 1;
                    for (const m of foes) {
                        const t = clamp(((m.x - p.x) * lx + (m.y - p.y) * ly) / L2);
                        if (t > 0.08) crowd += Math.max(0, 1 - hyp(p.x + lx * t, p.y + ly * t, m.x, m.y) / 4.5) * Hunch.weight(p, m, now, 15000) * pzR * 0.9;
                    }
                }
                const cost = Math.abs(da) * (0.5 + (1 - rotS) * 0.6 - pzR * 0.15) + crowd * (0.4 + rotS * 0.6);
                if (cost < bestC) { bestC = cost; bestA = a; }
            }
            ang = bestA;
        }
    }
    let tx = zx + Math.cos(ang) * zr * depth, ty = zy + Math.sin(ang) * zr * depth;
    // Zona que se mueve: el borde de delante, en un hueco suyo (ai/Lead.js)
    const le = moving && !F ? Lead.spot(match, p, b, 'm' + phase, Date.now(), (x, y) => stormEdgeTime(match, x, y, Date.now())) : null;
    if (le) { tx = le.x; ty = le.y; }
    // Zonas finales: el sitio que mejor le deja salga donde salga la siguiente (ai/Foresee.js)
    // (y en las primeras, la montaña que ya tenía marcada para ese lado: ai/Marks.js)
    const mk = le ? null : !moving && phase <= 3 ? Marks.pick(match, p, b, zx, zy, zr, Date.now()) : null;
    const fs = le ? null : F ? Vigia.spot(match, p, b, F, zx, zy, zr, Date.now()) : mk || Foresee.spot(match, p, b, zx, zy, zr, tx, ty, Date.now()) || Priority.spot(match, p, b, zx, zy, zr, tx, ty, Date.now());
    if (fs) { tx = fs.x; ty = fs.y; }
    // Buen posicionamiento: busca altura dentro de la zona
    if (!fs && !le && pos > 0.55 && phase >= 2 && World.ready) {
        const hg = World.findHighGround(tx, ty, Math.min(3, zr * 0.5), 2, (x, y) => hyp(x, y, zx, zy) < zr * 0.9);
        if (hg) { tx = hg.x; ty = hg.y; }
    }
    // El lado con menos construcciones por el camino; si está todo lleno, sale antes (ai/Gaps.js)
    const gp = le || Gaps.side(match, p, b, moving ? 'm' + phase : key, zx, zy, zr, tx, ty, Date.now());
    tx = gp.x; ty = gp.y;
    if (World.ready) { const w = World.nearestWalkable(tx, ty, 3); if (w) { tx = w.x; ty = w.y; } }
    // Margen con el que sale: los buenos rotan pronto; los malos calculan mal (a veces tarde)
    const misread = (b.seedC - 0.5) * 9000 * (1 - surv) + gauss() * 2500 * (1 - rotS);
    // (sin materiales para taparse se rota antes: llegar con la zona encima es ir al descubierto)
    let margin = 2500 + rotS * 11000 + (p.style === 'rotator' ? 6000 : 0) - (p.style === 'wkey' ? 3000 : 0) + misread + NoMats.level(p) * (3000 + rotS * 5000);
    // Zonas finales: la tormenta quita 5-10 por segundo y el camino tiene gente y construcciones:
    // todos salen con más colchón (y nadie con margen negativo)
    if (phase >= 3) margin = Math.max(2000 + rotS * 2000, margin + (3000 + (phase - 3) * 1500) * (0.6 + surv * 0.6));
    // Zonas finales: el borde está lleno de construcciones (hay que romper o rodear para entrar):
    // los que leen bien la partida entran mucho antes
    if (phase >= 4) margin += (2500 + (phase - 4) * 1500) * (0.4 + rotS * 0.4 + surv * 0.4);
    if (le) margin = 1500 + Lead.wit(p) * 2500;                       // (va a saltos: ya cuenta lo que dura cada sitio)
    margin += Gaps.early(p, gp.load);
    margin += Lessons.amount(b, 'late');   // (le pilló la tormenta en otras partidas)
    if (p.teammate) margin += Duo.teamMargin(match, p);
    margin += Foresee.early(match, p, b);
    margin += Situation.read(match, p, Date.now()).safe * (phase >= 3 ? 5000 : 3000);   // (asegurar puesto: llega antes y coge sitio)
    margin += Surge.rotBias(match, p);   // (su plan de surge: rotar pronto para dar a los que entran)   // (el dúo sale a la vez: manda el que va peor)
    b.rot = { key, x: tx, y: ty, x0: tx, y0: ty, margin, by: p.id, seen: !!F, lead: !!le };
    if (board && (!board.rot || board.rot.key !== key || (F && !board.rot.seen)) && (F || !p.teammate || !p.teammate.alive || rotS >= st(p.teammate, 'positioning'))) {
        board.rot = b.rot;
        say(match, p, 'rot', `Rotamos al ${compass(tx - p.x, ty - p.y)}`, Date.now(), 15000);
    }
    return b.rot;
}

// Punto seguro más cercano dentro de la tormenta actual (para salir del azul)
function safePoint(match, p) {
    const s = match.storm;
    const d = hyp(p.x, p.y, s.x, s.y) || 0.001;
    const r = Math.max(0.2, s.radius - 1.2);
    // Zona que se mueve: entrar por el borde de atrás es volver a la tormenta en unos segundos. Va hacia
    // donde va a estar la zona (su sitio de la rotación), entrando por el camino más corto
    if (Phase.isMoving(match) && match.phaseState === 'CLOSING') {
        const R = p.brain && p.brain.rot, gx = R ? R.x : s.targetX, gy = R ? R.y : s.targetY;
        const out = clamp((d - s.radius) / 3);            // (muy fuera: primero, entrar)
        return { x: s.x + (p.x - s.x) / d * r * out + (gx - s.x) * (1 - out), y: s.y + (p.y - s.y) / d * r * out + (gy - s.y) * (1 - out) };
    }
    // Si la siguiente zona queda de camino, mejor ir hacia ella
    let tx = s.x + (p.x - s.x) / d * r, ty = s.y + (p.y - s.y) / d * r;
    if (inNextZone(match, s.x, s.y, 1) || Phase.stage(match) >= 4) {
        const k = 0.35;
        tx = tx * (1 - k) + s.targetX * k; ty = ty * (1 - k) + s.targetY * k;
    }
    return { x: tx, y: ty };
}

// Entrada libre a la zona: le corta el paso la construcción de un rival (en las zonas finales,
// su cubo: lo rompe y el otro lo repone) y la tormenta aprieta. Busca por el borde de la zona,
// a los lados, un punto al que pueda ir en línea recta sin construcciones ni obstáculos. Los que
// leen bien la partida lo ven antes (no se ponen a romper) y buscan más a los lados.
function freeEntry(match, p, b, now) {
    const w = p._blockWall;
    if (!w || w.static || Builds.isMine(w, p) || now - (p._blockLast || 0) > 400) return b.entry && now < b.entry.until && hyp(p.x, p.y, b.entry.x, b.entry.y) > 0.4 ? b.entry : null;
    const smart = (st(p, 'positioning') + st(p, 'survival')) / 2;
    if (now - (p._blockSince || now) < (250 + (1 - smart) * 1500) * (Phase.isMoving(match) && match.phaseState === 'CLOSING' ? 0.5 : 1)) return null;
    if (b.entry && now < b.entry.until && hyp(p.x, p.y, b.entry.x, b.entry.y) > 0.4) return b.entry;
    const s = match.storm;
    const pz = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
    const base = Math.atan2(p.y - s.y, p.x - s.x);
    const r = Math.max(0.3, s.radius - 0.7);
    // (zona que se mueve: rodea la construcción hacia delante, no a lo largo del borde de atrás)
    const T = Phase.isMoving(match) && match.phaseState === 'CLOSING' && b.rot && hyp(p.x, p.y, b.rot.x, b.rot.y) > 0.6 ? b.rot : null;
    const free = (x, y) => World.walkLine(p.x, p.y, x, y) && !Builds.segmentHit(match, p.x, p.y, pz + 1.0, x, y, pz + 1.0, now);
    const steps = [0.25, -0.25, 0.5, -0.5, 0.8, -0.8, 1.2, -1.2].slice(0, 4 + Math.round(smart * 4));
    for (const da of steps) {
        const a = base + da * Math.min(1, 6 / Math.max(1, r));     // (en zonas pequeñas, ángulos más abiertos)
        let x = s.x + Math.cos(a) * r, y = s.y + Math.sin(a) * r;
        if (T) {
            const f = Math.atan2(T.y - p.y, T.x - p.x) + da * 1.25, k = Math.min(1.6, hyp(p.x, p.y, T.x, T.y));
            x = p.x + Math.cos(f) * k; y = p.y + Math.sin(f) * k;
        }
        // (si está lejos del borde, un punto intermedio hacia ese lado)
        const d = hyp(p.x, p.y, x, y);
        if (d > 4) { x = p.x + (x - p.x) / d * 4; y = p.y + (y - p.y) / d * 4; }
        if (!free(x, y) || (T && !p.inStorm && hyp(x, y, s.x, s.y) > s.radius - 0.2)) continue;
        b.entry = { x, y, until: now + (T ? 1500 : 2500) };
        if (!b.entrySaid || now - b.entrySaid > 6000) { b.entrySaid = now; b.history.unshift({ t: now, text: 'Construcciones de un rival en medio: entra en la zona por otro lado' }); if (b.history.length > 6) b.history.length = 6; }
        return b.entry;
    }
    return null;
}

// ¿"e" no se ha dado cuenta de que "p" está ahí? Bots: no le tiene en la memoria a la vista.
// Jugador humano: ni le mira (±75°) ni le han dado o ha disparado hace poco (como Human.awareOf).
function unawareOf(e, p, now) {
    if (e.isHuman) {
        if (now - (e.lastDamageTime || 0) < 3000 || now - (e.lastShotTime || 0) < 1500) return false;
        if (typeof e.lookYaw !== 'number') return true;
        const dx = p.x - e.x, dy = p.y - e.y, L = Math.hypot(dx, dy) || 1;
        return (-Math.sin(e.lookYaw) * dx - Math.cos(e.lookYaw) * dy) / L < Math.cos(75 * Math.PI / 180);
    }
    const em = e.brain && e.brain.mem.get(p.id);
    return !em || !memVisible(em, now);
}

// ---------- valoración de peleas ----------
function fightValue(match, p, b, m, c, now) {
    const e = m.ref;
    const pick = st(p, 'fightPick');
    const agr = clamp(st(p, 'aggression') + b.tilt * 0.3);
    const d = hyp(p.x, p.y, m.x, m.y);
    // Ventaja real... vista con los ojos de quien la calcula (los que eligen mal las peleas se equivocan)
    const hisHp = m.hpEst != null ? m.hpEst : 150;
    // (los pros cuentan con su ventaja mecánica: puntería y esquiva por encima del resto)
    const mine = (c.hpT / 200) * 0.5 + weaponQ(p) * 0.25 + st(p, 'aim') * 0.15 + Math.min(1, c.mats / 300) * 0.1
        + (pro(p, 'aim') + pro(p, 'movement')) * 0.1 * (0.5 + pick * 0.5);
    const his = (hisHp / 200) * 0.5 + weaponQ(e) * 0.25 + (0.4 + pick * ((e.ovr || 60) / 100 - 0.4)) * 0.15 + Math.min(1, Read.matsOf(match, p, e) / 300) * 0.1;
    let adv = mine - his + m.noise * (1 - pick) * 0.35;
    // Cazador: un pro sabe lo que vale cada uno; contra uno mucho peor que él, va a por él sin dudar
    const hunt = pro(p, 'fightPick') * 0.5 + pro(p, 'aim') * 0.3 + pro(p, 'build') * 0.2;
    const gapLvl = mechOf(p) - clamp((e.ovr || 60) / 100 + m.noise * 0.1);
    if (hunt > 0 && gapLvl > 0) adv += hunt * gapLvl * 0.9;
    // Tercear: el rival ya está peleando con otro (lo ves u oyes)
    const busyWith = (m.fighting && m.fighting !== p) || (m.heardFight && now - m.heardFight.t < 2500);
    let third = busyWith ? 0.12 + pick * 0.35 + (p.style === 'smartAggro' ? 0.1 : 0) : 0;
    // Al final, los listos no entran a tercear mientras los dos siguen enteros: esperan a que se
    // quiten vida y entran a por el que queda tocado
    const lateGame = match.alivePlayers.length <= 14 || Phase.stage(match) >= 4;
    if (busyWith && lateGame && pick > 0.5 && d > 5) third += hisHp > 120 ? -(0.12 + (pick - 0.5) * 0.5) : 0.1 + pick * 0.15;
    third += ThirdParty.worth(p, b, e, d);
    // Más gente cerca de él: riesgo de que me terceen a mí
    let crowd = 0;
    for (const o of b.mem.values()) if (o !== m && hyp(o.x, o.y, m.x, m.y) < 7) crowd++;
    // Tipo de torneo: en una final casi no hay agresividad "porque sí" (pero una kill fácil se
    // coge); en un open, el que va a por la high kill win busca peleas
    const mind = b.mind || {};
    const easy = e.isKnocked || hisHp < 90 || busyWith || adv > 0.15 || (memVisible(m, now) && e.isHealing);
    let agrW = 0.55, crowdK = 1, distK = 1, bonus = 0;
    if (mind.type === 'closed') { if (!easy) { agrW = 0.25; bonus = -0.18; } crowdK = 1.4; }
    else if (mind.highKill) { bonus = 0.2 + Math.min(0.15, mind.edge * 0.1); crowdK = 0.5; distK = 0.5; }
    else bonus = 0.04;
    // Spot disputado (early, el rival en su spot): el que va preparado sabe qué hacer. Con arma y
    // el otro aún sin ella, a por él; sin arma, primero lootea (no pelea a pico); y si el otro ya va
    // armado y él no, se aparta al otro lado del spot. El que no, entra o se va casi al azar
    let contest = 0;
    if (Phase.stage(match) <= 1 && p.spot && inZone(p, m.x, m.y)) {
        const prep = st(p, 'preparation'), myGun = hasGun(p), hisGun = hasGun(e);
        contest = myGun && !hisGun ? prep * 0.45 : !myGun ? -prep * 0.5 : myGun && hisGun ? (adv > 0 ? prep * 0.15 : -prep * 0.2) : 0;
        contest += (rnd() - 0.5) * (1 - prep) * 0.4;
        if (Calm.truce(match, p, b, e, now)) contest = Math.min(0, contest) - 0.7;   // (se han repartido el spot: cada uno a lo suyo)
    }
    const surv = st(p, 'survival');
    // Open: al que se encierra a campear (suele ser de los flojos) se le va a buscar
    if (mind.type !== 'closed' && (e.isBoxed || (e.isHuman && Builds.enclosure(match, e).walls >= 3))) bonus += 0.1 + agr * 0.12 + (e.isHuman ? 0.08 : 0);
    let v = -0.45 + contest + agr * agrW + bonus + adv * (0.35 + pick * 0.9) + third - crowd * (0.06 + pick * 0.14) * crowdK - (d / 20) * 0.35 * distK;
    // Instinto de supervivencia: con mucha gente viva, una pelea que no hace falta es regalar
    // puestos (y más en un lobby cerrado, donde la colocación vale mucho). Los que sobreviven y
    // leen bien la partida lo tienen más claro; una kill fácil se coge igual
    const aliveK = clamp((match.alivePlayers.length - 4) / Math.max(6, match.participants.length - 4));
    const survS = st(p, 'survival');
    // Peleas por puntos: los que leen bien la partida echan la cuenta de verdad (lo que da la baja
    // frente a los puntos de colocación que se juegan si sale mal, con sus opciones de ganarla) en
    // vez de ir "a ojo"; los demás, solo el instinto
    const head = clamp(pro(p, 'fightPick') * 0.6 + pro(p, 'preparation') * 0.4);
    if (!easy) v -= aliveK * (0.16 + survS * 0.2 + pick * 0.06) * (mind.type === 'closed' ? 1.4 : 0.8) * (1 - head * 0.6);
    v += pointsEV(match, adv, easy) * head * 0.45 + Respawn.fight(match, p, e, easy, now, adv);
    // Con poca vida no se busca una pelea: primero curarse (rematar a uno casi muerto, sí)
    // Sentido común con la zona (desde la fase 2): no seguir a un rival hacia donde la tormenta va
    // a llegar antes de poder volver (ir, pelear un rato y volver a la zona). Rematar al lado, sí
    if (Phase.stage(match) >= 2 && !e.isKnocked) {
        const back = (d + hyp(m.x, m.y, match.storm.targetX, match.storm.targetY)) / WALK * 1000 + 8000;
        const tE = stormEdgeTime(match, m.x, m.y, now);
        if (tE < back) v -= (0.25 + survS * 0.35) * (tE < back * 0.5 ? 1.6 : 1) * (Phase.stage(match) >= 4 ? 1.4 : 1);
    }
    const careV = LowHp.care(p);
    if (careV > 0 && !LowHp.finishable(p, e)) v -= careV * 0.75;
    // Sin materiales contra uno que construye: no se acepta la pelea (una kill fácil, sí)
    v -= NoMats.fightPenalty(p, e, easy, d);
    // Torneo importante: solo se cogen las peleas regaladas (derribado, casi muerto, desprevenido
    // de cerca, tocado por otro); el resto, no (y menos cuanto más avanzada la partida)
    const cau = caution(match, p);
    const free = e.isKnocked || hisHp < 60 || (busyWith && hisHp < 100) || (memVisible(m, now) && d < 6 && unawareOf(e, p, now));
    // Con el nivel que hay en los torneos, buscar pelea casi nunca renta (ai/Calm.js); un regalo, sí
    const pz = Calm.peace(match, p, now);
    v -= pz * (free ? 0.08 : easy ? 0.2 : 0.34);
    if (cau && !free) v -= cau * (0.45 + Math.max(0, Phase.stage(match) - 1) * 0.08);
    if (!free) v -= Lessons.amount(b, 'fight');   // (perdió peleas así en otras partidas)
    // Grands (lobby cerrada): en las primeras zonas casi nadie entra a pelear de verdad (se juega a
    // colocación y a dar balas); solo kills fáciles. Los agresivos, algo menos
    if (match.lobbyType === 'closed' && Phase.stage(match) <= 3 && !free && !e.isKnocked) v -= (0.8 - Phase.stage(match) * 0.08) * (1 - agr * 0.6);   // (el que recibe balas se tapa y se va; el que las da se retira si le contestan)
    if (cau && busyWith && hisHp > 110) v -= cau * 0.3;           // (no se entra a tercear a dos enteros)
    // El surge se juega dando balas desde la caja (TAG), no metiéndose en peleas
    v += c.ptsBias * (c.ptsBias > 0 ? 0.35 : 0.22) * (1 - cau * 0.5) + Math.max(0, c.surge) * 0.35 * (1 - cau * 0.7) - Math.max(0, -c.surge) * 0.2 * (1 + cau);
    // Supervivencia realista: los bots con buen survival y macro no se matan dentro de la tormenta
    v -= c.rotUrgency * (0.65 + surv * 0.65 - agr * 0.20);
    if (c.inStorm) v -= 0.55 * (0.6 + surv * 0.7);
    if (match.isStackedLobby) v -= 0.06 * pick;
    if (m.by === 'intuición') v -= 0.35;
    if (e.isKnocked) v += 0.3;
    // Reboot oído: el que rebootea está quieto y el que vuelve sale sin escudo ni armas
    // (cuanto más cerca y más lee la partida, más le vale ir; los prudentes se lo piensan)
    const rb = m.reboot && now - m.reboot.t < (m.reboot.done ? 12000 : 5000) ? m.reboot : null;
    if (rb) v += (0.15 + pick * 0.3 + agr * 0.15) * Math.max(0, 1 - d / 30) * (rb.done ? 1.15 : 1) * (1 - cau * 0.5);
    if (memVisible(m, now) && e.isHealing) v += 0.15 * pick;
    // Le pilla desprevenido (de espaldas, picando, abriendo un cofre...): disparos gratis
    if (memVisible(m, now) && d < 9 && !e.isKnocked && unawareOf(e, p, now)) {
        v += (0.18 + pick * 0.22 + agr * 0.1) * (1 - d / 12) + (e.isFarming || e.isOpeningChest ? 0.08 : 0);
    }
    // Armas según la distancia: solo con escopeta contra uno con fusil, acercarse a campo abierto
    // sale caro; al revés, a distancia se le gana
    const myAR = !!p.inventory.rifle, hisAR = !!LongGun.held(e), hisSG = !!Loot.gunOf(e, 'SHOTGUN');
    if (d > 3) {
        if (!myAR && hisAR) v -= 0.12 + pick * 0.22;
        else if (myAR && !hisAR && hisSG) v += 0.06 + pick * 0.12;
    }
    // Altura: desde arriba se pelea mucho mejor (los que se posicionan bien lo valoran más)
    const dz = (typeof p.z === 'number' && typeof e.z === 'number') ? p.z - e.z : 0;
    const posS = st(p, 'positioning');
    if (dz > 3) v += 0.06 + posS * 0.14;
    else if (dz < -3) v -= 0.05 + posS * 0.12;
    // Balas: sin munición no hay pelea; recargando, mejor no empezar una de cerca
    const am = myAmmo(p, now, d);
    if (!hasGun(p) || !am.ok) v -= 1.2;
    else if (!am.ready && d < 8) v -= 0.2 + pick * 0.2;
    // Castigar: el rival está recargando (lo ve o lo oye de cerca) → ventana para empujar
    const punish = m.reloading && now - (m.seenT || 0) < 1500 && d < 10 && !e.isKnocked;
    if (punish) v += 0.12 + pick * 0.28 + agr * 0.08;
    // Cuántos tiene encima: otros rivales a la vista cerca de él (no el objetivo) → le pueden
    // pillar en medio. Los que eligen bien las peleas lo leen mucho mejor
    let nearMe = 0;
    for (const o of b.mem.values()) if (o !== m && memVisible(o, now) && !o.ref.isKnocked && hyp(o.x, o.y, p.x, p.y) < 9) nearMe++;
    v -= nearMe * (0.07 + pick * 0.16);
    // Dúos: contar efectivos (2 contra 1 se empuja; 1 contra 2 se lo piensa)
    let numbers = 0;
    if (p.team != null) {
        const up = (q) => q && q.alive && !q.isKnocked && !q.pendingDeath;
        const mine = 1 + (up(p.teammate) && hyp(p.teammate.x, p.teammate.y, p.x, p.y) < 12 ? 1 : 0);
        const hisN = 1 + (up(e.teammate) && hyp(e.teammate.x, e.teammate.y, e.x, e.y) < 12 ? 1 : 0);
        numbers = mine - hisN;
        v += numbers * (0.12 + pick * 0.16);
        v += Duo.fightAdjust(match, p, b, e, easy, pick);   // solo o con el compañero lejos: se lo piensa
    }
    return { v, adv, third: busyWith, d, nearMe, numbers, punish, reloading: !am.ready };
}

// Cuenta de puntos de una pelea (-1..1): opciones de ganarla × puntos por baja, menos opciones de
// perderla × los puntos de colocación que sumaría sobreviviendo (lo que va de su puesto ahora a la
// mitad de los que quedan, con lo que cuesta llegar ahí). Con la puntuación del torneo
function pointsEV(match, adv, easy) {
    const sc = match.scoring;
    if (!sc || !sc.placements) return 0;
    const alive = match.alivePlayers.length;
    const left = match.reload ? unitsLeft(match) : match.teamsInMatch ? Math.ceil(alive / 2) : alive;
    const P = (r) => sc.placements[r] || 0;
    const atStake = Math.max(0, P(Math.max(1, Math.ceil(left / 2))) - P(left)) * 0.6;
    const pWin = clamp(0.5 + adv * 1.5 + (easy ? 0.15 : 0), 0.08, 0.92);
    return clamp((pWin * (sc.kill || 0) - (1 - pWin) * atStake) / 6, -1, 1);
}

// Nivel mecánico real del jugador 0..1 (puntería, construcción, movimiento y reflejos)
function mechOf(p) {
    return (rawSt(p, 'aim') + rawSt(p, 'build') + rawSt(p, 'movement') + rawSt(p, 'reflexes')) / 4;
}

// Munición propia: ok = tiene con qué disparar (cargador o reserva); ready = puede disparar ya (a esa distancia:
// con el otro lejos, la escopeta no cuenta)
function myAmmo(p, now, d = 0) {
    const a = p._ammo || {}, res = p.ammoReserve || {};
    let ok = false, ready = false;
    for (const s of ['rifle', 'shotgun']) {
        if (!p.inventory[s]) continue;
        const t = p.inventory[s].type;
        const mag = a[t] == null ? 1 : a[t];
        if (mag > 0 || (res[LongGun.ammoOf(t)] || 0) > 0) ok = true;
        if (mag > 0 && !((a[t + '_r'] || 0) > now) && (t !== 'SHOTGUN' || !p.inventory.rifle || d < Mags.sgReach(p))) ready = true;
    }
    return { ok, ready };
}

// ---------- decisión ----------
export function think(match, p, now) {
    const b = brainOf(p);
    const s = match.storm, phase = Phase.stage(match);
    Surge.plan(match, p, b, now);   // (plan de surge de esta fase, antes de planear la rotación)

    // Tilt: baja con el tiempo (más rápido cuanto más compostura); sube al perder vida a lo tonto
    const hpS = p.hp + p.shield, hpT = hpS + (p.extraShield || 0);   // (hpS: lo que se puede curar; el extra de Reload, no)
    const comp = st(p, 'composure');
    const compP = pro(p, 'composure');
    if (hpT < b.lastHpT - 25) b.tilt = clamp(b.tilt + (b.lastHpT - hpT) / 400 * (1.2 - comp) * (1 - compP * 0.7));
    b.lastHpT = hpT;
    b.tilt = clamp(b.tilt - 0.0012 * (0.4 + comp));
    if (p.kills > (b.kills || 0)) { b.kills = p.kills; b.tilt = clamp(b.tilt - 0.25); }

    const shotNow = p.lastThreat && now - (p.lastThreatTime || 0) < 300 && b.reactedShot !== p.lastThreatTime;
    if (now < b.nextThink && !shotNow && !(b.goal && b.goal.done)) return;
    if (shotNow) b.reactedShot = p.lastThreatTime;
    const gs = (st(p, 'perception') + st(p, 'fightPick') + comp) / 3;
    const gsP = (pro(p, 'perception') + pro(p, 'fightPick') + compP) / 3;
    b.nextThink = now + 300 + (1 - gs) * 260 - gsP * 130 + rnd() * 120 * (1 - gsP * 0.6);

    // --- contexto ---
    const maxHP = p.getMaxPossibleHealth();
    const heals = healCount(p);
    const mats = p.totalMaterials;
    const inStorm = hyp(p.x, p.y, s.x, s.y) > s.radius;
    const rot = phase >= 1 ? planRotation(match, p, b) : null;
    const tCatch = stormEdgeTime(match, p.x, p.y, now);
    const eta = rot ? hyp(p.x, p.y, rot.x, rot.y) / WALK * 1000 * Foresee.detour(match, p) : 0;
    const safeAtRot = rot ? rot.ahead || stormEdgeTime(match, rot.x, rot.y, now) === Infinity : true;
    const slack = Math.min(tCatch, (rot && !safeAtRot) ? stormEdgeTime(match, rot.x, rot.y, now) : Infinity) - eta * (phase >= 3 ? 1.3 : 1.1);

    // Percepción natural del cambio de zona: los humanos no se giran al mismo milisegundo exacto
    if (b._lastSeenPhase !== phase) {
        b._lastSeenPhase = phase;
        // Retardo humano orgánico: 1.5 a 6.5s según percepción y game sense, desincronizado con su semilla única
        const pPer = st(p, 'perception'), pGs = st(p, 'gameSense');
        const reactDelay = 1500 + (1 - pPer * 0.6 - pGs * 0.4) * 4000 + (b.seedC * 2000);
        b._phaseNoticeTime = (match.lastPhaseChange || now) + reactDelay;
    }
    const noticedZone = now >= (b._phaseNoticeTime || 0);

    // Urgencia de rotación orgánica: si hay mucho tiempo de sobra (>25s) y no está en tormenta, rotUrgency no se dispara de golpe
    const rawSlack = slack - (rot ? rot.margin : 0);
    let rotUrgency = 0;
    if (rot) {
        if (inStorm) {
            rotUrgency = 1.0;
        } else if (!noticedZone && rawSlack > 12000) {
            rotUrgency = 0;
        } else if (rawSlack < 18000) {
            rotUrgency = clamp(1 - rawSlack / 18000);
        }
    }
    // Rotando con prisa, no se le pasa de golpe al pisar la raya de la zona (se quedaba ahí mismo picando, le volvía a
    // entrar la prisa...): sigue hacia dentro unos segundos
    if (rot && b.goal && b.goal.type === 'ROTATE' && !b.goal.done && b.rotU && b.rotU.key === rot.key) rotUrgency = Math.max(rotUrgency, b.rotU.v * Math.exp(-(now - b.rotU.t) / 5000));
    b.rotU = rot ? { key: rot.key, v: rotUrgency, t: now } : null;
    const c = { phase, hpT, maxHP, heals, mats, inStorm, rot, rotUrgency, slack, tCatch, ptsBias: pointsBias(match, p), surge: surgeNeed(match, p) };
    // Dónde está respecto al corte y cuánto arriesga por ello (ai/Surge.js; también lo leen LowHp y Targets)
    const sgSit = Surge.situation(match, p, now);
    c.sgBand = sgSit.band; c.sgRisk = sgSit.risk;
    if (!b.mind) b.mind = mindset(match, p);
    c.mind = b.mind;
    b.ctx = c;

    // Enemigos que conoce
    let nearest = null, nd = Infinity, visibleN = 0, nearN = 0;   // (nearN: a la vista y como para cambiarle los planes)
    for (const m of b.mem.values()) {
        const d = hyp(p.x, p.y, m.x, m.y);
        if (memVisible(m, now)) { visibleN++; if (d < 7) nearN++; }
        if (d < nd && m.by !== 'intuición') { nd = d; nearest = m; }
    }
    c.nearest = nearest; c.nearestD = nd;

    const opts = [];
    // (el que se acaba de descartar por no llevarle a nada, no: ai/Awake.js)
    const dry = Awake.dry(p, b, now);
    const add = (type, score, extra) => { if (!Awake.skipped(b, type, now)) opts.push({ type, score: type === 'SURGE_POS' ? score - dry : score, ...extra }); };
    const pos = st(p, 'positioning'), res = st(p, 'resources'), surv = st(p, 'survival');

    // Dúos: compañero derribado o muerto (reboot)
    const mate = p.teammate;
    if (mate && mate.alive && mate.isKnocked) {
        const danger = nearest && nd < 6 && memVisible(nearest, now) ? 1 : 0;
        add('REVIVE', 1.1 - danger * (0.3 + 0.4 * comp) - Duo.reviveRisk(match, p, b, now) * (0.35 + st(p, 'gameSense') * 0.35 + Respawn.reviveOff(match, p) * 0.4) + (Duo.sync(p) - 0.5) * 0.3, { x: mate.x, y: mate.y, why: danger ? 'Compañero derribado, aunque hay un rival cerca' : 'Compañero derribado: hay que levantarle' });
        say(match, mate, 'knocked', 'Me han tumbado, ¡levántame!', now, 12000);
    } else {
        // Eliminado: su tarjeta y la furgoneta, si sale a cuenta (ai/Reboot.js)
        const rb = mate && Reboot.plan(match, p, b, { hpT, nearest, nd, sync: Duo.sync(p) }, now);
        if (rb) add('REBOOT', rb.score, { x: rb.x, y: rb.y, why: rb.why });
    }

    // Tormenta
    if (inStorm && !(rot && rot.ahead)) {   // (cogiendo sitio donde va a llegar la zona, con vida de sobra: no vuelve)
        const sp = safePoint(match, p);
        add('STORM', 1.3 + (hyp(p.x, p.y, s.x, s.y) - s.radius) * 0.04 + (p.hp < 50 ? 0.3 : 0), { x: sp.x, y: sp.y, why: `Está en la tormenta (−${s.dmgConfig || 1} por segundo)` });
    } else if (b.goal && b.goal.type === 'STORM' && !b.goal.done && s.radius > 1.5 && hyp(p.x, p.y, s.x, s.y) > s.radius - 0.6) {
        // (acaba de pisar el borde: se mete del todo antes de ponerse a otra cosa)
        const sp = safePoint(match, p);
        add('STORM', 0.95, { x: sp.x, y: sp.y, why: 'Se mete bien dentro de la zona' });
    }

    // Rotar
    if (rot) {
        const dRot = hyp(p.x, p.y, rot.x, rot.y);
        const held = b.goal && b.goal.type === 'HOLD' && !b.goal.done;                   // (ya encajado: no se va por moverse un paso)
        const there = dRot < (held ? 1.9 : 1.2) && (phase < 4 || rot.ahead || tCatch > (rot.lead ? Lead.leave(match, p) * (held ? 0.8 : 1) : held ? 2500 : 3500));   // (cerca de su sitio pero con la tormenta encima: aún no ha llegado)
        let sc = there ? 0.05 : 0.08 + rotUrgency * 1.15 + (phase >= 3 ? 0.15 : 0) * (0.5 + pos);
        if (p.style === 'rotator' && !there) sc += 0.15;
        if (rot.seen && !there && rot.by === p.id) sc += Vigia.pull(match, p, now);   // (sabe dónde será la siguiente: se adelanta)
        if (b.mind.type === 'closed' && !there) sc += 0.1; // en una final se rota antes y por dentro
        if (!there) sc += caution(match, p) * (phase >= 3 ? 0.2 : 0.08);   // (y cuanto más importante, antes)
        // Si hay tiempo de sobra (>20s) y el bot no ha notado la zona o está ocupado farmeando/looteando, no cortar abruptamente
        if (!there && !inStorm && rawSlack > 20000 && (b.goal && (b.goal.type === 'FARM' || b.goal.type === 'LOOT'))) {
            sc *= 0.55;
        }
        // (zona que se mueve y el borde de atrás a punto de llegarle: se va ya, esté en lo que esté)
        if (!there && !rot.ahead && Phase.isMoving(match) && match.phaseState === 'CLOSING' && tCatch < 5000) sc += clamp((5000 - tCatch) / 2500) * (0.3 + surv * 0.4);
        const psh = !there ? Priority.push(match, p, rot, now) : 0;
        if (psh) sc += psh * (needyNow(p) ? 0.12 : 0.34);   // (no se queda en la raya: ai/Priority.js)
        const why = rot.wide && psh ? 'Ha llegado pronto: sigue hasta el lado con menos gente' : psh > 0.4 ? 'Se mete más adentro: en la raya se pelea todo el mundo' : rotUrgency > 0.7 ? `La zona cierra pronto: ${Math.max(0, Math.round(slack / 1000))} s de margen`
            : rot.ahead ? 'Va bien de vida: se adelanta a la zona para coger sitio'
            : `Quiere posicionarse ${(p.style === 'rotator' || pos > 0.65) ? 'pronto y por dentro' : 'en su lado de la zona'}`;
        add('ROTATE', sc, { x: rot.x, y: rot.y, why });
        // Ya en su sitio: aguantar (encerrado y vigilando), nunca quedarse plantado al aire
        const closed = b.mind.type === 'closed';
        const holdSafe = !rot.ahead && stormEdgeTime(match, rot.x, rot.y, now) > (rot.lead ? Lead.leave(match, p) : 6000 + (phase >= 5 ? 4000 : 0)) * (held ? 0.65 : 1);
        if (there && rot.ahead) add('HOLD', 0.75, { x: rot.x, y: rot.y, why: 'Ha cogido sitio antes que nadie: espera a que llegue la zona' });
        if (there && holdSafe && phase >= (closed ? 1 : 2)) add('HOLD', (rot.lead ? 0.5 : 0.32) + pos * 0.15 + (closed ? 0.1 : 0) - (!closed && phase < 3 ? 0.1 : 0) + caution(match, p) * 0.15, { x: rot.x, y: rot.y, why: 'Ya está en su posición: se encierra y vigila' });
    }

    // Lootear (primero su spot; luego cofres que vea cerca si va justo de loot)
    const lootQ = weaponQ(p);
    const bringBack = Respawn.wantsChest(match, p, now);   // (Reload, dúos: abrir cofres le trae antes al compañero)
    // (se lootea en cualquier fase: al que le falta algo le vale un cofre a mano también en mid y en late; ai/Early.js)
    const lack = Early.short(p), needy = !hasGun(p) || lack > 0.2 && !(p.surgeStatus === 'BELOW' && c.surge > 0.5 && p.inventory.rifle);   // (con el surge quitándole vida, lo que hace falta son balas)
    const moreLoot = phase <= 1 && (Early.lacking(p) || Early.onRoute(match, p)) || needy || !!bringBack;
    if (!hasGun(p) || moreLoot || lootQ < (p.spot2 && phase <= 1 ? 0.9 : 0.75)) {   // (con dos spots hay loot de sobra: apura más)
        const early = phase <= 1;
        let best = null, bestToll = 0, bd = early ? (moreLoot ? 22 : 16) : !hasGun(p) ? 18 : needy ? 7 + lack * 9 + (match.reload ? 3 : 0) : 6;
        // Vida que está dispuesto a dejarse en la tormenta por un cofre: solo si le hace falta, y nunca hasta quedarse tocado
        const spend = needy ? Math.min((hpT - 75) * 0.45, 12 + lack * 45 + (hasGun(p) ? 0 : 20) + (1 - surv) * 10) : 0;
        const pz = typeof p.z === 'number' ? p.z : null;
        // Preparación: el que se sabe el spot conoce todos sus cofres y la escalera para llegar a los
        // de otra planta; el que no, solo va a los que ve o tiene muy cerca
        const prep = st(p, 'preparation');
        // (el que toca según su ruta: ai/Early.js; y si está en una casa, los de esa casa los mira todos)
        const nxt = early ? Early.next(match, p, b, now) : null, cur = b.goal && b.goal.type === 'LOOT' ? b.goal.chest : null;
        const home = pz != null && World.ready ? World.buildingAt(p.x, p.y) : null;
        const own = early ? Calm.side(match, p) : null;                          // (spot repartido: los del vecino, solo si se queda corto)
        for (const ch of match.chests) {
            if (ch.opened) continue;
            const d = hyp(p.x, p.y, ch.x, ch.y), plan = ch === nxt || ch === cur || (match.reload && ch === p._landChest);   // (el que buscaba al volver a caer)
            if (d >= bd + 8) continue;
            const same = home && World.buildingAt(ch.x, ch.y) === home;
            if (plan || same) { /* (ya sabe que está ahí) */ }
            else if (needy && !early && d < 4 + prep * 7) { /* (se sabe los cofres del mapa) */ }
            else if (!early || !Early.mine(p, ch)) { if (d > (needy ? 10 : 6) || !World.hasLineOfSight(p.x, p.y, ch.x, ch.y)) continue; }
            else if (d > 3 + prep * 13 && !World.hasLineOfSight(p.x, p.y, ch.x, ch.y)) continue;
            // En la tormenta, o donde le va a pillar: si le hace falta y le cuesta poca vida (al principio hace poco daño)
            const toll = inStorm || phase >= 1 && !inNextZone(match, ch.x, ch.y, 1.0) ? lootToll(match, ch, Early.travel(p, ch), now) : 0;
            if (toll > 0 ? toll > spend : inStorm) continue;
            if (b.badChests && (b.badChests.get(ch) || 0) > now) continue;     // no llegaba: descartado un rato
            if ((ch._badUntil || 0) > now && hyp(p.x, p.y, ch.x, ch.y) < 4) continue;   // (otro piso sin camino desde aquí: a otros tampoco les sale)
            // Dúo: repartirse el spot (los del lado del compañero son suyos) y no ir al que ha pedido él
            // (lo que anda de verdad, por puertas y escaleras; el que no se sabe el sitio sube menos)
            const w = Early.travel(p, ch), dz = pz != null && typeof ch.z === 'number' ? Math.abs(ch.z - pz) : 0;
            // (de camino a la zona: uno que le acerca vale más que otro que le aleja)
            const way = phase >= 1 && ch !== cur ? (hyp(ch.x, ch.y, s.targetX, s.targetY) - hyp(p.x, p.y, s.targetX, s.targetY)) * (0.15 + prep * 0.2) * clamp(1.4 - s.targetRadius / 45) : 0;
            const dc = w + way + (dz > 2.5 && ch !== cur ? (1 - prep) * 1.2 : 0) + Early.bias(b, ch, w, nxt, cur) - (same ? 1 + prep * 2.6 : 0) + (own && ch !== nxt && ch !== cur && !own.has(ch) && Early.mine(p, ch) ? 5 : 0) + Duo.chestCost(match, p, ch, now) + Vigia.chestBias(p, b, ch) + toll * 0.25;   // (y hacia la torre, si va a por ella)
            if (dc >= bd) continue;
            best = ch; bd = dc; bestToll = toll;
        }
        if (best) {
            const greed = (1 - surv) * 0.25; // los que sobreviven mal arriesgan por loot
            // (un cofre que se va a comer la tormenta antes de volver a la zona: no, salvo sin arma)
            const backL = (hyp(p.x, p.y, best.x, best.y) + hyp(best.x, best.y, s.targetX, s.targetY)) / WALK * 1000 + 6000;
            const lootLate = phase >= 2 && hasGun(p) && !needy && stormEdgeTime(match, best.x, best.y, now) < backL ? 0.35 + surv * 0.3 : 0;
            // (en early, con buen loot ya y pocos materiales, prefiere picar a abrir otro cofre;
            // con loot flojo sigue buscándolo)
            const goodLoot = hasGun(p) && lootQ >= 0.6 && mats < 700;
            // (sin curas y tocado: un cofre vale bastante más)
            const noHeals = heals === 0 && hpS < maxHP - 50 ? 0.18 + Heal.iq(p) * 0.2 : 0;
            // (en la tormenta compite con salir de ella: solo gana al que va casi sin nada)
            const wet = inStorm ? 1.2 + (hasGun(p) ? 0 : 0.2) : 0, calm = needy && (early || phase < 4) ? 0.45 : 1;
            if (inStorm) add('LOOT', wet + lack * 0.8 + greed * 0.4 - bestToll / 80, { x: best.x, y: best.y, chest: best, why: `Le falta equipo y el cofre está a mano: se deja ${Math.round(bestToll)} de vida en la tormenta` });
            // Mientras la tormenta haga poco daño no corre a la zona con el equipo a medias: acaba y sale
            if (needy && spend > 0) c.linger = clamp(lack / 0.45, 0.35, 1) * clamp(1.15 - bestToll / spend) * clamp((4 - (match.STORM_CONFIG[match.phaseIndex]?.dmg || 1)) / 2);
            if (!inStorm) add('LOOT', (!hasGun(p) ? 0.95 : 0.25 + (1 - lootQ) * 0.6) + (!early ? lack * 0.45 : 0) - bestToll / 120 + noHeals + (early ? (goodLoot ? 0.02 : 0.25) + Early.want(match, p) : 0) - (goodLoot && !moreLoot ? 0.08 : 0) - rotUrgency * (0.8 - greed) * calm - lootLate, { x: best.x, y: best.y, chest: best, why: !hasGun(p) ? 'No tiene arma' : noHeals ? 'No le quedan curas: busca un cofre' : `Su loot es flojo (${Math.round(lootQ * 100)}%)` });
        }
    }

    // Recolectar
    {
        const m = p.materials, hard = m.stone + m.metal;
        // (en la fase 0, cuando ya ha looteado, aprovecha para llenarse de materiales)
        // Cuánto quiere llevar: más según avanza la partida (el final se juega con muchos
        // materiales) y según lo bien que gestiona los recursos
        // (máximo 500 de cada: 1.500. En early se ponen casi a full; luego se rellenan siempre que pueden)
        const target = Math.min(1480, [1050, 1250, 1350, 1400, 1450, 1450, 1450][Math.max(0, Math.min(6, phase))] * (0.75 + res * 0.35) * (1 + Lessons.amount(b, 'mats')));
        c.matTarget = target;
        // Ya está dentro de la zona que viene, con tiempo y sin nadie encima: es el momento de llenarse, no de seguir dando
        // vueltas ni de encerrarse a mirar. Los que gestionan bien lo aprovechan más
        const settled = phase >= 2 && phase <= 5 && !inStorm && mats < target * 0.75 && tCatch > 16000 && inNextZone(match, p.x, p.y, 0.92) && Thrift.heat(match, p, now) < 0.6;
        c.stock = settled ? clamp((target * 0.75 - mats) / 500) * (0.45 + res * 0.55) : 0;
        // Reserva para el final: desde la zona 4 no gasta por debajo de esto salvo que le disparen
        // (tarps, túneles, capas y apoyos "por si acaso" le dejaban sin caja cuando de verdad la
        // necesitaba). En un torneo importante, más
        // (y en la zona 3, los que gestionan bien ya guardan algo: el high del final se paga con esto)
        p._matReserve = Endgame.reserve(phase, caution(match, p), res);   // (ai/Endgame.js)
        const want = mats < target || (phase >= 2 && hard < 150 && mats < target * 1.3);
        const farmFoe = nearest && memVisible(nearest, now) && nd < farmAbortD(p);
        if (want && !inStorm && now >= (b.farmBlock || 0) && !farmFoe) {
            let need = clamp((target - mats) / target) * (0.6 + res * 0.6) + (mats < 100 ? 0.35 : mats < 200 ? 0.2 : mats < 400 && phase >= 2 ? 0.12 : 0);
            // Algo que picar justo al lado (árbol, roca, coche...): aprovecha aunque vaya de camino
            // (yendo escaso, también rotando si la tormenta no aprieta)
            const lowM = mats < target * 0.6;
            if (World.ready && rotUrgency < (lowM ? 0.55 : 0.35) && World.nearestResource(p.x, p.y, lowM ? 1.6 : 1.2)) need += 0.18 + res * 0.12;
            // (de camino, con margen y sin nadie encima, no pasa de largo de lo que tiene a mano: tres golpes son 80 de material)
            if (phase >= 2 && phase <= 5 && lowM && slack > 9000 && tCatch > 14000 && Thrift.heat(match, p, now) < 0.5 && World.nearestResource(p.x, p.y, 1.6)) need += 0.15 + res * 0.25;
            // Al final se pica menos, pero se pica: con poco material no se juega una zona final (y
            // nada si la tormenta está al llegar)
            let lateFarm = phase >= 5 ? (mats < 400 ? 0 : 0.1) : phase >= 4 ? (mats < 400 ? 0 : 0.04) : 0;
            const stormSoon = tCatch < 20000 ? 0.45 : 0;
            // Con un rival cerca se lo piensa (con materiales para taparse mientras pica, algo menos)
            const coverOk = mats >= 40;
            let nearPen = (mats < 40 && !(nearest && nd < 5) ? 0.6 : 1) * ((nearest && nd < 8 ? 0.4 : 0) + (nearest && nd < 12 && now - nearest.t < 4000 ? (coverOk ? 0.15 : 0.25) + LowHp.care(p) * 0.4 : 0));
            // Algo que picar al lado donde no le ve nadie (mapa de peligro): aunque haya gente cerca,
            // se rellena (así llegan con materiales al final). Los que se posicionan bien lo ven más
            if (nearPen > 0 && World.ready && (!nearest || nd > 2.5)) {
                const rr = World.nearestResource(p.x, p.y, 2.2);
                if (rr && !Danger.badSpot(p, b, rr.x, rr.y, now) && b.seedA < 0.5 + pos * 0.5) nearPen *= 0.3;
            }
            // Qué material: el que no tenga lleno (ladrillo y metal, para el final)
            const full = (k) => (m[k] || 0) >= p.maxMaterials - 15;
            let wantMat = hard < 150 && phase >= 2 ? (m.stone <= m.metal ? 'stone' : 'metal') : null;
            if (!wantMat && full('wood')) wantMat = m.stone <= m.metal ? 'stone' : 'metal';
            if (wantMat && full(wantMat)) wantMat = ['stone', 'metal', 'wood'].find(k => !full(k)) || null;
            // Mid y late game: se pica mucho más. Lo que se gasta en peleas y rotaciones hay que
            // reponerlo, y sin materiales no se sobrevive a una zona final (caja, capas, tarps).
            // En un torneo importante, aún más; y con poco, aunque haya gente cerca: pica tapado
            const cauM = caution(match, p);
            if (phase >= 2) {
                const short = clamp((target - mats) / target * 2);
                // (zonas 2-3: es cuando se carga para el final; subir y mantener el high son 300-500)
                const stock = phase <= 3 ? 0.12 + res * 0.12 + st(p, 'build') * 0.08 : phase === 4 ? 0.1 + res * 0.1 : mats < 350 ? 0.1 + res * 0.12 : 0;
                need += short * (0.15 + stock + cauM * (phase <= 4 ? 0.3 : 0.2));
                if (mats < 400) nearPen *= 1 - (0.3 + cauM * 0.3) * (mats < 150 ? 1 : 0.6);
                // (con materiales para taparse mientras pica, la gente a lo lejos no le para: en las
                // zonas 3-4 de una final siempre hay alguien a 60-100 m)
                else if (cauM && nd > 4) nearPen *= 1 - cauM * 0.55;
            }
            // Grands: nadie sale de su spot sin materiales para taparse (sin ellos, cualquier
            // encuentro es una muerte); los que se preparan bien, más
            if (match.lobbyType === 'closed' && phase < 2 && mats < 200) need += clamp((200 - mats) / 200) * (0.15 + st(p, 'preparation') * 0.25);
            // Con el arma en la mano y gente en su spot, los primeros materiales van antes que el siguiente cofre: sin
            // ellos no se puede ni tapar (la mitad de los que caían en el spot no llegaba a 30)
            if (phase < 2 && mats < 150 && hasGun(p)) {
                const near = [...b.mem.values()].some(q => q.ref.alive && !q.ref.isKnocked && q.by !== 'intuición' && now - q.t < 20000 && hyp(q.x, q.y, p.x, p.y) < 10);
                need += clamp((150 - mats) / 120) * (0.12 + st(p, 'preparation') * 0.22 + res * 0.1) * (near ? 1.5 : 0.8);
                if (nd > 2.5) nearPen *= 0.5;
            }
            // Vacío, lo primero es rellenar algo, también de camino: rotar o ir a por nadie con 10 materiales es ir vendido
            if (mats < 70 && phase <= 3 && tCatch > 15000 && slack > 5000) need += clamp((70 - mats) / 55) * (0.25 + res * 0.2 + surv * 0.15);
            if (c.stock) { need += c.stock * 0.3; nearPen *= 1 - c.stock * 0.6; }
            add('FARM', need - rotUrgency * (lowM ? (phase >= 2 && phase <= 3 ? 0.5 : 0.6) : 0.85) * (1 - c.stock * 0.7) - lateFarm - stormSoon * (tCatch > 16000 ? 1 - c.stock * 0.6 : 1) - nearPen, { why: `Le faltan materiales (${Math.round(mats)} de ${Math.round(target)})`, want: wantMat });
        }
    }

    // Curarse
    if (heals > 0 && hpS < maxHP - 10) {
        const missing = (maxHP - hpS) / 200;
        const exposed = nearest && nd < 10 && memVisible(nearest, now) ? 1 : 0;
        const sc = missing * 1.25 + (hpT < 100 ? 0.25 : 0) + (p.hp < 50 ? 0.3 : 0) - exposed * (0.15 + res * 0.3) * (mats > 40 ? 0.5 : 1);
        // Reset: nadie a la vista y pelea recién acabada → curarse ya, antes de que llegue otro
        const calm = visibleN === 0 && nd > 8;
        const justFought = now - (p.lastAttackerTime || p.lastThreatTime || 0) < 12000 || now - (p.lastShotTime || 0) < 8000;
        let reset = calm && justFought ? 0.15 + res * 0.2 : 0;
        b.tradeHeal = false;
        // Tras un intercambio de balas, si el otro se esconde, se tapa o se cura, él también se cura
        // (curarse a la vez que el rival: nadie sale perdiendo)
        const tr = b.fire && now - b.fire.last < 8000 && b.fire.by;
        if (tr && tr.alive && now - (p.lastShotTime || 0) < 8000) {
            const tm = b.mem.get(tr.id);
            if (!tm || !memVisible(tm, now) || tr.isHealing || tr.isBoxed) { reset = Math.max(reset, 0.25 + res * 0.25); b.tradeHeal = true; }
        }
        // (acaba de terminar una cura y le sigue faltando: encadena la siguiente, no se va a lootear a medias)
        const chain = now - (p._healEnd || 0) < 1500 ? 0.45 : 0;
        // En la tormenta no se cura (salvo que no llegue: eso lo decide el caso STORM); y con la
        // tormenta a punto de pillarle, primero rotar y luego curarse dentro
        const stormK = inStorm ? (rot && rot.ahead ? (p.hp < 75 && visibleN === 0 ? -0.7 : 0.6) : 1.6) :   // (esperando fuera a la zona, se va curando)
             tCatch < 8000 ? 0.5 : 0;
        // Momento justo: tras bajar a alguien, antes de una rotación larga (ai/Heal.js)
        const ht = Heal.timing(match, p, b, { inStorm, hpT: hpS, maxHP }, now, { visibleN, tCatch, inNext: phase < 0 || inNextZone(match, p.x, p.y) });
        const bRot = inStorm ? 0 : Heal.beforeRotating(p, slack, rotUrgency, hpS);
        const mend = Priority.mend(match, p, c, inNextZone(match, p.x, p.y), nearest && memVisible(nearest, now) ? nd : Infinity, now);
        add('HEAL', sc + bRot + mend + reset + chain + ht.bonus - stormK + LowHp.care(p) * 0.55 - (now < (b.healBlock || 0) ? 0.8 * (1 - LowHp.care(p) * 0.6) : 0), { why: bRot > 0.3 ? `Va tocado y le da tiempo: se cura antes de rotar (${Math.round(hpS)}/${Math.round(maxHP)})` : ht.why && !reset ? `${ht.why} (${Math.round(hpS)}/${Math.round(maxHP)})` : reset && b.tradeHeal ? `Intercambio de balas: se cura mientras el rival se tapa (${Math.round(hpS)}/${Math.round(maxHP)})` : reset ? `Pelea acabada: se cura antes de que llegue nadie (${Math.round(hpS)}/${Math.round(maxHP)})` : `Le falta vida (${Math.round(hpS)}/${Math.round(maxHP)})` });
    }

    // Botín del suelo (lo que suelta un eliminado o sobra de un cofre): ir a por lo que le sirve
    // si está cerca y no hay nadie a la vista. Lo recoge al pasar (Loot.botTick)
    // Sin arma, un arma a mano se coge aunque le estén mirando
    const bare = !p.inventory.rifle && !p.inventory.shotgun;
    if (!inStorm && (visibleN === 0 || bare) && match.floorLoot && match.floorLoot.length && now >= (b.pickBlock || 0)) {
        let bestIt = null, bv = 0;
        const res2 = p.ammoReserve || {};
        const pz = typeof p.z === 'number' ? p.z : null;
        for (const it of match.floorLoot) {
            const d = hyp(p.x, p.y, it.x, it.y);
            if (d > 5 || (pz != null && it.z != null && Math.abs(it.z - pz) > 3)) continue;
            if (it.loot.type === 'MAT' || !Loot.botWants(p, it.loot)) continue;
            if (phase >= 1 && hyp(it.x, it.y, s.x, s.y) > s.radius - 0.5) continue;
            const l = it.loot;
            let val = LongGun.isGun(l.type) ? (p.inventory[LongGun.slotOf(l.type)] ? 0.5 : 0.8)
                : l.type === 'AMMO' ? ((res2[l.ammo] || 0) < (l.ammo === 'RIFLE' ? 90 : 15) ? 0.55 : 0.18)
                : (hpS < maxHP - 30 || heals < 2 ? 0.5 : 0.3) + (l.type === 'ITEM' ? Heal.wantBonus(p, match, l) : 0);
            if (l.name === 'SHOCKWAVE' || l.name === 'CLOAK') val += 0.1 + res * 0.15 + (phase >= 3 ? 0.1 : 0);   // (la movilidad decide las rotaciones del final)
            if (visibleN && (l.type === 'AMMO' || l.type === 'ITEM' || d > 2.5)) continue;
            val -= d * 0.05;
            if (d < 1) val += bare && l.type !== 'ITEM' && l.type !== 'AMMO' ? 0.8 : now - it.at < 6000 && l.type !== 'AMMO' ? 0.35 : 0;   // (lo que tiene a los pies, antes de irse a otro cofre)
            if (val > bv) { bv = val; bestIt = it; }
        }
        if (bestIt) {
            const l = bestIt.loot;
            const what = l.type === 'AMMO' ? 'munición' : l.type === 'ITEM' ? ((ITEMS[l.name] && ITEMS[l.name].name) || l.name).toLowerCase() : l.type === 'RIFLE' ? 'un fusil mejor' : l.type === 'PISTOL' ? 'una pistola, que le va mejor,' : 'una escopeta mejor';
            add('PICKUP', bv + 0.1 - rotUrgency * 0.8 - (nearest && nd < 8 ? 0.3 : 0), { x: bestIt.x, y: bestIt.y, item: bestIt, why: `Recoge ${what} del suelo` });
        }
    }

    // Peleas con lo que conoce
    ThirdParty.watch(match, p, b, now);   // (peleas ajenas: cuándo entrar, ai/ThirdParty.js)
    let bestFight = null;
    for (const m of b.mem.values()) {
        if (m.ref.isKnocked && p.team == null) continue;
        const f = fightValue(match, p, b, m, c, now);
        // Cara a cara: si se están viendo de cerca nadie se queda mirando; cuanto más dura, más
        // obligado está a resolverlo (pelear o irse)
        if (memVisible(m, now) && f.d < 5.5 && !m.ref.isKnocked) {
            if (!m.faceSince) m.faceSince = now;
            const em = m.ref.brain && m.ref.brain.mem.get(p.id);
            const mutual = em && memVisible(em, now);
            // (en una final, verse de cerca no obliga a pelear: se tapa y se separa)
            f.v += (Math.min(1, (now - m.faceSince) / 2500) * (0.3 + st(p, 'aggression') * 0.25) + (mutual ? 0.12 : 0) + (1 - f.d / 5.5) * 0.2) * (1 - Math.max(caution(match, p) * 0.75, Calm.peace(match, p, now) * 0.6));
        } else m.faceSince = 0;
        // Ya en la pelea o le están disparando: devolver fuego (salir corriendo cuesta)
        const engaged = (b.goal && b.goal.target === m.ref && (b.goal.type === 'FIGHT' || b.goal.type === 'THIRD')) || (p.lastThreat === m.ref && now - (p.lastThreatTime || 0) < 2500);
        // Le acaba de meter una ráfaga fuerte: seguir pegándose con él a pecho descubierto sale caro
        const burstV = p.lastThreat === m.ref && Edits.tooHurtToPeek(p, m.ref, now) ? 0.35 + st(p, 'fightPick') * 0.25 - st(p, 'aggression') * 0.15 : 0;
        const v = f.v + (engaged ? 0.3 * (f.d < 3 ? 1 : 1 - caution(match, p) * 0.6) : 0) + (board(match, p, m.ref) ? 0.08 + Duo.sync(p) * 0.25 : 0) - burstV + Situation.prize(match, p, m.ref);
        if (!bestFight || v > bestFight.v) bestFight = { m, v, f, engaged };
    }
    if (bestFight) {
        const { m, v, f } = bestFight;
        const type = memVisible(m, now) || f.d < 4 ? (f.third ? 'THIRD' : 'FIGHT') : 'CHASE';
        const rbW = m.reboot && now - m.reboot.t < 12000;
        const why = rbW ? (m.reboot.done ? `Ha oído el reboot: ${m.ref.nombre} vuelve sin escudo, va a por ellos` : `Ha oído un reboot: ${m.ref.nombre} está quieto en la furgoneta`)
            : f.third ? `${m.ref.nombre} está peleando con otro: oportunidad de tercear`
            : f.punish ? `${m.ref.nombre} está recargando: empuja`
            : f.numbers > 0 ? `Van 2 contra 1 contra ${m.ref.nombre}: empujan`
            : bestFight.engaged ? `${m.ref.nombre} le está disparando` : f.adv > 0.08 ? `Cree que tiene ventaja sobre ${m.ref.nombre}` : (st(p, 'aggression') > 0.65 ? `Va a por ${m.ref.nombre} (estilo agresivo)` : `Pelea con ${m.ref.nombre}`);
        const cauF = caution(match, p);
        add(type, type === 'CHASE' ? v - (b.mind.highKill ? 0.08 : 0.2) - cauF * 0.35 - Situation.read(match, p, now).safe * 0.3 : v, { target: m.ref, x: m.x, y: m.y, why: b.mind.highKill && !f.third && !bestFight.engaged ? `Busca la high kill win: va a por ${m.ref.nombre}` : why });
        // Retirarse si la pelea pinta mal y le están dando
        const pk = st(p, 'fightPick');
        const pzD = Calm.peace(match, p, now), hisL = Read.lifeOf(p, m.ref);
        // Va perdiendo el intercambio y aún tiene con qué taparse: se va ahora, no cuando ya le queda un tiro
        const behind = bestFight.engaged && !m.ref.isKnocked && mats >= 30 && Phase.stage(match) <= 3 ? clamp((hisL - hpT - 25) / 70) * (0.12 + pk * 0.22 + pzD * 0.22) : 0;
        const losing = -f.adv * (0.4 + pk * 0.8) + (Phase.stage(match) <= 3 ? 0.35 * clamp((115 - hpT) / 45) : hpT < 80 ? 0.35 : 0) + behind + (bestFight.engaged ? 0.1 + pzD * 0.12 : -0.4)
            + f.nearMe * (0.1 + pk * 0.2) - f.numbers * (0.15 + pk * 0.15) + (f.reloading && f.d < 5 ? 0.1 + pk * 0.15 : 0);
        const dWhy = f.nearMe >= 1 ? `Tiene ${f.nearMe + 1} rivales encima: sale de ahí`
            : f.numbers < 0 ? `Están 1 contra 2: se retira` : `La pelea con ${m.ref.nombre} pinta mal (${Math.round(hpT)} de vida)`;
        const aliveD = clamp((match.alivePlayers.length - 4) / Math.max(6, match.participants.length - 4));
        add('DISENGAGE', losing - st(p, 'aggression') * 0.35 * (1 - pzD * 0.5) + (inStorm ? -0.5 : 0) + (b.mind.type === 'closed' ? 0.1 : 0) + aliveD * (0.08 + st(p, 'survival') * 0.12) + cauF * 0.25
            + NoMats.level(p) * (Read.matsOf(match, p, m.ref) >= 100 ? 0.3 : 0.1) * NoMats.sense(p), { target: m.ref, why: NoMats.level(p) > 0.5 && Read.matsOf(match, p, m.ref) >= 100 ? `Sin materiales contra ${m.ref.nombre}: se retira de cobertura en cobertura` : dWhy });
        // Surge: dar alguna bala sin comprometerse
        if (c.surge > 0.15 && memVisible(m, now) && p.inventory.rifle && f.d < rangeOf('RIFLE') * 0.92 && now > b.tagCd) {
            // (en un torneo importante, tagear es cosa del que está por debajo del corte: el que va
            // salvado no regala su posición)
            add('TAG', c.surge * 0.95 + 0.1 + cauF * (p.surgeStatus === 'BELOW' ? 0.25 : -0.2) - (hpT < 100 ? 0.25 * (1 - c.sgRisk) : 0), { target: m.ref, x: m.x, y: m.y, why: p.surgeStatus === 'BELOW' ? `Está por debajo del surge (${p.surgeDiff}): necesita daño` : 'Se acerca un storm surge: va dando balas para no quedarse atrás' });
        }
    }

    Siege.goals(match, p, b, c, add, now, siegeEyes(match, now));   // meterse en el cubo de uno (ai/Siege.js)
    // En pleno boxfight no se va a otra cosa (ni a por un cofre ni a rotar con tiempo de sobra)
    const bfT = !inStorm && slack > 3000 ? Boxfight.busy(p, now) : null;
    if (bfT) add('FIGHT', 1.45, { target: bfT, x: bfT.x, y: bfT.y, why: `Está en un boxfight con ${bfT.nombre}` });
    // Se cruza con alguien de cerca: pelea de verdad o se aparta (ai/Choice.js)
    Choice.meet(match, p, b, c, add, now, {
        visible: (m) => memVisible(m, now), unaware: (e) => unawareOf(e, p, now), value: (m) => fightValue(match, p, b, m, c, now),
        peace: Calm.peace(match, p, now), caution: caution(match, p), crowd: clamp((match.alivePlayers.length - 4) / Math.max(6, match.participants.length - 4))
    });

    // Surge: ponerse alto (una montaña con un cubo y una rampa, o una torre en llano) y dar balas
    // desde arriba. Lo prefieren los que se posicionan bien; los demás van a dar balas a pie (TAG)
    if (c.surge > 0.25 && p.inventory.rifle && !inStorm && phase >= 1 && rotUrgency < 0.65 && hpT >= 90 * (1 - c.sgRisk * 0.85) && mats >= 120) {
        const zoneOk = (x, y) => hyp(x, y, s.x, s.y) < s.radius - 1 && (phase < 2 || inNextZone(match, x, y, 1.0));
        if (!b.perch || (now > b.perch.until && !p._surgePerch) || !zoneOk(b.perch.x, b.perch.y)) {
            const hg = World.findHighGround(p.x, p.y, 4 + pos * 3, 2, zoneOk);
            b.perch = hg ? { x: hg.x, y: hg.y, hill: true, until: now + 15000 } : { x: p.x, y: p.y, hill: false, until: now + 15000 };
        }
        let foes = 0;
        for (const m of b.mem.values()) if (m.by !== 'intuición' && hyp(p.x, p.y, m.x, m.y) < 15) foes++;
        if (foes && zoneOk(b.perch.x, b.perch.y)) {
            add('SURGE_POS', c.surge * 0.75 + pos * 0.25 + (b.perch.hill ? 0.1 : 0) - rotUrgency * 0.6 - (nearest && nd < 3 ? 0.3 : 0), {
                x: b.perch.x, y: b.perch.y,
                why: b.perch.hill ? 'Viene un surge: sube a lo alto y se hace un cubo para dar balas desde arriba' : 'Viene un surge: se hace una torre para dar daño desde arriba'
            });
        }
    }

    // Condición de Victoria: Búsqueda activa de High Ground en late game (fase 4+, zonas móviles o <= 8 vivos)
    // (el que va bien va a por el high, lo pelea y lo recupera: ai/High.js)
    const high = High.goals(match, p, b, c, add, now, (x, y) => inNextZone(match, x, y, 0.95), (x, y) => stormEdgeTime(match, x, y, now), Siege.mood(match, p, b, now, (x, y) => inNextZone(match, x, y, 0.95)));
    const isLateGame = !high && phase >= 4 || !high && (match.alivePlayers && match.alivePlayers.length <= 8);
    if (isLateGame && !inStorm && mats >= 70 && rotUrgency < 0.6 && hasGun(p)) {
        const zoneOk = (x, y) => inNextZone(match, x, y, 0.9);
        const myZ = typeof p.z === 'number' ? p.z : (World.ready ? World.heightAt(p.x, p.y) : 0);
        if (World.ready) {
            const hg = World.findHighGround(p.x, p.y, 6 + pos * 4, 2.5, zoneOk);
            const highVal = 0.58 + pos * 0.35 + (b.mind.type === 'closed' ? 0.2 : 0) + (p.style === 'rotator' || p.style === 'fragger' ? 0.15 : 0);
            const edgeHere = stormEdgeTime(match, p.x, p.y, now);
            const hgOk = hg && stormEdgeTime(match, hg.x, hg.y, now) > hyp(p.x, p.y, hg.x, hg.y) / WALK * 1000 + 9000;
            if (hgOk && hg.z > myZ + 1.8) {
                add('ROTATE', highVal, { x: hg.x, y: hg.y, why: 'Busca ganar la altura (High Ground) para asegurar la victoria en late game' });
            } else if (myZ > (World.heightAt(p.x, p.y) + 2.5) && edgeHere > 9000 + (myZ - World.heightAt(p.x, p.y)) * 400) {
                add('HOLD', highVal + 0.12, { x: p.x, y: p.y, why: 'Mantiene la altura dominante (High Ground) en late game' });
            }
        }
    }

    // Dúos: no separarse mucho
    if (mate && mate.alive && !mate.isKnocked && !inStorm) {
        const dm = hyp(p.x, p.y, mate.x, mate.y);
        if (dm > 7) add('REGROUP', 0.2 + Math.min(0.5, (dm - 7) / 25), { x: mate.x, y: mate.y, why: `Se ha separado de ${mate.nombre} (${Math.round(dm * 8)} m)` });
    }
    Duo.goals(match, p, b, c, add, now);   // IGL, ayudar, cubrir, órdenes del jugador (ai/Duo.js)
    // Surge: torre en su spot, visita a un spot con gente, peleas que oye, entrada de la zona y
    // curas que dejó (ai/Surge.js)
    Surge.goals(match, p, b, c, add, now, (x, y) => (phase < 0 || hyp(x, y, s.x, s.y) < s.radius - 1) && (phase < 2 || inNextZone(match, x, y, 1.0)));
    Ambush.goals(match, p, b, c, add, now);       // (esperar tapado a los que tienen que entrar: ai/Ambush.js)
    ThirdParty.goals(match, p, b, c, add, now);   // (esperar a que se gasten: ai/ThirdParty.js)
    Vigia.goals(match, p, b, c, add, now);   // (leer un Vigía de tormentas: ai/Vigia.js)
    add('IDLE', 0.02, { why: 'Nada mejor que hacer' });
    // Encuentro de cerca que ha decidido no pelear (closeCall): se aparta de cobertura en cobertura
    const av = b.avoid;
    // (en las últimas zonas, apartarse es seguir hacia su sitio, no dar la vuelta)
    if (av && !(Phase.stage(match) >= 4 && rot && hyp(p.x, p.y, rot.x, rot.y) > 0.8) && now < av.until && av.e.alive && !av.e.isKnocked) {
        const am = b.mem.get(av.e.id);
        if (am && hyp(p.x, p.y, am.x, am.y) < 9) add('DISENGAGE', 0.75 + st(p, 'survival') * 0.25 - st(p, 'aggression') * 0.2 - c.rotUrgency * 0.3, { target: av.e, why: `Se cruza con ${av.e.nombre} de cerca: no le compensa la pelea, se aparta` });
    }
    // Grands: con fusil, curas y unos mats, el loot y el farmeo de más dejan paso al plan de surge
    if (match.lobbyType === 'closed' && c.surge > 0.3 && p.inventory.rifle && heals > 0 && mats >= 150)
        for (const o of opts) if (o.type === 'LOOT' || o.type === 'FARM') o.score -= c.surge * (0.25 + st(p, 'gameSense') * 0.25);
    Duo.filter(match, p, b, opts, c, now);
    Early.filter(match, p, b, opts, c, now);   // (primero el loot: el surge y la torre, contados)
    if (match.reload) Respawn.filter(match, p, b, opts, c, now);   // (compañero esperando para volver)
    Ambush.filter(b, opts, (m) => memVisible(m, now));
    Choice.after(p, opts, c, now, visibleN);
    if (c.stock) for (const o of opts) if (o.type === 'ROTATE') o.score -= c.stock * 0.4;   // (ya está dentro: el sitio perfecto puede esperar a que lleve con qué defenderlo)
    if (c.linger) for (const o of opts) if (o.type === 'ROTATE' || o.type === 'STORM') o.score -= c.linger * (o.type === 'STORM' ? 0.35 : 0.65);
    // Sin con qué taparse no se va a buscar a nadie (salvo que el surge le esté quitando vida)
    if (mats < 90 && phase <= 3 && !(c.surge > 0.5 && p.surgeStatus === 'BELOW')) {
        const k = clamp((90 - mats) / 70) * (0.25 + NoMats.sense(p) * 0.4);
        for (const o of opts) if (o.type === 'RAID' || o.type === 'STALK' || o.type === 'AMBUSH' || o.type === 'SURGE_POS' || o.type === 'CHASE') o.score -= k;
    }
    Mist.filter(match, p, b, opts, now);
    Endgame.filter(match, p, b, opts, c, now, Siege.mood(match, p, b, now, siegeEyes(match, now).inNext));   // guardar para el final y jugar por el puesto
    Heal.filter(match, p, b, opts, c, now, { visibleN, nd, sync: p.teammate ? Duo.sync(p) : 0 });

    // Errores humanos: ruido en la valoración (más con poco game sense o con tilt) y apego a lo que ya hacía
    // (el error de cálculo dura unos segundos, no cambia en cada vistazo; y lo que acaba de empezar no lo deja por
    // una diferencia pequeña, salvo que haya pasado algo: le disparan, aparece alguien, le coge la tormenta)
    const noise = (0.04 + (1 - gs) * 0.2) * (1 - gsP * 0.8) + b.tilt * 0.15;
    const NZ = b.nz || (b.nz = {}), keep = Math.exp(-Math.min(8000, now - (NZ.t || 0)) / 3000), fresh = Math.sqrt(1 - keep * keep);
    NZ.t = now;
    const g0 = b.goal, calm0 = g0 && !g0.done && !shotNow && !inStorm && nearN <= (b.seenN || 0);
    b.seenN = nearN;
    const stick = calm0 ? 0.22 * clamp(1 - (now - g0.since) / 5000) + 0.2 * clamp(1.4 - (now - g0.since) / 1200) : 0;
    let best = null;
    for (const o of opts) {
        if (NZ[o.type + '@'] !== now) { NZ[o.type + '@'] = now; NZ[o.type] = (NZ[o.type] || 0) * keep + gauss() * fresh; }
        o.score += NZ[o.type] * noise;
        // (pelear, tercear y perseguir al mismo rival es la misma pelea: no salta de una a otra)
        const FAM = { FIGHT: 1, THIRD: 1, CHASE: 1 };
        if (b.goal && o.target === b.goal.target && (o.type === b.goal.type || (FAM[o.type] && FAM[b.goal.type]))) o.score += 0.12 + stick;
        if (!best || o.score > best.score) best = o;
    }
    setGoal(match, p, b, best, now);
    p._edgeRun = phase >= 4 && tCatch < 6000 && (best.type === 'ROTATE' || best.type === 'STORM' || best.type === 'PAIR');   // (la tormenta le pisa los talones)
    if (Mist.think(match, p, b, now)) b.swCd = Math.max(b.swCd || 0, now + 1500);   // bruma de bolsillo (ai/Mist.js)
    maybeShockwave(match, p, b, now);
}

// ---------- onda de choque ----------
// Se usa para algo concreto: salir de la tormenta cuando andando no llega (o llega muy tocado),
// llegar a tiempo a la zona, escapar de una pelea perdida o, los agresivos, entrar a una pelea
// (sobre todo a tercear). Los que gestionan bien los recursos guardan una para rotar.
function maybeShockwave(match, p, b, now) {
    if (!p.hasItem('SHOCKWAVE') || p.isShockwaving || p.isHealing || p.isOpeningChest || p.isReviving || p.isRebooting || p.isKnocked) return;
    if (now < (b.swCd || 0)) return;
    const g = b.goal, c = b.ctx, s = match.storm;
    if (!g || !c) return;
    const count = ['slot3', 'slot4', 'slot5'].reduce((n, k) => n + (p.inventory[k] && p.inventory[k].key === 'SHOCKWAVE' ? p.inventory[k].count : 0), 0);
    const res = st(p, 'resources'), agr = clamp(st(p, 'aggression') + b.tilt * 0.3), rotS = st(p, 'positioning');
    const inSafe = (x, y, k = 1) => hyp(x, y, s.x, s.y) <= s.radius * k - 0.3;
    const enemyNear = (x, y, r, except) => { for (const m of b.mem.values()) if (m.ref !== except && m.by !== 'intuición' && hyp(m.x, m.y, x, y) < r) return true; return false; };
    let to = null, why = '', check = null, mode = 'escape', spread = 40;
    // Casos de dúo y de pelea con cabeza (ai/Shock.js): seguir al compañero, sacar al derribado,
    // separar a un rival de su compañero, romper una caja
    const eyes = { enemyNear, edge: (x, y) => stormEdgeTime(match, x, y, now), inNext: (x, y) => inNextZone(match, x, y, 0.95) };
    const sp = Shock.special(match, p, b, c, now, enemyNear, inSafe) || Shock.toHigh(match, p, b, c, now, eyes) || (g.type === 'ROTATE' && Shock.travel(match, p, b, c, now, count, eyes));
    if (sp) ({ to, why, check, mode, spread } = sp);
    else if (g.type === 'STORM') {
        // ¿Llega andando? daño por segundo × segundos hasta el borde seguro
        const dEdge = hyp(p.x, p.y, s.x, s.y) - s.radius;
        const dmgWalking = dEdge / WALK * (s.dmgConfig || 1);
        if (dEdge > (Phase.stage(match) >= 5 ? 1.3 : 2) && (p.hp - dmgWalking < 35 || dEdge > 5)) {
            const d = hyp(p.x, p.y, s.x, s.y) || 1;
            to = { x: s.x + (p.x - s.x) / d * Math.max(0, s.radius - 1.5), y: s.y + (p.y - s.y) / d * Math.max(0, s.radius - 1.5) };
            why = 'salir de la tormenta';
            check = (l) => hyp(l.x, l.y, s.x, s.y) - s.radius < dEdge - 2; // tiene que ganar terreno de verdad
        }
    } else if (g.type === 'ROTATE' && c.rot) {
        const dRot = hyp(p.x, p.y, c.rot.x, c.rot.y);
        // Con prisa y lejos; si solo le queda una, se la guarda salvo que vaya muy justo
        const wasteful = rnd() < (1 - rotS) * 0.01;
        const late = c.slack < (count >= 2 ? 2500 : -1500) || (res < 0.4 && c.slack < 5000);
        if (dRot > 7 && (late || wasteful) && !(c.slack > -3000 && Endgame.keepShock(match, p, count)) && !Shock.save(match, p, c, count)) {   // (en las zonas finales: Shock.travel)
            to = c.rot; why = 'llegar a tiempo a la zona';
            check = (l) => !enemyNear(l.x, l.y, 4) && (inSafe(l.x, l.y) || match.phaseState === 'WAITING');
        }
    } else if (g.type === 'DISENGAGE') {
        const e = g.target;
        if (e && hyp(p.x, p.y, e.x, e.y) < 5 && c.hpT < 130 && Thrift.heat(match, p, now) >= 0.5 && rnd() < 0.5 + st(p, 'survival') * 0.5) {
            const d = hyp(p.x, p.y, e.x, e.y) || 1;
            const ax = (p.x - e.x) / d, ay = (p.y - e.y) / d;
            const zx = s.x - p.x, zy = s.y - p.y, zd = Math.hypot(zx, zy) || 1;
            to = { x: p.x + (ax * 0.7 + zx / zd * 0.3) * 6, y: p.y + (ay * 0.7 + zy / zd * 0.3) * 6 };
            why = 'escapar de una pelea perdida';
            const far = Phase.stage(match) >= 4 ? 1.5 : 4;   // (al final hay gente en todas partes: que no caiga encima de nadie)
            check = (l) => inSafe(l.x, l.y) && !enemyNear(l.x, l.y, far);
        }
    } else if ((g.type === 'THIRD' || g.type === 'FIGHT') && g.target && agr > 0.6 && c.hpT >= 140 && (count >= 2 || g.type === 'THIRD')) {
        const e = g.target, d = hyp(p.x, p.y, e.x, e.y);
        if (d > 3.5 && d < 7.5 && p.inventory.shotgun) {
            to = { x: e.x + (p.x - e.x) / d * 1.4, y: e.y + (p.y - e.y) / d * 1.4 };
            why = g.type === 'THIRD' ? 'entrar a tercear' : 'echarse encima del rival'; mode = 'push';
            check = (l) => inSafe(l.x, l.y) && !enemyNear(l.x, l.y, 3, e);
        }
    }
    if (!to) { b.swCd = now + (b.swPos ? 200 : 1200); return; }
    // Aterrizaje con el camino libre (pasado el tramo que rompe, una pared le para)
    const land = mode === 'escape' ? Shock.aimWithMate(match, p, to, check, spread) : Shock.aim(match, p, to, check, spread, mode === 'high');
    if (!land) { b.swCd = now + 1500; return; }
    // ¿A quién se lleva? compañero delante, ningún rival delante si huye... (puede esperar)
    const verdict = Shock.gate(match, p, b, land, mode, now, (t) => say(match, p, 'swwait', t, now, 6000));
    if (verdict === 'wait') { b.swCd = now + 250; return; }
    if (verdict === 'no') { b.swCd = now + 2500; return; }
    if (p.launchShockwave(land, why, match)) {
        b.swCd = now + 3500;
        b.history.unshift({ t: now, text: 'Onda de choque: ' + why });
        if (b.history.length > 6) b.history.length = 6;
        if (why === 'entrar a tercear') say(match, p, 'swin', '¡Entro con onda!', now, 8000);
    }
}

function board(match, p, target) {
    const bd = boardOf(match, p);
    return bd && bd.focus === target && Date.now() - bd.focusT < 4000;
}

function setGoal(match, p, b, g, now) {
    const prev = b.goal;
    const changed = !prev || prev.type !== g.type || prev.target !== g.target;
    b.goal = { ...g, since: changed ? now : prev.since };
    b.thought = GOAL_LABEL[g.type] + (g.target ? ` · ${g.target.nombre}` : '');
    b.why = g.why || '';
    p.intent = INTENT[g.type] || GOAL_LABEL[g.type];
    p.lastDecision = b.thought;
    if (changed) {
        b.history.unshift({ t: now, text: b.thought });
        if (b.history.length > 6) b.history.length = 6;
        if (g.type === 'TAG') { b.tagShots = 3 + Math.floor(rnd() * 5); b.tagUntil = now + 5000 + (g.approach ? 10000 : 0); }
        if (g.type === 'FIGHT' || g.type === 'THIRD') {
            const bd = boardOf(match, p);
            if (bd) { bd.focus = g.target; bd.focusT = now; }
            if (g.type === 'THIRD') say(match, p, 'third', `Terceamos a ${g.target.nombre}`, now, 8000);
            else say(match, p, 'fight' + g.target.id, `Me pego con ${g.target.nombre}`, now, 8000);
        }
        if (g.type === 'HEAL' && p.hp + p.shield + (p.extraShield || 0) < 100) say(match, p, 'low', `Estoy low (${Math.round(p.hp + p.shield + (p.extraShield || 0))}), cúbreme`, now, 10000);
        if (g.type === 'DISENGAGE') say(match, p, 'back', 'Me retiro, no la vamos a ganar', now, 10000);
    }
    if (g.type !== 'FARM') { p.isFarming = false; b.farm = null; }
    // Reanimar y rebootear dejan quieto: al cambiar de plan (o si el compañero muere mientras le
    // levanta) se suelta; si no, se quedaba clavado hasta que le mataban
    if (g.type !== 'REBOOT') p.isRebooting = false;
    if (g.type !== 'REVIVE') p.isReviving = false;
}

// ---------- ejecución por tick ----------
// Devuelve el punto al que moverse ahora ({x, y}) o null para quedarse quieto; fija a quién dispara.
export function act(match, p, now) {
    // Altura (ai/Height.js): tope de torre, asegurarse arriba y no tirarse al vacío
    const b = brainOf(p);
    // Lecciones (ai/Lessons.js): qué está haciendo (por si muere) y qué aprenden los que han caído
    Lessons.snapshot(match, p, b, now);
    Lessons.sweep(match, now);
    Mags.tick(p, b, now);           // recargar cuando toca (ai/Mags.js)
    Nerves.update(match, p, now);   // los de poca compostura, en el final o tocados (ai/Nerves.js)
    if (Mist.lost(p, p.shootTarget, now)) { p.shootTarget = null; p.shootMode = null; }   // (se ha hecho invisible)
    if (b.unstuck && now < b.unstuck.until && hyp(p.x, p.y, b.unstuck.x, b.unstuck.y) > 0.3 && !p.inBus && !p.isFlying) return b.unstuck;
    b.unstuck = null;
    let move = Height.tick(match, p, b, now, lowCover(match, p, b, now, actCore(match, p, now)));
    if (p._ninety) { p.shootTarget = null; p.shootMode = null; }   // (con las piezas en la mano no se dispara)
    move = Peek.act(match, p, b, now, move);   // el ritmo de los asomos (ai/Peek.js)
    move = Edits.hold(match, p, now, move);   // (en su ventana: no se mueve hasta disparar)
    move = NoMats.notSittingDuck(match, p, b, now, move);
    Mist.hold(match, p, b, now);
    Prefire.tick(match, p, b, now);   // le espera apuntando a donde va a salir (ai/Prefire.js)
    Look.tick(match, p, b, now);   // vistazos atrás, esquinas y tejados (ai/Look.js)
    Awake.tick(match, p, b, now);   // nadie se queda plantado (ai/Awake.js)
    Bush.tick(match, p, b, now);   // escondido en un arbusto, o buscando al que se ha metido en uno (ai/Bush.js)
    Doors.tick(match, p, b, now);   // y la puerta que acaba de cruzar, ¿la cierra? (ai/Doors.js)
    if (Mist.lost(p, p.shootTarget, now)) { p.shootTarget = null; p.shootMode = null; }   // (pase lo que pase, a uno invisible no le apunta)
    return watchdog(match, p, b, now, move);
}

// Vigilante de atascos: si lleva un rato sin acercarse a donde quiere ir (una pared que no sabe
// rodear, un cofre al que no llega, una construcción en medio...) y no está quieto a propósito
// (curándose, picando, encajado, disparando, aguantando...), se da cuenta: deja ese plan (el
// cofre lo descarta un rato), suelta lo que estaba construyendo o editando, se aparta a un
// sitio libre y vuelve a pensar. Pasa a todos: nadie se queda "tonto" para siempre.
const STILL_OK = new Set(['AMBUSH', 'STALK', 'HIGH', 'HOLD', 'HEAL', 'SURGE_POS', 'REVIVE', 'IDLE', 'FIGHT', 'THIRD', 'FOLLOW', 'COVER', 'PAIRBOX', 'PAIR', 'WATCH', 'RAID']);
function watchdog(match, p, b, now, move) {
    const g = b.goal;
    const W = b.wd || (b.wd = { key: null, best: Infinity, t: now });
    // Picando sin sacar nada (no llega al árbol desde donde está, p. ej. encima de su construcción): lo deja
    if (p.isFarming) {
        const mats = p.totalMaterials || 0;
        if (!W.farm || mats > W.farm.m + 1) W.farm = { m: mats, t: now };
        else if (now - W.farm.t > 5000) {
            W.farm = null; p.isFarming = false; b.farm = null;
            if (g && g.type === 'FARM') g.done = true;
            b.farmBlock = now + 8000;
            b.history.unshift({ t: now, text: 'Pica y no saca nada: lo deja' });
            if (b.history.length > 6) b.history.length = 6;
        }
    } else W.farm = null;
    // Pausas de verdad (curarse, picar, abrir un cofre...): el reloj se para. Cosas de un momento
    // (un escalón, una caída corta, un boxfight): no cuentan, pero tampoco borran la cuenta
    const pause = p.isHealing || p.isFarming || p.isOpeningChest || p.isReviving || p.isRebooting || p.vigia
        || p.isKnocked || p.inBus || p.isFlying || (p.waitTime || 0) > 0;
    if (pause) { W.t = now; W.trail = null; W.circSince = 0; return move; }
    // Dando vueltas: en 3,5 s recorre mucho camino sin salir de un círculo pequeño (alrededor de un
    // cofre de otro piso al que no llega, dudando entre dos planes...). Va aparte del objetivo
    // (si cambia de plan a cada momento, la cuenta normal se reinicia y no lo pillaba)
    if (now - (W.trailAt || 0) > 250) {
        W.trailAt = now;
        const T = W.trail || (W.trail = []);
        T.push({ x: p.x, y: p.y, t: now });
        while (T.length && now - T[0].t > 3500) T.shift();
        let len = 0, span = 0;
        for (let i = 1; i < T.length; i++) { len += hyp(T[i].x, T[i].y, T[i - 1].x, T[i - 1].y); span = Math.max(span, hyp(T[i].x, T[i].y, T[0].x, T[0].y)); }
        const circ = T.length >= 12 && len > 2.4 && span < 1.4;
        W.circSince = circ ? (W.circSince || now) : 0;
    }
    if (p.isShockwaving || p._mantle || p._fall || p._bf) return move;
    const tgt = g && typeof g.x === 'number' ? g : move;
    if (!g || (STILL_OK.has(g.type) && !(g.type === 'PAIR' && Pair.behind(p))) || !tgt || (p.isBoxed && g.type !== 'LOOT' && g.type !== 'ROTATE' && g.type !== 'STORM')) {
        W.key = null; return move;
    }
    const key = g.type + ':' + (g.chest ? g.chest.id : (g.target ? g.target.id : Math.round(tgt.x * 2) + ',' + Math.round(tgt.y * 2)));
    // (dentro de una casa, lo que le queda por el camino: subiendo una escalera parece que da vueltas)
    const inL = World.ready ? Early.left(p, tgt.x, tgt.y) : null, d = inL ?? hyp(p.x, p.y, tgt.x, tgt.y);
    if (inL != null) {
        if (W.lk !== key || inL < W.lb - 0.1) { if (W.lk !== key) W.lb = Infinity; W.lk = key; if (inL < W.lb - 0.1) W.lt = now; W.lb = Math.min(W.lb, inL); }
        if (now - (W.lt || 0) < 1500) { W.circSince = 0; W.key = key; W.best = d; W.t = now; W.x = p.x; W.y = p.y; return move; }
    } else if (W.lk) { W.lk = null; W.key = null; }
    // (dando vueltas: eso no es moverse de verdad, cambie o no de plan)
    const circling = W.circSince && now - W.circSince > 1200;
    if (!circling) {
        if (W.key !== key) { W.key = key; W.best = d; W.t = now; W.x = p.x; W.y = p.y; return move; }
        // (se va acercando, o se está moviendo de verdad: todo bien)
        if (d < W.best - 0.25 || hyp(p.x, p.y, W.x, W.y) > 2.5) { W.best = Math.min(W.best, d); W.t = now; W.x = p.x; W.y = p.y; return move; }
        const limit = g.type === 'STORM' ? 2500 : g.type === 'LOOT' && d < 1.5 ? 2000 : 4000;
        if (now - W.t < limit) return move;
    }
    W.circSince = 0;
    W.trail = null;
    // Atascado
    W.key = null;
    b.stuckN = (b.stuckN || 0) + 1;
    if (g.type === 'LOOT' && g.chest) {
        (b.badChests || (b.badChests = new Map())).set(g.chest, now + 60000);
        // En otro piso y sin llegar: ese cofre no se ve "a mano" desde aquí para nadie durante un rato
        const pz = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
        if (typeof g.chest.z === 'number' && Math.abs(g.chest.z - pz) > 2) g.chest._badUntil = now + 90000;
    }
    if (g.type === 'PICKUP') b.pickBlock = now + 6000;
    if (g.type === 'VIGIA') Vigia.giveUp(b, now);
    // Dando vueltas dentro de un edificio (no da con la puerta): sale recto rompiendo la pared
    if (circling && World.ready && World.isIndoor(p.x, p.y) && g.type !== 'LOOT') {
        p._forceOut = { until: now + 5000 };
        p._nav = null; p._enter = null; p._bRoute = null;
        b.history.unshift({ t: now, text: 'No encuentra la salida: rompe la pared' });
        if (b.history.length > 6) b.history.length = 6;
        W.key = null;
        return move;
    }
    g.done = true;
    p._buildGoal = null;
    p._nav = null; p._enter = null; p._bRoute = null;   // (camino nuevo: el que tenía le hacía dar vueltas)
    if (g.type !== 'STORM') { p.isBoxed = false; p.boxTimer = 0; b.coverUntil = 0; }
    // Se aparta a un sitio libre: hacia un lado de donde quería ir (en la tormenta, hacia el centro)
    const s = match.storm;
    const ax = (g.type === 'STORM' ? s.x : tgt.x) - p.x, ay = (g.type === 'STORM' ? s.y : tgt.y) - p.y, L = Math.hypot(ax, ay) || 1;
    const side = rnd() < 0.5 ? 1 : -1, k = 1.5 + rnd() * 1.5;
    let x = p.x + (ax / L) * 0.8 + (-ay / L) * side * k, y = p.y + (ay / L) * 0.8 + (ax / L) * side * k;
    if (World.ready) { const w = World.nearestWalkable(x, y, 3); if (w) { x = w.x; y = w.y; } }
    b.unstuck = { x, y, until: now + 2500 };
    b.nextThink = 0;
    b.history.unshift({ t: now, text: `Se ha quedado atascado (${GOAL_LABEL[g.type] || g.type}): cambia de plan` });
    if (b.history.length > 6) b.history.length = 6;
    return b.unstuck;
}

// Con poca vida, tapado todo el rato: si un rival conocido (visto hace poco, a tiro) le puede dar,
// se encaja y se queda dentro mientras se cura o hasta que el rival se va. No si la tormenta
// aprieta (ahí manda correr) ni para rematar a uno que está casi muerto
function lowCover(match, p, b, now, move) {
    const c = LowHp.care(p);
    if (c < 0.35 || p.inStorm || p.isKnocked || ((p.totalMaterials || 0) < 40 && Builds.enclosure(match, p).walls < 2)) return move;
    const g = b.goal;
    if (g && (g.type === 'STORM' || g.type === 'REVIVE')) return move;
    if (b.ctx && b.ctx.rotUrgency > 0.7) return move;
    let near = null, nd = rangeOf('RIFLE');
    for (const m of b.mem.values()) {
        if (m.by === 'intuición' || !m.ref.alive || m.ref.isKnocked || now - m.t > 5000) continue;
        const d = hyp(p.x, p.y, m.x, m.y);
        if (d < nd) { nd = d; near = m.ref; }
    }
    if (!near || LowHp.finishable(p, near)) { b.lowBoxSince = 0; return move; }
    // Grands, al principio: con un rival más entero pegado (a menos de ~25 m), encajarse a curarse
    // a su lado es que te rompa la caja y te remate. Los que leen bien la pelea se escapan de
    // cobertura en cobertura y se curan lejos (think: b.avoid → DISENGAGE)
    if (match.lobbyType === 'closed' && Phase.stage(match) <= 2 && nd < 3) {
        const myHp = (p.hp || 0) + (p.shield || 0) + (p.extraShield || 0), hisHp = (near.hp || 0) + (near.shield || 0) + (near.extraShield || 0);
        if (hisHp > myHp + 40 && rnd() < 0.3 + st(p, 'fightPick') * 0.35 + st(p, 'survival') * 0.35) {
            if (!b.avoid || b.avoid.e !== near || now > b.avoid.until) b.avoid = { e: near, until: now + 6000 };
            return move;
        }
    }
    if (now < (b.lowBoxOff || 0)) return move;
    if (!p.isBoxed && !Pulse.held(p, 'lowBox', 0.5 + c * 0.6, 1500, now)) return move;          // (los de menos cabeza, a veces no)
    // Sin nada con lo que curarse no se queda encajado para siempre: al rato, se va (de cobertura en cobertura)
    const canHeal = ['slot3', 'slot4', 'slot5'].some(s => p.inventory[s] && p.inventory[s].count > 0 && /HEAL/.test((ITEMS[p.inventory[s].key] || {}).type || ''));
    if (!b.lowBoxSince) b.lowBoxSince = now;
    if (!canHeal && !p.isHealing && now - b.lowBoxSince > 7000) { b.lowBoxSince = 0; b.lowBoxOff = now + 5000; return move; }
    p.isBoxed = true;
    p.boxTimer = Math.max(p.boxTimer || 0, 1500);
    b.coverUntil = Math.max(b.coverUntil || 0, now + 1500);
    if (!b.lowSaid || now - b.lowSaid > 10000) {
        b.lowSaid = now;
        b.history.unshift({ t: now, text: `Poca vida (${Math.round(p.hp + (p.shield || 0) + (p.extraShield || 0))}): se queda tapado (${near.nombre} cerca)` });
        if (b.history.length > 6) b.history.length = 6;
    }
    return p.isHealing ? null : move;
}
// Disciplina de tiro en el final de un torneo importante: no dispara a cualquiera que vea (regala
// su posición, gasta materiales y se mete en peleas que no necesita, que es lo que vaciaba las
// zonas finales). Solo a quien le provoca, al que tiene pegado, si el surge le pide daño, o si
// decide abrir a por uno que pasa (openOnPasser). Las peleas que ha elegido (ya pesadas con la cautela) y
// el tageo por el surge no se tocan
function fireDiscipline(match, p, b, now) {
    const e = p.shootTarget;
    if (!e || Phase.stage(match) < 4 || p.shootMode === 'commit' || p._oppSg === now) return;
    const cau = caution(match, p);
    if (cau < 0.3) return;
    const g = b.goal;
    if (g && (g.type === 'FIGHT' || g.type === 'THIRD' || g.type === 'TAG')) return;
    if (provoked(p, e, now) || p.surgeStatus === 'BELOW') return;
    const d = hyp(p.x, p.y, e.x, e.y);
    if (d < 1 + (1 - cau) * 1.5) return;
    // Al que pasa sin ir a por él: lo mismo que desde la caja (de espaldas, vida, agresividad...)
    if (openOnPasser(match, p, b, e, d, now)) return;
    p.shootTarget = null; p.shootMode = null;
}

const siegeEyes = (match, now) => ({ edge: (x, y) => stormEdgeTime(match, x, y, now), inNext: (x, y) => inNextZone(match, x, y, 0.95) });
function actCore(match, p, now) {
    // (colocarse para salir con la onda del compañero, o detrás del compañero derribado: ai/Shock.js)
    const move = Shock.joinMove(match, p, brainOf(p), now) || actInner(match, p, now);
    const b = brainOf(p);
    Shock.landed(match, p, b, now);
    opportunity(match, p, b, now);
    Siege.tick(match, p, b, now, siegeEyes(match, now));   // al que va tapado: spam, cortarle el túnel, huecos (ai/Siege.js)
    Duo.tick(match, p, b, now);   // dúo: compartir y avisos
    healTick(match, p, b, now);    // curas: vigilar la caja, salpicones (ai/Heal.js)
    fireDiscipline(match, p, b, now);
    Mist.hold(match, p, b, now);   // invisible no se dispara; y a uno invisible, tampoco (ai/Mist.js)
    if (p.shootTarget && p.surgeStatus !== 'BELOW' && !Harass.on(p, now) && Priority.goOn(match, p, b, p.shootTarget, now)) { p.shootTarget = null; p.shootMode = null; }   // (rotando no se para por uno tapado)
    // Le acaban de meter una ráfaga fuerte: no intenta darle (saldría perdiendo); se tapa y espera,
    // salvo que le tenga encima (ahí no hay más remedio que pelear)
    if (p.shootTarget && Edits.tooHurtToPeek(p, p.shootTarget, now) && hyp(p.x, p.y, p.shootTarget.x, p.shootTarget.y) > 1.5) {
        p.shootTarget = null;
        if ((p.totalMaterials || 0) >= 40 && !p.inStorm && !p.isBoxed) {
            p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 1500); b.coverUntil = now + 1500;
            if (!b.hideSaid || now - b.hideSaid > 5000) { b.hideSaid = now; b.history.unshift({ t: now, text: 'Le han dado mucho de golpe: se tapa y no se asoma' }); if (b.history.length > 6) b.history.length = 6; }
        }
    }
    // Boxfight (los que saben construir): casilla pegada a la suya, caja, encerrarle y editar
    const bfMove = p.shootTarget || p._bf ? Boxfight.tick(match, p, b, now) : null;
    if (bfMove) {
        p._push = null; p._buildGoal = null;
        if (p.isBoxed && hyp(p.x, p.y, bfMove.x, bfMove.y) > 0.05) p._centerBox = now + 300;
        moveStyle(match, p, b, now, bfMove);
        return bfMove;
    }
    // Respuesta a sus construcciones: rampeando por encima de él → le rompe la rampa (ai/Counter.js)
    if (p.shootTarget && Counter.tick(match, p, b, p.shootTarget, now)) p.shootTarget = null;
    moveStyle(match, p, b, now, move);
    const fix = patchCover(match, p, b, now);
    if (fix) {
        // Mismo sitio que antes: si lleva un rato sin llegar (algo le corta el paso), lo deja
        const same = p._moveFix && hyp(p._moveFix.x, p._moveFix.y, fix.x, fix.y) < 0.05;
        if (!same) p._moveFixT0 = now;
        if (same && now - (p._moveFixT0 || now) > 1500) { p._moveFix = null; b.patchAt = now + 4000; }
        else { p._moveFix = fix; p._moveFixUntil = now + 500; }
    }
    if (p._moveFix && now < p._moveFixUntil) {
        if (hyp(p.x, p.y, p._moveFix.x, p._moveFix.y) > 0.05) { p._centerBox = now + 300; return p._moveFix; }
        p._moveFix = null;
    } else if (p._moveFix) p._moveFix = null;
    return move;
}

// ---------- huecos en la cobertura ----------
// ¿Qué partes del cuerpo le ve "att" desde sus ojos? Mismos obstáculos que los disparos: el
// terreno, sus construcciones y las del mapa. Puntos: pies, rodillas, pecho, hombros, cabeza (más
// bajos si está agachado), en el centro y a los lados del cuerpo.
const BODY_H = [0.16, 0.57, 0.97, 1.33, BODY.head], BODY_H_CROUCH = [0.16, 0.48, 0.72, 0.88, BODY.headLow];
function exposure(match, p, att, now) {
    const gp = World.heightAt(p.x, p.y), ga = World.heightAt(att.x, att.y);
    const pz = typeof p.z === 'number' ? p.z : gp, az = typeof att.z === 'number' ? att.z : ga;
    const eye = az + BODY.eye;
    const dx = p.x - att.x, dy = p.y - att.y, L = Math.hypot(dx, dy) || 1;
    const ox = -dy / L * 0.04, oy = dx / L * 0.04;          // ±0,3 m a los lados
    const hs = p.crouch ? BODY_H_CROUCH : BODY_H;
    return hs.map(h => {
        for (const k of [0, 1, -1]) {
            const x = p.x + ox * k, y = p.y + oy * k, z = pz + h;
            if (!World.hasLineOfSight(att.x, att.y, x, y, eye - ga, z - gp)) continue;
            if (Builds.segmentHit(match, att.x, att.y, eye, x, y, z, now)) continue;
            if (Builds.mapHit(att.x, att.y, eye, x, y, z)) continue;
            return true;
        }
        return false;
    });
}
const dirOf = (dx, dy) => Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
// Encajado (o aguantando tras sus paredes): mira si por algún sitio se le ve (los pies bajo una
// pared que queda alta en una cuesta, la cabeza por encima de una pared baja o subido a una rampa,
// desde arriba sin techo) y tapa el hueco: pared un piso más abajo, agacharse o pared un piso más
// arriba, o techo. Cuánto lo vigila y lo rápido que lo arregla depende de construcción y posicionamiento.
function patchCover(match, p, b, now) {
    if (p._ninety) return null;   // (subiendo: no se para a tapar huecos)
    if (!World.ready || p.isHuman || now < (b.patchAt || 0)) return;
    const g = b.goal;
    const sheltering = p.isBoxed || (g && (g.type === 'HOLD' || g.type === 'HEAL')) || (b.fire && now - b.fire.last < 2500 && !b.fire.counter);
    if (!sheltering || p._mantle || p._slide || p.isShockwaving || p.isKnocked) return;
    if ((p._edits || []).some(e => e.mode === 'peek')) return; // asomándose a propósito: ese hueco es suyo
    const bs = st(p, 'build'), posS = st(p, 'positioning');
    b.patchAt = now + 140 + (1 - bs) * 420 + rnd() * 120;
    // Contra quién: el que le dispara y los rivales que tiene a la vista cerca
    const atts = [];
    if (p.lastThreat && isFoe(p, p.lastThreat) && now - (p.lastThreatTime || 0) < 3000) atts.push(p.lastThreat);
    for (const m of b.mem.values()) if (memVisible(m, now) && !m.ref.isKnocked && !atts.includes(m.ref) && hyp(p.x, p.y, m.ref.x, m.ref.y) < 10) atts.push(m.ref);
    if (!atts.length) return;
    const mats = p.totalMaterials || 0;
    for (const att of atts.slice(0, 2)) {
        const ex = exposure(match, p, att, now);
        if (!ex.some(Boolean)) continue;
        // Los que construyen y se posicionan bien siempre se dan cuenta; los malos a veces no
        if (rnd() > 0.45 + bs * 0.35 + posS * 0.2) { b.patchAt = now + 900; return; }
        const low = ex[0] || ex[1], mid = ex[2], high = ex[3] || ex[4];
        const pz = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
        const az = typeof att.z === 'number' ? att.z : World.heightAt(att.x, att.y);
        const B = Builds.gridBase(match, p.x, p.y, pz);
        const gx = Builds.tileOf(p.x), gy = Builds.tileOf(p.y), lvl = Builds.bodyLvl(pz, B);
        const dx = att.x - p.x, dy = att.y - p.y;
        const d1 = dirOf(dx, dy), d2 = Math.abs(dx) > Math.abs(dy) ? (dy > 0 ? 2 : 0) : (dx > 0 ? 1 : 3);
        const mat = mats >= 10 ? Builds.pickMat(p, 'box', Phase.stage(match)) : null;
        const tryWall = (L) => {
            if (!mat) return false;
            for (const d of [d1, d2]) if (!Builds.has(match, 'wall', gx, gy, L, d, B) && Builds.place(match, p, 'wall', gx, gy, L, d, mat, B, now)) return true;
            return false;
        };
        let did = null;
        if (az > pz + 2.5 && (high || mid) && mat && !Builds.has(match, 'floor', gx, gy, lvl + 1, 0, B) && !Builds.has(match, 'cone', gx, gy, lvl + 1, 0, B)
            && Builds.place(match, p, 'floor', gx, gy, lvl + 1, 0, mat, B, now)) did = 'techo (le ven desde arriba)';
        else if (mid && tryWall(lvl)) did = 'pared que le faltaba';
        else if ((mid || low) && hyp(p.x, p.y, (gx + 0.5) * Builds.TILE, (gy + 0.5) * Builds.TILE) > 0.07) {
            // No le cabe la pared: está en la raya entre dos casillas → al centro de la suya
            if (!b.patchSaid || now - b.patchSaid > 4000) { b.patchSaid = now; b.history.unshift({ t: now, text: 'Se le veía: se coloca en el centro para cerrar la caja' }); if (b.history.length > 6) b.history.length = 6; }
            b.patchAt = now + 120;
            return { x: (gx + 0.5) * Builds.TILE, y: (gy + 0.5) * Builds.TILE };
        }
        else if (low && !mid && tryWall(lvl - 1)) did = 'hueco de los pies';
        else if (high && !mid) {
            if (!p.crouch && rnd() < 0.5 + posS * 0.5) { p.crouch = true; b.crouchHold = now + 2500; did = 'se agacha (le asomaba la cabeza)'; }
            else if (tryWall(lvl + 1)) did = 'pared encima (le asomaba la cabeza)';
        }
        if (did) {
            p.buildAction = 'Tapa un hueco'; p.buildActionAt = now;
            if (!b.patchSaid || now - b.patchSaid > 4000) { b.patchSaid = now; b.history.unshift({ t: now, text: 'Se le veía: ' + did }); if (b.history.length > 6) b.history.length = 6; }
            return;
        }
    }
}

// ---------- sprint, agacharse y deslizarse ----------
// Cada pocos cientos de ms decide si sprinta (rápido, pero no puede disparar) o va agachado
// (despacio, sin ruido de pasos, más difícil de ver y de acertar si está quieto); y en momentos
// concretos se desliza (acelerón: entrar con escopeta, esquivar balas a campo abierto, bajar una
// cuesta). Trepar lo hace MatchPlayer al encontrarse un obstáculo bajo. Todo según sus stats.
const HURRY = new Set(['STORM', 'DISENGAGE', 'FIGHT', 'THIRD', 'CHASE', 'REVIVE', 'REBOOT']);
const SPRINT_GOALS = new Set(['ROTATE', 'FARM', 'HOLD', 'IDLE', 'TAG', 'SURGE_POS', 'HIGH', 'RAID', 'WATCH', 'PAIRBOX', 'VIGIA', 'STORM', 'DISENGAGE', 'REGROUP', 'REBOOT', 'REVIVE', 'PICKUP', 'CHASE', 'LOOT', 'FOLLOW', 'COVER', 'PAIR']);
// (el siguiente paso puede estar cerca, una esquina o una puerta, y el sitio al que va, lejos)
function goingFar(p, b, g) { const t = g.type === 'ROTATE' && b.rot ? b.rot : g; return typeof t.x === 'number' && hyp(p.x, p.y, t.x, t.y) > 1; }
function moveStyle(match, p, b, now, move) {
    const g = b.goal;
    const mov = st(p, 'movement'), movP = pro(p, 'movement'), posS = st(p, 'positioning');
    const still = !move || hyp(p.x, p.y, move.x, move.y) < 0.15;
    const busy = p.isHealing || p.isBoxed || p.isFarming || p.isReviving || p.isRebooting || p.isOpeningChest || p.isShockwaving || p._mantle;
    if (busy || !g) { p.sprint = false; if (!p.isHealing) p.crouch = false; b.mmAt = Math.min(b.mmAt || 0, now + 60); }   // (en cuanto acaba, sale corriendo)
    // Decisión de postura (cada ~0,5 s; los pros la ajustan más a menudo)
    if (now >= (b.mmAt || 0)) {
        b.mmAt = now + 520 - movP * 200 + rnd() * 160;
        const tgt = g && g.target;
        const dT = tgt ? hyp(p.x, p.y, tgt.x, tgt.y) : Infinity;
        const fire = b.fire && now - b.fire.last < 1800 && !b.fire.counter;
        let sprint = false, crouch = false;
        if (!busy && !still && g) {
            const far = hyp(p.x, p.y, move.x, move.y) > 0.6 || (!g.target && goingFar(p, b, g)) || (g.type === 'PAIR' && p.teammate && hyp(p.x, p.y, p.teammate.x, p.teammate.y) > 1.2);   // (PAIR: sigue el rastro de cerca, pero su compañero está lejos)
            if (far) {
                // (nadie va andando a los sitios: en campo abierto se corre, y más si le pueden ver)
                if (SPRINT_GOALS.has(g.type)) sprint = true;
                else if ((g.type === 'FIGHT' || g.type === 'THIRD') && p.inventory.shotgun && ((dT > 2.4 && dT < 9) || (b.rushUntil && now < b.rushUntil && dT > 0.9))) sprint = true; // cerrar distancia (rush)
            }
            if (fire) sprint = true;                                  // a cubierto, rápido
            // Los que se mueven peor a veces se olvidan de sprintar
            if (sprint && Pulse.held(p, 'walk', (1 - mov) * 0.15, 2500, now)) sprint = false;
            // Acercarse por la espalda a uno desprevenido: agachado (no se le oye)
            const m = tgt && b.mem.get(tgt.id);
            if (m && (g.type === 'FIGHT' || g.type === 'CHASE' || g.type === 'THIRD') && dT < 6 && dT > 1.5 && unawareOf(tgt, p, now) && Pulse.held(p, 'sneak', 0.2 + st(p, 'fightPick') * 0.6, 3500, now)) { crouch = true; sprint = false; }
        } else if (still && !p.isBoxed && g) {
            // Quieto peleando a distancia con fusil, aguantando o curándose a pelo: agachado
            const shootingFar = p.shootTarget && p.inventory.rifle && hyp(p.x, p.y, p.shootTarget.x, p.shootTarget.y) > 3.5;
            const want = shootingFar || g.type === 'HOLD' || g.type === 'SURGE_POS' || (p.isHealing && !p.isBoxed);
            if (want && Pulse.held(p, 'low', 0.25 + posS * 0.45 + movP * 0.2, 2200, now)) crouch = true;
        }
        p.sprint = sprint; p.crouch = crouch;
    }
    if (p.cloakAt && !busy && !still && !p._slide) {   // (invisible, pero los pasos se oyen: andando, y agachado al lado de alguien)
        const q = Mist.quiet(p, b, now);
        if (q) { p.sprint = false; p.crouch = q === 2; }
    }
    if (now < (b.crouchHold || 0) && !p._slide) { p.crouch = true; p.sprint = false; }
    // Sin estamina, corriendo. Si no hay prisa se guarda algo para cuando la haya (el que mejor se mueve, más)
    if (p.sprint && !Stamina.ready(p, p.inStorm || p._zoneRush || (b.fire && now - b.fire.last < 1800) || !g || HURRY.has(g.type) ? 0 : 15 + mov * 25)) p.sprint = false;
    // Sprintando no se dispara: o corre o dispara (huir y salir del azul: correr; si no, disparar)
    if (p.sprint && p.shootTarget) {
        if (g && (g.type === 'DISENGAGE' || g.type === 'STORM' || (b.fire && !b.fire.counter && now - b.fire.last < 1800))) p.shootTarget = null;
        else p.sprint = false;
    }
    // Deslizarse (con su espera entre uno y otro)
    if (p._slide || busy || still || now < (b.slideCd || 0) || !g) return;
    const speed = Math.hypot(p.vx || 0, p.vy || 0) * 20;
    if (speed < 0.56) return;
    let why = null;
    const tgt = g.target, dT = tgt ? hyp(p.x, p.y, tgt.x, tgt.y) : Infinity;
    const vis = tgt && b.mem.get(tgt.id) && memVisible(b.mem.get(tgt.id), now);
    if ((g.type === 'FIGHT' || g.type === 'THIRD') && p.inventory.shotgun && vis && dT > 1.6 && dT < 4) why = 'entrar';
    else if (b.fire && !b.fire.counter && now - b.fire.last < 1500) why = 'esquivar';
    else if ((g.type === 'DISENGAGE' || g.type === 'STORM' || g.type === 'ROTATE') && World.ready) {
        const ux = (p.vx || 0) / (speed / 20), uy = (p.vy || 0) / (speed / 20);
        if (World.heightAt(p.x, p.y) - World.heightAt(p.x + ux * 1.5, p.y + uy * 1.5) > 2) why = 'cuesta';
    }
    b.slideCd = now + 350;
    if (!why) return;
    const chance = why === 'cuesta' ? 0.15 + mov * 0.45 : 0.2 + mov * 0.5 + movP * 0.3;
    if (rnd() > chance) { b.slideCd = now + 1400; return; }
    p._slide = { t0: now, dur: 620 + mov * 260, why };
    p.crouch = false;
    b.slideCd = now + 1800 - movP * 500;
    if (why !== 'cuesta') { b.history.unshift({ t: now, text: why === 'entrar' ? 'Se desliza para entrar con escopeta' : 'Se desliza esquivando balas' }); if (b.history.length > 6) b.history.length = 6; }
}

function actInner(match, p, now) {
    const b = brainOf(p);
    const g = b.goal;
    p.shootTarget = null;
    p.shootMode = null;
    p._holdBox = false;
    if (!g) return null;
    const s = match.storm;
    const safeR = Math.max(0.5, s.radius - 0.8);
    const inZone = (x, y) => hyp(x, y, s.x, s.y) <= safeR;
    // El punto de la zona segura más cercano a (x, y) (el borde que mira hacia allí)
    const toZone = (x, y) => {
        const d = hyp(x, y, s.x, s.y);
        if (d <= safeR) return { x, y };
        const k = Math.max(0, safeR - 0.3) / d;
        return { x: s.x + (x - s.x) * k, y: s.y + (y - s.y) * k };
    };
    // Espera al rival en el borde de la zona (está fuera: tiene que entrar): se encaja y aguanta
    const waitAtEdge = (to) => {
        if (hyp(p.x, p.y, to.x, to.y) > 0.6) return to;
        if ((p.totalMaterials || 0) >= 40 && !p.isHealing) { p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 1500); b.coverUntil = now + 1500; }
        return null;
    };
    const visibleFoe = (e) => { const m = e && b.mem.get(e.id); return m && memVisible(m, now) ? m : null; };

    // Amenaza para Builds: el objetivo (si se le ve) o el enemigo visible más cercano
    let threat = null, td = 10;
    for (const m of b.mem.values()) {
        if (!memVisible(m, now) || m.ref.isKnocked) continue;
        const d = hyp(p.x, p.y, m.ref.x, m.ref.y);
        if (d < td) { td = d; threat = m.ref; }
    }
    if (g.target && visibleFoe(g.target) && !g.target.isKnocked) threat = g.target;
    p._threat = threat;

    // Defensa propia: si le están disparando o tiene a alguien encima, responde aunque haga otra cosa
    const selfDefense = () => {
        const att = p.lastThreat;
        // (a) quien le está disparando; (b) alguien pegado que va a por él (o, si es agresivo, cualquiera muy cerca)
        // (c) se están viendo los dos a media distancia: nadie se queda mirando
        // (en una final no se para a cambiar balas con cualquiera que vea: rotando, se tapa y sigue,
        // y solo responde de cerca o si el surge le pide daño)
        // (y en el final de una partida importante, aún menos: solo de muy cerca, para rematar o
        // por el surge)
        const cau = caution(match, p) * (Phase.stage(match) >= 3 ? 1 : 0.7);
        const em = threat && threat.brain && threat.brain.mem.get(p.id);
        const mutual = em && memVisible(em, now) && td < 4.5 * (1 - cau * 0.75);
        // Últimas zonas, mientras quepan todos: de paso solo se tira al que se le echa encima o al que puede rematar
        const crammed = Phase.stage(match) >= 4 && Phase.roomy(match) && !(((b.ctx && b.ctx.surge) || 0) > 0.3), pass = crammed && (g.type === 'ROTATE' || g.type === 'PAIR') && st(p, 'gameSense') + st(p, 'survival') > 0.7;
        const close = threat && !(pass && td > 0.7 && threat.shootTarget !== p && !LowHp.finishable(p, threat)) && (td < (0.9 + st(p, 'aggression') * 0.9) * (1 - cau * 0.4) || (threat.shootTarget === p && td < 3 * (1 - cau * 0.5)) || mutual) ? threat : null;
        const moving = g.type === 'ROTATE' || g.type === 'VIGIA' || (g.type === 'PAIR' && p._pairGo) || g.type === 'STORM' || g.type === 'FARM' || g.type === 'LOOT';
        const answer = att && (!cau || !moving || hyp(p.x, p.y, att.x, att.y) < 1.5 + (1 - cau) * 7.5 || ((b.ctx && b.ctx.surge) || 0) > 0.35 || LowHp.finishable(p, att));
        let cand = att && now - (p.lastThreatTime || 0) < 2000 && visibleFoe(att) && answer ? att : close;
        // Encuentro de cerca que nadie ha buscado (aún no le dispara) al principio de unas grands:
        // no se lía a tiros por reflejo, lo valora (ver closeCall); si no le compensa, se aparta
        if (cand && cand !== att && (Calm.truce(match, p, b, cand, now) || !closeCall(match, p, b, cand, td, now))) cand = null;
        // Rotando se topan los dos a tiro de escopeta y el otro también le ha visto: aquí no hay "sigo a lo
        // mío"; el que dispara primero suele ganar (los que leen bien la pelea lo saben)
        // (en las últimas zonas, mientras quepan todos, siempre hay alguien a esa distancia: solo si se le echa encima)
        if (!cand && moving && threat && td < (crammed ? 0.9 : 2.2) && em && memVisible(em, now) && hasGun(p) && !Calm.truce(match, p, b, threat, now)) {
            if (!b.meetGun || b.meetGun.id !== threat.id || now > b.meetGun.until) b.meetGun = { id: threat.id, until: now + 3000, yes: rnd() < (0.25 + st(p, 'fightPick') * 0.45 + st(p, 'aggression') * 0.3) * (1 - Calm.peace(match, p, now) * (Phase.stage(match) >= 3 ? 0.8 : 0.35)) };
            if (b.meetGun.yes) cand = threat;
        }
        if (cand && !p.isHealing) { p.shootTarget = cand; p.shootMode = 'defend'; }
    };
    if (p.isBoxed && !p.isHealing && now >= (b.coverUntil || 0) && !['HEAL', 'HOLD', 'DISENGAGE', 'REVIVE'].includes(g.type)) { p.isBoxed = false; p.boxTimer = 0; }
    if (g.type !== 'SURGE_POS') p._surgePerch = 0;

    // Reflejo defensivo: le están dando (o le pasan balas rozando) y está al descubierto → se tapa,
    // haga lo que haga. Todos reaccionan; lo rápido y lo bien que lo hacen depende de sus stats
    const cover = underFire(match, p, b, now, threat);
    if (cover) return cover.move;

    switch (g.type) {
        case 'STORM': {
            selfDefense();
            // No llega andando antes de morir, o ya no queda zona a la que ir (final cerrado): se cura
            // en la tormenta para aguantar más que el rival (useHeal solo usa lo que compense)
            const dEdge = hyp(p.x, p.y, s.x, s.y) - s.radius;
            const dps = s.dmgConfig || 1;
            const noZone = s.radius < 1.2;
            const dies = p.hp - Math.max(0, dEdge) / WALK * dps < 15;
            if ((noZone || dies) && !p.shootTarget && healCount(p) > 0) {
                const known = [...b.mem.values()].filter(m => m.by !== 'intuición').map(m => ({ id: m.ref.id, x: m.x, y: m.y, alive: true }));
                if (p.useHeal(false, s, known) || p.isHealing) return null;
            }
            return freeEntry(match, p, b, now) || Gaps.lane(match, p, b, safePoint(match, p), now);
        }
        case 'ROTATE': {
            selfDefense();
            const r = b.rot || g;
            if (Phase.isMoving(match)) planRotation(match, p, b); // zonas que se mueven: va siguiéndolas
            throughHouse(match, p, b, r, now);
            if (!Mist.passing(p, now) && Danger.letPass(match, p, b, now, (b.ctx && b.ctx.slack) || 0)) return null;
            if (Pair.wait(match, p, b, now, (b.ctx && b.ctx.slack) || 0)) return null;
            { const cw = Cubes.rotate(match, p, b, r, now, (x, y) => stormEdgeTime(match, x, y, now)); if (cw) return cw; }   // de cubo en cubo (ai/Cubes.js)
            rotCover(match, p, b, now);
            // Le aparece alguien cerca: replantea el camino ya, no cuando toque
            if (b.dRoute && threat && td < 3.2 && b.dRoute.near !== threat.id) b.dRoute = { until: 0 };
            if ((b.ctx && b.ctx.rotUrgency > 0.6) || p.inStorm || p._zoneRush) { const fe = freeEntry(match, p, b, now); if (fe) return fe; }
            return coverHop(match, p, b, r, now, inZone) || Gaps.lane(match, p, b, Danger.route(match, p, b, r, now, (b.ctx && b.ctx.rotUrgency) || 0, inZone, threat && td < 3.2 ? threat.id : 0) || { x: r.x, y: r.y }, now);
        }
        case 'PICKUP': {
            selfDefense();
            const it = g.item;
            if (!it || !match.floorLoot.includes(it) || now - g.since > (g.stash ? 20000 : 6000)) {
                if (it && match.floorLoot.includes(it)) b.pickBlock = now + 5000; // no llega: deja de intentarlo
                g.done = true; return null;
            }
            return { x: it.x, y: it.y };
        }
        case 'VIGIA': return Vigia.move(match, p, b, g, now, selfDefense);
        case 'AMBUSH': return Ambush.move(match, p, b, g, now, visibleFoe, (e) => unawareOf(e, p, now), selfDefense);
        case 'STALK': return ThirdParty.move(match, p, b, g, now, selfDefense);
        case 'REGROUP': selfDefense(); return p.teammate ? { x: p.teammate.x, y: p.teammate.y } : null;
        case 'FOLLOW': { selfDefense(); return Duo.followMove(match, p, b, g, now, threat, td); }
        case 'COVER': return Duo.coverMove(match, p, b, g, now, visibleFoe);
        case 'PAIR': selfDefense(); return Pair.move(match, p, b, g, now);
        case 'PAIRBOX': return Duo.pairMove(match, p, b, g, now);
        case 'WATCH': return Duo.watchMove(match, p, b, g, now, visibleFoe);
        case 'IDLE': {
            // Nada mejor que hacer: no plantado a campo abierto. A su sitio de la zona; ya allí,
            // encajado si tiene materiales o, si no, a un refugio cercano (árbol, roca, casa)
            selfDefense();
            const r = b.rot;
            if (r && hyp(p.x, p.y, r.x, r.y) > 1.2 && inZone(r.x, r.y)) return { x: r.x, y: r.y };
            if (p.totalMaterials >= 60 && Phase.stage(match) >= 1) { p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 1500); return null; }
            if (!b.idleCover || now > b.idleCover.until) {
                const c = World.ready ? World.findCover(p.x, p.y, match.storm.x + 3, match.storm.y + 3, 4, inZone) : null;
                b.idleCover = c ? { x: c.x, y: c.y, until: now + 8000 } : { x: p.x, y: p.y, until: now + 4000 };
            }
            return hyp(p.x, p.y, b.idleCover.x, b.idleCover.y) > 0.3 ? b.idleCover : null;
        }
        case 'LOOT': {
            selfDefense();
            { const it = atFeet(match, p, now); if (it) return it; }
            if (!g.chest || g.chest.opened) { g.done = true; return null; }
            return { x: g.chest.x, y: g.chest.y, z: g.chest.z };   // z: en qué planta (cofres dentro de las casas)
        }
        case 'FARM': {
            { const it = !threat && atFeet(match, p, now); if (it) { p.isFarming = false; selfDefense(); return it; } }
            // Un rival a la vista y cerca: deja de picar y lo vuelve a pensar
            if (threat && td < farmAbortD(p)) { g.done = true; p.isFarming = false; b.farmBlock = now + 2500; selfDefense(); return null; }
            return farmMove(match, p, b, g, now, inZone);
        }
        case 'HEAL': return healMove(match, p, b, threat, td, now, inZone);
        case 'REVIVE': {
            const mate = p.teammate;
            if (!mate || !mate.isKnocked) { g.done = true; p.isReviving = false; return null; }
            const d = hyp(p.x, p.y, mate.x, mate.y);
            if (mate.carriedBy != null) { p.isReviving = false; selfDefense(); return d > 1 ? { x: mate.x, y: mate.y } : null; }   // (se lo llevan a cuestas)
            if (d > (Pair.covers(p) ? 0.45 : REVIVE_R)) { p.isReviving = false; selfDefense(); return { x: mate.x, y: mate.y }; }
            // Con un rival cerca, primero se tapa (los buenos); luego reanima
            if (threat && td < 7 && p.totalMaterials >= 40 && Builds.enclosure(match, p).walls < 3 && Pulse.held(p, 'revBox', 0.4 + st(p, 'composure') * 0.6, 4000, now)) {
                p.isBoxed = true; p.boxTimer = 3000;
                return null;
            }
            p.isReviving = true;
            return null;
        }
        case 'REBOOT': return Reboot.move(match, p, b, g, now, threat, td, selfDefense);
        case 'HIGH': {
            selfDefense();
            const e = High.harass(match, p, b, now, (m) => memVisible(m, now));   // (un tiro antes de subir, o callado: ai/High.js)
            if (e && !p.shootTarget && !p.isHealing) { p.shootTarget = e; p.shootMode = 'tag'; }
            return High.move(p, b, now);
        }
        case 'HOLD': return holdMove(match, p, b, threat, td, now, selfDefense);
        case 'TAG': return tagMove(match, p, b, g, now, inZone, visibleFoe);
        case 'RAID': return Surge.raidMove(match, p, b, g, now, visibleFoe, selfDefense);
        case 'SURGE_POS': {
            // (posición elegida por ai/Surge.js: torre en su spot o entrada de la zona)
            if (g.perch && b.perch !== g.perch) { b.perch = g.perch; p._surgePerch = 0; }
            if (hyp(p.x, p.y, g.x, g.y) > 0.6 && !p._surgePerch) { selfDefense(); return { x: g.x, y: g.y }; }
            if (!p._surgePerch) p._surgePerch = now; // ya está: Builds levanta el cubo / la torre
            p.isBoxed = false;
            selfDefense();
            if (!p.shootTarget || p.shootMode === 'tag') {
                // Desde arriba: al más cercano a tiro con la vista despejada, solo para hacer daño (ai/Surge.js)
                const tgt = Surge.pickTag(match, p, b, now, rangeOf('RIFLE'));
                if (tgt) { p.shootTarget = tgt; p.shootMode = p._tagPick.mode || 'tag'; b.noLineSince = 0; }
                // Ve a gente pero ninguno con la línea despejada: no se queda mirando una pared. En el
                // suelo o en un alto, un paso a un lado para buscar ángulo; en una torre, esto lo
                // resuelve Surge (deja de rentar y busca otra posición)
                else if (p._tagPick && p._tagPick.blocked) {
                    if (!b.noLineSince) b.noLineSince = now;
                    const onGround = (p.z ?? 0) - World.heightAt(p.x, p.y) < 1.2;
                    if (onGround && now - b.noLineSince > 1500 - st(p, 'positioning') * 700) {
                        const vis = [...b.mem.values()].find(m => isFoe(p, m.ref) && memVisible(m, now));
                        const sd = Surge.sidestep(p, now, vis && vis.ref);
                        if (inZone(sd.x, sd.y)) { p._visRepos = (p._visRepos || 0) + 1; b.noLineSince = now; return sd; }
                    }
                } else b.noLineSince = 0;
            }
            return null;
        }
        case 'DISENGAGE': return disengageMove(match, p, b, g, threat, td, now, inZone, selfDefense);
        case 'CHASE': {
            const m = b.mem.get(g.target.id);
            if (!m) { g.done = true; return null; }
            if (memVisible(m, now)) { g.done = true; }
            // Va a donde cree que estará (extrapola su carrera), no a donde le vio
            const pp = predictPos(p, m, now);
            if (hyp(p.x, p.y, pp.x, pp.y) < 0.8) { b.mem.delete(g.target.id); g.done = true; return null; }
            selfDefense();
            if (inZone(pp.x, pp.y) || Phase.stage(match) < 1) return pp;
            if (inZone(m.x, m.y)) return { x: m.x, y: m.y };
            // Está fuera de la zona: no se queda parado a campo abierto; va al borde que da a él
            return waitAtEdge(toZone(m.x, m.y));
        }
        case 'FIGHT': case 'THIRD': {
            const sn = p.cloakAt && Mist.sneak(match, p, b, g, now);   // invisible: hasta tenerle encima
            if (sn) return sn;
            const fl = Duo.flank(match, p, b, g, now, visibleFoe);   // dúo: uno rodea (ai/Duo.js)
            if (fl) return fl;
            Siege.raiding(b, g, now);
            const vt = Siege.vertical(match, p, b, g, now);   // está en su cubo encima o debajo (ai/Siege.js)
            if (vt) return vt;
            const ap = Siege.approach(match, p, b, g, now);
            if (ap) return ap;
            return fightMove(match, p, b, g, now, inZone, visibleFoe, toZone);
        }
    }
    return null;
}

// ---------- defensa al recibir disparos ----------
// Devuelve null (sigue con su objetivo) o { move } cuando el reflejo manda este tick.
//  · Con materiales: se encaja (p.isBoxed → Builds levanta las paredes empezando por la que mira
//    al tirador y un techo). Tarda en reaccionar según construcción, reflejos y percepción (pro:
//    ~0,1 s; manco: ~0,7 s); los de poca percepción a veces se equivocan de lado (tapan hacia
//    donde creen que vino el tiro, y con pocos materiales eso les deja vendidos).
//  · Sin materiales: devuelve el fuego si le ve y corre a la cobertura natural más cercana.
//  · Picando, abriendo cofres o curándose a pelo: lo deja.
function underFire(match, p, b, now, threat) {
    if (p.cloakAt && Mist.passing(p, now)) { b.fire = null; return null; }   // (no le ven: que siga)
    const hpT = p.hp + (p.shield || 0) + (p.extraShield || 0);
    if (b.fireHp == null) b.fireHp = hpT;
    const att0 = p.lastThreat && isFoe(p, p.lastThreat) ? p.lastThreat : null;
    const shotAt = att0 && now - (p.lastThreatTime || 0) < 600;
    // Le dan, o (si se entera: percepción) le pasan balas rozando
    let alarm = hpT < b.fireHp - 0.5 && shotAt;
    if (!alarm && shotAt && b.missT !== p.lastThreatTime) { b.missT = p.lastThreatTime; alarm = rnd() < 0.35 + st(p, 'perception') * 0.6; }
    if (alarm) {
        if (!b.fire || now - b.fire.last > 2500) {
            // Evento nuevo: cuándo reacciona y si lee bien de dónde viene
            const bs = st(p, 'build'), rf = st(p, 'reflexes'), per = st(p, 'perception');
            const delay = 60 + Math.pow(1 - bs, 1.2) * 380 + (1 - rf) * 180 + (1 - per) * 120 - pro(p, 'build') * 40 + rnd() * 80;
            const misread = rnd() < (1 - per) * 0.35 && hyp(p.x, p.y, att0.x, att0.y) > 4;
            b.fire = { start: now, at: now + Math.max(40, delay), last: now, by: att0, misread, dmg: 0 };
        }
        b.fire.last = now; b.fire.by = att0; b.fire.dmg += b.fireHp - hpT;
    }
    b.fireHp = hpT;
    const f = b.fire;
    if (!f || now - f.last > 1800 || !f.by || !f.by.alive) return null;
    if (now < f.at) return null;                                   // aún no ha reaccionado
    if (p.isKnocked || p.isShockwaving || p.isReviving || p.isRebooting) return null;
    const att = f.by;
    // Lo que hacía quieto lo deja: picar y abrir cofres; curarse a pelo con algo largo también
    if (p.isFarming) { p.isFarming = false; b.farm = null; if (b.goal && b.goal.type === 'FARM') b.goal.done = true; }
    const mats = p.totalMaterials || 0;
    if (p.isHealing && p.waitTime > 700 && mats < 10 && rnd() < 0.5 + st(p, 'composure') * 0.5) {
        p.isHealing = false; p.activeHealItem = null; p.waitTime = 0; p.speed = p.normalSpeed;
        b.healBlock = now + 2500;
    }
    // ¿Está tapado de él? (una construcción o el terreno en medio)
    const pz = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
    const az = typeof att.z === 'number' ? att.z : World.heightAt(att.x, att.y);
    const covered = Builds.segmentHit(match, p.x, p.y, pz + BODY.eye, att.x, att.y, az + BODY.chest, now) || !World.hasLineOfSight(p.x, p.y, att.x, att.y);
    // Va de cara a por él con escopeta y le tiene encima: mejor seguir disparando
    const pushing = b.goal && (b.goal.type === 'FIGHT' || b.goal.type === 'THIRD') && b.goal.target === att && p.inventory.shotgun && hyp(p.x, p.y, att.x, att.y) < 1.6 && hpT > 90;
    if (pushing) return null;
    // Le ha fallado o le ha dado poco y le ve: muchos devuelven el fuego para quedarse ellos con la
    // ofensiva (agresivos, buenos tiradores y los que leen bien la pelea); si le dan mucho, se tapa
    if (f.counter == null) {
        const mv = b.mem.get(att.id);
        const sees = mv && memVisible(mv, now) && hasGun(p) && myAmmo(p, now).ready;
        // (a pecho descubierto solo si le tiene encima; de lejos se tapa primero y devuelve el
        // fuego desde la caja, editando)
        const light = f.dmg < 35 && hpT > 110 && hyp(p.x, p.y, att.x, att.y) < 3;
        const wantP = st(p, 'aggression') * 0.45 + st(p, 'aim') * 0.3 + st(p, 'fightPick') * 0.25 + pro(p, 'aim') * 0.15 - (light ? 0 : 0.5);
        f.counter = !!(sees && rnd() < wantP);
        if (f.counter) {
            b.nextThink = now; // que lo convierta en pelea
            b.history.unshift({ t: now, text: f.dmg < 1 ? 'Le fallan: devuelve el fuego' : 'Le dan poco: devuelve el fuego' }); if (b.history.length > 6) b.history.length = 6;
        }
    }
    if (f.counter) {
        // Si en el intercambio le empiezan a dar de verdad, ya sí se tapa
        if (f.dmg >= 50 || hpT < 90) f.counter = false;
        else { const mv = b.mem.get(att.id); if (mv && memVisible(mv, now)) { p.shootTarget = att; p.shootMode = 'defend'; } return null; }
    }
    // (caja solo si le da para cerrarla, o ya tiene casi todas las paredes; con 10-30 materiales
    // quedarse "en caja" es quedarse quieto a pecho descubierto)
    const encW = Builds.enclosure(match, p).walls;
    // La zona se le echa encima (final, cerrándose o moviéndose) y va rotando: encajarse ahí es
    // quedarse en la tormenta; sigue rotando y se tapa sobre la marcha (rotCover / túnel)
    const s0 = match.storm, dE = hyp(p.x, p.y, s0.x, s0.y) - s0.radius;
    if (Phase.stage(match) >= 4 && match.phaseState === 'CLOSING' && (dE > -0.9 || p._edgeRun) && b.goal && (b.goal.type === 'ROTATE' || b.goal.type === 'STORM')) {
        if (p.isBoxed && !p.isHealing) { p.isBoxed = false; p.boxTimer = 0; b.coverUntil = 0; }
        return null;
    }
    if ((mats >= 40 || (mats >= 10 && encW >= 2)) && !p.inStorm) {
        if (covered && encW >= 3) return null;
        // Lee mal de dónde vino: Builds tapa primero hacia lo que cree (su recuerdo del tirador)
        if (f.misread && !f.fakeSet) {
            f.fakeSet = true;
            const m = b.mem.get(att.id);
            if (m) { const a = Math.atan2(att.y - p.y, att.x - p.x) + (rnd() < 0.5 ? 1 : -1) * (1.2 + rnd() * 1.2), dd = hyp(p.x, p.y, att.x, att.y); m.x = clamp(p.x + Math.cos(a) * dd, 0, 100); m.y = clamp(p.y + Math.sin(a) * dd, 0, 100); m.t = now; m.err = 3; m.seenT = 0; }
        }
        p.isBoxed = true;
        // Aguanta tapado un rato después del último disparo (los que sobreviven bien, más)
        const hold = 1500 + st(p, 'survival') * 1800;
        p.boxTimer = Math.max(p.boxTimer || 0, hold);
        b.coverUntil = Math.max(b.coverUntil || 0, f.last + hold);
        if (!f.said) { f.said = true; b.history.unshift({ t: now, text: f.misread ? 'Le disparan: se tapa (hacia el lado que no es)' : 'Le disparan: se tapa' }); if (b.history.length > 6) b.history.length = 6; }
        // Si le ve, devuelve el fuego mientras sube las paredes (editará para asomarse), salvo que le
        // acaben de meter una ráfaga fuerte: entonces se queda tapado
        const m = b.mem.get(att.id);
        if (m && memVisible(m, now) && !p.isHealing && !Edits.tooHurtToPeek(p, att, now)) { p.shootTarget = att; p.shootMode = 'defend'; }
        // Para que le quepan las paredes, al centro de su casilla
        const cx = (Builds.tileOf(p.x) + 0.5) * Builds.TILE, cy = (Builds.tileOf(p.y) + 0.5) * Builds.TILE;
        const off = hyp(p.x, p.y, cx, cy) > 0.07;
        if (off) p._centerBox = now + 400;
        return { move: off ? { x: cx, y: cy } : null };
    }
    // Sin materiales (o sin bastantes para una caja): nada de quedarse "en caja" sin paredes
    if (p.isBoxed && encW < 2) { p.isBoxed = false; p.boxTimer = 0; }
    if (covered) return null;
    // Sin materiales: devolver el fuego si puede y buscar cobertura natural
    const m = b.mem.get(att.id);
    if (m && memVisible(m, now) && hasGun(p) && !p.isHealing) { p.shootTarget = att; p.shootMode = 'defend'; }
    const s = match.storm;
    const inZone = (x, y) => hyp(x, y, s.x, s.y) <= Math.max(0.5, s.radius - 0.8);
    if (!f.cover || now > f.cover.until) {
        const c = World.findCover(p.x, p.y, att.x, att.y, 3 + st(p, 'positioning') * 2, inZone);
        f.cover = c ? { x: c.x, y: c.y, until: now + 2000 } : { none: true, until: now + 1000 };
    }
    // (sin nada cerca donde taparse no se queda quieto: se aleja en zigzag hacia una cobertura más lejos)
    if (f.cover.none) return { move: NoMats.escape(p, att, now, s, inZone) };
    if (!f.said) { f.said = true; b.history.unshift({ t: now, text: 'Le disparan sin materiales: busca cobertura' }); if (b.history.length > 6) b.history.length = 6; }
    // Ya está en la cobertura y aun así le dan (no le tapa): otra, o alejarse; nunca quieto
    if (hyp(p.x, p.y, f.cover.x, f.cover.y) <= 0.25) {
        f.cover = { none: true, until: now + 800 };
        return { move: NoMats.escape(p, att, now, s, (x, y) => inZone(x, y) && hyp(x, y, p.x, p.y) > 0.8) };
    }
    return { move: { x: f.cover.x, y: f.cover.y } };
}

// Rotar por coberturas: si un rival conocido (visto hace poco, a tiro) tiene línea de visión con
// él y va a campo abierto, va a la siguiente cobertura que quede de camino (los que rotan y se
// posicionan bien casi siempre; con mucha prisa, recto)
// La zona se mueve, le pilla dentro de una casa y la puerta da a la tormenta: dar la vuelta por ella es salir por detrás.
// Rompe la pared que mira a donde va (los que leen bien la zona lo ven antes)
function throughHouse(match, p, b, r, now) {
    if (!World.ready || !Phase.isMoving(match) || match.phaseState !== 'CLOSING' || !World.isIndoor(p.x, p.y) || (p._forceOut && now < p._forceOut.until)) return;
    if (!p.inStorm && ((b.ctx && b.ctx.tCatch) || 0) > 3000 + st(p, 'positioning') * 6000) return;
    const w = World.steer(p, r.x, r.y, now, r.z), dx = r.x - p.x, dy = r.y - p.y;
    if (!w || (w.x - p.x) * dx + (w.y - p.y) * dy > 0) return;    // (la puerta le pilla de camino)
    p._forceOut = { until: now + 3000 };
    p._nav = null; p._enter = null; p._bRoute = null;
}
function coverHop(match, p, b, r, now, inZone) {
    if (!World.ready || (b.ctx && b.ctx.rotUrgency > 0.75)) { b.hop = null; return null; }
    const H = b.hop;
    if (H && now < H.until && hyp(p.x, p.y, H.x, H.y) > 0.3) return H;
    if (H && now < H.until + 600) return null;                     // acaba de llegar: sigue
    b.hop = null;
    if (now < (b.hopCheck || 0)) return null;
    b.hopCheck = now + 700;
    const smart = st(p, 'positioning');
    let e = null, ed = rangeOf('RIFLE');
    for (const m of b.mem.values()) {
        if (Hunch.weight(p, m, now, 6000) < 0.4) continue;
        const d = hyp(p.x, p.y, m.x, m.y);
        if (d < ed && d > 2.5 && World.hasLineOfSight(p.x, p.y, m.x, m.y)) { ed = d; e = m; }
    }
    if (!e || rnd() > 0.3 + smart * 0.7 + LowHp.care(p) + NoMats.level(p) * 0.6) return null;
    const dx = r.x - p.x, dy = r.y - p.y, L = Math.hypot(dx, dy) || 1;
    const c = World.findCover(p.x + dx / L * 1.5, p.y + dy / L * 1.5, e.x, e.y, 2.5, inZone);
    if (!c || ((c.x - p.x) * dx + (c.y - p.y) * dy) / L < 0.4) return null;   // que quede de camino
    b.hop = { x: c.x, y: c.y, until: now + 3500 };
    if (!b.hopSaid || now - b.hopSaid > 8000) { b.hopSaid = now; b.history.unshift({ t: now, text: `Rota de cobertura en cobertura (le puede ver ${e.ref.nombre})` }); if (b.history.length > 6) b.history.length = 6; }
    return b.hop;
}

// Aguantar posición: nada de quedarse plantado. Encerrado en su cubo (4 paredes y techo, lo
// levanta Builds), vigilando quién se acerca (desde la caja se asoma: ver percepción) y dando
// alguna bala en ráfagas cortas antes de volver a taparse (las ediciones las hace ai/Edits.js).
function holdMove(match, p, b, threat, td, now, selfDefense) {
    selfDefense();
    const closed = b.mind && b.mind.type === 'closed';
    let near = Infinity;
    for (const m of b.mem.values()) if (m.by !== 'intuición' && !m.ref.isKnocked) near = Math.min(near, hyp(p.x, p.y, m.x, m.y));
    // En una final, siempre que tenga materiales; si no, desde la fase 3 o con rivales cerca
    const box = p.totalMaterials > 60 && (closed || Phase.stage(match) >= 3 || near < 10);
    p._holdBox = box;
    if (box) { p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 1500); }
    else if (!p.isHealing) { p.isBoxed = false; p.boxTimer = 0; }
    if (box) { const cw = Cubes.dodge(match, p, b, now, (x, y) => inNextZone(match, x, y, 0.95) && stormEdgeTime(match, x, y, now) > 6000); if (cw) return cw; }   // le spamean: a la casilla de al lado (ai/Cubes.js)
    // Para encerrarse se pone en el centro de su casilla (en la raya entre dos no le caben las paredes)
    let move = null;
    if (box && Builds.enclosure(match, p).walls < 4) {
        const cx = (Builds.tileOf(p.x) + 0.5) * Builds.TILE, cy = (Builds.tileOf(p.y) + 0.5) * Builds.TILE;
        if (hyp(p.x, p.y, cx, cy) > 0.07) { move = { x: cx, y: cy }; p._centerBox = now + 400; }
    }
    // (selfDefense le habrá puesto a tiro al que ve cerca: si ese no va a por él ni lo tiene encima,
    // decide si abre o no, igual que con cualquiera que pase)
    const t0 = p.shootTarget;
    if (t0 && box && !provoked(p, t0, now) && hyp(p.x, p.y, t0.x, t0.y) > 1 && !openOnPasser(match, p, b, t0, hyp(p.x, p.y, t0.x, t0.y), now)) { p.shootTarget = null; p.shootMode = null; }
    if (p.shootTarget || !threat || !hasGun(p)) return move;
    // Viene a por él (le apunta, le busca, le acaba de dar) o está derribado: le recibe a tiros
    if (provoked(p, threat, now) && td < 3.5) { p.shootTarget = threat; p.shootMode = 'defend'; return move; }
    // Uno que pasa al descubierto: ¿abre para dispararle? (de espaldas, vida, agresividad, distancia...)
    if (td <= rangeOf('RIFLE') && openOnPasser(match, p, b, threat, td, now)) { p.shootTarget = threat; p.shootMode = td < 3 ? 'defend' : 'tag'; }
    return move;
}

// Al descubierto para p: ni encajado ni con paredes alrededor, ni tras una construcción, un coche,
// una roca... (a pecho descubierto en campo abierto)
function exposed(match, p, e, now) {
    if (e.isBoxed || e.isKnocked) return false;
    if (World.bodyCovered(e, p)) return false;
    if (Builds.enclosure(match, e).walls >= 2) return false;
    const s = match.sightBetween(p, e, now);
    return !!(s && s.visible && !s.piece);
}

// Ocasión de tiro contra el jugador humano (solo contra él: entre bots siguen con su cautela).
// Rotando, aguantando, looteando o picando:
//  · si va a pecho descubierto a tiro, según el jugador (openOnPasser: de espaldas, vida,
//    agresividad, distancia, surge) le dispara aunque no le haya hecho nada, y si puede le mata;
//  · si está metido en su caja: tocado de vida, le spamean la pared para que no se cure; y en un
//    open, al que se encierra a campear se le pushea (suele ser de los flojos)
// Recién abierto un cofre: antes de irse a otra cosa, lo que ha salido (hay que cogerlo a mano: Loot.botTick)
function atFeet(match, p, now) {
    if (now - (p._openedAt || -1e9) > (p.inventory.rifle || p.inventory.shotgun ? 4000 : 8000)) return null;
    const it = Loot.near(match, p, 1);
    return it ? { x: it.x, y: it.y, z: it.z } : null;
}
const OPP_GOALS = new Set(['ROTATE', 'HOLD', 'IDLE', 'LOOT', 'PICKUP', 'SURGE_POS', 'FARM', 'REGROUP']);
function opportunity(match, p, b, now) {
    if (p.shootTarget || p.isHealing || p.inStorm || p.inBus || p.isFlying || !hasGun(p) || !b.goal || !OPP_GOALS.has(b.goal.type)) { if (!p.shootTarget) b.opp = null; return; }
    humanOpportunity(match, p, b, now);
    if (!p.shootTarget) surgeOpportunity(match, p, b, now);
    // En el final y desde arriba: a los de abajo que van al descubierto (ai/High.js)
    if (!p.shootTarget) { const e = b.high && High.shootDown(match, p, b, now, (m) => memVisible(m, now)); if (e) { p.shootTarget = e; p.shootMode = 'tag'; } }
}
// Ocasión de tiro por el surge (entre bots y también contra el humano): rotando, aguantando, looteando,
// picando o en su posición, si le hace falta el daño y tiene a tiro un blanco que rente (ai/Targets.js:
// fácil de dar, vulnerable, sin demasiados encima). Lo que le tiene que rentar depende de dónde esté
// respecto al corte (Surge.situation), del tiempo que le quede y de su carácter:
//  · por debajo o rozando el corte: cualquier blanco razonable, también tapado (le rompe la pared)
//  · por encima pero sin colchón: los que se dejan dar
//  · con su colchón: solo regalos (no le ha visto, despejado, no encima) y según lo agresivo que sea
//  · de sobra: nada (le toca sobrevivir y colocarse)
//  · solo con el surge ACTIVO (avisado aún no: se prepara con el plan de surge de siempre). Al
//    principio de unas grands (antes de la zona 3), si no va por debajo, nada
function surgeOpportunity(match, p, b, now) {
    const sit = b.sgSit;
    // (solo con el surge activo, contra el corte real. Antes, el plan de surge de siempre — torre, tag,
    // raid —; si todos se lían a tiros antes, se matan entre ellos y el surge ni salta)
    const ss = match.stormSurge, active = ss && ss.status === 'ACTIVE', warn = ss && ss.status === 'WARNING';
    if (!sit || !active || sit.band === 'none' || sit.band === 'comfy') { b.opp = null; return; }
    const range = p.inventory.rifle ? rangeOf('RIFLE') : rangeOf('SHOTGUN');
    const ok = (e) => e && e.alive && !e.isKnocked && isFoe(p, e) && b.mem.get(e.id) && memVisible(b.mem.get(e.id), now) && hyp(p.x, p.y, e.x, e.y) <= range;
    let O = b.opp;
    if (!O || now >= O.until || (O.e && !ok(O.e))) {
        const need = Math.max(0, (b.ctx && b.ctx.surge) || 0), agr = st(p, 'aggression');
        // (grands antes de la zona 3: como siempre, nadie abre por las balas; ver closeCall)
        if (match.lobbyType === 'closed' && Phase.stage(match) < 2 && sit.band !== 'below') { b.opp = { e: null, until: now + 1500 }; return; }
        const free = sit.band === 'safe' || (warn && sit.band === 'near'), easyOnly = sit.band === 'thin' || (warn && sit.band === 'below');
        const desire = clamp(need * 0.7 + sit.risk * 0.7 + agr * 0.15);
        let best = null;
        if (free || desire >= 0.2) {
            const allowPress = sit.band === 'below' || (sit.band === 'near' && sit.risk > 0.3);
            best = Targets.pick(match, p, b, now, { maxD: range, allowPress, risk: sit.risk, band: sit.band, minV: free ? 0.9 : 0.85 - desire * 0.6 }).best;
            // (con su colchón, solo regalos: no le ha visto, despejado y no encima; los agresivos más)
            if (best && free && (!best.unaware || best.press || best.d < 5 || rnd() > 0.2 + agr * 0.5)) best = null;
            // (por encima sin colchón: los que se dejan dar — curándose, picando, peleando con otro, sin verle)
            if (best && easyOnly && !(best.unaware || best.e.isHealing || best.e.isFarming || best.e.isOpeningChest || (best.e.shootTarget && best.e.shootTarget !== p))) best = null;
            if (best && best.press && b.ctx && b.ctx.rotUrgency > 0.6) best = null;
        }
        const prev = O && O.e;
        O = b.opp = { e: best && best.e, mode: best ? (best.press ? 'press' : best.d < 3 ? 'defend' : 'tag') : null, until: now + (best ? 1500 : 700) };
        if (best && prev !== best.e) {
            if (prev && prev.alive) p.targetSwitches = (p.targetSwitches || 0) + 1;
            const e = best.e;
            const why = e.isHealing ? 'se está curando' : (e.shootTarget && e.shootTarget !== p) ? 'está peleando con otro' : best.unaware ? 'no le ha visto' : best.press ? 'está tapado: le rompe la pared' : 'lo tiene a tiro';
            b.history.unshift({ t: now, text: sit.band === 'below' ? `Va por debajo del surge: le da a ${e.nombre} (${why})` : `Le hace falta daño: le da a ${e.nombre} (${why})` });
            if (b.history.length > 6) b.history.length = 6;
        }
    }
    if (!O.e) return;
    // Ráfagas: unas balas y vuelve a taparse (no se queda expuesto vaciando el cargador; ai/Targets.js)
    if (!Targets.burstOk(p, b, O.e, now, sit.risk, sit.band)) { b.opp = { e: null, until: Math.max(now + 300, b.burstPause || 0) }; return; }
    if (p.isFarming) { p.isFarming = false; b.farm = null; }
    p.shootTarget = O.e; p.shootMode = O.mode; p._oppSg = now;
}
function humanOpportunity(match, p, b, now) {
    let m = null;
    for (const o of b.mem.values()) if (o.ref && o.ref.isHuman) { m = o; break; }
    if (!m || !memVisible(m, now)) return;
    const e = m.ref;
    if (!e.alive || e.isKnocked || !isFoe(p, e)) return;
    const d = hyp(p.x, p.y, e.x, e.y);
    if (d > rangeOf('RIFLE')) return;
    if (e.isBoxed || Builds.enclosure(match, e).walls >= 2) return;   // (metido en su caja: como a cualquiera, ai/Siege.js)
    if (!exposed(match, p, e, now) || !openOnPasser(match, p, b, e, d, now)) return;
    if (p.isFarming) { p.isFarming = false; b.farm = null; }
    p.shootTarget = e; p.shootMode = d < 3 ? 'defend' : 'tag';
}

// Le está provocando: le apunta, va a por él, le acaba de dar, o está derribado (rematar)
function provoked(p, e, now) {
    return e.shootTarget === p || e.isKnocked || (p.lastThreat === e && now - (p.lastThreatTime || 0) < 2500)
        || !!(e.brain && e.brain.goal && e.brain.goal.target === p);
}

// Se aleja de él (le da la espalda)
function movingAway(e, p) {
    const v = Math.hypot(e.vx || 0, e.vy || 0), d = hyp(p.x, p.y, e.x, e.y) || 1;
    return v > 0.004 && ((p.x - e.x) * e.vx + (p.y - e.y) * e.vy) / (v * d) < -0.3;
}

// Encerrado en su caja (o tapado) y pasa uno al descubierto que no va a por él: ¿abre para
// dispararle? Depende del jugador y de la situación:
//  · De espaldas (no le ha visto, o se aleja): abre. Si mira hacia su caja, lo normal es no abrir
//  · Con poca vida no arriesga, salvo que el otro vaya tocado (una baja es un refill de vida y
//    materiales)
//  · Cuanto más agresivo, más abre; de cerca el daño es fácil, de lejos menos
//  · Si el surge le pide daño, abre más; salvado del surge en el final de un torneo importante, menos
//  · Uno que va tapado no es un regalo: no se abre por él
// La decisión vale para ese cruce unos segundos; si el otro se da la vuelta o le bajan la vida, la revisa
// Encuentro de cerca no buscado al principio de unas grands (zonas 1-3): ¿abre fuego o se aparta?
// Se echa la cuenta como la echaría él: vida, armas, materiales para construir, si el otro le ha
// visto... (los que eligen bien las peleas la echan bien; los demás, a ojo). Los agresivos entran
// más, pero tampoco a cualquiera. Fuera de grands o más tarde, como siempre (true)
function closeCall(match, p, b, e, d, now) {
    const pz = Calm.peace(match, p, now);                         // (también en un abierto: con nivel, no renta)
    if ((match.lobbyType !== 'closed' && pz < 0.35) || !Phase.roomy(match) || e.isKnocked) return true;
    const k = b.close;
    if (k && k.id === e.id && now < k.until) return k.yes;
    const pick = st(p, 'fightPick'), agr = st(p, 'aggression');
    const m = b.mem.get(e.id);
    const hisHp = Read.lifeOf(p, e);
    const myHp = (p.hp || 0) + (p.shield || 0) + (p.extraShield || 0);
    const noise = (rnd() - 0.5) * (1 - pick) * 0.6;              // (los que eligen mal leen mal)
    let adv = (myHp - hisHp) / 200 + (weaponQ(p) - weaponQ(e)) * 0.5
        + clamp(((p.totalMaterials || 0) - Read.matsOf(match, p, e)) / 300, -0.3, 0.3) * 0.5 + noise;
    if (unawareOf(e, p, now)) adv += 0.25;                        // (no le ha visto: primeras balas gratis)
    if (!hasGun(e)) adv += 0.4;
    // Lo que se juega: en grands, morir pronto cuesta muchos puntos (los que leen la partida lo pesan más)
    const stake = (match.lobbyType === 'closed' ? 0.18 : 0.05) + st(p, 'gameSense') * 0.12 + st(p, 'survival') * 0.1 + pz * (Phase.stage(match) >= 4 ? 0.4 : 0.14);   // (en las últimas, pararse con uno es dejar que te den los demás)
    const yes = adv * (0.7 + pick * 0.8) + agr * 0.22 - stake > 0;
    b.close = { id: e.id, until: now + 3000 + rnd() * 2000, yes };
    if (!yes) {
        b.avoid = { e, until: now + 6000 };
        if (!b.closeSaid || now - b.closeSaid > 8000) { b.closeSaid = now; b.history.unshift({ t: now, text: `Se cruza con ${e.nombre}: no le compensa, se aparta` }); if (b.history.length > 6) b.history.length = 6; }
    }
    return yes;
}

function openOnPasser(match, p, b, e, d, now) {
    const back = unawareOf(e, p, now) || movingAway(e, p);
    const hisHp = Read.lifeOf(p, e), hurt = hisHp < 80;
    const exp = !!e.isHuman && exposed(match, p, e, now);   // (entre bots, como antes)
    const k = b.peek;
    if (k && k.id === e.id && now < k.until && k.back === back && k.hurt === hurt && k.exp === exp) return k.yes;
    const myHp = p.hp + (p.shield || 0) + (p.extraShield || 0);
    const agr = st(p, 'aggression');
    const sg = clamp((b.ctx && b.ctx.surge) || 0);
    const cau = caution(match, p) * (Phase.stage(match) >= 3 ? 1 : 0.6);
    let w = -0.05 + agr * 0.5 + (back ? 0.5 : -0.3);
    if (hurt) w += 0.3;
    if (myHp < 110) w -= hurt ? 0.05 : 0.5;
    // Al descubierto (sin construir ni cobertura): daño gratis, nadie le deja pasar tranquilo
    // (y más si él mismo está tapado)
    // (a un humano sin cubrir, sobre todo pasado el principio: ai/Harass.js)
    const bare = exp && Phase.stage(match) >= 1;
    if (exp) w += 0.5 + (p.isBoxed || World.bodyCovered(p, e) ? 0.15 : 0) + (bare ? 0.2 + (back ? 0 : 0.2) : 0);
    w += sg * 0.6 - cau * 0.2 * (1 - sg) * (exp ? 0.4 : 1) - (hurt || bare ? 0 : Calm.peace(match, p, now) * 0.25);
    // (últimas zonas con sitio para todos: abrir a uno que pasa es que te vean los otros diez)
    if (Phase.stage(match) >= 4 && !LowHp.finishable(p, e)) w -= Calm.peace(match, p, now) * (bare ? 0.15 : 0.5) * (1 - sg);
    if (Calm.truce(match, p, b, e, now)) w -= 0.8;
    w -= clamp((d - 2.5) / 6) * 0.3;
    if (e.isBoxed) w -= 0.5;
    w -= Lessons.amount(b, 'peek');   // (abrió así en otras partidas y le salió mal)
    const yes = d <= rangeOf('RIFLE') && rnd() < clamp(w);
    b.peek = { id: e.id, until: now + 4000 + rnd() * 2000, back, hurt, exp, yes };
    if (yes && (!b.peekSaid || now - b.peekSaid > 8000)) {
        b.peekSaid = now;
        b.history.unshift({ t: now, text: back ? `${e.nombre} pasa de espaldas: abre y le dispara` : hurt ? `${e.nombre} va tocado: abre a por el refill` : `Abre para darle a ${e.nombre}` });
        if (b.history.length > 6) b.history.length = 6;
    }
    return yes;
}

// A qué distancia de un rival a la vista deja de picar: con materiales para taparse (pica con una
// pared delante, farmCover) solo si lo tiene encima
function farmAbortD(p) { return (p.totalMaterials || 0) >= 60 ? 3 : 5; }

function farmMove(match, p, b, g, now, inZone) {
    let f = b.farm;
    const m = p.materials;
    if (f && (now > f.until || (m[f.mat] || 0) >= Math.min(p.maxMaterials - 5, f.goal))) { f = b.farm = null; g.done = true; p.isFarming = false; return null; }
    if (!f) {
        if (now < (b.farmCheck || 0)) return null;
        b.farmCheck = now + 1200;
        // (con pocos materiales va a buscar algo que picar un poco más lejos)
        // (y el que se sabe el spot sabe dónde están: árboles, coches, paredes que dan mucho)
        const rad = ((p.totalMaterials || 0) < 300 ? 4.5 : 3.2) * (0.7 + st(p, 'preparation') * 0.6);
        let r = World.nearestResource(p.x, p.y, rad, g.want);
        // (lo que ya tiene lleno no se pica)
        if (r && (m[r.mat] || 0) >= p.maxMaterials - 15) r = null;
        if (!r || !inZone(r.x, r.y)) { g.done = true; b.farmBlock = now + 6000; return null; }
        // Los que gestionan bien los recursos pican más y mejor (cogen lo que necesitan)
        const res = st(p, 'resources');
        // Pica algo concreto (árbol, roca, coche, pared de casa...) hasta romperlo (ai/Breaks.js)
        let tgt = Breaks.farmTarget(p, r);
        // (lo que hay ahí da otro material y de ese va lleno: se quedaba delante sin picar)
        if (tgt && (m[tgt.mat] || 0) >= p.maxMaterials - 15) { g.done = true; b.farmBlock = now + 6000; return null; }
        const mat = (tgt && tgt.mat) || r.mat;
        // Tanda: hasta acercarse a lo que quiere llevar (los que gestionan bien, más larga)
        const short = Math.max(0, ((b.ctx && b.ctx.matTarget) || 400) - p.totalMaterials);
        f = b.farm = { x: r.x, y: r.y, mat, obj: tgt && tgt.obj, piece: tgt && tgt.piece, hx: tgt && tgt.hx, hy: tgt && tgt.hy, until: now + 5000 + res * 7000, goal: (m[mat] || 0) + clamp(short, 80, 400) * (0.6 + res * 0.5) };
    }
    p.isFarming = hyp(f.x, f.y, p.x, p.y) < 0.35 && Breaks.inReach(p, f);
    p._farm = f;
    // Va hacia lo que quiere picar y no se acerca (algo en medio): busca otra cosa
    if (!p.isFarming) {
        let d = hyp(f.x, f.y, p.x, p.y);
        if (d < 0.08 && f.hx != null) { f.x = f.hx; f.y = f.hy; f.hx = f.bestD = null; d = hyp(f.x, f.y, p.x, p.y); }   // (en su sitio y el pico no llega: se arrima a la pared)
        if (f.bestD == null || d < f.bestD - 0.05) { f.bestD = d; f.bestT = now; }
        else if (now - f.bestT > 2500) { b.farm = null; g.done = true; b.farmBlock = now + 2000; return null; }
    }
    if (p.isFarming) farmCover(match, p, b, now);
    return p.isFarming ? null : { x: f.x, y: f.y };
}

// Picar a cubierto: mientras pica, pone una pared (dos si el rival está cerca) hacia donde le
// pueden disparar: el rival conocido más cercano o, desde la fase 3, hacia fuera de la zona (por
// donde llega la gente rotando). Los que se posicionan y construyen bien lo hacen casi siempre.
function farmCover(match, p, b, now) {
    if (now < (b.farmCoverAt || 0) || (p.totalMaterials || 0) < 40 || p.isBoxed) return;
    b.farmCoverAt = now + 1800;
    // (solo si alguien que conoce le puede ver picar: mapa de peligro. Antes se tapaba "por si
    // acaso" y gastaba casi la mitad de lo que picaba)
    let near = null, nd = rangeOf('RIFLE') + 1;
    for (const m of b.mem.values()) {
        if (m.by === 'intuición' || !m.ref.alive || m.ref.isKnocked || now - m.t > 10000) continue;
        const d = hyp(p.x, p.y, m.x, m.y);
        if (d < nd && World.hasLineOfSight(m.x, m.y, p.x, p.y)) { nd = d; near = m; }
    }
    const phase = Phase.stage(match) || 0;
    if (!near || !Thrift.may(match, p, now, 0.6)) return;
    const tx = near.x, ty = near.y;
    const posS = st(p, 'positioning'), bs = st(p, 'build');
    if (rnd() > 0.25 + posS * 0.45 + bs * 0.25) return;
    const pz = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
    const B = Builds.gridBase(match, p.x, p.y, pz);
    const gx = Builds.tileOf(p.x), gy = Builds.tileOf(p.y), L = Builds.bodyLvl(pz, B);
    const dx = tx - p.x, dy = ty - p.y;
    if (Math.hypot(dx, dy) < 0.3) return;
    const d1 = dirOf(dx, dy), d2 = Math.abs(dx) > Math.abs(dy) ? (dy > 0 ? 2 : 0) : (dx > 0 ? 1 : 3);
    const mat = Builds.pickMat(p, phase >= 4 ? 'box' : 'fight', phase);
    if (!mat) return;
    const dirs = near && nd < 18 && d2 !== d1 ? [d1, d2] : [d1];
    let did = 0;
    for (const d of dirs) if (!Builds.has(match, 'wall', gx, gy, L, d, B) && Builds.place(match, p, 'wall', gx, gy, L, d, mat, B, now)) did++;
    if (did) {
        p.buildAction = 'Pared para picar a cubierto'; p.buildActionAt = now;
        if (!b.farmCoverSaid || now - b.farmCoverSaid > 15000) { b.farmCoverSaid = now; b.history.unshift({ t: now, text: near ? `Pica tapado (pared hacia ${near.ref.nombre})` : 'Pica tapado (pared hacia fuera de la zona)' }); if (b.history.length > 6) b.history.length = 6; }
    }
}

// Rotación protegida: rotando y le están disparando (o le apunta uno de cerca), pone una pared
// hacia el que le da en la casilla que pisa (y techo si está más alto). Solo entonces: tapar cada
// casilla "por si acaso" le vaciaba los materiales. Los buenos casi siempre; los malos, a veces.
// Rotando, alguien cerca que le puede ver y aún no le ha disparado: el que sabe pone la pared antes,
// no después del primer escopetazo. Tarda en darse cuenta según sus reflejos y percepción
function rotThreat(match, p, b, now) {
    let e = null, ed = 3.4;
    for (const m of b.mem.values()) {
        if (!memVisible(m, now) || !isFoe(p, m.ref) || m.ref.isKnocked || !m.ref.alive) continue;
        if (m.fighting && m.fighting !== p) continue;             // (está a lo suyo: a pasar de largo)
        const d = hyp(p.x, p.y, m.ref.x, m.ref.y);
        if (d < ed) { ed = d; e = m.ref; }
    }
    if (!e || Choice.allIn(b, e.id, now)) { b.rotSee = null; return null; }
    if (!b.rotSee || b.rotSee.id !== e.id) b.rotSee = { id: e.id, at: now + 450 - st(p, 'reflexes') * 170 - st(p, 'perception') * 150 + rnd() * 150 };
    if (now < b.rotSee.at) return null;
    return Heal.outOfSight(match, p, e, now) ? null : e;
}
function rotCover(match, p, b, now) {
    if (now < (b.rotCoverAt || 0) || (p.totalMaterials || 0) < 20 || p.isBoxed || p.inStorm || !World.ready || p._duoRide) return;
    const att = p.lastThreat && now - (p.lastThreatTime || 0) < 1200 ? p.lastThreat : Choice.shy(p, b, now) || rotThreat(match, p, b, now);
    if (!att || !Thrift.may(match, p, now)) return;   // (ai/Thrift.js)
    b.rotCoverAt = now + 250;
    const gx = Builds.tileOf(p.x), gy = Builds.tileOf(p.y), key = gx + ',' + gy;
    if (b.rotCoverTile === key) return;
    b.rotCoverTile = key;
    const e = b.mem.get(att.id);
    if (!e || hyp(p.x, p.y, e.x, e.y) < 0.3) return;
    if (Builds.tileOf(e.x) === gx && Builds.tileOf(e.y) === gy) return;
    // (delante de sus narices, no: se cortaría el paso él mismo)
    const v = Math.hypot(p.vx || 0, p.vy || 0), dd = hyp(p.x, p.y, e.x, e.y) || 1;
    if (v > 0.012 && ((e.x - p.x) * p.vx + (e.y - p.y) * p.vy) / (v * dd) > 0.8) return;
    const posS = st(p, 'positioning'), bs = st(p, 'build');
    if (rnd() > 0.2 + bs * 0.45 + posS * 0.35) return;
    const pz = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
    const B = Builds.gridBase(match, p.x, p.y, pz);
    const L = Builds.bodyLvl(pz, B);
    const dir = dirOf(e.x - p.x, e.y - p.y);
    const mat = Builds.pickMat(p, 'fight', Phase.stage(match) || 0);
    if (!mat) return;
    let did = false;
    if (!Builds.has(match, 'wall', gx, gy, L, dir, B) && Builds.place(match, p, 'wall', gx, gy, L, dir, mat, B, now)) did = true;
    const ez = typeof e.ref.z === 'number' ? e.ref.z : World.heightAt(e.x, e.y);
    if (ez > pz + 2.5 && !Builds.has(match, 'floor', gx, gy, L + 1, 0, B) && Builds.place(match, p, 'floor', gx, gy, L + 1, 0, mat, B, now)) did = true;
    if (did) {
        p.buildAction = 'Rota tapándose'; p.buildActionAt = now;
        if (!b.rotCoverSaid || now - b.rotCoverSaid > 10000) { b.rotCoverSaid = now; b.history.unshift({ t: now, text: `Rota tapándose de ${e.ref.nombre}` }); if (b.history.length > 6) b.history.length = 6; }
    }
}

// Cobertura: si le dan estando ya en ella, desde ahí no le tapa (asoma algo). La descarta un rato
// y busca otra. Devuelve el filtro de sitios para World.findCover.
function coverFilter(p, b, now, inZone) {
    const c = b.cover;
    if (c) {
        if (!c.at && hyp(c.x, c.y, p.x, p.y) < 0.4) c.at = now;
        if (c.at && (p.lastAttackerTime || 0) > c.at + 300) {
            b.badCover = (b.badCover || []).filter(q => q.until > now);
            b.badCover.push({ x: c.x, y: c.y, until: now + 8000 });
            b.cover = null;
        }
    }
    const bad = (b.badCover || []).filter(q => q.until > now);
    return bad.length ? (x, y) => inZone(x, y) && !bad.some(q => hyp(q.x, q.y, x, y) < 0.35) : inZone;
}

function healTick(match, p, b, now) {
    if (!p.isHealing && now < (b.healTickAt || 0)) return;
    b.healTickAt = now + 300;
    const foes = [];
    for (const m of b.mem.values()) if (memVisible(m, now) && !m.ref.isKnocked && m.ref.alive && hyp(p.x, p.y, m.ref.x, m.ref.y) < 12) foes.push(m.ref);
    const note = (text) => { if (!b.healSaid || now - b.healSaid > 4000) { b.healSaid = now; b.history.unshift({ t: now, text }); if (b.history.length > 6) b.history.length = 6; } };
    if (p.isHealing) Heal.watch(match, p, b, now, foes, note); else b.healWalls = null;
    Heal.splash(match, p, b, now, foes.some(f => hyp(p.x, p.y, f.x, f.y) < 10));
}

// Curarse andando (despacio, como el jugador): fuera de la tormenta, a cubierto si le ven y no puede taparse,
// o hacia su sitio de la zona si está al descubierto y no hay nadie cerca. null: se queda quieto (en su caja)
export function healWalk(match, p, now) {
    const b = brainOf(p), s = match.storm;
    if (p.isHuman || p._mantle || p.isKnocked || p.isShockwaving) return null;
    if (now >= (b.healGoAt || 0)) {
        b.healGoAt = now + 250;
        let to = null, foe = null, fd = 12;
        for (const m of b.mem.values()) if (m.by !== 'intuición' && !m.ref.isKnocked && m.ref.alive && now - m.t < 4000) { const d = hyp(p.x, p.y, m.x, m.y); if (d < fd) { fd = d; foe = m; } }
        if (!b.healWit2 || b.healWit2.at !== p._healStart) b.healWit2 = { at: p._healStart, yes: rnd() < 0.3 + st(p, 'positioning') * 0.7 };
        if (Ahead.out(p) || Bush.inside(p) && !p.inStorm) to = null;
        else if (p.inStorm) to = freeEntry(match, p, b, now) || safePoint(match, p);
        else if (b.healWit2.yes && Builds.enclosure(match, p).walls < 2) {
            if (foe) {
                if ((p.totalMaterials || 0) < 20 && !Heal.outOfSight(match, p, foe, now)) {
                    if (!b.cover || now > b.cover.until) {
                        const c = World.findCover(p.x, p.y, foe.x, foe.y, 3, coverFilter(p, b, now, (x, y) => hyp(x, y, s.x, s.y) <= s.radius - 0.8));
                        b.cover = c ? { x: c.x, y: c.y, until: now + 2500 } : null;
                    }
                    if (b.cover && hyp(b.cover.x, b.cover.y, p.x, p.y) > 0.2) to = b.cover;
                } else if ((p.totalMaterials || 0) >= 20 && b.healGo) { p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 2500); }
            } else if (b.rot && hyp(p.x, p.y, b.rot.x, b.rot.y) > 1.2 && !inNextZone(match, p.x, p.y, 0.5)) to = b.rot;
        }
        b.healGo = to && { x: to.x, y: to.y };
    }
    if (b.healGo) { p.isBoxed = false; p.boxTimer = 0; }
    return b.healGo;
}

function healMove(match, p, b, threat, td, now, inZone) {
    const g = b.goal;
    if (p.isHealing) return null;
    const known = [...b.mem.values()].filter(m => m.by !== 'intuición').map(m => ({ id: m.ref.id, x: m.x, y: m.y, alive: true }));
    // Peligro aunque ahora no le vea: alguien que tenía cerca hace nada (el de la pelea que se ha
    // escondido un momento, o que viene a por él al verle curarse)
    if (!threat || td >= 10) {
        for (const m of b.mem.values()) {
            if (m.by === 'intuición' || m.ref.isKnocked || !m.ref.alive || now - m.t > 5000) continue;
            const dm = hyp(p.x, p.y, m.x, m.y);
            if (dm < 12 && dm < td) { threat = m.ref; td = dm; }
        }
    }
    // Le acaban de dar desde lejos (un tag a 100 m): ese también cuenta, no se cura al descubierto
    const shotBy = p.lastThreat && p.lastThreat.alive && now - (p.lastThreatTime || 0) < 3000 && !Mist.lost(p, p.lastThreat, now) ? p.lastThreat : null;
    if (shotBy && shotBy !== threat) { const ds = hyp(p.x, p.y, shotBy.x, shotBy.y); if (!threat || td >= 10 || ds < td) { threat = shotBy; td = ds; } }
    // Con un rival a la vista: a cubierto primero (los que gestionan bien) o encajarse en una caja
    const lowC = LowHp.care(p);
    // Metido en un arbusto y sin nadie que le esté viendo: se cura ahí, sin levantar paredes que le delaten
    if (World.ready && Bush.inside(p) && !p.inStorm && now - (p.lastAttackerTime || 0) > 1500 && !(threat && match.sightBetween(threat, p, now).visible)) {
        p._healCtx = { at: now, phase: Phase.stage(match), danger: false, walls: 4, box: 0, hid: true };
        if (p.useHeal(false, match.storm, known) || p.isHealing) return null;
    }
    p._healCtx = { at: now, phase: Phase.stage(match), danger: !!(threat && td < 7), walls: threat && td < 12 ? Builds.enclosure(match, p).walls : 4 };
    p._healCtx.box = threat && td < 12 ? p._healCtx.walls : 0;
    // Nadie a la vista, pero queda gente cerca: los que saben se ponen la caja antes de sacar la cura, que el que
    // aparece les pilla con las manos ocupadas (dentro de una casa ya están tapados)
    // (y solo si le sobra tiempo: con la zona cerrándose, la caja entera es quedarse en la tormenta)
    const time = Phase.stage(match) <= 3 && !((b.ctx && b.ctx.rotUrgency || 0) > 0.5) && !(b.ctx && b.ctx.slack < 9000);
    if (!threat && time && p.totalMaterials >= 120 && World.ready && !World.isIndoor(p.x, p.y) && !p.inStorm && hasGun(p)) {
        let P = b.preBox;
        if (!P || now - P.last > 4000) {
            let near = 0;
            for (const m of b.mem.values()) if (m.ref.alive && !m.ref.isKnocked && now - m.t < 30000 && hyp(p.x, p.y, m.x, m.y) < 16) near++;
            P = b.preBox = { t0: now, last: now, yes: rnd() < Heal.iq(p) * (near ? 1 : 0.55) + (Phase.stage(match) >= 2 ? 0.15 : 0) + lowC * 0.3 };
        }
        P.last = now;
        if (P.yes) p._boxWant = now + 300;
        if (P.yes && now - P.t0 < 1800 && Builds.enclosure(match, p).walls < 3) { p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 2500); return null; }
        if (P.yes) { p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 1200); }
    }
    if (threat && (td < (lowC > 0.3 ? rangeOf('RIFLE') : 10) || (threat === shotBy && td < rangeOf('RIFLE') * 1.1))) {
        const boxK = time ? 0.7 + (st(p, 'survival') + st(p, 'resources')) * 0.2 + lowC * 0.4 : 0.55 + (st(p, 'survival') + st(p, 'resources')) * 0.25 + lowC * 0.4;
        if (p.totalMaterials >= 40 && (td < 6 || Pulse.held(p, 'healBox', boxK, 3000, now)) && !(b.boxFail && now < b.boxFail)) {
            p.isBoxed = true; p.boxTimer = 2500; if (time) p._boxWant = now + 300;
            if (!b.boxSince) b.boxSince = now;
            // (en una final se cura con la caja entera)
            if (Builds.enclosure(match, p).walls >= Heal.wallsNeeded(p, 2 + Math.round(caution(match, p)) + (Lessons.has(b, 'heal') ? 1 : 0)) || p.totalMaterials < 60) { b.boxSince = 0; p.useHeal(false, match.storm, known); }
            // No consigue taparse (no cabe, le rompen las paredes...): deja de intentarlo un rato
            else if (now - b.boxSince > 2000) { b.boxSince = 0; b.boxFail = now + 5000; }
            return null;
        }
        b.boxSince = 0;
        // Sin caja posible: lo primero, cortarle la línea de tiro. Ya tapado (una pared, una casa, el
        // terreno), una cura rápida; si no, un muro hacia él o a la cobertura más cercana (disparando
        // por el camino), en vez de quedarse plantado a pecho descubierto con las curas encima
        if (Heal.smart(p, b, now)) {
            const cut = Heal.outOfSight(match, p, b.mem.get(threat.id) || threat, now);
            if (cut) { p._healCtx.hid = true; p.useHeal(false, match.storm, known); if (p.isHealing) return null; }
            else {
                if (td < 4.5 && hasGun(p)) { p.shootTarget = threat; p.shootMode = 'defend'; }
                if ((p.totalMaterials || 0) >= 10 && !(b.wallTry && now - b.wallTry > 900 && now - b.wallTry < 5000)) {
                    if (!b.wallTry || now - b.wallTry > 5000) b.wallTry = now;
                    p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 900);
                    return null;
                }
                if (!b.cover || now > b.cover.until) {
                    const c = World.findCover(p.x, p.y, threat.x, threat.y, 3, coverFilter(p, b, now, inZone));
                    b.cover = c ? { x: c.x, y: c.y, until: now + 2500 } : null;
                }
                if (b.cover && hyp(b.cover.x, b.cover.y, p.x, p.y) > 0.3) return b.cover;
            }
        }
        // Sin poder taparse y con él a la vista: o le dispara o se cura a pelo si está lejos
        if (td < 4.5 && hasGun(p)) { p.shootTarget = threat; p.shootMode = 'defend'; return null; }
        const okCover = coverFilter(p, b, now, inZone);
        if (!b.cover || now > b.cover.until) {
            const c = World.findCover(p.x, p.y, threat.x, threat.y, 4, okCover);
            b.cover = c ? { x: c.x, y: c.y, until: now + 2500 } : null;
        }
        if (b.cover && hyp(b.cover.x, b.cover.y, p.x, p.y) > 0.3 && Pulse.held(p, 'healCover', 0.5 + st(p, 'positioning') * 0.5, 2500, now)) return b.cover;
        // Ni caja ni cobertura y le está viendo: primero se aleja; curarse delante de él es regalarle la baja
        if (time && td < 8 && !b.cover && b.mem.get(threat.id) && memVisible(b.mem.get(threat.id), now) && Heal.smart(p, b, now) && !Heal.outOfSight(match, p, threat, now))
            return NoMats.escape(p, threat, now, match.storm, inZone);
    }
    if (!p.useHeal(false, match.storm, known) && !p.isHealing) {
        // No ha podido (o no compensa): deja de intentarlo un rato
        if (now - g.since > 1500) { g.done = true; b.healBlock = now + 4000; }
    }
    return null;
}

function tagMove(match, p, b, g, now, inZone, visibleFoe) {
    const e = g.target;
    const m = visibleFoe(e);
    if (!e.alive || b.tagShots <= 0 || now > b.tagUntil) { g.done = true; b.tagCd = now + 4000 + rnd() * 4000; return null; }
    const d = hyp(p.x, p.y, e.x, e.y);
    const range = rangeOf('RIFLE') * 0.92;
    if (m && d <= range) {
        // (con algo en medio no sale el tiro: a otro despejado, o un paso a un lado; ai/Surge.js)
        const clear = Surge.pickTag(match, p, b, now, range);
        if (!clear) { p.shootTarget = e; p.shootMode = 'tag'; const sd = Surge.sidestep(p, now, e); return inZone(sd.x, sd.y) ? sd : null; }
        p.shootTarget = clear; p.shootMode = p._tagPick.mode || 'tag';
        if (p.lastShotTime && now - p.lastShotTime < 60) b.tagShots--;
        // A distancia, sin acercarse más (no quiere la pelea entera)
        if (d < range * 0.7) { const ux = (p.x - e.x) / (d || 1), uy = (p.y - e.y) / (d || 1); const x = p.x + ux * 1.5, y = p.y + uy * 1.5; return inZone(x, y) ? { x, y } : null; }
        return null;
    }
    const mm = b.mem.get(e.id);
    if (!mm) { g.done = true; return null; }
    const x = mm.x + (p.x - mm.x) / (d || 1) * range * 0.85, y = mm.y + (p.y - mm.y) / (d || 1) * range * 0.85;
    return inZone(x, y) || Phase.stage(match) < 1 ? { x, y } : null;
}

function disengageMove(match, p, b, g, threat, td, now, inZone, selfDefense) {
    const e = g.target && g.target.alive ? g.target : threat;
    if (!e) { g.done = true; return null; }
    selfDefense();
    const mats = p.totalMaterials;
    // Encima de él y con materiales: caja y a curarse
    if (td < 3.5 && mats >= 50 && Thrift.may(match, p, now, 0.9)) {   // (si no le está buscando, se va andando: encajarse es regalarle el material y quedarse a su lado)
        if (Awake.boxedAway(match, p, b, now)) return null;   // (ya se ha tapado: a decidir otra cosa)
        p.isBoxed = true; p.boxTimer = 2500; return null;
    }
    // En las zonas finales, con todos cerca y sin que nadie vaya a por él, apartarse es seguir hacia su sitio si no pasa por el otro
    const r = b.rot;
    if (r && Phase.stage(match) >= 4 && hyp(p.x, p.y, r.x, r.y) > 0.8 && !Thrift.may(match, p, now, 0.9)) {
        const dr = hyp(p.x, p.y, r.x, r.y), de = hyp(p.x, p.y, e.x, e.y) || 1;
        if (((r.x - p.x) * (e.x - p.x) + (r.y - p.y) * (e.y - p.y)) / (dr * de) < 0.6) return { x: r.x, y: r.y };
    }
    // Huye de todos los que tiene a la vista, no solo de uno (el más cercano pesa más)
    let fx = 0, fy = 0, wsum = 0;
    for (const m of b.mem.values()) {
        if (!memVisible(m, now) || m.ref.isKnocked) continue;
        const dm = hyp(p.x, p.y, m.x, m.y);
        if (dm > 12) continue;
        const w = 1 / Math.max(0.5, dm);
        fx += m.x * w; fy += m.y * w; wsum += w;
    }
    const ex = wsum ? fx / wsum : e.x, ey = wsum ? fy / wsum : e.y;
    const okCover = coverFilter(p, b, now, inZone);
    if (!b.cover || now > b.cover.until) {
        const c = World.findCover(p.x, p.y, ex, ey, 5, okCover);
        b.cover = c ? { x: c.x, y: c.y, until: now + 3000 } : null;
    }
    if (b.cover) return b.cover;
    const d = hyp(p.x, p.y, ex, ey) || 1;
    const s = match.storm;
    let x = p.x + (p.x - ex) / d * 4, y = p.y + (p.y - ey) / d * 4;
    if (!inZone(x, y)) { x = (x + s.x) / 2; y = (y + s.y) / 2; }
    return { x, y };
}

function fightMove(match, p, b, g, now, inZone, visibleFoe, toZone) {
    const e = g.target;
    if (!e || !e.alive) { g.done = true; return null; }
    const m = visibleFoe(e);
    const mm = b.mem.get(e.id);
    if (!mm) { g.done = true; return null; }
    if (Mist.lost(p, e, now)) return Mist.hunt(p, b, g, mm, now);   // (no le ve: solo sabe dónde le vio o le oyó)
    const d = hyp(p.x, p.y, e.x, e.y) || 0.01;
    const agr = clamp(st(p, 'aggression') + b.tilt * 0.3);
    const mv = st(p, 'movement'), pos = st(p, 'positioning');
    const hasSG = !!p.inventory.shotgun, hasAR = !!p.inventory.rifle;
    if (m) { p.shootTarget = e; p.shootMode = 'commit'; }
    // Pelea ajena: entra por la espalda del que está encarado con el otro (ai/ThirdParty.js)
    const by = m && !e.isKnocked && ThirdParty.entry(match, p, b, g, e, now, unawareOf(e, p, now));
    if (by) { p.shootTarget = null; b.firstShot = { e, t: now }; return by; }
    // PRIMER DISPARO: le ha pillado desprevenido. El que sabe jugar no dispara en cuanto le ve (eso
    // le avisa): con escopeta se acerca agachado para el escopetazo; con fusil espera a que se pare
    // para el primer tiro (los pros, a la cabeza). Los malos muchas veces disparan antes de tiempo.
    const hasSG0 = !!p.inventory.shotgun;
    if (m && !e.isKnocked && unawareOf(e, p, now) && now - (p.lastThreatTime || 0) > 3000 && now - (p.lastShotTime || 0) > 3000) {
        let A = b.ambush;
        if (!A || A.e !== e || now > A.until + 4000) {
            const q = st(p, 'fightPick') * 0.5 + st(p, 'positioning') * 0.3 + pro(p, 'fightPick') * 0.2;
            A = b.ambush = { e, until: now + (hasSG0 ? 6000 : 1800), yes: rnd() < q * 1.1 - 0.15 };
        }
        if (A.yes && now < A.until) {
            const dd = hyp(p.x, p.y, e.x, e.y);
            if (hasSG0 && dd > 1.5 && dd < 9) {
                p.shootTarget = null; if (dd < 5) { p.crouch = true; b.crouchHold = now + 300; }
                b.firstShot = { e, t: now };
                return { x: e.x + (p.x - e.x) / dd * 0.9, y: e.y + (p.y - e.y) / dd * 0.9 };
            }
            if (!hasSG0 || dd >= 9) {
                const still = Math.hypot(e.vx || 0, e.vy || 0) * 20 < 0.15;
                if (!still) { p.shootTarget = null; b.firstShot = { e, t: now }; return null; }
            }
        }
    } else if (b.ambush && b.ambush.e === e && (!m || !unawareOf(e, p, now))) b.ambush.until = 0;
    else if (d < 6 && now - (mm.t || 0) < 1500 && World.hasLineOfSight(p.x, p.y, e.x, e.y)) {
        // Sabe que está justo detrás de una construcción (suya o del rival): edita su pared para
        // asomarse o rompe la del rival (lo resuelve Match con la pieza que haya en medio). Antes
        // se quedaba pegado a su propia pared sin hacer nada.
        p.shootTarget = e; p.shootMode = 'commit';
    } else if (Breaks.wantCoverShot(match, p, e, mm, now)) {
        // Se esconde detrás de un árbol, una roca, un coche o una pared de casa: dispara a eso
    }
    // Distancia buscada: con escopeta y agresivo (o rival tocado), encima; con fusil, a media distancia
    const hpT = p.hp + p.shield + (p.extraShield || 0);
    const weak = (mm.hpEst || 200) < 90;
    let pref = hasAR ? 4.5 - agr * 1.5 : 1.2;
    if (hasSG && (agr > 0.6 || weak) && hpT >= 70) pref = 1.0;
    if (!hasSG) pref = Math.max(pref, 3.5);
    // Control de distancias táctico (matchup de armas y salud):
    const eHasSG = !!Loot.gunOf(e, 'SHOTGUN');
    if (!hasSG && eHasSG) pref = Math.max(pref, 4.2 + (1 - agr) * 0.8); // kitear/retroceder si no tiene escopeta y el rival sí
    if (hpT < 70 && pos > 0.4) pref = Math.max(pref, 3.2);             // con poca vida no buscar 50/50 a quemarropa
    if (weak && (hasSG || agr > 0.5) && hpT >= 80) pref = 0.85;        // rival muy tocado: presionar la ventaja
    // Recargas: si recarga él, se le echa encima (con escopeta); si recarga uno mismo, se separa y,
    // si sabe construir y le tiene cerca, se tapa mientras tanto
    const enemyReload = mm.reloading && now - (mm.seenT || 0) < 1500;
    const am = myAmmo(p, now, d);
    if (enemyReload && hasSG && hpT >= 60 && Pulse.held(p, 'punish', 0.4 + st(p, 'fightPick') * 0.6, 1500, now)) pref = 1.0;
    // RUSH: los buenos se echan encima en cuanto hay ventana (tocado, recargando, curándose, o es
    // mucho peor que él) y no paran hasta tenerle pegado (escopeta o boxfight)
    const rushK = pro(p, 'fightPick') * 0.4 + pro(p, 'aim') * 0.3 + pro(p, 'build') * 0.3 + (agr > 0.6 ? 0.15 : 0);
    if (hasSG && hpT >= 75 && rushK > 0.05) {
        if (!b.rushUntil || now > b.rushUntil + 1500) {
            const gapLvl = mechOf(p) - (e.ovr || 60) / 100;
            // (encajado en su caja: le rompe la pared y entra con escopeta en vez de esperar fuera)
            const boxedIn = d < 6 && Builds.enclosure(match, e).walls >= 3;
            const window = weak || enemyReload || e.isHealing || boxedIn || (m && unawareOf(e, p, now)) || gapLvl > 0.12;
            const aliveK = clamp((match.alivePlayers.length - 4) / Math.max(6, match.participants.length - 4));
            const calm = b.mind && b.mind.type === 'closed' ? 1 - aliveK * 0.6 : 1 - aliveK * 0.3;
            if (window && Pulse.held(p, 'rush', rushK * 1.6 * calm, 1500, now)) {
                b.rushUntil = now + 4000 + rushK * 3000;
                say(match, p, 'rush', '¡Rusheando a ' + (e.nombre || 'su rival') + '!', now, 8000);
            }
        }
        if (b.rushUntil && now < b.rushUntil && LowHp.risky(p, e)) { b.rushUntil = 0; say(match, p, 'low', 'Me he quedado low, me tapo', now, 8000); }
        if (b.rushUntil && now < b.rushUntil) { pref = 0.55; b.sprintRush = now + 300; }
    }
    // El plan de la pelea (ai/Plan.js): desgaste, presión, altura o reset
    {
        const P = Plan.update(match, p, b, e, mm, !!m, now);
        const A = Plan.apply(match, p, b, g, e, P, pref, d, !!m, now, inZone);
        pref = A.pref;
        if (A.hold && Pair.pushDist(match, p, e, d, pref, now) === pref) return A.move;
        pref = Pair.pushDist(match, p, e, d, pref, now);   // (dúo: le han roto el escudo, entran los dos)
    }
    if (!am.ready) {
        pref = Math.max(pref, 5);
        if (d < 5 && p.totalMaterials >= 40 && (b.reloadBox || 0) < now - 3000 && Pulse.held(p, 'reloadBox', 0.15 + st(p, 'build') * 0.85, 2500, now)) b.reloadBox = now;
        if (now - (b.reloadBox || 0) < 1800) { p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 600); return null; }
    }
    // Altura: los que se posicionan bien buscan el terreno alto cercano
    if (pref > 2 && pos > 0.45 && (!b.hgAt || now > b.hgAt)) {
        b.hgAt = now + 2200;
        b.hg = World.findHighGround(p.x, p.y, 3, 3, inZone);
    }
    let ax, ay;
    // Solo con escopeta contra un fusil: se acerca de cobertura en cobertura (los que se posicionan
    // bien), en vez de correr a campo abierto comiéndose las balas
    const hisAR = !!LongGun.held(e);
    if (m && !hasAR && hasSG && hisAR && d > 2.5) {
        let cv = b.pushCover;
        if (!cv || now > cv.until || (!cv.none && hyp(cv.x, cv.y, p.x, p.y) < 0.3)) {
            const k = 0.45;
            const c = rnd() < 0.3 + pos * 0.7 ? World.findCover(p.x + (e.x - p.x) * k, p.y + (e.y - p.y) * k, e.x, e.y, 2.5, inZone) : null;
            cv = b.pushCover = c && hyp(c.x, c.y, e.x, e.y) < d - 0.5 ? { x: c.x, y: c.y, until: now + 2500 } : { until: now + 1500, none: true };
        }
        if (!cv.none) return { x: cv.x, y: cv.y };
    }
    // Sin materiales: pelea desde un árbol, una roca o una pared y se asoma desde ahí
    if (m) { const cs = NoMats.coverSpot(p, b, e, d, now, inZone); if (cs) return cs; }
    if (!m) {
        // No le ve: va a donde cree que está (extrapola su carrera si sabe leer la pelea)
        const pp = predictPos(p, mm, now);
        ax = pp.x; ay = pp.y;
    } else if (b.hg && pref > 2) {
        ax = b.hg.x; ay = b.hg.y;
    } else {
        const ux = (p.x - e.x) / d, uy = (p.y - e.y) / d;
        const k = clamp(pref - d, -1.5, 1.5);
        ax = p.x + ux * k; ay = p.y + uy * k;
    }
    // Strafe: los que se mueven bien cambian de lado rápido y con más amplitud;
    // los que se posicionan bien buscan el ángulo de hombro derecho (right-hand peek)
    const ux = (p.x - e.x) / d, uy = (p.y - e.y) / d;
    const mvP = pro(p, 'movement');
    // Cambian de lado sin compás (no se les puede leer); los que se mueven bien, antes, con más amplitud y al
    // notar el golpe (ai/Pulse.js)
    const side = Pulse.swing(p, 'strafe', 950 - mv * 500 - mvP * 180, now, mv * 0.6);
    const amp = 0.15 + mv * 0.45 + mvP * 0.3;
    const rightBias = pos > 0.48 ? 0.35 * pos : 0; // sesgo al ángulo derecho
    const effectiveSide = side + rightBias;
    let gx = ax - uy * amp * effectiveSide, gy = ay + ux * amp * effectiveSide;
    if (!inZone(gx, gy) && Phase.stage(match) >= 1) { gx = ax; gy = ay; if (!inZone(gx, gy)) { const z = toZone(gx, gy); gx = z.x; gy = z.y; } }
    // Perdido de vista demasiado tiempo: deja la pelea
    if (!m && now - (mm.seenT || 0) > 3500 && !(g.siege && now - mm.t < 3000)) g.done = true;
    return { x: gx, y: gy };
}

// Tiempo de reacción al empezar a disparar a alguien nuevo (reflejos; más si le pillan por sorpresa)
export function reactionMs(p, surprised) {
    const r = st(p, 'reflexes'), rP = pro(p, 'reflexes');
    return Math.max(35, (surprised ? 520 : 240) - r * (surprised ? 330 : 170) - rP * (surprised ? 170 : 90) + rnd() * 60 * (1 - rP * 0.7));
}

// Ventaja mecánica de los pros en cada disparo (Match.worldShot): multiplica la probabilidad de
// acierto. Puntería pro del que dispara (micro-correcciones, tracking) y esquiva pro del blanco
// (strafe, saltos y piezas a tiempo); compostura pro: no se le va la mano yendo low
export function shotEdge(a, b) {
    const aimP = pro(a, 'aim');
    const lowA = a.hp + (a.shield || 0) + (a.extraShield || 0) < 80 ? pro(a, 'composure') * 0.1 : 0;
    // (y al pro, cuesta mucho más darle: strafe, saltos y piezas a tiempo)
    const dodge = 1 / (1 + pro(b, 'movement') * 0.35 + pro(b, 'build') * 0.15);
    // Postura: agachado y quieto es más estable al disparar y ofrece menos cuerpo; deslizándose o
    // trepando se dispara peor; al que se desliza cuesta darle, al que trepa no
    const still = (q) => Math.hypot(q.vx || 0, q.vy || 0) < 0.012;
    let k = 1;
    if (a.crouch && still(a)) k *= 1.08;
    if (a._slide) k *= 0.8;
    return (1 + aimP * 0.9 + lowA) * k * dodge;
}

// Puntería según cómo se mueven DE VERDAD tirador y blanco (igual para bots y jugador):
//  · Tirador: quieto apunta mejor; andando algo peor; sprintando bastante peor; en el aire, mucho
//    (los que apuntan bien lo compensan).
//  · Blanco: los saltos (los pros le siguen igual), agacharse y deslizarse. Lo que se mueve de lado y
//    los cambios de dirección los lleva la mira que le persigue (Aim.js).
export function trackSkill(a) { return clamp(st(a, 'aim') * 0.6 + st(a, 'reflexes') * 0.25 + pro(a, 'aim') * 0.15); }
export function motionAim(a, b, dist, now) {
    const tr = trackSkill(a), aimP = pro(a, 'aim');
    let k = 1;
    const sa = Math.hypot(a.vx || 0, a.vy || 0) * 20;          // unidades/s
    if (a.airborne || a.isShockwaving) k *= 0.62 + aimP * 0.28;
    else if (sa > 0.1) k *= 1 - clamp(sa / 1.3) * (a.sprint ? 0.42 : 0.3) * (1 - tr * 0.55);
    const vx = (b.vx || 0) * 20, vy = (b.vy || 0) * 20;
    const ux = (b.x - a.x) / (dist || 1), uy = (b.y - a.y) / (dist || 1);
    const along = vx * ux + vy * uy;
    const lat = Math.hypot(vx - along * ux, vy - along * uy);
    if (b.airborne || b.isShockwaving) k *= 1 - 0.22 * (1 - aimP * 0.8) * (1 - tr * 0.3);
    else if (b._mantle) k *= 1.1;
    if (b.crouch && lat < 0.2) k *= 0.88;
    if (b._slide) k *= 0.85;
    // Un blanco quieto (curándose, picando, mirando) a distancia y uno mismo quieto: tiros cómodos
    if (dist > 4) {
        if (Math.hypot(vx, vy) < 0.05 && sa < 0.1 && !b.airborne) k *= 1.06 + tr * 0.1;
    }
    return k;
}

// Tiros a la cabeza: los pros los buscan y los clavan mucho más (multiplica la probabilidad)
export function hsEdge(a, b, now) {
    let k = 1 + pro(a, 'aim') * 0.9;
    // Primer tiro preparado (le esperó desprevenido): busca la cabeza
    const f = a.brain && a.brain.firstShot;
    if (f && b && f.e === b && now - f.t < 1500 && now - (a.lastShotTime || 0) > 1500) k *= 1.3 + pro(a, 'aim') * 1.2;
    return k;
}

// Texto corto para la interfaz y el mini modal
export function describe(p) {
    const b = p.brain;
    const style = STYLES[p.style] || STYLES.balanced;
    if (!b) return { thought: p.lastDecision || '', why: '', style };
    const known = [];
    const now = Date.now();
    for (const m of b.mem.values()) known.push({ name: m.ref.nombre, by: m.by, d: Math.round(hyp(p.x, p.y, m.x, m.y) * 8), fresh: memVisible(m, now) });
    known.sort((a, z) => a.d - z.d);
    const bd = p.team != null && p._matchRef && p._matchRef._boards ? p._matchRef._boards[p.team] : null;
    return {
        thought: b.thought, why: b.why, style, tilt: b.tilt, known: known.slice(0, 4),
        target: b.goal && b.goal.target ? b.goal.target.nombre : null,
        comms: bd ? bd.log.slice(0, 4) : [], history: b.history.slice(0, 4), ctx: b.ctx
    };
}
// Dúos (ai/Duo.js): le pasa las utilidades del cerebro
Duo.init({ st, memVisible, say, boardOf, walkable: (x, y) => !World.ready || World.isWalkable(x, y) });
Vigia.init({ edgeTime: stormEdgeTime, hasGun, WALK, say });
Early.init({ say, hasGun });
Marks.init({ say, compass });
Surge.init({ st, memVisible, say, rangeOf, teamDamage: Duo.teamDamage, unawareOf });
