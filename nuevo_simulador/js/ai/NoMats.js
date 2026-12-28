// Sin materiales: cómo juega un bot que no puede construir.
//  · level(p): 0 con 60 o más materiales; 1 sin nada.
//  · No acepta peleas contra uno que sí construye (salvo una kill fácil) y se retira antes.
//  · Si pelea, lo hace desde la cobertura natural (árbol, roca, coche, pared de casa) y se asoma
//    desde ahí, en vez de quedarse a campo abierto.
//  · Rotando, va de cobertura en cobertura; y lo primero que busca es algo que picar.
// Todos lo hacen (es sentido común); los que sobreviven y se posicionan bien, mucho mejor.
import { World } from '../World.js';
import * as Builds from '../Builds.js';
import * as Pulse from './Pulse.js';
import { BODY } from '../ballistics.js';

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
    const m = p.brain && p.brain.mem.get(e.id), n = m && m.matEst != null ? m.matEst : 300, hisM = n >= 100 ? 1 : n >= 40 ? 0.6 : 0.2;   // (lo que cree que lleva: ai/Read.js)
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
    const peek = Pulse.held(p, 'nmPeek', 0.36, 700 + (1 - sense(p)) * 500, now);
    if (!peek || hyp(p.x, p.y, C.x, C.y) > 0.4) return { x: C.x, y: C.y };
    const dx = e.x - C.x, dy = e.y - C.y, L = Math.hypot(dx, dy) || 1, side = (p.id % 2) ? 1 : -1;
    return { x: C.x - dy / L * 0.35 * side, y: C.y + dx / L * 0.35 * side };
}

// Red de seguridad (Brain.act): le están dando, no le quedan materiales para taparse y se iba a
// quedar parado al descubierto (una "caja" sin paredes, esperando, curándose a pelo...): se mueve.
export function notSittingDuck(match, p, b, now, move) {
    if (p.isHuman || p.inBus || p.isFlying || p.isKnocked || p.isReviving || p.isRebooting || p._mantle || p.isShockwaving) return move;
    if ((p.totalMaterials || 0) >= 40) return move;
    const att = p.lastThreat;
    if (!att || !att.alive || now - (p.lastThreatTime || 0) > 900) return move;
    const enc = Builds.enclosure(match, p);
    if (enc.walls >= 2) return move;
    if (p.isBoxed) { p.isBoxed = false; p.boxTimer = 0; }
    const pz = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
    const az = typeof att.z === 'number' ? att.z : World.heightAt(att.x, att.y);
    const covered = Builds.segmentHit(match, p.x, p.y, pz + BODY.eye, att.x, att.y, az + BODY.chest, now) || !World.hasLineOfSight(p.x, p.y, att.x, att.y);
    if (covered) return move;
    // Se mueve si no iba a moverse (o casi): pegado a él con escopeta, que pelee
    const dAtt = hyp(p.x, p.y, att.x, att.y);
    if (dAtt < 1.6 && p.inventory && p.inventory.shotgun && (p.hp + (p.shield || 0) + (p.extraShield || 0)) > 60) return move;
    const still = !move || hyp(move.x, move.y, p.x, p.y) < 0.15;
    if (!still) return move;
    // Curándose a pelo con algo largo: lo deja (los que tienen cabeza, casi siempre)
    if (p.isHealing && p.waitTime > 600 && Math.random() < sense(p)) { p.isHealing = false; p.activeHealItem = null; p.waitTime = 0; p.speed = p.normalSpeed; }
    if (p.isHealing) return move;
    const s = match.storm;
    const inZone = (x, y) => hyp(x, y, s.x, s.y) <= Math.max(0.5, s.radius - 0.8);
    if (!b.duckSaid || now - b.duckSaid > 8000) {
        b.duckSaid = now;
        b.history.unshift({ t: now, text: 'Le dan sin materiales: no se queda quieto, busca dónde taparse' });
        if (b.history.length > 6) b.history.length = 6;
    }
    return escape(p, att, now, s, (x, y) => inZone(x, y) && hyp(x, y, p.x, p.y) > 0.8);
}

// Le disparan, no tiene materiales y no hay cobertura cerca: no quedarse quieto. Se aleja del
// tirador en zigzag, hacia dentro de la zona y, si puede, hacia algo que picar o una cobertura más lejos
export function escape(p, att, now, storm, inZone) {
    const far = World.ready ? World.findCover(p.x, p.y, att.x, att.y, 7, inZone) : null;
    if (far) return { x: far.x, y: far.y };
    const d = hyp(p.x, p.y, att.x, att.y) || 1;
    let ux = (p.x - att.x) / d, uy = (p.y - att.y) / d;
    const zig = Pulse.swing(p, 'zig', 480, now, 0.4) * 0.6;
    let x = p.x + (ux - uy * zig) * 3, y = p.y + (uy + ux * zig) * 3;
    if (!inZone(x, y)) { x = (x + storm.x) / 2; y = (y + storm.y) / 2; }
    return { x, y };
}
