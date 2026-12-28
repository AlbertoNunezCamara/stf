// ===================== BANCO DE PRUEBAS DE LA IA =====================
// Simula partidas de torneo a toda velocidad (reloj virtual, sin esperar a los frames) y mide
// cómo juegan los bots. Se usa desde la consola de index.html (o con javascript_tool):
//
//   const B = await import('/js/ai/Bench.js');
//   await B.start({ lobby: 'pros' });   // 'pros' (los 32 mejores) | 'open' (todos)
//   await B.step(20);                   // avanza ~20 s reales; repetir las veces que haga falta
//   B.report();                         // métricas (también las devuelve step)
//
// Al acabar: B.finish() (deja el localStorage, el reloj y el azar como estaban) y recarga la página.
// Para comparar con otra versión: copia el árbol a /_base/ y usa /_base/js/ai/Bench.js.

const NPH = 10, zeros = () => new Array(NPH).fill(0);   // (fases que se separan en el informe)
const S = { on: false };
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

// Azar con semilla: misma partida de salida para comparar versiones (luego divergen igual)
function seeded(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

// top: cuántos de los mejores (lobby 'pros'); size: jugadores por partida (16 o 20, como la Carrera)
// Grands con los 20 mejores: B.start({ top: 20, size: 20, preset: 'FNCS_GRAND_FINALS' })
export async function start({ lobby = 'pros', preset = 'FNCS_OPEN', seed = 12345, top = 32, size = 16 } = {}) {
    // (el torneo de prueba pisa el torneo guardado y otras preferencias: se guarda todo y
    // B.finish() lo deja como estaba)
    try { S.saved = S.saved || { ...localStorage }; localStorage.setItem('stf_play_join', '0'); } catch (e) { /* sin almacenamiento */ }
    // (espera a que el mapa 3D esté generado)
    const { World } = await import('../World.js');
    for (let i = 0; i < 200 && !World.ready; i++) await new Promise(r => setTimeout(r, 100));
    const TP = await import('../tournament-presets.js');
    const CU = await import('../constants_utils.js');
    const mk = j => ({ id: j.id, nombre: j.nombre, microGame: j.microGame, macroGame: j.macroGame, gameSens: j.gameSens, stats: j.stats ? { ...j.stats } : null, spot: j.spot });
    let list = [...CU.JUGADORES].map(mk);
    if (lobby === 'pros') list = list.sort((a, b) => (b.microGame + b.macroGame + b.gameSens) - (a.microGame + a.macroGame + a.gameSens)).slice(0, top);
    const menu = document.getElementById('menu-ui');
    if (menu) menu.style.display = 'none';
    S.realRandom = S.realRandom || Math.random;
    S.realNow = S.realNow || Date.now;
    Math.random = seeded(seed);
    globalThis.__stfNoThreads = true;   // (el banco mira las partidas por dentro: todas en la página)
    window.launchTournament(list, TP.getPresetConfig(preset, size));
    await new Promise(r => setTimeout(r, 300));
    const sim = window.sim;
    clearInterval(sim.loopId);
    S.vt = S.realNow();
    Date.now = () => S.vt;
    Object.assign(S, {
        on: true, sim, ticks: 0, matches: new Set(), track: new Map(), dead: new Set(),
        m: {
            botSec: 0, deaths: 0, storm: 0, bleed: 0, fight: 0, deathRot: 0, deathRotNoMats: 0,
            killsBetter: 0, killsWorse: 0, upsets30: 0,
            rotSec: 0, dmgRot: 0, exposedRot: 0, circSec: 0,
            mats: zeros(), matsN: zeros(),
            noMatsSec: 0, noMatsHitSec: 0, finished: 0, winOvr: [], stormPh: zeros(),
            acts: {}, stormGoal: {}, surgeKills: 0, killerGoal: {}, victimGoal: {}, deathPh: [], phAlive: [], phAliveN: [], phPoor: [], phPoorN: [], surgePh: [], surgeN: [],
        },
    });
    return 'listo';
}

function classifyDeath(p, T, match) {
    const m = S.m;
    m.deaths++;
    { const ph = Math.max(0, Math.min(NPH - 1, match.phaseIndex)); m.deathPh[ph] = (m.deathPh[ph] || 0) + 1; }
    const killed = p.lastAttacker && p.lastAttacker !== p && (p.lastAttackerTime || 0) > Date.now() - 5500;
    if (killed) {
        m.fight++;
        const k = p.lastAttacker, g = (k.ovr || 0) - (p.ovr || 0);
        if (g > 0) m.killsBetter++; else m.killsWorse++;
        if (g <= -30) m.upsets30++;
        // Qué hacían el que mata y el que muere (para ver de dónde salen las muertes)
        const kg = (k.brain && k.brain.goal && k.brain.goal.type) || '?', vg = (T && T.goal) || '?';
        m.killerGoal[kg] = (m.killerGoal[kg] || 0) + 1;
        m.victimGoal[vg] = (m.victimGoal[vg] || 0) + 1;
        if (T && (T.goal === 'ROTATE' || T.goal === 'STORM')) { m.deathRot++; if (T.mats < 100) m.deathRotNoMats++; }
    } else if (Date.now() - (p.lastStormDamageTime || 0) < 2500) {
        m.storm++; const ph = Math.max(0, Math.min(NPH - 1, match.phaseIndex)); m.stormPh[ph]++;
        const sg = (T && T.goal) || '?'; m.stormGoal[sg] = (m.stormGoal[sg] || 0) + 1;
        if (match.stormSurge && match.stormSurge.status === 'ACTIVE' && p.surgeStatus === 'BELOW') m.surgeKills++;
    } else m.bleed++;                                   // (derribado que se desangra, etc.)
}

function sample(sim) {
    const m = S.m, dt = 0.25;
    for (const match of sim.activeMatches) S.matches.add(match);
    for (const match of S.matches) {
        for (const p of match.deadPlayers || []) {
            if (S.dead.has(p)) continue;
            S.dead.add(p);
            classifyDeath(p, S.track.get(p), match);
        }
        if (match.phaseIndex === -1 && !match._benchDone) {
            match._benchDone = true;
            m.finished++;
            const alive = match.participants.filter(p => !(match.deadPlayers || []).includes(p));
            for (const w of alive) m.winOvr.push(w.ovr || 0);
        }
        if (match.phaseIndex < 0) continue;
        // Surges: vivos al empezar cada fase y en qué fases se activa
        const B = match._bench || (match._bench = { ph: -2, surge: new Set() });
        const ph = Math.max(0, Math.min(NPH - 1, match.phaseIndex));
        if (B.ph !== match.phaseIndex) {
            B.ph = match.phaseIndex;
            m.phAlive[ph] = (m.phAlive[ph] || 0) + match.alivePlayers.length; m.phAliveN[ph] = (m.phAliveN[ph] || 0) + 1;
            for (const p of match.alivePlayers) { m.phPoorN[ph] = (m.phPoorN[ph] || 0) + 1; if ((p.totalMaterials || 0) < 100) m.phPoor[ph] = (m.phPoor[ph] || 0) + 1; }
            const lim = match.STORM_CONFIG[match.phaseIndex] && match.STORM_CONFIG[match.phaseIndex].surge;
            if (lim < match.participants.length) m.surgeN[ph] = (m.surgeN[ph] || 0) + 1;   // (fase con surge posible)
        }
        if (match.stormSurge && match.stormSurge.status === 'ACTIVE' && !B.surge.has(ph)) { B.surge.add(ph); m.surgePh[ph] = (m.surgePh[ph] || 0) + 1; }
        for (const p of match.alivePlayers) {
            if (p.isHuman || p.inBus || p.isFlying || !p.brain) continue;
            m.botSec += dt;
            const goal = p.brain.goal && p.brain.goal.type;
            const hpT = p.hp + (p.shield || 0);
            let T = S.track.get(p);
            if (!T) { T = { pts: [], hp: hpT }; S.track.set(p, T); }
            const lost = Math.max(0, T.hp - hpT);
            T.hp = hpT; T.goal = goal; T.mats = p.totalMaterials || 0;
            // Qué construye (etiqueta de la última pieza: Builds.think y ai/Buildfight.js)
            if (p.buildActionAt && p.buildActionAt !== T.actAt) { T.actAt = p.buildActionAt; m.acts[p.buildAction] = (m.acts[p.buildAction] || 0) + 1; }
            const ph = Math.max(0, Math.min(NPH - 1, match.phaseIndex));
            m.mats[ph] += T.mats; m.matsN[ph]++;
            const shot = p.lastAttacker && Date.now() - (p.lastAttackerTime || 0) < 300;
            if (T.mats < 40) { m.noMatsSec += dt; if (shot) m.noMatsHitSec += dt; }
            if (goal === 'ROTATE') {
                m.rotSec += dt;
                if (shot) m.dmgRot += lost;
                // ¿Le ve algún rival a tiro de fusil?
                if (S.ticks % 4 === 0) {
                    for (const e of match.alivePlayers) {
                        if (e === p || (p.team != null && e.team === p.team) || e.inBus || e.isFlying) continue;
                        if (hyp(e.x, e.y, p.x, p.y) > 7) continue;
                        if (window.__benchWorld && window.__benchWorld.hasLineOfSight(e.x, e.y, p.x, p.y)) { m.exposedRot += dt * 4; break; }
                    }
                }
            }
            // Dando vueltas (mucho camino sin salir de un círculo pequeño)
            T.pts.push([p.x, p.y]);
            if (T.pts.length > 16) T.pts.shift();
            if (T.pts.length >= 14 && !['FIGHT', 'THIRD', 'HOLD', 'SURGE_POS'].includes(goal)) {
                let L = 0, mx = 0;
                for (let i = 1; i < T.pts.length; i++) { L += hyp(T.pts[i][0], T.pts[i][1], T.pts[i - 1][0], T.pts[i - 1][1]); mx = Math.max(mx, hyp(T.pts[i][0], T.pts[i][1], T.pts[0][0], T.pts[0][1])); }
                if (L > 2.6 && mx < 1.4) m.circSec += dt;
            }
        }
    }
}

// probe(sim): opcional, se llama en cada muestra (cada 250 ms de partida) para medir algo más
export async function step(seconds = 20, probe = null) {
    if (!S.on) return 'Primero B.start()';
    if (!window.__benchWorld) window.__benchWorld = (await import('../World.js')).World;
    const sim = S.sim, t0 = performance.now();
    let err = null;
    try {
        while (performance.now() - t0 < seconds * 1000) {
            for (let i = 0; i < 5; i++) { S.vt += 50; sim.tick(); }
            S.ticks++;
            sample(sim);
            if (probe) probe(sim);
            if (sim._completed) break;
        }
    } catch (e) { err = String(e && e.stack || e).slice(0, 400); }
    const r = report();
    if (err) r.error = err;
    return r;
}

export function report() {
    const m = S.m;
    if (!m) return null;
    const pct = (a, b) => b ? +(a / b * 100).toFixed(1) : 0;
    const perMin = (a) => m.botSec ? +(a / (m.botSec / 60)).toFixed(2) : 0;
    const phases = [...S.matches].map(x => x.phaseIndex);
    return {
        botMin: Math.round(m.botSec / 60),
        fases: phases,
        partidasAcabadas: m.finished,
        muertes: m.deaths,
        muertesTormenta: m.storm,
        tormentaPorFase: m.stormPh,
        muertesOtras: m.bleed,
        muertesRotando: m.deathRot,
        muertesRotandoSinMats: m.deathRotNoMats,
        bajasDelMejor: m.killsBetter,
        bajasDelPeor: m.killsWorse,
        sorpresas30: m.upsets30,
        pctRotandoExpuesto: pct(m.exposedRot, m.rotSec),
        dañoRotandoPorMin: m.rotSec ? +(m.dmgRot / (m.rotSec / 60)).toFixed(1) : 0,
        pctSinMats: pct(m.noMatsSec, m.botSec),
        pctSinMatsYRecibiendo: pct(m.noMatsHitSec, m.noMatsSec),
        matsPorFase: m.mats.map((v, i) => m.matsN[i] ? Math.round(v / m.matsN[i]) : null),
        pctDandoVueltas: pct(m.circSec, m.botSec),
        muertesPorMinBot: perMin(m.deaths),
        ovrGanadores: m.winOvr.length ? Math.round(m.winOvr.reduce((a, b) => a + b, 0) / m.winOvr.length) : null,
        pctMenos100MatsAlEmpezarFase: m.phPoorN.map((v, i) => v ? Math.round((m.phPoor[i] || 0) / v * 100) : null),
        vivosAlEmpezarFase: m.phAlive.map((v, i) => v == null ? null : +(v / m.phAliveN[i]).toFixed(1)),
        muertesPorFase: m.deathPh,
        tormentaHaciendo: m.stormGoal,
        muertesPorSurge: m.surgeKills,
        queHaciaElQueMata: m.killerGoal,
        queHaciaElQueMuere: m.victimGoal,
        pctSurgePorFase: m.surgeN.map((n, i) => n ? Math.round((m.surgePh[i] || 0) / n * 100) : null),
        construye: Object.fromEntries(Object.entries(m.acts).sort((a, b) => b[1] - a[1]).slice(0, 45)),
    };
}

// Deja la página como estaba: localStorage (torneo guardado, preferencias), reloj y azar.
// Después, recarga la página.
export function finish() {
    if (S.sim) clearInterval(S.sim.loopId);
    S.on = false;
    if (S.realNow) Date.now = S.realNow;
    if (S.realRandom) Math.random = S.realRandom;
    try {
        if (S.saved) { localStorage.clear(); for (const [k, v] of Object.entries(S.saved)) localStorage.setItem(k, v); }
    } catch (e) { /* sin almacenamiento */ }
    return 'Hecho: recarga la página';
}
