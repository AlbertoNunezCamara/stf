// Equipo de Duos "en torneo": envuelve a los dos Player globales que lo forman.
// No confundir con el "dúo" persistido del roster (localdb.js) — ese es la pareja
// guardada por el usuario; este Team es la instancia usada mientras corre un torneo
// (con su propio contador de partidas jugadas como equipo, para el maxGames de Duos).
export class Team {
    constructor(id, player1, player2, spot = null) {
        this.id = id;
        this.player1 = player1; // Player global
        this.player2 = player2; // Player global
        this.spot = spot;       // Spot de aterrizaje del DÚO (distinto del spot individual de cada jugador)
        // (doble spot: spotPairs.js) spot2: undefined = por decidir · leadId: quién cae en el principal · drops: esta partida
        this.spot2 = undefined; this.leadId = null; this.drops = null;
        this.gamesPlayed = 0;

        // Puntuación del EQUIPO — en Fortnite el dúo puntúa como una sola unidad, no se
        // puntúa por separado y se suma (ver Match.js resolvePlacement/endMatch/processKill).
        this.totalPoints = 0;
        this.totalKills = 0;      // kills combinadas del equipo (crédito de equipo, no solo del que remata)
        this.totalWins = 0;
        this.sumOfPlacements = 0; // para la media de posición del equipo
        this.matchHistory = [];   // { matchId, rank, kills, points, timestamp, timeAlive } — del EQUIPO
        this.bestWinKills = 0;    // "High Kill Win" — kills combinadas del equipo en su mejor victoria
    }
}
