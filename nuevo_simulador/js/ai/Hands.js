// ===================== MANOS =====================
// Nadie hace dos cosas a la vez: editar, construir y disparar se hacen con las mismas manos. Aquí está
// lo que tarda un bot en pasar de una a otra, igual que el jugador (play/Human.js, EQUIP_MS): al dejar
// de construir o de editar hay que volver a sacar el arma antes de poder disparar. Los muy buenos
// encadenan casi sin pausa, pero nunca al instante.
//
// Estado: p._handsAt (última edición o pieza), p._handsN (piezas seguidas sin disparar), p._line = { id, t, from, at }
// (última vez y desde cuándo le tiene a la vista, y cuándo puede ya dispararle)

import * as Builds from '../Builds.js';
import { typeOf, equipMs, extraDraw } from './LongGun.js';

const slow = (p) => 1 - (Builds.stat(p, 'build') * 0.5 + Builds.stat(p, 'reflexes') * 0.5);

// Acaba de editar o de colocar una pieza
export function used(p, now) {
    if (p.isHuman) return;
    p._handsN = now - (p._handsAt || 0) < 700 && (p.lastShotTime || 0) < (p._handsAt || 0) ? (p._handsN || 0) + 1 : 1;
    p._handsAt = now;
}
// Le tiene a tiro: ¿sigue construyendo o le dispara? Construir sin parar delante del rival es no disparar
// nunca (cada pieza vuelve a empezar la espera de sacar el arma). Los buenos disparan primero y, si les
// dan, ponen una pieza para taparse y vuelven a sacar el arma; los flojos se lían a construir
function drawing(p, now) {
    const L = p._line, e = p.shootTarget, k = 1 - slow(p);
    // (con su ventana recién abierta, tampoco: a por su tiro, salvo que le den)
    if (k > 0.6 && e && (p._edits || []).some(x => x.mode === 'peek' && x.open && !x.closeAt && now - x.openT < 1000 + extraDraw(p)
        && (p.lastShotTime || 0) < x.openT && (p.lastDamageTime || 0) < x.openT)) return true;
    if (!e || !L || L.id !== e.id || now - L.t > 120 || p._ninety) return false;
    const n = p._handsN || 0, since = now - (p._handsAt || 0);
    const cap = k > 0.75 ? 1 : 2;                                        // piezas seguidas antes de sacar el arma
    if (since < 700 && n >= cap) return true;
    return k > 0.6 && now - L.from < 600 + k * 1200 + extraDraw(p) && now - (p.lastDamageTime || 0) > 500;   // (sin que le den: a disparar)
}

// ¿Tiene ya el arma en la mano para disparar?
export function armed(p, type, now) {
    // (los mejores encadenan algo más rápido, ~0,2 s con el fusil; los flojos tardan hasta el doble)
    if (p.isHuman) return true;
    // (la pistola tarda medio segundo: nadie la saca antes que el jugador, y también se nota al dejar el pico o una cura)
    if (type === 'PISTOL') return now - Math.max(p._handsAt || 0, p._toolAt || 0) >= equipMs(type) + slow(p) * 200;
    return now - (p._handsAt || 0) >= equipMs(type) * 0.75 + slow(p) * 300;
}
// ¿Ya tiene en la mano el arma que va a usar contra e?
export const ready = (p, now, e) => armed(p, Math.hypot(e.x - p.x, e.y - p.y) < 3 && p.inventory && p.inventory.shotgun ? 'SHOTGUN' : typeOf(p), now);
// ¿No ha disparado desde la última pieza o edición? (el arma que saque ahora es la que quiera)
export const drawn = (p) => !p.isHuman && (p._handsAt || 0) > (p.lastShotTime || 0);
// Del disparo a la primera pieza o a empezar a editar
export function free(p, now) { return p.isHuman || (!drawing(p, now) && now - (p.lastShotTime || 0) >= 90 + slow(p) * 160); }
// Lo que le queda para poder empezar a editar (tras disparar o colocar una pieza)
export function editWait(p, now) {
    const s = slow(p);
    return Math.max(0, 90 + s * 160 - (now - (p.lastShotTime || 0)), 70 + s * 130 - (now - (p._handsAt || 0)));
}
// ¿Ha aparecido donde le esperaba apuntando? (p._pre: ai/Prefire.js)
export function expected(p, e) {
    const P = p._pre, da = Math.atan2(e.y - p.y, e.x - p.x) - Math.atan2(P.y - p.y, P.x - p.x);
    return Math.hypot(e.x - P.x, e.y - P.y) < 0.45 || Math.abs(Math.atan2(Math.sin(da), Math.cos(da))) < 0.06;
}
// Se le abre la línea con el rival (edita él, edita el otro, sale de detrás de algo): aunque ya le
// tuviera fichado, tarda un momento en reaccionar. true = ya puede disparar
export function sees(p, e, now) {
    if (p.isHuman) return true;
    const L = p._line;
    if (!L || L.id !== e.id || now - L.t > 450) {
        const r = 1 - Builds.stat(p, 'reflexes');
        // (le acaba de tener a la vista y le espera: solo volver a ponerle la mira, no reaccionar de cero)
        const back = L && L.id === e.id && now - L.t < 4000;
        const pre = p._pre && p._pre.id === e.id && now - p._pre.t < 500 && expected(p, e);   // (le esperaba justo ahí: ai/Prefire.js)
        if (p._pre && p._pre.id === e.id && globalThis.__bfDbg) { const D = globalThis.__bfDbg, k = pre ? 'PREFIRE sale por donde esperaba' : 'PREFIRE sale por otro sitio'; D[k] = (D[k] || 0) + 1; }
        p._line = { id: e.id, t: now, from: now, at: now + (pre && p._pre.n && now - (p.lastShotTime || 0) < 350 ? 0 : back ? 40 + r * 120 : 110 + r * 220) + Math.random() * 50 };
        return false;
    }
    L.t = now;
    return now >= L.at;
}
