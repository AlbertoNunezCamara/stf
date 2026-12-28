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
import { TOURNAMENT_PRESETS } from './tournament-presets.js';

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
const isHuman = (p) => p.id === HUMAN_ID || (p.id >= 999996 && p.id <= 999998) || p.isHuman;   // (999996-999998: invitados de la Carrera online)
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

// Ids de los dúos clasificados a una final de Duos aún por jugar: no se separan hasta jugarla.
// FNCS de Dúos: tampoco los clasificados a R2/R3/R4, ni, acabados los clasificatorios, los que tienen
// puntos en la tabla (van a semis) o plaza en la Gran Final, hasta que se juega
function lockedIds(career) {
    const ids = new Set();
    for (const e of career.calendar || []) {
        if (e.status === 'SCHEDULED' && e.from && TOURNAMENT_PRESETS[e.presetId]?.isDuos) career.qualifiedIds(e).forEach(id => ids.add(id));
    }
    const gf = career.grandFinal, day2 = career.calendar?.find(e => e.gfDay === 2);
    // (la Gran Final dura dos días: entre uno y otro tampoco se separan los finalistas)
    if (gf && gf.status === 'COMPLETED' && day2?.status === 'SCHEDULED' && TOURNAMENT_PRESETS[gf.presetId]?.isDuos) (gf.results || []).forEach(r => ids.add(r.id));
    if (gf && gf.status === 'SCHEDULED' && TOURNAMENT_PRESETS[gf.presetId]?.isDuos && career.calendar.some(e => e.last) && career.calendar.filter(e => e.last).every(e => e.status === 'COMPLETED')) {
        career.fncsTable().forEach(p => { if (p.total > 0) ids.add(p.id); });
        career.grandsQualified().forEach(p => ids.add(p.id));
    }
    return ids;
}

// FNCS de Dúos en marcha: los que llevan puntos en la tabla casi nunca se separan entre semanas
function fncsCalm(career) {
    const gf = career.grandFinal;
    if (!gf || gf.status !== 'SCHEDULED' || !TOURNAMENT_PRESETS[gf.presetId]?.isDuos) return new Set();
    return new Set(career.fncsTable().filter(p => p.total > 0).map(p => p.id));
}
const FNCS_CALM = 0.12;   // (probabilidad de separarse x0,12)

// Al formarse: el spot del dúo es el de dúos del mejor de los dos (o su spot de solos si no tenía)
function teamSpotFor(pa, pb) {
    const own = [pa, pb].find(p => p.duoPicked && p.duoSpot);   // (lo que marcó un jugador real en el mapa manda)
    if (own) return own.duoSpot;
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
        // Jugadores reales: respuestas a sus peticiones y peticiones que le llegan
        processRequests(career, s, byId, locked, news);

        // Cabreos al azar (menos entre pros, menos con mucha química)
        const calm = fncsCalm(career);
        for (const t of [...duo.teams]) {
            if (locked.has(t.a)) continue;
            const pa = byId.get(t.a), pb = byId.get(t.b);
            const pro = (s(pa) + s(pb)) / 2 >= 80;
            const chem = chemistryOf(career, pa, pb);
            const p = ANGER_PER_DAY * (pro ? 0.5 : 1) * (1.5 - chem / CHEM_MAX) * (1 + t.strikes) * (calm.has(t.a) ? FNCS_CALM : 1);
            if (Math.random() < p) split(career, t, 'cabreo', news);
        }

        // Fichajes: un libre que ya ha hablado con alguien de otro dúo (le compensa claramente a ese jugador)
        const teamed = new Set(duo.teams.flatMap(t => [t.a, t.b]));
        const free = players.filter(p => !isHuman(p) && !teamed.has(p.id)).sort((a, b) => s(b) - s(a));
        for (const f of free) {
            if (teamed.has(f.id) || Math.random() > POACH_CHANCE) continue;
            let best = null, gain = POACH_MARGIN;
            for (const t of duo.teams) {
                if (locked.has(t.a) || (calm.has(t.a) && Math.random() > FNCS_CALM)) continue;
                for (const [qid, mid] of [[t.a, t.b], [t.b, t.a]]) {
                    const q = byId.get(qid), mate = byId.get(mid);
                    if (isHuman(q) || recentSplit(career, f.id, q.id)) continue; // el jugador real decide él (peticiones)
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
        if (!lead.duoSpot || isHuman(byId.get(t.a)) || isHuman(byId.get(t.b))) return;   // (el de un jugador real lo elige él)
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
    const locked = lockedIds(career), calm = fncsCalm(career);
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
        const trial = !t.established && t.events <= TRIAL_EVENTS;
        const chem = chemistryOf(career, x.pa, x.pb);
        const pro = (s(x.pa) + s(x.pb)) / 2 >= 80;
        const p = clamp(t.strikes * (trial ? 0.28 : 0.1) * (1.4 - chem / CHEM_MAX) * (pro ? 0.6 : 1), 0, 0.85) * (calm.has(x.a) ? FNCS_CALM : 1);
        if (Math.random() < p) split(career, t, trial ? 'prueba' : 'resultados', news, { eventName: event.name });
    });
    if (news.length) career.addBulletin({ type: 'duos', kind: 'evento', eventName: event.name, items: news });
}

// ---------------------------------------------------------------- Jugadores reales
// A un jugador real (el del usuario) no se le asigna pareja: la elige él con peticiones, a jugadores con dúo
// o sin él, que contestan al día siguiente. Y los bots a los que les interesa también le escriben a él.
const REQ_EXPIRE_DAYS = 7;          // días que dura sin contestar una petición que le llega
const REQ_INCOMING_CHANCE = 0.04;   // probabilidad diaria de que un bot interesado le escriba
const MAX_INCOMING = 3;             // peticiones pendientes como mucho a la vez

const requestsOf = (career) => (career.duo.requests = career.duo.requests || []);
const mateOf = (career, t, id) => career.players.find(p => p.id === (t.a === id ? t.b : t.a));

export function duoRequestsFor(career, id) {
    const reqs = career.duo?.requests || [];
    return {
        incoming: reqs.filter(r => r.to === id && r.status === 'pending'),
        outgoing: reqs.filter(r => r.from === id && r.status === 'pending')
    };
}

// Junta a pa y pb: si alguno tenía dúo, lo deja (ya lo tenían hablado)
function join(career, pa, pb, news) {
    for (const [p, other] of [[pa, pb], [pb, pa]]) {
        const t = teamOf(career, p.id);
        if (t) split(career, t, 'fichaje', news, { leaver: { id: p.id, nombre: p.nombre }, to: { id: other.id, nombre: other.nombre } });
    }
    form(career, pa, pb, news, 'peticion');
    // Las demás peticiones pendientes de los dos ya no tienen sentido
    for (const r of requestsOf(career)) if (r.status === 'pending' && [r.from, r.to].some(id => id === pa.id || id === pb.id)) r.status = 'cancelled';
}

const newRequest = (career, from, to) => {
    career.duo.reqSeq = (career.duo.reqSeq || 0) + 1;
    const r = { id: career.duo.reqSeq, from, to, day: career.spotDay || 0, status: 'pending' };
    requestsOf(career).push(r);
    return r;
};

export function sendDuoRequest(career, fromId, toId) {
    const news = [];
    ensureDuos(career, news);
    const from = career.players.find(p => p.id === fromId), to = career.players.find(p => p.id === toId);
    if (!from || !to || from === to) return { ok: false, error: 'Jugador no válido' };
    const t = teamOf(career, fromId);
    if (t && (t.a === toId || t.b === toId)) return { ok: false, error: 'Ya jugáis juntos' };
    if (requestsOf(career).some(r => r.status === 'pending' && r.from === fromId && r.to === toId)) return { ok: false, error: 'Ya le has enviado una petición' };
    // Si él ya te la había pedido, enviársela es aceptarla
    const theirs = requestsOf(career).find(r => r.status === 'pending' && r.from === toId && r.to === fromId);
    if (theirs) return answerDuoRequest(career, theirs.id, true);
    newRequest(career, fromId, toId);
    return { ok: true };
}

export function answerDuoRequest(career, reqId, accept) {
    const r = requestsOf(career).find(x => x.id === reqId && x.status === 'pending');
    if (!r) return { ok: false, error: 'La petición ya no está disponible' };
    const from = career.players.find(p => p.id === r.from), to = career.players.find(p => p.id === r.to);
    if (!from || !to) { r.status = 'cancelled'; return { ok: false, error: 'Jugador no válido' }; }
    const news = [];
    if (accept) {
        const locked = lockedIds(career);
        if (locked.has(from.id) || locked.has(to.id)) return { ok: false, error: 'Uno de los dos tiene pendiente una final de Duos con su dúo actual' };
        r.status = 'accepted';
        news.push({ kind: 'answer', a: { id: to.id, nombre: to.nombre }, b: { id: from.id, nombre: from.nombre }, accepted: true });
        join(career, from, to, news);
    } else {
        r.status = 'rejected';
        news.push({ kind: 'answer', a: { id: to.id, nombre: to.nombre }, b: { id: from.id, nombre: from.nombre }, accepted: false });
    }
    career.addBulletin({ type: 'duos', kind: 'peticion', items: news });
    return { ok: true };
}

export function leaveDuo(career, playerId) {
    const t = teamOf(career, playerId);
    if (!t) return { ok: false, error: 'No tiene dúo' };
    if (lockedIds(career).has(playerId)) return { ok: false, error: 'Tenéis pendiente una final de Duos' };
    const news = [];
    const me = career.players.find(p => p.id === playerId);
    split(career, t, 'decision', news, { leaver: { id: playerId, nombre: me?.nombre || '' } });
    career.addBulletin({ type: 'duos', kind: 'peticion', items: news });
    return { ok: true };
}

// Día a día: los bots contestan a las peticiones de los jugadores reales y les envían las suyas
function processRequests(career, s, byId, locked, news) {
    const humans = career.players.filter(isHuman);
    if (!humans.length) return;
    const today = career.spotDay || 0;
    const isFree = (p) => !teamOf(career, p.id);
    // ¿Le compensa a este bot jugar con h? (con dúo: que mejore claramente; libre: que no tenga algo mucho mejor)
    const botWants = (bot, h, noise) => {
        if (locked.has(bot.id) || recentSplit(career, bot.id, h.id)) return false;
        const t = teamOf(career, bot.id);
        if (t) return wantOf(career, s, bot, h, noise) - wantOf(career, s, bot, mateOf(career, t, bot.id)) - t.events * 0.4 > 3;
        let alt = -Infinity;
        for (const q of career.players) if (q !== bot && !isHuman(q) && isFree(q) && !recentSplit(career, bot.id, q.id)) alt = Math.max(alt, wantOf(career, s, bot, q));
        return wantOf(career, s, bot, h, noise) >= alt - 4;
    };
    const ref = (p) => ({ id: p.id, nombre: p.nombre });

    for (const r of [...requestsOf(career)]) {
        if (r.status !== 'pending') continue;
        const from = byId.get(r.from), to = byId.get(r.to);
        if (!from || !to) { r.status = 'cancelled'; continue; }
        if (isHuman(from) && !isHuman(to) && r.day < today) {
            // El bot contesta al día siguiente
            if (botWants(to, from, gauss() * 3) && !locked.has(from.id)) {
                r.status = 'accepted';
                news.push({ kind: 'answer', a: ref(to), b: ref(from), accepted: true });
                join(career, from, to, news);
            } else {
                r.status = 'rejected';
                news.push({ kind: 'answer', a: ref(to), b: ref(from), accepted: false });
            }
        } else if (isHuman(to) && today - r.day >= REQ_EXPIRE_DAYS) {
            r.status = 'expired';
        }
    }

    for (const h of humans) {
        let pending = requestsOf(career).filter(r => r.status === 'pending' && r.to === h.id).length;
        for (const bot of career.players) {
            if (pending >= MAX_INCOMING) break;
            if (isHuman(bot) || Math.random() > REQ_INCOMING_CHANCE) continue;
            const t = teamOf(career, bot.id);
            if (t && (t.a === h.id || t.b === h.id)) continue;
            if (requestsOf(career).some(r => r.status === 'pending' && ((r.from === bot.id && r.to === h.id) || (r.from === h.id && r.to === bot.id)))) continue;
            if (!botWants(bot, h, gauss() * 2)) continue;
            newRequest(career, bot.id, h.id);
            news.push({ kind: 'request', a: ref(bot), b: ref(h) });
            pending++;
        }
    }
    // Las cerradas hace más de un mes ya no hacen falta
    career.duo.requests = requestsOf(career).filter(r => r.status === 'pending' || today - r.day < 30);
}

// ---------------------------------------------------------------- Inicio de carrera
// Los dúos del roster (Jugadores → Duos) son las parejas con las que empieza la carrera: ya están
// asentadas (sin periodo de prueba, algo de química de partida) y juegan desde su spot de dúo.
// Los que no tienen dúo en el roster se emparejan como siempre. El jugador real no recibe pareja
// (la elige él con peticiones). rosterDuos: [{ player1Id, player2Id, spot }] con ids del roster.
const ROSTER_CHEM = 2;

export function seedRosterDuos(career, rosterDuos = []) {
    career.duo = { teams: [], learned: {} };
    const news = [];
    // Ids del roster → jugador de la carrera (el humano lleva HUMAN_ID y guarda su rosterId)
    const byRoster = new Map(career.players.map(p => [p.rosterId ?? p.id, p]));
    const used = new Set();
    for (const d of rosterDuos) {
        const pa = byRoster.get(d.player1Id), pb = byRoster.get(d.player2Id);
        if (!pa || !pb || pa === pb || isHuman(pa) || isHuman(pb) || used.has(pa.id) || used.has(pb.id)) continue;
        used.add(pa.id); used.add(pb.id);
        const k = duoKey(pa.id, pb.id);
        career.duo.learned[k] = Math.min(CHEM_MAX - innateChem(pa, pb), ROSTER_CHEM);
        const t = form(career, pa, pb, news, 'roster');
        t.established = true;
        if (d.spot) { pa.duoSpot = d.spot; pb.duoSpot = d.spot; news[news.length - 1].spot = d.spot; }
    }
    pairFree(career, strengthMap(career.players), news, true);
    if (news.length) career.addBulletin({ type: 'duos', kind: 'inicio', items: news });
    return news.length;
}
