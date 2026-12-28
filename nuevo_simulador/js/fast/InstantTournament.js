// ===================== TORNEO AL INSTANTE =====================
// El torneo de siempre (Simulation: cola, lobbies, tiempo, puntuación, eliminaciones, reboot, cambios de
// spot...) pero cada partida la juega quickMatch.js: sin mapa 3D ni pantalla, en un par de milisegundos.
// Las partidas duran lo que tienen que durar en el reloj del torneo, así que en un open cada uno juega las
// que le da tiempo, como en directo. Lo usa la Carrera al avanzar días por el calendario.
import { FastSimulation } from './FastTournament.js';
import { quickLog } from './quickLog.js';
import { World } from '../World.js';

const TICK = 50;

export class InstantSimulation extends FastSimulation {
    _send(m) {
        m._log.push(...quickLog({
            id: m.id, players: m._players, teams: m._teams, bounty: m.bounty, elimPerGame: m.elimPerGame,
            scoring: this.scoring, reload: !!this.reload, world: World.worldConfig, from: this.vt,
        }));
        m._at = Infinity;
    }

    // Como en la simulación rápida, pero saltando de un suceso al siguiente
    _advance() {
        let idle = 0;
        while (!this._completed) {
            let next = this.vt + TICK;
            if (!this._busy && !this.isWaitingForMatch) {
                let t = Infinity;
                for (const m of this._playing) if (m._log[0].at < t) t = m._log[0].at;
                if (this.holdFrom != null) t = Math.min(t, this.vt + 500);   // (la cola aguanta para repartir por puntos: pointsQueue.js)
                next = Math.max(next, t === Infinity ? this.vt + 1000 : t);
            }
            this.vt = next;
            const n = this.matchIdCounter, q = this.queue.length;
            this.tryCreateMatch(this.elapsedMs());
            this._apply(true);
            this.checkCompleted(this.elapsedMs());
            this._busy = n !== this.matchIdCounter || q !== this.queue.length;
            idle = this._playing.length ? 0 : idle + 1;
            if (idle > 20000) throw new Error('El torneo no puede seguir: no hay partidas en juego');
        }
    }

    // Juega el torneo entero y devuelve la Simulation terminada
    play(maxMinutes) {
        this.noWorld = true;
        this.maxTime = maxMinutes * 60000;
        this._begin();
        this._advance();
        return this;
    }
}
