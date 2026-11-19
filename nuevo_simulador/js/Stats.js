// Stats de los jugadores (estilo FIFA): 12 sub-stats agrupadas en MICRO, MACRO y GAMESENSE.
// Cada grupo es la media de sus sub-stats; la Agresividad no cuenta en la media (no es mejor
// ni peor, marca el estilo). OVR = 35% MICRO + 35% MACRO + 30% GAMESENSE.
//
// microGame / macroGame / gameSens se siguen guardando en cada jugador como las medias de su
// grupo, para que el resto de la app (clasificaciones, carrera, filtros...) funcione igual.

export const STAT_GROUPS = [
    { id: 'micro', field: 'microGame', label: 'MICRO', icon: 'fa-crosshairs', keys: ['aim', 'build', 'movement', 'reflexes'] },
    { id: 'macro', field: 'macroGame', label: 'MACRO', icon: 'fa-brain', keys: ['positioning', 'preparation', 'resources', 'survival'] },
    { id: 'gameSense', field: 'gameSens', label: 'GAMESENSE', icon: 'fa-eye', keys: ['perception', 'fightPick', 'composure'], extra: ['aggression'] },
];

export const STAT_LABELS = {
    aim: 'Puntería',
    build: 'Construcción',
    movement: 'Movimiento',
    reflexes: 'Reflejos',
    positioning: 'Posicionamiento',
    preparation: 'Preparación',
    resources: 'Gestión de recursos',
    survival: 'Supervivencia',
    perception: 'Percepción',
    fightPick: 'Elegir peleas',
    composure: 'Compostura',
    aggression: 'Agresividad',
};

export const STAT_HINTS = {
    aim: 'Daño con fusil y escopeta, tiros a la cabeza',
    build: 'Velocidad y precisión construyendo y editando',
    movement: 'Strafe, esquivar balas, no caerse',
    reflexes: 'Tiempo de reacción y cambio de arma',
    positioning: 'Cuándo y por dónde rotar, coberturas, altura, borde o centro de la zona',
    preparation: 'Se sabe su spot: cofres, materiales, ruta de loot y qué hacer si se lo disputan',
    resources: 'Materiales, curas e inventario',
    survival: 'Sobrevivir a la tormenta y a los terceros',
    perception: 'Ver y oír antes que el rival',
    fightPick: 'Cuándo entrar en una pelea y cuándo no (terciar)',
    composure: 'No tiltearse y rendir bajo presión',
    aggression: 'Estilo: alta = W-key, baja = pasivo (no cuenta en la media)',
};

// Orden fijo (también el del formato largo de importación)
export const STAT_KEYS = ['aim', 'build', 'movement', 'reflexes', 'positioning', 'preparation', 'resources', 'survival', 'perception', 'fightPick', 'composure', 'aggression'];

const clamp = (v) => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));

// Aleatorio determinista (mismo jugador -> mismas sub-stats generadas)
function seededRandom(seedText) {
    let h = 2166136261;
    for (const ch of String(seedText)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
    return () => {
        h += 0x6D2B79F5;
        let t = h;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

export const groupAverage = (stats, group) => {
    const g = typeof group === 'string' ? STAT_GROUPS.find(x => x.id === group) : group;
    return Math.round(g.keys.reduce((s, k) => s + (stats[k] || 0), 0) / g.keys.length);
};

export function ovrOf(stats) {
    const [mi, ma, gs] = STAT_GROUPS.map(g => groupAverage(stats, g));
    return Math.round(mi * 0.35 + ma * 0.35 + gs * 0.30);
}

// Ajusta las sub-stats de un grupo para que su media sea exactamente "target" (reparte el resto)
function fitGroup(stats, group, target) {
    target = clamp(target);
    for (let pass = 0; pass < 6; pass++) {
        const diff = target * group.keys.length - group.keys.reduce((s, k) => s + stats[k], 0);
        if (diff === 0) break;
        const free = group.keys.filter(k => diff > 0 ? stats[k] < 100 : stats[k] > 0);
        if (!free.length) break;
        const each = diff / free.length;
        free.forEach((k, i) => {
            const add = i === 0 ? Math.ceil(each) : Math.trunc(each);
            stats[k] = clamp(stats[k] + add);
        });
    }
    // Último ajuste fino (redondeos)
    let diff = target * group.keys.length - group.keys.reduce((s, k) => s + stats[k], 0);
    for (const k of group.keys) {
        if (!diff) break;
        const step = Math.sign(diff);
        if ((step > 0 && stats[k] < 100) || (step < 0 && stats[k] > 0)) { stats[k] += step; diff -= step; }
    }
}

// Genera las 12 sub-stats a partir de las 3 medias antiguas (con variación, pero respetando
// la media de cada grupo). La agresividad sale de la diferencia micro-macro + carácter.
export function generateSubStats(micro, macro, gameSens, seed = '') {
    const rnd = seededRandom(`${seed}|${micro}|${macro}|${gameSens}`);
    const spread = () => (rnd() - 0.5) * 22; // ±11
    const stats = {};
    const bases = { micro, macro, gameSense: gameSens };
    for (const g of STAT_GROUPS) {
        for (const k of g.keys) stats[k] = clamp(bases[g.id] + spread());
        fitGroup(stats, g, bases[g.id]);
    }
    stats.aggression = clamp(50 + (micro - macro) * 0.7 + (rnd() - 0.5) * 50);
    return stats;
}

// Normaliza un jugador (datos crudos del roster): rellena/limpia sus sub-stats y recalcula las
// medias. Devuelve true si ha cambiado algo (para guardarlo).
export function normalizePlayerStats(j) {
    if (!j) return false;
    let changed = migrateMacro(j);
    const valid = j.stats && typeof j.stats === 'object' && STAT_KEYS.every(k => typeof j.stats[k] === 'number');
    if (!valid) {
        j.stats = generateSubStats(clamp(j.microGame ?? j.baseMicro ?? 50), clamp(j.macroGame ?? j.baseMacro ?? 50), clamp(j.gameSens ?? j.baseGameSens ?? 50), j.id ?? j.nombre);
        changed = true;
    }
    for (const k of STAT_KEYS) {
        const v = clamp(j.stats[k]);
        if (v !== j.stats[k]) { j.stats[k] = v; changed = true; }
    }
    changed = syncAverages(j) || changed;
    return changed;
}

// Jugadores guardados con las stats antiguas: Rotación y Posicionamiento pasan a ser una sola
// (Posicionamiento, la media de las dos) y aparece Preparación. La media de MACRO no cambia.
function migrateMacro(j) {
    const s = j.stats;
    if (!s || typeof s !== 'object' || typeof s.rotation !== 'number' || typeof s.preparation === 'number') return false;
    const g = STAT_GROUPS.find(x => x.id === 'macro');
    const pos0 = typeof s.positioning === 'number' ? s.positioning : s.rotation;
    const oldAvg = clamp((s.rotation + pos0 + (s.resources || 0) + (s.survival || 0)) / 4);
    const rnd = seededRandom(`${j.id ?? j.nombre}|preparacion`);
    s.positioning = clamp((s.rotation + pos0) / 2);
    s.preparation = clamp(oldAvg + (rnd() - 0.5) * 20);
    delete s.rotation;
    fitGroup(s, g, oldAvg);
    return true;
}

// microGame/macroGame/gameSens = medias de sus grupos
export function syncAverages(j) {
    let changed = false;
    for (const g of STAT_GROUPS) {
        const avg = groupAverage(j.stats, g);
        if (j[g.field] !== avg) { j[g.field] = avg; changed = true; }
    }
    const ovr = ovrOf(j.stats);
    if (j.ovr !== ovr) { j.ovr = ovr; changed = true; }
    return changed;
}

// Cuando algo antiguo cambia una media directamente (p. ej. la progresión del modo carrera),
// desplaza las sub-stats del grupo para que la media cuadre.
export function rebaseGroup(stats, groupId, newAvg) {
    const g = STAT_GROUPS.find(x => x.id === groupId);
    if (g) fitGroup(stats, g, newAvg);
}

// ---------- Estilo de juego (sale de las stats) ----------
export const STYLES = {
    wkey: { label: 'W-Key', icon: '🔥', desc: 'Busca pelea siempre, sin pensar mucho' },
    fragger: { label: 'Fragger', icon: '🎯', desc: 'Agresivo y mecánico: gana las peleas que busca' },
    smartAggro: { label: 'Agresivo con cabeza', icon: '🧠', desc: 'Pelea mucho, pero elige bien cuándo' },
    balanced: { label: 'Equilibrado', icon: '⚖️', desc: 'Pelea cuando toca, rota con criterio' },
    rotator: { label: 'Rotador', icon: '🧭', desc: 'Pasivo y listo: posición y rotaciones antes que kills' },
    passive: { label: 'Pasivo', icon: '🛡️', desc: 'Evita pelear; juega a sobrevivir' },
};

export function styleOf(stats) {
    const s = stats || {};
    const micro = groupAverage(s, 'micro'), macro = groupAverage(s, 'macro');
    const agg = s.aggression ?? 50, pick = s.fightPick ?? 50;
    if (agg >= 70 && (pick < 58 || macro < 58)) return 'wkey';
    if (agg >= 62 && micro >= 70) return 'fragger';
    if (agg >= 55 && pick >= 62) return 'smartAggro';
    if (agg <= 38 && s.positioning >= 62) return 'rotator';
    if (agg <= 35) return 'passive';
    return 'balanced';
}

// ---------- Importación por texto ----------
// Formato corto: Nombre, Micro, Macro, GameSens, Spot (se generan las sub-stats)
// Formato largo: Nombre, <12 sub-stats en el orden de STAT_KEYS>, Spot
export function parseStatsFromParts(parts) {
    const nums = parts.slice(1, -1).map(x => parseInt(x, 10));
    if (nums.length === 3) {
        const [mi, ma, gs] = nums;
        if ([mi, ma, gs].some(v => Number.isNaN(v) || v < 0 || v > 100)) return { error: 'Micro, Macro y GameSens deben ser 0-100' };
        return { microGame: mi, macroGame: ma, gameSens: gs };
    }
    if (nums.length === STAT_KEYS.length) {
        if (nums.some(v => Number.isNaN(v) || v < 0 || v > 100)) return { error: 'las 12 sub-stats deben ser 0-100' };
        const stats = {};
        STAT_KEYS.forEach((k, i) => { stats[k] = nums[i]; });
        return { stats };
    }
    return { error: `se esperan 5 valores (Nombre, Micro, Macro, GameSens, Spot) o 14 (Nombre, 12 sub-stats, Spot)` };
}

export function exportLine(j) {
    normalizePlayerStats(j);
    return [j.nombre, ...STAT_KEYS.map(k => j.stats[k]), j.spot || ''].join(', ');
}

// ---------- Editor de sub-stats (fichas del menú y del torneo) ----------
const EDITOR_CSS = `
.stats-editor{display:flex;flex-direction:column;gap:.6rem;margin:.4rem 0}
.stats-editor .se-head{display:flex;align-items:center;justify-content:space-between;gap:.5rem;flex-wrap:wrap}
.stats-editor .se-ovr{font-weight:800;font-size:1.05rem;color:#fbbf24}
.stats-editor .se-style{font-size:.8rem;font-weight:700;color:#c4b5fd;background:rgba(139,92,246,.15);border:1px solid rgba(139,92,246,.35);padding:.15rem .5rem;border-radius:999px}
.stats-editor .se-groups{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:.6rem}
.stats-editor .se-group{background:rgba(0,0,0,.22);border:1px solid rgba(255,255,255,.08);border-radius:8px;padding:.5rem .6rem}
.stats-editor .se-gtitle{display:flex;justify-content:space-between;font-weight:800;font-size:.8rem;letter-spacing:.04em;margin-bottom:.35rem;color:#e2e8f0}
.stats-editor .se-gavg{color:#60a5fa}
.stats-editor .se-row{display:flex;align-items:center;justify-content:space-between;gap:.4rem;margin:.18rem 0;font-size:.78rem;color:#cbd5e1}
.stats-editor .se-row span{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.stats-editor .se-row input{width:3.4rem;padding:.2rem .3rem;background:rgba(0,0,0,.35);border:1px solid rgba(255,255,255,.12);color:#f8fafc;border-radius:5px;text-align:center}
.stats-editor .se-row.extra{border-top:1px dashed rgba(255,255,255,.12);padding-top:.25rem;margin-top:.3rem;color:#fca5a5}
`;
let cssInjected = false;

export function createStatsEditor(container) {
    if (!cssInjected) {
        const st = document.createElement('style');
        st.textContent = EDITOR_CSS;
        document.head.appendChild(st);
        cssInjected = true;
    }
    container.classList.add('stats-editor');
    container.innerHTML = `
        <div class="se-head"><span class="se-ovr" data-el="ovr"></span><span class="se-style" data-el="style"></span></div>
        <div class="se-groups">${STAT_GROUPS.map(g => `
            <div class="se-group">
                <div class="se-gtitle"><span><i class="fas ${g.icon}"></i> ${g.label}</span><span class="se-gavg" data-avg="${g.id}"></span></div>
                ${g.keys.map(k => `<label class="se-row" title="${STAT_HINTS[k]}"><span>${STAT_LABELS[k]}</span><input type="number" min="0" max="100" data-stat="${k}"></label>`).join('')}
                ${(g.extra || []).map(k => `<label class="se-row extra" title="${STAT_HINTS[k]}"><span>${STAT_LABELS[k]}</span><input type="number" min="0" max="100" data-stat="${k}"></label>`).join('')}
            </div>`).join('')}
        </div>`;
    const inputs = [...container.querySelectorAll('input[data-stat]')];
    const read = () => {
        const stats = {};
        inputs.forEach(i => { stats[i.dataset.stat] = clamp(i.value); });
        return stats;
    };
    const refresh = () => {
        const stats = read();
        STAT_GROUPS.forEach(g => { container.querySelector(`[data-avg="${g.id}"]`).textContent = groupAverage(stats, g); });
        container.querySelector('[data-el="ovr"]').textContent = `OVR ${ovrOf(stats)}`;
        const st = STYLES[styleOf(stats)];
        container.querySelector('[data-el="style"]').textContent = `${st.icon} ${st.label}`;
        container.querySelector('[data-el="style"]').title = st.desc;
    };
    inputs.forEach(i => i.addEventListener('input', refresh));
    return {
        set(stats) {
            const s = stats || generateSubStats(50, 50, 50, Math.random());
            inputs.forEach(i => { i.value = s[i.dataset.stat] ?? 50; });
            refresh();
        },
        get: read,
    };
}
