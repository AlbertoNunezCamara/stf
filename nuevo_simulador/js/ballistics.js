// ===================== DAÑO DE LAS ARMAS EN EL MUNDO 3D =====================
// Las mismas reglas para el jugador (play/Human.js, que lanza cada bala) y para los bots (Match.worldShot, que
// deciden si aciertan con su puntería y aquí se cuenta lo que da ese tiro).

import { WEAPONS } from './constants_utils.js';

// Cargadores: balas y lo que se tarda en recargar (ms). shell: cartucho a cartucho (reload es lo de cada uno) y se
// puede cortar con los que lleve metidos
export const MAGS = { RIFLE: { size: 30, reload: 2300 }, SHOTGUN: { size: 5, reload: 420, shell: true }, PISTOL: { size: 5, reload: 2200 } };

// Daño del fusil según la distancia (m): entero hasta 40 m, 60 % a 120 m, 30 % a 400 m y de ahí
// no baja (llega a cualquier distancia, pero de lejos hace poco)
export function rifleFalloff(m) {
    if (m <= 40) return 1;
    if (m <= 120) return 1 - (m - 40) / 80 * 0.4;
    return Math.max(0.3, 0.6 - (m - 120) / 280 * 0.3);
}

// Pistola: entera hasta 75 m y de ahí baja poco a poco, hasta el 90 % a 275 m (su alcance)
export const PISTOL_M = 275;
export const pistolFalloff = (m) => 1 - 0.1 * Math.max(0, Math.min(1, (m - 75) / (PISTOL_M - 75)));
// Cuándo disparó p por última vez, para la espera entre tiros. Cada arma lleva la suya (p._shotAt), así que ir a otra y
// volver no acorta la de la pistola (1,5 tiros por segundo). Los bots usan para fusil y escopeta la del último tiro, sea de lo que
// sea (lastShotTime), salvo que fuera de pistola: su espera no tiene por qué frenar a las demás
export const lastShot = (p, type) => {
    const at = p._shotAt || {};
    return (p.isHuman || type === 'PISTOL' || (at.PISTOL && at.PISTOL === p.lastShotTime) ? at[type] : p.lastShotTime) || 0;
};
// En ráfaga, lo que un tiro del fusil sale tarde (los bots miran cada 50 ms; el jugador, en cada imagen) se le descuenta al
// siguiente: así jugador y bots disparan igual de rápido de media. La pistola no: su espera es un mínimo
const late = (p, type, last) => type === 'RIFLE' && p._shotAt && p._shotAt.RIFLE === last ? p._late || 0 : 0;
export const cooling = (p, type, rate, now) => { const last = lastShot(p, type); return now - last < 1000 / rate - late(p, type, last); };
export const shotDone = (p, type, now) => {
    const at = p._shotAt || (p._shotAt = {});
    if (type === 'RIFLE') {
        const over = now - (at.RIFLE || 0) - 1000 / WEAPONS.RIFLE.fireRate + (p._late || 0);
        p._late = over > 0 && over <= 50 ? over : 0;
    }
    at[type] = now;
};
// Grados del cono de la pistola: quieto, el suyo (WEAPONS.PISTOL.spread), apuntando o sin apuntar
export const pistolSpread = (base, { moving, air, crouch }) => (crouch && !air ? 0.75 : 1) * (base + (moving ? 0.2 : 0) + (air ? 1 : 0));

// Perdigones de la escopeta: siempre el mismo dibujo (uno en el centro, 3 alrededor y 6 por fuera),
// así el daño depende de la puntería. [ángulo, fracción del radio de la dispersión]
export const PELLETS = [[0, 0],
    ...[90, 210, 330].map(a => [a * Math.PI / 180, 0.5]),
    ...[0, 60, 120, 180, 240, 300].map(a => [a * Math.PI / 180, 0.84])];
export const SHOTGUN_M = 22;     // alcance (m)
// Grados del cono de la escopeta
export const shotgunSpread = ({ ads, moving, air, crouch }) => (crouch && !air ? 0.75 : 1) * ((ads ? 1.45 : 1.9) + (moving ? 0.4 : 0) + (air ? 0.65 : 0));
// Daño de cada perdigón a m metros
export const pelletDamage = (dmg, m) => dmg / PELLETS.length * 1.15 * Math.max(0.2, 1.1 - m / SHOTGUN_M * 0.9);

// El cuerpo al que se dispara (m, con los pies en 0; personajes de 1,85 m hasta la coronilla): centro y radio de la
// cabeza, alto y radio del tronco; agachado (Low) y derribado (Down)
export const BODY = { head: 1.65, headLow: 1.09, headDown: 0.4, headR: 0.315, top: 1.4, topLow: 0.96, topDown: 0.69, r: 0.43, rDown: 0.76,
    eye: 1.52, chest: 1.24, chestLow: 0.86, chestDown: 0.48 };   // (desde dónde mira y a dónde apunta un bot: de pie, agachado y derribado)

// Tiro de escopeta de un bot que lleva la mira al cuerpo (o a la cabeza): cuántos perdigones entran, con las
// medidas del cuerpo que usa el jugador al disparar (Human.castRay). skill 0..1: lo centrada que va la mira ·
// seen 0..1: cuánto cuerpo se ve · low: agachado. Devuelve { body, head } (siempre alguno: el fallo ya se ha contado antes)
export function pelletsOn(m, spread, skill, aimHead, seen = 1, low = false) {
    const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) * 2;
    const sd = (0.3 - 0.2 * skill) * (0.5 + m / SHOTGUN_M), headY = low ? BODY.headLow : BODY.head, top = low ? BODY.topLow : BODY.top;
    const cx = gauss() * sd, cy = (aimHead ? headY : low ? 0.62 : 1) + gauss() * sd, R = Math.tan(spread * Math.PI / 180) * m;
    let body = 0, head = 0;
    for (const [a, k] of PELLETS) {
        const x = cx + Math.cos(a) * k * R, y = cy + Math.sin(a) * k * R;
        if (Math.hypot(x, y - headY) < BODY.headR) head++;
        else if (Math.abs(x) < BODY.r && y > 0.05 && y < top && Math.random() < seen) body++;
    }
    if (!body && !head) body = 1;
    if (!aimHead) { body += head; head = 0; }      // (a la cabeza solo cuenta si apuntaba ahí: lo decide su puntería)
    return { body, head };
}
