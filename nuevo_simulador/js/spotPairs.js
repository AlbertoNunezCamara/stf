// Doble spot de los dúos: en un lobby cerrado, un dúo puede quedarse con dos spots pegados como si fueran uno.
// Aquí van las reglas, sin nada de pantalla (lo usan también los hilos de la simulación rápida); el mapa para
// verlos y marcarlos está en spotMap.js.
//   Pegados: como mucho a MAX_GAP y sin ningún otro spot entre medias (con las áreas de mundo.json).
//   Bots: cogen el segundo si no cae nadie ahí. Se decide antes del torneo (planSeconds) y se revisa tras cada
//   partida (reviewSecond): pueden añadirlo, y si se lo disputan lo defienden o lo sueltan según carácter y nivel.
//   Al caer (planDrops): si van libres, uno en cada spot; si les disputan el principal, juntos.
//   Team: spot (principal), spot2 (segundo o null), leadId (quién cae en el principal), drops (de esta partida).
import { CITY_AREAS, SPOT_COORDS, isWithinSpotArea } from './constants_utils.js';
import { areaOf, inPoly } from './townAreas.js';

const MAX_GAP = 5;              // 40 m
const REVIEW_CHANCE = 0.35;     // tras cada partida, probabilidad de mirar si puede añadir un segundo spot

const isHuman = (p) => !!p && (p.id === 999999 || p.id === 999998 || p.isHuman);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const ovrOf = (p) => p?.ovr ?? Math.round(((p?.microGame ?? p?.baseMicro ?? 50) + (p?.macroGame ?? p?.baseMacro ?? 50) + (p?.gameSens ?? p?.baseGameSens ?? 50)) / 3);
const aggrOf = (p) => (typeof p?.stats?.aggression === 'number' ? p.stats.aggression : 50);
export const isSpot = (s) => !!(s && CITY_AREAS[s] && SPOT_COORDS[s]);
export const spotsText = (a, b) => (a && b ? `${a} + ${b}` : a || b || '');

// ---------- Vecinos ----------
export function centerOf(name) {
    const P = areaOf(name);
    let a = 0, x = 0, y = 0;
    for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
        const k = P[j][0] * P[i][1] - P[i][0] * P[j][1];
        a += k; x += (P[j][0] + P[i][0]) * k; y += (P[j][1] + P[i][1]) * k;
    }
    return a ? { x: x / (3 * a), y: y / (3 * a) } : { ...SPOT_COORDS[name] };
}
function nearOnSeg(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = dx * dx + dy * dy || 1;
    const t = clamp(((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L, 0, 1), q = [a[0] + t * dx, a[1] + t * dy];
    return { q, d: Math.hypot(p[0] - q[0], p[1] - q[1]) };
}
// Los dos puntos más cercanos de dos áreas
export function closest(A, B) {
    let best = { d: Infinity };
    for (const [P, Q, flip] of [[A, B, false], [B, A, true]]) for (const p of P) for (let i = 0; i < Q.length; i++) {
        const r = nearOnSeg(p, Q[i], Q[(i + 1) % Q.length]);
        if (r.d < best.d) best = flip ? { d: r.d, a: r.q, b: p } : { d: r.d, a: p, b: r.q };
    }
    return best;
}
// Spot en el que ha caído alguien en (x, y): el del área, el más cercano si se ha quedado a menos de 24 m, o ninguno
export const NO_SPOT = 'Fuera de los spots';
export function landedAt(x, y) {
    const names = Object.keys(CITY_AREAS).filter(isSpot), at = [[x, y], [x + 0.01, y], [x, y + 0.01]];
    const inside = names.find(n => isWithinSpotArea(x, y, n));
    if (inside) return inside;
    const near = names.map(n => ({ n, d: closest(areaOf(n), at).d })).sort((a, b) => a.d - b.d)[0];
    return near && near.d < 3 ? near.n : NO_SPOT;
}
let _key = null, _near = null;
function table() {
    const names = Object.keys(CITY_AREAS).filter(isSpot), polys = names.map(areaOf), key = JSON.stringify(polys);
    if (key === _key) return _near;
    const near = Object.fromEntries(names.map(n => [n, []])), mid = names.map(centerOf);
    // ¿Algún otro spot corta la línea? (sin contar lo que cae dentro de los dos)
    const cut = (i, j, a, b) => {
        for (let k = 1; k < 40; k++) {
            const x = a[0] + (b[0] - a[0]) * k / 40, y = a[1] + (b[1] - a[1]) * k / 40;
            if (inPoly(polys[i], x, y) || inPoly(polys[j], x, y)) continue;
            if (polys.some((P, n) => n !== i && n !== j && inPoly(P, x, y))) return true;
        }
        return false;
    };
    for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
        const c = closest(polys[i], polys[j]);
        if (c.d > MAX_GAP || cut(i, j, c.a, c.b) || cut(i, j, [mid[i].x, mid[i].y], [mid[j].x, mid[j].y])) continue;
        near[names[i]].push(names[j]); near[names[j]].push(names[i]);
    }
    _key = key; _near = near;
    return near;
}
export const neighborsOf = (s) => table()[s] || [];
export const canPair = (a, b) => isSpot(a) && isSpot(b) && neighborsOf(a).includes(b);
// Elección válida { spot, spot2 }, o null (lo que llega por la red o de un guardado)
export function cleanPick(p) {
    if (!p || !isSpot(p.spot)) return null;
    return { spot: p.spot, spot2: canPair(p.spot, p.spot2) ? p.spot2 : null };
}
// ¿Está el punto en la zona del jugador? (sus dos spots cuentan como uno)
export const inZone = (p, x, y) => isWithinSpotArea(x, y, p.spot) || !!(p.spot2 && isWithinSpotArea(x, y, p.spot2));

// ---------- Bots: elegir el segundo spot ----------
export const isClosedDuos = (sim) => !!sim && !!sim.isDuos && (sim.lobbyType === 'closed' || sim.teams.length <= Math.floor(sim.playersPerMatch / 2));

const chests = (s) => CITY_AREAS[s]?.chests || 5;
function pickFree(unit, taken) {
    const free = neighborsOf(unit.spot).filter(s => !taken.has(s)).sort((a, b) => chests(b) - chests(a)).slice(0, 2);
    if (!free.length) return null;
    return free[Math.random() < 0.7 ? 0 : free.length - 1];
}
// Cuantos menos cofres tiene su spot, más le interesa el de al lado
const wants = (unit) => Math.random() < clamp(0.45 + (1 - Math.min(1, chests(unit.spot) / 50)) * 0.45, 0, 0.9);

// units: [{ spot, spot2, ovr }]. Los que traen spot2 undefined son bots por decidir: se les pone un nombre o null
export function planSeconds(units) {
    const taken = new Set();
    units.forEach(u => { if (u.spot) taken.add(u.spot); if (u.spot2) taken.add(u.spot2); });
    for (const u of units.filter(x => x.spot2 === undefined).sort((a, b) => b.ovr + Math.random() * 10 - a.ovr - Math.random() * 10)) {
        u.spot2 = isSpot(u.spot) && wants(u) ? pickFree(u, taken) : null;
        if (u.spot2) taken.add(u.spot2);
    }
    return units;
}
const teamOvr = (t) => (ovrOf(t.player1) + ovrOf(t.player2)) / 2;
const leadOf = (t) => (ovrOf(t.player1) >= ovrOf(t.player2) ? t.player1 : t.player2);
const uses = (t, s) => t.spot === s || t.spot2 === s;
// ¿Se atreve este dúo a pelear un spot con esos rivales?
function dares(team, rivals) {
    const best = Math.max(...rivals.map(teamOvr)), aggr = (aggrOf(team.player1) + aggrOf(team.player2)) / 2;
    return Math.random() < clamp(0.5 + (teamOvr(team) - best) / 30 + (aggr - 50) / 100, 0.08, 0.92);
}

// Al montar un torneo: los dúos de bots que aún no lo tienen decidido (spot2 undefined)
export function planTeams(sim) {
    if (isClosedDuos(sim)) {
        const units = sim.teams.map(t => ({ t, spot: t.spot, spot2: t.spot2 === undefined && (isHuman(t.player1) || isHuman(t.player2)) ? null : t.spot2, ovr: teamOvr(t) }));
        planSeconds(units).forEach(u => { u.t.spot2 = u.spot2; });
    }
    sim.teams.forEach(t => { if (!canPair(t.spot, t.spot2)) t.spot2 = null; });
}

// Tras cada partida de un dúo de bots
export function reviewSecond(sim, team) {
    if (!isClosedDuos(sim) || isHuman(team.player1) || isHuman(team.player2) || !isSpot(team.spot)) return;
    const others = sim.teams.filter(t => t !== team), name = `${team.player1.nombre} x ${team.player2.nombre}`;
    if (team.spot2) {
        const rivals = others.filter(t => uses(t, team.spot2));
        if (!rivals.length || dares(team, rivals)) return;
        sim.logGlobal?.(`📍 ${name} deja ${team.spot2}: se lo disputan`);
        team.spot2 = null;
        return;
    }
    if (Math.random() > REVIEW_CHANCE) return;
    const taken = new Set(others.flatMap(t => [t.spot, t.spot2]).concat(team.spot).filter(Boolean));
    const s = pickFree(team, taken);
    if (!s) return;
    team.spot2 = s;
    sim.logGlobal?.(`📍 ${name} amplía su spot: ${spotsText(team.spot, s)}`);
}

// ---------- Dónde cae cada uno en esta partida ----------
// team.drops = { idJugador: [spot donde cae, el otro spot] } (null = los dos en su único spot)
export function planDrops(sim, teams) {
    const closed = isClosedDuos(sim);
    for (const t of teams) {
        t.drops = null;
        if (!closed || !canPair(t.spot, t.spot2)) continue;
        const rivalsMain = teams.filter(o => o !== t && uses(o, t.spot)), rivals2 = teams.filter(o => o !== t && uses(o, t.spot2));
        const a = t.player1, b = t.player2, human = [a, b].filter(isHuman);
        const main = [t.spot, t.spot2], second = [t.spot2, t.spot];
        if (!rivalsMain.length && !rivals2.length) {
            const lead = [a, b].find(p => p.id === t.leadId && isHuman(p)) || human[0] || leadOf(t);
            t.drops = { [a.id]: a === lead ? main : second, [b.id]: b === lead ? main : second };
        } else {
            // Disputado el principal y libre el otro: los que no se atreven empiezan por el libre (con jugador real, manda él)
            const at = rivalsMain.length && !rivals2.length && !human.length && !dares(t, rivalsMain) ? second : main;
            t.drops = { [a.id]: at, [b.id]: at };
        }
    }
}

// Elección a mano: el dúo del jugador pid (o el equipo team) pasa a caer en pick
export function applyPick(sim, pid, pick, team = null) {
    const t = team || sim?.teams?.find(x => x.player1?.id === pid || x.player2?.id === pid);
    if (!t || !pick) return false;
    t.spot = pick.spot; t.spot2 = pick.spot2 || null; t.leadId = pid;
    return true;
}
