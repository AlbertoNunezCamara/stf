// Reglas del modo Reload: los valores de serie y los del editor de mundo (World.worldConfig.reload).
// Solo datos y funciones puras; lo que pasa en la partida está en Reload.js. Guía: docs/RELOAD.md.
import { phaseKind } from './stormConfig.js';

const gun = (rarity, ammo) => ({ rarity, ammo });   // ammo: balas en total, contando las del cargador

export const DEFAULT_RELOAD = {
    cutPhase: null,          // fase en la que se acaban las reapariciones; null: la primera 50/50 de la tormenta
    glider: 12,              // m del suelo a los que el ala se abre sola
    solo: {
        lives: 2,            // veces que se puede reaparecer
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
const LIMITS = {
    solo: { lives: [0, 5], wait: [0, 60], shield: [0, 100], minDist: [0, 800], edge: [1, 50] },
    duo: { wait: [0, 120], mateDist: [0, 200], knock: [0, 60], kill: [0, 60], wipe: [0, 60], chest: [0, 60] },
};
const group = (k, ed) => Object.fromEntries(Object.entries(DEFAULT_RELOAD[k]).map(([f, def]) => [f, num(ed?.[f], def, ...LIMITS[k][f])]));

// Reglas completas: lo que haya puesto el editor (puede faltar cualquier campo) sobre los valores de serie
export function reloadRules(ed) {
    const r = {
        cutPhase: ed?.cutPhase == null ? null : num(ed.cutPhase, null, 1, 20),
        glider: num(ed?.glider, DEFAULT_RELOAD.glider, 5, 200),
        solo: group('solo', ed?.solo),
        duo: group('duo', ed?.duo),
        loot: structuredClone(Array.isArray(ed?.loot) && ed.loot.length ? ed.loot : DEFAULT_RELOAD.loot),
    };
    r.solo.lives = Math.round(r.solo.lives);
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
export const cutTime = (rules, storm) => storm.slice(0, cutPhaseOf(rules, storm)).reduce((s, ph) => s + ph.wait + ph.close, 0) / 1000;
