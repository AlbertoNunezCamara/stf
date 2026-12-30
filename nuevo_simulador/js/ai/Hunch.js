// Intuición razonada: lo que un jugador "se huele" sin haberlo visto ni oído, a partir de lo que
// sabe de la partida. Se guarda en la memoria como 'intuición' (posición aproximada).
//  · Spots vecinos: en early sabe quién cae cerca (se conoce el lobby, más cuanto mejor se
//    prepara): espera a esa gente en su spot y por donde saldrá hacia la zona.
//  · Gente en la tormenta: si está cerca del borde, los que vienen de fuera van a entrar por su
//    lado (los que leen bien la partida lo esperan).
//  · Tras una pelea que ha oído: el que ha ganado se queda curándose por ahí.
// Los buenos (percepción, elegir peleas, preparación) intuyen más, antes y con menos error.
import { World } from '../World.js';
import * as Builds from '../Builds.js';
import * as Cloak from '../Cloak.js';
import * as Bush from './Bush.js';
import { SPOT_COORDS } from '../constants_utils.js';
import * as Phase from './Phase.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) * 1.15;
const isFoe = (p, e) => e !== p && e.alive && (p.team == null || e.team !== p.team);

export function sense(p) {
    return clamp(Builds.stat(p, 'perception') * 0.4 + Builds.stat(p, 'fightPick') * 0.3 + Builds.stat(p, 'preparation') * 0.3);
}

// remember(b, e, x, y, now, by, err, seen) viene de Brain
export function reason(match, p, b, now, remember) {
    if (now < (b.nextReason || 0)) return;
    const g = sense(p);
    b.nextReason = now + 1000 + (1 - g) * 2500 + Math.random() * 600;
    const s = match.storm, phase = Phase.stage(match);
    const know = (e, x, y, err) => {
        const m = b.mem.get(e.id);
        if (m && m.by !== 'intuición' && now - m.t < 6000) return;       // ya sabe algo mejor
        remember(b, e, clamp(x + gauss() * err, 0, 100), clamp(y + gauss() * err, 0, 100), now, 'intuición', err, false);
    };
    // Spots vecinos (early): conoce el lobby
    if (phase <= 1 && p.spot) {
        const prep = Builds.stat(p, 'preparation');
        const mine = SPOT_COORDS[p.spot];
        for (const e of match.alivePlayers) {
            if (!isFoe(p, e) || !e.spot || e.inBus) continue;
            const c = SPOT_COORDS[e.spot];
            if (!c || !mine || hyp(c.x, c.y, mine.x, mine.y) > 18) continue;
            if (Math.random() > 0.2 + prep * 0.6) continue;
            // (si ya ha salido de su spot, se le espera camino de la zona)
            const out = hyp(e.x, e.y, c.x, c.y) > 6;
            know(e, out ? (c.x + s.x) / 2 : c.x, out ? (c.y + s.y) / 2 : c.y, 3 + (1 - g) * 4);
        }
    }
    // Gente que viene de la tormenta por su lado
    const dEdge = s.radius - hyp(p.x, p.y, s.x, s.y);
    if (phase >= 1 && dEdge >= 0 && dEdge < 6) {
        for (const e of match.alivePlayers) {
            if (!isFoe(p, e) || e.inBus || e.isFlying || Cloak.hides(e, p, now) || Bush.inside(e)) continue;
            const eOut = hyp(e.x, e.y, s.x, s.y) - s.radius;
            if (eOut < 0.5 || hyp(e.x, e.y, p.x, p.y) > 16) continue;
            if (Math.random() > 0.15 + g * 0.6) continue;
            // Le espera en el borde, por donde entrará
            const d = hyp(e.x, e.y, s.x, s.y) || 1;
            const ex = s.x + (e.x - s.x) / d * (s.radius - 0.5), ey = s.y + (e.y - s.y) / d * (s.radius - 0.5);
            know(e, ex, ey, 2 + (1 - g) * 4);
        }
    }
    // Pelea oída que ha terminado: el que queda está tocado por ahí
    for (const m of b.mem.values()) {
        if (!m.heardFight || now - m.heardFight.t < 2500 || now - m.heardFight.t > 9000 || m.healGuess) continue;
        if (Math.random() > 0.3 + g * 0.6) continue;
        m.healGuess = true;
        if (m.hpEst == null || m.hpEst > 120) m.hpEst = 90 + (1 - g) * 50;
    }
}

// Peso de un recuerdo como amenaza (para rotar y elegir camino): visto/oído pesa entero; la
// intuición, según lo fino que sea quien la tiene
export function weight(p, m, now, maxAge = 8000) {
    if (!m || !m.ref || !m.ref.alive || m.ref.isKnocked || now - m.t > maxAge) return 0;
    if (m.by !== 'intuición') return 1;
    return clamp(0.25 + sense(p) * 0.5) * (m.err > 6 ? 0.5 : 1);
}
