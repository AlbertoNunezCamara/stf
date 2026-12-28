// ===================== PARTIDAS LIGERAS DE UN TORNEO EN DIRECTO =====================
// En un ordenador con pocos núcleos los hilos no dan para jugar a su hora todas las partidas que nadie ve, y le
// quitaban el sitio al juego. Las que no caben (LiveThreads.fits) las juega el modelo rápido (quickMatch.js, el de
// la Carrera, calibrado con el motor real) en un par de milisegundos, y aquí se van apuntando sus bajas, puestos y
// puntos a la hora a la que pasan. No tienen mapa: mientras duran no se pueden abrir; al acabar, sí (clasificación).
import { matchJson, rehydrateMatch } from '../matchState.js';
import { quickLog } from './quickLog.js';
import { World } from '../World.js';

const NOBODY = { n: 0 };
const HEAVY = ['builds', 'chests', 'floorLoot', 'bullets', 'noises'];

export class QuickLive {
    // full: la partida normal recién creada (o la del guardado, con lo que le quedaba: left)
    constructor(sim, full, left = null) {
        this._sim = sim; this._full = full; this._quick = true; this._thin = true;
        for (const k of ['id', 'phaseIndex', 'phaseState', 'bornAt', 'elimFinal', 'elimPerGame', 'bounty', 'winsLeft', 'scoring', 'teamsInMatch', 'participants', 'alivePlayers', 'deadPlayers']) this[k] = full[k];
        if (left) { this._from = left.from; this._log = left.log; } else {
            // (con la pantalla de carga de los torneos, empieza cuando se quita)
            this._from = full.lastUpdateTime + (full.loading || 0);
            this._log = quickLog({
                id: full.id, players: full.participants.map(p => p.globalPlayer), teams: full.teamsInMatch || null, bounty: full.bounty, elimPerGame: full.elimPerGame,
                scoring: sim.scoring, reload: !!sim.reload, world: World.worldConfig, from: this._from,
            });
        }
    }
    hasHumanPlayer() { return false; }
    shiftTime(d) { if (d) { this._from += d; for (const r of this._log) r.at += d; } }

    update() {
        const s = this._sim, now = Date.now(), T = s.threads;
        if (!T || this.phaseIndex === -1) return;
        while (this._log.length && this._log[0].at <= now) {
            const r = this._log.shift();
            const on = r.alive && new Set(r.alive), by = new Map();
            for (const k of r.kills || []) by.set(k.killerId, (by.get(k.killerId) || 0) + 1);
            for (const p of this.participants) { if (on) p.alive = on.has(p.id); if (by.has(p.id)) p.kills = (p.kills || 0) + by.get(p.id); }
            this.sort();
            if (r.end) { this.phaseIndex = -1; r.json = this.text(); }
            T.record(NOBODY, { id: this.id, ...r, st: [], ph: this.phaseIndex, ps: this.phaseState });
            if (r.end) return;
        }
        // Fase de la tormenta que toca (para la lista)
        const S = this._full.STORM_CONFIG;
        let t = now - this._from, i = 0;
        while (i < S.length - 1 && t >= S[i].wait + S[i].close) { t -= S[i].wait + S[i].close; i++; }
        this.phaseIndex = i; this.phaseState = t < S[i].wait ? 'WAITING' : 'CLOSING';
    }
    sort() {
        const f = this._full;
        this.alivePlayers = f.alivePlayers = this.participants.filter(p => p.alive);
        this.deadPlayers = f.deadPlayers = this.participants.filter(p => !p.alive);
    }

    // Para guardar el torneo: la partida normal sin lo que pesa, y lo que falta por pasar
    text() {
        const f = this._full;
        for (const k of HEAVY) if (Array.isArray(f[k])) f[k] = [];
        f.phaseIndex = this.phaseIndex; f.phaseState = this.phaseState;
        return matchJson(f);
    }
    get _json() { return this._end || `{"_quick":${JSON.stringify({ from: this._from, log: this._log })},${this.text().slice(1)}`; }
    set _json(j) { this._end = j; }
}

// Una partida del guardado: normal o ligera
export function restoreMatch(raw, sim, playersById) {
    const { _quick: left, ...rest } = raw, m = rehydrateMatch(rest, sim, playersById);
    return left && m.phaseIndex !== -1 ? new QuickLive(sim, m, left) : m;
}
