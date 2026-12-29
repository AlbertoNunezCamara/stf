// ===================== FASTIDIAR LAS ROTACIONES =====================
// El que ya está bien puesto (dentro de la zona que viene, entero y con tiempo) no regala el paso: al que llega
// rotando le mete ráfagas si va al descubierto, y si va construido le rompe la pieza de delante, para que gaste
// materiales y se quede a medias con la tormenta detrás. Es cuando menos puede devolverlo.
//  · Bien puesto: cuanto mejor coloca y elige las peleas, más lo hace y mejor escoge a quién.
//  · Mal puesto y bueno: nada, su sitio es lo primero (ai/Priority.js).
//  · Mal puesto y de poca media: se pone a disparar igual cuando tendría que estar rotando. Es un error suyo.
// Aprieta más a los humanos que a los bots (`prey`; decisión del usuario): entre bots, todo esto adelantaba muertes y
// dejaba menos gente viva en las últimas zonas. Solo cambia a quién elige y cuánto insiste: ni puntería, ni daño, ni
// ver más. Solo cuenta con el que está viendo, y no se juntan más de tres con el mismo (con un bot, uno).
// Al humano que va SIN CUBRIR (ni paredes, ni coche, ni roca) es a quien más: quieto o andando, rotando o ya dentro,
// le dispara todo el que esté en condiciones, desde más lejos, y no para hasta que se tapa.
// La ráfaga la lleva ai/Siege.js: b.siege = { id, mode: 'rota', cut, until }.
// =============================================================================
import * as Builds from '../Builds.js';
import * as Cloak from '../Cloak.js';
import { World } from '../World.js';
import * as Phase from './Phase.js';
import * as Priority from './Priority.js';
import * as Calm from './Calm.js';
import * as Targets from './Targets.js';
import * as Pulse from './Pulse.js';
import { rangeOf } from './Range.js';

const rnd = Math.random, st = (p, k) => Builds.stat(p, k);
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const dbg = (k) => { const D = globalThis.__bfDbg; if (D) D[k] = (D[k] || 0) + 1; };
const CROWD = 3;                                                     // a la vez con el mismo, como mucho
// ¿Es de los que hay que apretar? (el jugador y los invitados de una sala)
export const prey = (e) => !!e.isHuman;
// Un humano al descubierto para p (s: match.sightBetween(p, e))
export const bare = (match, p, e, s) => prey(e) && !!s && s.visible && !s.piece && !e.isBoxed && !World.bodyCovered(e, p) && Builds.enclosure(match, e).walls < 2;
const life = (p) => (p.hp || 0) + (p.shield || 0) + (p.extraShield || 0);
const skill = (p) => clamp(st(p, 'positioning') * 0.35 + st(p, 'gameSense') * 0.25 + st(p, 'fightPick') * 0.25 + st(p, 'aggression') * 0.15);

// De poca media y fuera de sitio: se entretiene disparando en vez de rotar (dura unos segundos)
export function careless(match, p, now) {
    // (poca media para la sala en la que está: el tercio de abajo)
    let R = ranks.get(match);
    if (!R) ranks.set(match, R = match.participants.map(q => q.ovr || 60).sort((a, b) => a - b));
    let i = 0;
    while (i < R.length && R[i] < (p.ovr || 60)) i++;
    const low = clamp((0.38 - i / R.length) / 0.38);
    return low > 0 && Pulse.held(p, 'harass', (0.25 + low * 0.5) * (1.15 - Priority.wit(p) * 0.6), 6000, now);
}
const ranks = new WeakMap();                                         // partida -> medias ordenadas
const at = (p, now) => { const K = p.brain && p.brain.siege; return K && K.mode === 'rota' && now < K.until ? K.id : null; };
export const on = (p, now) => at(p, now) != null;

// Siege.tick: ¿hay alguien rotando a quien fastidiar? Devuelve la ráfaga o null.  H: { edge, inNext }
export function choose(match, p, b, now, H) {
    if (now < (b.harassAt || 0)) return null;
    b.harassAt = now + 260 + rnd() * 160;
    const stg = Phase.stage(match), hp = life(p), am = p._ammo || {}, res = p.ammoReserve || {};
    if (stg < 1 || !p.inventory.rifle || hp < 65 || (am.RIFLE || 0) + (am.PISTOL || 0) + (res.RIFLE || 0) < 15) return null;
    const well = H.inNext(p.x, p.y) && H.edge(p.x, p.y) > 5000, bad = !well && careless(match, p, now);
    // (al que va sin cubrir le vale con tener él tiempo de sobra, aunque aún no esté en su sitio)
    const fine = H.edge(p.x, p.y) > 11000;
    if (!well && !bad && !fine) return null;
    const usual = (well || bad) && stg >= 2 && hp >= 90;
    const k = skill(p), reach = 8 + (bad ? 1 : k * 5), moving = Phase.isMoving(match), z = match.storm;
    // (con media partida por delante, con cabeza; en el final, dejar pasar a uno es quedarse sin sitio)
    const push = bad ? 0 : stg < 3 ? -0.3 : stg < 4 ? -0.12 : 0.12, pushH = 0.2 + (stg < 3 ? 0 : 0.12);
    // (los demás que le tienen a tiro: ponerse a disparar es enseñarse a ellos; el que elige bien lo mira)
    let eyes = 0;
    for (const m of b.mem.values()) { const o = m.ref; if (o && o.alive && !o.isKnocked && m.by !== 'intuición' && now - m.t < 4000 && (p.team == null || o.team !== p.team) && hyp(m.x, m.y, p.x, p.y) < 5) eyes++; }
    const shown = bad ? 0 : Math.max(0, eyes - 1) * (0.02 + k * 0.06) * (Builds.enclosure(match, p).walls >= 3 ? 0.4 : 1);
    let best = null, bv = 0;
    for (const m of b.mem.values()) {
        const e = m.ref;
        if (!e || !e.alive || e.isKnocked || e.pendingDeath || e.inBus || e.isFlying || (p.team != null && e.team === p.team) || !m.seenT || now - m.seenT > 700 || Cloak.hides(e, p, now)) continue;
        // (rotando: se mueve y aún no está donde tiene que estar)
        const v = Math.hypot(e.vx || 0, e.vy || 0) * 20, d = hyp(p.x, p.y, e.x, e.y);
        const off = !usual || v < 0.25 || d < 1 || d > reach + (prey(e) ? 2 : 0) || (!moving && hyp(e.x, e.y, z.targetX, z.targetY) < z.targetRadius * 0.7);   // (o está entrando por la raya)
        if ((off && !prey(e)) || d > rangeOf('RIFLE')) continue;
        const s = match.sightBetween(p, e, now);
        if (!s.visible || (s.piece && s.piece.static)) continue;
        const open = bare(match, p, e, s) && d < reach + 6;
        if (off && !open) continue;
        const own = s.piece && Builds.isMine(s.piece, p);
        if (own && st(p, 'build') < 0.35) continue;                    // (no sabe abrir su pared para asomarse)
        const hum = prey(e), max = hum ? CROWD : 1;
        if (Targets.focusOn(match, e, p, now) >= max) continue;
        let n = 0;
        for (const q of match.alivePlayers) if (q !== p && at(q, now) === e.id && ++n >= max) break;
        if (n >= max) continue;
        const est = m.hpEst != null ? m.hpEst : 170, late = H.edge(e.x, e.y) < 8000 ? 1 : 0;
        const w = (bad ? 0.5 : 0.3 + k * 0.5) + (hum ? pushH + (open ? 0.35 : 0) : push - 0.35) + (b.harassed === e.id ? 0.2 : 0) + late * 0.15 + (est < 120 ? 0.15 : 0) + (s.piece ? 0 : 0.12) + (e.shootTarget && e.shootTarget !== p ? 0.08 : 0)
            - (d / 10) * 0.25 - n * 0.12 - (own ? 0.08 : 0) - (hp < 130 ? 0.15 : 0) - Math.min(0.35, shown) * (hum ? 0.5 : 1) - Calm.peace(match, p, now) * (bad || hum ? 0 : 0.15) + (rnd() - 0.5) * 0.15;
        if (w > bv) { bv = w; best = { e, s, late, open }; }
    }
    if (!best || rnd() > bv) return null;
    const { e } = best, cut = rnd() < 0.15 + k * 0.85;                 // (el flojo dispara al bulto; el bueno, a la pieza de delante)
    b.harassed = e.id;                                                 // (mientras siga pasando, a por el mismo)
    dbg('ROTA ' + (best.open ? 'humano sin cubrir, ' : '') + (bad ? 'mal puesto' : 'bien puesto') + (best.s.piece ? ' tapado' : ' al descubierto'));
    return { K: { id: e.id, mode: 'rota', cut, bad, t0: now, hp, until: now + 1500 + k * 900 + rnd() * 600 },
        text: best.open ? `${e.nombre} va sin cubrirse: le dispara` : bad ? `Se entretiene disparando a ${e.nombre} en vez de rotar` : best.s.piece ? `${e.nombre} rota construido: no le deja pasar` : `${e.nombre} llega rotando: le fastidia la entrada` };
}

// Siege.fire: ¿sigue con la ráfaga? Mientras el otro siga pasando, el que sabe no le suelta (hasta unos segundos);
// si le da un tercero, o ese intercambio le está saliendo caro, lo deja y se tapa
export function keep(match, p, K, e, now) {
    const k = skill(p), z = match.storm;
    if (!K.bad) {
        if (p.lastAttacker && p.lastAttacker !== e && (p.lastAttackerTime || 0) > K.t0 && Pulse.held(p, 'harassOut', 0.4 + k * 0.6, 3000, now)) return false;
        if (K.hp - life(p) > 75 - k * 35) return false;
    }
    const v = Math.hypot(e.vx || 0, e.vy || 0) * 20, passing = bare(match, p, e, match.sightBetween(p, e, now)) || v > 0.2 && (Phase.isMoving(match) || hyp(e.x, e.y, z.targetX, z.targetY) > z.targetRadius * 0.65);
    if (passing && K.until - now < 400 && now - K.t0 < (prey(e) ? 3500 + k * 4500 : 1500 + k * 1500)) K.until = now + 400;
    return true;
}
