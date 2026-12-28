// ===================== LÍNEA DE TIRO =====================
// Con qué choca una bala del mapa: lo mismo que se ve, ni más ni menos. La usan igual el jugador
// (Human.castRay) y los bots (World.hasLineOfSight, rayBlocked, Match.sightBetween). Cajas y tejados, con
// su forma exacta; lo demás (coches, rocas, troncos, muebles, cúpulas...), con los triángulos del modelo
// que se dibuja. Aparte: las paredes de los edificios (Builds.mapHit), las puertas abiertas y el terreno.
// Las construcciones de los jugadores van por su lado (Builds.segmentHit). La rejilla de World (celdas de
// 2 m) queda para andar; para tiros no sirve: un tejado era una torre de cubos.
// No paran balas: hojas de los árboles, cristales transparentes ('pane'; los opacos, 'glass', sí), agua, cables y varillas.
//
// World.shots = { f, kind, ob, lo, hi, start, list, meshes }: piezas (lo, hi: de qué a qué altura) y, por celda, cuáles la tocan. Solo datos,
// para que viaje a los hilos de la simulación rápida (fast/worldCopy.js).

const N = 400, CELL = 0.25, S = 8, HALF = 400;
const F = 15;                       // caja, tejado o pirámide: centro (3), tamaño (3), giro (9) · malla: matriz inversa (12) y cuál es
const KIND = { box: 0, gable: 1, pyr: 2 }, MESH = 3;
const SKIP = new Set(['water', 'pane']);
const cell = (v) => Math.max(0, Math.min(N - 1, Math.floor(v / CELL)));

// ---------- Mallas ----------
// Triángulos (9 números cada uno) ordenados en un árbol de cajas. both: se ven por las dos caras
const LEAF = 4;
export function buildMesh(pos, both = false) {
    const n = pos.length / 9, ids = Array.from({ length: n }, (_, i) => i), box = [], link = [];
    const cen = (i, a) => pos[i * 9 + a] + pos[i * 9 + 3 + a] + pos[i * 9 + 6 + a];
    const node = (from, to) => {
        const k = link.length / 2, b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
        for (let i = from; i < to; i++) for (let v = 0; v < 9; v++) {
            const p = pos[ids[i] * 9 + v], a = v % 3;
            if (p < b[a]) b[a] = p;
            if (p > b[a + 3]) b[a + 3] = p;
        }
        box.push(...b); link.push(0, 0);
        if (to - from <= LEAF) { link[k * 2] = -from - 1; link[k * 2 + 1] = to - from; return k; }
        const d = [b[3] - b[0], b[4] - b[1], b[5] - b[2]], a = d[0] > d[1] && d[0] > d[2] ? 0 : d[1] > d[2] ? 1 : 2;
        const part = ids.slice(from, to).sort((p, q) => cen(p, a) - cen(q, a));
        for (let i = 0; i < part.length; i++) ids[from + i] = part[i];
        const mid = (from + to) >> 1;
        link[k * 2] = node(from, mid); link[k * 2 + 1] = node(mid, to);
        return k;
    };
    node(0, n);
    const tri = new Float32Array(n * 9);
    ids.forEach((id, i) => { for (let v = 0; v < 9; v++) tri[i * 9 + v] = pos[id * 9 + v]; });
    return { tri, box: Float32Array.from(box), link: Int32Array.from(link), both };
}
const stack = new Int32Array(64);
// Primer triángulo que cruza a + d·t con 0 < t < best (solo caras de delante: desde dentro se sale), o best
function meshHit(M, ax, ay, az, dx, dy, dz, best) {
    const { tri, box, link, both } = M, ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
    let sp = 0; stack[sp++] = 0;
    while (sp) {
        const k = stack[--sp], b = k * 6;
        let lo = 0, hi = best, p = (box[b] - ax) * ix, q = (box[b + 3] - ax) * ix;
        if (p > q) { const s = p; p = q; q = s; } if (p > lo) lo = p; if (q < hi) hi = q;
        p = (box[b + 1] - ay) * iy; q = (box[b + 4] - ay) * iy;
        if (p > q) { const s = p; p = q; q = s; } if (p > lo) lo = p; if (q < hi) hi = q;
        p = (box[b + 2] - az) * iz; q = (box[b + 5] - az) * iz;
        if (p > q) { const s = p; p = q; q = s; } if (p > lo) lo = p; if (q < hi) hi = q;
        if (lo > hi) continue;
        const l = link[k * 2], r = link[k * 2 + 1];
        if (l >= 0) { stack[sp++] = l; stack[sp++] = r; continue; }
        for (let i = -l - 1, e = i + r; i < e; i++) {
            const o = i * 9, x0 = tri[o], y0 = tri[o + 1], z0 = tri[o + 2];
            const ex = tri[o + 3] - x0, ey = tri[o + 4] - y0, ez = tri[o + 5] - z0, fx = tri[o + 6] - x0, fy = tri[o + 7] - y0, fz = tri[o + 8] - z0;
            const px = dy * fz - dz * fy, py = dz * fx - dx * fz, pz = dx * fy - dy * fx, det = ex * px + ey * py + ez * pz;
            if (both ? det === 0 : det <= 0) continue;
            const tx = ax - x0, ty = ay - y0, tz = az - z0, u = (tx * px + ty * py + tz * pz) / det;
            if (u < 0 || u > 1) continue;
            const qx = ty * ez - tz * ey, qy = tz * ex - tx * ez, qz = tx * ey - ty * ex, v = (dx * qx + dy * qy + dz * qz) / det;
            if (v < 0 || u + v > 1) continue;
            const t = (fx * qx + fy * qy + fz * qz) / det;
            if (t > 0 && t < best) best = t;
        }
    }
    return best;
}

// ---------- Todas las piezas del mapa ----------
// parts: cajas de los pueblos (Towns3D) · geos: { tipo: malla } de las que no son caja, tejado ni pirámide ·
// models: [{ mesh, m (matriz, 16 por columnas), ob, items }] de lo que se dibuja con modelo (sus cajas, items, no cuentan)
export function buildShots(parts, geos, models) {
    const f = [], kind = [], ob = [], lo = [], hi = [], cells = [], meshes = [], meshId = new Map(), hide = new Set();
    const put = (k, vals, o, x0, x1, y0, y1, z0, z1) => {
        const n = kind.length;
        for (let i = 0; i < F; i++) f.push(vals[i] || 0);
        kind.push(k); ob.push(o || null); lo.push(y0 - 0.01); hi.push(y1 + 0.01);
        const i0 = cell((x0 + HALF) / S), i1 = cell((x1 + HALF) / S), j1 = cell((z1 + HALF) / S);
        for (let j = cell((z0 + HALF) / S); j <= j1; j++) for (let i = i0; i <= i1; i++) cells.push(j * N + i, n);
    };
    const putMesh = (mesh, m, o) => {
        if (!meshId.has(mesh)) { meshId.set(mesh, meshes.length); meshes.push(mesh); }
        const [a, b, c, , d, e, g, , h, i, j, , x, y, z] = m, b0 = mesh.box;
        const A = e * j - g * i, B = g * h - d * j, C = d * i - e * h, det = a * A + b * B + c * C;
        if (!det) return;
        const R = [A, B, C, c * i - b * j, a * j - c * h, b * h - a * i, b * g - c * e, c * d - a * g, a * e - b * d].map(v => v / det);
        const T = [0, 3, 6].map(r => -(R[r] * x + R[r + 1] * y + R[r + 2] * z));
        const span = (k, o0) => { let u = o0, v = o0; for (let q = 0; q < 3; q++) { const p = m[q * 4 + k] * b0[q], r = m[q * 4 + k] * b0[q + 3]; u += Math.min(p, r); v += Math.max(p, r); } return [u, v]; };
        put(MESH, [...R, ...T, meshId.get(mesh)], o, ...span(0, x), ...span(1, y), ...span(2, z));
    };
    for (const md of models) {
        if (!md.mesh) continue;
        for (const it of md.items || []) hide.add(it);
        putMesh(md.mesh, md.m, md.ob);
    }
    for (const [key, list] of parts) {
        const [type, mat] = key.split('|');
        if (SKIP.has(mat) || (!(type in KIND) && !geos[type])) continue;
        for (const it of list) {
            const [x, y, z, sx, sy, sz, , rx = 0, ry = 0, rz = 0, , , piece] = it;
            if (it.door || hide.has(it)) continue;           // (puertas: Builds.mapHit y doorThin)
            const s = [sx, sy, sz].sort((p, q) => p - q);
            if (s[0] < 0.02 || s[1] < 0.08) continue;        // (cables y varillas)
            const a = Math.cos(rx), b = Math.sin(rx), c = Math.cos(ry), d = Math.sin(ry), e = Math.cos(rz), g = Math.sin(rz);
            // Giro YXZ (el de Towns3D.Kit.build), por filas
            const R = [c * e + d * b * g, d * b * e - c * g, d * a, a * g, a * e, -b, c * b * g - d * e, d * g + c * b * e, c * a];
            const o = piece || it._ob;
            if (type in KIND) {
                const ex = (Math.abs(R[0]) * sx + Math.abs(R[1]) * sy + Math.abs(R[2]) * sz) / 2, ez = (Math.abs(R[6]) * sx + Math.abs(R[7]) * sy + Math.abs(R[8]) * sz) / 2;
                const ey = (Math.abs(R[3]) * sx + Math.abs(R[4]) * sy + Math.abs(R[5]) * sz) / 2, cx = x + R[1] * sy / 2, cy = y + R[4] * sy / 2, cz = z + R[7] * sy / 2;
                put(KIND[type], [x, y, z, sx, sy, sz, ...R], o, cx - ex, cx + ex, cy - ey, cy + ey, cz - ez, cz + ez);
            } else putMesh(geos[type], [R[0] * sx, R[3] * sx, R[6] * sx, 0, R[1] * sy, R[4] * sy, R[7] * sy, 0, R[2] * sz, R[5] * sz, R[8] * sz, 0, x, y, z, 1], o);
        }
    }
    const start = new Int32Array(N * N + 1);
    for (let i = 0; i < cells.length; i += 2) start[cells[i] + 1]++;
    for (let k = 0; k < N * N; k++) start[k + 1] += start[k];
    const at = start.slice(), list = new Int32Array(cells.length / 2);
    for (let i = 0; i < cells.length; i += 2) list[at[cells[i]]++] = cells[i + 1];
    return { f: Float64Array.from(f), kind: Uint8Array.from(kind), ob, lo: Float32Array.from(lo), hi: Float32Array.from(hi), start, list, meshes };
}

// Dónde entra a + d·t (metros) en la pieza n, con 0 < t < best; si no, best
let t0 = 0, t1 = 1;
const clip = (a, d, m) => {          // a + d·t <= m
    if (Math.abs(d) < 1e-9) return a <= m;
    const t = (m - a) / d;
    if (d > 0) { if (t < t1) t1 = t; } else if (t > t0) t0 = t;
    return t0 < t1;
};
function enter(G, n, ax, ay, az, dx, dy, dz, best) {
    const f = G.f, o = n * F, k = G.kind[n];
    if (k === MESH) return meshHit(G.meshes[f[o + 12]],
        ax * f[o] + ay * f[o + 1] + az * f[o + 2] + f[o + 9], ax * f[o + 3] + ay * f[o + 4] + az * f[o + 5] + f[o + 10], ax * f[o + 6] + ay * f[o + 7] + az * f[o + 8] + f[o + 11],
        dx * f[o] + dy * f[o + 1] + dz * f[o + 2], dx * f[o + 3] + dy * f[o + 4] + dz * f[o + 5], dx * f[o + 6] + dy * f[o + 7] + dz * f[o + 8], best);
    const px = ax - f[o], py = ay - f[o + 1], pz = az - f[o + 2], sx = f[o + 3], sy = f[o + 4], sz = f[o + 5];
    const Y = (px * f[o + 7] + py * f[o + 10] + pz * f[o + 13]) / sy, V = (dx * f[o + 7] + dy * f[o + 10] + dz * f[o + 13]) / sy;
    t0 = -1e9; t1 = 1e9;
    if (!clip(-Y, -V, 0) || !clip(Y, V, 1)) return best;
    const X = (px * f[o + 6] + py * f[o + 9] + pz * f[o + 12]) / sx, U = (dx * f[o + 6] + dy * f[o + 9] + dz * f[o + 12]) / sx;
    const Z = (px * f[o + 8] + py * f[o + 11] + pz * f[o + 14]) / sz, Q = (dx * f[o + 8] + dy * f[o + 11] + dz * f[o + 14]) / sz;
    const h = k === 0 ? 0 : 0.5, hz = k === 2 ? 0.5 : 0;     // (los faldones se van cerrando con la altura)
    if (!clip(X + h * Y, U + h * V, 0.5) || !clip(h * Y - X, h * V - U, 0.5) || !clip(Z + hz * Y, Q + hz * V, 0.5) || !clip(hz * Y - Z, hz * V - Q, 0.5)) return best;
    return t0 > 0 && t0 < best ? t0 : best;
}

// ---------- Furgonetas de reinicio (dúos) ----------
// Son de cada partida, no del mapa: van aparte, con su modelo (W.vanMesh)
const vanPoses = new WeakMap();
// Cómo está puesta: el giro en el que su planta (2,2 x 5,6 m) pisa menos cosas, apoyada en la cuesta.
// { y (altura), rx, ry, rz (YXZ) }. La misma para dibujarla (RebootVans3D) y para las balas
export function vanPose(W, v) {
    if (vanPoses.has(v)) return vanPoses.get(v);
    let ry = 0, bestBad = Infinity;
    for (let k = 0; k < 8; k++) {
        const a = k * Math.PI / 8, s = Math.sin(a), c = Math.cos(a);
        let bad = 0;
        for (let l = -3; l <= 3; l += 1) for (const w of [-1.2, 0, 1.2]) {
            if (!W.isWalkable(v.x + (w * c + l * s) / S, v.y + (-w * s + l * c) / S)) bad++;
        }
        if (bad < bestBad) { bestBad = bad; ry = a; }
    }
    const s = Math.sin(ry), c = Math.cos(ry), h = (l, w) => W.heightAt(v.x + (w * c + l * s) / S, v.y + (-w * s + l * c) / S);
    const f = h(1.75, 0), b = h(-1.75, 0), r = h(0, 1), l = h(0, -1);
    const pose = { y: (f + b) / 2, rx: -Math.atan2(f - b, 3.5), ry, rz: Math.atan2(r - l, 2) };
    vanPoses.set(v, pose);
    return pose;
}
function vanHit(W, v, ax, ay, za, dx, dy, dz, best) {
    // (rápido: ¿pasa a menos de 4 m de ella?)
    const px = (ax - v.x) * S, pz = (ay - v.y) * S, q = dx * dx + dz * dz, u = q ? Math.max(0, Math.min(best, -(px * dx + pz * dz) / q)) : 0;
    if ((px + dx * u) ** 2 + (pz + dz * u) ** 2 > 16) return best;
    const o = vanPose(W, v), a = Math.cos(o.rx), b = Math.sin(o.rx), c = Math.cos(o.ry), d = Math.sin(o.ry), e = Math.cos(o.rz), g = Math.sin(o.rz), py = za - o.y;
    const X = [c * e + d * b * g, a * g, c * b * g - d * e], Y = [d * b * e - c * g, a * e, d * g + c * b * e], Z = [d * a, -b, c * a];
    const p = (r) => px * r[0] + py * r[1] + pz * r[2], t = (r) => dx * r[0] + dy * r[1] + dz * r[2];
    return meshHit(W.vanMesh, p(X), p(Y), p(Z), t(X), t(Y), t(Z), best);
}

// Lo primero del mapa que toca la bala de (ax, ay, za) a (bx, by, zb) (unidades de mapa; alturas absolutas en m):
// { t (0..1), ob (objeto), piece (pieza de un edificio) } o null. any: vale lo primero que salga, sin buscar lo más
// cercano (¿está tapado?). only: solo objetos (ni edificios ni terreno). match: la partida (por sus furgonetas)
export function shotHit(W, ax, ay, za, bx, by, zb, any = false, only = false, match = W._curMatch) {
    let best = 1, ob = null, piece = null, hit = false;
    const m = !only && W.mapHit && W.mapHit(ax, ay, za, bx, by, zb, any);
    if (m) { best = m.t; piece = m.piece; hit = true; if (any) return { t: best, ob, piece }; }
    const dx = (bx - ax) * S, dy = zb - za, dz = (by - ay) * S, L = Math.hypot(dx, dy, dz);
    const G = W.shots, ghost = W._curMatch?._ghost;
    if (G) {
        const X = ax * S - HALF, Z = ay * S - HALF, low = Math.min(za, zb), top = Math.max(za, zb);
        // Todas las celdas que pisa, por orden (una pieza puede salir en varias: se repite y da igual)
        const mx = bx - ax, my = by - ay, sx = mx > 0 ? 1 : -1, sy = my > 0 ? 1 : -1;
        let i = cell(ax), j = cell(ay), from = 0;
        const n = Math.abs(cell(bx) - i) + Math.abs(cell(by) - j);
        const ux = mx ? CELL / Math.abs(mx) : Infinity, uy = my ? CELL / Math.abs(my) : Infinity;
        let tx = mx ? (mx > 0 ? (i + 1) * CELL - ax : ax - i * CELL) / Math.abs(mx) : Infinity;
        let ty = my ? (my > 0 ? (j + 1) * CELL - ay : ay - j * CELL) / Math.abs(my) : Infinity;
        for (let s = 0; s <= n; s++) {
            if (s) { if (tx < ty) { i += sx; from = tx; tx += ux; } else { j += sy; from = ty; ty += uy; } }
            if (from > best || i < 0 || j < 0 || i >= N || j >= N) break;
            const k = j * N + i;
            for (let q = G.start[k]; q < G.start[k + 1]; q++) {
                const p = G.list[q];
                if (G.lo[p] > top || G.hi[p] < low) continue;
                const o = G.ob[p];
                if (o ? (o.static ? only || o.hp <= 0 || (ghost && ghost.get(o) <= 0) : !o.alive) : only) continue;   // (roto)
                const t = enter(G, p, X, za, Z, dx, dy, dz, best);
                if (t >= best) continue;
                best = t; hit = true;
                ob = o && !o.static ? o : null; piece = o && o.static ? o : null;
                if (any) return { t, ob, piece };
            }
        }
    }
    if (only) return hit ? { t: best, ob, piece } : null;
    if (match && match.rebootVans && W.vanMesh) for (const v of match.rebootVans) {
        const t = vanHit(W, v, ax, ay, za, dx, dy, dz, best);
        if (t < best) { best = t; ob = piece = null; hit = true; }
    }
    // Hojas de puertas abiertas (cajas finas giradas)
    if (W.doorThin) for (const h of W.doorThin) {
        const px = ax - h.x, py = ay - h.y, mx = bx - ax, my = by - ay;
        const u = px * h.c - py * h.s, v = px * h.s + py * h.c, du = mx * h.c - my * h.s, dv = mx * h.s + my * h.c;
        t0 = 0; t1 = best;
        if (clip(u, du, h.hx) && clip(-u, -du, h.hx) && clip(v, dv, h.hy) && clip(-v, -dv, h.hy) && clip(za, dy, h.hi) && clip(-za, -dy, -h.lo)) { best = t0; ob = null; piece = h.ob; hit = true; }
    }
    // Terreno fino (cuanto más alto pasa, más largo el paso)
    const over = (d) => za + dy * d / L - W.heightAt(ax + (bx - ax) * d / L, ay + (by - ay) * d / L);
    for (let d = 0.3, last = 0, end = Math.min(L - 0.3, best * L); d < end;) {
        const o = over(d);
        if (o < 0) {
            for (let k = 0, hi = d; k < 5; k++) { const mid = (last + hi) / 2; if (over(mid) < 0) d = hi = mid; else last = mid; }
            return { t: d / L, ob: null, piece: null };
        }
        last = d;
        d += Math.max(0.35, o * 0.5);
    }
    return hit ? { t: best, ob, piece } : null;
}
export const shotBlocked = (W, ax, ay, za, bx, by, zb) => !!shotHit(W, ax, ay, za, bx, by, zb, true);
