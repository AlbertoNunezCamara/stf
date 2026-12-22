// ===================== MANOS =====================
// Nadie hace dos cosas a la vez: editar, construir y disparar se hacen con las mismas manos. Aquí está
// lo que tarda un bot en pasar de una a otra, igual que el jugador (play/Human.js, EQUIP_MS): al dejar
// de construir o de editar hay que volver a sacar el arma antes de poder disparar. Los muy buenos
// encadenan casi sin pausa, pero nunca al instante.
//
// Estado: p._handsAt (última edición o pieza), p._line = { id, t, at } (desde cuándo le tiene a la vista)

import * as Builds from '../Builds.js';

const EQUIP = { RIFLE: 250, SHOTGUN: 350 };          // (los mismos que el jugador)
const slow = (p) => 1 - (Builds.stat(p, 'build') * 0.5 + Builds.stat(p, 'reflexes') * 0.5);

// Acaba de editar o de colocar una pieza
export function used(p, now) { if (!p.isHuman) p._handsAt = now; }

// ¿Tiene ya el arma en la mano para disparar?
export function armed(p, type, now) {
    return p.isHuman || now - (p._handsAt || 0) >= (EQUIP[type] || 250) + slow(p) * 180;
}
// Del disparo a la primera pieza o a empezar a editar
export function free(p, now) { return p.isHuman || now - (p.lastShotTime || 0) >= 90 + slow(p) * 160; }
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
        p._line = { id: e.id, t: now, at: now + 110 + r * 220 + Math.random() * 50 };
        return false;
    }
    L.t = now;
    return now >= L.at;
}
