// Reglas de partida compartidas por todos los modos (Jugar, torneo, carrera, online): las fases de la
// tormenta y los límites del storm surge salen de aquí, no de Match.js. Lo que cambia por mundo viene
// de World.worldConfig (editor de mundo: "storm" y "surge"); lo demás son los valores de serie.
// Sin cambios de comportamiento respecto a la versión anterior de Match.js.

import { buildStorm, surgePct, surgeCaps } from './stormConfig.js';

// Fases de serie, sin 'kind' (buildStorm lo asigna). Fase 0 = bus/loot, 4 = zona 50/50, 5-6 = móviles.
// moveDist: lo que se desplaza el centro (u. de mapa, fijo: 1 u. = 8 m)
export const BASE_STORM = [
    { wait: 35000, close: 0, radius: 44, dmg: 1 },     // Fase 0 (Bus/Loot)
    { wait: 30000, close: 40000, radius: 32, dmg: 1 }, // Fase 1
    { wait: 25000, close: 25000, radius: 20, dmg: 2 }, // Fase 2
    { wait: 25000, close: 25000, radius: 12, dmg: 5 }, // Fase 3
    { wait: 10000, close: 30000, radius: 6, dmg: 8 },  // Fase 4 (50/50 Zone)
    { wait: 1, close: 35000, radius: 2, moveDist: 4, dmg: 10 }, // Fase 5 (Moving)
    { wait: 1, close: 45000, radius: 0, moveDist: 4, dmg: 10 }  // Fase 6 (Final)
];

// Fases de tormenta de una partida: las del editor de mundo si las hay (worldStorm = World.worldConfig?.storm)
// El autocar sale de más atrás (bus.js): la primera fase dura eso más, para no quitar tiempo de lootear
export const BUS_LEAD_MS = 4000;
export function matchStorm(worldStorm) {
    const S = buildStorm(BASE_STORM, worldStorm);
    S[0].wait += BUS_LEAD_MS;
    return S;
}

// Storm surge: los valores del lobby de 100 (su primer valor = tamaño del lobby: 16, 20 o 100).
// Se adaptan a los jugadores REALES de la partida (lobbies de 24-96 del slider, colas que se quedan
// cortas, modo Jugar…): por debajo del tamaño nominal se escala en proporción; por encima, la curva
// se va acercando a la del lobby de 100 (que baja más despacio al principio y más fuerte al final).
const SURGE_PROFILE_100 = [1, 0.9, 0.65, 0.45, 0.28, 0.16, 0.08];
export function scaleSurgeLimits(base, n, duos) {
    const nominal = base[0] || n;
    if (!n || n === nominal) return base.slice();
    const t = n > nominal ? Math.min(1, (n - nominal) / Math.max(1, 100 - nominal)) : 0;
    const minCap = duos ? 4 : 2;
    let prev = n;
    return base.map((v, i) => {
        const frac = (v / nominal) * (1 - t) + (SURGE_PROFILE_100[i] ?? SURGE_PROFILE_100[6]) * t;
        const cap = Math.max(minCap, Math.min(prev, Math.round(frac * n)));
        prev = cap;
        return cap;
    });
}

// Límites de surge de una partida con n jugadores: los porcentajes del editor de mundo si los hay
// (worldSurge = World.worldConfig?.surge, nPhases = nº de fases de la tormenta); si no, los caps del torneo
// (scoring.surge) adaptados a n.
export function matchSurgeLimits(scoring, n, duos, nPhases, worldSurge) {
    const edPct = surgePct(worldSurge, nPhases);
    return edPct
        ? surgeCaps(edPct, n, duos)
        : scaleSurgeLimits(scoring.surge || [16, 16, 14, 12, 10, 8, 4], n, duos);
}
