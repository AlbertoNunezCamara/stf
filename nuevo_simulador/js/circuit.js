// ===================== CIRCUITO COMPETITIVO DE LA TEMPORADA =====================
// Lo que se elige al empezar cada temporada:
//   { fncs: 'SOLO'|'DUOS', qualifiers: 1|2, semis: 1-4, dreamhack: 'SOLO'|'DUOS', weeks: [id de CUPS o null, una por semana 1-8] }
// y el calendario que sale de ahí (seasonRounds): 9 semanas que empiezan en lunes.
//   Semanas 2, 3, 5, 6 y 7 (fin de semana): FNCS · Semana 8 (fin de semana): DreamHack
//   Semanas 1-8 (martes, y miércoles si hay final): la copa que se ponga en cada una, o ninguna
//   Semana 9 (martes): PR Cup
// Los formatos por jugadores por partida están en careerFormat.js.
import { cupCuts, qualifierRounds, semisRounds, directSeats, QUALIFIER_WEEKS, PR_WEEK, DH_WEEK, GF_WEEK, FNCS_DUO_LOBBIES } from './careerFormat.js';

const MAR = 1, MIE = 2, VIE = 4, SAB = 5, DOM = 6;

// Copas entre semana a elegir. rounds(n): n = plazas por partida (jugadores, o dúos en dúos)
const openFinal = (open, final, prs, names) => (n) => [
    { id: 'O', name: names[0], preset: open, pr: prs[0], who: { all: true }, to: [['F', cupCuts(n).final]] },
    { id: 'F', name: names[1], preset: final, pr: prs[1], day: MIE, to: [] },
];
const single = (preset, pr) => () => [{ id: 'O', name: '', preset, pr, who: { all: true }, to: [] }];
const CASH = ['Open', 'Final'], WIN = ['Ronda 1', 'Final'];

export const CUPS = {
    SOLO_CASH:    { name: 'Solo Cash Cup', icon: 'fa-coins', color: '#10b981', desc: 'Open y Final.', rounds: openFinal('SOLO_CASH_CUP_OPEN', 'SOLO_CASH_CUP_FINAL', [1, 1.5], CASH) },
    DUO_CASH:     { name: 'Duos Cash Cup', duos: true, icon: 'fa-coins', color: '#10b981', desc: 'Open y Final.', rounds: openFinal('DUOS_CASH_CUP_OPEN', 'DUOS_CASH_CUP_FINALS', [1, 1.5], CASH) },
    ELIMINATION:  { name: 'Elimination Cup', icon: 'fa-skull', color: '#8b5cf6', desc: 'En cada partida los últimos quedan fuera del torneo.', rounds: single('ELIMINATION_CUP', 0.5) },
    KILL_RACE:    { name: 'Kill Race', icon: 'fa-crosshairs', color: '#ef4444', desc: 'Solo cuentan las bajas.', rounds: single('KILL_RACE', 0.5) },
    SOLO_SPRINT:  { name: 'Sprint Cup', icon: 'fa-stopwatch', color: '#0ea5e9', desc: 'Una Cash Cup de 10 minutos y 3 partidas como mucho.', rounds: single('SPRINT_CUP', 0.5) },
    DUO_SPRINT:   { name: 'Duos Sprint Cup', duos: true, icon: 'fa-stopwatch', color: '#0ea5e9', desc: 'Una Cash Cup de 10 minutos y 3 partidas como mucho.', rounds: single('DUOS_SPRINT_CUP', 0.5) },
    SOLO_WINNERS: { name: 'Winners Cup', icon: 'fa-crown', color: '#eab308', desc: 'Gana una partida antes de que se llene la Final: una sola partida al día siguiente.', rounds: openFinal('WINNERS_CUP', 'WINNERS_CUP_FINAL', [0, 0.5], WIN) },
    DUO_WINNERS:  { name: 'Duos Winners Cup', duos: true, icon: 'fa-crown', color: '#eab308', desc: 'Ganad una partida antes de que se llene la Final: una sola partida al día siguiente.', rounds: openFinal('DUOS_WINNERS_CUP', 'DUOS_WINNERS_CUP_FINAL', [0, 0.5], WIN) },
    REVERSE:      { name: 'Reverse Cup', icon: 'fa-rotate', color: '#14b8a6', desc: 'Empiezas con muchos puntos y los vas restando: gana quien menos tenga.', rounds: single('REVERSE_CUP', 0.5) },
    SOLO_RELOAD:  { name: 'Reload Cup', reload: true, icon: 'fa-parachute-box', color: '#22d3ee', desc: 'Open y Final en modo Reload: al caer se vuelve a saltar (dos vidas, y cada eliminación devuelve una) hasta el corte.', rounds: openFinal('RELOAD_CUP', 'RELOAD_CUP_FINAL', [1, 1.5], CASH) },
    DUO_RELOAD:   { name: 'Duos Reload Cup', duos: true, reload: true, icon: 'fa-parachute-box', color: '#22d3ee', desc: 'Open y Final en modo Reload: quien cae vuelve junto a su compañero si este sigue en pie, hasta el corte.', rounds: openFinal('DUOS_RELOAD_CUP', 'DUOS_RELOAD_CUP_FINAL', [1, 1.5], CASH) },
    BOUNTY:       { name: 'Bounty Cup', icon: 'fa-bullseye', color: '#f97316', desc: 'Cuanto mejor va tu rival, más puntos da su baja.', rounds: single('BOUNTY_CUP', 0.5) },
};
export const CUP_WEEKS = PR_WEEK - 1;
export const hasFinal = (id) => CUPS[id].rounds(10).length > 1;   // (se juega sola el miércoles)
// Copa de cada semana. (los circuitos de antes llevaban tres copas que se iban turnando hasta la semana 7)
export const cupWeeks = (c) => Array.from({ length: CUP_WEEKS }, (_, i) => {
    const id = c?.weeks ? c.weeks[i] : c?.cups?.length && i < 7 ? c.cups[i % c.cups.length] : null;
    return CUPS[id] ? id : null;
});

// DreamHack: del Open pasan dos Heats (repartidos por posición: 1º, 3º, 5º... y 2º, 4º, 6º...) y de cada uno, la mitad
function dreamhackRounds(kind, n) {
    const d = kind === 'DUOS', c = cupCuts(n), label = d ? 'Duos DreamHack' : 'DreamHack';
    const P = d ? ['DUOS_DREAMHACK', 'DUOS_DREAMHACK_HEAT1', 'DUOS_DREAMHACK_HEAT2', 'DUOS_DREAMHACK_FINAL'] : ['DREAMHACK_OPEN', 'DREAMHACK_HEAT1', 'DREAMHACK_HEAT2', 'DREAMHACK_FINAL'];
    const heat = (i) => ({
        id: `DH.H${i + 1}`, name: `${label} Heat ${i + 1}`, preset: P[i + 1], week: DH_WEEK, day: SAB, pr: 2,
        from: [{ round: 'DH.O', a: 0, b: c.dhOpen, step: 2, offset: i }], to: [['DH.F', c.dhHeat]],
    });
    return [
        { id: 'DH.O', name: `${label} Open`, preset: P[0], week: DH_WEEK, day: VIE, pr: 1.5, who: { all: true }, to: [[`${label} Heats`, c.dhOpen]] },
        heat(0), heat(1),
        { id: 'DH.F', name: `${label} Final`, preset: P[3], week: DH_WEEK, day: DOM, pr: 3, to: [] },
    ];
}

// Todas las rondas de la temporada, en el formato de careerFormat.js (+ lobby: jugadores por partida)
export function seasonRounds(circuit, { solo, duos }) {
    const out = [];
    // Copas entre semana
    const count = {};
    cupWeeks(circuit).forEach((id, i) => {
        if (!id) return;
        const week = i + 1, cup = CUPS[id];
        const L = cup.duos ? duos : solo, n = cup.duos ? Math.floor(L / 2) : L, k = count[id] = (count[id] || 0) + 1;
        const key = (x) => `C${week}.${x}`;
        cup.rounds(n).forEach(r => out.push({ day: MAR, ...r, id: key(r.id), week, cup: id, name: `${cup.name}${r.name ? ` ${r.name}` : ''} #${k}`, lobby: L, to: r.to.map(([d, q]) => [key(d), q]) }));
    });
    out.push({ id: 'PR', name: 'PR Cup', preset: 'PR_CUP', week: PR_WEEK, day: MAR, pr: 3, who: { prTop: solo }, to: [], lobby: solo });
    // FNCS (de solos, o de dúos si se ha elegido y las partidas de dúos son de 30)
    const fd = circuit.fncs === 'DUOS' && FNCS_DUO_LOBBIES.includes(duos), FL = fd ? duos : solo;
    QUALIFIER_WEEKS.forEach((week, i) => out.push(...qualifierRounds(FL, circuit.qualifiers, i + 1, week, fd).map(r => ({ ...r, lobby: FL }))));
    out.push(...semisRounds(FL, circuit.semis, fd).map(r => ({ ...r, lobby: FL })));
    out.push({ id: 'GF', gf: true, duos: fd, week: GF_WEEK, day: SAB, lobby: FL, direct: directSeats(FL, circuit.semis, fd), to: [] });
    // DreamHack
    const dl = circuit.dreamhack === 'DUOS' ? duos : solo;
    out.push(...dreamhackRounds(circuit.dreamhack, circuit.dreamhack === 'DUOS' ? Math.floor(dl / 2) : dl).map(r => ({ ...r, lobby: dl })));
    return out;
}

export function randomCircuit() {
    const pick = (n) => 1 + Math.floor(Math.random() * n);
    const ids = Object.keys(CUPS).map(id => [Math.random(), id]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
    return { fncs: 'SOLO', qualifiers: pick(2), semis: pick(4), dreamhack: Math.random() < 0.5 ? 'SOLO' : 'DUOS', weeks: ids.slice(0, CUP_WEEKS) };
}

// Circuito con lo que falte o no exista ya relleno
export function cleanCircuit(c) {
    const r = randomCircuit();
    if (!c) return r;
    return {
        fncs: c.fncs === 'DUOS' ? 'DUOS' : 'SOLO',
        qualifiers: [1, 2].includes(c.qualifiers) ? c.qualifiers : r.qualifiers,
        semis: [1, 2, 3, 4].includes(c.semis) ? c.semis : r.semis,
        dreamhack: ['SOLO', 'DUOS'].includes(c.dreamhack) ? c.dreamhack : r.dreamhack,
        weeks: c.weeks || c.cups ? cupWeeks(c) : r.weeks,
    };
}
