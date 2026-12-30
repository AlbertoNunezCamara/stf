// Mundo "físico" para la IA: el mismo terreno, edificios, árboles y rocas que dibuja la vista 3D,
// convertidos en una rejilla de 2 m que la simulación consulta para ver (línea de visión),
// moverse (caminos A* que rodean obstáculos) y cubrirse.
//
// Se genera una vez en segundo plano (initWorld). Mientras no está listo (o si falla la carga de
// Three.js), World.ready es false y la simulación usa su lógica 2D de siempre.
//
// Coordenadas: las de la simulación (mapa 0-100). Alturas: metros del mundo 3D.

import { buildShots, buildMesh, shotHit, shotBlocked } from './ShotLine.js';

const N = 400;              // celdas por lado
const CELL = 100 / N;       // 0.25 unidades de mapa = 2 m
const S = 8;                // metros por unidad de mapa (igual que Terrain3D)
const HALF = 50 * S;
const ICE_STEEP = 1.3;      // pendiente (52°) desde la que la pared de un bloque de hielo no se sube andando
const STEP_UP_MAX = 2.4;    // subida máxima entre celdas vecinas (m); más es un acantilado
const PATH_BUDGET = 6;      // búsquedas A* por tick de partida
const ICE_REACH = 4.2, ICE_GRAB = [0.12, 0.2, 0.28, 0.36, 0.44];   // agarrarse al canto del hielo: hasta qué altura (m) y desde dónde
const iceMasks = new WeakMap();   // World.ice -> pasos cortados por el hielo (iceMask); fuera de World: no se copia a los hilos
const MAX_EXPANSIONS = 30000;
const DI = [1, -1, 0, 0, 1, 1, -1, -1], DJ = [0, 0, 1, -1, 1, -1, 1, -1];   // vecinas de una celda (las cuatro últimas, en diagonal)

const clampI = (v) => v < 0 ? 0 : v >= N ? N - 1 : v;
const cellX = (mx) => clampI(Math.floor(mx / CELL));
const idxOf = (mx, my) => cellX(my) * N + cellX(mx);
// Piezas junto a las que va un sitio de cofre aunque estén al aire libre (World.openSlots)
const OPEN_CHEST = new Set(['meteorito', 'researchDome', 'siteTrailer', 'fieldLab', 'scaffoldTower', 'generator',
    'shipContainer', 'shipContainerOpen', 'shipContainerThru', 'gantry', 'forklift', 'plane', 'fuelTank', 'raceCar',
    'carStack', 'carCubes', 'crane', 'crusher', 'truck', 'caravan', 'treeFort', 'boat', 'driveInScreen', 'runeStone',
    'campfire', 'deck', 'bigTomato', 'bigChurro']);
const centerOf = (i) => (i + 0.5) * CELL;

export const World = {
    ready: false,
    budget: PATH_BUDGET,

    // --- Consultas básicas ---
    heightAt(mx, my) { return this._groundAt(mx, my); },
    // ¿Hay tierra, río o lago justo debajo? (fuera del mapa o sobre el mar, no: no se salta del autocar)
    dropAt(mx, my) { return mx > 1 && mx < 99 && my > 1 && my < 99 && !(this.sea && this.sea[idxOf(mx, my)]); },
    isWater(mx, my) { return this.water[idxOf(mx, my)] > 0; },
    // ¿Dentro de un edificio con interior? (bloqueadas en la rejilla: los bots entran por las
    // puertas con el grafo de cada edificio, ver _steerIndoor)
    isIndoor(mx, my) {
        if (!this.indoor || mx < 0 || my < 0 || mx > 100 || my > 100) return false;
        return this.indoor[idxOf(mx, my)] > 0;
    },
    isWalkable(mx, my) {
        if (mx < 0 || my < 0 || mx > 100 || my > 100) return false;
        const k = idxOf(mx, my);
        return !this.blocked[k] && this.water[k] !== 2;
    },

    // Paredes de los bloques de hielo: por ellas no se sube andando (bajar, sí). z: altura de los pies
    iceSlope(mx, my) {   // hacia dónde cae el suelo y cuánto (0 = no es pared): { x, y, s }
        if (!this.ice || mx < 0.1 || my < 0.1 || mx > 99.9 || my > 99.9 || !this.ice[idxOf(mx, my)]) return null;
        const e = 0.06, x = (this._groundAt(mx - e, my) - this._groundAt(mx + e, my)) / (2 * e * S), y = (this._groundAt(mx, my - e) - this._groundAt(mx, my + e)) / (2 * e * S), s = Math.hypot(x, y);
        return s > ICE_STEEP ? { x: x / s, y: y / s, s } : null;
    },
    iceStep(x0, y0, x1, y1, z) {
        if (!this.ice || !(this.ice[idxOf(x1, y1)] || this.ice[idxOf(x0, y0)])) return false;
        const g1 = this._groundAt(x1, y1), d = Math.hypot(x1 - x0, y1 - y0) * S;
        if (g1 < z + 0.05 || d < 1e-6) return false;
        return (g1 - Math.min(z, this._groundAt(x0, y0))) / d > ICE_STEEP * 0.6 && !!this.iceSlope(x1, y1);
    },
    // ¿Corta el paso una pared de hielo yendo recto de A a B? (a pasos de andar)
    iceCut(ax, ay, bx, by) {
        const n = Math.ceil(Math.hypot(bx - ax, by - ay) / 0.022) || 1;   // (fino: una pared de un palmo también para)
        let x = ax, y = ay;
        for (let s = 1; s <= n; s++) {
            const nx = ax + (bx - ax) * s / n, ny = ay + (by - ay) * s / n;
            if (this.iceStep(x, y, nx, ny, this._groundAt(x, y))) return true;
            x = nx; y = ny;
        }
        return false;
    },
    // ¿Se sube de una celda a otra agarrándose al canto del hielo? (con las medidas del jugador: Human.js, findIceEdge)
    iceGrab(i, j, ni, nj) {
        if (ni < 2 || nj < 2 || ni >= N - 2 || nj >= N - 2 || this.blocked[nj * N + ni] || this.water[nj * N + ni] === 2) return false;
        const x = centerOf(i), y = centerOf(j), L = Math.hypot(ni - i, nj - j) * CELL, ux = (centerOf(ni) - x) / L, uy = (centerOf(nj) - y) / L, z = this._groundAt(x, y);
        for (const d of ICE_GRAB) {
            const a = x + ux * d, b = y + uy * d, top = this._groundAt(a, b);
            if (top > z + ICE_REACH) return false;
            if (idxOf(a, b) !== nj * N + ni || top < z + 0.6 || this.iceSlope(a, b) || !this.iceSlope(x + ux * d / 2, y + uy * d / 2)) continue;
            return !this.iceCut(a, b, centerOf(ni), centerOf(nj));
        }
        return false;
    },
    // Para los caminos de los bots, desde la celda k: a cuáles de sus 8 vecinas no se pasa por el hielo (bits 0-7) y a
    // cuáles se sube agarrándose al canto (8-15; 16-19, dos celdas más allá). Se calcula la primera vez que se pide
    iceMask(k) {
        let M = iceMasks.get(this.ice);
        if (!M) iceMasks.set(this.ice, M = new Int32Array(N * N).fill(-1));
        if (M[k] >= 0) return M[k];
        const i = k % N, j = (k / N) | 0;
        let m = 0;
        for (let d = 0; d < 8; d++) {
            const ni = i + DI[d], nj = j + DJ[d];
            if (ni >= 0 && nj >= 0 && ni < N && nj < N && (this.ice[k] || this.ice[nj * N + ni]) && this.iceCut(centerOf(i), centerOf(j), centerOf(ni), centerOf(nj))) m |= 1 << d;
        }
        if (m & 255) for (let d = 0; d < 8; d++) {
            if (!(m & 1 << d)) continue;
            if (this.iceGrab(i, j, i + DI[d], j + DJ[d])) m |= 256 << d;
            else if (d < 4 && this.iceGrab(i, j, i + 2 * DI[d], j + 2 * DJ[d])) m |= 65536 << d;
        }
        return M[k] = m;
    },

    // Piezas de contenedor que tocan (mx, my) con un margen r (unidades de mapa, hasta 0,05)
    _thinHits(mx, my, r = 0, list = this.thinGrid && this.thinGrid.get(Math.floor(mx) + ',' + Math.floor(my))) {
        const out = [];
        if (list) for (const t of list) {
            if (t.ob.alive === false || t.ob.hp <= 0) continue;
            const dx = mx - t.x, dy = my - t.y;
            const u = dx * t.c - dy * t.s, v = dx * t.s + dy * t.c;   // (a los ejes de la pieza)
            if (Math.abs(u) <= t.hx + r && Math.abs(v) <= t.hy + r) out.push(t);
        }
        return out;
    },
    // ¿Dentro (en planta) de un contenedor que sigue en pie?
    thinAt(mx, my) { return this._thinHits(mx, my).length > 0; },
    // Lo más alto que se pisa ahí (suelo, techo) sin pasar de zRef + 0,6
    thinSurfaceAt(mx, my, zRef = Infinity) {
        let best = -Infinity;
        for (const t of this._thinHits(mx, my)) if (t.hi <= zRef + 0.6 && t.hi > best) best = t.hi;
        return best;
    },
    // Lo más bajo por encima de la cabeza (techo del contenedor) para unos pies en z
    thinCeilingAt(mx, my, z) {
        let best = Infinity;
        for (const t of this._thinHits(mx, my)) if (t.lo >= z + 0.5 && t.lo < best) best = t.lo;
        return best;
    },
    // ¿Pasar de (x0, y0) a (x1, y1) con los pies en z mete el cuerpo en un contenedor? (si ya lo toca, puede salir o rozarlo, pero no adentrarse más)
    // (tall: lo que mide el cuerpo; agachado, menos: Human.stepMove)
    thinBlocked(x0, y0, x1, y1, z, tall = 2.2) {
        // (y las hojas de las puertas abiertas: World.doorThin, de Towns3D)
        const R = 0.045;   // (0,35 m: dentro caben, entre las paredes)
        const wall = (t) => t.lo < z + tall && t.hi > z + 0.5;
        const out = (t, x, y) => { const dx = x - t.x, dy = y - t.y; return Math.max(Math.abs(dx * t.c - dy * t.s) - t.hx, Math.abs(dx * t.s + dy * t.c) - t.hy); };
        const deeper = (t) => wall(t) && out(t, x1, y1) < Math.min(R, out(t, x0, y0)) - 1e-6;
        return this._thinHits(x1, y1, R).some(deeper) || (this.doorThin && this.doorThin.length ? this._thinHits(x1, y1, R, this.doorThin).some(deeper) : false);
    },
    // Trepando a lo alto (top) de un contenedor: ¿cabe el cuerpo al pasar de (x0, y0) a (x1, y1)?
    thinFits(x0, y0, x1, y1, top, tall) {
        const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / 0.015));
        for (let i = 0; i <= n; i++) if (this._thinHits(x0 + (x1 - x0) * i / n, y0 + (y1 - y0) * i / n, 0.01).some(t => t.lo < top + tall && t.hi > top + 0.3)) return false;
        return true;
    },

    // Muebles de los interiores: chocan con su forma (cajas giradas, por casillas de 1 unidad), no con la
    // rejilla de 2 m. Se está encima si los pies ya vienen por arriba; andando no se suben nunca.
    _furnHits(mx, my, r) {
        const out = [];
        if (this.furn && this.isIndoor(mx, my)) for (const t of this.furn.get(Math.floor(mx) + ',' + Math.floor(my)) || []) {
            if (!t.ob.alive) continue;
            const dx = mx - t.x, dy = my - t.y, u = dx * t.c - dy * t.s, v = dx * t.s + dy * t.c;
            if (Math.abs(u) <= t.hx + r && Math.abs(v) <= t.hy + r) out.push(t);
        }
        return out;
    },
    furnSurfaceAt(mx, my, zRef = Infinity) {
        let best = -Infinity;
        for (const t of this._furnHits(mx, my, 0.02)) if (t.hi <= zRef + 1.3 && t.hi > best) best = t.hi;   // (como el resto de objetos; de lado los para furnBlocked)
        return best;
    },
    // ¿Hay un mueble por encima que no deja ponerse de pie?
    furnOver(mx, my, z, tall) { return this._furnHits(mx, my, 0.03).some(t => t.lo > z + 0.5 && t.lo < z + tall); },
    furnBlocked(x0, y0, x1, y1, z, tall = 2.2) {
        const R = 0.04, wall = (t) => t.lo < z + tall && t.hi > z + 0.25;   // (0,32 m de cuerpo)
        const now = this._furnHits(x1, y1, R).filter(wall);
        if (!now.length) return false;
        // (si ya lo tocaba, puede salir o rozarlo, pero no adentrarse más)
        const out = (t, x, y) => { const dx = x - t.x, dy = y - t.y; return Math.max(Math.abs(dx * t.c - dy * t.s) - t.hx, Math.abs(dx * t.s + dy * t.c) - t.hy); };
        return now.some(t => out(t, x1, y1) < Math.min(R, out(t, x0, y0)) - 1e-6);
    },

    // Árboles (tronco redondo) y rocas (su forma de verdad, en una rejilla de alturas): W.veg, por casillas de 1 unidad
    _vegNear(mx, my) { return (this.veg && this.veg.get(Math.floor(mx) + ',' + Math.floor(my))) || NONE; },
    // Lo alto de las rocas en (mx, my), o -Infinity
    rockTop(mx, my) {
        let best = -Infinity;
        for (const t of this._vegNear(mx, my)) if (t.h && t.ob.alive) best = Math.max(best, rockAt(t, mx, my));
        return best;
    },
    // ¿La casilla solo está cortada por rocas, contenedores o muros de patio? (el jugador choca con su forma, no con la rejilla de 2 m)
    shapeOnly(mx, my) {
        if (!this.rockCells || mx < 0 || my < 0 || mx > 100 || my > 100) return false;
        const k = idxOf(mx, my);
        return !this._base.blocked[k] && this.water[k] !== 2
            && !(this.cellObjs.get(k) || []).some(c => c.blk && this.objects[c.obj].alive && !this.objects[c.obj].thin && this.objects[c.obj].kind !== 'rock');
    },
    // Lo más alto de las rocas alrededor del cuerpo (0,28 m)
    _rockRing(mx, my) {
        let h = this.rockTop(mx, my);
        if (this._vegNear(mx, my) !== NONE) for (const [a, b] of RING) h = Math.max(h, this.rockTop(mx + a, my + b));
        return h;
    },
    // ¿Pasar de (x0, y0) a (x1, y1) con los pies en z es meterse en un tronco o en una roca? (salir, siempre se puede;
    // a las rocas se sube andando si no son muy empinadas)
    vegBlocked(x0, y0, x1, y1, z) {
        const near = this._vegNear(x1, y1);
        if (near === NONE) return false;
        let rock = false;
        for (const t of near) {
            if (!t.ob.alive) continue;
            if (t.h) { rock = true; continue; }
            const d = Math.hypot(x1 - t.x, y1 - t.y);
            if (d < t.r + TRUNK_R && z < t.hi && z > t.lo - 2 && d < Math.hypot(x0 - t.x, y0 - t.y) - 1e-7) return true;
        }
        if (!rock) return false;
        const h = this._rockRing(x1, y1);
        return h > z + ROCK_STEP && h > this._rockRing(x0, y0) + 1e-4;
    },
    // Los bots van por la rejilla: si rozan un tronco o una roca se les saca a su borde (rodeándolo). null si no toca nada
    vegPush(x, y, z) {
        const near = this._vegNear(x, y);
        for (const t of near) {
            if (!t.ob.alive || t.h) continue;
            const dx = x - t.x, dy = y - t.y, d = Math.hypot(dx, dy), R = t.r + TRUNK_R;
            if (d >= R || z >= t.hi || z <= t.lo - 2) continue;
            const a = (d > 1e-6 ? Math.atan2(dy, dx) : 0) + 0.3 * (1 - d / R), q = R + 0.002;   // (un poco de lado: si va de frente, lo rodea)
            return [t.x + Math.cos(a) * q, t.y + Math.sin(a) * q];
        }
        if (near === NONE || this._rockRing(x, y) <= z + ROCK_STEP) return null;
        for (const t of near) {
            if (!t.h || !t.ob.alive || !(rockAt(t, x, y) > -Infinity || Math.hypot(x - t.x, y - t.y) < t.r + 0.05)) continue;
            const a = Math.atan2(y - t.y, x - t.x);
            for (let s = 0.02; s < 0.6; s += 0.02) for (const b of [0, 0.5, -0.5]) {
                const nx = x + Math.cos(a + b) * s, ny = y + Math.sin(a + b) * s;
                if (this._rockRing(nx, ny) <= z + ROCK_STEP) { const m = Math.min(1, 0.07 / s); return [x + (nx - x) * m, y + (ny - y) * m]; }
            }
        }
        return null;
    },

    // Altura de la superficie de un objeto sólido o roca en (mx, my) si zRef está cerca o encima
    solidSurfaceAt(mx, my, zRef) {
        if (!this.ready || mx < 0 || my < 0 || mx > 100 || my > 100) return -Infinity;
        if (this.thinAt(mx, my)) return this.thinSurfaceAt(mx, my, typeof zRef === 'number' ? zRef : Infinity);
        const k = idxOf(mx, my);
        const rock = this.rockTop(mx, my);
        if (rock > this._groundAt(mx, my) + 0.05 && (typeof zRef !== 'number' || zRef >= rock - 1.3)) return rock;
        // Tejados a dos aguas: la altura exacta del faldón (en la rejilla solo cabe la de la cumbrera)
        const rl = this.roofCells && this.roofCells.get(k);
        let best = -Infinity;
        if (rl) for (const ob of rl) {
            if (!ob.alive) continue;
            const h = roofHeight(ob.roof, mx, my);
            // (macizo: dentro del prisma o poco por debajo del alero también sube a la superficie, para no
            // colarse al caer rápido; desde la planta de arriba de la casa no se llega)
            if (h > best && (typeof zRef !== 'number' || zRef >= Math.min(h - 1.3, ob.roof.y - 2.4))) best = h;
        }
        if (best > -Infinity) return best;
        let hi = this.solidHi[k];
        if (this.rockCells[k] || this.thinCells[k] || (rl && rl.some(ob => ob.alive))) {
            // Bajo el alero (porche, escalones...): lo que hay sin contar el tejado (ni rocas ni contenedores: con su forma)
            hi = this._base.solidHi[k];
            for (const c of this.cellObjs.get(k) || []) {
                const ob = this.objects[c.obj];
                if (ob.alive && !ob.roof && !ob.thin && ob.kind !== 'rock' && c.hi != null && c.hi > hi) hi = c.hi;
            }
        }
        if (hi > -1e8 && (!this.indoor || !this.indoor[k])) {
            const g = this._groundAt(mx, my);
            if (hi > g + 0.3) {
                if (typeof zRef !== 'number' || zRef >= hi - 1.3) return hi;
            }
        }
        return -Infinity;
    },

    beginTick() { this.budget = PATH_BUDGET; },

    // ¿Puede A ver a B? (ojos a eyeA/eyeB metros sobre el suelo). Lo que para una bala tapa del todo
    // (con su forma: ShotLine.js); las copas de los árboles van "acumulando" opacidad.
    // Arbusto grande en pie en el que está metido alguien con los pies en z (sin z: en el suelo), o null
    bushOf(mx, my, z) {
        const ob = this.bushAt && mx >= 0 && my >= 0 && mx <= 100 && my <= 100 && this.bushAt[idxOf(mx, my)] ? this.bushes[this.bushAt[idxOf(mx, my)] - 1] : null;
        return ob && ob.alive && Math.hypot(mx - ob.x, my - ob.y) * S < ob.r && (typeof z !== 'number' || z < ob.g + 0.9) ? ob : null;
    },
    // Al que está dentro de un arbusto no se le ve desde fuera, salvo a menos de 1,5 m; él sí ve lo de fuera. known: se sabe que está
    // (acaba de disparar: Match.sightBetween)
    hasLineOfSight(ax, ay, bx, by, eyeA = 1.52, eyeB = 1.24, known = false) {
        const za = this._groundAt(ax, ay) + eyeA, zb = this._groundAt(bx, by) + eyeB;
        const dist = Math.hypot(bx - ax, by - ay);
        const steps = Math.ceil(dist / (CELL * 0.5));
        if (steps < 2) return true;
        const k0 = idxOf(ax, ay), k1 = idxOf(bx, by);
        const inA = this.bushOf(ax, ay, this._groundAt(ax, ay) + eyeA - 1.52), inB = this.bushOf(bx, by, this._groundAt(bx, by) + eyeB - 1.24), bush = this.bushAt;
        if (inB && inB !== inA && !known && dist > 0.19) return false;
        const ground = this.ground, canopy = this.canopy, high = this.canopyHi, low = this.canopyLo;
        let foliage = 0;
        for (let s = 1; s < steps; s++) {
            const t = s / steps;
            const k = idxOf(ax + (bx - ax) * t, ay + (by - ay) * t);
            if (k === k0 || k === k1) continue;
            const z = za + (zb - za) * t;
            if (ground[k] > z + 1.5) return false;   // (una loma de sobra: no hace falta mirar más fino)
            if (bush && bush[k]) {   // (un arbusto en medio tapa del todo)
                const q = this.bushes[bush[k] - 1];
                if (q !== inA && q !== inB && q.alive && z < q.top - 0.25 && Math.hypot(ax + (bx - ax) * t - q.x, ay + (by - ay) * t - q.y) * S < q.r * 0.85) return false;
            }
            if (canopy[k] > 0 && high[k] > z && low[k] < z) {
                // dos muestras por celda: ~4 celdas de bosque cerrado (8 m) tapan del todo,
                // un bosque normal deja ver entre los troncos a 15-25 m
                foliage += canopy[k] * 0.12;
                if (foliage >= 1) return false;
            }
        }
        return !shotBlocked(this, ax, ay, za, bx, by, zb);
    },

    // ¿Tiene el defensor el cuerpo tapado (le asoma solo la cabeza) por algo entre él y el atacante?
    bodyCovered(def, att) {
        const z = (p) => typeof p.z === 'number' ? p.z : this._groundAt(p.x, p.y);
        return shotBlocked(this, att.x, att.y, z(att) + 1.52, def.x, def.y, z(def) + 0.76);
    },

    // ¿Se puede ir andando en línea recta de A a B? (sin muros, mar ni acantilados hacia arriba)
    // safe: tampoco vale tirarse por un sitio que haga daño (Match.fallDamage, desde 12 m)
    walkLine(ax, ay, bx, by, safe = false) {
        const dist = Math.hypot(bx - ax, by - ay);
        const steps = Math.ceil(dist / (CELL * 0.5));
        const blocked = this.blocked, water = this.water, ground = this.ground, ice = this.ice;
        let prev = idxOf(ax, ay), top = ground[prev], iceAt = ice && ice[prev] ? 0 : -1;   // (iceAt: desde dónde lleva pisando hielo)
        for (let s = 1; s <= steps; s++) {
            const t = s / steps;
            const k = idxOf(ax + (bx - ax) * t, ay + (by - ay) * t);
            if (k === prev) continue;
            if (blocked[k] || water[k] === 2) return false;
            if (ground[k] - ground[prev] > STEP_UP_MAX) return false;
            if (ground[prev] - ground[k] < 1.4) top = ground[k];             // (bajando a pie; si no, va cayendo)
            else if (safe && top - ground[k] >= 11.5) return false;
            if (ice) {
                const on = ice[k] || ice[prev];
                if (on && iceAt < 0) iceAt = s - 1;
                if (iceAt >= 0 && (!on || s === steps)) {
                    if (this.iceCut(ax + (bx - ax) * iceAt / steps, ay + (by - ay) * iceAt / steps, ax + (bx - ax) * t, ay + (by - ay) * t)) return false;
                    iceAt = -1;
                }
            }
            prev = k;
        }
        return !(iceAt >= 0 && this.iceCut(ax + (bx - ax) * iceAt / steps, ay + (by - ay) * iceAt / steps, bx, by));
    },

    nearestWalkable(mx, my, maxR = 4, accept = null) {
        if (this.isWalkable(mx, my) && (!accept || accept(mx, my))) return { x: mx, y: my };
        const ci = cellX(mx), cj = cellX(my), R = Math.ceil(maxR / CELL);
        for (let r = 1; r <= R; r++) {
            let best = null, bestD = Infinity;
            for (let j = cj - r; j <= cj + r; j++) {
                for (let i = ci - r; i <= ci + r; i++) {
                    if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== r || i < 0 || j < 0 || i >= N || j >= N) continue;
                    const k = j * N + i;
                    if (this.blocked[k] || this.water[k] === 2) continue;
                    const x = centerOf(i), y = centerOf(j);
                    if (accept && !accept(x, y)) continue;
                    const d = (x - mx) ** 2 + (y - my) ** 2;
                    if (d < bestD) { bestD = d; best = { x, y }; }
                }
            }
            if (best) return best;
        }
        return null;
    },

    // Sitio para un cofre: suelo libre, preferentemente pegado a un edificio (en la puerta)
    placeChest(mx, my, inside) {
        const ci = cellX(mx), cj = cellX(my), R = Math.ceil(2.5 / CELL);
        let best = null, bestD = Infinity;
        for (let j = cj - R; j <= cj + R; j++) {
            for (let i = ci - R; i <= ci + R; i++) {
                if (i < 0 || j < 0 || i >= N || j >= N) continue;
                const k = j * N + i;
                if (this.cover[k] !== 1 || this.water[k]) continue;
                const x = centerOf(i), y = centerOf(j);
                if (inside && !inside(x, y)) continue;
                const d = (x - mx) ** 2 + (y - my) ** 2;
                if (d < bestD) { bestD = d; best = { x, y }; }
            }
        }
        return best || this.nearestWalkable(mx, my, 3, inside) || this.nearestWalkable(mx, my, 6);
    },

    // Mejor cobertura cercana frente a una amenaza: celda transitable junto a algo sólido desde la
    // que la amenaza NO ve al jugador. inZone(x, y) filtra sitios fuera de la zona segura.
    findCover(px, py, tx, ty, radius = 4, inZone = null) {
        const ci = cellX(px), cj = cellX(py), R = Math.ceil(radius / CELL);
        let best = null, bestScore = Infinity;
        for (let j = cj - R; j <= cj + R; j++) {
            for (let i = ci - R; i <= ci + R; i++) {
                if (i < 0 || j < 0 || i >= N || j >= N) continue;
                const k = j * N + i;
                if (!this.cover[k] || this.blocked[k] || this.water[k] === 2) continue;
                const x = centerOf(i), y = centerOf(j);
                const d = Math.hypot(x - px, y - py);
                if (d > radius) continue;
                // Preferir lo cercano, la cobertura dura y no acercarse a la amenaza
                const toward = Math.hypot(x - tx, y - ty) < Math.hypot(px - tx, py - ty) ? 1.5 : 0;
                const base = d + (this.cover[k] === 2 ? 1.2 : 0) + toward;
                if (base >= bestScore) continue;
                if (inZone && !inZone(x, y)) continue;
                if (this.hasLineOfSight(tx, ty, x, y)) continue;
                // Que no asome nada: hombros, cabeza y piernas también tapados (antes bastaba con el
                // pecho y se quedaban detrás de un coche con medio cuerpo fuera)
                const ex = this.exposure(x, y, tx, ty);
                if (ex >= 3) continue;
                const score = base + ex * 2.5;
                if (score >= bestScore) continue;
                bestScore = score; best = { x, y, exposure: ex };
            }
        }
        // Un arbusto grande también vale: no para las balas, pero dentro no se le ve
        for (const q of this.bushes || []) {
            const d = Math.hypot(q.x - px, q.y - py);
            if (d > radius || !q.alive || Math.hypot(q.x - tx, q.y - ty) * S < q.r + 6) continue;
            const x = q.x + Math.sin(q.x * 91) * 0.12, y = q.y + Math.cos(q.y * 77) * 0.12, score = d + 1.2 + (Math.hypot(x - tx, y - ty) < Math.hypot(px - tx, py - ty) ? 1.5 : 0);
            if (score >= bestScore || !this.isWalkable(x, y) || (inZone && !inZone(x, y))) continue;
            bestScore = score; best = { x, y, exposure: 0, bush: true };
        }
        return best;
    },

    // ¿Cuántas partes del cuerpo de alguien en (x, y) ve (y puede alcanzar de un disparo) un tirador
    // en (tx, ty)? 0 = tapado del todo ... 5 = al descubierto. Solo cuenta lo que para las balas
    // (terreno, muros, rocas, paredes de los edificios); las copas de los árboles no.
    exposure(x, y, tx, ty, eye = 2.1) {
        const d = Math.hypot(x - tx, y - ty) || 1e-6;
        const ox = -(y - ty) / d * 0.45 / S, oy = (x - tx) / d * 0.45 / S;    // 0,45 m a cada lado
        const g = this._groundAt(x, y), za = this._groundAt(tx, ty) + eye;
        let n = 0;
        for (const [sx, sy, h] of [[0, 0, 2.35], [ox, oy, 1.55], [-ox, -oy, 1.55], [0, 0, 1.1], [0, 0, 0.45]]) {
            if (!this.rayBlocked(tx, ty, za, x + sx, y + sy, g + h)) n++;
        }
        return n;
    },

    // ¿Para algo sólido el segmento entre dos puntos (alturas absolutas)? Como hasLineOfSight sin
    // vegetación: es lo que para una bala.
    rayBlocked(ax, ay, za, bx, by, zb) { return shotBlocked(this, ax, ay, za, bx, by, zb); },
    // Lo primero del mapa que toca una bala: { t (0..1), ob, piece } o null
    shotHit(ax, ay, za, bx, by, zb, match = this._curMatch) { return shotHit(this, ax, ay, za, bx, by, zb, false, false, match); },

    // Punto alto transitable cerca (para la ventaja de altura). Devuelve null si no gana ≥ minGain m.
    findHighGround(px, py, radius = 3, minGain = 3, inZone = null) {
        const ci = cellX(px), cj = cellX(py), R = Math.ceil(radius / CELL);
        const h0 = this._groundAt(px, py);
        let best = null, bestH = h0 + minGain;
        for (let j = cj - R; j <= cj + R; j += 2) {
            for (let i = ci - R; i <= ci + R; i += 2) {
                if (i < 0 || j < 0 || i >= N || j >= N) continue;
                const k = j * N + i;
                if (this.blocked[k] || this.water[k] || this.ground[k] <= bestH) continue;
                const x = centerOf(i), y = centerOf(j);
                if (Math.hypot(x - px, y - py) > radius) continue;
                if (inZone && !inZone(x, y)) continue;
                bestH = this.ground[k]; best = { x, y, h: bestH };
            }
        }
        return best;
    },

    // Lo más cercano que se puede picar (árbol, roca, coche, pared...). want: 'wood'|'stone'|'metal'|null.
    // Devuelve el punto libre junto al recurso donde ponerse a picar.
    nearestResource(px, py, radius = 3, want = null) {
        const ci = cellX(px), cj = cellX(py), R = Math.ceil(radius / CELL);
        const wantCode = want ? RESOURCE_MAT.indexOf(want) : 0;
        let best = null, bestScore = Infinity;
        for (let j = Math.max(1, cj - R); j <= Math.min(N - 2, cj + R); j++) {
            for (let i = Math.max(1, ci - R); i <= Math.min(N - 2, ci + R); i++) {
                const k = j * N + i, r = this.res[k];
                if (!r) continue;
                const x = centerOf(i), y = centerOf(j);
                const d = Math.hypot(x - px, y - py);
                const score = d + (wantCode && r !== wantCode ? 2.5 : 0);
                if (score >= bestScore || d > radius) continue;
                // Sitio libre pegado al recurso
                let spot = null, sd = Infinity;
                for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
                    const n = k + dj * N + di;
                    if ((!di && !dj) || this.blocked[n] || this.water[n]) continue;
                    const nx = centerOf(i + di), ny = centerOf(j + dj), nd = Math.hypot(nx - px, ny - py);
                    if (nd < sd) { sd = nd; spot = { x: nx, y: ny }; }
                }
                if (!spot) continue;
                bestScore = score;
                best = { x: spot.x, y: spot.y, rx: x, ry: y, mat: RESOURCE_MAT[r] };
            }
        }
        return best;
    },

    resourceAt(px, py) {
        // Material de lo que hay en la celda o pegado a ella
        const ci = cellX(px), cj = cellX(py);
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
            const i = ci + di, j = cj + dj;
            if (i < 0 || j < 0 || i >= N || j >= N) continue;
            const r = this.res[j * N + i];
            if (r) return RESOURCE_MAT[r];
        }
        return null;
    },

    // --- Objetos rompibles (árboles, rocas, coches, vallas, cajas...) ---
    // Cada objeto: { id, kind: 'tree'|'rock'|'prop', name, mat, hp, maxHp, alive, x, y (mapa),
    // g (suelo), top, r (m, tronco de los árboles), items (piezas visuales), cells }.
    // Primer objeto que toca un rayo en metros del mundo (o, d como en Human.castRay), entre t0 y t1
    objectAlong(o, d, t0, t1) {
        if (!this.shots || t1 <= t0) return null;
        const at = (t) => [(o[0] + d[0] * t) / S, (o[2] + d[2] * t) / S, o[1] + d[1] * t];
        const h = shotHit(this, ...at(t0), ...at(t1), false, true);
        return h ? { t: t0 + (t1 - t0) * h.t, obj: h.ob } : null;
    },

    // Objeto vivo más cercano a (mx, my) dentro de r unidades de mapa (para el pico)
    objectNear(mx, my, r = 0.3) {
        if (!this.cellObjs) return null;
        const ci = cellX(mx), cj = cellX(my), R = Math.ceil(r / CELL);
        let best = null, bestD = Infinity;
        for (let j = cj - R; j <= cj + R; j++) for (let i = ci - R; i <= ci + R; i++) {
            if (i < 0 || j < 0 || i >= N || j >= N) continue;
            const list = this.cellObjs.get(j * N + i);
            if (!list) continue;
            const d = Math.hypot(centerOf(i) - mx, centerOf(j) - my);
            if (d > r + CELL || d >= bestD) continue;
            for (const c of list) {
                const ob = this.objects[c.obj];
                // solo lo que está a la altura del cuerpo (las copas no cuentan, el tronco sí)
                if (ob.alive && !ob.fixed && (ob.kind === 'tree' ? c.trunk : c.hi != null)) { best = ob; bestD = d; break; }
            }
        }
        return best;
    },

    // Quita vida a un objeto; al llegar a 0 se rompe (sale de la rejilla y se oculta). Devuelve true si se rompe.
    damageObject(ob, dmg) {
        if (!ob || !ob.alive || ob.fixed || !(dmg > 0)) return false;   // (fixed: indestructible)
        ob.hp -= dmg;
        ob.hitAt = performance.now();
        this.hits.add(ob);
        if (ob.hp > 0) { shakeObject(ob); return false; }
        ob.hp = 0;
        ob.alive = false;
        this.brokenObjects.add(ob);
        this.refreshCells(ob.cells);
        setObjectVisible(ob, false, true);
        this.breaks.push({ x: ob.x, y: ob.y, z: ob.g + Math.min(3, (ob.top - ob.g) / 2), mat: ob.mat, kind: ob.kind, at: ob.hitAt });
        if (this.breaks.length > 30) this.breaks.shift();
        return true;
    },

    // Todo como al principio (al empezar otra partida)
    restoreObjects() {
        if (!this.brokenObjects || !this.brokenObjects.size) return;
        const cells = [];
        for (const ob of this.brokenObjects) {
            ob.alive = true; ob.hp = ob.maxHp;
            setObjectVisible(ob, true, false);
            for (const k of ob.cells) cells.push(k);
        }
        this.brokenObjects.clear();
        this.breaks.length = 0;
        this.refreshCells(cells);
    },

    // Recalcula las celdas tocadas: valores fijos (terreno, edificios) + objetos que siguen vivos
    refreshCells(cells) {
        const B = this._base, cover = new Set();
        for (const k of cells) {
            this.blocked[k] = B.blocked[k]; this.solidLo[k] = B.solidLo[k]; this.solidHi[k] = B.solidHi[k];
            this.res[k] = B.res[k]; this.canopy[k] = B.canopy[k]; this.canopyLo[k] = B.canopyLo[k]; this.canopyHi[k] = B.canopyHi[k];
            this._solidCell[k] = B.solidCell[k]; this._treeCell[k] = B.treeCell[k];
            for (const c of this.cellObjs.get(k) || []) if (this.objects[c.obj].alive) applyContrib(this, c);
            for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) cover.add(k + dj * N + di);
        }
        for (const k of cover) updateCover(this, k);
    },

    // --- Cofres ---
    // n sitios fijos (siempre los mismos) para los cofres de un spot: dentro de los edificios
    // (Towns3D: pegados a una pared, en cualquier planta) y bien repartidos; si no hay bastantes,
    // el resto fuera, junto a algo que tape. accept(x, y): ¿dentro del spot? (cx, cy): su centro.
    // Devuelve [{ x, y, z, rot? }].
    // Cofres por partida de un pueblo si se cambiaron en el editor (si no, null)
    chestCount(spot) {
        const n = this.chestEdits?.[spot]?.n;
        return Number.isFinite(n) ? n : null;
    },
    // used: los que ya tienen cofre de otro spot (las zonas de los pueblos vecinos se pisan y salían dos en el mismo sitio)
    chestSpots(n, accept0, cx, cy, spot, used = []) {
        const accept = used.length ? (x, y) => accept0(x, y) && !used.some(u => Math.hypot(u.x - x, u.y - y) < 0.2) : accept0;
        const pick = (cand, out, want) => {
            const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, (a.z - b.z) / S);
            const minD = cand.map(c => out.length ? Math.min(...out.map(o => dist(c, o))) : -Math.hypot(c.x - cx, c.y - cy));
            while (out.length < want && cand.length) {
                let bi = 0;
                for (let i = 1; i < cand.length; i++) if (minD[i] > minD[bi]) bi = i;
                const c = cand[bi];
                out.push(c);
                cand.splice(bi, 1); minD.splice(bi, 1);
                for (let i = 0; i < cand.length; i++) minD[i] = Math.min(minD[i] < 0 ? Infinity : minD[i], dist(cand[i], c));
            }
            return out;
        };
        const inside = [];
        const own = spot && this.chestEdits?.[spot]?.spots;
        if (own) for (const [x, y, z, rot] of own) inside.push({ x, y, z, rot: rot || 0 });
        else {
            for (const B of this.buildings || []) for (const s of B.slots) if (accept(s.x, s.y)) inside.push(s);
            for (const s of this.openSlots || []) if (accept(s.x, s.y)) inside.push(s);   // (y fuera, en lo importante)
        }
        // (ningún cofre metido en un mueble, caja, contenedor, coche...: chestClear)
        if (!own) for (let i = inside.length - 1; i >= 0; i--) if (!this.chestClear(inside[i])) inside.splice(i, 1);
        const out = pick(inside, [], n);
        if (out.length < n) {
            const outside = [];
            for (let j = 0; j < N; j += 2) for (let i = 0; i < N; i += 2) {
                const k = j * N + i;
                if (this.cover[k] !== 1 || this.water[k] || this.blocked[k] || this.indoor[k]) continue;
                const x = centerOf(i), y = centerOf(j);
                if (accept(x, y) && this.chestClear({ x, y, z: this.ground[k] })) outside.push({ x, y, z: this.ground[k] });
            }
            pick(outside, out, n);
        }
        return out;
    },

    // ¿Cabe un cofre (≈ 1 × 1 m, 1 m de alto) en el sitio s sin meterse en ninguna caja de un objeto?
    // Las cajas de los objetos, por casillas de 1 unidad, se apuntan la primera vez
    chestClear(s) {
        if (!this._chestBoxes) {
            const g = this._chestBoxes = new Map();
            for (const ob of this.objects || []) {
                if (ob.kind !== 'prop' || !ob.items) continue;
                for (const it of ob.items) {
                    if (it[4] < 0.15 || it[3] < 0.05 || it[5] < 0.05) continue;
                    const x = (it[0] + HALF) / S, y = (it[2] + HALF) / S, k = Math.floor(x) + ',' + Math.floor(y);
                    if (!g.has(k)) g.set(k, []);
                    g.get(k).push({ ob, it });
                }
            }
        }
        const R = 0.5, z0 = s.z ?? this.ground[idxOf(s.x, s.y)];
        // (ni en un tronco o una roca)
        for (const t of this._vegNear(s.x, s.y)) if (!t.h && t.ob.alive && t.hi > z0 && Math.hypot(s.x - t.x, s.y - t.y) < t.r + R / S) return false;
        for (const m of [0, 0.4, 0.8, 1.2, 1.6].map(q => q * R / S)) for (const [a, b] of RING) if (this.rockTop(s.x + a / 0.035 * m, s.y + b / 0.035 * m) > z0 + 0.25) return false;
        for (let j = Math.floor(s.y) - 1; j <= Math.floor(s.y) + 1; j++) for (let i = Math.floor(s.x) - 1; i <= Math.floor(s.x) + 1; i++) {
            for (const { ob, it } of this._chestBoxes.get(i + ',' + j) || []) {
                if (ob.alive === false || (s.inBox && ob.name.startsWith('shipContainer'))) continue;   // (dentro de un contenedor: los de al lado no estorban)
                if (it[1] > z0 + 1.0 || it[1] + it[4] < z0 + 0.15) continue;   // (encima o por debajo)
                const a = it[8] || 0, dx = (s.x - (it[0] + HALF) / S) * S, dz = (s.y - (it[2] + HALF) / S) * S;
                const lx = dx * Math.cos(a) - dz * Math.sin(a), lz = dx * Math.sin(a) + dz * Math.cos(a);
                if (Math.abs(lx) < it[3] / 2 + R && Math.abs(lz) < it[5] / 2 + R) return false;
            }
        }
        return true;
    },

    // --- Interiores (los bots entran: Towns3D.indoorNav) ---
    buildingAt(mx, my) {
        if (!this.buildings || mx < 0 || my < 0 || mx > 100 || my > 100) return null;
        const n = this.indoor[idxOf(mx, my)];
        return n ? this.buildings[n - 1] : null;
    },
    // Casilla del edificio más cercana a (x, y) en la planta de la altura z (otra planta, solo si no hay)
    _bNode(B, x, y, z) {
        let best = -1, bd = Infinity;
        // (nunca una casilla sin salida: las que quedan encerradas entre el hueco y la escalera de las torres)
        const open = this._bOpen(B);
        B.nav.nodes.forEach((q, i) => {
            if (open && !open[i]) return;
            const dz = Math.abs(q.z - z), d = Math.hypot(q.x - x, q.y - y) + dz * 0.25 + (dz > 1.6 ? 6 : 0);
            if (d < bd) { bd = d; best = i; }
        });
        return best;
    },
    // Casillas a las que se llega desde alguna puerta (1) o no (0); null si el edificio no tiene puertas
    _bOpen(B) {
        if (B._open !== undefined) return B._open;
        let open = null;
        if (B.nav.doors.length) {
            open = new Uint8Array(B.nav.nodes.length);
            const q = B.nav.doors.map(d => d.node);
            while (q.length) { const u = q.pop(); if (open[u]) continue; open[u] = 1; for (const e of B.adj[u]) q.push(e.to); }
        }
        Object.defineProperty(B, '_open', { value: open, enumerable: false });
        return open;
    },
    // Camino más corto (Dijkstra, grafos de pocas decenas de casillas) de la casilla from a la
    // primera que cumpla isGoal. Devuelve { goal, pts: [{ x, y }] } empezando por from.
    _bPath(B, from, isGoal) {
        const nodes = B.nav.nodes, n = nodes.length;
        if (from < 0 || !n) return null;
        const dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), via = new Array(n), done = new Uint8Array(n);
        dist[from] = 0;
        for (;;) {
            let u = -1, bd = Infinity;
            for (let i = 0; i < n; i++) if (!done[i] && dist[i] < bd) { bd = dist[i]; u = i; }
            if (u < 0) return null;
            if (isGoal(u)) {
                const segs = [];
                for (let v = u; v !== from; v = prev[v]) segs.push([...(via[v] || []).map(p => ({ x: p[0], y: p[1], z: p[2] })), { x: nodes[v].x, y: nodes[v].y, z: nodes[v].z }]);
                const pts = [{ x: nodes[from].x, y: nodes[from].y, z: nodes[from].z }];
                for (let s = segs.length - 1; s >= 0; s--) pts.push(...segs[s]);
                return { goal: u, pts };
            }
            done[u] = 1;
            for (const e of B.adj[u]) {
                const nd = dist[u] + e.len;
                if (nd < dist[e.to]) { dist[e.to] = nd; prev[e.to] = u; via[e.to] = e.via; }
            }
        }
    },
    // Escalera por la que va subiendo o bajando el agente (encima de la rampa, entre dos plantas)
    _rampUnder(B, agent, z) {
        let best = null, bo = 0.2;
        for (const r of B.ramps) {
            const ux = r.high.x - r.low.x, uy = r.high.y - r.low.y, L2 = ux * ux + uy * uy;
            // (escalera en U: también el descansillo, al final del primer tramo o al principio del segundo)
            const a = r.upRest?.length ? 1 : 0, c = r.downRest?.length ? 1 : 0;
            if (!L2 || z < r.low.z + (c ? -0.2 : 0.15) || z > r.high.z + (a ? 0.2 : -0.15)) continue;
            const t = ((agent.x - r.low.x) * ux + (agent.y - r.low.y) * uy) / L2;
            const off = Math.abs((agent.x - r.low.x) * uy - (agent.y - r.low.y) * ux) / Math.sqrt(L2);
            if (t > (c ? -0.5 : -0.1) && t < (a ? 1.5 : 1.1) && off < bo) { bo = off; best = r; }
        }
        return best;
    },
    // ¿Junto a una puerta de un edificio (umbral, escalón o rampa de entrada)?
    nearDoor(x, y, r = 0.45) {
        for (const B of this.buildings || []) for (const d of B.nav.doors) {
            if (Math.hypot(d.in[0] - x, d.in[1] - y) < r || Math.hypot(d.out[0] - x, d.out[1] - y) < r) return true;
            // entre los dos puntos (la rampa de entrada puede ser larga)
            const ux = d.out[0] - d.in[0], uy = d.out[1] - d.in[1], L2 = ux * ux + uy * uy;
            const t = L2 ? ((x - d.in[0]) * ux + (y - d.in[1]) * uy) / L2 : -1;
            if (t > 0 && t < 1 && Math.abs((x - d.in[0]) * uy - (y - d.in[1]) * ux) / Math.sqrt(L2) < 0.15) return true;
        }
        return false;
    },
    // Siguiente punto de una lista: se salta los ya alcanzados y los que quedan atrás cuando ya va
    // por el tramo siguiente (pegado a él: si no, se saltaba esquinas y se metía por donde no hay paso)
    _follow(agent, pts) {
        while (pts.length > 1) {
            const a = pts[0], b = pts[1];
            if (Math.hypot(agent.x - a.x, agent.y - a.y) < 0.1) { pts.shift(); continue; }
            const ux = b.x - a.x, uy = b.y - a.y, L2 = ux * ux + uy * uy;
            const t = L2 ? ((agent.x - a.x) * ux + (agent.y - a.y) * uy) / L2 : 0;
            const off = L2 ? Math.abs((agent.x - a.x) * uy - (agent.y - a.y) * ux) / Math.sqrt(L2) : Infinity;
            if (t > 0 && t < 2 && off < 0.1) pts.shift();
            else break;
        }
        // Ya pegado al tramo siguiente (recortando la esquina, p. ej. en el rellano al pie de una
        // escalera): sigue por él. Si no, la ruta, que se recalcula, lo devolvía a la esquina y oscilaba
        if (pts.length > 2) {
            const a = pts[1], b = pts[2], ux = b.x - a.x, uy = b.y - a.y, L2 = ux * ux + uy * uy;
            const az = typeof agent.z === 'number' ? agent.z : null;
            if (L2 && (az === null || typeof a.z !== 'number' || Math.abs(az - a.z) < 1.5)) {
                const t = ((agent.x - a.x) * ux + (agent.y - a.y) * uy) / L2;
                const off = Math.abs((agent.x - a.x) * uy - (agent.y - a.y) * ux) / Math.sqrt(L2);
                if (t > 0 && t < 1 && off < 0.1) pts.splice(0, 2);
            }
        }
        return pts[0];
    },
    // Dentro de un edificio, o yendo a uno: { x, y } a donde ir ahora; { x, y, outside: true } si
    // hay que llegar antes a la puerta por fuera (camino normal); null si nada de esto aplica.
    _steerIndoor(agent, tx, ty, tz, now) {
        const A = this.buildingAt(agent.x, agent.y), T = this.buildingAt(tx, ty);
        if (!A && !T) return null;
        const az = typeof agent.z === 'number' ? agent.z : this.heightAt(agent.x, agent.y);
        if (A) {
            // Destino en este edificio, o salir por la puerta más cercana (el resto ya es por fuera)
            const goal = T === A ? this._bNode(A, tx, ty, typeof tz === 'number' ? tz : az) : -1;
            const isGoal = T === A ? (u) => u === goal : (u) => A.doorOf.has(u);
            // El camino elegido se mantiene mientras avance por él: recalculándolo en cada paso, en el
            // rellano entre dos plantas dudaba entre subir y bajar y se quedaba clavado
            const R = agent._bRoute;
            if (R && R.A === A && R.goal === goal && now < R.until) {
                if (goal >= 0) { const e = R.pts[R.pts.length - 1]; e.x = tx; e.y = ty; }
                const q = this._follow(agent, R.pts), d = Math.hypot(q.x - agent.x, q.y - agent.y);
                if (R.q !== q || d < R.d - 0.05) { R.q = q; R.d = d; R.until = now + 1500; }
                return q;
            }
            const keep = (pts) => {
                const q = this._follow(agent, pts);
                agent._bRoute = { A, goal, pts, q, d: Math.hypot(q.x - agent.x, q.y - agent.y), until: now + 1500 };
                return q;
            };
            const tail = (r) => {
                if (T === A) r.pts.push({ x: tx, y: ty, z: A.nav.nodes[goal].z });
                else { const d = A.doorOf.get(r.goal), z = A.nav.nodes[r.goal].z; r.pts.push({ x: d.in[0], y: d.in[1], z }, { x: d.out[0], y: d.out[1], z }); }
                return r.pts;
            };
            // En mitad de una escalera: seguir hacia arriba o hacia abajo según lo que quede más corto
            // (con la casilla más cercana dudaba entre las dos plantas y se quedaba en la rampa)
            const ramp = this._rampUnder(A, agent, az);
            if (ramp) {
                const len = (pts) => pts.reduce((s, q, i) => i ? s + Math.hypot(q.x - pts[i - 1].x, q.y - pts[i - 1].y) : 0, 0);
                const up = this._bPath(A, ramp.b, isGoal), down = this._bPath(A, ramp.a, isGoal);
                const cu = up ? len(up.pts) + Math.hypot(agent.x - ramp.high.x, agent.y - ramp.high.y) : Infinity;
                const cd = down ? len(down.pts) + Math.hypot(agent.x - ramp.low.x, agent.y - ramp.low.y) : Infinity;
                if (cu === Infinity && cd === Infinity) return null;
                const pts = cu <= cd ? [ramp.high, ...(ramp.upRest || []), ...tail(up)] : [ramp.low, ...(ramp.downRest || []), ...tail(down)];
                return keep(pts);
            }
            const r = this._bPath(A, this._bNode(A, agent.x, agent.y, az), isGoal);
            // (sin camino a ninguna puerta: recto hacia allí, rompiendo la pared que le corte el paso)
            if (!r) return { x: tx, y: ty };
            return keep(tail(r));
        }
        // Fuera, hacia dentro de T: primero a la puerta (por fuera), luego cruzarla. Al llegar a la
        // puerta se compromete a entrar unos segundos (si no, oscilaba en el umbral entre los dos puntos)
        const e = agent._enter;
        if (e && e.T === T && now < e.until) return { x: e.door.in[0], y: e.door.in[1] };
        let door = null, bd = Infinity;
        for (const d of T.nav.doors) {
            const c = Math.hypot(agent.x - d.out[0], agent.y - d.out[1]) + Math.hypot(d.out[0] - tx, d.out[1] - ty);
            if (c < bd) { bd = c; door = d; }
        }
        if (!door) return null;
        if (Math.hypot(agent.x - door.out[0], agent.y - door.out[1]) > 0.25) return { x: door.out[0], y: door.out[1], outside: true };
        agent._enter = { T, door, until: now + 4000 };
        return { x: door.in[0], y: door.in[1] };
    },

    // --- Navegación ---
    // Punto hacia el que debe caminar el agente ahora para llegar a (tx, ty) rodeando obstáculos.
    // tz: altura (m) del destino si está dentro de un edificio (en qué planta).
    steer(agent, tx, ty, now, tz) {
        if (this.buildings) {
            const r = this._steerIndoor(agent, tx, ty, tz, now);
            if (r && !r.outside) return r;
            if (r) { tx = r.x; ty = r.y; }
        }
        const nav = agent._nav || (agent._nav = { path: null, idx: 0, tx: -99, ty: -99, checkAt: 0, direct: true, lastX: agent.x, lastY: agent.y, stuckAt: now });
        if (!this.isWalkable(tx, ty)) {
            const w = this.nearestWalkable(tx, ty, 3);
            if (w) { tx = w.x; ty = w.y; }
        }
        const moved = Math.hypot(tx - nav.tx, ty - nav.ty) > 0.75;
        // Atascado (no avanza en 1.5 s): fuerza un camino nuevo
        if (Math.hypot(agent.x - nav.lastX, agent.y - nav.lastY) > 0.3) { nav.lastX = agent.x; nav.lastY = agent.y; nav.stuckAt = now; }
        const stuck = now - nav.stuckAt > 1500;
        if (moved || now >= nav.checkAt || stuck) {
            nav.checkAt = now + 300;
            // (con la tormenta encima se tira por donde haga falta; si no, un barranco que haga daño se rodea)
            const safe = !(agent.inStorm || agent._edgeRun || agent._zoneRush);
            nav.direct = !stuck && this.walkLine(agent.x, agent.y, tx, ty, safe);
            if (nav.direct) nav.path = null;
            else if ((moved || stuck || !nav.path) && this.budget > 0) {
                this.budget--;
                nav.path = this.findPath(agent.x, agent.y, tx, ty, safe);
                nav.idx = 0;
                nav.tx = tx; nav.ty = ty;
                if (stuck) { nav.stuckAt = now; nav.lastX = agent.x; nav.lastY = agent.y; }
            }
            if (moved && nav.direct) { nav.tx = tx; nav.ty = ty; }
            // Atajo: si ya se ve el siguiente punto del camino, saltarse el actual
            if (nav.path && nav.idx < nav.path.length - 1) {
                const nx = nav.path[nav.idx + 1];
                if (this.walkLine(agent.x, agent.y, nx.x, nx.y, safe)) nav.idx++;
            }
        }
        if (nav.direct || !nav.path) return { x: tx, y: ty };
        let wp = nav.path[nav.idx];
        while (nav.idx < nav.path.length - 1 && Math.hypot(wp.x - agent.x, wp.y - agent.y) < (this.ice && this.ice[idxOf(wp.x, wp.y)] && !this.iceSlope(wp.x, wp.y) ? 0.12 : 0.35)) wp = nav.path[++nav.idx];
        return wp;
    },

    // A* sobre la rejilla (8 vecinos, sin cortar esquinas). Devuelve puntos de paso ya suavizados.
    // safe: los barrancos que hacen daño cuentan como un rodeo (se tira solo si le ahorra mucho camino)
    findPath(sx, sy, tx, ty, safe = false) {
        const start = idxOf(sx, sy), goal = idxOf(tx, ty);
        if (start === goal) return [{ x: tx, y: ty }];
        const g = this._g, came = this._came, stamp = this._stamp, closed = this._closed;
        const run = ++this._run;
        const gi = goal % N, gj = (goal / N) | 0;
        const h = (i, j) => { const dx = Math.abs(i - gi), dy = Math.abs(j - gj); return (dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy)) * 1.15; };
        const { blocked, water, ground, canopy, ice } = this;
        const heap = this._heap; heap.clear();
        stamp[start] = run; g[start] = 0; came[start] = -1;
        heap.push(start, h(start % N, (start / N) | 0));
        let bestK = start, bestH = Infinity, expanded = 0;
        while (heap.size) {
            const k = heap.pop();
            if (closed[k] === run) continue;
            closed[k] = run;
            if (k === goal) { bestK = k; break; }
            const ki = k % N, kj = (k / N) | 0, hk = h(ki, kj), gk = g[k], zk = ground[k];
            if (hk < bestH) { bestH = hk; bestK = k; }
            if (++expanded > MAX_EXPANSIONS) break;
            const cut = ice ? this.iceMask(k) : 0;
            for (let d = 0; d < 8; d++) {
                const di = DI[d], dj = DJ[d], ni = ki + di, nj = kj + dj;
                if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
                const nk = nj * N + ni;
                if (blocked[nk] || closed[nk] === run || water[nk] === 2) continue;
                if (di && dj && (blocked[kj * N + ni] || blocked[nj * N + ki])) continue;
                const dh = ground[nk] - zk;
                if (dh > STEP_UP_MAX || cut & 1 << d) continue;
                let cost = (d < 4 ? 1 : Math.SQRT2) * (water[nk] ? 1.15 : 1) + Math.abs(dh) * 0.35;
                if (safe && dh < -4) cost += (-dh - 4) * 1.6;
                if (canopy[nk] > 0.4) cost += 0.15; // el bosque cerrado se evita un poco
                const ng = gk + cost;
                if (stamp[nk] === run && ng >= g[nk]) continue;
                stamp[nk] = run; g[nk] = ng; came[nk] = k;
                heap.push(nk, ng + h(ni, nj));
            }
            // Agarrándose al canto de un bloque de hielo (más o menos un segundo)
            if (cut > 255) for (let b = 8; b < 20; b++) {
                if (!(cut & 1 << b)) continue;
                const d = b & 7, r = b < 16 ? 1 : 2, ni = ki + DI[d] * r, nj = kj + DJ[d] * r, nk = nj * N + ni;
                if (closed[nk] === run) continue;
                const ng = gk + r + 7;
                if (stamp[nk] === run && ng >= g[nk]) continue;
                stamp[nk] = run; g[nk] = ng; came[nk] = k;
                heap.push(nk, ng + h(ni, nj));
            }
        }
        // Reconstruir y suavizar (tirar de la cuerda: saltar puntos con línea recta transitable)
        const raw = [];
        for (let k = bestK; k !== -1; k = came[k]) raw.push(k);
        raw.reverse();
        const pts = raw.map(k => ({ x: centerOf(k % N), y: centerOf((k / N) | 0) }));
        if (bestK === goal) pts[pts.length - 1] = { x: tx, y: ty };
        const out = [];
        let a = { x: sx, y: sy }, i = 0;
        while (i < pts.length - 1) {
            let j = Math.min(pts.length - 1, i + 40);
            while (j > i + 1 && !this.walkLine(a.x, a.y, pts[j].x, pts[j].y, safe)) j--;
            // (junto al hielo: primero al centro de su celda, que desde ahí sí se pasa)
            if (ice && j === i + 1 && (a.x !== pts[i].x || a.y !== pts[i].y) && (ice[raw[i]] || ice[raw[j]]) && !this.iceSlope(pts[i].x, pts[i].y) && this.iceCut(a.x, a.y, pts[j].x, pts[j].y)) out.push(pts[i]);
            a = pts[j]; out.push(a); i = j;
        }
        if (!out.length) out.push(pts[pts.length - 1]);
        return out;
    },
};

// Montículo binario mínimo (nodos Int32 con prioridad Float32), reutilizable
class Heap {
    constructor(cap) { this.k = new Int32Array(cap); this.p = new Float32Array(cap); this.size = 0; }
    clear() { this.size = 0; }
    push(k, p) {
        if (this.size >= this.k.length) return;
        let i = this.size++;
        while (i > 0) {
            const up = (i - 1) >> 1;
            if (this.p[up] <= p) break;
            this.k[i] = this.k[up]; this.p[i] = this.p[up]; i = up;
        }
        this.k[i] = k; this.p[i] = p;
    }
    pop() {
        const K = this.k, P = this.p, n = --this.size, top = K[0], lk = K[n], lp = P[n];
        let i = 0;
        for (;;) {
            let c = 2 * i + 1;
            if (c >= n) break;
            if (c + 1 < n && P[c + 1] < P[c]) c++;
            if (P[c] >= lp) break;
            K[i] = K[c]; P[i] = P[c]; i = c;
        }
        K[i] = lk; P[i] = lp;
        return top;
    }
}

// ---------- Construcción de la rejilla a partir de los datos del mundo 3D ----------
// Forma de cada pieza de los pueblos: rectángulo girado o círculo, y si su origen está en la base
const CENTERED = new Set(['cylc', 'sphere', 'ico', 'rock']);
const ROUND = new Set(['cyl', 'palmTrunk', 'cylc', 'cone', 'sphere', 'dome', 'ico', 'rock']);
const SKIP_MATS = new Set(['neon', 'lamp', 'water', 'glass', 'pane']);
// Qué material se recolecta al picar cada pieza: 1 madera, 2 ladrillo/piedra, 3 metal
const WOOD_COLORS = new Set(['#8b5a2b', '#a0522d', '#6b4226', '#7a4b2a', '#6b4423']);
function resourceOf(type, mat, color, sx, sy, sz) {
    if (mat === 'metal' || type === 'cyl' || type === 'palmTrunk' || type === 'cylc') return 3;
    if (sy < 1.6 && Math.min(sx, sz) >= 1.5 && Math.max(sx, sz) <= 5) return 3; // coches, cajas metálicas
    if (WOOD_COLORS.has(String(color).toLowerCase())) return 1;
    return 2;
}
export const RESOURCE_MAT = [null, 'wood', 'stone', 'metal'];

function rasterizeParts(parts, put) {
    for (const [key, list] of parts) {
        const [type, mat] = key.split('|');
        if (SKIP_MATS.has(mat)) continue;
        for (const it of list) {
            const [x, y, z, sx, sy, sz, color, rx, ry, rz, tone, nr] = it;
            if (nr) continue;   // piezas de los interiores: su física son las piezas de towns.mapPieces
            // (las piezas finas de los objetos rompibles también cuentan, para poder darles: postes, bancos...)
            const thin = it.prop ? 0.05 : 0.25, low = it.prop ? 0.2 : 0.5;
            if (sy < low || Math.abs(rx) > 0.2 || Math.abs(rz) > 0.2) continue;
            if (Math.min(sx, sz) < thin) continue;
            const res = resourceOf(type, mat, color, sx, sy, sz);
            const lo = CENTERED.has(type) ? y - sy / 2 : y;
            const hi = type === 'dome' ? y + sy / 2 : lo + sy;
            const mx = (x + HALF) / S, my = (z + HALF) / S;
            const margin = 0.6; // m: que las paredes finas no dejen huecos entre celdas
            const round = ROUND.has(type), crag = type === 'crag';
            const rad = round ? Math.max(sx, sz) / 2 + margin : Math.hypot(sx, sz) / 2 + margin;
            const r = rad / S;
            const c = Math.cos(ry), s = Math.sin(ry);
            for (let j = cellX(my - r); j <= cellX(my + r); j++) {
                for (let i = cellX(mx - r); i <= cellX(mx + r); i++) {
                    const dx = (centerOf(i) - mx) * S, dz = (centerOf(j) - my) * S;
                    if (round) {
                        if (dx * dx + dz * dz > rad * rad) continue;
                    } else {
                        // a coordenadas locales de la pieza (giro inverso alrededor de Y)
                        const lx = dx * c - dz * s, lz = dx * s + dz * c;
                        if (Math.abs(lx) > sx / 2 + margin || Math.abs(lz) > sz / 2 + margin) continue;
                    }
                    if (crag) {   // (la altura de verdad en esa celda, no la del pico)
                        const lx = dx * c - dz * s, lz = dx * s + dz * c, r = Math.max(Math.abs(lx) / (sx / 2), Math.abs(lz) / (sz / 2));
                        if (r < 1) put(j * N + i, lo, lo + sy * cragTop(r), Math.min(sx, sz), res, it.prop);
                        continue;
                    }
                    put(j * N + i, lo, hi, Math.min(sx, sz), res, it.prop);
                }
            }
        }
    }
}

// ---------- Objetos rompibles ----------
// Vida según material (como las construcciones: madera 150, piedra 300, metal 500, algo menos aquí)
const OBJ_HP = { wood: 150, stone: 300, metal: 400 };
// Altura (m) de un tejado a dos aguas en (mx, my), o -Infinity fuera de él (pad: margen en u. de mapa).
// roof = { x, y, z (mundo, centro de la base), span (de alero a alero), H, len (a lo largo de la cumbrera), ry }
// Peñascos de la mina: medio ancho (0..1) de cada anillo y a qué altura (0..1) está. Con esto se dibujan
// (Towns3D.cragGeometry), se pisan y se choca con ellos
export const CRAG_RINGS = [[1, 0], [0.86, 0.45], [0.5, 0.92], [0.02, 1]];
function cragTop(r) {
    if (r >= 1) return r > 1 ? -Infinity : 0;
    for (let i = 1; i < CRAG_RINGS.length; i++) {
        const [r1, y1] = CRAG_RINGS[i], [r0, y0] = CRAG_RINGS[i - 1];
        if (r >= r1) return y1 + (y0 - y1) * (r - r1) / (r0 - r1);
    }
    return 1;
}
function roofHeight(roof, mx, my, pad = 0) {
    const dx = mx * S - HALF - roof.x, dz = my * S - HALF - roof.z, c = Math.cos(roof.ry), s = Math.sin(roof.ry);
    const px = dx * c - dz * s, pz = dx * s + dz * c, P = pad * S;
    if (Math.abs(px) > roof.span / 2 + P || Math.abs(pz) > roof.len / 2 + P) return -Infinity;
    if (roof.crag) return roof.y + roof.H * Math.max(0, cragTop(Math.min(1, Math.max(Math.abs(px) / (roof.span / 2), Math.abs(pz) / (roof.len / 2)))));
    // (a cuatro aguas, los extremos también bajan)
    const e = roof.hip ? Math.max(Math.abs(px), Math.abs(pz) - (roof.len - roof.span) / 2) : Math.abs(px);
    return roof.y + roof.H * Math.max(0, 1 - e / (roof.span / 2));
}
// Material de algunos objetos de los pueblos por su nombre (arquetipo de Towns3D); el resto, por sus piezas
const PROP_MAT = {
    mueble: 'wood', mineRock: 'stone', mineCart: 'metal', castleWall: 'stone', castleTower: 'stone', castleGate: 'stone', brazier: 'stone',
    controlTop: 'metal', bellTower: 'stone', gantry: 'metal', campSign: 'wood', lightString: 'wood', roofLantern: 'wood',
    vigia: 'metal', vigiaConsola: 'metal',
    meteorito: 'stone', meteorShard: 'stone', fieldLab: 'metal', generator: 'metal', probe: 'metal', cableReel: 'wood',
    streetTree: 'wood', tree: 'wood', poplar: 'wood', pine: 'wood', palm: 'wood', deadTree: 'wood', festiveTree: 'wood',
    pallets: 'wood', crates: 'wood', logPile: 'wood', hayBales: 'wood', bench: 'wood', picnic: 'wood', marketStall: 'wood',
    roof: 'wood', campfire: 'wood', planter: 'stone', grave: 'stone', runeStone: 'stone', stoneLantern: 'stone', saltPile: 'stone',
    fountain: 'stone', roofHut: 'stone', waterTower: 'wood', acUnit: 'metal', vents: 'metal', lamp: 'metal', oldLamp: 'metal', cityLamp: 'metal', clockTower: 'stone', carts: 'metal', garage: 'wood', mailbox: 'metal', yard: 'metal', gazebo: 'wood', playground: 'metal', gardenLight: 'metal', villaTop: 'stone', pergola: 'wood', lounger: 'wood', parasol: 'wood', hedge: 'wood', statue: 'stone', tennisNet: 'metal', gatePost: 'stone', portico: 'stone', colonnade: 'stone', bigTomato: 'wood', bigChurro: 'wood', guidepost: 'wood', rubble: 'stone', brickWall: 'stone', roofDome: 'metal', terrace: 'stone', deck: 'wood', fireTower: 'wood', willow: 'wood', shipContainer: 'metal', shipContainerOpen: 'metal', shipContainerThru: 'metal', pallet: 'wood', palletStack: 'wood', rackShelf: 'metal', scaffoldTower: 'metal', researchDome: 'metal', siteTrailer: 'metal', siteFlag: 'metal', meteorRock: 'stone', gantry: 'metal', crane: 'metal', crusher: 'metal', driveInScreen: 'wood', lanternTower: 'stone', orientalGate: 'wood', paperLantern: 'wood', carCubes: 'metal', cinemaSign: 'metal', treeFort: 'wood', utilityPole: 'wood', castleWall: 'stone', castleTower: 'stone', iceBlock: 'stone', alpineTower: 'stone', marketHall: 'wood', containerStack: 'metal', hydrant: 'metal', bin: 'metal',
    trafficLight: 'metal', streetSign: 'metal', stopSign: 'metal', bollard: 'metal',
};

// Escribe en la rejilla lo que aporta un objeto a una celda (mismas reglas que la generación)
function applyContrib(W, c) {
    const k = c.k;
    if (c.hi != null) {
        if (c.lo < W.solidLo[k]) W.solidLo[k] = c.lo;
        if (c.hi > W.solidHi[k]) W.solidHi[k] = c.hi;
    }
    if (c.res && !W.objects[c.obj]?.fixed && (c.resForce || !W.res[k] || c.res === 3)) W.res[k] = c.res;
    if (c.blk) W.blocked[k] = 1;
    if (c.sol) W._solidCell[k] = 1;
    if (c.can) {
        W.canopy[k] = Math.min(1, W.canopy[k] + c.can);
        if (c.cLo < W.canopyLo[k]) W.canopyLo[k] = c.cLo;
        if (c.cHi > W.canopyHi[k]) W.canopyHi[k] = c.cHi;
    }
    if (c.tree) W._treeCell[k] = 1;
}

// Celda de cobertura: transitable y pegada a algo que tape el cuerpo (1 dura, 2 blanda)
function updateCover(W, k) {
    const i = k % N, j = (k / N) | 0;
    if (i < 1 || j < 1 || i >= N - 1 || j >= N - 1) return;
    if (W.blocked[k] || W.water[k] === 2) { W.cover[k] = 0; return; }
    let hard = false, soft = false;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const n = k + dj * N + di;
        if (W._solidCell[n]) hard = true;
        else if (W._treeCell[n]) soft = true;
    }
    W.cover[k] = hard ? 1 : soft ? 2 : 0;
}

// Instancias de un objeto en las InstancedMesh de la vista (it.vis = [[malla, índice], ...], lo
// ponen Towns3D (Kit.build) y Vegetation3D). Se ocultan con una matriz de escala 0.
function eachInstance(ob, fn) {
    for (const it of ob.items) for (const v of it.vis || []) {
        const [mesh, i] = v, arr = mesh.instanceMatrix.array, o = i * 16;
        if (!v.orig) v.orig = arr.slice(o, o + 16);
        fn(arr, o, v.orig, mesh);
    }
}
function scaleInstances(ob, f) {
    eachInstance(ob, (arr, o, orig, mesh) => {
        for (let n = 0; n < 16; n++) arr[o + n] = n < 12 && n % 4 !== 3 ? orig[n] * f : orig[n];
        if (f === 0) arr.fill(0, o, o + 16);
        mesh.instanceMatrix.needsUpdate = true;
    });
}
const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame : (f) => setTimeout(() => f(performance.now()), 16);
function setObjectVisible(ob, on, animate) {
    ob._anim = (ob._anim || 0) + 1;
    if (on || !animate) { scaleInstances(ob, on ? 1 : 0); return; }
    // Se encoge hasta desaparecer en ~0,25 s
    const id = ob._anim, t0 = performance.now();
    const step = (now) => {
        if (ob._anim !== id) return;
        const f = 1 - Math.min(1, (now - t0) / 250);
        scaleInstances(ob, f * f);
        if (f > 0) raf(step);
    };
    raf(step);
}
// Pequeño temblor al recibir un golpe (se encoge un poco y vuelve)
function shakeObject(ob) {
    const id = ob._anim = (ob._anim || 0) + 1;
    scaleInstances(ob, 0.92);
    setTimeout(() => { if (ob._anim === id && ob.alive) scaleInstances(ob, 1); }, 90);
}

// Modelos de los pueblos (Models3D) y de la vegetación (Vegetation3D) que se dibujan
async function loadSolids() {
    const [M, V, T] = await Promise.all([import('./Models3D.js'), import('./Vegetation3D.js'), import('./Towns3D.js')]);
    const van = import('three/addons/loaders/GLTFLoader.js').then(({ GLTFLoader }) => new GLTFLoader().loadAsync('models/furgoneta/reinicio.glb')).catch(() => null);
    const [models, detail, g] = await Promise.all([M.preloadModels().catch(() => null), V.loadDetailModels(), van]);
    // Furgoneta de reinicio: una sola malla, con sus piezas en su sitio
    const vanGeos = [];
    if (g) {
        g.scene.updateMatrixWorld(true);
        g.scene.traverse(o => { if (o.isMesh) vanGeos.push(o.geometry.clone().applyMatrix4(o.matrixWorld)); });
    }
    World.vanMesh = vanGeos.length ? buildMesh(trianglesOf(vanGeos)) : null;
    return { M, V, T, models, detail };
}
// Triángulos de unas geometrías de Three.js: { pos, both }
function trianglesOf(geos) {
    const pos = [];
    for (const g of geos) {
        const P = g.attributes.position, I = g.index, from = g.drawRange.start, to = Math.min(I ? I.count : P.count, from + g.drawRange.count);
        for (let i = from; i < to; i++) { const v = I ? I.getX(i) : i; pos.push(P.getX(v), P.getY(v), P.getZ(v)); }
    }
    return pos;
}
function shotShapes(data, solids) {
    if (!solids) return buildShots(data.towns.parts, {}, []);
    const { M, V, T, models, detail } = solids, made = new Map();
    const mesh = (key, geos, both) => {
        if (made.has(key)) return made.get(key);
        const pos = trianglesOf(geos), sig = pos.length + '|' + both + '|' + pos.reduce((s, v, i) => s + v * (i % 97 + 1), 0);   // (los que solo cambian de color comparten malla)
        if (!made.has(sig)) made.set(sig, pos.length ? buildMesh(pos, both) : null);
        made.set(key, made.get(sig));
        return made.get(sig);
    };
    const geos = {};
    for (const [k, g] of Object.entries(T.makeGeometries())) if (k !== 'frond' && !g.userData.far) geos[k] = mesh(g, [k !== 'box' && k !== 'lamas' && k !== 'seto' && g.userData.fine || g]);   // (hojas de palmera, tejas y molduras, no)
    const list = [];
    if (models) for (const { md, m, g } of M.modelPlacements(data.towns, models)) {
        const it = g.items[0];
        if (g.one && Math.min(it[3], it[4], it[5]) < 0.12) continue;   // (alfombras y cuadros)
        list.push({ mesh: mesh(md, md.parts.map(p => p.geo.userData.fine || p.geo), md.parts.some(p => [p.mat].flat().some(q => q.side === 2))), m: m.elements, ob: it._ob || it[12] || null, items: g.items });
    }
    for (const { geos: gs, m, it } of V.vegetationShapes(data.vegetation, data.vegEnv, detail)) list.push({ mesh: mesh(gs, gs), m, ob: it._ob || null });
    return buildShots(data.towns.parts, geos, list);
}

// ---------- Forma de los árboles y las rocas para chocar con ellos (World.vegBlocked) ----------
const NONE = [], TRUNK_R = 0.04, ROCK_STEP = 0.45;   // medio cuerpo contra un tronco (0,32 m); lo que se sube andando (m)
const RING = Array.from({ length: 8 }, (_, i) => [Math.cos(i * Math.PI / 4) * 0.035, Math.sin(i * Math.PI / 4) * 0.035]);
const TREE_PROPS = new Set(['streetTree', 'tree', 'poplar', 'pine', 'palm', 'deadTree', 'festiveTree']);
// Altura de una roca en (mx, my) (la más alta de las cuatro casillas de alrededor, mezcladas), o -Infinity
function rockAt(t, mx, my) {
    const u = (mx - t.x0) / t.d - 0.5, v = (my - t.y0) / t.d - 0.5, i = Math.floor(u), j = Math.floor(v), n = t.n;
    if (i < 0 || j < 0 || i >= n - 1 || j >= n - 1) return -Infinity;
    const fu = u - i, fv = v - j, k = j * n + i, h = t.h;
    const z = (h[k] * (1 - fu) + h[k + 1] * fu) * (1 - fv) + (h[k + n] * (1 - fu) + h[k + n + 1] * fu) * fv;
    return z > t.lo + 0.02 ? z : -Infinity;
}
const vert = (e, a, i) => [e[0] * a.getX(i) + e[4] * a.getY(i) + e[8] * a.getZ(i) + e[12], e[1] * a.getX(i) + e[5] * a.getY(i) + e[9] * a.getZ(i) + e[13], e[2] * a.getX(i) + e[6] * a.getY(i) + e[10] * a.getZ(i) + e[14]];
// Rejilla de alturas de una roca (casillas de 0,24 m) con los triángulos del modelo; sin modelo, un montículo
function rockField(shape, ob, x, y, g, rad, top) {
    const d = 0.03, lo = g - 1.2, tris = [];
    let r = rad / S;
    if (shape) {
        const P = [];
        for (const geo of shape.geos) {
            const a = geo.attributes.position, ix = geo.index, n = ix ? ix.count : a.count, vs = Array.from({ length: a.count }, (_, i) => vert(shape.m, a, i));
            for (let i = 0; i < n; i++) P.push(vs[ix ? ix.getX(i) : i]);
        }
        r = 0;
        for (const p of new Set(P)) { p[0] = (p[0] + HALF) / S; p[2] = (p[2] + HALF) / S; r = Math.max(r, Math.abs(p[0] - x), Math.abs(p[2] - y)); }
        for (let i = 0; i + 2 < P.length; i += 3) tris.push([P[i], P[i + 1], P[i + 2]]);
    }
    const n = Math.ceil((r + d * 2) * 2 / d), t = { ob, x, y, r, x0: x - n * d / 2, y0: y - n * d / 2, d, n, lo, hi: top, h: new Float32Array(n * n).fill(lo) };
    if (!tris.length) {
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const q = Math.hypot(t.x0 + (i + 0.5) * d - x, t.y0 + (j + 0.5) * d - y) / r; if (q < 1) t.h[j * n + i] = lo + (top - lo) * Math.sqrt(1 - q * q * 0.7); }
        return t;
    }
    t.hi = -Infinity;
    for (const [A, B, C] of tris) {
        const den = (B[2] - C[2]) * (A[0] - C[0]) + (C[0] - B[0]) * (A[2] - C[2]);
        t.hi = Math.max(t.hi, A[1], B[1], C[1]);
        if (Math.abs(den) < 1e-9) continue;
        const f = (v, o) => Math.max(0, Math.min(n - 1, Math.floor((v - o) / d)));
        for (let j = f(Math.min(A[2], B[2], C[2]), t.y0); j <= f(Math.max(A[2], B[2], C[2]), t.y0); j++) for (let i = f(Math.min(A[0], B[0], C[0]), t.x0); i <= f(Math.max(A[0], B[0], C[0]), t.x0); i++) {
            const px = t.x0 + (i + 0.5) * d, py = t.y0 + (j + 0.5) * d;
            const u = ((B[2] - C[2]) * (px - C[0]) + (C[0] - B[0]) * (py - C[2])) / den, v = ((C[2] - A[2]) * (px - C[0]) + (A[0] - C[0]) * (py - C[2])) / den, w = 1 - u - v;
            if (u < -0.001 || v < -0.001 || w < -0.001) continue;
            const h = u * A[1] + v * B[1] + w * C[1];
            if (h > t.h[j * n + i]) t.h[j * n + i] = h;
        }
    }
    return t;
}
// Centro y radio del tronco a la altura del cuerpo, medidos en el modelo
function trunkField(shape, x, y, g, s) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    if (shape) for (const geo of shape.geos) {
        const a = geo.attributes.position, end = Math.min(a.count, geo.userData.trunk || (Number.isFinite(geo.drawRange.count) ? geo.drawRange.count : a.count));
        for (let i = 0; i < end; i++) {
            const p = vert(shape.m, a, i);
            if (p[1] < g + 0.25 || p[1] > g + 1.7) continue;
            x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[2]); y1 = Math.max(y1, p[2]);
        }
    }
    const r = Math.max(x1 - x0, y1 - y0) / 2;
    if (!(r > 0.05 && r < 0.9 * s)) return { x, y, r: 0.34 * s / S };
    return { x: ((x0 + x1) / 2 + HALF) / S, y: ((y0 + y1) / 2 + HALF) / S, r: r * 0.95 / S };
}

let initPromise = null;
export function initWorld() {
    if (initPromise) return initPromise;
    initPromise = (async () => {
        const t0 = performance.now();
        const { generateWorldData, POI_VISUAL_SCALE } = await import('./Terrain3D.js');
        // (los modelos que se dibujan, para que las balas choquen con ellos; si no cargan, con sus cajas)
        const [data, solids] = await Promise.all([generateWorldData(), loadSolids().catch(e => (console.warn('[World] Balas sin modelos:', e), null))]);
        const W = World;
        W.poiScale = POI_VISUAL_SCALE || 1;   // los pueblos se dibujan más grandes que su zona lógica
        W._groundAt = data.groundAt;
        const NN = N * N;
        W.ground = new Float32Array(NN);
        W.water = new Uint8Array(NN);
        W.ice = new Uint8Array(NN);   // 1 = pared de un bloque de hielo (iceStep)
        W.sea = new Uint8Array(NN);   // 1 = mar (los ríos y lagos, no)
        W.blocked = new Uint8Array(NN);
        W.solidLo = new Float32Array(NN).fill(1e9);
        W.solidHi = new Float32Array(NN).fill(-1e9);
        W.canopy = new Float32Array(NN);
        W.canopyLo = new Float32Array(NN).fill(1e9);
        W.canopyHi = new Float32Array(NN).fill(-1e9);
        W.cover = new Uint8Array(NN); // 1 = cobertura dura (muro, roca, coche), 2 = blanda (árbol)
        W.res = new Uint8Array(NN);   // material que se recolecta aquí (ver RESOURCE_MAT)

        for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
            const k = j * N + i, mx = centerOf(i), my = centerOf(j);
            W.ground[k] = data.groundAt(mx, my);
            const t = data.terrainAt(mx, my);
            for (const [a, b] of [[0, 0], [-0.1, -0.1], [0.1, -0.1], [-0.1, 0.1], [0.1, 0.1]]) if (data.iceAt(mx + a, my + b)) W.ice[k] = 1;
            const sea = data.seaLevel ?? -0.4;
            const inland = Number.isFinite(data.waterSurfaceAt(mx, my));
            W.water[k] = t < sea - 2.4 && !inland ? 2 : t < sea - 0.1 ? 1 : 0;
            W.sea[k] = t < sea - 0.1 && !inland ? 1 : 0;
            // Ríos y lagos: se cruzan enteros, también por lo hondo (se va siempre a 1 m bajo el agua: groundAt)
            const bw = data.bodyWaterAt ? data.bodyWaterAt(mx, my) : NaN;
            if (bw === bw) W.water[k] = Math.max(W.water[k], bw - t > 0.1 ? 1 : 0);
        }

        // Edificios y objetos de los pueblos
        const solidCell = new Uint8Array(NN);
        const treeCell = new Uint8Array(NN);
        W._solidCell = solidCell;
        W._treeCell = treeCell;
        // Objetos rompibles: lo que aportan a la rejilla se guarda aparte (contribuciones por celda)
        // y se aplica después de lo fijo, para poder quitarlo al romperse
        W.objects = [];
        W.cellObjs = new Map();       // celda -> [contribuciones]
        W.brokenObjects = new Set();
        W.hits = new Set();           // objetos golpeados hace poco (los trozos que saltan: Fx3D.js)
        W.breaks = [];                // últimas roturas { x, y, z, mat, kind, at } (efectos de la vista)
        const contribs = [];
        const newObject = (o) => { const ob = { id: W.objects.length, alive: true, cells: [], items: [], ...o }; W.objects.push(ob); return ob; };
        const addContrib = (ob, c) => { c.obj = ob.id; contribs.push(c); };
        const propObj = new Map();    // grupo de Towns3D -> objeto
        rasterizeParts(data.towns.parts, (k, lo, hi, thick, res, prop) => {
            const g = W.ground[k];
            if (hi < g + 0.4) return;
            if (prop) {
                let ob = propObj.get(prop);
                if (!ob) { ob = newObject({ kind: 'prop', name: prop.name, items: prop.items, vol: [0, 0, 0, 0] }); propObj.set(prop, ob); }
                ob.vol[res] += (hi - lo) * Math.max(thick, 0.3);
                ob.g = Math.min(ob.g ?? g, g); ob.top = Math.max(ob.top ?? hi, hi);
                addContrib(ob, {
                    k, lo, hi,
                    res: lo < g + 1.5 && hi > g + 0.5 ? res : 0,
                    blk: lo < g + 1.2 && hi > g + 1.4 && thick >= 0.4,
                    sol: hi > g + 0.9 && lo < g + 1.0,
                });
                return;
            }
            if (lo < g + 1.5 && hi > g + 0.5 && (!W.res[k] || res === 3)) W.res[k] = res;
            if (lo < W.solidLo[k]) W.solidLo[k] = lo;
            if (hi > W.solidHi[k]) W.solidHi[k] = hi;
            // Bloquea el paso si ocupa la altura del cuerpo y no se puede saltar (≤ 1.4 m)
            if (lo < g + 1.2 && hi > g + 1.4 && thick >= 0.4) W.blocked[k] = 1;
            if (hi > g + 0.9 && lo < g + 1.0) solidCell[k] = 1;
        });

        // Interiores de los edificios: la IA no entra (bloqueado), cuentan como cobertura por fuera y
        // se pican desde fuera; el jugador sí entra (World.isIndoor) y choca con las piezas de mapMatch
        W.indoor = new Uint16Array(NN);
        W.indoorTop = new Float32Array(NN);
        W.mapMatch = { builds: data.towns.mapPieces || [] };
        W.chestEdits = data.edits?.chests || null;   // sitios y número de cofres puestos en el editor
        W.worldConfig = data.edits?.config || null;  // tormenta y Storm Surge del editor (Match.js)
        (data.towns.indoor || []).forEach((r, n) => {
            const i0 = cellX(r.x0 + 1e-4), i1 = cellX(r.x1 - 1e-4), j0 = cellX(r.y0 + 1e-4), j1 = cellX(r.y1 - 1e-4);
            for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
                const k = j * N + i;
                W.indoor[k] = n + 1;
                W.indoorTop[k] = r.top;
                W.blocked[k] = 1;
                W.solidLo[k] = Math.min(W.solidLo[k], W.ground[k] - 1);
                W.solidHi[k] = Math.max(W.solidHi[k], r.top);
                solidCell[k] = 1;
                if (i === i0 || i === i1 || j === j0 || j === j1) W.res[k] = r.res;
            }
        });

        // Vida y material de los objetos de los pueblos (por nombre o por el volumen de sus piezas)
        for (const ob of propObj.values()) {
            const v = ob.vol;
            ob.mat = PROP_MAT[ob.name] || RESOURCE_MAT[v[3] >= v[1] && v[3] >= v[2] ? 3 : v[1] >= v[2] ? 1 : 2];
            delete ob.vol;
            let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
            for (const it of ob.items) { minX = Math.min(minX, it[0]); maxX = Math.max(maxX, it[0]); minZ = Math.min(minZ, it[2]); maxZ = Math.max(maxZ, it[2]); }
            ob.x = ((minX + maxX) / 2 + HALF) / S; ob.y = ((minZ + maxZ) / 2 + HALF) / S;
            const size = Math.max(maxX - minX, maxZ - minZ, ob.top - ob.g);
            ob.maxHp = ob.hp = Math.round(OBJ_HP[ob.mat] * (size < 1.5 ? 0.5 : size > 6 ? 1.5 : 1));
            if (ob.name === 'vigia' || ob.name === 'vigiaConsola') { ob.fixed = true; ob.maxHp = ob.hp = 1e9; }   // Vigías: indestructibles (y sin materiales)
        }

        // Cada pieza sabe de qué objeto es: una vista que se crea después (el simulador tiene dos)
        // dibuja ya ocultos los que están rotos (Towns3D Kit.build, Vegetation3D)
        for (const ob of propObj.values()) for (const it of ob.items) it._ob = ob;
        // Objetos apoyados en piezas de un edificio (máquinas de una azotea): se rompen si la pieza cae (Builds.damage)
        for (const [g, ob] of propObj) if (g.on) for (const q of g.on) (q._props || (q._props = [])).push(ob);

        // Tejados a dos aguas (objetos 'roof' de Towns3D.gableRoof): casillas que cubre cada uno, para
        // pisarlos con su forma (solidSurfaceAt)
        W.roofCells = new Map();
        for (const ob of propObj.values()) {
            const it = ob.items.find(i => i.roof);
            if (!it) continue;
            ob.roof = it.roof;
            const r = Math.hypot(ob.roof.span, ob.roof.len) / 2 / S, cx = (ob.roof.x + HALF) / S, cy = (ob.roof.z + HALF) / S;
            for (let j = cellX(cy - r); j <= cellX(cy + r); j++) for (let i = cellX(cx - r); i <= cellX(cx + r); i++) {
                if (i < 0 || j < 0 || i >= N || j >= N || roofHeight(ob.roof, centerOf(i), centerOf(j), CELL) === -Infinity) continue;
                const k = j * N + i;
                if (!W.roofCells.has(k)) W.roofCells.set(k, []);
                W.roofCells.get(k).push(ob);
            }
        }

        // Contenedores y muros de ladrillo de los patios: con su forma, cajas giradas en unidades de mapa. Los abiertos (se entra: el humano) tienen
        // paredes que cortan el paso, suelo y techo que se pisan (thinAt / thinSurfaceAt / thinBlocked); los cerrados, una caja.
        // Por casillas de 1 unidad
        W.thinGrid = new Map();
        W.thinCells = new Uint8Array(NN);   // casillas de la rejilla de 2 m con algún contenedor
        for (const ob of propObj.values()) {
            const own = /^(slipShip|fishRack)$/.test(ob.name || '');   // (barco en su grada y secadero: solo sus piezas derechas)
            if (!own && !/^shipContainer|^brickWall$/.test(ob.name || '')) continue;
            ob.thin = true;
            for (const it of ob.items) {
                if (own && (it[11] || Math.abs(it[7]) > 0.25 || Math.abs(it[9]) > 0.25)) continue;
                const a = it[8] || 0, t = { ob, x: (it[0] + HALF) / S, y: (it[2] + HALF) / S, hx: it[3] / 2 / S, hy: it[5] / 2 / S, c: Math.cos(a), s: Math.sin(a), lo: it[1], hi: it[1] + it[4] };
                const r = Math.hypot(t.hx, t.hy) + 0.06;
                for (let j = Math.floor(t.y - r); j <= Math.floor(t.y + r); j++) for (let i = Math.floor(t.x - r); i <= Math.floor(t.x + r); i++) {
                    const k = i + ',' + j;
                    if (!W.thinGrid.has(k)) W.thinGrid.set(k, []);
                    W.thinGrid.get(k).push(t);
                }
            }
        }

        W.furn = new Map();
        for (const ob of propObj.values()) {
            if (ob.name !== 'mueble') continue;
            ob.furn = true;
            for (const it of ob.items) {
                const a = it[8] || 0, t = { ob, x: (it[0] + HALF) / S, y: (it[2] + HALF) / S, hx: it[3] / 2 / S, hy: it[5] / 2 / S, c: Math.cos(a), s: Math.sin(a), lo: it[1], hi: it[1] + it[4] };
                const r = Math.hypot(t.hx, t.hy) + 0.05;
                for (let j = Math.floor(t.y - r); j <= Math.floor(t.y + r); j++) for (let i = Math.floor(t.x - r); i <= Math.floor(t.x + r); i++) {
                    const k = i + ',' + j;
                    if (!W.furn.has(k)) W.furn.set(k, []);
                    W.furn.get(k).push(t);
                }
            }
        }

        // Sitios de cofre fuera de los edificios, en lo importante de las zonas abiertas: uno junto a cada
        // pieza grande (meteorito y campamento de Socavón, contenedores, aviones, coches de carreras,
        // chatarra, caravanas...), de espaldas a ella; en los contenedores abiertos, dentro
        W.openSlots = [];
        const near = (x, y) => W.openSlots.some(o => Math.hypot(o.x - x, o.y - y) < 0.35);
        for (const ob of propObj.values()) {
            if (!OPEN_CHEST.has(ob.name) || !ob.items.length) continue;
            let big = ob.items[0];
            for (const it of ob.items) if (it[3] * it[4] * it[5] > big[3] * big[4] * big[5]) big = it;
            const a = big[8] || 0, ca = Math.cos(a), sa = Math.sin(a);
            const ox = (big[0] + HALF) / S, oy = (big[2] + HALF) / S;
            if (/^shipContainer(Open|Thru)$/.test(ob.name)) {   // (contenedor abierto: en el suelo de dentro)
                if (!near(ox, oy)) W.openSlots.push({ x: ox, y: oy, z: big[1] + 0.2, rot: a, inBox: true });
                continue;
            }
            // Lados de la caja más grande (los largos primero), a 1 m de ella
            const hx = big[3] / 2 + 1.0, hz = big[5] / 2 + 1.0;
            const sides = [[0, hz], [0, -hz], [hx, 0], [-hx, 0]];
            if (big[3] > big[5]) sides.sort((p, q) => Math.abs(q[1]) - Math.abs(p[1])); else sides.sort((p, q) => Math.abs(q[0]) - Math.abs(p[0]));
            for (const [lx, lz] of sides) {
                const x = ox + (lx * ca + lz * sa) / S, y = oy + (-lx * sa + lz * ca) / S;
                if (x < 1 || y < 1 || x > 99 || y > 99) continue;
                const k = idxOf(x, y);
                if (!W.isWalkable(x, y) || W.indoor[k] || W.water[k] || W.thinAt(x, y) || near(x, y)) continue;
                if (Math.abs(W.ground[k] - big[1]) > 1.2) continue;   // (no en una cuesta)
                if (!W.chestClear({ x, y, z: W.ground[k] })) continue;   // (ni contra otro objeto)
                W.openSlots.push({ x, y, z: W.ground[k], rot: Math.atan2(x - ox, y - oy) });
                break;
            }
        }

        // Vegetación: rocas sólidas, copas de árbol que tapan la vista (cada ejemplar es un objeto rompible)
        const veg = data.vegetation;
        W.veg = new Map();
        W.rockCells = new Uint8Array(NN);
        const shapeOf = new Map(solids ? solids.V.vegetationShapes(veg, data.vegEnv, solids.detail).map(v => [v.it, v]) : []);
        const addVeg = (t) => {
            const m = t.r + 0.08;
            for (let j = Math.floor(t.y - m); j <= Math.floor(t.y + m); j++) for (let i = Math.floor(t.x - m); i <= Math.floor(t.x + m); i++) {
                const k = i + ',' + j;
                if (!W.veg.has(k)) W.veg.set(k, []);
                W.veg.get(k).push(t);
            }
        };
        const addCanopy = (ob, x, y, dens, lo, hi, wide = 1) => {   // (wide: casillas a cada lado; los viejos, 2)
            const ci = cellX(x), cj = cellX(y);
            for (let dj = -wide; dj <= wide; dj++) for (let di = -wide; di <= wide; di++) {
                if (wide > 1 && Math.hypot(di, dj) > 2.3) continue;
                const i = ci + di, j = cj + dj;
                if (i < 0 || j < 0 || i >= N || j >= N) continue;
                const w = di === 0 && dj === 0 ? 1 : (di && dj ? 0.3 : 0.55);
                addContrib(ob, { k: j * N + i, can: dens * w, cLo: lo, cHi: hi });
            }
        };
        const tree = (it, dens, lo, top, hp, trunk) => {
            const [x, y, g, s] = it;
            const ob = newObject({ kind: 'tree', mat: 'wood', items: [it], x, y, g, top, r: 0.75 * s, hp: Math.round(hp * s) });
            it._ob = ob;
            ob.maxHp = ob.hp;
            const { leaves, wide } = shapeOf.get(it)?.geos[0].userData || {};   // (los pinos altos tienen el tronco desnudo: por ahí se ve)
            addCanopy(ob, x, y, dens, leaves ? g + leaves[0] * s : lo, leaves ? g + leaves[1] * s : top, wide);
            const T = trunkField(shapeOf.get(it), x, y, g, s);
            addVeg({ ob, x: T.x, y: T.y, r: T.r, lo: g, hi: trunk ? top : lo + (top - lo) * 0.9 });
            if (trunk) addContrib(ob, { k: idxOf(x, y), tree: true, res: 1, resForce: true, trunk: true });
        };
        for (const it of veg.pine.concat(veg.snowPine)) tree(it, 0.55, it[2] + 1.1, it[2] + 9 * it[4], 150, true);
        for (const it of veg.round) tree(it, 0.45, it[2] + 2.3 * it[4], it[2] + 7 * it[4], 150, true);
        for (const it of veg.cactus) tree(it, 0.15, it[2], it[2] + 3.4 * it[4], 70, false);
        // Arbustos grandes: se atraviesan, esconden (bushOf) y se rompen a golpes
        W.bushes = []; W.bushAt = new Uint16Array(NN);
        for (const it of veg.bush || []) {
            const [x, y, g, s, sy] = it, r = 3.1 * s, ob = newObject({ kind: 'tree', bush: true, mat: 'wood', items: [it], x, y, g, top: g + 3.4 * sy, r, hp: 90 });
            it._ob = ob; ob.maxHp = ob.hp;
            W.bushes.push(ob);
            for (let j = cellX(y - r / S); j <= cellX(y + r / S); j++) for (let i = cellX(x - r / S); i <= cellX(x + r / S); i++) if (i >= 0 && j >= 0 && i < N && j < N) W.bushAt[j * N + i] = W.bushes.length;
            addContrib(ob, { k: idxOf(x, y), trunk: true });
        }
        for (const it of veg.rock) {
            const [x, y, g, s, sy] = it;
            const rad = 1.05 * s, top = g - 0.2 + 1.1 * sy;
            const ob = newObject({ kind: 'rock', mat: 'stone', items: [it], x, y, g, top, hp: Math.round(Math.min(600, Math.max(150, 220 * s))) });
            it._ob = ob;
            ob.maxHp = ob.hp;
            const F = rockField(shapeOf.get(it), ob, x, y, g, rad, top);
            ob.top = F.hi; ob.r = F.r * S;
            addVeg(F);
            // Casillas de los bots: lo que ocupa de verdad en cada una
            for (let j = cellX(y - F.r); j <= cellX(y + F.r); j++) for (let i = cellX(x - F.r); i <= cellX(x + F.r); i++) {
                if (i < 0 || j < 0 || i >= N || j >= N) continue;
                const k = j * N + i;
                let hi = -Infinity, tall = 0;
                for (let v = 0.5; v < 5; v++) for (let u = 0.5; u < 5; u++) {
                    const h = rockAt(F, (i + u / 5) * CELL, (j + v / 5) * CELL);
                    if (h > hi) hi = h;
                    if (h > W.ground[k] + 0.9) tall++;
                }
                if (hi < W.ground[k] + 0.3) continue;
                W.rockCells[k] = 1;
                addContrib(ob, { k, lo: g - 1, hi, res: 2, resForce: true, blk: tall >= 6, sol: hi > W.ground[k] + 0.9 });
            }
        }
        // (y los árboles que son piezas de un pueblo)
        for (const ob of propObj.values()) if (TREE_PROPS.has(ob.name)) for (const it of ob.items) {
            if (it[4] > 1.5 && Math.max(it[3], it[5]) < 1.6) { addVeg({ ob, x: (it[0] + HALF) / S, y: (it[2] + HALF) / S, r: Math.max(it[3], it[5]) * 0.45 / S, lo: it[1], hi: it[1] + it[4] }); break; }
        }

        W.openSlots = W.openSlots.filter(q => W.chestClear(q));   // (los cofres de al lado de los contenedores, tampoco contra una roca)
        W.shots = shotShapes(data, solids);   // formas de verdad, para la línea de tiro

        // Valores fijos (sin objetos) para recalcular las celdas al romper o restaurar, y después los objetos
        W._base = {
            blocked: W.blocked.slice(), solidLo: W.solidLo.slice(), solidHi: W.solidHi.slice(), res: W.res.slice(),
            canopy: W.canopy.slice(), canopyLo: W.canopyLo.slice(), canopyHi: W.canopyHi.slice(),
            solidCell: solidCell.slice(), treeCell: treeCell.slice(),
        };
        for (const c of contribs) {
            applyContrib(W, c);
            let list = W.cellObjs.get(c.k);
            if (!list) W.cellObjs.set(c.k, list = []);
            list.push(c);
            const ob = W.objects[c.obj];
            if (ob.thin) W.thinCells[c.k] = 1;
            if (ob.cells[ob.cells.length - 1] !== c.k) ob.cells.push(c.k);
        }
        for (const ob of W.objects) ob.cells = [...new Set(ob.cells)];

        // Celdas de cobertura: transitables y pegadas a algo que tape el cuerpo
        for (let k = 0; k < NN; k++) updateCover(W, k);

        W._g = new Float32Array(NN);
        W._came = new Int32Array(NN);
        W._stamp = new Uint32Array(NN);
        W._closed = new Uint32Array(NN);
        W._run = 0;
        W._heap = new Heap(NN * 2);

        // Edificios por dentro: grafo de casillas (para los bots) y sitios para cofres (Towns3D.indoorNav)
        W.buildings = (data.towns.indoor || []).map((r) => {
            const nav = r.nav || { nodes: [], edges: [], doors: [] };
            const adj = nav.nodes.map(() => []);
            for (const [a, b, via] of nav.edges) {
                const A = nav.nodes[a], B = nav.nodes[b];
                const len = Math.hypot(A.x - B.x, A.y - B.y) + (via ? 0.3 : 0);
                adj[a].push({ to: b, via, len });
                adj[b].push({ to: a, via: via ? [...via].reverse() : null, len });
            }
            // Puertas que de verdad se pueden cruzar (alguna da contra la pared maciza del edificio de al
            // lado) y su punto de fuera en suelo transitable
            W._allDoorsOpen = true;   // (las hojas cerradas no cuentan: se abren)
            nav.doors = nav.doors.filter(d => {
                const z = nav.nodes[d.node].z + 1.0;
                return !(W.mapHit && W.mapHit(d.out[0], d.out[1], z, d.in[0], d.in[1], z));
            });
            W._allDoorsOpen = false;
            for (const d of nav.doors) {
                const w = W.nearestWalkable(d.out[0], d.out[1], 1);
                if (w) d.out = [w.x, w.y];
            }
            // Sin puerta útil no se entra: tampoco hay cofres dentro
            const P = (v) => ({ x: v[0], y: v[1], z: v[2] });
            const ramps = nav.edges.filter(e => e[2]).flatMap(([a, b, via]) => via.length === 6 ? [
                // Escalera en U (Towns3D): tramo A (via 0→1), descansillo y tramo B (via 4→5); upRest/downRest:
                // lo que queda de camino hasta la planta de arriba / de abajo
                { a, b, low: P(via[0]), high: P(via[1]), upRest: via.slice(2).map(P), downRest: [] },
                { a, b, low: P(via[4]), high: P(via[5]), upRest: [], downRest: via.slice(0, 4).reverse().map(P) },
            ] : [{
                // (el tramo son los dos últimos puntos; antes puede haber uno de aproximación en el rellano)
                a, b, low: P(via[via.length - 2]), high: P(via[via.length - 1]),
            }]);
            return { nav, adj, ramps, doorOf: new Map(nav.doors.map(d => [d.node, d])), slots: nav.doors.length ? (r.slots || []) : [] };
        });
        W.ready = true;
        console.log(`[World] IA 3D lista en ${Math.round(performance.now() - t0)} ms`);
        return W;
    })().catch(err => {
        console.warn('[World] No se pudo generar el mundo 3D para la IA; se usa la lógica 2D.', err);
        initPromise = null;
        return null;
    });
    return initPromise;
}

// Monta el mundo a partir de una copia ya generada (js/fast/worldCopy.js), sin Three.js ni DOM: los
// hilos de la simulación a cámara rápida. `groundAt` es la altura del suelo con los mismos datos.
export function restoreWorld(state, groundAt) {
    Object.assign(World, state);
    World._groundAt = groundAt;
    World._heap = new Heap(N * N * 2);
    World._curMatch = null;
    World.ready = true;
    initPromise = Promise.resolve(World);
    return World;
}
