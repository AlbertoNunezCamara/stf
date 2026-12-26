// Storm surge: cómo se plantea cada uno ir "above" (por encima del corte de daño).
//  · Nada de objetivos fijos: cada uno PREVÉ el corte de las próximas fases de esta partida
//    (cuánta gente queda, a qué ritmo muere, cuánto daño llevan los que van por la zona del corte
//    y a qué ritmo sube) y quiere un margen sobre él que crece con el propio corte y con lo rápido
//    que sube (no es lo mismo un corte de 100 que uno de 500). En unas opens donde la gente muere
//    sola, el surge no salta y no hace falta dar nada.
//  · Quién lo prevé: los que leen bien la partida (los demás solo reaccionan cuando salta, y a
//    algunos les pilla por sorpresa). En lobbies cerradas (grands) todos llevan su plan.
//  · Plan de surge (por fase): qué pueblos cercanos visitar, si rotar pronto (para dar a los que
//    entran) o normal, y cómo dar balas: con torre o a escondidas.
//  · Visita a un spot con gente: con torre (sube cerca del pueblo y da al que cayó y a los de
//    alrededor) o a escondidas por el borde del pueblo (agachado, a los que no le ven). Se queda
//    lo que le rente: según lo que vea, lo que le falte, la tormenta y si le han visto.
//  · Torre en su spot céntrico, peleas que oye, ir a buscar balas si no ve a nadie.
//  · Entrada de la zona: solo si sabe que hay gente fuera que tiene que entrar (o en la tormenta
//    saliendo); espera lo que crea que renta, no a ciegas.
//  · Curas que dejó en el suelo: vuelve a por ellas si le dan y no le quedan.
// Todo según sus stats.
import { World } from '../World.js';
import { ITEMS, SPOT_COORDS } from '../constants_utils.js';
import * as Phase from './Phase.js';
import * as Targets from './Targets.js';
import * as Marks from './Marks.js';

let H = null;   // { st, memVisible, say, rangeOf, teamDamage, unawareOf }
export function init(helpers) { H = helpers; }

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const isFoe = (p, q) => q && q !== p && q.alive && (p.team == null || q.team !== p.team);
const rnd = Math.random;

// ¿Hay surge en esta partida? (alguna fase con menos plazas que jugadores)
export function hasSurge(match) {
    const n = match.participants ? match.participants.length : 0;
    return !!(match.STORM_CONFIG && match.STORM_CONFIG.some(ph => ph.surge && ph.surge < n));
}
// Puntuación del surge (Match.applySurgeStatus): daño dado − recibido de otros jugadores (en dúos,
// la del equipo). Y una puerta aparte: para salir de Below hay que haber hecho 30 de daño (dado > 0)
const unitOf = (match, p) => match.teamsInMatch && p.team != null ? match.participants.filter(q => q.team === p.team) : [p];
// Caché por tick de la partida (match.tickNo): cada bot consulta las puntuaciones de todos los vivos,
// así que se calculan una vez por tick y no una vez por bot
const memo = new WeakMap();
function memoOf(match) {
    let c = memo.get(match);
    if (!c || c.tick !== match.tickNo) { c = { tick: match.tickNo, score: new Map(), dealt: new Map(), sorted: null }; memo.set(match, c); }
    return c;
}
export function scoreOf(match, p) {
    const c = memoOf(match), key = p.team != null && match.teamsInMatch ? `t${p.team}` : p;
    if (c.score.has(key)) return c.score.get(key);
    let s = 0;
    for (const q of unitOf(match, p)) s += (q.damageDealt ?? -30) + 30 - (q.damageTaken || 0);
    c.score.set(key, s);
    return s;
}
// Daño dado con el -30 de salida (en dúos, el del equipo: el -30 una sola vez). > 0 = ya hizo sus 30
export function dealtOf(match, p) {
    const c = memoOf(match), key = p.team != null && match.teamsInMatch ? `t${p.team}` : p;
    if (c.dealt.has(key)) return c.dealt.get(key);
    let s = -30;
    for (const q of unitOf(match, p)) s += (q.damageDealt ?? -30) + 30;
    c.dealt.set(key, s);
    return s;
}
// Puntuaciones de todos los vivos, de mayor a menor (una vez por tick)
export function sortedScores(match) {
    const c = memoOf(match);
    if (!c.sorted) c.sorted = match.alivePlayers.map(q => scoreOf(match, q)).sort((a, b) => b - a);
    return c.sorted;
}
// Lo que le falta para estar a salvo (> 0: Below; < 0: lo que le sobra), como Match.applySurgeStatus.
// cut = puntuación del primero que no cabe; lastIn = la del último que cabe. El que está fuera de las
// plazas (con el corte o por debajo) tiene que adelantar al último que cabe; los de dentro se miden
// con el corte. Puede faltarle por no haber hecho sus 30 aunque vaya bien, o por haber recibido mucho
export function shortOf(match, p, cut, lastIn = cut) {
    const s = scoreOf(match, p);
    const ref = s <= cut && Number.isFinite(lastIn) ? lastIn : cut;
    return Math.max(ref - s, -dealtOf(match, p));
}
export const myDamage = scoreOf;

// ---------- previsión del corte ----------
// Segundos hasta que empieza a cerrar la fase j (cuando el surge pasa a contar de verdad)
function secsTo(match, j, now) {
    const S = match.STORM_CONFIG, i = match.phaseIndex;
    if (i < 0 || j < i || !S[j]) return Infinity;
    const el = now - (match.lastPhaseChange || now), closing = match.phaseState === 'CLOSING';
    if (j === i) return closing ? 0 : Math.max(0, (S[i].wait || 0) - el) / 1000;
    let t = closing ? Math.max(0, (S[i].close || 0) - el) : Math.max(0, (S[i].wait || 0) - el) + (S[i].close || 0);
    for (let k = i + 1; k < j; k++) t += (S[k].wait || 0) + (S[k].close || 0);
    return (t + (S[j].wait || 0)) / 1000;
}
// Previsión compartida por la partida (cada segundo): el corte más exigente de las próximas fases
// con surge, con qué probabilidad va a saltar y a qué ritmo sube el daño por la zona del corte
export function forecast(match, now = Date.now()) {
    const F0 = match._sgF;
    if (F0 && now - F0.at < 1000) return F0;
    const S = match.STORM_CONFIG, i = match.phaseIndex;
    const F = { at: now, cut: 0, cutNow: 0, lastInNow: 0, prob: 0, secs: Infinity, slope: 0, phase: -1 };
    match._sgF = F;
    if (!S || i < 0 || !hasSurge(match)) return F;
    if (!match._sgStart) match._sgStart = now;
    const duo = !!match.teamsInMatch;
    const alive = match.alivePlayers.filter(q => !q.isKnocked || duo);
    const N = alive.length, N0 = match.participants.length;
    const el = Math.max(30, (now - match._sgStart) / 1000);
    const deathRate = (N0 - match.alivePlayers.length) / el;                 // jugadores por segundo
    // Daño por "unidad" (jugador, o equipo en dúos), de más a menos
    let dmg;
    if (duo) {
        const t = new Map();
        for (const q of match.alivePlayers) if (!t.has(q.team)) t.set(q.team, myDamage(match, q));
        dmg = [...t.values()];
    } else dmg = match.alivePlayers.map(q => scoreOf(match, q));
    dmg.sort((a, b) => b - a);
    // Ritmo medio de daño de los vivos (por segundo de partida)
    const pos = dmg.filter(v => v > 0);
    // (mediana: que un par de jugadores con mucho daño no disparen la previsión)
    const med = pos.length ? [...pos].sort((x, y) => x - y)[pos.length >> 1] : 0;
    const avgRate = med * (pos.length / Math.max(1, dmg.length)) / el;
    // Historial del daño en la zona del corte (para ver a qué ritmo sube)
    const hist = match._sgHist || (match._sgHist = []);
    for (let j = i; j < S.length; j++) {
        const lim = S[j].surge;
        if (!lim || lim >= N0) continue;
        const secs = secsTo(match, j, now);
        const st = match.stormSurge && match.stormSurge.status;
        const expAlive = j === i && st && st !== 'INACTIVE' ? N : N - deathRate * secs * 0.85;
        const slack = expAlive - lim;
        const prob = j === i && st && st !== 'INACTIVE' && N > lim ? 1 : clamp(slack / (1.5 + N * 0.08));
        if (prob < 0.1) continue;
        // Rango del corte: el primero que no cabe (en dúos, equipos)
        const k = duo ? Math.max(0, Math.ceil(lim / 2)) : lim;
        // (puntuación = dado − recibido: el corte puede ser negativo)
        const now0 = dmg[Math.min(dmg.length - 1, k)] ?? 0, in0 = dmg[Math.max(0, Math.min(dmg.length - 1, k - 1))] ?? now0;
        if (j === i) { hist.push({ t: now, v: now0 }); while (hist.length > 90) hist.shift(); }
        const h0 = hist.length > 5 ? hist[0] : null;
        const rankSlope = h0 && now - h0.t > 10000 ? Math.max(0, (now0 - h0.v) / ((now - h0.t) / 1000)) : 0;
        // (y lo que va dando la gente en esta partida: en una lobby que tagea mucho, el corte subirá)
        const slope = Math.max(rankSlope, avgRate * 0.5);
        const cut = now0 + slope * Math.min(secs, 120);
        // (la más exigente, pesando lo segura y lo cercana que es)
        const wOf = (c, pr, s) => Math.max(1, c + 60) * pr * (1 - clamp(s / 400) * 0.5);
        if (wOf(cut, prob, secs) >= wOf(F.cut, F.prob, F.secs)) Object.assign(F, { cut, cutNow: now0, lastInNow: in0, prob, secs, slope, phase: j });
    }
    return F;
}

// ¿Este jugador planifica el surge o solo reacciona cuando salta? (fijo por partida)
function planner(match, p, b) {
    if (b.sgPlanner === undefined) {
        const k = H.st(p, 'gameSense') * 0.6 + H.st(p, 'survival') * 0.4;
        b.sgPlanner = match.lobbyType === 'closed' ? true : rnd() < 0.15 + k * 0.85;
    }
    return b.sgPlanner;
}
const senseOf = (p) => H.st(p, 'gameSense') * 0.6 + H.st(p, 'survival') * 0.4;

// Puntuación que quiere tener ahora (null si no prevé surge): el corte previsto más un margen que crece
// con el corte y con su ritmo de subida (cuanto mejor lee la partida, más margen se deja)
export function target(match, p) {
    const b = p.brain || {};
    const F = forecast(match);
    if (!F.prob) return null;
    const st = match.stormSurge && match.stormSurge.status;
    if (!planner(match, p, b) && (!st || st === 'INACTIVE')) return null;   // (no lo ve venir)
    return F.cut + margin(match, p, F.cut, F);
}
// Colchón que quiere sobre un corte (crece con el corte y con lo rápido que sube; cuanto mejor lee
// la partida, más se deja)
function margin(match, p, cut, F) {
    const k = senseOf(p) + (match.lobbyType === 'closed' ? 0.15 : 0);
    return (10 + Math.max(0, cut) * 0.22 + F.slope * 25) * (0.5 + k * 0.9);
}
export function need(match, p) {
    const t = target(match, p);
    if (t == null) return 0;
    const F = forecast(match);
    // (lo que le falta: hasta el objetivo, o sus 30 de daño si aún no los ha hecho)
    const left = Math.max(t - scoreOf(match, p), -dealtOf(match, p));
    const gap = left / Math.max(30, t);
    if (gap <= 0) return 0;
    const k = senseOf(p) + (match.lobbyType === 'closed' ? 0.15 : 0);
    // (prisa: el daño que le falta entre el tiempo que queda; hacer daño lleva su tiempo, así que
    // un corte alto lejano también aprieta)
    const soon = clamp(0.3 + (left / Math.max(30, F.secs)) / 1.1, 0.3, 1);
    let v = clamp(gap, 0, 1) * (0.3 + k * 0.45) * soon * (0.5 + F.prob * 0.5);
    // Grands: nadie quiere llegar al surge sin daño (las primeras balas, en las esperas de las
    // primeras zonas); los que leen mejor la partida, más
    if (match.lobbyType === 'closed' && dealtOf(match, p) <= 0 && Phase.stage(match) >= 1) v = Math.max(v, 0.3 + k * 0.25);
    return v;
}

// ---------- situación respecto al corte ----------
// Dónde está cada uno (con el mismo objetivo de daño de target: corte previsto + margen) y cuánto
// riesgo acepta por ello. Se recalcula cada medio segundo, así que si el corte sube lo nota enseguida.
//  · band: 'none' (no ve surge venir) · 'below' (por debajo con el surge en marcha) · 'near' (rozando
//    el corte) · 'thin' (por encima pero sin su colchón) · 'safe' (con su colchón) · 'comfy' (de sobra)
//  · risk 0..1: lo que está dispuesto a arriesgar para sacar daño. Crece con lo que le falta y con
//    el poco tiempo que tiene (por debajo, cada 5 s el surge le quita 25: su vida es su reloj). Los
//    agresivos arriesgan más; los prudentes menos, pero por debajo del corte nadie se queda quieto.
export function situation(match, p, now = Date.now()) {
    const b = p.brain || {};
    const S0 = b.sgSit;
    if (S0 && now - S0.at < 500 && now >= S0.at) return S0;
    const ss = match.stormSurge, status = ss && ss.status;
    const on = status === 'ACTIVE' || status === 'WARNING';
    const F = forecast(match, now);
    const have = scoreOf(match, p);
    const want = target(match, p);
    // (la banda se mide contra el corte de AHORA por puestos (el que quedaría fuera si saltase ya), con
    // su colchón encima: compararse con el corte previsto dentro de un par de minutos hace que todos
    // se vean cortos a la vez, cuando el daño de los demás también va a subir)
    const cut = on && Number.isFinite(ss.threshold) ? ss.threshold : F.cutNow;
    let band = 'none';
    if (on && p.surgeStatus === 'BELOW') band = 'below';
    else if (want != null || on) {
        // (lo que le sobra: con el surge en juego, el número de Match; si no, contra el corte de ahora,
        // con la puerta de los 30 de daño)
        const diff = on && p.surgeStatus === 'SAFE' ? (p.surgeDiff || 0) : -shortOf(match, p, cut, on ? cut : F.lastInNow);
        const cush = margin(match, p, cut, F);
        if (diff <= 8 + Math.max(0, cut) * 0.06) band = 'near';
        else if (diff < cush) band = 'thin';
        else if (diff < cush * 2.5 + 30) band = 'safe';
        else band = 'comfy';
    }
    const need0 = need(match, p);
    const hpT = (p.hp || 0) + (p.shield || 0) + (p.extraShield || 0);
    let urg = 0;
    if (band === 'below') {
        // (con el surge activo, la vida que le queda es el tiempo que tiene; avisado, hasta que cierre)
        const secs = status === 'ACTIVE' ? Math.max(5, hpT / 25 * 5) : Math.max(5, F.secs);
        const short = -(p.surgeDiff || -1);
        urg = clamp(0.45 + (1 - clamp(secs / 50)) * 0.35 + clamp(short / 150) * 0.2);
    } else {
        // (por encima: la prisa solo cuenta con el surge cerca; a minutos vista no se juega la vida)
        const prox = on ? 1 : 1 - clamp((F.secs - 25) / 120);
        if (band === 'near') urg = clamp(0.2 + need0 * 0.45 + (1 - clamp(F.secs / 90)) * 0.2) * prox;
        else if (band === 'thin') urg = clamp(need0 * 0.55) * prox;
    }
    const agr = H.st(p, 'aggression'), surv = H.st(p, 'survival');
    let risk = clamp(urg * (0.75 + agr * 0.5 - surv * 0.15));
    // La agresividad de más (arriesgar vida, abrir cajas, ir a por el ocupado) es solo con el surge
    // ACTIVO: avisado o a la vista, se juega como siempre (plan de surge: torre, tag, raid) y se
    // prepara; si todos se lían a tiros antes, se matan entre ellos y el surge ni salta
    const active = status === 'ACTIVE';
    if (!active) risk = 0;
    else if (band === 'below') risk = Math.max(risk, 0.3 + urg * 0.3);
    // (grands, antes de la zona 3: nadie se juega la partida por unas balas si no va por debajo)
    else if (match.lobbyType === 'closed' && Phase.stage(match) < 2) risk = Math.min(risk, 0.12);
    // El corte ha subido y ya no le basta lo que llevaba: vuelve a buscar daño en cuanto lo ve
    const prev = S0 && S0.band;
    if (active && prev && (prev === 'safe' || prev === 'comfy') && (band === 'thin' || band === 'near' || band === 'below')) {
        b.tagCd = 0; b.raidCd = 0;
        if (b.history && now - (b.sgCutSaid || 0) > 12000) { b.sgCutSaid = now; b.history.unshift({ t: now, text: `El corte sube a ~${Math.round(cut)}: su colchón ya no basta, vuelve a por daño` }); if (b.history.length > 6) b.history.length = 6; }
    }
    const S = b.sgSit = { at: now, band, risk, urg, have, want, cut, on, active };
    p._sgRisk = risk;
    return S;
}
// Vida mínima con la que se pone a dar balas (la de siempre; con prisa, menos)
const hpGate = (base, risk) => base * (1 - risk * 0.85);

// ---------- plan de surge (por fase) ----------
function nearSpots(match, p, maxD) {
    const spots = new Map();
    for (const q of match.alivePlayers) if (isFoe(p, q) && q.spot && SPOT_COORDS[q.spot]) spots.set(q.spot, (spots.get(q.spot) || 0) + 1);
    const out = [];
    for (const [k, n] of spots) {
        const sc = SPOT_COORDS[k], d = hyp(p.x, p.y, sc.x, sc.y);
        if (k !== p.spot && d >= 9 && d <= maxD) out.push({ k, n, d, sc });
    }
    return out;
}
export function plan(match, p, b, now) {
    const i = match.phaseIndex;
    if (b.sgPlan && b.sgPlan.phase === i) return b.sgPlan;
    if (i < 0 || !hasSurge(match) || !planner(match, p, b)) return (b.sgPlan = null);
    const F = forecast(match);
    const st = H.st;
    const towerK = st(p, 'build') * 0.5 + st(p, 'positioning') * 0.5 + (rnd() - 0.5) * 0.3;
    const sneakK = st(p, 'movement') * 0.35 + st(p, 'perception') * 0.35 + st(p, 'fightPick') * 0.3 + (rnd() - 0.5) * 0.3;
    // Pueblos con gente a su alcance (los que lee mejor la partida eligen mejor: más gente, más cerca)
    const cities = nearSpots(match, p, 30).sort((a, c) => (c.n * 0.15 - c.d / 40) - (a.n * 0.15 - a.d / 40)).slice(0, 2).map(c => c.k);
    const need0 = need(match, p);
    const early = rnd() < (need0 > 0.25 ? 0.25 + st(p, 'positioning') * 0.55 : st(p, 'positioning') * 0.35);
    const P = b.sgPlan = { phase: i, mode: towerK >= sneakK ? 'tower' : 'sneak', cities, early, cut: Math.round(F.cut) };
    if (F.prob > 0.3 && (cities.length || early)) {
        const parts = [];
        if (cities.length) parts.push(`pasar por ${cities.join(' y ')} ${P.mode === 'tower' ? 'con torre' : 'a escondidas'}`);
        if (early) parts.push('rotar pronto para dar a los que entran');
        b.history.unshift({ t: now, text: `Plan de surge (corte previsto ~${P.cut}): ${parts.join(', ')}` });
        if (b.history.length > 6) b.history.length = 6;
    }
    return P;
}
// Margen extra para salir a rotar según su plan (ms): pronto para esperar en la entrada
export function rotBias(match, p) {
    const P = p.brain && p.brain.sgPlan;
    if (!P || P.phase !== match.phaseIndex || !P.early) return 0;
    return 3000 + H.st(p, 'positioning') * 6000;
}

// ---------- curas que dejó en el suelo ----------
const isHealItem = (l) => l && l.type === 'ITEM' && ITEMS[l.name] && /HEAL/.test(ITEMS[l.name].type || '');
export function stashTick(match, p, b, now) {
    if (!match.floorLoot || now < (b.stashAt || 0)) return;
    b.stashAt = now + 700;
    const S = b.stash || (b.stash = new Map());
    for (const it of match.floorLoot) {
        if (!isHealItem(it.loot) || S.has(it)) continue;
        if (hyp(p.x, p.y, it.x, it.y) < 3.5) S.set(it, { x: it.x, y: it.y, t: now });
    }
    if (S.size) {
        const live = new Set(match.floorLoot);
        for (const it of S.keys()) if (!live.has(it) || now - S.get(it).t > 240000) S.delete(it);
    }
}

// ---------- posiciones ----------
function perchObj(b, key, make, now, ok) {
    const P = b.sPerch || (b.sPerch = {});
    let o = P[key];
    if (!o || now > o.until || !ok(o.x, o.y)) { o = make(); if (o) P[key] = o; else delete P[key]; }
    return o || null;
}
// ¿Su spot es céntrico? (otros pueblos a menos de ~170 m)
function centralSpot(p) {
    const me = SPOT_COORDS[p.spot];
    if (!me) return null;
    let n = 0;
    for (const [k, c] of Object.entries(SPOT_COORDS)) if (k !== p.spot && hyp(me.x, me.y, c.x, c.y) < 21) n++;
    return n >= 2 ? me : null;
}
// Paciencia (ms sin ver a nadie antes de irse de un sitio): más si le falta mucho, si sabe que
// hay gente y si es paciente; menos con la tormenta encima
function patience(p, need, known, rotUrgency) {
    return (5000 + need * 14000 + Math.min(known, 3) * 4000) * (0.6 + H.st(p, 'composure') * 0.4 + H.st(p, 'gameSense') * 0.3) * (1 - clamp(rotUrgency) * 0.8);
}

// Opciones de surge para Brain (add como en Brain.goals)
export function goals(match, p, b, c, add, now, zoneOk) {
    stashTick(match, p, b, now);
    const st = H.st, sg = Phase.stage(match);
    const rifle = !!p.inventory.rifle;
    const pos = st(p, 'positioning'), agr = st(p, 'aggression'), pick = st(p, 'fightPick'), sense = st(p, 'gameSense');
    const mats = p.totalMaterials || 0;
    const range = H.rangeOf('RIFLE');

    // Curas que dejó: le han dado y no le quedan
    if (b.stash && b.stash.size && c.heals === 0 && c.hpT < c.maxHP - 45 && !c.inStorm && !(c.nearest && c.nearestD < 7)) {
        let best = null, bd = 25;
        for (const [it, s] of b.stash) {
            const d = hyp(p.x, p.y, s.x, s.y);
            if (d < bd && zoneOk(s.x, s.y)) { bd = d; best = it; }
        }
        const mem = 0.35 + st(p, 'resources') * 0.35 + sense * 0.3;          // (los despistados ni se acuerdan)
        if (best && (b.stashMem ?? (b.stashMem = rnd() < mem))) {
            add('PICKUP', 0.45 + (c.maxHP - c.hpT) / 320 + st(p, 'survival') * 0.2 - bd / 60 - c.rotUrgency * 0.7, {
                x: best.x, y: best.y, item: best, stash: true,
                why: `Vuelve a por las curas que dejó (${Math.round(bd * 8)} m)`
            });
        }
    } else b.stashMem = undefined;

    const P = plan(match, p, b, now);
    const need = c.surge;
    const closed = match.lobbyType === 'closed';
    const sit = situation(match, p, now);
    if (!hasSurge(match) || need < 0.12 || !rifle || c.inStorm || c.hpT < hpGate(closed ? 60 : 90, sit.risk)) return;

    // ¿Hay rivales sabidos a tiro más o menos? ¿Ve a alguien?
    let inReach = 0, seen = 0;
    for (const m of b.mem.values()) {
        if (!isFoe(p, m.ref) || m.ref.isKnocked) continue;
        if (H.memVisible(m, now)) seen++;
        if (m.by !== 'intuición' && now - m.t < 20000 && hyp(p.x, p.y, m.x, m.y) < range * 1.4) inReach++;
    }
    // Torre / mirador que lleva un rato sin ver a nadie: cuanto más, menos le renta
    // (rentable = está haciendo daño o tiene a alguien a tiro con la vista despejada; ver a alguien
    // detrás de una casa no cuenta)
    const dmgNow = p.damageDealt || 0, dealing = dmgNow > (b.sgD0 ?? dmgNow);
    b.sgD0 = dmgNow;
    if (dealing || (p._tagPick && p._tagPick.e && now < p._tagPick.until)) b.sgProd = now;
    const stale = (o) => {
        if (!o) return 0;
        if (now - (b.sgProd || 0) < 2500) o.lastSeen = now;
        if (!o.lastSeen) o.lastSeen = now;
        return clamp((now - o.lastSeen) / patience(p, need, inReach, c.rotUrgency)) * 0.6;
    };

    // Nadie a la vista y le falta daño: va a buscar a los que sabe (o intuye) cerca, hasta
    // tenerlos a tiro de fusil (sin entrar a la pelea)
    if (!seen && need >= 0.25 && now > (b.tagCd || 0) && c.rotUrgency < 0.6) {
        let best = null, bd = 34;
        for (const m of b.mem.values()) {
            if (!isFoe(p, m.ref) || m.ref.isKnocked || now - m.t > 25000) continue;
            const d = hyp(p.x, p.y, m.x, m.y);
            if (d < range * 0.8 || d > bd || !zoneOk(m.x, m.y)) continue;
            bd = d; best = m;
        }
        if (best) add('TAG', need * 0.85 + pick * 0.1 + sense * 0.1 - bd / 90 - c.rotUrgency * 0.5 - (best.by === 'intuición' ? 0.1 : 0), {
            target: best.ref, x: best.x, y: best.y, approach: true,
            why: `Le falta daño para el surge y no ve a nadie: va a por balas hacia ${best.ref.nombre}`
        });
    }

    // Torre en su spot céntrico (al principio, con materiales de sobra)
    const home = sg <= 2 && centralSpot(p);
    if (home && mats >= 250 && c.rotUrgency < 0.4 && hyp(p.x, p.y, home.x, home.y) < 7) {
        const pr = perchObj(b, 'tower', () => {
            const w = World.ready ? World.nearestWalkable(p.x, p.y, 2) : { x: p.x, y: p.y };
            if (!w || (World.isIndoor && World.isIndoor(w.x, w.y))) return null;
            return { x: w.x, y: w.y, hill: false, floors: 3 + (pos > 0.75 ? 1 : 0), until: now + 90000, kind: 'tower' };
        }, now, zoneOk);
        if (pr) add('SURGE_POS', need * 0.75 + pos * 0.25 + 0.05 - c.rotUrgency * 0.6 - (inReach ? 0 : 0.2) - stale(pr), {
            x: pr.x, y: pr.y, perch: pr, why: 'Sube unos pisos en su spot para dar balas a los pueblos de al lado'
        });
    }

    // La montaña que traía marcada (ai/Marks.js): ya con buen loot, da surge desde ella
    if (mats >= 150 && c.rotUrgency < 0.6 && sg <= 4) {
        const pr = perchObj(b, 'mark', () => { const o = Marks.perch(p, b, zoneOk); return o && { x: o.x, y: o.y, hill: true, until: now + 45000, kind: 'mark' }; }, now, zoneOk);
        if (pr) add('SURGE_POS', need * 0.75 + pos * 0.25 + 0.14 - hyp(p.x, p.y, pr.x, pr.y) / 60 - c.rotUrgency * 0.6 - stale(pr), {
            x: pr.x, y: pr.y, perch: pr, why: 'Da surge desde la montaña que tenía marcada'
        });
    }

    // Visita a un spot donde sabe que ha caído gente (los de su plan, antes): con torre cerca del
    // pueblo o a escondidas por el borde
    if (sg <= 3 && c.rotUrgency < 0.5 && c.hpT >= hpGate(closed ? 75 : 120, sit.risk) && now > (b.raidCd || 0)) {
        // (en grands: con poca vida o mats no se queda sin plan, va igual con cuidado)
        const boost = closed ? 0.18 : 0;
        let best = null, bv = -Infinity;
        for (const o of nearSpots(match, p, match.lobbyType === 'closed' ? 45 : 34)) {
            if (!zoneOk(o.sc.x, o.sc.y)) continue;
            const v = Math.min(o.n, 3) * 0.1 - o.d / 60 + (P && P.cities.includes(o.k) ? 0.15 : 0);
            if (v > bv) { bv = v; best = o; }
        }
        if (best) {
            let mode = P ? P.mode : (st(p, 'build') > st(p, 'movement') ? 'tower' : 'sneak');
            if (mode === 'tower' && mats < 150) mode = 'sneak';
            if (mode === 'tower' && mats >= 150) {
                const pr = perchObj(b, 'raid', () => {
                    const ux = (p.x - best.sc.x) / best.d, uy = (p.y - best.sc.y) / best.d;
                    let x = best.sc.x + ux * 8.5, y = best.sc.y + uy * 8.5, hill = false;
                    if (World.ready) {
                        const hg = World.findHighGround(x, y, 3, 2, zoneOk);
                        if (hg) { x = hg.x; y = hg.y; hill = true; }
                        const w = World.nearestWalkable(x, y, 3); if (w) { x = w.x; y = w.y; }
                    }
                    return { x, y, hill, floors: hill ? 0 : 2 + (st(p, 'build') > 0.7 ? 1 : 0), until: now + 120000, kind: 'raid', spot: best.k };
                }, now, zoneOk);
                if (pr && pr.spot === best.k) add('SURGE_POS', need * 0.75 + pos * 0.15 + agr * 0.08 + bv + boost - c.rotUrgency * 0.8 - stale(pr), {
                    x: pr.x, y: pr.y, perch: pr, why: `Se hace una torre cerca de ${best.k} para dar balas al que cayó allí y a los de alrededor`
                });
            } else if (mode === 'sneak') {
                const R = b.raid && b.raid.spot === best.k ? b.raid : null;
                const r = R || (() => {
                    // Por un lado del pueblo (no de frente): un punto del borde a ~50 m del centro
                    const a0 = Math.atan2(p.y - best.sc.y, p.x - best.sc.x) + (rnd() < 0.5 ? 1 : -1) * (0.6 + rnd() * 0.5);
                    let x = best.sc.x + Math.cos(a0) * 6.5, y = best.sc.y + Math.sin(a0) * 6.5;
                    if (World.ready) { const w = World.nearestWalkable(x, y, 3); if (w) { x = w.x; y = w.y; } }
                    return { spot: best.k, sx: best.sc.x, sy: best.sc.y, x, y, at: 0, lastSeen: 0 };
                })();
                if (zoneOk(r.x, r.y)) add('RAID', need * 0.7 + st(p, 'movement') * 0.08 + pick * 0.12 + bv + boost - c.rotUrgency * 0.8 - stale(r), {
                    x: r.x, y: r.y, raid: r, why: `Se acerca a escondidas por el borde de ${best.k} para dar balas sin que le vean`
                });
            }
        }
    }

    // Peleas que oye: acercarse a tiro y dar balas al que está ocupado
    if (now > (b.tagCd || 0)) {
        let best = null, bd = 30;
        for (const m of b.mem.values()) {
            if (!m.heardFight || now - m.heardFight.t > 6000 || m.ref.isKnocked || !isFoe(p, m.ref) || H.memVisible(m, now)) continue;
            const d = hyp(p.x, p.y, m.x, m.y);
            if (d < 10 || d > bd || !zoneOk(m.x, m.y)) continue;
            bd = d; best = m;
        }
        if (best) add('TAG', need * 0.8 + pick * 0.15 - bd / 80 - c.rotUrgency * 0.6, {
            target: best.ref, x: best.x, y: best.y, approach: true,
            why: `Oye a ${best.ref.nombre} peleando: va a darle balas mientras está ocupado`
        });
    }

    // Entrada de la zona: solo si sabe que hay gente fuera que tiene que entrar (o en la tormenta,
    // que tiene que salir). Sin nadie que vaya a llegar no se queda esperando
    const s = match.storm;
    if (sg >= 1 && !Phase.isMoving(match) && mats >= 120 && c.rotUrgency < 0.5) {
        let fx = 0, fy = 0, n = 0, inStormN = 0;
        for (const m of b.mem.values()) {
            if (!isFoe(p, m.ref) || now - m.t > 30000) continue;
            const dz = hyp(m.x, m.y, s.targetX, s.targetY);
            if (dz <= s.targetRadius + 0.5 || dz > s.targetRadius + 30) continue;     // (los de fuera, sin estar en la otra punta)
            const w = m.by === 'intuición' ? 0.5 : 1;
            fx += m.x * w; fy += m.y * w; n += w;
            if (hyp(m.x, m.y, s.x, s.y) > s.radius) inStormN++;
        }
        const coming = n >= 1 && (inStormN > 0 || match.phaseState === 'CLOSING' || n >= 2);
        if (coming) {
            const pr = perchObj(b, 'gate', () => {
                const ax = fx / n - s.targetX, ay = fy / n - s.targetY, L = Math.hypot(ax, ay) || 1;
                let x = s.targetX + ax / L * s.targetRadius * 0.72, y = s.targetY + ay / L * s.targetRadius * 0.72;
                const inside = (qx, qy) => hyp(qx, qy, s.targetX, s.targetY) < s.targetRadius * 0.9 && zoneOk(qx, qy);
                let hill = false;
                if (World.ready) {
                    const hg = World.findHighGround(x, y, Math.min(4, s.targetRadius * 0.3), 2, inside);
                    if (hg) { x = hg.x; y = hg.y; hill = true; }
                    const w = World.nearestWalkable(x, y, 3); if (w) { x = w.x; y = w.y; }
                }
                return inside(x, y) ? { x, y, hill, floors: hill ? 0 : 2, until: now + 60000, kind: 'gate' } : null;
            }, now, zoneOk);
            const arrivals = Math.min(3, n) / 3;
            if (pr) add('SURGE_POS', need * 0.6 + arrivals * 0.2 + pos * 0.25 + (pr.hill ? 0.08 : 0) + (P && P.early ? 0.1 : 0) - c.rotUrgency * 0.6 - stale(pr), {
                x: pr.x, y: pr.y, perch: pr,
                why: inStormN ? `Sabe que hay ${inStormN > 1 ? 'gente' : 'alguien'} en la tormenta: espera alto en la entrada para darle al salir`
                    : 'Rota pronto y se pone alto en la entrada para dar balas a los que llegan'
            });
        }
    }
}

// Blanco para dar balas (ai/Targets.js): el que más rente a tiro (fácil de dar, vulnerable, sin
// demasiados encima...). Con la vista despejada; tapado por una construcción del rival solo si le
// hace falta el daño y romperla compensa (lo decide Targets.pressWall). Con filtro opcional (p. ej.
// solo a los que no le ven). Cada poco. p._tagPick.mode: 'tag' o 'press' (romper la pared)
export function pickTag(match, p, b, now, maxD, only) {
    const sit = situation(match, p, now);
    const e = pickTag0(match, p, b, now, maxD, only, sit);
    // (por ráfagas: ai/Targets.js)
    if (e && !Targets.burstOk(p, b, e, now, sit.risk, sit.band)) { p._tagPick = { e: null, until: now + 300, blocked: false, mode: 'tag' }; return null; }
    return e;
}
function pickTag0(match, p, b, now, maxD, only, sit) {
    const T = p._tagPick;
    if (T && now < T.until && T.e && T.e.alive && !T.e.isKnocked && (!only || only(T.e))) return T.e;
    // (presionar a uno tapado por sus construcciones: solo con el surge avisado o en marcha)
    const allowPress = sit.active && (sit.band === 'below' || sit.band === 'near' || sit.risk > 0.25);
    const r = Targets.pick(match, p, b, now, { maxD, only, allowPress, risk: sit.risk, band: sit.band });
    const e = r.best ? r.best.e : null;
    if (e && T && T.e && T.e !== e && T.e.alive) p.targetSwitches = (p.targetSwitches || 0) + 1;
    p._tagPick = { e, until: now + (e ? 1200 : 500), blocked: !e && r.seen > 0, mode: r.best && r.best.press ? 'press' : 'tag' };
    return e;
}
// Sin blanco despejado pero con rivales a la vista: un paso a un lado para asomarse
export function sidestep(p, now, e) {
    const k = p._tagSide || (p._tagSide = { dir: rnd() < 0.5 ? 1 : -1, at: 0 });
    if (now - k.at > 2500) { k.dir = -k.dir; k.at = now; }
    const base = e ? Math.atan2(e.y - p.y, e.x - p.x) : 0;
    const a = base + k.dir * Math.PI / 2;
    return { x: p.x + Math.cos(a) * 1.2, y: p.y + Math.sin(a) * 1.2 };
}

// RAID a escondidas: por el borde del pueblo, agachado al acercarse; solo dispara a los que no le
// ven (o están ocupados). Si le descubren o le dan, se tapa y deja de rentar (Brain lo cambia)
export function raidMove(match, p, b, g, now, visibleFoe, selfDefense) {
    const r = g.raid;
    if (!r) { g.done = true; return null; }
    b.raid = r;
    selfDefense();
    const d = hyp(p.x, p.y, r.x, r.y);
    const dc = hyp(p.x, p.y, r.sx, r.sy);
    // Le han visto (le disparan): se acabó ir a escondidas en este pueblo
    if (r.at && p.lastThreat && now - (p.lastThreatTime || 0) < 1500) {
        g.done = true; b.raid = null; b.raidCd = now + 25000;
        H.say(match, p, 'raid', `Me han visto en ${r.spot}: me retiro`, now, 15000);
        return null;
    }
    if (dc < 10) { p.crouch = true; b.crouchHold = now + 400; }
    const hidden = (e) => (H.unawareOf && H.unawareOf(e, p, now)) || (e.shootTarget && e.shootTarget !== p);
    const tgt = pickTag(match, p, b, now, H.rangeOf('RIFLE') * 0.9, hidden);
    if (tgt) { p.shootTarget = tgt; p.shootMode = p._tagPick.mode || 'tag'; r.lastSeen = now; }
    if (!r.at && d < 0.8) { r.at = now; r.lastSeen = now; H.say(match, p, 'raid', `En el borde de ${r.spot}: doy balas sin que me vean`, now, 20000); }
    if (d > 0.8) return { x: r.x, y: r.y };
    // Nadie a la vista un rato: bordea un poco el pueblo (otro punto del borde)
    if (!tgt && now - (r.lastSeen || now) > 5000 && now - (r.movedAt || 0) > 6000) {
        const a = Math.atan2(r.y - r.sy, r.x - r.sx) + (rnd() < 0.5 ? 0.5 : -0.5);
        r.x = r.sx + Math.cos(a) * 6; r.y = r.sy + Math.sin(a) * 6; r.movedAt = now;
        if (World.ready) { const w = World.nearestWalkable(r.x, r.y, 3); if (w) { r.x = w.x; r.y = w.y; } }
    }
    return null;
}
