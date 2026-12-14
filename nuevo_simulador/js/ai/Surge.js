// Storm surge: estrategias para ir "above" (por encima del corte de daño).
//  · Objetivo de daño: no basta con superar a los demás por poco. Cada uno quiere llegar a un
//    colchón según la etapa de la tormenta (~150 en las zonas medias, ~300 en las finales; algo
//    más en lobbies cerradas; en dúos, el del equipo). Así el corte sube solo, porque todos tagean.
//  · Torre en su spot: si su spot es céntrico (otros pueblos a tiro), sube 3-4 pisos con rampas
//    y da balas a los pueblos de alrededor.
//  · Visita a un spot con gente: se acerca a uno donde sabe que han caído rivales, da balas desde
//    fuera (en alto si puede) y se va.
//  · Peleas lejanas: oye una pelea y se acerca a tiro de fusil a dar balas al que está ocupado.
//  · Entrada de la zona: llega pronto, se pone alto en el lado por el que entra la gente y les
//    da balas al llegar.
//  · Curas que dejó: recuerda las curas que vio en el suelo y no cogió; si le dan y no le quedan,
//    vuelve a por ellas.
// Todo según sus stats (lectura de partida, posicionamiento, agresividad, elegir peleas).
import { World } from '../World.js';
import { ITEMS, SPOT_COORDS } from '../constants_utils.js';
import * as Phase from './Phase.js';

let H = null;   // { st, memVisible, say, rangeOf, teamDamage }
export function init(helpers) { H = helpers; }

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const isFoe = (p, q) => q && q !== p && q.alive && (p.team == null || q.team !== p.team);

// ¿Hay surge en esta partida? (alguna fase con menos plazas que jugadores)
export function hasSurge(match) {
    const n = match.participants ? match.participants.length : 0;
    return !!(match.STORM_CONFIG && match.STORM_CONFIG.some(ph => ph.surge && ph.surge < n));
}

// Daño que quiere tener (él, o su equipo en dúos) en esta etapa
export function target(match, p) {
    if (!hasSurge(match)) return 0;
    const sg = Phase.stage(match);
    let t = sg < 0 ? 0 : sg === 0 ? 50 : sg === 1 ? 110 : sg <= 3 ? 160 : 310;
    if (match.lobbyType === 'closed') t *= 1.15;
    if (match.teamsInMatch && p.teammate) t *= 1.6;
    return t;
}
export function myDamage(match, p) {
    return match.teamsInMatch && p.teammate && H.teamDamage ? H.teamDamage(match, p.team) : (p.damageDealt || 0);
}

// Ganas de dar daño por el objetivo (0 si ya lo tiene; hasta ~0,85 si va muy corto). Los que leen
// bien la partida lo ven antes y lo persiguen más
export function need(match, p) {
    const t = target(match, p);
    if (!t) return 0;
    const gap = (t - Math.max(0, myDamage(match, p))) / t;
    if (gap <= 0) return 0;
    const sense = H.st(p, 'gameSense') * 0.6 + H.st(p, 'survival') * 0.4;
    const closed = match.lobbyType === 'closed' ? 0.1 : 0;
    return clamp(gap, 0, 1) * (0.3 + sense * 0.45 + closed);
}

// ---------- curas que dejó en el suelo ----------
const isHealItem = (l) => l && l.type === 'ITEM' && ITEMS[l.name] && /HEAL/.test(ITEMS[l.name].type || '');
export function stashTick(match, p, b, now) {
    if (!match.floorLoot || now < (b.stashAt || 0)) return;
    b.stashAt = now + 700;
    const S = b.stash || (b.stash = new Map());
    for (const it of match.floorLoot) {
        if (!isHealItem(it.loot) || S.has(it)) continue;
        if (hyp(p.x, p.y, it.x, it.y) < 3.5) S.set(it, { x: it.x, y: it.y, t: now });
    }
    if (S.size) {
        const live = new Set(match.floorLoot);
        for (const it of S.keys()) if (!live.has(it) || now - S.get(it).t > 240000) S.delete(it);
    }
}

// ---------- posiciones ----------
function perchObj(b, key, make, now, ok) {
    const P = b.sPerch || (b.sPerch = {});
    let o = P[key];
    if (!o || now > o.until || !ok(o.x, o.y)) { o = make(); if (o) P[key] = o; else delete P[key]; }
    return o || null;
}
// ¿Su spot es céntrico? (otros pueblos a menos de ~170 m)
function centralSpot(p) {
    const me = SPOT_COORDS[p.spot];
    if (!me) return null;
    let n = 0;
    for (const [k, c] of Object.entries(SPOT_COORDS)) if (k !== p.spot && hyp(me.x, me.y, c.x, c.y) < 21) n++;
    return n >= 2 ? me : null;
}

// Opciones de surge para Brain (add como en Brain.goals)
export function goals(match, p, b, c, add, now, zoneOk) {
    stashTick(match, p, b, now);
    const st = H.st, sg = Phase.stage(match);
    const rifle = !!p.inventory.rifle;
    const pos = st(p, 'positioning'), agr = st(p, 'aggression'), pick = st(p, 'fightPick'), sense = st(p, 'gameSense');
    const mats = p.totalMaterials || 0;
    const range = H.rangeOf('RIFLE');

    // Curas que dejó: le han dado y no le quedan
    if (b.stash && b.stash.size && c.heals === 0 && c.hpT < c.maxHP - 45 && !c.inStorm && !(c.nearest && c.nearestD < 7)) {
        let best = null, bd = 25;
        for (const [it, s] of b.stash) {
            const d = hyp(p.x, p.y, s.x, s.y);
            if (d < bd && zoneOk(s.x, s.y)) { bd = d; best = it; }
        }
        const mem = 0.35 + st(p, 'resources') * 0.35 + sense * 0.3;          // (los despistados ni se acuerdan)
        if (best && (b.stashMem ?? (b.stashMem = Math.random() < mem))) {
            add('PICKUP', 0.45 + (c.maxHP - c.hpT) / 320 + st(p, 'survival') * 0.2 - bd / 60 - c.rotUrgency * 0.7, {
                x: best.x, y: best.y, item: best, stash: true,
                why: `Vuelve a por las curas que dejó (${Math.round(bd * 8)} m)`
            });
        }
    } else b.stashMem = undefined;

    const need = c.surge;
    if (!hasSurge(match) || need < 0.18 || !rifle || c.inStorm || c.hpT < 90) return;

    // ¿Hay rivales (sabidos, no intuidos) a tiro de fusil más o menos? (si no, una torre o un
    // mirador no sirve de nada)
    let inReach = 0, seen = 0;
    for (const m of b.mem.values()) {
        if (!isFoe(p, m.ref) || m.ref.isKnocked) continue;
        if (H.memVisible(m, now)) seen++;
        if (m.by !== 'intuición' && now - m.t < 20000 && hyp(p.x, p.y, m.x, m.y) < range * 1.4) inReach++;
    }
    const idle = inReach ? 0 : 0.25;

    // 5) Nadie a la vista y le falta daño: va a buscar a los que sabe (o intuye) cerca, hasta
    // tenerlos a tiro de fusil (sin entrar a la pelea)
    if (!seen && need >= 0.3 && now > (b.tagCd || 0) && c.rotUrgency < 0.6) {
        let best = null, bd = 34;
        for (const m of b.mem.values()) {
            if (!isFoe(p, m.ref) || m.ref.isKnocked || now - m.t > 25000) continue;
            const d = hyp(p.x, p.y, m.x, m.y);
            if (d < range * 0.8 || d > bd || !zoneOk(m.x, m.y)) continue;
            bd = d; best = m;
        }
        if (best) add('TAG', need * 0.85 + pick * 0.1 + sense * 0.1 - bd / 90 - c.rotUrgency * 0.5 - (best.by === 'intuición' ? 0.1 : 0), {
            target: best.ref, x: best.x, y: best.y, approach: true,
            why: `Le falta daño para el surge y no ve a nadie: va a por balas hacia ${best.ref.nombre}`
        });
    }

    // 1) Torre en su spot céntrico: de pronto, con materiales de sobra
    const home = sg <= 2 && centralSpot(p);
    if (home && mats >= 250 && c.rotUrgency < 0.4 && hyp(p.x, p.y, home.x, home.y) < 7) {
        const pr = perchObj(b, 'tower', () => {
            const w = World.ready ? World.nearestWalkable(p.x, p.y, 2) : { x: p.x, y: p.y };
            if (!w || (World.isIndoor && World.isIndoor(w.x, w.y))) return null;
            return { x: w.x, y: w.y, hill: false, floors: 3 + (pos > 0.75 ? 1 : 0), until: now + 40000, kind: 'tower' };
        }, now, zoneOk);
        if (pr) add('SURGE_POS', need * 0.75 + pos * 0.25 + 0.05 - c.rotUrgency * 0.6 - idle, {
            x: pr.x, y: pr.y, perch: pr, why: 'Sube unos pisos en su spot para dar balas a los pueblos de al lado'
        });
    }

    // 2) Visita a un spot donde sabe que ha caído gente: da balas desde fuera y se va
    if (sg <= 2 && c.rotUrgency < 0.45 && c.hpT >= 130 && now > (b.raidCd || 0)) {
        const spots = new Map();
        for (const q of match.alivePlayers) if (isFoe(p, q) && q.spot && q.spot !== p.spot && SPOT_COORDS[q.spot]) spots.set(q.spot, (spots.get(q.spot) || 0) + 1);
        let best = null, bv = -Infinity;
        for (const [k, n] of spots) {
            const sc = SPOT_COORDS[k], d = hyp(p.x, p.y, sc.x, sc.y);
            if (d < 10 || d > 34 || !zoneOk(sc.x, sc.y)) continue;
            const v = Math.min(n, 3) * 0.1 - d / 60;
            if (v > bv) { bv = v; best = { k, sc, d }; }
        }
        if (best) {
            const R = b.raid && b.raid.spot === best.k ? b.raid : null;
            const r = R || (() => {
                // Mirador a ~75 m del centro del spot, de su lado; en alto si lo hay
                const ux = (p.x - best.sc.x) / best.d, uy = (p.y - best.sc.y) / best.d;
                let x = best.sc.x + ux * 9.5, y = best.sc.y + uy * 9.5;
                if (World.ready) {
                    const hg = World.findHighGround(x, y, 3, 2, zoneOk);
                    if (hg) { x = hg.x; y = hg.y; }
                    const w = World.nearestWalkable(x, y, 3); if (w) { x = w.x; y = w.y; }
                }
                return { spot: best.k, sx: best.sc.x, sy: best.sc.y, x, y, at: 0, until: now + 60000 };
            })();
            if (zoneOk(r.x, r.y)) add('RAID', need * 0.7 + agr * 0.12 + pick * 0.12 + 0.05 + bv - c.rotUrgency * 0.8 - (mats < 100 ? 0.15 : 0), {
                x: r.x, y: r.y, raid: r, why: `Se acerca a ${best.k}, donde cayó gente, a dar unas balas desde fuera`
            });
        }
    }

    // 3) Peleas que oye: acercarse a tiro y dar balas al que está ocupado
    if (now > (b.tagCd || 0)) {
        let best = null, bd = 30;
        for (const m of b.mem.values()) {
            if (!m.heardFight || now - m.heardFight.t > 6000 || m.ref.isKnocked || !isFoe(p, m.ref) || H.memVisible(m, now)) continue;
            const d = hyp(p.x, p.y, m.x, m.y);
            if (d < 10 || d > bd || !zoneOk(m.x, m.y)) continue;
            bd = d; best = m;
        }
        if (best) add('TAG', need * 0.8 + pick * 0.15 - bd / 80 - c.rotUrgency * 0.6, {
            target: best.ref, x: best.x, y: best.y, approach: true,
            why: `Oye a ${best.ref.nombre} peleando: va a darle balas mientras está ocupado`
        });
    }

    // 4) Entrada de la zona: alto en el lado por el que llega la gente
    const s = match.storm;
    if (sg >= 1 && sg <= 4 && !Phase.isMoving(match) && mats >= 150 && c.rotUrgency < 0.5) {
        const pr = perchObj(b, 'gate', () => {
            let fx = 0, fy = 0, n = 0;
            for (const m of b.mem.values()) {
                if (!isFoe(p, m.ref)) continue;
                if (hyp(m.x, m.y, s.targetX, s.targetY) <= s.targetRadius) continue;   // (los de fuera de la próxima zona)
                fx += m.x; fy += m.y; n++;
            }
            if (n < 2) return null;
            const ax = fx / n - s.targetX, ay = fy / n - s.targetY, L = Math.hypot(ax, ay) || 1;
            let x = s.targetX + ax / L * s.targetRadius * 0.72, y = s.targetY + ay / L * s.targetRadius * 0.72;
            const inside = (qx, qy) => hyp(qx, qy, s.targetX, s.targetY) < s.targetRadius * 0.9 && zoneOk(qx, qy);
            let hill = false;
            if (World.ready) {
                const hg = World.findHighGround(x, y, Math.min(4, s.targetRadius * 0.3), 2, inside);
                if (hg) { x = hg.x; y = hg.y; hill = true; }
                const w = World.nearestWalkable(x, y, 3); if (w) { x = w.x; y = w.y; }
            }
            return inside(x, y) ? { x, y, hill, floors: hill ? 0 : 2, until: now + 30000, kind: 'gate' } : null;
        }, now, zoneOk);
        if (pr) add('SURGE_POS', need * 0.65 + pos * 0.3 + (pr.hill ? 0.08 : 0) - c.rotUrgency * 0.6 - idle, {
            x: pr.x, y: pr.y, perch: pr, why: 'Llega pronto a la zona y se pone alto en la entrada para dar balas a los que llegan'
        });
    }
}

// Blanco para dar balas: el más cercano a tiro con la vista DESPEJADA (sin terreno, casas ni
// construcciones en medio: con algo en medio el tiro no sale y se pierde el rato). Cada poco
export function pickTag(match, p, b, now, maxD) {
    if (p._tagPick && now < p._tagPick.until && p._tagPick.e && p._tagPick.e.alive && !p._tagPick.e.isKnocked) return p._tagPick.e;
    const cands = [];
    for (const m of b.mem.values()) {
        if (!isFoe(p, m.ref) || m.ref.isKnocked || !H.memVisible(m, now)) continue;
        const d = hyp(p.x, p.y, m.ref.x, m.ref.y);
        if (d < maxD) cands.push([d, m.ref]);
    }
    cands.sort((a, c) => a[0] - c[0]);
    let e = null, blocked = cands.length > 0;
    for (const [, q] of cands.slice(0, 4)) {
        const sg = match.sightBetween ? match.sightBetween(p, q, now) : { visible: true };
        if (sg.visible && !sg.piece) { e = q; blocked = false; break; }
    }
    p._tagPick = { e, until: now + (e ? 1200 : 500), blocked };
    return e;
}
// Sin blanco despejado pero con rivales a la vista: un paso a un lado para asomarse
function sidestep(p, now, e) {
    const k = p._tagSide || (p._tagSide = { dir: Math.random() < 0.5 ? 1 : -1, at: 0 });
    if (now - k.at > 2500) { k.dir = -k.dir; k.at = now; }
    const base = e ? Math.atan2(e.y - p.y, e.x - p.x) : 0;
    const a = base + k.dir * Math.PI / 2;
    return { x: p.x + Math.cos(a) * 1.2, y: p.y + Math.sin(a) * 1.2 };
}
export { sidestep };

// RAID: al mirador; allí, balas a lo que vea (en tag) y, si no ve a nadie, un poco más cerca
export function raidMove(match, p, b, g, now, visibleFoe, selfDefense) {
    const r = g.raid;
    if (!r || now > r.until) { g.done = true; b.raidCd = now + 30000; return null; }
    b.raid = r;
    selfDefense();
    const d = hyp(p.x, p.y, r.x, r.y);
    const range = H.rangeOf('RIFLE');
    // Ya lleva bastante: se va (no quiere la pelea entera)
    if (r.at && now - r.at > 22000) { g.done = true; b.raid = null; b.raidCd = now + 40000; H.say(match, p, 'raid', `Ya he dado balas en ${r.spot}: me voy`, now, 20000); return null; }
    const tgt = pickTag(match, p, b, now, range * 0.95);
    if (tgt) { p.shootTarget = tgt; p.shootMode = 'tag'; }
    else if (r.at && p._tagPick && p._tagPick.blocked) return sidestep(p, now, null);
    if (d > 0.8 && !r.at) return { x: r.x, y: r.y };
    if (!r.at) { r.at = now; H.say(match, p, 'raid', `Estoy mirando a ${r.spot}: doy balas desde fuera`, now, 20000); }
    // Nadie a la vista en un rato: se acerca un poco (a ~55 m del centro)
    if (!tgt && now - r.at > 7000 && !r.closer) {
        const dx = r.x - r.sx, dy = r.y - r.sy, L = Math.hypot(dx, dy) || 1;
        r.closer = true; r.x = r.sx + dx / L * 7; r.y = r.sy + dy / L * 7;
    }
    if (d > 0.8) return { x: r.x, y: r.y };
    return null;
}
