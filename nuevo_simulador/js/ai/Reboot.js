// Dúos: devolver al compañero eliminado (tarjeta y Reboot Van) sin suicidarse.
// El superviviente echa cuentas antes de ir: si le da tiempo a coger la tarjeta antes de que caduque, si
// luego hay una furgoneta a la que llegar y aguantar los 10 s, cuánta tormenta se come por el camino y
// qué rivales sabe que hay por allí (solo los que ha visto u oído). Si sale a cuenta, va decidido (no
// cambia de idea a cada segundo); si no, sigue con su partida, y con la tarjeta ya cogida lo vuelve a
// mirar cuando se despeja. Quien lee mejor la partida mide mejor el riesgo.
import { VAN_R } from '../reach.js';
import * as Builds from '../Builds.js';
import { st, stormEdgeTime } from './Brain.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const SPEED = 1.05;      // unidades/s yendo a pie con prisa (algo menos que corriendo: hay rodeos)
const NEAR_VAN = VAN_R;  // desde aquí se puede reanimar
const seen = (m, now) => m.seenT && now - m.seenT < 700;

export const cardOf = (match, mate) => (match.floorLoot || []).find(it => it.loot.type === 'CARD' && it.loot.owner === mate.id) || null;

// Peligro que recuerda alrededor de un punto (0 = nadie; 1 = uno encima, a la vista)
function dangerAt(p, b, x, y, now, reach) {
    let v = 0;
    for (const m of b.mem.values()) {
        const e = m.ref;
        if (!e || !e.alive || e.isKnocked || e.pendingDeath || (p.team != null && e.team === p.team)) continue;
        if (m.by === 'intuición') continue;
        const age = now - m.t;
        if (age > 9000) continue;
        const d = hyp(m.x, m.y, x, y);
        if (d < reach) v += (1 - d / reach) * (1 - age / 9000 * 0.7) * (seen(m, now) ? 1 : 0.75);
    }
    return Math.min(1.2, v);
}

// Segundos de tormenta que se come: llega en `arrive` s, se queda `stay` y vuelve a la zona siguiente
function stormSecs(match, p, x, y, arrive, stay, now) {
    const s = match.storm, cfg = match.STORM_CONFIG[match.phaseIndex];
    if (!cfg || !cfg.close) return 0;
    const out = Math.max(0, hyp(x, y, s.x, s.y) - s.radius) / SPEED;           // de la tormenta de ahora
    const edge = stormEdgeTime(match, x, y, now) / 1000;
    let sec = Math.max(0, arrive + stay - Math.max(edge, arrive - out));
    // Volver: si acaba y la zona ya se ha cerrado del todo, lo que quede hasta dentro
    const el = (now - match.lastPhaseChange) / 1000;
    const end = match.phaseState === 'WAITING' ? cfg.wait / 1000 - el + cfg.close / 1000 : cfg.close / 1000 - el;
    const back = Math.max(0, hyp(x, y, s.targetX, s.targetY) - s.targetRadius) / SPEED;
    if (back > 0) sec += clamp(arrive + stay + back - Math.max(0, end), 0, back);
    return sec;
}

// La mejor furgoneta saliendo de (x, y): cerca, sin tormenta encima y sin rivales conocidos
function bestVan(match, p, b, x, y, delay, channel, now) {
    const dps = match.storm.dmgConfig || 1;
    let best = null;
    for (const v of match.rebootVans || []) {
        const secs = Math.max(0, hyp(x, y, v.x, v.y) - NEAR_VAN) / SPEED;
        const storm = stormSecs(match, p, v.x, v.y, delay + secs, channel, now) * dps;
        const danger = dangerAt(p, b, v.x, v.y, now, 6.5);
        const cost = secs + storm * 0.6 + danger * 18 - (b.van === v ? 9 : 0);
        if (!best || cost < best.cost) best = { v, secs, storm, danger, cost };
    }
    return best;
}

// Opción de ir a por el compañero: { score, x, y, why } o null. c = { hpT, nearest, nd, sync }
export function plan(match, p, b, c, now) {
    const mate = p.teammate;
    if (!mate || !mate.globalPlayer || mate.alive || mate.isKnocked || !(match.rebootVans || []).length) { b.van = null; return null; }
    const gs = st(p, 'gameSense'), hp = p.hp, dps = match.storm.dmgConfig || 1;
    const full = (match.REBOOT_DURATION_MS || 10000) / 1000;
    const closeFoe = c.nearest && seen(c.nearest, now) ? clamp(1 - c.nd / 7) : 0;
    // Con el rival encima manda la pelea (o irse); tocado y con gente cerca, primero se cura
    const weak = c.hpT < 90 ? (90 - c.hpT) / 90 : 0;
    const base = 1.42 + c.sync * 0.12;
    const hurry = b.goal && b.goal.type === 'REBOOT' ? 0.15 : 0;     // ya iba: no cambia de idea

    if (!mate.cardTaken) {
        b.van = null;
        if (!(mate.cardTimer > 0)) return null;
        const card = cardOf(match, mate);
        if (!card) return null;
        const secs = Math.max(0, hyp(p.x, p.y, card.x, card.y) - 0.35) / SPEED, left = mate.cardTimer / 1000;
        if (secs > left) return null;
        const storm = stormSecs(match, p, card.x, card.y, secs, 0, now) * dps;
        const van = bestVan(match, p, b, card.x, card.y, secs, full, now);
        // Sin furgoneta a la que llegar, la tarjeta no sirve (al lado, se coge igual: la zona cambia)
        if (!van || van.storm > hp * 0.3) { if (secs > 2.5 || storm > 5) return null; }
        if (storm > hp * 0.3) return null;
        const danger = dangerAt(p, b, card.x, card.y, now, 6);
        const slack = clamp((left - secs - 6) / 25);                 // con tiempo de sobra puede esperar a curarse
        // A unos pasos y con vida: es un segundo, y una vez cogida ya no caduca
        const quick = secs < 3.5 && c.hpT >= 100 ? 0.4 : 1;
        const score = base + hurry + (secs < 3.5 ? 0.15 : 0)
            - (danger * (0.45 + gs * 0.35) + closeFoe * (0.45 + gs * 0.25)) * quick
            - weak * (0.35 + slack * 0.35) - storm / Math.max(1, hp) * 1.2 - Math.max(0, secs - 12) * 0.015;
        return { score, x: card.x, y: card.y, why: `Va a por la tarjeta de ${mate.nombre} (${Math.round(secs)} s)` };
    }

    const doing = p.rebootTimer > 0 ? p.rebootTimer / 1000 : full;
    const van = bestVan(match, p, b, p.x, p.y, 0, doing, now);
    if (!van || van.storm > hp * 0.25) { b.van = null; return null; }
    b.van = van.v;
    // Reanimar son 10 s quieto y haciendo ruido: cuenta más el peligro, salvo que ya acabe
    const almost = p.isRebooting && doing < 3 ? 0.4 : 1;
    // (con la vida llena se atreve con alguien a media distancia; tocado, no)
    const nerve = (1 - clamp((c.hpT - 110) / 90) * 0.4) * almost;
    const score = base + hurry - van.danger * (0.55 + gs * 0.35) * nerve - closeFoe * (0.6 + gs * 0.25) * nerve
        - weak * 0.7 * almost - van.storm / Math.max(1, hp) * 1.5 - Math.max(0, van.secs - 15) * 0.02;
    return { score, x: van.v.x, y: van.v.y, why: `Lleva la tarjeta de ${mate.nombre} a la furgoneta de ${van.v.spot}` };
}

// Ejecución: a dónde moverse ({x, y}) o null para quedarse quieto. threat/td = rival a la vista más cercano
export function move(match, p, b, g, now, threat, td, selfDefense) {
    const mate = p.teammate;
    const stop = () => { p.isRebooting = false; g.done = true; return null; };
    if (!mate || mate.alive || mate.isKnocked) return stop();
    if (!mate.cardTaken) {
        const card = cardOf(match, mate);
        p.isRebooting = false;
        if (!card) return stop();
        selfDefense();
        return { x: card.x, y: card.y };
    }
    const van = b.van;
    if (!van) return stop();
    p._rebootVanTarget = van;
    if (hyp(p.x, p.y, van.x, van.y) > NEAR_VAN) { p.isRebooting = false; selfDefense(); return { x: van.x, y: van.y }; }
    // En la furgoneta: si le dan o se le echan encima, lo deja (lo que llevaba se guarda) y se defiende
    const hpT = p.hp + (p.shield || 0) + (p.extraShield || 0), left = p.rebootTimer > 0 ? p.rebootTimer : match.REBOOT_DURATION_MS;
    const shot = p.lastThreat && p.lastThreat.alive && now - (p.lastThreatTime || 0) < 900;
    const onTop = threat && td < 3.5;
    if ((shot || onTop) && !(left < 2500 && hpT > 70)) {
        p.isRebooting = false;
        b.nextThink = Math.min(b.nextThink || now, now);
        selfDefense();
        return null;
    }
    // Se encierra antes de empezar si tiene con qué (los que construyen bien y con cabeza, casi siempre)
    if (b.vanBox == null || b.vanBox.van !== van) b.vanBox = { van, at: now, want: Math.random() < 0.35 + st(p, 'build') * 0.35 + st(p, 'gameSense') * 0.3 };
    if (b.vanBox.want && (p.totalMaterials || 0) >= 40) {
        p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 1500); b.coverUntil = now + 1500;
        if (Builds.enclosure(match, p).walls < 4 && now - b.vanBox.at < 2500) { p.isRebooting = false; return null; }
    }
    p.isRebooting = true;
    return null;
}
