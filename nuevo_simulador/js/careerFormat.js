// Formato de la Carrera según los jugadores por partida (lobby): 16 (el de siempre) o 20.
// Todos los cortes del FNCS, la Cash Cup y el DreamHack salen de aquí.
//
// Cuentas que tienen que cuadrar (las comprueba checkFormat):
//   Upper 1  = u1Gf + u1ToU2 + u1Drop                       = L
//   Upper 2  = u1ToU2 + l1ToU2                              = L  (y = u2Gf + u2ToU3 + u2Drop)
//   Upper 3  = u2ToU3 + l2ToU3                              = L  (y = u3Gf + u3ToL3 + u3Elim)
//   Lower 3  = u2Drop + l2ToL3 + u3ToL3                     = L
//   Grand F. = direct + u1Gf + u2Gf + u3Gf + l3Gf + lcqGf   = L
//   Lower 2  = u1Drop + (l1Size - l1ToU2)                   (31 con 16 · 38 con 20)

const F16 = {
    L: 16,
    r1Top: 48, r2Top: 16, direct: 5,
    u1Size: 16, l1Size: 32,
    u1Gf: 1, u1ToU2: 12, u1Drop: 3,
    l1ToU2: 4,
    u2Gf: 1, u2ToU3: 12, u2Drop: 3,
    l2ToU3: 4, l2ToL3: 5,
    u3Gf: 5, u3ToL3: 8, u3Elim: 3,
    l3Gf: 2,
    lcqTop: 16, lcqGf: 2,
    ccFinal: 16,
    dhOpenTop: 32, dhHeatTop: 8
};

const F20 = {
    L: 20,
    r1Top: 60, r2Top: 20, direct: 5,
    u1Size: 20, l1Size: 40,
    u1Gf: 2, u1ToU2: 11, u1Drop: 7,          // Upper 1: 1-2 final · 3-13 Upper 2 · 14-20 Lower 2
    l1ToU2: 9,                               // Lower 1: 1-9 suben a Upper 2 · 10-40 siguen en Lower 2
    u2Gf: 2, u2ToU3: 11, u2Drop: 7,          // Upper 2: 1-2 final · 3-13 Upper 3 · 14-20 Lower 3
    l2ToU3: 9, l2ToL3: 0,                    // Lower 2: 1-9 suben a Upper 3 · el resto, eliminado
    u3Gf: 6, u3ToL3: 13, u3Elim: 1,          // Upper 3: 1-6 final · 7-19 Lower 3 · 20 eliminado
    l3Gf: 3,
    lcqTop: 20, lcqGf: 2,
    ccFinal: 20,
    dhOpenTop: 40, dhHeatTop: 10
};

export const LOBBY_SIZES = [16, 20];

export function getFormat(L = 16) {
    const f = L === 20 ? F20 : F16;
    return { ...f, l2Size: f.u1Drop + (f.l1Size - f.l1ToU2) };
}

// Devuelve la lista de cuentas que no cuadran (vacía = todo bien)
export function checkFormat(f) {
    const L = f.L, bad = [];
    const chk = (name, got, want = L) => { if (got !== want) bad.push(`${name}: ${got} ≠ ${want}`); };
    chk('Upper 1', f.u1Gf + f.u1ToU2 + f.u1Drop, f.u1Size);
    chk('Upper 2 (entran)', f.u1ToU2 + f.l1ToU2);
    chk('Upper 2 (salen)', f.u2Gf + f.u2ToU3 + f.u2Drop);
    chk('Upper 3 (entran)', f.u2ToU3 + f.l2ToU3);
    chk('Upper 3 (salen)', f.u3Gf + f.u3ToL3 + f.u3Elim);
    chk('Lower 3 (entran)', f.u2Drop + f.l2ToL3 + f.u3ToL3);
    chk('Grand Finals', f.direct + f.u1Gf + f.u2Gf + f.u3Gf + f.l3Gf + f.lcqGf);
    chk('Lower 1', f.l1Size, 2 * L);
    return bad;
}

// Corte ("top") de cada preset con el lobby elegido; undefined = el preset no cambia
export function presetCutoffTop(presetId, f) {
    switch (presetId) {
        case 'CASH_CUP_OPEN': return f.L;
        case 'FNCS_OPEN': return f.r1Top;
        case 'FNCS_R2': return f.r2Top;
        case 'FNCS_UPPER1': return f.u1Gf;
        case 'FNCS_UPPER2': return f.u2Gf;
        case 'FNCS_UPPER3_REBOOT': return f.u3Gf;
        case 'FNCS_LOWER1': return f.l1ToU2;
        case 'FNCS_LOWER2': return f.l2ToU3;
        case 'FNCS_LOWER3': return f.l3Gf;
        case 'FNCS_LCQ_OPEN': return f.lcqTop;
        case 'DREAMHACK_OPEN': return f.dhOpenTop;
        case 'DREAMHACK_HEAT1':
        case 'DREAMHACK_HEAT2': return f.dhHeatTop;
        default: return undefined;
    }
}

// Tramos extra del corte en directo de las semifinales FNCS (Upper/Lower 1-3)
export function fncsCutoffTiers(f) {
    return {
        FNCS_UPPER1: { ascend2Top: f.u1Gf + f.u1ToU2, ascend2Label: 'Se mantienen en Upper 2', descendFrom: f.u1Gf + f.u1ToU2 + 1, descendLabel: 'Descienden a Lower 2' },
        FNCS_UPPER2: { ascend2Top: f.u2Gf + f.u2ToU3, ascend2Label: 'Suben a Upper 3', descendFrom: f.u2Gf + f.u2ToU3 + 1, descendLabel: 'Descienden a Lower 3' },
        FNCS_UPPER3_REBOOT: { descendFrom: f.u3Gf + 1, descendLabel: 'Descienden a Lower 3' },
        FNCS_LOWER1: { descendFrom: f.l1ToU2 + 1, descendLabel: 'FNCS Lower 2' },
        FNCS_LOWER2: f.l2ToL3 > 0
            ? { ascend2Top: f.l2ToU3 + f.l2ToL3, ascend2Label: 'FNCS Lower 3', descendFrom: f.l2ToU3 + f.l2ToL3 + 1, descendLabel: 'Eliminados' }
            : { descendFrom: f.l2ToU3 + 1, descendLabel: 'Eliminados' },
        FNCS_LOWER3: { descendFrom: f.l3Gf + 1, descendLabel: 'Eliminados' }
    };
}

// Puntos de la tabla acumulativa (Series Points) adaptados al lobby: la tabla de 16 se desplaza para que
// cada fase siga empezando donde terminaba la anterior (R3: 1..L · R2: L+1..r1Top · R1: r1Top+1..)
export function adaptSeriesRank(phase, rank, f) {
    if (phase === 'R2') return rank - (f.L - 16);           // L+1 ↔ 17
    if (phase === 'R1') return rank - (f.r1Top - 48);       // r1Top+1 ↔ 49
    return rank;
}
