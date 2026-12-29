// ===================== ELEGIR CAPA EN EL FINAL =====================
// En una zona pequeña caben muchos si no están todos a la misma altura. Cada uno mira cómo va (vida,
// materiales, manos), cuánta gente conoce en cada capa y qué busca, y elige:
//  · BAJA (suelo): barata y tapada, pero le disparan desde arriba y le cierran el paso. El que va justo.
//  · MEDIA (primer o segundo piso): protegida por lo que construyen los demás y con salida hacia arriba y hacia
//    abajo. El que quiere puesto.
//  · ALTA: ve y dispara a todos, pero gasta mucho y se cae si le rompen la base. El que va sobrado
//    (cogerla, pelearla y mantenerla: ai/High.js).
// Si la suya se llena o deja de irle bien, cambia. Los que leen bien la partida aciertan; los demás, a ojo.
//
// Estado: b.layer = { k: 'low' | 'mid' | 'high', f (pisos de la media), until, since }

import * as Builds from '../Builds.js';
import { World } from '../World.js';
import * as High from './High.js';

const st = (p, k) => Builds.stat(p, k);
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
const H = Builds.LEVEL_H, R = 4.5;
const dbg = (k) => { const D = globalThis.__bfDbg; if (D) D[k] = (D[k] || 0) + 1; };
const NAME = { low: 'baja', mid: 'media', high: 'alta' };
export const floorOf = (z, x, y) => Math.max(0, Math.round((z - World.heightAt(x, y)) / H));

// Gente que conoce cerca, por pisos
function crowd(p, b, now) {
    const n = [0, 0, 0, 0];
    for (const m of b.mem.values()) {
        const e = m.ref;
        if (!e || !e.alive || e.isKnocked || (p.team != null && e.team === p.team) || m.by === 'intuición' || now - m.t > 6000) continue;
        const d = hyp(m.x, m.y, p.x, p.y);
        if (d < R) n[Math.min(3, floorOf(zOf(e), e.x, e.y))] += 1 - d / R * 0.6;
    }
    return n;
}

// Brain.think, en el final: en qué capa quiere estar. mood: { press, calm } (ai/Siege.js)
export function pick(match, p, b, c, now, mood, retake) {
    const L = b.layer;
    if (L && now < L.until && !(L.k === 'high' && c.mats < 60)) return L;
    const wit = st(p, 'positioning') * 0.45 + st(p, 'gameSense') * 0.35 + st(p, 'survival') * 0.2;
    const hp = p.hp + (p.shield || 0) + (p.extraShield || 0), m = c.mats, bs = st(p, 'build'), n = crowd(p, b, now);
    const up = floorOf(zOf(p), p.x, p.y), rich = clamp((m - 180) / 320), poor = clamp((150 - m) / 110), hurt = clamp((120 - hp) / 80);
    const over = n[2] + n[3] + n[1] * 0.5;                          // (los que le tirarían desde arriba estando en el suelo)
    const mid = n[1] <= n[2] ? 1 : 2, nMid = Math.min(n[1], n[2]);
    // (con menos de dos rivales cerca no hay capas que valgan: abajo no le estorba nadie)
    const V = {
        low: 0.42 + poor * 0.4 + hurt * 0.12 + (1 - bs) * 0.12 - Math.max(0, n[0] - 0.7) * 0.13 - over * 0.1,
        mid: 0.3 + clamp((m - 70) / 130) * 0.16 + st(p, 'positioning') * 0.1 + mood.calm * 0.22 + Math.min(1, (n[0] + over) / 2) * 0.12 - Math.max(0, nMid - 0.5) * 0.14 - poor * 0.35 - hurt * 0.06,
        high: 0.1 + rich * 0.3 + clamp((hp - 100) / 100) * 0.14 + bs * 0.18 + st(p, 'aggression') * 0.1 + mood.press * 0.15 - Math.max(0, n[3] - 0.5) * 0.12 - poor * 0.5 - hurt * 0.25 + (retake ? 0.2 : 0),
    };
    const at = up >= 3 ? 'high' : up >= 1 ? 'mid' : 'low';
    // (el que va sobrado de todo no se conforma: cuanto antes lo coja, menos se lo disputan)
    V.high += High.claim(p) * (0.32 - Math.min(0.15, n[3] * 0.06));
    V[at] += 0.07;                                                  // (moverse de capa cuesta)
    if (at === 'high' && m >= 80) V.high += 0.08;
    if (L) V[L.k] += 0.08;
    let k = 'low', bv = -9;
    for (const q in V) { const v = V[q] + (rnd() - 0.5) * (1 - wit) * 0.35; if (v > bv) { bv = v; k = q; } }
    const N = b.layer = { k, f: k === 'mid' ? (up === 1 || up === 2 ? up : mid) : 0, until: now + 3500 + rnd() * 2500, since: L && L.k === k ? L.since : now };
    if (k === 'mid' && up >= 1 && up <= 2 && n[up] - nMid > 1) N.f = mid;   // (su piso se ha llenado: al otro)
    if (!L || L.k !== k) {
        dbg('CAPA ' + (L ? L.k + '->' : 'primera ') + k);
        if (L) {
            const full = L.k === 'low' ? n[0] > 1.5 : L.k === 'mid' ? n[1] + n[2] > 1.5 : n[3] > 1;
            const why = k === 'low' ? (poor > 0.3 ? 'va justo de materiales' : 'ahí le ven menos') : k === 'mid' ? (full ? 'la suya está llena' : 'le tapa lo de los demás') : 'va sobrado';
            b.history.unshift({ t: now, text: `Cambia a la capa ${NAME[k]}: ${why}` });
            if (b.history.length > 6) b.history.length = 6;
        }
    }
    b.playHigh = k === 'high';                                      // (Builds.think: subir pisos al aguantar)
    return N;
}
const rnd = Math.random;

// La media: subir a su piso (lo hacen los 90s, como el high) o quedarse. true = se encarga
//  h: b.high (ai/High.js)
export function goals(p, b, c, L, h, add, now, safe, edge) {
    if (L.k !== 'mid') return false;
    const pz = zOf(p), ground = World.heightAt(p.x, p.y), up = pz - ground, top = ground + L.f * H;
    if (up > 2.5) {
        h.on = false;
        const d = c.rot ? hyp(p.x, p.y, c.rot.x, c.rot.y) : 0;
        p._keepHigh = c.mats >= 60 + Math.min(160, d * 20);         // (rota por su capa, con suelos)
        if (safe(p.x, p.y) && edge(p.x, p.y) > 6000 + up * 300) add('HOLD', 0.86 + st(p, 'positioning') * 0.12, { x: p.x, y: p.y, why: 'Se queda en la capa media: tapado por lo de los demás y con salida' });
        return true;
    }
    if (c.mats < 80 || now < h.block || c.slack < 5000 || edge(p.x, p.y) < 9000 || !safe(p.x, p.y)) { h.on = false; return false; }
    Object.assign(h, { on: true, role: 'mid', top, foe: null, x: p.x, y: p.y });
    add('HIGH', 0.82 + st(p, 'positioning') * 0.15, { x: p.x, y: p.y, why: 'Sube a la capa media: abajo le tiran desde arriba y arriba se gasta mucho' });
    return true;
}
