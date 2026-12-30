// Hierba corta y espesa por todo el campo. Solo existe alrededor de la cámara: baldosas de TILE metros llenas de briznas que
// la tarjeta gráfica pone sobre el relieve (su altura sale del mismo mapa que la malla del suelo). Dónde crece y de qué color
// es se calcula como en el suelo (SplatMaterial.js: mezcla de materiales, lo pintado, corros oscuros y secos), así de lejos se
// funde con él. Con la distancia hay menos briznas, pero más anchas, hasta desaparecer en RANGE metros.
// No crece en calles, edificios ni agua, y se quita bajo los suelos, rampas y conos que se construyen pegados al terreno.
// Es solo decoración: ni choca, ni tapa a nadie (llega a la espinilla), ni la ven los bots.
import * as THREE from 'three';
import { wind } from './Foliage3D.js';
import { GRASS_DARK, GRASS_DRY } from './SplatMaterial.js';

const TILE = 8, RANGE = 92;
// [briznas por m², desde esta distancia]: tres tipos de baldosa
const LODS = [{ per: 58, to: 22, tris: 3 }, { per: 15, to: 52, tris: 1 }, { per: 5, to: RANGE, tris: 1 }];
const MASK = 1024, PIECES = 200;   // rejillas: sitios sin hierba (0,8 m) y construcciones (una casilla de 4 m)

function rng(seed) { let s = seed | 0; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// Una baldosa: position = (lado -1..1, alto 0..1, 0); aRoot = (x, z, azar, azar). Las briznas van barajadas
function tileGeometry({ per, tris }, seed) {
    const r = rng(seed), n = Math.round(per * TILE * TILE), side = Math.ceil(Math.sqrt(n)), cells = Array.from({ length: side * side }, (_, i) => i);
    for (let i = cells.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [cells[i], cells[j]] = [cells[j], cells[i]]; }
    const shape = tris === 3 ? [[-1, 0], [1, 0], [-0.8, 0.55], [0.8, 0.55], [0, 1]] : [[-1, 0], [1, 0], [0, 1]], V = shape.length;
    const pos = new Float32Array(n * V * 3), root = new Float32Array(n * V * 4), idx = [];
    for (let i = 0; i < n; i++) {
        const c = cells[i], x = ((c % side) + r()) / side * TILE, z = (Math.floor(c / side) + r()) / side * TILE, q = r();
        shape.forEach(([s, h], k) => { const v = i * V + k; pos[v * 3] = s; pos[v * 3 + 1] = h; root.set([x, z, (i + 0.5) / n, q], v * 4); });
        const b = i * V;
        if (tris === 3) idx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2, b + 2, b + 3, b + 4); else idx.push(b, b + 1, b + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(pos.length).fill(0).map((_, i) => +(i % 3 === 1)), 3));
    g.setAttribute('aRoot', new THREE.BufferAttribute(root, 4));
    g.setIndex(idx);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
    return g;
}

const PARS = /* glsl */`
attribute vec4 aRoot;
uniform float uWind, uCell, uHalf;
uniform sampler2D tHeights, tMask, tPieces, tSplat, tPaint, tPaintDirt, tPaint2, tTint, tNoise, tGrass;
uniform vec3 uGrassRef, uDarkGrass, uLayer0;
varying vec3 vGrass;
float hAt(ivec2 c) { return texelFetch(tHeights, clamp(c, ivec2(0), textureSize(tHeights, 0) - 1), 0).r; }
// Altura de la malla del suelo en ese punto (los mismos dos triángulos por casilla) y su pendiente
vec3 groundAt(vec2 p) {
    vec2 g = (p + uHalf) / uCell; ivec2 i = ivec2(floor(g)); vec2 f = fract(g);
    float a = hAt(i), b = hAt(i + ivec2(1, 0)), d = hAt(i + ivec2(0, 1)), e = hAt(i + ivec2(1, 1));
    return f.x + f.y < 1.0 ? vec3(a + (b - a) * f.x + (d - a) * f.y, (b - a) / uCell, (d - a) / uCell)
        : vec3(e + (d - e) * (1.0 - f.x) + (b - e) * (1.0 - f.y), (e - d) / uCell, (e - b) / uCell);
}
vec4 nz(vec2 p) { return textureLod(tNoise, p, 0.0); }
`;
const MAIN = /* glsl */`
vec3 transformed = vec3(0.0, -1e4, 0.0);
vGrass = vec3(0.0);
{
    vec2 wp = instanceMatrix[3].xz + aRoot.xy;
    float dist = distance(cameraPosition.xz, wp);
    // Cuántas quedan a esta distancia (de 58 a 15 por m² y luego a 5) y lo anchas que son para compensar
    float dens = dist < 26.0 ? mix(58.0, 13.0, smoothstep(5.0, 22.0, dist)) : mix(13.0, 4.0, smoothstep(26.0, 60.0, dist));
    vec2 uv = vec2(wp.x + uHalf, uHalf - wp.y) / (2.0 * uHalf);
    if (aRoot.z < dens / PER && uv.x > 0.0 && uv.y > 0.0 && uv.x < 1.0 && uv.y < 1.0) {
        float open = textureLod(tMask, uv, 0.0).r * (1.0 - texelFetch(tPieces, ivec2(vec2(uv.x, 1.0 - uv.y) * PIECES), 0).r);
        if (open > 0.3) {
            vec3 g = groundAt(wp);
            float slope = 1.0 - 1.0 / sqrt(1.0 + dot(g.yz, g.yz));
            vec4 nMacro = nz(wp * 0.0033), nMid = nz(wp * 0.025 + 0.31), nFine = nz(wp * 0.12 + 0.67);
            float fractal = nMacro.r * 0.5 + nMid.g * 0.3 + nFine.b * 0.2;
            // La misma mezcla de materiales que el suelo: cuánta hierba hay aquí
            vec4 sw = textureLod(tSplat, uv, 0.0); sw /= max(dot(sw, vec4(1.0)), 1e-4);
            vec4 pw = textureLod(tPaint, uv, 0.0), px = textureLod(tPaint2, uv, 0.0); vec3 pd = textureLod(tPaintDirt, uv, 0.0).rgb;
            float painted = clamp(dot(pw, vec4(1.0)) + dot(px, vec4(1.0)) + pd.r + pd.g, 0.0, 1.0);
            float dirtT = smoothstep(0.64, 0.71, nMid.a * 0.55 + nFine.b * 0.25 + slope * 1.1 + (1.0 - fractal) * 0.15);
            float grass = sw.x * (1.0 - dirtT) * (1.0 - smoothstep(0.24, 0.42, slope)) * (1.0 - painted) + pw.x;
            grass *= smoothstep(0.3, 0.8, open);
            if (grass > 0.35 + 0.35 * aRoot.w) {
                // El color del suelo en ese punto
                float darkT = smoothstep(0.38, 0.66, nMacro.g + (nMid.r - 0.5) * 0.5), far = smoothstep(60.0, 350.0, dist);
                vec3 col = textureLod(tGrass, wp * 0.2, 9.0).rgb * uLayer0 * textureLod(tTint, uv, 0.0).rgb / uGrassRef;
                col *= mix(vec3(1.0), uDarkGrass, darkT);
                float brush = (nFine.a - 0.47) * 0.30 + (nz(wp * 0.43).b - 0.45) * 0.16, calm = 1.0 - 0.5 * far;
                vec2 r1 = mat2(0.80, -0.60, 0.60, 0.80) * wp, r2 = mat2(0.39, 0.92, -0.92, 0.39) * wp;
                float dk = (nz(r1 * 0.0317 + 0.2).g - 0.5) * 0.75 + (nz(r2 * 0.0113 + 0.7).g - 0.5) * 0.75;
                float dr = (nz(r2 * 0.0229 + 0.6).g - 0.5) * 0.75 + (nz(r1 * 0.0083 + 0.4).b - 0.45) * 0.65;
                float dry = smoothstep(0.05, 0.13, dr + brush);
                col *= mix(vec3(1.0), DARK_PATCH, 0.8 * calm * smoothstep(0.03, 0.10, dk + brush));
                col *= mix(vec3(1.0), DRY_PATCH, 0.75 * calm * dry);
                col *= 1.0 - 0.22 * smoothstep(0.04, 0.25, slope);
                col *= 1.0 + (fractal - 0.5) * 0.35;

                float h1 = fract(aRoot.w * 7.13), h2 = fract(aRoot.w * 31.7 + aRoot.z * 5.0), near = 1.0 - smoothstep(20.0, 75.0, dist);
                float H = (0.10 + 0.09 * h1 + 0.10 * nFine.g + 0.05 * dry) * (0.6 + 0.4 * min(1.0, grass)) * (1.0 - smoothstep(RANGE_M - 24.0, RANGE_M, dist));
                float W = 0.017 * pow(58.0 / dens, 0.62);
                float a = aRoot.w * 6.2832 + aRoot.z * 40.0; vec2 dir = vec2(cos(a), sin(a));
                // (de lejos, de cara a la cámara: una brizna de canto no se vería)
                vec2 toCam = normalize(cameraPosition.xz - wp + 1e-3), sd = normalize(mix(vec2(-dir.y, dir.x), vec2(-toCam.y, toCam.x), smoothstep(6.0, 25.0, dist) * 0.8) + 1e-4);
                float t = position.y, lean = (0.25 + 0.55 * h2) * H;
                float gust = sin(uWind * 1.4 + wp.x * 0.35 + wp.y * 0.22) * 0.5 + sin(uWind * 2.7 + wp.y * 0.9 + aRoot.w * 6.0) * 0.25 + 0.35;
                vec2 off = sd * position.x * W + (dir * lean + vec2(0.8, 0.6) * gust * 0.28 * H) * t * t;
                transformed = vec3(aRoot.x + off.x, g.x - 0.015 + H * t * (1.0 - 0.12 * t) + dot(off, g.yz), aRoot.y + off.y) + vec3(0.0, -instanceMatrix[3].y, 0.0);
                // Base como el suelo (algo en sombra) y punta clara; de lejos, casi el color del suelo
                vec3 tip = col * mix(vec3(1.18), vec3(1.75, 1.42, 1.15), near) * (0.88 + 0.28 * h2);
                vGrass = mix(col * mix(0.98, 0.72, near), tip, t);
                objN = normalize(vec3(-g.y, 1.0, -g.z) + vec3(dir.x, 0.0, dir.y) * 0.22);
            }
        }
    }
}
`;

function material(u, per) {
    const m = new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0, side: THREE.DoubleSide });
    m.name = 'hierba';
    m.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, u);
        const v3 = (a) => `vec3(${a.map(x => x.toFixed(3)).join(', ')})`;
        const main = MAIN.replace(/PER\b/, per.toFixed(1)).replace(/RANGE_M/g, RANGE.toFixed(1)).replace('PIECES', PIECES.toFixed(1)).replace('DARK_PATCH', v3(GRASS_DARK)).replace('DRY_PATCH', v3(GRASS_DRY));
        // (la normal depende del sitio, así que el sitio se calcula antes que ella)
        sh.vertexShader = PARS + sh.vertexShader.replace('#include <beginnormal_vertex>', 'vec3 objN = vec3(0.0, 1.0, 0.0);\n' + main + '\nvec3 objectNormal = objN;').replace('#include <begin_vertex>', '');
        sh.fragmentShader = 'varying vec3 vGrass;\n' + sh.fragmentShader.replace('#include <map_fragment>', 'diffuseColor.rgb *= vGrass;')
            .replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');   // (las dos caras, con la luz del suelo)
    };
    m.customProgramCacheKey = () => 'stf-cesped-' + per;
    return m;
}

const _f = new THREE.Frustum(), _m = new THREE.Matrix4(), _b = new THREE.Box3();
export class GrassField {
    // info: lo que devuelve buildWorld3D
    constructor(scene, info) {
        const { heights, NV, HALF, S, towns, roadAt, isWaterAt } = info;
        this.info = info;
        const terrain = scene.getObjectByName('terrain');
        let mat = null; terrain.traverse(o => { if (!mat && o.isMesh) mat = o.material; });
        const T = mat.uniforms, flat = (data, n, fmt, type) => { const t = new THREE.DataTexture(data, n, n, fmt, type); t.magFilter = t.minFilter = THREE.NearestFilter; t.needsUpdate = true; return t; };
        const H = flat(heights, NV, THREE.RedFormat, THREE.FloatType);
        // Sitios sin hierba: edificios, calles y agua; en los pueblos, solo en lo pintado de césped (filas de sur a norte, como el resto de mapas del suelo)
        const open = new Uint8Array(MASK * MASK), sp = T.tSplat.value.image, k = sp.width / MASK, pt = T.tPaint.value.image, kp = pt.width / MASK;
        for (let y = 0; y < MASK; y++) for (let x = 0; x < MASK; x++) {
            const o = y * MASK + x, q = (Math.floor(y * k) * sp.width + Math.floor(x * k)) * 4;
            const lawn = pt.data[(Math.floor(y * kp) * pt.width + Math.floor(x * kp)) * 4] > 127;
            if (lawn) { open[o] = 255; continue; }
            if (sp.data[q] < 40) continue;   // (nieve, arena o roca)
            const mx = (x + 0.5) * 100 / MASK, my = 100 - (y + 0.5) * 100 / MASK;
            if (!towns.isOccupied(mx, my) && !roadAt(mx, my) && !isWaterAt(mx, my)) open[o] = 255;
        }
        const px = (v) => Math.max(0, Math.min(MASK - 1, Math.round(v)));
        for (const r of towns.indoor || []) for (let y = px((100 - r.y1) / 100 * MASK - 0.5); y <= px((100 - r.y0) / 100 * MASK - 0.5); y++) open.fill(0, y * MASK + px(r.x0 / 100 * MASK - 0.5), y * MASK + px(r.x1 / 100 * MASK - 0.5) + 1);
        const M = flat(open, MASK, THREE.RedFormat, THREE.UnsignedByteType);
        M.magFilter = THREE.LinearFilter;
        this.pieces = flat(new Uint8Array(PIECES * PIECES), PIECES, THREE.RedFormat, THREE.UnsignedByteType);
        const u = { uWind: wind, uCell: { value: 100 * S / (NV - 1) }, uHalf: { value: HALF }, tHeights: { value: H }, tMask: { value: M }, tPieces: { value: this.pieces }, uLayer0: { value: T.uLayerColors.value[0] } };
        for (const n of ['tSplat', 'tPaint', 'tPaintDirt', 'tPaint2', 'tTint', 'tNoise', 'tGrass', 'uGrassRef', 'uDarkGrass']) u[n] = T[n];
        this.group = new THREE.Group(); this.group.name = 'hierba';
        this.lods = LODS.map((L, i) => {
            const m = new THREE.InstancedMesh(tileGeometry(L, 77 + i), material(u, L.per), i ? 420 : 60);
            m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
            m.receiveShadow = true; m.frustumCulled = false; m.count = 0; m.userData.noAO = true;
            this.group.add(m);
            return m;
        });
        this.sig = '';
        scene.add(this.group);
    }

    // Casillas tapadas por construcciones pegadas al suelo
    cover(builds) {
        let sig = builds.length + '|';
        const D = this.pieces.image.data, on = [];
        for (const b of builds) {
            if (b.kind === 'wall' || b.static) continue;
            const mx = (b.gx + 0.5) / 2, my = (b.gy + 0.5) / 2, z = b.lvl * 4 + (b.base || 0);
            if (b.gx < 0 || b.gy < 0 || b.gx >= PIECES || b.gy >= PIECES || z > this.info.groundAt(mx, my) + 1.4) continue;
            on.push(b.gy * PIECES + b.gx);
        }
        sig += on.join();
        if (sig === this.sig) return;
        this.sig = sig;
        D.fill(0); for (const k of on) D[k] = 255;
        this.pieces.needsUpdate = true;
    }

    update(camera, match, quality) {
        const on = this.group.visible = quality !== 'low' && camera.isPerspectiveCamera;
        if (!on) return;
        const now = performance.now();
        if (match && now - (this._at || 0) > 200) { this._at = now; this.cover(match.builds || []); }
        const c = camera.position, { HALF, groundAt, S } = this.info;
        _f.setFromProjectionMatrix(_m.multiplyMatrices(camera.projectionMatrix, _m.copy(camera.matrixWorld).invert()));
        const n = [0, 0, 0], i0 = Math.floor((c.x - RANGE) / TILE), i1 = Math.floor((c.x + RANGE) / TILE), j0 = Math.floor((c.z - RANGE) / TILE), j1 = Math.floor((c.z + RANGE) / TILE);
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
            const x = i * TILE, z = j * TILE;
            if (x < -HALF || z < -HALF || x >= HALF || z >= HALF) continue;
            const d = Math.hypot(Math.max(x - c.x, 0, c.x - x - TILE), Math.max(z - c.z, 0, c.z - z - TILE));
            const L = LODS.findIndex(q => d < q.to);
            if (L < 0) continue;
            const y = groundAt((x + TILE / 2 + HALF) / S, (z + TILE / 2 + HALF) / S);
            if (Math.abs(y - c.y) > RANGE) continue;
            _b.min.set(x - 0.5, y - 9, z - 0.5); _b.max.set(x + TILE + 0.5, y + 9, z + TILE + 0.5);
            if (!_f.intersectsBox(_b)) continue;
            const m = this.lods[L];
            if (n[L] >= m.instanceMatrix.count) continue;
            m.setMatrixAt(n[L]++, _m.makeTranslation(x, y, z));
        }
        this.lods.forEach((m, k) => { m.count = n[k]; m.visible = n[k] > 0; m.instanceMatrix.needsUpdate = true; });
    }

    dispose() { this.group.removeFromParent(); for (const m of this.lods) { m.geometry.dispose(); m.material.dispose(); m.dispose(); } }
}
