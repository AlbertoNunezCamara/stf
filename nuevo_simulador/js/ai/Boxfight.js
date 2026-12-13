// Boxfight de los bots buenos: cuando tienen al rival encima (y saben construir), se ponen en
// la casilla de al lado, levantan su caja con la pared compartida, le encierran (paredes en sus
// otros lados y cono encima para que no coja altura) y pelean asomándose con ediciones de su
// pared (Edits.peek lo hace solo: Match lo llama cuando su pieza tapa el disparo).
// Los malos casi nunca lo intentan; los pros lo hacen rápido y casi siempre.
import * as Builds from '../Builds.js';
import { World } from '../World.js';
import * as LowHp from './LowHp.js';
import * as Phase from './Phase.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const rnd = Math.random;
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
const proOf = (p, k) => Math.pow(Builds.rawStat(p, k), 3);   // (gradual, como Brain.pro)
const dirOf = (dx, dy) => Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 1 : 3) : (dy > 0 ? 2 : 0);
const centre = (gx, gy) => ({ x: (gx + 0.5) * Builds.TILE, y: (gy + 0.5) * Builds.TILE });

// Nivel de boxfight 0..1: construcción sobre todo, y saber leer la pelea
export function level(p) {
    const s = Builds.stat(p, 'build') * 0.7 + Builds.stat(p, 'fightPick') * 0.3;
    return clamp((s - 0.72) / 0.26) * 0.7 + proOf(p, 'build') * 0.3;
}

const IN_FIGHT = { FIGHT: 1, THIRD: 1, CHASE: 1 };

// Devuelve el punto al que moverse (o null si no está en boxfight)
export function tick(match, p, b, now) {
    if (!World.ready || p.isHuman || !p.materials) return null;
    const g = b.goal;
    const e = g && IN_FIGHT[g.type] ? g.target : null;
    const bf = p._bf;
    const label = (t) => { p.buildAction = t; p.buildActionAt = now; };
    const stop = () => { p._bf = null; return null; };
    if (!e || !e.alive || e.isKnocked || e.pendingDeath || p.isKnocked || p.isShockwaving || p._mantle) return stop();
    const d = Math.hypot(e.x - p.x, e.y - p.y);
    const pz = zOf(p), ez = zOf(e);
    if (d > 2.6 || Math.abs(pz - ez) > 2.5 || p.inStorm) return stop();
    // Dentro de un edificio o en el agua no hay boxfight que valga (la IA no entra / no construye ahí)
    if (World.isIndoor(e.x, e.y) || World.isIndoor(p.x, p.y) || World.isWater(e.x, e.y) || World.isWater(p.x, p.y)) return stop();
    if ((p.totalMaterials || 0) < 30) return stop();
    const L = level(p);
    if (!bf || bf.target !== e || now > bf.until) {
        // ¿Entra en boxfight? Se decide cada poco (no cada tick) y según su nivel
        if (now < (p._bfCheck || 0)) return null;
        p._bfCheck = now + 450;
        const agr = Builds.stat(p, 'aggression');
        if (L <= 0 || rnd() > L * 0.85 + agr * 0.1) return null;
        if (LowHp.risky(p, e)) return null;          // con poca vida no se mete en un boxfight
        p._bf = { target: e, until: now + 7000, at: 0, t0: now };
        if (p.brain) p.brain.lastBf = now;
        label('Boxfight');
    }
    const B = p._bf;
    const B0 = Builds.gridBase(match, p.x, p.y, pz);
    const lvl = Builds.bodyLvl(pz, B0);
    const pgx = Builds.tileOf(p.x), pgy = Builds.tileOf(p.y);
    const egx = Builds.tileOf(e.x), egy = Builds.tileOf(e.y);
    const tdx = pgx - egx, tdy = pgy - egy;
    // 1) Colocarse en la casilla pegada a la suya (no en diagonal, ni en la misma)
    const adj = Math.abs(tdx) + Math.abs(tdy) === 1;
    if (!adj) {
        // No llega a ponerse al lado en un rato (algo en medio, el rival se mueve mucho): lo deja
        if (now - B.t0 > 2500 && !B.placed) { p._bfCheck = now + 4000; return stop(); }
        // Ya tenía su caja y el rival se ha movido: no se queda empujando sus paredes; lo deja
        // (sigue la pelea normal: editará una puerta si tiene que salir)
        if (B.placed) {
            if (!B.lostAt) B.lostAt = now;
            if (now - B.lostAt > 900) { p._bfCheck = now + 2500; return stop(); }
        }
        const side = dirOf(p.x - e.x, p.y - e.y);
        const [sx, sy] = Builds.DIRS[side];
        const c = centre(egx + sx, egy + sy);
        if (!World.isWalkable(c.x, c.y) || World.isWater(c.x, c.y)) { p._bfCheck = now + 3000; return stop(); }
        return c;
    }
    B.lostAt = 0;
    // 2) Piezas, una cada poco (los pros casi sin pausa)
    if (now < B.at) return centre(pgx, pgy);
    const toE = dirOf(-tdx, -tdy);          // lado de mi casilla que da a la suya
    const fromE = (toE + 2) % 4;            // ese mismo lado visto desde su casilla
    const mat = Builds.pickMat(p, 'fight', Phase.stage(match));
    if (!mat) return stop();
    const gap = () => { B.at = now + 90 + (1 - L) * 260 + rnd() * 60; };
    const put = (kind, gx, gy, l, dir, text) => {
        if (Builds.has(match, kind, gx, gy, l, dir, B0)) return false;
        if (!Builds.place(match, p, kind, gx, gy, l, dir, mat, B0, now)) return false;
        label(text); B.placed = true; gap(); return true;
    };
    // Pared compartida primero (es la que edita para asomarse), luego su caja y luego encerrarle
    if (put('wall', pgx, pgy, lvl, toE, 'Boxfight: pared delante')) return centre(pgx, pgy);
    for (const dd of [1, 3, 2]) if (put('wall', pgx, pgy, lvl, (toE + dd) % 4, 'Boxfight: su caja')) return centre(pgx, pgy);
    const roofed = (gx, gy) => ['floor', 'cone', 'ramp'].some(k => Builds.has(match, k, gx, gy, lvl + 1, 0, B0));
    if (!roofed(pgx, pgy) && put('floor', pgx, pgy, lvl + 1, 0, 'Boxfight: techo')) return centre(pgx, pgy);
    if (L > 0.35) {
        for (const dd of [1, 3, 2]) if (put('wall', egx, egy, lvl, (fromE + dd) % 4, 'Le encierra')) return centre(pgx, pgy);
        if (!roofed(egx, egy) && put('cone', egx, egy, lvl + 1, 0, 'Cono encima del rival')) return centre(pgx, pgy);
    }
    return centre(pgx, pgy);
}
