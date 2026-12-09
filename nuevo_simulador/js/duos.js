// Dúos de la Carrera: quién juega con quién en los torneos de Duos, y cuánta química tienen.
//
// Funciona como los spots (spotMoves.js), pero en vez de estrellas hay QUÍMICA (0-6):
//   - química natural: algunas parejas se entienden desde el primer día (estilos que encajan + algo de azar);
//   - química aprendida: crece con cada torneo jugado juntos (más si sale bien) y se va olvidando
//     cuando ya no juegan juntos (como las estrellas de un spot que se deja).
// Las parejas se forman entre jugadores libres (los pros con pros, salvo casos raros), empiezan "a prueba"
// y se pueden separar en cualquier momento: por no dar el resultado esperado (sobre todo a prueba y sin
// química), por un cabreo, o porque otro jugador que se ha quedado solo ya ha hablado con uno de ellos.
// Las parejas de los buenos duran más. Todo queda en el tablón de la carrera (tipo 'duos').
//
// Estado en career.duo = { teams: [{ a, b, since, sinceDay, events, strikes, restless }], learned: { 'a-b': n },
//                         splitAt: { 'a-b': día } } (una pareja separada no vuelve hasta pasados REUNITE_DAYS)
// Cada jugador tiene además p.duoSpot (su spot en Duos), independiente de p.spot (el de solos).

import { pickDuoSpot, spotAllowedFor } from './spotMoves.js';

const HUMAN_ID = 999999;          // = play/Human.js (el jugador del usuario no entra en los dúos de la IA)
export const CHEM_MAX = 6;
const INNATE_MAX = 3;             // química natural máxima (desde el primer día)
const LEARN_PER_EVENT = 0.25;     // química que se gana por torneo juntos (+ hasta 0.35 más si sale bien)
const FORGET_PER_DAY = 1 / 10;    // química aprendida que se olvida cada día separados
const TRIAL_EVENTS = 2;           // torneos "a prueba" de una pareja nueva

const FORM_CHANCE = 0.35;         // probabilidad diaria de que un jugador libre busque pareja
const POACH_CHANCE = 0.12;        // probabilidad diaria de que un libre intente llevarse a alguien de otro dúo
const POACH_MARGIN = 7;           // cuánto mejor tiene que ser la nueva pareja para dejar la suya
const ANGER_PER_DAY = 0.0007;     // cabreo al azar, por pareja y día (la mitad en las de pros; más si van mal)
const SPOT_CHANCE = 0.025;        // probabilidad diaria de que un dúo revise su spot
const REUNITE_DAYS = 45;          // días sin volver a juntarse tras separarse

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const ovrOf = (p) => p.ovr ?? Math.round(((p.microGame || 50) + (p.macroGame || 50) + (p.gameSens || 50)) / 3);
const stat = (p, k) => ((p.stats && typeof p.stats[k] === 'number') ? p.stats[k] : 50) / 100;
const isHuman = (p) => p.id === HUMAN_ID || p.isHuman;
export const duoKey = (a, b) => (a < b ? `${a}-${b}` : `${b}-${a}`);

// Hash estable de dos ids (0..1): la parte "de carácter" de la química natural no cambia entre partidas
function pairHash(a, b) {
    let h = 2166136261;
    for (const ch of duoKey(a, b)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
    return ((h >>> 0) % 10000) / 10000;
}

// Química natural (0..INNATE_MAX): estilos que se complementan (uno agresivo y otro que cubre,
// los dos con buena lectura de partida y compostura) + carácter (azar fijo por pareja)
export function innateChem(pa, pb) {
    const aggrDiff = Math.abs(stat(pa, 'aggression') - stat(pb, 'aggression'));
    const complement = 1 - Math.abs(aggrDiff - 0.3) / 0.7;                  // mejor si difieren algo (≈0.3)
    const calm = (stat(pa, 'composure') + stat(pb, 'composure')) / 2;
    const read = (stat(pa, 'perception') + stat(pb, 'perception')) / 2;
    const v = 0.45 * complement + 0.2 * calm + 0.15 * read + 0.9 * pairHash(pa.id, pb.id) - 0.25;
    return clamp(v, 0, 1) * INNATE_MAX;
}

export function chemistryOf(career, pa, pb) {
    const learned = (career.duo && career.duo.learned[duoKey(pa.id, pb.id)]) || 0;
    return Math.min(CHEM_MAX, innateChem(pa, pb) + learned);
}

// Nivel de un jugador para buscar pareja: OVR y, en menor medida, cómo va en el PR
function strengthMap(players) {
    const byPr = [...players].sort((a, b) => (b.prPoints || 0) - (a.prPoints || 0));
    const n = Math.max(1, byPr.length - 1);
    const pct = new Map(byPr.map((p, i) => [p.id, 1 - i / n]));
    return (p) => ovrOf(p) + 8 * ((pct.get(p.id) ?? 0.5) - 0.5);
}

// Lo que quiere p de q como pareja. Los pros quieren pros: la diferencia de nivel penaliza mucho
// (con algo de azar: caso raro de un pro con alguien de otro nivel)
function wantOf(career, s, p, q, noise = 0) {
    const gap = Math.abs(s(p) - s(q));
    const gapPen = Math.pow(Math.max(0, gap - 4), 1.5) * (s(p) >= 80 ? 0.9 : 0.5);
    return s(q) + chemistryOf(career, p, q) * 2.5 - gapPen + noise;
}

const gauss = () => { let u = 0, v = 0; while (!u) u = Math.random(); while (!v) v = Math.random(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

// ¿Se separaron hace poco? Entonces no vuelven a juntarse todavía
const recentSplit = (career, a, b) => {
    const d = career.duo?.splitAt?.[duoKey(a, b)];
    return d !== undefined && (career.spotDay || 0) - d < REUNITE_DAYS;
};

export function teamOf(career, id) {
    return (career.duo?.teams || []).find(t => t.a === id || t.b === id) || null;
}

// Ids de los dúos clasificados a una final de Duos aún por jugar: no se separan hasta jugarla
function lockedIds(career) {
    const ids = new Set();
    for (const e of career.calendar || []) {
        if (e.status !== 'SCHEDULED' || !e.qualifiesFrom) continue;
        const parent = career.calendar.find(x => x.id === e.qualifiesFrom);
        if (parent?.status === 'COMPLETED' && parent.duoTeams && parent.results)
            career._duoTeamsFrom(parent.results, parent.duoTeams, e.qualifyTop).flat().forEach(id => ids.add(id));
    }
    return ids;
}

// Al formarse: el spot del dúo es el de dúos del mejor de los dos (o su spot de solos si no tenía)
function teamSpotFor(pa, pb) {
    const lead = ovrOf(pa) >= ovrOf(pb) ? pa : pb;
    const other = lead === pa ? pb : pa;
    const cand = [lead.duoSpot, other.duoSpot, lead.spot, other.spot].find(s => s && spotAllowedFor(lead, s));
    return cand || lead.spot || other.spot || null;
}

function form(career, pa, pb, news, reason = null) {
    const spot = teamSpotFor(pa, pb);
    pa.duoSpot = spot; pb.duoSpot = spot;
    const t = { a: pa.id, b: pb.id, since: career.currentDate ? { ...career.currentDate } : null, sinceDay: career.spotDay || 0, events: 0, strikes: 0, restless: 0 };
    career.duo.teams.push(t);
    news.push({ kind: 'new', a: { id: pa.id, nombre: pa.nombre }, b: { id: pb.id, nombre: pb.nombre }, chem: Math.round(chemistryOf(career, pa, pb) * 10) / 10, spot, ...(reason ? { reason } : {}) });
    return t;
}

function split(career, t, reason, news, extra = {}) {
    career.duo.teams = career.duo.teams.filter(x => x !== t);
    career.duo.splitAt = career.duo.splitAt || {};
    career.duo.splitAt[duoKey(t.a, t.b)] = career.spotDay || 0;
    const byId = (id) => career.players.find(p => p.id === id);
    const pa = byId(t.a), pb = byId(t.b);
    news.push({ kind: 'split', a: { id: t.a, nombre: pa?.nombre || '' }, b: { id: t.b, nombre: pb?.nombre || '' }, events: t.events, reason, ...extra });
}

// Empareja a los libres. all = true: todos buscan (inicio de carrera); si no, cada uno con FORM_CHANCE
function pairFree(career, s, news, all = false) {
    const teamed = new Set((career.duo.teams || []).flatMap(t => [t.a, t.b]));
    const free = career.players.filter(p => !isHuman(p) && !teamed.has(p.id));
    // Los mejores eligen antes
    free.sort((a, b) => s(b) - s(a));
    const taken = new Set();
    for (const p of free) {
        if (taken.has(p.id)) continue;
        if (!all && Math.random() > FORM_CHANCE * (s(p) >= 80 ? 1.4 : 1)) continue;
        let best = null, bw = -Infinity;
        for (const q of free) {
            if (q === p || taken.has(q.id) || recentSplit(career, p.id, q.id)) continue;
            const w = wantOf(career, s, p, q, gauss() * 3);
            if (w > bw) { bw = w; best = q; }
        }
        if (!best) continue;
        // ¿Acepta el otro? Solo si no tiene una opción libre claramente mejor
        let alt = -Infinity;
        for (const q of free) if (q !== best && q !== p && !taken.has(q.id) && !recentSplit(career, best.id, q.id)) alt = Math.max(alt, wantOf(career, s, best, q));
        if (!all && wantOf(career, s, best, p, gauss() * 3) < alt - 6) continue;
        taken.add(p.id); taken.add(best.id);
        form(career, p, best, news);
    }
}

function ensureDuos(career, news) {
    if (career.duo && Array.isArray(career.duo.teams)) return false;
    career.duo = { teams: [], learned: {} };
    pairFree(career, strengthMap(career.players), news, true);
    return true;
}

// Para Career: dúos actuales como [[idA, idB], ...] (crea los iniciales si hace falta)
export function currentDuoPairs(career) {
    const news = [];
    if (ensureDuos(career, news) && news.length) career.addBulletin({ type: 'duos', kind: 'inicio', items: news });
    return career.duo.teams.map(t => [t.a, t.b]);
}

// ---------------------------------------------------------------- Día a día
export function dailyDuoMoves(career) {
    const news = [];
    const created = ensureDuos(career, news);
    const players = career.players;
    if (players.length < 4) return news;
    const s = strengthMap(players);
    const byId = new Map(players.map(p => [p.id, p]));
    const duo = career.duo;
    const locked = lockedIds(career);

    // Química aprendida de parejas que ya no juegan juntas: se va olvidando
    const active = new Set(duo.teams.map(t => duoKey(t.a, t.b)));
    for (const k of Object.keys(duo.learned)) {
        if (active.has(k)) continue;
        duo.learned[k] -= FORGET_PER_DAY;
        if (duo.learned[k] <= 0.01) delete duo.learned[k];
    }

    for (const k of Object.keys(duo.splitAt || {})) if ((career.spotDay || 0) - duo.splitAt[k] >= REUNITE_DAYS) delete duo.splitAt[k];

    // Parejas con jugadores que ya no están: se deshacen sin aviso
    duo.teams = duo.teams.filter(t => byId.has(t.a) && byId.has(t.b));

    if (!created) {
        // Cabreos al azar (menos entre pros, menos con mucha química)
        for (const t of [...duo.teams]) {
            if (locked.has(t.a)) continue;
            const pa = byId.get(t.a), pb = byId.get(t.b);
            const pro = (s(pa) + s(pb)) / 2 >= 80;
            const chem = chemistryOf(career, pa, pb);
            const p = ANGER_PER_DAY * (pro ? 0.5 : 1) * (1.5 - chem / CHEM_MAX) * (1 + t.strikes);
            if (Math.random() < p) split(career, t, 'cabreo', news);
        }

        // Fichajes: un libre que ya ha hablado con alguien de otro dúo (le compensa claramente a ese jugador)
        const teamed = new Set(duo.teams.flatMap(t => [t.a, t.b]));
        const free = players.filter(p => !isHuman(p) && !teamed.has(p.id)).sort((a, b) => s(b) - s(a));
        for (const f of free) {
            if (teamed.has(f.id) || Math.random() > POACH_CHANCE) continue;
            let best = null, gain = POACH_MARGIN;
            for (const t of duo.teams) {
                if (locked.has(t.a)) continue;
                for (const [qid, mid] of [[t.a, t.b], [t.b, t.a]]) {
                    const q = byId.get(qid), mate = byId.get(mid);
                    if (recentSplit(career, f.id, q.id)) continue;
                    const g = wantOf(career, s, q, f) - wantOf(career, s, q, mate) - t.events * 0.4; // cuesta dejar un dúo asentado
                    if (g > gain && wantOf(career, s, f, q) > s(f) - 10) { gain = g; best = { t, q, mate }; }
                }
            }
            if (!best) continue;
            split(career, best.t, 'fichaje', news, { leaver: { id: best.q.id, nombre: best.q.nombre }, to: { id: f.id, nombre: f.nombre } });
            form(career, best.q, f, news, 'fichaje');
            teamed.add(f.id);
        }

        // Los que se han quedado solos se van emparejando
        pairFree(career, s, news);
    }

    // Cambios de spot de dúo (como los de solos, pero del equipo)
    const leaders = duo.teams.map(t => { const pa = byId.get(t.a), pb = byId.get(t.b); return ovrOf(pa) >= ovrOf(pb) ? pa : pb; });
    const spotMoves = [];
    duo.teams.forEach((t, i) => {
        if (locked.has(t.a)) return;
        const lead = leaders[i];
        if (!lead.duoSpot) return;
        const chance = SPOT_CHANCE * (1 + (t.restless || 0) * 2);
        t.restless = (t.restless || 0) * 0.9;
        if (Math.random() > chance) return;
        const mv = pickDuoSpot(career, lead, leaders, t.restless || 0);
        if (!mv) return;
        const from = lead.duoSpot;
        [byId.get(t.a), byId.get(t.b)].forEach(p => {
            p.duoSpot = mv.to;
            spotMoves.push({ id: p.id, nombre: p.nombre, from, to: mv.to, ...(mv.reason ? { reason: mv.reason } : {}) });
        });
        t.restless = 0;
    });

    if (news.length) career.addBulletin({ type: 'duos', kind: created ? 'inicio' : 'dia', items: news });
    if (spotMoves.length) career.addBulletin({ type: 'spotMoves', kind: 'duos', moves: spotMoves });
    return news;
}

// ---------------------------------------------------------------- Tras un torneo de Duos
// Química que se gana jugando juntos, y "avisos" si el dúo rinde por debajo de lo esperado por su nivel
// (a prueba y sin química, un par de malos torneos bastan para separarse)
export function afterDuoEvent(career, event, results) {
    const pairs = event.duoTeams || [];
    if (!pairs.length || !career.duo) return;
    const byId = new Map(career.players.map(p => [p.id, p]));
    const s = strengthMap(career.players);
    const rankOf = new Map(results.map(r => [r.id, r.rank]));
    const teams = pairs.map(([a, b]) => ({ a, b, pa: byId.get(a), pb: byId.get(b) })).filter(x => x.pa && x.pb && rankOf.has(x.a));
    if (teams.length < 2) return;
    const level = (x) => (s(x.pa) + s(x.pb)) / 2 + chemistryOf(career, x.pa, x.pb) * 0.8;
    const byLevel = [...teams].sort((x, y) => level(y) - level(x));
    const nT = teams.length;
    const maxRank = Math.max(...teams.map(x => rankOf.get(x.a)));
    const news = [];
    const locked = lockedIds(career);
    byLevel.forEach((x, i) => {
        const expected = 1 - i / (nT - 1);
        const actual = maxRank > 1 ? 1 - (rankOf.get(x.a) - 1) / (maxRank - 1) : 1;
        const delta = actual - expected;
        const k = duoKey(x.a, x.b);
        career.duo.learned[k] = Math.min(CHEM_MAX - innateChem(x.pa, x.pb), (career.duo.learned[k] || 0) + LEARN_PER_EVENT + 0.35 * actual);
        const t = career.duo.teams.find(tt => duoKey(tt.a, tt.b) === k);
        if (!t) return;
        t.events++;
        if (delta < -0.15) { t.strikes += delta < -0.35 ? 2 : 1; t.restless = Math.min(1.5, (t.restless || 0) + 0.6); }
        else if (delta > 0.1) t.strikes = Math.max(0, t.strikes - 1);
        if (locked.has(x.a) || !t.strikes) return;
        // Probabilidad de separarse: más a prueba, sin química y entre jugadores flojos
        const trial = t.events <= TRIAL_EVENTS;
        const chem = chemistryOf(career, x.pa, x.pb);
        const pro = (s(x.pa) + s(x.pb)) / 2 >= 80;
        const p = clamp(t.strikes * (trial ? 0.28 : 0.1) * (1.4 - chem / CHEM_MAX) * (pro ? 0.6 : 1), 0, 0.85);
        if (Math.random() < p) split(career, t, trial ? 'prueba' : 'resultados', news, { eventName: event.name });
    });
    if (news.length) career.addBulletin({ type: 'duos', kind: 'evento', eventName: event.name, items: news });
}
