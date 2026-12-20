import { getFormat, presetCutoffTop, adaptSeriesRank } from './careerFormat.js';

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
        description: 'Torneo abierto a todos. 10 partidas en lobbies de 16.',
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
        description: 'Final de la Cash Cup. Los 16 mejores del Open.',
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
        description: 'Ronda 1 de clasificatorios FNCS. Abierto, corte en 48.',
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
        description: 'Ronda 2 FNCS. 48 clasificados, corte en 16.',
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
        description: 'Ronda 3 FNCS. 16 jugadores, 6 partidas.',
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
        description: 'Semifinal FNCS - Upper Bracket Dia 1. 16 jugadores.',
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
        description: 'Semifinal FNCS - Upper Bracket Dia 2. 16 jugadores.',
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
        description: 'Last Chance Qualifier - Final. Top 2 clasifican a Grand Finals.',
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
        description: 'La Gran Final. 16 jugadores, 12 partidas (en la Carrera, 6 el sábado y 6 el domingo).',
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
        description: 'Clasificatorio DreamHack. Abierto, corte en 32.',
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
        description: 'Heat 1 del DreamHack. 16 jugadores, top 8 a la final.',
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
        description: 'Heat 2 del DreamHack. 16 jugadores, top 8 a la final.',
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
        description: 'Cash Cup de Duos, abierta a todos. 10 partidas en lobbies de 24 (12 equipos). Los 12 mejores dúos van a la final.',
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
        description: 'Final de la Duos Cash Cup. 12 equipos, 6 partidas.',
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
        description: 'Cash Cup en solitario, abierta a todos. 10 partidas en lobbies de 20. Los 20 mejores pasan a la Final.',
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
        description: 'Final de la Solo Cash Cup. Los 20 mejores del Open, 6 partidas en lobbies de 20.',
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
        description: 'En solitario, 1 punto por kill y ningún punto por puesto. 6 partidas en lobbies de 20.',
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
        description: 'Lobbies de 20. Tras cada partida salen los últimos de cada lobby (5 al empezar y uno más cada 5 minutos de torneo) hasta quedar 20; esos 20 juegan la última partida. Sin límite de partidas ni de tiempo.',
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
        description: 'DreamHack de Duos. Lobbies de 24 (12 equipos). Kills valen mucho.',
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
        description: 'Heat 1 del DreamHack de Duos. 12 equipos, top 6 a la final.',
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
        description: 'Final del DreamHack de Duos. 12 equipos. Kills valen mucho.',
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
        description: 'Final del DreamHack. 16 jugadores. Kills valen mucho.',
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

// Grand Finals de la Carrera: dos días de 6 partidas con la misma puntuación (el domingo se sigue con lo del sábado)
for (const d of [1, 2]) {
    const id = `FNCS_GRAND_FINALS_D${d}`;
    TOURNAMENT_PRESETS[id] = { ...TOURNAMENT_PRESETS.FNCS_GRAND_FINALS, id, name: `FNCS Grand Finals · Día ${d}`, shortName: `FNCS GF D${d}`, maxGames: 6, maxTime: 60 };
}

export const PRESET_LIST = [
    TOURNAMENT_PRESETS.CASH_CUP_OPEN,
    TOURNAMENT_PRESETS.CASH_CUP_FINAL,
    TOURNAMENT_PRESETS.FNCS_OPEN,
    TOURNAMENT_PRESETS.FNCS_R2,
    TOURNAMENT_PRESETS.FNCS_R3,
    TOURNAMENT_PRESETS.FNCS_GRAND_FINALS,
    TOURNAMENT_PRESETS.DREAMHACK_OPEN,
    TOURNAMENT_PRESETS.DREAMHACK_HEAT1,
    TOURNAMENT_PRESETS.DREAMHACK_FINAL
];

// Formatos de Duos disponibles en "Nuevo Torneo" (ver menu.js).
export const PRESET_LIST_DUOS = [
    TOURNAMENT_PRESETS.DUOS_CASH_CUP_OPEN,
    TOURNAMENT_PRESETS.DUOS_CASH_CUP_FINALS,
    TOURNAMENT_PRESETS.DUOS_DREAMHACK,
    TOURNAMENT_PRESETS.DUOS_DREAMHACK_HEAT1,
    TOURNAMENT_PRESETS.DUOS_DREAMHACK_FINAL
];

// Open (abierto a todos: nivel muy desigual) o cerrado (finales, rondas y heats: solo clasificados)
export function lobbyTypeOf(preset) {
    if (preset.lobbyType) return preset.lobbyType;
    return /OPEN|EVALUATION/.test(preset.id) || preset.id === 'DUOS_DREAMHACK' ? 'open' : 'closed';
}

// lobby: jugadores por partida elegidos en la Carrera (16 por defecto; 20 cambia lobby y cortes, ver careerFormat.js).
// Los presets de Duos (ya de 20) no cambian.
// Puntos por puesto en partidas de 20 jugadores en DreamHack
export const DREAMHACK_PLACEMENTS_20 = { 1: 55, 2: 46, 3: 42, 4: 38, 5: 34, 6: 30, 7: 27, 8: 24, 9: 21, 10: 18, 11: 15, 12: 12, 13: 9, 14: 6, 15: 3, 16: 0, 17: 0, 18: 0, 19: 0, 20: 0 };

// Puntos por puesto en partidas de 20 jugadores (Cash Cup y FNCS)
export const PLACEMENTS_20 = { 1: 40, 2: 32, 3: 28, 4: 24, 5: 21, 6: 18, 7: 16, 8: 14, 9: 12, 10: 10, 11: 8, 12: 6, 13: 6, 14: 4, 15: 4, 16: 0, 17: 0, 18: 0, 19: 0, 20: 0 };

export function getPresetConfig(presetId, lobby = 16) {
    const preset = TOURNAMENT_PRESETS[presetId];
    if (!preset) return null;
    const cfg = {
        presetId: preset.id,
        lobbyType: lobbyTypeOf(preset),
        playersPerMatch: preset.playersPerMatch,
        maxGames: preset.maxGames,
        maxTime: preset.maxTime,
        rebootMode: preset.rebootMode,
        cutoff: { ...preset.cutoff },
        scoring: JSON.parse(JSON.stringify(preset.scoring)),
        isDuos: !!preset.isDuos,
        elimination: preset.elimination ? { ...preset.elimination } : null
    };
    if (lobby !== 16 && preset.playersPerMatch === 16 && !String(presetId).startsWith('DUOS_')) {
        const f = getFormat(lobby);
        cfg.playersPerMatch = lobby;
        const top = presetCutoffTop(presetId, f);
        if (cfg.cutoff.enabled && top !== undefined) cfg.cutoff.top = top;
        for (let r = 17; r <= lobby; r++) if (cfg.scoring.placements[r] === undefined) cfg.scoring.placements[r] = 0;
        // Puntuación propia de los lobbies de 20 (familia 40-32-28...: Cash Cup y FNCS; el 1.º se respeta, p. ej. 1000 en el Reboot).
        // DreamHack (familia 55) tiene la suya (DREAMHACK_PLACEMENTS_20).
        if (lobby === 20 && [40, 1000].includes(preset.scoring.placements[1])) {
            const first = cfg.scoring.placements[1];
            cfg.scoring.placements = { ...PLACEMENTS_20, 1: first };
        } else if (lobby === 20 && preset.scoring.placements[1] === 55) {
            cfg.scoring.placements = { ...DREAMHACK_PLACEMENTS_20 };
        }
    }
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

// lobby: jugadores por partida de la Carrera. Con 20, R2 empieza en el puesto 21 y R1 en el 61: se reutiliza la
// misma tabla desplazada, y R3 prolonga la suya (de 5 en 5) para los puestos 17-20.
export function calculateSeriesPoints(phase, rank, lobby = 16) {
    const f = getFormat(lobby);
    if (phase === 'R3' && lobby !== 16 && rank > 16) return Math.max(10, 400 - (rank - 16) * 5);
    const r = adaptSeriesRank(phase, rank, f); // rango equivalente en la tabla de 16
    if (SERIES_POINTS[phase] && SERIES_POINTS[phase][r] !== undefined) {
        return SERIES_POINTS[phase][r];
    }
    // Lógica dinámica por defecto si no está definido explícitamente en el diccionario:
    if (phase === 'R3') return Math.max(10, 150 - (r - 16) * 10);
    // Quien pasa de ronda (R2 1-16 / R1 1-48, o su equivalente con 20) no cobra por esa ronda: cobra en la siguiente
    if (phase === 'R2') return r < 17 ? 0 : Math.max(5, 200 - (r - 48) * 5);
    if (phase === 'R1') return r < 49 ? 0 : Math.max(1, 50 - Math.floor((r - 49) / 10));
    return 0;
}
