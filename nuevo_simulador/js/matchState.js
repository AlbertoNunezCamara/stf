// ===================== EL ESTADO DE UNA PARTIDA, EN TEXTO =====================
// Pasar una Match a JSON y volver a montarla. Lo usan el guardado del torneo y la copia del invitado online
// (main.js) y las partidas que se mudan de un hilo a otro (fast/LiveThreads.js y fast/liveWorker.js).
import { Match } from './Match.js';
import { MatchPlayer } from './MatchPlayer.js';
import { World } from './World.js';
import { keepIds } from './Loot.js';

// JSON.stringify replacer para serializar una Match: quita las referencias circulares/no
// serializables (globalPlayer/allPlayersInTournament duplicarían todo el roster dentro de
// cada partida; returnToQueueCallback es una función; lastAttacker es otro MatchPlayer y
// puede formar un ciclo real A<->B si se atacaron mutuamente) y las deja como IDs simples
// para poder re-enlazarlas en rehydrateMatch().
//
// Los campos de paso ('_...') de un jugador o de la partida pueden llevar dentro algo que no se puede guardar:
// un rival (_bf, _ninety), una casa con su mapa de puertas (_enter), la puerta que acaba de cruzar (_thru) o el
// objeto que está picando (_weakRef). Con la vista 3D montada, los del mundo llevan además sus mallas (vis /
// _vis) y el guardado entero fallaba por circular. Se quita el campo ENTERO y la IA lo vuelve a calcular: a
// medias (sin el rival o la puerta dentro) daba error al continuar.
function holdsLive(v, depth = 4) {
    if (!v || typeof v !== 'object') return false;
    if (v instanceof MatchPlayer || v instanceof Map || v instanceof Set) return true;
    if (v.isObject3D || v.vis || v._vis) return true;
    if (v.id !== undefined && World.objects && World.objects[v.id] === v) return true;   // árbol, roca, coche...
    if (v.static && v.kind) return true;                                                // pieza de un edificio
    if (depth <= 0) return false;
    for (const k in v) if (k !== 'lastAttacker' && holdsLive(v[k], depth - 1)) return true;   // (lastAttacker va como id)
    return false;
}

export function matchCheckpointReplacer(key, value) {
    if (key === 'vis' || key === '_vis') return undefined;   // mallas de la vista 3D: nunca
    if (key === 'globalPlayer' || key === 'allPlayersInTournament' || key === 'returnToQueueCallback') return undefined;
    if (key === 'lastAttacker') return value ? value.id : null;
    // Dúos: los equipos son los del torneo (con sus jugadores e historiales dentro): solo sus ids
    if (key === 'teamRef') return undefined;
    if (key === 'teamsInMatch') return Array.isArray(value) ? value.map(t => (t && typeof t === 'object') ? t.id : t) : value;
    // Clasificación al empezar (ai/Situation.js): una fila por jugador del torneo, en una lista de números
    if (key === '_standings' && Array.isArray(value)) return { f: value.flatMap(o => [o.id, o.pts, o.n, o.w, o.k, o.out ? 1 : 0]), at0: value.at0 };
    // Cualquier otra referencia a un rival (la IA apunta en cada jugador a quién dispara, a quién presiona...):
    // no se vuelve a enlazar al restaurar y formaba ciclos, con lo que el guardado entero fallaba
    if (value instanceof MatchPlayer && !Array.isArray(this)) return undefined;
    if (value instanceof Map || value instanceof Set) return undefined;   // (en JSON quedan en {}: mejor que se vuelvan a crear)
    if (Array.isArray(value) && key !== 'participants' && key !== 'alivePlayers' && key !== 'deadPlayers' && value[0] instanceof MatchPlayer) return [];
    // Estado táctico temporal de la IA 3D (referencias a otros jugadores, caminos): se recalcula solo
    // (_coverShot: lleva al rival entero dentro, que lleva el suyo... era la mitad del checkpoint)
    if (key === '_coverShot' || key === 'lastThreat' || key === '_threat' || key === '_seekingCover' || key === '_nav' || key === '_bRoute' || key === '_noiseGoal' || key === '_highGround' || key === '_push' || key === '_buildGoal' || key === '_farm' || key === '_fight' || key === '_boxTile') return undefined;
    // Cerebro de la IA (memoria con referencias a otros jugadores, pizarra del dúo): se rehace solo
    if (key === 'brain' || key === 'shootTarget' || key === '_aimAt' || key === '_moveGoal' || key === '_byId' || key === '_boards') return undefined;
    if (key[0] === '_' && (this instanceof MatchPlayer || this instanceof Match) && holdsLive(value)) return undefined;
    // alivePlayers/deadPlayers son los mismos MatchPlayer que participants: se guardan solo sus ids
    // (antes se guardaba cada jugador dos veces). rehydrateMatch() acepta ids u objetos.
    if ((key === 'alivePlayers' || key === 'deadPlayers') && Array.isArray(value)) {
        return value.map(p => (p && typeof p === 'object' && p.id != null) ? p.id : p);
    }
    // Decimales de más (posiciones, ángulos, tiempos con fracción): 3 decimales sobran y el JSON pesa
    // mucho menos. Nunca en ids ni semillas (los cofres usan Math.random() como id).
    if (typeof value === 'number' && !Number.isInteger(value) && Number.isFinite(value) && !/(^id$|Id$|seed|^killer$)/i.test(key)) return Math.round(value * 1000) / 1000;
    return value;
}

// Una partida a texto. Las que se juegan en un hilo (fast/LiveThreads.js) traen el suyo ya hecho (_json)
export const matchJson = (m) => { if (m.finishTick) m.finishTick(); return m._json !== undefined && m._thin ? m._json : JSON.stringify(m, matchCheckpointReplacer); };

// Serializa las partidas en curso (activeMatches) a texto JSON para que "Volver" + "Continuar
// Torneo" las reanude tal cual estaban. Se mete tal cual en el JSON del checkpoint (sin el
// JSON.parse(JSON.stringify()) de antes, que serializaba cada partida dos veces).
const _endedMatchJson = new WeakMap();
export function serializeActiveMatchesJson(matches) {
    return '[' + matches.map(m => {
        if (m.phaseIndex !== -1 || m._thin) return matchJson(m);
        let j = _endedMatchJson.get(m);
        if (j === undefined) _endedMatchJson.set(m, j = matchJson(m));
        return j;
    }).filter(Boolean).join(',') + ']';
}

// Reconstruye una Match (y sus MatchPlayer) a partir del JSON guardado: reasigna el
// prototipo (Object.create se salta el constructor, que reiniciaría todo el estado) y
// vuelve a enlazar las referencias que se quitaron al serializar.
// reuse = la misma partida ya montada (copia del invitado online): se actualizan sus objetos en vez de
// crear otros, para que el visor 3D y la ficha del jugador sigan con los mismos.
export function rehydrateMatch(raw, sim, playersById, reuse = null) {
    const fill = (o, r) => { for (const k of Object.keys(o)) if (!(k in r)) delete o[k]; return Object.assign(o, r); };
    const old = reuse ? new Map(reuse.participants.map(p => [p.id, p])) : null;
    const match = reuse ? fill(reuse, raw) : Object.create(Match.prototype);
    if (!reuse) Object.assign(match, raw);
    match.allPlayersInTournament = sim.allPlayers;
    match.returnToQueueCallback = (p, info) => sim.returnToQueue(p, info);
    if (raw._standings && raw._standings.f) {
        const f = raw._standings.f, all = [];
        for (let i = 0; i < f.length; i += 6) all.push({ id: f[i], pts: f[i + 1], n: f[i + 2], w: f[i + 3], k: f[i + 4], out: !!f[i + 5] });
        all.at0 = raw._standings.at0;
        match._standings = all;
    }

    const byId = new Map();
    const rehydratePlayer = (rawP) => {
        const prev = old && old.get(rawP.id);
        const mp = prev ? fill(prev, rawP) : Object.assign(Object.create(MatchPlayer.prototype), rawP);
        mp.globalPlayer = playersById.get(rawP.id) || null;
        byId.set(mp.id, mp);
        return mp;
    };
    match.participants = (raw.participants || []).map(rehydratePlayer);
    match._byId = byId;   // (lo crea el constructor: sin él, la IA daba error y la partida no avanzaba)
    // Guardados nuevos: ids de participants; guardados antiguos: el jugador entero
    const relink = rawP => (rawP && typeof rawP === 'object') ? (byId.get(rawP.id) || rehydratePlayer(rawP)) : byId.get(rawP);
    match.alivePlayers = (raw.alivePlayers || []).map(relink).filter(Boolean);
    match.deadPlayers = (raw.deadPlayers || []).map(relink).filter(Boolean);
    // lastAttacker se guardó como un id (ver matchCheckpointReplacer): re-enlazarlo al MatchPlayer real
    byId.forEach(mp => {
        if (typeof mp.lastAttacker === 'number') mp.lastAttacker = byId.get(mp.lastAttacker) || null;
        else mp.lastAttacker = null;
    });
    // Dúos: cada uno con su equipo y su compañero
    if (Array.isArray(match.teamsInMatch) && typeof match.teamsInMatch[0] !== 'object') {
        const teams = new Map((sim.teams || []).map(t => [t.id, t]));
        match.teamsInMatch = match.teamsInMatch.map(id => teams.get(id)).filter(Boolean);
        for (const t of match.teamsInMatch) {
            const a = byId.get(t.player1.id), b = byId.get(t.player2.id);
            if (!a || !b) continue;
            a.team = b.team = t.id; a.teamRef = b.teamRef = t;
            a.teammate = b; b.teammate = a;
        }
    }

    keepIds(match);   // (los objetos nuevos, con números que no tenga nadie)
    return match;
}
