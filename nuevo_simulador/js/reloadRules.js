// Reglas del modo Reload: los valores de serie y los del editor de mundo (World.worldConfig.reload).
// Solo datos y funciones puras; lo que pasa en la partida está en Reload.js. Guía: docs/RELOAD.md.
import { phaseKind } from './stormConfig.js';
import { WEAPONS, ITEMS } from './constants_utils.js';

const gun = (rarity, ammo) => ({ rarity, ammo });   // ammo: balas en total, contando las del cargador

export const DEFAULT_RELOAD = {
    cutPhase: null,          // fase en la que se acaban las reapariciones; null: la primera 50/50 de la tormenta
    cutClosing: false,       // false: al empezar esa fase · true: cuando su zona empieza a cerrarse (tras la espera)
    glider: 30,              // m del suelo a los que el ala se abre sola
    solo: {
        lives: 2,            // veces que se puede reaparecer
        killLives: 1,        // vidas que se recuperan con cada eliminación, sin pasar de «lives»
        wait: 5,             // s de cuenta atrás
        shield: 50,          // escudo extra por cada vida sin gastar
        minDist: 100,        // m entre la muerte y la reaparición
        edge: 5,             // m al borde de la zona, como mucho, si no se llega a minDist
    },
    duo: {
        wait: 15,
        mateDist: 40,        // m del compañero, como mucho
        knock: 2, kill: 3, wipe: 5, chest: 2,   // s que quita cada acción del compañero
    },
    // Lo que se recibe al reaparecer: vale el último tramo cuya fase ya ha empezado
    loot: [
        { from: 0, wood: 100, stone: 0, metal: 0, rifle: gun('COMUN', 80), shotgun: null, items: [] },
        { from: 2, wood: 150, stone: 50, metal: 0, rifle: gun('ESPECIAL', 80), shotgun: gun('ESPECIAL', 20), items: [{ key: 'MINI_SHIELD', count: 3 }] },
        { from: 4, wood: 150, stone: 100, metal: 50, rifle: gun('SUPERESPECIAL', 80), shotgun: gun('SUPERESPECIAL', 20), items: [{ key: 'MINI_SHIELD', count: 3 }, { key: 'CHUG_SPLASH', count: 3 }] },
    ],
};

const num = (v, def, lo, hi) => typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : def;
export const RELOAD_LIMITS = {
    cutPhase: [1, 20], glider: [5, 200],
    solo: { lives: [0, 5], killLives: [0, 5], wait: [0, 60], shield: [0, 100], minDist: [0, 800], edge: [1, 50] },
    duo: { wait: [0, 120], mateDist: [0, 200], knock: [0, 60], kill: [0, 60], wipe: [0, 60], chest: [0, 60] },
    loot: { from: [0, 20], mat: [0, 500], ammo: [1, 999], items: 3 },
};
const LIMITS = RELOAD_LIMITS;
const group = (k, ed) => Object.fromEntries(Object.entries(DEFAULT_RELOAD[k]).map(([f, def]) => [f, num(ed?.[f], def, ...LIMITS[k][f])]));

// Un tramo de botín: nada que no exista (rarezas, objetos) ni cantidades fuera de sitio
const int = (v, def, lim) => Math.round(num(v, def, ...lim));
const gunOf = (type, g) => g && WEAPONS[type].stats[g.rarity] ? gun(g.rarity, int(g.ammo, type === 'RIFLE' ? 80 : 20, LIMITS.loot.ammo)) : null;
const tier = (l) => ({
    from: int(l.from, 0, LIMITS.loot.from),
    wood: int(l.wood, 0, LIMITS.loot.mat), stone: int(l.stone, 0, LIMITS.loot.mat), metal: int(l.metal, 0, LIMITS.loot.mat),
    rifle: gunOf('RIFLE', l.rifle), shotgun: gunOf('SHOTGUN', l.shotgun),
    items: (Array.isArray(l.items) ? l.items : []).filter(it => it && ITEMS[it.key] && it.count > 0).slice(0, LIMITS.loot.items)
        .map(it => ({ key: it.key, count: int(it.count, 1, [1, ITEMS[it.key].maxStack || 99]) })),
});

// Reglas completas: lo que haya puesto el editor (puede faltar cualquier campo) sobre los valores de serie
export function reloadRules(ed) {
    const r = {
        cutPhase: ed?.cutPhase == null ? null : num(ed.cutPhase, null, ...LIMITS.cutPhase),
        cutClosing: ed?.cutClosing === true,
        glider: num(ed?.glider, DEFAULT_RELOAD.glider, ...LIMITS.glider),
        solo: group('solo', ed?.solo),
        duo: group('duo', ed?.duo),
        loot: (Array.isArray(ed?.loot) && ed.loot.some(l => l) ? ed.loot.filter(l => l) : DEFAULT_RELOAD.loot).map(tier),
    };
    r.solo.lives = Math.round(r.solo.lives);
    r.solo.killLives = Math.round(r.solo.killLives);
    r.loot.sort((a, b) => a.from - b.from);
    return r;
}

// Índice de la fase del corte en una tormenta concreta (STORM_CONFIG)
export function cutPhaseOf(rules, storm) {
    const last = storm.length - 1;
    if (rules.cutPhase != null) return Math.min(last, Math.round(rules.cutPhase));
    const i = storm.findIndex((ph, k) => (ph.kind || phaseKind(ph, k)) === 'edge');
    return i > 0 ? i : last;
}

export const lootFor = (rules, phase) => rules.loot.filter(l => l.from <= phase).pop() || rules.loot[0];

// Segundos hasta el corte desde que empieza la partida (para textos)
export const cutTime = (rules, storm) => {
    const c = cutPhaseOf(rules, storm);
    return (storm.slice(0, c).reduce((s, ph) => s + ph.wait + ph.close, 0) + (rules.cutClosing ? storm[c].wait : 0)) / 1000;
};

// En la partida (R = match.reload): ¿ha llegado ya el corte?, y ms que faltan (el: ms que lleva en este estado)
export const cutReached = (R, i, closing) => i > R.cutPhase || (i === R.cutPhase && (!R.rules.cutClosing || closing));
export function cutLeftMs(R, storm, i, closing, el) {
    if (cutReached(R, i, closing)) return 0;
    const ph = storm[i];
    let ms = (closing ? ph.close || 0 : ph.wait || 0) - el;
    if (i === R.cutPhase) return Math.max(0, ms);   // (solo falta que empiece a cerrarse)
    if (!closing) ms += ph.close || 0;
    for (let k = i + 1; k < R.cutPhase; k++) ms += (storm[k].wait || 0) + (storm[k].close || 0);
    if (R.rules.cutClosing) ms += storm[R.cutPhase].wait || 0;
    return Math.max(0, ms);
}

// Puestos que quedan por repartir: jugadores (en dúos, equipos) que siguen en la partida. Quien espera para volver
// (p.respawn) también cuenta: su muerte no le sube el puesto a nadie. Vale para la copia del invitado online
export function unitsLeft(match) {
    // (la IA lo pregunta por cada pelea que valora: sin equipos se cuenta, y con ellos se mira quién hay)
    if (!match.participants.some(p => p.team != null)) {
        let n = match.alivePlayers.length;
        for (const p of match.participants) if (p.respawn && !p.alive) n++;
        return n;
    }
    const left = new Set();
    for (const p of match.alivePlayers) left.add(p.team ?? p.id);
    for (const p of match.participants) if (p.respawn) left.add(p.team ?? p.id);
    return left.size;
}
