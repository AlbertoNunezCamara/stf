// ===================== MIRAR COMO UNA PERSONA =====================
// Cuando nadie le está disparando no mira siempre al frente:
//  · rotando, echa vistazos atrás y a los lados (más si sabe que viene alguien por ahí)
//  · al entrar en un sitio con casas, barre las esquinas y los tejados; al entrar en una casa, los rincones
//  · quieto, va recorriendo lo que tiene alrededor, sobre todo hacia donde sabe que hay gente
//  · si oye algo cerca, se gira hacia el ruido
// Gira la cabeza de verdad (p._lookAt: ai/Gaze.js) y solo ve lo que mira: mientras mira atrás no ve lo de
// delante, y no sprinta. Los de buena percepción lo hacen más a menudo y más rápido.
//
// Estado: p._lk = { next, cur: { x, y, z, ms, k, t, at }, q: [...], px, py (último sitio barrido), pAt, ind, cue }

import * as Builds from '../Builds.js';
import { World } from '../World.js';
import * as Gaze from './Gaze.js';
import * as Phase from './Phase.js';

const rnd = Math.random;
const lerp = (a, b, t) => a + (b - a) * t;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
const dbg = (k) => { const D = globalThis.__bfDbg; if (D) D[k] = (D[k] || 0) + 1; };

// ¿Está tranquilo como para apartar la vista?
function calm(p, b, now) {
    if (p.shootTarget || p.isKnocked || p.isFarming || p.isOpeningChest || p.isReviving || p.airborne || p.isFlying || p.inBus || p.isShockwaving) return false;
    if (p._ninety || p._slide || p._mantle || p._bf || now < (p.aimUntil || 0) || now - (p.lastThreatTime || 0) < 2500) return false;
    if (p.inStorm || p._zoneRush) return false;
    const t = b.goal && b.goal.target, m = t && b.goal.type !== 'FOLLOW' && b.mem.get(t.id);
    return !(m && now - m.t < 5000 && Math.hypot(m.x - p.x, m.y - p.y) < 8);
}

function look(p, L, now, list, k) {
    L.q = list; L.cur = null;
    dbg('MIRA ' + k);
    step(p, L, now);
}
function step(p, L, now) {
    const n = L.q && L.q.shift();
    L.cur = n ? { ...n, t: now, at: 0 } : null;
}
const point = (p, a, ms, d = 5) => ({ x: p.x + Math.cos(a) * d, y: p.y + Math.sin(a) * d, z: null, ms });

// Lo más alto que hay cerca en cada dirección por delante: los tejados y las esquinas de las casas
function places(p, dir) {
    const z = zOf(p), out = [];
    for (const off of [-1.3, -0.85, -0.4, 0.4, 0.85, 1.3]) {
        for (const d of [1.2, 2, 3, 4.2]) {
            const x = p.x + Math.cos(dir + off) * d, y = p.y + Math.sin(dir + off) * d, h = World.solidSurfaceAt(x, y);
            if (h > z + 2.6) { out.push({ x, y, z: h > z + 14 ? null : h, off, d, roof: h <= z + 14 }); break; }
        }
    }
    return out;
}

// Brain.act (al final)
export function tick(match, p, b, now) {
    if (p.isHuman || !World.ready) return;
    const L = p._lk || (p._lk = { next: now + 2000 + rnd() * 3000, cur: null, q: null, px: -9, py: -9, pAt: 0, ind: false, cue: 0 });
    if (!calm(p, b, now)) {
        if (L.cur && p._lookAt && p._lookAt.gl) p._lookAt = null;
        L.cur = null; L.q = null; L.next = Math.max(L.next, now + 1200);
        return;
    }
    if (p._lookAt && now < p._lookAt.until && !p._lookAt.gl) return;      // (mira a otra cosa: una pieza, la esquina por la que espera a uno...)
    const per = Builds.stat(p, 'perception'), v = Math.hypot(p.vx || 0, p.vy || 0) * 20, moving = v > 0.35;
    const dir = moving ? Math.atan2(p.vy, p.vx) : (p.yaw || 0);

    const C = L.cur;
    if (C) {
        p._lookAt = { x: C.x, y: C.y, z: C.z, until: now + 120, gl: true };
        if (moving && Math.abs(wrap(Math.atan2(C.y - p.y, C.x - p.x) - dir)) > 1) p.sprint = false;   // (solo se sprinta mirando al frente)
        if (!C.at && Gaze.off(p, C.x, C.y) < 0.3) { C.at = now; b.nextPerceive = Math.min(b.nextPerceive || now, now + 40); }
        if ((C.at && now - C.at > C.ms) || now - C.t > 1500) step(p, L, now);
        return;
    }

    // Un ruido cerca: se gira hacia él
    if (now >= L.cue) {
        let cue = null, cd = 14;
        for (const m of b.mem.values()) {
            if (m.by === 'vista' || m.by === 'intuición' || now - m.t > 1200) continue;
            const d = Math.hypot(m.x - p.x, m.y - p.y);
            if (d < cd && Gaze.off(p, m.x, m.y) > 0.5) { cd = d; cue = m; }
        }
        if (cue) {
            L.cue = now + 3500 + rnd() * 2500;
            if (rnd() < 0.45 + per * 0.5) return look(p, L, now, [{ x: cue.x, y: cue.y, z: null, ms: 350 + rnd() * 250 }], 'ruido');
        }
    }

    const ms = lerp(420, 240, per);
    // Entra en una casa: los rincones, primero el del lado al que está más abierta
    const ind = World.isIndoor(p.x, p.y);
    if (ind !== L.ind) {
        L.ind = ind;
        if (ind && now - L.pAt > 2500 && rnd() < 0.35 + per * 0.6) {
            L.pAt = now;
            const s = rnd() < 0.5 ? 1 : -1, l = [point(p, dir + s * 0.95, ms, 1.5), point(p, dir - s * 0.95, ms, 1.5)];
            if (rnd() < per) l.push(point(p, dir + s * 1.9, ms, 1.5));
            L.next = now + 3000;
            return look(p, L, now, l, 'rincones');
        }
    }
    // Entra en un sitio con casas (o cambia de calle): esquinas y tejados, de un lado a otro
    if (!ind && moving && now - L.pAt > 5000 && now >= (L.chk || 0)) {
        L.chk = now + 600;
        if (Math.hypot(p.x - L.px, p.y - L.py) > 5) {
            const P = places(p, dir);
            if (P.length >= 2) {
                L.px = p.x; L.py = p.y; L.pAt = now;
                if (rnd() < 0.3 + per * 0.65) {
                    if (rnd() < 0.5) P.reverse();
                    const n = 2 + Math.round(per * 2 * rnd()), l = P.filter((_, i) => i % Math.max(1, Math.floor(P.length / n)) === 0).slice(0, n).map(q => ({ x: q.x, y: q.y, z: q.z, ms }));
                    L.next = now + 3500;
                    return look(p, L, now, l, 'esquinas y tejados');
                }
            }
        }
    }
    if (now < L.next) return;

    if (moving) {
        // Vistazo atrás o a los lados. Con prisa por llegar a la zona, casi ninguno
        const g = b.goal, urg = (g && g.type === 'ROTATE' && b.ctx && b.ctx.rotUrgency) || 0;
        L.next = now + lerp(10500, 3600, per) * (0.7 + rnd() * 0.6) * (g && g.type === 'ROTATE' ? 0.75 : 1) * (1 + urg * 1.5);
        if (urg > 0.8) return;
        // Si sabe de alguien que quedó detrás, ahí; si no, por encima del hombro
        let who = null, wd = 16;
        for (const m of b.mem.values()) {
            if (now - m.t > 25000 || m.ref.isKnocked) continue;
            const d = Math.hypot(m.x - p.x, m.y - p.y);
            if (d < wd && Math.abs(wrap(Math.atan2(m.y - p.y, m.x - p.x) - dir)) > 1.2) { wd = d; who = m; }
        }
        if (who && rnd() < 0.4 + per * 0.5) return look(p, L, now, [{ x: who.x, y: who.y, z: null, ms }], 'atras (sabe que hay alguien)');
        const s = rnd() < 0.5 ? 1 : -1, back = rnd() < 0.45 + per * 0.25;
        return look(p, L, now, [point(p, dir + s * (back ? 2.3 + rnd() * 0.7 : 1 + rnd() * 0.6), ms)], back ? 'atras' : 'a un lado');
    }
    // Quieto: recorre lo que hay alrededor
    L.next = now + lerp(1700, 500, per) * (0.6 + rnd() * 0.8);
    if (p.isHealing && rnd() > per) return;
    let nk = null, nd = 12;
    for (const m of b.mem.values()) { const d = Math.hypot(m.x - p.x, m.y - p.y); if (d < nd) { nd = d; nk = m; } }
    if (nk && rnd() < 0.5) return look(p, L, now, [{ x: nk.x + (rnd() - 0.5), y: nk.y + (rnd() - 0.5), z: null, ms: ms + 300 }], 'quieto, hacia un rival');
    b.scanS = rnd() < 0.8 ? (b.scanS || 1) : -(b.scanS || 1);
    look(p, L, now, [point(p, (p.yaw || 0) + b.scanS * (0.9 + rnd() * 0.9), ms + (Phase.stage(match) >= 4 ? 0 : 200))], 'quieto, alrededor');
}
