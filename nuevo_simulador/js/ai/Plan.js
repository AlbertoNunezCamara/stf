// ===================== PELEAS CON UN PLAN =====================
// Al empezar una pelea el bot elige qué quiere hacer, y lo cambia según cómo va (no reacciona tiro a
// tiro sin rumbo):
//  · DESGASTE: con fusil, a media distancia y desde cobertura, hasta romperle el escudo.
//  · PRESIÓN: con escopeta y ventaja (o el rival tocado), encima, sin dejarle curarse.
//  · ALTURA: el que construye bien y tiene al rival por encima (o igualado) sube primero con 90s
//    (ai/Buildfight.js) y luego dispara desde arriba.
//  · RESET: va perdiendo el intercambio → se tapa y se cura, o se aparta.
// Cambios: le rompe el escudo (≥70 de daño o el rival por debajo de 100) → presión, si tiene
// escopeta y vida; pierde el intercambio por 70 o más → reset; 10 s sin que pase nada → otro plan
// (o se va si hay más gente cerca); la subida no sale → desgaste.
// Elegir bien y cambiar a tiempo depende de elegir peleas, agresividad, construcción y
// posicionamiento: los que eligen mal a veces se equivocan de plan y tardan en cambiar.
//
// Estado: b.plan = { id, kind, t0, tk, hp0, ehp0, ref (vida al empezar el tramo), dmgT, top, said, nextAt }

import * as Builds from '../Builds.js';
import * as Loot from '../Loot.js';
import { World } from '../World.js';
import * as Read from './Read.js';
import * as Choice from './Choice.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const st = Builds.stat;
const rnd = Math.random;
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
const H = Builds.LEVEL_H;
const life = (p) => (p.hp || 0) + (p.shield || 0) + (p.extraShield || 0);
const proK = (p, k) => Math.pow(clamp(st(p, k)), 3);

const TEXT = {
    DESGASTE: (e) => `Plan contra ${e.nombre}: desgaste con fusil desde cobertura; si le rompe el escudo, entra`,
    PRESION: (e) => `Plan contra ${e.nombre}: presión, encima con escopeta sin dejarle curarse`,
    ALTURA: (e) => `Plan contra ${e.nombre}: primero la altura, luego dispara desde arriba`,
    RESET: (e) => `Pierde el intercambio con ${e.nombre}: se tapa y se cura`,
};

function dbg(k) { const D = globalThis.__bfDbg; if (D) D[k] = (D[k] || 0) + 1; }
function say(b, now, text) {
    if (!b.history) return;
    b.history.unshift({ t: now, text });
    if (b.history.length > 6) b.history.length = 6;
}

// Qué plan le sale ahora contra e
function choose(match, p, e, mm, d, avoid = null) {
    const inv = p.inventory || {}, hasSG = !!inv.shotgun, hasAR = !!inv.rifle;
    const eSG = !!Loot.gunOf(e, 'SHOTGUN');
    const agr = st(p, 'aggression'), pick = st(p, 'fightPick'), bs = st(p, 'build'), pos = st(p, 'positioning');
    const my = life(p), his = mm.hpEst != null ? mm.hpEst : life(e);
    const mats = p.totalMaterials || 0;
    const dz = zOf(e) - zOf(p);
    const edge = (st(p, 'aim') + bs + st(p, 'movement')) / 3 - (e.ovr || 60) / 100;
    const noise = () => (rnd() - 0.5) * (1 - pick) * 0.6;      // (los que eligen mal leen mal la pelea)
    const S = {
        PRESION: hasSG && my >= 90 ? 0.25 + agr * 0.45 + clamp(edge * 2, -0.3, 0.4) + (his < 100 ? 0.45 : 0) + (d < 3 ? 0.2 : hasAR && his >= 100 ? -0.15 - Math.min(0.2, (d - 3) * 0.06) : 0) + (eSG ? 0 : 0.1) + noise() : -9,
        DESGASTE: hasAR ? 0.35 + (1 - agr) * 0.3 + pos * 0.15 + (d > 4 ? 0.2 : 0) + (eSG && !hasSG ? 0.3 : 0) + (my < 120 ? 0.1 : 0) + noise() : -9,
        ALTURA: mats >= 150 && bs > 0.45 && dz > -2 && d > 1.2 && d < 7 && !p.inStorm ? 0.1 + bs * 0.5 + proK(p, 'build') * 0.3 + pos * 0.2 + (dz > 2 ? 0.45 : 0) + noise() : -9,
    };
    // Lo que ha leído de él (ai/Read.js)
    const r = Read.get(p.brain, e.id);
    if (Read.builder(r) && bs < (e.ovr || 60) / 100 + 0.1) S.ALTURA -= 0.5;                   // (construye más rápido: no se le discute la altura)
    if (Read.turtle(r)) { if (bs > 0.6) S.PRESION += 0.25; else S.DESGASTE += 0.2; }           // (se encaja: boxfight si sabe, si no, desgaste)
    if (Read.pusher(r)) { S.DESGASTE += 0.25; S.PRESION -= 0.15; }                             // (empuja: que venga él, tapado y a castigar)
    if (Read.healer(r)) S.PRESION += 0.2;                                                     // (se cura en cuanto le dan: no dejarle)
    if (Read.sharp(r)) { S.DESGASTE -= 0.15; S.PRESION += 0.1; }                               // (apunta bien: a distancia pierde)
    if (avoid) S[avoid] = -9;
    let best = null, bv = -1;
    for (const [k, v] of Object.entries(S)) if (v > bv) { bv = v; best = k; }
    return best || (hasSG ? 'PRESION' : 'DESGASTE');
}

function setKind(P, kind, p, e, mm, now, why) {
    P.kind = kind; P.tk = now; P.ref = [life(p), mm.hpEst != null ? mm.hpEst : life(e)];
    P.top = kind === 'ALTURA' ? zOf(e) + H * 0.9 + 0.5 : 0;
    dbg('PLAN ' + kind + (why ? ' (' + why + ')' : ''));
}

// fightMove: el plan contra e (lo crea, lo revisa). Devuelve el plan.
export function update(match, p, b, e, mm, seen, now) {
    let P = b.plan;
    const d = hyp(p.x, p.y, e.x, e.y);
    const his = mm.hpEst != null ? mm.hpEst : life(e), my = life(p);
    if (!P || P.id !== e.id || now - P.seenT > 8000) {
        P = b.plan = { id: e.id, kind: null, t0: now, tk: now, hp0: my, ehp0: his, ref: [my, his], dmgT: now, top: 0, said: '', nextAt: 0, seenT: now };
        const go = p.inventory && p.inventory.shotgun && my >= 90 && Choice.allIn(b, e.id, now);
        setKind(P, go ? 'PRESION' : choose(match, p, e, mm, d), p, e, mm, now, go ? 'le compensa' : '');
    }
    if (seen) P.seenT = now;
    if (now < P.nextAt) return P;
    P.nextAt = now + 250;
    const pick = st(p, 'fightPick');
    const dealt = P.ref[1] - his, taken = P.ref[0] - my;
    if (Math.abs(dealt - (P._ld || 0)) > 3 || Math.abs(taken - (P._lt || 0)) > 3) { P.dmgT = now; P._ld = dealt; P._lt = taken; }
    // Cambiar a tiempo: los que eligen bien lo ven enseguida; los demás tardan o no lo ven
    const sees = () => rnd() < 0.25 + pick * 0.55 + proK(p, 'fightPick') * 0.2;
    const hasSG = !!(p.inventory && p.inventory.shotgun);
    let to = null, why = '';
    if (P.kind !== 'RESET' && taken - dealt >= 70 && my < 140 && his > 60 && sees()) { to = 'RESET'; why = 'pierde'; }
    else if (P.kind !== 'PRESION' && hasSG && my >= 90 && (dealt >= (Read.healer(Read.get(b, e.id)) ? 45 : 70) || (his < 100 && P.ref[1] >= 100)) && sees()) { to = 'PRESION'; why = 'escudo roto'; }
    else if (P.kind !== 'PRESION' && hasSG && my >= 110 && seen && e.isHealing && d < 6 && sees()) { to = 'PRESION'; why = 'se cura'; }
    else if (P.kind === 'ALTURA' && zOf(p) >= P.top - 0.8) { to = p.inventory && p.inventory.rifle ? 'DESGASTE' : 'PRESION'; why = 'arriba'; }
    else if (P.kind === 'ALTURA' && now - P.tk > 2500 && !p._ninety && zOf(p) < P.top - 2) { to = choose(match, p, e, mm, d, 'ALTURA'); why = 'no sube'; }
    else if (P.kind === 'RESET' && now - P.tk > 6000 && my >= 150) { to = choose(match, p, e, mm, d); why = 'curado'; }
    else if (P.kind !== 'RESET' && now - P.dmgT > 10000 && now - P.tk > 10000) {
        // Atascado: con más gente cerca, mejor irse; si no, otra cosa
        const others = [...b.mem.values()].some(m => m.ref !== e && m.ref.alive && !m.ref.isKnocked && (p.team == null || m.ref.team !== p.team) && now - m.t < 4000 && hyp(m.x, m.y, p.x, p.y) < 9);
        if (others && rnd() < 0.3 + st(p, 'gameSense') * 0.6) { to = 'RESET'; why = 'terceros'; }
        else { to = choose(match, p, e, mm, d, P.kind); why = 'atasco'; }
    }
    if (to && to !== P.kind) { setKind(P, to, p, e, mm, now, why); P.said = ''; }
    if (P.said !== P.kind) { P.said = P.kind; say(b, now, TEXT[P.kind](e)); }
    return P;
}

// fightMove: aplica el plan a la distancia buscada, el rush y la caja. Devuelve { pref, move? }
export function apply(match, p, b, g, e, P, pref, d, seen, now, inZone) {
    const inv = p.inventory || {}, hasSG = !!inv.shotgun, hasAR = !!inv.rifle;
    switch (P.kind) {
        case 'PRESION':
            if (hasSG) { pref = Math.min(pref, 0.9); if (life(p) >= 75) { b.rushUntil = Math.max(b.rushUntil || 0, now + 1500); b.sprintRush = now + 300; } }
            else pref = Math.min(pref, 2.5);
            break;
        case 'DESGASTE':
            // (a su distancia, sin echarse encima; desde cobertura si la hay: los peeks los lleva ai/Peek.js)
            if (hasAR) pref = Math.max(pref, 3.6 + (1 - st(p, 'aggression')) * 0.8);
            if (b.rushUntil && now < b.rushUntil && (b.plan.ref[1] - (b.mem.get(e.id)?.hpEst ?? 200)) < 50) b.rushUntil = 0;
            break;
        case 'ALTURA':
            // (sube él: Buildfight hace los 90s con High.climb; mientras, ni se acerca ni se aleja)
            if (p._ninety) return { pref, move: null, hold: true };
            break;
        case 'RESET': {
            b.rushUntil = 0;
            const mats = p.totalMaterials || 0;
            if (mats >= 40 && d > 1.2) { p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 1500); }
            else if (now - P.tk > 400) { b.avoid = { e, until: now + 6000 }; g.done = true; }
            pref = Math.max(pref, 5);
            if (p.isBoxed) return { pref, move: null, hold: true };
            break;
        }
    }
    return { pref };
}

// Buildfight (por High.climb): ¿toca subir por el plan? { top, foe, role } o null
export function climb(p, now) {
    const b = p.brain, P = b && b.plan, g = b && b.goal;
    if (!P || P.kind !== 'ALTURA' || !g || (g.type !== 'FIGHT' && g.type !== 'THIRD') || !g.target || g.target.id !== P.id) return null;
    if (zOf(p) >= P.top - 0.8 || now - P.tk > 6000) return null;
    return { top: P.top, foe: g.target, role: 'plan' };
}
