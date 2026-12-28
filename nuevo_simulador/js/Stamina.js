// ===================== ESTAMINA Y VELOCIDADES =====================
// Las mismas para el jugador (play/Human.js) y los bots (MatchPlayer.getSpeed). Esprintar gasta la barra; al dejar de
// hacerlo espera un momento y se rellena. Vacía del todo, no se esprinta hasta recuperar RESTART.
// Medidas de Fortnite: corriendo 5,48 m/s, esprintando 7,39 m/s, 6,67 s de sprint y 6,22 s para recuperarse. El salto
// esprintando no está publicado: aquí, un 15 % más de impulso (un tercio más alto).
// En unidades de mapa por segundo (×8 = m/s).
export const RUN = 5.48 / 8, SPRINT = 7.39 / 8;
export const MAX = 100, JUMP_K = 1.15;
const DRAIN = MAX / 6.67, DELAY = 1.22, REGEN = MAX / 5, RESTART = 20;   // por segundo · s

export const left = (p) => p.stamina ?? MAX;
export function reset(p) { p.stamina = MAX; p._stWait = 0; p._spent = p._saving = false; }
// ¿Puede esprintar? keep: lo que un bot se guarda por si luego le hace falta (hasta que la tiene casi llena no vuelve)
export function ready(p, keep = 0) {
    if (p._spent) return false;
    if (keep) {
        if (left(p) <= keep) p._saving = true;
        else if (left(p) >= 85) p._saving = false;
        if (p._saving) return false;
    }
    return left(p) > 0;
}
export function tick(p, sprinting, dt) {
    if (sprinting) {
        p.stamina = Math.max(0, left(p) - DRAIN * dt);
        p._stWait = DELAY;
        if (!p.stamina) p._spent = true;
    } else if (left(p) < MAX) {
        if (p._stWait > 0) { p._stWait -= dt; return; }
        p.stamina = Math.min(MAX, left(p) + REGEN * dt);
        if (p.stamina >= RESTART) p._spent = false;
    }
}
