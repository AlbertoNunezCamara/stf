// Cuidado con poca vida: cuánto debe protegerse un bot según la vida que le queda.
//  · care(p) 0..1: 0 con 125 o más de vida+escudo, al máximo por debajo de ~40. Todos tienen un
//    mínimo de sentido común (65 %); los que sobreviven bien y tienen cabeza, más (hasta el 100 %).
//  · finishable(e): el rival está casi muerto (o derribado): ahí sí merece la pena arriesgar.
// Lo usan la pelea (no meterse ni rushear), las ediciones (no asomarse), el boxfight, la curación
// (taparse antes de curarse) y el movimiento (de cobertura en cobertura).
import * as Pulse from './Pulse.js';
import * as Builds from '../Builds.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));

export function care(p) {
    const hpT = (p.hp || 0) + (p.shield || 0) + (p.extraShield || 0);
    const k = clamp((125 - hpT) / 85);
    if (k <= 0) return 0;
    const sense = 0.65 + Builds.stat(p, 'survival') * 0.2 + Builds.stat(p, 'composure') * 0.15;
    return clamp(k * sense);
}

// La vida que le calcula (ai/Read.js: nadie ve la barra del otro)
export function guess(p, e) { const m = p.brain && p.brain.mem && p.brain.mem.get(e.id); return m && m.hpEst != null ? m.hpEst : 170; }
export function finishable(p, e) {
    return !!e && (e.isKnocked || guess(p, e) < 45);
}

// ¿Arriesga esta jugada (asomarse, abrir la caja, entrar a por él)? Con poca vida casi nunca,
// salvo para rematar a uno que está casi muerto
export function risky(p, e, now = Date.now()) {
    if (finishable(p, e) || now < (p._allIn || 0)) return false;   // (última zona cerrándose: ai/Endgame.js)
    const c = care(p);
    // (por debajo del surge, o rozándolo con prisa, quedarse tapado también mata: arriesga más; ai/Surge.js)
    return c > 0.3 && Pulse.held(p, 'risky', (0.3 + c * 0.8) * (1 - (p._sgRisk || 0) * 0.8), 1500, now);
}
