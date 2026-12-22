// ===================== MANOS =====================
// Nadie hace dos cosas a la vez: editar, construir y disparar se hacen con las mismas manos. Aquí está
// lo que tarda un bot en pasar de una a otra, igual que el jugador (play/Human.js, EQUIP_MS): al dejar
// de construir o de editar hay que volver a sacar el arma antes de poder disparar. Los muy buenos
// encadenan casi sin pausa, pero nunca al instante.
//
// Estado: p._handsAt (última edición o pieza), p._handsN (piezas seguidas sin disparar), p._line = { id, t, at }
// (desde cuándo le tiene a la vista)

import * as Builds from '../Builds.js';

const EQUIP = { RIFLE: 250, SHOTGUN: 350 };          // (los mismos que el jugador)
const slow = (p) => 1 - (Builds.stat(p, 'build') * 0.5 + Builds.stat(p, 'reflexes') * 0.5);

// Acaba de editar o de colocar una pieza
export function used(p, now) {
    if (p.isHuman) return;
    p._handsN = now - (p._handsAt || 0) < 700 && (p.lastShotTime || 0) < (p._handsAt || 0) ? (p._handsN || 0) + 1 : 1;
    p._handsAt = now;
}
// Lleva dos piezas seguidas y el rival le sigue teniendo a tiro: para de construir y saca el arma. Sin
// esto, cada pieza volvía a empezar la espera y, encadenándolas, no llegaba a disparar nunca
const drawing = (p, now) => (p._handsN || 0) >= 2 && now - (p._handsAt || 0) < 700 && !!p.shootTarget && !!p._line
    && p._line.id === p.shootTarget.id && now - p._line.t < 120 && !p._ninety;

// ¿Tiene ya el arma en la mano para disparar?
export function armed(p, type, now) {
    return p.isHuman || now - (p._handsAt || 0) >= (EQUIP[type] || 250) + slow(p) * 180;
}
// Del disparo a la primera pieza o a empezar a editar
export function free(p, now) { return p.isHuman || (!drawing(p, now) && now - (p.lastShotTime || 0) >= 90 + slow(p) * 160); }
// Lo que le queda para poder empezar a editar (tras disparar o colocar una pieza)
export function editWait(p, now) {
    const s = slow(p);
    return Math.max(0, 90 + s * 160 - (now - (p.lastShotTime || 0)), 70 + s * 130 - (now - (p._handsAt || 0)));
}
// Se le abre la línea con el rival (edita él, edita el otro, sale de detrás de algo): aunque ya le
// tuviera fichado, tarda un momento en reaccionar. true = ya puede disparar
export function sees(p, e, now) {
    if (p.isHuman) return true;
    const L = p._line;
    if (!L || L.id !== e.id || now - L.t > 450) {
        const r = 1 - Builds.stat(p, 'reflexes');
        // (le acaba de tener a la vista y le espera: solo volver a ponerle la mira, no reaccionar de cero)
        const back = L && L.id === e.id && now - L.t < 2500;
        p._line = { id: e.id, t: now, at: now + (back ? 40 + r * 120 : 110 + r * 220) + Math.random() * 50 };
        return false;
    }
    L.t = now;
    return now >= L.at;
}
