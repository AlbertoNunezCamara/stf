// ===================== EMPAREJAMIENTO POR PUNTOS EN LOS OPEN =====================
// En un open las partidas salen en cuanto se llenan, por orden de llegada. Cuando muchos vuelven a la cola casi a la
// vez (una oleada: da para 2 partidas o más), se reparten por puntos: los de arriba juntos, los siguientes juntos...
// La oleada se ve venir: la gente cae sobre todo en las últimas zonas, así que con la hora a la que empezó cada partida
// y los que siguen dentro se calcula cuántos volverán en los próximos segundos (comingBack). Con una partida llena:
//   - si se espera juntar otra partida más antes del tope, la cola aguanta (HOLD_MS como mucho desde que se llenó; con 2 ya llenas, MORE_MS)
//   - si no, sale ya: con 2 partidas o más, repartidas por puntos; con una, como siempre
// Simulation.tryCreateMatch llama a pointsQueue() en cada paso. Vale igual en directo, en la simulación rápida y en la
// instantánea de la Carrera. Prueba y medidas: node nuevo_simulador/tests/points.mjs
import { World } from './World.js';
import { matchStorm } from './matchRules.js';

export const POINTS_QUEUE = {
    HOLD_MS: 40000,   // lo más que aguanta la cola una partida ya llena
    MORE_MS: 20000,   // y si ya da para LOBBIES partidas, lo más que se espera por juntar otra
    LOBBIES: 2,       // partidas que tiene que llenar la oleada
};

// Cuándo cae la gente: [parte de la tormenta que ha pasado, parte de los jugadores que ya han caído]. Medido con cientos
// de partidas (solos y dúos, normales y Reload): casi todos caen en el último tercio.
const FALLS = [[0, 0], [0.38, 0.05], [0.55, 0.11], [0.66, 0.2], [0.71, 0.28], [0.77, 0.42], [0.82, 0.6], [0.88, 0.76], [0.93, 0.87], [1, 1]];
function fallen(x) {
    if (x >= 1) return 1;
    const i = FALLS.findIndex(f => f[0] > x), [x0, y0] = FALLS[i - 1], [x1, y1] = FALLS[i];
    return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
}

// Open normal: ni finales, ni los formatos en los que los puntos no mandan o la cola tiene sus propias reglas
export const usesPoints = (sim) => sim.lobbyType === 'open' && !sim.elimination && !sim.winners && !sim.rebootMode;

const inPlay = (p) => p.alive || !!p.respawn;

// Jugadores (o dúos) que se espera que vuelvan a la cola en los próximos `ms`: de los que siguen en cada partida, los
// que suelen caer en ese rato según la hora de su tormenta
export function comingBack(sim, ms) {
    if (ms <= 0) return 0;
    const now = sim.elapsedMs(), full = matchStorm(World.worldConfig?.storm).reduce((s, p) => s + p.wait + p.close, 0);
    let n = sim.humanState === 'cooldown' && sim.humanRejoinAt - Date.now() <= ms ? 1 : 0;   // (el humano, tras caer)
    for (const m of sim.activeMatches) {
        if (m.phaseIndex === -1 || m.bornAt == null) continue;
        const age = now - m.bornAt, was = fallen(age / full), share = was >= 1 ? 1 : (fallen((age + ms) / full) - was) / (1 - was);
        const inside = m.participants.filter(inPlay);
        let units = inside.length;
        if (sim.isDuos) {
            const teamOf = sim._teamOf ||= new Map(sim.teams.flatMap(t => [[t.player1?.id, t], [t.player2?.id, t]]));
            units = new Set(inside.map(p => teamOf.get(p.id))).size;
        }
        n += units * share;
    }
    return n;
}

// Con una partida llena en la cola: ¿sale ya? Devuelve false si toca esperar. Al soltar una oleada deja la cola ordenada
// (una partida detrás de otra, de más a menos puntos) y las siguientes llamadas la van sacando.
export function pointsQueue(sim, size) {
    if (!usesPoints(sim)) return true;
    if (sim._wave > 0) { sim._wave--; return true; }
    const now = sim.elapsedMs(), Q = POINTS_QUEUE;
    if (sim.holdFrom == null) sim.holdFrom = now;
    const ready = Math.floor(sim.queue.length / size);
    let left = (ready >= Q.LOBBIES ? Q.MORE_MS : Q.HOLD_MS) - (now - sim.holdFrom);
    if (sim.maxTime > 0 && now + left >= sim.maxTime - 1000) left = 0;   // (al final del torneo no se arriesga una partida)
    if (left > 0) {
        const soon = Math.floor((sim.queue.length + comingBack(sim, left)) / size);
        if (soon > ready && soon >= Q.LOBBIES) return false;
    }
    sim.holdFrom = null;
    if (ready >= Q.LOBBIES) {
        // Los que sobran son los últimos en llegar, y quedan los primeros para la siguiente
        const go = sim.queue.slice(0, ready * size), rest = sim.queue.slice(ready * size);
        go.sort((a, b) => (b.totalPoints || 0) - (a.totalPoints || 0));
        sim.queue = [...go, ...rest];
        sim._wave = ready - 1;
        if (go[0].totalPoints) sim.logGlobal(`Oleada: ${ready} partidas emparejadas por puntos.`);
    }
    return true;
}
