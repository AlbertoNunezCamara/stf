// ===================== A QUIÉN DISPARAR Y CUÁNDO ROMPER SU PARED (BOTS) =====================
// Para dar daño (sobre todo por el surge) no vale "el más cercano con la vista despejada":
//  · Blanco: se valora lo fácil que es darle (distancia, si está quieto o en el aire), lo vulnerable
//    que está (curándose, picando, abriendo un cofre, peleando con otro, tocado, sin haberle visto),
//    si está tapado por construcciones (y lo que costaría romperlas), el riesgo de exponerse (le
//    está apuntando a él, va entero) y cuántos le están disparando ya. Concentrar fuego en uno al
//    descubierto y tocado está bien; todos contra una caja de metal, no. Se queda con el que tenía si
//    no hay otro claramente mejor (no cambia de blanco a cada momento).
//  · Pared del rival en medio (pressWall): según lo que le haga falta el daño, lo que cueste romperla
//    (vida de la pieza contra su arma), si el otro se está curando (no dejarle), si se va a volver a
//    tapar (caja entera, materiales) y su carácter. Mientras no la rompe, le sigue apuntando: si el
//    otro edita o se asoma, el tiro sale al momento. Si gasta lo que estaba dispuesto a gastar y no
//    saca daño, lo deja un rato y busca otro blanco.
// Lo usan Surge.pickTag (torre/tag/raid), la ocasión de tiro de Brain y Match (pieza ajena en medio).
import * as Builds from '../Builds.js';
import { WEAPONS } from '../constants_utils.js';
import { rangeOf } from './Range.js';
import * as Phase from './Phase.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const st = (p, k) => Builds.stat(p, k);
const rnd = Math.random;
const seen = (m, now) => m && m.seenT && now - m.seenT < 700;
const isFoe = (p, q) => q && q !== p && q.alive && !q.pendingDeath && !q.inBus && !q.isFlying && (p.team == null || q.team !== p.team);
const ownPiece = (p, q) => q.owner === p.id || (p.team != null && q.team === p.team);

// ¿Sabe "e" que "p" está ahí? (bots: le tiene a la vista; humano: le ha disparado o le ha dado hace poco)
export function aware(e, p, now) {
    if (e.isHuman) return e.shootTarget === p || now - (e.lastShotTime || 0) < 1500 || (e.lastAttacker === p && now - (e.lastAttackerTime || 0) < 3000);
    return seen(e.brain && e.brain.mem.get(p.id), now);
}

// Cuántos (de otros equipos) le están disparando ya a e, sin contar a p (se recalcula cada 250 ms)
export function focusOn(match, e, p, now) {
    let F = match._focus;
    if (!F || now - F.at > 250 || now < F.at) {
        F = match._focus = { at: now, n: new Map() };
        for (const q of match.alivePlayers) { const t = q.shootTarget; if (t && t.alive) F.n.set(t, (F.n.get(t) || 0) + 1); }
    }
    return Math.max(0, (F.n.get(e) || 0) - (p.shootTarget === e ? 1 : 0));
}

function weapon(p, d) {
    const inv = p.inventory || {};
    const w = d < rangeOf('SHOTGUN') ? (inv.shotgun || inv.rifle) : (inv.rifle || inv.shotgun);
    if (!w || !WEAPONS[w.type]) return null;
    const cfg = WEAPONS[w.type], s = cfg.stats[w.rarity] || cfg.stats[Object.keys(cfg.stats)[0]];
    return { dmg: s.build ?? s.dmg, rate: cfg.fireRate };
}
// Segundos que tardaría en romper la pieza con su arma
export function wallSecs(p, piece, d) {
    const w = weapon(p, d);
    if (!w) return Infinity;
    return Math.ceil(Math.max(1, piece.hp || 0) / Math.max(1, w.dmg)) / Math.max(0.5, w.rate);
}

// Lo que vale este blanco ahora (más = mejor). s = sightBetween(p, e)
function value(match, p, m, e, d, s, now, risk, band) {
    const rifle = rangeOf('RIFLE');
    let hitQ = 1 - 0.38 * Math.pow(clamp(d / rifle), 1.5);
    const spd = Math.hypot(e.vx || 0, e.vy || 0);
    if (e.airborne) hitQ *= 0.8; else if (spd < 0.01) hitQ *= 1.15;
    const hp = m && m.hpEst != null ? m.hpEst : (e.hp || 0) + (e.shield || 0) + (e.extraShield || 0);
    const unaware = !aware(e, p, now);
    let vuln = 0;
    // (fáciles de dar: quietos curándose, picando o abriendo, distraídos con otro, sin verle. Que vaya
    // tocado no le hace mejor blanco para el surge: daño es daño, y rematarle acaba con el surge.
    // Ir a por el que está ocupado es cosa de quien necesita el daño ya — por debajo o rozando el corte
    // con el surge en juego —; el que solo va haciendo colchón lo pesa menos, según lo que arriesgue)
    const sgSt = match.stormSurge && match.stormSurge.status, sgOn = sgSt === 'ACTIVE';
    const vw = band === 'below' || (sgOn && (band === 'near' || band === 'thin')) ? 1 : 0.35 + clamp(risk) * 0.65;
    if (e.isHealing) vuln += 0.2 * vw;
    if (e.isFarming || e.isOpeningChest) vuln += 0.2 * vw;
    if (e.shootTarget && e.shootTarget !== p) vuln += 0.25 * vw;  // (peleando con otro)
    if (unaware) vuln += 0.2;
    let v = hitQ * (1 + vuln);
    let press = false;
    if (s.piece) {
        if (ownPiece(p, s.piece)) v *= 0.8;                         // (la suya: editar y asomarse)
        else {
            press = true;
            const secs = wallSecs(p, s.piece, d);
            v *= clamp(1 - secs / 4, 0.12, 0.75) * (e.isHealing ? 1.3 : 1);
            if (Builds.enclosure(match, e).walls >= 3) v *= 0.75;    // (se va a volver a tapar)
            const f = p._pressFail;
            if (f && f.e === e && now < f.until) v *= 0.2;           // (ya lo intentó y no sacó nada)
        }
    }
    // Riesgo: le está apuntando a él y va entero (los que necesitan el daño lo pesan menos)
    // Y con el surge, cada bala que recibe le resta lo mismo que le suma una que da (dado − recibido):
    // un cambio de balas con uno que le apunta no le saca del corte; mejor el que no le ve
    const trade = sgOn || band === 'below' || band === 'near' || band === 'thin' ? 0.32 : 0.15;
    if (e.shootTarget === p) v -= trade * (1 - risk * 0.6) * (hp >= 150 ? 1 : 0.6);
    // Varios ya le disparan: el daño se lo reparten y se va a tapar enseguida (tapado, aún peor). Solo
    // compensa concentrar fuego por debajo del corte con el surge encima, a uno al descubierto y tocado
    // (una baja también le quita presión al surge)
    const f = focusOn(match, e, p, now);
    if (f) v += band === 'below' && !s.piece && hp < 120 ? 0.1 : -0.12 * f * (s.piece ? 2 : 1);
    if (p.teammate && p.teammate.alive && p.teammate.shootTarget === e) v += 0.12;   // (dúo: al mismo)
    if (p.shootTarget === e || (p._tagPick && p._tagPick.e === e)) v += 0.15;          // (no cambiar por poco)
    return { v, press, unaware };
}

// El mejor blanco a tiro: { e, v, press, unaware, d } o null.
//  maxD: alcance; only: filtro; allowPress: vale uno tapado por construcciones del rival;
//  minV: lo mínimo que tiene que valer; risk: riesgo que está dispuesto a asumir (0..1)
export function pick(match, p, b, now, { maxD = rangeOf('RIFLE'), only = null, allowPress = false, minV = 0, risk = 0.3, band = null } = {}) {
    const cands = [];
    for (const m of b.mem.values()) {
        const e = m.ref;
        if (!isFoe(p, e) || e.isKnocked || !seen(m, now) || (only && !only(e))) continue;
        if (band !== 'below' && b.tagged && (b.tagged.get(e.id) || 0) > now) continue;   // (le acaba de dar una ráfaga)
        const d = hyp(p.x, p.y, e.x, e.y);
        if (d <= maxD) cands.push({ m, e, d });
    }
    if (!cands.length) return { best: null, seen: 0 };
    cands.sort((a, c) => a.d - c.d);
    let best = null;
    for (const c of cands.slice(0, 5)) {
        const s = match.sightBetween ? match.sightBetween(p, c.e, now) : { visible: true, piece: null };
        if (!s.visible) continue;
        if (s.piece && !ownPiece(p, s.piece) && !allowPress) continue;
        const r = value(match, p, c.m, c.e, c.d, s, now, risk, band);
        if (!best || r.v > best.v) best = { e: c.e, v: r.v, press: r.press, unaware: r.unaware, d: c.d };
    }
    return { best: best && best.v >= minV ? best : null, seen: cands.length };
}

// Ráfagas para dar balas: unas cuantas (más cuanto más agresivo y más prisa) y vuelve a taparse un
// momento; a ese rival le deja unos segundos (se tapa o se cura: el daño se reparte entre varios en vez
// de rematar a uno, que es lo que se hace con el surge). Por debajo del corte con el surge encima, a
// por todas. false = este momento no dispara
export function burstOk(p, b, e, now, risk = 0, band = null) {
    if (now < (b.burstPause || 0)) return false;
    const agr = st(p, 'aggression');
    let Bu = b.burst;
    if (!Bu || Bu.e !== e) Bu = b.burst = { e, n: 0, last: p.lastShotTime || 0, max: 3 + Math.round(agr * 3 + risk * 4) };
    if ((p.lastShotTime || 0) > Bu.last) { Bu.n++; Bu.last = p.lastShotTime; }
    // (si le están devolviendo las balas, corta antes: lo que recibe le resta del surge)
    if (p.lastAttacker === e && now - (p.lastAttackerTime || 0) < 1500 && Bu.n >= Math.ceil(Bu.max / 2)) Bu.n = Bu.max;
    if (Bu.n < Bu.max) return true;
    b.burst = null;
    (b.tagged || (b.tagged = new Map())).set(e.id, now + (band === 'below' ? 1200 : 4000 + (1 - agr) * 5000));
    b.burstPause = now + 700 + (1 - agr) * 1300 - risk * 500;
    return false;
}

// Match: hay una pieza del rival entre p y su blanco e. ¿Le dispara a la pieza? (true = sí)
// Solo para quien está dando balas o presionando (en pelea comprometida ya la rompe Match)
export function pressWall(match, p, piece, e, dist, now) {
    if (p.isHuman || !piece || !(p.shootMode === 'press' || p.shootMode === 'tag')) return false;
    if (p._pressFail && p._pressFail.e === e && now < p._pressFail.until) return false;
    // (romper la caja del rival es solo con el surge activo: antes se dan balas a quien se deje, no se
    // abren cajas de quien se está curando)
    const sgSt = match.stormSurge && match.stormSurge.status;
    if (sgSt !== 'ACTIVE') return false;
    // (grands antes de la zona 3: no se ponen a romper cajas por unas balas)
    if (match.lobbyType === 'closed' && (p._sgRisk || 0) < 0.3 && Phase.stage(match) < 2) return false;
    let k = p._press;
    if (k && k.e === e && k.piece === piece && now < k.until) return k.yes && !gaveUp(p, k, now);
    const sr = p._sgRisk || 0, need = clamp((p.brain && p.brain.ctx && p.brain.ctx.surge) || 0);
    const agr = st(p, 'aggression'), pickS = st(p, 'fightPick');
    const secs = wallSecs(p, piece, dist);
    const m = p.brain && p.brain.mem.get(e.id);
    const hp = m && m.hpEst != null ? m.hpEst : (e.hp || 0) + (e.shield || 0) + (e.extraShield || 0);
    let w = (p.shootMode === 'press' ? 0.15 : 0) + sr * 0.45 + need * 0.25 + agr * 0.25;
    if (e.isHealing) w += 0.3;                                  // (no dejarle curarse)
    if (hp < 100) w += 0.2;
    w -= Math.max(0, secs - 1) * (0.1 + pickS * 0.08);           // (los que eligen bien miran lo que cuesta)
    if (Builds.enclosure(match, e).walls >= 3) w -= 0.12;
    if ((e.totalMaterials || 0) > 300) w -= 0.08;
    if (dist > 10) w -= 0.1;
    w += (rnd() - 0.5) * (1 - pickS) * 0.4;                      // (los que eligen mal, a ojo)
    const yes = w > 0.3;
    const same = k && k.e === e;
    // Presupuesto: lo que está dispuesto a gastar en esa caja sin sacar daño (ms de tiro)
    const budget = (2500 + agr * 3000 + sr * 4000 + (e.isHealing ? 2500 : 0)) * (0.7 + pickS * 0.3);
    k = p._press = { e, piece, yes, until: now + 1200, at: same ? k.at : now, dmg0: same ? k.dmg0 : (p.damageDealt || 0), budget };
    if (yes && !same && p.brain) say(p, now, `${e.nombre} se ha tapado: le rompe la pared para no dejarle ${e.isHealing ? 'curarse' : 'respirar'}`);
    return yes && !gaveUp(p, k, now);
}
function gaveUp(p, k, now) {
    if (now - k.at < k.budget || (p.damageDealt || 0) > k.dmg0) {
        if ((p.damageDealt || 0) > k.dmg0) { k.at = now; k.dmg0 = p.damageDealt || 0; }   // (renta: sigue)
        return false;
    }
    // No le saca nada: lo deja un rato y busca otro blanco
    p._pressFail = { e: k.e, until: now + 8000 };
    k.yes = false; k.until = now + 8000;
    p.pressGiveUps = (p.pressGiveUps || 0) + 1;
    say(p, now, `No consigue sacar a ${k.e.nombre} de su caja: busca otro blanco`);
    return true;
}
function say(p, now, text) {
    const b = p.brain;
    if (!b || !b.history) return;
    if (b.history[0] && b.history[0].text === text) return;
    b.history.unshift({ t: now, text });
    if (b.history.length > 6) b.history.length = 6;
}
