// Respuestas a las construcciones del rival (igual contra bots que contra el jugador):
//  · Rampeando hacia arriba (o subido en una rampa por encima de él): le rompe la rampa por
//    abajo para que se caiga; primero la pieza que pisa, si la ve.
//  · El conjunto lo deciden su lectura de la pelea y su construcción (los buenos casi siempre).
// Las paredes de una caja las rompe Match.shootBuild cuando la pieza tapa el disparo (modo
// 'commit'), y el empujón con escopeta lo decide Brain.fightMove (rush contra el encajado).
import * as Builds from '../Builds.js';
import { World } from '../World.js';
import { rangeOf } from './Range.js';
import { BODY } from '../ballistics.js';

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const rnd = Math.random;
const zOf = (p) => typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);

// Pieza (rampa o suelo) sobre la que está "e", o null si pisa el terreno
function pieceUnder(match, e) {
    const ez = zOf(e);
    if (ez < World.heightAt(e.x, e.y) + 1) return null;
    const gx = Builds.tileOf(e.x), gy = Builds.tileOf(e.y);
    let best = null, bz = -Infinity;
    for (const q of match.builds || []) {
        if (q.gx !== gx || q.gy !== gy || q.kind === 'wall' || q.static || q.hp <= 0) continue;
        const b = Builds.bottomOf(q);
        if (b <= ez + 0.3 && b > bz) { bz = b; best = q; }
    }
    return best;
}

// true = este tick dispara a una pieza (Brain no le pone objetivo de disparo)
export function tick(match, p, b, e, now) {
    if (!World.ready || p.isHuman || !e || !e.alive || e.isKnocked) return false;
    const d = Math.hypot(e.x - p.x, e.y - p.y);
    if (d > rangeOf('RIFLE') * 0.8) return false;
    const pz = zOf(p), ez = zOf(e);
    const q = pieceUnder(match, e);
    if (!q || q.kind !== 'ramp' || ez < pz + 1.2) { if (p._rampBreak) p._rampBreak = null; return false; }
    // ¿Lo intenta? Se decide una vez por rampa
    let R = p._rampBreak;
    if (!R || R.q !== q) {
        const s = Builds.stat(p, 'fightPick') * 0.5 + Builds.stat(p, 'build') * 0.5;
        const climbing = Math.hypot(e.vx || 0, e.vy || 0) > 0.01;
        R = p._rampBreak = { q, yes: rnd() < clamp((s - 0.45) * 1.6) * (climbing ? 1 : 0.6) };
        if (R.yes) { p.buildAction = 'Le rompe la rampa'; p.buildActionAt = now; }
    }
    if (!R.yes) return false;
    // ¿La ve? (algo suyo o del mapa en medio: no)
    const c = Builds.pieceCenter(q);
    const az = pz + BODY.eye;
    const h = Builds.segmentHit(match, p.x, p.y, az, c.x, c.y, c.z, now);
    if (h && h.piece !== q) return false;
    if (Builds.mapHit(p.x, p.y, az, c.x, c.y, c.z)) return false;
    if (!World.hasLineOfSight(p.x, p.y, c.x, c.y)) return false;
    match.shootBuild(p, q, now);
    return true;
}
