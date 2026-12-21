// ===================== EL HIGH EN EL FINAL =====================
// En las zonas finales manda el que está arriba. El que va bien (vida, materiales y manos para
// construir) no espera en su caja: va a por la altura, la pelea si la tiene otro y la recupera si se
// la quitan. El que va mal juega abajo, tapado, como siempre.
//
//  · COGERLO: nadie por encima cerca → sube 2-3 pisos con 90s y se encaja arriba.
//  · PELEARLO: un rival lo tiene → se acerca por un lado y sube en espiral hasta pasarle.
//  · RETAKE: lo tenía él y se lo han quitado (o le han tirado) → a por él enseguida, y con más ganas.
//  · AGUANTARLO: arriba y sin nadie por encima → caja y balas a los de abajo; si uno sube a su altura,
//    un piso más. Si la zona se mueve, se mueve sin bajar mientras le den los materiales.
//
// Quién se atreve depende de sus stats (construcción, posicionamiento, elegir peleas, agresividad) y de
// cómo va. Los 90s los hace ai/Buildfight.js; el tope de altura y el seguro de arriba, ai/Height.js.
//
// Estado: b.high = { on, role, top, foe (id), x, y, heldAt, tries, block, said } (solo datos sueltos)

import * as Builds from '../Builds.js';
import { World } from '../World.js';
import * as Phase from './Phase.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const st = Builds.stat;
const H = Builds.LEVEL_H;
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
const CLIMB = new Set(['HIGH', 'FIGHT', 'THIRD']);
const NEAR = 7;                              // (a esta distancia, estar por encima manda)

// ¿Es ya el final? (zonas finales, o quedan pocos y la zona es pequeña)
export function isLate(match) {
    const s = Phase.stage(match);
    return s >= 4 || (s >= 3 && match.alivePlayers.length <= 8);
}
// Cómo va para jugar arriba (0..1)
export function form(p) {
    const hp = p.hp + (p.shield || 0), m = p.totalMaterials || 0;
    return clamp((hp - 80) / 100) * 0.35 + clamp((m - 100) / 350) * 0.4 + st(p, 'build') * 0.25;
}
const nerve = (p) => st(p, 'build') * 0.35 + st(p, 'positioning') * 0.25 + st(p, 'fightPick') * 0.2 + st(p, 'aggression') * 0.2;

// El rival conocido que está más alto cerca de p
function boss(p, b, now) {
    let best = null, bz = -Infinity;
    for (const m of b.mem.values()) {
        const e = m.ref;
        if (!e || !e.alive || e.isKnocked || m.by === 'intuición' || now - m.t > 6000 || (p.team != null && e.team === p.team)) continue;
        if (hyp(m.x, m.y, p.x, p.y) > NEAR) continue;
        const z = zOf(e);
        if (z > bz) { bz = z; best = m; }
    }
    return best && { m: best, e: best.ref, z: bz, d: hyp(best.x, best.y, p.x, p.y) };
}

function said(b, now, text) {
    const h = b.high;
    if (h.said === text && now - h.saidAt < 9000) return;
    h.said = text; h.saidAt = now;
    b.history.unshift({ t: now, text });
    if (b.history.length > 6) b.history.length = 6;
}

// Brain.think: añade los objetivos del high. true = se encarga él (no hace falta el plan de altura de siempre)
//  safe(x, y): ese sitio vale para la zona que viene; edge(x, y): ms hasta que le pille la tormenta
export function goals(match, p, b, c, add, now, safe, edge) {
    p._keepHigh = false;
    const h = b.high || (b.high = { on: false, role: null, top: 0, foe: null, x: 0, y: 0, heldAt: 0, tries: 0, block: 0, said: '', saidAt: 0 });
    if (!World.ready || !isLate(match) || c.inStorm || World.isIndoor(p.x, p.y)) { h.on = false; return false; }
    const mate = p.teammate && p.teammate.alive ? p.teammate : null;
    if (mate && mate.isKnocked) { h.on = false; return false; }
    const f = form(p), pz = zOf(p), ground = World.heightAt(p.x, p.y), up = pz - ground;
    const T = boss(p, b, now), above = T && T.z > pz + 2;
    const retake = above && now - h.heldAt < 15000;
    const will = nerve(p) + (retake ? 0.2 : 0) + (b.seedB - 0.5) * 0.25;
    // (en la zona 4 la zona aún no se mueve: cualquier subida, sin tocar la reserva para el final)
    // (y en la zona 5, sin dejar la última sin materiales)
    const stg = Phase.stage(match), R = p._matReserve || 0;
    const floorM = stg <= 4 ? R + 100 : stg === 5 ? (retake ? R * 0.6 : R + 40) : 110;
    const go = f > (h.on ? 0.38 : 0.5) - (retake ? 0.1 : 0) && will > 0.42 && c.mats >= (h.on ? Math.min(floorM, 110) : floorM);
    // Con un jugador de compañero manda él: solo se sube si él está arriba
    if (mate && mate.isHuman && zOf(mate) < pz + 2.5 && up < 3) { h.on = false; return false; }

    // En alto no se baja para rotar: se mueve por arriba, con suelos (ai/Height.js), si le da para ello
    if (up > 3 && f > 0.3) {
        const d = c.rot ? hyp(p.x, p.y, c.rot.x, c.rot.y) : 0;
        p._keepHigh = c.mats >= Math.max(110, (p._matReserve || 0) + 60) + Math.min(150, d * 12);
    }
    // Arriba y sin nadie por encima: lo tiene
    if (up > 3 && !above) {
        h.heldAt = now; h.tries = 0;
        const rising = T && T.z > pz - 2.2 && T.d < 5;            // (uno le está alcanzando la altura)
        if (rising && go && up < (p._heightCap ?? Infinity) - H) {
            if (now > h.block) Object.assign(h, { on: true, role: 'hold', top: T.z + H, foe: T.e.id, x: p.x, y: p.y });
            if (now > h.block) add('HIGH', 0.95 + will * 0.3, { x: p.x, y: p.y, target: T.e, why: `${T.e.nombre} le disputa el high: un piso más` });
        } else h.on = false;
        const t = edge(p.x, p.y);
        // (corto de materiales y sin nadie al lado: mejor bajar a picar que quedarse arriba sin poder defenderlo)
        const short = c.mats < 260 && !(T && T.d < 5) ? clamp((260 - c.mats) / 160) * 0.45 : 0;
        if (safe(p.x, p.y) && t > 7000 + up * 300) add('HOLD', 0.85 + will * 0.35 - short, { x: p.x, y: p.y, why: 'Tiene el high: se encaja arriba y da balas a los de abajo' });
        return true;
    }
    // (con prisa por rotar no se pelea el high de nadie, salvo recuperar el suyo; el suyo lo coge donde va)
    const rush = c.rotUrgency > 0.65;
    if (!go || now < h.block || (rush && above && !retake) || c.rotUrgency > 0.9) { h.on = false; return false; }

    // Dónde y hasta dónde subir
    let x = p.x, y = p.y, role = 'take';
    let top = ground + (2 + (st(p, 'positioning') > 0.7 ? 1 : 0)) * H;
    if (above) {
        role = retake ? 'retake' : 'fight';
        // (pelear un high ajeno cuesta 200-300 de materiales: antes de la zona en movimiento, solo con reservas)
        if (!retake && !h.on && c.mats < (stg <= 4 ? 650 : stg === 5 ? R + 120 : 180)) { h.on = false; return false; }
        // (uno mucho más entero que él y sin haberlo tenido: no se mete)
        if (!retake && (T.m.hpEst ?? 150) > p.hp + (p.shield || 0) + 60 + st(p, 'aggression') * 60) { h.on = false; return false; }
        top = Math.max(top, T.z + 3);
        if (T.d > 3.5) { const k = 2.6 / T.d; x = T.m.x + (p.x - T.m.x) * k; y = T.m.y + (p.y - T.m.y) * k; }
    } else {
        // Sin nadie arriba no hay prisa: antes de la zona en movimiento, solo si le sobran materiales (lo
        // que se deja en una torre que abandona le falta luego). En dúo suben los dos: cuesta el doble
        const early = Phase.stage(match) <= 4;
        if (!h.on && c.mats < (early ? 750 : stg === 5 ? R + 160 : 240) + (mate ? 60 : 0)) return false;
        // Un alto del terreno al lado: se sube desde ahí (menos materiales)
        if (rush) {
            if (!c.rot || hyp(p.x, p.y, c.rot.x, c.rot.y) > 9) { h.on = false; return false; }
            x = c.rot.x; y = c.rot.y; top = World.heightAt(x, y) + (2 + (st(p, 'positioning') > 0.7 ? 1 : 0)) * H;
        }
        const hg = !rush && World.findHighGround(p.x, p.y, 2.5 + st(p, 'positioning') * 2.5, 2.5, safe);
        if (hg) { x = hg.x; y = hg.y; top = Math.max(top, (hg.h ?? ground) + H * 1.5); }
        if (T) top = Math.max(top, T.z + 3);
        // (una torre donde la tormenta llega enseguida son materiales tirados: sube donde va a estar la zona)
        if (!rush && edge(x, y) < 22000 && c.rot && safe(c.rot.x, c.rot.y) && edge(c.rot.x, c.rot.y) > edge(x, y) + 3000) {
            x = c.rot.x; y = c.rot.y; top = Math.max(World.heightAt(x, y) + 2 * H, T ? T.z + 3 : 0);
        }
        if (edge(x, y) < (early ? 24000 : 14000) + hyp(p.x, p.y, x, y) * 1000) { h.on = false; return false; }
    }
    if (World.ready && (x !== p.x || y !== p.y)) { const w = World.nearestWalkable(x, y, 1.5); if (w) { x = w.x; y = w.y; } }
    const need = 9000 + hyp(p.x, p.y, x, y) * 1000;
    if (!safe(x, y) || edge(x, y) < need) { h.on = false; return false; }
    Object.assign(h, { on: true, role, top, foe: T ? T.e.id : null, x, y });
    const why = role === 'retake' ? `${T.e.nombre} le ha quitado el high: retake` : role === 'fight' ? `Va bien y ${T.e.nombre} tiene el high: se lo pelea` : 'Va bien: a por el high';
    add('HIGH', 0.72 + will * 0.35 + f * 0.2 + (role === 'retake' ? 0.25 : role === 'fight' ? 0.05 : 0) - (rush ? 0 : c.rotUrgency * 0.4), { x, y, target: above ? T.e : undefined, why });
    return true;
}

// Buildfight (90s): ¿toca subir ahora? { top, foe } o null
export function climb(match, p, now) {
    const b = p.brain, h = b && b.high, g = b && b.goal;
    if (!h || !h.on || !g || !CLIMB.has(g.type) || p.inStorm || now < h.block) return null;
    if (g.type === 'HIGH' && hyp(p.x, p.y, h.x, h.y) > 0.9) return null;      // (aún no ha llegado)
    if (zOf(p) >= h.top - 0.8) return null;
    const foe = h.foe != null && match._byId ? match._byId.get(h.foe) : null;
    return { top: h.top, foe: foe && foe.alive && !foe.isKnocked ? foe : null, role: h.role };
}
// Resultado de una subida: si no hay manera (no caben piezas, se atasca), lo deja un rato
export function climbed(p, now, ok) {
    const h = p.brain && p.brain.high;
    if (!h) return;
    if (ok) { h.tries = 0; return; }
    if (++h.tries >= 4) { h.tries = 0; h.on = false; h.block = now + 15000; if (p.brain.goal && p.brain.goal.type === 'HIGH') p.brain.goal.done = true; }
}
export function announce(p, now, C) {
    said(p.brain, now, C.role === 'retake' ? 'Retake: 90s para recuperar el high' : C.role === 'fight' ? 'Sube a pelear el high' : C.role === 'hold' ? 'Le suben: un piso más para no perder el high' : 'Sube a por el high');
}

// Brain.act: a su sitio; una vez allí suben los 90s (Buildfight)
export function move(p, b, now) {
    const h = b.high;
    if (!h || !h.on) { b.goal.done = true; return null; }
    if (p._ninety) return null;
    p.isBoxed = false; p.boxTimer = 0;
    if (zOf(p) >= h.top - 0.8) { b.goal.done = true; return null; }
    return hyp(p.x, p.y, h.x, h.y) > 0.5 ? { x: h.x, y: h.y } : null;
}
