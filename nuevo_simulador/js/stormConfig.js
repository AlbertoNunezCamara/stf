// Tormenta y Storm Surge editables (editor de mundo › Ajustes; mundo.json: "config").
//   config.storm: [{ wait, close, radius, dmg, moveDist? }]   (ms, ms, unidades de mapa —1 u. = 8 m—, vida/s)
//   config.surge: { caps: [jugadores por fase], lobby: tamaño del lobby para el que están pensados }
// Match.js copia la tormenta encima de la suya (applyStormEdits) y usa los caps en vez de los del torneo
// (se siguen adaptando a los jugadores reales de cada partida, como los del torneo).

// Fases de serie (= Match.js)
export const DEFAULT_STORM = [
    { wait: 35000, close: 0, radius: 44, dmg: 1 },
    { wait: 30000, close: 40000, radius: 32, dmg: 1 },
    { wait: 25000, close: 25000, radius: 20, dmg: 2 },
    { wait: 25000, close: 25000, radius: 12, dmg: 5 },
    { wait: 10000, close: 30000, radius: 6, dmg: 8 },
    { wait: 1, close: 35000, radius: 2, moveDist: 4, dmg: 10 },
    { wait: 1, close: 45000, radius: 0, moveDist: 4, dmg: 10 },
];
export const DEFAULT_SURGE = [16, 16, 14, 12, 10, 8, 4];

const FIELDS = ['wait', 'close', 'radius', 'dmg', 'moveDist'];

// Sobre la tormenta de la partida (misma cantidad de fases: cada fase lleva su sitio en el surge)
export function applyStormEdits(stormConfig, storm) {
    if (!Array.isArray(storm)) return stormConfig;
    stormConfig.forEach((ph, i) => {
        const e = storm[i];
        if (!e) return;
        for (const f of FIELDS) if (Number.isFinite(e[f])) ph[f] = Math.max(0, e[f]);
        if (ph.moveDist === 0) delete ph.moveDist;
    });
    return stormConfig;
}

// Caps equilibrados para un lobby de n jugadores con estas fases: cada fase deja pasar una parte de los
// jugadores según lo que queda de zona al acabarla (el radio, con una curva suave: al principio hay
// sitio de sobra, al final casi nada) y nunca sube de una fase a la siguiente.
export function balanceSurge(storm, n, duos = false) {
    const r0 = Math.max(1, storm[0]?.radius || 44), minCap = duos ? 4 : 2;
    let prev = n;
    return storm.map((ph, i) => {
        const frac = i === 0 ? 1 : Math.pow(Math.max(0, ph.radius) / r0, 0.75);   // (radius: a lo que cierra la fase)
        const cap = Math.max(minCap, Math.min(prev, Math.round(n * Math.max(frac, 0.12 / (i + 1)))));
        prev = cap;
        return cap;
    });
}
