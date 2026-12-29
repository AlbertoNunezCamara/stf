import { makeVigias, tickVigias } from './vigias.js';
import { mapGrid, heightGrid, RELIEVE_MAPA, charToHeight, charToType, getMapChar, CITY_AREAS, RARITIES, WEAPONS, ITEMS, CHEST_CHANCES, ITEM_POOL, SPOT_COORDS, REBOOT_VAN_SPOTS, isWithinSpotArea, getMapType, getHeight, isObstructed, analyzeMap, SPOTS, JUGADORES } from './constants_utils.js';
import { MatchPlayer, JUMP_MS } from './MatchPlayer.js';
import { World } from './World.js';
import { makeBus, LOADING_MS } from './bus.js';
import * as Builds from './Builds.js';
import * as Brain from './ai/Brain.js';
import * as Situation from './ai/Situation.js';
import { rangeOf } from './ai/Range.js';
import * as Edits from './ai/Edits.js';
import * as Hands from './ai/Hands.js';
import * as Breaks from './ai/Breaks.js';
import * as High from './ai/High.js';
import * as Buildfight from './ai/Buildfight.js';
import * as Targets from './ai/Targets.js';
import * as Aim from './ai/Aim.js';
import * as Expose from './ai/Expose.js';
import * as Gaze from './ai/Gaze.js';
import * as LongGun from './ai/LongGun.js';
import { BODY, MAGS, rifleFalloff, pistolFalloff, shotgunSpread, pelletDamage, pelletsOn, cooling, shotDone } from './ballistics.js';
import * as Peek from './ai/Peek.js';
import * as Prefire from './ai/Prefire.js';
import * as Control from './ai/Control.js';
import * as Siege from './ai/Siege.js';
import * as Mags from './ai/Mags.js';
import * as Nerves from './ai/Nerves.js';
import * as Human from './play/Human.js';
import * as Loot from './Loot.js';
import * as Cloak from './Cloak.js';
import { CHEST_R } from './reach.js';
import * as Carry from './Carry.js';
import * as Reload from './Reload.js';
import { phaseKind, CLOSED_R } from './stormConfig.js';
import { matchStorm, matchSurgeLimits } from './matchRules.js';
import { landedAt } from './spotPairs.js';
import { placeMapBuilds } from './mapBuilds.js';

// Cargador y recarga (ms) de cada arma, para las peleas con el mundo 3D

// Spots en los que cayó un dúo en la partida (para el historial)
function spotsOf(a, b) {
    const s = a.landSpot || a.spot, s2 = b && (b.landSpot || b.spot);
    return s2 && s2 !== s ? { spot: s, spot2: s2 } : { spot: s };
}

// Pasos a medias (los que se reparten entre imágenes) y hasta cuándo se da por hecho que alguien dibuja la partida.
// Fuera de la partida: ni se guardan ni se mandan a los invitados
const parts = new WeakMap(), drawn = new WeakMap();

export class Match {
    constructor(id, globalPlayers, allTournamentPlayers, scoring, returnToQueueCallback, rebootMode = false, teams = null, reload = false) {
        this.id = id;
        this.allPlayersInTournament = allTournamentPlayers; // Store reference for ranking
        this.scoring = scoring;
        this.returnToQueueCallback = returnToQueueCallback;
        this.rebootMode = rebootMode;

        // Duos: cada MatchPlayer debe ATERRIZAR en el spot del EQUIPO, no en el spot
        // individual del jugador en el roster — se calcula antes de crear los MatchPlayer.
        let spotOverrideMap = null;
        if (teams && teams.length > 0) {
            spotOverrideMap = new Map();
            teams.forEach(team => {
                if (!team.spot) return;
                const at = (p) => team.drops?.[p.id]?.[0] || team.spot;   // (doble spot: spotPairs.planDrops)
                if (team.player1) spotOverrideMap.set(team.player1.id, at(team.player1));
                if (team.player2) spotOverrideMap.set(team.player2.id, at(team.player2));
            });
        }

        // Create wrappers
        this.participants = globalPlayers.map(p => new MatchPlayer(p, spotOverrideMap ? spotOverrideMap.get(p.id) : null));

        // Duos (básico): asigna team/teammate/teamRef a cada MatchPlayer del equipo.
        // teams = array de Team (Team.js), null/vacío fuera de Duos.
        this.teamsInMatch = (teams && teams.length > 0) ? teams : null;
        this.REVIVE_DURATION_MS = 4000; // canal de reanimación (compañero derribado)
        this.REBOOT_DURATION_MS = 10000; // canal de reanimación en Reboot Van (compañero muerto del todo)
        this.CARD_DURATION_MS = 60000; // tiempo para recoger la tarjeta de reboot del compañero eliminado
        this.KNOCK_BLEED_RATE = 3; // hp/seg de la "vida roja" del derribado (1 cada 1/3 de segundo)
        // Duos: una Reboot Van en el centro de cada uno de estos 12 spots.
        this.rebootVans = this.teamsInMatch
            ? REBOOT_VAN_SPOTS.map(spot => {
                const coords = SPOT_COORDS[spot];
                // (en suelo libre: el centro del sitio puede caer dentro de un edificio)
                // y con hueco para ella (5,6 m de largo) en llano y sin meterse en paredes ni coches
                const clear = (x, y) => [0, 1, 2, 3, 4, 5, 6, 7].every(k => {
                    const cx = x + Math.cos(k * Math.PI / 4) * 0.36, cy = y + Math.sin(k * Math.PI / 4) * 0.36;
                    return World.isWalkable(cx, cy) && Math.abs(World.heightAt(cx, cy) - World.heightAt(x, y)) < 0.5;
                });
                const w = coords && World.ready && (World.nearestWalkable(coords.x, coords.y, 4, clear) || World.nearestWalkable(coords.x, coords.y, 4));
                return coords ? { spot, x: w ? w.x : coords.x, y: w ? w.y : coords.y } : null;
            }).filter(Boolean)
            : [];
        if (this.teamsInMatch) {
            const byId = new Map(this.participants.map(p => [p.id, p]));
            this.teamsInMatch.forEach(team => {
                const mp1 = byId.get(team.player1.id);
                const mp2 = byId.get(team.player2.id);
                if (mp1 && mp2) {
                    mp1.team = team.id; mp1.teammate = mp2; mp1.teamRef = team;
                    mp2.team = team.id; mp2.teammate = mp1; mp2.teamRef = team;
                    if (team.drops) for (const mp of [mp1, mp2]) mp.spot2 = team.drops[mp.id]?.[1] || null;
                }
            });
        }

        // Snapshot ranking at match start (static while the player is alive)
        const dir = scoring?.placements?.[1] < 0 ? -1 : 1;   // (Reverse Cup: va mejor quien menos puntos tiene)
        const tournamentSortedAtStart = [...allTournamentPlayers].sort(
            (a, b) => ((b.totalPoints || 0) - (a.totalPoints || 0)) * dir || (b.totalKills || 0) - (a.totalKills || 0)
        );
        const totalTournamentPlayersAtStart = tournamentSortedAtStart.length || 1;
        this.participants.forEach(p => {
            const idx = tournamentSortedAtStart.findIndex(x => x && p.globalPlayer && x.id === p.globalPlayer.id);
            p.tournamentRankAtStart = (idx >= 0 ? (idx + 1) : totalTournamentPlayersAtStart);
            p.tournamentTotalPlayersAtStart = totalTournamentPlayersAtStart;
        });

        this._standings = Situation.snapshot(allTournamentPlayers, this.teamsInMatch);   // (clasificación al empezar: ai/Situation.js)

        // Rotation personality is now dynamic per-tick in MatchPlayer (based on confidence).

        // Match State
        this.phaseIndex = 0;
        this.phaseState = 'WAITING'; // 'WAITING' (Notice) or 'CLOSING'
        this.events = [];
        this.startTime = Date.now();
        this.lastPhaseChange = Date.now();
        this.lastUpdateTime = Date.now();

        // Storm Config (4 minutos de partida): fases de matchRules.js (editor de mundo o serie)
        this.STORM_CONFIG = matchStorm(World.worldConfig?.storm);
        // Storm surge: límites por fase (matchRules.js: porcentajes del editor o caps del torneo)
        const surgeLimits = matchSurgeLimits(this.scoring, this.participants.length, !!this.teamsInMatch, this.STORM_CONFIG.length, World.worldConfig?.surge);
        this.surgeLimits = surgeLimits;
        this.STORM_CONFIG.forEach((ph, i) => { ph.surge = surgeLimits[Math.min(i, surgeLimits.length - 1)]; });

        this.reload = null;
        if (reload) Reload.setup(this);   // modo Reload: se muere y se vuelve (Reload.js)

        this.zoneHistory = [{ x: 50, y: 50 }]; // Track all centers for DeadZone calculation
        this.MAP_MARGIN = 12; // Adjusted margin

        // Battle Bus State
        this.bus = makeBus();                       // recorrido y dónde se puede saltar (bus.js)

        // Storm State
        this.storm = {
            prevX: 50, prevY: 50,
            x: 50, y: 50,
            targetX: 50, targetY: 50,
            prevRadius: 100,
            radius: 100,
            targetRadius: 100
        };

        // Init Logic
        this.participants.forEach(p => {
            // Calculate best jump point for each player
            const dx = this.bus.endX - this.bus.startX;
            const dy = this.bus.endY - this.bus.startY;
            const lenSq = dx * dx + dy * dy;
            const dot = ((p.finalTargetX - this.bus.startX) * dx + (p.finalTargetY - this.bus.startY) * dy) / lenSq;
            p.jumpProgress = Math.max(this.bus.q0, Math.min(this.bus.q1, dot));
        });
        this.alivePlayers = [...this.participants];
        this.deadPlayers = [];

        // Storm Surge State
        this.stormSurge = {
            status: 'INACTIVE', // 'INACTIVE', 'WARNING', 'ACTIVE'
            limit: 16,
            threshold: 0,
            playersToDie: 0,
            lastDmgTime: 0,
            forcedActive: false // Track if we must stay active across phase changes
        };

        // Bullet System (Visual only)
        this.bullets = [];
        // Disparos recientes (la IA los "oye" para acudir o alejarse) — ver MatchPlayer._tactics
        this.noises = [];

        // Calculate Tournament Cut Estimate & Stacked Lobby Check
        const totalPointsSum = globalPlayers.reduce((sum, p) => sum + (p.totalPoints || 0), 0);
        const globalAvgPoints = totalPointsSum / globalPlayers.length;

        // Stacked Lobby Criteria:
        // 1. Avg Points of THIS MATCH > Top 25% Player Score in Tournament (Min 50)
        // 2. Avg Stats (Micro+Macro+Sens) > 60 (Per stat average)

        // Use THIS MATCH participants for avgStats, not globalPlayers
        const totalStatsSum = this.participants.reduce((sum, p) => sum + (p.microGame + p.macroGame + p.gameSens), 0);
        // Stats are additive (Max 300 total: 100+100+100), so we just divide by player count to get the average score.
        const avgStats = totalStatsSum / this.participants.length;

        const sortedGlobals = [...globalPlayers].sort((a, b) => ((b.totalPoints || 0) - (a.totalPoints || 0)) * dir);
        const top25Index = Math.floor(sortedGlobals.length * 0.25);
        const top25Score = sortedGlobals[top25Index] ? (sortedGlobals[top25Index].totalPoints || 0) : 0;

        // Calculate Lobby Average Points
        const lobbyPointsSum = this.participants.reduce((sum, p) => sum + (p.globalPlayer.totalPoints || 0), 0);
        const lobbyAvgPoints = lobbyPointsSum / this.participants.length;

        // USER REQUEST: Top 25% score must be at least 50
        this.isStackedLobby = (avgStats > 180) || (lobbyAvgPoints * dir > top25Score * dir && top25Score >= 50);
        // Open o lobby cerrado (finales, rondas, heats): cambia cómo juega la IA (ai/Brain.js)
        this.lobbyType = (typeof window !== 'undefined' && window.sim && window.sim.lobbyType) || 'open';
        if (this.lobbyType === 'closed') this.isStackedLobby = true;

        // USER REQUEST: High Kill mode threshold (Top 30% Microgame)
        const sortedByMicro = [...globalPlayers].sort((a, b) => (b.baseMicro || 0) - (a.baseMicro || 0));
        const top30PercentIdx = Math.floor(sortedByMicro.length * 0.30);
        const microThreshold = sortedByMicro[top30PercentIdx] ? sortedByMicro[top30PercentIdx].baseMicro : 75;

        // El estilo (W-key, pasivo...) ya sale de las sub-stats de cada jugador (ver Stats.styleOf)
        this._byId = new Map(this.participants.map(p => [p.id, p]));

        if (this.isStackedLobby) {
            this.log(`⚠️ LOBBY STACKED DETECTADA - Nivel Alto (AvgPts: ${Math.floor(lobbyAvgPoints)}, AvgStats: ${Math.floor(avgStats)})`, "system");
            this.cautionMultiplier = 1.0;
        } else {
            this.log(`ℹ️ Lobby Normal (AvgPts: ${Math.floor(lobbyAvgPoints)}, AvgStats: ${Math.floor(avgStats)})`, "system");
            this.cautionMultiplier = 0.5; // Double aggression for normal lobbies
        }

        this.participants.forEach(p => {
            p.tournamentCutEstimate = globalAvgPoints + 15;
        });

        // Chest Spawning
        this.chests = [];
        this.spawnChests();
        // Loot en el suelo (Loot.js)
        this.floorLoot = [];

        // Vigías de tormentas: quien lea el barómetro ve un círculo más (vigias.js)
        this.vigias = makeVigias();

        this.updateStormTargets();
        this.log("Partida Iniciada - Autobús despechando", "system");
    }

    // Tras una pausa: mueve hacia delante TODAS las marcas de tiempo (Date.now()) de la partida
    // -- fases, tormenta, cooldowns, memoria y temporizadores del cerebro, ruidos, comunicación
    // del dúo, curas, reanimaciones... -- para que la pausa no cuente como tiempo jugado.
    shiftTime(duration) {
        this.finishTick();
        if (!duration) return;   // (hacia atrás: guardado a cámara rápida, con el reloj adelantado)
        const lo = 1.5e12, hi = Date.now() + 1e9; // cualquier número en este rango es un Date.now()
        const seen = new Set();
        const skip = new Set(['allPlayersInTournament', 'returnToQueueCallback', 'globalPlayer', 'team', 'scoring']);
        const walk = (o) => {
            if (!o || typeof o !== 'object' || seen.has(o)) return;
            if (ArrayBuffer.isView(o) || o.nodeType || o.isObject3D) return;
            seen.add(o);
            if (o instanceof Map) {
                for (const [k, v] of o) {
                    if (typeof v === 'number') { if (v > lo && v < hi) o.set(k, v + duration); } else walk(v);
                }
                return;
            }
            if (o instanceof Set) { for (const v of o) walk(v); return; }
            if (Array.isArray(o)) {
                for (let i = 0; i < o.length; i++) {
                    const v = o[i];
                    if (typeof v === 'number') { if (v > lo && v < hi) o[i] = v + duration; } else walk(v);
                }
                return;
            }
            for (const k in o) {
                if (skip.has(k)) continue;
                const v = o[k];
                if (typeof v === 'number') { if (v > lo && v < hi) o[k] = v + duration; } else if (v && typeof v === 'object') walk(v);
            }
        };
        walk(this);
    }

    spawnChests() {
        for (let cityName in CITY_AREAS) {
            const area = CITY_AREAS[cityName];
            const coords = SPOT_COORDS[cityName];
            const count = World.chestCount?.(cityName) ?? (area.chests || 5);   // (editor de mundo: Cofres)

            for (let i = 0; i < count; i++) {
                let cx, cy;
                if (area.w) {
                    cx = coords.x + (Math.random() - 0.5) * area.w;
                    cy = coords.y + (Math.random() - 0.5) * area.h;
                } else {
                    const ang = Math.random() * Math.PI * 2;
                    const r = Math.random() * area.radius;
                    cx = coords.x + Math.cos(ang) * r;
                    cy = coords.y + Math.sin(ang) * r;
                }
                this.chests.push({
                    id: Math.random(),
                    spot: cityName,
                    x: Math.max(0, Math.min(100, cx)),
                    y: Math.max(0, Math.min(100, cy)),
                    opened: false
                });
            }
        }
    }

    updateStormTargets() {
        const config = this.STORM_CONFIG[this.phaseIndex];
        if (!config) return;

        this.storm.prevX = this.storm.x;
        this.storm.prevY = this.storm.y;
        this.storm.prevRadius = this.storm.radius;
        this.storm.targetRadius = config.radius;

        if (this.phaseIndex === 0) {
            // First circle must be fully inside Map Bounds (0-100)
            const R = config.radius, minC = Math.max(this.MAP_MARGIN, R);
            const maxC = Math.min(100 - this.MAP_MARGIN, 100 - R);
            this.storm.targetX = minC + Math.random() * (maxC - minC);
            this.storm.targetY = minC + Math.random() * (maxC - minC);
        } else {
            // (el que ya estaba decidido desde la fase anterior: es lo que enseñan los Vigías, vigias.js)
            const a = this.storm.after, t = a && a.phase === this.phaseIndex ? a : this.pickZone(this.phaseIndex, this.storm.prevX, this.storm.prevY, this.storm.prevRadius);
            this.storm.targetX = t.x;
            this.storm.targetY = t.y;
            this.zoneHistory.push({ x: t.x, y: t.y });
        }
        // El de después sale de donde acabe este (una fase que no cierra deja la zona como está)
        const st = this.storm, stays = !(config.close > 0), nx = this.STORM_CONFIG[this.phaseIndex + 1];
        st.after = nx ? { phase: this.phaseIndex + 1, radius: nx.radius, ...this.pickZone(this.phaseIndex + 1, stays ? st.prevX : st.targetX, stays ? st.prevY : st.targetY, stays ? st.prevRadius : st.targetRadius) } : null;
    }

    // Centro de la zona de la fase i (>= 1) si la anterior acaba en (px, py) con radio pr
    pickZone(i, px, py, pr) {
        const config = this.STORM_CONFIG[i], R = config.radius;
        let tx, ty;
        const kind = config.kind || phaseKind(config, i);
        if (kind === 'inside') {
            // Phases 1-3: Safe zones (center inside previous circle)
            const maxOffset = Math.max(0, pr - R);
            const ang = Math.random() * Math.PI * 2;
            const dist = Math.random() * maxOffset;
            tx = px + Math.cos(ang) * dist;
            ty = py + Math.sin(ang) * dist;
        } else if (kind === 'edge') {
            // Phase 4: 50/50 Zone (center is exactly on the edge of current safe zone)
            const ang = Math.random() * Math.PI * 2;
            const dist = pr; // Center on the edge
            tx = px + Math.cos(ang) * dist;
            ty = py + Math.sin(ang) * dist;
        } else {
            // Phases 5+: Moving Zones: el centro se desplaza siempre la misma distancia (moveDist);
            // se prueba en varias direcciones hasta caer en tierra lejos del borde del mapa
            const dist = config.moveDist || 4, a0 = Math.random() * Math.PI * 2;
            for (let i = 0; i < 24; i++) {
                const ang = a0 + i * Math.PI * 2 / 24;
                tx = px + Math.cos(ang) * dist;
                ty = py + Math.sin(ang) * dist;
                if (getMapType(tx, ty) !== 'WATER' && getMapChar(tx, ty) !== '0' && !this.isNearMapEdge(tx, ty)) break;
            }
        }

        // STricter Water Clamp: We REALLY don't want water centers
        tx = Math.max(R + 5, Math.min(100 - (R + 5), tx));
        ty = Math.max(R + 5, Math.min(100 - (R + 5), ty));

        // Intensive land finding
        if (kind !== 'moving' && (getMapType(tx, ty) === 'WATER' || this.isNearMapEdge(tx, ty))) {
            for (let r = 2; r < 25; r += 2) {
                let found = false;
                for (let a = 0; a < 12; a++) {
                    let ang = (a / 12) * Math.PI * 2;
                    let nx = tx + Math.cos(ang) * r;
                    let ny = ty + Math.sin(ang) * r;
                    // USER REQUEST: Storm center cannot be '0' (Deep Water)
                    if (getMapType(nx, ny) !== 'WATER' && getMapChar(nx, ny) !== '0' && nx > R && nx < 100 - R && ny > R && ny < 100 - R) {
                        tx = nx; ty = ny; found = true; break;
                    }
                }
                if (found) break;
            }
        }
        return { x: tx, y: ty };
    }

    isNearMapEdge(x, y) {
        return x < 10 || x > 90 || y < 10 || y > 90;
    }

    // Duos: "unidades" vivas = equipos con al menos un miembro vivo (no jugadores sueltos).
    // Fuera de Duos equivale exactamente a alivePlayers.length (comportamiento Solo intacto).
    aliveTeamsUnits() {
        if (!this.teamsInMatch) return this.alivePlayers.length + Reload.waiting(this).length;   // (Reload: quien espera sigue en la partida)
        const ids = new Set();
        this.alivePlayers.forEach(p => ids.add(p.team));
        return ids.size;
    }

    // Rango para puntos de colocación: en Solo, jugadores vivos (incluido el que muere ahora).
    // En Duos, EQUIPOS vivos (incluido el equipo del que muere ahora) — solo tiene sentido
    // cuando el equipo queda eliminado con esta muerte (ver resolvePlacement).
    computeRank(loser) {
        return this.aliveTeamsUnits();
    }

    // Puntos por las bajas de un jugador en esta partida (en individual)
    killPoints(p) {
        return this.bounty ? p.bountyPts || 0 : (p.kills || 0) * this.scoring.kill;
    }

    // Aplica puntos de colocación + sumOfPlacements + matchHistory + vuelta a la cola.
    // Solo: se aplica de inmediato al propio jugador (comportamiento original, intacto).
    // Duos: si el compañero sigue vivo, el equipo AÚN NO está eliminado — se difiere (se
    // guarda un snapshot de kills/tiempo de vida) hasta que el compañero también caiga
    // (entonces se resuelve aquí para AMBOS con la misma colocación de equipo) o hasta que
    // el equipo gane la partida (resuelto en endMatch).
    resolvePlacement(loser, rank, placementPts) {
        if (!loser.team) {
            if (placementPts) loser.globalPlayer.totalPoints += placementPts;
            loser.globalPlayer.sumOfPlacements += rank;
            loser.globalPlayer.matchHistory.unshift({
                matchId: this.id,
                rank,
                kills: loser.kills,
                spot: loser.landSpot || loser.spot,
                points: placementPts + this.killPoints(loser),
                timestamp: Date.now(),
                timeAlive: loser.timeAlive || 0
            });
            this.returnToQueueCallback(loser.globalPlayer, { rank, lobbySize: this.participants.length, elimPerGame: this.elimPerGame });   // (elimPerGame: Elimination Cup)
            return;
        }

        const teammateAlive = loser.teammate && loser.teammate.alive;
        if (teammateAlive) {
            loser._teamDeathSnapshot = { kills: loser.kills || 0, timeAlive: loser.timeAlive || 0 };
            return;
        }

        // El compañero ya estaba muerto: el equipo queda eliminado AHORA.
        // USER REQUEST: en Fortnite el DÚO tiene una puntuación conjunta — no se puntúa por
        // separado y luego se suma (eso duplicaría la colocación). La colocación/puntos van
        // UNA sola vez al equipo (Team.js); cada jugador solo se queda con un registro
        // PERSONAL (matchHistory propio, sin sumar a su puntuación) para que Nemesis/rival
        // más frecuente/gráfica de posición sigan funcionando.
        const mate = loser.teammate;
        const mateSnap = mate
            ? (mate._teamDeathSnapshot || { kills: mate.kills || 0, timeAlive: mate.timeAlive || 0 })
            : { kills: 0, timeAlive: 0 };
        const loserSnap = { kills: loser.kills || 0, timeAlive: loser.timeAlive || 0 };
        const teamKillsThisMatch = loserSnap.kills + mateSnap.kills;
        const teamTimeAlive = Math.max(loserSnap.timeAlive, mateSnap.timeAlive);

        const team = loser.teamRef;
        if (team) {
            if (placementPts) team.totalPoints += placementPts;
            team.sumOfPlacements += rank;
            team.matchHistory.unshift({
                matchId: this.id,
                rank,
                kills: teamKillsThisMatch,
                ...spotsOf(loser, mate),
                points: placementPts + (teamKillsThisMatch * this.scoring.kill),
                timestamp: Date.now(),
                timeAlive: teamTimeAlive
            });
        }

        [{ mp: loser, snap: loserSnap }, { mp: mate, snap: mateSnap }].forEach(({ mp, snap }) => {
            if (!mp || !mp.globalPlayer) return;
            mp.globalPlayer.matchHistory.unshift({
                matchId: this.id,
                rank,
                kills: snap.kills,
                spot: mp.landSpot || mp.spot,
                points: placementPts + (snap.kills * this.scoring.kill), // informativo, no se suma a totalPoints
                timestamp: Date.now(),
                timeAlive: snap.timeAlive
            });
        });

        this.returnToQueueCallback(team);
    }

    // ¿Juega aquí una persona? (sus roturas de los edificios del mapa son las de verdad: Builds.damageMap)
    hasHumanPlayer() {
        return (this.participants || []).some(p => p && p.isHuman);
    }

    // Pantalla de carga (torneos con alguien jugando): la partida espera, con la tormenta y el autocar
    // parados, `loading` ms. Se guardan los que quedan, no una hora: vale con pausas, guardados y en red
    startLoading() { if (!this.tickNo) this.loading = LOADING_MS; }   // (ya empezada, no)
    waitLoading() {
        const now = Date.now();
        this.loading = Math.max(0, this.loading - Math.max(0, now - this.lastUpdateTime));
        this.startTime += now - this.lastUpdateTime;
        this.lastUpdateTime = this.lastPhaseChange = now;
        if (World.ready && !this._chestsPlaced) { World._curMatch = this; try { this.placeChestsInWorld(); } finally { World._curMatch = null; } }   // (el tirón, ahora que no se ve)
    }

    update() {
        if (this.phaseIndex === -1) return; // END
        if (this.loading > 0) { this.waitLoading(); return; }
        this.finishTick();   // (lo que quedara del paso anterior)
        if (this.phaseIndex === -1) return;
        this.tickNo = (this.tickNo || 0) + 1;   // (caché de puntuaciones del surge por tick: ai/Surge.js)
        World._curMatch = this;
        // Si el juego va a tirones, el rato perdido se da en pasos de 50 ms (los normales) y no en uno largo:
        // a pasos largos los bots casi no disparaban ni construían y se los comía la tormenta
        const clock = Date.now, end = clock(), from = this.lastUpdateTime, gap = end - from;
        const n = gap > 75 ? Math.min(40, Math.round(gap / 50)) : 1;
        try {
            for (let i = 1; i < n && this.phaseIndex !== -1; i++) {
                const t = Math.round(from + gap * i / n);
                Date.now = () => t;
                this._update();
                this.tickNo++;
            }
            Date.now = clock;
            if (this.phaseIndex !== -1) this._update(n === 1 && performance.now() < (drawn.get(this) || 0));
        } finally { Date.now = clock; World._curMatch = null; }
    }

    // La partida que se ve en 3D reparte cada paso entre las imágenes que se dibujan hasta el siguiente: con 30
    // jugadores, pensar todos de golpe se comía media imagen 20 veces por segundo. El paso es el mismo (misma
    // hora, mismo orden), solo que hecho a trozos. Lo llama el visor antes de dibujar (Viewer3D.frame)
    spread() {
        const t = performance.now(), k = parts.get(this);
        drawn.set(this, t + 250);   // (si deja de dibujarse, los pasos vuelven a ser enteros)
        if (k) this.runPart(Math.ceil(this.participants.length * (t - k.t0 + 12) / 42));
    }
    finishTick() { if (parts.has(this)) this.runPart(Infinity); }
    // En un hilo (play/localWorker.js): el paso va seguido, de n en n jugadores, para poder atender entre medias lo que
    // hace el jugador. Devuelve si el paso ya está entero
    stepOn(n) {
        const k = parts.get(this);
        drawn.set(this, performance.now() + 250);
        if (k) this.runPart(k.i + n);
        return !parts.has(this);
    }
    runPart(upTo) {
        const k = parts.get(this), clock = Date.now, cur = World._curMatch, all = this.participants;
        if (k.busy) return;
        k.busy = true;
        Date.now = () => k.now;
        World._curMatch = this;
        try {
            for (; k.i < all.length && k.i < upTo; k.i++) this._tickPlayer(all[k.i], k);
            if (k.i >= all.length) { parts.delete(this); this._endTick(k); }
        } catch (err) {
            parts.delete(this);   // (un error suelto de la IA solo pierde ese paso)
            console.error(err);
        } finally { k.busy = false; Date.now = clock; World._curMatch = cur; }
    }

    // split: solo se empieza; los jugadores y el final van en runPart
    _update(split = false) {

        const now = Date.now();
        const dtSec = Math.max(0, (now - this.lastUpdateTime) / 1000);
        this.lastUpdateTime = now;

        // --- MUNDO 3D (IA): presupuesto de caminos, cofres en sitios accesibles, ruido ---
        World.beginTick();
        if (World.ready) Builds.update(this, dtSec, now);
        if (World.ready && !this._chestsPlaced) this.placeChestsInWorld();
        // (las partidas restauradas de un guardado no pasan por el constructor: puede no existir)
        this.noises = (this.noises || []).filter(n => now - n.t < 3000);
        const elapsed = now - this.lastPhaseChange;
        const config = this.STORM_CONFIG[this.phaseIndex];

        this.storm.dmgConfig = config.dmg; // Always update damage for players

        if (this.phaseState === 'WAITING') {
            if (elapsed >= config.wait) {
                if (config.close > 0) {
                    this.phaseState = 'CLOSING';
                    this.lastPhaseChange = now;
                    this.log(`Tormenta cerrándose - ${this.getPhaseName()}`, "system");
                } else {
                    this.goToNextPhase();
                }
            }
        } else {
            // CLOSING logic
            const progress = Math.min(1, elapsed / config.close);
            this.storm.radius = this.storm.prevRadius + (this.storm.targetRadius - this.storm.prevRadius) * progress;
            this.storm.x = this.storm.prevX + (this.storm.targetX - this.storm.prevX) * progress;
            this.storm.y = this.storm.prevY + (this.storm.targetY - this.storm.prevY) * progress;

            // Cerrada del todo: todo es tormenta, también el centro (radio por debajo de 0: stormClosed, stormConfig.js)
            if (progress >= 1 && !(this.storm.targetRadius > 0)) this.storm.radius = CLOSED_R;

            if (progress >= 1) {
                this.goToNextPhase();
            }
        }

        // Update Bus
        if (this.bus.progress < 1) {
            this.bus.progress = Math.min(1, this.bus.progress + this.bus.speed);
            this.bus.x = this.bus.startX + (this.bus.endX - this.bus.startX) * this.bus.progress;
            this.bus.y = this.bus.startY + (this.bus.endY - this.bus.startY) * this.bus.progress;
        }

        Carry.tick(this);   // derribados a cuestas
        if (this.reload) Reload.tick(this, dtSec);

        const k = { now, dtSec, config, i: 0, t0: performance.now() };
        if (split) { parts.set(this, k); return; }
        for (const p of this.participants) this._tickPlayer(p, k);
        this._endTick(k);
    }

    // Update positions and Chest interaction
    _tickPlayer(p, { now, dtSec, config }) {
            if (!p.alive) return;

            // Survival time tracking (seconds)
            p.timeAlive += dtSec;
            // Un jugador de verdad cae donde quiere: se apunta en qué spot ha aterrizado (estadísticas)
            if (p.isHuman && !p.landSpot && !p.inBus && !p.isFlying) p.landSpot = landedAt(p.x, p.y);

            // Con el mundo 3D: aterrizar en suelo libre y no quedarse nunca dentro de un muro
            if (World.ready && !p.inBus) {
                if (p.carriedBy != null) p._fall = null;   // (a cuestas: su sitio es el de quien le lleva)
                else if ((p.isShockwaving || p._mantle) && typeof p._swZ === 'number') {
                    p.z = p._swZ; p._fall = null; // en el aire (onda de choque) o trepando (MatchPlayer): sin choques ni daño de caída
                } else if (p.isFlying) {
                    if (!p._landingSnapped) {
                        const w = World.nearestWalkable(p.finalTargetX, p.finalTargetY, 4);
                        if (w) { p.finalTargetX = w.x; p.finalTargetY = w.y; }
                        p._landingSnapped = true;
                    }
                } else if (!p.isHuman || (p.isKnocked && Date.now() - (p._frameAt || 0) > 250)) { // (el humano tiene su propia física: salto y gravedad, play/Human.js)
                    // Altura real: suelo o lo alto de una construcción (rampas, suelos...)
                    const g = World.heightAt(p.x, p.y);
                    // (feet: los pies sin contar el salto que lleva; con el salto contado se "enganchaba" a lo de arriba)
                    const lastZ = typeof p.z === 'number' ? p.z : g;
                    let prevZ = Math.max(Math.min(g, lastZ), lastZ - (p._hop || 0));
                    p._hop = 0;
                    // (y los suelos y escaleras de los edificios del mapa: los bots entran en las casas)
                    // (bajando una escalera de casa, la superficie de debajo de los pies: MatchPlayer._navZ)
                    const goingDown = typeof p._navZ === 'number' && p._navZ < prevZ - 0.5;
                    const onMap = Builds.mapSurfaceAt(p.x, p.y, goingDown ? prevZ - 1.2 : prevZ);
                    let solidH = World.solidSurfaceAt ? World.solidSurfaceAt(p.x, p.y, prevZ) : -Infinity;
                    if (solidH > prevZ + 1.3 && World.isIndoor(p.x, p.y)) solidH = -Infinity;   // (desde el último piso no se sube al tejado)
                    let z = Math.max(g, Builds.surfaceAt(this, p.x, p.y, prevZ), solidH, onMap);

                    // Si el bot tiene un suelo/rampa por la mitad del cuerpo o en phasing, salta para colocarse encima
                    if (this.builds && this.builds.length) {
                        const gx = Builds.tileOf(p.x), gy = Builds.tileOf(p.y);
                        for (const q of Builds.piecesAt(this, gx, gy)) {
                            if (q.gx === gx && q.gy === gy && (q.kind === 'floor' || q.kind === 'ramp')) {
                                const b = Builds.bottomOf(q);
                                const sh = q.kind === 'floor' ? 0.2 : (Builds.surfaceHeight(q, (p.x / Builds.TILE - gx), (p.y / Builds.TILE - gy)) || 0.4);
                                const surfZ = b + sh;
                                // (solo si de verdad le queda por encima de los pies y no ha subido ya:
                                // de pie encima de un suelo no salta, que antes saltaban sin parar)
                                if (surfZ > prevZ + 0.3 && prevZ + 1.6 > surfZ && z < surfZ - 0.1) {
                                    z = Math.max(z, surfZ + 0.05);
                                    p._jumpUntil = now + JUMP_MS; p._jumpK = 1;
                                    break;
                                }
                            }
                        }
                    }

                    // Subirse a algo lleva un momento: nada de aparecer arriba (corriendo por una rampa no se nota)
                    const top = z;
                    if (z > prevZ) z = Math.max(g, Math.min(z, prevZ + 13 * dtSec));
                    // (salta en un borde: al quedarse sin suelo, cae con gravedad desde donde está)
                    if (p._jumpUntil && now < p._jumpUntil && (p._fall || z < prevZ - 0.7)) { p._jumpUntil = 0; prevZ = lastZ; }

                    // Salto táctico en combate (jump-shot de bots): arco vertical realista
                    if (p._jumpUntil && now < p._jumpUntil) {
                        const K = p._jumpK || 1;   // (esprintando, más alto y más largo)
                        const f = Math.max(0, Math.min(1, 1 - (p._jumpUntil - now) / (JUMP_MS * K)));
                        p._hop = 4 * f * (1 - f) * 1.2 * K * K;
                        p._hop = Math.max(0, Math.min(p._hop, lastZ + 13 * dtSec - z));   // (saltando y subiendo a la vez, tampoco más rápido)
                        z += p._hop;
                        p.airborne = true;
                    } else if (p.airborne && !p.isShockwaving && !p.isFlying) {
                        p.airborne = false;
                    }
                    // Caída con gravedad (le rompieron la base o se tiró), como el jugador (play/Human.js):
                    // si el suelo baja de golpe, cae acelerando; al tocar suelo, daño a partir de 12 m (fallDamage)
                    if (!(p._jumpUntil && now < p._jumpUntil) && (p._fall || z < prevZ - 0.7)) {
                        const F = p._fall || (p._fall = { vz: 0, from: prevZ });
                        F.vz -= 22 * dtSec;
                        const nz = prevZ + F.vz * dtSec;
                        if (nz > z) { z = nz; p.airborne = true; }
                        else {
                            const drop = F.from - z;
                            p._fall = null; p.airborne = false;
                            this.fallDamage(p, drop);
                        }
                    }
                    p.z = z;
                    // Los troncos y las rocas no se atraviesan: se rodean
                    const out = World.vegPush && World.vegPush(p.x, p.y, z);
                    if (out && !Builds.moveBlocked(this, p, p.x, p.y, out[0], out[1]) && !Builds.mapMoveBlocked(p, p.x, p.y, out[0], out[1])) { p.x = out[0]; p.y = out[1]; }
                    const onSolid = World.solidSurfaceAt && World.solidSurfaceAt(p.x, p.y, Math.max(z, top)) > g + 0.3;
                    // (salvo dentro de una casa o subiendo su rampa de entrada)
                    if (z < g + 1.5 && !World.isWalkable(p.x, p.y) && !onSolid && !World.isIndoor(p.x, p.y) && !(onMap > g + 0.05) && !World.nearDoor(p.x, p.y)) {
                        const w = World.nearestWalkable(p.x, p.y, 4);
                        // (andando hasta el borde, no de golpe; muy lejos es que ha caído donde no debía)
                        const wd = w ? Math.hypot(w.x - p.x, w.y - p.y) : 0;
                        const k = wd > 1.5 ? 1 : Math.min(1, 1.1 * dtSec / (wd || 1));
                        if (w) { p.x += (w.x - p.x) * k; p.y += (w.y - p.y) * k; }
                    }
                }
            } else if (p.inBus || p.isFlying) {
                p.z = null;
            }

            // --- DUOS: DERRIBADO — "vida roja" (0-100): baja sola con el tiempo (1 cada 1/3
            // de segundo) y la tormenta también le afecta si está fuera del círculo.
            if (p.isKnocked) {
                p.knockedHp -= dtSec * this.KNOCK_BLEED_RATE * (p.carriedBy != null ? Carry.CARRY_BLEED : 1);
                const distToStormCenter = Math.sqrt((p.x - this.storm.x) ** 2 + (p.y - this.storm.y) ** 2);
                if (distToStormCenter > this.storm.radius) {
                    p.knockedHp -= (this.storm.dmgConfig || 1) * dtSec;
                }
                if (p.knockedHp <= 0) {
                    this.processStormDeath(p, "se desangró");
                }
                // El bot se arrastra (y vuela si le da una granada); el jugador lo hace en su propia física
                else if (!p.isHuman && p.carriedBy == null) p.updatePosition(dtSec, this.getPhaseName(), this.storm, this.participants, this.bus, this.chests, { match: this });
                return;
            }

            // --- DUOS: CANAL DE REANIMACIÓN (el jugador ya está junto a su compañero derribado) ---
            if (p.isReviving && p.teammate && p.teammate.isKnocked && p.teammate.carriedBy != null) p.isReviving = false;   // (lo lleva alguien)
            if (p.isReviving && p.teammate && p.teammate.isKnocked) {
                p.reviveTimer = (p.reviveTimer > 0 ? p.reviveTimer : this.REVIVE_DURATION_MS) - dtSec * 1000;
                if (p.reviveTimer <= 0) {
                    const mate = p.teammate;
                    mate.isKnocked = false;
                    mate.knockedHp = 100;
                    mate.hp = 60; // vuelve en pie con vida parcial, no al 100%
                    this.clearPendingDeath(mate);
                    p.isReviving = false;
                    p.reviveTimer = 0;
                    this.log(`${p.nombre} reanima a ${mate.nombre}`, "success");
                    if (sim) sim.logGlobal(`${p.nombre} reanimó a ${mate.nombre} (Partida #${this.id})`);
                }
                return; // quieto mientras reanima
            }

            // --- DUOS: REBOOT VAN — el compañero está MUERTO DEL TODO (no derribado): se le
            // puede reanimar yendo a cualquier Reboot Van, con un canal de 10s (como un
            // cofre). El movimiento hacia la van lo decide MatchPlayer (_updatePositionInner);
            // aquí solo se gestiona el canal una vez que ya está junto a ella.
            if (p.isRebooting && p.teammate && !p.teammate.alive && !p.teammate.isKnocked && p.teammate.cardTaken) {
                p.rebootTimer = (p.rebootTimer > 0 ? p.rebootTimer : this.REBOOT_DURATION_MS) - dtSec * 1000;
                // El reboot suena muy fuerte: un ruido por segundo para quien lo oiga (ai/Brain.js)
                if (!p._rebootNoiseAt || Date.now() - p._rebootNoiseAt >= 1000) {
                    p._rebootNoiseAt = Date.now();
                    this.noises.push({ x: p.x, y: p.y, t: p._rebootNoiseAt, id: p.id, team: p.team, kind: 'reboot' });
                }
                if (p.rebootTimer <= 0) {
                    const mate = p.teammate;
                    // Al lado de la furgoneta, hacia quien le devuelve (no dentro de ella)
                    let spawn = p._rebootVanTarget || { x: p.x, y: p.y };
                    const vd = Math.hypot(p.x - spawn.x, p.y - spawn.y);
                    const side = vd > 0.05 ? { x: spawn.x + (p.x - spawn.x) / vd * 0.45, y: spawn.y + (p.y - spawn.y) / vd * 0.45 } : { x: spawn.x + 0.45, y: spawn.y };
                    if (!World.ready || World.isWalkable(side.x, side.y)) spawn = side;
                    this.deadPlayers = this.deadPlayers.filter(x => x !== mate);
                    if (!this.alivePlayers.includes(mate)) this.alivePlayers.push(mate);
                    mate.alive = true;
                    mate.pendingDeath = false;
                    mate.isKnocked = false;
                    mate.hp = 100;
                    mate.shield = 0;
                    mate.x = spawn.x;
                    mate.y = spawn.y;
                    mate.z = World.ready ? World.heightAt(mate.x, mate.y) : 0;
                    mate.inBus = mate.isFlying = mate.airborne = false;
                    mate.vz = 0;
                    if (mate.isHuman) mate.held = 'PICKAXE';
                    // USER REQUEST: vuelve con un fusil común y nada más.
                    mate.inventory = { rifle: { type: 'RIFLE', rarity: 'COMUN', mag: Loot.MAG_SIZE.RIFLE }, shotgun: null, slot3: null, slot4: null, slot5: null };
                    mate.ammoReserve = { RIFLE: 60, SHOTGUN: 0 }; mate._lootDropped = false;
                    mate._teamDeathSnapshot = null;
                    mate._deathSnapshot = null; // por si muere otra vez, que se recalcule desde cero
                    mate.lastAttacker = mate.deathBy = null;
                    mate.cardTaken = false;
                    mate.cardTimer = 0;
                    if (mate.globalPlayer) mate.globalPlayer.timesRebooted = (mate.globalPlayer.timesRebooted || 0) + 1;
                    p.isRebooting = false;
                    p.rebootTimer = 0;
                    p._rebootNoiseAt = 0;
                    this.noises.push({ x: p.x, y: p.y, t: Date.now(), id: p.id, team: p.team, kind: 'reboot', done: true });
                    this.log(`${p.nombre} reanima a ${mate.nombre} en la Reboot Van`, "success");
                    if (sim) sim.logGlobal(`${p.nombre} reanimó a ${mate.nombre} en la Reboot Van (Partida #${this.id})`);
                }
                return; // quieto mientras reanima
            }

            // Chest interaction
            if (!p.inBus && !p.isFlying) {
                if (!p.isOpeningChest) Loot.botTick(this, p, now);
                if (p.isOpeningChest) {
                    p.chestTimer -= 50;
                    if (p.chestTimer <= 0) {
                        this.finishOpeningChest(p);
                    }
                } else {
                    // Look for nearby chest
                    // Los bots, a la misma distancia que el jugador (él, con la tecla E): reach.js
                    const nearest = p.isHuman ? Human.nearestChest(this, p)
                        : this.chests.find(c => Math.abs(c.x - p.x) < 1 && !c.opened && (typeof c.z === 'number'
                            // Colocado en el mundo 3D: al lado y en la misma planta (no a través del techo)
                            ? Math.hypot(c.x - p.x, c.y - p.y) < CHEST_R && Math.abs(c.z - (typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y))) < 2.5
                                && !World.mapHit?.(p.x, p.y, (typeof p.z === 'number' ? p.z : c.z) + 1, c.x, c.y, c.z + 0.6)   // (ni a través de la pared)
                            : Math.hypot(c.x - p.x, c.y - p.y) < CHEST_R));
                    if (p.isHuman && !(p._interact && nearest)) { p._interact = false; /* espera a que pulse E junto al cofre */ }
                    else if (nearest) {
                        p._interact = false;
                        p.isOpeningChest = true;
                        p.chestTimer = 500; // 0.5s as requested
                        p.targetChest = nearest;
                        this.noises.push({ x: p.x, y: p.y, t: now, id: p.id, team: p.team, kind: 'chest' });
                    }
                }
            }

            // Move if not opening chest
            if (!p.isOpeningChest) {
                const tournamentInfo = {
                    phaseIndex: this.phaseIndex,
                    killPoint: this.scoring.kill,
                    placementPoints: this.scoring.placements,
                    maxGames: sim ? sim.maxGames : 10,
                    maxTime: sim ? sim.maxTime : 0,
                    elapsed: sim ? (Date.now() - sim.startTime) : 0,
                    elapsedInPhase: (Date.now() - this.lastPhaseChange) / (this.phaseState === 'WAITING' ? config.wait : config.close),
                    timeLeftInPhase: (this.phaseState === 'WAITING' ? config.wait : config.close) - (Date.now() - this.lastPhaseChange),
                    zoneHistory: this.zoneHistory,
                    stormSurgeStatus: this.stormSurge.status,
                    rebootVans: this.rebootVans,
                    noises: this.noises,
                    match: this
                };
                p.updatePosition(dtSec, this.getPhaseName(), this.storm, this.participants, this.bus, this.chests, tournamentInfo);
                // Construcciones (caja, paredes, rampas, conos, tarp) — solo con el mundo 3D
                // (antes, lo que construye un pro: reacción con la pieza que toca, 90s y túnel: ai/Buildfight.js)
                if (!p.isHuman && !Peek.out(p, now) && !Buildfight.tick(this, p, now)) Builds.think(this, p, now);   // (asomado: no se construye delante)
            }
    }

    _endTick({ now, dtSec }) {
        this.tickRebootCards(dtSec);
        tickVigias(this, now);

        // --- DISPAROS ---
        // Nada de "dados" de pelea por pareja: cada jugador dispara a quien su cerebro ha decidido
        // (ai/Brain.js), si le ve y lo tiene a tiro. Una construcción en medio se edita (si es
        // suya) o se rompe a tiros (si es del rival y va a por él).
        if (this._byId === undefined) this._byId = new Map(this.participants.map(p => [p.id, p]));
        const shooters = this.alivePlayers.slice();
        Control.tick(this, now);   // el pulso por las piezas rotas (ai/Control.js)
        Expose.tick(shooters, now);
        for (const p of shooters) Gaze.tick(p, now);   // hacia dónde mira cada bot (ai/Gaze.js)
        const off = Math.floor(Math.random() * Math.max(1, shooters.length));
        for (let k = 0; k < shooters.length; k++) {
            const p = shooters[(k + off) % shooters.length];
            if (p._deny && !p.isHuman && High.denyShot(this, p, now)) continue;   // le rompe la rampa al que le sube (ai/High.js)
            if (p._cut && Siege.cutShot(this, p, now)) continue;   // le rompe la pieza de delante al que rota construido (ai/Siege.js)
            // (a un derribado que llevan a cuestas no se le da: se dispara a quien le lleva)
            if (p.shootTarget && p.shootTarget.carriedBy != null) { const q = Carry.carrierOf(this, p.shootTarget); p.shootTarget = q && q !== p && (p.team == null || q.team !== p.team) ? q : null; }
            const e = p.shootTarget;
            if (!e || !p.alive || p.isKnocked || p.carrying != null || p.pendingDeath || p.inBus || p.isFlying || p.isHealing || p.isOpeningChest || p.isReviving || p.isRebooting) {
                // Perder el objetivo un instante (deja de verle un tick, cambia de idea y vuelve) no
                // le hace reaccionar de nuevo: solo si lleva un rato sin apuntarle
                if (!p._aimLostAt) p._aimLostAt = now;
                else if (now - p._aimLostAt > 800) p._aimAt = null;
                continue;
            }
            p._aimLostAt = 0;
            // A un derribado no se le dispara solo: el jugador lo remata a clics (play/Human.js) y un
            // bot, solo si su cerebro lo ha elegido como objetivo
            if (!e.alive || e.pendingDeath || e.inBus || e.isFlying || (e.isKnocked && (p.isHuman || (p.team != null && e.team === p.team)))) continue;
            if (p._aimAt !== e) {
                // Objetivo nuevo: tarda en reaccionar (reflejos), más si le han pillado por sorpresa
                p._aimAt = e;
                const br = p.brain;
                p._reactAt = now + Prefire.reaction(p, e, Gaze.reaction(p, e, Brain.reactionMs(p, !!(br && now - (br.surprisedAt || 0) < 1500))), now);
            }
            if (e.isKnocked) {   // rematar: blanco fácil, ver resolveFinishingShot
                if (now < (p._reactAt || 0)) continue;
                // (ni a través de paredes ni de construcciones: si le tapa una de otro, la rompe)
                const s = World.ready ? this.sightBetween(p, e, now) : null;
                if (!s || (s.visible && !s.piece)) this.resolveFinishingShot(p, e);
                else if (s.piece && s.piece.owner !== p.id && (p.team == null || s.piece.team !== p.team)) this.shootBuild(p, s.piece, now);
                else if (s.piece && !p.isHuman) Edits.peek(this, p, s.piece, e, now);
                continue;
            }
            const dist = Math.hypot(p.x - e.x, p.y - e.y);
            if (dist > rangeOf('RIFLE')) continue;
            const sight = this.sightBetween(p, e, now);
            if (!sight.visible) {
                // Tapado por un árbol, una roca o una pared de casa: si ha decidido romperlo, le dispara (ai/Breaks.js)
                if (!p.isHuman && now >= (p._reactAt || 0)) Breaks.fireAtCover(this, p, e, now);
                continue;
            }
            const piece = sight.piece;
            if (!piece && !p.isHuman) Aim.track(p, e, Brain.trackSkill(p), now, now < (p._reactAt || 0) || Gaze.off(p, e.x, e.y) > 0.35);   // la mira le va siguiendo
            if (piece) {
                if (now < (p._reactAt || 0)) continue;
                const mine = piece.owner === p.id || (p.team != null && piece.team === p.team);
                if (mine) {
                    if (!p.isHuman && !Peek.wait(p, e, now)) Edits.peek(this, p, piece, e, now); // edita de verdad para asomarse (ai/Edits.js)
                } else if (p.shootMode === 'commit' || (p.shootMode === 'defend' && dist < 3) || Targets.pressWall(this, p, piece, e, dist, now)) {
                    this.shootBuild(p, piece, now);
                }
                continue;
            }
            if (!Hands.sees(p, e, now)) continue;   // (se le acaba de abrir la línea: tarda en reaccionar)
            if (!Gaze.onFoe(p, e)) continue;        // (aún no se ha girado hacia él, o va corriendo hacia otro lado)
            if (!p.isHuman && now >= (p._reactAt || 0) && !Peek.gate(this, p, e, dist, now)) continue;   // vuelve a cubierto entre ráfaga y ráfaga (ai/Peek.js)
            const em = e.brain && e.brain.mem.get(p.id);
            const unaware = e.isHuman ? !Human.awareOf(e, p, now) : (!em || now - em.t > 3000);
            this.worldShot(p, e, dist, this.getPhaseName(), now, unaware);
        }

        // Update bullets
        this.bullets = this.bullets.filter(bullet => {
            bullet.progress += bullet.speed;
            return bullet.progress < 1.0;
        });

        if (this.phaseIndex !== -1 && this.aliveTeamsUnits() <= 1) {
            this.endMatch();
        }

        // --- STORM SURGE LOGIC ---
        if (this.phaseIndex >= 0 && this.phaseIndex < this.STORM_CONFIG.length) {
            const config = this.STORM_CONFIG[this.phaseIndex];
            const limit = config.surge || 100;
            const aliveCount = this.alivePlayers.length;

            if (aliveCount > limit) {
                // Determine status: ACTIVE if we are closing or already had an ACTIVE surge (Accumulative)
                if (this.phaseState === 'CLOSING' || this.stormSurge.status === 'ACTIVE') {
                    if (this.stormSurge.status !== 'ACTIVE') {
                        this.log(`⚠️ STORM SURGE ACTIVADO - Límite: ${limit} jugadores`, "system");
                    }
                    this.stormSurge.status = 'ACTIVE';
                    // Accumulative: The target limit is always the SMALLEST limit encountered during active state
                    this.stormSurge.activeLimit = Math.min(this.stormSurge.activeLimit || Infinity, limit);
                } else {
                    // WARNING mode: Only if not already ACTIVE
                    if (this.stormSurge.status !== 'ACTIVE') {
                        this.stormSurge.status = 'WARNING';
                    }
                }

                const currentEnforcedLimit = (this.stormSurge.status === 'ACTIVE') ? this.stormSurge.activeLimit : limit;
                this.stormSurge.limit = currentEnforcedLimit;
                const playersToDie = aliveCount - currentEnforcedLimit;
                this.stormSurge.playersToDie = playersToDie;

                this.applySurgeStatus(playersToDie);

                // Apply Surge Damage (25 HP every 5 seconds) — por jugador, igual en Solo y Duos.
                // Un derribado ya tiene su propio temporizador de desangrado — no se le aplica
                // daño de surge encima (su hp ya está a 0 a propósito, ver knockPlayer).
                if (this.stormSurge.status === 'ACTIVE') {
                    if (now - this.stormSurge.lastDmgTime >= 5000) {
                        this.stormSurge.lastDmgTime = now;
                        this.alivePlayers.forEach(p => {
                            if (p.surgeStatus === 'BELOW' && !p.isKnocked) {   // (volando también: a diferencia de la tormenta, da igual dónde esté)
                                let damage = 25;
                                // "Jugadores más afectados por Storm Surge": daño total recibido (antes de
                                // que el escudo lo absorba, igual que cualquier otro daño entrante).
                                if (p.globalPlayer) p.globalPlayer.totalStormSurgeDamageTaken = (p.globalPlayer.totalStormSurgeDamageTaken || 0) + damage;
                                if (p.extraShield > 0) {
                                    const k = Math.min(p.extraShield, damage);
                                    p.extraShield -= k; damage -= k;
                                }
                                if (p.shield > 0) {
                                    if (p.shield >= damage) {
                                        p.shield -= damage;
                                        damage = 0;
                                    } else {
                                        damage -= p.shield;
                                        p.shield = 0;
                                    }
                                }
                                p.hp -= damage;
                                // El surge no corta las curas (como la tormenta): se descuenta de la vida
                                // de referencia con la que Human.js y MatchPlayer.js notan que te han dado
                                if (p._lastTotal !== undefined) p._lastTotal -= 25;
                                if (p._lastHealthTotal !== undefined) p._lastHealthTotal -= 25;
                                if (p.hp <= 0 && p.alive) {
                                    // Defer death processing: Match.js must log cause before cleanup.
                                    p.pendingDeath = true;
                                    p.pendingDeathTime = now;
                                    p.lastStormDamageTime = now;
                                }
                            }
                        });
                    }
                }
            } else {
                // If we are below the limit AND surge was active, we can deactivate it
                if (this.stormSurge.status !== 'INACTIVE') {
                    if (this.stormSurge.status === 'ACTIVE') {
                        this.log(`✅ Storm Surge desactivado - Población estable`, "system");
                    }
                    this.stormSurge.status = 'INACTIVE';
                    this.stormSurge.activeLimit = Infinity;
                }

                this.alivePlayers.forEach(p => {
                    p.surgeStatus = 'SAFE';
                    p.surgeDiff = 0;
                });
            }
        }

        // --- DEATH DETECTION / LOGGING / CLEANUP (STRICT ORDER) ---
        // A. Detect HP <= 0
        // B. Identify cause (storm recent? last attacker < 5s?)
        // C. Emit log (processKill/processStormDeath)
        // D. Cleanup happens inside processors AFTER logging
        this.processPendingDeaths(now);
    }

    // Coloca los cofres en sus sitios fijos de cada spot (World.chestSpots: dentro de las casas, en
    // cualquier planta, y si no caben, fuera junto a los edificios). z = altura del suelo del cofre.
    placeChestsInWorld() {
        this._chestsPlaced = true;
        const bySpot = new Map();
        this.chests.forEach(c => {
            if (c.opened) return;
            const k = c.spot || '';
            if (!bySpot.has(k)) bySpot.set(k, []);
            bySpot.get(k).push(c);
        });
        for (const [spot, list] of bySpot) {
            const co = SPOT_COORDS[spot];
            // (con la escala visual de los pueblos: sus casas ocupan más que la zona lógica del spot)
            const k = World.poiScale || 1;
            const inSpot = (x, y) => isWithinSpotArea(co.x + (x - co.x) / k, co.y + (y - co.y) / k, spot);
            const spots = spot && co ? World.chestSpots(list.length, inSpot, co.x, co.y, spot) : [];
            list.forEach((c, i) => {
                const s = spots[i] || World.placeChest(c.x, c.y);
                if (!s) return;
                c.x = s.x; c.y = s.y;
                c.z = typeof s.z === 'number' ? s.z : World.heightAt(s.x, s.y);
                if (typeof s.rot === 'number') c.rot = s.rot;
            });
        }
        placeMapBuilds(this);   // (la silla gigante, de piezas de madera)
    }

    // ¿Se ven a y b? Relieve real con la altura de cada uno (pueden estar sobre construcciones),
    // y la primera construcción que haya en medio (que no oculta, pero para las balas).
    sightBetween(a, b, now) {
        if (b.cloakAt && Cloak.hides(b, a, now)) return { visible: false, piece: null };   // (invisible)
        const ga = World.heightAt(a.x, a.y), gb = World.heightAt(b.x, b.y);
        const za = typeof a.z === 'number' ? a.z : ga, zb = typeof b.z === 'number' ? b.z : gb;
        const hb = b.isKnocked ? BODY.chestDown : b.crouch ? BODY.chestLow : BODY.chest; // agachado (bots) o derribado: apunta más bajo
        if (!World.hasLineOfSight(a.x, a.y, b.x, b.y, za - ga + BODY.eye, zb - gb + hb)) return { visible: false, piece: null };
        const hit = Builds.segmentHit(this, a.x, a.y, za + BODY.eye, b.x, b.y, zb + hb, now, null, false, true);
        // Le tapa el pecho una construcción de otro, pero le asoma la cabeza por encima: a eso se le puede tirar
        if (hit && !b.isKnocked && !Builds.isMine(hit.piece, a) && !Builds.segmentHit(this, a.x, a.y, za + BODY.eye, b.x, b.y, zb + (b.crouch ? BODY.headLow : BODY.head), now, null, false, true)) return { visible: true, piece: null, head: true };
        return { visible: true, piece: hit ? hit.piece : null };
    }

    shootBuild(attacker, piece, now) {
        const c = Builds.pieceCenter(piece);
        const dist = Math.hypot(c.x - attacker.x, c.y - attacker.y);
        const weaponEntry = LongGun.wrecker(attacker, dist < LongGun.WRECK_NEAR);
        if (!weaponEntry) return;
        const weaponConfig = WEAPONS[weaponEntry.type];
        if (!Hands.armed(attacker, weaponEntry.type, now)) return;
        if (attacker.weaponSwitchCooldown > now) return;
        if (attacker.lastWeaponUsed && attacker.lastWeaponUsed !== weaponEntry.type) {
            attacker.weaponSwitchCooldown = now + LongGun.switchMs(weaponEntry.type, 500);
            attacker.lastWeaponUsed = weaponEntry.type;
            return;
        }
        if (cooling(attacker, weaponEntry.type, weaponConfig.fireRate, now)) return;
        if (dist > rangeOf(weaponEntry.type)) return;
        if (!Gaze.at(attacker, c.x, c.y, now)) return;
        const dmg = LongGun.wreck(attacker, weaponEntry, now);
        if (!dmg) return;   // (recargando)
        const destroyed = Builds.damage(this, piece, dmg, attacker);
        this.bullets.push({
            x: attacker.x, y: attacker.y, targetX: c.x, targetY: c.y, za: attacker.z ?? undefined, zb: c.z - 1.3,
            progress: 0, speed: weaponEntry.type === 'SHOTGUN' ? 0.15 : 0.25,
            type: weaponEntry.type, hit: false, build: true
        });
        shotDone(attacker, weaponEntry.type, now);
        attacker.lastShotTime = now;
        attacker.lastWeaponUsed = weaponEntry.type;
        attacker.aimAngle = Math.atan2(c.y - attacker.y, c.x - attacker.x);
        attacker.aimUntil = now + 2500;
        attacker.buildsDestroyed = (attacker.buildsDestroyed || 0) + (destroyed ? 1 : 0);
        this.noises.push({ x: attacker.x, y: attacker.y, t: now, id: attacker.id, team: attacker.team, kind: 'shot', ...LongGun.shotNoise(attacker, weaponEntry) });
    }

    // ---------- PELEAS CON EL MUNDO 3D ----------
    // Un enfrentamiento dura: una vez empieza, los dos siguen disparándose cada tick (cada uno a
    // la cadencia de su arma) mientras se vean, en vez de tirar un dado por disparo suelto.
    // Cada disparo tiene en cuenta puntería (microGame), distancia, arma, cargador y recarga,
    // tiempo de reacción, si tirador o blanco se mueven, altura, cobertura parcial y si el
    // blanco le había visto. La escopeta pierde daño con la distancia; los tiros a la cabeza
    // dependen de la puntería.
    resolveWorldFight(p1, p2, context, only = null) {
        const now = Date.now();
        const dist = Math.hypot(p1.x - p2.x, p1.y - p2.y);
        for (const [a, b] of [[p1, p2], [p2, p1]]) {
            if (!a._fight || a._fight.foe !== b || now > a._fight.until) {
                // Pelea nueva para "a": tarda en reaccionar (más si le han pillado desprevenido)
                const surprised = only && only !== a;
                a._reactAt = only === a ? now : now + (surprised ? 520 : 260) - Builds.stat(a, 'reflexes') * (surprised ? 340 : 180);
            }
            a._fight = { foe: b, until: now + 3500 };
        }
        const order = only ? [only] : (Math.random() < 0.5 ? [p1, p2] : [p2, p1]);
        for (const a of order) {
            const b = a === p1 ? p2 : p1;
            if (!a.alive || a.isKnocked || a.pendingDeath || !b.alive || b.pendingDeath) continue;
            this.worldShot(a, b, dist, context, now, only === a && !this.isAware(b, a, dist, now));
        }
    }

    worldShot(a, b, dist, context, now, unaware) {
        if (now < (a._reactAt || 0)) return;
        const inv = a.inventory || {};
        // Puntería (sub-stat), peor con tilt y, si tiene poca compostura, cuando va low
        const tilt = (a.brain && a.brain.tilt) || 0;
        const comp = Builds.stat(a, 'composure');
        const lowHp = a.hp + a.shield < 80 ? 1 : 0;
        const micro = Math.max(0, Math.min(1, Builds.stat(a, 'aim') * (a.isHuman ? 1 : 1 - Nerves.of(a) * 0.15) - tilt * 0.12 - lowHp * (1 - comp) * 0.08));
        const reflex = Builds.stat(a, 'reflexes');
        const ammo = a._ammo || (a._ammo = {});
        for (const w0 of [inv.rifle, inv.shotgun]) {
            if (!w0) continue;
            const t = w0.type, size = MAGS[t].size, bag = LongGun.ammoOf(t);   // (la pistola tira de las balas de fusil)
            // Fin de recarga; y fuera de pelea recarga sola (como hace cualquiera entre peleas)
            // (la recarga sale de la reserva de munición: Loot.js)
            const fill = () => { const res = Loot.ammoOf(a), k = Math.min(size - (ammo[t] || 0), res[bag] || 0); if (k > 0) { ammo[t] = (ammo[t] || 0) + k; res[bag] -= k; } };
            if (ammo[t + '_r'] && now >= ammo[t + '_r']) LongGun.load(a, w0, now);
            if (ammo[t] == null) ammo[t] = w0.mag != null ? w0.mag : size;
            else if (a.isHuman && !ammo[t + '_r'] && ammo[t] < size && now - (a.lastShotTime || 0) > LongGun.reloadMs(w0)) fill();   // (los bots, recargando de verdad: ai/Mags.js)
        }
        const usable = (e) => e && !ammo[e.type + '_r'] && ammo[e.type] > 0;
        // (con las reglas del jugador, a más de ~12 m la escopeta ya da poco: mejor el fusil)
        const preferShotgun = dist < (usable(inv.rifle) ? (a.lastWeaponUsed === 'SHOTGUN' || (inv.rifle.type === 'PISTOL' && Hands.drawn(a)) ? 1.8 : 1.5) : rangeOf('SHOTGUN') * 1.1);
        const first = preferShotgun ? inv.shotgun : inv.rifle, second = preferShotgun ? inv.rifle : inv.shotgun;
        let w = usable(first) ? first : usable(second) ? second : null;

        // Combo inteligente de armas (Shotgun -> Rifle):
        // Si disparó recientemente con escopeta y esta aún está en su cadencia (~1s), un pro
        // cambia al fusil para meter 2-3 balas de ráfaga o rematar antes de volver a la escopeta
        if (preferShotgun && a.lastWeaponUsed === 'SHOTGUN' && inv.rifle && inv.rifle.type === 'RIFLE' && usable(inv.rifle)) {
            const sgCooldown = 1000 / WEAPONS.SHOTGUN.fireRate;
            if (now - (a.lastShotTime || 0) < sgCooldown && reflex > 0.45) {
                w = inv.rifle;
            }
        }

        if (!w) return; // recargando todo
        if (Mags.hold(a, b, w, dist)) return;   // (de lejos no tira con la escopeta: ai/Mags.js)
        const cfg = WEAPONS[w.type];
        if (a.weaponSwitchCooldown > now) return;
        if (Hands.drawn(a)) a.lastWeaponUsed = w.type;   // (venía de construir: saca ya la que le toca, sin esperar dos veces)
        if (a.lastWeaponUsed && a.lastWeaponUsed !== w.type) {
            // Cambiar de arma: un pro lo hace casi al instante (200ms - 600ms)
            a.weaponSwitchCooldown = now + LongGun.switchMs(w.type, 600 - reflex * 400);
            a.lastWeaponUsed = w.type;
            return;
        }
        if (!Hands.armed(a, w.type, now)) return;   // (acaba de editar o construir: saca el arma, ai/Hands.js)
        if (cooling(a, w.type, cfg.fireRate, now)) return;
        const R = rangeOf(w.type);   // mismo alcance que el jugador en el mundo 3D (ai/Range.js)
        if (dist > R) return;

        // Disparo a ráfagas controladas (First-Shot Accuracy):
        // Con fusil a distancia, los jugadores con buena puntería/compostura pausan levemente
        // tras 3-4 balas para recuperar precisión en lugar de vaciar el cargador con máxima dispersión
        if (w.type === 'RIFLE' && dist > 4.5 && (a._spray || 0) >= 3 && micro > 0.52 && comp > 0.42) {
            if (now - (a.lastShotTime || 0) < 320) return; // pausa táctica de ráfaga
            a._spray = 0;
        }
        const tr = Brain.trackSkill(a), quiet = Expose.still(a, b, tr);
        const nv = a.isHuman ? 0 : Nerves.of(a);                      // (nervioso: dispara antes de tener la mira puesta)
        if (Math.random() > nv * 0.3 && (now - (a.lastShotTime || 0) > 350 || Gaze.flicked(a, now)) && a._aim && a._aim.id === b.id && Expose.settling(b, quiet, now)) return;
        if (w.type === 'PISTOL' && dist > 0.6 && LongGun.holdShot(a, Aim.onTarget(a, b, dist, w.type), now - Math.max(a.lastShotTime || 0, a._line && a._line.id === b.id ? a._line.from : 0))) return;   // (espera a tener la mira encima)
        const stats = cfg.stats[w.rarity];
        const r = dist / R;
        let hit;
        if (w.type === 'SHOTGUN') {
            // Cuesta poco darle de cerca; cuántos perdigones entran, abajo (ballistics.js)
            // (contra el jugador humano apuntan bastante mejor: Brain.opportunity y compañía)
            hit = b.isHuman ? 0.2 + micro * 0.75 : 0.1 + micro * 0.8;
        } else {
            hit = b.isHuman ? (0.1 + micro * 0.8) * (1 - 0.45 * Math.pow(r, 1.3)) : (0.04 + micro * 0.68) * (1 - 0.38 * Math.pow(r, 1.5));   // (bots: a mucha distancia caen menos los aciertos; IA del surge)
            // Dispersión al vaciar el cargador seguido (el bueno dispara a ráfagas cortas)
            a._spray = now - (a.lastShotTime || 0) < 450 ? (a._spray || 0) + 1 : 0;
            hit *= b.isHuman ? Math.max(0.65, 1 - a._spray * 0.045 * (1.2 - micro)) : Math.max(0.55, 1 - a._spray * 0.06 * (1.2 - micro));
        }
        if (unaware) hit *= 1.25;                                    // blanco confiado (no esquiva)
        hit *= Brain.motionAim(a, b, dist, now);                     // movimiento real de los dos (ai/Brain.js)
        const dh = (a.z ?? 0) - (b.z ?? 0);
        if (dh > 1.5) hit *= 1 + Math.min(0.3, dh * 0.03);           // desde arriba
        else if (dh < -1.5) hit *= Math.max(0.75, 1 + dh * 0.025);   // desde abajo solo asoma la cabeza
        if (b.isHealing) hit *= 1.1;
        // (saltar, deslizarse y agacharse ya los cuenta Brain.motionAim; esto es el agachado breve de los bots en combate)
        if (b.isCrouching && !b.crouch && now < (b._crouchUntil || 0)) hit *= 0.90; // agachado reduce silueta
        hit *= Brain.shotEdge(a, b);                                 // ventaja mecánica de los pros (ai/Brain.js)
        hit = Math.max(0.03, Math.min(0.95, hit));
        hit = Aim.hitChance(hit, a, b, dist, w.type, tr);            // dónde lleva la mira ahora mismo (ai/Aim.js)
        // Cuánto cuerpo enseña y si está parado: es lo que más pesa (ai/Expose.js)
        const view = Expose.seen(this, a, b, now), run = Math.hypot(a.vx || 0, a.vy || 0) * 20;
        hit = Expose.chance(hit, view.f, quiet, r, tr, a.airborne || a.isShockwaving ? 0.2 : 1 - Math.min(1, run / 1.3) * 0.25);

        let finalDamage = 0, head = false;
        if (Math.random() < hit) {
            let hsChance = w.type === 'SHOTGUN'
                ? (dist < 1 ? 0.08 + micro * 0.27 : 0.04 + micro * 0.1)
                : (0.05 + micro * 0.22) * (1 - r * 0.5);
            if (b.isCrouching && now < (b._crouchUntil || 0)) hsChance *= 0.45; // agachado protege contra headshots
            hsChance *= view.head ? Math.min(1.6, 1 / Math.sqrt(view.f)) : 0;   // (si solo asoma de medio arriba, más a la cabeza; si no se le ve, ninguna)
            hsChance *= 0.65 + 0.42 * Aim.onTarget(a, b, dist, w.type);   // (con la mira asentada, más a la cabeza)
            head = view.head && view.f < 0.16 ? true : Math.random() < hsChance * Brain.hsEdge(a, b, now);   // (solo se le ve la cabeza: o le da ahí o no le da)
            // Lo que hace el tiro, con las reglas del jugador
            const m = dist * 8, hs = stats.hs || 1.5;
            let dmg;
            if (w.type === 'SHOTGUN') {
                const air = !!(a.airborne || a.isShockwaving), low = !!(b.crouch || b.crouched || b._slide || b.sliding);
                const n = pelletsOn(m, shotgunSpread({ ads: dist > 0.6 && !air && !a._slide, moving: run > 0.2, air, crouch: a.crouch }), tr, head, view.f, low);
                head = n.head > 0;
                dmg = pelletDamage(stats.dmg, m) * (n.body + n.head * hs);
            } else dmg = stats.dmg * (w.type === 'PISTOL' ? pistolFalloff(m) : rifleFalloff(m)) * (head ? hs : 1);
            if (head) a.headshots = (a.headshots || 0) + 1;
            finalDamage = Math.max(1, Math.round(dmg));
            a.damageDealt += finalDamage;
            a.matchDamageDealt = (a.matchDamageDealt || 0) + finalDamage;
        }
        ammo[w.type]--;
        if (w.type === 'PISTOL') Aim.kick(a, tr, LongGun.recoilOf(w));
        if (ammo[w.type] <= 0 && (Loot.ammoOf(a)[LongGun.ammoOf(w.type)] || 0) > 0) ammo[w.type + '_r'] = now + LongGun.reloadFor(a, w);
        // El que falla se va por donde llevaba la mira (se ve pasar la bala a un lado)
        const off = finalDamage > 0 ? 0 : Aim.missShift(a, b, dist), ox = (b.y - a.y) / (dist || 1) * off, oy = -(b.x - a.x) / (dist || 1) * off;
        this.bullets.push({
            x: a.x, y: a.y, targetX: b.x + ox, targetY: b.y + oy,
            za: a.z ?? undefined, zb: b.z ?? (off ? World.heightAt(b.x, b.y) : undefined),
            progress: 0, speed: w.type === 'SHOTGUN' ? 0.15 : 0.25,
            type: w.type, hit: finalDamage > 0
        });
        shotDone(a, w.type, now);
        a.lastShotTime = now;
        a.lastWeaponUsed = w.type;
        this.noises.push({ x: a.x, y: a.y, t: now, id: a.id, team: a.team, kind: 'shot', target: b.id, ...LongGun.shotNoise(a, w) });
        a.aimAngle = Math.atan2(b.y + oy - a.y, b.x + ox - a.x);
        a.aimUntil = now + 2500;
        b.aimAngle = Math.atan2(a.y - b.y, a.x - b.x);
        b.aimUntil = now + 3000;
        b.lastThreat = a;
        b.lastThreatTime = now;
        if (finalDamage > 0) this.applyHit(a, b, finalDamage, dist, context, now, head);
    }

    // ¿Se ha dado cuenta "a" de que "b" está ahí? (con el mundo 3D; la línea de visión ya se comprobó)
    isAware(a, b, dist, now) {
        if (dist < 2.5) return true;                              // lo tiene encima: lo oye
        if (now - (b.lastShotTime || 0) < 1500) return true;      // está disparando: se delata
        const facing = typeof a.yaw === 'number' ? a.yaw : (a.aimUntil && now < a.aimUntil) ? a.aimAngle : a.rotation;
        if (typeof facing !== 'number' || Number.isNaN(facing)) return true;
        let diff = Math.abs(Math.atan2(b.y - a.y, b.x - a.x) - facing) % (Math.PI * 2);
        if (diff > Math.PI) diff = Math.PI * 2 - diff;
        let half = (95 + (a.gameSens || 50) * 0.35) * Math.PI / 180; // 95°-130° a cada lado
        if (a.isHealing || a.isOpeningChest) half *= 0.7;            // concentrado en otra cosa
        return diff <= half;
    }

    snapshotDeathContext(player) {
        if (!player) return null;
        if (player._deathSnapshot) return player._deathSnapshot;
        player._deathSnapshot = {
            lastAttacker: player.lastAttacker || null,
            lastAttackerTime: typeof player.lastAttackerTime === 'number' ? player.lastAttackerTime : null,
            lastStormDamageTime: typeof player.lastStormDamageTime === 'number' ? player.lastStormDamageTime : null,
            hasHealedSinceDamage: !!player.hasHealedSinceDamage
        };
        return player._deathSnapshot;
    }

    processPendingDeaths(now) {
        // Un derribado tiene hp=0 a propósito (ver knockPlayer) — no es una muerte pendiente,
        // su desenlace lo lleva el temporizador de desangrado / reanimación / remate en update().
        const victims = this.alivePlayers.filter(p => p && p.alive && !p.isKnocked && ((p.hp || 0) <= 0 || p.pendingDeath));
        for (const victim of victims) {
            const snap = this.snapshotDeathContext(victim);
            const stormRecent = !!(snap && snap.lastStormDamageTime && (now - snap.lastStormDamageTime) <= 1200);
            const attackerRecent = !!(snap && snap.lastAttacker && snap.lastAttacker.alive && snap.lastAttackerTime && (now - snap.lastAttackerTime) <= 5000);

            if (this.canBeKnocked(victim)) {
                this.knockPlayer(victim, !stormRecent && attackerRecent ? snap.lastAttacker : null);
                continue;
            }

            // Priority: prefer the real last damage source when we can infer it.
            // If there was no storm tick recently and a player hit within 5s => elimination.
            if (!stormRecent && attackerRecent) {
                this.processKill(snap.lastAttacker, victim, "Eliminación");
            } else {
                this.processStormDeath(victim);
            }
        }
    }

    goToNextPhase() {
        this.phaseIndex++;
        if (this.phaseIndex >= this.STORM_CONFIG.length) {
            this.phaseIndex = this.STORM_CONFIG.length - 1;
        } else {
            this.phaseState = 'WAITING';
            this.lastPhaseChange = Date.now();
            this.updateStormTargets();
            if (this.reload) Reload.onPhase(this);
            this.log(`Fase: ${this.getPhaseName()} - Aviso`, "info");
            this.degradeLoot();
        }
    }

    getPhaseName() {
        return `Fase ${this.phaseIndex}`;
    }

    degradeLoot() {
        this.alivePlayers.forEach(p => {
            if (p.lootLevel > 0) p.lootLevel--;
        });
    }

    log(msg, type = "info") {
        this.events.unshift({ message: msg, type, time: new Date().toLocaleTimeString() });
    }


    endMatch() {
        if (this.reload) Reload.beforeEnd(this);
        const winner = this.alivePlayers[0] || (this.deadPlayers.length > 0 ? this.deadPlayers[this.deadPlayers.length - 1] : null);
        this.phaseIndex = -1;
        Builds.clearLater(this);   // las construcciones y el botín del suelo se borran al minuto

        if (winner) {
            const p = winner;

            if (p.team && p.teamRef) {
                // ===== DUOS: el equipo gana como UNA unidad =====
                // USER REQUEST: el dúo tiene una puntuación conjunta (no se puntúa por
                // separado y se suma) — la colocación/puntos de la victoria van UNA vez al
                // equipo. Cada jugador se queda solo con un registro personal (para
                // Nemesis/rival/gráfica/"High Kill Win"), sin sumar a su propia puntuación.
                const team = p.teamRef;
                const mate = p.teammate;
                const pts = this.scoring.placements[1] || 0;
                this.log(`¡${team.player1.nombre} y ${team.player2.nombre} ganan la partida! (1º -> ${pts < 0 ? '' : '+'}${pts}pts)`, "success");

                if (!team.matchHistory.some(h => h.matchId === this.id && h.rank === 1)) {
                    const mateSnap = mate
                        ? (mate.alive
                            ? { kills: mate.kills || 0, timeAlive: mate.timeAlive || 0 }
                            : (mate._teamDeathSnapshot || { kills: mate.kills || 0, timeAlive: mate.timeAlive || 0 }))
                        : { kills: 0, timeAlive: 0 };
                    const pSnap = { kills: p.kills || 0, timeAlive: p.timeAlive || 0 };
                    const teamKillsThisMatch = pSnap.kills + mateSnap.kills;
                    const teamTimeAlive = Math.max(pSnap.timeAlive, mateSnap.timeAlive);

                    team.totalPoints += pts;
                    team.totalWins++;
                    team.sumOfPlacements += 1;
                    // "High Kill Win" — la victoria (rank 1) con más kills COMBINADAS del equipo.
                    team.bestWinKills = Math.max(team.bestWinKills || 0, teamKillsThisMatch);
                    team.matchHistory.unshift({
                        matchId: this.id,
                        rank: 1,
                        kills: teamKillsThisMatch,
                        ...spotsOf(p, mate),
                        points: pts + (teamKillsThisMatch * this.scoring.kill),
                        timestamp: Date.now(),
                        timeAlive: teamTimeAlive
                    });

                    // Estadísticas PERSONALES (rankings del torneo: daño, distancia, tiempo
                    // en tormenta, "High Kill Win"...) y registro propio (Nemesis/rival/
                    // gráfica) — sin sumar a la puntuación total, que ahora es del equipo.
                    [{ mp: p, snap: pSnap }, { mp: mate, snap: mateSnap }].forEach(({ mp, snap }) => {
                        if (!mp || !mp.globalPlayer) return;
                        const g = mp.globalPlayer;
                        g.bestWinKills = Math.max(g.bestWinKills || 0, snap.kills);
                        g.matchHistory.unshift({
                            matchId: this.id,
                            rank: 1,
                            kills: snap.kills,
                            spot: mp.landSpot || mp.spot,
                            points: pts + (snap.kills * this.scoring.kill), // informativo, no se suma a totalPoints
                            timestamp: Date.now(),
                            timeAlive: snap.timeAlive
                        });
                        if (mp.alive) {
                            // Seguía vivo al terminar: nunca pasó por su propia limpieza de
                            // muerte, así que sus stats de "fin de partida" se añaden aquí (si
                            // ya murió antes en esta misma partida, ya se hizo en su momento).
                            g.gamesPlayed = (g.gamesPlayed || 0) + 1;
                            g.totalTimeAlive = (g.totalTimeAlive || 0) + (mp.timeAlive || 0);
                            g.totalDamageDealt = (g.totalDamageDealt || 0) + (mp.matchDamageDealt || 0);
                            g.totalDamageTaken = (g.totalDamageTaken || 0) + (mp.totalDamageTaken || 0);
                            g.totalDistanceTraveled = (g.totalDistanceTraveled || 0) + (mp.distanceTraveled || 0);
                            g.totalTimeInStorm = (g.totalTimeInStorm || 0) + (mp.timeInStorm || 0);
                        }
                    });
                }

                this.log(`Returning winning team to queue.`, "system");
                this.returnToQueueCallback(team);
            } else if (p.globalPlayer) {
                // ===== SOLO: comportamiento original, intacto =====
                const global = p.globalPlayer;
                const pts = this.scoring.placements[1] || 0;
                this.log(`¡${winner.nombre} gana la partida! (1º -> ${pts < 0 ? '' : '+'}${pts}pts)`, "success");

                if (!global.matchHistory.some(h => h.matchId === this.id && h.rank === 1)) {
                    global.totalPoints += pts;
                    global.gamesPlayed = (global.gamesPlayed || 0) + 1; // Safe increment
                    global.totalWins++;
                    global.sumOfPlacements += 1;
                    global.totalTimeAlive = (global.totalTimeAlive || 0) + (p.timeAlive || 0);
                    global.totalDamageDealt = (global.totalDamageDealt || 0) + (p.matchDamageDealt || 0);
                    global.totalDamageTaken = (global.totalDamageTaken || 0) + (p.totalDamageTaken || 0);
                    global.totalDistanceTraveled = (global.totalDistanceTraveled || 0) + (p.distanceTraveled || 0);
                    global.totalTimeInStorm = (global.totalTimeInStorm || 0) + (p.timeInStorm || 0);
                    // "High Kill Win": la victoria (rank 1) con más kills conseguida en el torneo.
                    global.bestWinKills = Math.max(global.bestWinKills || 0, p.kills || 0);
                    global.matchHistory.unshift({
                        matchId: this.id,
                        rank: 1,
                        kills: p.kills || 0,
                        spot: p.landSpot || p.spot,
                        points: pts + this.killPoints(p),
                        timestamp: Date.now(), // para la gráfica de evolución de puntos (eje = tiempo real del torneo)
                        timeAlive: p.timeAlive || 0
                    });
                    // Freeze final ranking
                    const sorted = [...this.allPlayersInTournament].sort((a, b) => (b.totalPoints - a.totalPoints) * (this.scoring.placements[1] < 0 ? -1 : 1) || b.totalKills - a.totalKills);
                    p.tournamentRankAtEnd = sorted.findIndex(x => x.id === global.id) + 1;
                }

                this.log(`Returning winner ${global.nombre} to queue. GP: ${global.gamesPlayed}`, "system");
                this.returnToQueueCallback(global);
            } else {
                this.log(`Error: Winner ${p.nombre} missing global reference`, "error");
            }
        } else {
            this.log("No winner found/alive?", "error");
        }
        this.log("Partida Finalizada", "system");
        this.alivePlayers = [];
    }

    finishOpeningChest(p) {
        if (!p.targetChest || p.targetChest.opened) {
            p.isOpeningChest = false;
            return;
        }
        p.targetChest.opened = true;
        p.isOpeningChest = false;
        // Con construcciones: los cofres también dan materiales (50 de uno al azar)
        if (World.ready && p.materials) {
            const m = ['wood', 'stone', 'metal'][Math.floor(Math.random() * 3)];
            p.materials[m] = Math.min(p.maxMaterials || 500, (p.materials[m] || 0) + 50);
        }
        if (p.globalPlayer) p.globalPlayer.totalChestsOpened = (p.globalPlayer.totalChestsOpened || 0) + 1;

        // Arma + consumible + munición, al suelo delante del cofre: cada uno coge lo que quiere (Loot.js)
        Loot.openChest(this, p, p.targetChest);
        Reload.credit(this, p, 'chest');
    }

    // USER REQUEST: rematar a un derribado requiere disparar de verdad (arma, alcance,
    // cadencia — igual que un combate normal), pero con mucha más precisión (no puede
    // esquivar ni devolver fuego). Cada impacto resta a su "vida roja" (knockedHp) en vez de
    // matarlo al instante; cuando esa vida roja llega a 0, ahí sí se produce la eliminación.
    resolveFinishingShot(attacker, victim) {
        const now = Date.now();
        const dist = Math.sqrt((attacker.x - victim.x) ** 2 + (attacker.y - victim.y) ** 2);

        let weaponEntry = dist < WEAPONS.SHOTGUN.range ?
            (attacker.inventory.shotgun || attacker.inventory.rifle) :
            (attacker.inventory.rifle || attacker.inventory.shotgun);
        if (!weaponEntry) return; // sin arma, no puede rematar

        const weaponConfig = WEAPONS[weaponEntry.type];

        if (!Hands.armed(attacker, weaponEntry.type, now)) return;
        if (attacker.weaponSwitchCooldown > now) return;
        if (attacker.lastWeaponUsed && attacker.lastWeaponUsed !== weaponEntry.type) {
            attacker.weaponSwitchCooldown = now + LongGun.switchMs(weaponEntry.type, 500);
            attacker.lastWeaponUsed = weaponEntry.type;
            return;
        }
        if (cooling(attacker, weaponEntry.type, weaponConfig.fireRate, now)) return;
        if (dist > weaponConfig.range) return;
        if (!Gaze.onFoe(attacker, victim)) return;
        this.noises.push({ x: attacker.x, y: attacker.y, t: now, id: attacker.id, team: attacker.team, kind: 'shot', ...LongGun.shotNoise(attacker, weaponEntry) });

        const stats = weaponConfig.stats[weaponEntry.rarity];
        const baseDamage = stats.dmg * (World.ready && weaponEntry.type === 'RIFLE' ? rifleFalloff(dist * 8) : World.ready && weaponEntry.type === 'PISTOL' ? pistolFalloff(dist * 8) : 1);

        // Precisión muy alta (derribado = blanco fácil), con una caída suave por distancia.
        let accuracy = 0.9;
        const distRatio = dist / weaponConfig.range;
        accuracy *= Math.max(0.75, 1 - distRatio * 0.25);

        const hit = Math.random() < accuracy;
        this.bullets.push({
            x: attacker.x, y: attacker.y,
            targetX: victim.x, targetY: victim.y,
            za: victim.z == null ? undefined : attacker.z, zb: victim.z == null ? undefined : victim.z - 1.0,
            progress: 0,
            speed: weaponEntry.type === 'SHOTGUN' ? 0.15 : 0.25,
            type: weaponEntry.type,
            hit
        });

        shotDone(attacker, weaponEntry.type, now);
        attacker.lastShotTime = now;
        attacker.lastWeaponUsed = weaponEntry.type;

        if (hit) {
            // El daño de rematar también puntúa para el Storm Surge (solo la vida que quita)
            const dealt = Math.min(baseDamage, Math.max(0, victim.knockedHp));
            attacker.damageDealt += dealt;
            attacker.matchDamageDealt = (attacker.matchDamageDealt || 0) + dealt;
            victim.knockedHp -= baseDamage;
            if (victim.knockedHp <= 0) {
                this.processKill(attacker, victim, "Remate");
            }
        }
    }

    resolveFight(p1, p2, context, firstShooter = null) {
        if (World.ready) return this.resolveWorldFight(p1, p2, context, firstShooter);
        const now = Date.now();
        const dist = Math.sqrt((p1.x - p2.x) ** 2 + (p1.y - p2.y) ** 2);

        // NORMAL FIGHT
        let attacker = p1;
        let defender = p2;
        if (firstShooter) {
            // Solo uno ha visto al otro: dispara él (el otro le da la espalda)
            attacker = firstShooter;
            defender = firstShooter === p1 ? p2 : p1;
        } else if (Math.random() < 0.5) {
            attacker = p2;
            defender = p1;
        }
        const defenderUnaware = firstShooter === attacker;

        const buildingStrength = 0.5 + (defender.macroGame / 250) * 0.4;
        const coverReliability = Math.random() < (0.4 + (defender.gameSens / 175));

        let weaponEntry = dist < WEAPONS.SHOTGUN.range ?
            (attacker.inventory.shotgun || attacker.inventory.rifle) :
            (attacker.inventory.rifle || attacker.inventory.shotgun);

        let finalDamage = 0, head = false;
        if (weaponEntry) {
            const weaponConfig = WEAPONS[weaponEntry.type];

            // Check weapon switch cooldown (500ms)
            if (attacker.weaponSwitchCooldown > now) {
                return; // Still in weapon switch animation
            }

            // Check if weapon changed
            if (attacker.lastWeaponUsed && attacker.lastWeaponUsed !== weaponEntry.type) {
                // Weapon switched, apply 500ms cooldown
                attacker.weaponSwitchCooldown = now + LongGun.switchMs(weaponEntry.type, 500);
                attacker.lastWeaponUsed = weaponEntry.type;
                return; // Can't shoot immediately after switching
            }

            // Check fire rate cooldown
            if (cooling(attacker, weaponEntry.type, weaponConfig.fireRate, now)) {
                return; // Can't shoot yet, fire rate cooldown
            }

            // STRICT RANGE CHECK: If dist > weapon range, no hit possible
            if (dist > weaponConfig.range) {
                return; // Out of range
            }

            const stats = weaponConfig.stats[weaponEntry.rarity];
            // FIXED DAMAGE: Stats NO LONGER affect base weapon damage (Universal damage)
            let baseDamage = stats.dmg;

            const accuracyBase = 0.10 + (attacker.microGame / 100) * 0.50;
            // Linear falloff: 1.0 at dist=0, 0.5 at dist=range (or adjust curve)
            // Let's use: Full accuracy close up, dropping to 30% at max range
            const distRatio = dist / weaponConfig.range;
            const distFactor = 1.0 - (distRatio * 0.7);

            let accuracy = accuracyBase * Math.max(0.1, distFactor);

            if (coverReliability) accuracy *= (1 - buildingStrength);
            if (defender.isBoxed && !World.ready) accuracy *= 0.15;

            // STAT IMPORTANCE (MICRO): Defensive mechanics/reflexes help avoid shots
            // (no puede esquivar lo que no ve venir)
            if (!defenderUnaware && Math.random() < (0.1 + (defender.microGame / 120))) accuracy *= 0.6;

            const hAttacker = (World.ready && typeof attacker.z === 'number') ? attacker.z : getHeight(attacker.x, attacker.y);
            const hDefender = (World.ready && typeof defender.z === 'number') ? defender.z : getHeight(defender.x, defender.y);
            if (World.ready) {
                // Ventaja de altura real (metros): hasta +35% desde arriba, hasta -25% desde abajo
                const dh = hAttacker - hDefender;
                if (dh > 1.5) accuracy *= 1 + Math.min(0.35, dh * 0.035);
                else if (dh < -1.5) accuracy *= Math.max(0.75, 1 + dh * 0.025);
                // Cobertura parcial: solo le asoma la cabeza por encima de un coche, muro, roca...
                if (World.bodyCovered(defender, attacker)) accuracy *= 0.55;
                // Blanco en movimiento (strafe) más difícil de acertar
                if (Math.hypot(defender.vx || 0, defender.vy || 0) > 0.015) accuracy *= 0.88;
            } else {
                // USER REQUEST: Building Defense (3)
                if (getMapChar(defender.x, defender.y) === '3') {
                    accuracy *= 0.7; // Increased building defense impact
                }

                // USER REQUEST: Height Advantage
                if (hAttacker > hDefender + 2) {
                    accuracy *= 1.25; // 25% better chance to hit from above
                }
            }

            if (Math.random() < accuracy) {
                // Headshot Logic: 20% chance
                if (Math.random() < 0.20) {
                    baseDamage *= (stats.hs || 1.5);
                    head = true;
                }
                finalDamage = baseDamage;
                attacker.damageDealt += finalDamage; // Puntuación Storm Surge (solo daño infligido)
                attacker.matchDamageDealt = (attacker.matchDamageDealt || 0) + finalDamage; // Stat limpia (sin el offset de -30) para el modal de estadísticas
            }

            // Create visual bullet
            this.bullets.push({
                x: attacker.x,
                y: attacker.y,
                targetX: defender.x,
                targetY: defender.y,
                za: attacker.z ?? undefined,
                zb: defender.z ?? undefined,
                progress: 0,
                speed: weaponEntry.type === 'SHOTGUN' ? 0.15 : 0.25,
                type: weaponEntry.type,
                hit: finalDamage > 0
            });

            // Update combat timestamps
            shotDone(attacker, weaponEntry.type, now);
            attacker.lastShotTime = now;
            attacker.lastWeaponUsed = weaponEntry.type;
            this.noises.push({ x: attacker.x, y: attacker.y, t: now, id: attacker.id, team: attacker.team, kind: 'shot', ...LongGun.shotNoise(attacker, weaponEntry) });
            // Ambos se encaran: el atacante apunta y el defensor se gira hacia el disparo
            attacker.aimAngle = Math.atan2(defender.y - attacker.y, defender.x - attacker.x);
            attacker.aimUntil = now + 2500;
            defender.aimAngle = Math.atan2(attacker.y - defender.y, attacker.x - defender.x);
            defender.aimUntil = now + 3000;
            defender.lastThreat = attacker;
            defender.lastThreatTime = now;
        }

        this.applyHit(attacker, defender, finalDamage, dist, context, now, head);
    }

    // Impacto de un jugador a otro: daño, registro, huida temprana y derribo/eliminación
    applyHit(attacker, defender, finalDamage, dist, context, now, head = false) {
        // Derribado: no muere de un tiro, cada impacto le resta "vida roja" hasta rematarlo
        if (defender.isKnocked && defender.alive) {
            if (finalDamage > 0) {
                defender.lastAttacker = attacker;
                defender.lastAttackerTime = now;
                defender.totalDamageTaken = (defender.totalDamageTaken || 0) + Math.min(finalDamage, defender.knockedHp);
                defender.knockedHp -= finalDamage;
                if (defender.knockedHp <= 0) this.processKill(attacker, defender, 'Remate');
            }
            return;
        }
        if (finalDamage > 0) {
            Cloak.reveal(attacker);   // (pegar con el pico también descubre)
            defender.lastAttacker = attacker;
            defender._shot = { by: attacker.id, dist: dist * 8, head, dmg: finalDamage, w: attacker.isHuman && attacker.held === 'PICKAXE' ? 'PICKAXE' : attacker.lastWeaponUsed, at: now };   // (m; para las estadísticas de la baja y su aviso)
            defender.lastDamageTime = now;
            defender.lastAttackerTime = now;
            defender.hasHealedSinceDamage = false;
            // Storm Surge: puntúa dado - recibido (aquí se cuenta lo recibido de otros jugadores;
            // tormenta, surge, caídas y la vida roja de un derribado no cuentan)
            defender.damageTaken = (defender.damageTaken || 0) + finalDamage;
            if (typeof defender.takeDamage === 'function') {
                defender.takeDamage(finalDamage);
            } else {
                // Fallback (shouldn't happen): apply damage directly
                if (defender.shield > 0) {
                    const toShield = Math.min(defender.shield, finalDamage);
                    defender.shield -= toShield;
                    if (finalDamage > toShield) defender.hp -= (finalDamage - toShield);
                } else {
                    defender.hp -= finalDamage;
                }
            }

            // TEMP: Log Tags
            this.log(`${attacker.nombre} hits ${defender.nombre} for ${Math.floor(finalDamage)} (${Math.floor(dist)}m)`, "info");

            // User Request: Early fights don't always end in death
            // If in early game and defender gets low, they might flee
            const currentPhase = context; // resolveFight receives phaseName as context
            if (defender.hp < 40 && (currentPhase === "Fase 0" || currentPhase === "Fase 1" || currentPhase === "Fase 2")) {
                if (Math.random() < 0.7) {
                    defender.waitTime = 1000; // Stunned/Building for a second
                    // Force a retreat in opposite direction next tick
                    const angle = Math.atan2(defender.y - attacker.y, defender.x - attacker.x);
                    defender.targetX = defender.x + Math.cos(angle) * 10;
                    defender.targetY = defender.y + Math.sin(angle) * 10;
                    defender.targetChestId = null;
                }
            }
        }

        if (defender.hp <= 0 && defender.alive) {
            // Duos: si el compañero del defensor sigue en pie (vivo y no derribado), lo derriba
            // en vez de matarlo — le da opción a ser reanimado. Si no (compañero ya caído o
            // derribado, o modo Solo), es una eliminación normal.
            if (this.canBeKnocked(defender)) {
                this.knockPlayer(defender, attacker);
            } else {
                this.processKill(attacker, defender, context);
            }
        }
    }

    // Estado y número del Storm Surge de cada vivo, cuando sobran "toDie" jugadores.
    // Va por equipos: en dúos, los dos juntos (también el daño del compañero caído); en solos, cada uno.
    //   dealt = daño dado con el -30 de salida (>0: ya hizo sus 30; en dúos el -30 cuenta una vez),
    //   diff = dado - recibido.
    // Para estar a salvo hacen falta las dos cosas: haber hecho más de 30 y tener por debajo a otros que
    // sumen los jugadores que sobran (un dúo entero cuenta por dos). Los que no han hecho sus 30 van
    // detrás de todos: están por debajo igual, así que no gastan plaza. Sin sorteo: los empates no bastan.
    // El número es lo que falta de lo más lejano: max(diff del que hay que superar - diff, 30 - dado).
    // Positivo o cero = Below (le falta eso); negativo = Above (le sobra eso).
    applySurgeStatus(toDie) {
        const duos = !!this.teamsInMatch, units = new Map();
        for (const p of this.alivePlayers) {
            const k = duos ? p.team : p;
            if (units.has(k)) units.get(k).alive.push(p);
            else units.set(k, { alive: [p], dealt: -30, diff: 0 });
        }
        for (const p of duos ? this.participants : this.alivePlayers) {
            const u = units.get(duos ? p.team : p);
            if (!u) continue;
            u.dealt += p.damageDealt + 30;
            u.diff += p.damageDealt + 30 - (p.damageTaken || 0);
        }
        // De peor a mejor; quien no ha hecho sus 30, el primero en caer (basta con hacerlos para pasarle)
        const list = [...units.values()];
        for (const u of list) u.rank = u.dealt > 0 ? u.diff : -Infinity;
        list.sort((a, b) => a.rank === b.rank ? 0 : a.rank - b.rank);
        let cut = -Infinity;   // (el corte: el mejor de los que están por debajo)
        for (const u of list) {
            let ref = -Infinity;
            for (let i = 0, n = 0; i < list.length && n < toDie; i++) {
                if (list[i] === u) continue;
                n += list[i].alive.length;
                ref = list[i].rank;
            }
            const need = Math.max(ref - u.diff, -u.dealt), below = need >= 0;
            if (below) cut = Math.max(cut, u.rank);
            for (const p of u.alive) {
                p.surgeStatus = below ? 'BELOW' : 'SAFE';
                p.surgeDiff = below ? -Math.max(1, Math.ceil(need)) : Math.max(1, Math.floor(-need));
            }
        }
        this.stormSurge.threshold = isFinite(cut) ? cut : 0;
    }

    // Daño de caída (bots y jugadores, en todos los modos): desde 3 pisos (12 m), solo a la vida
    // (el escudo no lo para ni lo pierde) y nunca mata: como mucho te deja a 1 de vida.
    // 12 m: 5 · 16 m: 17 · 20 m: 29 · 30 m: 59. No corta las curas (como la tormenta).
    fallDamage(p, drop) {
        if (!p || !p.alive || p.isKnocked || !(drop >= 12)) return 0;
        const before = p.hp;
        p.hp = Math.max(1, Math.min(p.hp, before - Math.round(5 + (drop - 12) * 3)));
        const d = before - p.hp;
        if (!d) return 0;
        if (p._lastTotal !== undefined) p._lastTotal -= d;
        if (p._lastHealthTotal !== undefined) p._lastHealthTotal -= d;
        this.log(`${p.nombre} cae desde ${Math.round(drop)} m (-${d})`, "info");
        return d;
    }

    // Duos: con el compañero en pie, nadie muere de golpe: cae derribado (da igual la causa)
    canBeKnocked(p) {
        return !!(p.team && !p.isKnocked && p.teammate && p.teammate.alive && !p.teammate.isKnocked);
    }

    // La muerte que tenía apuntada ya no vale: si se quedara, al reanimarle moriría al instante
    clearPendingDeath(p) {
        p.pendingDeath = false;
        p.pendingDeathTime = 0;
        p._deathSnapshot = null;
    }

    knockPlayer(defender, attacker) {   // attacker null: tormenta, surge o caída
        defender.isKnocked = true;
        Reload.credit(this, attacker, 'knock');
        defender.knockedBy = attacker ? attacker.id : null;   // la baja es suya aunque remate otro
        defender.hp = 0;
        defender.knockedHp = 100; // "vida roja" — se agota con el tiempo y la tormenta (ver update())
        this.clearPendingDeath(defender);
        // Lo que estuviera haciendo se corta (si no, seguiría al reanimarle)
        defender.isHealing = defender.isOpeningChest = defender.isReviving = defender.isRebooting = false;
        defender.activeHealItem = null;
        defender.waitTime = defender.reviveTimer = defender.rebootTimer = 0;
        // En el aire (planeando, trepando o saltando) deja de sostenerse y cae al suelo
        if (defender.isFlying) {
            defender.isFlying = false;
            if (typeof defender.airZ === 'number') defender.z = defender.airZ;
            defender.airborne = true;
        }
        defender._mantle = null;
        defender._jumpUntil = 0;
        if (attacker) {
            defender.lastAttacker = attacker;
            defender.lastAttackerTime = Date.now();
            defender.hasHealedSinceDamage = false;
            if (attacker.isHuman) attacker._lastKnock = { at: Date.now(), name: defender.nombre };   // aviso en su HUD
        }
        const msg = attacker ? `derriba a ${defender.nombre}` : null;
        this.log(attacker ? `${attacker.nombre} ${msg}` : `${defender.nombre} cae derribado`, "kill");
        if (sim) sim.logGlobal(attacker ? `${attacker.nombre} derribó a ${defender.nombre} (Partida #${this.id})` : `${defender.nombre} cayó derribado (Partida #${this.id})`);
    }

    // Reboot: el eliminado con el compañero en pie suelta su tarjeta. Hay que recogerla antes de
    // que caduque; sin ella no se le puede devolver en una Reboot Van
    dropRebootCard(p) {
        if (!this.rebootVans || !this.rebootVans.length) return;
        let x = p.x, y = p.y, z = p.z;
        // Un bot no entra en las casas: si su compañero es un bot, la tarjeta queda donde llegue
        if (World.ready && p.teammate && !p.teammate.isHuman && !World.isWalkable(x, y)) {
            const w = World.nearestWalkable(x, y, 4);
            if (w) { x = w.x; y = w.y; z = null; }
        }
        Loot.drop(this, x, y, z, { type: 'CARD', owner: p.id, name: p.nombre }, 0.15);
        p.cardTaken = false;
        p.cardTimer = this.CARD_DURATION_MS;
    }

    // La cuenta atrás de las tarjetas y su recogida: solo la coge el compañero, al pasar por encima
    tickRebootCards(dtSec) {
        if (!this.teamsInMatch) return;
        for (const p of this.participants) {
            if (p.alive || p.cardTaken || !(p.cardTimer > 0)) continue;
            const i = (this.floorLoot || []).findIndex(it => it.loot.type === 'CARD' && it.loot.owner === p.id);
            const it = this.floorLoot && this.floorLoot[i];
            const mate = p.teammate;
            if (it && mate && mate.alive && !mate.isKnocked && !mate.inBus && !mate.isFlying
                && Math.hypot(mate.x - it.x, mate.y - it.y) < 0.35
                && (!mate.isHuman || typeof mate.z !== 'number' || Math.abs(mate.z - it.z) < 3)) {
                this.floorLoot.splice(i, 1);
                p.cardTaken = true;
                mate._note = { text: `🪪 Tarjeta de ${p.nombre} recogida: llévala a una Reboot Van`, at: Date.now() };
                this.log(`${mate.nombre} recoge la tarjeta de ${p.nombre}`, "success");
                continue;
            }
            p.cardTimer = Math.max(0, p.cardTimer - dtSec * 1000);
            if (p.cardTimer > 0) continue;
            if (it) this.floorLoot.splice(i, 1);
            this.log(`La tarjeta de ${p.nombre} ha caducado`, "info");
        }
    }

    // Cuando el último miembro "en pie" de un equipo muere y el otro está derribado, ya no
    // queda nadie para reanimarlo: se le da por eliminado en el mismo instante (la baja, para quien lo derribó),
    // usando sus propias kills/tiempo de vida acumulados hasta ahora.
    // Con construcciones: quien elimina recibe 100 de cada material más los que llevara el
    // eliminado; lo que pase de su máximo queda en el suelo donde cayó este
    grantKillMats(winner, loser) {
        if (!World.ready || !winner || winner === loser || !winner.materials) return;
        for (const m of ['wood', 'stone', 'metal']) {
            const total = Math.floor(100 + ((loser.materials && loser.materials[m]) || 0));
            const left = Loot.addMat(winner, m, total);
            if (left > 0) Loot.drop(this, loser.x, loser.y, loser.z, { type: 'MAT', mat: m, count: left }, 0.4);
            if (loser.materials) loser.materials[m] = 0;
        }
    }

    cascadeFinalizeKnockedTeammate(mp, winner = null) {
        if (!mp || !mp.alive) return;
        // USER REQUEST: también es baja de quien lo derribó (si ya no vive, de quien elimina a su compañero)
        const credit = mp.knockedBy != null ? this.knockerOf(mp) || winner : null;
        if (credit) this.creditKill(credit, mp, mp._shot && mp._shot.by === credit.id ? mp._shot : null);
        this.log(credit ? `${credit.nombre} eliminó a ${mp.nombre}` : `${mp.nombre} cae con su compañero`, "kill");
        if (sim) {
            sim.logGlobal(credit ? `${credit.nombre} eliminó a ${mp.nombre} (Partida #${this.id})` : `${mp.nombre} cae eliminado con su compañero (Partida #${this.id})`);
            if (sim.deathHeatmap) sim.deathHeatmap.push({ x: mp.x, y: mp.y, phase: this.phaseIndex });
        }
        this.noteDeath(mp, credit, this.computeRank(mp), true, credit ? 'shot' : 'mate');
        this.grantKillMats(winner, mp);
        Loot.dropAll(this, mp);   // derribado: su botín cae ahora, al quedar eliminado
        mp.isKnocked = false;
        mp.alive = false;
        mp.pendingDeath = false;
        if (!this.deadPlayers.includes(mp)) this.deadPlayers.push(mp);
        this.alivePlayers = this.alivePlayers.filter(p => p !== mp);
        this.clearCombatTargets(mp);
        if (mp.globalPlayer) {
            mp.hp = 100;
            mp.shield = 100;
            this.closeStats(mp);
        }
    }

    // Fin de la partida para un jugador: su partida jugada y sus totales del torneo
    closeStats(p) {
        const g = p.globalPlayer;
        if (!g) return;
        g.gamesPlayed++;
        g.totalTimeAlive = (g.totalTimeAlive || 0) + (p.timeAlive || 0);
        g.totalDamageDealt = (g.totalDamageDealt || 0) + (p.matchDamageDealt || 0);
        g.totalDamageTaken = (g.totalDamageTaken || 0) + (p.totalDamageTaken || 0);
        g.totalDistanceTraveled = (g.totalDistanceTraveled || 0) + (p.distanceTraveled || 0);
        g.totalTimeInStorm = (g.totalTimeInStorm || 0) + (p.timeInStorm || 0);
    }

    clearCombatTargets(deadPlayer) {
        // Clear any stale combat references so nobody keeps "shooting a ghost".
        this.participants.forEach(p => {
            if (!p || !p.alive) return;
            if (p.lastAttacker === deadPlayer) p.lastAttacker = null;
            if (p.targetEnemy === deadPlayer) p.targetEnemy = null; // optional, if present
        });
    }

    // Quien derribó a un derribado, si sigue vivo
    knockerOf(p) {
        return (p.isKnocked && p.knockedBy != null && this.participants.find(x => x.id === p.knockedBy && (x.alive || x.respawn))) || null;   // (Reload: también si espera para volver)
    }

    // Apunta la baja de "loser" a "creditPlayer": registro, estadísticas, kills y puntos.
    // shot: el tiro que lo eliminó o derribó (null si no lo hubo)
    creditKill(creditPlayer, loser, shot) {
        // Registro del enfrentamiento — alimenta Nemesis / Víctima favorita / Rival más
        // frecuente (stats personalizadas) y "1v1 más repetidos" (stats del torneo).
        if (sim && creditPlayer.globalPlayer && loser.globalPlayer) {
            if (!sim.killLog) sim.killLog = [];
            sim.killLog.push({ killerId: creditPlayer.globalPlayer.id, victimId: loser.globalPlayer.id, matchId: this.id });
        }
        // Estadísticas del torneo: bajas a la cabeza y la baja más lejana
        const credit = creditPlayer.globalPlayer;
        if (credit && shot) {
            if (shot.head) credit.totalHeadshots = (credit.totalHeadshots || 0) + 1;
            credit.longestKill = Math.max(credit.longestKill || 0, Math.round(shot.dist));
        }

        creditPlayer.kills++;
        Reload.credit(this, creditPlayer, 'kill');
        if (!creditPlayer.killTimestamps) creditPlayer.killTimestamps = [];
        creditPlayer.killTimestamps.push(Date.now());
        creditPlayer.currentMicro += 5;
        // Stat PERSONAL (ranking de Headshot %, etc.) — siempre individual, independiente del equipo.
        creditPlayer.globalPlayer.totalKills++;
        if (creditPlayer.team && creditPlayer.teamRef) {
            // Duos: la puntuación es del EQUIPO — una sola vez, no se le suma a cada jugador
            // por separado (ver USER REQUEST: "el dúo tiene una puntuación conjunta").
            creditPlayer.teamRef.totalKills++;
            creditPlayer.teamRef.totalPoints += this.scoring.kill;
        } else {
            // (Bounty Cup: lo que vale cada uno según su puesto en el torneo al empezar la partida, cupRules.js)
            const kp = this.bounty ? this.bounty[loser.globalPlayer?.id] ?? 0 : this.scoring.kill;
            if (this.bounty) creditPlayer.bountyPts = (creditPlayer.bountyPts || 0) + kp;
            creditPlayer.globalPlayer.totalPoints += kp;
        }
    }

    // Qué le ha pasado al eliminado, para contárselo (PlayView): quién, con qué, desde dónde y lo que le quedaba.
    // Datos sueltos, sin referencias: también viaja al invitado online. out: eliminado del todo, en el puesto rank
    noteDeath(p, by, rank, out, how) {
        const now = Date.now(), S = p._shot, surge = this.stormSurge && p.surgeStatus === 'BELOW' && !p.isKnocked && now - (this.stormSurge.lastDmgTime || 0) < 400;
        const shot = by && S && S.by === by.id ? S : null, type = shot ? shot.w : by && by.lastWeaponUsed, inv = (by && by.inventory) || {};
        const gun = type && Object.values(inv).find(w => w && w.type === type);
        const cause = surge && !(shot && now - shot.at < 100) ? 'surge' : how;
        p.deathBy = {
            at: now, rank, out, cause, id: by ? by.id : null, name: by ? by.nombre : null,
            weapon: type || null, rarity: gun ? gun.rarity : null,
            dist: shot ? Math.round(shot.dist) : null, head: !!(shot && shot.head), dmg: shot ? Math.round(shot.dmg || 0) : null,
            hp: by ? Math.max(0, Math.ceil(by.hp)) : null, shield: by ? Math.max(0, Math.ceil((by.shield || 0) + (by.extraShield || 0))) : null,
        };
    }

    processKill(winner, loser, context) {
        // Make idempotent: allow calling even if loser.alive is already false.
        if (this.deadPlayers.includes(loser) || loser.respawn) return;
        const back = Reload.canReturn(this, loser);   // Reload: muere, pero volverá

        // Persistencia de datos antes de limpieza (evita muertes tipo "(cleanup)")
        this.snapshotDeathContext(loser);

        if (winner.alive || !this.reload) this.grantKillMats(winner, loser);   // (en Reload el que derribó puede estar esperando)

        // Duos: si el compañero está derribado (no puede seguir jugando ni reanimarse a sí
        // mismo), el equipo queda eliminado ahora mismo con esta muerte — se le da por caído
        // también a él, en el mismo instante (nadie queda para reanimarlo).
        if (loser.team && loser.teammate && loser.teammate.isKnocked) {
            this.cascadeFinalizeKnockedTeammate(loser.teammate, winner);
        }

        // USER REQUEST: la baja (puntos y estadísticas) es de quien DERRIBÓ, no de quien remata
        // ("winner"), que se queda con el loot y lo demás. Sin derribo, lastAttacker === winner.
        const creditPlayer = this.knockerOf(loser) || ((loser.lastAttacker && loser.lastAttacker.alive) ? loser.lastAttacker : winner);
        // El tiro que lo eliminó o derribó (si acabó con él la tormenta, no hay tiro que contar)
        const S = loser._shot, shot = S && S.by === creditPlayer.id && (loser.isKnocked ? loser.knockedBy === S.by : context !== 'Storm (Assist)') ? S : null;

        // LOG ANTES del cleanup (rank calculado antes de sacar al jugador de alivePlayers)
        const rank = this.computeRank(loser); // incluye al loser (o a su equipo, en Duos)
        const teammateStillAlive = !!(loser.team && loser.teammate && loser.teammate.alive && !loser.teammate.isKnocked);
        const placementPts = teammateStillAlive ? 0 : (this.scoring.placements[rank] || 0);
        const verb = context === 'Remate' ? 'remata a' : 'eliminó a';
        if (teammateStillAlive || back) {
            // Duos: el equipo aún no está eliminado — sin colocación que anunciar todavía.
            this.log(`${winner.nombre} ${verb} ${loser.nombre}`, "kill");
            this.dropRebootCard(loser);
        } else if (loser.team) {
            this.log(`${winner.nombre} ${verb} ${loser.nombre} — Equipo eliminado (${rank}º -> ${placementPts < 0 ? '' : '+'}${placementPts}pts)`, "kill");
        } else {
            this.log(`${winner.nombre} ${verb} ${loser.nombre} (${rank}º -> ${placementPts < 0 ? '' : '+'}${placementPts}pts)`, "kill");
        }
        if (sim) {
            sim.logGlobal(`${winner.nombre} ${verb} ${loser.nombre} (Partida #${this.id})`);
            if (sim.deathHeatmap) sim.deathHeatmap.push({ x: loser.x, y: loser.y, phase: this.phaseIndex });
        }

        this.noteDeath(loser, creditPlayer, rank, !teammateStillAlive && !back, context === 'Storm (Assist)' ? 'storm' : 'shot');

        // CLEANUP (solo después del log)
        loser.alive = false;
        loser.isKnocked = false;
        loser.pendingDeath = false;
        if (!back) this.deadPlayers.push(loser);
        this.alivePlayers = this.alivePlayers.filter(p => p !== loser);
        this.clearCombatTargets(loser);

        this.creditKill(creditPlayer, loser, shot);
        if (this.reload) Reload.gainLife(this, creditPlayer);
        if (loser.team && !back && !teammateStillAlive) Reload.credit(this, creditPlayer, 'wipe');
        winner.lastKillTime = Date.now(); // efecto visual (anillo dorado) sobre quien remata de verdad

        // Loot Transfer & Stealing
        const takes = winner.alive || !this.reload;
        if (loser.inventory.minis > 0) {
            winner.inventory.minis = Math.min(6, winner.inventory.minis + loser.inventory.minis);
        }

        // Armas, consumibles y munición: todo al suelo. Los bots tienen que ir a por ello, como el jugador
        Loot.dropAll(this, loser);

        // SIPHON: +50 HP/Shield on elimination
        const siphonAmount = takes ? 50 : 0;
        let remaining = siphonAmount;

        // First, fill HP up to 100
        if (winner.hp < 100) {
            const hpGain = Math.min(remaining, 100 - winner.hp);
            winner.hp += hpGain;
            remaining -= hpGain;
        }

        // Then, fill shield up to 100 with any remaining
        if (remaining > 0 && winner.shield < 100) {
            const shieldGain = Math.min(remaining, 100 - winner.shield);
            winner.shield += shieldGain;
        }

        if (back) { Reload.startWait(this, loser, creditPlayer); return; }
        loser.hp = 100;
        loser.shield = 100;
        this.closeStats(loser);
        if (loser.team && this.reload && loser.teammate) Reload.giveUp(this, loser.teammate);   // (caen los dos: el que esperaba ya no vuelve)

        // (log emitido antes del cleanup)
        // this.log(`${winner.nombre} eliminó a ${loser.nombre} (${rank}º -> ${placementPts < 0 ? '' : '+'}${placementPts}pts)`, "kill");
        // if (sim) sim.logGlobal(`${winner.nombre} eliminó a ${loser.nombre} (Partida #${this.id})`);

        // rank/placementPts calculados antes de la limpieza. En Duos esto difiere la
        // colocación si el compañero sigue vivo (ver resolvePlacement).
        this.resolvePlacement(loser, rank, placementPts);
    }

    processStormDeath(victim, customMsg = null) {
        // Make idempotent: allow calling even if victim.alive is already false.
        if (this.deadPlayers.includes(victim) || victim.respawn) return;
        const back = Reload.canReturn(this, victim);

        // Persistencia de datos antes de limpieza (evita muertes tipo "(cleanup)")
        this.snapshotDeathContext(victim);

        const knocker = this.knockerOf(victim);
        if (knocker) { this.processKill(knocker, victim, "Storm (Assist)"); return; }
        // CREDIT LAST ATTACKER IF THEY HAVEN'T HEALED
        if (victim.lastAttacker && victim.lastAttacker.alive && !victim.hasHealedSinceDamage) {
            this.processKill(victim.lastAttacker, victim, "Storm (Assist)");
            return;
        }
        Loot.dropAll(this, victim);

        // Duos: si el compañero está derribado, el equipo queda eliminado ahora — se le da
        // por caído también a él (nadie queda para reanimarlo).
        if (victim.team && victim.teammate && victim.teammate.isKnocked) {
            this.cascadeFinalizeKnockedTeammate(victim.teammate);
        }

        // LOG ANTES del cleanup (rank calculado antes de sacar al jugador de alivePlayers)
        const rank = this.computeRank(victim); // incluye a la víctima (o a su equipo, en Duos)
        const teammateStillAlive = !!(victim.team && victim.teammate && victim.teammate.alive && !victim.teammate.isKnocked);
        const placementPts = teammateStillAlive ? 0 : (this.scoring.placements[rank] || 0);
        const msg = customMsg ? `${victim.nombre} ${customMsg}` : `${victim.nombre} murió por la tormenta`;
        if (teammateStillAlive || back) {
            // Duos: el equipo aún no está eliminado — sin colocación que anunciar todavía.
            this.log(msg, "kill");
            this.dropRebootCard(victim);
        } else if (victim.team) {
            this.log(`${msg} — Equipo eliminado (${rank}º -> ${placementPts < 0 ? '' : '+'}${placementPts}pts)`, "kill");
        } else {
            this.log(`${msg} (${rank}º -> ${placementPts < 0 ? '' : '+'}${placementPts}pts)`, "kill");
        }
        if (sim) {
            sim.logGlobal(`${msg} (Partida #${this.id})`);
            if (sim.deathHeatmap) sim.deathHeatmap.push({ x: victim.x, y: victim.y, phase: this.phaseIndex });
        }

        this.noteDeath(victim, null, rank, !teammateStillAlive && !back, victim.isKnocked ? 'bleed' : 'storm');
        if (back) { Reload.startWait(this, victim, null); return; }

        // CLEANUP (solo después del log)
        victim.alive = false;
        victim.isKnocked = false;
        victim.pendingDeath = false;
        this.deadPlayers.push(victim);
        this.alivePlayers = this.alivePlayers.filter(p => p !== victim);
        this.clearCombatTargets(victim);
        victim.hp = 100;
        victim.shield = 100;
        this.closeStats(victim);
        if (victim.team && this.reload && victim.teammate) Reload.giveUp(this, victim.teammate);
        // (log emitido antes del cleanup)

        // rank/placementPts calculados antes de la limpieza. En Duos esto difiere la
        // colocación si el compañero sigue vivo (ver resolvePlacement).
        this.resolvePlacement(victim, rank, placementPts);
    }

    getSummary() {
        return {
            id: this.id,
            phase: this.getPhaseName(),
            alive: this.alivePlayers.length
        };
    }
}
