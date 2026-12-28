// Jugar según el torneo: qué necesita de ESTA partida para acabar donde quiere, con la clasificación
// que ve todo el mundo (la de antes de empezar), lo que va pasando en la partida y las reglas.
//  · Objetivo: lo que se juega según el torneo (no descender, el segundo corte, el corte, el podio, el
//    título). Va a por el primero que aún no tiene en la mano y deja por imposible al que no llega.
//  · Puntos: lo que valen aquí la baja y cada puesto, y si ahora paga más matar o que caigan otros.
//  · Partidas que le quedan de verdad: por el tope de partidas y por el tiempo de torneo.
//  · Rivales directos: los de esta partida cuentan con lo que ya han hecho (los que han caído, lo
//    suyo y nada más); los empates van a victorias y luego a bajas.
//  · Copas: en la Winners, la Repesca y la final de la Elimination solo vale ganar; en la Elimination
//    caen los últimos de cada partida; en la Bounty cada baja vale lo suyo; en la Reverse se resta.
// Con eso: fuera de su objetivo, si aguantando le llega, aguanta; si no, busca bajas. Con el objetivo
// hecho, rota antes y no persigue. Los que leen bien la partida echan bien la cuenta; los demás, a medias.
import { unitsLeft } from '../reloadRules.js';
import * as Builds from '../Builds.js';
import { TOURNAMENT_PRESETS } from '../tournament-presets.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const W0 = typeof window !== 'undefined' ? window : globalThis;

// Match (al crearla): puntos, partidas, victorias y bajas de cada uno (o de cada equipo) en ese momento
export function snapshot(players, teams) {
    const sim = W0.sim;
    const src = teams && teams.length ? (sim && (sim.board || sim.teams)) || teams : players;
    const all = (src || []).filter(Boolean).map(o => ({ id: o.id, pts: o.totalPoints || 0, n: o.gamesPlayed || 0, w: o.totalWins || 0, k: o.totalKills || 0, out: !!o.winSeat }));
    all.at0 = Date.now();
    return all;
}

// { risk 0..1, safe 0..1, need, why }: lo que le pide el torneo ahora mismo
const NONE = { risk: 0, safe: 0, need: 0, why: '' };
export function read(match, p, now) {
    if (p._sit && now < p._sit.at) return p._sit;
    const s = compute(match, p) || NONE;
    return (p._sit = { ...s, at: now + 3000 });
}

const unitsAlive = (match) => match.reload ? unitsLeft(match) : match.teamsInMatch ? new Set(match.alivePlayers.map(q => q.team)).size : match.alivePlayers.length;

// Copas en las que los puntos no cuentan
function special(match, p, sim) {
    const eye = 0.45 + 0.55 * Builds.stat(p, 'fightPick');
    const preset = sim && TOURNAMENT_PRESETS[sim.presetId];
    if (match.elimFinal || match.winsLeft > 0 || (preset && preset.winTakesAll))
        return { risk: 0, safe: 0.45 * eye, need: 0, why: match.winsLeft === 1 ? 'Queda una sola plaza en la final: solo le vale ganar' : 'Aquí solo vale ganar: a llegar vivo y bien puesto al final' };
    if (match.elimPerGame) {
        const total = match.teamsInMatch ? match.teamsInMatch.length : match.participants.length;
        const gap = unitsAlive(match) - (total - match.elimPerGame);      // los que tienen que caer antes que él
        if (gap <= 0) return { risk: 0, safe: 0, need: 0, why: 'Ya ha pasado el corte de esta partida' };
        return { risk: 0, safe: clamp((0.55 + 0.45 / gap) * eye), need: 0, why: `Caen los ${match.elimPerGame} últimos: faltan ${gap} por caer para salvarse` };
    }
    return null;
}

function objectives(n) {
    const C = (W0.getCutoffs && W0.getCutoffs()) || {}, top = (W0.getCutoffTop && W0.getCutoffTop()) || 0;
    const o = [];
    if (C.descendEnabled && C.descendFrom > 1) o.push({ top: C.descendFrom - 1, w: 1, name: 'no descender' });
    if (C.ascend2Enabled && C.ascend2Top > top) o.push({ top: C.ascend2Top, w: 0.85, name: 'el segundo corte' });
    if (top > 0) o.push({ top, w: 1, name: top === 1 ? 'el primer puesto' : 'el corte' });
    else {
        // (sin corte: escalar puestos; el podio y el título, lo que más)
        for (const [k, w] of [[Math.ceil(n * 0.5), 0.6], [Math.ceil(n * 0.3), 0.8], [3, 0.95]]) if (k > 1) o.push({ top: k, w, name: k === 3 ? 'el podio' : `el top ${k}` });
    }
    if (top !== 1) o.push({ top: 1, w: top ? 0.6 : 1, name: 'el título' });
    return o.filter(x => x.top < n).sort((a, b) => b.top - a.top).filter((x, i, l) => !i || x.top !== l[i - 1].top);
}

function compute(match, p) {
    const sim = W0.sim, all = match._standings, sc = match.scoring;
    if (!all || all.length < 4 || !sc || !sc.placements || !match.alivePlayers.length) return null;
    const sp = special(match, p, sim);
    if (sp) return sp;
    const max = (sim && (sim.totalGames || sim.maxGames)) || 0;
    if (!max || max > 100) return null;
    // (Reverse Cup: se resta y gana quien menos tiene; se mira al revés y todo lo demás es igual)
    const rev = sc.placements[1] < 0, sg = rev ? -1 : 1;
    const duo = !!match.teamsInMatch, id = duo ? p.team : p.id;
    const me = all.find(o => o.id === id);
    if (!me || !me.n) return null;                        // (en la primera no hay nada que mirar)

    // Partidas que caben en el tiempo que queda, al ritmo que lleva cada uno
    const end = sim && sim.maxTime > 0 && sim.startTime ? sim.startTime + sim.maxTime : 0;
    const more = (o) => {
        const byGames = Math.max(0, max - o.n - 1);
        if (!end || !o.n) return byGames;
        const each = Math.max(240000, (all.at0 - sim.startTime) / o.n);
        return Math.min(byGames, Math.max(0, Math.ceil((end - all.at0) / each) - 1));
    };
    const left = more(me), prog = clamp((me.n + 1) / (me.n + 1 + left));

    // Lo que valen aquí las bajas y los puestos
    const P = (r) => sg * (sc.placements[r] || 0), alive = unitsAlive(match);
    const bnt = match.bounty ? Object.values(match.bounty) : null;
    const kp = bnt ? bnt.reduce((a, v) => a + v, 0) / Math.max(1, bnt.length) : Math.abs(sc.kill || 0);
    const mid = P(Math.max(1, Math.ceil(alive / 2)));     // (si aguanta, cae hacia la mitad de los que quedan)
    const made = (q) => bnt ? q.bountyPts || 0 : (q.kills || 0) * kp;

    // Los de esta partida: lo que llevan hecho en ella
    const here = new Map();
    for (const q of match.participants) {
        const u = duo ? q.team : q.id, h = here.get(u) || { k: 0, up: false };
        h.k += made(q); if (q.alive) h.up = true;
        here.set(u, h);
    }
    // Con lo que lleva cada uno por partida, dónde acabaría (nadie repite siempre su media: la mitad
    // es la suya y la otra mitad la de todos)
    let tp = 0, tn = 0;
    for (const o of all) { tp += rev ? 0 : o.pts; tn += o.n; }
    const base = rev ? P(1) * max : 0;                  // (Reverse: con lo que se empieza)
    const pts = (o) => rev ? base - o.pts : o.pts;
    if (rev) for (const o of all) tp += pts(o);
    const avg = tp / Math.max(1, tn), rate = (o) => (pts(o) / o.n + avg) / 2;
    const proj = all.filter(o => o !== me && !o.out).map(o => {
        if (!o.n) return { v: 0, o };
        const h = here.get(o.id), r = rate(o), m = more(o);
        // (ya eliminado de esta: su puesto no lo sabe nadie de memoria, pero sí que no ha llegado aquí)
        const now = h ? h.k + (h.up ? mid : P(Math.min(match.participants.length, alive + 3))) : (o.n < max ? r * 0.75 : 0);
        return { v: pts(o) + now + m * r * 0.75, o };
    }).sort((a, b) => b.v - a.v);
    const mean = rate(me), mine = pts(me) + left * mean;  // (sin contar esta)
    // Puntos que le hacen falta en ESTA para acabar entre los k primeros (en un empate manda ganar más)
    const needFor = (k) => {
        const r = proj[Math.min(proj.length - 1, k - 1)];
        return r ? r.v - mine + ((r.o.w - me.w || r.o.k / Math.max(1, r.o.n) - me.k / me.n) > 0 ? 0.5 : 0) : 0;
    };
    const mates = here.get(id) || { k: 0 };
    const got = mates.k + P(alive), hold = mates.k + mid, most = mates.k + P(1) + kp * Math.min(6, Math.max(1, (alive - 1) * 0.4));
    const eye = 0.45 + 0.55 * Builds.stat(p, 'fightPick');            // (echar bien la cuenta)
    const W = 0.25 + 0.75 * Math.pow(prog, 1.5);                      // (al principio del torneo casi no pesa)

    // A por qué va: lo primero que no tiene hecho y a lo que aún llega
    let aim = null, done = null;
    for (const o of objectives(all.length)) {
        const need = needFor(o.top);
        if (got >= need) { done = { ...o, need }; continue; }
        // (quedando partidas, lo que falte también se puede sacar en las otras)
        if (need <= most + (done ? 0 : left * Math.max(mean, most * 0.3))) aim = { ...o, need };
        break;
    }
    const plus = Math.max(6, mean * 2);
    const calm = done ? clamp(W * eye * clamp(0.5 + (got - done.need) / plus, 0.5, 1)) : 0;
    if (!aim) {
        if (done) return { risk: 0, safe: calm, need: 0, why: done.top === 1 ? 'Va arriba del todo: asegura puesto' : `Con lo que lleva le vale para ${done.name} y más arriba no llega: asegura puesto` };
        return { risk: 0.25 * W * eye, safe: 0, need: 0, why: 'Ya no llega a nada en el torneo: juega suelto' };
    }
    const lack = Math.ceil(aim.need - got), goal = aim.name;
    // Las próximas dos bajas de otros, ¿le suben de puesto? Si paga más esperar que matar, menos prisa
    const step = P(Math.max(1, alive - 2)) - P(alive), pay = kp > 0 ? step / (kp * 1.5) : 2;
    if (hold >= aim.need) return { risk: 0, safe: 0.4 * W * eye * (step > 0 ? 1 : 0.6), need: lack, why: `Le faltan ${lack} puntos para ${goal}: aguantando le llega` };
    // (el que ahora mismo está dentro no se la juega: le pueden faltar puntos, pero tiene algo que perder)
    if (all.filter(o => o !== me && pts(o) > pts(me)).length < aim.top)
        return { risk: 0, safe: 0, need: lack, why: `Está dentro (${goal}) con lo justo: le vienen bien ${lack} puntos más` };
    // Ni aguantando: bajas. Cuantas más partidas queden, menos prisa; con algo ya hecho, también menos
    const miss = aim.need - hold;
    const risk = (left ? 0.55 / Math.sqrt(left) : 1) * W * (0.55 + miss / Math.max(4, kp * 4) * 0.45) * aim.w
        * (done && !left ? 0.85 : done ? 0.7 : 1) * (pay >= 1 ? 0.7 : pay <= 0 ? 1.1 : 1) * (kp > 0 ? 1 : 0.2);
    return { risk: clamp(risk) * (0.6 + eye * 0.4), safe: 0, need: lack,
        why: `${left ? (left === 1 ? 'Le queda otra partida y le' : 'Le') : 'Última partida: le'} faltan ${lack} puntos para ${goal}, necesita bajas` };
}
// Para la cuenta de las peleas: solo empuja a buscarlas. Asegurar no es rehuirlas (al que va líder y no
// contesta le echan antes: medido); es rotar antes y no salir a perseguir a nadie (Brain.js)
export const bias = (S) => S.risk;

// Lo que tiene de más (o de menos) tumbar a este rival: en la Bounty, su premio; y si anda por sus mismos
// puntos en la recta final, además le quita de en medio
export function prize(match, p, e) {
    let v = 0;
    if (match.bounty) {
        const id = e.globalPlayer ? e.globalPlayer.id : e.id, all = Object.values(match.bounty);
        const mean = all.reduce((a, x) => a + x, 0) / Math.max(1, all.length) || 1;
        v += clamp(((match.bounty[id] ?? mean) - mean) / mean, -1, 1.5) * 0.12;
    }
    const all = match._standings, S = p._sit;
    if (all && S && (S.risk > 0.3 || S.safe > 0.3)) {
        const duo = !!match.teamsInMatch, a = all.find(o => o.id === (duo ? p.team : p.id)), c = all.find(o => o.id === (duo ? e.team : e.id));
        if (a && c && a.n && Math.abs(a.pts - c.pts) <= Math.max(6, Math.abs(a.pts / a.n) * 0.5)) v += 0.06;
    }
    return v * (0.4 + 0.6 * Builds.stat(p, 'fightPick'));
}
