// Jugar según el torneo: qué necesita de ESTA partida para acabar donde quiere, con la clasificación
// que ve todo el mundo (la de antes de empezar) y lo que lleva sumado en la partida.
//  · Fuera del corte y quedan pocas partidas: cuenta los puntos que le faltan. Si con aguantar le
//    llega, juega a colocación; si no, necesita bajas y arriesga (en la última, a por todas).
//  · Dentro con margen, o líder al final: asegura puesto. Con lo justo, sigue a lo suyo.
//  · En mitad de la partida se recalcula: el que ya ha sumado lo que le faltaba deja de arriesgar.
// Los que leen bien la partida echan bien la cuenta; los demás, a medias.
import * as Builds from '../Builds.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));

// Match (al crearla): puntos y partidas de cada uno (o de cada equipo) en ese momento
export function snapshot(players, teams) {
    const sim = typeof window !== 'undefined' ? window.sim : null;
    const src = teams && teams.length ? (sim && (sim.board || sim.teams)) || teams : players;
    return (src || []).filter(Boolean).map(o => ({ id: o.id, pts: o.totalPoints || 0, n: o.gamesPlayed || 0 }));
}

// { risk 0..1, safe 0..1, need, why }: lo que le pide el torneo ahora mismo
const NONE = { risk: 0, safe: 0, need: 0, why: '' };
export function read(match, p, now) {
    if (p._sit && now < p._sit.at) return p._sit;
    const s = compute(match, p) || NONE;
    return (p._sit = { ...s, at: now + 3000 });
}

function compute(match, p) {
    const sim = typeof window !== 'undefined' ? window.sim : null;
    const all = match._standings, sc = match.scoring;
    if (!all || all.length < 4 || !sc || !sc.placements || match.elimFinal || match.elimPerGame) return null;
    const max = (sim && (sim.totalGames || sim.maxGames)) || 0;
    if (!max || max > 100) return null;
    const dir = sc.placements[1] < 0 ? -1 : 1;           // (Reverse Cup: gana quien menos tiene)
    if (dir < 0) return null;
    const duo = !!match.teamsInMatch, id = duo ? p.team : p.id;
    const me = all.find(o => o.id === id);
    if (!me || !me.n) return null;                        // (en la primera no hay nada que mirar)
    const left = Math.max(0, max - me.n - 1);             // partidas que le quedan después de esta
    const prog = clamp((me.n + 1) / max);
    const cutTop = (typeof window !== 'undefined' && window.getCutoffTop && window.getCutoffTop()) || Math.max(1, Math.ceil(all.length * 0.3));
    // Con lo que lleva cada uno por partida, dónde acabaría (hay quien ha jugado más y quien menos)
    // (nadie repite siempre su media: la mitad es la suya y la otra mitad la de todos)
    let sp = 0, sn = 0;
    for (const o of all) { sp += o.pts; sn += o.n; }
    const avg = sp / Math.max(1, sn), rate = (o) => (o.pts / o.n + avg) / 2;
    const proj = all.filter(o => o !== me).map(o => o.n ? o.pts + Math.max(0, max - o.n) * rate(o) * 0.75 : 0).sort((a, b) => b - a);
    const mean = rate(me), mine = me.pts + left * mean;    // (sin contar esta)
    const last = (k) => proj[Math.min(proj.length - 1, Math.max(0, k - 1))] || 0;
    // Lo que lleva en esta partida y lo que tiene ya asegurado de colocación
    const kp = sc.kill || 0, P = (r) => sc.placements[r] || 0;
    const kills = (p.kills || 0) + (duo && p.teammate ? p.teammate.kills || 0 : 0);
    const alive = duo ? new Set(match.alivePlayers.map(q => q.team)).size : match.alivePlayers.length;
    const got = kills * kp + P(alive);
    const hold = kills * kp + P(Math.max(1, Math.ceil(alive / 2)));   // (si aguanta, cae hacia la mitad de los que quedan)
    const W = 0.25 + 0.75 * Math.pow(prog, 1.5);                      // (al principio del torneo casi no pesa)
    const eye = 0.45 + 0.55 * Builds.stat(p, 'fightPick');            // (echar bien la cuenta)
    const rank = proj.filter(v => v > mine + mean).length + 1;
    // Líder (o en el podio al final): defiende lo suyo del que viene detrás
    if (rank <= 2 && left <= 2 && mine + got >= last(rank) - kp) return { risk: 0, safe: clamp(W * eye * (left ? 0.7 : 1)), need: 0, why: 'Va arriba del todo: asegura puesto' };
    const need = last(cutTop) - mine;                                 // puntos que le hacen falta en ESTA para el corte
    if (got >= need) return { risk: 0, safe: clamp(W * eye * clamp(0.5 + (got - need) / Math.max(6, mean * 2), 0.5, 1)), need: 0, why: 'Con lo que lleva le vale para el corte: juega a colocación' };
    if (hold >= need) return { risk: 0, safe: 0.4 * W * eye, need: need - got, why: `Le faltan ${Math.ceil(need - got)} puntos para el corte: aguantando le llega` };
    // Ni aguantando: bajas. Cuantas más partidas queden, menos prisa
    const miss = need - hold;
    // (el que ahora mismo está dentro no se la juega: le pueden faltar puntos, pero tiene algo que perder)
    const inside = all.filter(o => o !== me && o.pts > me.pts).length < cutTop;
    if (inside) return { risk: 0, safe: 0, need: need - got, why: `Está dentro del corte con lo justo: le vienen bien ${Math.ceil(need - got)} puntos más` };
    return { risk: clamp((left ? 0.55 / Math.sqrt(left) : 1) * W * (0.55 + miss / Math.max(4, kp * 4) * 0.45)) * (0.6 + eye * 0.4), safe: 0, need: need - got,
        why: `${left ? '' : 'Última partida: '}le faltan ${Math.ceil(need - got)} puntos para el corte, necesita bajas` };
}
// Para la cuenta de las peleas: solo empuja a buscarlas. Asegurar no es rehuirlas (al que va líder y no
// contesta le echan antes: medido); es rotar antes y no salir a perseguir a nadie (Brain.js)
export const bias = (S) => S.risk;
