// ===================== VIGÍAS DE TORMENTAS =====================
// Tres torres del mapa con un barómetro que solo puede leer uno por partida (js/vigias.js): quien lo lee
// ve, el resto de la partida, el círculo de después en cuanto empieza a cerrarse el marcado.
//  · Ir: le tiene que pillar de camino o cerca, ya con arma y vida, con tiempo de tormenta para ir y
//    volver, y sin nadie esperándole allí (los que buscan pelea sí se meten). Los que leen bien la partida
//    saben lo que vale; a los demás casi ni se les ocurre. En dúo lo ven los dos: va el que marca la
//    rotación y el otro le acompaña; con el jugador de compañero, se lo deja a él.
//  · Con una torre cerca del spot, los buenos ya caen con un plan (plan()), según quién más cae por allí:
//     - 'salida': hay competencia y puede ganarla: arma, algo de vida y materiales, y directo a por ella.
//     - 'ruta': nadie más cae cerca: limpia el spot con calma y pasa a tiempo para ver ya el primer círculo.
//     - 'cede': a otro le pilla mucho mejor: no se mata por ella, sigue con su spot (y si queda libre, la coge).
//  · Leerlo: segundo y medio quieto. Si le disparan o se le echan encima, lo deja y vuelve luego.
//  · Usarlo: rota ya pensando en el segundo círculo (Brain.planRotation), antes de que lo vean los demás.
// Solo se mira con foreseen(): el que no lo ha leído no sabe nada.
import * as Builds from '../Builds.js';
import { World } from '../World.js';
import * as Danger from './Danger.js';
import * as Foresee from './Foresee.js';
import * as LowHp from './LowHp.js';
import { SPOT_COORDS } from '../constants_utils.js';
import { vigiaFree, vigiaNear, startVigia, foreseen, USE_R, USE_MS } from '../vigias.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const st = Builds.stat;

let D = null;
export function init(helpers) { D = helpers; }   // { edgeTime, hasGun, WALK, say }

const TOWER = 0.56;                                          // radio de la torre, con sitio para pasar (u.)
// La torre en medio: la rodea por el lado que le pille mejor (las celdas del mapa de caminos son
// de 2 m: pasaban rozándola y se quedaban pegados). El lado se elige una vez, sin dudar
function around(p, v, x, y, S) {
    const dx = x - p.x, dy = y - p.y, L = Math.hypot(dx, dy);
    if (L < 0.05 || L > 6) return null;
    const ux = dx / L, uy = dy / L, ox = v.tx - p.x, oy = v.ty - p.y;
    const t = ox * ux + oy * uy, side = ox * uy - oy * ux;   // (a qué lado de su línea queda la torre)
    if (t <= 0 || t >= L || Math.abs(side) >= TOWER) { S.k = 0; return null; }
    const k = S.k || (S.k = side > 0 ? -1 : 1), R = TOWER * 1.35;
    const q = { x: v.tx + uy * k * R, y: v.ty - ux * k * R };
    if (hyp(p.x, p.y, q.x, q.y) < 0.45) { q.x += ux * 0.8; q.y += uy * 0.8; }   // (ya al lado: sigue sin frenar)
    return q;
}

// Dónde ponerse para leerlo: el sitio libre más cómodo a su alcance, el de su lado (el barómetro no se pisa)
function stand(p, v) {
    if (!World.ready) return v;
    let best = null, bd = Infinity;
    for (const r of [USE_R * 0.75, USE_R * 0.92, USE_R * 0.55]) for (let i = 0; i < 12; i++) {
        const a = i * Math.PI / 6, x = v.x + Math.cos(a) * r, y = v.y + Math.sin(a) * r;
        if (!World.isWalkable(x, y) || hyp(x, y, v.tx, v.ty) < TOWER) continue;   // (sin meterse entre el barómetro y la torre)
        const d = hyp(p.x, p.y, x, y);
        if (d < bd) { bd = d; best = { x, y }; }
    }
    return best;
}

// Rival de verdad encima (le está viendo) o le acaban de dar. Oír pasos no basta: en un spot compartido se oyen siempre
function pressed(p, b, now, r) {
    if (now - (p.lastDamageTime || 0) < 1200 && !p.inStorm) return true;
    for (const m of b.mem.values()) {
        const e = m.ref;
        if (!e || !e.alive || e.isKnocked || m.by === 'intuición' || now - (m.seenT || 0) > 700 || (p.team != null && e.team === p.team)) continue;
        if (hyp(m.x, m.y, p.x, p.y) < r) return true;
    }
    return false;
}

// ---------- plan desde el spot ----------
const NEAR = 18;                                             // torre "del spot" (u.: 12-20 s corriendo)
const spotAt = (name) => { const c = SPOT_COORDS[name]; return !c ? null : Array.isArray(c) ? { x: c[0], y: c[1] } : c; };
const spotDist = (q, v) => { let d = Infinity; for (const n of [q.spot, q.spot2]) { const s = spotAt(n); if (s) d = Math.min(d, hyp(s.x, s.y, v.x, v.y)); } return d; };
// Lo que cuida estas cosas: leer la partida y venir con los deberes hechos
const brains = (p) => clamp(Foresee.wit(p) * 0.6 + st(p, 'preparation') * 0.4);

export function plan(match, p, b) {
    if (b.vgPlan !== undefined) return b.vgPlan;
    b.vgPlan = null;
    const k = brains(p);
    let v = null, d = NEAR;
    for (const o of match.vigias || []) { const r = spotDist(p, o); if (r < d) { d = r; v = o; } }
    if (!v || Math.random() > (k - 0.45) * 3) return null;   // (los flojos no planean; los buenos, siempre)
    // En un torneo se sabe quién cae dónde: los que tienen la misma torre a mano
    const foes = match.participants.filter(q => q !== p && q !== p.teammate && (p.team == null || q.team !== p.team) && spotDist(q, v) < NEAR);
    const near = Math.min(Infinity, ...foes.map(q => spotDist(q, v))), top = Math.max(0, ...foes.map(q => q.ovr || 60));
    const edge = (near - d) / 6 + ((p.ovr || 60) - top) / 40 + (st(p, 'aggression') - 0.5) * 0.8;
    const type = !foes.length ? 'ruta' : edge > -0.45 ? 'salida' : 'cede';
    b.vgPlan = { id: v.id, v, type, foes: foes.length };
    if (type !== 'cede') b.vgWant = true;
    const text = type === 'ruta' ? `Plan: limpia el spot y pasa por ${v.name} (nadie más cae cerca)`
        : type === 'salida' ? `Plan: arma y directo a ${v.name}, antes de que llegue otro` : `Plan: ${v.name} les pilla mejor a otros; no la pelea`;
    b.history.unshift({ t: Date.now(), text }); if (b.history.length > 6) b.history.length = 6;
    D.say(match, p, 'vgplan', text, Date.now(), 600000);
    return b.vgPlan;
}
// Cuánto manda el plan ahora (0..1): 'salida', en cuanto lleva lo justo; 'ruta', cuando ya hay que ir saliendo
// para leerlo antes de que empiece a cerrar la primera zona (ahí se ve el primer círculo de más)
function due(match, p, c, P, d, now) {
    if (P.type === 'cede' || match.phaseIndex > 2) return 0;
    const kit = (p.inventory.rifle || p.inventory.shotgun) && c.hpT >= 125 && c.mats >= 120;
    if (!kit) return 0;
    if (P.type === 'salida') return 1;
    let left = 0;                                            // ms hasta que empieza a cerrar la fase 1
    const C = match.STORM_CONFIG, i = match.phaseIndex, el = now - match.lastPhaseChange;
    if (i === 0) left = Math.max(0, (C[0].wait || 0) + (C[0].close || 0) - el) + ((C[1] && C[1].wait) || 0);
    else if (i === 1 && match.phaseState === 'WAITING') left = Math.max(0, C[1].wait - el);
    return clamp(1 - (left - d / D.WALK * 1350 - USE_MS - 6000) / 15000);
}
// Lootear hacia la torre: de dos cofres parecidos, el que le deja más cerca
export function chestBias(p, b, ch) {
    const P = b.vgPlan;
    if (!P || P.type !== 'salida' || p.foresight || !vigiaFree(P.v)) return 0;
    return clamp((hyp(ch.x, ch.y, P.v.x, P.v.y) - hyp(p.x, p.y, P.v.x, P.v.y)) * 0.25, 0, 1.5);
}

export function goals(match, p, b, c, add, now) {
    if (!match.vigias || p.foresight || p.isHuman || c.inStorm || match.phaseIndex < 0) return;
    const mh = p.teammate && p.teammate.alive && p.teammate.isHuman, P = mh ? hint(match, p, b) : plan(match, p, b);
    if (P && !P.off && P.type !== 'cede' && P.v.usedBy != null) {   // (se la ve girar: se la han quitado)
        P.off = true;
        b.history.unshift({ t: now, text: `${P.v.name} ya la ha activado otro: cambia de plan` }); if (b.history.length > 6) b.history.length = 6;
        D.say(match, p, 'vgoff', `Nos han quitado ${P.v.name}: seguimos sin ella`, now, 600000);
    }
    if (now < (b.vgCd || 0)) return;
    const last = match.STORM_CONFIG.length - 1, i = match.phaseIndex;
    const left = last - Math.max(1, i);                      // círculos que le quedarían por ver
    if (left < 1 || !D.hasGun(p) || LowHp.care(p) > 0.4 || c.hpT < 100) return;
    const m = p.teammate;
    if (m && m.alive) {
        if (m.isHuman || m.foresight || m.isKnocked) return;
        const a = st(p, 'positioning'), o = st(m, 'positioning');
        if (a < o || (a === o && p.id > m.id)) return;       // (el que marca la rotación: Brain.planRotation)
    }
    const wit = Foresee.wit(p), agr = st(p, 'aggression');
    // Unos juegan siempre con él y otros pasan: se decide una vez por partida
    if (b.vgWant == null) b.vgWant = Math.random() < 0.05 + wit * 0.85;
    let best = null;
    for (const v of match.vigias) {
        const d = hyp(p.x, p.y, v.x, v.y);
        const mine = P && P.id === v.id, go1 = mine && vigiaFree(v) ? due(match, p, c, P, d, now) : 0;
        if (d > (go1 ? 30 : 16) || (!b.vgWant && d > 2.5) || !vigiaFree(v)) continue;
        // De paso o dando un rodeo
        const to = c.rot || (i >= 1 ? { x: match.storm.targetX, y: match.storm.targetY } : null);
        const extra = to ? Math.max(0, d + hyp(v.x, v.y, to.x, to.y) - hyp(p.x, p.y, to.x, to.y)) : d;
        // La tormenta: que dé tiempo a leerlo y a llegar luego a su sitio
        const go = d / D.WALK * 1000 * 1.35 + USE_MS, edge = D.edgeTime(match, v.x, v.y, now);
        const home = to ? Math.max(0, hyp(v.x, v.y, to.x, to.y)) / D.WALK * 1000 * 1.35 : 0;
        if (edge < go + 4000 + home * (0.35 + st(p, 'survival') * 0.35)) continue;
        // Quién anda por allí
        let foes = 0;
        for (const q of b.mem.values()) {
            if (!q.ref.alive || q.ref.isKnocked || q.by === 'intuición' || now - q.t > 15000 || (p.team != null && q.ref.team === p.team)) continue;
            foes += Math.max(0, 1 - hyp(q.x, q.y, v.x, v.y) / 5);
        }
        const risk = foes * (0.7 - agr * 0.5) + Danger.at(v.x, v.y, Danger.threats(p, b, now)) * 0.15 * (1 - agr * 0.5);
        const score = 0.42 + wit * 0.4 + Math.min(1, left / 5) * 0.2 - extra * 0.022 - d * 0.012 + (d < 3 ? 0.15 : 0)
            + go1 * (0.75 + extra * 0.022 + d * 0.012) - risk - c.rotUrgency * 0.7;
        if (!best || score > best.score) best = { v, score };
    }
    if (!best) return;
    const at = b.vg && b.vg.id === best.v.id ? b.vg : null, pos = at || stand(p, best.v);
    if (!pos) return;
    b.vg = { id: best.v.id, x: pos.x, y: pos.y, k: at ? at.k : 0 };
    add('VIGIA', best.score + (p.vigia ? 0.7 : 0), { x: pos.x, y: pos.y, vigia: best.v, why: P && P.id === best.v.id && P.type !== 'cede' ? `Lo traía planeado desde su spot: ${best.v.name}` : `Va a leer el barómetro de ${best.v.name}: verá un círculo más que los demás` });
}

// Con el jugador de compañero no va él, pero se lo cuenta
function hint(match, p, b) {
    if (b.vgPlan !== undefined) return b.vgPlan;
    b.vgPlan = null;
    if (brains(p) < 0.5) return null;
    const v = (match.vigias || []).filter(o => spotDist(p, o) < NEAR).sort((x, y) => spotDist(p, x) - spotDist(p, y))[0];
    if (v) D.say(match, p, 'vgplan', `Tenemos cerca ${v.name}: si lees el barómetro vemos un círculo más`, Date.now(), 600000);
    return null;
}

// Cada tick con ese plan: llegar, quedarse quieto y leerlo
export function move(match, p, b, g, now, defend) {
    if (p.foresight || !vigiaFree(g.vigia)) {
        g.done = true;
        if (p.foresight) { b.vg = null; D.say(match, p, 'vigia', 'Barómetro leído: ya vemos un círculo más', now, 60000); }
        return null;
    }
    // Con alguien encima no se queda ahí plantado: lo primero es la pelea
    if (pressed(p, b, now, p.vigia ? 3.5 : 2.2)) {
        p.vigia = null; b.vgCd = now + (b.vgPlan ? 1500 : 4000); g.done = true;
        defend();
        return null;
    }
    if (p.vigia) return null;                                // (leyendo: quieto)
    if (vigiaNear(match, p) === g.vigia && hyp(p.x, p.y, g.vigia.x, g.vigia.y) < USE_R * 0.97) { startVigia(match, p, g.vigia, now); return null; }
    defend();
    return around(p, g.vigia, g.x, g.y, b.vg || {}) || { x: g.x, y: g.y };
}
// No llegaba. Si lo traía planeado, lo intenta por otro lado (salir de un spot es dar rodeos); si no, lo olvida un buen rato
export function giveUp(b, now) {
    b.vg = null;
    const P = b.vgPlan;
    b.vgCd = now + (P && P.type !== 'cede' && (P.tries = (P.tries || 0) + 1) <= 3 ? 2500 : 60000);
}

// ---------- jugar con el segundo círculo ----------
// Sitio dentro de la zona marcada (zx, zy, zr) que le deja ya metido, o pegado, en la de después
export function spot(match, p, b, F, zx, zy, zr, now) {
    const wit = Foresee.wit(p), key = F.phase + ':' + F.x.toFixed(2) + ':' + F.y.toFixed(2);
    const inside = (x, y) => {                               // (nunca fuera de la que cierra ahora)
        const d = hyp(x, y, zx, zy), r = Math.max(0.2, zr * 0.82);
        return d <= r ? { x, y } : { x: zx + (x - zx) / d * r, y: zy + (y - zy) / d * r };
    };
    let S = b.vgSpot;
    if (!S || S.key !== key) {
        const foes = Danger.threats(p, b, now), R = Math.max(0.3, F.radius), h0 = World.ready ? World.heightAt(F.x, F.y) : 0;
        let bv = Infinity;
        for (const k of [0, 0.3, 0.6]) for (let i = 0; i < (k ? 10 : 1); i++) {
            const a = (i + b.seedA) * Math.PI / 5, dx = Math.cos(a) * R * k, dy = Math.sin(a) * R * k, q = inside(F.x + dx, F.y + dy);
            if (World.ready && World.isWater(q.x, q.y)) continue;
            let v = Math.max(0, hyp(q.x, q.y, F.x, F.y) - R * 0.7) * 1.2 + hyp(p.x, p.y, q.x, q.y) * 0.2 + Danger.at(q.x, q.y, foes) * 0.8;
            for (const f of foes) v += f.w * Math.max(0, 1 - hyp(f.x, f.y, q.x, q.y) / 3.5) * 2.5;
            if (World.ready) v -= clamp((World.heightAt(q.x, q.y) - h0) / 8, -1, 1) * 1.2;   // (y si puede ser, en alto)
            v += (Math.random() - 0.5) * (1 - wit) * 4;
            if (v < bv) { bv = v; S = { key, dx, dy }; }
        }
        if (bv === Infinity) S = { key, dx: 0, dy: 0 };
        b.vgSpot = S;
    }
    return inside(F.x + S.dx, F.y + S.dy);
}
// Ganas de irse ya para allá (aunque donde está le valga para la zona marcada): llegar antes que nadie
// y con más prisa cuanto menos le sobre para entrar en la de después (lo que falta de esta y media de la otra)
export function pull(match, p, now) {
    const F = foreseen(match, p), wit = Foresee.wit(p);
    if (!F || (p.teammate && p.teammate.isHuman && p.teammate.alive)) return 0;   // (con el jugador, a su lado: no se adelanta)
    const C = match.STORM_CONFIG, nx = C[F.phase] || {}, left = Math.max(0, (C[match.phaseIndex].close || 0) - (now - match.lastPhaseChange));
    const walk = Math.max(0, hyp(p.x, p.y, F.x, F.y) - F.radius * 0.7) / D.WALK * 1000 * Foresee.detour(match, p);
    const spare = left + (nx.wait || 0) + (nx.close || 0) * 0.5 - walk;
    return 0.22 + wit * 0.3 + clamp(1 - spare / 25000) * (0.2 + wit * 0.45);
}
export { foreseen };
