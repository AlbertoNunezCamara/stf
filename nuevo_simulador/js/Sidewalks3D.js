// Malla de las aceras: losa que sigue el terreno, bordillo de piedra más claro en todo el borde y su cara a la calle (dónde van y
// cuánto suben: Sidewalks.js). Una malla por zona de 100 m, para no dibujar los pueblos que no se ven
import * as THREE from 'three';
import { KERB } from './Sidewalks.js';

const S = 8, HALF = 400, STONE = 0.32, LIP = 0.015;   // bordillo: ancho y lo que asoma sobre la losa (m)

function slabTexture() {
    const N = 512, c = document.createElement('canvas'); c.width = c.height = N;
    const g = c.getContext('2d'); let sd = 77; const r = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
    g.fillStyle = '#cfcbc2'; g.fillRect(0, 0, N, N);
    // Cuatro losas (4 m de lado en total), cada una con su tono, canto claro y junta oscura
    for (let j = 0; j < 2; j++) for (let i = 0; i < 2; i++) {
        const x = i * N / 2, y = j * N / 2, v = Math.round(196 + r() * 20);
        g.fillStyle = `rgb(${v},${v - 4},${v - 13})`; g.fillRect(x, y, N / 2, N / 2);
        for (let k = 0; k < 14; k++) {   // aguas y manchas suaves
            const a = x + 30 + r() * (N / 2 - 60), b = y + 30 + r() * (N / 2 - 60), q = 20 + r() * 42, m = g.createRadialGradient(a, b, 0, a, b, q), l = r() < 0.5;
            m.addColorStop(0, l ? 'rgba(255,250,238,0.14)' : 'rgba(112,102,90,0.13)'); m.addColorStop(1, 'rgba(0,0,0,0)');
            g.fillStyle = m; g.fillRect(a - q, b - q, q * 2, q * 2);
        }
        g.strokeStyle = 'rgba(255,253,244,0.6)'; g.lineWidth = 4; g.strokeRect(x + 7, y + 7, N / 2 - 14, N / 2 - 14);
        g.strokeStyle = '#8a857b'; g.lineWidth = 6; g.strokeRect(x, y, N / 2, N / 2);
        if (r() < 0.6) {   // una grieta fina
            let a = x + 20 + r() * 60, b = y + 10; g.strokeStyle = 'rgba(96,88,78,0.55)'; g.lineWidth = 1.8; g.beginPath(); g.moveTo(a, b);
            for (let k = 0; k < 6; k++) { a += (r() - 0.3) * 44; b += 18 + r() * 14; g.lineTo(a, b); } g.stroke();
        }
    }
    for (let k = 0; k < 2600; k++) { g.fillStyle = r() < 0.5 ? 'rgba(90,82,72,0.2)' : 'rgba(255,252,244,0.25)'; const q = 1 + r() * 2; g.fillRect(r() * N, r() * N, q, q); }
    const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    return t;
}

// field: Sidewalks.kerbField; heights: relieve (NV × NV)
export function buildSidewalks(scene, field, heights, NV) {
    if (!field) return null;
    const step = 800 / (NV - 1), SUB = 4, e = step / SUB, group = new THREE.Group();
    // Altura del triángulo del terreno que hay debajo (los mismos dos por cuadro que su malla)
    const land = (x, y) => {
        const u = Math.min(NV - 1.001, Math.max(0, x / step)), v = Math.min(NV - 1.001, Math.max(0, y / step)), i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = j * NV + i;
        const h00 = heights[k], h10 = heights[k + 1], h01 = heights[k + NV], h11 = heights[k + NV + 1];
        return a + b < 1 ? h00 + (h10 - h00) * a + (h01 - h00) * b : h11 + (h01 - h11) * (1 - a) + (h10 - h11) * (1 - b);
    };
    const chunks = new Map();
    const chunk = (x, y) => { const k = Math.floor(x / 100) + ',' + Math.floor(y / 100); if (!chunks.has(k)) chunks.set(k, { pos: [], nor: [], uv: [], col: [] }); return chunks.get(k); };
    const vert = (C, p, up, n, t, c) => { C.pos.push(p[0] - HALF, land(p[0], p[1]) + up, p[1] - HALF); C.nor.push(...n); C.uv.push(...t); C.col.push(c, c, c * 0.985); };
    const UP = [0, 1, 0];
    const top = (C, pts, f) => {   // polígono convexo de losa, con las juntas al hilo de su calle
        const [c, s] = f ? [f[4], f[5]] : [1, 0], uv = (p) => [(p[0] * c - p[1] * s) / 4, (p[0] * s + p[1] * c) / 4];
        for (let k = 1; k + 1 < pts.length; k++) for (const p of [pts[0], pts[k + 1], pts[k]]) vert(C, p, KERB, UP, uv(p), 1);
    };
    const D = new Map(), depth = (i, j) => { const k = j * 8192 + i; let d = D.get(k); if (d === undefined) D.set(k, d = field.depth(i * e, j * e)); return d; };
    const edges = [], seen = new Set();
    for (const cell of field.cells.keys()) {
        const cx = cell % 100, cy = Math.floor(cell / 100);
        for (let J = Math.floor(cy * S / step); J <= Math.floor((cy + 1) * S / step); J++) for (let I = Math.floor(cx * S / step); I <= Math.floor((cx + 1) * S / step); I++) {
            const q = J * NV + I;
            if (seen.has(q) || I >= NV - 1 || J >= NV - 1) continue;
            seen.add(q);
            let full = true, any = false;
            for (let b = 0; b <= SUB; b++) for (let a = 0; a <= SUB; a++) if (depth(I * SUB + a, J * SUB + b) > 0) any = true; else full = false;
            if (!any) continue;
            const x = I * step, y = J * step, C = chunk(x, y), f = field.probe(x + step / 2, y + step / 2).by;
            if (full) { top(C, [[x, y], [x + step, y], [x, y + step]], f); top(C, [[x + step, y], [x + step, y + step], [x, y + step]], f); continue; }
            for (let b = 0; b < SUB; b++) for (let a = 0; a < SUB; a++) {
                const i = I * SUB + a, j = J * SUB + b, P = [[i, j], [i + 1, j], [i + 1, j + 1], [i, j + 1]], d = P.map(p => depth(...p)), poly = [], cutPts = [];
                for (let k = 0; k < 4; k++) {
                    const n = (k + 1) % 4, A = P[k], B = P[n];
                    if (d[k] > 0) poly.push([A[0] * e, A[1] * e]);
                    if (d[k] > 0 !== d[n] > 0) { const t = d[k] / (d[k] - d[n]), p = [(A[0] + (B[0] - A[0]) * t) * e, (A[1] + (B[1] - A[1]) * t) * e]; poly.push(p); cutPts.push([p, d[k] > 0]); }
                }
                if (poly.length > 2) top(C, poly, f);
                // Borde: de donde se sale de la acera a donde se vuelve a entrar (la acera, a la izquierda)
                if (cutPts.length === 2) { const [o, w] = cutPts[0][1] ? cutPts : [cutPts[1], cutPts[0]]; if (Math.hypot(o[0][0] - w[0][0], o[0][1] - w[0][1]) > 1e-3) edges.push([o[0], w[0], C]); }
            }
        }
    }
    // Hacia fuera en cada punto del borde (media de los dos tramos que se juntan: sin saltos en las esquinas)
    const key = (p) => Math.round(p[0] * 200) + ',' + Math.round(p[1] * 200), out = new Map();
    for (const E of edges) {
        const [a, b] = E, L = Math.hypot(b[0] - a[0], b[1] - a[1]); let n = [(b[1] - a[1]) / L, -(b[0] - a[0]) / L];
        if (field.depth((a[0] + b[0]) / 2 + n[0] * 0.05, (a[1] + b[1]) / 2 + n[1] * 0.05) > field.depth((a[0] + b[0]) / 2 - n[0] * 0.05, (a[1] + b[1]) / 2 - n[1] * 0.05)) n = [-n[0], -n[1]];
        E.push(n);
        for (const p of [a, b]) { const k = key(p), o = out.get(k) || [0, 0]; o[0] += n[0]; o[1] += n[1]; out.set(k, o); }
    }
    for (const [a, b, C, n0] of edges) {
        const N = [a, b].map(p => { const o = out.get(key(p)), l = Math.hypot(...o); return l > 0.2 ? [o[0] / l, o[1] / l] : n0; });
        const at = (k, w) => { const p = k ? b : a; return [p[0] - N[k][0] * w, p[1] - N[k][1] * w]; };
        const run = [a, b].map(p => (Math.abs(n0[0]) > Math.abs(n0[1]) ? p[1] : p[0]) / 4), flip = (b[0] - a[0]) * n0[1] - (b[1] - a[1]) * n0[0] > 0;
        const quad = (w0, h0, w1, h1, nn, c, v0, v1) => {
            const q = [[at(0, w0), h0, 0, v0], [at(1, w0), h0, 1, v0], [at(1, w1), h1, 1, v1], [at(0, w1), h1, 0, v1]];
            for (const k of flip ? [0, 1, 2, 0, 2, 3] : [0, 2, 1, 0, 3, 2]) vert(C, q[k][0], q[k][1], nn(q[k][2]), [run[q[k][2]], q[k][3]], c);
        };
        const H = KERB + LIP;
        quad(0, -0.25, 0, H - 0.035, (k) => [N[k][0], 0, N[k][1]], 0.93, 0.03, 0.1);                       // cara a la calle
        quad(0, H - 0.035, 0.035, H, (k) => [N[k][0] * 0.7, 0.7, N[k][1] * 0.7], 1.22, 0.1, 0.12);          // canto redondeado
        quad(0.035, H, STONE, H, () => UP, 1.16, 0.12, 0.22);                                               // piedra del bordillo
        quad(STONE, H, STONE + 0.012, KERB - 0.01, (k) => [-N[k][0] * 0.7, 0.7, -N[k][1] * 0.7], 0.6, 0.22, 0.23);   // junta con la losa
    }
    const mat = new THREE.MeshStandardMaterial({ map: slabTexture(), vertexColors: true, roughness: 0.88 });
    let tris = 0;
    for (const C of chunks.values()) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(C.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(C.nor, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(C.uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(C.col, 3));
        const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.matrixAutoUpdate = false; group.add(m); tris += C.pos.length / 9;
    }
    console.info(`[Aceras] ${chunks.size} zonas, ${Math.round(tris / 1000)}k triángulos`);
    scene.add(group);
    return group;
}
