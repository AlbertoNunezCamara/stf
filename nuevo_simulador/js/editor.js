// Editor de mundo (editor.html). Menú a la derecha (Terreno, Elementos, Items, Carrera, Configuración);
// cada opción abre su panel abajo, con sus herramientas. Los cambios se guardan como borrador en el
// navegador y se publican en data/mundo.json (ver WorldEdits.js).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { S, HALF, groundAt, toWorldX, toWorldZ, buildWorld3D, refreshTerrainShape, refreshTerrainPaint, refreshTerrainAll,
    applySeaLevel, BASE_SEA, PAINT_RES, getPaintCells, paintCircle, restorePaint, TERRAIN_LAYERS } from './Terrain3D.js';
import { Atmosphere } from './Atmosphere3D.js';
import { VegetationSystem, loadDetailModels, itemsToJSON, VEGETATION_TYPES } from './Vegetation3D.js';
import { DRAFT_KEY, setEditsSource, readPublished, encodeRelief, encodePaint } from './WorldEdits.js';

const $ = (id) => document.getElementById(id);
const MIN_H = -2.2, MAX_H = 90;
const SEA_MIN = -2.5, SEA_MAX = 25;   // (el fondo del mar está a -3,2 m: siempre queda tierra debajo)
const TILE_M = 4, HALF_WALL = 2;      // rejilla de las construcciones (Builds.js: TILE = 0,5 u. = 4 m, medias paredes de 2 m)
const status = (t) => { $('status').textContent = t; };

// ---------- Escena ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25));
renderer.setSize(innerWidth, innerHeight);
$('view').appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 1, 5000);
camera.position.set(0, 330, 360);
const atmosphere = new Atmosphere(renderer, scene, camera);
const controls = new OrbitControls(camera, renderer.domElement);
controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
controls.maxPolarAngle = Math.PI * 0.48;
controls.minDistance = 8;
controls.maxDistance = 1400;
addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    atmosphere.resize(innerWidth, innerHeight);
});

// ---------- Estado ----------
setEditsSource('draft');
const set = { radius: 20, strength: 4, scale: 1.1, random: true, paintRadius: 12 };
let world = null, NV = 0, K = 0, models = null, veg = null;
let items = null;              // { tipo: [[mx, my, y, sx, sy, sz, rx, ry, rz]] }
let vegChanged = false;        // si no, mundo.json no guarda la vegetación (se sigue generando)
let tool = null, type = 'pine', paintIdx = 1, selected = null, stroke = null, sea = BASE_SEA, gridOn = false;
const undoStack = [], redoStack = [];

const info = await buildWorld3D(scene);
world = info;
NV = info.NV;
K = (NV - 1) / 100;
items = info.vegetation;
vegChanged = !!info.edits?.vegetation;
sea = info.seaLevel;
veg = info.vegetationSystem;
models = await loadDetailModels();
atmosphere.createWater(info);
status('Listo. Los cambios se guardan solos como borrador.');

// ---------- Cursor ----------
const RING_N = 64;
const ring = new THREE.LineLoop(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(RING_N * 3), 3)),
    new THREE.LineBasicMaterial({ color: '#ffffff', depthTest: false, transparent: true }));
ring.renderOrder = 10;
ring.frustumCulled = false;
const mark = ring.clone();
mark.geometry = ring.geometry.clone();
mark.material = new THREE.LineBasicMaterial({ color: '#f97316', depthTest: false, transparent: true });
scene.add(ring, mark);

function drawCircle(line, mx, my, rm) {
    const p = line.geometry.attributes.position;
    for (let a = 0; a < RING_N; a++) {
        const x = mx + Math.cos(a / RING_N * Math.PI * 2) * rm / S, y = my + Math.sin(a / RING_N * Math.PI * 2) * rm / S;
        p.setXYZ(a, toWorldX(x), groundAt(x, y) + 0.4, toWorldZ(y));
    }
    p.needsUpdate = true;
}

// Punto del suelo bajo el ratón: avanza por el rayo hasta que se mete bajo el terreno
const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(), tmp = new THREE.Vector3();
let hit = null;
function pick() {
    ray.setFromCamera(mouse, camera);
    const under = (t) => {
        ray.ray.at(t, tmp);
        const mx = (tmp.x + HALF) / S, my = (tmp.z + HALF) / S;
        if (mx < 0 || my < 0 || mx > 100 || my > 100) return null;
        return tmp.y <= groundAt(mx, my) ? { mx, my } : null;
    };
    for (let t = 1, step = 1.5; t < 3000; t += step, step = Math.min(8, step * 1.02)) {
        if (!under(t)) continue;
        let a = t - step, b = t;
        for (let i = 0; i < 12; i++) { const m = (a + b) / 2; if (under(m)) b = m; else a = m; }
        return under(b);
    }
    return null;
}

// ---------- Cuadrícula 3D de las construcciones ----------
// Casillas de 4 m alrededor del cursor, a la media pared (2 m) más cercana al suelo y un piso más arriba,
// con postes en las esquinas. Se ve dónde encaja una construcción (y dónde queda enterrada).
const GRID_R = 10;   // casillas a cada lado
const gridGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array((2 * (2 * GRID_R + 1) * 2 + (2 * GRID_R + 1) ** 2) * 2 * 3), 3));
const grid = new THREE.LineSegments(gridGeo, new THREE.LineBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.45 }));
grid.frustumCulled = false;
grid.visible = false;
scene.add(grid);
let gridKey = '';
function updateGrid() {
    grid.visible = gridOn && !!hit;
    if (!grid.visible) return;
    const gx = Math.floor(toWorldX(hit.mx) / TILE_M), gz = Math.floor(toWorldZ(hit.my) / TILE_M);
    const y0 = Math.round(groundAt(hit.mx, hit.my) / HALF_WALL) * HALF_WALL, y1 = y0 + 2 * HALF_WALL;
    const key = `${gx},${gz},${y0}`;
    if (key === gridKey) return;
    gridKey = key;
    const p = gridGeo.attributes.position;
    let n = 0;
    const seg = (ax, ay, az, bx, by, bz) => { p.setXYZ(n++, ax, ay, az); p.setXYZ(n++, bx, by, bz); };
    const a0 = (gx - GRID_R) * TILE_M, a1 = (gx + GRID_R + 1) * TILE_M, b0 = (gz - GRID_R) * TILE_M, b1 = (gz + GRID_R + 1) * TILE_M;
    for (const y of [y0, y1]) for (let i = 0; i <= 2 * GRID_R + 1; i++) {
        seg(a0 + i * TILE_M, y, b0, a0 + i * TILE_M, y, b1);
        seg(a0, y, b0 + i * TILE_M, a1, y, b0 + i * TILE_M);
    }
    for (let i = 0; i <= 2 * GRID_R; i++) for (let j = 0; j <= 2 * GRID_R; j++) seg(a0 + i * TILE_M, y0, b0 + j * TILE_M, a0 + i * TILE_M, y1, b0 + j * TILE_M);
    p.needsUpdate = true;
    gridGeo.setDrawRange(0, n);
}
function setGrid(on) {
    gridOn = on;
    gridKey = '';
    for (const b of document.querySelectorAll('[data-toggle=grid]')) b.classList.toggle('on', on);
}

// ---------- Relieve ----------
// (en los pueblos también: casas y objetos no se mueven, se quedan en su sitio de la cuadrícula)
function sculpt(dt) {
    const { radius, strength } = set, h = world.heights, r = radius / S * K, cx = hit.mx * K, cy = hit.my * K;
    const i0 = Math.max(0, Math.floor(cx - r)), i1 = Math.min(NV - 1, Math.ceil(cx + r));
    const j0 = Math.max(0, Math.floor(cy - r)), j1 = Math.min(NV - 1, Math.ceil(cy + r));
    const src = tool === 'smooth' ? h.slice() : null;
    let changed = false;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(i - cx, j - cy) / r;
        if (d >= 1) continue;
        const k = j * NV + i;
        const f = (1 - d * d) ** 2;
        let v = h[k];
        if (tool === 'raise') v += f * strength * 2.2 * dt;
        else if (tool === 'lower') v -= f * strength * 2.2 * dt;
        else if (tool === 'flatten') v += (stroke.target - v) * Math.min(1, f * strength * 1.2 * dt);
        else {
            let s = 0, n = 0;
            for (let b = -2; b <= 2; b++) for (let a = -2; a <= 2; a++) {
                const x = i + a, y = j + b;
                if (x >= 0 && y >= 0 && x < NV && y < NV) { s += src[y * NV + x]; n++; }
            }
            v += (s / n - v) * Math.min(1, f * strength * 2 * dt);
        }
        v = Math.max(Math.min(MIN_H, h[k]), Math.min(Math.max(MAX_H, h[k]), v));   // (sin mover lo que ya está fuera)
        if (v === h[k]) continue;
        if (!stroke.before.has(k)) stroke.before.set(k, h[k]);
        h[k] = v;
        changed = true;
    }
    if (!changed) return;
    grow(stroke.box, i0, j0, i1, j1);
    refreshTerrainShape(i0, j0, i1, j1);
}
const grow = (box, i0, j0, i1, j1) => { box[0] = Math.min(box[0], i0); box[1] = Math.min(box[1], j0); box[2] = Math.max(box[2], i1); box[3] = Math.max(box[3], j1); };

// Tras cambiar el relieve en una zona: texturas, y los árboles y rocas de encima siguen el suelo
function settle([i0, j0, i1, j1]) {
    refreshTerrainShape(i0, j0, i1, j1);
    refreshTerrainPaint(i0, j0, i1, j1);
    for (const list of Object.values(items)) for (const it of list) {
        if (it[0] * K >= i0 - 1 && it[0] * K <= i1 + 1 && it[1] * K >= j0 - 1 && it[1] * K <= j1 + 1) it[2] = groundAt(it[0], it[1]);
    }
    rebuildVegetation();
}

// ---------- Nivel del mar ----------
function setSea(v) {
    sea = v;
    applySeaLevel(v);
    refreshTerrainAll();
    atmosphere.createWater(world);
}

// ---------- Árboles y rocas ----------
function rebuildVegetation() {
    veg.dispose();
    veg = new VegetationSystem(scene, items, world.vegEnv, models);
}
const copy = () => Object.fromEntries(VEGETATION_TYPES.map(t => [t, (items[t] || []).map(it => it.slice(0, 9))]));

function placeOne(mx, my) {
    const { scale, random } = set;
    const s = random ? scale * (0.8 + Math.random() * 0.4) : scale;
    (items[type] || (items[type] = [])).push([mx, my, groundAt(mx, my), s, s * (random ? 0.85 + Math.random() * 0.3 : 1), s, 0, random ? Math.random() * Math.PI * 2 : 0, 0]);
}

function paintVegetation() {
    const r = set.radius / S;
    if (tool === 'erase') {
        let n = 0;
        for (const [t, list] of Object.entries(items)) {
            const keep = list.filter(it => Math.hypot(it[0] - hit.mx, it[1] - hit.my) > r);
            n += list.length - keep.length;
            items[t] = keep;
        }
        if (n) touchVegetation();
        return;
    }
    // Poner: el primero donde se hace clic; arrastrando, más repartidos por el pincel sin amontonarse
    const space = type === 'rock' ? 0.5 : type === 'cactus' ? 0.4 : 0.65;
    const free = (x, y) => Object.values(items).every(list => list.every(it => Math.hypot(it[0] - x, it[1] - y) >= space));
    if (!stroke.placed) { placeOne(hit.mx, hit.my); stroke.placed = true; touchVegetation(); return; }
    const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * r, x = hit.mx + Math.cos(a) * d, y = hit.my + Math.sin(a) * d;
    if (x > 0 && y > 0 && x < 100 && y < 100 && groundAt(x, y) > 0 && free(x, y)) { placeOne(x, y); touchVegetation(); }
}
function touchVegetation() { vegChanged = true; stroke.veg = true; rebuildVegetation(); }

const find = (it) => Object.entries(items).find(([, list]) => list.includes(it));
function select(mx, my) {
    let best = null, bd = 0.8;
    for (const list of Object.values(items)) for (const it of list) {
        const d = Math.hypot(it[0] - mx, it[1] - my);
        if (d < bd) { bd = d; best = it; }
    }
    selected = best;
}
function editSelected(fn) {
    if (!selected || !find(selected)) return;
    pushUndo({ veg: copy(), vegChanged });
    const [t, list] = find(selected);
    fn(selected, list, t);
    vegChanged = true;
    rebuildVegetation();
    saveSoon();
}

// ---------- Deshacer ----------
function pushUndo(step) {
    undoStack.push(step);
    if (undoStack.length > 60) undoStack.shift();
    redoStack.length = 0;
}
function travel(from, to) {
    const step = from.pop();
    if (!step || stroke) return;
    const back = {};
    if (step.veg) { back.veg = copy(); back.vegChanged = vegChanged; items = step.veg; vegChanged = step.vegChanged; selected = null; }
    if (step.paint) back.paint = restorePaint(step.paint);
    if (step.sea !== undefined) { back.sea = sea; setSea(step.sea); renderPage(); }
    if (step.relief) {
        back.relief = new Map();
        back.box = step.box;
        for (const [k, v] of step.relief) { back.relief.set(k, world.heights[k]); world.heights[k] = v; }
        settle(step.box);
    } else if (step.veg) rebuildVegetation();
    to.push(back);
    saveSoon();
}

// ---------- Menú y panel de abajo ----------
// Cada página: título, padre (para «Atrás»), y casillas (go: otra página; tool: herramienta; toggle) o
// una función que pinta su contenido. Las que aún no están hechas salen desactivadas.
const SOON = 'Próximamente';
const TEXTURES = [
    [1, 'Hierba', TERRAIN_LAYERS.textures.grass], [2, 'Roca', TERRAIN_LAYERS.textures.rock], [3, 'Nieve', TERRAIN_LAYERS.textures.snow],
    [4, 'Arena', TERRAIN_LAYERS.textures.sand], [5, 'Tierra', TERRAIN_LAYERS.textures.dirt], [0, 'Quitar pintura', null],
];
const TOOL_NAMES = { raise: 'Subir', lower: 'Bajar', flatten: 'Aplanar', smooth: 'Suavizar', paint: 'Pintar', place: 'Poner', erase: 'Borrar', select: 'Mover' };
const PAGES = {
    terrain: { title: 'Terreno', tiles: [
        { go: 'water', icon: '💧', label: 'Agua' },
        { go: 'paint', icon: '🖌', label: 'Pintar' },
        { go: 'relief', icon: '⛰', label: 'Relieve' },
        { toggle: 'grid', icon: '▦', label: 'Cuadrícula', sub: 'Tecla G' },
    ] },
    water: { title: 'Agua', parent: 'terrain', tiles: [
        { icon: '〰', label: 'Río', soon: true },
        { icon: '◍', label: 'Lago', soon: true },
        { go: 'sea', icon: '🌊', label: 'Nivel del mar' },
    ] },
    sea: { title: 'Nivel del mar', parent: 'water', render: seaPage },
    paint: { title: 'Pintar', parent: 'terrain', render: paintPage, tool: 'paint' },
    relief: { title: 'Relieve', parent: 'terrain', render: reliefPage, tool: 'raise' },
    elements: { title: 'Elementos', tiles: [
        { icon: '🏘', label: 'Prefabricados', soon: true },
        { icon: '🧱', label: 'Piezas', soon: true },
        { go: 'extras', icon: '📁', label: 'Extras' },
        { icon: '🎁', label: 'Cofres', soon: true },
    ] },
    extras: { title: 'Extras', parent: 'elements', tiles: [
        { go: 'nature', icon: '🌲', label: 'Naturaleza', sub: 'Árboles y rocas' },
        { icon: '🚗', label: 'Ciudad', soon: true },
    ] },
    nature: { title: 'Naturaleza', parent: 'extras', render: naturePage, tool: 'place' },
    items: { title: 'Items', tiles: [{ icon: '＋', label: 'Crear', soon: true }] },
    config: { title: 'Configuración', tiles: [
        { icon: '🌀', label: 'Tormenta', soon: true },
        { icon: '📈', label: 'Storm Surge', soon: true },
    ] },
};
let page = null;   // página abierta (null = panel cerrado)

const tileHTML = (t) => `<button class="sq${t.toggle === 'grid' && gridOn ? ' on' : ''}${t.tool && t.tool === tool ? ' on' : ''}"
    ${t.go ? `data-go="${t.go}"` : ''} ${t.toggle ? `data-toggle="${t.toggle}"` : ''} ${t.tool ? `data-tool="${t.tool}"` : ''}
    ${t.soon ? `disabled title="${SOON}"` : ''}><b>${t.icon}</b>${t.label}${t.soon ? `<small>${SOON}</small>` : t.sub ? `<small>${t.sub}</small>` : ''}</button>`;
const slider = (key, label, min, max, step, unit = '') => `<label>${label} <output>${set[key]}${unit}</output>
    <input type="range" data-set="${key}" data-unit="${unit}" min="${min}" max="${max}" step="${step}" value="${set[key]}"></label>`;

function reliefPage() {
    return `<div class="tiles">${[['raise', '⬆', 'Subir', '1'], ['lower', '⬇', 'Bajar', '2'], ['flatten', '▭', 'Aplanar', '3'], ['smooth', '≈', 'Suavizar', '4']]
        .map(([t, icon, label, key]) => tileHTML({ tool: t, icon, label, sub: `Tecla ${key}` })).join('')}</div>
        <div class="opts">${slider('radius', 'Tamaño del pincel', 4, 80, 1, ' m')}${slider('strength', 'Fuerza', 1, 10, 1)}</div>
        <p class="note">En los pueblos también se puede: las casas y los objetos se quedan donde están, en su sitio de la cuadrícula.</p>`;
}
function paintPage() {
    return `<div class="tiles">${TEXTURES.map(([i, label, src]) => `<button class="tex${paintIdx === i ? ' on' : ''}" data-paint="${i}">
        ${src ? `<img src="${src}" alt="">` : '<i></i>'}${label}</button>`).join('')}</div>
        <div class="opts">${slider('paintRadius', 'Tamaño del pincel', 2, 60, 1, ' m')}<p>Se pinta con toda la fuerza. Lo pintado tapa también carreteras y suelo de los pueblos.</p></div>`;
}
function seaPage() {
    return `<div class="opts"><label>Nivel del mar <output>${sea.toFixed(1)} m</output>
        <input type="range" id="sea" min="${SEA_MIN}" max="${SEA_MAX}" step="0.1" value="${sea}"></label>
        <button id="sea-reset">Nivel original (${BASE_SEA} m)</button></div>
        <p class="note">Lo que quede por debajo se llena de agua y lo que quede por encima se queda seco (salvo ríos y lagos).
        El fondo del mar sigue bajo el agua. Se aplica al soltar el control.</p>`;
}
function naturePage() {
    const types = [['pine', 'Pino'], ['round', 'Árbol'], ['snowPine', 'Pino nevado'], ['cactus', 'Cactus'], ['rock', 'Roca']];
    return `<div class="tiles">${[['place', '➕', 'Poner', '5'], ['erase', '🧹', 'Borrar', '6'], ['select', '✋', 'Mover', '7']]
        .map(([t, icon, label, key]) => tileHTML({ tool: t, icon, label, sub: `Tecla ${key}` })).join('')}</div>
        ${tool === 'place' ? `<div class="tiles">${types.map(([t, label]) => `<button class="sq${type === t ? ' on' : ''}" data-type="${t}"><b>${t === 'rock' ? '🪨' : t === 'cactus' ? '🌵' : t === 'round' ? '🌳' : '🌲'}</b>${label}</button>`).join('')}</div>` : ''}
        <div class="opts">${tool === 'select' ? '<p>Clic en un árbol o roca y arrástralo. <b>Q / E</b> giran, <b>+ / −</b> cambian el tamaño y <b>Supr</b> lo borra.</p>'
        : slider('radius', 'Tamaño del pincel', 4, 80, 1, ' m') + (tool === 'place' ? slider('scale', 'Escala', 0.4, 3, 0.1) +
            `<label class="check"><input type="checkbox" id="random"${set.random ? ' checked' : ''}>Variar tamaño y giro</label>` : '')}</div>`;
}

function openPage(id) {
    page = id;
    const p = id && PAGES[id];
    if (p?.tool && !(PAGES[id].render === reliefPage && ['raise', 'lower', 'flatten', 'smooth'].includes(tool))
        && !(PAGES[id].render === naturePage && ['place', 'erase', 'select'].includes(tool))) setTool(p.tool, false);
    renderPage();
}
function renderPage() {
    const p = page && PAGES[page];
    $('sheet').hidden = !p;
    let root = page;
    while (root && PAGES[root].parent) root = PAGES[root].parent;
    for (const b of document.querySelectorAll('#menu [data-menu]')) b.classList.toggle('on', !!p && b.dataset.menu === root);
    if (!p) return;
    $('sheet-title').textContent = p.title;
    const path = [];
    for (let q = p.parent; q; q = PAGES[q].parent) path.unshift(PAGES[q].title);
    $('sheet-path').textContent = path.join(' › ');
    $('back').hidden = !p.parent;
    $('sheet-body').innerHTML = p.render ? p.render() : `<div class="tiles">${p.tiles.map(tileHTML).join('')}</div>`;
}
$('sheet-body').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.go) openPage(b.dataset.go);
    else if (b.dataset.toggle === 'grid') setGrid(!gridOn);
    else if (b.dataset.tool) setTool(b.dataset.tool);
    else if (b.dataset.type) { type = b.dataset.type; renderPage(); }
    else if (b.dataset.paint) { paintIdx = +b.dataset.paint; renderPage(); }
    else if (b.id === 'sea-reset') changeSea(BASE_SEA);
});
$('sheet-body').addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset.set) {
        set[el.dataset.set] = +el.value;
        el.parentElement.querySelector('output').textContent = el.value + el.dataset.unit;
    } else if (el.id === 'random') set.random = el.checked;
    else if (el.id === 'sea') el.parentElement.querySelector('output').textContent = `${(+el.value).toFixed(1)} m`;
});
$('sheet-body').addEventListener('change', (e) => { if (e.target.id === 'sea') changeSea(+e.target.value); });
function changeSea(v) {
    if (v === sea) return;
    pushUndo({ sea });
    status('Cambiando el nivel del mar…');
    setTimeout(() => { setSea(v); renderPage(); saveSoon(); }, 20);   // (que se vea el aviso: tarda un poco)
}
for (const b of document.querySelectorAll('#menu [data-menu]')) b.onclick = () => {
    let root = page;
    while (root && PAGES[root].parent) root = PAGES[root].parent;
    openPage(root === b.dataset.menu ? null : b.dataset.menu);   // pulsar el mismo lo cierra
};
$('close').onclick = () => openPage(null);
$('back').onclick = () => openPage(PAGES[page].parent);

function setTool(t, render = true) {
    tool = t;
    if (t !== 'select') selected = null;
    $('tool-name').innerHTML = t ? `Herramienta: <b>${TOOL_NAMES[t]}</b>` : '';
    if (render) renderPage();
}

// ---------- Ratón y teclado ----------
const down = new Set();
renderer.domElement.addEventListener('pointermove', (e) => {
    mouse.set(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
});
renderer.domElement.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !items || !tool) return;
    mouse.set(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    hit = pick();
    if (!hit) return;
    renderer.domElement.setPointerCapture(e.pointerId);
    stroke = { before: new Map(), box: [NV, NV, 0, 0], veg: false, items: copy(), vegChanged, target: groundAt(hit.mx, hit.my), placed: false, wait: 0, paint: new Map() };
    if (tool === 'select') { select(hit.mx, hit.my); stroke.drag = !!selected; }
    else if (tool === 'place' || tool === 'erase') { paintVegetation(); stroke.wait = 0.3; }   // (un clic, un ejemplar)
    else if (tool === 'paint') paintCircle(hit.mx, hit.my, set.paintRadius, paintIdx, stroke.paint);
});
function endStroke() {
    if (!stroke) return;
    const s = stroke;
    stroke = null;
    if (s.before.size) {
        // La vegetación se guarda con el paso: al deshacer, vuelve a su altura
        pushUndo({ relief: s.before, box: s.box });
        settle(s.box);
        saveSoon();
    } else if (s.veg) {
        pushUndo({ veg: s.items, vegChanged: s.vegChanged });
        saveSoon();
    } else if (s.paint.size) {
        pushUndo({ paint: s.paint });
        saveSoon();
    }
}
addEventListener('pointerup', endStroke);
addEventListener('blur', () => { down.clear(); endStroke(); });
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());

const TOOL_KEYS = ['raise', 'lower', 'flatten', 'smooth', 'place', 'erase', 'select'];
addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'checkbox') return;
    if ((e.ctrlKey || e.metaKey) && (e.code === 'KeyZ' || e.code === 'KeyY')) {
        e.preventDefault();
        if (e.code === 'KeyY' || e.shiftKey) travel(redoStack, undoStack); else travel(undoStack, redoStack);
        return;
    }
    down.add(e.code);
    const n = +e.key;
    if (n >= 1 && n <= TOOL_KEYS.length) { const t = TOOL_KEYS[n - 1]; setTool(t, false); openPage(n <= 4 ? 'relief' : 'nature'); }
    if (e.code === 'KeyG') setGrid(!gridOn);
    if (e.code === 'KeyQ') editSelected(it => { it[7] -= Math.PI / 12; });
    if (e.code === 'KeyE') editSelected(it => { it[7] += Math.PI / 12; });
    const grow = e.key === '+' ? 1.1 : e.key === '-' ? 1 / 1.1 : 0;
    if (grow) editSelected(it => { for (const c of [3, 4, 5]) it[c] = Math.max(0.3, Math.min(4, it[c] * grow)); });
    if (e.code === 'Delete' || e.code === 'Backspace') editSelected((it, list) => { list.splice(list.indexOf(it), 1); selected = null; });
    if (e.code === 'Escape') openPage(null);
});
addEventListener('keyup', (e) => down.delete(e.code));

// ---------- Guardar ----------
async function currentWorld() {
    const delta = Float32Array.from(world.heights, (v, k) => v - world.baseHeights[k]);
    return {
        version: 1,
        relief: await encodeRelief(delta, NV),
        vegetation: vegChanged ? itemsToJSON(items, world.vegEnv) : null,
        sea: sea === BASE_SEA ? null : sea,
        paint: await encodePaint(getPaintCells(), PAINT_RES),
    };
}
let saveTimer = null;
async function saveDraft() {
    clearTimeout(saveTimer);
    saveTimer = null;
    try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify(await currentWorld()));
        status('Borrador guardado.');
    } catch (e) {
        console.error(e);
        status('⚠ No se pudo guardar el borrador (¿almacenamiento lleno?). Publica para no perder los cambios.');
    }
}
function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(saveDraft, 600); status('Guardando…'); }
addEventListener('beforeunload', (e) => { if (saveTimer) e.preventDefault(); });

$('undo').onclick = () => travel(undoStack, redoStack);
$('redo').onclick = () => travel(redoStack, undoStack);
$('play').onclick = async () => { await saveDraft(); window.open('jugar.html?borrador=1', '_blank'); };
$('publish').onclick = async () => {
    await saveDraft();
    const text = JSON.stringify(await currentWorld());
    if (window.showSaveFilePicker) {
        try {
            const file = await window.showSaveFilePicker({ suggestedName: 'mundo.json', id: 'stf-mundo', types: [{ accept: { 'application/json': ['.json'] } }] });
            const w = await file.createWritable();
            await w.write(text);
            await w.close();
            status(file.name === 'mundo.json' ? 'Publicado. Si lo has guardado en la carpeta data, el juego ya usa este mapa.' : '⚠ Guardado, pero el juego solo lee data/mundo.json.');
        } catch (e) {
            if (e.name !== 'AbortError') { console.error(e); status('⚠ No se pudo escribir el archivo.'); }
        }
        return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = 'mundo.json';
    a.click();
    URL.revokeObjectURL(a.href);
    status('Descargado mundo.json: muévelo a nuevo_simulador/data/.');
};
function restart(draft) {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (draft === null) localStorage.removeItem(DRAFT_KEY);
    else localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    location.reload();
}
$('discard').onclick = async () => {
    const published = await readPublished();
    if (confirm(published ? '¿Descartar el borrador y volver al mapa publicado?' : '¿Descartar el borrador y volver al mapa original?')) restart(null);
};
$('reset').onclick = () => {
    if (confirm('¿Volver al mapa original? El borrador quedará sin cambios; el mapa publicado no se toca hasta que vuelvas a publicar.')) restart({ version: 1, relief: null, vegetation: null });
};

// ---------- Bucle ----------
const clock = new THREE.Clock();
const fwd = new THREE.Vector3(), side = new THREE.Vector3(), move = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
function frame() {
    const dt = Math.min(0.1, clock.getDelta());
    camera.getWorldDirection(fwd).setY(0).normalize();
    side.crossVectors(fwd, up);
    move.set(0, 0, 0);
    if (down.has('KeyW')) move.add(fwd);
    if (down.has('KeyS')) move.sub(fwd);
    if (down.has('KeyD')) move.add(side);
    if (down.has('KeyA')) move.sub(side);
    if (move.lengthSq()) {
        const speed = Math.max(25, camera.position.distanceTo(controls.target) * 0.8) * (down.has('ShiftLeft') ? 2.5 : 1);
        move.normalize().multiplyScalar(speed * dt);
        camera.position.add(move);
        controls.target.add(move);
    }
    controls.update();
    hit = pick();
    if (stroke && hit) {
        if (tool === 'place' || tool === 'erase') {
            stroke.wait -= dt;
            if (stroke.wait <= 0) { stroke.wait = 0.12; paintVegetation(); }
        } else if (tool === 'select') {
            if (stroke.drag && selected && Math.hypot(selected[0] - hit.mx, selected[1] - hit.my) > 0.05) {
                selected[0] = hit.mx; selected[1] = hit.my; selected[2] = groundAt(hit.mx, hit.my);
                touchVegetation();
            }
        } else if (tool === 'paint') paintCircle(hit.mx, hit.my, set.paintRadius, paintIdx, stroke.paint);
        else sculpt(dt);
    }
    ring.visible = !!hit && !!tool && tool !== 'select';
    if (ring.visible) drawCircle(ring, hit.mx, hit.my, tool === 'paint' ? set.paintRadius : set.radius);
    mark.visible = !!selected;
    if (selected) drawCircle(mark, selected[0], selected[1], 2.2 * selected[3]);
    updateGrid();
    atmosphere.update(dt, controls.target);
    atmosphere.render();
}
renderer.setAnimationLoop(frame);
window.__editor = { world, get items() { return items; }, camera, controls, setTool, openPage, setGrid, setSea, get sea() { return sea; }, step: frame, currentWorld };
