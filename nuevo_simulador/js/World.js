// Mundo "físico" para la IA: el mismo terreno, edificios, árboles y rocas que dibuja la vista 3D,
// convertidos en una rejilla de 2 m que la simulación consulta para ver (línea de visión),
// moverse (caminos A* que rodean obstáculos) y cubrirse.
//
// Se genera una vez en segundo plano (initWorld). Mientras no está listo (o si falla la carga de
// Three.js), World.ready es false y la simulación usa su lógica 2D de siempre.
//
// Coordenadas: las de la simulación (mapa 0-100). Alturas: metros del mundo 3D.

const N = 400;              // celdas por lado
const CELL = 100 / N;       // 0.25 unidades de mapa = 2 m
const S = 8;                // metros por unidad de mapa (igual que Terrain3D)
const HALF = 50 * S;
const STEP_UP_MAX = 2.4;    // subida máxima entre celdas vecinas (m); más es un acantilado
const PATH_BUDGET = 6;      // búsquedas A* por tick de partida
const MAX_EXPANSIONS = 30000;

const clampI = (v) => v < 0 ? 0 : v >= N ? N - 1 : v;
const cellX = (mx) => clampI(Math.floor(mx / CELL));
const idxOf = (mx, my) => cellX(my) * N + cellX(mx);
const centerOf = (i) => (i + 0.5) * CELL;

export const World = {
    ready: false,
    budget: PATH_BUDGET,

    // --- Consultas básicas ---
    heightAt(mx, my) { return this._groundAt(mx, my); },
    isWater(mx, my) { return this.water[idxOf(mx, my)] > 0; },
    // ¿Dentro de un edificio con interior? (la IA no entra: esas celdas están bloqueadas para ella)
    isIndoor(mx, my) {
        if (!this.indoor || mx < 0 || my < 0 || mx > 100 || my > 100) return false;
        return this.indoor[idxOf(mx, my)] > 0;
    },
    isWalkable(mx, my) {
        if (mx < 0 || my < 0 || mx > 100 || my > 100) return false;
        const k = idxOf(mx, my);
        return !this.blocked[k] && this.water[k] !== 2;
    },

    beginTick() { this.budget = PATH_BUDGET; },

    // ¿Puede A ver a B? (ojos a eyeA/eyeB metros sobre el suelo). Terreno, edificios y rocas
    // tapan del todo; las copas de los árboles van "acumulando" opacidad.
    hasLineOfSight(ax, ay, bx, by, eyeA = 1.6, eyeB = 1.3) {
        const za = this._groundAt(ax, ay) + eyeA, zb = this._groundAt(bx, by) + eyeB;
        const dist = Math.hypot(bx - ax, by - ay);
        const steps = Math.ceil(dist / (CELL * 0.5));
        if (steps < 2) return true;
        const k0 = idxOf(ax, ay), k1 = idxOf(bx, by);
        const ind = this.indoor;
        let foliage = 0, inside = !!ind && (ind[k0] > 0 || ind[k1] > 0);
        for (let s = 1; s < steps; s++) {
            const t = s / steps;
            const k = idxOf(ax + (bx - ax) * t, ay + (by - ay) * t);
            if (k === k0 || k === k1) continue;
            const z = za + (zb - za) * t;
            if (this.ground[k] > z) return false;
            if (ind && ind[k]) {
                inside = true;
                if (z > this.indoorTop[k] && this.solidHi[k] > z) return false;
            } else if (this.solidHi[k] > z && this.solidLo[k] < z) return false;
            if (this.canopy[k] > 0 && this.canopyHi[k] > z && this.canopyLo[k] < z) {
                // dos muestras por celda: ~4 celdas de bosque cerrado (8 m) tapan del todo,
                // un bosque normal deja ver entre los troncos a 15-25 m
                foliage += this.canopy[k] * 0.12;
                if (foliage >= 1) return false;
            }
        }
        if (inside && this.mapHit && this.mapHit(ax, ay, za, bx, by, zb)) return false;
        return true;
    },

    // ¿Tiene el defensor el cuerpo tapado (le asoma solo la cabeza) por algo entre él y el atacante?
    bodyCovered(def, att) {
        const d = Math.hypot(att.x - def.x, att.y - def.y) || 1;
        const ux = (att.x - def.x) / d, uy = (att.y - def.y) / d;
        const body = this._groundAt(def.x, def.y) + 1.0;
        for (const r of [0.3, 0.55]) {
            const k = idxOf(def.x + ux * r, def.y + uy * r);
            if (this.solidHi[k] > body && this.solidLo[k] < body) return true;
        }
        return false;
    },

    // ¿Se puede ir andando en línea recta de A a B? (sin muros, mar ni acantilados hacia arriba)
    walkLine(ax, ay, bx, by) {
        const dist = Math.hypot(bx - ax, by - ay);
        const steps = Math.ceil(dist / (CELL * 0.5));
        let prev = idxOf(ax, ay);
        for (let s = 1; s <= steps; s++) {
            const t = s / steps;
            const k = idxOf(ax + (bx - ax) * t, ay + (by - ay) * t);
            if (k === prev) continue;
            if (this.blocked[k] || this.water[k] === 2) return false;
            if (this.ground[k] - this.ground[prev] > STEP_UP_MAX) return false;
            prev = k;
        }
        return true;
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
                if (this.hasLineOfSight(tx, ty, x, y, 1.6, 1.3)) continue;
                // Que no asome nada: hombros, cabeza y piernas también tapados (antes bastaba con el
                // pecho y se quedaban detrás de un coche con medio cuerpo fuera)
                const ex = this.exposure(x, y, tx, ty);
                if (ex >= 3) continue;
                const score = base + ex * 2.5;
                if (score >= bestScore) continue;
                bestScore = score; best = { x, y, exposure: ex };
            }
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
    rayBlocked(ax, ay, za, bx, by, zb) {
        const dist = Math.hypot(bx - ax, by - ay);
        const steps = Math.ceil(dist / (CELL * 0.35));
        const k0 = idxOf(ax, ay), k1 = idxOf(bx, by), ind = this.indoor;
        let inside = !!ind && (ind[k0] > 0 || ind[k1] > 0);
        for (let s = 1; s < steps; s++) {
            const t = s / steps;
            const k = idxOf(ax + (bx - ax) * t, ay + (by - ay) * t);
            if (k === k0 || k === k1) continue;
            const z = za + (zb - za) * t;
            if (this.ground[k] > z) return true;
            if (ind && ind[k]) {
                inside = true;
                if (z > this.indoorTop[k] && this.solidHi[k] > z) return true;
            } else if (this.solidHi[k] > z && this.solidLo[k] < z) return true;
        }
        return !!(inside && this.mapHit && this.mapHit(ax, ay, za, bx, by, zb));
    },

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

    // --- Navegación ---
    // Punto hacia el que debe caminar el agente ahora para llegar a (tx, ty) rodeando obstáculos.
    steer(agent, tx, ty, now) {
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
            nav.direct = !stuck && this.walkLine(agent.x, agent.y, tx, ty);
            if (nav.direct) nav.path = null;
            else if ((moved || stuck || !nav.path) && this.budget > 0) {
                this.budget--;
                nav.path = this.findPath(agent.x, agent.y, tx, ty);
                nav.idx = 0;
                nav.tx = tx; nav.ty = ty;
                if (stuck) { nav.stuckAt = now; nav.lastX = agent.x; nav.lastY = agent.y; }
            }
            if (moved && nav.direct) { nav.tx = tx; nav.ty = ty; }
            // Atajo: si ya se ve el siguiente punto del camino, saltarse el actual
            if (nav.path && nav.idx < nav.path.length - 1) {
                const nx = nav.path[nav.idx + 1];
                if (this.walkLine(agent.x, agent.y, nx.x, nx.y)) nav.idx++;
            }
        }
        if (nav.direct || !nav.path) return { x: tx, y: ty };
        let wp = nav.path[nav.idx];
        while (nav.idx < nav.path.length - 1 && Math.hypot(wp.x - agent.x, wp.y - agent.y) < 0.35) wp = nav.path[++nav.idx];
        return wp;
    },

    // A* sobre la rejilla (8 vecinos, sin cortar esquinas). Devuelve puntos de paso ya suavizados.
    findPath(sx, sy, tx, ty) {
        const start = idxOf(sx, sy), goal = idxOf(tx, ty);
        if (start === goal) return [{ x: tx, y: ty }];
        const g = this._g, came = this._came, stamp = this._stamp, closed = this._closed;
        const run = ++this._run;
        const gi = goal % N, gj = (goal / N) | 0;
        const h = (k) => { const dx = Math.abs(k % N - gi), dy = Math.abs(((k / N) | 0) - gj); return (dx + dy + (Math.SQRT2 - 2) * Math.min(dx, dy)) * 1.15; };
        const heap = this._heap; heap.clear();
        stamp[start] = run; g[start] = 0; came[start] = -1;
        heap.push(start, h(start));
        let bestK = start, bestH = Infinity, expanded = 0;
        const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
        while (heap.size) {
            const k = heap.pop();
            if (closed[k] === run) continue;
            closed[k] = run;
            if (k === goal) { bestK = k; break; }
            const hk = h(k);
            if (hk < bestH) { bestH = hk; bestK = k; }
            if (++expanded > MAX_EXPANSIONS) break;
            const ki = k % N, kj = (k / N) | 0;
            for (const [di, dj, base] of DIRS) {
                const ni = ki + di, nj = kj + dj;
                if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
                const nk = nj * N + ni;
                if (this.blocked[nk] || this.water[nk] === 2 || closed[nk] === run) continue;
                if (di && dj && (this.blocked[kj * N + ni] || this.blocked[nj * N + ki])) continue;
                const dh = this.ground[nk] - this.ground[k];
                if (dh > STEP_UP_MAX) continue;
                let cost = base * (this.water[nk] ? 2.2 : 1) + Math.abs(dh) * 0.35;
                if (this.canopy[nk] > 0.4) cost += 0.15; // el bosque cerrado se evita un poco
                const ng = g[k] + cost;
                if (stamp[nk] === run && ng >= g[nk]) continue;
                stamp[nk] = run; g[nk] = ng; came[nk] = k;
                heap.push(nk, ng + h(nk));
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
            while (j > i + 1 && !this.walkLine(a.x, a.y, pts[j].x, pts[j].y)) j--;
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
        const top = this.k[0], lk = this.k[--this.size], lp = this.p[this.size];
        let i = 0;
        for (;;) {
            let c = 2 * i + 1;
            if (c >= this.size) break;
            if (c + 1 < this.size && this.p[c + 1] < this.p[c]) c++;
            if (this.p[c] >= lp) break;
            this.k[i] = this.k[c]; this.p[i] = this.p[c]; i = c;
        }
        this.k[i] = lk; this.p[i] = lp;
        return top;
    }
}

// ---------- Construcción de la rejilla a partir de los datos del mundo 3D ----------
// Forma de cada pieza de los pueblos: rectángulo girado o círculo, y si su origen está en la base
const CENTERED = new Set(['cylc', 'sphere', 'ico', 'rock']);
const ROUND = new Set(['cyl', 'cylc', 'cone', 'sphere', 'dome', 'ico', 'rock']);
const SKIP_MATS = new Set(['neon', 'lamp', 'water', 'glass', 'pane']);
// Qué material se recolecta al picar cada pieza: 1 madera, 2 ladrillo/piedra, 3 metal
const WOOD_COLORS = new Set(['#8b5a2b', '#a0522d', '#6b4226', '#7a4b2a', '#6b4423']);
function resourceOf(type, mat, color, sx, sy, sz) {
    if (mat === 'metal' || type === 'cyl' || type === 'cylc') return 3;
    if (sy < 1.6 && Math.min(sx, sz) >= 1.5 && Math.max(sx, sz) <= 5) return 3; // coches, cajas metálicas
    if (WOOD_COLORS.has(String(color).toLowerCase())) return 1;
    return 2;
}
export const RESOURCE_MAT = [null, 'wood', 'stone', 'metal'];

function rasterizeParts(parts, put) {
    for (const [key, list] of parts) {
        const [type, mat] = key.split('|');
        if (SKIP_MATS.has(mat)) continue;
        for (const [x, y, z, sx, sy, sz, color, rx, ry, rz, tone, nr] of list) {
            if (nr) continue;   // piezas de los interiores: su física son las piezas de towns.mapPieces
            if (sy < 0.5 || Math.abs(rx) > 0.2 || Math.abs(rz) > 0.2) continue;
            if (Math.min(sx, sz) < 0.25) continue;
            const res = resourceOf(type, mat, color, sx, sy, sz);
            const lo = CENTERED.has(type) ? y - sy / 2 : y;
            const hi = type === 'dome' ? y + sy / 2 : lo + sy;
            const mx = (x + HALF) / S, my = (z + HALF) / S;
            const margin = 0.6; // m: que las paredes finas no dejen huecos entre celdas
            const round = ROUND.has(type);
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
                    put(j * N + i, lo, hi, Math.min(sx, sz), res);
                }
            }
        }
    }
}

let initPromise = null;
// Vista cenital del mundo 3D para el mapa 2D: el mismo terreno, agua, caminos, pueblos y
// bosques que se ven en 3D (con menos detalle: sin construcciones ni objetos pequeños).
const BIOME_RGB = [[60, 130, 200], [232, 238, 242], [227, 210, 154], [111, 184, 74], [181, 165, 96], [79, 150, 58], [150, 150, 150]];
function renderTopDown(data, W, size = 800) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const g = c.getContext('2d');
    const img = g.createImageData(size, size);
    const px = img.data, step = 100 / size;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const mx = (x + 0.5) * step, my = (y + 0.5) * step, o = (y * size + x) * 4;
        const t = data.terrainAt(mx, my);
        let r, gg, b;
        if (t < -0.5) {
            // Agua: más oscura cuanto más profunda
            const d = Math.min(1, (-t - 0.5) / 12);
            r = 70 - 40 * d; gg = 160 - 70 * d; b = 215 - 60 * d;
        } else {
            [r, gg, b] = BIOME_RGB[data.biomeAt(mx, my)] || BIOME_RGB[3];
            if (data.roadAt(mx, my)) { r = 138; gg = 131; b = 120; }
            // Sombreado del relieve (luz del noroeste) y un poco más claro en lo alto
            const e = 0.3;
            const dzx = data.groundAt(mx + e, my) - data.groundAt(mx - e, my);
            const dzy = data.groundAt(mx, my + e) - data.groundAt(mx, my - e);
            const shade = Math.max(0.55, Math.min(1.3, 1 - (dzx + dzy) * 0.045)) * (1 + Math.min(0.15, Math.max(0, t) / 400));
            r *= shade; gg *= shade; b *= shade;
            const k = idxOf(mx, my);
            // Copas de los árboles
            if (W.canopy[k] > 0.45) { const f = Math.min(0.6, W.canopy[k] * 0.6); r = r * (1 - f) + 40 * f; gg = gg * (1 - f) + 105 * f; b = b * (1 - f) + 40 * f; }
            // Edificios (tejados) y rocas/objetos altos
            const tall = W.solidHi[k] - W.ground[k];
            if (tall > 2.5 && W.blocked[k]) {
                const roof = W.res[k] === 2 ? [128, 128, 122] : [150, 92, 70];
                const f = Math.min(1, (tall - 2.5) / 3);
                r = r * (1 - f) + roof[0] * f; gg = gg * (1 - f) + roof[1] * f; b = b * (1 - f) + roof[2] * f;
            }
        }
        px[o] = r; px[o + 1] = gg; px[o + 2] = b; px[o + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    return c;
}

export function initWorld() {
    if (initPromise) return initPromise;
    initPromise = (async () => {
        const t0 = performance.now();
        const { generateWorldData } = await import('./Terrain3D.js');
        const data = await generateWorldData();
        const W = World;
        W._groundAt = data.groundAt;
        const NN = N * N;
        W.ground = new Float32Array(NN);
        W.water = new Uint8Array(NN);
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
            W.water[k] = t < -2.8 ? 2 : t < -0.5 ? 1 : 0;
        }

        // Edificios y objetos de los pueblos
        const solidCell = new Uint8Array(NN);
        rasterizeParts(data.towns.parts, (k, lo, hi, thick, res) => {
            const g = W.ground[k];
            if (hi < g + 0.4) return;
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

        // Vegetación: rocas sólidas, copas de árbol que tapan la vista
        const veg = data.vegetation;
        const addCanopy = (x, y, dens, lo, hi) => {
            const ci = cellX(x), cj = cellX(y);
            for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
                const i = ci + di, j = cj + dj;
                if (i < 0 || j < 0 || i >= N || j >= N) continue;
                const k = j * N + i, w = di === 0 && dj === 0 ? 1 : (di && dj ? 0.3 : 0.55);
                W.canopy[k] = Math.min(1, W.canopy[k] + dens * w);
                if (lo < W.canopyLo[k]) W.canopyLo[k] = lo;
                if (hi > W.canopyHi[k]) W.canopyHi[k] = hi;
            }
        };
        const treeCell = new Uint8Array(NN);
        for (const [x, y, g, s, sy] of veg.pine.concat(veg.snowPine)) { addCanopy(x, y, 0.55, g + 1.1, g + 9 * sy); treeCell[idxOf(x, y)] = 1; W.res[idxOf(x, y)] = 1; }
        for (const [x, y, g, s, sy] of veg.round) { addCanopy(x, y, 0.45, g + 2.3 * sy, g + 7 * sy); treeCell[idxOf(x, y)] = 1; W.res[idxOf(x, y)] = 1; }
        for (const [x, y, g, s, sy] of veg.cactus) addCanopy(x, y, 0.15, g, g + 3.4 * sy);
        for (const [x, y, g, s, sy] of veg.rock) {
            const rad = 1.6 * s, top = g - 0.2 + 1.1 * sy;
            const r = rad / S;
            for (let j = cellX(y - r); j <= cellX(y + r); j++) for (let i = cellX(x - r); i <= cellX(x + r); i++) {
                if (((centerOf(i) - x) * S) ** 2 + ((centerOf(j) - y) * S) ** 2 > rad * rad) continue;
                const k = j * N + i;
                W.solidLo[k] = Math.min(W.solidLo[k], g - 1);
                W.solidHi[k] = Math.max(W.solidHi[k], top);
                W.res[k] = 2;
                if (top > W.ground[k] + 1.4) W.blocked[k] = 1;
                if (top > W.ground[k] + 0.9) solidCell[k] = 1;
            }
        }

        // Celdas de cobertura: transitables y pegadas a algo que tape el cuerpo
        for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
            const k = j * N + i;
            if (W.blocked[k] || W.water[k] === 2) continue;
            let hard = false, soft = false;
            for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
                const n = k + dj * N + di;
                if (solidCell[n]) hard = true;
                else if (treeCell[n]) soft = true;
            }
            W.cover[k] = hard ? 1 : soft ? 2 : 0;
        }

        W._g = new Float32Array(NN);
        W._came = new Int32Array(NN);
        W._stamp = new Uint32Array(NN);
        W._closed = new Uint32Array(NN);
        W._run = 0;
        W._heap = new Heap(NN * 2);
        W.topDown = renderTopDown(data, W);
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
