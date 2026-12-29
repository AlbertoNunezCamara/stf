// Texturas del suelo "pintadas a mano" (generadas con pinceladas en un lienzo, repetibles y sin
// descargas): formas grandes y suaves, poco grano. Devuelve los píxeles sRGB de cada capa; el alfa es el
// relieve (0..1) para la mezcla por altura de SplatMaterial.js.
const N = 512;
function rng(seed) { let s = seed * 48271 + 11; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
const hex = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const css = (h, k = 1, a = 1) => { const c = hex(h).map(v => Math.max(0, Math.min(255, Math.round(v * k)))); return `rgba(${c[0]},${c[1]},${c[2]},${a})`; };

// Dibuja fn en (x, y) y en sus copias al otro lado del borde: la textura casa consigo misma
function wrap(g, x, y, r, fn) {
    for (const dx of [-N, 0, N]) for (const dy of [-N, 0, N]) {
        if (x + dx < -r || x + dx > N + r || y + dy < -r || y + dy > N + r) continue;
        g.save(); g.translate(x + dx, y + dy); fn(); g.restore();
    }
}
function blotches(g, r, n, size, cols, a) {
    for (let i = 0; i < n; i++) {
        const x = r() * N, y = r() * N, s = size * (0.6 + r() * 0.8), c = cols[Math.floor(r() * cols.length)];
        wrap(g, x, y, s, () => {
            const gr = g.createRadialGradient(0, 0, 0, 0, 0, s);
            gr.addColorStop(0, css(c, 1, a)); gr.addColorStop(1, css(c, 1, 0));
            g.fillStyle = gr; g.fillRect(-s, -s, 2 * s, 2 * s);
        });
    }
}
function strokes(g, r, n, len, w, cols, a, ang = null, spread = 6.3) {
    for (let i = 0; i < n; i++) {
        const x = r() * N, y = r() * N, L = len * (0.6 + r() * 0.8), t = (ang ?? 0) + (r() - 0.5) * spread, b = (r() - 0.5) * L * 0.5;
        g.fillStyle = css(cols[Math.floor(r() * cols.length)], 1, a);
        wrap(g, x, y, L, () => { g.rotate(t); g.beginPath(); g.moveTo(0, -w / 2); g.quadraticCurveTo(L * 0.5, b - w / 2, L, b); g.quadraticCurveTo(L * 0.5, b + w / 2, 0, w / 2); g.fill(); });
    }
}
// Piedra redondeada con luz arriba a la izquierda
function stone(g, x, y, w, h, c, r, round = 0.35) {
    wrap(g, x, y, Math.max(w, h), () => {
        const rr = Math.min(w, h) * round, p = (o) => { g.beginPath(); g.roundRect(-w / 2 + o, -h / 2 + o, w - 2 * o, h - 2 * o, rr); };
        p(0); g.fillStyle = css(c, 0.82); g.fill();
        g.translate(-w * 0.02, -h * 0.03); p(Math.min(w, h) * 0.05); g.fillStyle = css(c, 1.0 + (r() - 0.5) * 0.06); g.fill();
        p(Math.min(w, h) * 0.2); g.fillStyle = css(c, 1.07, 0.6); g.fill();
    });
}
const PAINT = {
    grass(g, r) {
        g.fillStyle = '#63bb3f'; g.fillRect(0, 0, N, N);
        blotches(g, r, 26, 120, ['#74cc46', '#55ab3a'], 0.55);
        strokes(g, r, 900, 22, 7, ['#58b03a', '#6cc545', '#5eb63d'], 0.55, -Math.PI / 2, 1.5);
        strokes(g, r, 420, 20, 5, ['#86d850', '#7bd04b'], 0.6, -Math.PI / 2, 1.3);
        strokes(g, r, 160, 16, 4, ['#a5e463'], 0.55, -Math.PI / 2, 1.2);
    },
    dirt(g, r) {
        g.fillStyle = '#b08a62'; g.fillRect(0, 0, N, N);
        blotches(g, r, 26, 110, ['#c29b70', '#9b7753'], 0.6);
        strokes(g, r, 160, 60, 14, ['#bb9468', '#a47e58'], 0.35);
        for (let i = 0; i < 34; i++) { const s = 8 + r() * 16; stone(g, r() * N, r() * N, s * 1.3, s, ['#cfa679', '#a88460', '#c39a70'][i % 3], r, 0.5); }
    },
    // Piedra tallada: caras grandes y angulosas, cada una con su tono y un degradado; el canto de arriba más
    // claro y, entre caras, una junta fina que a ratos se pierde
    rock(g, r) {
        g.fillStyle = '#a7a39c'; g.fillRect(0, 0, N, N);
        blotches(g, r, 20, 150, ['#b2ada4', '#9b978f', '#a59d95'], 0.55);
        const im = g.getImageData(0, 0, N, N), d = im.data;
        const faces = (nx, ny, seed, amp, joint) => {
            const q = rng(seed), P = Array.from({ length: nx * ny }, () => [q(), q(), q(), q() * 6.28, q()]);
            for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
                const u = x / N * nx, v = y / N * ny, i = Math.floor(u), j = Math.floor(v);
                let f1 = 9, f2 = 9, c = null, dx = 0, dy = 0;
                for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) {
                    const p = P[((j + b + ny * 2) % ny) * nx + (i + a + nx * 2) % nx], ex = i + a + p[0] - u, ey = j + b + p[1] - v, e = ex * ex + ey * ey;
                    if (e < f1) { f2 = f1; f1 = e; c = p; dx = ex; dy = ey; } else if (e < f2) f2 = e;
                }
                const gap = Math.sqrt(f2) - Math.sqrt(f1), k = Math.max(0, 1 - gap / 0.05) * c[4], lit = Math.max(0, 1 - gap / 0.16) * Math.max(0, dy) * 1.6;
                const l = (c[2] - 0.5) * amp + (dx * Math.cos(c[3]) + dy * Math.sin(c[3])) * amp * 0.9 - k * joint + lit * amp, o = (y * N + x) * 4;
                for (let h = 0; h < 3; h++) d[o + h] = Math.max(0, Math.min(255, d[o + h] * (1 + l)));
            }
        };
        faces(3, 4, 11, 0.17, 0.10); faces(7, 9, 23, 0.07, 0.03);
        g.putImageData(im, 0, 0);
        strokes(g, r, 70, 60, 7, ['#c6c2b8', '#918d86'], 0.16, 0.2, 0.7);
    },
    // Hielo de glaciar: capas onduladas de turquesa a añil, placas translúcidas alargadas y grietas finas claras
    ice(g, r) {
        g.fillStyle = '#7fbfdc'; g.fillRect(0, 0, N, N);
        const im = g.getImageData(0, 0, N, N), d = im.data, q = rng(41), nx = 5, ny = 3;
        const P = Array.from({ length: nx * ny }, () => [q(), q(), q(), q()]), lo = hex('#4f95c4'), hi = hex('#b5e6ee');
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
            const u = x / N * nx, v = y / N * ny, i = Math.floor(u), j = Math.floor(v);
            let f1 = 9, f2 = 9, c = null, ex1 = 0;
            for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
                const p = P[((j + b + ny) % ny) * nx + (i + a + nx) % nx], ex = i + a + p[0] - u, ey = j + b + p[1] - v, e = Math.abs(ex) + Math.abs(ey) * 0.8;
                if (e < f1) { f2 = f1; f1 = e; c = p; ex1 = ex; } else if (e < f2) f2 = e;
            }
            const T = Math.PI * 2, wave = Math.sin(y / N * T * 5 + Math.sin(x / N * T * 2) * 1.3 + c[3] * 2.5) * 0.5 + 0.5;
            const edge = Math.max(0, 1 - (f2 - f1) / 0.07), t = Math.max(0, Math.min(1, 0.2 + c[2] * 0.45 + wave * 0.22 + ex1 * 0.35)), o = (y * N + x) * 4;
            for (let h = 0; h < 3; h++) d[o + h] = Math.min(255, lo[h] + (hi[h] - lo[h]) * t + edge * 42);
        }
        g.putImageData(im, 0, 0);
        strokes(g, r, 26, 120, 5, ['#dff6fa', '#3f82b4'], 0.4, 1.2, 1.2);
        blotches(g, r, 14, 90, ['#c9f0f4', '#5aa3cf'], 0.28);
    },
    snow(g, r) {
        g.fillStyle = '#eef6ff'; g.fillRect(0, 0, N, N);
        blotches(g, r, 24, 130, ['#ffffff', '#d6e8fa'], 0.6);
        strokes(g, r, 60, 110, 16, ['#ffffff', '#dfeefc'], 0.45, 0.2, 0.8);
    },
    sand(g, r) {
        g.fillStyle = '#efd08c'; g.fillRect(0, 0, N, N);
        blotches(g, r, 22, 130, ['#f8dfa3', '#e2bd77'], 0.6);
        strokes(g, r, 90, 150, 9, ['#e0ba74', '#fae6b2'], 0.4, 0.1, 0.35);
    },
    gravel(g, r) {
        g.fillStyle = '#7d8590'; g.fillRect(0, 0, N, N);
        for (let i = 0; i < 260; i++) { const s = 22 + r() * 30; stone(g, r() * N, r() * N, s * 1.25, s, ['#9aa2ac', '#8a929e', '#aeb0b0', '#b3a898'][i % 4], r, 0.5); }
    },
    ground(g, r) {
        g.fillStyle = '#c9b184'; g.fillRect(0, 0, N, N);
        blotches(g, r, 24, 120, ['#dac59a', '#b39a70'], 0.6);
        for (let i = 0; i < 22; i++) { const s = 10 + r() * 20; stone(g, r() * N, r() * N, s * 1.3, s, ['#a99a82', '#bfae90'][i % 2], r, 0.5); }
    },
    // Losas grandes de tamaños alternos (plazas)
    paving(g, r) {
        g.fillStyle = '#9d9484'; g.fillRect(0, 0, N, N);
        const rows = 6, h = N / rows;
        for (let j = 0; j < rows; j++) {
            const cuts = j % 2 ? [0, 0.22, 0.5, 0.72] : [0, 0.3, 0.55, 0.82];
            cuts.forEach((c, i) => { const w = ((cuts[i + 1] ?? 1 + cuts[0]) - c) * N; stone(g, (c * N + w / 2 + (j % 2) * 40) % N, (j + 0.5) * h, w - 7, h - 7, ['#cfc6b4', '#c3b9a6', '#d8d0bf', '#bfb7a8'][Math.floor(r() * 4)], r, 0.14); });
        }
        blotches(g, r, 10, 120, ['#e2dac9', '#aca28f'], 0.2);
    },
    asphalt(g, r) {
        g.fillStyle = '#5c6470'; g.fillRect(0, 0, N, N);
        blotches(g, r, 26, 130, ['#687180', '#505763'], 0.55);
        strokes(g, r, 50, 90, 16, ['#656d7a', '#565d69'], 0.35);
        strokes(g, r, 9, 80, 3, ['#454b55'], 0.6);
    },
    bricks(g, r) {
        g.fillStyle = '#a89d8c'; g.fillRect(0, 0, N, N);
        const k = 4, s = N / k;
        for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) stone(g, (i + 0.5) * s, (j + 0.5) * s, s - 6, s - 6, ['#d3c9b8', '#c8bdab', '#dbd2c2'][Math.floor(r() * 3)], r, 0.08);
        blotches(g, r, 10, 120, ['#e4dccd', '#b0a593'], 0.2);
    },
};
export const PAINT_N = N;
export function paintedLayer(name, seed = 1) {
    const c = document.createElement('canvas'); c.width = c.height = N;
    const g = c.getContext('2d', { willReadFrequently: true });
    PAINT[name](g, rng(seed + name.length * 31 + name.charCodeAt(0)));
    const d = g.getImageData(0, 0, N, N).data, out = new Uint8Array(d.buffer.slice(0));
    let lo = 255, hi = 0;
    const L = (i) => 0.3 * out[i] + 0.59 * out[i + 1] + 0.11 * out[i + 2];
    for (let i = 0; i < out.length; i += 4) { const l = L(i); if (l < lo) lo = l; if (l > hi) hi = l; }
    for (let i = 0; i < out.length; i += 4) out[i + 3] = Math.round((L(i) - lo) / Math.max(1, hi - lo) * 255);
    return out;
}
