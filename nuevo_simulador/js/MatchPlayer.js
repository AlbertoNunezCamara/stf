import { mapGrid, heightGrid, RELIEVE_MAPA, charToHeight, charToType, getMapChar, CITY_AREAS, RARITIES, WEAPONS, ITEMS, CHEST_CHANCES, ITEM_POOL, SPOT_COORDS, isWithinSpotArea, getMapType, getHeight, isObstructed, analyzeMap, SPOTS, JUGADORES } from './constants_utils.js';
import { Player } from './Player.js';
import { World } from './World.js';
import { canDrop, mustDrop } from './bus.js';
import * as Builds from './Builds.js';
import * as Human from './play/Human.js';
import * as Brain from './ai/Brain.js';
import * as Edits from './ai/Edits.js';
import * as Breaks from './ai/Breaks.js';
import * as Heal from './ai/Heal.js';
import * as LongGun from './ai/LongGun.js';
import * as Foresee from './ai/Foresee.js';
import * as Pair from './ai/Pair.js';
import * as Gaze from './ai/Gaze.js';
import * as Landing from './ai/Landing.js';
import * as Respawn from './ai/Respawn.js';
import * as Escape from './ai/Escape.js';
import * as Phase from './ai/Phase.js';
import * as Priority from './ai/Priority.js';
import * as Doors from './ai/Doors.js';
import * as Carry from './Carry.js';
import * as Loot from './Loot.js';
import * as Stamina from './Stamina.js';
import { styleOf } from './Stats.js';
import { spotFamiliarity } from './spotMoves.js';
import { shapePlayer } from './ai/shapes.js';

export const JUMP_MS = 640;   // lo que dura un salto de los bots (1,2 m de alto, con la gravedad del jugador)
const SHOCK_CLIMB = 13;   // m por encima de los pies a los que la granada de impulso puede dejar al jugador

export class MatchPlayer {
    constructor(globalPlayer, spotOverride = null) {
        this.globalPlayer = globalPlayer;

        // Copy IDs for easy access
        this.id = globalPlayer.id;
        this.nombre = globalPlayer.nombre;
        // Duos: el spot de ATERRIZAJE es el del EQUIPO (spotOverride), no el individual del
        // jugador en el roster — Match.js lo calcula a partir de los Team de esta partida.
        this.spot = spotOverride || globalPlayer.spot;
        this.spot2 = null;   // el otro spot del dúo, si tienen dos (spotPairs.js)

        // Initial Match State
        this.alive = true;
        this.inBus = true; // NEW: Starts in bus

        // Duos (básico) — asignados por Match.js si esta partida tiene equipos; null en Solo.
        this.team = null;          // id del Team (Team.js)
        this.teammate = null;      // MatchPlayer compañero en esta partida
        this.teamRef = null;       // Team (Team.js) — usado para devolver el equipo a la cola
        this._teamDeathSnapshot = null; // { kills, timeAlive } al morir, si el compañero sigue vivo (colocación diferida)

        // Duos (básico) — Derribado + Reanimar (Fase 2). Gestionados por Match.js.
        this.isKnocked = false;    // derribado: sigue "alive" en la partida, pero incapacitado
        this.carrying = this.carriedBy = null;   // a cuestas: id del derribado que lleva / de quien le lleva (Carry.js)
        this.knockedHp = 100;      // "vida roja" del derribado (0-100) — baja con el tiempo y con la tormenta
        this.isReviving = false;   // este jugador está reanimando a su compañero derribado (quieto)
        this.reviveTimer = 0;      // ms restantes del canal de reanimación en curso

        // Duos — Reboot Van: reanimar a un compañero MUERTO DEL TODO (no derribado).
        this.isRebooting = false;  // está junto a una Reboot Van, canal en curso
        this.rebootTimer = 0;      // ms restantes del canal de reboot en curso
        this._rebootVanTarget = null; // { spot, x, y } — la van hacia la que se dirige/está

        this.isFlying = false; // NEW: Flying to spot
        this.hp = 100;
        this.visualHp = 100; // NEW: For smooth animations (red bar)
        this.shield = 0; // Starts with 0 shield
        this.visualShield = 0; // NEW: For smooth animations
        this.kills = 0; // Kills in this match

        // Inventory System (5 Slots)
        this.inventory = {
            rifle: null,    // Slot 1
            shotgun: null,  // Slot 2
            slot3: null,    // Slot 3 (Utility/Heal)
            slot4: null,    // Slot 4 (Heal)
            slot5: null     // Slot 5 (Heal)
        };

        this.isOpeningChest = false;
        this.chestTimer = 0;
        this.targetChest = null;

        this.isBoxed = false;
        this.boxTimer = 0;

        // Position State (Start at Bus)
        this.x = 50;
        this.y = 50;

        // Materiales: se empieza sin nada (jugador y bots, en todos los modos)
        this.materials = { wood: 0, stone: 0, metal: 0 };
        this.maxMaterials = 500; // Limit per type (Arena style)

        const coords = SPOT_COORDS[this.spot] || { x: 50, y: 50 };
        const area = CITY_AREAS[this.spot];

        let tx = coords.x;
        let ty = coords.y;

        if (area) {
            if (area.radius) {
                const ang = Math.random() * Math.PI * 2;
                const dist = Math.random() * area.radius;
                tx = coords.x + Math.cos(ang) * dist;
                ty = coords.y + Math.sin(ang) * dist;
            } else if (area.w && area.h) {
                tx = coords.x + (Math.random() * area.w - area.w / 2);
                ty = coords.y + (Math.random() * area.h - area.h / 2);
            }
        } else {
            tx = coords.x + (Math.random() * 6 - 3);
            ty = coords.y + (Math.random() * 6 - 3);
        }

        this.finalTargetX = Math.max(0, Math.min(100, tx));
        this.finalTargetY = Math.max(0, Math.min(100, ty));
        this.targetX = this.finalTargetX;
        this.targetY = this.finalTargetY;

        // Base movement speed (scaled)
        this.normalSpeed = (0.015 + Math.random() * 0.01) * 1;
        this.speed = this.normalSpeed;
        this.jumpProgress = 0.1 + Math.random() * 0.7; // Progression along the bus path to jump

        this.waitTime = 0;
        this.lastKillTime = 0;
        this.isFleeingFromSpot = false;
        this.targetChestId = null;
        this.isRotatingForLoot = false;
        this.surgeDiff = 0;
        this.surgeStatus = 'SAFE';

        // DEBUG FIELDS
        this.intent = 'Looting';
        this.lastDecision = 'Initialize';

        // Personality & Combat State
        this.rotationPersonality = 1.0; // Set later by Match based on avg macro
        this.confidence = 0.0;
        this.killTimestamps = [];
        this.lastAttacker = null;
        this.landSpot = null;   // spot en el que ha caído el jugador humano (Match.js)
        this.knockedBy = null; this._shot = null;   // quién le derribó y el último tiro que recibió (Match.js)
        this.deathBy = null;                        // qué le eliminó (Match.noteDeath)
        this.lastAttackerTime = 0;
        this.hasHealedSinceDamage = false;
        this.lastDamageTime = 0;
        this.damageEvents = []; // NEW: Track individual damage instances for the red-bar effect
        this.lastStormDamageTime = 0;
        this.stormDamageTimer = 1.0; // NEW: Timer for discrete 1-sec ticks (1000ms grace)
        this.pendingDeath = false;
        this.pendingDeathTime = 0;
        this._lastHealthTotal = this.hp + this.shield;

        // Frozen stats for history
        this.tournamentRankAtEnd = null;
        this.timeAlive = 0; // Final survival time in seconds
        // Shockwave states
        this.isShockwaving = false;
        this.shockwaveTicks = 0;
        this.shockwaveVX = 0;
        this.shockwaveVY = 0;
        this.tournamentPointsAtStart = globalPlayer.totalPoints;
        this.lastFightBuildTime = 0;

        // Stats Copy (Crucial for movement logic)
        this.macroGame = globalPlayer.baseMacro || 10;
        this.gameSens = globalPlayer.baseGameSens || 10;
        this.microGame = globalPlayer.baseMicro || 10;
        this.currentMicro = this.microGame; // for loot modifiers
        // Sub-stats (FIFA) y estilo de juego: los usa el cerebro de la IA (ai/Brain.js)
        this.stats = { ...(globalPlayer.stats || {}) };
        // Carrera: la preparación (saberse cofres, ruta de loot y de picar) depende de las estrellas que
        // tenga en el spot donde cae; uno nuevo no se lo sabe (spotMoves.js)
        if (globalPlayer.spotStars && typeof this.stats.preparation === 'number') {
            this.stats.preparation = Math.round(this.stats.preparation * spotFamiliarity(globalPlayer.spotStars[this.spot] || 0));
        }
        this.style = globalPlayer.style || styleOf(this.stats);
        this.ovr = globalPlayer.ovr || Math.round((this.microGame + this.macroGame + this.gameSens) / 3);

        // Movement state (adds inertia/turning so motion isn't perfectly robotic)
        this.vx = 0;
        this.vy = 0;

        // Storm Surge Data
        this.damageDealt = -30; // Storm Surge: -30 + daño infligido (>0 = ya hizo sus 30 para salir de Below)
        this.damageTaken = 0;   // Storm Surge: daño recibido de otros jugadores (la clasificación usa dado - recibido)

        // Clamp targets to the map to avoid getting stuck
        this.finalTargetX = Math.max(0, Math.min(100, this.finalTargetX));
        this.finalTargetY = Math.max(0, Math.min(100, this.finalTargetY));
        this.targetX = this.finalTargetX;
        this.targetY = this.finalTargetY;

        // Store spot area for boundary checking
        this.spotArea = CITY_AREAS[this.spot];
        this.spotCoords = SPOT_COORDS[this.spot];
        this.spotLooted = false; // New flag to track if player is done with their spot

        // Tournament Stats
        this.totalPointsBeforeMatch = globalPlayer.totalPoints || 0;
        this.tournamentCutEstimate = 0; // Will be set by Match
        this.isWKeying = this.style === 'wkey';
        this.cautionMultiplier = 1.0;

        // Combat System: Fire Rate & Weapon Switching
        this.lastShotTime = 0; // Timestamp of last shot fired
        this.lastWeaponUsed = null; // Type of last weapon used ('RIFLE', 'PISTOL' or 'SHOTGUN')
        this.weaponSwitchCooldown = 0; // Cooldown when switching weapons (ms)
        this.totalDamageTaken = 0;
        this.nextHealCheckTime = 0;

        // Stats del modal "Estadísticas del torneo" (no afectan a la IA/balance del juego)
        this.matchDamageDealt = 0;   // daño real infligido esta partida (damageDealt lleva un offset de -30 para el Storm Surge)
        this.distanceTraveled = 0;   // unidades de mapa (100 unidades = 5km) recorridas esta partida
        this.timeInStorm = 0;        // ms pasados dentro de la tormenta esta partida

        // Sticky targets + smooth steering
        this.targetLockTime = 0; // ms timestamp until which we keep current target
        this.lockedTargetType = null; // 'CHEST' | 'ROTATE' | 'FLEE' | 'STORM'
        this.lockedChestRef = null;
        this.rotation = null; // radians

        // Advanced Positioning & Reaction Traits
        this.edgePreference = Math.random() * 4; // Wants to be 0 to 4 meters away from the edge in endgame
        // Reaction Speed: 100 macroGame = 20ms base. 0 macroGame = 400ms base.
        this.baseReactionTime = Math.max(20, 400 - (this.macroGame * 3.8));
        shapePlayer(this);   // (todos los jugadores con los mismos campos: va más rápido, ver ai/shapes.js)
    }

    hasItem(itemKey) {
        return Loot.SLOTS.some(s => this.inventory[s] && this.inventory[s].key === itemKey && this.inventory[s].count > 0);
    }

    // (velocidades del jugador, play/Human.js, en u/s: correr y esprintar en Stamina.js · agachado 0,5 · curándose 0,35)
    getSpeed(storm = null, otherPlayers = [], tournamentInfo = {}) {
        if (!this.alive) return 0.0;
        const globalSpeedMult = 0.04, RUN = Stamina.RUN / 0.8, SPRINT = Stamina.SPRINT / 0.8, CROUCH = 0.5 / 0.8, HEAL_WALK = 0.35 / 0.8;   // (por 0,04 cada 50 ms: 0,8 u/s)
        const fast = () => { if (!Stamina.ready(this)) return RUN * globalSpeedMult; this._fast = true; return SPRINT * globalSpeedMult; };   // (gasta estamina)

        // 90s (ai/Buildfight.js): sube rampa a rampa sin pararse (aunque la IA quiera taparse)
        if (this._ninety && !this.isHealing) { this._slide = null; return fast(); }

        // Healing/Boxed: static
        // (encajado puede recolocarse despacio al centro de su casilla: en la raya entre dos no le
        // caben las paredes; ai/Brain.js marca _centerBox)
        if (this.isBoxed && !this.isHealing && (this._centerBox || 0) > Date.now()) { this._slide = null; return 0.5 * globalSpeedMult; }
        // (curándose sin encajar se puede andar despacio, como el jugador: Brain.healWalk dice a dónde)
        if (this.isHealing && !this.isBoxed) { this._slide = null; return HEAL_WALK * globalSpeedMult; }
        if (this.isHealing || this.isBoxed) { this._slide = null; return 0.0; }

        // Movimientos de los bots (ai/Brain.js decide cuándo): deslizarse (acelerón que se va
        // frenando), agachado (despacio y en silencio) y sprint (rápido, sin poder disparar)
        if (this._slide) {
            const f = (Date.now() - this._slide.t0) / this._slide.dur;
            if (f >= 1) this._slide = null;
            else return (1.55 - f * 0.65) * globalSpeedMult;
        }
        if (this.crouch && (!this.inStorm || Date.now() < (this._duckUntil || 0))) return CROUCH * globalSpeedMult;
        if (this.sprint) return fast();

        // (el agua no frena a nadie: ni a los bots ni al jugador)

        // Storm panic: move faster to escape
        if (this.inStorm) return this.shootTarget ? RUN * globalSpeedMult : fast();

        // Sprinting: only when safe, and when far from next safe zone
        const hasEnemiesNear = this.brain && this.brain.ctx ? this.brain.ctx.nearestD < 10 : false;

        let farFromZone = false;
        if (storm && typeof tournamentInfo.phaseIndex === 'number') {
            const nextDist = Math.sqrt((this.x - storm.targetX) ** 2 + (this.y - storm.targetY) ** 2);
            const nextEdge = Math.max(0, nextDist - (storm.targetRadius || 0));
            farFromZone = nextEdge > 10;
        }

        if (!hasEnemiesNear && farFromZone && !this.shootTarget) return fast();

        // Base
        return RUN * globalSpeedMult;
    }

    // Fuera de la zona: el daño, por segundos enteros
    _stormHit(storm, dtSec) {
        this.stormDamageTimer -= dtSec;
        if (this.stormDamageTimer > 0) return;
        this.takeDamage(storm.dmgConfig || 1, true);
        this.stormDamageTimer = 1.0;
        this.lastStormDamageTime = Date.now();
    }

    takeDamage(amount = 0, isStormDamage = false) {
        if (!this.alive || this.pendingDeath) return;
        if (!amount || amount <= 0) return;

        this.totalDamageTaken += amount;
        this.lastDamageTime = Date.now();
        // Daño reciente (no tormenta): la IA lo usa para no asomarse tras una ráfaga fuerte
        if (!isStormDamage) {
            const log = this._dmgLog || (this._dmgLog = []);
            log.push({ t: this.lastDamageTime, a: amount });
            while (log.length && this.lastDamageTime - log[0].t > 4000) log.shift();
        }
        this.hasHealedSinceDamage = false;

        if (isStormDamage) {
            // Storm only damages HP (white/green health), not shield
            this.hp -= amount;
            this.damageEvents.push({ amount, type: 'hp', timestamp: Date.now() });
        } else {
            // Normal damage: Shield first, then HP.
            let remaining = amount;
            if (this.extraShield > 0) {   // (Reload: el extra va primero y no se cura)
                const k = Math.min(this.extraShield, remaining);
                this.extraShield -= k;
                remaining -= k;
                this.damageEvents.push({ amount: k, type: 'extra', timestamp: Date.now() });
            }
            if (this.shield > 0 && remaining > 0) {
                const toShield = Math.min(this.shield, remaining);
                this.shield -= toShield;
                remaining -= toShield;
                this.damageEvents.push({ amount: toShield, type: 'shield', timestamp: Date.now() });
            }
            if (remaining > 0) {
                this.hp -= remaining;
                this.damageEvents.push({ amount: remaining, type: 'hp', timestamp: Date.now() });
            }
        }

        if (this.hp <= 0) {
            this.hp = Math.max(this.hp, 0);
            this.pendingDeath = true;
            this.pendingDeathTime = Date.now();
        }
    }

    getMaxPossibleHealth() {
        let maxHP = 100;
        let maxShield = 0;

        const hasHPHeal = this.hasItem("MEDKIT") || this.hasItem("CHUG_SPLASH");
        const hasBandage = this.hasItem("BANDAGE");

        if (hasHPHeal) maxHP = 100;
        else if (hasBandage) maxHP = Math.max(75, this.hp);
        else maxHP = this.hp;

        const hasBigShield = this.hasItem("BIG_SHIELD") || this.hasItem("CHUG_SPLASH");
        const hasMini = this.hasItem("MINI_SHIELD");

        if (hasBigShield) maxShield = 100;
        else if (hasMini) maxShield = Math.max(50, this.shield);
        else maxShield = this.shield;

        return maxHP + maxShield;
    }

    // Envoltorio fino: mide distancia recorrida y tiempo en tormenta por tick, sin tocar
    // la lógica de movimiento/IA (que vive intacta en _updatePositionInner). Funciona
    // aunque el método interno tenga múltiples "return" tempranos (bus, aterrizaje, etc.),
    // porque mide la posición final independientemente de qué camino interno se tomó.
    updatePosition(dtSec, phase, storm, otherPlayers, bus, chests = [], tournamentInfo = {}) {
        const wasInBus = this.inBus;
        const startX = this.x;
        const startY = this.y;

        this._updatePositionInner(dtSec, phase, storm, otherPlayers, bus, chests, tournamentInfo);
        if (!wasInBus && !this.isHuman) { this._coast(startX, startY, tournamentInfo.match); this._steady(startX, startY, Date.now()); this._solid(startX, startY); }

        if (!wasInBus && this.alive) {
            const dist = Math.hypot(this.x - startX, this.y - startY);
            if (isFinite(dist)) this.distanceTraveled += dist;
            if (this.inStorm) this.timeInStorm += dtSec * 1000;
        }
    }

    _updatePositionInner(dtSec, phase, storm, otherPlayers, bus, chests = [], tournamentInfo = {}) {
        if (!this.alive || this.pendingDeath) return;
        this._lastStormRef = storm || null;
        const match = tournamentInfo.match;
        const now = Date.now();

        // --- DUOS: DERRIBADO --- no actúa: espera a que lo rematen o lo reanimen (Match.js)
        if (this.isKnocked) {
            if (this.isShockwaving) this.tickShockwave(now, match);   // (una granada también impulsa a los derribados)
            this.intent = 'Derribado';
            this.lastDecision = 'Esperando reanimación';
            this.shootTarget = null;
            if (!this.isHuman) Respawn.knocked(match, this, now);   // Reload: ¿se remata para volver antes?
            if (!this.isHuman && this.isKnocked) Carry.crawl(match, this, dtSec, now, storm);   // se arrastra (el jugador, con sus teclas)
            return;
        }

        // Jugador humano (modo Jugar): lo mueve el teclado, no el cerebro
        if (this.isHuman) { Human.tick(this, match, dtSec, now, storm, bus); return; }

        // 1. Autobús
        if (this.inBus) {
            this.x = bus.x;
            this.y = bus.y;
            if (!this._land && match) Landing.plan(match, this);   // cuándo salta y cómo cae, según su nivel
            if ((bus.progress >= this.jumpProgress && canDrop(bus)) || mustDrop(bus)) {   // (nunca sobre el mar)
                this.inBus = false;
                this.isFlying = true;
                this.airZ = Human.BUS_ALT; this._airV = null;   // cae de verdad (Human.dropStep)
            }
            return;
        }

        // 2. Caída hasta su spot
        if (this.isFlying) {
            this.intent = 'Flying';
            this.lastDecision = 'Cayendo a su spot';
            this.inStorm = Math.hypot(this.x - storm.x, this.y - storm.y) > storm.radius;   // (la tormenta también quita cayendo)
            if (this.inStorm) { this._stormHit(storm, dtSec); if (this.hp <= 0) return; } else this.stormDamageTimer = 1.0;
            // Caída libre y ala delta hacia su spot, con la física del jugador y las decisiones de ai/Landing.js
            Landing.steer(this, now, match);
            if (Human.dropStep(this, dtSec, null, this._land && this._land.solid ? match : null)) {
                this.isFlying = false;
                this.speed = this.normalSpeed;
                if (World.ready && Landing.landed(this, now)) this.z = this.airZ;   // en la azotea que buscaba
                else if (World.ready) {
                    const w = World.nearDoor(this.x, this.y) ? null : World.nearestWalkable(this.x, this.y, 4);
                    if (w) { this.x = w.x; this.y = w.y; }
                    this.z = World.heightAt(this.x, this.y);
                }
            }
            return;
        }

        // 3. Tormenta (daño por segundos enteros) y curación interrumpida por disparos
        const distToStormCenter = Math.sqrt((this.x - storm.x) ** 2 + (this.y - storm.y) ** 2);
        this.inStorm = distToStormCenter > storm.radius;

        const healthTotalNow = this.hp + this.shield + (this.extraShield || 0);
        const tookDamageThisTick = healthTotalNow < (this._lastHealthTotal || healthTotalNow);
        const wasStormDamage = (now - (this.lastStormDamageTime || 0)) < 100;
        // (bots: deciden si la dejan o la acaban — ai/Heal.js; el jugador, siempre se corta)
        if (this.isHealing && tookDamageThisTick && !wasStormDamage && (this.isHuman || Heal.cancelOnHit(this, now, (this._lastHealthTotal || healthTotalNow) - healthTotalNow))) {
            this.isHealing = false;
            this.activeHealItem = null;
            this.waitTime = 0;
            this.speed = this.normalSpeed;
            this.lastDecision = 'Curación cancelada: le disparan';
        }
        this._lastHealthTotal = healthTotalNow;

        Stamina.tick(this, !!this._fast && Math.hypot(this.vx || 0, this.vy || 0) > 0.005, dtSec);
        this._fast = false;
        if (!this.inStorm && !this.isOpeningChest) this.gatherMaterials(this.isFarming);
        this.isTarping = false;

        if (this.inStorm) {
            this._stormHit(storm, dtSec);
            if (this.isHealing && this.hp < 10 && distToStormCenter - storm.radius > 10) {
                this.isHealing = false;
                this.activeHealItem = null;
                this.waitTime = 0;
                this.speed = this.normalSpeed;
                this.isBoxed = false;
                this.lastDecision = 'Tormenta: deja de curarse para correr';
            }
        } else {
            this.lastStormDamageTime = 0;
            this.stormDamageTimer = 1.0;
        }

        if (this.hp <= 0) return;
        this.tickVisuals();

        // Esperas cortas fuera de la curación (aturdido, aterrizaje de la onda de choque...)
        if (!this.isHealing && this.waitTime > 0) this.waitTime = Math.max(0, this.waitTime - dtSec * 1000);

        if (this.isHealing) {
            this.tickHeal(match);
        } else if (this.isBoxed && !this.isShockwaving) {
            this.boxTimer -= 50;
            if (this.boxTimer <= 0 || this.inStorm) {
                this.isBoxed = false;
                this.boxTimer = 0;
            }
        }

        if (this._roofIn && Landing.breakIn(this, now)) return;      // ha caído en la azotea: entra por arriba

        // 4. Cerebro: percibe (vista, oído, compañero, intuición), decide y dice a dónde ir
        let goal = null;
        if (this.isShockwaving) {
            this.intent = 'Shockwave';
            this.tickShockwave(now, match);
            return;
        }
        if (match && World.ready) {
            Brain.perceive(match, this, now);
            Brain.think(match, this, now);
            goal = Brain.act(match, this, now);
            if (this.isHealing) goal = Brain.healWalk(match, this, now) || goal;
            Edits.tick(match, this, now);
            const g = this.brain.goal;
            if (g && typeof g.x === 'number') { this.targetX = g.x; this.targetY = g.y; }
        }
        const haul = match && Carry.haul(match, this, now, storm);   // saca a cuestas al compañero de la tormenta
        if (haul) { goal = haul; this.targetX = haul.x; this.targetY = haul.y; this._buildGoal = null; }
        if (this._mantle) { this._tickMantle(Date.now()); return; }      // trepando un obstáculo (lo acaba antes de nada)
        if (this.isReviving || this.isRebooting || this.isOpeningChest) return; // quieto
        this._moveGoal = goal;
        const gt = this.brain && this.brain.goal && this.brain.goal.type;
        this._zoneRush = !!match && (gt === 'ROTATE' || gt === 'STORM') && match.phaseState === 'CLOSING' && Phase.isMoving(match);

        // Movimiento avanzado de combate (jump-shot y crouch-strafing según movimiento y reflejos)
        if (this.shootTarget && !this.isHealing && !this.isBoxed && !this.inStorm) {
            const mvSkill = Math.max(0, Math.min(1, (((this.stats && this.stats.movement) || 50) * 0.7 + ((this.stats && this.stats.reflexes) || 50) * 0.3) / 100));
            const distFoe = Math.hypot(this.shootTarget.x - this.x, this.shootTarget.y - this.y);
            // Salto con escopeta de cerca (jump-shot pro): solo a distancia de escopetazo y con balas dentro
            if (distFoe < 1.4 && this.inventory.shotgun && mvSkill > 0.45 && now > (this._nextJump || 0) && !((this._ammo || {}).SHOTGUN === 0) && !((this._ammo || {}).SHOTGUN_r > now)) {
                this._jumpUntil = now + JUMP_MS; this._jumpK = 1;
                this._nextJump = now + 1200 + (1 - mvSkill) * 1500 + Math.random() * 800;
            }
            // Agacharse brevemente en duelos de fusil a media distancia (crouch bobbing / esquivar tiros a la cabeza)
            else if (distFoe > 4.0 && mvSkill > 0.48 && now > (this._nextCrouch || 0)) {
                // (agachado de verdad: se ve, va más despacio y ofrece menos cuerpo)
                if (this.brain && !this.sprint) this.brain.crouchHold = now + 320;
                this._nextCrouch = now + 900 + (1 - mvSkill) * 1600 + Math.random() * 600;
            }
        }
        // Corriendo a campo abierto: saltos, sobre todo si le pueden estar apuntando (los que se mueven bien, más)
        if (this.sprint && !this.shootTarget && now > (this._hopAt || 0) && World.ready) {
            const mv = Builds.stat(this, 'movement'), b = this.brain;
            let hot = now - (this.lastThreatTime || 0) < 4000;
            if (!hot && b) for (const m of b.mem.values()) if (m.seenT && now - m.seenT < 2500 && Math.hypot(m.x - this.x, m.y - this.y) < 14) { hot = true; break; }
            const onGround = !this.airborne && !this._fall && !this._slide && Math.abs((this.z ?? 0) - World.heightAt(this.x, this.y)) < 0.4 && !World.isIndoor(this.x, this.y) && Math.hypot(this.vx, this.vy) > 0.04;
            if (onGround && this._hopAt) { this._jumpK = Stamina.JUMP_K; this._jumpUntil = now + JUMP_MS * this._jumpK; }
            this._hopAt = now + (hot ? 1000 + (1 - mv) * 3500 + Math.random() * 1600 : 4500 + (1 - mv) * 9000 + Math.random() * 7000);
        }
        // PHYSICAL MOVEMENT EXECUTION
        {
            // 1. Calculate base desired velocity (then apply inertia/turning)
            // Con el mundo 3D: la táctica puede cambiar el destino inmediato (cobertura, altura,
            // strafe...) y el camino rodea edificios, rocas, mar y acantilados.
            const nowMs = Date.now();
            const goal = (this._buildGoal && nowMs < this._buildGoal.until ? this._buildGoal : this._moveGoal) || { x: this.x, y: this.y };
            // (en los pisos de arriba de una casa no está "sobre una construcción": se guía por el edificio)
            const indoor = World.ready && World.isIndoor(this.x, this.y);
            const onBuild = World.ready && !indoor && typeof this.z === 'number' && this.z > World.heightAt(this.x, this.y) + 1.5;
            // Trepar: si lo que tiene justo delante, camino de su destino, es un obstáculo bajo
            // (coche, cajas, valla, roca pequeña...), pasa por encima en vez de rodearlo (no dentro de casas)
            if (World.ready && !onBuild && !indoor && this.carrying == null && this.isMoveGoalFar(goal) && nowMs >= (this._mantleCheck || 0)) {
                this._mantleCheck = nowMs + 300;
                if (this._tryMantle(goal.x, goal.y, nowMs)) return;
            }
            // Dentro de una casa (o yendo a un sitio de dentro) se gira en el acto y sin desvíos: con
            // la inercia normal daban vueltas alrededor de la puerta o de las casillas (4 m)
            // (haciendo 90s: a tope hasta la esquina de cada rampa, sin frenar ni desviarse; frenando en
            // cada una tardaba 2 s por piso)
            const spin = !!(this._ninety && this._buildGoal && goal === this._buildGoal);
            // En la pared de un bloque de hielo no se aguanta: resbala hasta abajo, como el jugador (play/Human.js)
            const slip = World.ready && !onBuild && !indoor && !this.isHuman && !this._fall && !Escape.active(this) && (typeof this.z !== 'number' || this.z <= World.heightAt(this.x, this.y) + 0.1) ? World.iceSlope(this.x, this.y) : null;
            if (slip) {
                const nx = this.x + slip.x * 0.0175, ny = this.y + slip.y * 0.0175, mt = tournamentInfo.match;   // (0,35 u/s)
                if (World.isWalkable(nx, ny) && World.heightAt(nx, ny) < World.heightAt(this.x, this.y) - 0.05 && !(mt && this._buildBlocks(mt, nx, ny, nowMs))) { this.vx = nx - this.x; this.vy = ny - this.y; this.x = nx; this.y = ny; if (this._nav) this._nav.checkAt = 0; return; }
            }
            // Encerrado en un sitio sin salida (callejón entre casas, hueco entre contenedores...): se abre camino
            const esc = World.ready && !onBuild && !this.isHuman ? Escape.step(this, goal, nowMs) : null;
            if (this._mantle) return;
            const tight = World.ready && (!!esc || indoor || !!World.buildingAt(goal.x, goal.y));
            // (dando vueltas dentro de una casa sin encontrar la salida: va recto hacia donde quiere ir
            // y rompe la pared que se encuentre; lo activa Brain.watchdog)
            const forceOut = indoor && this._forceOut && nowMs < this._forceOut.until;
            const steerTo = esc || (forceOut ? goal : World.ready && !onBuild ? World.steer(this, goal.x, goal.y, nowMs, goal.z) : goal);
            // Altura del siguiente punto dentro de una casa: si es más bajo, al bajar la escalera se
            // pisa la rampa de abajo y no la de arriba (están apiladas; ver Match: altura de los bots)
            this._navZ = tight && typeof steerTo.z === 'number' ? steerTo.z : null;
            this._unplug(tournamentInfo.match, indoor ? this._navZ : null, nowMs);
            // (dentro de una casa el destino puede estar justo encima, en otra planta: cuenta lo que
            // falta hasta el siguiente punto del camino)
            const d = tight ? Math.max(Math.hypot(goal.x - this.x, goal.y - this.y), Math.hypot(steerTo.x - this.x, steerTo.y - this.y))
                : Math.sqrt((goal.x - this.x) ** 2 + (goal.y - this.y) ** 2);
            let desiredVX = 0;
            let desiredVY = 0;
            let moveSpeed = this.getSpeed(storm, otherPlayers, tournamentInfo) * (this.carrying != null ? Carry.CARRY_MULT : 1);

            if (d > 0.01) {
                // Suavizado de ruta (curvatura): "desvío por miedo" proporcional a (1 - confidence)
                const fear = (1 - Builds.stat(this, 'positioning')) * (this.intent === 'Combat' ? 0 : 1);
                const toTX = steerTo.x - this.x;
                const toTY = steerTo.y - this.y;
                const toLen = Math.sqrt(toTX * toTX + toTY * toTY) || 0.0001;
                const nTX = toTX / toLen;
                const nTY = toTY / toLen;
                const pX = -nTY;
                const pY = nTX;
                if (this._fearSeed === undefined) this._fearSeed = (this._rotateSeed !== undefined ? this._rotateSeed : (this.id * 0.1337));
                const side = Math.sin(this._fearSeed * 3.7) >= 0 ? 1 : -1;
                const dev = tight || spin ? 0 : fear * (World.ready ? 0.2 : 0.55); // 0..0.55 (0 => línea recta); con caminos, menos desvío
                const mixX = nTX + pX * dev * side;
                const mixY = nTY + pY * dev * side;
                const mixLen = Math.sqrt(mixX * mixX + mixY * mixY) || 0.0001;
                // (nadie corre en línea recta perfecta: en campo abierto va haciendo curvas suaves)
                const sway = tight || spin || this._zoneRush || d < 2 ? 0 : (Math.sin(nowMs / 1900 + this._fearSeed * 9) * 0.11 + Math.sin(nowMs / 830 + this._fearSeed * 23) * 0.05) * Math.min(1, (d - 2) / 3);
                const desiredAngle = Math.atan2(mixY / mixLen, mixX / mixLen) + sway;

                if (this.rotation === null || Number.isNaN(this.rotation)) this.rotation = desiredAngle;
                // Normalize delta to [-pi, pi] then lerp by 0.1
                let delta = desiredAngle - this.rotation;
                while (delta <= -Math.PI) delta += Math.PI * 2;
                while (delta > Math.PI) delta -= Math.PI * 2;
                // (cerca del destino gira mucho más rápido: girando poco a poco a toda velocidad se
                // quedaba orbitando alrededor del punto, dando vueltas sin llegar nunca)
                const nearGoal = d < 2.5;
                this.rotation = this.rotation + delta * (tight || spin ? 1 : nearGoal ? 0.5 : 0.1);
                // (al cofre o a por algo del suelo se llega corriendo, sin ir frenando desde once metros antes)
                const grab = !!(this.brain && this.brain.goal && (this.brain.goal.type === 'LOOT' || this.brain.goal.type === 'PICKUP')) && !this.isHealing;
                if (!tight && !spin && nearGoal && Math.abs(delta) > 1.0) moveSpeed *= grab ? 0.6 : this._zoneRush || this.inStorm ? 0.75 : 0.35;   // giro cerrado: frena

                const angle = this.rotation;
                moveSpeed *= Gaze.pace(this, angle);   // (encarado y yendo hacia atrás, más despacio: ai/Gaze.js)

                // Terrain Height Penalty
                const curH = getHeight(this.x, this.y);
                const tarH = getHeight(this.x + Math.cos(angle) * 0.5, this.y + Math.sin(angle) * 0.5);
                moveSpeed /= (1 + (Math.max(0, tarH - curH) * 0.15));

                if (this.waitTime > 0 && !this.isHealing && this.intent !== 'Run to Zone') moveSpeed *= 0.3;

                // Ease-in near target (prevents jittery perfect stops)
                // (con la zona encima el punto al que va es solo el siguiente del camino: no se frena en cada uno)
                const slowRadius = spin || grab ? 0.2 : this._nest ? 0.12 : tight ? 0.3 : this._pairGo || this._zoneRush || this.inStorm ? 0.25 : this.intent === 'Run to Zone' ? 0.6 : 1.4;
                const slowFactor = d < slowRadius ? Math.max(0.25, d / slowRadius) : 1.0;

                const step = Math.min(moveSpeed * slowFactor, d);
                desiredVX = Math.cos(angle) * step;
                desiredVY = Math.sin(angle) * step;
            }

            // 2. Add Repulsion (Anti-clumping)
            let repelX = 0;
            let repelY = 0;
            // (dentro de una casa casi nada: con 12 m de espacio personal dos bots en la misma casa se
            // bloqueaban empujándose)
            // (rotando en las zonas finales, solo lo justo para no pisarse: con 12 m, y contando hasta a los que
            // no ha visto, entre varios le empujaban hacia fuera y no llegaba a su sitio. De esquivar a
            // los que sí conoce se ocupa ai/Danger.js)
            const repelRadius = tight || spin ? 0.2 : Foresee.squeeze(tournamentInfo.match, this) ? 0.4 : 1.5;
            otherPlayers.forEach(p => {
                if (p === this || !p.alive || p.inBus || p.isFlying) return;
                // Al rival con el que pelea no le guarda distancia (si no, nunca se le echa encima)
                const foe = this.team == null || p.team !== this.team;
                if (!foe && (p.isKnocked || Pair.able(this))) return;   // (con su compañero va pegado y comparte cubo: ai/Pair.js)
                if (foe && (this._bf || this.shootTarget === p || (this.brain && this.brain.goal && this.brain.goal.target === p))) return;
                const dx = this.x - p.x;
                const dy = this.y - p.y;
                const distSq = dx * dx + dy * dy;
                if (distSq > repelRadius * repelRadius) return;
                // (de un rival que no ha visto ni oído no se aparta: no sabe que está ahí)
                const km = foe && this.brain && this.brain.mem.get(p.id), rr = !foe || (km && km.by !== 'intuición' && now - km.t < 4000) ? repelRadius : 0.2;
                if (distSq < rr * rr && distSq > 0.01) {
                    const dist = Math.sqrt(distSq);
                    const force = (rr - dist) / rr;
                    repelX += (dx / dist) * force * 0.05;
                    repelY += (dy / dist) * force * 0.05;
                }
            });

            desiredVX += repelX;
            desiredVY += repelY;

            // 2.5 Add "human" correction noise (lower skill = more wobble)
            // Kept small so it doesn't break pathing, but it prevents laser-straight lines.
            if (!tight && !spin && !this.isHealing && this.intent !== 'Flying' && this.intent !== 'Run to Zone') {
                const skill = (Builds.stat(this, 'movement') * 100);
                const wobble = (1 - skill / 100) * 0.012; // 0..0.012
                if (wobble > 0) {
                    // Perpendicular to desired direction
                    const mag = Math.sqrt(desiredVX * desiredVX + desiredVY * desiredVY) || 0.0001;
                    const px = -desiredVY / mag;
                    const py = desiredVX / mag;
                    const n = (Math.random() * 2 - 1) * wobble;
                    desiredVX += px * n;
                    desiredVY += py * n;
                }
            }

            if (Math.abs(desiredVX) < 0.0005 && Math.abs(desiredVY) < 0.0005) {
                // Natural friction to settle instead of freezing mid-slide
                this.vx *= 0.65;
                this.vy *= 0.65;
                if (Math.abs(this.vx) < 0.0005 && Math.abs(this.vy) < 0.0005) return;
            }

            // 3. Inercia: el cuerpo pesa. Arrancar, frenar y girar llevan su tiempo (lo que puede cambiar la velocidad
            // en cada tick tiene un tope), así que las esquinas salen redondas y para darse la vuelta primero frena.
            // En un tiroteo se cambia de lado con más nervio; los que se mueven bien, antes que los demás
            const sens01 = ((Builds.stat(this, 'reflexes') + Builds.stat(this, 'movement')) * 0.5);
            let ax = desiredVX - this.vx, ay = desiredVY - this.vy;
            if (tight || spin || this._nest || this._bf) { this.vx += ax * 0.5; this.vy += ay * 0.5; }   // (dentro de casa, en las rampas o recolocándose en su casilla: pasos cortos)
            else {
                const braking = this.vx * ax + this.vy * ay < 0;
                const top = (braking ? 0.0085 + sens01 * 0.0065 : 0.0062 + sens01 * 0.0048) * (this.shootTarget ? 1.45 : 1) * (this._slide ? 0.3 : 1);
                const k = Math.min(1, top / (Math.hypot(ax, ay) || 1));
                this.vx += ax * k; this.vy += ay * k;
            }

            // 4. Collision and Storm Boundary Handling (Sliding)
            let nextX = this.x + this.vx;
            let nextY = this.y + this.vy;

            if (tight) Doors.ahead(this, this.vx, this.vy, nowMs);   // (abre la puerta de camino)
            const isBarrier = (tx, ty) => {
                if (getMapChar(tx, ty) === '0' && !(World.ready && (World.isIndoor(tx, ty) || World.isWalkable(tx, ty)))) return true;   // (casas al borde del mapa)
                if (!World.ready) return false;
                if (onBuild) return !!Builds.mapMoveBlocked(this, this.x, this.y, tx, ty);   // (tampoco desde lo alto de una construcción)
                // Entrando, saliendo o dentro de una casa: lo que corta el paso son sus paredes
                // (las puertas son huecos) y, hacia fuera, el suelo no transitable
                if (indoor || tight || World.isIndoor(tx, ty)) {
                    if (Builds.mapMoveBlocked(this, this.x, this.y, tx, ty)) return true;
                    if (World.isIndoor(tx, ty) || World.isWalkable(tx, ty)) return false;
                    if (World.nearDoor(tx, ty)) return false;   // umbral de la puerta (marco, escalón)
                    // Rampa o escalón de entrada de una casa con el suelo alto (en la rejilla cuenta
                    // como obstáculo, pero se sube andando)
                    const z = typeof this.z === 'number' ? this.z : World.heightAt(this.x, this.y);
                    return !(Builds.mapSurfaceAt(tx, ty, z) > z - 1.5);
                }
                return !World.isWalkable(tx, ty) || !!Builds.mapMoveBlocked(this, this.x, this.y, tx, ty) || World.iceStep(this.x, this.y, tx, ty, typeof this.z === 'number' ? this.z : World.heightAt(this.x, this.y));   // (ni por una pared de hielo)
            };

            // Construcciones en medio: ninguna pared se atraviesa (las propias se editan, las del rival se rompen o se rodean)
            const match = tournamentInfo.match;
            if (World.ready && match && this._buildBlocks(match, nextX, nextY, nowMs)) {
                const k = this._zoneRush ? 0.6 : 0.2;
                this.vx *= k;
                this.vy *= k;
                return;
            }
            const amISafe = Math.sqrt((this.x - storm.x) ** 2 + (this.y - storm.y) ** 2) <= storm.radius;
            const willBeSafe = Math.sqrt((nextX - storm.x) ** 2 + (nextY - storm.y) ** 2) <= storm.radius;

            // If we hit a barrier or a storm edge we want to stay inside of
            const blockedByBarrier = isBarrier(nextX, nextY);
            // (abriendo una puerta: un momento quieto hasta que gira la hoja)
            if (Doors.waiting(this, nowMs)) { this.vx *= 0.3; this.vy *= 0.3; return; }
            const blockedByStorm = amISafe && !willBeSafe && this.intent !== 'Flee' &&
                Math.sqrt((this.targetX - storm.x) ** 2 + (this.targetY - storm.y) ** 2) <= storm.radius;

            if (blockedByBarrier && !blockedByStorm && World.ready && !onBuild && this._tryMantle(this.x + this.vx * 20, this.y + this.vy * 20, nowMs)) return;
            // El canto de un bloque de hielo: se agarra y sube, como el jugador (cuenta con ello World.findPath)
            if (blockedByBarrier && !blockedByStorm && World.ice && !onBuild && !indoor && World.iceStep(this.x, this.y, nextX, nextY, this.z ?? World.heightAt(this.x, this.y))
                && this._tryClimb(tournamentInfo.match, steerTo.x - this.x, steerTo.y - this.y, nowMs)) return;
            if (blockedByBarrier || blockedByStorm) {
                // Try sliding on X only
                if (!isBarrier(this.x + this.vx, this.y) && (!blockedByStorm || Math.sqrt((this.x + this.vx - storm.x) ** 2 + (this.y - storm.y) ** 2) <= storm.radius)) {
                    this.x += this.vx;
                    this.vy *= 0.4;
                }
                // Try sliding on Y only
                else if (!isBarrier(this.x, this.y + this.vy) && (!blockedByStorm || Math.sqrt((this.x - storm.x) ** 2 + (this.y + this.vy - storm.y) ** 2) <= storm.radius)) {
                    this.y += this.vy;
                    this.vx *= 0.4;
                }
                // Else fully blocked
                this.vx *= 0.25;
                this.vy *= 0.25;
                // Dentro de un edificio sin poder salir (sin camino a una puerta o rozando una pared):
                // rompe la pared que le corta el paso
                if (blockedByBarrier && World.ready && !this.isHuman) this._breakOut(nextX, nextY, nowMs);
                return;
            }

            this.x = Math.max(0.1, Math.min(99.9, nextX));
            this.y = Math.max(0.1, Math.min(99.9, nextY));
        }
    }

    // ---------- Escalera tapada (bots) ----------
    // Baja por dentro de una casa, pero algo construido tapa el hueco: el camino sigue y él no baja. Lo quita
    // (lo suyo, editándolo; lo de otro, a golpes) y vuelve a mirar por dónde va
    _unplug(match, navZ, now) {
        if (!match || navZ === null || typeof this.z !== 'number' || this._fall) { this._plugAt = 0; return; }
        // (bajando de verdad, la diferencia con el siguiente punto se va en medio segundo)
        if (navZ < this.z - 1.6) { this._plugOk = 0; if (!this._plugAt) this._plugAt = now; }
        else { if (!this._plugOk) this._plugOk = now; if (now - this._plugOk > 700) this._plugAt = 0; return; }
        if (!this._plugAt || now - this._plugAt < 1200) return;
        const R = this._bRoute, tiles = new Set();
        for (const q of [this, ...(R ? R.pts.slice(0, 3) : [])]) tiles.add(Builds.tileOf(q.x) + ',' + Builds.tileOf(q.y));
        let left = false;
        for (const t of tiles) {
            const [gx, gy] = t.split(',').map(Number);
            for (const q of [...Builds.piecesAt(match, gx, gy)]) {
                const b = Builds.bottomOf(q);
                if (q.kind === 'wall' || q.gx !== gx || q.gy !== gy || b > this.z + 0.3 || b < navZ - 0.5) continue;
                if (!Builds.damage(match, q, Builds.isMine(q, this) ? 1e6 : 6)) left = true;
                this.buildAction = 'Quita lo que tapa la escalera'; this.buildActionAt = now;
            }
        }
        if (!left) { this._bRoute = null; this._plugAt = 0; }
    }

    // ---------- Sin atravesar paredes (bots) ----------
    // Venga de donde venga el paso (empujones, rodeos...), nadie cruza la pared de una casa ni una puerta cerrada
    _solid(x0, y0) {
        if (!World.ready || !World.mapMatch || (this.x === x0 && this.y === y0) || this.isFlying || this.isShockwaving) return;
        const z = typeof this.z === 'number' ? this.z : World.heightAt(x0, y0);
        if (this._mantle && this._mantle.wall) return;   // (trepando una pared: el paso ya está mirado, Human.climbSpot)
        for (const h of this._mantle ? [2.4] : [0.5, 1]) {
            if (!Builds.segmentHit(World.mapMatch, x0, y0, z + h, this.x, this.y, z + h, 0, (q) => q.kind !== 'wall')) continue;
            this.x = x0; this.y = y0; this.vx = 0; this.vy = 0; this._mantle = null;
            return;
        }
    }

    // ---------- Sin temblar (bots) ----------
    // Nadie cambia de sentido 10 veces por segundo: tras darse la vuelta mantiene el sentido un momento
    // (si no, contra una pared o entre dos caminos vibraba en el sitio). Si va y viene sin avanzar, más rato
    // Se para a hacer algo (abrir un cofre, curarse, encajarse, picar): no frena en seco, da el último paso
    _coast(x0, y0, match) {
        const dx = this.x - x0, dy = this.y - y0, L = this._step || (this._step = { x: 0, y: 0 });
        if (Math.hypot(dx, dy) < 0.002 && Math.hypot(L.x, L.y) > 0.01 && (this.isOpeningChest || this.isHealing || this.isBoxed || this.isFarming) && World.ready && !this._mantle && !this.isFlying && !this.isShockwaving && !this.airborne && this.alive && !this.isKnocked) {
            const nx = x0 + L.x * 0.55, ny = y0 + L.y * 0.55;
            const free = World.isWalkable(nx, ny) || World.isIndoor(nx, ny) || (typeof this.z === 'number' && this.z > World.heightAt(nx, ny) + 1);
            if (free && (!this.isBoxed || (Builds.tileOf(nx) === Builds.tileOf(x0) && Builds.tileOf(ny) === Builds.tileOf(y0)))
                && !(match && Builds.moveBlocked(match, this, x0, y0, nx, ny)) && !Builds.mapMoveBlocked(this, x0, y0, nx, ny)) { this.x = nx; this.y = ny; }
        }
        L.x = this.x - x0; L.y = this.y - y0;
        if (Math.hypot(L.x, L.y) > 0.09) L.x = L.y = 0;
    }

    _steady(x0, y0, now) {
        const dx = this.x - x0, dy = this.y - y0, d = Math.hypot(dx, dy);
        if (d < 0.003 || this.isFlying || this.isShockwaving || this._mantle || this._ninety) return;
        // (con la zona final encima no se le frena: rodeando construcciones se quedaba clavado y le comía la tormenta)
        if (this._zoneRush) { this._rev = null; return; }
        const R = this._rev || (this._rev = { x: dx / d, y: dy / d, t: 0, hold: 250, ax: x0, ay: y0 });
        if ((R.x * dx + R.y * dy) / d < -0.2) {
            if (now - R.t < R.hold) { this.x = x0; this.y = y0; this.vx *= 0.3; this.vy *= 0.3; return; }
            R.hold = now - R.t < 2500 && Math.hypot(x0 - R.ax, y0 - R.ay) < 0.2 ? Math.min(1200, R.hold * 1.7) : 250;
            R.t = now; R.ax = x0; R.ay = y0;
        }
        R.x = dx / d; R.y = dy / d;
    }

    // ---------- Salir de un edificio rompiendo una pared (bots) ----------
    // Primero va por la puerta (World.steer lleva a la más cercana); si lleva un rato sin avanzar
    // contra una pared del edificio, la rompe con el arma (o con el pico). En la tormenta, enseguida.
    _breakOut(nx, ny, now) {
        const w = Builds.mapMoveBlocked(this, this.x, this.y, nx, ny);
        if (!w || !w.static || !(w.hp > 0)) return;
        const P = this._outProg;
        if (!P || Math.hypot(this.x - P.x, this.y - P.y) > 0.4 || now - P.last > 1500) { this._outProg = { x: this.x, y: this.y, t: now, last: now }; return; }
        P.last = now;
        if (this._tryDuck(() => Builds.mapMoveBlocked(this, this.x, this.y, nx, ny), now)) return;
        const smart = (Builds.stat(this, 'positioning') + Builds.stat(this, 'survival')) / 2;
        const forced = this._forceOut && now < this._forceOut.until;
        const wait = this.inStorm || forced || Escape.active(this) ? 250 : 800 + (1 - smart) * 1000;
        if (now - P.t < wait) return;
        const inv = this.inventory || {}, wpn = inv.shotgun || inv.rifle;
        const dps = wpn ? Math.min(160, WEAPONS[wpn.type].stats[wpn.rarity].dps) : 60;
        // (arma y pico a la vez: una pared de casa cae en ~2 s; en la tormenta, más rápido)
        const broke = Builds.damageMap(w, dps * 0.05 * (this.inStorm ? 3 : 2));
        this.buildAction = broke ? 'Rompe la pared para salir' : 'Rompiendo la pared para salir';
        this.buildActionAt = now;
        if (broke) this._outProg = null;
    }

    // ---------- Trepar (bots) ----------
    // Obstáculos que se pueden trepar: celdas que bloquean el paso por un objeto de hasta 4,3 m (como el jugador)
    // sobre el suelo (no edificios, no agua). Rejilla de World: 400×400 celdas de 0,25 unidades.
    isMoveGoalFar(goal) { return !!goal && Math.hypot(goal.x - this.x, goal.y - this.y) > 0.9 && !this.isFarming && !this.isHealing && !this.isBoxed; }
    _tryMantle(tx, ty, now) {
        if (this.isHuman || this._mantle || this.inStorm && this.hp < 15) return false;
        if (now < (this._mantleCd || 0)) return false;
        const dx = tx - this.x, dy = ty - this.y, L = Math.hypot(dx, dy);
        if (L < 0.3) return false;
        const ux = dx / L, uy = dy / L;
        const cell = (x, y) => { const i = Math.floor(x / 0.25), j = Math.floor(y / 0.25); return i < 0 || j < 0 || i >= 400 || j >= 400 ? -1 : j * 400 + i; };
        const climbable = (k) => k >= 0 && World.blocked[k] && World.water[k] !== 2 && !(World.indoor && World.indoor[k]) && World.solidHi[k] - World.ground[k] > 0 && World.solidHi[k] - World.ground[k] <= Human.MANTLE_REACH;
        let first = -1, top = -Infinity, land = null;
        for (let s = 0.15; s <= 1.7; s += 0.08) {
            const x = this.x + ux * s, y = this.y + uy * s, k = cell(x, y);
            if (k < 0) return false;
            if (World.blocked[k] || World.water[k] === 2) {
                if (!climbable(k)) return false;                 // edificio, acantilado, agua...
                if (first < 0) { first = s; if (s > 0.6) return false; } // no lo tiene delante aún
                top = Math.max(top, World.solidHi[k]);
            } else if (first >= 0) {
                if (s - first > 1.3) return false;               // demasiado largo
                land = { x: x + ux * 0.12, y: y + uy * 0.12 };
                break;
            }
        }
        if (!land || !World.isWalkable(land.x, land.y)) return false;
        const z0 = typeof this.z === 'number' ? this.z : World.heightAt(this.x, this.y);
        const z1 = World.heightAt(land.x, land.y);
        if (z1 - z0 > Human.MANTLE_REACH || top - z0 > Human.MANTLE_REACH) return false;
        // No todos se lo plantean: los que se mueven bien trepan casi siempre; los demás a veces rodean
        const mov = Builds.stat(this, 'movement');
        this._mantleCd = now + 900;
        if (Math.random() > 0.35 + mov * 0.65) { this._mantleCd = now + 2500; return false; }
        const h = Math.max(0.5, top - z0);
        this._mantle = { t0: now, dur: 280 + 130 * h + (1 - mov) * 300, x0: this.x, y0: this.y, x1: land.x, y1: land.y, z0, z1, peak: top + 0.15 };
        this._swZ = z0;   // (si no, la altura de su último vuelo)
        this._slide = null; this.crouch = false;
        this.buildAction = 'Trepando'; this.buildActionAt = now;
        return true;
    }
    // Trepar una pared entera (construida, de un edificio, un altillo...) con las reglas del jugador: mismos 4,3 m,
    // mismo sitio para la cabeza y mismo tiempo (Human.climbSpot). Sube encima o, si detrás no hay nada, cae al otro lado
    _tryClimb(match, dx, dy, now) {
        if (this.isHuman || this._mantle || this._fall || this.airborne || this.carrying != null || now < (this._climbCd || 0)) return false;
        const mov = Builds.stat(this, 'movement');
        this._climbCd = now + 500;
        if (Math.random() > 0.35 + mov * 0.65) { this._climbCd = now + 2000; return false; }   // (no se le ocurre)
        const L = Math.hypot(dx, dy), z0 = typeof this.z === 'number' ? this.z : World.heightAt(this.x, this.y);
        const c = L > 1e-6 && Human.climbSpot(this, match, dx / L, dy / L, z0);
        if (!c) return false;
        this._mantle = { wall: true, t0: now, dur: 280 + 130 * (c.top - z0) + (1 - mov) * 300, x0: c.sx, y0: c.sy, x1: c.x, y1: c.y, z0, z1: c.top };
        this._swZ = z0; this._slide = null; this.crouch = false; this._blockWall = null; this._blockSince = 0;
        this._climbCd = now + 2500;
        this.buildAction = 'Trepa la pared'; this.buildActionAt = now;
        return true;
    }
    // ¿Cabría agachado por ahí? (hueco bajo de una pared editada, algo a media altura): se agacha y pasa
    _tryDuck(blocked, now) {
        if (this.isHuman || this.crouch || this._slide || now < (this._duckCd || 0)) return false;
        this._duckCd = now + 300;
        this.crouch = true;
        if (blocked()) { this.crouch = false; return false; }
        this._duckUntil = now + 700;
        if (this.brain) this.brain.crouchHold = this._duckUntil;
        this.buildAction = 'Pasa agachado'; this.buildActionAt = now;
        return true;
    }
    _tickMantle(now) {
        const m = this._mantle;
        // (se quedó a medias —le empujaron, le curaron, salió volando…—: no se retoma desde otro sitio)
        if (now - (m.last || m.t0) > 300 || (m.last && Math.hypot(this.x - m.px, this.y - m.py) > 0.05)) { this._mantle = null; this._swZ = null; return; }
        // (a paso de persona: un coche de largo no se cruza en medio segundo)
        if (!m.last) m.dur = Math.max(m.dur, Math.hypot(m.x1 - m.x0, m.y1 - m.y0) * 8 / 6 * 1000);
        m.last = now;
        const f = Math.min(1, (now - m.t0) / m.dur);
        if (m.wall) {
            // Como el jugador (Human.mantleStep): sube y luego pasa; si no hay nada debajo, cae con gravedad (Match)
            const e = (k) => k * k * (3 - 2 * k), up = e(Math.min(1, f / 0.65)), fw = e(Math.max(0, (f - 0.35) / 0.65));
            const ax = this.x, ay = this.y;
            this.x = m.px = m.x0 + (m.x1 - m.x0) * fw; this.y = m.py = m.y0 + (m.y1 - m.y0) * fw;
            this.vx = this.x - ax; this.vy = this.y - ay;
            this._swZ = this.z = m.z0 + (m.z1 - m.z0) * up;
            if (f >= 1) { this._mantle = null; this._swZ = null; this.vx *= 0.5; this.vy *= 0.5; }
            return;
        }
        // Primero sube (manos arriba, impulso) y luego pasa por encima y baja al otro lado
        const fx = f < 0.55 ? f * 0.35 / 0.55 : 0.35 + (f - 0.55) / 0.45 * 0.65;
        const px = this.x, py = this.y;
        this.x = m.x0 + (m.x1 - m.x0) * fx;
        this.y = m.y0 + (m.y1 - m.y0) * fx;
        this.vx = this.x - px; this.vy = this.y - py;
        m.px = this.x; m.py = this.y;
        const z = f < 0.55 ? m.z0 + (m.peak - m.z0) * Math.sin(f / 0.55 * Math.PI / 2) : m.peak + (m.z1 - m.peak) * ((f - 0.55) / 0.45);
        this._swZ = z; this.z = z;
        if (f >= 1) { this._mantle = null; this._swZ = null; this.z = m.z1; }
    }

    // ¿Le corta el paso una pared al ir a (nx, ny)? Si es suya (o del compañero) la edita para
    // pasar; si es del rival intenta rodearla y, si no puede (o está peleando), la rompe.
    // Devuelve true si este tick no puede avanzar (o ya se ha movido rodeándola).
    _buildBlocks(match, nx, ny, nowMs) {
        if (!World.ready || !match || !match.builds || !match.builds.length) return false;
        const wall = Builds.moveBlocked(match, this, this.x, this.y, nx, ny);
        if (!wall) { this._blockWall = null; return false; }
        if (this._tryDuck(() => Builds.moveBlocked(match, this, this.x, this.y, nx, ny), nowMs)) return true;
        // Cuánto lleva esta pared cortándole el paso (para no quedarse atascado para siempre)
        if (!this._blockSince || nowMs - (this._blockLast || 0) > 1000) this._blockSince = nowMs;   // (cualquier pared: en una caja son varias)
        this._blockWall = wall;
        this._blockLast = nowMs;
        const blocked = nowMs - this._blockSince;
        // Encerrado: lleva un rato contra paredes sin salir de un círculo pequeño (rodearlas solo le hace
        // ir y venir por dentro). Deja de rodear y rompe la que tiene delante
        const T = this._trap;
        if (!T || Math.hypot(this.x - T.x, this.y - T.y) > 1 || nowMs - T.last > 1200) this._trap = { x: this.x, y: this.y, t: nowMs, last: nowMs };
        else T.last = nowMs;
        const smart = (Builds.stat(this, 'positioning') + Builds.stat(this, 'survival')) / 2;
        const trapped = !this.isHuman && nowMs - this._trap.t > (this.inStorm ? 500 : 1800) + (1 - smart) * 700;
        // En la tormenta (zonas finales llenas de construcciones) no hay tiempo: su pared la quita
        // al momento y la del rival la rompe con todo (arma y pico); los buenos, más rápido
        // (también con la zona final a punto de comérselo: no hay tiempo de editar una puerta)
        const s = match.storm;
        // (rotando en una zona que se mueve, con más margen: si espera a tenerla al lado va siempre a rastras)
        const edgeNear = s && Phase.stage(match) >= 4 && match.phaseState === 'CLOSING' && Math.hypot(this.x - s.x, this.y - s.y) > s.radius - (this._zoneRush ? 2 : 0.7 + smart * 1.3);
        const rush = (this.inStorm || edgeNear) && !this.isHuman;
        if (Builds.isMine(wall, this)) {
            // Edita una puerta de verdad (ai/Edits.js); si no hay forma, la rodea o la rompe.
            // Si la puerta no le sale (lleva un rato), la quita del todo: editada entera
            if (blocked > (rush ? 150 + (1 - Builds.stat(this, 'build')) * 350 : this.brain && Priority.busy(match, this, this.brain) ? 700 + (1 - Builds.stat(this, 'build')) * 800 : 1500) && !wall.static) {
                this._exitWall = { ax: wall.ax, ex: wall.ex, ey: wall.ey, until: nowMs + 4000 };   // (que no la reponga al momento: Builds.place)
                Builds.damage(match, wall, (wall.hp || 0) + 1);
                this.buildAction = 'Quita su pared (no le salía la puerta)'; this.buildActionAt = nowMs;
                this._blockWall = null; this._blockSince = nowMs;
                return true;
            }
            if (Edits.door(match, this, wall, nx, ny, nowMs)) return true;
        }
        // La de otro, si se puede trepar, por encima: más rápido que romperla o rodearla (con un rival al lado no,
        // que trepando no se dispara; con la tormenta encima, sí)
        else if (blocked > 150 && (rush || !this._threat || Math.hypot(this._threat.x - this.x, this._threat.y - this.y) > 2) && this._tryClimb(match, nx - this.x, ny - this.y, nowMs)) return true;
        // (en la tormenta no hay tiempo de romper una pared de metal: la rodea aunque tenga rival;
        // las paredes de las casas, mejor rodearlas; y si lleva rato picando una, también)
        if (!trapped && (!this._threat || this.inStorm || this._zoneRush || wall.static || blocked > 2500)) {
            // Rodearla: deslizarse a lo largo de la pared (si va de frente contra ella, hacia un
            // lado, y sigue por ese lado un rato; si ese lado también está cerrado, prueba el otro)
            const dx = nx - this.x, dy = ny - this.y, stp = Math.hypot(dx, dy);
            const h = wall.ax === 'h';
            const along = h ? dx : dy;
            const tryTo = (sx, sy) => (sx !== this.x || sy !== this.y) && !Builds.moveBlocked(match, this, this.x, this.y, sx, sy) && World.isWalkable(sx, sy);
            if (Math.abs(along) > stp * 0.25) {
                // (con la zona encima la recorre a su paso; si no, rozándola avanzaba solo con lo que le sobraba)
                const m = this._zoneRush ? Math.sign(along) * stp : along;
                const sx = h ? this.x + m : this.x, sy = h ? this.y : this.y + m;
                if (tryTo(sx, sy)) { this.x = sx; this.y = sy; return true; }
            }
            if (!this._wallSlide || nowMs > this._wallSlide.until) this._wallSlide = { side: Math.random() < 0.5 ? 1 : -1, until: nowMs + 1500 };
            for (const side of [this._wallSlide.side, -this._wallSlide.side]) {
                const sx = h ? this.x + side * stp : this.x, sy = h ? this.y : this.y + side * stp;
                if (tryTo(sx, sy)) { this._wallSlide.side = side; this._wallSlide.until = nowMs + 1500; this.x = sx; this.y = sy; return true; }
            }
        }
        const w = this.inventory && (this.inventory.shotgun || this.inventory.rifle);
        const dps = w ? Math.min(160, WEAPONS[w.type].stats[w.rarity].dps) : 45; // con el pico si no tiene arma
        Builds.damage(match, wall, dps * 0.05 * (rush ? 1.6 + Builds.stat(this, 'aim') * 1.2 : 1), rush ? null : this);
        this.buildAction = rush ? 'Rompe para entrar en la zona' : 'Rompiendo pared';
        this.buildActionAt = nowMs;
        return true;
    }

    // --- LOOT LOGIC ---
    addLoot(loot) {
        if (!this.alive) return;
        if (LongGun.isLong(loot.type)) {
            if (LongGun.better(this, loot, this.inventory.rifle)) {
                this.inventory.rifle = loot;
            }
        } else if (loot.type === "SHOTGUN") {
            if (!this.inventory.shotgun || this.isBetterRarity(loot.rarity, this.inventory.shotgun.rarity)) {
                this.inventory.shotgun = loot;
            }
        } else if (loot.type === "ITEM") {
            this.manageConsumableSlot(loot.name);
        }
    }

    manageConsumableSlot(itemKey) {
        if (!this.alive) return;
        const itemInfo = ITEMS[itemKey];
        if (!itemInfo) return;

        // 1. Try to stack
        const slots = ['slot3', 'slot4', 'slot5'];
        for (let s of slots) {
            if (this.inventory[s] && this.inventory[s].key === itemKey) {
                this.inventory[s].count = Math.min(itemInfo.maxStack, this.inventory[s].count + (itemKey === 'CHUG_SPLASH' ? 3 : 1));
                return;
            }
        }

        // 2. Try empty slot
        for (let s of slots) {
            if (!this.inventory[s]) {
                const initialCount = Loot.startCount(itemKey);

                this.inventory[s] = { key: itemKey, count: initialCount };
                return;
            }
        }

        // 3. Smart Swap (Dynamic Decision)
        const evaluate = (key, currentSlot) => {
            const info = ITEMS[key];
            let score = 0;
            const bases = {
                'BIG_SHIELD': 80, 'CHUG_SPLASH': 85, 'MINI_SHIELD': 75,
                'SHOCKWAVE': 70, 'CLOAK': 75, 'MEDKIT': 60, 'BANDAGE': 25 // Bandages are very low priority
            };
            score = bases[key] || 50;

            // Diversification bonus
            let hasHP = false, hasShield = false, hasMobility = false;
            slots.forEach(s => {
                const it = this.inventory[s];
                if (!it || (currentSlot && s === currentSlot)) return;
                const i = ITEMS[it.key];
                if (i.type === "HEAL_HP") hasHP = true;
                if (i.type === "HEAL_SHIELD") hasShield = true;
                if (i.type === "HEAL_BOTH") { hasHP = true; hasShield = true; }
                if (i.type === "UTILITY") hasMobility = true;
            });

            if ((key === 'SHOCKWAVE' || key === 'CLOAK') && !hasMobility) score += 60;
            if (key === 'MEDKIT' && !hasHP) score += 30; // Moderated bonus
            if (key === 'BANDAGE' && !hasHP) score += 10; // Very small bonus for bandages
            if (info.type === "HEAL_SHIELD" && !hasShield) score += 40;

            return score;
        };

        const newItemScore = evaluate(itemKey, null);
        let worstSlot = null;
        let worstScore = newItemScore;

        for (let s of slots) {
            const currentItemScore = evaluate(this.inventory[s].key, s);
            if (currentItemScore < worstScore) {
                worstScore = currentItemScore;
                worstSlot = s;
            }
        }

        if (worstSlot) {
            const initialCount = Loot.startCount(itemKey);

            this.inventory[worstSlot] = { key: itemKey, count: initialCount };
        }
    }

    isBetterRarity(newR, oldR) {
        const order = ["COMUN", "ESPECIAL", "SUPERESPECIAL", "EPICO", "LEGENDARIO"];
        return order.indexOf(newR) > order.indexOf(oldR);
    }

    calculateLootQuality() {
        // Returns a 0..1 score based on all 5 inventory slots:
        // - rifle + shotgun: rarity (1..5) => (rarity/5)*100 each
        // - slot3/4/5: proportional to max stack with per-item caps
        const clamp01 = (v) => Math.max(0, Math.min(1, v));

        const rarityToLevel = (rarityKey) => {
            const order = ["COMUN", "ESPECIAL", "SUPERESPECIAL", "EPICO", "LEGENDARIO"]; // 1..5
            const idx = order.indexOf(rarityKey);
            return idx >= 0 ? (idx + 1) : 0;
        };

        let total = 0;

        // (el jugador puede llevar cualquier cosa en cualquier hueco: cuenta su mejor arma larga y su mejor escopeta)
        const items = Loot.SLOTS.map(s => this.inventory?.[s]).filter(Boolean);
        const level = (sg) => items.reduce((m, e) => e.type && (e.type === 'SHOTGUN') === sg ? Math.max(m, rarityToLevel(e.rarity)) : m, 0);
        const rifleLevel = level(false), shotgunLevel = level(true);
        total += (rifleLevel / 5) * 100;
        total += (shotgunLevel / 5) * 100;

        const scoreConsumable = (slotItem) => {
            if (!slotItem || !slotItem.key || !slotItem.count) return 0;
            const count = Math.max(0, slotItem.count);
            switch (slotItem.key) {
                case 'MINI_SHIELD': return clamp01(count / 6) * 80;
                case 'BIG_SHIELD': return clamp01(count / 3) * 100;
                case 'CHUG_SPLASH': return clamp01(count / 6) * 100;
                case 'MEDKIT': return clamp01(count / 3) * 70;
                case 'BANDAGE': return clamp01(count / 4) * 40;
                case 'SHOCKWAVE': return clamp01(count / 6) * 90;
                case 'CLOAK': return clamp01(count / 5) * 90;
                default: return 0;
            }
        };

        total += items.map(scoreConsumable).sort((a, b) => b - a).slice(0, 3).reduce((a, b) => a + b, 0);

        // Max theoretical: 2 gold weapons (200) + best 3 utility/heal slots (100 + 100 + 90) = 490
        const maxTheoretical = 490;
        return clamp01(total / maxTheoretical);
    }

    getMaxPossibleHealth() {
        let possibleHP = this.hp;
        let possibleShield = this.shield;

        const slots = Loot.SLOTS;
        for (let s of slots) {
            const item = this.inventory[s];
            if (!item || !(item.count > 0)) continue;   // (en el jugador puede haber un arma)
            const info = ITEMS[item.key];

            if (info.type === "HEAL_HP" || info.type === "HEAL_BOTH") {
                const cap = info.maxCap || 100;
                possibleHP = Math.max(possibleHP, Math.min(100, cap));
            }
            if (info.type === "HEAL_SHIELD" || info.type === "HEAL_BOTH") {
                const cap = info.maxCap || 100;
                possibleShield = Math.max(possibleShield, Math.min(100, cap));
            }
        }
        return possibleHP + possibleShield;
    }
    useHeal(isFighting = false, storm = null, otherPlayers = []) {
        if (!this.alive) return false;
        if (this.isHealing) return true;
        if (this.waitTime > 0) return false;
        // Mundo 3D: si va de camino a una cobertura, se cura al llegar (no a la vista del rival)
        if (this._seekingCover && Date.now() < this._seekingCover.until) return false;

        const now = Date.now();
        // Cada cuánto se lo plantea: tapado, casi enseguida (encadena curas); a campo abierto, cada segundo
        if (now < (this.nextHealCheckTime || 0)) return false;
        this.nextHealCheckTime = now + (this.isBoxed ? 300 : 1000);

        const hp = this.hp;
        const shield = this.shield;
        const total = hp + shield;

        const maxPotential = this.getMaxPossibleHealth();
        if (total >= maxPotential) return false;

        const slots = ['slot3', 'slot4', 'slot5'];
        const inv = (k) => slots.some(s => this.inventory[s]?.key === k && this.inventory[s]?.count > 0);

        const inStorm = !!(storm && (Math.sqrt((this.x - storm.x) ** 2 + (this.y - storm.y) ** 2) > storm.radius));
        const distToStormCenter = storm ? Math.sqrt((this.x - storm.x) ** 2 + (this.y - storm.y) ** 2) : 0;
        const distToSafeEdge = storm ? (distToStormCenter - storm.radius) : 0;
        const stormDamage = storm ? (storm.dmgConfig || 1) : 0;

        // Enemy proximity (used for "safe moment" vs "panic")
        const enemiesClose = otherPlayers.filter(p =>
            p.id !== this.id && p.alive && !p.inBus &&
            Math.sqrt((p.x - this.x) ** 2 + (p.y - this.y) ** 2) < 10
        );
        const veryCloseEnemy = enemiesClose.some(p => Math.sqrt((p.x - this.x) ** 2 + (p.y - this.y) ** 2) < 2);
        const enemyWithin7 = enemiesClose.some(p => Math.sqrt((p.x - this.x) ** 2 + (p.y - this.y) ** 2) < 7);
        const enemyWithin4 = enemiesClose.some(p => Math.sqrt((p.x - this.x) ** 2 + (p.y - this.y) ** 2) < 4);

        // Post-combat check: right after a kill or after combat has gone quiet, prefer healing before rotating/looting.
        const justGotKill = (now - (this.lastKillTime || 0)) < 2000;
        const combatQuiet = (this.lastDamageTime || 0) > 0 && (now - this.lastDamageTime) > 2500;
        const postCombatWindow = justGotKill || combatQuiet;

        // Proactive thresholds
        const panic = hp < 50;
        const shieldCritical = shield < 50 && inv('MINI_SHIELD');
        const shieldOptimal = shield < 100 && inv('BIG_SHIELD') && (now - (this.lastDamageTime || 0)) > 5000;
        const combatHPTopup = hp < 100 && (inv('MEDKIT') || inv('BANDAGE')) && postCombatWindow;
        const needsBasic = total < 100;

        const tickRateMs = 50;
        const canSurviveCast = (hpNow, waitTimeMs) => {
            if (!inStorm) return true;
            const secondsToWait = waitTimeMs / 1000;
            const dmgTotal = Math.ceil(secondsToWait) * stormDamage;
            return (hpNow - dmgTotal) > 5;
        };

        const castDamage = (waitTimeMs) => {
            const secondsToWait = waitTimeMs / 1000;
            return Math.ceil(secondsToWait) * stormDamage;
        };

        // Rule: if panic (<50 HP), healing is absolute priority even if enemies are nearby.
        // Try to box up if there are enemies around.
        if (panic && enemiesClose.length > 0 && !this.isBoxed) {
            const buildCost = 60 + enemiesClose.length * 10;
            if (this.hasMaterials(buildCost)) {
                this.isBoxed = true;
                this.boxTimer = 4000;
                if (!World.ready) this.useMaterials(buildCost, 'hard');
                this.lastDecision = "Panic Heal: Box Up";
            }
        }

        // Safe moment detection (relaxed so healing actually happens)
        const targetEnemy = (this.lastAttacker && this.lastAttacker.alive) ? this.lastAttacker : null;
        const enemyThreat = targetEnemy && Math.sqrt((targetEnemy.x - this.x) ** 2 + (targetEnemy.y - this.y) ** 2) < 12;
        const tookDamageThisTick = (now - (this.lastDamageTime || 0)) < 150;
        const takingShotsNow = tookDamageThisTick || (now - (this.lastDamageTime || 0)) < 250;
        const zoneSafe = !inStorm || hp >= 20; // more permissive

        // If we're low, we accept more risk; only block if we're actively getting hit right now.
        const lowHP = hp < 70 || total < 110;
        const shut = Heal.shut(this, now);   // (tapado de verdad del que tiene cerca)
        const safeToHeal =
            zoneSafe &&
            !takingShotsNow &&
            (!veryCloseEnemy || panic || shut > 0) &&
            (!enemyThreat || panic || this.isBoxed || lowHP);

        if (!panic && !safeToHeal) return false;

        // Choose best heal item
        const missingHP = 100 - hp;
        const missingShield = 100 - shield;
        let bestSlot = null;
        let bestScore = -1;

        // In-storm: purely mathematical choice + strict priority order.
        // ABORT LOOP PREVENTION: Don't start if we would immediately abort in updatePosition.
        if (inStorm) {
            // Relaxed storm healing: removed hard 3 units / 40 HP block.
            // Survival check is now primary.

            const priority = ['CHUG_SPLASH', 'BANDAGE', 'MINI_SHIELD', 'BIG_SHIELD', 'MEDKIT'];
            for (const key of priority) {
                const slot = slots.find(s => this.inventory[s]?.key === key && this.inventory[s]?.count > 0);
                if (!slot) continue;
                const info = ITEMS[key];
                if (!info || info.type === 'UTILITY') continue;

                const dmgDuringCast = castDamage(info.timeToUse);
                
                let effectiveHpHeal = 0;
                let effectiveShieldHeal = 0;
                
                if (info.type === 'HEAL_HP' || info.type === 'HEAL_BOTH') {
                    const maxCap = info.maxCap || 100;
                    effectiveHpHeal = Math.max(0, Math.min(maxCap - this.hp, info.healAmount));
                }
                if (info.type === 'HEAL_SHIELD' || info.type === 'HEAL_BOTH') {
                    const maxCap = info.maxCap || 100;
                    // (el salpicón solo pone en escudo lo que no ha ido a vida)
                    effectiveShieldHeal = Math.max(0, Math.min(maxCap - this.shield, info.healAmount - effectiveHpHeal));
                }
                
                const totalEffectiveHeal = effectiveHpHeal + effectiveShieldHeal;
                
                if (totalEffectiveHeal <= 0) continue;

                // Profitability check:
                if (info.type === 'HEAL_HP' || info.type === 'HEAL_BOTH') {
                    if (dmgDuringCast >= effectiveHpHeal) continue; // Losing HP overall
                } else if (info.type === 'HEAL_SHIELD') {
                    // For shield, we trade HP for Shield. Don't trade more than 1 HP for 2 Shield.
                    if (dmgDuringCast * 2 > effectiveShieldHeal) continue;
                }

                // Survival check: must survive with >5 HP after the remaining cast time.
                if (!canSurviveCast(this.hp, info.timeToUse)) continue;

                bestSlot = slot;
                bestScore = 999;
                break;
            }

            if (!bestSlot) return false;

            const chosen = this.inventory[bestSlot];
            const chosenInfo = ITEMS[chosen.key];

            // Static healing rule: stop and box up when starting a heal.
            this.targetX = this.x;
            this.targetY = this.y;
            this.vx = 0;
            this.vy = 0;
            this.speed = 0;
            if (!this.isBoxed) {
                this.isBoxed = true;
                this.boxTimer = chosenInfo.timeToUse + 2500;
            }

            this.waitTime = chosenInfo.timeToUse;
            this.activeHealItem = { slot: bestSlot, info: chosenInfo };
            this.isHealing = true;
            Heal.started(this, now);
            this.lastDecision = "Healing (Storm Math)";
            return true;
        }

        const healCands = [];
        for (const s of slots) {
            const item = this.inventory[s];
            if (!item || item.count <= 0) continue;
            const info = ITEMS[item.key];
            if (!info || info.type === "UTILITY") continue;

            let score = 0;

            if (!inStorm) {
                // Outside storm:
                // - Panic: prioritize fast HP/Shield recovery.
                // - Regla de oro de Fortnite: Minis ANTES de Big Shield si shield < 50 (para no malgastar minis).
                const hasMinis = inv('MINI_SHIELD');
                if (panic && enemyWithin7 && (!this.isBoxed || enemyWithin4)) {
                    // Con el rival encima (sin caja, o a 4 casillas aunque esté encajado: le puede
                    // entrar editando): lo más rápido primero (un botiquín son 4 s parado)
                    if (info.key === 'CHUG_SPLASH') score = 240;
                    else if (info.key === 'BANDAGE' && hp < 100) score = 230;
                    else if (info.key === 'MINI_SHIELD' && shield < 100) score = 220;
                    else if (info.key === 'BIG_SHIELD' && shield < 100) score = 150;
                    else if (info.key === 'MEDKIT') score = 100;
                } else if (panic) {
                    if (info.key === 'CHUG_SPLASH') score = 240;
                    else if (info.key === 'MEDKIT') score = 220;
                    else if (info.key === 'BANDAGE' && hp < 100) score = 180;
                    else if (info.key === 'MINI_SHIELD' && shield < 100) score = 150;
                    else if (info.key === 'BIG_SHIELD' && shield < 100) score = hasMinis && shield < 50 ? 100 : 140;
                } else if (enemyWithin4) {
                    // Rival muy cerca y sin estar en las últimas: solo curas rápidas
                    if (info.key === 'CHUG_SPLASH') score = 200;
                    else if (info.key === 'MINI_SHIELD' && shield < 100) score = 190;
                    else if (info.key === 'BANDAGE' && hp < 100) score = 170;
                    // (en su caja cerrada, si no lleva nada rápido, también le da a lo largo)
                    else if (shut && info.key === 'BIG_SHIELD' && missingShield > 25) score = shut > 1 ? 130 : 70;
                    else if (shut && info.key === 'MEDKIT' && missingHP > 35) score = shut > 1 ? 110 : 50;
                } else if (shieldCritical && !enemyWithin7) {
                    if (info.key === 'MINI_SHIELD') score = 200;
                    else if (info.key === 'CHUG_SPLASH') score = 180;
                    else if (info.key === 'BIG_SHIELD' && shield < 100) score = hasMinis && shield < 50 ? 110 : 170;
                } else if (shieldOptimal) {
                    if (info.key === 'MINI_SHIELD' && shield < 100) score = 195;
                    else if (info.key === 'BIG_SHIELD') score = hasMinis && shield < 50 ? 120 : 185;
                } else if (combatHPTopup) {
                    // After fights: reach 100 HP if possible.
                    if (info.key === 'BANDAGE' && hp < 100) score = 170;
                    else if (info.key === 'MEDKIT' && missingHP > 0) score = 160;
                    else if (info.key === 'CHUG_SPLASH' && missingHP > 0) score = 175;
                } else if (needsBasic || postCombatWindow) {
                    // Medium danger: prefer fast items first; minis antes de big si shield < 50
                    if (info.key === 'CHUG_SPLASH' && (missingHP >= 10 || missingShield >= 10)) score = 170;
                    else if (info.key === 'MINI_SHIELD' && shield < 100) score = 160;
                    else if (info.key === 'BIG_SHIELD' && shield < 100) score = hasMinis && shield < 50 ? 110 : 150;
                    else if (info.key === 'BANDAGE' && hp < 100 && missingHP > 0) score = 145;
                    else if (info.key === 'MEDKIT' && missingHP > 20) score = 110;
                } else {
                    // Normal top-up behavior: minis primero hasta 50, luego big shield hasta 100
                    if (info.key === 'CHUG_SPLASH' && (missingHP >= 15 || missingShield >= 15)) score = 125;
                    else if (info.key === 'MINI_SHIELD' && shield < 100) score = 105;
                    else if (info.key === 'BIG_SHIELD' && missingShield > 20) score = hasMinis && shield < 50 ? 70 : 100;
                    else if (info.key === 'BANDAGE' && missingHP > 10 && hp < 100) score = 70;
                    else if (info.key === 'MEDKIT' && missingHP > 35) score = 75;
                }
            }

            // Los minis llegan hasta 100 (las vendas, hasta 100 de vida), pero por encima de 50 de
            // escudo cura más rápido el escudo grande: si lo tiene, ese primero
            if (info.key === 'MINI_SHIELD' && shield >= 50 && inv('BIG_SHIELD')) score *= 0.5;

            // No desperdiciar: si casi no le cura (mini con 45 de escudo, venda con 70 de vida...),
            // mejor otra cosa. Los que gestionan bien los recursos lo miran más
            if (score > 0 && !panic) {
                const cap = info.maxCap || 100;
                const effHp = (info.type === 'HEAL_HP' || info.type === 'HEAL_BOTH') ? Math.max(0, Math.min(cap - hp, info.healAmount)) : 0;
                const effSh = (info.type === 'HEAL_SHIELD' || info.type === 'HEAL_BOTH') ? Math.max(0, Math.min(cap - shield, info.healAmount - effHp)) : 0;
                const eff = (effHp + effSh) / info.healAmount;
                const res = Builds.stat(this, 'resources');
                if (eff <= 0) score = 0;
                else if (eff < 0.5) score *= 1 - (0.5 - eff) * (0.6 + res * 0.8);
            }

            // Small bonus if already boxed or in building tile
            if (score > 0 && (this.isBoxed || getMapChar(this.x, this.y) === '3')) score += 10;
            // Según el momento y lo bien que gestiona las curas (ai/Heal.js)
            score = Heal.adjust(this, item.key, info, score, panic);
            if (score > 0) healCands.push(s);

            if (score > bestScore) {
                bestScore = score;
                bestSlot = s;
            }
        }

        if (!bestSlot || bestScore <= 0) return false;
        // (los que gestionan mal, a veces cogen otra de las que valen)
        if (!panic) { const alt = Heal.misPick(this, healCands); if (alt) bestSlot = alt; }

        const chosen = this.inventory[bestSlot];
        const chosenInfo = ITEMS[chosen.key];

        // Static healing rule: stop and box up when starting a heal.
        this.targetX = this.x;
        this.targetY = this.y;
        this.vx = 0;
        this.vy = 0;
        this.speed = 0;
        if (!this.isBoxed) {
            this.isBoxed = true;
            this.boxTimer = chosenInfo.timeToUse + 2500;
        }

        // Start healing
        this.waitTime = chosenInfo.timeToUse;
        this.activeHealItem = { slot: bestSlot, info: chosenInfo };
        this.isHealing = true;
        Heal.started(this, now);
        this.lastDecision = inStorm ? "Healing (Storm)" : (panic ? "Healing (Panic)" : (postCombatWindow ? "Healing (Post-Combat)" : "Healing"));
        return true;
    }

    // A quién más alcanza mi salpicón: cualquiera (rival o compañero, bot o humano) en pie a
    // menos de "radius" m (derribados incluidos), a mi altura (menos de un piso) y sin pared de por medio
    splashTargets(match, radius = ITEMS.CHUG_SPLASH.radius) {
        const zOf = (q) => typeof q.z === 'number' ? q.z : (World.ready ? World.heightAt(q.x, q.y) : 0);
        const z = zOf(this), now = Date.now();
        return ((match && match.alivePlayers) || []).filter(o => {
            if (o === this || !o.alive || o.pendingDeath || o.inBus || o.isFlying) return false;
            const oz = zOf(o);
            if (Math.hypot(o.x - this.x, o.y - this.y) * 8 > radius || Math.abs(oz - z) > 3.5) return false;
            return !Builds.segmentHit(match, this.x, this.y, z + 1, o.x, o.y, oz + 1, now)
                && !(World.ready && Builds.mapHit(this.x, this.y, z + 1, o.x, o.y, oz + 1));
        });
    }

    // Salpicón: cura healAmount en total, primero vida y lo que sobre, escudo
    receiveSplash(info) {
        // Derribado: rellena su "vida roja" (no le levanta: para eso sigue haciendo falta revivirle)
        if (this.isKnocked) { this.knockedHp = Math.min(100, this.knockedHp + info.healAmount); return; }
        const toHp = Math.max(0, Math.min(info.maxCap - this.hp, info.healAmount));
        this.hp += toHp;
        this.shield = Math.min(info.maxCap, this.shield + (info.healAmount - toHp));
    }

    tickHeal(match) {
        if (!this.alive) return;
        if (!this.isHealing || !this.activeHealItem) return;

        // Storm math safety: abort if we would not survive the remaining cast with >5 HP.
        // (Purely mathematical, no fixed HP thresholds.)
        // (solo los bots: el jugador decide si se cura aunque la tormenta le vaya a matar antes)
        const storm = this.isHuman ? null : this._lastStormRef || null;
        if (storm) {
            const inStorm = Math.sqrt((this.x - storm.x) ** 2 + (this.y - storm.y) ** 2) > storm.radius;
            if (inStorm) {
                const stormDamage = (storm.dmgConfig || 1);
                const secondsRemaining = this.waitTime / 1000;
                const dmgTotal = Math.ceil(secondsRemaining) * stormDamage;
                if ((this.hp - dmgTotal) <= 5) {
                    this.isHealing = false;
                    this.activeHealItem = null;
                    this.waitTime = 0;
                    this.speed = this.normalSpeed;
                    this.isBoxed = false; // NEW: Clear box so we can run
                    this.targetLockTime = 0; // NEW: Force target re-evaluation
                    this.lastDecision = "Heal Aborted: Storm Math";
                    return;
                }
            }
        }

        this.waitTime -= 50;
        if (this.waitTime <= 0) {
            const { slot, info } = this.activeHealItem;
            const item = this.inventory[slot];

            if (item && item.key === info.key) { // Verify item still there (using .key)
                // Apply Effect
                if (info.type === "HEAL_BOTH") {
                    this.receiveSplash(info);
                    for (const o of this.splashTargets(match, info.radius)) o.receiveSplash(info);
                    // (para dibujar la salpicadura: Viewer3D)
                    this._splash = { t: Date.now(), x: this.x, y: this.y, z: this.z, r: info.radius };
                } else if (info.type === "HEAL_SHIELD") {
                    this.shield = Math.min(info.maxCap, this.shield + info.healAmount);
                } else if (info.type === "HEAL_HP") {
                    this.hp = Math.min(info.maxCap, this.hp + info.healAmount);
                }
                item.count--;
                if (item.count <= 0) this.inventory[slot] = null;
                this.hasHealedSinceDamage = true;
            }

            this.isHealing = false;
            this.activeHealItem = null;
            this.speed = this.normalSpeed;
            // Encadena: si le sigue faltando vida, la siguiente cura sin esperar (y sin salir de la caja)
            this.nextHealCheckTime = 0;
            this._healEnd = Date.now();
            if (this.isBoxed && this.hp + this.shield < this.getMaxPossibleHealth()) this.boxTimer = Math.max(this.boxTimer || 0, 1200);
        }
    }

    tickVisuals() {
        // --- VISUAL HP UPDATE ---
        // Clean up expired damage events (older than 1s)
        const now = Date.now();
        this.damageEvents = (this.damageEvents || []).filter(e => now - e.timestamp < 1000);

        // If real HP increases (healing), jump visualHP immediately and clear relevant events
        if (this.hp > this.visualHp) {
            this.visualHp = this.hp;
            this.damageEvents = this.damageEvents.filter(e => e.type !== 'hp');
        } else {
            const pendingHpDamage = this.damageEvents.filter(e => e.type === 'hp').reduce((s, e) => s + e.amount, 0);
            const targetVisualHp = this.hp + pendingHpDamage;
            if (Math.abs(targetVisualHp - this.visualHp) < 0.5) {
                this.visualHp = targetVisualHp;
            } else {
                this.visualHp += (targetVisualHp - this.visualHp) * 0.15;
            }
        }

        if (this.shield > this.visualShield) {
            this.visualShield = this.shield;
            this.damageEvents = this.damageEvents.filter(e => e.type !== 'shield');
        } else {
            const pendingShieldDamage = this.damageEvents.filter(e => e.type === 'shield').reduce((s, e) => s + e.amount, 0);
            const targetVisualShield = this.shield + pendingShieldDamage;
            if (Math.abs(targetVisualShield - this.visualShield) < 0.5) {
                this.visualShield = targetVisualShield;
            } else {
                this.visualShield += (targetVisualShield - this.visualShield) * 0.15;
            }
        }
    }

    // --- ONDA DE CHOQUE ---
    // Te lanza por los aires en parábola (~45 m de lado, ~15 m de alto, unos 2,5 s) y al caer no
    // hay daño. Cuándo y hacia dónde usarla lo decide el cerebro (ai/Brain.js).
    // ¿Dónde caería si la lanza hacia (tx, ty)? null si no hay sitio (agua, fuera del mapa...)
    shockwaveLanding(tx, ty) {
        if (!this.hasItem('SHOCKWAVE')) return null;
        const d = Math.hypot(tx - this.x, ty - this.y);
        if (d < 1.5) return null;
        const D = Math.min(5.8, d);
        // Puntería del lanzamiento: los que se mueven peor caen algo desviados
        const err = (1 - Builds.stat(this, 'movement')) * 0.8;
        let x = this.x + (tx - this.x) / d * D + (Math.random() - 0.5) * err;
        let y = this.y + (ty - this.y) / d * D + (Math.random() - 0.5) * err;
        if (x < 1 || y < 1 || x > 99 || y > 99) return null;
        if (World.ready) {
            // El jugador cae donde apunta, también encima de un edificio (los bots, siempre a un sitio transitable)
            if (!this.isHuman || !this._shockRoof(x, y)) {
                const w = World.nearestWalkable(x, y, 1.2);
                if (!w || World.isWater(w.x, w.y)) return null;
                x = w.x; y = w.y;
            }
        }
        return { x, y, D: Math.hypot(x - this.x, y - this.y) };
    }

    // Altura de lo que hay encima del suelo en (x, y) (tejado, azotea, construcción...) si la parábola
    // puede llegar ahí arriba; null si solo hay suelo
    _shockRoof(x, y, match = null) {
        const z = typeof this.z === 'number' ? this.z : World.heightAt(this.x, this.y);
        const top = Human.groundUnder(match || {}, x, y, z + SHOCK_CLIMB);
        return top > World.heightAt(x, y) + 0.5 ? top : null;
    }

    // Lanza la granada: sale volando quien la tira y también todo el que tenga a menos de "radius"
    // m (compañeros y rivales). Todos en el eje de la mirada del que la tira: los que tiene delante,
    // hacia donde mira; los que tiene detrás, hacia el lado contrario.
    launchShockwave(land, why = '', match = null) {
        if (!land || this.isShockwaving || this.isHealing || this.isKnocked || !this.alive) return false;
        const slot = [this.held, ...Loot.SLOTS].find(k => this.inventory[k] && this.inventory[k].key === 'SHOCKWAVE' && this.inventory[k].count > 0);
        if (!slot) return false;
        const item = this.inventory[slot];
        item.count--;
        if (item.count <= 0) this.inventory[slot] = null;
        const L = Math.hypot(land.x - this.x, land.y - this.y) || 1;
        const lx = (land.x - this.x) / L, ly = (land.y - this.y) / L;
        const near = this.splashTargets(match, ITEMS.SHOCKWAVE.radius).filter(o => !o.isShockwaving);   // (antes de moverme)
        const ox = this.x, oy = this.y, t0 = Date.now();
        this.startShockFlight(land, why, t0, match);
        this.shockwavesUsed = (this.shockwavesUsed || 0) + 1;
        for (const o of near) {
            const side = (o.x - ox) * lx + (o.y - oy) * ly >= 0 ? 1 : -1;
            let x = Math.max(1, Math.min(99, o.x + lx * side * land.D));
            let y = Math.max(1, Math.min(99, o.y + ly * side * land.D));
            if (World.ready) {
                const w = o.isHuman && o._shockRoof(x, y, match) ? null : World.nearestWalkable(x, y, 2);
                if (w && !World.isWater(w.x, w.y)) { x = w.x; y = w.y; }
            }
            o.startShockFlight({ x, y, D: Math.hypot(x - o.x, y - o.y) }, 'me impulsa ' + this.nombre, t0, match);
        }
        return true;
    }

    startShockFlight(land, why, t0, match = null) {
        const g0 = World.ready ? World.heightAt(this.x, this.y) : 0;
        const z0 = typeof this.z === 'number' ? this.z : g0;
        this.sw = { x0: this.x, y0: this.y, z0, x1: land.x, y1: land.y, t0, last: t0, T: 1700 + land.D * 140, H: 11 + land.D * 1.3, why, dist: 0, fall: false, vz: 0 };
        if (this.isHuman && World.ready) this.sw.z1 = this._shockRoof(land.x, land.y, match);   // (cae encima del edificio)
        this.isShockwaving = true;
        if (this.isHealing) { this.isHealing = false; this.activeHealItem = null; this.waitTime = 0; this.speed = this.normalSpeed; }
        this.isOpeningChest = false;
        this.isBoxed = false;
        this.boxTimer = 0;
        this._buildGoal = null;
        this._push = null;
        this.isFarming = false;
        this._mantle = null;
        this.sliding = false; this._slide = null; this.crouched = false;
        this._swZ = z0;
        this.lastDecision = 'Onda de choque' + (why ? ': ' + why : '');
    }

    // Lo primero que cruza el cuerpo al ir de a = [x, y, z] a b: una construcción (de jugador o de
    // un edificio) o un objeto (árbol, roca, coche...). null si el camino está libre.
    shockObstacle(match, a, b, now) {
        const dx = b[0] - a[0], dy = b[1] - a[1], h = Math.hypot(dx, dy) || 1;
        const px = -dy / h * Builds.BODY_R * 0.8, py = dx / h * Builds.BODY_R * 0.8;   // a los lados (hombros)
        for (const up of [0.15, 1.2, Builds.BODY_H - 0.15]) for (const side of [0, 1, -1]) {
            const ax = a[0] + px * side, ay = a[1] + py * side, az = a[2] + up;
            const bx = b[0] + px * side, by = b[1] + py * side, bz = b[2] + up;
            const own = Builds.segmentHit(match, ax, ay, az, bx, by, bz, now);
            if (own) return { piece: own.piece };
            const map = Builds.mapHit(ax, ay, az, bx, by, bz);
            if (map) return { piece: map.piece, map: true };
            const vx = (bx - ax) * 8, vy = bz - az, vz = (by - ay) * 8, len = Math.hypot(vx, vy, vz);
            if (len > 0.01) {
                const ob = World.objectAlong([ax * 8, az, ay * 8], [vx / len, vy / len, vz / len], 0, len);
                if (ob) return { obj: ob.obj };
            }
        }
        return null;
    }

    // Un tick de vuelo (Match.js usa _swZ como altura). Los primeros SHOCKWAVE.breakDist m rompe lo
    // que cruza; después choca: se queda donde está y cae a plomo. El terreno no se atraviesa nunca.
    // local: el invitado en red dibuja su vuelo con su copia de la partida; lo que rompe lo decide el anfitrión.
    tickShockwave(now, match = null, local = false) {
        const s = this.sw;
        if (!s) { this.isShockwaving = false; return; }
        const dt = Math.max(0, Math.min(0.1, (now - s.last) / 1000));
        s.last = now;
        const f = Math.max(0, Math.min(1, (now - s.t0) / s.T));
        const px = this.x, py = this.y, pz = this._swZ;
        let nx = px, ny = py, nz;
        if (s.fall) { s.vz -= 22 * dt; nz = pz + s.vz * dt; }
        else {
            nx = s.x0 + (s.x1 - s.x0) * f;
            ny = s.y0 + (s.y1 - s.y0) * f;
            const g1 = typeof s.z1 === 'number' ? s.z1 : World.ready ? World.heightAt(s.x1, s.y1) : 0;
            nz = s.z0 + (g1 - s.z0) * f + 4 * s.H * f * (1 - f);
        }
        if (!World.ready) {
            this.x = nx; this.y = ny; this._swZ = nz;
            this.vx = nx - px; this.vy = ny - py;
            if (f >= 1) this.endShockwave(now, nz);
            return;
        }
        if (!s.fall && match) {
            for (let i = 0; i < 12; i++) {
                const hit = this.shockObstacle(match, [px, py, pz], [nx, ny, nz], now);
                if (!hit) break;
                if (s.dist < ITEMS.SHOCKWAVE.breakDist && !hit.obj?.fixed) {   // todavía en el impulso: lo rompe y sigue
                    if (local) break;
                    if (hit.obj) World.damageObject(hit.obj, 1e6);
                    else if (hit.map) Builds.damageMap(hit.piece, 1e6);
                    else Builds.damage(match, hit.piece, 1e6);
                    continue;
                }
                s.fall = true; s.vz = 0; nx = px; ny = py; nz = pz;   // choca: se queda y cae
                break;
            }
        }
        // Una ladera que se pone por delante más alta que él: no la atraviesa ni la sube de golpe
        if (!s.fall && World.heightAt(nx, ny) > pz + 1.5) { s.fall = true; s.vz = 0; nx = px; ny = py; nz = pz; }
        s.dist += Math.hypot((nx - px) * 8, (ny - py) * 8, nz - pz);
        this.vx = nx - px;
        this.vy = ny - py;
        this.x = nx;
        this.y = ny;
        this._swZ = nz;
        if (nz <= pz) {   // bajando: se posa en lo primero que haya debajo
            let floor = World.heightAt(nx, ny);
            floor = Math.max(floor, Builds.mapSurfaceAt(nx, ny, pz));
            if (match) floor = Math.max(floor, Builds.surfaceAt(match, nx, ny, pz));
            const solid = World.solidSurfaceAt ? World.solidSurfaceAt(nx, ny, pz) : -Infinity;
            if (solid <= pz + 1.3) floor = Math.max(floor, solid);   // (dentro de una casa no se sube a su tejado)
            if (nz <= floor + 0.05) { this.endShockwave(now, floor); return; }
        } else if (World.heightAt(nx, ny) > nz) this._swZ = World.heightAt(nx, ny);
        if (f >= 1 && !s.fall) { s.fall = true; s.vz = -8; }   // acaba la parábola en el aire: cae lo que quede
        if (now - s.t0 > s.T + 8000) this.endShockwave(now, World.heightAt(nx, ny));
    }

    endShockwave(now, z) {
        this.isShockwaving = false;
        this.sw = null;
        this._swZ = z;
        this.z = z;
        this.vz = 0; this.airborne = false; this._fallFrom = null; this._fall = null;
        this.vx *= 0.3;
        this.vy *= 0.3;
        this._swLandedAt = now;
    }

    getLootName() {
        const long = Loot.gunOf(this, 'RIFLE') || Loot.gunOf(this, 'PISTOL'), sg = Loot.gunOf(this, 'SHOTGUN');
        const rifle = long ? long.rarity[0] : "-", shotgun = sg ? sg.rarity[0] : "-";
        const hCount = Loot.SLOTS.filter(s => this.inventory[s] && this.inventory[s].key).length;
        return `R:${rifle} S:${shotgun} I:${hCount}`;
    }

    gatherMaterials(isFarming = false, multiplier = 1.0) {
        if (!this.alive) return;
        if (World.ready) {
            // Con el mundo 3D se recolecta de verdad: hay que estar picando algo (ver _farmTactic).
            // Sin picar no se gana nada, como el jugador.
            const mat = this.isFarming ? ((this._farm && this._farm.mat) || World.resourceAt(this.x, this.y)) : null;
            if (mat) {
                // Lo que pica pierde vida a golpes hasta romperse; mismas cuentas que el jugador, con su punto débil (ai/Breaks.js)
                const rate = Breaks.farmTick(this, this.isFarming ? this._farm : null, mat);
                this.materials[mat] = Math.min(this.maxMaterials, this.materials[mat] + rate);
            }
            return;
        }
        const terrain = getMapType(this.x, this.y);

        // Passive gathering rate
        // USER REQUEST: Allow passive gathering even when boxed (simulating farming inside)
        let rate = (isFarming ? 1.0 : 0.25) * multiplier;
        if (this.isBoxed) rate = 0.60 * multiplier; // Increased from 0.4 to reward tactical camping

        if (terrain === 'CITY') {
            this.materials.metal = Math.min(this.maxMaterials, this.materials.metal + rate * 0.8);
            this.materials.stone = Math.min(this.maxMaterials, this.materials.stone + rate * 0.4);
        } else if (terrain === 'FOREST') {
            this.materials.wood = Math.min(this.maxMaterials, this.materials.wood + rate * 1.5);
        } else if (terrain === 'MOUNTAIN' || terrain === 'INDUSTRIAL') {
            this.materials.stone = Math.min(this.maxMaterials, this.materials.stone + rate * 1.2);
        } else {
            // Grass/Default
            this.materials.wood = Math.min(this.maxMaterials, this.materials.wood + rate * 1.0);
        }
    }

    hasMaterials(amount = 10) {
        return (this.materials.wood + this.materials.stone + this.materials.metal) >= amount;
    }

    get totalMaterials() {
        return this.materials.wood + this.materials.stone + this.materials.metal;
    }

    /**
     * @param {number} amount 
     * @param {string} preference 'wood', 'hard' (stone/metal), or null
     */
    useMaterials(amount = 30, preference = null) {
        let remaining = amount;

        const spend = (type) => {
            const spent = Math.min(this.materials[type], remaining);
            this.materials[type] -= spent;
            if (this.globalPlayer) this.globalPlayer.matsSpent = (this.globalPlayer.matsSpent || 0) + spent;
            remaining -= spent;
            return remaining <= 0;
        };

        if (preference === 'wood') {
            if (spend('wood')) return true;
            if (spend('stone')) return true;
            if (spend('metal')) return true;
        } else if (preference === 'hard') {
            if (spend('metal')) return true;
            if (spend('stone')) return true;
            if (spend('wood')) return true;
        } else {
            // Default: Stone -> Wood -> Metal (Balanced)
            if (spend('stone')) return true;
            if (spend('wood')) return true;
            if (spend('metal')) return true;
        }

        return remaining <= 0;
    }
}


