// ===================== LÍNEA DE TIRO =====================
// ¿Hay algo del mapa entre el arma y el blanco? La rejilla de World (celdas de 2 m) no sirve para lo que
// está pegado a uno de los dos (se salta su celda) ni para lo fino (troncos, vallas, carteles): un bot
// podía darte a través de ello. Aquí se mira con la forma de verdad de cada pieza que se dibuja, y además
// las piezas de los edificios (Builds.mapHit), las puertas abiertas y el terreno fino.
// Las construcciones de los jugadores van aparte (Match.sightBetween): esas se pueden romper.
//
// World.shots = { f, kind, ob, start, list }: piezas y, por celda, cuáles la tocan. Solo datos, para
// que viaje a los hilos de la simulación rápida (fast/worldCopy.js).

const N = 400, CELL = 0.25, S = 8, HALF = 400;
const F = 15;                       // por pieza: centro (3), tamaño (3), giro (9)
const SKIP = new Set(['neon', 'lamp', 'water', 'glass', 'pane']);
const KIND = { box: 0, gable: 1, pyr: 2, cone: 3, cyl: 4, cylc: 5, sphere: 6, dome: 7, ico: 6, rock: 6, crag: 8 };
const RIM = 0.47;                   // (cilindros y conos: de 8 lados)
const DIRS8 = [...Array(8)].map((_, i) => [Math.cos(i * Math.PI / 4), Math.sin(i * Math.PI / 4)]);
const cell = (v) => Math.max(0, Math.min(N - 1, Math.floor(v / CELL)));

export function buildShots(W, parts) {
    const f = [], kind = [], ob = [], cells = [];
    const add = (k, x, y, z, sx, sy, sz, rx, ry, rz, o) => {
        const a = Math.cos(rx), b = Math.sin(rx), c = Math.cos(ry), d = Math.sin(ry), e = Math.cos(rz), g = Math.sin(rz);
        // Giro YXZ (el de Towns3D.Kit.build), por filas
        const R = [c * e + d * b * g, d * b * e - c * g, d * a, a * g, a * e, -b, c * b * g - d * e, d * g + c * b * e, c * a];
        const n = kind.length, mid = k === 5 || k === 6 ? 0 : 0.5;
        const ex = (Math.abs(R[0]) * sx + Math.abs(R[1]) * sy + Math.abs(R[2]) * sz) / 2, ez = (Math.abs(R[6]) * sx + Math.abs(R[7]) * sy + Math.abs(R[8]) * sz) / 2;
        const cx = x + R[1] * sy * mid, cz = z + R[7] * sy * mid;
        f.push(x, y, z, sx, sy, sz, ...R);
        kind.push(k); ob.push(o || null);
        const i0 = cell((cx - ex + HALF) / S), i1 = cell((cx + ex + HALF) / S), j1 = cell((cz + ez + HALF) / S);
        for (let j = cell((cz - ez + HALF) / S); j <= j1; j++) for (let i = i0; i <= i1; i++) cells.push(j * N + i, n);
    };
    for (const [key, list] of parts) {
        const [type, mat] = key.split('|');
        if ((SKIP.has(mat) && mat !== 'glass') || !(type in KIND)) continue;
        for (const it of list) {
            const [x, y, z, sx, sy, sz, , rx, ry, rz, , nr, piece] = it;
            if (it.door || (nr && !piece && !it._ob)) continue;   // (puertas: Builds.mapHit y doorThin)
            const d = [sx, sy, sz].sort((p, q) => p - q);
            if (mat === 'glass' && d[0] < 0.5) continue;     // (ventanas no; la cabina de un coche, sí)
            if (d[0] < 0.02 || d[1] < 0.3) continue;         // (cables, barras y postes finos)
            const g = mat === 'glass';                       // (el modelo del coche es más bajo que su caja)
            add(KIND[type], x, y, z, g ? sx * 0.9 : sx, g ? sy * 0.5 : sy, g ? sz * 0.9 : sz, rx || 0, ry || 0, rz || 0, piece || it._ob);
        }
    }
    for (const o of W.objects) {
        if (o.kind !== 'tree' && o.kind !== 'rock') continue;
        const it = o.items[0], s = it[3], x = o.x * S - HALF, z = o.y * S - HALF;
        if (o.kind === 'tree') add(4, x, o.g - 0.5, z, 0.8 * s, 3.4 * s + 0.5, 0.8 * s, 0, 0, 0, o);
        else add(6, x, o.g - 0.2, z, 3.1 * s, 1.94 * it[4], 2.4 * s, 0, it[7] || 0, 0, o);
    }
    const start = new Int32Array(N * N + 1);
    for (let i = 0; i < cells.length; i += 2) start[cells[i] + 1]++;
    for (let k = 0; k < N * N; k++) start[k + 1] += start[k];
    const at = start.slice(), list = new Int32Array(cells.length / 2);
    for (let i = 0; i < cells.length; i += 2) list[at[cells[i]]++] = cells[i + 1];
    return { f: Float32Array.from(f), kind: Uint8Array.from(kind), ob, start, list };
}

// ¿Cruza el segmento (A + D·t, metros) la pieza n? Con un extremo dentro no cuenta (metido en un arbusto).
let t0 = 0, t1 = 1;
const clip = (a, d, m) => {          // a + d·t <= m
    if (Math.abs(d) < 1e-9) return a <= m;
    const t = (m - a) / d;
    if (d > 0) { if (t < t1) t1 = t; } else if (t > t0) t0 = t;
    return t0 < t1;
};
function crosses(G, n, ax, ay, az, dx, dy, dz) {
    const f = G.f, o = n * F, k = G.kind[n];
    const px = ax - f[o], py = ay - f[o + 1], pz = az - f[o + 2], sx = f[o + 3], sy = f[o + 4], sz = f[o + 5];
    const X = (px * f[o + 6] + py * f[o + 9] + pz * f[o + 12]) / sx, U = (dx * f[o + 6] + dy * f[o + 9] + dz * f[o + 12]) / sx;
    const Y = (px * f[o + 7] + py * f[o + 10] + pz * f[o + 13]) / sy, V = (dx * f[o + 7] + dy * f[o + 10] + dz * f[o + 13]) / sy;
    const Z = (px * f[o + 8] + py * f[o + 11] + pz * f[o + 14]) / sz, Q = (dx * f[o + 8] + dy * f[o + 11] + dz * f[o + 14]) / sz;
    t0 = -1e9; t1 = 1e9;
    if (k === 6 || k === 7) {
        const a = U * U + V * V + Q * Q, b = X * U + Y * V + Z * Q, c = X * X + Y * Y + Z * Z - 0.25, D = b * b - a * c;
        if (D <= 0) return false;
        t0 = (-b - Math.sqrt(D)) / a; t1 = (-b + Math.sqrt(D)) / a;
        if (k === 7 && !clip(-Y, -V, 0)) return false;
    } else {
        if (!clip(-Y, -V, k === 5 ? 0.5 : 0)) return false;
        if (k === 8) {   // peñasco: dos pendientes por lado y tapa (World.CRAG_RINGS)
            if (!clip(Y, V, 1)) return false;
            for (const [a, d] of [[X, U], [-X, -U], [Z, Q], [-Z, -Q]]) if (!clip(2 * a + 0.311 * Y, 2 * d + 0.311 * V, 1) || !clip(2 * a + 0.766 * Y, 2 * d + 0.766 * V, 1.205)) return false;
            return t0 > 0 && t1 < 1;
        }
        if (k === 0 || k === 1) { if (!clip(Z, Q, 0.5) || !clip(-Z, -Q, 0.5)) return false; }
        if (k === 0) { if (!clip(Y, V, 1) || !clip(X, U, 0.5) || !clip(-X, -U, 0.5)) return false; }
        else if (k === 1 || k === 2) {
            if (!clip(Y + 2 * X, V + 2 * U, 1) || !clip(Y - 2 * X, V - 2 * U, 1)) return false;
            if (k === 2 && (!clip(Y + 2 * Z, V + 2 * Q, 1) || !clip(Y - 2 * Z, V - 2 * Q, 1))) return false;
        } else {
            if (k !== 3 && !clip(Y, V, k === 5 ? 0.5 : 1)) return false;
            for (const [c, s] of DIRS8) {
                const a = X * c + Z * s, d = U * c + Q * s;
                if (!(k === 3 ? clip(Y + a / RIM, V + d / RIM, 1) : clip(a, d, RIM))) return false;
            }
        }
    }
    return t0 > 0 && t1 < 1;
}

// ¿Tapa algo del mapa el tiro de (ax, ay) a (bx, by)? (unidades de mapa; za y zb, alturas absolutas en m)
export function shotBlocked(W, ax, ay, za, bx, by, zb) {
    if (W.mapHit && W.mapHit(ax, ay, za, bx, by, zb)) return true;
    const dx = (bx - ax) * S, dy = zb - za, dz = (by - ay) * S, L = Math.hypot(dx, dy, dz);
    const G = W.shots, ghost = W._curMatch?._ghost;
    if (G) {
        const X = ax * S - HALF, Z = ay * S - HALF;
        // Todas las celdas que pisa (una pieza puede salir en varias: se repite y da igual)
        const mx = bx - ax, my = by - ay, sx = mx > 0 ? 1 : -1, sy = my > 0 ? 1 : -1;
        let i = cell(ax), j = cell(ay);
        const n = Math.abs(cell(bx) - i) + Math.abs(cell(by) - j);
        const ux = mx ? CELL / Math.abs(mx) : Infinity, uy = my ? CELL / Math.abs(my) : Infinity;
        let tx = mx ? (mx > 0 ? (i + 1) * CELL - ax : ax - i * CELL) / Math.abs(mx) : Infinity;
        let ty = my ? (my > 0 ? (j + 1) * CELL - ay : ay - j * CELL) / Math.abs(my) : Infinity;
        for (let s = 0; s <= n; s++) {
            if (s) { if (tx < ty) { i += sx; tx += ux; } else { j += sy; ty += uy; } }
            if (i < 0 || j < 0 || i >= N || j >= N) break;
            const k = j * N + i;
            for (let q = G.start[k]; q < G.start[k + 1]; q++) {
                const p = G.list[q], o = G.ob[p];
                if (o && (o.static ? o.hp <= 0 || (ghost && ghost.get(o) <= 0) : !o.alive)) continue;   // (roto)
                if (crosses(G, p, X, za, Z, dx, dy, dz)) return true;
            }
        }
    }
    // Hojas de puertas abiertas (cajas finas giradas)
    if (W.doorThin) for (const h of W.doorThin) {
        const px = ax - h.x, py = ay - h.y, mx = bx - ax, my = by - ay;
        const u = px * h.c - py * h.s, v = px * h.s + py * h.c, du = mx * h.c - my * h.s, dv = mx * h.s + my * h.c;
        t0 = 0; t1 = 1;
        if (clip(u, du, h.hx) && clip(-u, -du, h.hx) && clip(v, dv, h.hy) && clip(-v, -dv, h.hy) && clip(za, dy, h.hi) && clip(-za, -dy, -h.lo)) return true;
    }
    // Terreno fino (cuanto más alto pasa, más largo el paso)
    for (let d = 0.3; d < L - 0.3;) {
        const t = d / L, over = za + dy * t - W.heightAt(ax + (bx - ax) * t, ay + (by - ay) * t);
        if (over < 0) return true;
        d += Math.max(0.5, over * 0.6);
    }
    return false;
}
