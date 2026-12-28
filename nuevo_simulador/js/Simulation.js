import { mapGrid, heightGrid, RELIEVE_MAPA, charToHeight, charToType, getMapChar, CITY_AREAS, RARITIES, WEAPONS, ITEMS, CHEST_CHANCES, ITEM_POOL, SPOT_COORDS, isWithinSpotArea, getMapType, getHeight, isObstructed, analyzeMap, SPOTS, JUGADORES } from './constants_utils.js';
import { Player } from './Player.js';
import { createMatch } from './matchFactory.js';
import { World, initWorld } from './World.js';
import { HUMAN_ID, makeHuman } from './play/Human.js';
import { maybeMoveSpotAfterMatch } from './spotMoves.js';
import { planDrops, reviewSecond } from './spotPairs.js';
import * as Clock from './simClock.js';
import * as Cups from './cupRules.js';
import { pointsQueue } from './pointsQueue.js';
import * as LiveThreads from './fast/LiveThreads.js';

const TICK_MS = 50;            // paso de la simulación
const BUDGET_MS = 40;          // a cámara rápida, lo que puede ocupar cada tanda de pasos (el resto, para pintar)
const HUMAN_REJOIN_MS = 10000; // espera del jugador humano entre caer y volver a la cola

// ¿Sigue en su partida? (modo Reload: quien espera para reaparecer no está vivo ni eliminado)
const inPlay = (p) => p.alive || !!p.respawn;

export class Simulation {
    // isDuos + teams: modo Duos "básico" (ver actualizacion.txt). En Duos la cola avanza por
    // EQUIPOS (Team, de Team.js) en vez de por jugadores sueltos, para que un dúo nunca se
    // separe entre partidas. allPlayers sigue siendo la lista plana de Player (ambos miembros
    // de cada equipo) — así toda la UI de clasificación/estadísticas, pensada para jugadores
    // individuales, sigue funcionando sin cambios también en Duos.
    constructor(players, maxGames, scoring, playersPerMatch = 16, rebootMode = false, isDuos = false, teams = []) {
        this.allPlayers = players; // Array of Global Player objects
        this.maxGames = maxGames;
        this.scoring = scoring;
        this.playersPerMatch = playersPerMatch;
        this.rebootMode = rebootMode;
        this.reload = false;   // modo Reload (Reload.js): lo pone quien crea el torneo
        this.isDuos = isDuos;
        this.teams = teams; // Array of Team (vacío/ignorado fuera de Duos)
        this.matchesStartedCount = 0;
        // (el dúo del jugador humano no entra aquí: lo mete attachHuman, el primero de la cola)
        this.queue = isDuos
            ? teams.filter(t => (t.gamesPlayed || 0) < maxGames && !Simulation.hasHuman(t)).sort(() => 0.5 - Math.random())
            : players.filter(p => (p.gamesPlayed || 0) < maxGames && p.id !== HUMAN_ID).sort(() => 0.5 - Math.random());
        this.activeMatches = [];
        this.finishedPlayers = [];
        this.matchIdCounter = 0;

        this.globalFeed = [];
        this.isRunning = false;
        this.isPaused = false;
        this.pauseStartTime = 0;
        this.maxTime = 0; // ms
        this.startTime = 0;

        // Auto-launch timer
        this.nextMatchTimer = 0; // ms
        this.isWaitingForMatch = false;

        this.threads = null;   // partidas repartidas en hilos (fast/LiveThreads.js), si hay más de un lobby

        this.onComplete = null; // callback(simulation) when tournament finishes
        this._completed = false;

        // --- Datos para el modal "Estadísticas del torneo" ---
        this.deathHeatmap = []; // { x, y } de cada muerte (coordenadas 0-100 del mapa)
        this.leaderLog = []; // { id, at } — cada vez que cambia el líder (jugador, o equipo en dúos) y en qué momento del torneo
        this.leaderSeen = 0; // (última vez que se miró)
        this.killLog = []; // { killerId, victimId, matchId } — Nemesis/Víctima favorita/1v1 más repetidos
        this.matchParticipants = []; // { matchId, playerIds } — Rival más frecuente (coincidencia en lobby)

        // Elimination Cup (null en el resto de torneos): { perGame, finalSize, stepMin }. Ver _elimReturn.
        this.elimination = null;
        this.elimFinalMatchId = null; // id de la partida final (los que quedan), una vez creada
        // Copas especiales (cupRules.js): Winners, Bounty y Reverse Cup
        this.winners = null; this.bounty = false; this.reverse = null;

        // Jugador humano (modo Jugar): al empezar el torneo ya está en la cola (el primero, para que
        // juegue la primera partida); al caer en cada partida vuelve solo a la cola, como los bots.
        // Al restaurar un torneo guardado, restoreTournament repone la cola y vuelve a llamar a attachHuman.
        this.attachHuman(true);
    }

    // ---------- Jugador humano ----------
    // humanState: 'idle' (fuera de la cola, p. ej. se acabó el tiempo) · 'cooldown' (acaba de caer:
    // espera HUMAN_REJOIN_MS antes de volver a la cola) · 'queued' · 'playing' · 'done'
    // first: entra el primero de la cola (al crear el torneo, para que juegue la primera partida)
    attachHuman(first = false) {
        this.human = this.allPlayers.find(p => p.id === HUMAN_ID) || null;
        // Dúos: el humano juega con su dúo; en la cola va el equipo entero (humanEntry)
        this.humanTeam = this.isDuos && this.human ? (this.teams || []).find(t => Simulation.hasHuman(t)) || null : null;
        if (this.isDuos && !this.humanTeam) this.human = null;
        if (!this.human) return;
        this.human.isHuman = true;
        const inMatch = this.humanMatch(true);
        if (inMatch) {
            const mp = inMatch.participants.find(p => p.id === HUMAN_ID);
            if (mp && !mp.isHuman) makeHuman(mp);
            this.humanState = 'playing';
        } else if (this.queue.includes(this.humanEntry())) this.humanState = 'queued';
        else this.humanState = this.finishedPlayers.includes(this.human) ? 'done' : 'idle';
        if (this.humanState === 'idle') this.humanReady(first);
    }

    static hasHuman(team) {
        return !!team && ((team.player1 && team.player1.id === HUMAN_ID) || (team.player2 && team.player2.id === HUMAN_ID));
    }

    // Lo que va a la cola por el humano: él mismo (individual) o su dúo
    humanEntry() { return this.humanTeam || this.human; }

    // La partida en curso en la que sigue vivo el humano, o esperando a reaparecer (Reload), o null. En dúos, con anyAlive, también
    // la partida en la que ya ha caído pero su compañero sigue vivo (el dúo aún no ha vuelto a la cola)
    humanMatch(anyAlive = false) {
        const t = this.humanTeam;
        const ids = anyAlive && t ? [t.player1.id, t.player2.id] : [HUMAN_ID];
        return this.activeMatches.find(m => m.phaseIndex !== -1 && m.alivePlayers && m.participants.some(p => ids.includes(p.id) && inPlay(p))) || null;
    }

    // ¿Alguna partida en marcha con una persona viva? (online, también la del invitado)
    anyHuman() { return this.activeMatches.some(m => m.phaseIndex !== -1 && m.alivePlayers && m.participants.some(p => p.isHuman && inPlay(p))); }

    // Tras caer en una partida, el humano espera unos segundos antes de volver a la cola
    humanCooldown() {
        this.humanState = 'cooldown';
        this.humanRejoinAt = Date.now() + HUMAN_REJOIN_MS;
    }

    // Milisegundos que le quedan de espera (congelados mientras el torneo está en pausa)
    humanRejoinLeft() {
        if (this.humanState !== 'cooldown') return 0;
        const now = this.isPaused ? this.pauseStartTime : Date.now();
        return Math.max(0, (this.humanRejoinAt || 0) - now);
    }

    // Milisegundos que quedan de torneo (null si no hay límite de tiempo)
    timeLeft() {
        if (!(this.maxTime > 0) || !this.startTime) return null;
        const now = this.isPaused ? this.pauseStartTime : Date.now();
        return Math.max(0, this.maxTime - (now - this.startTime));
    }

    timeUp() { return this.maxTime > 0 && this.startTime && Date.now() - this.startTime >= this.maxTime; }

    humanReady(first = false) {
        if (!this.human || this.humanState !== 'idle' || this.timeUp() || this._completed) return false;
        if ((this.humanEntry().gamesPlayed || 0) >= this.maxGames) { this.humanState = 'done'; return false; }
        const entry = this.humanEntry();
        if (first) this.queue.unshift(entry); else this.queue.push(entry);
        this.humanState = 'queued';
        this.logGlobal(`${this.human.nombre} está listo para jugar.`);
        return true;
    }

    humanUnready() {
        if (!this.human || this.humanState !== 'queued') return;
        const entry = this.humanEntry();
        this.queue = this.queue.filter(p => p !== entry);
        this.humanState = 'idle';
    }

    pause() {
        if (!this.isRunning || this.isPaused) return;
        this.endHold();
        this.isPaused = true;
        this.pauseStartTime = Date.now();
        globalThis.__away?.pause(this, true);
        Clock.release();
    }

    resume() {
        if (!this.isRunning || !this.isPaused) return;
        this.isPaused = false;
        this.shiftAll(Date.now() - this.pauseStartTime);
        globalThis.__away?.pause(this, false);
    }

    // El rato que el torneo ha estado parado no cuenta
    shiftAll(pauseDuration) {
        this.startTime += pauseDuration;
        if (this.humanRejoinAt) this.humanRejoinAt += pauseDuration;
        
        // Also shift times for active matches
        this.activeMatches.forEach(m => {
            if (typeof m.shiftTime === 'function') {
                m.shiftTime(pauseDuration);
            }
        });
        if (this.threads) this.threads.shift(pauseDuration);
    }

    start(maxMinutes = 30) {
        this.isRunning = true;
        this.isPaused = false;
        this.maxTime = maxMinutes * 60 * 1000;
        this.startTime = Date.now();
        const timerContainer = document.getElementById('tournament-timer-container');
        if (timerContainer) timerContainer.style.display = 'flex';
        this.loopId = setInterval(() => this.loop(), TICK_MS);
    }

    // Con varias partidas a la vez, las que nadie tiene delante se juegan en hilos (en cuanto está el mapa)
    startThreads() {
        if (this._threadsAsked || !World.ready || typeof Worker === 'undefined' || globalThis.__stfNoThreads) return;
        this._threadsAsked = true;
        if (this.allPlayers.length < this.playersPerMatch * 1.5) return;
        this.threads = new LiveThreads.LiveThreads(this);
    }

    // Al continuar un torneo grande, todas sus partidas están en la página y los hilos aún no: jugarlas aquí iba a
    // tirones y no los dejaba ni arrancar. Se espera parado (unos segundos) y luego se mandan todas a la vez.
    holding() {
        if (this._held) return false;
        const live = this.activeMatches.filter(m => m.phaseIndex !== -1).length, now = performance.now();
        if (this._hold === undefined) { this._hold = Date.now(); this._holdT0 = now; }
        const can = typeof Worker !== 'undefined' && !globalThis.__stfNoThreads && LiveThreads.cores() > 2;
        if (live > 3 && can && now - this._holdT0 < 40000 && (!World.ready || (this.threads && this.threads.starting()))) return true;
        this.endHold();
        return false;
    }
    endHold() {
        if (this._held) return;
        this._held = true;
        if (this._hold === undefined) return;
        const d = Date.now() - this._hold;
        if (d > 0) this.shiftAll(d);
        if (this.threads) for (const m of [...this.activeMatches]) this.threads.send(m);
    }

    // ---------- Velocidad ----------
    // speed: cuántos pasos de 50 ms se dan por cada 50 ms reales (×1 = normal). Son los mismos pasos, así que
    // pasa lo mismo que a velocidad normal. Mientras juega el humano, siempre ×1 (effectiveSpeed).
    setSpeed(x) {
        this.speed = Math.max(1, x || 1);
        if (this.speed === 1) Clock.release();
    }
    effectiveSpeed() { return (this.speed || 1) > 1 && !this.humanMatch() && !this.online() ? this.speed : 1; }
    // Con una sala online abierta los demás van con su propio reloj: siempre ×1
    online() { const n = globalThis.__netOnline; return !!(n && n.S.role); }

    loop() {
        const speed = this.effectiveSpeed();
        if (speed > 1) globalThis.__away?.back(this);   // (a cámara rápida, todas con el reloj del torneo: en la página)
        this.startThreads();
        if (this.isRunning && !this.isPaused && this.holding()) return;
        if (speed <= 1 || !this.isRunning || this.isPaused) {
            Clock.release(); this.realSpeed = 1; this.tick();
            if (this.threads && this.isRunning && !this.isPaused) this.threads.step();
            if (this.isRunning && !this.isPaused) globalThis.__away?.step(this);   // (las de las personas, cada una en su hilo: play/awayMatch.js)
            return;
        }
        if (this.threads && this.threads.behind()) { this.paint(); return; }   // (se espera a los hilos)
        const t0 = performance.now();
        let t = Date.now(), n = 0;
        // (si el ordenador no da para tanto, va a lo que pueda: nunca se alargan los pasos)
        do {
            t += TICK_MS; n++;
            Clock.hold(t);
            this.tick(false);
        } while (n < speed && performance.now() - t0 < BUDGET_MS && this.isRunning && !this.isPaused && this.effectiveSpeed() > 1 && !(this.threads && this.threads.behind()));
        if (this.threads && this.isRunning) this.threads.step();
        this.paint();
        // Velocidad que sale de verdad (media de los últimos pasos), para enseñarla
        const dt = this._loopAt ? t0 - this._loopAt : TICK_MS;
        this._loopAt = t0;
        this.realSpeed = (this.realSpeed || 1) * 0.9 + (n * TICK_MS / Math.max(TICK_MS, dt)) * 0.1;
        if (!this.isRunning || this.isPaused) Clock.release();
    }

    // ui: repintar al acabar (a cámara rápida se pinta una vez por tanda de pasos: loop)
    tick(ui = true) {
        if (!this.isRunning || this.isPaused) return;

        const now = Date.now();
        const elapsed = now - this.startTime;

        // Update Timer UI
        /* const timerEl = document.getElementById('tournament-timer');
        if (timerEl) {
            const totalSeconds = Math.floor(elapsed / 1000);
            const hrs = Math.floor(totalSeconds / 3600).toString().padStart(2, '0');
            const mins = Math.floor((totalSeconds % 3600) / 60).toString().padStart(2, '0');
            const secs = (totalSeconds % 60).toString().padStart(2, '0');
            timerEl.textContent = `${hrs}:${mins}:${secs}`;

            if (this.maxTime > 0 && elapsed >= this.maxTime) {
                const timerContainer = document.getElementById('tournament-timer-container');
                if (timerContainer) {
                    timerContainer.style.borderColor = '#ef4444';
                    timerContainer.style.boxShadow = '0 4px 20px rgba(239, 68, 68, 0.4)';
                }
                timerEl.style.color = '#ef4444';
                timerEl.style.textShadow = '0 0 15px rgba(239, 68, 68, 0.8)';
            }
        } */
        // Fin de la espera del humano tras caer (o antes, si se acaba el tiempo del torneo)
        if (this.humanState === 'cooldown' && (now >= this.humanRejoinAt || this.timeUp())) {
            this.humanState = 'idle';
            this.humanReady();
        }

        this.tryCreateMatch(elapsed);
        this.activeMatches.forEach(m => m.update());

        if (ui) this.paint();
        this.checkCompleted(elapsed);
    }

    // Pantalla: reloj y mapa en cada llamada (50 ms) y el resto cada 10 (500 ms)
    paint() {
        if (typeof globalThis.updateTimerUI === 'function') globalThis.updateTimerUI(this.elapsedMs(), this.maxTime);
        this.tickCount = (this.tickCount || 0) + 1;

        // 1. Smooth Map Update (Every tick - 50ms)
        const openMatchId = globalThis.currentOpenMatchId;
        if (openMatchId) {
            const m = this.activeMatches.find(x => x.id === openMatchId);
            const mapRenderer = globalThis.renderMatchMap;
            if (m && typeof mapRenderer === 'function') mapRenderer(m);
        }

        // 2. Heavy UI Update (Every 10 ticks - 500ms)
        if (this.tickCount >= 10) {
            const uiUpdater = globalThis.updateUI;
            if (typeof uiUpdater === 'function') uiUpdater();
            this.tickCount = 0;
        }
    }

    // ¿Ha terminado el torneo?
    checkCompleted(elapsed) {
        if (!this._completed) {
            // Con jugador humano: si ya no está en partida ni en cola, no hace falta esperarle
            // (en dúos, los dos del equipo)
            const humanOut = this.human && !this.finishedPlayers.includes(this.human) && this.humanState === 'idle'
                ? (this.humanTeam ? [this.humanTeam.player1, this.humanTeam.player2].filter(p => !this.finishedPlayers.includes(p)).length : 1) : 0;
            const allDone = this.finishedPlayers.length + humanOut === this.allPlayers.length;
            const timeUp = this.maxTime > 0 && elapsed >= this.maxTime;
            const noActive = this.activeMatches.filter(m => m.phaseIndex !== -1).length === 0;
            // Sin partidas en juego, nadie más va a volver a la cola: si los que esperan no llenan una partida, se acaba
            // (salvo que el humano esté en la cola con alguien más: tryCreateMatch le hace partida con los que hay)
            const humanNext = this.humanState === 'queued' && this.queue.length >= 2 && !(this.winners && !Cups.winsLeft(this));
            const stuck = noActive && !humanNext && this.queue.length > 0 && !this.isWaitingForMatch && !['playing', 'cooldown'].includes(this.humanState) && this.queue.length < this.lobbyThreshold();

            if (allDone || (timeUp && noActive) || stuck) {
                this._completed = true;
                this.isRunning = false;
                clearInterval(this.loopId);
                Clock.release();
                if (this.threads) this.threads.close();
                this.logGlobal('Torneo finalizado.');
                if (typeof globalThis.updateUI === 'function') globalThis.updateUI();
                if (typeof this.onComplete === 'function') this.onComplete(this);
            }
        }
    }

    // Plazas (jugadores, o dúos en dúos) que hacen falta en cola para empezar una partida
    lobbyThreshold() {
        if (this.elimination && this.elimFinalMatchId === null && this.allPlayers.length - this.finishedPlayers.length <= this.elimination.finalSize) return Math.min(this.elimination.finalSize, this.allPlayers.length - this.finishedPlayers.length);
        let threshold = this.isDuos ? Math.max(1, Math.floor(this.playersPerMatch / 2)) : this.playersPerMatch;
        if (this.rebootMode) threshold = Math.max(1, this.playersPerMatch - this.matchesStartedCount);
        threshold = Math.min(threshold, this.isDuos ? this.teams.length : this.allPlayers.length);
        if (this.winners || this.rebootMode) threshold = Math.min(threshold, Math.max(1, Cups.unitsLeft(this)));
        return threshold;
    }

    tryCreateMatch(elapsed = 0) {
        // Las partidas se juegan siempre en el mundo 3D: esperar a que esté generado
        if (!World.ready && !this.noWorld) { initWorld(); return; }   // (noWorld: fast/InstantTournament.js)
        if (this.maxTime > 0 && elapsed >= this.maxTime) {
            return; // Time limit reached
        }

        if (this.winners && !Cups.winsLeft(this)) return;   // Winners Cup: la final ya está llena

        if (this.elimination && this.elimFinalMatchId === null && this.allPlayers.length - this.finishedPlayers.length <= this.elimination.finalSize) {
            // Quedan los de la final: se juega cuando estén todos en cola (ninguno en otra partida)
            if (this.queue.length >= this.elimination.finalSize && this.activeMatches.every(m => m.phaseIndex === -1)) {
                this._elimCreatingFinal = true;   // (la partida ya nace marcada como final: el HUD lo lee al empezar)
                this.createMatch();
                this._elimCreatingFinal = false;
                this.elimFinalMatchId = this.matchIdCounter;
                this.logGlobal(`Partida final: los ${this.elimination.finalSize} que quedan.`);
            }
            return;
        }

        let threshold = this.isDuos ? Math.max(1, Math.floor(this.playersPerMatch / 2)) : this.playersPerMatch;
        if (this.rebootMode) {
            // Threshold decreases by 1 for every match ALREADY PLAYED
            // Match 1 (matchesStartedCount=0): 16
            // Match 2 (matchesStartedCount=1): 15
            threshold = Math.max(1, this.playersPerMatch - this.matchesStartedCount);
        }
        // Torneo con menos participantes que un lobby: se juega con todos los que hay (si no, esperaría siempre)
        threshold = Math.min(threshold, this.isDuos ? this.teams.length : this.allPlayers.length);
        if (this.winners || this.rebootMode) threshold = Math.min(threshold, Math.max(1, Cups.unitsLeft(this)));   // (los que ya tienen plaza no vuelven)

        // Con los hilos arrancando (unos segundos), solo empieza la primera partida: todas a la vez en la página van a tirones
        if (this.threads && this.threads.starting() && this.activeMatches.some(m => m.phaseIndex !== -1)) return;

        if (this.queue.length >= threshold) {
            // Delay 15s only if total players in tournament matches players per match
            if (this.allPlayers.length === this.playersPerMatch) {
                if (!this.isWaitingForMatch) {
                    this.isWaitingForMatch = true;
                    this.nextMatchTimer = 15000; // 15 seconds
                    this.logGlobal(`Preparando siguiente partida en 15 segundos...`);
                    
                    const countdownContainer = document.getElementById('next-match-countdown-container');
                    if (countdownContainer) countdownContainer.style.display = 'flex';
                }

                this.nextMatchTimer -= 50; // tick is every 50ms
                
                const countdownEl = document.getElementById('next-match-countdown');
                if (countdownEl) {
                    countdownEl.textContent = (this.nextMatchTimer / 1000).toFixed(1) + 's';
                }

                if (this.nextMatchTimer <= 0) {
                    this.createMatch();
                    this.isWaitingForMatch = false;
                    const countdownContainer = document.getElementById('next-match-countdown-container');
                    if (countdownContainer) countdownContainer.style.display = 'none';
                }
            } else if (pointsQueue(this, threshold)) {   // (open: puede aguantar unos segundos para repartir una oleada por puntos)
                // More players in tournament than one lobby, or more than one lobby ready: create immediately
                this.createMatch();
                this.isWaitingForMatch = false;
                const countdownContainer = document.getElementById('next-match-countdown-container');
                if (countdownContainer) countdownContainer.style.display = 'none';
            }
        } else if (this.human && this.humanState !== 'cooldown' && this.queue.length >= 2 && this.activeMatches.every(m => m.phaseIndex === -1)) {
            // Con el humano fuera de la cola puede no llegar a haber un lobby completo: si no
            // queda ninguna partida en juego que vaya a devolver jugadores, se juega con los que hay.
            this.createMatch();
            this.isWaitingForMatch = false;
        } else {
            // Reset if queue drops below one lobby
            this.holdFrom = null; this._wave = 0;
            this.isWaitingForMatch = false;
            this.nextMatchTimer = 0;
            const countdownContainer = document.getElementById('next-match-countdown-container');
            if (countdownContainer) countdownContainer.style.display = 'none';
        }
    }

    // (la simulación a cámara rápida la cambia: fast/FastTournament.js juega cada partida en un hilo)
    makeMatch(players, teams) {
        return createMatch({ id: this.matchIdCounter, players, allPlayers: this.allPlayers, scoring: this.scoring, onReturnToQueue: (entity, info) => this.returnToQueue(entity, info), rebootMode: this.rebootMode, teams, reload: this.reload });
    }

    createMatch() {
        this.matchIdCounter++;
        this.matchesStartedCount++;

        if (this.isDuos) {
            // Take up to (playersPerMatch / 2) equipos completos de la cola — un dúo nunca
            // se reparte entre dos lobbies.
            const teamsPerMatch = Math.max(1, Math.floor(this.playersPerMatch / 2));
            const count = Math.min(this.queue.length, teamsPerMatch);
            const lobbyTeams = this.queue.splice(0, count);
            const lobbyPlayers = lobbyTeams.flatMap(t => [t.player1, t.player2]);
            planDrops(this, lobbyTeams);   // dúos con dos spots: dónde cae cada uno
            const match = this.makeMatch(lobbyPlayers, lobbyTeams);
            Cups.onMatch(this, match, lobbyPlayers);
            if (!this.anyHuman()) World.doors?.closeAll();
            match.bornAt = this.elapsedMs();   // (pointsQueue.js)
            this.activeMatches.push(match);
            this.startHumanMatch(match);
            this.matchParticipants.push({ matchId: match.id, playerIds: lobbyPlayers.map(p => p.id) });
            this.logGlobal(`Partida #${match.id} creada con ${count} equipos (${lobbyPlayers.length} jugadores).`);
            if (this.threads) this.threads.send(match);
            return;
        }

        // Take up to playersPerMatch from queue
        const count = Math.min(this.queue.length, this.playersPerMatch);
        const lobbyPlayers = this.queue.splice(0, count);
        const match = this.makeMatch(lobbyPlayers, null);
        Cups.onMatch(this, match, lobbyPlayers);
        // Elimination Cup: los que se eliminan en ESTA partida, según el minuto en que empieza
        if (this.elimination) {
            match.elimFinal = !!this._elimCreatingFinal;
            match.elimPerGame = match.elimFinal ? 0 : this.elimPerGameAt();
        }
        if (!this.anyHuman()) World.doors?.closeAll();   // (partida nueva sin humano: puertas cerradas; con humano, Human.makeHuman)
        match.bornAt = this.elapsedMs();   // (pointsQueue.js)
        this.activeMatches.push(match);
        this.startHumanMatch(match);
        // "Rival más frecuente" (stats personalizadas): con quién coincide más en lobby.
        this.matchParticipants.push({ matchId: match.id, playerIds: lobbyPlayers.map(p => p.id) });
        this.logGlobal(`Partida #${match.id} creada con ${count} jugadores.`);
        if (this.threads) this.threads.send(match);
    }

    // Partida nueva: si en el lobby está el humano, la juega él (PlayView); si está el invitado
    // de un torneo online, desde su ordenador (play/net/tourney.js)
    startHumanMatch(match) {
        const me = match.participants.find(p => p.id === HUMAN_ID);
        if (me) {
            makeHuman(me);
            this.humanState = 'playing';
            if (typeof globalThis.onHumanMatch === 'function') globalThis.onHumanMatch(match, me);
        }
        if (typeof globalThis.onGuestMatch === 'function') globalThis.onGuestMatch(match);
    }

    returnToQueue(entity, info = null) {
        this.noteLeader();
        this._backToQueue(entity, info);
        this.noteRank(entity);
    }

    _backToQueue(entity, info) {
        if (this.winners && this._winnersReturn(entity)) return;
        if (this.isDuos) {
            // entity es un Team: el dúo entero vuelve a la cola junto (o termina el torneo junto).
            const team = entity;
            team.gamesPlayed = (team.gamesPlayed || 0) + 1;
            if (team === this.humanTeam) {
                // El dúo del humano vuelve a la cola tras HUMAN_REJOIN_MS, como el humano en individual
                if (team.gamesPlayed < this.maxGames) this.humanCooldown();
                else {
                    this.humanState = 'done';
                    [team.player1, team.player2].forEach(pl => { if (pl && !this.finishedPlayers.includes(pl)) this.finishedPlayers.push(pl); });
                    this.logGlobal(`Equipo de ${team.player1?.nombre} y ${team.player2?.nombre} completó sus ${this.maxGames} partidas.`);
                }
                return;
            }
            if (team.gamesPlayed < this.maxGames) {
                reviewSecond(this, team);   // su segundo spot: añadirlo, defenderlo o soltarlo (spotPairs.js)
                this.queue.push(team);
            } else {
                [team.player1, team.player2].forEach(pl => {
                    if (pl && !this.finishedPlayers.includes(pl)) this.finishedPlayers.push(pl);
                });
                this.logGlobal(`Equipo de ${team.player1?.nombre} y ${team.player2?.nombre} completó sus ${this.maxGames} partidas.`);
            }
            return;
        }

        const player = entity;
        if (this.elimination && this._elimReturn(player, info)) return;
        // In reboot mode, players who reached 1000 pts are done for the tournament
        if (this.rebootMode && player.totalPoints >= 1000) {
            if (!this.finishedPlayers.includes(player)) {
                this.finishedPlayers.push(player);
                this.logGlobal(`🏆 ${player.nombre} alcanzó 1000 pts - ¡fuera del torneo!`);
            }
            if (player.id === HUMAN_ID) this.humanState = 'done';
            return;
        }
        if (this.human && player.id === HUMAN_ID) {
            // El humano vuelve solo a la cola al caer, como los bots, pero tras HUMAN_REJOIN_MS (ver tick)
            if (player.gamesPlayed < this.maxGames) this.humanCooldown();
            else {
                this.humanState = 'done';
                if (!this.finishedPlayers.includes(player)) this.finishedPlayers.push(player);
                this.logGlobal(`${player.nombre} completó sus ${this.maxGames} partidas.`);
            }
            return;
        }
        if (player.gamesPlayed < this.maxGames) {
            maybeMoveSpotAfterMatch(this, player); // si le va mal en su spot, puede cambiarlo (spotMoves.js)
            this.queue.push(player);
        } else {
            if (!this.finishedPlayers.includes(player)) {
                this.finishedPlayers.push(player);
                this.logGlobal(`${player.nombre} completó sus ${this.maxGames} partidas.`);
            }
        }
    }

    // Winners Cup: quien gana se lleva una plaza de la final y deja de jugar (cupRules.js)
    _winnersReturn(entity) {
        if (!Cups.winnersReturn(this, entity)) return false;
        if (this.isDuos) entity.gamesPlayed = (entity.gamesPlayed || 0) + 1;
        return true;
    }

    // Elimination Cup. info = { rank, lobbySize } cuando el jugador cae en una partida (null si gana).
    // Sale del torneo si cae entre los últimos `perGame` de su partida y aún hay más de `finalSize`
    // vivos. Cuando ya se juega la final, todos los que vuelven terminan ahí. Devuelve true si ya
    // lo ha resuelto (el jugador no vuelve a la cola).
    _elimReturn(player, info) {
        const { finalSize } = this.elimination;
        const perGame = info?.elimPerGame ?? this.elimPerGameAt();   // (los de su partida, fijados al crearla)
        if (this.finishedPlayers.includes(player)) return true;
        if (this.elimFinalMatchId !== null) { this._finishPlayer(player); return true; }
        const alive = this.allPlayers.length - this.finishedPlayers.length;
        if (info && info.rank && info.lobbySize && info.rank > info.lobbySize - perGame && alive > finalSize) {
            this.logGlobal(`${player.nombre} queda eliminado (${info.rank}º de ${info.lobbySize}).`);
            this._finishPlayer(player);
            return true;
        }
        return false;
    }

    // Al acabar cada jugador (o dúo) una partida: ¿ha cambiado el primero de la clasificación?
    noteLeader() {
        const cmp = this.isDuos ? globalThis.compareTeamsByRank : globalThis.comparePlayersByRank;
        const list = this.isDuos ? this.teams : this.allPlayers;
        if (!cmp || !list || !list.length) return;
        const top = list.reduce((a, b) => cmp(b, a) < 0 ? b : a);
        if (!top.gamesPlayed && !top.totalKills && !(top.matchHistory || []).length) return;   // (aún no ha puntuado nadie)
        this.leaderSeen = this.elapsedMs();
        const last = this.leaderLog[this.leaderLog.length - 1];
        if (!last || last.id !== top.id) this.leaderLog.push({ id: top.id, at: this.leaderSeen });
    }

    // Puesto en la clasificación del torneo (para el historial): en un open, el que tiene justo al caer; en un
    // lobby cerrado, el que tiene cuando acaba la partida para todos (se apunta a la vez, al volver el ganador)
    noteRank(entity) {
        const cmp = this.isDuos ? globalThis.compareTeamsByRank : globalThis.comparePlayersByRank;
        const list = this.isDuos ? this.teams : this.allPlayers, h = entity && (entity.matchHistory || [])[0];
        if (!cmp || !h || !list) return;
        if (this.lobbyType !== 'closed') { h.tourRank = 1 + list.filter(o => o !== entity && cmp(o, entity) < 0).length; return; }
        if (h.rank !== 1) return;
        [...list].sort(cmp).forEach((o, i) => {
            const own = (o.matchHistory || [])[0];
            if (own && own.matchId === h.matchId && !own.prevDay) own.tourRank = i + 1;
        });
    }

    // Tiempo de torneo jugado (sin las pausas)
    elapsedMs() {
        if (!this.startTime) return 0;
        return Math.max(0, (this.isPaused && this.pauseStartTime ? this.pauseStartTime : Date.now()) - this.startTime);
    }

    // Elimination Cup: eliminados por partida para una partida que empieza en elapsedMs (perGame y uno
    // más cada stepMin minutos). Una partida empezada en el 4:59 elimina 5 aunque acabe más tarde.
    elimPerGameAt(elapsedMs = this.elapsedMs()) {
        const e = this.elimination;
        if (!e) return 0;
        const steps = e.stepMin > 0 ? Math.floor(elapsedMs / (e.stepMin * 60000)) : 0;
        return (e.perGame || 0) + steps;
    }

    // Próxima subida: { perGame, inMs } (null si no sube)
    elimNextStep() {
        const e = this.elimination;
        if (!e || !(e.stepMin > 0)) return null;
        const step = e.stepMin * 60000, t = this.elapsedMs();
        return { perGame: this.elimPerGameAt(t) + 1, inMs: step - (t % step) };
    }

    // ¿Eliminado del torneo (Elimination Cup)? (en la final, los que ya han acabado no cuentan)
    isEliminated(id) {
        if (!this.elimination) return false;
        const p = this.allPlayers.find(x => x.id === id);
        return !!p && this.finishedPlayers.includes(p) && this.elimFinalMatchId === null;
    }

    _finishPlayer(player) {
        if (player.id === HUMAN_ID) this.humanState = 'done';
        if (!this.finishedPlayers.includes(player)) this.finishedPlayers.push(player);
    }

    logGlobal(msg) {
        this.globalFeed.unshift({ time: new Date().toLocaleTimeString(), message: msg });
        if (this.globalFeed.length > 30) this.globalFeed.pop();
    }
}
