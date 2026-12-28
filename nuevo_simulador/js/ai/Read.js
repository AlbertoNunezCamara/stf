// ===================== LEER AL RIVAL =====================
// Mientras pelea, el bot se va haciendo una idea de cada rival (solo de lo que ve):
//  · por qué lado se asoma (si repite, ya le espera ahí: la mira sale más cerca, ai/Aim.js)
//  · si se encaja (caja), si empuja, si se cura en cuanto le dan, si construye y sube
//  · cuánto le hace de daño (lo que pega de verdad)
// Cuánto se entera depende de su lectura de partida y su percepción: los malos se pierden la mitad.
// Lo usa ai/Plan.js para elegir y cambiar de plan.
//
// Estado (solo números): b.read = { [id]: { L, R, n, box, push, heal, build, dmg, obs, side, said, d0, t0, my } }

import * as Builds from '../Builds.js';
import { World } from '../World.js';
import * as Phase from './Phase.js';

const st = Builds.stat;
const rnd = Math.random;
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
const life = (p) => (p.hp || 0) + (p.shield || 0) + (p.extraShield || 0);
const DECAY = 0.85;
function dbg(k) { const D = globalThis.__bfDbg; if (D) D[k] = (D[k] || 0) + 1; }   // (depuración: banco de pruebas)          // (lo de hace rato pesa menos)

function rec(b, id) {
    const R = b.read || (b.read = {});
    return R[id] || (R[id] = { L: 0, R: 0, n: 0, box: 0, push: 0, heal: 0, build: 0, dmg: 0, obs: 0, side: 0, mv: 0, gap: 0, ox: null, oy: 0, ot: 0, said: 0, d0: -1, t0: 0, my: -1, z0: 0 });
}
const eye = (p) => 0.35 + st(p, 'gameSense') * 0.4 + st(p, 'perception') * 0.25;

// ---------- cuánta vida y cuántos materiales le quedan ----------
// Nadie ve la barra de vida de otro. De entrada le supone lo normal; mientras le tiene a la vista nota cada
// golpe y cada cura, y cuando le pierde un rato vuelve a suponer (que se habrá curado, que habrá picado).
// Los materiales, igual: cuenta lo que le ve poner, y si le dan y no pone nada es que va seco.
// Estado: m.hpEst, m.hpL (la vida de la última vez), m.matEst, m.bN (piezas que llevaba), m.gT (cuándo)
const TYP = [130, 300, 400, 420, 360, 290, 230];                 // lo que se suele llevar en cada zona
export const usual = (match) => TYP[Math.max(0, Math.min(TYP.length - 1, Phase.stage(match)))];
export function gauge(match, p, m, e, now) {
    const hp = life(e), bn = e.buildsPlaced || 0, gap = m.gT ? now - m.gT : Infinity, k = eye(p);
    const off = (m.noise || 0) * (1 - k);                         // (cada uno se equivoca a su manera; el que se fija, poco)
    const guess = Math.max(110, Math.min(200, 178 + off * 40)), typ = usual(match) * (1 + off * 0.5);
    if (m.hpEst == null || m.hpL == null) m.hpEst = m.hpEst == null ? guess : m.hpEst;
    else if (gap < 1500) m.hpEst += hp - m.hpL;                   // (lo ha visto pasar)
    else if (m.hpEst < guess) m.hpEst += (guess - m.hpEst) * (1 - Math.exp(-gap / 14000));
    m.hpEst = Math.max(12, Math.min(200, m.hpEst));
    m.hpL = hp;
    if (m.matEst == null) m.matEst = typ;
    else if (gap < 1500) m.matEst = Math.max(20, m.matEst - Math.max(0, bn - (m.bN || 0)) * 10);
    else m.matEst += (typ - m.matEst) * (1 - Math.exp(-gap / 20000));
    // (le han dado al descubierto hace un momento y no ha puesto nada: no le queda)
    const hit = e.lastDamageTime || 0;
    if (now - hit > 700 && now - hit < 2500 && hit > (e._handsAt || 0) && !e.isHuman && !e.isHealing && (e.isKnocked || Builds.enclosure(match, e).walls < 2)) m.matEst = Math.min(m.matEst, 25);
    m.bN = bn; m.gT = now;
}
const memo = (p, e) => (p.brain && p.brain.mem && p.brain.mem.get(e.id)) || null;
export function lifeOf(p, e) { const m = memo(p, e); return m && m.hpEst != null ? m.hpEst : 170; }
export function matsOf(match, p, e) { const m = memo(p, e); return m && m.matEst != null ? m.matEst : usual(match); }

// Brain.remember, al ver a e (m: lo que recordaba, aún sin actualizar)
export function observe(p, b, e, m, now) {
    if (!m || e.isKnocked) return;
    const r = rec(b, e.id);
    const q = eye(p);
    const gap = now - (m.seenT || 0);
    // Se asoma: estaba escondido (no le veía) y vuelve a aparecer; ¿por qué lado de donde se tapó?
    if (m.seenT && gap > 700 && gap < 8000) {
        const ux = m.x - p.x, uy = m.y - p.y, vx = e.x - m.x, vy = e.y - m.y;
        const mv = Math.hypot(vx, vy);
        if (mv > 0.06 && mv < 2 && rnd() < q) {
            const s = Math.sign(ux * vy - uy * vx);
            r.L *= DECAY; r.R *= DECAY;
            if (s < 0) r.L++; else r.R++;
            r.n++;
            r.side = s;
            // (cuánto se aparta y cada cuánto sale: para esperarle, ai/Prefire.js)
            r.mv = r.mv ? r.mv * 0.6 + mv * 0.4 : mv;
            r.ox = e.x; r.oy = e.y; r.ot = now;
            r.gap = r.gap ? r.gap * 0.6 + gap * 0.4 : gap;
        }
        if (zOf(e) > (r.z0 || 0) + 2.5 && rnd() < q) r.build += 0.5;   // (vuelve a salir más alto: construye)
    }
    if (now - r.t0 < 400) return;            // (lo demás, como mucho cada 0,4 s)
    const dt = r.t0 ? now - r.t0 : 0;
    r.obs++;
    if (rnd() < q) {
        if (e.isBoxed) r.box++;
        if (e.isHealing) r.heal += life(e) < 150 ? 1 : 0.5;
        if (e._ninety || (dt && dt < 1500 && zOf(e) - r.z0 > 2.5)) r.build++;
        const d = Math.hypot(e.x - p.x, e.y - p.y);
        if (r.d0 >= 0 && dt < 1500 && r.d0 - d > 0.6 && e.shootTarget === p) r.push++;
        r.d0 = d;
    }
    // Lo que le ha hecho él
    const my = life(p);
    if (r.my >= 0 && my < r.my && p.lastThreat === e && now - (p.lastThreatTime || 0) < 800) r.dmg += r.my - my;
    r.my = my; r.t0 = now; r.z0 = zOf(e);
    // Cuando lo tiene claro, lo comenta
    if (!r.said && r.obs >= 6) {
        const t = tell(r);
        if (t) { r.said = 1; dbg('LEE ' + t.split(':')[0]); b.history && b.history.unshift({ t: now, text: `Lee a ${e.nombre}: ${t}` }); if (b.history && b.history.length > 6) b.history.length = 6; }
    }
}

function tell(r) {
    const s = side(r);
    if (s) return `se asoma siempre por la ${s < 0 ? 'izquierda' : 'derecha'}`;
    if (turtle(r)) return 'se encaja en cuanto le aprietan';
    if (r.push >= 2) return 'empuja mucho: mejor esperarle tapado';
    if (r.heal >= 2) return 'se cura en cuanto le dan: hay que entrarle';
    if (r.build >= 2) return 'construye rápido: no le discute la altura';
    return null;
}

// ---------- lo que sabe de e ----------
export function get(b, id) { return b && b.read ? b.read[id] || null : null; }
// Lado por el que repite al asomarse (-1 / 1) o 0 si no lo tiene claro
export function side(r) {
    if (!r || r.n < 3) return 0;
    const t = r.L + r.R;
    return r.L / t >= 0.75 ? -1 : r.R / t >= 0.75 ? 1 : 0;
}
export const turtle = (r) => !!r && r.obs >= 5 && r.box / r.obs > 0.4;
export const pusher = (r) => !!r && r.push >= 2;
export const healer = (r) => !!r && r.heal >= 2;
export const builder = (r) => !!r && r.build >= 2;
export const sharp = (r) => !!r && r.dmg >= 120;      // (le ha pegado mucho: apunta bien)

// Aim.track: al volver a ver a b tras perderle, ¿ha salido por donde le esperaba? (multiplica el error de la mira)
export function preaim(a, b, lostX, lostY) {
    const r = get(a.brain, b.id);
    const s = side(r);
    if (!s) return 1;
    const ux = lostX - a.x, uy = lostY - a.y, vx = b.x - lostX, vy = b.y - lostY;
    if (Math.hypot(vx, vy) < 0.04) return 1;
    // (le esperaba ahí: la mira sale mucho más cerca; si sale por el otro lado, más lejos)
    const hit = Math.sign(ux * vy - uy * vx) === s;
    dbg(hit ? 'PREAIM acierta' : 'PREAIM falla');
    return hit ? 0.4 : 1.25;
}
