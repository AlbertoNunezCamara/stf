// ===================== DESPIERTOS =====================
// Nadie se queda plantado sin hacer nada. Si un bot lleva unos segundos en el mismo sitio sin moverse,
// disparar, editar, construir, curarse ni picar:
//  · con un rival cerca que tiene localizado, se asoma a por él (edita su pared y dispara, o le rompe
//    la suya): lo mismo que haría cualquiera encerrado al lado de otro. Con poca vida no: se cura.
//  · sin nadie, y si ese plan no es de esperar (aguantar su sitio, mirar por el compañero...), lo
//    descarta un rato y elige otro.
// Cuánto aguanta quieto depende de lo agresivo que sea y de lo bien que lea la partida.
//
// Estado: b.aw = { x, y, t, sig }, b.skip = { type, until }, b.nudge = { id, until }

import * as Builds from '../Builds.js';
import * as LowHp from './LowHp.js';

const st = Builds.stat, hyp = Math.hypot;
const WAITS = new Set(['AMBUSH', 'STALK', 'HOLD', 'HIGH', 'PAIR', 'PAIRBOX', 'COVER', 'WATCH', 'FOLLOW', 'REVIVE', 'REBOOT', 'SURGE_POS', 'RAID', 'STORM', 'IDLE']);

// Brain.think: planes que acaba de descartar por no llevarle a nada
export function skipped(b, type, now) { const S = b.skip; return !!(S && S.type === type && now < S.until); }
export function skip(b, type, now, ms) { b.skip = { type, until: now + ms }; if (b.goal && b.goal.type === type) b.goal.done = true; }

// Torre o alto para el surge sin nadie a quien dar: cuanto más rato, menos renta (0..0,7). Al bajarse
// no vuelve a subirse enseguida
export function dry(p, b, now) {
    if (b.dryUntil && now < b.dryUntil) return 0.7;
    if (!p._surgePerch) return 0;
    const v = Math.min(0.7, Math.max(0, now - Math.max(b.sgProd || 0, p._surgePerch) - 7000) / 13000 * 0.7);
    if (v >= 0.7) b.dryUntil = now + 15000;
    return v;
}

// Encerrado para librarse de un rival: un rato corto. Luego se cura o decide otra cosa
export function boxedAway(match, p, b, now) {
    const D = b.disBox;
    if (!D || now - D.last > 1500) { b.disBox = { t: now, last: now, max: 2500 + st(p, 'survival') * 1000 + Math.random() * 1500 }; return false; }
    D.last = now;
    if (p.isHealing) { D.t = Math.max(D.t, now - D.max + 600); return false; }
    if (now - D.t < D.max) return false;
    b.disBox = null;
    skip(b, 'DISENGAGE', now, 9000);
    return true;
}

export function tick(match, p, b, now) {
    const g = b.goal;
    const N = b.nudge;
    if (N) {
        const e = match._byId && match._byId.get(N.id);
        if (now > N.until || !e || !e.alive || e.isKnocked || p.isHealing || p.inStorm || LowHp.care(p) > 0.45) b.nudge = null;
        else if (!p.shootTarget) { p.shootTarget = e; p.shootMode = 'defend'; }
    }
    const busy = p.isHealing || p.isFarming || p.isOpeningChest || p.isReviving || p.isRebooting || p.vigia || p.isKnocked || p.inBus || p.isFlying
        || p.isShockwaving || p._mantle || p._fall || p._ninety || (p._edits && p._edits.length > 0);
    const sig = (p.lastShotTime || 0) + (p.buildsPlaced || 0) * 7;
    const A = b.aw;
    if (!A || busy || sig !== A.sig || hyp(p.x - A.x, p.y - A.y) > 0.15) { b.aw = { x: p.x, y: p.y, t: now, sig }; return; }
    const still = now - A.t;
    if (!g || still < 3500) return;
    // Rival localizado cerca (visto u oído hace poco)
    const agr = st(p, 'aggression'), fp = st(p, 'fightPick');
    if (still > 4000 + (1 - agr) * 3500 && p.inventory && (p.inventory.rifle || p.inventory.shotgun) && LowHp.care(p) <= 0.3 && now > (b.nudgeCd || 0)) {
        let e = null, bd = 2.6 + agr;
        for (const m of b.mem.values()) {
            const o = m.ref;
            if (!o || !o.alive || o.isKnocked || o === p || (p.team != null && o.team === p.team) || m.by === 'intuición' || now - m.t > 5000) continue;
            const d = hyp(p.x - o.x, p.y - o.y);
            if (d < bd) { bd = d; e = o; }
        }
        if (e) {
            b.nudge = { id: e.id, until: now + 2200 + agr * 1500 };
            b.nudgeCd = now + 6000 + (1 - agr) * 5000 + Math.random() * 3000;
            b.aw = null;
            b.history.unshift({ t: now, text: `Lleva un rato encerrado con ${e.nombre} al lado: se asoma a por él` });
            if (b.history.length > 6) b.history.length = 6;
            return;
        }
    }
    // Un plan que no le lleva a nada: otro
    if (still > 5000 + (1 - fp) * 2000 && !WAITS.has(g.type)) {
        skip(b, g.type, now, 7000);
        p.isBoxed = false; p.boxTimer = 0; b.coverUntil = 0;
        p._buildGoal = null; p._nav = null;
        b.nextThink = 0; b.aw = null;
    }
}
