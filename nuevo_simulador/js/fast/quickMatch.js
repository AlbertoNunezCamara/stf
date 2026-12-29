// ===================== UNA PARTIDA SIN GRÁFICOS =====================
// Juega una partida entera en un par de milisegundos, segundo a segundo, con un modelo sencillo de cada
// jugador: dónde está, su vida, escudo, curas, materiales y armas. Caen en su spot, lotean, rotan con la
// tormenta (las mismas fases que Match.js), se pelean con quien tienen cerca, se meten terceros, se curan,
// les pega el storm surge... De ahí salen las bajas y los puestos; los puntos los pone instantTournament.js
// con la puntuación del torneo.
// Los números de K están ajustados para que se parezca al motor de verdad (bajas, duración, cuándo cae
// cada uno, cuánto pesa cada stat): se calibraron con varios cientos de partidas jugadas con él.
// Último ajuste (28 dic. 2026, con la tormenta de 10 fases y la IA que aguanta más; 16 partidas reales de cada modo),
// motor real -> modelo: solos de 30, 28,3 -> 27,6 bajas y 5,5 -> 5,5 min; dúos de 30, 26,4 -> 27 bajas y 5,4 -> 5,3 min.
// Si cambia mucho la IA o la tormenta, hay que repetirlo.
import { simulateStorm } from '../stormConfig.js';
import { matchStorm, matchSurgeLimits } from '../matchRules.js';
import { CITY_AREAS, SPOT_COORDS } from '../constants_utils.js';
import { spotFamiliarity } from '../spotMoves.js';
import { reloadRules, cutPhaseOf, cutReached, lootFor } from '../reloadRules.js';

const SOLO = {
    land: 24,         // s: autobús y vuelo hasta el suelo
    loot: 0.00692,    // armas por segundo loteando
    shield: 3.03,     // escudo por segundo loteando
    mats: 8.54,       // materiales por segundo picando
    speed: 0.484,     // unidades de mapa por segundo al rotar
    nearSpot: 3.04,   // distancia a la que se pelea por el spot
    near: 2.1,        // distancia a la que se empieza una pelea
    spot: 0.0158,     // ganas de pelear por el spot (por segundo y rival cerca; bajó al repartirse los bots los spots)
    start: 0.0478,    // ganas de empezar una pelea después
    late: 0.469,      // más peleas cuanto más pequeña es la zona
    aggr: 1.35,       // cuánto pesa la agresividad
    pick: 1.09,       // cuánto pesa elegir bien la pelea
    third: 0.55,      // meterse en una pelea ajena
    dps: 5.71,        // daño por segundo de un jugador medio con buen loot
    skill: 2.04,      // cuánto pesa el nivel en el daño
    def: 2.28,        // cuánto pesa construir y moverse en no recibirlo
    noise: 0.096,     // suerte de cada pelea
    day: 0.347,       // variación de una partida a otra
    quit: 0.0372,     // dejar la pelea (por segundo)
    heal: 26.7,       // vida por segundo curándose
    rot: 0.215,       // errores al rotar de los que peor se colocan
    revive: 9.12,     // s para levantar al compañero
    finish: 0.288,    // rematar a un derribado (por segundo)
    bleed: 1.49,      // vida por segundo que pierde un derribado
    credit: 14.5,     // s que cuenta para quien le pegó si luego le mata la tormenta o el surge
    slip: 0.000211,   // fallos que matan solos en las zonas pequeñas: caídas, quedarse en la tormenta (por segundo)
    snow: 0.0392,     // confianza que da cada baja (el micro sube en la partida)
    bold: 0.0731,     // ventaja de los agresivos al pelear
    late2: 3.24,      // cómo crecen las peleas al cerrarse la zona
};
// En dúos se pelea de otra manera (derribos, apoyo del compañero...): los mismos números, con su propio ajuste
const DUO = {
    ...SOLO,
    loot: 0.00738, shield: 4.01, mats: 5.91, speed: 0.934, nearSpot: 1.89, near: 1.96, spot: 0.0467, start: 0.458, late: 0.179,
    aggr: 0.997, pick: 0.847, third: 1.47, dps: 4.67, skill: 0.85, def: 1.24, noise: 0.185, day: 0.108, quit: 0.707,
    heal: 21.7, rot: 0.267, revive: 9.79, finish: 0.101, bleed: 17.4, credit: 7.47, slip: 0.000281, snow: 0.0382, bold: 0.0715,
    late2: 3.66,
};
// Modo Reload (Reload.js, docs/RELOAD.md): las reglas salen de reloadRules.js (vidas, esperas, corte, botín), igual
// que en el motor. Aquí solo lo que el modelo no puede sacar de ellas. Para recalibrar cuando cambie la IA de
// Reload: jugar copas Reload con la simulación rápida (motor real) y con esta, comparar con calibrateReload() de
// fast/reloadCalib.js (bajas por partida, duración, reparto de puestos y ventaja del mejor) y mover esto.
// Ajuste del 28 dic. 2026 (tormenta de 10 fases, motor real -> modelo): solos de 20, 32,8 -> 32,7 bajas por partida y
// 5,8 -> 5,7 min; dúos de 24, 26,8 -> 26 bajas y 5,4 -> 5,3 min.
const RELOAD = {
    SOLO: {
        reland: 14,       // s desde que vuelve hasta que pelea (cae del dirigible con el ala a 30 m)
        fight: 2.0,       // más ganas de pelear: perder la vida no echa de la partida
        gear: { COMUN: 0.35, ESPECIAL: 0.6, SUPERESPECIAL: 0.8, RARO: 0.8, EPICO: 0.9 },   // calidad del botín de vuelta
        heals: 0.6,       // curas (en «heals», de 0 a 5) por cada consumible del botín de vuelta
    },
    DUO: { fight: 1.1, chest: 0.02 },   // chest: cofres por segundo loteando (cada uno quita segundos al que espera)
};
RELOAD.DUO = { ...RELOAD.SOLO, ...RELOAD.DUO };
export const TUNING = { SOLO, DUO, RELOAD };

const R = Math.random;
const gauss = () => Math.sqrt(-2 * Math.log(1 - R())) * Math.cos(2 * Math.PI * R());
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const st = (p, k) => (p.stats && typeof p.stats[k] === 'number' ? p.stats[k] : 50) / 100;

// players: [{ id, stats, spot, spotStars }] (Player.js) · teams: dúos ({ id, player1, player2, spot, chemistry }) o null
// scoring: la del torneo (lleva los límites del surge) · world: World.worldConfig (tormenta del editor) o null
// Devuelve { events, end, units }: events = [{ t (s), victim, killer (id o null), x, y, phase, wait }] en orden (wait: Reload,
// muere pero vuelve: la baja cuenta y sigue en la partida),
// end = segundo en que acaba, units = los jugadores con sus datos (kills, daño, tiempo en tormenta...).
// reload: modo Reload (vuelven al morir, con las reglas de World.worldConfig.reload como el motor)
export function playMatch(players, teams, scoring, world = null, reload = false) {
    const K = teams ? DUO : SOLO;
    const phases = matchStorm(world?.storm);
    const RL = reload ? reloadRules(world?.reload) : null, RK = teams ? RELOAD.DUO : RELOAD.SOLO;
    const cut = { rules: RL, cutPhase: RL ? cutPhaseOf(RL, phases) : Infinity };
    const isCut = () => cutReached(cut, ph, closing);   // (Reload) ¿ya no se reaparece?
    const zones = simulateStorm(phases);
    const caps = matchSurgeLimits(scoring, players.length, !!teams, phases.length, world?.surge);
    const teamOf = new Map();
    (teams || []).forEach(t => { teamOf.set(t.player1.id, t); teamOf.set(t.player2.id, t); });

    const U = players.map(p => {
        const team = teamOf.get(p.id) || null, drop = team?.drops?.[p.id];
        const spot = (drop && drop[0]) || (team && team.spot) || p.spot, spot2 = drop?.[1] || null;
        const at = SPOT_COORDS[spot] || { x: 20 + R() * 60, y: 20 + R() * 60 };
        const area = CITY_AREAS[spot], day = gauss() * K.day * (1.3 - 0.6 * st(p, 'composure'));
        const know = p.spotStars ? spotFamiliarity(p.spotStars[spot] || 0) : 1;
        const chem = team ? ((team.chemistry ?? 2) - 2) * 0.03 : 0;
        return {
            p, id: p.id, team, mate: null, spot, spot2, crowd: 0, x: at.x + gauss() * 1.2, y: at.y + gauss() * 1.2,
            atk: (st(p, 'aim') * 0.5 + st(p, 'reflexes') * 0.25 + st(p, 'movement') * 0.1 + st(p, 'build') * 0.15 - 0.5) * K.skill + (st(p, 'aggression') - 0.5) * K.bold + day + chem,
            def: (st(p, 'build') * 0.45 + st(p, 'movement') * 0.3 + st(p, 'composure') * 0.15 + st(p, 'reflexes') * 0.1 - 0.5) * K.def + day * 0.6 + chem,
            aggr: st(p, 'aggression'), pick: st(p, 'fightPick'), pos: st(p, 'positioning'), surv: st(p, 'survival'), see: st(p, 'perception'), res: st(p, 'resources'),
            prep: 0.35 + 0.65 * st(p, 'preparation') * know, chests: Math.min(2, ((area?.chests || 8) + (CITY_AREAS[spot2]?.chests || 0)) / 12),
            land: K.land + R() * 12, hp: 100, sh: 0, gear: 0.15, mats: 0, heals: 0, kills: 0, dealt: 0, taken: 0, storm: 0, dist: 0, spent: 0,
            lives: RL && !team ? RL.solo.lives : 0, esh: 0, wait: 0, back: 0, deaths: 0,
            foe: null, luck: 0, hitBy: null, hitAt: -99, down: 0, downHp: 0, downBy: null, rev: 0, alive: true, deadAt: 0, gx: 0, gy: 0, goal: -1, go: 0,
        };
    });
    const byId = new Map(U.map(u => [u.id, u]));
    U.forEach(u => { if (u.team) u.mate = byId.get(u.team.player1.id === u.id ? u.team.player2.id : u.team.player1.id) || null; });
    // Rivales en el mismo sitio: se reparten el loot
    U.forEach(u => { u.crowd = U.filter(o => o !== u && o !== u.mate && o.spot === u.spot).length + (u.spot2 ? U.filter(o => o !== u.mate && o.spot === u.spot2).length * 0.5 : 0); });

    let alive = [...U], t = 0, ph = 0, closing = false, left = phases[0].wait / 1000, surgeOn = Infinity;
    let { x: cx, y: cy, r } = zones[0], px = cx, py = cy, pr = r;      // zona actual y la de la que viene
    const events = [];
    let waiting = [];      // (Reload) los que esperan para volver: siguen en la partida
    const units = () => { const all = waiting.length ? alive.concat(waiting) : alive; if (!teams) return all.length; const s = new Set(); all.forEach(u => s.add(u.team)); return s.size; };
    // (Reload) ¿vuelve si muere ahora? En solos con vidas; en dúos con el compañero en pie
    const canReturn = (u) => RL && !isCut() && (u.mate ? u.mate.alive && !u.mate.down : u.lives > 0);
    const cutSec = (u, s) => { const w = u.mate; if (RL && w && w.wait) w.back -= s; };

    // out: eliminado sí o sí (Reload: cuando caen los dos del dúo)
    const die = (u, killer, loot = true, out = false) => {
        const back = !out && canReturn(u);
        u.alive = false; u.down = 0;
        alive = alive.filter(x => x !== u);
        for (const x of alive) if (x.foe === u) x.foe = null;
        events.push({ t, victim: u.id, killer: killer ? killer.id : null, x: u.x, y: u.y, phase: ph, ...(back ? { wait: true } : {}) });
        if (back) {
            u.wait = t; u.back = t + (u.mate ? RL.duo.wait : RL.solo.wait); u.deaths++; if (!u.mate) u.lives--;
            u.foe = null; u.hp = u.sh = 0; u.mats = 0; u.gear = 0; u.heals = 0; u.esh = 0;
            waiting.push(u);
        } else {
            u.deadAt = t;
            // (Reload) si su compañero esperaba para volver, se queda fuera con él
            const m = u.mate;
            if (m && m.wait) { m.wait = 0; m.alive = false; m.deadAt = t; waiting = waiting.filter(x => x !== m); events.push({ t, victim: m.id, killer: null, x: m.x, y: m.y, phase: ph }); }
        }
        if (!killer) return;
        cutSec(killer, RL ? RL.duo.kill : 0);
        if (RL && killer.mate && u.mate && !back && !u.mate.alive) cutSec(killer, RL.duo.wipe);
        if (RL && !killer.mate && !isCut()) killer.lives = Math.min(RL.solo.lives, killer.lives + RL.solo.killLives);   // (cada baja, una vida)
        killer.kills++; killer.atk += K.snow; killer.def += K.snow;
        if (loot && killer.alive && !killer.down) {    // siphon (+50) y lo que llevaba encima
            const need = Math.min(50, 100 - killer.hp);
            killer.hp += need; killer.sh = Math.min(100, killer.sh + 50 - need);
            killer.gear = Math.max(killer.gear, u.gear); killer.heals = Math.min(5, killer.heals + u.heals * 0.6);
            killer.mats = Math.min(500, killer.mats + 50 + u.mats * 0.4);
        }
    };
    const fall = (u, killer) => {
        if (!u.alive || u.down) return;
        const m = u.mate;
        if (m && m.alive && !m.down) {          // dúos: derribado
            u.down = t; u.downHp = 100; u.downBy = killer; u.rev = 0; u.foe = null; u.hp = 1;
            if (killer) cutSec(killer, RL ? RL.duo.knock : 0);
            const near = Math.hypot(u.x - m.x, u.y - m.y) < K.near;
            for (const x of alive) if (x.foe === u) { x.foe = near ? m : null; }
            return;
        }
        // Si su compañero estaba derribado, caen los dos a la vez (baja de quien lo derribó, como en Match.js)
        const both = !!(m && m.alive);
        if (both) die(m, m.downBy ? (m.downBy.alive ? m.downBy : killer) : null, false, true);
        die(u, killer, true, both);
    };
    // Morir por la tormenta, el surge o desangrado cuenta para quien le pegó hace poco
    const credit = (u) => u.hitBy && u.hitBy.alive && t - u.hitAt < K.credit ? u.hitBy : null;
    const hurt = (u, d, by) => {
        if (u.esh > 0) { const e = Math.min(u.esh, d); u.esh -= e; u.taken += e; if (by) { by.dealt += e; u.hitBy = by; u.hitAt = t; } d -= e; if (d <= 0) return; }   // (Reload: escudo extra, primero)
        const s = Math.min(u.sh, d);
        u.sh -= s; u.hp -= d - s; u.taken += d;
        if (by) { by.dealt += d; u.hitBy = by; u.hitAt = t; }
        if (u.hp <= 0) fall(u, by || credit(u));
    };
    const strength = (u) => (u.hp + u.sh) / 200 * 0.9 + u.gear * 0.6 + (u.atk + u.def) * 0.5 + Math.min(1, u.mats / 200) * 0.25;

    // (Reload) vuelve a caer: dentro de la zona que habrá, lejos de donde murió (en dúos, cerca del compañero), con el botín de la fase
    const comeBack = (u) => {
        const z = zones[ph], rr = ph ? phases[ph].radius : z.r * 0.7, m = u.mate;
        let x, y;
        if (m && m.alive) { const a = R() * 6.283; x = m.x + Math.cos(a) * RL.duo.mateDist / 8 * R(); y = m.y + Math.sin(a) * RL.duo.mateDist / 8 * R(); }
        else for (let k = 0; k < 12; k++) {
            const a = R() * 6.283, q = rr * Math.sqrt(R());
            x = z.x + Math.cos(a) * q; y = z.y + Math.sin(a) * q;
            if (Math.hypot(x - u.x, y - u.y) * 8 >= RL.solo.minDist) break;
        }
        const L = lootFor(RL, ph), g = (w) => w ? RK.gear[w.rarity] ?? 0.5 : 0;
        u.x = clamp(x, 1, 99); u.y = clamp(y, 1, 99); u.alive = true; u.wait = 0; u.land = t + RK.reland; u.goal = -1; u.go = 0;
        u.hp = 100; u.sh = 0; u.gear = Math.max(g(L.rifle), g(L.shotgun) * 0.9) + (L.shotgun ? 0.1 : 0);
        u.mats = (L.wood || 0) + (L.stone || 0) + (L.metal || 0);
        u.heals = Math.min(5, (L.items || []).reduce((n, it) => n + it.count, 0) * RK.heals);
        u.hitBy = null; u.foe = null;
        waiting = waiting.filter(o => o !== u);
        alive.push(u);
    };
    let cutDone = !RL;

    while (units() > 1 && t < 900) {
        t++;
        // (Reload) corte: ya no se vuelve; en solos las vidas que quedan son escudo, en dúos quien espera queda fuera
        if (!cutDone && isCut()) {
            cutDone = true;
            for (const u of alive) if (!u.mate && u.lives > 0) { u.esh = Math.min(100, u.lives * RL.solo.shield); u.lives = 0; }
            for (const u of waiting.slice()) if (u.mate) { u.wait = 0; u.alive = false; u.deadAt = t; waiting = waiting.filter(x => x !== u); events.push({ t, victim: u.id, killer: null, x: u.x, y: u.y, phase: ph }); }
        }
        for (const u of waiting.slice()) if (t >= u.back) comeBack(u);
        // Tormenta
        if (--left <= 0) {
            if (!closing && phases[ph].close > 0) { closing = true; left = phases[ph].close / 1000; px = cx; py = cy; pr = r; }
            else {
                if (ph) { cx = zones[ph].x; cy = zones[ph].y; r = phases[ph].radius; } closing = false;   // (la salida no cierra)
                if (ph < phases.length - 1) { ph++; left = phases[ph].wait / 1000; } else left = Infinity;
            }
        }
        const F = phases[ph], z = zones[ph];
        if (closing) { const k = 1 - Math.max(0, left) / (F.close / 1000); cx = px + (z.x - px) * k; cy = py + (z.y - py) * k; r = pr + (F.radius - pr) * k; }
        // Storm surge: si quedan demasiados, 25 cada 5 s a los que menos daño han hecho
        if (alive.length > caps[ph]) { if (closing) surgeOn = Math.min(surgeOn, caps[ph]); } else surgeOn = Infinity;
        if (surgeOn < alive.length && t % 5 === 0) {
            const val = (u) => u.dealt - u.taken + (u.mate ? u.mate.dealt - u.mate.taken : 0);
            [...alive].sort((a, b) => val(b) - val(a)).slice(surgeOn).forEach(u => { if (u.alive && !u.down) hurt(u, 25, null); });
        }
        const small = 1 + K.late * Math.pow(clamp(1 - r / 45, 0, 1), K.late2);

        for (const u of alive.slice()) {
            if (!u.alive || t < u.land) continue;
            if (u.down) {
                // Derribado: se desangra; si el compañero está libre, va y le levanta
                const m = u.mate;
                if (m.alive && !m.down && !m.foe) {
                    const d = Math.hypot(m.x - u.x, m.y - u.y);
                    if (d > 0.5) { const k = Math.min(1, K.speed / d); m.x += (u.x - m.x) * k; m.y += (u.y - m.y) * k; }
                    else if (++u.rev >= K.revive) { u.down = 0; u.hp = 30; u.sh = 0; continue; }
                }
                u.downHp -= K.bleed;
                const k = u.downBy;
                if (k && k.alive && !k.foe && t - u.down > 2 && R() < K.finish && Math.hypot(k.x - u.x, k.y - u.y) < K.near) u.downHp = 0;
                if (u.downHp <= 0) die(u, k && k.alive ? k : null);
                continue;
            }
            if (ph > 1 && R() < K.slip * small * (1.6 - u.surv)) { u.hp = 0; fall(u, credit(u)); continue; }
            // Fuera de la zona
            const out = r <= 0 || Math.hypot(u.x - cx, u.y - cy) > r;
            if (out) { u.storm++; u.hp -= F.dmg; u.taken += F.dmg; if (u.hp <= 0) { fall(u, credit(u)); continue; } }

            // Rotar: a un sitio dentro de la siguiente zona. Los que se colocan bien salen antes y van más al centro
            if (u.goal !== ph) {
                u.goal = ph;
                const m = u.mate;
                if (m && m.alive && m.goal === ph) { u.gx = m.gx; u.gy = m.gy; u.go = m.go; }
                else {
                    const bad = K.rot * (1.1 - u.pos) * (0.5 + R()), R1 = F.radius, ang = R() * 6.283;
                    const q = R1 * clamp(0.75 - 0.5 * u.pos + gauss() * 0.15 + bad * 0.2, 0, 1.05);
                    u.gx = z.x + Math.cos(ang) * q; u.gy = z.y + Math.sin(ang) * q;
                    if (Math.hypot(u.x - z.x, u.y - z.y) < R1 * 0.9 && R() < 0.6) { u.gx = u.x; u.gy = u.y; }   // (ya está dentro: se queda)
                    u.go = t + F.wait / 1000 * clamp(bad, 0, 1.3);
                }
            }
            if (u.foe && (!u.foe.alive || u.foe.down)) u.foe = null;
            if (!u.foe || out) {
                const far = Math.hypot(u.gx - u.x, u.gy - u.y);
                if ((t >= u.go || out) && far > 0.3) {
                    const k = Math.min(1, K.speed * (0.9 + 0.2 * u.surv) / far);
                    u.x += (u.gx - u.x) * k; u.y += (u.gy - u.y) * k; u.dist += far * k;
                } else if (!u.foe && !out) {   // lotear y picar
                    const share = 1 / (1 + 0.45 * u.crowd);
                    u.gear = Math.min(1, u.gear + K.loot * u.prep * (0.5 + 0.5 * u.chests) * share);
                    if (u.gear > 0.3) u.sh = Math.min(100, u.sh + K.shield * u.prep * share);
                    u.heals = Math.min(5, u.heals + 0.02 * u.prep * (0.5 + u.res));
                    u.mats = Math.min(500, u.mats + K.mats * (0.4 + 0.9 * u.res));
                    if (RL && u.mate && u.mate.wait && R() < RK.chest) cutSec(u, RL.duo.chest);
                }
                if (!u.foe && u.heals > 0 && t - u.hitAt > 3 && u.hp + u.sh < 190) {       // curarse
                    const h = Math.min(K.heal * (0.6 + 0.6 * u.res) * (out ? 0.3 : 1), 200 - u.hp - u.sh), a = Math.min(h, 100 - u.hp);
                    u.hp += a; u.sh = Math.min(100, u.sh + h - a); u.heals = Math.max(0, u.heals - h / 50);
                    u.hitBy = null;
                }
            }

            if (!u.foe) {
                // ¿Empieza una pelea? Con quien tiene cerca, según lo que le gusta pelear y si le conviene
                const spotWar = t < 75, lim = spotWar ? K.nearSpot : Math.min(K.near, 2 + r), base = spotWar ? K.spot : K.start * small;
                let best = null, bv = 0;
                for (const o of alive) {
                    if (o === u || o === u.mate || o.down || t < o.land) continue;
                    const dx = o.x - u.x, dy = o.y - u.y;
                    if (dx > lim || dx < -lim || dy > lim || dy < -lim) continue;
                    const busy = o.foe && o.foe !== u;
                    const edge = strength(u) - strength(o) + gauss() * 0.5 * (1.2 - u.pick) + (busy ? 0.3 : 0);
                    let v = (RL && !isCut() ? RK.fight : 1) * base * (0.5 + 0.8 * u.see) * Math.exp(K.aggr * (u.aggr - 0.5) + K.pick * (0.3 + u.pick) * clamp(edge, -1.2, 0.8));
                    if (busy) v *= K.third;
                    if (u.mate && u.mate.foe === o) v += 0.5;       // ayudar al compañero
                    if (R() < v && v > bv) { best = o; bv = v; }
                }
                if (best) {
                    u.foe = best; u.luck = gauss() * K.noise;
                    if (!best.foe) { best.foe = u; best.luck = gauss() * K.noise; }
                }
            }
            const f = u.foe;
            if (f) {
                // Cada segundo de pelea: daño según puntería y armas contra lo que construye y se mueve el otro
                const cover = f.def + Math.min(1, f.mats / 120) * 0.35 - (f.foe !== u ? 0.25 : 0);
                const d = K.dps * (0.45 + 0.75 * u.gear) * Math.exp(u.atk - cover + u.luck) * (0.3 + 1.4 * R());
                u.spent += Math.min(4, u.mats); f.spent += Math.min(5, f.mats); u.mats = Math.max(0, u.mats - 4); f.mats = Math.max(0, f.mats - 5);
                hurt(f, d, u);
                // Dejar la pelea: más si va perdiendo y sabe sobrevivir
                if (u.foe && f.alive && !f.down) {
                    const losing = clamp((f.hp + f.sh - u.hp - u.sh) / 100, -0.5, 1);
                    if (R() < K.quit * (1.3 - u.aggr * 0.6) * (1 + 1.6 * losing * u.surv)) { if (f.foe === u) f.foe = null; u.foe = null; }
                }
                if (units() <= 1) break;
            }
        }
    }
    // Se acabó el tiempo y aún quedan varios (raro: nadie se decide a pelear): caen del más débil al más fuerte
    for (const u of waiting.slice()) comeBack(u);
    while (units() > 1) {
        const w = alive.reduce((a, b) => strength(b) < strength(a) ? b : a);
        if (w.mate && w.mate.alive) die(w.mate, null, true, true);
        die(w, null, true, true);
    }
    return { events, end: t, phase: ph, units: U };
}
