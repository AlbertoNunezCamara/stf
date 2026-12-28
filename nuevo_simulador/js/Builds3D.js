// Dibujo 3D de las construcciones de los jugadores (match.builds, ver Builds.js).
// Una InstancedMesh por tipo de pieza y material, con texturas generadas (tablones, ladrillo,
// placas de metal), más una capa azul de "plano" mientras la pieza se construye: el material va
// apareciendo a trozos repartidos (ver withFill).
import * as THREE from 'three';
import { TILE, LEVEL_H, PIECE_TH, DIRS, BUILD_MATS, bottomOf, isOpen, editGrid, pieceCenter,
    wallShape, floorShape, rampCellH, CONE_H, CONE_UP, coneSplitBC, GRID_LIFT, startOf } from './Builds.js';
import { toWorldX, toWorldZ } from './Terrain3D.js';
import { BlocksView } from './BuildFx3D.js';

const MAX = 500;
const KINDS = ['wall', 'wallOpen', 'floor', 'ramp', 'cone']; // wallOpen = pared editada (puerta)
const MATS = Object.keys(BUILD_MATS);
const W = TILE * 8; // 4 m
const TH = PIECE_TH;  // grosor de paredes y losas (0,2 m; la física usa el mismo)
const POP_MS = 260;  // animación al colocar: la pieza sale del suelo y rebota un poco
const easeOutBack = (k) => { const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * (k - 1) ** 3 + c1 * (k - 1) ** 2; };

function makeTexture(mat) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    if (mat === 'wood') {
        // Tablones horizontales con vetas
        for (let i = 0; i < 4; i++) {
            g.fillStyle = ['#b9803f', '#a8712f', '#c48c4a', '#ad773a'][i];
            g.fillRect(0, i * 32, 128, 32);
            g.strokeStyle = 'rgba(70,40,15,0.35)';
            for (let k = 0; k < 5; k++) {
                g.beginPath();
                const y = i * 32 + 5 + k * 5 + Math.sin(k + i) * 2;
                g.moveTo(0, y); g.bezierCurveTo(40, y + 3, 80, y - 3, 128, y + 1); g.stroke();
            }
            g.fillStyle = 'rgba(50,28,10,0.6)';
            g.fillRect(0, i * 32 + 30, 128, 2);
        }
        g.fillStyle = '#5b3a1a';
        for (const x of [8, 120]) for (let i = 0; i < 4; i++) g.fillRect(x - 2, i * 32 + 14, 4, 4); // clavos
    } else if (mat === 'stone') {
        // Ladrillos con juntas
        g.fillStyle = '#d8d2c4';
        g.fillRect(0, 0, 128, 128);
        const cols = ['#a4553d', '#b5634a', '#94493a', '#bf7155', '#8c4a3b'];
        for (let r = 0; r < 8; r++) {
            const off = r % 2 ? 16 : 0;
            for (let x = -32; x < 128; x += 32) {
                g.fillStyle = cols[(r * 3 + x / 32 + 5) % cols.length | 0];
                g.fillRect(x + off + 1, r * 16 + 1, 30, 14);
            }
        }
    } else {
        // Placas de metal (3 x 3, las que van saliendo al construir) con remaches
        const grd = g.createLinearGradient(0, 0, 128, 128);
        grd.addColorStop(0, '#a9b2bb'); grd.addColorStop(1, '#7d8792');
        g.fillStyle = grd;
        g.fillRect(0, 0, 128, 128);
        const s3 = 128 / 3;
        g.lineWidth = 2;
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
            const x = c * s3, y = r * s3;
            g.fillStyle = (r + c) % 2 ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)';
            g.fillRect(x + 2, y + 2, s3 - 4, s3 - 4);
            g.strokeStyle = 'rgba(40,45,52,0.7)';
            g.strokeRect(x + 2, y + 2, s3 - 4, s3 - 4);
            g.fillStyle = '#5c646d';
            for (const [dx, dy] of [[7, 7], [s3 - 7, 7], [7, s3 - 7], [s3 - 7, s3 - 7]]) { g.beginPath(); g.arc(x + dx, y + dy, 2.2, 0, 7); g.fill(); }
        }
        g.strokeStyle = 'rgba(255,255,255,0.15)';
        g.lineWidth = 1;
        for (let k = 0; k < 6; k++) { g.beginPath(); g.moveTo(0, 20 + k * 18); g.lineTo(128, 10 + k * 18); g.stroke(); }
    }
    // Marco de panel en el borde de cada cara: cada pieza se lee como una pieza de la cuadrícula
    g.strokeStyle = 'rgba(20,14,8,0.55)'; g.lineWidth = 7; g.strokeRect(3.5, 3.5, 121, 121);
    g.strokeStyle = 'rgba(255,255,255,0.28)'; g.lineWidth = 2; g.strokeRect(8, 8, 112, 112);
    g.strokeStyle = 'rgba(0,0,0,0.18)'; g.lineWidth = 2; g.strokeRect(10, 10, 108, 108);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    return t;
}

// Une varias cajas en una sola geometría (para la pared con puerta)
function mergeBoxes(boxes) {
    const parts = boxes.map(([w, h, d, x, y, z]) => {
        const g = new THREE.BoxGeometry(w, h, d).toNonIndexed();
        g.translate(x, y, z);
        return g;
    });
    const out = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv']) {
        const arrays = parts.map(g => g.attributes[name].array);
        const all = new Float32Array(arrays.reduce((n, a) => n + a.length, 0));
        let o = 0;
        for (const a of arrays) { all.set(a, o); o += a.length; }
        out.setAttribute(name, new THREE.BufferAttribute(all, parts[0].attributes[name].itemSize));
    }
    return out;
}

export function makeGeometries() {
    const wall = new THREE.BoxGeometry(W, LEVEL_H, TH); wall.translate(0, LEVEL_H / 2, 0);
    // Pared editada: hueco de puerta de 1,6 m x 2,8 m en el centro
    const side = (W - 1.6) / 2;
    const wallOpen = mergeBoxes([
        [side, LEVEL_H, TH, -W / 2 + side / 2, LEVEL_H / 2, 0],
        [side, LEVEL_H, TH, W / 2 - side / 2, LEVEL_H / 2, 0],
        [1.6, LEVEL_H - 2.8, TH, 0, 2.8 + (LEVEL_H - 2.8) / 2, 0],
    ]);
    const floor = new THREE.BoxGeometry(W, TH, W); floor.translate(0, TH / 2, 0);
    // Rampa: losa inclinada 45° que sube hacia +Z local, con la cara de arriba donde se pisa
    const ra = Math.atan2(LEVEL_H, W);
    const ramp = new THREE.BoxGeometry(W, TH, Math.hypot(W, LEVEL_H)); ramp.rotateX(-ra);
    ramp.translate(0, LEVEL_H / 2 - TH / 2 * Math.cos(ra), TH / 2 * Math.sin(ra));
    // Cono: pirámide cuadrada que cubre la casilla
    const cone = new THREE.ConeGeometry(W * Math.SQRT1_2, CONE_H, 4, 1); cone.rotateY(Math.PI / 4); cone.translate(0, CONE_H / 2, 0);
    return { wall, wallOpen, floor, ramp, cone };
}


// ---------- Piezas editadas ----------
// Máscara de casillas quitadas en el sistema local de la malla. La pared vertical (eje y) gira
// 90°: su +X local mira a -y, así que las columnas van al revés. Suelos, conos y rampas editadas
// se dibujan sin girar (X local = +x, Z local = +y).
function localMask(b) {
    const m = b.edit || 0;
    if (!m || b.kind !== 'wall' || b.ax !== 'v') return m;
    let out = 0;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) if ((m >> (r * 3 + c)) & 1) out |= 1 << (r * 3 + 2 - c);
    return out;
}

// Nombre de la geometría de una pieza (las editadas llevan su forma en el nombre)
function geoKey(b, open) {
    if (b.kind === 'wall') return open ? 'wallOpen' : b.edit ? 'wall#' + localMask(b) : 'wall';
    if (b.kind === 'ramp') return b.rp ? 'ramp@' + b.rp.map(e => e ? e.map(v => +(+v).toFixed(3)).join(',') : 'x').join(';') : 'ramp';
    return b.edit ? b.kind + '#' + b.edit : b.kind;
}

// UV de la pieza entera según hacia dónde mira cada cara (la textura no se repite por trozo)
function fixUV(g, wall) {
    const pos = g.attributes.position, nor = g.attributes.normal;
    let uv = g.attributes.uv;
    if (!uv) { uv = new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2); g.setAttribute('uv', uv); }
    for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        const nx = nor.getX(i), ny = nor.getY(i), nz = nor.getZ(i);
        if (wall && Math.abs(nz) > 0.5) uv.setXY(i, nz > 0 ? x / W + 0.5 : 0.5 - x / W, y / LEVEL_H);
        else if (Math.abs(ny) > 0.5) uv.setXY(i, x / W + 0.5, 0.5 - z / W);
        else if (Math.abs(nz) > 0.5) uv.setXY(i, x / W + 0.5, y / LEVEL_H);
        else uv.setXY(i, nx > 0 ? 0.5 - z / W : z / W + 0.5, y / LEVEL_H);
    }
    uv.needsUpdate = true;
    g.computeBoundingSphere();
    return g;
}

// Forma especial (triángulo, arco, puente, esquina): el polígono extruido
function extrudePoly(poly, wall) {
    const shape = new THREE.Shape(poly.map(([u, v]) => new THREE.Vector2((u - 0.5) * W, wall ? v * LEVEL_H : (v - 0.5) * W)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: TH, bevelEnabled: false, curveSegments: 1 });
    g.clearGroups();
    if (wall) g.translate(0, 0, -TH / 2);
    else { g.rotateX(Math.PI / 2); g.translate(0, TH, 0); }
    return fixUV(g, wall);
}

// Lámina con grosor a partir de triángulos de su cara de arriba (conos y rampas editados)
function surfaceGeometry(tris) {
    const T = TH, out = [];
    const push = (...ps) => { for (const p of ps) out.push(p[0], p[1], p[2]); };
    for (let [a, b, c] of tris) {
        const ny = (b[2] - a[2]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[2] - a[2]);
        if (ny < 0) [b, c] = [c, b];                       // cara de arriba mirando hacia arriba
        const d = (p) => [p[0], p[1] - T, p[2]];
        push(a, b, c, d(a), d(c), d(b));
        for (const [p, q] of [[a, b], [b, c], [c, a]]) push(p, q, d(q), p, d(q), d(p), p, d(q), q, p, d(p), d(q)); // bordes (por las dos caras)
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(out), 3));
    g.computeVertexNormals();
    return fixUV(g, false);
}
const P = (u, v, h) => [(u - 0.5) * W, h, (v - 0.5) * W];
function coneTris(mask) {
    const h = (i) => ((mask >> i) & 1) ? CONE_UP : 0;
    const A = P(0, 0, h(0)), B = P(1, 0, h(1)), C = P(0, 1, h(2)), D = P(1, 1, h(3));
    return coneSplitBC(mask) ? [[A, B, C], [D, C, B]] : [[A, B, D], [A, D, C]];
}
function rampTris(rp) {
    const tris = [];
    rp.forEach((e, i) => {
        if (!e) return;
        const c = i % 2, r = i >> 1;
        const at = (cu, cv) => P((c + cu) / 2, (r + cv) / 2, rampCellH(e, cu, cv) * LEVEL_H);
        tris.push([at(0, 0), at(1, 0), at(1, 1)], [at(0, 0), at(1, 1), at(0, 1)]);
    });
    return tris;
}

// Pared o suelo con casillas quitadas: una caja por casilla que queda
function cellBoxes(kind, mask) {
    const boxes = [];
    if (kind === 'wall') {
        const cw = W / 3, ch = LEVEL_H / 3;
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
            if (!((mask >> (r * 3 + c)) & 1)) boxes.push([cw, ch, TH, -W / 2 + cw * (c + 0.5), ch * (r + 0.5), 0]);
        }
    } else {
        const cw = W / 2;
        for (let r = 0; r < 2; r++) for (let c = 0; c < 2; c++) {
            if (!((mask >> (r * 2 + c)) & 1)) boxes.push([cw, TH, cw, -W / 2 + cw * (c + 0.5), TH / 2, -W / 2 + cw * (r + 0.5)]);
        }
    }
    return fixUV(mergeBoxes(boxes), kind === 'wall');
}

const patternGeos = new Map();
function patternGeometry(key) {
    let g = patternGeos.get(key);
    if (g) return g;
    if (key.startsWith('ramp@')) {
        const rp = key.slice(5).split(';').map(s => s === 'x' ? null : s.split(',').map(Number));
        g = surfaceGeometry(rampTris(rp));
    } else {
        const [kind, m] = key.split('#'), mask = +m;
        if (kind === 'cone') g = surfaceGeometry(coneTris(mask));
        else {
            const poly = kind === 'wall' ? wallShape(mask) : floorShape(mask);
            g = poly ? extrudePoly(poly, kind === 'wall') : cellBoxes(kind, mask);
        }
    }
    patternGeos.set(key, g);
    return g;
}

// ---------- Construcción por bloques ----------
// Mientras una pieza se construye se ve como plano azul y el material va apareciendo a trozos,
// repartidos: ladrillos (8 filas de 4, alternadas), tablones (4 filas de 4 trozos) o placas de
// metal (3 x 3). Los trozos salen de la posición en la pieza (no de la textura), así que coinciden
// por las dos caras; en paredes, de lado (x, altura); en lo demás, en planta (x, z). Terminada,
// la pieza queda entera (sin huecos).
// Los trozos llegan volando a su sitio (BuildFx3D.js, que usa la misma cuenta: si cambia aquí, cambia allí) y brillan al encajar.
// Al dañarse va perdiendo trozos al azar (más cuanto más dañada) y los recupera al repararse.
// Plano y pieza usan la misma geometría y matriz: lo que dibuja uno lo descarta el otro, sin
// solaparse (con el plano un poco más grande, parpadeaban en los bordes de los trozos).
// Cada instancia lleva aFill = (avance 0–1, semilla de la pieza, daño 0–1); terminada, avance 2.
const FILL_DONE = 2;
const FILL_GLSL = `
varying vec3 vFill;
varying vec3 vFillPos;
float fillHash(vec2 p) { vec3 a = fract(vec3(p.xyx) * 0.1031); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }
// Trozo (bloque) de la pieza en el punto st (0–1)
vec2 fillCell(vec2 st) {
#if FILL_MAT == 0
    float row = floor((1.0 - st.y) * 4.0);
    return vec2(floor(st.x * 4.0 + mod(row, 2.0) * 0.5), row);
#elif FILL_MAT == 1
    float row = floor((1.0 - st.y) * 8.0);
    return vec2(floor((st.x - mod(row, 2.0) * 0.125) * 4.0), row);
#else
    return floor(st * 3.0);
#endif
}
float fillHeight(vec2 c) {   // altura (0-1) del centro del trozo
#if FILL_MAT == 0
    return 1.0 - (c.y + 0.5) / 4.0;
#elif FILL_MAT == 1
    return 1.0 - (c.y + 0.5) / 8.0;
#else
    return (c.y + 0.5) / 3.0;
#endif
}
`;
function withFill(material, mat, wall, mode) {
    // mode: 'mat' (la pieza), 'plan' (lo que falta) o 'depth' (sombra)
    material.defines = Object.assign(material.defines || {}, { FILL_MAT: MATS.indexOf(mat), FILL_WALL: wall ? 1 : 0 });
    const cut = mode === 'plan' ? 'if (fillPlaced > 0.5) discard;' : 'if (fillPlaced < 0.5 || fillLost > 0.5) discard;';
    material.onBeforeCompile = (sh) => {
        sh.vertexShader = 'attribute vec3 aFill;\nvarying vec3 vFill;\nvarying vec3 vFillPos;\n'
            + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvFill = aFill; vFillPos = position;');
        sh.fragmentShader = FILL_GLSL + sh.fragmentShader.replace('void main() {', [
            'void main() {',
            '#if FILL_WALL == 1',
            `    vec2 fillSt = vec2(vFillPos.x / ${W.toFixed(1)} + 0.5, vFillPos.y / ${LEVEL_H.toFixed(1)});`,
            '#else',
            `    vec2 fillSt = vec2(vFillPos.x / ${W.toFixed(1)} + 0.5, 0.5 - vFillPos.z / ${W.toFixed(1)});`,
            '#endif',
            '    vec2 fillC = fillCell(fillSt);',
            '    float fillR = fillHash(fillC + vFill.y);',
            '#if FILL_WALL == 1',
            '    fillR = mix(fillR, fillHeight(fillC), 0.3);',   // algo más pronto abajo
            '#endif',
            '    float fillPlaced = fillR < vFill.x ? 1.0 : 0.0;',
            '    float fillLost = fillHash(fillC + vFill.y + 41.7) < vFill.z ? 1.0 : 0.0;',   // trozo perdido por daño
            '    ' + cut, ''].join('\n'));
        if (mode !== 'mat') return;
        sh.fragmentShader = sh.fragmentShader
            .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
    if (vFill.x < 1.5) totalEmissiveRadiance += vec3(0.25, 0.62, 1.0) * (1.0 - smoothstep(0.0, 0.09, vFill.x - fillR)) * 0.9;`);
    };
    material.customProgramCacheKey = () => 'stf-fill-' + mode + mat;
    return material;
}
// Lo construido de la pieza b (aFill): sale con algunos trozos y se llena con el tiempo de su
// material (lo mismo al reconstruirse tras editarla); la semilla, el orden de los trozos
// Daño: lo que le falta de vida respecto a la que debería tener (construyéndose, la que lleva
// ganada); con poco daño no pierde nada y casi rota, la mayor parte de los trozos
// (la vida con la que nace llega de golpe; el resto, al ritmo de su material)
const RUSH_MS = 300;
export const builtAt = (b, age, def = BUILD_MATS[b.mat]) => startOf(def) * clamp01(age / RUSH_MS) + (1 - startOf(def)) * clamp01(age / (def ? def.time : 1));
const clamp01 = (x) => Math.max(0, Math.min(1, x));
function fillOf(b, now) {
    const seed = ((b.id || (b.gx * 31 + b.gy * 17 + (b.lvl || 0) * 7)) * 0.6180339887 % 1) * 97;
    const def = BUILD_MATS[b.mat];
    const k = b.done ? 1 : Math.max(0, Math.min(1, (now - (b.t0 || 0)) / (def ? def.time : 1)));
    const should = (b.max || 1) * (b.done ? 1 : startOf(def) + (1 - startOf(def)) * k);
    const dmg = Math.max(0, Math.min(1, 1 - (b.hp != null ? b.hp : should) / should));
    const lost = dmg < 0.08 ? 0 : Math.min(0.85, (dmg - 0.08) * 1.05);
    return [b.done ? FILL_DONE : builtAt(b, now - (b.t0 || 0), def), seed, lost];
}

// Tecla dibujada como una tecla de teclado (para el aviso de editar)
function keyCapTexture(label) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    const r = 22, x = 10, y = 10, w = 108, h = 108;
    g.beginPath();
    g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
    g.fillStyle = 'rgba(15,23,42,0.82)'; g.fill();
    g.lineWidth = 6; g.strokeStyle = '#56c8ff'; g.stroke();
    g.fillStyle = '#ffffff';
    g.font = `bold ${label.length > 2 ? 30 : label.length > 1 ? 46 : 64}px system-ui, sans-serif`;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(label, 64, 68, 100);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
}

const FLY_MS = 230;                 // lo que tarda un trozo en llegar volando a su sitio
const PAT_MAX = 96;                 // instancias por forma editada y material
const RAMP_RY = [Math.PI, Math.PI / 2, 0, -Math.PI / 2];

export class BuildsView {
    constructor(scene) {
        this.scene = scene;
        this.geos = makeGeometries();
        this.meshes = {};
        this.blueprint = {};
        // Plano y sombra (solo de lo ya construido), por material y por si es pared
        this.bpMats = {};
        this.depthMats = {};
        // Rampa o cono que estás editando: casi transparente, para ver a través
        this.seeMat = new THREE.MeshBasicMaterial({ color: '#e0f2fe', transparent: true, opacity: 0.14, depthWrite: false });
        this.seeMeshes = {};
        this.textures = {};
        for (const mat of MATS) this.textures[mat] = makeTexture(mat);
        this.blocks = new BlocksView(scene, this.textures);   // trozos sueltos: los que llegan y los que saltan
        this.known = new Map();
        for (const kind of KINDS) for (const mat of MATS) { this.mesh(kind, mat); this.bpMesh(kind, mat); }

        // Rejilla de edición: una caja fina por casilla; azul = se queda, gris = marcada (se ve
        // a través de la pieza). La de suelos, conos y rampas va siempre plana en su base.
        const cell = 0.9;
        this.cellGeo = {
            wall: new THREE.BoxGeometry(W / 3 * cell, LEVEL_H / 3 * cell, 0.46),
            flat: new THREE.BoxGeometry(W / 2 * cell, 0.12, W / 2 * cell),
        };
        // (el color va por casilla: azul = se queda, gris = marcada; la de la mira, más clara y grande)
        const kept = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55, depthWrite: false, depthTest: false });
        const marked = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.75, depthWrite: false, depthTest: false });
        this.editCells = {};
        for (const k of Object.keys(this.cellGeo)) {
            for (const [state, m] of [['kept', kept], ['marked', marked]]) {
                const im = new THREE.InstancedMesh(this.cellGeo[k], m, 9);
                im.count = 0;
                im.frustumCulled = false;
                im.renderOrder = 5;
                scene.add(im);
                this.editCells[k + '|' + state] = im;
            }
        }
        // Flechas de la rampa: el recorrido que se va arrastrando (hacia donde sube)
        const arrow = new THREE.Shape([[-0.3, -0.75], [0.3, -0.75], [0.3, 0.1], [0.75, 0.1], [0, 0.85], [-0.75, 0.1], [-0.3, 0.1]].map(([x, y]) => new THREE.Vector2(x, y)));
        const ag = new THREE.ShapeGeometry(arrow);
        ag.rotateX(Math.PI / 2);   // tumbada en el suelo, apuntando a +Z
        this.arrows = new THREE.InstancedMesh(ag, new THREE.MeshBasicMaterial({ color: '#fde047', side: THREE.DoubleSide, depthWrite: false, depthTest: false }), 8);
        this.arrows.count = 0;
        this.arrows.frustumCulled = false;
        this.arrows.renderOrder = 6;
        scene.add(this.arrows);
        this._m4 = new THREE.Matrix4();
        this._q = new THREE.Quaternion();
        this._e = new THREE.Euler();
        this._p = new THREE.Vector3();
        this._s = new THREE.Vector3();
        this._c = new THREE.Color();
    }

    geometry(key) {
        return this.geos[key] || patternGeometry(key);
    }

    mesh(key, mat) {
        const k = key + '|' + mat;
        let m = this.meshes[k];
        if (m) return m;
        const cap = this.geos[key] ? MAX : PAT_MAX;
        const wall = key.startsWith('wall');
        m = new THREE.InstancedMesh(this.fillGeometry(key, cap), withFill(new THREE.MeshStandardMaterial({
            map: this.textures[mat], roughness: mat === 'metal' ? 0.45 : 0.85, metalness: mat === 'metal' ? 0.55 : 0,
        }), mat, wall, 'mat'), cap);
        const dk = mat + (wall ? '|w' : '');
        m.customDepthMaterial = this.depthMats[dk]
            || (this.depthMats[dk] = withFill(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), mat, wall, 'depth'));
        m.count = 0;
        m.castShadow = m.receiveShadow = true;
        m.frustumCulled = false;
        this.scene.add(m);
        return (this.meshes[k] = m);
    }

    seeMesh(key) {
        let m = this.seeMeshes[key];
        if (m) return m;
        m = new THREE.InstancedMesh(this.geometry(key), this.seeMat, 4);
        m.count = 0;
        m.frustumCulled = false;
        m.renderOrder = 2;
        this.scene.add(m);
        return (this.seeMeshes[key] = m);
    }

    // Malla llena: se cambia por otra del doble de capacidad con lo ya puesto (antes las piezas que
    // no cabían no se dibujaban: construcciones invisibles)
    grow(dict, k, old) {
        const n = old.instanceMatrix.count, cap = n * 2;
        let geo = old.geometry;
        const fill = geo.attributes.aFill;
        if (fill) {
            geo = geo.clone();
            const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
            for (let i = 0; i < cap; i++) a.setXYZ(i, FILL_DONE, 0, 0);
            a.array.set(fill.array);
            geo.setAttribute('aFill', a);
        }
        const m = new THREE.InstancedMesh(geo, old.material, cap);
        m.instanceMatrix.array.set(old.instanceMatrix.array);
        if (old.instanceColor) {
            m.setColorAt(0, this._c.setScalar(1));
            m.instanceColor.array.set(old.instanceColor.array);
        }
        m.customDepthMaterial = old.customDepthMaterial;
        m.castShadow = old.castShadow; m.receiveShadow = old.receiveShadow;
        m.frustumCulled = old.frustumCulled; m.renderOrder = old.renderOrder;
        m.count = old.count;
        this.scene.remove(old);
        this.scene.add(m);
        if (geo !== old.geometry) old.geometry.dispose();
        old.dispose();
        return (dict[k] = m);
    }

    // Copia de la geometría con su atributo de relleno por instancia (cada malla el suyo)
    fillGeometry(key, cap) {
        const g = this.geometry(key).clone();
        const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
        for (let i = 0; i < cap; i++) a.setXYZ(i, FILL_DONE, 0, 0);
        g.setAttribute('aFill', a);
        return g;
    }

    bpMesh(key, mat) {
        const k = key + '|' + mat;
        let bp = this.blueprint[k];
        if (bp) return bp;
        const cap = this.geos[key] ? MAX : PAT_MAX;
        const wall = key.startsWith('wall'), mk = mat + (wall ? '|w' : '');
        const bm = this.bpMats[mk] || (this.bpMats[mk] = withFill(new THREE.MeshBasicMaterial({
            color: '#56c8ff', transparent: true, opacity: 0.42, depthWrite: false }), mat, wall, 'plan'));
        bp = new THREE.InstancedMesh(this.fillGeometry(key, cap), bm, cap);
        bp.count = 0;
        bp.frustumCulled = false;
        this.scene.add(bp);
        return (this.blueprint[k] = bp);
    }

    // Escribe la pieza n en la malla y, si algo ha cambiado, lo apunta: a la gráfica solo se manda lo que cambia, y solo
    // hasta la última pieza (mandar enteras las listas de todas las mallas en cada imagen eran unos 2 MB)
    put(mesh, n, m4, fk, fs, fd, c) {
        const A = mesh.instanceMatrix.array, e = m4.elements, o = n * 16;
        let moved = false;
        for (let i = 0; i < 16; i++) { const v = Math.fround(e[i]); if (A[o + i] !== v) { A[o + i] = v; moved = true; } }
        if (moved) (mesh._new || (mesh._new = new Set())).add(mesh.instanceMatrix);
        const F = mesh.geometry.attributes.aFill;
        if (F && this.put3(F.array, n * 3, fk, fs, fd)) (mesh._new || (mesh._new = new Set())).add(F);
        if (!c) return;
        if (!mesh.instanceColor) mesh.setColorAt(n, c);
        if (this.put3(mesh.instanceColor.array, n * 3, c.r, c.g, c.b)) (mesh._new || (mesh._new = new Set())).add(mesh.instanceColor);
    }
    put3(A, o, x, y, z) {
        x = Math.fround(x); y = Math.fround(y); z = Math.fround(z);
        if (A[o] === x && A[o + 1] === y && A[o + 2] === z) return false;
        A[o] = x; A[o + 1] = y; A[o + 2] = z;
        return true;
    }
    // Cuántas piezas se dibujan y lo que hay que mandar de nuevo
    send(mesh, n) {
        mesh.count = n;
        mesh.visible = n > 0;
        if (!mesh._new || !mesh._new.size) return;
        for (const at of mesh._new) {
            const was = at.updateRanges[0], top = Math.max(n * at.itemSize, was ? was.count : 0);   // (lo que no se llegó a mandar)
            at.clearUpdateRanges(); at.addUpdateRange(0, top); at.needsUpdate = true;
        }
        mesh._new.clear();
    }

    update(match, now) {
        const list = match.builds || [];
        const { _m4: m4, _q: q, _e: e, _p: p, _s: s, _c: c } = this;
        let editing = null;
        this.lookForGone(match, list, now);
        for (const dict of [this.seeMeshes, this.meshes, this.blueprint]) for (const k in dict) dict[k]._n = 0;   // (piezas puestas en esta imagen)
        // Piezas quietas: terminadas, sin temblor ni destello y ya escritas en su sitio de la malla. Si nada de ella ha cambiado
        // se deja como está (al final de una partida hay más de 2.000 y casi todas están así)
        const rest = this.rest || (this.rest = new Map());
        if (rest.size > list.length * 1.5 + 200) rest.clear();   // (las que ya no están)
        this.blocks.begin(now);
        for (const b of list) {
            if (!BUILD_MATS[b.mat]) continue;
            if (b._edit) editing = b;
            const r = rest.get(b);
            if (r) {
                const m = r.mesh, n = m._n;
                if (r.n === n && m._own[n] === b && m.parent && b.done && !b._edit && !b.phased && b.hp === r.hp && b.max === r.max && b.hitAt === r.hitAt && b.editAt === r.editAt
                    && b.born === r.born && b.edit === r.edit && b.rp === r.rp && b.dir === r.dir && b.mat === r.mat && b.gx === r.gx && b.gy === r.gy && b.lvl === r.lvl && b.base === r.base
                    && !(b.openUntil && isOpen(b, now))) { m._n = n + 1; continue; }
                rest.delete(b);
            }
            const key = geoKey(b, isOpen(b, now)); // isOpen: puerta que abre un bot un momento
            const see = b._edit && (b.kind === 'ramp' || b.kind === 'cone');
            let mesh = see ? this.seeMesh(key) : this.mesh(key, b.mat);
            let mx = (b.gx + 0.5) * TILE, my = (b.gy + 0.5) * TILE, ry = 0;
            if (b.kind === 'wall') {
                mx += DIRS[b.dir][0] * TILE / 2;
                my += DIRS[b.dir][1] * TILE / 2;
                ry = b.ax === 'v' ? Math.PI / 2 : 0;
            } else if (b.kind === 'ramp' && !b.rp) {
                ry = RAMP_RY[b.dir];
            }
            p.set(toWorldX(mx), bottomOf(b), toWorldZ(my));
            e.set(0, ry, 0);
            q.setFromEuler(e);
            const age = now - (b.born != null ? b.born : b.t0 || 0);   // al reconstruirse tras editarla no rebota
            if (age >= 0 && age < POP_MS) {
                const k = easeOutBack(age / POP_MS);
                if (b.kind === 'floor' || b.kind === 'cone') s.set(0.6 + 0.4 * k, Math.max(0.05, k), 0.6 + 0.4 * k);
                else s.set(0.85 + 0.15 * k, Math.max(0.05, k), 0.85 + 0.15 * k);
            } else s.set(1, 1, 1);
            // Acusa el disparo: tiembla un instante
            const hit = b.hitAt ? now - b.hitAt : 999;
            if (hit >= 0 && hit < 160) { const j = Math.sin(hit * 0.12) * 0.07 * (1 - hit / 160); if (b.kind === 'wall') { if (b.ax === 'v') p.x += j; else p.z += j; } else p.y += j; }
            m4.compose(p, q, s);
            const n = mesh._n || 0;
            if (n >= mesh.instanceMatrix.count) {
                mesh = see ? this.grow(this.seeMeshes, key, mesh) : this.grow(this.meshes, key + '|' + b.mat, mesh);
            }
            mesh._n = n + 1;
            (mesh._own || (mesh._own = []))[n] = b;
            if (see) { this.put(mesh, n, m4); continue; }
            const [fk, fs, fd] = fillOf(b, now);
            // Más oscura cuanto más dañada; destello al recibir un disparo o al editarla
            const life = Math.max(0, Math.min(1, b.hp / b.max));
            c.setScalar(0.55 + 0.45 * life);
            if ((b.hitAt && now - b.hitAt < 120) || (b.editAt && now - b.editAt < 90)) c.setRGB(1.4, 1.3, 1.2);
            if (b.phased) {
                // Amarillo translúcido / dorado cuando un jugador la está atravesando (phasing de Fortnite)
                c.setRGB(2.2, 1.85, 0.2);
            }
            this.put(mesh, n, m4, fk, fs, fd, c);
            if (b.done && !b.phased && !b._edit && age >= POP_MS && hit >= 160 && !(b.editAt && now - b.editAt < 90) && !isOpen(b, now)) {
                rest.set(b, { mesh, n, hp: b.hp, max: b.max, hitAt: b.hitAt, editAt: b.editAt, born: b.born, edit: b.edit, rp: b.rp, dir: b.dir, mat: b.mat, gx: b.gx, gy: b.gy, lvl: b.lvl, base: b.base });
            }
            if (!b.done) {
                if (!b.edit && !b.rp && !b.phased) this.blocks.arrive(b, p, ry, fk, builtAt(b, now - (b.t0 || 0) + FLY_MS), fs, fd);
                let bp = this.bpMesh(key, b.mat);
                const k = bp._n || 0;
                if (k >= bp.instanceMatrix.count) bp = this.grow(this.blueprint, key + '|' + b.mat, bp);
                this.put(bp, k, m4, fk, fs, fd);    // misma matriz que la pieza (ver withFill)
                bp._n = k + 1;
            }
        }
        for (const dict of [this.seeMeshes, this.meshes]) for (const mesh of Object.values(dict)) this.send(mesh, mesh._n || 0);
        for (const bp of Object.values(this.blueprint)) this.send(bp, bp._n || 0);

        this.updateEditGrid(editing);
        // El aviso de editar se va si nadie lo renueva (fuera de la partida, muerto…) o si la pieza ya no está
        if (this.hint && this.hint.visible && (Date.now() - this.hintAt > 300 || !list.includes(this.hintPiece))) this.hint.visible = false;
    }

    // Piezas que ya no están: rotas (o que se han quedado sin apoyo). Se mira aquí, y no al dañarlas, para que
    // valga también para el invitado de una partida online
    lookForGone(match, list, now) {
        const last = list.length ? list[list.length - 1].id : null;
        if (match === this.goneOf && list === this.goneList && list.length === this.goneN && last === this.goneLast) return;
        const cur = new Map(list.map(b => [b.id, b]));
        if (match === this.goneOf) {
            const gone = [];
            for (const b of this.known.values()) if (!cur.has(b.id)) gone.push(b);
            if (gone.length && gone.length < 80) this.blocks.shatter(gone, now);   // (más de golpe es que se ha vaciado la partida)
        }
        this.known = cur;
        this.goneOf = match; this.goneList = list; this.goneN = list.length; this.goneLast = last;
    }

    // Tecla de editar en el centro de la pieza que se editaría (q = null: nada). Siempre del
    // mismo tamaño en pantalla y por delante de todo.
    setEditHint(q, label) {
        if (!this.hint) {
            this.hint = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: false }));
            this.hint.renderOrder = 12;
            this.hint.visible = false;
            this.hint.scale.set(0.085, 0.085, 1);
            this.hintTex = {};
            this.scene.add(this.hint);
        }
        if (!q) { this.hint.visible = false; return; }
        label = String(label || '?');
        if (!this.hintTex[label]) this.hintTex[label] = keyCapTexture(label);
        if (this.hint.material.map !== this.hintTex[label]) { this.hint.material.map = this.hintTex[label]; this.hint.material.needsUpdate = true; }
        const c = pieceCenter(q);
        this.hint.position.set(toWorldX(c.x), c.z, toWorldZ(c.y));
        this.hint.visible = true;
        this.hintAt = Date.now();
        this.hintPiece = q;
    }

    // Rejilla de la pieza que se está editando (b._edit = { sel, hover }, ver play/Human.js)
    updateEditGrid(b) {
        for (const im of Object.values(this.editCells)) im.count = 0;
        const n = b && editGrid(b);
        if (n) {
            const { _m4: m4, _q: q, _e: e, _p: p, _s: s, _c: c } = this;
            const { sel = 0, hover = -1 } = b._edit;
            const base = bottomOf(b);
            s.set(1, 1, 1);
            for (let r = 0; r < n; r++) for (let col = 0; col < n; col++) {
                const cell = r * n + col;
                let mx, my, y, geo = 'flat';
                if (b.kind === 'wall') {
                    const horiz = b.ax === 'h';
                    const along = ((horiz ? b.ex : b.ey) + (col + 0.5) / 3) * TILE, L = (horiz ? b.ey : b.ex) * TILE;
                    mx = horiz ? along : L; my = horiz ? L : along;
                    y = base + (r + 0.5) * LEVEL_H / 3;
                    e.set(0, horiz ? 0 : Math.PI / 2, 0); q.setFromEuler(e);
                    geo = 'wall';
                } else {
                    const u = (col + 0.5) / 2, v = (r + 0.5) / 2;
                    mx = (b.gx + u) * TILE; my = (b.gy + v) * TILE;
                    y = base + GRID_LIFT;
                    q.identity();
                }
                p.set(toWorldX(mx), y, toWorldZ(my));
                const on = (sel >> cell) & 1, hov = cell === hover;
                s.setScalar(hov ? 1.08 : 1);
                m4.compose(p, q, s);
                const im = this.editCells[geo + '|' + (on ? 'marked' : 'kept')];
                const i = im.count++;
                im.setMatrixAt(i, m4);
                c.set(on ? (hov ? '#e5e7eb' : '#8b939c') : (hov ? '#bae6fd' : '#1ea7ff'));
                im.setColorAt(i, c);
            }
        }
        for (const im of Object.values(this.editCells)) {
            im.instanceMatrix.needsUpdate = true;
            if (im.instanceColor) im.instanceColor.needsUpdate = true;
        }
        // Flechas entre casillas seguidas de cada trazo (rampa)
        const A = this.arrows;
        A.count = 0;
        if (n && b.kind === 'ramp' && b._edit.strokes) {
            const { _m4: m4, _q: q, _e: e, _p: p, _s: s } = this;
            const at = (cell) => [(b.gx + ((cell % 2) + 0.5) / 2) * TILE, (b.gy + ((cell >> 1) + 0.5) / 2) * TILE];
            s.set(1, 1, 1);
            for (const st of b._edit.strokes) for (let i = 1; i < st.length && A.count < 8; i++) {
                const [x0, y0] = at(st[i - 1]), [x1, y1] = at(st[i]);
                p.set(toWorldX((x0 + x1) / 2), bottomOf(b) + GRID_LIFT + 0.12, toWorldZ((y0 + y1) / 2));
                e.set(0, Math.atan2(x1 - x0, y1 - y0), 0); q.setFromEuler(e);
                m4.compose(p, q, s);
                A.setMatrixAt(A.count++, m4);
            }
        }
        A.instanceMatrix.needsUpdate = true;
    }
}
