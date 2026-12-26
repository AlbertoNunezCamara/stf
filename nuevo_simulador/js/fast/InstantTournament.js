// ===================== TORNEO AL INSTANTE =====================
// El torneo de siempre (Simulation: cola, lobbies, tiempo, puntuación, eliminaciones, reboot, cambios de
// spot...) pero cada partida la juega quickMatch.js: sin mapa 3D ni pantalla, en un par de milisegundos.
// Las partidas duran lo que tienen que durar en el reloj del torneo, así que en un open cada uno juega las
// que le da tiempo, como en directo. Lo usa la Carrera al avanzar días por el calendario.
import { FastSimulation } from './FastTournament.js';
import { playMatch } from './quickMatch.js';
import { World } from '../World.js';

const TICK = 50;
// Lo que aquí no se juega tiro a tiro (para las estadísticas del torneo): a cuántos metros fue la baja y los materiales
// gastados, como salen en el motor real
const killDist = () => Math.max(1, Math.min(160, Math.round(13 * Math.exp(0.85 * Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random())))));
const MATS = 5;

export class InstantSimulation extends FastSimulation {
    _send(m) {
        const S = this.scoring, duos = !!m._teams, size = m._players.length;
        const { events, end, units } = playMatch(m._players, m._teams, S, World.worldConfig, !!this.reload);
        const at = (s) => this.vt + Math.round((s + Math.random()) * 1000 / TICK) * TICK;
        const U = new Map(units.map(u => [u.id, { u, kills: 0, kp: 0, t: 0 }]));
        const teamOf = new Map();
        (m._teams || []).forEach(t => { teamOf.set(t.player1.id, t); teamOf.set(t.player2.id, t); });
        let alive = m._players.map(p => p.id), last = this.vt;

        const personal = (x, t) => ({
            gamesPlayed: 1, totalTimeAlive: Math.max(0, t), totalDamageDealt: Math.round(x.u.dealt), totalDamageTaken: Math.round(x.u.taken),
            totalDistanceTraveled: x.u.dist, totalTimeInStorm: x.u.storm * 1000, matsSpent: Math.round(x.u.spent * MATS / 10) * 10,
        });
        const entry = (rank, kills, points, when, t, ids) => {
            const [spot, spot2] = ids.map(i => U.get(i).u.spot);
            return { matchId: m.id, rank, kills, points, spot, ...(spot2 && spot2 !== spot ? { spot2 } : {}), timestamp: when, timeAlive: Math.max(0, t) };
        };
        // Puesto de un jugador (o de su dúo entero, al caer el segundo): puntos, historial y vuelta a la cola
        const place = (r, id, rank, t) => {
            const pts = S.placements[rank] || 0, team = teamOf.get(id), win = rank === 1;
            const ids = team ? [team.player1.id, team.player2.id] : [id];
            const kills = ids.reduce((s, i) => s + U.get(i).kills, 0), kp = ids.reduce((s, i) => s + U.get(i).kp, 0);   // (kp: puntos por bajas)
            const c = { totalPoints: pts, sumOfPlacements: rank, $h: [entry(rank, kills, pts + kp, r.at, t, ids)] };
            if (win) { c.totalWins = 1; c.bestWinKills = kills; }
            r.ch.push([team ? 't' : 'p', team ? team.id : id, c]);
            if (team) ids.forEach(i => {
                const x = U.get(i), o = { $h: [entry(rank, x.kills, pts + x.kp, r.at, x.t || t, [i])] };
                if (win) o.bestWinKills = x.kills;
                r.ch.push(['p', i, o]);
            });
            r.back.push({ id: team ? team.id : id, info: team || win ? null : { rank, lobbySize: size, elimPerGame: m.elimPerGame } });
        };

        for (const e of events) {
            const r = { at: Math.max(last + TICK, at(e.t)), ch: [], back: [], heat: [{ x: e.x, y: e.y, phase: e.phase }] };
            last = r.at;
            const v = U.get(e.victim), team = teamOf.get(e.victim);
            if (e.killer !== null) {
                const k = U.get(e.killer), kt = teamOf.get(e.killer);
                const kp = m.bounty ? m.bounty[e.victim] ?? 0 : S.kill;
                k.kills++; k.kp += kp;
                r.kills = [{ killerId: e.killer, victimId: e.victim, matchId: m.id }];
                const hs = { longestKill: killDist() };
                if (Math.random() < 0.12 + ((this._byId.get(e.killer).baseMicro ?? 50) / 100) * 0.28) hs.totalHeadshots = 1;
                if (kt) r.ch.push(['t', kt.id, { totalKills: 1, totalPoints: kp }], ['p', e.killer, { totalKills: 1, ...hs }]);
                else r.ch.push(['p', e.killer, { totalKills: 1, totalPoints: kp, ...hs }]);
            }
            if (e.wait) { m._log.push(r); continue; }   // (Reload: muere pero vuelve; la baja ya cuenta)
            v.t = e.t;
            r.ch.push(['p', e.victim, personal(v, e.t)]);
            const rank = duos ? new Set(alive.map(i => teamOf.get(i))).size : alive.length;
            alive = alive.filter(i => i !== e.victim);
            r.alive = alive;
            if (!team) place(r, e.victim, rank, e.t);
            else if (!alive.some(i => teamOf.get(i) === team)) place(r, e.victim, rank, e.t);
            m._log.push(r);
        }
        // Los que quedan ganan
        const r = { at: Math.max(last + TICK, at(end)), end: true, ch: [], back: [] };
        alive.forEach(i => { const x = U.get(i); x.t = end; r.ch.push(['p', i, personal(x, end)]); });
        if (alive.length) place(r, alive[0], 1, end);
        m._log.push(r);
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
