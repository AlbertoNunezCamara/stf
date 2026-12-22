// =============================================================================
// Landing.js — cómo cae cada bot desde el dirigible
// -----------------------------------------------------------------------------
// Caer bien es saltar en el punto justo, ir plano solo lo imprescindible, picar y abrir el ala delta
// lo más tarde posible (se abre sola a GLIDER_AT m del suelo). El que no se lo ha preparado
// salta antes o después de tiempo, va plano de más y llega alto encima de su sitio, abre el ala pronto
// (y a veces no se acuerda de guardarla) y cae al lado.
// Depende sobre todo de preparation y algo de movement. La física es la del jugador (Human.dropStep),
// con sus mismas velocidades: aquí solo se decide.
// =============================================================================
import * as Builds from '../Builds.js';
import { World } from '../World.js';
import { BUS_ALT, GLIDER_AT, FALL } from '../play/Human.js';

const S = 8;                       // m por unidad de mapa
const TICKS = 20;                  // el dirigible avanza bus.speed por tick de 50 ms
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;   // -1..1, casi siempre cerca de 0

export function skill(p) {
    return clamp(Builds.stat(p, 'preparation') * 0.75 + Builds.stat(p, 'movement') * 0.25);
}

// Segundos de caída hasta un sitio a D m en horizontal, haciéndolo bien (plano lo justo y picar)
function fallTime(D) {
    const h = BUS_ALT - GLIDER_AT, dive = h / FALL.DIVE_V;
    const near = dive * FALL.DIVE_H + GLIDER_AT / FALL.GLIDE_V * FALL.GLIDE_H * 0.7;
    const flat = Math.max(0, D - near) / (FALL.SKY_H - FALL.SKY_V / FALL.DIVE_V * FALL.DIVE_H);
    return flat + Math.max(0, h - flat * FALL.SKY_V) / FALL.DIVE_V + GLIDER_AT / FALL.GLIDE_V;
}

// Una vez, en el dirigible: cuándo salta y qué fallos va a tener
export function plan(match, p) {
    const bus = match.bus, s = skill(p), bad = 1 - s;
    const bx = bus.endX - bus.startX, by = bus.endY - bus.startY;
    let best = p.jumpProgress, bt = Infinity;
    for (let q = 0.1; q <= 0.9; q += 0.01) {
        const D = Math.hypot(bus.startX + bx * q - p.finalTargetX, bus.startY + by * q - p.finalTargetY) * S;
        const t = q / (bus.speed * TICKS) + fallTime(D);
        if (t < bt) { bt = t; best = q; }
    }
    if (p.jumpProgress > 0) p.jumpProgress = clamp(best + gauss() * bad * 0.22, 0.1, 0.92);
    // Abrir el ala antes de tiempo: los malos, muchas veces y muy arriba
    const early = Math.random() < bad * 1.1;
    const a = Math.random() * Math.PI * 2, miss = Math.abs(gauss()) * bad;
    p._land = {
        x: 0, y: 0,
        dive: clamp(1 - bad * (0.3 + Math.random() * 0.7), 0.2, 1),      // <1: sigue plano cuando ya tocaba picar
        openAt: early ? GLIDER_AT + 15 + Math.random() * 110 * bad : 0,
        closeIn: Math.random() < 0.2 + s * 0.7 ? 1200 + bad * 2500 : Infinity, openT: 0,   // se da cuenta y la guarda (o no)
        ox: Math.cos(a) * miss * 5, oy: Math.sin(a) * miss * 5,          // apunta mal desde arriba...
        fixAt: GLIDER_AT * 0.5 + s * 200,                                // ...y lo corrige a esta altura
        off: miss * 1.4, a,                                              // lo que se queda sin corregir (unidades)
    };
}

// Cada tick en el aire, antes de Human.dropStep: hacia dónde va y si lleva el ala abierta
export function steer(p, now) {
    const L = p._land;
    if (!L) return;
    const g = World.ready ? World.heightAt(p.x, p.y) : 0, h = p.airZ - g;
    let x = p.finalTargetX + Math.cos(L.a) * L.off, y = p.finalTargetY + Math.sin(L.a) * L.off;
    if (h > L.fixAt) { x += L.ox; y += L.oy; }
    L.x = clamp(x, 1, 99); L.y = clamp(y, 1, 99);
    if (L.openAt && h < L.openAt) {
        if (!L.openT) L.openT = now;
        p.wantGlider = now - L.openT < L.closeIn;
    }
}
