// ===================== BRUMA DE BOLSILLO =====================
// Con ella en la mano, un clic: gasta un uso y te hace invisible ITEMS.CLOAK.duration ms para los rivales (jugadores y
// bots). Se acaba antes si disparas, si haces daño o si te dan. Se puede cambiar de arma, construir, curarse y abrir cofres.
// La tormenta y las caídas no la quitan, y los pasos se siguen oyendo.
// Lo único que se guarda es cuándo se usó (p.cloakAt): lo demás sale de lo que ya se sabe del jugador, así que va igual en
// los hilos, en red y en las partidas guardadas.
import { ITEMS } from './constants_utils.js';

const SLOTS = ['rifle', 'shotgun', 'slot3', 'slot4', 'slot5'];

// ms de invisibilidad que le quedan (0: se le ve)
export function left(p, now = Date.now()) {
    const t = p.cloakAt;
    if (!t || !p.alive || p.isKnocked || (p.lastShotTime || 0) >= t || (p.lastAttackerTime || 0) >= t) return 0;
    return Math.max(0, t + ITEMS.CLOAK.duration - now);
}
// ¿Es p invisible para o? (él y sus compañeros sí lo ven)
export const hides = (p, o, now = Date.now()) => !!p.cloakAt && p !== o && !(p.team != null && o.team === p.team) && left(p, now) > 0;
export const reveal = (p) => { p.cloakAt = 0; };

// Hueco en el que la lleva (el de la mano primero), o null
export const slotOf = (p) => [p.held, ...SLOTS].find(s => p.inventory && p.inventory[s] && p.inventory[s].key === 'CLOAK' && p.inventory[s].count > 0) || null;
export function canUse(p, now = Date.now()) {
    return !!p.alive && !p.isKnocked && !p.inBus && !p.isFlying && !p.isShockwaving && !p.isHealing && !p.isOpeningChest && p.carrying == null
        && !left(p, now) && !!slotOf(p);
}
// La usa (jugador y bots). Los bots la sacan y luego vuelven a sacar el arma: para disparar cuenta como cualquier cambio
export function use(p, now = Date.now()) {
    if (!canUse(p, now)) return false;
    const s = slotOf(p), it = p.inventory[s];
    if (--it.count <= 0) p.inventory[s] = null;
    p.cloakAt = now;
    p.cloaksUsed = (p.cloaksUsed || 0) + 1;
    if (!p.isHuman) p._handsAt = now;
    return true;
}
