// ===================== FORMA DE LOS OBJETOS DE LA IA =====================
// Los jugadores de una partida y su cerebro van ganando campos sobre la marcha, cada uno en un orden:
// para el motor de JavaScript eran 20 objetos de 20 tipos distintos y cada acceso iba por la vía lenta.
// Declarándolos todos al crearlos (a undefined, que es lo que valían) todos tienen la misma forma y la
// simulación va un 25-40 % más rápida. Si falta alguno nuevo no pasa nada: solo se pierde velocidad.
const PLAYER = `
    globalPlayer id nombre spot spot2 alive inBus team teammate teamRef _teamDeathSnapshot isKnocked carrying carriedBy knockedHp
    isReviving reviveTimer isRebooting rebootTimer _rebootVanTarget isFlying hp visualHp shield visualShield kills
    inventory isOpeningChest chestTimer targetChest isBoxed boxTimer x y materials maxMaterials finalTargetX
    _roofIn _plugAt _plugOk finalTargetY targetX targetY normalSpeed speed jumpProgress waitTime lastKillTime isFleeingFromSpot
    targetChestId isRotatingForLoot surgeDiff surgeStatus intent lastDecision rotationPersonality confidence
    killTimestamps lastAttacker lastAttackerTime hasHealedSinceDamage lastDamageTime damageEvents
    lastStormDamageTime stormDamageTimer pendingDeath pendingDeathTime _lastHealthTotal tournamentRankAtEnd
    timeAlive isShockwaving shockwaveTicks shockwaveVX shockwaveVY tournamentPointsAtStart lastFightBuildTime
    macroGame gameSens microGame currentMicro stats style ovr vx vy damageDealt damageTaken spotArea spotCoords
    spotLooted totalPointsBeforeMatch tournamentCutEstimate isWKeying cautionMultiplier lastShotTime
    lastWeaponUsed weaponSwitchCooldown totalDamageTaken nextHealCheckTime matchDamageDealt distanceTraveled
    timeInStorm targetLockTime lockedTargetType lockedChestRef rotation edgePreference baseReactionTime
    tournamentRankAtStart tournamentTotalPlayersAtStart z _lastStormRef _aimLostAt _aimAt airZ _airV _landChest
    _landingSnapped glider _lootScanAt inStorm isTarping brain _sgRisk _matReserve _sync isFarming shootTarget
    shootMode _holdBox _threat _surgePerch sprint crouch _heightCap _dropCheck _moveGoal _nav _navZ _fearSeed
    _blockWall _trap _esc _outProg _interact ammoReserve _healIqAt _healIq _mantleCheck _buildCd _healCtx activeHealItem
    isHealing _healDmg _healStart _healDecided _slide _splash _healEnd _fall airborne _enter buildsPlaced
    _lastBuildNoise buildAction buildActionAt _boxAnchor _jumpUntil _hop _rev _zoneRush _edgeRun _ht _allIn _cwV _pz _shr _boxWant _boxWant _bf _reactAt isCrouching _crouchUntil
    _nextCrouch _lookNext _edits _farm aimAngle aimUntil lastThreat lastThreatTime _dmgLog _hideFrom
    _hideUntil _reactedTo _blockSince _blockLast _centerBox _moveFixT0 _moveFix _moveFixUntil _edWait _buildGoal
    _exitWall _ammo _edgeSince _descAt sw _push _mantle sliding crouched _swZ shockwavesUsed vz _fallFrom
    _swLandedAt _wallSlide _mantleCd _nextJump _rampBreak _tagPick _spray _hSafeAt _deathSnapshot _lootDropped
    headshots targetSwitches _ninetyCd _ninety _pushCd _coverShot _bfCheck buildsDestroyed _forceOut _oppSg _press
    _healCancelWhy _tarpTile _tunTile _tagSide _bRoute _aim _pk _keepHigh _deny _land wantGlider _sit _shotAt _late _handsAt _toolAt _handsN _line foresight vigia
    _door _inB _thru lives lifeGain extraShield respawn respawnedAt reloadDeaths reloadCut gliderAt _fin _grab _grabAt _openedAt _nest _nestCd _nestW _prepCd _pre _nv _step _lk _pc _buildTry _pl _hopAt cloakAt cloaksUsed _jumpK stamina _stWait _spent _saving _fast _stand yaw _lookAt _gz _sp _cut _dropIn _cw _cwCd _climbCd _duckCd _duckUntil _swingT`.trim().split(/\s+/);
const BRAIN = `
    mem nextPerceive nextThink nextHunch heardUpTo goal thought why tilt lastHpT lastShotSeen rot tagShots
    tagUntil tagCd seedA seedB seedC saidAt history lessons scan nextReason sgPlanner sgPlan _lastSeenPhase
    _phaseNoticeTime sgSit mind ctx van stashAt stash stashMem farm snapAt snap unstuck fireHp opp healTickAt
    healWalls healWit wallTry letPass choice rotSee meetGun mmAt wd slideCd tradeHeal sgD0 sPerch patchAt close avoid closeSaid boxSince boxFail farmCheck
    farmCoverAt healBlock reactedShot fire patchSaid missT lowBoxSince coverUntil lowSaid stuckN badChests swCd
    swWait cover perch raid crouchHold sgProd hop hopCheck dRoute noLineSince climbDir lastSurprise surprisedAt
    dSaid burst kills bfSaid rushUntil sprintRush nmCover farmBlock hopSaid lastBf badCover farmCoverSaid hgAt hg
    rotCoverAt rotCoverTile rotCoverSaid hideSaid healSaid entry entrySaid duckSaid tagged burstPause raidCd
    sgCutSaid peek peekSaid lowBoxOff playHigh ambush firstShot idleCover high plan read aw skip nudge nudgeCd disBox dryUntil mateTrail mateDo
    lr exc quick marks healGo healGoAt healWit2 nvSaid scanS amb ambCd ambTry tp gap lane prio wide wideAt hiShot siege siegeSaid gapSeen mist mistCd harassAt harassed mood layer cwOk cwTo cwSaid shutAt raid raidCd lead nz seenN rotU rotAt brk preBox`.trim().split(/\s+/);

const declare = (o, list) => { for (const k of list) if (!(k in o)) o[k] = undefined; return o; };
export const shapePlayer = (p) => declare(p, PLAYER);
export const shapeBrain = (b) => declare(b, BRAIN);
