// Fábrica única de partidas: Jugar (local), torneo (Simulation), carrera y el invitado online
// crean la partida por aquí, para que todos los modos reciban los mismos argumentos y las mismas
// reglas (tormenta y surge: ver matchRules.js). Sin cambios de comportamiento: solo reordena la llamada.

import { Match } from './Match.js';

// opts: { id, players, allPlayers, scoring, onReturnToQueue, rebootMode, teams, reload }
//   players      → jugadores de la partida (lobby)
//   allPlayers   → todos los del torneo (ranking al inicio)
//   onReturnToQueue → callback(entity, info) al volver a cola (torneo); en Jugar/online: () => {}
//   teams        → equipos (Duos) o null
//   reload       → modo Reload: se reaparece al morir (Reload.js). No confundir con rebootMode, que es quien
//                  gana una partida ya no vuelve a la cola
export function createMatch(opts) {
    return new Match(
        opts.id,
        opts.players,
        opts.allPlayers,
        opts.scoring,
        opts.onReturnToQueue ?? (() => { }),
        opts.rebootMode ?? false,
        opts.teams ?? null,
        opts.reload ?? false,
    );
}
