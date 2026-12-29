// ===================== EL HIGH EN EL FINAL =====================
// En las zonas finales manda el que está arriba. El que va bien (vida, materiales y manos para
// construir) no espera en su caja: va a por la altura, la pelea si la tiene otro y la recupera si se
// la quitan. El que va mal juega abajo, tapado, como siempre.
//
//  · COGERLO: nadie por encima cerca → sube 2-3 pisos con 90s y se encaja arriba.
//  · PELEARLO: un rival lo tiene → se acerca por un lado y sube en espiral hasta pasarle.
//  · RETAKE: lo tenía él y se lo han quitado (o le han tirado) → a por él enseguida, y con más ganas.
//  · Cuanto antes, mejor: al empezar las zonas finales hay menos gente arriba y le sobra tiempo para asegurarlo.
//  · QUITARLO SIN MATAR: no hace falta tumbar al que lo tiene. Si le está mirando, primero un tiro (se tapa, se cura
//    o se descoloca) y entonces sube; si no se ha enterado, sube callado por la espalda sin dispararle.
//  · AGUANTARLO: arriba y sin nadie por encima → caja y balas a los de abajo; si uno sube a su altura,
//    un piso más. Si la zona se mueve, se mueve sin bajar mientras le den los materiales.
//
// Quién se atreve depende de sus stats (construcción, posicionamiento, elegir peleas, agresividad) y de
// cómo va. Los 90s los hace ai/Buildfight.js; el tope de altura y el seguro de arriba, ai/Height.js.
//
// Estado: b.high = { on, role, top, foe (id), x, y, heldAt, tries, block, said } (solo datos sueltos)

import * as Builds from '../Builds.js';
import * as Cloak from '../Cloak.js';
import { World } from '../World.js';
import * as Phase from './Phase.js';
import * as Plan from './Plan.js';
import * as Layers from './Layers.js';
import { BODY } from '../ballistics.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const st = Builds.stat;
const H = Builds.LEVEL_H;
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
const CLIMB = new Set(['HIGH', 'FIGHT', 'THIRD', 'PAIR']);
const dbg = (k) => { const D = globalThis.__bfDbg; if (D) D[k] = (D[k] || 0) + 1; };
const NEAR = 7;                              // (a esta distancia, estar por encima manda)

// ¿Es ya el final? (zonas finales, o quedan pocos y la zona es pequeña)
export function isLate(match) {
    const s = Phase.stage(match);
    return s >= 4 || (s >= 3 && match.alivePlayers.length <= 8);
}
// Cómo va para jugar arriba (0..1)
export function form(p) {
    const hp = p.hp + (p.shield || 0) + (p.extraShield || 0), m = p.totalMaterials || 0;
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

// Por dónde subirle al que está arriba y si es el momento. Los que leen bien la pelea le entran por la espalda
// (o por un lado) y cuando está pegándose con otro o recargando; si les está mirando a ellos, esperan tapados.
// Los demás, por donde estén. busy: lo que suma o resta al plan
function approach(p, T, now) {
    const e = T.e, m = T.m, wit = st(p, 'fightPick') * 0.5 + st(p, 'positioning') * 0.5;
    let a = Math.atan2(p.y - m.y, p.x - m.x);
    const D = T.d > 3.5 ? 2.6 : Math.max(1.4, T.d);
    const seen = now - (m.seenT || 0) < 2500;
    let busy = 0;
    if (seen && wit > 0.3) {
        const other = e.shootTarget && e.shootTarget !== p && now - (e.lastShotTime || 0) < 1500, onMe = e.shootTarget === p || (p.lastThreat === e && now - (p.lastThreatTime || 0) < 1500);
        busy = (other || e.isHealing || m.reloading ? 0.2 : onMe ? -0.15 : 0) * wit;
        const face = typeof e.yaw === 'number' ? e.yaw : typeof e.lookYaw === 'number' ? Math.atan2(-Math.cos(e.lookYaw), -Math.sin(e.lookYaw)) : null;
        if (face != null) {
            const k = Math.atan2(Math.sin(face + Math.PI - a), Math.cos(face + Math.PI - a));     // (hasta su espalda)
            if (Math.abs(k) > 1) { a += Math.sign(k) * Math.min(Math.abs(k) - 0.6, 0.9) * wit; dbg('HIGH le entra por un lado'); }
        }
        if (busy > 0) dbg('HIGH sube con el ocupado');
    }
    if (T.d <= 3.5 && a === Math.atan2(p.y - m.y, p.x - m.x)) return { x: p.x, y: p.y, busy };
    return { x: m.x + Math.cos(a) * D, y: m.y + Math.sin(a) * D, busy };
}

// Los que tienen motivo: manos, vida y materiales a la vez (0..1). A los demás no les renta subir
export function claim(p) {
    const hp = p.hp + (p.shield || 0) + (p.extraShield || 0), m = p.totalMaterials || 0;
    return clamp((nerve(p) - 0.45) / 0.25) * clamp((hp - 90) / 80) * clamp((m - 220) / 300);
}

// ¿Se ha enterado el que lo tiene de que va a por él? (le mira de frente o le acaba de disparar)
function aware(p, e, m, now) {
    if (p.cloakAt && Cloak.hides(p, e, now)) return false;
    if (e.shootTarget === p || (p.lastThreat === e && now - (p.lastThreatTime || 0) < 2500)) return true;
    if (now - (m.seenT || 0) > 1500) return false;
    const face = typeof e.yaw === 'number' ? e.yaw : typeof e.lookYaw === 'number' ? Math.atan2(-Math.cos(e.lookYaw), -Math.sin(e.lookYaw)) : null;
    return face != null && Math.cos(face - Math.atan2(p.y - e.y, p.x - e.x)) > 0.6;
}
const hitHim = (h, e, now) => !!(h.tag && h.tag.id === e.id && h.tag.hit && now - h.tag.hit < 6000);

// Brain.act, de camino a quitarle el high a otro: a quién dispara (o null). Si no se ha enterado, a nadie: un tiro es
// avisarle. Si le espera, le mete uno antes de subir; en cuanto le da (o se tapa), arriba
export function harass(match, p, b, now, visible) {
    const h = b.high, e = h && h.on && h.foe != null && (h.role === 'fight' || h.role === 'retake') && match._byId ? match._byId.get(h.foe) : null;
    if (!e || !e.alive || e.isKnocked || p._ninety) { if (h) h.tag = null; return null; }
    const m = b.mem.get(e.id), wit = st(p, 'fightPick') * 0.6 + st(p, 'gameSense') * 0.4;
    if (!m) return null;
    let G = h.tag;
    if (!G || G.id !== e.id) G = h.tag = { id: e.id, t0: now, hp: m.hpEst ?? 170, hit: 0, mode: aware(p, e, m, now) || !(p.inventory && p.inventory.rifle) ? 'tiro' : 'callado' };
    if (G.mode === 'callado' && aware(p, e, m, now)) { G.mode = 'tiro'; G.t0 = now; G.hp = m.hpEst ?? 170; }
    if (m.hpEst != null && m.hpEst < G.hp - 12 && !G.hit) { G.hit = now; dbg('HIGH le ha dado: sube'); said(b, now, `Le ha dado a ${e.nombre}: ahora le quita la altura`); }
    if (m.hpEst != null && m.hpEst > G.hp) G.hp = m.hpEst;
    if (G.hit && now - G.hit > 9000) { G.hit = 0; G.t0 = now; G.hp = m.hpEst ?? 170; }
    if (G.mode === 'callado') { if (wit > 0.35) { if (p.shootTarget === e) { p.shootTarget = null; p.shootMode = null; } dbg('HIGH sube callado'); } return null; }
    return !G.hit && now - G.t0 < 2200 + wit * 1200 && visible(m) && p.inventory && p.inventory.rifle ? e : null;
}
// ¿Aún le está tirando antes de subir?
const softening = (h, now) => !!(h && h.tag && h.tag.mode === 'tiro' && !h.tag.hit && now - h.tag.t0 < 1800 && (h.role === 'fight' || h.role === 'retake'));

// Brain.think: añade los objetivos del high. true = se encarga él (no hace falta el plan de altura de siempre)
//  safe(x, y): ese sitio vale para la zona que viene; edge(x, y): ms hasta que le pille la tormenta
export function goals(match, p, b, c, add, now, safe, edge, mood) {
    p._keepHigh = false;
    const h = b.high || (b.high = { on: false, role: null, top: 0, foe: null, x: 0, y: 0, heldAt: 0, tries: 0, block: 0, said: '', saidAt: 0 });
    watch(match, p, b, now);   // (que no le suban: en cualquier fase)
    if (!World.ready || !isLate(match) || c.inStorm || World.isIndoor(p.x, p.y)) { h.on = false; return false; }
    const mate = p.teammate && p.teammate.alive ? p.teammate : null;
    if (mate && mate.isKnocked) { h.on = false; return false; }
    const f = form(p), pz = zOf(p), ground = World.heightAt(p.x, p.y), up = pz - ground;
    const T = boss(p, b, now), above = T && T.z > pz + 2;
    const retake = above && now - h.heldAt < 15000;
    const will = nerve(p) + (retake ? 0.2 : 0) + (b.seedB - 0.5) * 0.25;
    // En qué capa quiere estar (ai/Layers.js); si no es la de arriba, aquí no se pelea por ella
    const lay = Layers.pick(match, p, b, c, now, mood, retake);
    if (Layers.goals(p, b, c, lay, h, add, now, safe, edge)) return true;
    if (lay.k === 'low' && !(up > 3 && !above)) { h.on = false; return false; }
    // (en la zona 4 la zona aún no se mueve: cualquier subida, sin tocar la reserva para el final)
    // (y en la zona 5, sin dejar la última sin materiales)
    const stg = Phase.stage(match), R = p._matReserve || 0;
    // (los que saben sacarle partido se la juegan con menos: arriba se gastan menos materiales que tapándose abajo)
    const ace = Math.max(clamp((will - 0.5) / 0.35), claim(p) * 0.9);
    const floorM = stg <= 4 ? R + 100 - ace * 90 : stg === 5 ? (retake ? R * 0.6 : (R + 40) * (1 - ace * 0.4)) : 110 - ace * 20;
    const go = f > (h.on ? 0.38 : 0.5) - (retake ? 0.1 : 0) && will > 0.42 && c.mats >= (h.on ? Math.min(floorM, 110) : floorM);
    // Con un jugador de compañero manda él: solo se sube si él está arriba
    if (mate && mate.isHuman && zOf(mate) < pz + 2.5 && up < 3) { h.on = false; return false; }

    // En alto no se baja para rotar: se mueve por arriba, con suelos (ai/Height.js), si le da para ello
    if (up > 3 && f > 0.3) {
        const d = c.rot ? hyp(p.x, p.y, c.rot.x, c.rot.y) : 0;
        // (cada casilla de suelo son 10: lo que le cuesta llegar por arriba, y algo de reserva; los buenos, menos)
        p._keepHigh = c.mats >= 80 + Math.min(200, d * 20) + (p._matReserve || 0) * (0.45 - ace * 0.35);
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
    // (cuenta el tiempo que le queda de verdad: en el final el plan de rotación va siempre con prisa)
    const left = Math.min(c.slack ?? Infinity, c.tCatch ?? Infinity), rush = c.rotUrgency > 0.65 && left < 9000 - ace * 3000;
    if (!go || now < h.block || (rush && above && !retake) || (c.rotUrgency > 0.9 && left < 5000)) { h.on = false; return false; }

    // Dónde y hasta dónde subir
    let x = p.x, y = p.y, role = 'take', busy = 0;
    let top = ground + (2 + (st(p, 'positioning') > 0.7 ? 1 : 0)) * H;
    if (above) {
        role = retake ? 'retake' : 'fight';
        const sees = now - (T.m.seenT || 0) < 1500, weak = hitHim(h, T.e, now) || (sees && (T.e.isHealing || !aware(p, T.e, T.m, now)));   // (tocado, curándose o sin enterarse: ahora sale barato)
        // (pelear un high ajeno cuesta 200-300 de materiales: antes de la zona en movimiento, solo con reservas)
        if (!retake && !h.on && c.mats < (stg <= 4 ? 650 - ace * 230 : stg === 5 ? (R + 120) * (1 - ace * 0.4) : 180 - ace * 60) * (weak ? 0.75 : 1)) { h.on = false; return false; }
        // (uno mucho más entero que él y sin haberlo tenido: no se mete)
        if (!retake && !weak && (T.m.hpEst ?? 150) > p.hp + (p.shield || 0) + (p.extraShield || 0) + 60 + st(p, 'aggression') * 60) { h.on = false; return false; }
        top = Math.max(top, T.z + 3);
        const A = approach(p, T, now);
        x = A.x; y = A.y; busy = A.busy + (weak ? 0.12 + ace * 0.1 : 0);
    } else {
        // Sin nadie arriba no hay prisa: antes de la zona en movimiento, solo si le sobran materiales (lo
        // que se deja en una torre que abandona le falta luego). En dúo suben los dos: cuesta el doble
        const early = Phase.stage(match) <= 4;
        // (lo tenía hace nada y se ha caído o se lo han tirado: vuelve a subir antes de que lo coja otro)
        const lost = h.heldAt && now - h.heldAt < 12000 && c.mats >= 130;
        if (lost && !h.on) dbg('HIGH lo pierde y vuelve a subir');
        if (!h.on && !lost && c.mats < (early ? 700 - ace * 330 : stg === 5 ? (R + 160) * (1 - ace * 0.35) : 240 - ace * 80) + (mate ? 60 : 0)) return false;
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
        if (edge(x, y) < (early ? 24000 - ace * 8000 : 14000 - ace * 4000) + hyp(p.x, p.y, x, y) * 1000) { h.on = false; return false; }
    }
    if (World.ready && (x !== p.x || y !== p.y)) { const w = World.nearestWalkable(x, y, 1.5); if (w) { x = w.x; y = w.y; } }
    const need = 9000 + hyp(p.x, p.y, x, y) * 1000;
    if (!safe(x, y) || edge(x, y) < need) { h.on = false; return false; }
    Object.assign(h, { on: true, role, top, foe: T ? T.e.id : null, x, y });
    const why = role === 'retake' ? `${T.e.nombre} le ha quitado el high: retake` : role === 'fight' ? `Va bien y ${T.e.nombre} tiene el high: se lo pelea` : 'Va bien: a por el high';
    add('HIGH', 0.72 + will * 0.35 + f * 0.2 + ace * 0.15 + (role === 'retake' ? 0.25 : role === 'fight' ? 0.05 : 0) + busy - (rush ? 0 : c.rotUrgency * 0.4 * clamp((16000 - left) / 10000)), { x, y, target: above ? T.e : undefined, why });
    return true;
}

// Buildfight (90s): ¿toca subir ahora? { top, foe } o null
export function climb(match, p, now) {
    const b = p.brain, h = b && b.high, g = b && b.goal;
    const PC = Plan.climb(p, now);   // (el plan de la pelea pide subir primero: ai/Plan.js)
    if (PC) return PC;
    if (!h || !h.on || !g || !CLIMB.has(g.type) || p.inStorm || now < h.block) return null;
    if (g.type === 'HIGH' && hyp(p.x, p.y, h.x, h.y) > 0.9) return null;      // (aún no ha llegado)
    if (zOf(p) >= h.top - 0.8 || softening(h, now)) return null;   // (primero el tiro)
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
    said(p.brain, now, C.role === 'retake' ? 'Retake: 90s para recuperar el high' : C.role === 'fight' ? 'Sube a pelear el high' : C.role === 'hold' ? 'Le suben: un piso más para no perder el high' : C.role === 'mid' ? 'Sube a la capa media' : C.role === 'plan' ? 'Sube primero: 90s para pelear desde arriba' : 'Sube a por el high');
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

// Para eso se coge el high: desde arriba, en el final, ráfagas cortas a los de abajo que van al descubierto
// (rotando, curándose, peleándose con otro). Entre ráfaga y ráfaga se tapa. Los que eligen bien las peleas y
// los agresivos, más; con la tormenta encima, a lo suyo. Devuelve a quién (o null). Estado: b.hiShot = { id, until }
export function shootDown(match, p, b, now, visible) {
    if (!isLate(match) || p._ninety || p._bf || (b.ctx && b.ctx.rotUrgency > 0.85)) return null;
    const pz = zOf(p);
    if (pz - World.heightAt(p.x, p.y) < 3) return null;
    const ok = (m) => m && m.ref.alive && !m.ref.isKnocked && visible(m) && pz - zOf(m.ref) > 2 && hyp(m.ref.x, m.ref.y, p.x, p.y) < 6.5;
    let S = b.hiShot;
    if (S && now < S.until) { const m = S.id != null && b.mem.get(S.id); return ok(m) ? m.ref : null; }
    if (S && S.id != null) { b.hiShot = { id: null, until: now + 700 + rnd() * 900 + (1 - st(p, 'aggression')) * 700 }; return null; }   // (se tapa y vuelve)
    let best = null, bv = 0.35;
    for (const m of b.mem.values()) {
        if ((p.team != null && m.ref.team === p.team) || !ok(m)) continue;
        const e = m.ref, s = match.sightBetween(p, e, now);
        if (!s.visible || s.piece) continue;
        const v = 0.55 - hyp(e.x, e.y, p.x, p.y) * 0.05 + (e.isHealing ? 0.25 : 0) + (e.shootTarget && e.shootTarget !== p ? 0.2 : 0) + ((m.hpEst ?? 150) < 90 ? 0.25 : 0) + (e.shootTarget === p ? 0.15 : 0);
        if (v > bv) { bv = v; best = e; }
    }
    const go = best && rnd() < 0.3 + st(p, 'fightPick') * 0.4 + st(p, 'aggression') * 0.25;
    b.hiShot = { id: go ? best.id : null, until: now + (go ? 1100 + rnd() * 900 : 600) };
    if (!go) return null;
    dbg('HIGH dispara a los de abajo');
    said(b, now, 'Tiene el high: da balas a los de abajo');
    return best;
}

// ===================== QUE NO LE SUBAN =====================
// El que está arriba vigila a los de abajo: si uno le sube (90s, rampas), lo ve antes o después según
// su percepción y lectura de partida, y se lo impide: le rompe la rampa que pisa (se cae y pierde la
// subida) o, si no la ve o no le compensa, le dispara a él. Los que construyen y eligen bien las
// peleas van a la rampa; los demás, más al jugador.
//  Estado: b.high.zs = { id: [z, t] } (alturas recientes de los rivales); p._deny = { id, at, until, said }

const DENY_R = 6.5;
// Brain.think (desde goals): ¿alguien le está subiendo?
export function watch(match, p, b, now) {
    const h = b.high;
    const pz = zOf(p);
    if (pz - World.heightAt(p.x, p.y) < 3 || !hasGunP(p)) { p._deny = null; return; }
    const zs = h.zs || (h.zs = {});
    let best = null, bs = 0;
    for (const m of b.mem.values()) {
        const e = m.ref;
        if (!e || !e.alive || e.isKnocked || (p.team != null && e.team === p.team) || m.by === 'intuición' || now - m.t > 1500 || Cloak.hides(e, p, now)) continue;
        const d = hyp(e.x, e.y, p.x, p.y);
        if (d > DENY_R) continue;
        const ez = zOf(e), below = pz - ez;
        const z0 = zs[e.id];
        const rise = z0 && now - z0[1] < 2500 ? ez - z0[0] : 0;
        if (!z0 || now - z0[1] > 1500) zs[e.id] = [ez, now];
        // (subiendo de verdad: 90s, o ha ganado altura hace nada; y aún por debajo de él)
        if (below < 0.8 || below > 16 || !(e._ninety || rise > 1.5 || (e.airborne && rise > 0.8))) continue;
        const s = (1 - d / DENY_R) + Math.min(1, rise / 4) + (below < 4 ? 0.5 : 0);   // (el que está a punto de llegar, primero)
        if (s > bs) { bs = s; best = e; }
    }
    const D = p._deny;
    if (!best) { if (D && now > D.until) p._deny = null; return; }
    if (D && D.id === best.id) { D.until = now + 1200; return; }
    // Se da cuenta (o no) y tarda en reaccionar
    const sees = 0.35 + st(p, 'perception') * 0.4 + st(p, 'gameSense') * 0.25;
    if (rnd() > sees) { p._deny = { id: best.id, at: Infinity, until: now + 800 }; return; }
    p._deny = { id: best.id, at: now + 150 + (1 - st(p, 'reflexes')) * 350 + (1 - st(p, 'perception')) * 250, until: now + 1500, said: false };
}
const hasGunP = (p) => !!(p.inventory && (p.inventory.rifle || p.inventory.shotgun));
const rnd = Math.random;

// La pieza (rampa o suelo de otro) en la que se apoya e
function support(match, p, e) {
    if (e.airborne && !e._ninety) return null;
    const ez = zOf(e);
    let best = null, bz = -Infinity;
    for (const q of Builds.piecesAt(match, Builds.tileOf(e.x), Builds.tileOf(e.y))) {
        if ((q.kind !== 'ramp' && q.kind !== 'floor') || q.static || q.hp <= 0 || Builds.isMine(q, p) || (p.team != null && q.team === p.team)) continue;
        if (q.gx !== Builds.tileOf(e.x) || q.gy !== Builds.tileOf(e.y)) continue;
        const b = Builds.bottomOf(q);
        if (b > ez + 0.3 || b < ez - H - 0.5 || b < bz) continue;
        bz = b; best = q;
    }
    return best;
}

// Match (bucle de disparos): si toca, rompe la rampa del que sube. true = este tick dispara a eso
export function denyShot(match, p, now) {
    const D = p._deny;
    if (!D || now < D.at || now > D.until || !p.alive || p.isKnocked || p.isHealing || p.isReviving || p.inBus || p.isFlying || p._ninety) return false;
    const e = match._byId && match._byId.get(D.id);
    if (!e || !e.alive || e.isKnocked) { p._deny = null; return false; }
    const q = support(match, p, e);
    if (!q) return false;
    const inv = p.inventory || {};
    const c = Builds.pieceCenter(q), dist = hyp(c.x, c.y, p.x, p.y);
    const w = dist < 2.75 ? (inv.shotgun || inv.rifle) : (inv.rifle || inv.shotgun);
    if (!w) return false;
    // ¿Le compensa la rampa? Recién puesta (aún sin toda la vida) o que caiga en 2-3 tiros; los que
    // eligen mal se ponen igual con una entera de vez en cuando, o se olvidan de ella
    const pick = st(p, 'fightPick'), bs = st(p, 'build');
    if (D.ramp === undefined || now > (D.rampAt || 0)) {
        const cheap = q.hp <= 110 + bs * 60 || !q.done;
        D.ramp = cheap ? rnd() < 0.45 + pick * 0.3 + bs * 0.25 : rnd() < (1 - pick) * 0.25;
        D.rampAt = now + 900;
    }
    if (!D.ramp) return false;
    // A la vista: ni terreno ni otra construcción en medio (la suya, la edita para asomarse: lo normal)
    const pz = zOf(p) + BODY.eye;
    if (!World.hasLineOfSight(p.x, p.y, c.x, c.y, pz - World.heightAt(p.x, p.y), c.z - World.heightAt(c.x, c.y))) return false;
    const hit = Builds.segmentHit(match, p.x, p.y, pz, c.x, c.y, c.z, now, null, false, true);
    if (hit && hit.piece !== q) return false;
    match.shootBuild(p, q, now);
    if (!D.said) { D.said = true; say(p, now, `${e.nombre} le sube: le rompe la rampa`); }
    p.buildAction = 'Le rompe la rampa al que sube'; p.buildActionAt = now;
    return true;
}
function say(p, now, text) {
    const b = p.brain;
    if (!b || !b.history) return;
    b.history.unshift({ t: now, text });
    if (b.history.length > 6) b.history.length = 6;
}
