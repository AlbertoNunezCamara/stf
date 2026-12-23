// ===================== POSICIONES MARCADAS =====================
// Los que se preparan (y los que leen la partida) no improvisan dónde ponerse al salir del spot: llevan
// marcadas varias montañas, una por cada lado al que puede irse la zona. «Si va al norte, esa; si se queda
// aquí, aquella». Al salir la zona cogen la que toca y desde ella dan surge a los que entran.
// Cuántas marcan y lo buenas que son depende de la preparación (en las finales, más) y de leer la partida.
// No sabe dónde irá la zona: solo reparte el círculo que ya se ve en lados y elige una para cada uno.
//
// Estado: b.marks = { key, list: [{ x, y, h, side }], now: marca elegida, said }
import * as Builds from '../Builds.js';
import { World } from '../World.js';
import { SPOT_COORDS } from '../constants_utils.js';
import * as Danger from './Danger.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const st = Builds.stat, rnd = Math.random;
let D = null;
export function init(helpers) { D = helpers; }   // { say, compass }

// Montañas del mapa: lo más alto y pisable de cada cuadro de 5 u. que sobresale de lo que tiene alrededor
let hills = null, of = null;
function mountains() {
    if (hills && of === World.ground) return hills;
    of = World.ground; hills = [];
    const free = (x, y) => World.isWalkable(x, y) && !World.isWater(x, y) && !World.isIndoor(x, y);
    for (let j = 2.5; j < 100; j += 5) for (let i = 2.5; i < 100; i += 5) {
        let q = null;
        for (let y = j - 2.25; y <= j + 2.25; y += 0.5) for (let x = i - 2.25; x <= i + 2.25; x += 0.5) {
            const h = World.heightAt(x, y);
            if ((!q || h > q.h) && free(x, y)) q = { x, y, h };
        }
        if (!q) continue;
        let s = 0; for (let a = 0; a < 12; a++) s += World.heightAt(clamp(q.x + Math.cos(a * Math.PI / 6) * 6, 1, 99), clamp(q.y + Math.sin(a * Math.PI / 6) * 6, 1, 99));
        q.up = q.h - s / 12;
        if (q.up > 3) hills.push(q);
    }
    return hills;
}

const SIDES = [['al norte', 0, -1], ['al sur', 0, 1], ['al este', 1, 0], ['al oeste', -1, 0], ['si se queda en medio', 0, 0]];
// Marca una por lado del círculo que se ve (x, y, r)
function mark(match, p, b, x, y, r, key) {
    const k = clamp(st(p, 'preparation') * (match.lobbyType === 'closed' ? 0.75 : 0.5) + (st(p, 'gameSense') * 0.6 + st(p, 'positioning') * 0.4) * 0.45);
    const M = b.marks = { key, list: [], now: null, k };
    if (k < 0.4 || r < 3) return M;
    const all = mountains().filter(h => hyp(h.x, h.y, x, y) < r * 0.92);
    const towns = Object.values(SPOT_COORDS);
    for (const [side, ux, uy] of SIDES) {
        if (rnd() > (k - 0.25) * 1.6) continue;              // (los que se preparan poco marcan una o dos)
        const cx = x + ux * r * 0.5, cy = y + uy * r * 0.5;
        let best = null, bv = -Infinity;
        for (const h of all) {
            const off = hyp(h.x, h.y, cx, cy);
            if (off > r * 0.55 || M.list.some(o => hyp(o.x, o.y, h.x, h.y) < 3)) continue;
            // Alta, a mano, y con pueblos a tiro de los que saldrá gente
            let see = 0; for (const t of towns) { const d = hyp(t.x, t.y, h.x, h.y); if (d > 5 && d < 16) see++; }
            const v = Math.min(h.up, 14) * 0.12 + Math.min(3, see) * 0.35 - hyp(p.x, p.y, h.x, h.y) * 0.035 - off / r * 0.8 + (rnd() - 0.5) * (1 - k) * 2.5;
            if (v > bv) { bv = v; best = h; }
        }
        if (best) M.list.push({ x: best.x, y: best.y, h: best.h, side });
    }
    if (M.list.length) {
        const now = Date.now(), t = `Montañas marcadas: ${M.list.map(o => o.side).join(', ')} (según se vaya la zona)`;
        b.history.unshift({ t: now, text: t }); if (b.history.length > 6) b.history.length = 6;
    }
    return M;
}

// Al salir una zona nueva: de las que tenía marcadas, la que le sirve; y marca las de la siguiente.
// Devuelve { x, y } o null (Brain.planRotation, zonas 1 a 3)
export function pick(match, p, b, zx, zy, zr, now) {
    if (!World.ready || p.isHuman) return null;
    const key = zx.toFixed(2) + ':' + zy.toFixed(2) + ':' + zr.toFixed(2);
    if (b.marks && b.marks.key === key) return b.marks.now;
    const old = b.marks, foes = Danger.threats(p, b, now);
    let best = null, bv = Infinity;
    for (const o of (old ? old.list : [])) {
        const d = hyp(o.x, o.y, zx, zy);
        if (d > zr * 0.88) continue;
        let v = hyp(p.x, p.y, o.x, o.y) * 0.1 + (1 - d / zr) * 0.3 + Danger.at(o.x, o.y, foes) * 0.8;
        for (const f of foes) if (hyp(f.x, f.y, o.x, o.y) < 2.5) v += 1.5 * f.w;   // (ya hay alguien allí: la otra)
        if (v < bv) { bv = v; best = o; }
    }
    if (bv > 4) best = null;                                 // (cogida o demasiado lejos)
    const M = mark(match, p, b, zx, zy, zr, key);
    M.now = best;
    if (best) {
        const t = `La zona le deja la montaña que tenía marcada (${D.compass(best.x - p.x, best.y - p.y)}): va a ella`;
        b.history.unshift({ t: now, text: t }); if (b.history.length > 6) b.history.length = 6;
        D.say(match, p, 'mark', 'Zona buena: vamos a la montaña que teníamos marcada', now, 60000);
    }
    return best;
}
// Desde qué marca dar surge ahora: la elegida, o la mejor de las suyas dentro de la zona y a mano
export function perch(p, b, ok) {
    const M = b.marks;
    if (!M) return null;
    if (M.now && ok(M.now.x, M.now.y) && hyp(p.x, p.y, M.now.x, M.now.y) < 16) return M.now;
    let best = null, bd = 9;
    for (const o of M.list) { const d = hyp(p.x, p.y, o.x, o.y); if (d < bd && ok(o.x, o.y)) { bd = d; best = o; } }
    return best;
}
