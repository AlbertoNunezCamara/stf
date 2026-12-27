// ===================== LO QUE SE VE DEL BLANCO =====================
// Un tiro no es una moneda al aire: depende de cuánto cuerpo enseña el otro y de si está quieto.
//  · Parado y sin nada delante: el tiro entra (fallarlo es muy raro, hasta para uno flojo).
//  · Asomado: cuenta la parte del cuerpo que se ve de verdad desde donde está el tirador, con las
//    construcciones, ventanas editadas, troncos, coches y paredes que haya en medio. El que sale bien, enseñando
//    medio cuerpo mientras ve al otro entero, tiene ventaja de verdad.
//  · Moviéndose: manda la mira (ai/Aim.js), y a cuerpo descubierto se le da bastante más que tapado.
import { World } from '../World.js';
import * as Builds from '../Builds.js';
import { shotBlocked } from '../ShotLine.js';
import { BODY } from '../ballistics.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
// Puntos del cuerpo: altura (m, de pie), a un lado (m) y cuánto cuentan
const POINTS = [[1.62, 0, 0.15], [1.19, 0.29, 0.18], [1.19, 0, 0.14], [1.19, -0.29, 0.18], [0.71, 0.24, 0.12], [0.71, -0.24, 0.12], [0.29, 0, 0.11]];
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);

// { f: parte del cuerpo de b que ve a (0..1), head: ¿le ve la cabeza? }
export function seen(match, a, b, now) {
    const za = zOf(a) + BODY.eye, zb = zOf(b), low = b.crouch || b.crouched || b._slide || b.sliding ? 0.65 : 1;
    const d = Math.hypot(b.x - a.x, b.y - a.y) || 1, sx = -(b.y - a.y) / d / 8, sy = (b.x - a.x) / d / 8;
    let f = 0, head = false;
    for (const [h, side, w] of POINTS) {
        const x = b.x + sx * side, y = b.y + sy * side, z = zb + h * low;
        if (Builds.segmentHit(match, a.x, a.y, za, x, y, z, now, null, false, true) || shotBlocked(World, a.x, a.y, za, x, y, z)) continue;
        f += w;
        if (h > 1.5) head = true;
    }
    return { f: f > 0.84 ? 1 : f, head };       // (que no se le vean los pies no es estar tapado)
}

// Lo asentada que tiene la mira en un blanco parado: 0 (se mueve, o acaba de pararse) .. 1
const SETTLE = (tr) => 0.35 - 0.23 * tr;         // s
export const still = (a, b, tr) => { const s = a._aim; return s && s.id === b.id ? clamp((s.q || 0) / SETTLE(tr)) : 0; };
// Cada tick: desde cuándo no se desplaza cada uno (empujar contra una pared también es estar parado)
export function tick(list, now) {
    for (const p of list) {
        const s = p._stand;
        if (!s) p._stand = { x: p.x, y: p.y, t: now, at: now };
        else {
            if (p.airborne || Math.hypot(p.x - s.x, p.y - s.y) > 0.12 * Math.max(0.05, (now - s.at) / 1000)) s.t = now;
            s.x = p.x; s.y = p.y; s.at = now;
        }
    }
}
// Está parado y aún no tiene la mira encima: espera esas décimas en vez de regalar el tiro
export const settling = (b, q, now) => q < 1 && !!b._stand && now - b._stand.t > 100;

// Probabilidad de acertar. aim: la de la mira (blanco en movimiento) · f: lo que se le ve · q: still · r: distancia / alcance
// steady: 0..1, lo estable que está el tirador (corriendo o en el aire, menos)
export function chance(aim, f, q, r, tr, steady) {
    const o = aim / (1 - aim) * 1.05 * Math.pow(f, 1.7), moving = o / (1 + o);
    if (!(f > 0)) return 0;                      // (tapado del todo: ni de casualidad)
    const part = (1 - Math.pow(1 - f, 1.5) * (1 - 0.25 * tr * (1 - r))) * Math.min(1, f / 0.3);
    const quiet = (0.985 - 0.06 * r * (1 - tr)) * part * (0.92 + 0.08 * steady);
    return moving + Math.max(0, quiet - moving) * q;
}
