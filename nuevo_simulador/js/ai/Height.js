// Altura de los bots: cuánto suben, cómo se aseguran arriba y cómo bajan.
//  · Tope (p._heightCap, lo usa Builds.think al rampear y al subir capas): 2 pisos (3 si se
//    posiciona muy bien), uno más en el final, y hasta un piso por encima del rival si está alto.
//    Nunca más de 5 pisos sobre el suelo.
//  · Arriba se aseguran: suelo bajo los pies, paredes de apoyo debajo (que no les tiren rompiendo
//    una sola pieza) y techo o cono si el rival está a su altura o por encima; en metal si tienen.
//  · No se tiran: si el camino acaba en un precipicio, bajan poniendo rampas hacia abajo; sin
//    materiales, solo se tiran si el daño de la caída compensa (o les come la tormenta).
//  · Si les rompen la base y caen, intentan poner un suelo bajo los pies (reflejo de construcción).
// Todo según sus stats (construcción, posicionamiento, reflejos).
import * as Builds from '../Builds.js';
import { World } from '../World.js';
import * as Phase from './Phase.js';
import * as Thrift from './Thrift.js';
import * as Siege from './Siege.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const rnd = Math.random;
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
const dirOf = (dx, dy) => Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
const H = Builds.LEVEL_H;

export function cap(match, p) {
    const pos = Builds.stat(p, 'positioning');
    let floors = 2 + (pos > 0.85 ? 1 : 0) + (Phase.stage(match) >= 4 ? 1 : 0);
    const t = p._threat;
    if (t && t.alive && typeof t.z === 'number') {
        const above = (t.z - World.heightAt(p.x, p.y)) / H;
        floors = Math.max(floors, Math.ceil(above) + 1);
    }
    // (el que pelea el high en el final sube lo que haga falta, con un tope)
    const h = p.brain && p.brain.high;
    const N = p._ninety && p._ninety.top != null ? p._ninety : null, high = (h && h.on) || N;
    if (high) floors = Math.max(floors, Math.ceil((Math.max(N ? N.top : 0, h && h.on ? h.top : 0) - World.heightAt(p.x, p.y)) / H) + 1);
    p._heightCap = Math.min(high ? 7 : 5, floors) * H + 1;
}

function surfaceAhead(match, x, y, z) {
    return Math.max(World.heightAt(x, y), Builds.surfaceAt(match, x, y, z), Builds.mapSurfaceAt(x, y, z));
}

// Devuelve el movimiento corregido (o el mismo)
export function tick(match, p, b, now, move) {
    if (!World.ready || p.isHuman || p.inBus || p.isFlying || p.isShockwaving || p._mantle || p.isKnocked || World.isIndoor(p.x, p.y)) return move;   // (dentro de una casa manda el edificio)
    cap(match, p);
    const pz = zOf(p), ground = World.heightAt(p.x, p.y), up = pz - ground;
    if (up < 3 || Siege.dropping(p, now)) return move;   // (le ha roto el techo a uno y se deja caer dentro: ai/Siege.js)
    const bs = Builds.stat(p, 'build');
    const B = Builds.gridBase(match, p.x, p.y, pz);
    const gx = Builds.tileOf(p.x), gy = Builds.tileOf(p.y);
    const mats = p.totalMaterials || 0;

    // Cayendo (le han roto la base): suelo bajo los pies, si reacciona a tiempo
    if (p._fall) {
        const F = p._fall;
        if (!F.tried && F.vz < -2.5) {
            F.tried = true;
            if (mats >= 10 && rnd() < 0.2 + bs * 0.7 + Builds.stat(p, 'reflexes') * 0.1) {
                const L = Builds.feetLvl(pz, B);
                const mat = Builds.pickMat(p, 'box', Phase.stage(match));
                if (mat && L >= 0 && Builds.place(match, p, 'floor', gx, gy, L, 0, mat, B, now)) { p.buildAction = 'Suelo al caer'; p.buildActionAt = now; }
            }
        }
        return move;
    }

    // Asegurarse arriba (cada poco; los buenos más a menudo)
    let near = null, nd = 14;
    for (const m of (b.mem || new Map()).values()) {
        if (m.by === 'intuición' || !m.ref.alive || m.ref.isKnocked || now - m.t > 8000) continue;
        const d = Math.hypot(m.x - p.x, m.y - p.y);
        if (d < nd) { nd = d; near = m.ref; }
    }
    const shotH = p.lastThreat && now - (p.lastThreatTime || 0) < 2000;
    if (up > 5 && mats >= 30 && (shotH || (mats > (p._matReserve || 0) && Thrift.may(match, p, now, b.high && now - b.high.heldAt < 3000 ? 0.4 : 1))) && now >= (p._hSafeAt || 0) && !p.isHealing) {
        p._hSafeAt = now + 250 + (1 - bs) * 900 + rnd() * 200;
        if (rnd() < 0.35 + bs * 0.6) {
            const L = Builds.feetLvl(pz, B);
            const mat = Builds.pickMat(p, 'box', Phase.stage(match));   // metal primero
            const put = (kind, x, y, l, dir, label) => {
                if (!mat || l < 0 || Builds.has(match, kind, x, y, l, dir, B)) return false;
                if (!Builds.place(match, p, kind, x, y, l, dir, mat, B, now)) return false;
                p.buildAction = label; p.buildActionAt = now; return true;
            };
            const toE = near ? dirOf(near.x - p.x, near.y - p.y) : 0;
            const nearAbove = near && typeof near.z === 'number' && near.z > pz - 1.5 && nd < 8;
            const roofed = ['floor', 'cone', 'ramp'].some(k => Builds.has(match, k, gx, gy, Builds.bodyLvl(pz, B) + 1, 0, B));
            // (rotando por arriba: solo suelo; las paredes de apoyo en cada casilla le vaciaban los materiales)
            const crossing = p._keepHigh && Math.hypot(p.vx || 0, p.vy || 0) > 0.012;
            put('floor', gx, gy, L, 0, 'Suelo bajo los pies (en alto)') || crossing
                || put('wall', gx, gy, L - 1, toE, 'Apoyo debajo')
                || put('wall', gx, gy, L - 1, (toE + 2) % 4, 'Apoyo debajo')
                || (nearAbove && !roofed && put('cone', gx, gy, Builds.bodyLvl(pz, B) + 1, 0, 'Cono encima (en alto)'))
                || put('wall', gx, gy, L - 1, (toE + 1) % 4, 'Apoyo debajo');
        }
    }

    // No tirarse: el camino acaba en un precipicio → rampa hacia abajo (o esperar)
    if (move) {
        const dx = move.x - p.x, dy = move.y - p.y, Lm = Math.hypot(dx, dy);
        if (Lm > 0.3) {
            const ax = p.x + dx / Lm * 0.4, ay = p.y + dy / Lm * 0.4;
            const drop = pz - surfaceAhead(match, ax, ay, pz);
            // (una caída que no hace daño, sin nadie encima: se tira y se ahorra los materiales)
            // (el que tiene el high en el final no lo regala: si tiene que moverse, suelo delante y sigue arriba)
            const keep = p._keepHigh && mats >= 40 && !p.inStorm;
            const freeDrop = drop < 11.5 && !(near && nd < 5) && !keep;
            if (drop <= 3.5 || freeDrop) p._edgeSince = 0;
            else {
                const dir = dirOf(dx, dy), [sx, sy] = Builds.DIRS[dir];
                // (la casilla a la que va a pisar: la de delante en el sentido de la marcha, también en diagonal)
                const nx = Builds.tileOf(ax), ny = Builds.tileOf(ay), Lf = Builds.feetLvl(pz, B);
                const tx = nx !== gx || ny !== gy ? nx : gx + sx, ty = nx !== gx || ny !== gy ? ny : gy + sy;
                if (mats >= 10 && (Lf >= 1 || keep) && now >= (p._descAt || 0)) {
                    p._descAt = now + 150 + (1 - bs) * 350;
                    const mat = Builds.pickMat(p, 'fight', Phase.stage(match));
                    const straight = tx === gx + sx && ty === gy + sy;
                    if (mat && straight && !keep && !Builds.has(match, 'ramp', tx, ty, Lf - 1, 0, B) && Builds.place(match, p, 'ramp', tx, ty, Lf - 1, (dir + 2) % 4, mat, B, now)) {
                        p.buildAction = 'Baja rampeando'; p.buildActionAt = now;
                    } else if (mat && !Builds.has(match, 'floor', tx, ty, Lf, 0, B) && Builds.place(match, p, 'floor', tx, ty, Lf, 0, mat, B, now)) {
                        p.buildAction = 'Suelo delante (en alto)'; p.buildActionAt = now;
                    }
                }
                // Mientras no haya dónde pisar, no da el paso (salvo que la caída le salga barata o la
                // tormenta apriete)
                const dmg = drop < 11.5 ? 0 : 5 + Math.max(0, drop - 12) * 3;   // (Match.fallDamage: solo quita vida, no escudo, y nunca mata)
                if (keep && dmg <= 0 && pz - surfaceAhead(match, ax, ay, pz) > 3.5) {   // (no regala la altura: espera a poner el suelo)
                    if (!p._edgeSince) p._edgeSince = now;
                    if (now - p._edgeSince < 1500) return null;
                }
                if (pz - surfaceAhead(match, ax, ay, pz) > 3.5 && dmg > 0) {
                    const life = p.hp || 0;
                    if (!p._edgeSince) p._edgeSince = now;
                    const stuck = now - p._edgeSince > (mats < 10 ? 5000 : 8000);   // atascado arriba (no hay forma de bajar)
                    // (en la tormenta no se puede esperar: se tira si la caída no le mata, o si lleva
                    // un momento atascado, porque quedarse es morir igual)
                    const go = (p.inStorm && (dmg < life - 5 || now - p._edgeSince > 2500)) || (stuck && (dmg < life - 25 || (now - p._edgeSince > 14000 && !(near && nd < 6))));
                    if (!go) {
                        if (mats < 10) { p.buildAction = 'No se tira (caída alta)'; p.buildActionAt = now; }
                        return null;
                    }
                }
            }
        }
    }
    return move;
}
