// ===================== DISPARO ANTICIPADO =====================
// Si ya ha visto al rival asomarse varias veces por el mismo lado (ai/Read.js) y ahora está escondido, no se
// queda mirando la pared: apunta a donde va a salir y, cuando calcula que toca, suelta un par de balas ahí.
//  · Sale por ese lado: ya le está apuntando, casi no tiene que reaccionar y la mira le cae cerca.
//  · Sale por el otro: le ha engañado, tarda más que de normal.
// Las balas se gastan y se ven pasar como las demás; lo que haya en medio las para. Los que mejor leen la
// pelea lo hacen con dos asomos; los demás necesitan tres; los flojos casi nunca se dan cuenta.
//
// Estado: p._pre = { id, x, y, s (lado), hid (cuándo se escondió), t, yes, n, max }

import * as Builds from '../Builds.js';
import { World } from '../World.js';
import { BODY, cooling, shotDone } from '../ballistics.js';
import { WEAPONS } from '../constants_utils.js';
import { rangeOf } from './Range.js';
import * as Read from './Read.js';
import * as Gaze from './Gaze.js';
import * as Hands from './Hands.js';
import * as LongGun from './LongGun.js';

const rnd = Math.random;
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dbg = (k) => { const D = globalThis.__bfDbg; if (D) D[k] = (D[k] || 0) + 1; };
const GOALS = new Set(['FIGHT', 'THIRD', 'TAG', 'HOLD', 'HIGH', 'SURGE_POS', 'IDLE', 'COVER', 'WATCH', 'PAIRBOX']);

// Lado por el que espera que salga (-1, 1; 0 si no lo sabe)
function sideOf(p, r) {
    const s = Read.side(r);
    if (s) return s;
    const both = r && r.n >= 2 && (r.L < 0.05 || r.R < 0.05);
    return both && Builds.stat(p, 'gameSense') > 0.5 ? (r.L > r.R ? -1 : 1) : 0;
}

// Por dónde va a salir: donde salió la última vez, si se ha escondido en el mismo sitio; si no, el primer punto
// de ese lado que se ve desde aquí (la esquina de lo que le tapa)
function exitOf(match, p, m, r, s, now) {
    const z0 = zOf(p) + BODY.eye, d = Math.hypot(m.x - p.x, m.y - p.y) || 1, ux = (m.x - p.x) / d, uy = (m.y - p.y) / d;
    const clear = (x, y) => World.hasLineOfSight(p.x, p.y, x, y) && !Builds.segmentHit(match, p.x, p.y, z0, x, y, World.heightAt(x, y) + BODY.chest, now);
    if (r.ox != null && now - r.ot < 20000 && Math.hypot(r.ox - m.x, r.oy - m.y) < 0.6 && clear(r.ox, r.oy)) return { x: r.ox, y: r.oy };
    for (let k = 0; k <= 9; k++) {
        const x = m.x - uy * 0.12 * k * s, y = m.y + ux * 0.12 * k * s;
        if (clear(x, y)) return { x, y };
    }
    const off = clamp(r.mv || 0.35, 0.15, 0.7);
    return { x: m.x - uy * off * s, y: m.y + ux * off * s };
}

// Brain.act (al final): si toca esperar a alguien, mira a donde va a salir y le dispara antes de que salga
export function tick(match, p, b, now) {
    const g = b.goal;
    if (!g || !GOALS.has(g.type) || p.isHealing || p.isKnocked || p.inStorm || p._ninety || p._slide || p.sprint || p.airborne || !World.ready) { p._pre = null; return; }
    const e = p.shootTarget || g.target || (now - (p.lastThreatTime || 0) < 5000 ? p.lastThreat : null);
    const m = e && e.alive && !e.isKnocked && b.mem.get(e.id);
    if (!m || !m.seenT || now - m.seenT < 300 || now - m.seenT > 6000) return;
    let P = p._pre;
    if (!P || P.id !== e.id || P.hid !== m.seenT) {
        const r = Read.get(b, e.id), s = sideOf(p, r);
        if (!s) { p._pre = null; return; }
        const d = Math.hypot(m.x - p.x, m.y - p.y);
        if (d < 0.6 || d > rangeOf('RIFLE') * 0.75) { p._pre = null; return; }
        const Q = exitOf(match, p, m, r, s, now);
        const gs = Builds.stat(p, 'gameSense'), agr = Builds.stat(p, 'aggression');
        P = p._pre = {
            id: e.id, x: Q.x, y: Q.y, s, hid: m.seenT, t: 0, n: 0, max: 1 + Math.round(rnd() * (1 + agr * 1.5)),
            yes: rnd() < 0.2 + gs * 0.65, from: m.seenT + clamp((r.gap || 1500) * 0.35, 380, 1300)
        };
        dbg('PREFIRE espera' + (P.yes ? ' y tirara' : ''));
    }
    // (si se mueve él, el primer punto visible cambia)
    else if (now - (P.q || 0) > 400) { P.q = now; const Q = exitOf(match, p, m, Read.get(b, e.id) || {}, P.s, now); P.x = Q.x; P.y = Q.y; }
    if (!p._lookAt || now >= p._lookAt.until || p._lookAt.pre) p._lookAt = { x: P.x, y: P.y, until: now + 150, pre: true };
    if (Gaze.off(p, P.x, P.y) < 0.12) { if (!P.t) dbg('PREFIRE apuntando'); P.t = now; }       // (ya le está apuntando)
    if (P.yes && P.n < P.max && now >= P.from && P.t === now) shoot(match, p, P, now);
}

function shoot(match, p, P, now) {
    const w = p.inventory && p.inventory.rifle;
    if (!w || (w.type === 'PISTOL' && P.n)) return;         // (con la pistola, una como mucho)
    const t = w.type, mag = (p._ammo && p._ammo[t]) || 0;
    if (mag < (t === 'PISTOL' ? 4 : 9) || p._ammo[t + '_r'] > now) return;
    if (!Hands.armed(p, t, now) || (p.weaponSwitchCooldown || 0) > now) return;
    if (p.lastWeaponUsed && p.lastWeaponUsed !== t) { p.weaponSwitchCooldown = now + LongGun.switchMs(t, 400); p.lastWeaponUsed = t; return; }
    if (cooling(p, t, WEAPONS[t].fireRate, now)) return;
    const gz = World.heightAt(P.x, P.y), z0 = zOf(p) + BODY.eye, z1 = gz + BODY.chest;
    // (si hay algo en medio no gasta balas: se queda apuntando al hueco)
    if (!World.hasLineOfSight(p.x, p.y, P.x, P.y)) return;
    if (Builds.segmentHit(match, p.x, p.y, z0, P.x, P.y, z1, now)) return;
    if (!LongGun.wreck(p, w, now)) return;
    P.n++;
    dbg('PREFIRE bala');
    match.bullets.push({ x: p.x, y: p.y, targetX: P.x, targetY: P.y, za: p.z ?? undefined, zb: gz, progress: 0, speed: 0.25, type: t, hit: false });
    shotDone(p, t, now);
    p.lastShotTime = now; p.lastWeaponUsed = t;
    p.aimAngle = Math.atan2(P.y - p.y, P.x - p.x); p.aimUntil = now + 1500;
    p.buildAction = 'Dispara a donde va a salir'; p.buildActionAt = now;
    match.noises.push({ x: p.x, y: p.y, t: now, id: p.id, team: p.team, kind: 'shot', ...LongGun.shotNoise(p, w) });
}

// ¿Ha salido por donde le esperaba? 1 sí, -1 por el otro lado, 0 no le esperaba
export function met(p, e, now) {
    const P = p._pre;
    if (!P || P.id !== e.id || now - P.t > 500) return 0;
    return Hands.expected(p, e) ? 1 : -1;
}
// Lo que tarda en reaccionar (ms) contando con eso: nunca al instante, salvo que ya estuviera disparando ahí
export function reaction(p, e, ms, now) {
    const k = met(p, e, now);
    if (!k) return ms;
    dbg(k > 0 ? 'PREFIRE sale por ahi' : 'PREFIRE le engana');
    if (k < 0) return ms + 120;
    return Math.min(ms, now - (p.lastShotTime || 0) < 350 && p._pre.n ? 40 : 110 + rnd() * 50);
}
