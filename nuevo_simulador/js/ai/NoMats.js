// Sin materiales: cómo juega un bot que no puede construir.
//  · level(p): 0 con 60 o más materiales; 1 sin nada.
//  · No acepta peleas contra uno que sí construye (salvo una kill fácil) y se retira antes.
//  · Si pelea, lo hace desde la cobertura natural (árbol, roca, coche, pared de casa) y se asoma
//    desde ahí, en vez de quedarse a campo abierto.
//  · Rotando, va de cobertura en cobertura; y lo primero que busca es algo que picar.
// Todos lo hacen (es sentido común); los que sobreviven y se posicionan bien, mucho mejor.
import { World } from '../World.js';
import * as Builds from '../Builds.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

export function level(p) { return clamp((60 - (p.totalMaterials || 0)) / 50); }

// Cabeza para jugar sin materiales (0,55 los peores, ~1 los mejores)
export function sense(p) {
    return 0.55 + (Builds.stat(p, 'survival') * 0.4 + Builds.stat(p, 'positioning') * 0.35 + Builds.stat(p, 'fightPick') * 0.25 - 0.3) * 0.65;
}

// Cuánto le cuesta pelear sin materiales contra e (lo resta Brain.fightValue)
export function fightPenalty(p, e, easy, d) {
    const nm = level(p);
    if (!nm || easy) return 0;
    const hisM = (e.totalMaterials || 0) >= 100 ? 1 : (e.totalMaterials || 0) >= 30 ? 0.6 : 0.2;
    return nm * hisM * (0.25 + sense(p) * 0.3) * (d > 3 ? 1.15 : 0.8);
}

// Pelear desde la cobertura natural: devuelve el punto al que ir (o null si no hay)
export function coverSpot(p, b, e, d, now, inZone) {
    if (!World.ready || level(p) < 0.5 || d < 1.6) { b.nmCover = null; return null; }
    let C = b.nmCover;
    if (!C || now > C.until || C.e !== e) {
        const c = World.findCover(p.x, p.y, e.x, e.y, 2.5 + sense(p) * 2, inZone);
        C = b.nmCover = c && hyp(c.x, c.y, e.x, e.y) > 1.4 ? { x: c.x, y: c.y, e, until: now + 2500 } : { none: true, e, until: now + 1200 };
    }
    if (C.none) return null;
    // Asomarse: un momento fuera de la cobertura (hacia un lado) para disparar y vuelta a taparse
    const peek = Math.floor((now + p.id * 211) / (700 + (1 - sense(p)) * 500)) % 3 === 0;
    if (!peek || hyp(p.x, p.y, C.x, C.y) > 0.4) return { x: C.x, y: C.y };
    const dx = e.x - C.x, dy = e.y - C.y, L = Math.hypot(dx, dy) || 1, side = (p.id % 2) ? 1 : -1;
    return { x: C.x - dy / L * 0.35 * side, y: C.y + dx / L * 0.35 * side };
}

// Le disparan, no tiene materiales y no hay cobertura cerca: no quedarse quieto. Se aleja del
// tirador en zigzag, hacia dentro de la zona y, si puede, hacia algo que picar o una cobertura más lejos
export function escape(p, att, now, storm, inZone) {
    const far = World.ready ? World.findCover(p.x, p.y, att.x, att.y, 7, inZone) : null;
    if (far) return { x: far.x, y: far.y };
    const d = hyp(p.x, p.y, att.x, att.y) || 1;
    let ux = (p.x - att.x) / d, uy = (p.y - att.y) / d;
    const zig = Math.floor((now + p.id * 97) / 450) % 2 ? 0.6 : -0.6;
    let x = p.x + (ux - uy * zig) * 3, y = p.y + (uy + ux * zig) * 3;
    if (!inZone(x, y)) { x = (x + storm.x) / 2; y = (y + storm.y) / 2; }
    return { x, y };
}
