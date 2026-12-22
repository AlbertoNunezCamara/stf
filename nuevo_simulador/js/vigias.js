// Vigías de tormentas: tres faros meteorológicos del mapa. Al pie de cada uno hay un barómetro que solo
// puede usar UNA persona por partida. Quien lo usa ve, el resto de la partida, un círculo más que los
// demás (en dúo, también su compañero): en cuanto empieza a cerrarse el que todos tienen marcado, ya ve el que vendrá después.
// Reglas puras (sin gráficos), iguales para humanos y bots y en todos los modos. El círculo de después lo
// decide el motor por adelantado (Match.updateStormTargets -> storm.after): es el que saldrá de verdad.
import { World } from './World.js';

// Sitio de cada torre (unidades de mapa) y hacia dónde queda su barómetro (radianes; 0 = sur)
export const VIGIAS = [
    { id: 'lago', name: 'Vigía del Lago', x: 50, y: 30.46, rot: 0 },
    { id: 'nieve', name: 'Vigía de la Nieve', x: 25.1, y: 58.1, rot: 0 },
    { id: 'duna', name: 'Vigía de la Duna', x: 71, y: 65.4, rot: 0 },
];
export const CONSOLE_D = 4.6;       // m del centro de la torre al barómetro
export const USE_R = 0.3;           // hasta dónde se alcanza (2,4 m)
export const USE_MS = 1500;         // lo que se tarda en leerlo, quieto

// Al crear la partida: { id, name, x, y (el barómetro), tx, ty (la torre), usedBy, usedAt }
export const makeVigias = () => VIGIAS.map(v => ({
    id: v.id, name: v.name, tx: v.x, ty: v.y, x: v.x + Math.sin(v.rot) * CONSOLE_D / 8, y: v.y + Math.cos(v.rot) * CONSOLE_D / 8, usedBy: null, usedAt: 0,
}));

// El barómetro se puede romper, como todo: roto, ya no lo usa nadie (quien ya lo leyó no pierde nada)
export function vigiaObject(v) {
    let best = null, bd = 0.6;
    for (const ob of World.objects || []) {
        if (ob.name !== 'vigiaConsola') continue;
        const d = Math.hypot(ob.x - v.x, ob.y - v.y);
        if (d < bd) { bd = d; best = ob; }
    }
    return best;
}
const intact = (v) => { if (!World.ready) return true; const ob = vigiaObject(v); return !!ob && ob.alive !== false; };

export const vigiaFree = (v) => !!v && v.usedBy == null && intact(v);
export const canUseVigia = (match, p) => !!p && p.alive && !p.isKnocked && !p.inBus && !p.isFlying && !p.foresight && match.phaseIndex !== -1;
// El barómetro libre que tiene al alcance, o null
export function vigiaNear(match, p) {
    if (!canUseVigia(match, p)) return null;
    return (match.vigias || []).find(v => Math.hypot(v.x - p.x, v.y - p.y) < USE_R && vigiaFree(v)) || null;
}
// Empieza a leerlo (Match.tickVigias lo termina; se corta si se mueve, le tumban o lo rompen)
export function startVigia(match, p, v, now = Date.now()) {
    if (!canUseVigia(match, p) || !vigiaFree(v) || Math.hypot(v.x - p.x, v.y - p.y) >= USE_R) return false;
    if (p.vigia && p.vigia.id === v.id) return true;
    p.vigia = { id: v.id, at: now, x: p.x, y: p.y };
    return true;
}
export function tickVigias(match, now = Date.now()) {
    for (const p of match.participants) {
        const u = p.vigia;
        if (!u) continue;
        const v = (match.vigias || []).find(o => o.id === u.id);
        if (!v || !canUseVigia(match, p) || !vigiaFree(v) || Math.hypot(p.x - u.x, p.y - u.y) > 0.06) { p.vigia = null; continue; }
        if (now - u.at < USE_MS) continue;
        p.vigia = null;
        v.usedBy = p.id; v.usedAt = now;
        p.foresight = true;
        if (p.teammate) p.teammate.foresight = true;     // (en dúo lo ven los dos, aunque el otro esté eliminado y vuelva)
        match.log(`${p.nombre} lee el barómetro de ${v.name}`, 'info');
    }
}
// El círculo que viene después del marcado, si este jugador puede verlo ahora: { x, y, radius } o null
export function foreseen(match, p) {
    const a = match && match.storm && match.storm.after;
    return a && p && p.foresight && match.phaseState === 'CLOSING' && match.phaseIndex > 0 && a.phase === match.phaseIndex + 1 ? a : null;
}
