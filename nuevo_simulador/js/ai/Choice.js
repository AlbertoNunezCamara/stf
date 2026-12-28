// =============================================================================
// Choice.js — elegir bien las peleas
// -----------------------------------------------------------------------------
// Se cruza con alguien de cerca mientras hacía otra cosa (casi siempre, rotando). Antes seguía
// andando y disparando de refilón: ni pelea ni huida, que es como más se muere. Ahora lo decide
// de verdad, con lo que sabe: vida, armas, materiales, altura, recargas, si el otro le ha visto,
// quién más anda cerca y cuánto tiempo le queda. Si le compensa, va con todo (FIGHT, con su plan
// y su boxfight); si no, se tapa y se aparta; y si la zona no da para nada, sigue.
// Después de una baja: curarse (Heal.timing), coger lo que hace falta y marcharse, que el ruido
// atrae a gente. Lo bien que echa la cuenta depende de fightPick y gameSense; lo que arriesga, de
// la agresividad.
// =============================================================================
import * as Builds from '../Builds.js';
import * as Loot from '../Loot.js';
import * as Heal from './Heal.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const S = (p, k) => Builds.stat(p, k);
const NEAR = 3.2;           // (unos 25 m)

// Su cuenta: > 0 cree que la gana. f: lo que ya ha valorado Brain.fightValue de ese rival
function edge(p, m, f, unaware) {
    const e = m.ref, pick = S(p, 'fightPick');
    let v = f.adv;
    if (f.punish) v += 0.2;
    if (f.reloading) v -= 0.25;
    if (f.third) v += 0.12;                                      // (está ocupado con otro)
    if (unaware) v += 0.2;                                       // (primeras balas gratis)
    v += f.numbers * 0.2 - f.nearMe * (0.06 + pick * 0.12);
    if ((p.totalMaterials || 0) < 50) v -= 0.1 + pick * 0.1;     // (sin mats no hay con qué pelear de cerca)
    if (!p.inventory.shotgun && Loot.gunOf(e, 'SHOTGUN')) v -= 0.15;
    if (typeof p.z === 'number' && typeof e.z === 'number') v += clamp((p.z - e.z) / 4, -1, 1) * 0.12;
    return v;
}

// c: contexto de Brain.think; value(m): Brain.fightValue; o: { visible(m), unaware(e), caution, crowd }
export function meet(match, p, b, c, add, now, o) {
    if (c.inStorm || p.isKnocked || !(p.inventory.rifle || p.inventory.shotgun)) return;
    let m = null, d = NEAR;
    for (const q of b.mem.values()) {
        if (!o.visible(q) || q.ref.isKnocked || !q.ref.alive || (p.team != null && q.ref.team === p.team)) continue;
        const r = Math.hypot(p.x - q.ref.x, p.y - q.ref.y);
        if (r < d) { d = r; m = q; }
    }
    if (!m) return;
    // En su caja, o con algo en medio: no es un encuentro (de asomarse o abrir se ocupa lo de siempre)
    if (Builds.enclosure(match, p).walls >= 3 || Heal.outOfSight(match, p, m.ref, now)) return;
    const hp = c.hpT, agr = S(p, 'aggression'), pick = S(p, 'fightPick');
    let K = b.choice;
    if (!K || K.id !== m.ref.id || now > K.until || K.hp - hp > 45) {
        const f = o.value(m);
        const e = edge(p, m, f, o.unaware(m.ref));
        const need = 0.04 + o.caution * o.crowd * 0.14 - agr * 0.14 * (1 - o.peace * 0.6) + o.peace * 0.17;   // (ai/Calm.js)
        // (al que ya le está ganando no le suelta: rematar también es elegir bien)
        const win = m.hpEst != null && m.hpEst < 70 && hp > 70 ? 0.2 : 0;
        const yes = e + win > need;
        K = b.choice = { id: m.ref.id, until: now + 2600 + pick * 1800, hp, yes, edge: e, go: 0.18 + o.peace * 0.16 };
    }
    const name = m.ref.nombre;
    // (ventaja justita: ni la busca ni huye; sigue a lo suyo y contesta si hace falta)
    if (K.yes && K.edge > K.go && c.slack > (d < 1.6 ? 2500 : 6000)) {
        add('FIGHT', 1.3 + clamp(K.edge, 0, 0.5) * 0.4, { target: m.ref, x: m.x, y: m.y, why: `Se cruza con ${name} y le compensa: va a por todas` });
    } else if (!K.yes && c.slack > 8000 && c.mats >= 50) {
        add('DISENGAGE', 1.1 + pick * 0.15, { target: m.ref, why: `Se cruza con ${name} y no le compensa: se tapa y se aparta` });
    }
}

// ¿Va a por todas contra e? (Plan.js: empieza apretando, no a medir distancias)
export function allIn(b, id, now) { const K = b.choice; return !!(K && K.id === id && K.yes && K.edge > K.go && now < K.until + 1500); }
// No le compensa y tampoco puede pararse (la zona aprieta): el rival del que se va tapando sin
// esperar al primer tiro (Brain.rotCover), o null
export function shy(p, b, now) {
    const K = b.choice;
    if (!K || K.yes || now > K.until) return null;
    const m = b.mem.get(K.id);
    return m && m.ref.alive && !m.ref.isKnocked ? m.ref : null;
}

// Tras una baja, por orden: curarse si va tocado, coger lo que le hace falta y largarse
export function after(p, opts, c, now, visibleN) {
    const t = now - (p.lastKillTime || 0);
    if (!p.lastKillTime || t > 20000 || visibleN > 0 || c.inStorm) return;
    const wit = S(p, 'gameSense') * 0.5 + S(p, 'fightPick') * 0.5;
    for (const op of opts) {
        if (op.type === 'PICKUP' && t < 10000 && c.hpT >= 90) op.score += 0.3 * wit;
        else if (op.type === 'FARM' || op.type === 'LOOT') op.score -= 0.15 * wit;
        else if (op.type === 'ROTATE' && t > 6000 && c.hpT >= 110) op.score += 0.2 * wit;
    }
}
