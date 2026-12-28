// ===================== FORMATOS DE LA CARRERA =====================
// Todo lo que depende de los jugadores por partida está aquí, en dos partes:
//
//   1. NÚMEROS (FNCS): una ficha por cada cantidad de jugadores por partida en solos. Para cambiar un
//      formato basta con tocar sus números; para añadir otra cantidad (24, 30...), con añadir su ficha:
//      sale sola en el menú de «Nueva Carrera». checkFormats() comprueba que las cuentas cuadran.
//   2. RONDAS: cómo se juega cada formato (qué día, quién entra y a dónde va cada puesto), montado con
//      esos números. El calendario, los clasificados, los cortes y las pantallas de formato salen de aquí.
//
// Las demás copas (Cash Cup, DreamHack, Winners...) no necesitan ficha: sus cortes se calculan con cupCuts().

// ---------------------------------------------------------------- 1. Números
export const FNCS = {
    16: {
        clasificatorios: {
            1: { r1: 48, r2: 16 },                          // R1: top 48 a R2 · R2: top 16 a R3
            2: { r1aR3: 32, r1aR2: 48, r2: 16, r3: 16 },    // R1: top 32 a R3 y los 48 siguientes a R2 · R2: top 16 a R3 · R3: top 16 a R4
        },
        semis: {
            // [a la final, se mantienen arriba]: el resto baja. lower = los que suben
            1: { directas: 5, upper1: [1, 12], lower1Jug: 32, lower1: 4, upper2: [1, 12], lower2: 4, lower2aL3: 5, upper3: [5, 8], lower3: 2, lcq: 16, lcqGF: 2 },
            2: { directas: 3, heats: 3, heatGF: 4, heatRepesca: 5, repescaGF: 1 },
            3: { directas: 3, heatGF: 4, entran: 4, lcq: 16, lcqGF: 1 },
            4: { directas: 10, topSemana: 3, heatGF: 4, lcq: 16, lcqGF: 2 },
        },
    },
    20: {
        clasificatorios: {
            1: { r1: 60, r2: 20 },
            2: { r1aR3: 40, r1aR2: 60, r2: 20, r3: 20 },
        },
        semis: {
            1: { directas: 5, upper1: [2, 11], lower1Jug: 40, lower1: 9, upper2: [2, 11], lower2: 9, lower2aL3: 0, upper3: [6, 13], lower3: 3, lcq: 20, lcqGF: 2 },
            2: { directas: 4, heats: 3, heatGF: 5, heatRepesca: 6, repescaGF: 1 },
            3: { directas: 4, heatGF: 5, entran: 5, lcq: 20, lcqGF: 1 },
            4: { directas: 12, topSemana: 3, heatGF: 5, lcq: 20, lcqGF: 3 },
        },
    },
    30: {
        clasificatorios: {
            1: { r1: 90, r2: 30 },
            2: { r1aR3: 60, r1aR2: 90, r2: 30, r3: 30 },
        },
        semis: {
            // win: plazas a la Gran Final por victoria (cada partida la gana uno) y games: partidas de esa ronda
            1: { directas: 5, upper1: [5, 20], lower1Jug: 60, lower1: 10, upper2: [5, 20], lower2: 10, lower2aL3: 10, l2Extra: 5, upper3: [10, 15], lower3: 4, lcq: 30, lcqGF: 1,
                 win: { U1: [5, 5], U2: [5, 5], U3: [5, 5] } },
            2: { directas: 6, heats: 3, heatGF: 7, heatRepesca: 10, repescaGF: 3, win: { REP: [3, 3] } },
            3: { directas: 6, heatGF: 7, entran: 7, lcq: 30, lcqGF: 3, win: { H1: [4, 4], H2: [4, 4], H3: [4, 4] } },
            4: { directas: 20, topSemana: 3, heatGF: 7, lcq: 30, lcqGF: 3 },
        },
    },
};

// FNCS de Dúos: solo con partidas de 30 jugadores (15 dúos). Los números son dúos.
export const FNCS_DUOS = {
    30: {
        clasificatorios: {
            1: { r1: 45, r2: 15 },
            2: { r1aR3: 30, r1aR2: 45, r2: 15, r3: 15 },
        },
        semis: {
            1: { directas: 5, upper1: [1, 11], lower1Jug: 30, lower1: 4, upper2: [1, 11], lower2: 4, lower2aL3: 5, l2Extra: 1, upper3: [5, 7], lower3: 2, lcq: 15, lcqGF: 1 },
            2: { directas: 2, heats: 3, heatGF: 4, heatRepesca: 5, repescaGF: 1 },
            3: { directas: 2, heatGF: 4, entran: 4, lcq: 15, lcqGF: 1 },
            4: { directas: 9, topSemana: 3, heatGF: 4, lcq: 15, lcqGF: 2 },
        },
    },
};
export const FNCS_DUO_LOBBIES = Object.keys(FNCS_DUOS).map(Number);

export const SOLO_LOBBIES = Object.keys(FNCS).map(Number);   // a elegir al empezar una carrera
export const DUO_LOBBIES = [16, 20, 24, 30];                 // jugadores (8, 10, 12 y 15 dúos)
export const DEFAULT_DUO_LOBBY = 24;

const fncsOf = (L, duos = false) => duos ? FNCS_DUOS[L] : FNCS[L] || FNCS[20];
// Rondas de dúos: preset DUOS_ y nombre «FNCS Dúos ...»
const asDuos = (r) => ({ ...r, preset: `DUOS_${r.preset}`, ...(r.name ? { name: r.name.replace('FNCS ', 'FNCS Dúos ') } : {}) });

// Cortes de las copas para n plazas por partida (jugadores en solos, dúos en dúos)
export function cupCuts(n) {
    return {
        final: n,                       // Cash Cup y Winners Cup: los que llenan una partida
        dhOpen: 2 * n,                  // DreamHack: del Open pasan dos Heats...
        dhHeat: Math.floor(n / 2),      // ...y de cada Heat, la mitad
    };
}

// ---------------------------------------------------------------- 2. Rondas
// Una ronda: { id, name, preset, week, day, pr, cfg, who, to }
//   day   0 lunes ... 6 domingo
//   cfg   cambios sobre el preset (p. ej. { maxGames: 4 })
//   who   quién entra, además de los que mandan otras rondas:
//           { all } todo el roster · { table: [a, b], step, offset } puestos de la tabla acumulada sin contar
//           a los que ya tienen plaza (step 3: uno de cada tres) · { free } todos los que no tienen plaza
//   to    a dónde va cada puesto, en orden: [[ronda, cuántos, 'down'?], ...] ('GF' = plaza en la Gran Final)
const JUE = 3, VIE = 4, SAB = 5, DOM = 6;

export const QUALIFIER_WEEKS = [2, 3];
export const SEMIS_WEEK = 5, LCQ_WEEK = 6, GF_WEEK = 7, DH_WEEK = 8, PR_WEEK = 9;

// series: con qué tabla de Series Points puntúa la ronda (tournament-presets.js: calculateSeriesPoints)
const QUALIFIERS = {
    1: (n) => [
        { id: 'R1', preset: 'FNCS_OPEN', day: VIE, pr: 1.5, series: 'R1', who: { all: true }, to: [['R2', n.r1]] },
        { id: 'R2', preset: 'FNCS_R2', day: SAB, pr: 2, series: 'R2', to: [['R3', n.r2]] },
        { id: 'R3', preset: 'FNCS_R3', day: DOM, pr: 3, series: 'R3', last: true, to: [] },
    ],
    2: (n) => [
        { id: 'R1', preset: 'FNCS_OPEN', day: VIE, pr: 1.5, series: 'R1B', who: { all: true }, to: [['R3', n.r1aR3], ['R2', n.r1aR2]] },
        { id: 'R2', preset: 'FNCS_R2', day: SAB, pr: 1.5, series: 'R2B', to: [['R3', n.r2]] },
        { id: 'R3', preset: 'FNCS_R2', day: SAB, pr: 2, series: 'R2', to: [['R4', n.r3]] },
        { id: 'R4', preset: 'FNCS_R3', day: DOM, pr: 3, series: 'R3', last: true, to: [] },
    ],
};

const LCQ = (n) => [
    { id: 'LCQO', name: 'FNCS LCQ Open', preset: 'FNCS_LCQ_OPEN', phase: 'LCQ', week: LCQ_WEEK, day: SAB, pr: 1.5, who: { free: true }, to: [['LCQF', n.lcq]] },
    { id: 'LCQF', name: 'FNCS LCQ Final', preset: 'FNCS_LCQ_FINAL', phase: 'LCQ', week: LCQ_WEEK, day: DOM, pr: 2, to: [['GF', n.lcqGF]] },
];

const SEMIS = {
    1: (n, L) => {
        const [u1gf, u1up] = n.upper1, [u2gf, u2up] = n.upper2, [u3gf, u3low] = n.upper3;
        const W = { week: SEMIS_WEEK };
        return [
            { ...W, id: 'U1', name: 'FNCS Upper 1', preset: 'FNCS_UPPER1', day: VIE, pr: 3, who: { table: [1, L] }, to: [['GF', u1gf], ['U2', u1up], ['L2', L - u1gf - u1up, 'down']] },
            { ...W, id: 'L1', name: 'FNCS Lower 1', preset: 'FNCS_LOWER1', day: VIE, pr: 2, who: { table: [L + 1, L + n.lower1Jug] }, to: [['U2', n.lower1], ['L2', n.lower1Jug - n.lower1, 'down']] },
            { ...W, id: 'U2', name: 'FNCS Upper 2', preset: 'FNCS_UPPER2', day: SAB, pr: 3, to: [['GF', u2gf], ['U3', u2up], ['L3', L - u2gf - u2up, 'down']] },
            { ...W, id: 'L2', name: 'FNCS Lower 2', preset: 'FNCS_LOWER2', day: SAB, pr: 2, ...(n.l2Extra ? { who: { table: [L + n.lower1Jug + 1, L + n.lower1Jug + n.l2Extra] } } : {}), to: [['U3', n.lower2], ...(n.lower2aL3 ? [['L3', n.lower2aL3]] : [])] },
            { ...W, id: 'U3', name: 'FNCS Upper 3', preset: 'FNCS_UPPER3_REBOOT', day: DOM, pr: 3, to: [['GF', u3gf], ['L3', u3low, 'down']] },
            { ...W, id: 'L3', name: 'FNCS Lower 3', preset: 'FNCS_LOWER3', day: DOM, pr: 2, to: [['GF', n.lower3]] },
            ...LCQ(n),
        ];
    },
    2: (n, L) => [
        ...[JUE, VIE, SAB].slice(0, n.heats).map((day, i) => ({
            id: `H${i + 1}`, name: `FNCS Heat ${i + 1}`, preset: 'FNCS_HEAT', week: SEMIS_WEEK, day, pr: 3,
            who: { table: [1, L * n.heats], step: n.heats, offset: i }, to: [['GF', n.heatGF], ['REP', n.heatRepesca]],
        })),
        { id: 'REP', name: 'FNCS Repesca', preset: 'FNCS_REPESCA', week: SEMIS_WEEK, day: DOM, pr: 2, to: [['GF', n.repescaGF]] },
    ],
    3: (n, L) => [
        { id: 'H1', who: { table: [1, L] }, cfg: { maxGames: 4 }, to: [['GF', n.heatGF], ['H2', L - n.heatGF]] },
        { id: 'H2', who: { table: [L + 1, L + n.entran] }, to: [['GF', n.heatGF], ['H3', L - n.heatGF]] },
        { id: 'H3', who: { table: [L + n.entran + 1, L + 2 * n.entran] }, to: [['GF', n.heatGF]] },
    ].map((r, i) => ({ cfg: { maxGames: 4 }, ...r, name: `FNCS Heat ${i + 1}`, preset: 'FNCS_HEAT_REBOOT', week: SEMIS_WEEK, day: VIE + i, pr: 3 })).concat(LCQ(n)),
    4: (n, L) => [
        { id: 'H1', name: 'FNCS Heat 1', preset: 'FNCS_HEAT', week: SEMIS_WEEK, day: SAB, pr: 3, who: { table: [1, L] }, to: [['GF', n.heatGF]] },
        ...LCQ(n),
    ],
};

export const QUALIFIER_NAMES = { 1: 'Opción 1 · 3 rondas', 2: 'Opción 2 · 4 rondas' };
export const SEMIS_NAMES = { 1: 'Formato 1 · Upper / Lower', 2: 'Formato 2 · Heats', 3: 'Formato 3 · Heats Reboot', 4: 'Formato 4 · Directo' };

// Clasificatorios de una semana (w = 1, 2...): ids 'W1.R1'...
export function qualifierRounds(L, option, w, week, duos = false) {
    const rs = QUALIFIERS[option](fncsOf(L, duos).clasificatorios[option]);
    const key = (id) => `W${w}.${id}`;
    return rs.map(r => ({ ...r, id: key(r.id), name: `FNCS ${r.id} Semana ${w}`, phase: 'QUALIFIER', fncsWeek: w, week, to: r.to.map(([d, k, dir]) => [key(d), k, dir]) }))
        .map(r => duos ? asDuos(r) : r);
}

// Semifinales y LCQ
// (en dúos, L son jugadores y las rondas se cuentan en dúos: L / 2)
export function semisRounds(L, format, duos = false) {
    const n = fncsOf(L, duos).semis[format];
    return SEMIS[format](n, duos ? L / 2 : L).map(r => {
        const w = n.win?.[r.id];
        const out = { phase: 'SEMI', ...r, ...(w ? { winSeats: w[0], cfg: { ...(r.cfg || {}), maxGames: w[1] } } : {}) };
        return duos ? asDuos(out) : out;
    });
}

// Plazas directas: { n, weekTop }: los weekTop primeros de la última ronda de cada semana y, hasta n, la tabla
export function directSeats(L, format, duos = false) {
    const n = fncsOf(L, duos).semis[format];
    return { n: n.directas, weekTop: n.topSemana || 1 };
}

// Plazas de la Gran Final por vía: [[nombre, plazas], ...]
export function seatList(L, format, duos = false) {
    return [['Directas', directSeats(L, format, duos).n], ...semisRounds(L, format, duos)
        .map(r => [r.name.replace('FNCS Dúos ', '').replace('FNCS ', ''), r.to.filter(t => t[0] === 'GF').reduce((s, t) => s + t[1], 0)]).filter(x => x[1])];
}

// Cuentas que no cuadran (vacía = todo bien): jugadores por ronda y plazas de la Gran Final
export function checkFormats() {
    const bad = [];
    for (const [L, duos] of [...SOLO_LOBBIES.map(l => [l, false]), ...FNCS_DUO_LOBBIES.map(l => [l, true])]) {
        const U = duos ? L / 2 : L;
        const size = (rs) => {
            const inn = {};
            rs.forEach(r => { if (r.who?.table) inn[r.id] = Math.floor((r.who.table[1] - r.who.table[0] + (r.who.step || 1)) / (r.who.step || 1)); });
            rs.forEach(r => r.to.forEach(([d, k]) => { if (d !== 'GF') inn[d] = (inn[d] || 0) + k; }));
            return inn;
        };
        for (const f of Object.keys(SEMIS)) {
            const seats = seatList(L, f, duos).reduce((s, x) => s + x[1], 0);
            if (seats !== U) bad.push(`${L} jugadores${duos ? ' (dúos)' : ''}, formato ${f}: ${seats} plazas en la Gran Final`);
            const rs = semisRounds(L, f, duos), inn = size(rs);
            rs.forEach(r => {
                const out = r.to.reduce((s, t) => s + t[1], 0);
                if (inn[r.id] && out > inn[r.id]) bad.push(`${L} jugadores, formato ${f}, ${r.name}: salen ${out} y entran ${inn[r.id]}`);
                // Con partidas limitadas a un lobby, no puede haber más jugadores que sitio
                if (/UPPER|HEAT|REPESCA|LCQ_FINAL/.test(r.preset) && inn[r.id] > U) bad.push(`${L} jugadores, formato ${f}, ${r.name}: ${inn[r.id]} jugadores`);
            });
        }
    }
    return bad;
}

// Corte («pasan N») de un preset suelto con n plazas por partida; undefined = el del preset
export function presetCut(presetId, L, isDuos) {
    const n = isDuos ? Math.floor(L / 2) : L, c = cupCuts(n), f = fncsOf(L), s1 = f.semis[1];
    switch (presetId.replace('DUOS_', '').replace('SOLO_', '')) {
        case 'CASH_CUP_OPEN': case 'RELOAD_CUP': return c.final;
        case 'DREAMHACK': case 'DREAMHACK_OPEN': return c.dhOpen;
        case 'DREAMHACK_HEAT1': case 'DREAMHACK_HEAT2': return c.dhHeat;
        case 'FNCS_OPEN': return FNCS[L] ? f.clasificatorios[1].r1 : 3 * n;
        case 'FNCS_R2': return FNCS[L] ? f.clasificatorios[1].r2 : n;
        case 'FNCS_LCQ_OPEN': return n;
        case 'FNCS_UPPER1': return s1.upper1[0];
        case 'FNCS_UPPER2': return s1.upper2[0];
        case 'FNCS_UPPER3_REBOOT': return s1.upper3[0];
        case 'FNCS_LOWER1': return s1.lower1;
        case 'FNCS_LOWER2': return s1.lower2;
        case 'FNCS_LOWER3': return s1.lower3;
        case 'FNCS_HEAT': case 'FNCS_HEAT_REBOOT': return Math.round(n / 4);
        default: return undefined;
    }
}

// Series Points: la tabla es la de lobbies de 16 (R3: 1-16 · R2: 17-48 · R1: 49+). Con otro tamaño se desplaza
// para que cada ronda siga empezando donde acaba la siguiente.
// (R2B y R1B: las rondas 2 y 1 de los clasificatorios de 4 rondas)
export function adaptSeriesRank(series, rank, L) {
    const q = fncsOf(L).clasificatorios;
    if (series === 'R2') return rank - (L - 16);
    if (series === 'R2B') return rank - q[2].r2;                        // 1 = el primero que no pasa
    if (series === 'R1') return rank - (q[1].r1 - 48);
    if (series === 'R1B') return rank - (q[2].r1aR3 + q[2].r1aR2);      // 1 = el primero que no pasa
    return rank;
}
