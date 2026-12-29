// =============================================================================
// Ahead.js — adelantarse a la zona sin morir por ello
// -----------------------------------------------------------------------------
// Las zonas del final (la del borde y las que se mueven) van hacia fuera de la de ahora: el sitio bueno
// queda en la tormenta. Llegar antes que nadie para construir ahí está bien, pero solo si sale a
// cuenta: con la vida bien (la tormenta quita vida, no escudo), con curas para reponerla y sabiendo lo que
// le va a costar hasta que la zona llegue. Si no, espera en el borde de delante, por dentro, y avanza con ella.
// Y si estando fuera las cuentas dejan de salir (le disparan, la zona tarda más), vuelve.
// Solo usa lo que se ve en el mapa: la zona de ahora y a dónde va.
// =============================================================================
import * as Builds from '../Builds.js';
import * as Endgame from './Endgame.js';
import * as Foresee from './Foresee.js';
import { ITEMS } from '../constants_utils.js';

const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const SPEED = 0.65;                                          // u/s andando
const SLOTS = ['slot3', 'slot4', 'slot5'];

// Lo que tarda la zona en llegar a (x, y): 0 si ya está dentro, Infinity si no pasa por ahí en esta fase
export function coverTime(match, x, y, now) {
    const s = match.storm, cfg = match.STORM_CONFIG[match.phaseIndex];
    if (hyp(x, y, s.x, s.y) <= s.radius - 0.15) return 0;
    if (!cfg || !cfg.close) return Infinity;
    const el = now - match.lastPhaseChange, waiting = match.phaseState === 'WAITING';
    const wait = waiting ? Math.max(0, cfg.wait - el) : 0, f0 = waiting ? 0 : Math.min(1, el / cfg.close);
    const px = s.prevX ?? s.x, py = s.prevY ?? s.y, pr = s.prevRadius ?? s.radius;
    for (let i = 0; i <= 24; i++) {
        const f = f0 + (1 - f0) * i / 24;
        if (hyp(x, y, px + (s.targetX - px) * f, py + (s.targetY - py) * f) <= pr + (s.targetRadius - pr) * f - 0.15) return wait + (f - f0) * cfg.close;
    }
    return Infinity;
}

// Curas que devuelven vida (el escudo no para la tormenta)
const lifeHeals = (p) => SLOTS.reduce((n, k) => {
    const it = p.inventory[k], i = it && ITEMS[it.key];
    return n + (i && (i.type === 'HEAL_HP' || i.type === 'HEAL_BOTH') ? it.count || 0 : 0);
}, 0);

// ¿Le sale a cuenta estar en (x, y) hasta que llegue la zona? going: ya está fuera, en ello (algo más de manga)
function worth(match, p, x, y, now, going) {
    const s = match.storm, cover = coverTime(match, x, y, now);
    if (cover === Infinity) return false;
    const walk = hyp(p.x, p.y, x, y) / SPEED * 1000 * Foresee.detour(match, p);
    const from = Math.max(0, hyp(p.x, p.y, s.x, s.y) - s.radius) > 0 ? walk : Math.min(walk, (hyp(x, y, s.x, s.y) - s.radius) / SPEED * 1800);
    // Fuera: lo que ande por la tormenta y lo que espere ya en el sitio
    const cost = (from + Math.max(0, cover - walk)) / 1000 * (s.dmgConfig || 1);
    const m = p.teammate && p.teammate.alive && !p.teammate.isHuman && !p.teammate.isKnocked ? p.teammate : null;
    const hp = m ? Math.min(p.hp, m.hp) : p.hp, sh = (p.shield || 0) + (p.extraShield || 0);
    const floor = 45 + (1 - Builds.stat(p, 'survival')) * 15;
    // Le están dando: en la tormenta no se pelea
    const log = p._dmgLog, hit = !!(log && log.length && now - log[log.length - 1].t < 2500);
    if (going) return !hit && hp - cost >= floor - 10;
    return !hit && hp >= 85 && hp + sh >= 125 && (lifeHeals(p) > 0 || cost <= 12) && hp - cost >= floor;
}

// Deja el sitio de la rotación (R: { x0, y0 } lo que quería) donde puede ir ya: tal cual si está en la zona o si
// adelantarse le compensa (R.ahead), o en el borde de delante, por dentro
export function settle(match, p, b, R, now) {
    if (!R || R.x0 == null) return R;
    const s = match.storm, far = (x, y) => hyp(x, y, s.x, s.y) - s.radius;
    let C = b.claim;
    if (C && (C.phase !== match.phaseIndex || far(C.x, C.y) <= -0.15)) C = b.claim = null;   // (la zona ya ha llegado)
    if (C && Endgame.closing(match) > 0.2) C = b.claim = null;   // (la zona se cierra a cero: esperar fuera no lleva a nada)
    if (C && !worth(match, p, C.x, C.y, now, far(p.x, p.y) > 0)) { C = b.claim = null; b.claimCd = now + 6000; }
    if (!C && !Endgame.closing(match) && far(R.x0, R.y0) > 0 && now >= (b.claimCd || 0) && far(p.x, p.y) <= 0 && Foresee.wit(p) >= 0.45
        && worth(match, p, R.x0, R.y0, now, false)) C = b.claim = { phase: match.phaseIndex, x: R.x0, y: R.y0 };
    R.ahead = !!C;
    if (C) { R.x = C.x; R.y = C.y; return R; }
    const d = hyp(R.x0, R.y0, s.x, s.y), r = Math.max(0, s.radius - Math.min(0.5, s.radius * 0.25));
    const k = d > r && far(R.x0, R.y0) > -0.15 ? r / d : 1;
    R.x = s.x + (R.x0 - s.x) * k; R.y = s.y + (R.y0 - s.y) * k;
    return R;
}

// Está fuera porque quiere, cogiendo sitio
export const out = (p) => { const R = p.brain && p.brain.rot; return !!(p.inStorm && R && R.ahead); };
