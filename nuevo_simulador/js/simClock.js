// ===================== RELOJ DEL TORNEO =====================
// El motor (Match, IA, construcciones, visores) mira la hora con Date.now(). Para ver un torneo más rápido
// se adelanta ese reloj de 50 en 50 ms, los mismos pasos que a velocidad normal: las partidas no notan la
// diferencia. A velocidad ×1 no se toca nada. Nunca va hacia atrás: al volver a ×1 sigue desde donde iba.
const real = Date.now.bind(Date);
let offset = 0;        // lo que va adelantado respecto al reloj del ordenador
let held = null;       // hora fija (mientras corre un paso, o entre pasos a cámara rápida)

const install = () => { if (Date.now !== now) Date.now = now; };
const now = () => held !== null ? held : real() + offset;

// Fija la hora del torneo en t
export function hold(t) { install(); held = t; }
// Lo que va adelantado (para que un hilo que lleve una partida tenga la misma hora)
export const ahead = () => offset;
// Deja correr el reloj otra vez, desde la hora en la que estaba
export function release() { if (held === null) return; offset = Math.max(offset, held - real()); held = null; }
