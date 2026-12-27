// ===================== GUARDAR PARA EL FINAL Y JUGAR POR EL PUESTO =====================
// Las dos últimas zonas se juegan con lo que se ha guardado antes:
//  · Materiales: desde la zona 3 el que gestiona bien no baja de una reserva salvo que le disparen.
//  · Curas: con pocas encima no gasta una por cuatro puntos de vida mientras aún queda partida; y en el
//    final se cura nada más cerrar el cubo, que es cuando menos le pueden molestar.
//  · Movilidad: la última onda de choque se guarda para cuando la zona se mueve.
// Y juega por el puesto: si ya está bien colocado (dentro, entero y con materiales) no se mete en peleas que no
// necesita; si le hacen falta bajas, aprieta (cuánto de cada: Siege.mood).

import * as Builds from '../Builds.js';
import * as Phase from './Phase.js';
import * as Heal from './Heal.js';

const st = (p, k) => Builds.stat(p, k);
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));

// Brain.think: materiales que no toca "por si acaso" (cau: Brain.caution)
export function reserve(stage, cau, res) {
    if (stage === 3) return Math.round(res * (170 + cau * 120));
    if (stage === 4) return Math.round(170 + cau * 200 + res * 160);
    if (stage === 5) return Math.round(220 + cau * 200 + res * 90);
    return stage >= 6 ? Math.round(120 + cau * 200) : 0;
}

// ¿Se guarda la onda de choque? (rotando antes de que la zona se mueva; con count encima)
export function keepShock(match, p, count) {
    const s = Phase.stage(match);
    return s >= 2 && s < 5 && count <= 1 && st(p, 'resources') * 0.6 + st(p, 'gameSense') * 0.4 > 0.45;
}

// Lo que decide Brain.think, retocado. M: Siege.mood
export function filter(match, p, b, opts, c, now, M) {
    const s = Phase.stage(match);
    if (s < 3) return;
    const res = Heal.iq(p), hp = c.hpT ?? 200, n = Heal.count(p), g = b.goal;
    const walls = s >= 4 ? Builds.enclosure(match, p).walls : 0, shut = walls >= 4 || (p.isBoxed && walls >= 3);
    if (!shut) b.shutAt = 0; else if (!b.shutAt) b.shutAt = now;
    for (const o of opts) {
        if (o.type === 'HEAL') {
            if (s <= 4 && n <= 2 && hp >= 150) o.score -= res * 0.3;                       // (se la guarda)
            if (s >= 4 && shut && hp < 175) o.score += (0.1 + res * 0.25) * clamp((185 - hp) / 70) * (now - b.shutAt < 3000 ? 1.3 : 1);
        } else if (o.type === 'FIGHT' || o.type === 'THIRD' || o.type === 'CHASE' || o.type === 'TAG') {
            const e = o.target, on = g && g.target === e && (g.type === 'FIGHT' || g.type === 'THIRD');
            // (al que le está pegando o ya tiene encima no se le ignora)
            if (o.siege || p._bf || on || (p.lastThreat === e && now - (p.lastThreatTime || 0) < 2500)) continue;
            o.score += M.press * 0.15 - M.calm * (o.type === 'CHASE' ? 0.35 : 0.22);
        }
    }
}
