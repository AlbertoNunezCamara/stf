// ===================== PELEAR CASI NUNCA COMPENSA =====================
// En un torneo casi todos tienen nivel: el que se cruza con otro al principio se juega media partida a cara o
// cruz por una baja que vale poco más que un puesto. Aquí está esa cuenta y lo que sale de ella:
//  · peace(): 0..1, lo poco que le renta buscar pelea ahora. Sube con el nivel del lobby, con la gente que queda y
//    con lo que vale el puesto frente a la baja; baja si necesita bajas para el corte o le aprieta el surge, en las
//    últimas zonas (ahí hay que pelear el sitio) y, algo, en los muy agresivos. Un regalo se coge igual.
//  · Reparto del spot entre solos: si hay cofres para todos, cada uno se queda con un lado (las casas enteras, sin
//    partirlas) y no se tocan. En un lobby cerrado se sabe quién cae dónde y casi todos lo respetan; en uno abierto,
//    menos. El que dispara al vecino, o se le echa encima, rompe el trato para lo que queda de partida.
//
// Estado: p._pz = { at, v }, p._shr = { ok, side } (por partida), b.brk = Set (ids con los que ya no hay trato);
// match._shares = Map(spot → { n, side: Map(id → Set de cofres) })
import * as Builds from '../Builds.js';
import { World } from '../World.js';
import * as Phase from './Phase.js';
import * as Situation from './Situation.js';
import * as Respawn from './Respawn.js';
import * as Early from './Early.js';

const st = Builds.stat, clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const STAGE = [1, 1, 1, 0.95, 0.95, 0.95, 0, 0];        // (por zona: rotando no se para a pelear con el que se cruza; al final se pelea por el sitio)
const EACH = 5;                                              // cofres por cabeza para que merezca la pena repartirse

// ---------- la cuenta ----------
function level(match) {
    if (match._lvl == null) match._lvl = match.participants.reduce((a, q) => a + (q.ovr || 60), 0) / Math.max(1, match.participants.length);
    return match._lvl;
}
export function peace(match, p, now = Date.now()) {
    const C = p._pz;
    if (C && now - C.at < 900) return C.v;
    const n = match.participants.length, left = match.alivePlayers.length;
    const lvl = clamp((level(match) - 60) / 16);                                  // (con 70 de media ya pesa; con 76, del todo)
    const full = clamp((left / n - 0.2) / 0.45);
    const sees = 0.6 + 0.4 * clamp(st(p, 'gameSense') * 0.4 + st(p, 'fightPick') * 0.4 + st(p, 'survival') * 0.2 + 0.25);
    const sc = match.scoring, best = sc && sc.placements ? sc.placements[1] || 0 : 0;
    const worth = best ? clamp(1.15 - (sc.kill || 0) / best * 2.5, 0.5, 1) : 1;   // (si las bajas valen mucho, algo menos)
    const c = p.brain && p.brain.ctx, need = clamp(Situation.bias(Situation.read(match, p, now)));
    const late = Phase.stage(match) >= 4, few = late ? clamp((left - 4) / 6) : full;    // (en las últimas cuenta la gente que queda, no la que ha caído)
    let v = lvl * few * sees * worth * (Phase.roomy(match) ? STAGE[Math.max(0, Math.min(7, Phase.stage(match)))] : 0);
    v *= 1 - clamp((st(p, 'aggression') - 0.55) / 0.45) * 0.4;
    v *= (1 - need * 0.6) * (1 - clamp((c && c.surge) || 0) * 0.7) * Respawn.calm(match, p);
    // (el surge le está quitando vida, o se la va a quitar ya: necesita daño y no pelear es morirse)
    const S = match.stormSurge, on = S && S.status !== 'INACTIVE';
    if (on && p.surgeStatus === 'BELOW') v = 0;
    else v *= 1 - clamp((((c && c.surge) || 0) - 0.15) / 0.35) * 0.8;
    p._pz = { at: now, v: clamp(v) };
    return p._pz.v;
}

// ---------- repartirse el spot ----------
// Los solos de un spot con cofres de sobra: el pueblo en franjas, de punta a punta, con las casas enteras
function shares(match, spot) {
    const M = match._shares || (match._shares = new Map());
    if (M.has(spot)) return M.get(spot);
    let S = null;
    const who = match.participants.filter(q => q.spot === spot).sort((a, b) => a.id - b.id);
    if (!match.teamsInMatch && who.length > 1 && who.length <= 4) {
        const all = match.chests.filter(c => c.spot === spot), U = new Map();
        for (const c of all) {
            const k = (World.ready && World.buildingAt(c.x, c.y)) || c;
            if (!U.has(k)) U.set(k, { x: 0, y: 0, l: [] });
            const u = U.get(k); u.l.push(c); u.x += c.x; u.y += c.y;
        }
        const us = [...U.values()].map(u => ({ x: u.x / u.l.length, y: u.y / u.l.length, l: u.l }));
        if (all.length >= who.length * EACH && us.length >= who.length) {
            // El eje largo del pueblo
            const mx = us.reduce((a, u) => a + u.x, 0) / us.length, my = us.reduce((a, u) => a + u.y, 0) / us.length;
            let xx = 0, yy = 0, xy = 0;
            for (const u of us) { xx += (u.x - mx) ** 2; yy += (u.y - my) ** 2; xy += (u.x - mx) * (u.y - my); }
            const a = Math.atan2(2 * xy, xx - yy) / 2, ax = Math.cos(a), ay = Math.sin(a);
            us.sort((p1, p2) => (p1.x * ax + p1.y * ay) - (p2.x * ax + p2.y * ay));
            S = { n: who.length, side: new Map(who.map(q => [q.id, new Set()])) };
            let i = 0, got = 0, left = all.length;
            for (let j = 0; j < us.length; j++) {
                const mine = S.side.get(who[i].id);
                for (const c of us[j].l) mine.add(c);
                got += us[j].l.length; left -= us[j].l.length;
                const rest = who.length - 1 - i;
                if (rest && (got >= left / rest * 0.9 || us.length - 1 - j <= rest)) { i++; got = 0; }
            }
        }
    }
    M.set(spot, S);
    return S;
}
// Su lado del spot (Set de cofres), o null si no hay reparto o él no lo respeta
export function side(match, p) {
    if (p.isHuman || p.team != null || !p.spot || !match._chestsPlaced) return null;
    let R = p._shr;
    if (!R || R.m !== match.id) {
        const S = shares(match, p.spot), wit = clamp(st(p, 'preparation') * 0.5 + st(p, 'gameSense') * 0.3 + st(p, 'fightPick') * 0.2 + 0.2);
        const wild = clamp((st(p, 'aggression') - 0.6) / 0.4);
        const k = match.lobbyType === 'closed' ? 0.72 + wit * 0.28 - wild * 0.22 : 0.3 + wit * 0.4 - wild * 0.25;
        const ok = !!S && Math.random() < k * (0.4 + clamp((level(match) - 60) / 12) * 0.6);
        R = p._shr = { m: match.id, ok, side: ok ? S.side.get(p.id) || null : null };
    }
    return R.ok && R.side && R.side.size ? R.side : null;
}
// ¿Le deja en paz? Solo en las dos primeras zonas y mientras el otro no le busque
export function truce(match, p, b, e, now) {
    if (!e || Phase.stage(match) > 1 || e.spot !== p.spot || e.team != null || e.isKnocked || !side(match, p)) return false;
    const B = b.brk || (b.brk = new Set());
    if (B.has(e.id)) return false;
    // (le dispara, le apunta de cerca o se le mete encima: se acabó el trato)
    const m = b.mem.get(e.id), seen = m && now - (m.seenT || 0) < 800, d = seen ? hyp(p.x, p.y, m.x, m.y) : 99;
    const flat = !(typeof p.z === 'number' && typeof e.z === 'number') || Math.abs(p.z - e.z) < 2.5;
    if ((p.lastThreat === e && now - (p.lastThreatTime || 0) < 8000) || (p.lastAttacker === e && now - (p.lastAttackerTime || 0) < 8000) || (seen && e.shootTarget === p)) {
        B.add(e.id);
        b.history.unshift({ t: now, text: `${e.nombre} rompe el reparto del spot: a pelear` }); if (b.history.length > 6) b.history.length = 6;
        return false;
    }
    return !(seen && flat && d < 0.9);
}
// Texto de su plan, para el historial
export const sideText = (match, p) => { const S = side(match, p); return S ? `Se reparten ${p.spot}: ${S.size} cofres para él, sin tocarse` : null; };
