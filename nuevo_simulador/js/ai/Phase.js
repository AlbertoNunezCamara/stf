// Fases de tormenta para la IA, con cualquier número de fases (el editor de mundo deja añadir y
// quitar; stormConfig.js). La IA razona en "etapas" de la tormenta de serie (0-6):
//   0 la primera · 1-3 zonas que cierran dentro (grande → pequeña) · 4 la del borde (50/50)
//   5 zonas que se mueven · 6 la última.
// stage(match) traduce la fase real a esa escala según su tipo (kind) y su tamaño, así que
// "a partir de la fase 4" quiere decir "zonas finales" aunque el mundo tenga 5 o 12 fases.
// Para lo que depende de la fase real (sus tiempos, la siguiente) se sigue usando phaseIndex.
import { phaseKind } from '../stormConfig.js';

function table(S) {
    const r0 = Math.max(1, (S[0] && S[0].radius) || 44);
    const out = [];
    let prev = 0;
    S.forEach((ph, j) => {
        const kind = phaseKind(ph, j);
        let raw;
        if (j === 0 || kind === 'start') raw = 0;
        else if (kind === 'edge') raw = 4;
        else if (kind === 'moving') raw = j === S.length - 1 ? 6 : 5;
        else {
            // (dentro: según lo que queda de zona, como las de serie 32 / 20 / 12 de 44)
            const r = Math.max(0, ph.radius || 0) / r0;
            raw = r > 0.6 ? 1 : r > 0.36 ? 2 : r > 0.2 ? 3 : 4;
        }
        // (la última siempre es zona final)
        if (j === S.length - 1 && j > 0) raw = Math.max(raw, 4);
        prev = j === 0 ? raw : Math.max(prev, raw);
        out.push(prev);
    });
    return out;
}

// Etapa de la fase i (por defecto, la actual). Antes de empezar (-1), -1
export function stage(match, i = match.phaseIndex) {
    const S = match.STORM_CONFIG;
    if (i == null || i < 0 || !S || !S.length) return i == null ? -1 : i;
    let c = match._aiStage;
    // (se recalcula al cambiar de fase: el editor puede cambiar las fases sin cambiar la lista)
    if (!c || c.S !== S || c.n !== S.length || c.pi !== match.phaseIndex) c = match._aiStage = { S, n: S.length, pi: match.phaseIndex, t: table(S) };
    return c.t[Math.min(i, c.t.length - 1)];
}

// Ms que quedan de loteo tranquilo: hasta que empieza a cerrar la última de las zonas grandes (etapa 1). Con
// zonas cortas son varias fases; con la de serie, la espera de la fase 1. 0: ya toca rotar
export function lootLeft(match, now = Date.now()) {
    const S = match.STORM_CONFIG, i = match.phaseIndex;
    if (!S || !S.length || i == null || i < 0) return Infinity;
    if (stage(match) > 1) return 0;
    let last = i;
    while (last + 1 < S.length && stage(match, last + 1) <= 1) last++;
    const el = now - (match.lastPhaseChange || now), closing = match.phaseState === 'CLOSING', C = S[i];
    if (i === last) return closing || stage(match) < 1 ? 0 : Math.max(0, (C.wait || 0) - el);
    let ms = closing ? Math.max(0, (C.close || 0) - el) : Math.max(0, (C.wait || 0) - el) + (C.close || 0);
    for (let k = i + 1; k < last; k++) ms += (S[k].wait || 0) + (S[k].close || 0);
    return ms + (S[last].wait || 0);
}

// ¿La zona actual se mueve? (por su tipo, no por su número)
// ¿Queda sitio para todos? Mientras la zona aún no es de un puñado de casillas, cruzarse con alguien es para pasar de
// largo; desde ahí ya solo hay sitio peleando
export const roomy = (match) => { const k = stage(match); return k <= 4 || (k === 5 && match.storm.radius > 2.6); };
export function isMoving(match, i = match.phaseIndex) {
    const S = match.STORM_CONFIG;
    if (!S || i == null || i < 0 || i >= S.length) return false;
    return phaseKind(S[i], i) === 'moving';
}
