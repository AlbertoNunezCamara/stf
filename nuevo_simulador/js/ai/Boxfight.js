// =============================================================================
// Boxfight.js — pelea de caja a caja
// -----------------------------------------------------------------------------
// Con el rival encima, el que sabe construir se hace su caja pegada a él y pelea desde ahí con
// ediciones de su pared (Edits.peek la abre, dispara y la cierra: lo llama Match cuando su pieza
// tapa el disparo). No hace siempre lo mismo; cada poco elige una jugada según lo que ve, lo que
// ha leído del otro (ai/Read.js) y cómo le ha ido la anterior:
//  · TOMAR: la pared que les separa es del rival → la rompe a tiros y pone la suya al instante
//    (el que tiene la pared, edita).
//  · PARED: edita la suya, dispara y cierra.
//  · ESPERA: no abre; aguanta el ángulo para castigar al que empuja o edita.
//  · ENTRAR: con ventana (se cura, recarga, sin materiales o tocado), abre su pared y se le mete dentro.
//  · TRAMPA: le cierra las salidas (paredes en sus otros lados y cono encima) y luego edita.
// Si el otro se mueve, sale editando y se vuelve a pegar; si se queda tocado, lo deja y se tapa.
// Los malos casi nunca lo intentan; los pros lo hacen rápido, casi siempre y variando.
// =============================================================================
import * as Builds from '../Builds.js';
import * as Cloak from '../Cloak.js';
import { World } from '../World.js';
import * as LowHp from './LowHp.js';
import * as Phase from './Phase.js';
import * as Mags from './Mags.js';
import * as Read from './Read.js';
import { BODY } from '../ballistics.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const rnd = Math.random;
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
const life = (p) => (p.hp || 0) + (p.shield || 0) + (p.extraShield || 0);
const proOf = (p, k) => Math.pow(Builds.rawStat(p, k), 3);   // (gradual, como Brain.pro)
const dirOf = (dx, dy) => Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
const centre = (gx, gy) => ({ x: (gx + 0.5) * Builds.TILE, y: (gy + 0.5) * Builds.TILE });
const REACH = 2.6;

// Nivel de boxfight 0..1: construcción sobre todo, y saber leer la pelea
export function level(p) {
    const s = Builds.stat(p, 'build') * 0.7 + Builds.stat(p, 'fightPick') * 0.3;
    return clamp((s - 0.72) / 0.26) * 0.7 + proOf(p, 'build') * 0.3;
}

const IN_FIGHT = { FIGHT: 1, THIRD: 1, CHASE: 1 };

// ¿Sigue metido en el boxfight? (Brain.think: una pelea así no se deja a medias por ir a un cofre)
export function busy(p, now) {
    const B = p._bf;
    if (!B || (!B.placed && now - B.t0 > 2500) || now > B.until || !B.target.alive || B.target.isKnocked) return null;
    return LowHp.risky(p, B.target) ? null : B.target;
}

// Casilla pegada a la suya que le queda más a mano (sin agua, rocas...)
function sideOf(p, egx, egy) {
    let best = null, bd = Infinity;
    for (const [sx, sy] of Builds.DIRS) {
        const c = centre(egx + sx, egy + sy);
        const d = Math.hypot(c.x - p.x, c.y - p.y);
        if (d < bd && World.isWalkable(c.x, c.y) && !World.isWater(c.x, c.y)) { bd = d; best = c; }
    }
    return best;
}

const wallAt = (match, gx, gy, lvl, dir, base) => {
    const [ox, oy] = Builds.DIRS[dir];
    return (match.builds || []).find(q => q.kind === 'wall' && q.lvl === lvl && (q.base || 0) === base
        && ((q.gx === gx && q.gy === gy && q.dir === dir) || (q.gx === gx + ox && q.gy === gy + oy && q.dir === (dir + 2) % 4)));
};

// La siguiente jugada
function choosePlay(match, p, e, B, L, shared, now, adj) {
    if (shared && !Builds.isMine(shared, p)) return 'TOMAR';
    const r = Read.get(p.brain, e.id), agr = Builds.stat(p, 'aggression'), pick = Builds.stat(p, 'fightPick');
    const his = Read.lifeOf(p, e) < 90, am = p._ammo || {};
    const dry = (am.SHOTGUN_r || 0) > now || (!p.inventory.shotgun && (am.RIFLE_r || 0) > now);
    const S = {
        PARED: 0.5 + agr * 0.25 + (his ? 0.3 : 0) + (e.isHealing ? 0.4 : 0),
        ESPERA: 0.2 + pick * 0.2 + (Read.pusher(r) ? 0.35 : 0) + (dry ? 0.6 : 0) + (life(p) < 100 ? 0.2 : 0) - (e.isHealing ? 0.5 : 0) - (his ? 0.2 : 0),
        TRAMPA: L > 0.35 && (p.totalMaterials || 0) >= 90 ? 0.2 + L * 0.35 + (his ? 0.15 : 0) + (Read.builder(r) ? 0.25 : 0) - (B.trapped ? 1 : 0) : -9,
    };
    // Meterse en su cubo: la pared ya no es del otro y tiene una ventana
    const erel = Mags.reloading(e, now);
    const open = (e.isHealing ? 0.45 : 0) + (erel ? 0.35 : 0) + (Read.matsOf(match, p, e) < 40 ? 0.25 : 0) + (his ? 0.25 : 0);
    const sg = p.brain && p.brain.goal && p.brain.goal.siege ? 0.35 : 0;
    if (sg) S.ESPERA -= sg;
    S.ENTRAR = adj && (open || sg) && p.inventory.shotgun && !dry && L > 0.2 && life(p) >= 90 ? 0.25 + sg + agr * 0.3 + L * 0.2 + open - (life(p) < Read.lifeOf(p, e) ? 0.25 : 0) : -9;
    // Lo que acaba de salirle mal no lo repite; lo que le ha funcionado, puede que sí
    if (B.play && S[B.play] != null) S[B.play] += B.won > 20 ? 0.15 : -0.3;
    let best = 'PARED', bv = -Infinity;
    for (const k in S) { const v = S[k] + (rnd() - 0.5) * 0.4; if (v > bv) { bv = v; best = k; } }
    return best;
}

const SAY = { TOMAR: 'Boxfight: le toma la pared', PARED: 'Boxfight: edita, dispara y cierra', ESPERA: 'Boxfight: aguanta el ángulo', TRAMPA: 'Boxfight: le encierra', ENTRAR: 'Boxfight: se le mete dentro' };

// Devuelve el punto al que moverse (o null si no está en boxfight)
export function tick(match, p, b, now) {
    if (!World.ready || p.isHuman || !p.materials) return null;
    const g = b.goal;
    const e = g && IN_FIGHT[g.type] ? g.target : null;
    const label = (t) => { p.buildAction = t; p.buildActionAt = now; };
    const stop = (wait = 0) => { p._bf = null; if (wait) p._bfCheck = now + wait; return null; };
    if (!e || !e.alive || e.isKnocked || e.pendingDeath || p.isKnocked || p.isShockwaving || p._mantle || Cloak.hides(e, p, now)) return stop();
    const d = Math.hypot(e.x - p.x, e.y - p.y);
    const pz = zOf(p), ez = zOf(e);
    if (d > (p._bf ? REACH + 0.8 : REACH) || Math.abs(pz - ez) > 2.5 || p.inStorm) return stop();
    // Dentro de un edificio o en el agua no hay boxfight que valga (la IA no entra / no construye ahí)
    if (World.isIndoor(e.x, e.y) || World.isIndoor(p.x, p.y) || World.isWater(e.x, e.y) || World.isWater(p.x, p.y)) return stop();
    if ((p.totalMaterials || 0) < 30) return stop();
    const L = level(p);
    if (!p._bf || p._bf.target !== e || now > p._bf.until) {
        // ¿Entra en boxfight? Se decide cada poco (no cada tick) y según su nivel
        if (now < (p._bfCheck || 0)) return null;
        p._bfCheck = now + 450;
        if (!g.siege && (L <= 0 || rnd() > L * 0.85 + Builds.stat(p, 'aggression') * 0.1)) return null;   // (g.siege: va a entrarle, ya lo ha decidido; ai/Siege.js)
        if (LowHp.risky(p, e)) return null;          // con poca vida no se mete en un boxfight
        p._bf = { target: e, until: now + 12000, at: 0, t0: now, play: null, playT: 0, ehp: life(e), won: 0 };
        b.lastBf = now;
        label('Boxfight');
    }
    const B = p._bf;
    // Se ha quedado tocado: cierra y a curarse (o a irse)
    if (B.placed && LowHp.risky(p, e)) { p.isBoxed = true; p.boxTimer = Math.max(p.boxTimer || 0, 1800); return stop(3000); }
    const B0 = Builds.gridBase(match, p.x, p.y, pz);
    const lvl = Builds.bodyLvl(pz, B0);
    const pgx = Builds.tileOf(p.x), pgy = Builds.tileOf(p.y);
    const egx = Builds.tileOf(e.x), egy = Builds.tileOf(e.y);
    const tdx = pgx - egx, tdy = pgy - egy;
    const adj = Math.abs(tdx) + Math.abs(tdy) === 1;
    // Entrándole: por su propia pared (la abre: Edits.door) hasta tenerle encima
    if (B.play === 'ENTRAR' && now < B.playT && !LowHp.risky(p, e)) {
        const w = adj ? wallAt(match, pgx, pgy, lvl, dirOf(-tdx, -tdy), B0) : null;
        if ((adj && !(w && !Builds.isMine(w, p))) || (!tdx && !tdy)) { B.lostAt = 0; return centre(egx, egy); }
    }
    // 1) Pegarse a su casilla. Mientras se mueve no se le persigue en círculos: si ya le tiene muy
    // cerca y no hay manera, se hace la caja donde está y pelea desde ahí
    if (adj) B.lostAt = 0; else if (!B.lostAt) B.lostAt = now;
    const settle = !adj && (tdx || tdy) && (B.placed ? d < 1.9 && now - B.lostAt < 1800 : d < 1.9 && (now - B.t0 > 500 || e.shootTarget === p));
    if (!adj && !settle) {
        if (now - B.lostAt > (B.placed ? 4000 : 2500)) return stop(2000);
        const c = sideOf(p, egx, egy);
        if (!c) return stop(3000);
        return c;                                    // (si está en su caja, sale editando: Edits.door)
    }
    const here = centre(pgx, pgy);
    const toE = adj ? dirOf(-tdx, -tdy) : dirOf(e.x - p.x, e.y - p.y);   // lado de mi casilla que da a él
    const fromE = (toE + 2) % 4;                                        // ese mismo lado visto desde la suya
    const shared = wallAt(match, pgx, pgy, lvl, toE, B0);
    // 2) La jugada: se revisa cada par de segundos, o ya si le han puesto una pared delante
    if (!B.play || now > B.playT || (B.play !== 'TOMAR' && shared && !Builds.isMine(shared, p)) || (B.play === 'TOMAR' && shared && Builds.isMine(shared, p))) {
        B.won = B.ehp - life(e); B.ehp = life(e);
        B.play = choosePlay(match, p, e, B, L, shared, now, adj);
        if (B.play === 'ENTRAR') { const D = globalThis.__bfDbg; if (D) D['BOXFIGHT entra al cubo'] = (D['BOXFIGHT entra al cubo'] || 0) + 1; }
        B.playT = now + (B.play === 'ENTRAR' ? 2600 : 1600 + rnd() * 1400);
        label(SAY[B.play]);
    }
    // ESPERA: con su pared cerrada no abre; si el otro abre o entra, le dispara
    if (B.play === 'ESPERA' && shared && Builds.segmentHit(match, p.x, p.y, pz + BODY.eye, e.x, e.y, ez + BODY.chest, now)) { p.shootTarget = null; p.shootMode = null; }
    // 3) Piezas, una cada poco (los pros casi sin pausa)
    if (now < B.at) return here;
    const mat = Builds.pickMat(p, 'fight', Phase.stage(match));
    if (!mat) return stop();
    const put = (kind, gx, gy, l, dir) => {
        if (Builds.has(match, kind, gx, gy, l, dir, B0)) return false;
        if (!Builds.place(match, p, kind, gx, gy, l, dir, mat, B0, now)) return false;
        B.placed = true; B.at = now + 90 + (1 - L) * 260 + rnd() * 60;
        return true;
    };
    const roofed = (gx, gy) => ['floor', 'cone', 'ramp'].some(k => Builds.has(match, k, gx, gy, lvl + 1, 0, B0));
    // La pared de en medio primero (es la que edita), luego los lados por los que le pueden entrar
    if (put('wall', pgx, pgy, lvl, toE)) return here;
    for (const dd of [1, 3]) if (put('wall', pgx, pgy, lvl, (toE + dd) % 4)) return here;
    if (!roofed(pgx, pgy) && put(L > 0.5 ? 'cone' : 'floor', pgx, pgy, lvl + 1, 0)) return here;
    if (put('wall', pgx, pgy, lvl, (toE + 2) % 4)) return here;
    if (B.play === 'TRAMPA' && adj) {
        for (const dd of [1, 3, 2]) if (put('wall', egx, egy, lvl, (fromE + dd) % 4)) return here;
        if (!roofed(egx, egy) && put('cone', egx, egy, lvl + 1, 0)) return here;
        B.trapped = true; B.playT = Math.min(B.playT, now + 200);   // (encerrado: ahora, a por él)
    }
    return here;
}
