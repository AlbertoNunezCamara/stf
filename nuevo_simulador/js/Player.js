import { RARITIES, WEAPONS, ITEMS, getMapChar, getHeight, isObstructed, ITEM_POOL } from './constants_utils.js';
import { normalizePlayerStats, styleOf } from './Stats.js';

export class Player {
    constructor(data) {
        // Immutable
        this.id = data.id;
        this.nombre = data.nombre;
        // Clamp 0-100
        // 12 sub-stats (Stats.js); baseMicro/baseMacro/baseGameSens son las medias de cada grupo
        const raw = { id: data.id, nombre: data.nombre, microGame: data.microGame, macroGame: data.macroGame, gameSens: data.gameSens, stats: data.stats ? { ...data.stats } : null };
        normalizePlayerStats(raw);
        this.stats = raw.stats;
        this.baseMicro = raw.microGame;
        this.baseMacro = raw.macroGame;
        this.baseGameSens = raw.gameSens;
        this.ovr = raw.ovr;
        this.style = styleOf(this.stats);
        this.spot = data.spot;
        // Estrellas por spot (Carrera, spotMoves.js): cuánto se sabe cada spot. null fuera de la Carrera
        this.spotStars = data.spotStars ? { ...data.spotStars } : null;

        // Persistent Stats
        this.gamesPlayed = 0;
        this.totalKills = 0;
        this.totalPoints = 0;
        this.totalWins = 0;
        this.sumOfPlacements = 0; // To calculate average position
        this.totalTimeAlive = 0; // seconds across all matches
        this.matchHistory = []; // { matchId, rank, kills, points }

        // Stats del modal "Estadísticas del torneo" (acumuladas en todas las partidas)
        this.totalDamageDealt = 0;
        this.totalDamageTaken = 0;
        this.totalDistanceTraveled = 0; // unidades de mapa (100 unidades = 5km)
        this.totalTimeInStorm = 0; // ms

        // Nuevos rankings del torneo
        this.totalHeadshots = 0;
        this.totalChestsOpened = 0;
        this.totalStormSurgeDamageTaken = 0;
        this.bestWinKills = 0; // High Kill Win: más kills en una victoria (rank 1)
        this.longestKill = 0;   // baja más lejana (m)
        this.timesRebooted = 0; // veces que le han devuelto en la furgoneta (dúos)
        this.matsSpent = 0;     // materiales gastados construyendo
    }
}
