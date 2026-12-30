// ===================== ACERAS CON BORDILLO =====================
// Las aceras de los pueblos (figuras del plano del suelo de Towns3D) están 16 cm por encima de la calle. Aquí, dónde: vale en la
// página y en los hilos (sin Three ni DOM), y lo usan Terrain3D.groundAt y js/fast/worldCopy.js, así que cuenta para todo lo que
// pisa el suelo. La malla que se ve la monta Sidewalks3D.js con el mismo campo.
export const KERB = 0.16, RISE = 0.12;   // alto del bordillo y metros en los que se sube (m)
const S = 8, WALK = '#cbc6ba';
const PAINT = new Set(['#f1eee4', '#e8c547']);   // (rayas pintadas: no recortan la acera)

// figs: plano del suelo; indoor: edificios. Devuelve { figs: [[acera, redonda, x, y, cos, sin, medio ancho, medio fondo]...] } en metros
export function kerbFigures(ground, indoor = []) {
    const out = [];
    for (const p of ground || []) {
        if (p.decal || p.glow || p.t === 'ring' || PAINT.has(p.c)) continue;
        const walk = p.c === WALK;
        if (!walk && Math.min(p.w, p.h) < 0.7) continue;
        out.push([walk ? 1 : 0, p.t === 'rect' ? 0 : 1, p.x * S, p.y * S, Math.cos(p.r || 0), Math.sin(p.r || 0), p.w / 2, p.h / 2, p.r || 0]);
    }
    for (const r of indoor) out.push([0, 0, (r.x0 + r.x1) / 2 * S, (r.y0 + r.y1) / 2 * S, 1, 0, (r.x1 - r.x0) / 2 * S + 0.05, (r.y1 - r.y0) / 2 * S + 0.05, 0]);
    return out;
}

// Campo de aceras: depth(x, y) (metros) > 0 dentro, medido al borde; at(mx, my) lo que sube el suelo (m)
export function kerbField(figs) {
    if (!figs || !figs.some(f => f[0])) return null;
    const cells = new Map(), reach = (f) => Math.hypot(f[6], f[7]) + 0.6, id = (i, j) => j * 100 + i;
    const each = (f, fn) => { const r = reach(f), a = (v) => Math.max(0, Math.min(99, Math.floor(v / S))); for (let j = a(f[3] - r); j <= a(f[3] + r); j++) for (let i = a(f[2] - r); i <= a(f[2] + r); i++) fn(id(i, j)); };
    for (const f of figs) if (f[0]) each(f, k => { if (!cells.has(k)) cells.set(k, []); });
    for (const f of figs) each(f, k => { const l = cells.get(k); if (l) l.push(f); });
    for (const [k, l] of cells) if (!l.some(f => f[0])) cells.delete(k);
    // En el orden en que se pintan: cada acera suma y lo que va encima (calzada, césped, edificios) recorta
    const probe = (x, y) => {
        const l = x < 0 || y < 0 ? null : cells.get(id(Math.floor(x / S), Math.floor(y / S)));
        let d = -9, by = null;
        if (l) for (const f of l) {
            const dx = x - f[2], dy = y - f[3], u = Math.abs(dx * f[4] - dy * f[5]), v = Math.abs(dx * f[5] + dy * f[4]);
            const q = f[1] ? (1 - Math.hypot(u / f[6], v / f[7])) * Math.min(f[6], f[7]) : Math.min(f[6] - u, f[7] - v);
            if (f[0]) { if (q > d) { d = q; by = f; } } else if (-q < d) d = -q;
        }
        return { d, by };
    };
    return { cells, probe, depth: (x, y) => probe(x, y).d, at: (mx, my) => {
        if (!cells.has(id(Math.floor(mx), Math.floor(my)))) return 0;
        const d = probe(mx * S, my * S).d;
        return d <= 0 ? 0 : d >= RISE ? KERB : KERB * d / RISE;
    } };
}
