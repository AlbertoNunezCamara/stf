// ===================== CONSTRUIR SOLO CON MOTIVO =====================
// Los materiales del final se ganan no gastándolos antes. Que haya alguien por ahí no es motivo para construir: lo es
// que le disparen, que le estén apuntando de cerca o que se le echen encima. Sin eso, anda, pica y guarda.
//  · heat(): cuánto le amenazan ahora mismo (0..1), con lo que ve y oye.
//  · may(): ¿pone esta pieza "por si acaso"? Los que gestionan bien los recursos esperan a tener un motivo de verdad;
//    los demás se asustan antes y construyen de más.
//  · Sin amenaza, si pone algo es en madera: la piedra y el metal se quedan para cuando le tiren (Builds.pickMat).
//
// Estado: p._ht = { at, v } (se recalcula cada poco)

import * as Builds from '../Builds.js';
import * as Cloak from '../Cloak.js';

const st = (p, k) => Builds.stat(p, k);
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));

// Hacia dónde mira (ángulo en el plano), como en ai/High.js
const faceOf = (e) => typeof e.yaw === 'number' ? e.yaw : typeof e.lookYaw === 'number' ? Math.atan2(-Math.cos(e.lookYaw), -Math.sin(e.lookYaw)) : null;

export function heat(match, p, now) {
    const H = p._ht || (p._ht = { at: 0, v: 0 });
    if (now - H.at < 200) return H.v;
    H.at = now;
    if (p.cloakAt && Cloak.left(p, now) > 0) return (H.v = 0.1);   // (invisible: nadie le apunta, ai/Mist.js)
    const shot = p.lastThreat && p.lastThreat.alive && !p.lastThreat.isKnocked ? now - (p.lastThreatTime || 0) : Infinity;
    if (shot < 2500) return (H.v = 1);
    let v = shot < 5000 ? 0.55 : 0;
    const b = p.brain;
    if (b && b.mem) for (const m of b.mem.values()) {
        const e = m.ref;
        if (!e || !e.alive || e.isKnocked || m.by === 'intuición' || now - m.t > 2500 || (p.team != null && e.team === p.team)) continue;
        const d = Math.hypot(m.x - p.x, m.y - p.y);
        if (d > 8) continue;
        const sees = now - (m.seenT || 0) < 900;
        let k = d < 1.2 ? 0.75 : d < 2.5 ? 0.45 : d < 4.5 ? 0.25 : 0.1;
        if (!sees) k *= d < 1.5 ? 0.7 : 0.4;                                          // (solo le oye)
        else {
            // (le ve con el arma hacia él: eso sí es una amenaza; ocupado con otro, no)
            const a = faceOf(e), to = Math.atan2(p.y - e.y, p.x - e.x);
            const onMe = a == null ? e.shootTarget === p : Math.cos(a - to) > 0.96 && !!e.shootTarget;
            if (onMe) k = Math.max(k + 0.3, d < 5 ? 0.7 : 0.45);
            else if ((m.fighting && m.fighting !== p) || e.isHealing) k *= 0.5;
        }
        if (k > v) v = k;
    }
    return (H.v = v);
}
export const head = (p) => st(p, 'resources') * 0.5 + st(p, 'gameSense') * 0.25 + st(p, 'positioning') * 0.25;

// ¿Merece la pena esta pieza "por si acaso"? w: lo que tiene que pesar el motivo (1 lo normal; menos, se pone antes)
export function may(match, p, now, w = 1) {
    if (p.isHuman) return true;
    const m = p.totalMaterials || 0, R = p._matReserve || 0;
    const T = (0.2 + head(p) * 0.4) * w * (m < R ? 1.35 : 1);
    return heat(match, p, now) >= Math.min(0.95, T);
}
// ¿Nadie le amenaza? (entonces, madera: Builds.pickMat)
export const cool = (p) => !p.isHuman && !!p._ht && p._ht.v < 0.45;
