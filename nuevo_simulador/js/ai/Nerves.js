// ===================== NERVIOS =====================
// En el uno contra uno final, o con poca vida y alguien encima, a los de poca compostura se les van las
// manos: fallan ediciones, colocan tarde, disparan antes de tener la mira puesta y salen antes de tiempo.
// Los pros casi no lo notan.
//
// level(match, p): 0 (tranquilo) .. 1. Estado: p._nv = { t, v } y b.nvSaid
import * as Builds from '../Builds.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const dbg = (k) => { const D = globalThis.__bfDbg; if (D) D[k] = (D[k] || 0) + 1; };

export function update(match, p, now) {
    const N = p._nv || (p._nv = { t: 0, v: 0 });
    if (now - N.t < 250) return N.v;
    N.t = now;
    const b = p.brain, hp = (p.hp || 0) + (p.shield || 0) + (p.extraShield || 0);
    const close = !!(p.shootTarget || (b && b.goal && (b.goal.type === 'FIGHT' || b.goal.type === 'THIRD')) || now - (p.lastThreatTime || 0) < 4000);
    const left = match.aliveTeamsUnits ? match.aliveTeamsUnits() : match.alivePlayers.length;
    let k = left <= 2 ? 0.75 : left <= 4 ? 0.3 : 0;                // (el final: quedan dos)
    if (close) k += clamp((110 - hp) / 90) * 0.65;                 // (tocado y con pelea)
    const soft = Math.pow(1 - Builds.rawStat(p, 'composure'), 1.15);
    const to = clamp(k) * soft;
    N.v += (to - N.v) * (to > N.v ? 0.5 : 0.15);                   // (se pone nervioso rápido y se le pasa despacio)
    if (N.v > 0.35 && b && now - (b.nvSaid || 0) > 25000) {
        b.nvSaid = now; dbg('NERVIOS ' + (left <= 2 ? 'final' : 'poca vida'));
        b.history.unshift({ t: now, text: left <= 2 ? 'Está nervioso: es el final y se precipita' : 'Está nervioso: va con poca vida y se precipita' });
        if (b.history.length > 6) b.history.length = 6;
    }
    return N.v;
}
export const of = (p) => (p._nv && p._nv.v) || 0;
