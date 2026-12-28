// =============================================================================
// Heal.js — cabeza con las curas
// -----------------------------------------------------------------------------
// Qué cura usar según el momento, cuándo dejarla a medias, tener la caja hecha antes
// de empezar y rehacerla si se la rompen, curarse en el momento justo (tras bajar a
// alguien, antes de rotar), ir a por curas cuando faltan, turnarse en dúos y tirar
// salpicones (cuando el juego permita lanzarlos: match.throwSplash).
// Todo depende de las stats: gestión de recursos, cabeza, supervivencia y temple.
// MatchPlayer.useHeal / tickHeal y Brain llaman aquí.
// =============================================================================
import * as Builds from '../Builds.js';
import { World } from '../World.js';
import { ITEMS } from '../constants_utils.js';
import * as Phase from './Phase.js';
import { BODY } from '../ballistics.js';

const rnd = Math.random;
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const S = (p, k) => Builds.stat(p, k);
const SLOTS = ['slot3', 'slot4', 'slot5'];
const LONG = 2000; // ms: a partir de aquí una cura es "larga" (escudo grande, botiquín)

// Lo bien que gestiona las curas (0-1)
export function iq(p) {
    if (p._healIq != null && p._healIqAt === p.stats) return p._healIq;
    p._healIqAt = p.stats;
    return (p._healIq = clamp(S(p, 'resources') * 0.45 + S(p, 'gameSense') * 0.3 + S(p, 'survival') * 0.25));
}
// Lo bien que reacciona si le pillan curándose (0-1)
function nerve(p) { return clamp(S(p, 'composure') * 0.4 + S(p, 'gameSense') * 0.3 + S(p, 'survival') * 0.3); }

const has = (p, key) => SLOTS.some(s => p.inventory[s] && p.inventory[s].key === key && p.inventory[s].count > 0);
export function count(p, pred) {
    let n = 0;
    for (const s of SLOTS) { const it = p.inventory[s]; if (it && it.count > 0 && ITEMS[it.key] && ITEMS[it.key].type !== 'UTILITY' && (!pred || pred(ITEMS[it.key]))) n += it.count; }
    return n;
}

// ---------- 1 y 2: qué cura usar ----------
// MatchPlayer.useHeal ya ha puntuado cada objeto con sus reglas básicas; aquí se corrige según el
// momento (Brain deja el contexto en p._healCtx: fase, paredes de la caja, peligro)
export function adjust(p, key, info, score, panic) {
    if (score <= 0 || p.isHuman) return score;
    const k = iq(p), ctx = p._healCtx && Date.now() - p._healCtx.at < 1500 ? p._healCtx : {};
    const hp = p.hp, sh = p.shield || 0;
    const isHp = info.type === 'HEAL_HP', isSh = info.type === 'HEAL_SHIELD';
    // Rival cerca y la caja a medias: nada largo (los buenos lo tienen clarísimo; los malos no tanto)
    if (ctx.danger && info.timeToUse >= LONG && !(ctx.walls >= 4)) score *= 1 - (0.25 + k * 0.6);
    // Mucho escudo y poca vida: la vida primero
    if (!panic && hp < 60 && sh >= 75 && isHp) score += 30 * k;
    // Al principio: los buenos priorizan escudos (empezar las peleas con 200)...
    if (!panic && ctx.phase != null && ctx.phase <= 1 && sh < 100 && !ctx.danger && isSh) score += 22 * k;
    // ...y guardan las curas grandes para el final: el botiquín solo si falta mucha vida y no
    // tiene vendas que lo arreglen
    if (!panic && key === 'MEDKIT' && ctx.phase != null && ctx.phase <= 2) {
        const missing = 100 - hp, smallOk = hp < 75 && has(p, 'BANDAGE');
        if (missing < 50 || smallOk) score *= 1 - k * 0.65;
    }
    return score;
}

// Los que no gestionan bien a veces cogen lo que no toca (de entre lo que sirve)
export function misPick(p, cands) {
    if (p.isHuman || cands.length < 2) return null;
    if (rnd() < (1 - iq(p)) * 0.28) return cands[Math.floor(rnd() * cands.length)];
    return null;
}

// Empieza una cura: lleva la cuenta del daño que le hacen mientras
export function started(p, now) { p._healDmg = 0; p._healStart = now; p._healDecided = 0; }

// ---------- 3: ¿deja la cura si le disparan? ----------
// Antes cualquier impacto la cortaba siempre. Ahora decide: si le queda poco, la acaba; si le están
// dando de verdad, la deja y se tapa o pelea. Los buenos aciertan casi siempre; los malos también la
// dejan muchas veces, pero a veces siguen curándose bajo el fuego (o la dejan sin motivo)
export function cancelOnHit(p, now, dmg) {
    p._healDmg = (p._healDmg || 0) + Math.max(0, dmg || 0);
    const rem = p.waitTime || 0, k = nerve(p);
    if (rem <= 200) return false;                               // ya casi está: la acaba
    const should = rem > 450 || p._healDmg >= 20;
    const right = 0.55 + k * 0.43;
    const cancel = should ? rnd() < right : rnd() < (1 - right) * 0.6;
    p._healCancelWhy = cancel ? (should ? 'le están dando' : 'se pone nervioso') : (should ? 'sigue curándose bajo el fuego' : 'la acaba');
    return cancel;
}

// ---------- 3 y 4: vigilar la caja mientras se cura ----------
// Le rompen una pared o le entra alguien encima: rehace la caja y, si la cura es larga, la deja.
// Devuelve true si ha cortado la cura
export function watch(match, p, b, now, foes, say) {
    if (!p.isHealing || p.isHuman || !World.ready) { b.healWalls = null; return false; }
    const w = Builds.enclosure(match, p).walls;
    const prev = b.healWalls;
    b.healWalls = w;
    let near = null, nd = Infinity;
    for (const f of foes) { const d = hyp(p.x, p.y, f.x, f.y); if (d < nd) { nd = d; near = f; } }
    const broken = prev != null && w < prev && nd < 9;
    const onTop = nd < 2.2 && !(w >= 3 && outOfSight(match, p, near, now));   // (con la pared en medio, que esté pegado no obliga a soltarla)
    if (!broken && !onTop) return false;
    const k = nerve(p), bs = S(p, 'build');
    // Rehacer la caja: los que construyen bien enseguida
    if ((p.totalMaterials || 0) >= 10 && rnd() < 0.4 + bs * 0.55) { p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 2500); b.patchAt = 0; }
    const rem = p.waitTime || 0;
    if (rem > 500 && rnd() < 0.3 + k * 0.65) {
        p.isHealing = false; p.activeHealItem = null; p.waitTime = 0; p.speed = p.normalSpeed;
        b.healBlock = now + 1500;
        say && say(onTop ? 'Le entran encima: deja la cura' : 'Le rompen la caja: deja la cura y la cierra');
        return true;
    }
    if (broken) say && say('Le rompen la caja: la cierra sin dejar de curarse');
    return false;
}

// ¿Tiene la cabeza de cortar la línea de tiro antes de curarse? (se decide para cada apuro)
export function smart(p, b, now) {
    if (!World.ready) return false;
    if (!b.healWit || now > b.healWit.until) b.healWit = { until: now + 6000, yes: rnd() < 0.25 + iq(p) * 0.75 };
    return b.healWit.yes;
}
export function outOfSight(match, p, e, now) {
    const o = e.ref || e;
    const pz = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y), ez = typeof o.z === 'number' ? o.z : World.heightAt(e.x, e.y);
    return !!Builds.segmentHit(match, p.x, p.y, pz + BODY.top, e.x, e.y, ez + BODY.eye, now) || !World.hasLineOfSight(p.x, p.y, e.x, e.y);
}
// Tapado de verdad mientras se cura: 2 = caja cerrada, 1 = no le ven, 0 = al descubierto. Con una
// pared en medio, tener a alguien a 15 m no impide tomarse unos minis
export function shut(p, now) {
    const c = p._healCtx;
    if (p.isHuman || !c || now - c.at > 400) return 0;
    return c.box >= 4 ? 2 : c.hid ? 1 : 0;
}

// Paredes que quiere antes de empezar a curarse con un rival cerca (los buenos, la caja entera)
export function wallsNeeded(p, base) { return Math.min(4, base + Math.round(iq(p) * 1.3)); }

// ---------- 5: curarse en el momento justo ----------
// Bonus para la opción HEAL: { bonus, why }
export function timing(match, p, b, c, now, o) {
    const k = iq(p);
    let bonus = 0, why = null;
    // Acaba de bajar o eliminar a alguien y no ve a nadie: primero curarse, luego el loot
    if (o.visibleN === 0) {
        let downed = now - (p.lastKillTime || 0) < 8000;
        if (!downed) for (const m of b.mem.values()) {
            const e = m.ref;
            if ((e.isKnocked || !e.alive) && e.lastAttacker === p && now - (e.lastAttackerTime || 0) < 8000) { downed = true; break; }
        }
        if (downed) { bonus += 0.12 + k * 0.35; why = 'Acaba de bajar a uno: se cura antes de lootear'; }
    }
    // Va a tener que rotar lejos (fuera de la zona siguiente) con tiempo: curarse antes de salir
    if (!c.inStorm && o.tCatch > 15000 && !o.inNext && o.visibleN === 0 && c.hpT < c.maxHP - 25) {
        bonus += k * 0.3; why = why || 'Se cura antes de rotar';
    }
    // Va sin escudo, lleva arma y con qué ponérselo, y no hay nadie: se lo bebe donde está, antes de abrir el siguiente cofre
    if ((p.inventory.rifle || p.inventory.shotgun) && !c.inStorm && o.visibleN === 0 && o.tCatch > 8000 && c.hpT < 150 && now - (p.lastThreatTime || 0) > 3000) {
        bonus += (0.3 + k * 0.6) * clamp((165 - c.hpT) / 50); why = why || 'No hay nadie: se pone el escudo antes de seguir';
    }
    return { bonus, why };
}

// Lo que tardaría en curarse hasta ir bien (ms): lo que lleva encima, de la cura más rápida a la más lenta
export function timeToFull(p) {
    let miss = Math.max(0, 100 - p.hp) + Math.max(0, 100 - (p.shield || 0)), ms = 0;
    const its = SLOTS.map(s => p.inventory[s]).filter(it => it && it.count > 0 && ITEMS[it.key] && ITEMS[it.key].type !== 'UTILITY')
        .map(it => ({ n: it.count, i: ITEMS[it.key] })).sort((a, c) => a.i.timeToUse / a.i.healAmount - c.i.timeToUse / c.i.healAmount);
    for (const { n, i } of its) for (let k = 0; k < n && miss > 15; k++) { ms += i.timeToUse + 300; miss -= i.healAmount; }
    return ms;
}
// Tocado, con curas encima y con tiempo de verdad antes de que llegue la tormenta: primero se cura y
// luego rota (antes salía igual, con las curas sin usar, y le remataba el primero que se cruzaba).
// slack: ms que le sobran si saliera ahora. Los que gestionan mal las curas lo hacen menos
export function beforeRotating(p, slack, urgency, hpT) {
    if (!(urgency > 0) || slack < timeToFull(p) + 4000) return 0;
    return urgency * (0.4 + iq(p) * 0.75) * clamp((175 - hpT) / 65);
}

// Empujar al que se está curando (los agresivos; si él va bien de vida) y, en dúos, curarse por
// turnos: con un rival cerca, si el compañero ya se está curando, él vigila (y luego le toca)
export function filter(match, p, b, opts, c, now, o) {
    const ag = S(p, 'aggression'), fp = S(p, 'fightPick');
    const mate = p.teammate;
    const turn = mate && !mate.isHuman && mate.alive && !mate.isKnocked && mate.isHealing && hyp(p.x, p.y, mate.x, mate.y) < 6
        && o.visibleN > 0 && o.nd < 15 && c.hpT >= 90 && p.hp >= 50;
    for (const op of opts) {
        if ((op.type === 'FIGHT' || op.type === 'THIRD') && op.target && op.target.isHealing && c.hpT >= 130)
            op.score += 0.05 + ag * 0.15 + fp * 0.1;
        if (turn && op.type === 'HEAL') { op.score -= 0.25 + o.sync * 0.5; op.why = `Espera: se está curando ${mate.nombre} y él vigila`; }
    }
}

// ---------- 6: salpicones ----------
// Cuando el juego permita lanzarlos (match.throwSplash(p, x, y)), los usan así: a los pies cuando
// tienen prisa (curarse sin pararse) y al compañero tocado que tienen al lado
export function splash(match, p, b, now, foeNear) {
    if (typeof match.throwSplash !== 'function' || p.isHuman || p.isHealing || p.isKnocked) return;
    if (now < (b.splashAt || 0) || !has(p, 'CHUG_SPLASH')) return;
    b.splashAt = now + 900;
    const k = iq(p), g = b.goal && b.goal.type;
    const mate = p.teammate;
    if (mate && mate.alive && !mate.isKnocked && hyp(p.x, p.y, mate.x, mate.y) < 2.5) {
        const mMiss = mate.getMaxPossibleHealth() - mate.hp - (mate.shield || 0);
        if (mMiss >= 30 && rnd() < 0.3 + k * 0.6) { match.throwSplash(p, mate.x, mate.y); b.splashAt = now + 1500; return; }
    }
    const miss = p.getMaxPossibleHealth() - p.hp - (p.shield || 0);
    const hurry = g === 'ROTATE' || g === 'STORM' || g === 'FOLLOW' || g === 'DISENGAGE' || foeNear;
    if (hurry && miss >= 25 && rnd() < 0.25 + k * 0.6) { match.throwSplash(p, p.x, p.y); b.splashAt = now + 1500; }
}

// ---------- 8: ir a por curas ----------
// Valor extra de un objeto de curación del suelo/cofre según lo que le falta
export function wantBonus(p, match, l) {
    const k = iq(p), n = count(p);
    let v = n === 0 ? 0.3 : n < 3 ? 0.15 : 0;
    const info = l && l.type === 'ITEM' && ITEMS[l.name];
    if (info && info.type === 'HEAL_SHIELD' && Phase.stage(match) <= 1 && (p.shield || 0) < 100) v += 0.1 * k;
    return v;
}
