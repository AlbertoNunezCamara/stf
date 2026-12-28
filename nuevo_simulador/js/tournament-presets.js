import { presetCut, adaptSeriesRank } from './careerFormat.js';

export const TOURNAMENT_PRESETS = {
    EVALUATION_CUP: {
        id: 'EVALUATION_CUP',
        name: 'Evaluation Cup',
        shortName: 'Eval Cup',
        description: 'Torneo de prueba. 1 minuto de limite.',
        icon: 'fas fa-flask',
        color: '#06b6d4',
        playersPerMatch: 16,
        maxGames: 10,
        maxTime: 1,
        rebootMode: false,
        cutoff: { enabled: false, top: 0 },
        scoring: {
            kill: 2,
            placements: { 1:40, 2:32, 3:28, 4:24, 5:21, 6:18, 7:15, 8:12, 9:10, 10:8, 11:5, 12:5, 13:0, 14:0, 15:0, 16:0 },
            surge: [16, 16, 14, 12, 10, 8, 4]
        },
        prMultiplier: 0
    },

    CASH_CUP_OPEN: {
        id: 'CASH_CUP_OPEN',
        name: 'Cash Cup Open',
        shortName: 'CC Open',
        description: 'Torneo abierto a todos. 10 partidas.',
        icon: 'fas fa-coins',
        color: '#10b981',
        playersPerMatch: 16,
        maxGames: 10,
        maxTime: 35,
        rebootMode: false,
        cutoff: { enabled: true, top: 16 },
        scoring: {
            kill: 2,
            placements: { 1:40, 2:32, 3:28, 4:24, 5:21, 6:18, 7:15, 8:12, 9:10, 10:8, 11:5, 12:5, 13:0, 14:0, 15:0, 16:0 },
            surge: [16, 16, 14, 12, 10, 8, 4]
        },
        prMultiplier: 1
    },

    CASH_CUP_FINAL: {
        id: 'CASH_CUP_FINAL',
        name: 'Cash Cup Final',
        shortName: 'CC Final',
        description: 'Final de la Cash Cup, con los mejores del Open.',
        icon: 'fas fa-medal',
        color: '#f59e0b',
        playersPerMatch: 16,
        maxGames: 6,
        maxTime: 90,
        rebootMode: false,
        cutoff: { enabled: false, top: 0 },
        scoring: {
            kill: 2,
            placements: { 1:40, 2:32, 3:28, 4:24, 5:21, 6:18, 7:15, 8:12, 9:10, 10:8, 11:5, 12:5, 13:0, 14:0, 15:0, 16:0 },
            surge: [16, 16, 14, 12, 10, 8, 4]
        },
        prMultiplier: 1.5
    },

    FNCS_OPEN: {
        id: 'FNCS_OPEN',
        name: 'FNCS Open (R1)',
        shortName: 'FNCS R1',
        description: 'Ronda 1 de clasificatorios FNCS. Abierta a todos.',
        icon: 'fas fa-crown',
        color: '#8b5cf6',
        playersPerMatch: 16,
        maxGames: 10,
        maxTime: 35,
        rebootMode: false,
        cutoff: { enabled: true, top: 48 },
        scoring: {
            kill: 2,
            placements: { 1:40, 2:32, 3:28, 4:24, 5:21, 6:18, 7:15, 8:12, 9:10, 10:8, 11:5, 12:5, 13:0, 14:0, 15:0, 16:0 },
            surge: [16, 16, 14, 12, 10, 8, 4]
        },
        prMultiplier: 1.5
    },

    FNCS_R2: {
        id: 'FNCS_R2',
        name: 'FNCS Round 2',
        shortName: 'FNCS R2',
        description: 'Ronda 2 FNCS. Solo para clasificados.',
        icon: 'fas fa-crown',
        color: '#a78bfa',
        playersPerMatch: 16,
        maxGames: 10,
        maxTime: 35,
        rebootMode: false,
        cutoff: { enabled: true, top: 16 },
        scoring: {
            kill: 2,
            placements: { 1:40, 2:32, 3:28, 4:24, 5:21, 6:18, 7:15, 8:12, 9:10, 10:8, 11:5, 12:5, 13:0, 14:0, 15:0, 16:0 },
            surge: [16, 16, 14, 12, 10, 8, 4]
        },
        prMultiplier: 2
    },

    FNCS_R3: {
        id: 'FNCS_R3',
        name: 'FNCS Round 3',
        shortName: 'FNCS R3',
        description: 'Ronda 3 FNCS. Una partida llena, 6 partidas.',
        icon: 'fas fa-crown',
        color: '#c084fc',
        playersPerMatch: 16,
        maxGames: 6,
        maxTime: 60,
        rebootMode: false,
        cutoff: { enabled: true, top: 1 },
        scoring: {
            kill: 2,
            placements: { 1:40, 2:32, 3:28, 4:24, 5:21, 6:18, 7:15, 8:12, 9:10, 10:8, 11:5, 12:5, 13:0, 14:0, 15:0, 16:0 },
            surge: [16, 16, 14, 12, 10, 8, 4]
        },
        prMultiplier: 3
    },

    FNCS_UPPER1: {
        id: 'FNCS_UPPER1',
        name: 'FNCS Upper 1',
        shortName: 'Upper 1',
        description: 'Semifinal FNCS - Upper Bracket Dia 1.',
        icon: 'fas fa-arrow-up',
        color: '#8b5cf6',
        playersPerMatch: 16,
        maxGames: 6,
        maxTime: 60,
        rebootMode: false,
        cutoff: { enabled: true, top: 1 },
        scoring: {
            kill: 2,
            placements: { 1:40, 2:32, 3:28, 4:24, 5:21, 6:18, 7:15, 8:12, 9:10, 10:8, 11:5, 12:5, 13:0, 14:0, 15:0, 16:0 },
            surge: [16, 16, 14, 12, 10, 8, 4]
        },
        prMultiplier: 3
    },

    FNCS_UPPER2: {
        id: 'FNCS_UPPER2',
        name: 'FNCS Upper 2',
        shortName: 'Upper 2',
        description: 'Semifinal FNCS - Upper Bracket Dia 2.',
        icon: 'fas fa-arrow-up',
        color: '#a78bfa',
        playersPerMatch: 16,
        maxGames: 6,
        maxTime: 60,
        rebootMode: false,
        cutoff: { enabled: true, top: 1 },
        scoring: {
            kill: 2,
            placements: { 1:40, 2:32, 3:28, 4:24, 5:21, 6:18, 7:15, 8:12, 9:10, 10:8, 11:5, 12:5, 13:0, 14:0, 15:0, 16:0 },
            surge: [16, 16, 14, 12, 10, 8, 4]
        },
        prMultiplier: 3
    },

    FNCS_UPPER3_REBOOT: {
        id: 'FNCS_UPPER3_REBOOT',
        name: 'FNCS Upper 3 (Reboot)',
        shortName: 'Upper 3',
        description: 'Upper Bracket dia 3. Modo Reboot: gana la partida, clasifica.',
        icon: 'fas fa-sync',
        color: '#c084fc',
        playersPerMatch: 16,
        maxGames: 4,
        maxTime: 45,
        rebootMode: true,
        // Top 5 clasifican a Grand Finals (ver Career._collectGrandsQualified: u3.slice(0, 5))
        cutoff: { enabled: true, top: 5 },
        scoring: {
            kill: 2,
            placements: { 1:1000, 2:32, 3:28, 4:24, 5:21, 6:18, 7:15, 8:12, 9:10, 10:8, 11:5, 12:5, 13:0, 14:0, 15:0, 16:0 },
            surge: [16, 16, 14, 12, 10, 8, 4]
        },
        prMultiplier: 3
    },

    FNCS_LOWER1: {
        id: 'FNCS_LOWER1',
        name: 'FNCS Lower 1',
        shortName: 'Lower 1',
        description: 'Semifinal FNCS - Lower Bracket Dia 1.',
        icon: 'fas fa-arrow-down',
        color: '#6366f1',
        playersPerMatch: 16,
        maxGames: 10,
        maxTime: 90,
        rebootMode: false,
        cutoff: { enabled: true, top: 4 },
        scoring: {
            kill: 2,
            placements: { 1:40, 2:32, 3:28, 4:24, 5:21, 6:18, 7:15, 8:12, 9:10, 10:8, 11:5, 12:5, 13:0, 14:0, 15:0, 16:0 },
            surge: [16, 16, 14, 12, 10, 8, 4]
        },
        prMultiplier: 2
    },

    FNCS_LOWER2: {
        id: 'FNCS_LOWER2',
        name: 'FNCS Lower 2',
        shortName: 'Lower 2',
        description: 'Semifinal FNCS - Lower Bracket Dia 2.',
        icon: 'fas fa-arrow-down',
        color: '#818cf8',
        playersPerMatch: 16,
        maxGames: 10,
        maxTime: 90,
        rebootMode: false,
        cutoff: { enabled: true, top: 4 },
        scoring: {
            kill: 2,
            placements: { 1:40, 2:32, 3:28, 4:24, 5:21, 6:18, 7:15, 8:12, 9:10, 10:8, 11:5, 12:5, 13:0, 14:0, 15:0, 16:0 },
            surge: [16, 16, 14, 12, 10, 8, 4]
        },
        prMultiplier: 2
    },

    FNCS_LOWER3: {
        id: 'FNCS_LOWER3',
        name: 'FNCS Lower 3',
        shortName: 'Lower 3',
        description: 'Semifinal FNCS - Lower Bracket Dia 3.',
        icon: 'fas fa-arrow-down',
        color: '#a5b4fc',
        playersPerMatch: 16,
        maxGames: 10,
        maxTime: 90,
        rebootMode: false,
        cutoff: { enabled: true, top: 2 },
        scoring: {
            kill: 2,
            placements: { 1:40, 2:32, 3:28, 4:24, 5:21, 6:18, 7:15, 8:12, 9:10, 10:8, 11:5, 12:5, 13:0, 14:0, 15:0, 16:0 },
            surge: [16, 16, 14, 12, 10, 8, 4]
        },
        prMultiplier: 2
    },

    FNCS_LCQ_OPEN: {
        id: 'FNCS_LCQ_OPEN',
        name: 'FNCS LCQ Open',
        shortName: 'LCQ Open',
        description: 'Last Chance Qualifier - Ronda abierta. Ultima oportunidad para clasificar a Grand Finals.',
        icon: 'fas fa-door-open',
        color: '#f43f5e',
        playersPerMatch: 16,
        maxGames: 10,
        maxTime: 35,
        rebootMode: false,
        cutoff: { enabled: true, top: 16 },
        scoring: {
            kill: 2,
            placements: { 1:40, 2:32, 3:28, 4:24, 5:21, 6:18, 7:15, 8:12, 9:10, 10:8, 11:5, 12:5, 13:0, 14:0, 15:0, 16:0 },
            surge: [16, 16, 14, 12, 10, 8, 4]
        },
        prMultiplier: 2
    },

    FNCS_LCQ_FINAL: {
        id: 'FNCS_LCQ_FINAL',
        name: 'FNCS LCQ Final',
        shortName: 'LCQ Final',
        description: 'Last Chance Qualifier - Final. Los mejores van a la Gran Final.',
        icon: 'fas fa-fire',
        color: '#ef4444',
        playersPerMatch: 16,
        maxGames: 6,
        maxTime: 60,
        rebootMode: false,
        // Top 2 clasifican a Grand Finals
        cutoff: { enabled: true, top: 2 },
        scoring: {
            kill: 2,
            placements: { 1:40, 2:32, 3:28, 4:24, 5:21, 6:18, 7:15, 8:12, 9:10, 10:8, 11:5, 12:5, 13:0, 14:0, 15:0, 16:0 },
            surge: [16, 16, 14, 12, 10, 8, 4]
        },
        prMultiplier: 3
    },

    FNCS_GRAND_FINALS: {
        id: 'FNCS_GRAND_FINALS',
        name: 'FNCS Grand Finals',
        shortName: 'FNCS GF',
        description: 'La Gran Final. 12 partidas (en la Carrera, 6 el sábado y 6 el domingo).',
        icon: 'fas fa-trophy',
        color: '#fbbf24',
        playersPerMatch: 16,
        maxGames: 12,
        maxTime: 120,
        rebootMode: false,
        cutoff: { enabled: false, top: 0 },
        scoring: {
            kill: 3,
            placements: { 1:40, 2:32, 3:28, 4:24, 5:21, 6:18, 7:15, 8:12, 9:10, 10:8, 11:5, 12:5, 13:0, 14:0, 15:0, 16:0 },
            surge: [16, 16, 14, 12, 10, 8, 4]
        },
        prMultiplier: 10
    },

    DREAMHACK_OPEN: {
        id: 'DREAMHACK_OPEN',
        name: 'DreamHack Open',
        shortName: 'DH Open',
        description: 'Clasificatorio DreamHack. Abierto a todos.',
        icon: 'fas fa-gamepad',
        color: '#ec4899',
        playersPerMatch: 16,
        maxGames: 10,
        maxTime: 35,
        rebootMode: false,
        cutoff: { enabled: true, top: 32 },
        scoring: {
            kill: 5,
            placements: { 1:55, 2:44, 3:40, 4:36, 5:32, 6:28, 7:24, 8:20, 9:16, 10:12, 11:8, 12:4, 13:0, 14:0, 15:0, 16:0 },
            surge: [16, 16, 14, 12, 10, 8, 4]
        },
        prMultiplier: 1.5
    },

    DREAMHACK_HEAT1: {
        id: 'DREAMHACK_HEAT1',
        name: 'DreamHack Heat 1',
        shortName: 'DH Heat 1',
        description: 'Heat 1 del DreamHack. La mejor mitad va a la final.',
        icon: 'fas fa-fire',
        color: '#f43f5e',
        playersPerMatch: 16,
        maxGames: 6,
        maxTime: 60,
        rebootMode: false,
        cutoff: { enabled: true, top: 8 },
        scoring: {
            kill: 5,
            placements: { 1:55, 2:44, 3:40, 4:36, 5:32, 6:28, 7:24, 8:20, 9:16, 10:12, 11:8, 12:4, 13:0, 14:0, 15:0, 16:0 },
            surge: [16, 16, 14, 12, 10, 8, 4]
        },
        prMultiplier: 2
    },

    DREAMHACK_HEAT2: {
        id: 'DREAMHACK_HEAT2',
        name: 'DreamHack Heat 2',
        shortName: 'DH Heat 2',
        description: 'Heat 2 del DreamHack. La mejor mitad va a la final.',
        icon: 'fas fa-fire',
        color: '#fb7185',
        playersPerMatch: 16,
        maxGames: 6,
        maxTime: 60,
        rebootMode: false,
        cutoff: { enabled: true, top: 8 },
        scoring: {
            kill: 5,
            placements: { 1:55, 2:44, 3:40, 4:36, 5:32, 6:28, 7:24, 8:20, 9:16, 10:12, 11:8, 12:4, 13:0, 14:0, 15:0, 16:0 },
            surge: [16, 16, 14, 12, 10, 8, 4]
        },
        prMultiplier: 2
    },

    // Duos: cada lobby de 24 jugadores son 12 EQUIPOS — el ranking de una partida nunca baja
    // de la posición 12, así que la tabla de puntos solo tiene 12 tops (no 24).
    DUOS_CASH_CUP_OPEN: {
        id: 'DUOS_CASH_CUP_OPEN',
        name: 'Duos Cash Cup Open',
        shortName: 'Duos CC Open',
        description: 'Cash Cup de Duos, abierta a todos. 10 partidas. Los mejores dúos van a la final.',
        icon: 'fas fa-user-friends',
        color: '#10b981',
        isDuos: true,
        playersPerMatch: 24,
        maxGames: 10,
        maxTime: 35,
        rebootMode: false,
        cutoff: { enabled: true, top: 12 },
        scoring: {
            kill: 1,
            placements: { 1: 25, 2: 20, 3: 16, 4: 14, 5: 12, 6: 10, 7: 8, 8: 6, 9: 4, 10: 2, 11: 0, 12: 0 },
            surge: [20, 20, 18, 15, 12, 10, 6]
        },
        prMultiplier: 1
    },

    DUOS_CASH_CUP_FINALS: {
        id: 'DUOS_CASH_CUP_FINALS',
        name: 'Duos Cash Cup Finals',
        shortName: 'Duos CC Finals',
        description: 'Final de la Duos Cash Cup. 6 partidas.',
        icon: 'fas fa-medal',
        color: '#f59e0b',
        isDuos: true,
        playersPerMatch: 24,
        maxGames: 6,
        maxTime: 90,
        rebootMode: false,
        cutoff: { enabled: false, top: 0 },
        scoring: {
            kill: 1,
            placements: { 1: 25, 2: 20, 3: 16, 4: 14, 5: 12, 6: 10, 7: 8, 8: 6, 9: 4, 10: 2, 11: 0, 12: 0 },
            surge: [20, 20, 18, 15, 12, 10, 6]
        },
        prMultiplier: 1.5
    },

    SOLO_CASH_CUP_OPEN: {
        id: 'SOLO_CASH_CUP_OPEN',
        name: 'Solo Cash Cup Open',
        shortName: 'Solo CC Open',
        description: 'Cash Cup en solitario, abierta a todos. 10 partidas. Los mejores pasan a la Final.',
        icon: 'fas fa-coins',
        color: '#10b981',
        lobbyType: 'open',
        playersPerMatch: 20,
        maxGames: 10,
        maxTime: 35,
        rebootMode: false,
        cutoff: { enabled: true, top: 20 },
        scoring: {
            kill: 2,
            placements: { 1: 40, 2: 32, 3: 28, 4: 24, 5: 21, 6: 18, 7: 16, 8: 14, 9: 12, 10: 10, 11: 8, 12: 6, 13: 6, 14: 4, 15: 4, 16: 0, 17: 0, 18: 0, 19: 0, 20: 0 },
            surge: [20, 20, 18, 15, 12, 10, 6]
        },
        prMultiplier: 1
    },

    SOLO_CASH_CUP_FINAL: {
        id: 'SOLO_CASH_CUP_FINAL',
        name: 'Solo Cash Cup Final',
        shortName: 'Solo CC Final',
        description: 'Final de la Solo Cash Cup. Los mejores del Open, 6 partidas.',
        icon: 'fas fa-medal',
        color: '#f59e0b',
        lobbyType: 'closed',
        playersPerMatch: 20,
        maxGames: 6,
        maxTime: 90,
        rebootMode: false,
        cutoff: { enabled: false, top: 0 },
        scoring: {
            kill: 2,
            placements: { 1: 40, 2: 32, 3: 28, 4: 24, 5: 21, 6: 18, 7: 16, 8: 14, 9: 12, 10: 10, 11: 8, 12: 6, 13: 6, 14: 4, 15: 4, 16: 0, 17: 0, 18: 0, 19: 0, 20: 0 },
            surge: [20, 20, 18, 15, 12, 10, 6]
        },
        prMultiplier: 1.5
    },

    KILL_RACE: {
        id: 'KILL_RACE',
        name: 'Kill Race',
        shortName: 'Kill Race',
        description: 'En solitario, 1 punto por kill y ningún punto por puesto. 6 partidas.',
        icon: 'fas fa-crosshairs',
        color: '#ef4444',
        lobbyType: 'open',
        playersPerMatch: 20,
        maxGames: 6,
        maxTime: 35,
        rebootMode: false,
        cutoff: { enabled: false, top: 0 },
        scoring: {
            kill: 1,
            placements: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i + 1, 0])),
            surge: [20, 20, 18, 15, 12, 10, 6]
        },
        prMultiplier: 0.5 // copa especial
    },

    ELIMINATION_CUP: {
        id: 'ELIMINATION_CUP',
        name: 'Elimination Cup',
        shortName: 'Elim Cup',
        description: 'Tras cada partida salen los últimos de cada lobby (uno más cada 5 minutos de torneo) hasta que quedan los de una partida; esos juegan la última partida. Sin límite de partidas ni de tiempo.',
        icon: 'fas fa-skull',
        color: '#8b5cf6',
        lobbyType: 'open',
        playersPerMatch: 20,
        maxGames: 10,   // (no cuenta: se juega hasta que quedan finalSize; ver main.js y career.js)
        maxTime: 0,     // sin límite de tiempo
        rebootMode: false,
        cutoff: { enabled: false, top: 0 },
        scoring: {
            kill: 2,
            placements: { 1: 40, 2: 32, 3: 28, 4: 24, 5: 21, 6: 18, 7: 16, 8: 14, 9: 12, 10: 10, 11: 8, 12: 6, 13: 6, 14: 4, 15: 4, 16: 0, 17: 0, 18: 0, 19: 0, 20: 0 },
            surge: [20, 20, 18, 15, 12, 10, 6]
        },
        prMultiplier: 0.5, // copa especial
        elimination: { perGame: 5, finalSize: 20, stepMin: 5 } // 5 eliminados por partida y +1 cada 5 min
    },

    DUOS_DREAMHACK: {
        id: 'DUOS_DREAMHACK',
        name: 'Duos DreamHack',
        shortName: 'Duos DH',
        description: 'DreamHack de Duos. Kills valen mucho.',
        icon: 'fas fa-gamepad',
        color: '#ec4899',
        isDuos: true,
        playersPerMatch: 24,
        maxGames: 10,
        maxTime: 35,
        rebootMode: false,
        cutoff: { enabled: true, top: 12 },
        scoring: {
            kill: 5,
            placements: { 1: 55, 2: 44, 3: 40, 4: 36, 5: 32, 6: 28, 7: 24, 8: 20, 9: 16, 10: 12, 11: 8, 12: 4 },
            surge: [20, 20, 18, 15, 12, 10, 6]
        },
        prMultiplier: 1.5
    },

    DUOS_DREAMHACK_HEAT1: {
        id: 'DUOS_DREAMHACK_HEAT1',
        name: 'Duos DreamHack Heat 1',
        shortName: 'Duos DH Heat 1',
        description: 'Heat 1 del DreamHack de Duos. La mejor mitad va a la final.',
        icon: 'fas fa-fire',
        color: '#f43f5e',
        isDuos: true,
        playersPerMatch: 24,
        maxGames: 6,
        maxTime: 60,
        rebootMode: false,
        cutoff: { enabled: true, top: 6 },
        scoring: {
            kill: 5,
            placements: { 1: 55, 2: 44, 3: 40, 4: 36, 5: 32, 6: 28, 7: 24, 8: 20, 9: 16, 10: 12, 11: 8, 12: 4 },
            surge: [20, 20, 18, 15, 12, 10, 6]
        },
        prMultiplier: 2
    },

    DUOS_DREAMHACK_FINAL: {
        id: 'DUOS_DREAMHACK_FINAL',
        name: 'Duos DreamHack Final',
        shortName: 'Duos DH Final',
        description: 'Final del DreamHack de Duos. Kills valen mucho.',
        icon: 'fas fa-star',
        color: '#e11d48',
        isDuos: true,
        playersPerMatch: 24,
        maxGames: 8,
        maxTime: 75,
        rebootMode: false,
        cutoff: { enabled: false, top: 0 },
        scoring: {
            kill: 5,
            placements: { 1: 55, 2: 44, 3: 40, 4: 36, 5: 32, 6: 28, 7: 24, 8: 20, 9: 16, 10: 12, 11: 8, 12: 4 },
            surge: [20, 20, 18, 15, 12, 10, 6]
        },
        prMultiplier: 3
    },

    DREAMHACK_FINAL: {
        id: 'DREAMHACK_FINAL',
        name: 'DreamHack Final',
        shortName: 'DH Final',
        description: 'Final del DreamHack. Kills valen mucho.',
        icon: 'fas fa-star',
        color: '#e11d48',
        playersPerMatch: 16,
        maxGames: 8,
        maxTime: 75,
        rebootMode: false,
        cutoff: { enabled: false, top: 0 },
        scoring: {
            kill: 5,
            placements: { 1:55, 2:44, 3:40, 4:36, 5:32, 6:28, 7:24, 8:20, 9:16, 10:12, 11:8, 12:4, 13:0, 14:0, 15:0, 16:0 },
            surge: [16, 16, 14, 12, 10, 8, 4]
        },
        prMultiplier: 3
    }
};

// ---------------------------------------------------------------- Puntos por puesto según los jugadores por partida
// tabla(n) = { 1: puntos, 2: puntos, ... } para n plazas por partida (jugadores, o dúos en dúos). Con una cantidad que
// no está en la tabla se estira la más parecida. Para dar una puntuación propia a otra cantidad, basta con añadirla.
const row = (list) => Object.fromEntries(list.map((v, i) => [i + 1, v]));
const PLACEMENTS = {
    // Cash Cup y FNCS
    solo: {
        16: row([40, 32, 28, 24, 21, 18, 15, 12, 10, 8, 5, 5, 0, 0, 0, 0]),
        20: row([40, 32, 28, 24, 21, 18, 16, 14, 12, 10, 8, 6, 6, 4, 4, 0, 0, 0, 0, 0]),
        30: row([60, 50, 45, 40, 35, 30, 27, 24, 21, 18, 15, 13, 11, 9, 7, 5, 4, 3, 2, 1, ...Array(10).fill(0)]),
    },
    dreamhack: {
        16: row([55, 44, 40, 36, 32, 28, 24, 20, 16, 12, 8, 4, 0, 0, 0, 0]),
        20: row([55, 46, 42, 38, 34, 30, 27, 24, 21, 18, 15, 12, 9, 6, 3, 0, 0, 0, 0, 0]),
        30: row([60, 50, 45, 40, 35, 30, 27, 24, 21, 18, 15, 13, 11, 9, 7, 5, 4, 3, 2, 1, ...Array(10).fill(0)]),
    },
    duos: {      // (por dúos)
        8: row([25, 20, 16, 14, 12, 10, 0, 0]),
        10: row([25, 20, 16, 14, 12, 10, 8, 6, 0, 0]),
        12: row([25, 20, 16, 14, 12, 10, 8, 6, 4, 2, 0, 0]),
        15: row([60, 49, 43, 37, 31, 25, 21, 17, 13, 9, 6, 3, 0, 0, 0]),
    },
    dreamhackDuos: {
        8: row([55, 44, 40, 36, 32, 28, 16, 4]),
        10: row([55, 44, 40, 36, 32, 28, 24, 20, 12, 4]),
        12: row([55, 44, 40, 36, 32, 28, 24, 20, 16, 12, 8, 4]),
        15: row([60, 49, 43, 37, 31, 25, 21, 17, 13, 9, 6, 3, 0, 0, 0]),
    },
};
const reversePts = (r) => r === 1 ? 0 : r === 2 ? 3 : r <= 10 ? r + 2 : 12 + (r - 10) * 2;   // puntos de cada puesto en la Reverse Cup
const PLACEMENT_RULES = {
    none: () => 0,                                  // Kill Race
    top: (r, n) => n + 1 - r,                       // final de la Winners Cup: 20, 19, 18...
    // Reverse Cup: lo que resta cada puesto. El último no resta nada; con 20: ganar -32, 2º -29, 3º -27 ... 10º -20 ... 19º -2, 20º 0
    reverse: (r, n) => reversePts(r) - reversePts(n),
};
export function placementsFor(kind, n) {
    if (PLACEMENT_RULES[kind]) return row(Array.from({ length: n }, (_, i) => PLACEMENT_RULES[kind](i + 1, n)));
    const tables = PLACEMENTS[kind];
    if (tables[n]) return { ...tables[n] };
    const base = Object.keys(tables).map(Number).sort((a, b) => Math.abs(a - n) - Math.abs(b - n) || b - a)[0], t = tables[base];
    return row(Array.from({ length: n }, (_, i) => {
        const x = 1 + i * (base - 1) / Math.max(1, n - 1), a = Math.floor(x), k = x - a;
        return Math.round(t[a] * (1 - k) + (t[Math.min(base, a + 1)] ?? 0) * k);
    }));
}
// Storm surge por fase (matchRules.scaleSurgeLimits lo ajusta a los jugadores de cada partida)
export const surgeFor = (lobby) => lobby < 18 ? [16, 16, 14, 12, 10, 8, 4] : [20, 20, 18, 15, 12, 10, 6];

// ---------------------------------------------------------------- Torneos que salen de otro
const P = TOURNAMENT_PRESETS;
const derive = (from, id, props) => { P[id] = { ...P[from], lobbyType: undefined, ...props, id, scoring: { ...P[from].scoring, ...(props.scoring || {}) } }; };

// Grand Finals de la Carrera: dos días de 6 partidas con la misma puntuación (el domingo se sigue con lo del sábado)
for (const d of [1, 2]) derive('FNCS_GRAND_FINALS', `FNCS_GRAND_FINALS_D${d}`, { name: `FNCS Grand Finals · Día ${d}`, shortName: `FNCS GF D${d}`, maxGames: 6, maxTime: 60 });

// FNCS: semifinales por Heats (careerFormat.js)
derive('FNCS_UPPER1', 'FNCS_HEAT', { name: 'FNCS Heat', shortName: 'FNCS Heat', icon: 'fas fa-fire', color: '#f59e0b', description: 'Heat de semifinales FNCS. Una partida llena, 6 partidas: los mejores van a la Gran Final.' });
derive('FNCS_UPPER3_REBOOT', 'FNCS_HEAT_REBOOT', { name: 'FNCS Heat (Reboot)', shortName: 'FNCS Heat R', color: '#f97316', maxGames: 6, maxTime: 60, description: 'Heat de semifinales FNCS en modo Reboot: quien gana una partida ya está en la Gran Final y deja de jugar.' });
derive('FNCS_UPPER1', 'FNCS_REPESCA', { name: 'FNCS Repesca', shortName: 'Repesca', icon: 'fas fa-life-ring', color: '#ef4444', maxGames: 1, maxTime: 60, prMultiplier: 2, winTakesAll: true, description: 'Una sola partida: quien la gana va a la Gran Final.' });

// DreamHack de dúos: segundo Heat
derive('DUOS_DREAMHACK_HEAT1', 'DUOS_DREAMHACK_HEAT2', { name: 'Duos DreamHack Heat 2', shortName: 'Duos DH Heat 2', color: '#fb7185' });

// Copas nuevas. fixedTime: la Carrera no les da los 5 min extra de los opens
const noCut = { enabled: false, top: 0 };
for (const d of ['', 'DUOS_']) {
    const solo = !d, base = solo ? 'SOLO_CASH_CUP_OPEN' : 'DUOS_CASH_CUP_OPEN', pre = solo ? '' : 'Duos ';
    derive(base, `${d}SPRINT_CUP`, { name: `${pre}Sprint Cup`, shortName: `${pre}Sprint`, icon: 'fas fa-stopwatch', color: '#0ea5e9', lobbyType: 'open', maxGames: 3, maxTime: 10, fixedTime: true, cutoff: noCut, prMultiplier: 0.5, description: 'Mini Cash Cup: 10 minutos y 3 partidas como mucho.' });
    derive(base, `${d}WINNERS_CUP`, { name: `${pre}Winners Cup`, shortName: `${pre}Winners`, icon: 'fas fa-crown', color: '#eab308', lobbyType: 'open', maxTime: 0, cutoff: noCut, prMultiplier: 0, winners: true, description: `Hay que ganar una partida antes de que se llene la final. Sin límite de partidas ni de tiempo; ${solo ? 'quien gana' : 'el dúo que gana'} ya no vuelve a jugar.` });
    derive(base, `${d}WINNERS_CUP_FINAL`, { name: `${pre}Winners Cup Final`, shortName: `${pre}Winners F`, icon: 'fas fa-crown', color: '#f59e0b', lobbyType: 'closed', maxGames: 1, maxTime: 60, cutoff: noCut, prMultiplier: 0.5, points: 'top', scoring: { kill: 0 }, description: 'Una sola partida: quien la gana se lleva el torneo y los demás quedan según su puesto.' });
}
derive('SOLO_CASH_CUP_FINAL', 'PR_CUP', { name: 'PR Cup', shortName: 'PR Cup', icon: 'fas fa-chart-line', color: '#fbbf24', lobbyType: 'closed', maxGames: 6, prMultiplier: 3, description: 'Los mejores de la clasificación de PR. 6 partidas.' });
derive('SOLO_CASH_CUP_OPEN', 'REVERSE_CUP', { name: 'Reverse Cup', shortName: 'Reverse', icon: 'fas fa-rotate', color: '#14b8a6', lobbyType: 'open', maxGames: 6, maxTime: 20, fixedTime: true, cutoff: noCut, prMultiplier: 0.5, points: 'reverse', reverse: true, scoring: { kill: -1 }, description: 'Empiezas con los puntos de quedar último en todas las partidas. Cada partida resta según tu puesto (ganar, lo que más) y cada baja resta 1. Gana quien menos puntos tenga. 6 partidas en 20 minutos.' });
derive('SOLO_CASH_CUP_OPEN', 'BOUNTY_CUP', { name: 'Bounty Cup', shortName: 'Bounty', icon: 'fas fa-bullseye', color: '#f97316', lobbyType: 'open', cutoff: noCut, prMultiplier: 0.5, bounty: true, description: 'Los puntos por baja dependen de cómo va el rival en el torneo: de 0 a 10. Los puestos puntúan como siempre.' });

// FNCS de Dúos (Carrera con partidas de 30: careerFormat.js FNCS_DUOS): las mismas rondas que en solos, por dúos
for (const id of Object.keys(P).filter(k => /^FNCS_/.test(k) && k !== 'FNCS_GRAND_FINALS')) {
    derive(id, `DUOS_${id}`, { name: P[id].name.replace('FNCS ', 'FNCS Dúos '), shortName: P[id].shortName.replace('FNCS', 'FNCS Dúos'), isDuos: true, description: `${P[id].description} En dúos.` });
}

// Copa Reload: al morir se vuelve a caer (Reload.js, docs/RELOAD.md). No es el modo Reboot de los Heats de FNCS
// (ahí quien gana una partida deja de jugar). cutLike: los que pasan, como en ese torneo.
for (const d of ['', 'DUOS_']) {
    const solo = !d, pre = solo ? '' : 'Duos ', open = solo ? 'SOLO_CASH_CUP_OPEN' : 'DUOS_CASH_CUP_OPEN', final = solo ? 'SOLO_CASH_CUP_FINAL' : 'DUOS_CASH_CUP_FINALS';
    const rule = solo ? 'Cada jugador tiene unas pocas vidas, y recupera una con cada eliminación.' : 'Mientras tu compañero siga en pie, vuelves a la partida.';
    derive(open, `${d}RELOAD_CUP`, { name: `${pre}Reload Cup`, shortName: `${pre}Reload`, icon: 'fas fa-parachute-box', color: '#22d3ee', lobbyType: 'open', reload: true, cutLike: open, prMultiplier: 0.5, scoring: { kill: 1 }, description: `Modo Reload: si caes, vuelves del cielo. ${rule}` });
    derive(final, `${d}RELOAD_CUP_FINAL`, { name: `${pre}Reload Cup Final`, shortName: `${pre}Reload F`, icon: 'fas fa-parachute-box', color: '#f59e0b', lobbyType: 'closed', reload: true, prMultiplier: 1, scoring: { kill: 1 }, description: `Final de la Reload Cup, 6 partidas. ${rule}` });
}

// Texto de cada torneo bajo su título en el menú de la Carrera: una o dos frases, sin números que dependan de los
// jugadores por partida. Los de dúos que no estén aquí usan el de solos.
const CARD_TEXT = {
    SOLO_CASH_CUP_OPEN: 'La copa clásica en solitario. Suma todo lo que puedas: solo los mejores jugarán la Final.',
    SOLO_CASH_CUP_FINAL: 'Los mejores del Open, en la misma partida. Seis rondas para decidir quién se lleva la copa.',
    DUOS_CASH_CUP_OPEN: 'La copa clásica por parejas. Suma todo lo que puedas con tu dúo: solo los mejores jugarán la Final.',
    DUOS_CASH_CUP_FINALS: 'Los mejores dúos del Open, cara a cara. Seis rondas para decidir qué pareja se lleva la copa.',
    SPRINT_CUP: 'Diez minutos y tres partidas como mucho. Aquí no hay tiempo para recuperarse de un fallo.',
    WINNERS_CUP: 'Solo vale ganar. Consigue una victoria antes de que se agoten las plazas de la Final.',
    WINNERS_CUP_FINAL: 'Solo ganadores y una única partida. El último en pie se lo lleva todo.',
    DUOS_WINNERS_CUP: 'Solo vale ganar. Conseguid una victoria antes de que se agoten las plazas de la Final.',
    DUOS_WINNERS_CUP_FINAL: 'Solo dúos ganadores y una única partida. La última pareja en pie se lo lleva todo.',
    ELIMINATION_CUP: 'Cada partida puede ser la última. Aguanta hasta que solo quede la partida final.',
    KILL_RACE: 'El puesto da igual: solo cuentan las bajas. Sal a cazar y no te escondas.',
    REVERSE_CUP: 'Todo al revés: empiezas cargado de puntos y tienes que quitártelos de encima.',
    BOUNTY_CUP: 'Cada rival tiene un precio. Cuanto mejor vaya en la tabla, más puntos vale su cabeza.',
    RELOAD_CUP: 'Caer no es el final: vuelves del cielo y sigues peleando. Eso sí, solo hasta que la zona se cierra.',
    RELOAD_CUP_FINAL: 'Los mejores de la Reload Cup, en la misma partida. Aprovecha cada regreso: al final ya no los hay.',
    PR_CUP: 'La élite del Power Ranking, cara a cara. Aquí nadie entra por casualidad.',
    DREAMHACK_OPEN: 'El gran fin de semana abre sus puertas. Cada baja vale oro en el camino a los Heats.',
    DREAMHACK_HEAT1: 'Los clasificados del Open, divididos en dos grupos. Solo la mitad llegará a la Final.',
    DREAMHACK_FINAL: 'Los mejores de cada Heat se juegan el trofeo en ocho partidas. Cada baja puede decidirlo todo.',
    DUOS_DREAMHACK: 'El gran fin de semana por parejas abre sus puertas. Cada baja vale oro en el camino a los Heats.',
    DUOS_DREAMHACK_HEAT1: 'Los dúos clasificados del Open, divididos en dos grupos. Solo la mitad llegará a la Final.',
    DUOS_DREAMHACK_FINAL: 'Los mejores dúos de cada Heat se juegan el trofeo en ocho partidas. Cada baja puede decidirlo todo.',
    FNCS_OPEN: 'El camino a la Gran Final empieza aquí. Abierta a todos, pero solo unos pocos seguirán adelante.',
    FNCS_R2: 'El nivel sube y el corte aprieta. Sigue vivo para llegar a la última ronda de la semana.',
    FNCS_R3: 'Los mejores de la semana, frente a frente, en la ronda que más puntos reparte.',
    FNCS_UPPER1: 'El camino corto a la Gran Final, con los mejores de los clasificatorios en la misma partida.',
    FNCS_UPPER3_REBOOT: 'Último día del Upper, en modo Reboot: aquí la victoria manda por encima de todo.',
    FNCS_LOWER1: 'El camino largo, pero el sueño sigue vivo. Remonta o despídete.',
    FNCS_LOWER3: 'Última parada del Lower. Solo los mejores se llevan su plaza en la Gran Final.',
    FNCS_HEAT: 'Semifinales: una partida llena, seis rondas y la Gran Final a un paso.',
    FNCS_HEAT_REBOOT: 'Semifinales en modo Reboot: aquí la victoria manda por encima de todo.',
    FNCS_REPESCA: 'Una sola partida y una sola plaza. Gana o despídete de la Gran Final.',
    FNCS_LCQ_OPEN: 'La última oportunidad de la temporada para quien aún no tiene plaza. Ahora o nunca.',
    FNCS_LCQ_FINAL: 'Las últimas plazas de la Gran Final están en juego. Después de esto, se cierra la puerta.',
    FNCS_GRAND_FINALS: 'El torneo más importante de la temporada. Doce partidas para coronar al campeón.',
    FNCS_GRAND_FINALS_D1: 'Empieza el torneo más importante de la temporada. Seis partidas para coger ventaja antes del domingo.',
    FNCS_GRAND_FINALS_D2: 'Las seis últimas partidas de la FNCS. Hoy hay campeón.',
};
const CARD_SAME = { DREAMHACK_HEAT2: 'DREAMHACK_HEAT1', DUOS_DREAMHACK_HEAT2: 'DUOS_DREAMHACK_HEAT1', FNCS_UPPER2: 'FNCS_UPPER1', FNCS_LOWER2: 'FNCS_LOWER1' };
export const cardText = (presetId) => CARD_TEXT[CARD_SAME[presetId] || presetId] || CARD_TEXT[presetId.replace('DUOS_', '')] || P[presetId]?.description || '';

// Puntuación por puestos de cada torneo: la suya (points) o la de su familia
function pointsKind(p) {
    if (p.points) return p.points;
    const first = p.scoring.placements[1];
    if (!first) return 'none';
    if (first === 55) return p.isDuos ? 'dreamhackDuos' : 'dreamhack';
    return p.isDuos ? 'duos' : 'solo';
}

// Formatos disponibles en "Nuevo Torneo" (ver menu.js), en solos y en dúos
export const PRESET_LIST = ['SOLO_CASH_CUP_OPEN', 'SOLO_CASH_CUP_FINAL', 'SPRINT_CUP', 'WINNERS_CUP', 'WINNERS_CUP_FINAL', 'ELIMINATION_CUP', 'KILL_RACE', 'REVERSE_CUP', 'BOUNTY_CUP', 'RELOAD_CUP', 'RELOAD_CUP_FINAL', 'PR_CUP',
    'DREAMHACK_OPEN', 'DREAMHACK_HEAT1', 'DREAMHACK_FINAL', 'FNCS_OPEN', 'FNCS_R2', 'FNCS_R3', 'FNCS_HEAT', 'FNCS_HEAT_REBOOT', 'FNCS_REPESCA', 'FNCS_GRAND_FINALS'].map(id => P[id]);
export const PRESET_LIST_DUOS = ['DUOS_CASH_CUP_OPEN', 'DUOS_CASH_CUP_FINALS', 'DUOS_SPRINT_CUP', 'DUOS_WINNERS_CUP', 'DUOS_WINNERS_CUP_FINAL', 'DUOS_RELOAD_CUP', 'DUOS_RELOAD_CUP_FINAL',
    'DUOS_DREAMHACK', 'DUOS_DREAMHACK_HEAT1', 'DUOS_DREAMHACK_FINAL'].map(id => P[id]);

// Open (abierto a todos: nivel muy desigual) o cerrado (finales, rondas y heats: solo clasificados)
export function lobbyTypeOf(preset) {
    if (preset.lobbyType) return preset.lobbyType;
    return /OPEN|EVALUATION/.test(preset.id) || preset.id === 'DUOS_DREAMHACK' ? 'open' : 'closed';
}

// lobby: jugadores por partida (sin él, los del preset). Cambia la partida, los puntos por puesto, el surge y los cortes.
export function getPresetConfig(presetId, lobby = 0) {
    const preset = TOURNAMENT_PRESETS[presetId];
    if (!preset) return null;
    const L = lobby || preset.playersPerMatch, n = preset.isDuos ? Math.floor(L / 2) : L;
    const cfg = {
        presetId: preset.id,
        lobbyType: lobbyTypeOf(preset),
        playersPerMatch: L,
        maxGames: preset.maxGames,
        maxTime: preset.maxTime,
        fixedTime: !!preset.fixedTime,
        rebootMode: preset.rebootMode,
        cutoff: { ...preset.cutoff },
        scoring: { kill: preset.scoring.kill, placements: placementsFor(pointsKind(preset), n), surge: surgeFor(L) },
        isDuos: !!preset.isDuos,
        elimination: preset.elimination ? { ...preset.elimination } : null,
        winners: preset.winners ? { seats: n } : null,      // Winners Cup: plazas de la final
        bounty: !!preset.bounty,                            // Bounty Cup
        reverse: !!preset.reverse,                          // Reverse Cup
        reload: !!preset.reload                             // modo Reload: se reaparece al morir (no es rebootMode)
    };
    if (preset.scoring.placements[1] === 1000 || preset.winTakesAll) cfg.scoring.placements[1] = 1000;   // Reboot, Repesca: la victoria manda
    if (cfg.elimination) {
        cfg.elimination.perGame = Math.max(1, Math.round(cfg.elimination.perGame * L / 20));
        cfg.elimination.finalSize = L;
    }
    const top = presetCut(preset.cutLike || presetId, L, cfg.isDuos);
    if (cfg.cutoff.enabled && top !== undefined) cfg.cutoff.top = top;
    return cfg;
}

export const PR_BASE_POINTS = {
    1:1000, 2:900, 3:850, 4:800, 5:750, 6:700, 7:650, 8:600, 9:550, 10:500,
    11:475, 12:450, 13:425, 14:400, 15:375, 16:350, 17:340, 18:330, 19:320, 20:310,
    21:300, 22:290, 23:280, 24:270, 25:260, 26:250, 27:240, 28:230, 29:220, 30:210,
    31:200, 32:190, 33:180, 34:170, 35:160, 36:155, 37:150, 38:145, 39:140, 40:135,
    41:130, 42:125, 43:120, 44:115, 45:110, 46:105, 47:100, 48:95, 49:90, 50:85,
    51:80, 52:75, 53:70, 54:65, 55:60, 56:55, 57:50, 58:45, 59:40, 60:35,
    61:30, 62:30, 63:30, 64:30, 65:30, 66:25, 67:25, 68:25, 69:25, 70:25,
    71:20, 72:20, 73:20, 74:20, 75:20, 76:15, 77:15, 78:15, 79:15, 80:15,
    81:10, 82:10, 83:10, 84:10, 85:10, 86:10, 87:10, 88:10, 89:10, 90:10,
    91:5, 92:5, 93:5, 94:5, 95:5, 96:5, 97:5, 98:5, 99:5, 100:5
}

export function calculatePR(rank, totalPlayers, multiplier) {
    const base = PR_BASE_POINTS[rank] || Math.max(1, Math.round(100 * (1 - (rank - 1) / totalPlayers)));
    return Math.round(base * multiplier);
}

// -----------------------------------------------------------
// SISTEMA DE PUNTUACIÓN ACUMULATIVO (SERIES POINTS)
// Puedes editar los puntos que otorga cada fase aquí.
// El sistema detecta la fase más alta a la que llegó el jugador
// en una semana y le asigna estos puntos según su ranking final.
// -----------------------------------------------------------
export const SERIES_POINTS = {
    // Puntos otorgados en la final semanal (R3 - Top 16)
    R3: {
        1: 0, 2:600, 3:570, 4:550, 5:530, 6:515, 7:500, 8:485, 9:470,
        10:460, 11:450, 12:440, 13:430, 14:420, 15:410, 16:400
    },
    // Puntos otorgados en la ronda 2 (R2 - Del top 17 al 48)
    // El rank aquí es la posición de esos jugadores en la R2
    R2: {
        // En R2, del 1 al 16 clasifican a R3 (no cobran por R2, cobrarán en R3)
        // Por tanto, las posiciones del 17 en adelante en R2 ganan puntos base
        17:355, 18:350, 19:345, 20:340, 21:335, 22:330, 23:325, 24:320,
        25:315, 26:310, 27:305, 28:300, 29:295, 30:290, 31:285, 32:280,
        33:275, 34:270, 35:265, 36:260, 37:255, 38:250, 39:245, 40:240,
        41:235, 42:230, 43:225, 44:220, 45:215, 46:210, 47:205, 48:200
        // ... por defecto se calculará de 75 hacia abajo si no está en la tabla
    },
    // Puntos otorgados en el Open (R1) para los que no llegaron a R2
    R1: {
        // De la pos 49 en adelante del Open
        49:150, 50:150, 51:150, 52:150, 53:150,
        54:125, 55:125, 56:125, 57:125, 58:125,
        59:100, 60:100, 61:100, 62:100, 63:100,
        64:75, 65:75, 66:75, 67:75, 68:75,
        69:50, 70:50, 71:50, 72:50, 73:50, 74:50,
        75:25, 76:25, 77:25, 78:25, 79:25, 80:25, 
        81:0, 82:0, 83:0, 84:0, 85:0, 86:0, 87:0, 
        88:0, 89:0, 90:0, 91:0, 92:0, 93:0, 94:0, 
        95:0, 96:0, 97:0, 98:0, 99:0, 100:0, 101:0, 
        102:0, 103:0, 104:0, 105:0, 106:0, 107:0, 
        108:0, 109:0, 110:0, 111:0, 112:0, 113:0, 
        114:0, 115:0, 116:0, 117:0, 118:0, 119:0, 
        120:0, 121:0, 122:0, 123:0, 124:0
    }
};

// series: ronda (R3 la última de la semana; R2 y R1 las anteriores; R2B y R1B las dos primeras de los clasificatorios de
// 4 rondas: ver careerFormat.js). lobby: jugadores por partida; la tabla de 16 se desplaza para los demás tamaños.
// Partidas de 20: tabla propia por puesto de la semana (R3: 1-20 · R2: 21-60 · R1: 61-100; el 1º de la R3 no suma)
const SERIES_20 = (() => {
    const t = { 1: 0, 2: 600, 3: 580, 4: 560 };
    for (let r = 5; r <= 20; r++) t[r] = 550 - (r - 5) * 10;          // 550 ... 400
    for (let r = 21; r <= 60; r++) t[r] = 350 - (r - 21) * 5;         // 350 ... 155
    for (let r = 61; r <= 100; r++) t[r] = 100 - Math.floor((r - 61) / 10) * 25;   // 100, 75, 50, 25 (de 10 en 10)
    return t;
})();

// Partidas de 30: puntúan 150 jugadores (R3 1-30 · R2 31-90 · R1 91-150). Dúos de 15: puntúan 75 dúos
// (R3 1-15 · R2 16-45 · R1 46-75), por puesto del dúo. El 1º de la R3 no suma (tiene plaza directa).
const SERIES_30 = { 1: 0, 2: 600, 3: 585, 4: 570, 5: 555, 6: 540, 7: 530, 8: 520, 9: 510, 10: 500, 11: 490, 12: 480, 13: 470, 14: 460, 15: 450, 16: 440, 17: 430, 18: 420, 19: 410, 20: 400, 21: 395, 22: 390, 23: 385, 24: 380, 25: 375, 26: 370, 27: 365, 28: 360, 29: 355, 30: 350, 31: 325, 32: 320, 33: 315, 34: 310, 35: 305, 36: 300, 37: 295, 38: 290, 39: 285, 40: 280, 41: 275, 42: 270, 43: 265, 44: 260, 45: 255, 46: 250, 47: 245, 48: 240, 49: 235, 50: 230, 51: 225, 52: 220, 53: 215, 54: 210, 55: 205, 56: 200, 57: 200, 58: 200, 59: 200, 60: 200, 61: 190, 62: 190, 63: 190, 64: 190, 65: 190, 66: 180, 67: 180, 68: 180, 69: 180, 70: 180, 71: 170, 72: 170, 73: 170, 74: 170, 75: 170, 76: 160, 77: 160, 78: 160, 79: 160, 80: 160, 81: 155, 82: 155, 83: 155, 84: 155, 85: 155, 86: 150, 87: 150, 88: 150, 89: 150, 90: 150, 91: 125, 92: 125, 93: 125, 94: 125, 95: 125, 96: 125, 97: 125, 98: 125, 99: 125, 100: 125, 101: 100, 102: 100, 103: 100, 104: 100, 105: 100, 106: 100, 107: 100, 108: 100, 109: 100, 110: 100, 111: 75, 112: 75, 113: 75, 114: 75, 115: 75, 116: 75, 117: 75, 118: 75, 119: 75, 120: 75, 121: 50, 122: 50, 123: 50, 124: 50, 125: 50, 126: 50, 127: 50, 128: 50, 129: 50, 130: 50, 131: 50, 132: 50, 133: 50, 134: 50, 135: 50, 136: 25, 137: 25, 138: 25, 139: 25, 140: 25, 141: 25, 142: 25, 143: 25, 144: 25, 145: 25, 146: 25, 147: 25, 148: 25, 149: 25, 150: 25 };
const SERIES_D30 = { 1: 0, 2: 600, 3: 585, 4: 570, 5: 555, 6: 540, 7: 530, 8: 520, 9: 510, 10: 500, 11: 490, 12: 480, 13: 470, 14: 460, 15: 450, 16: 400, 17: 390, 18: 380, 19: 370, 20: 360, 21: 350, 22: 340, 23: 330, 24: 320, 25: 310, 26: 300, 27: 290, 28: 280, 29: 270, 30: 260, 31: 250, 32: 240, 33: 230, 34: 220, 35: 210, 36: 200, 37: 190, 38: 180, 39: 170, 40: 160, 41: 150, 42: 140, 43: 130, 44: 120, 45: 110, 46: 100, 47: 100, 48: 100, 49: 100, 50: 100, 51: 75, 52: 75, 53: 75, 54: 75, 55: 75, 56: 50, 57: 50, 58: 50, 59: 50, 60: 50, 61: 50, 62: 50, 63: 50, 64: 50, 65: 50, 66: 25, 67: 25, 68: 25, 69: 25, 70: 25, 71: 25, 72: 25, 73: 25, 74: 25, 75: 25 };
export const SERIES_30_TABLE = SERIES_30;

export function calculateSeriesPoints(series, rank, lobby = 16) {
    if (lobby === 30 && ['R3', 'R2', 'R1'].includes(series)) {
        const lo = { R3: 1, R2: 31, R1: 91 }[series], hi = { R3: 30, R2: 90, R1: 150 }[series];
        return rank >= lo && rank <= hi ? SERIES_30[rank] : 0;
    }
    if (lobby === 'D30' && ['R3', 'R2', 'R1'].includes(series)) {   // dúos: puesto del dúo -> puesto de solos
        const lo = { R3: 1, R2: 16, R1: 46 }[series], hi = { R3: 15, R2: 45, R1: 75 }[series];
        return rank >= lo && rank <= hi ? SERIES_D30[rank] : 0;
    }
    if (lobby === 'D30') return rank >= 46 ? (SERIES_D30[rank] || 0) : rank >= 16 ? SERIES_D30[rank] : 0;   // (R2B y R1B: tabla de dúos)
    if (lobby === 20 && ['R3', 'R2', 'R1'].includes(series)) {
        const lo = { R3: 1, R2: 21, R1: 61 }[series], hi = { R3: 20, R2: 60, R1: 100 }[series];
        return rank >= lo && rank <= hi ? SERIES_20[rank] : 0;
    }
    if (series === 'R3' && lobby !== 16 && rank > 16) return Math.max(10, 400 - (rank - 16) * 5);
    const r = adaptSeriesRank(series, rank, lobby); // puesto equivalente en la tabla de 16
    // (quien pasa de ronda no cobra por esta: cobra en la siguiente)
    if (series === 'R2B') return r < 1 ? 0 : Math.max(100, 198 - r * 3);    // 195, 192... (menos que cualquiera que llegó a la R3)
    if (series === 'R1B') return r < 1 ? 0 : Math.max(0, 80 - Math.floor((r - 1) / 5) * 10);
    const t = SERIES_POINTS[series];
    if (t && t[r] !== undefined) return t[r];
    if (series === 'R3') return Math.max(10, 150 - (r - 16) * 10);
    if (series === 'R2') return r < 17 ? 0 : Math.max(5, 200 - (r - 48) * 5);
    if (series === 'R1') return 0;   // (más allá de la tabla: los últimos del Open no suman)
    return 0;
}
