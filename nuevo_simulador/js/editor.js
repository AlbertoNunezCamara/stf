// Editor de mundo (editor.html). Menú a la derecha (Terreno, Elementos, Items, Carrera, Configuración);
// cada opción abre su panel abajo, con sus herramientas. Los cambios se guardan como borrador en el
// navegador y se publican en data/mundo.json (ver WorldEdits.js).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { S, HALF, groundAt, toWorldX, toWorldZ, buildWorld3D, refreshTerrainShape, refreshTerrainPaint, refreshTerrainAll,
    applySeaLevel, BASE_SEA, PAINT_RES, getPaintCells, paintCircle, stirPaint, restorePaint, TERRAIN_LAYERS,
    gridLevel, LEVEL_M, POI_VISUAL_SCALE, getSculpted, sculptedAt, recomputeHeights, getWaterBodies, setWaterBodies, waterBodyBox, refreshWater, riverPath, RIVER_SUB } from './Terrain3D.js';
import { Atmosphere } from './Atmosphere3D.js';
import { VegetationSystem, loadDetailModels, itemsToJSON, VEGETATION_TYPES } from './Vegetation3D.js';
import { DRAFT_KEY, setEditsSource, readPublished, publishedStamp, encodeRelief, encodePaint } from './WorldEdits.js';
import { HIDDEN } from './InstanceCull.js';
import { shootMap, mapHeightAt } from './MapShot3D.js';
import { MAP_LIFT, drawMap, encodeHeights, mapImageReady } from './mapImage.js';
import { ICON } from './editorIcons.js';
import { defaultArea, areaOf, applyAreaEdits, inPoly } from './townAreas.js';
import { DEFAULT_STORM, DEFAULT_SURGE, KINDS, phaseKind, surgePct, surgeCaps, balanceSurge, simulateStorm, coastCircle } from './stormConfig.js';
import { DEFAULT_RELOAD, RELOAD_LIMITS, reloadRules, cutPhaseOf, cutTime } from './reloadRules.js';
import { applyItemEdits, itemValue, originalValue } from './itemEdits.js';
import { WEAPONS, ITEMS, RARITIES, ITEM_POOL } from './constants_utils.js';
import { preloadModels } from './Models3D.js';
import { BuildsView } from './Builds3D.js';
import { mapBuilds } from './mapBuilds.js';
import { applyElementEdits, buildTownMeshes, elementTransform, elementParts, elementGroup, addTownTrees, withoutTownTrees } from './Towns3D.js';
import { CITY_AREAS, SPOT_COORDS, isWithinSpotArea } from './constants_utils.js';

const $ = (id) => document.getElementById(id);
const MIN_H = -2.2, MAX_H = 90;
const SEA_MIN = -2.5, SEA_MAX = 25;   // (el fondo del mar está a -3,2 m: siempre queda tierra debajo)
const TILE_M = 4, HALF_WALL = 2;      // rejilla de las construcciones (Builds.js: TILE = 0,5 u. = 4 m, medias paredes de 2 m)
const status = (t) => {
    const el = $('status'), warn = t.startsWith('⚠');
    el.textContent = warn ? t.slice(1).trim() : t;
    el.title = el.textContent;
    el.classList.toggle('warn', warn);
    el.classList.toggle('busy', !warn && /…$/.test(t));
};
// Iconos de la página (data-icon) y menú «Más»
for (const el of document.querySelectorAll('[data-icon]')) el.insertAdjacentHTML('afterbegin', ICON(el.dataset.icon));
$('more').onclick = (e) => { e.stopPropagation(); $('more-menu').hidden = !$('more-menu').hidden; };
addEventListener('click', () => { $('more-menu').hidden = true; });

// ---------- Escena ----------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25));
renderer.setSize(innerWidth, innerHeight);
$('view').appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 1, 5000);
camera.position.set(0, 330, 360);
const atmosphere = new Atmosphere(renderer, scene, camera);
atmosphere.initPost(innerWidth, innerHeight);   // (AO, bloom y color según la calidad guardada)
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
const set = { radius: 20, strength: 4, scale: 1.1, random: true, paintRadius: 12, riverWidth: 10 };
let world = null, NV = 0, K = 0, models = null, veg = null;
let items = null;              // { tipo: [[mx, my, y, sx, sy, sz, rx, ry, rz]] }
let vegChanged = false;        // si no, mundo.json no guarda la vegetación (se sigue generando)
let selAt = null;   // punto donde se pulsó el río o lago seleccionado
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
// Construcciones que ya están en el mapa al empezar (la silla): aquí solo se ven, y salen en la foto del mapa
new BuildsView(scene).update({ builds: mapBuilds(undefined, groundAt) }, Date.now());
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
    const y0 = gridLevel(groundAt(hit.mx, hit.my)), y1 = y0 + LEVEL_M;   // (la rejilla de pisos de todo el mapa)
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
    const { radius, strength } = set, h = getSculpted(), r = radius / S * K, cx = hit.mx * K, cy = hit.my * K;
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
    recomputeHeights(i0, j0, i1, j1);   // (los cauces de los ríos se mantienen)
    refreshTerrainShape(i0, j0, i1, j1);
}
const grow = (box, i0, j0, i1, j1) => { box[0] = Math.min(box[0], i0); box[1] = Math.min(box[1], j0); box[2] = Math.max(box[2], i1); box[3] = Math.max(box[3], j1); };

// Tras cambiar el relieve en una zona: texturas, y los árboles y rocas de encima siguen el suelo
function settle([i0, j0, i1, j1]) {
    recomputeHeights(i0, j0, i1, j1);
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
    if (step.water) { back.water = cloneWater(); setWater(step.water); }
    if (step.sea !== undefined) { back.sea = sea; setSea(step.sea); renderPage(); }
    if (step.elements) { back.elements = snapEls(); els = step.elements; elSel = null; partSel = []; applyEls(); renderPage(); }
    if (step.config) { back.config = JSON.parse(JSON.stringify(cfg)); cfg = step.config; applyAreaEdits(cfg.areas); renderPage(); }
    if (step.items) { back.items = { ...itemEd }; itemEd = step.items; applyItemEdits(itemEd); renderPage(); }
    if (step.chests) { back.chests = snapChests(); chests = step.chests; chestIdx = null; drawChests(); renderPage(); }
    if (step.relief) {
        back.relief = new Map();
        back.box = step.box;
        const sc = getSculpted();
        for (const [k, v] of step.relief) { back.relief.set(k, sc[k]); sc[k] = v; }
        settle(step.box);
    } else if (step.veg) rebuildVegetation();
    to.push(back);
    saveSoon();
}

// ---------- Ríos y lagos ----------
// water = { rivers: [{ nodes: [[x, y, anchura, altura]] }], lakes: [{ nodes: [[x, y]], level }] } (Terrain3D)
// Solo se ven los nodos del río o lago seleccionado. El nodo seleccionado lleva flechas para moverlo por los
// tres ejes (arriba/abajo: la altura del agua; en un lago, la de todo el lago) y un botón para borrarlo.
// Pulsando en la línea del río (o el borde del lago) sale un botón para añadir un nodo ahí.
let water = getWaterBodies(), sel = null, adding = false, addPoint = null;   // sel = { kind, i, node }; addPoint = { at, node, wx, wy, wz }
const cloneWater = () => JSON.parse(JSON.stringify(water));
const waterJSON = () => cloneWater();   // (siempre: los ríos y lagos del mapa también van con nodos)
const bodyOf = (s) => s ? [s.kind === 'river' ? water.rivers[s.i] : water.lakes[s.i], s.kind] : [null, null];
const allBoxes = (w) => [...w.rivers.map(r => waterBodyBox('river', r)), ...w.lakes.map(l => waterBodyBox('lake', l))];
function unionBox(boxes) {
    const b = [NV, NV, -1, -1];
    for (const x of boxes) if (x) grow(b, ...x);
    return b[2] < 0 ? null : b;
}
// Aplica los cambios de ríos y lagos: relieve de la zona, agua y marcadores
function applyWater(boxes) {
    setWaterBodies(water);
    water = getWaterBodies();
    const box = unionBox(boxes);
    if (box) settle(box);
    refreshWater();
    atmosphere.createWater(world);
    drawHandles();
}
function setWater(w) {
    const before = allBoxes(water);
    water = w;
    sel = null;
    selAt = null;
    adding = false;
    addPoint = null;
    applyWater([...before, ...allBoxes(w)]);
    renderPage();
}
// Cambio en el río o lago seleccionado, con deshacer
function editBody(fn, snap = cloneWater()) {
    const [b, kind] = bodyOf(sel);
    if (!b) return;
    const old = waterBodyBox(kind, b);
    fn(b);
    const nb = bodyOf(sel)[0];
    applyWater([old, nb && waterBodyBox(kind, nb)]);
    pushUndo({ water: snap });
    saveSoon();
    renderPage();
}
function waterAction(a) {
    const kind = tool;
    if (a === 'new') {
        const list = kind === 'river' ? water.rivers : water.lakes;
        list.push(kind === 'river' ? { nodes: [] } : { nodes: [], level: null });
        sel = { kind, i: list.length - 1, node: null };
        adding = true;
    } else if (a === 'add') adding = !adding;
    else if (a === 'del-node' && sel?.node != null) editBody((b) => { b.nodes.splice(sel.node, 1); sel.node = null; });
    else if (a === 'add-here' && addPoint) {
        const ap = addPoint;
        editBody((b) => { b.nodes.splice(ap.at, 0, ap.node); sel.node = ap.at; });
    } else if (a === 'del') {
        editBody(() => { (kind === 'river' ? water.rivers : water.lakes).splice(sel.i, 1); });
        sel = null;
        selAt = null;
        adding = false;
    }
    addPoint = null;
    renderPage();
    drawHandles();
}
// Clic con la herramienta de río o lago
function waterClick(e) {
    const kind = tool, list = kind === 'river' ? water.rivers : water.lakes;
    const [cur] = sel && sel.kind === kind ? bodyOf(sel) : [null];
    const h = cur ? pickHandle(e.clientX, e.clientY) : null;
    addPoint = null;
    if (h != null) {
        sel.node = h;
        adding = false;
        stroke.water = cloneWater();
        stroke.dragNode = true;
        stroke.oldBox = waterBodyBox(kind, cur);
    } else if (adding && cur) {
        const b = cur, snap = cloneWater();
        editBody(() => {
            if (kind === 'river') {
                const last = b.nodes[b.nodes.length - 1];
                const g = sculptedAt(hit.mx, hit.my) - 0.8;
                b.nodes.push([hit.mx, hit.my, last ? last[2] : set.riverWidth, last ? Math.min(last[3], g) : g]);
            } else {
                if (!b.nodes.length) b.level = Math.round((sculptedAt(hit.mx, hit.my) + 1) * 10) / 10;
                b.nodes.push([hit.mx, hit.my]);
            }
            sel.node = b.nodes.length - 1;
        }, snap);
        return;
    } else if (cur && (addPoint = insertPoint(kind, cur, hit.mx, hit.my))) {
        sel.node = null;
    } else {
        sel = bodyAt(kind, list, hit.mx, hit.my);
        adding = false;
    }
    selAt = sel ? { wx: toWorldX(hit.mx), wy: Math.max(sculptedAt(hit.mx, hit.my), bodyOf(sel)[1] === 'lake' ? bodyOf(sel)[0].level ?? -9 : -9) + 0.6, wz: toWorldZ(hit.my) } : null;
    renderPage();
    drawHandles();
}
// Río o lago bajo el punto (el último que se dibuja, si hay varios)
function bodyAt(kind, list, x, y) {
    let found = null;
    list.forEach((b, i) => {
        if (kind === 'river' && b.nodes.length >= 2) {
            if (riverPath(b.nodes).some(p => Math.hypot(p[0] - x, p[1] - y) * S < p[2] / 2 + 3)) found = { kind, i, node: null };
        } else if (kind === 'lake' && b.nodes.length >= 3 && pointInPoly(b.nodes, x, y)) found = { kind, i, node: null };
    });
    return found;
}
// Punto de la línea del río (o del borde del lago) donde se ha pulsado: dónde iría un nodo nuevo
function insertPoint(kind, b, x, y) {
    if (kind === 'river') {
        if (b.nodes.length < 2) return null;
        const pts = riverPath(b.nodes);
        let best = -1, bd = Infinity;
        pts.forEach((p, idx) => { const d = Math.hypot(p[0] - x, p[1] - y) * S; if (d < p[2] / 2 + 3 && d < bd) { bd = d; best = idx; } });
        if (best < 0) return null;
        const p = pts[best], at = Math.min(b.nodes.length - 1, Math.floor(best / RIVER_SUB) + 1);
        return { at, node: [p[0], p[1], p[2], p[3]], wx: toWorldX(p[0]), wy: p[3] + 0.6, wz: toWorldZ(p[1]) };
    }
    const n = b.nodes.length;
    if (n < 3) return null;
    let best = null, bd = 5;   // m
    for (let e = 0; e < n; e++) {
        const a = b.nodes[e], c = b.nodes[(e + 1) % n], dx = c[0] - a[0], dy = c[1] - a[1], l2 = dx * dx + dy * dy;
        const t = l2 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / l2)) : 0;
        const px = a[0] + dx * t, py = a[1] + dy * t, d = Math.hypot(x - px, y - py) * S;
        if (d < bd) { bd = d; best = { at: e + 1, node: [px, py], wx: toWorldX(px), wy: b.level + 0.6, wz: toWorldZ(py) }; }
    }
    return best;
}
function pointInPoly(nodes, x, y) {
    let inside = false;
    for (let i = 0, j = nodes.length - 1; i < nodes.length; j = i++) {
        const [xi, yi] = nodes[i], [xj, yj] = nodes[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}
const nodeY = (kind, b, n) => kind === 'river' ? n[3] + 0.6 : (b.level ?? sculptedAt(n[0], n[1])) + 0.6;
const toScreen = (() => { const v = new THREE.Vector3(); return (x, y, z) => { v.set(x, y, z).project(camera); return v.z > 1 ? null : [(v.x + 1) / 2 * innerWidth, (1 - v.y) / 2 * innerHeight]; }; })();
// Nodo del río o lago seleccionado bajo el ratón (índice), o null
function pickHandle(cx, cy) {
    const [b, kind] = bodyOf(sel);
    let best = null, bd = 14;
    b.nodes.forEach((n, j) => {
        const p = toScreen(toWorldX(n[0]), nodeY(kind, b, n), toWorldZ(n[1]));
        const d = p ? Math.hypot(p[0] - cx, p[1] - cy) : Infinity;
        if (d < bd) { bd = d; best = j; }
    });
    return best;
}
// Marcadores: bolas en los nodos y la línea del río o el borde del lago (solo del seleccionado)
const handles = new THREE.Group();
handles.renderOrder = 11;
scene.add(handles);
const ballGeo = new THREE.SphereGeometry(0.7, 12, 8);
const ballMat = (c) => new THREE.MeshBasicMaterial({ color: c, depthTest: false, transparent: true });
const MAT = { sel: ballMat('#f97316'), body: ballMat('#ffffff') };
const lineMat = new THREE.LineBasicMaterial({ color: '#f97316', depthTest: false, transparent: true });

// Flechas para mover el nodo seleccionado
const gizmo = new TransformControls(camera, renderer.domElement);
gizmo.setSize(0.9);
const gizmoObj = new THREE.Object3D();
scene.add(gizmoObj, gizmo);
let gizmoSnap = null, gizmoBox = null;
gizmo.addEventListener('dragging-changed', (e) => {
    controls.enabled = !e.value;
    const [b, kind] = bodyOf(sel);
    if (!b) return;
    if (e.value) { gizmoSnap = cloneWater(); gizmoBox = waterBodyBox(kind, b); return; }
    if (!gizmoSnap) return;
    applyWater([gizmoBox, waterBodyBox(kind, b)]);
    pushUndo({ water: gizmoSnap });
    gizmoSnap = null;
    saveSoon();
    renderPage();
});
gizmo.addEventListener('objectChange', () => {
    const [b, kind] = bodyOf(sel), n = b && sel.node != null ? b.nodes[sel.node] : null;
    if (!n) return;
    const p = gizmoObj.position;
    n[0] = Math.max(0, Math.min(100, (p.x + HALF) / S));
    n[1] = Math.max(0, Math.min(100, (p.z + HALF) / S));
    if (kind === 'river') n[3] = Math.round((p.y - 0.6) * 100) / 100;
    else b.level = Math.round((p.y - 0.6) * 100) / 100;
    drawHandles();
});

function drawHandles() {
    for (const c of [...handles.children]) { handles.remove(c); if (c.isLine) c.geometry.dispose(); }
    const [b, kind] = (tool === 'river' || tool === 'lake') && sel && sel.kind === tool ? bodyOf(sel) : [null];
    const n = b && sel.node != null ? b.nodes[sel.node] : null;
    if (n) {
        if (!gizmo.dragging) gizmoObj.position.set(toWorldX(n[0]), nodeY(kind, b, n), toWorldZ(n[1]));
        if (gizmo.object !== gizmoObj) gizmo.attach(gizmoObj);
    } else if (gizmo.object) gizmo.detach();
    if (!b) return;
    b.nodes.forEach((q, j) => {
        const m = new THREE.Mesh(ballGeo, sel.node === j ? MAT.sel : MAT.body);
        m.position.set(toWorldX(q[0]), nodeY(kind, b, q), toWorldZ(q[1]));
        m.renderOrder = 11;
        handles.add(m);
    });
    const pts = kind === 'river' ? riverPath(b.nodes).map(p => [p[0], p[1], p[3] + 0.3]) : b.nodes.map(q => [q[0], q[1], nodeY(kind, b, q) - 0.3]);
    if (kind === 'lake' && pts.length > 2) pts.push(pts[0]);
    if (pts.length < 2) return;
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.map(p => new THREE.Vector3(toWorldX(p[0]), p[2], toWorldZ(p[1])))), lineMat);
    line.renderOrder = 11;
    line.frustumCulled = false;
    handles.add(line);
}
// Botones junto al nodo (borrar) y en la línea (añadir), siguiendo a la cámara
function placeFloat(el, at, dx, dy) {
    const p = at && toScreen(...at);
    el.hidden = !p;
    if (p) { el.style.left = `${p[0] + dx}px`; el.style.top = `${p[1] + dy}px`; }
}
function updateFloats() {
    const [b, kind] = (tool === 'river' || tool === 'lake') && sel ? bodyOf(sel) : [null];
    const n = b && sel.node != null ? b.nodes[sel.node] : null;
    placeFloat($('node-bar'), n && !gizmo.dragging && !stroke ? [toWorldX(n[0]), nodeY(kind, b, n), toWorldZ(n[1])] : null, 22, 14);
    if (n) {
        $('node-bar').querySelector('.width-ctl').hidden = kind !== 'river';
        if (kind === 'river') $('node-width').textContent = n[2].toFixed(0);
    }
    const at = b && !n ? addPoint || selAt : null;
    placeFloat($('body-bar'), at && !stroke ? [at.wx, at.wy, at.wz] : null, 14, -48);
    if (at) {
        $('node-add').hidden = !addPoint;
        $('body-del').lastChild.textContent = `Borrar ${kind === 'river' ? 'río' : 'lago'}`;
    }
}
$('node-del').onclick = () => waterAction('del-node');
$('node-add').onclick = () => waterAction('add-here');
$('body-del').onclick = () => waterAction('del');
for (const b of document.querySelectorAll('[data-w]')) b.onclick = () => nodeWidth(+b.dataset.w * 2);
// Anchura del nodo seleccionado (botones de la barra del nodo y teclas [ ])
function nodeWidth(d) {
    const [b, kind] = bodyOf(sel);
    if (kind !== 'river' || sel.node == null) return;
    const w = Math.max(2, Math.min(60, Math.round(b.nodes[sel.node][2] + d)));
    if (w !== b.nodes[sel.node][2]) editBody(() => { bodyOf(sel)[0].nodes[sel.node][2] = w; });
}


// ---------- Elementos (casas, edificios y objetos de los pueblos) ----------
// Cada casa, coche, farola... es un elemento (Towns3D: asElement). Los cambios se guardan como
// els = { edits: { id: { del: 1 } | { t: [dx, dy, dz, giro] } }, add: [{ src: id, t }] } y se aplican
// siempre desde lo generado (applyElementEdits). Los de la rejilla (con piezas: paredes, suelos...) se
// mueven de 4 en 4 m y giran de 90 en 90°; los demás, libres.
const towns = world.towns;
let els = JSON.parse(JSON.stringify(info.edits?.elements || { edits: {}, add: [] }));
els.edits ||= {}; els.add ||= []; els.prefabs ||= [];
let elSel = null, placing = null, elFolder = null, elDirty = false;
let partSel = [], partsEl = null;   // piezas seleccionadas [{ id, pid }] y edificio abierto en Piezas
const elQuery = { q: '', town: '', sort: 'name' };
const EL_NAMES = {
    officeTower: 'Torre de oficinas', apartment: 'Bloque de pisos', midrise: 'Edificio', shop: 'Tienda', supermarket: 'Supermercado',
    stripMall: 'Galería comercial', hotel: 'Hotel', parkingGarage: 'Aparcamiento', cinema: 'Cine', fireStation: 'Parque de bomberos',
    dumpster: 'Contenedor', pallets: 'Palés', planter: 'Jardinera', clockTower: 'Torre del reloj', fountain: 'Fuente', plaza: 'Plaza',
    kiosk: 'Quiosco', bench: 'Banco', streetTree: 'Árbol de calle', lamp: 'Farola', oldLamp: 'Farol', trafficLight: 'Semáforo',
    busStop: 'Parada de autobús', newsBox: 'Buzón de prensa', bikeRack: 'Aparcabicis', phoneBooth: 'Cabina', streetSign: 'Señal',
    stopSign: 'Stop', bollard: 'Bolardo', bin: 'Papelera', house: 'Casa', townhouse: 'Casa adosada', chalet: 'Chalé', villa: 'Villa',
    adobe: 'Casa de adobe', spookyHouse: 'Casa encantada', deadTree: 'Árbol seco', cabin: 'Cabaña', farmhouse: 'Granja', barn: 'Establo',
    silo: 'Silo', greenhouse: 'Invernadero', tractor: 'Tractor', hayBales: 'Balas de paja', waterTower: 'Depósito de agua',
    windmill: 'Molino', fieldRows: 'Cultivos', warehouse: 'Nave', car: 'Coche', truck: 'Camión', plane: 'Avioneta', boat: 'Barca',
    pier: 'Embarcadero', tree: 'Árbol', poplar: 'Chopo', pine: 'Pino', palm: 'Palmera', picnic: 'Mesa de pícnic', campfire: 'Hoguera',
    hangar: 'Hangar', controlTower: 'Torre de control', fuelTank: 'Tanque de combustible', radar: 'Radar', windsock: 'Manga de viento',
    containerStack: 'Contenedores', gantry: 'Grúa pórtico', crane: 'Grúa', forklift: 'Carretilla', junkPile: 'Chatarra',
    carStack: 'Coches apilados', tires: 'Neumáticos', crusher: 'Trituradora', containerBar: 'Bar contenedor', officeTrailer: 'Caseta de obra',
    mineEntrance: 'Entrada de mina', headframe: 'Castillete', shed: 'Cobertizo', crates: 'Cajas', logPile: 'Troncos', sawmill: 'Aserradero',
    watchtower: 'Torre de vigía', grave: 'Tumba', chapel: 'Capilla', mansion: 'Mansión', formalGarden: 'Jardín', tennisCourt: 'Pista de tenis',
    pool: 'Piscina', gazebo: 'Cenador', playground: 'Parque infantil', park: 'Parque', festiveTree: 'Árbol de fiesta',
    marketStall: 'Puesto de mercado', saltworks: 'Salinas', saltPile: 'Montón de sal', craterDiner: 'Restaurante del cráter',
    rigTower: 'Torre de perforación', roadSign: 'Cartel', gasTank: 'Depósito de gas', longhouse: 'Casa comunal', palisade: 'Empalizada',
    ship: 'Barco', runeStone: 'Piedra rúnica', disco: 'Discoteca', giantChair: 'Silla gigante', workshop: 'Taller',
    iceCastle: 'Castillo de piedra', mina: 'Mina', crag: 'Peñasco', campSign: 'Letrero de camping', lightString: 'Guirnalda de luces', driveInScreen: 'Pantalla de autocine', snackBar: 'Chiringuito', gasStation: 'Gasolinera',
    billboard: 'Valla publicitaria', motel: 'Motel', pitch: 'Campo de fútbol', grandstand: 'Grada', pitGarages: 'Boxes',
    startGantry: 'Pórtico de salida', raceCar: 'Coche de carreras', tireWall: 'Muro de neumáticos', caravan: 'Caravana',
    darkManor: 'Mansión oscura', tomatoDiner: 'Restaurante', churreria: 'Churrería', fronton: 'Frontón', guidepost: 'Poste de caminos', lanternTower: 'Torre farol', teaHouse: 'Casa de té',
    stoneLantern: 'Linterna de piedra', archBridge: 'Puente', bunker: 'Búnker', dish: 'Antena parabólica', labModule: 'Laboratorio',
    slipShip: 'Barco en su grada', fishRack: 'Secadero de pescado', icePool: 'Poza helada', vigia: 'Vigía de tormentas', vigiaConsola: 'Barómetro del Vigía', antennaMast: 'Antena', tenement: 'Bloque clásico', cityLamp: 'Farola clásica', carts: 'Carros de la compra', garage: 'Garaje', mailbox: 'Buzón', yard: 'Patio', gardenLight: 'Farolillo', gazebo: 'Cenador', playground: 'Columpios', villaTop: 'Planta alta', pergola: 'Pérgola', lounger: 'Tumbona', parasol: 'Sombrilla', hedge: 'Seto', statue: 'Estatua', tennisNet: 'Red de tenis', gatePost: 'Pilar de la verja', portico: 'Pórtico', colonnade: 'Columnata', bigTomato: 'Tomate gigante', gothicHouse: 'Casa gótica', orientalHouse: 'Casa oriental', stoneMansion: 'Mansión de piedra', logLodge: 'Casa de troncos', fireTower: 'Torre forestal', lakeHouse: 'Casa del lago', lakeFactory: 'Fábrica de la orilla', metalBarn: 'Nave de chapa', shipContainer: 'Contenedor marítimo', pallet: 'Palé', rackShelf: 'Estantería alta', lakeWorkshop: 'Taller de diente de sierra', willow: 'Sauce', roofDome: 'Linterna del tejado', terrace: 'Terraza', deck: 'Porche', vikingHall: 'Casa larga', scaffoldTower: 'Andamio de vigas', researchDome: 'Cúpula de investigación', siteTrailer: 'Remolque de obra', siteFlag: 'Bandera', meteorRock: 'Roca de meteorito', orientalGate: 'Portada oriental', paperLantern: 'Farolillo de papel', junkOffice: 'Oficina del desguace', carCubes: 'Chatarra prensada', stoneBarn: 'Granero de piedra', cinemaSign: 'Cartel del autocine', treeFort: 'Fuerte de madera', hedgeRun: 'Seto del laberinto', brickWall: 'Muro de ladrillo', utilityPole: 'Poste de la luz', ruinCastle: 'Castillo en ruinas', estate: 'Finca con tapia', logWall: 'Empalizada de troncos', iceBlock: 'Bloque de hielo', rubble: 'Escombros', castleWall: 'Muralla', castleTower: 'Torre de la muralla', alpineTower: 'Torre del reloj de aldea', marketHall: 'Lonja', desertBlock: 'Bloque del desierto', timberHouse: 'Casa de entramado', foodStand: 'Puesto de comida', floodlight: 'Foco', lighthouse: 'Faro', boathouse: 'Caseta de barcas',
};
const elName = (e) => EL_NAMES[e.name] || e.name;
// Carpetas de Extras (lo que no es de la rejilla)
const EL_FOLDERS = [
    ['city', 'Ciudad', 'city', 'dumpster planter kiosk bench streetTree lamp oldLamp trafficLight busStop newsBox bikeRack phoneBooth streetSign stopSign bollard bin fountain clockTower billboard roadSign marketStall floodlight stoneLantern plaza park playground formalGarden pool tennisCourt gazebo pitch grandstand'],
    ['vehicles', 'Vehículos', 'car', 'car truck plane boat tractor forklift raceCar caravan ship carStack'],
    ['nature', 'Naturaleza', 'nature', 'deadTree tree poplar pine palm festiveTree logPile campfire picnic grave runeStone'],
    ['industry', 'Industria y campo', 'pieces', 'containerStack gantry crane junkPile tires crusher fuelTank gasTank crates pallets hayBales fieldRows windsock radar tireWall rigTower saltPile'],
];
const folderOf = (e) => e.grid ? 'prefab' : (EL_FOLDERS.find(f => f[3].split(' ').includes(e.name))?.[0] || 'other');
const TOWNS = [...new Set(towns.elements.map(e => e.town).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));

// Elemento por id ('add:i' = copia i), con su transformación actual
function elInfo(id) {
    if (!id) return null;
    if (id.startsWith('add:')) {
        const i = +id.slice(4), a = els.add[i], e = a && towns._orig.byId.get(a.src);
        return e ? { id, e, t: a.t, add: i } : null;
    }
    const e = towns._orig.byId.get(id);
    return e && !els.edits[id]?.del ? { id, e, t: els.edits[id]?.t || [0, 0, 0, 0] } : null;
}
function setElT(info, t) {
    if (info.add != null) els.add[info.add].t = t;
    else if (t.every(v => Math.abs(v) < 1e-6)) delete els.edits[info.id];
    else els.edits[info.id] = { t };
}
const snapEls = () => JSON.parse(JSON.stringify(els));
// Vuelve a montar los pueblos con los cambios (y el suelo pintado de debajo, si hace falta)
let groundTimer = null;
const treesSig = (l) => (l || []).map(t => t.mx.toFixed(3) + ',' + t.my.toFixed(3) + ',' + t.y.toFixed(2)).join(';');
function applyEls(ground = true) {
    const oldTrees = towns.trees;
    applyElementEdits(towns, els, true);
    buildTownMeshes(scene, towns);
    // (los árboles de los pueblos son vegetación: si se han movido con su elemento, se recoloca)
    if (treesSig(oldTrees) !== treesSig(towns.trees)) { items = addTownTrees(withoutTownTrees(items, oldTrees), towns.trees); rebuildVegetation(); }
    if (ground) { clearTimeout(groundTimer); groundTimer = setTimeout(() => refreshTerrainAll(), 250); }
    drawElSel();
    if (tool === 'chest') drawChests();
}
function editEls(fn) {
    const snap = snapEls();
    fn();
    pushUndo({ elements: snap });
    elDirty = true;
    applyEls();
    saveSoon();
    renderPage();
}

// Elemento bajo el ratón (lo que tapa al terreno)
const elRay = new THREE.Raycaster();
elRay.layers.enable(HIDDEN);   // (las mallas de los pueblos las dibuja InstanceCull.js, pero se tocan estas)
function pickElement(cx, cy) {
    elRay.setFromCamera(new THREE.Vector2(cx / innerWidth * 2 - 1, -(cy / innerHeight) * 2 + 1), camera);
    const g = towns._groups.get(scene);
    if (!g) return null;
    for (const h of elRay.intersectObject(g, true)) {
        const it = h.object.userData.items?.[h.instanceId];
        if (it?.el) return { id: it.el, part: it.part || null, point: h.point };
        if (it) return null;   // (calles, suelos de plaza...: no se pueden mover)
    }
    return null;
}
// Caja de la selección
const selBox = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color('#ff7a1a'));
selBox.material.depthTest = false;
selBox.material.transparent = true;
selBox.renderOrder = 12;
selBox.visible = false;
scene.add(selBox);
function elBounds(id) {
    const box = new THREE.Box3(), v = new THREE.Vector3();
    for (const l of towns.kit.items.values()) for (const it of l) if (it.el === id) {
        const r = Math.max(it[3], it[5]) * 0.5;
        box.expandByPoint(v.set(it[0] - r, it[1], it[2] - r));
        box.expandByPoint(v.set(it[0] + r, it[1] + it[4], it[2] + r));
    }
    return box;
}
const egizmo = new TransformControls(camera, renderer.domElement);
egizmo.setSize(0.9);
const eObj = new THREE.Object3D();
scene.add(eObj, egizmo);
let eDrag = null;   // { info, start, inst: [[mesh, k, Matrix4]], chest }
function elPivot(info) {
    const X = elementTransform(info.e, info.t);
    return new THREE.Vector3(X.px + info.t[0], info.e.y + info.t[1], X.pz + info.t[2]);
}
function drawElSel() {
    if (tool === 'part') return drawPartSel();
    const info = tool === 'element' && elInfo(elSel);
    if (!info) { elSel = tool === 'element' ? null : elSel; selBox.visible = false; if (egizmo.object === eObj && !chestSel()) egizmo.detach(); return; }
    selBox.box.copy(elBounds(elSel));
    selBox.visible = !selBox.box.isEmpty();
    if (!eDrag) eObj.position.copy(elPivot(info));
    if (egizmo.object !== eObj) egizmo.attach(eObj);
}
egizmo.addEventListener('dragging-changed', (e) => {
    controls.enabled = !e.value;
    if (e.value) {
        const ch = chestSel();
        if (ch) { eDrag = { chest: true, start: eObj.position.clone(), snap: snapChests() }; return; }
        const ps = tool === 'part' && partSel.length === 1 && partInfo(partSel[0]);
        const info = ps ? ps.info : elInfo(elSel);
        if (!info) return;
        const inst = [], mine = ps ? (it) => it.el === ps.info.id && it.part === ps.part.id : (it) => it.el === elSel;
        towns._groups.get(scene)?.traverse(o => {
            const list = o.userData.items;
            if (!list) return;
            list.forEach((it, k) => { if (mine(it)) { const m = new THREE.Matrix4(); o.getMatrixAt(k, m); inst.push([o, k, m]); o.frustumCulled = false; } });
        });
        eDrag = { info, ps, grid: ps ? ps.part.grid : info.e.grid, start: eObj.position.clone(), inst, box: selBox.box.clone() };
        return;
    }
    const d = eDrag;
    eDrag = null;
    if (!d) return;
    if (d.chest) { pushUndo({ chests: d.snap }); saveSoon(); renderPage(); return; }
    const off = eObj.position.clone().sub(d.start);
    if (off.lengthSq() < 1e-6) return;
    if (d.ps) { movePart(d.ps, off); return; }
    const t = d.info.t;
    editEls(() => setElT(d.info, [t[0] + off.x, t[1] + off.y, t[2] + off.z, t[3]]));
});
egizmo.addEventListener('objectChange', () => {
    const d = eDrag;
    if (!d) return;
    const p = eObj.position;
    if (d.chest) {
        const s = chestSel();
        if (s) { s.c[0] = Math.max(0, Math.min(100, (p.x + HALF) / S)); s.c[1] = Math.max(0, Math.min(100, (p.z + HALF) / S)); s.c[2] = p.y; drawChests(); }
        return;
    }
    // De 4 en 4 m (las de la rejilla), libre las demás
    const off = p.clone().sub(d.start);
    if (d.grid) for (const ax of ['x', 'y', 'z']) off[ax] = Math.round(off[ax] / TILE_M) * TILE_M;
    p.copy(d.start).add(off);
    const m4 = new THREE.Matrix4().makeTranslation(off.x, off.y, off.z), m = new THREE.Matrix4();
    for (const [mesh, k, orig] of d.inst) { mesh.setMatrixAt(k, m.multiplyMatrices(m4, orig)); mesh.instanceMatrix.needsUpdate = true; }
    selBox.box.copy(d.box).translate(off);
});
// Girar (de 90 en 90° los de la rejilla; de 15 en 15° los demás) y copiar
function rotateEl(sign) {
    const info = elInfo(elSel);
    if (!info) return;
    const step = info.e.grid ? Math.PI / 2 : Math.PI / 12;
    editEls(() => setElT(info, [info.t[0], info.t[1], info.t[2], info.t[3] + sign * step]));
}
function duplicateEl() {
    const info = elInfo(elSel);
    if (!info) return;
    const src = info.add != null ? els.add[info.add].src : info.id, off = info.e.grid ? 4 * TILE_M : 6;
    editEls(() => { els.add.push({ src, t: [info.t[0] + off, info.t[1], info.t[2] + off, info.t[3]] }); elSel = 'add:' + (els.add.length - 1); });
}
function deleteEl() {
    const info = elInfo(elSel);
    if (!info) return;
    editEls(() => {
        if (info.add != null) els.add.splice(info.add, 1);
        else els.edits[info.id] = { del: 1 };
        elSel = null;
    });
}
// Poner una copia de src en el punto del mapa (mx, my)
function placeEl(src, mx, my) {
    const pf = src.startsWith('pf:') ? els.prefabs[+src.slice(3)] : null;
    const e = towns._orig.byId.get(pf ? pf.src : src);
    if (!e) return;
    const X = elementTransform(e, [0, 0, 0, 0]);
    let dx = toWorldX(mx) - X.px, dz = toWorldZ(my) - X.pz, dy;
    if (e.grid) {
        dx = Math.round(dx / TILE_M) * TILE_M; dz = Math.round(dz / TILE_M) * TILE_M;
        const F = Math.min(...e.pieces.map(q => q.base));   // (el suelo de abajo del edificio original)
        dy = gridLevel(groundAt(mx, my) + 1) - F;   // (el suelo del edificio en la rejilla, a ras del terreno)
        if (gridLevel(groundAt(mx, my) + 1) < groundAt(mx, my) - 0.2) dy += LEVEL_M;
    } else dy = groundAt(mx, my) - 0.1 - e.y;
    const extra = pf ? { only: pf.only.slice(), parts: JSON.parse(JSON.stringify(pf.parts || {})) } : {};
    editEls(() => { els.add.push({ src: pf ? pf.src : src, t: [dx, dy, dz, 0], ...extra }); elSel = 'add:' + (els.add.length - 1); });
}
function flyTo(wx, wy, wz, dist = 60) {
    const dir = camera.position.clone().sub(controls.target).normalize();
    controls.target.set(wx, wy, wz);
    camera.position.set(wx, wy, wz).addScaledVector(dir, dist);
    controls.update();
}
$('el-rotl').onclick = () => chestSel() ? rotateChest(-1) : tool === 'part' ? rotatePart(-1) : rotateEl(-1);
$('el-rotr').onclick = () => chestSel() ? rotateChest(1) : tool === 'part' ? rotatePart(1) : rotateEl(1);
$('el-dup').onclick = () => tool === 'part' ? duplicatePart() : duplicateEl();
$('el-del').onclick = () => chestSel() ? deleteChest() : tool === 'part' ? deleteParts() : deleteEl();
$('el-pf').onclick = () => makePrefab();

// Lista de elementos (con buscador, filtro por pueblo y orden)
function elToolbar() {
    return `<div class="el-tools">
        <label class="search">${ICON('search')}<input id="el-q" type="search" placeholder="Buscar…" value="${elQuery.q.replace(/"/g, '&quot;')}"></label>
        <select id="el-town"><option value="">Todos los pueblos</option>${TOWNS.map(t => `<option${elQuery.town === t ? ' selected' : ''}>${t}</option>`).join('')}</select>
        <select id="el-sort">${[['name', 'Nombre'], ['town', 'Pueblo'], ['size', 'Tamaño']].map(([v, l]) => `<option value="${v}"${elQuery.sort === v ? ' selected' : ''}>Ordenar: ${l}</option>`).join('')}</select>
    </div>`;
}
function elMatches(list) {
    const q = elQuery.q.trim().toLowerCase();
    const out = list.filter(e => e.items.length && (!elQuery.town || e.town === elQuery.town) && (!q || elName(e).toLowerCase().includes(q) || (e.town || '').toLowerCase().includes(q)));
    const size = (e) => e.pieces.length || e.items.length;
    out.sort(elQuery.sort === 'size' ? (a, b) => size(b) - size(a)
        : elQuery.sort === 'town' ? (a, b) => (a.town || '').localeCompare(b.town || '', 'es') || elName(a).localeCompare(elName(b), 'es')
        : (a, b) => elName(a).localeCompare(elName(b), 'es') || (a.town || '').localeCompare(b.town || '', 'es'));
    return out;
}
const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const placingName = () => placing.startsWith('pf:') ? esc(els.prefabs[+placing.slice(3)]?.name || '') : elName(towns._orig.byId.get(placing));
const placeNote = () => placing ? NOTE(`Haz clic en el mapa para poner <b>${placingName()}</b>. <kbd>Esc</kbd> para cancelar.`)
    : NOTE('Pulsa una tarjeta para poner una copia en el mapa, o pulsa cualquier casa u objeto del mapa para moverlo con las flechas, girarlo, copiarlo o quitarlo.');
function prefabPage() {
    const list = elMatches(towns.elements.filter(e => e.grid));
    const q = elQuery.q.trim().toLowerCase();
    const mine = els.prefabs.map((p, i) => [p, i]).filter(([p]) => !q || p.name.toLowerCase().includes(q));
    const own = mine.length ? `<h4>Mis prefabricados</h4><div class="cards">${mine.map(([p, i]) => `<div class="card${placing === 'pf:' + i ? ' on' : ''}">
        <button data-place="pf:${i}" title="Poner una copia">${thumbImg(p.src, p.only)}<span><b>${esc(p.name)}</b><small>${p.only.length} piezas</small></span></button>
        <button class="icon-btn sm" data-rename="${i}" title="Cambiar el nombre">${ICON('edit')}</button>
        <button class="icon-btn sm danger" data-unpf="${i}" title="Quitar de la lista">${ICON('trash')}</button></div>`).join('')}</div><h4>Del mapa</h4>` : '';
    return `<div class="el-page">${elToolbar()}${placeNote()}${own}<div class="cards">${list.map(e => `<div class="card${placing === e.id ? ' on' : ''}">
        <button data-place="${e.id}" title="Poner una copia">${thumbImg(e.id)}<span><b>${elName(e)}</b><small>${e.town || ''} · ${e.pieces.length} piezas</small></span></button>
        <button class="icon-btn sm" data-locate="${e.id}" title="Ver el original en el mapa">${ICON('locate')}</button></div>`).join('') || '<p class="empty">No hay nada con ese filtro.</p>'}</div></div>`;
}
function extrasPage() {
    return `<div class="tiles">${[...EL_FOLDERS.map(([id, label, icon]) => ({ go: 'folder', folder: id, icon, label })),
        { go: 'folder', folder: 'other', icon: 'folder', label: 'Construcciones' }, { go: 'nature', icon: 'tree', label: 'Árboles y rocas' }]
        .map(t => tileHTML(t).replace('data-go="folder"', `data-go="folder" data-folder="${t.folder}"`)).join('')}</div>
        ${NOTE('Objetos sueltos de los pueblos, por carpetas. Se mueven libres por los tres ejes y giran a cualquier ángulo.')}`;
}
function folderPage() {
    const list = elMatches(towns.elements.filter(e => folderOf(e) === elFolder));
    const types = new Map();
    for (const e of list) { if (!types.has(e.name)) types.set(e.name, []); types.get(e.name).push(e); }
    return `<div class="el-page">${elToolbar()}${placeNote()}<div class="cards">${[...types.values()].map(g => `<div class="card${placing === g[0].id ? ' on' : ''}">
        <button data-place="${g[0].id}" title="Poner uno">${thumbImg(g[0].id)}<span><b>${elName(g[0])}</b><small>${g.length} en el mapa${elQuery.town ? '' : ` · ${new Set(g.map(e => e.town)).size} pueblos`}</small></span></button>
        <button class="icon-btn sm" data-locate="${g[0].id}" title="Ver uno en el mapa">${ICON('locate')}</button></div>`).join('') || '<p class="empty">No hay nada con ese filtro.</p>'}</div></div>`;
}
function locateEl(id) {
    const info = elInfo(id) || { e: towns._orig.byId.get(id), t: [0, 0, 0, 0] };
    if (!info.e) return;
    const p = elPivot(info);
    flyTo(p.x, p.y, p.z, info.e.grid ? 70 : 30);
    if (elInfo(id)) { elSel = id; drawElSel(); }
}

// ---------- Items: armas, curas y probabilidades ----------
// itemEd = { ruta: valor } (ver itemEdits.js); solo lo que cambia respecto al original
let itemEd = { ...(info.edits?.items || {}) };
applyItemEdits(itemEd);
function setItem(path, v) {
    const before = { ...itemEd };
    const o = originalValue(path);
    if (typeof o === 'number') { v = +v; if (!Number.isFinite(v)) return; }
    if (v === o || (typeof o === 'string' && !String(v).trim())) delete itemEd[path]; else itemEd[path] = v;
    if (JSON.stringify(before) === JSON.stringify(itemEd)) return;
    applyItemEdits(itemEd);
    pushUndo({ items: before });
    saveSoon();
}
function resetItems(prefix) {
    const before = { ...itemEd };
    for (const k of Object.keys(itemEd)) if (k === prefix || k.startsWith(prefix + '.')) delete itemEd[k];
    if (JSON.stringify(before) === JSON.stringify(itemEd)) return;
    applyItemEdits(itemEd); pushUndo({ items: before }); saveSoon(); renderPage();
}
const ITEM_IMG = (key) => key === 'PISTOL' ? 'img/items/pistola.webp' : key === 'CLOAK' ? 'img/items/bruma.png' : `img/items/${key.toLowerCase()}.png`;
const RARITY_KEYS = Object.keys(RARITIES);
// Campo numérico (o de texto) de una ruta; marcado si no es el original
function field(path, label, o = {}) {
    const v = itemValue(path), changed = path in itemEd, text = typeof originalValue(path) === 'string';
    const orig = originalValue(path);
    return `<label class="fld${changed ? ' changed' : ''}" title="${changed ? 'Original: ' + esc(orig) : ''}"><span>${label}</span>
        <input data-item="${path}" ${text ? 'type="text" maxlength="40"' : `type="number" min="0" step="${o.step || 1}"`} value="${esc(o.pct ? Math.round(v * 1000) / 10 : v)}"${o.pct ? ' data-pct="1"' : ''}>${o.unit ? `<em>${o.unit}</em>` : ''}</label>`;
}
const resetBtn = (prefix) => Object.keys(itemEd).some(k => k === prefix || k.startsWith(prefix + '.'))
    ? `<button class="btn sm ghost" data-item-reset="${prefix}">${ICON('reset')}Original</button>` : '';
function weaponsPage() {
    return `<div class="el-page items-page">${NOTE('Cambia el nombre, la cadencia, el cargador y el daño de cada rareza. Lo que cambies sale en las partidas (bots y jugador) y en el simulador. El valor original se ve al pasar el ratón por un campo cambiado.')}
        ${Object.entries(WEAPONS).map(([k, w]) => `<section class="item-card">
            <header><img src="${ITEM_IMG(k)}" alt=""><b>${esc(w.name)}</b>${resetBtn('weapons.' + k) || resetBtn('mag.' + k)}</header>
            <div class="fields">${field(`weapons.${k}.name`, 'Nombre')}${field(`weapons.${k}.fireRate`, 'Cadencia', { step: 0.1, unit: 'disparos/s' })}${field(`mag.${k}`, 'Cargador', { unit: 'balas' })}${field(`weapons.${k}.chest`, 'En cofres', { pct: 1, step: 0.5, unit: '%' })}</div>
            <table class="rar"><thead><tr><th></th><th>Daño</th><th title="Daño por segundo a paredes y construcciones">A construcciones</th><th>Cabeza ×</th></tr></thead><tbody>
            ${RARITY_KEYS.filter(r => w.stats[r]).map(r => `<tr><th><i style="background:${RARITIES[r].color}"></i>${RARITIES[r].name}</th>
                <td>${field(`weapons.${k}.stats.${r}.dmg`, '')}</td><td>${field(`weapons.${k}.stats.${r}.dps`, '', { unit: '/s' })}</td><td>${field(`weapons.${k}.stats.${r}.hs`, '', { step: 0.05 })}</td></tr>`).join('')}
            </tbody></table></section>`).join('')}</div>`;
}
const HEAL_FIELDS = [['healAmount', 'Cura', { unit: 'pts' }], ['maxCap', 'Tope', { unit: 'pts' }], ['maxStack', 'Máx. en la ranura'], ['timeToUse', 'Tiempo de uso', { unit: 'ms', step: 50 }], ['radius', 'Radio', { unit: 'm', step: 0.5 }], ['breakDist', 'Rompe en', { unit: 'm', step: 0.5 }], ['duration', 'Dura', { unit: 'ms', step: 500 }]];
const HEAL_TYPES = { HEAL_SHIELD: 'Escudo', HEAL_HP: 'Vida', HEAL_BOTH: 'Vida y escudo', UTILITY: 'Utilidad' };
function healsPage() {
    return `<div class="el-page items-page">${NOTE('Cuánto cura cada objeto, cuánto tarda y cuántos caben en una ranura.')}
        ${Object.entries(ITEMS).map(([k, it]) => `<section class="item-card">
            <header><img src="${ITEM_IMG(k)}" alt=""><b>${esc(it.name)}</b><small>${HEAL_TYPES[it.type] || ''}</small>${resetBtn('items.' + k)}</header>
            <div class="fields">${field(`items.${k}.name`, 'Nombre')}${HEAL_FIELDS.filter(([f]) => f in it).map(([f, l, o]) => field(`items.${k}.${f}`, l, o)).join('')}</div></section>`).join('')}</div>`;
}
function oddsPage() {
    const sumR = RARITY_KEYS.reduce((a, r) => a + RARITIES[r].chance, 0), sumP = ITEM_POOL.reduce((a, e) => a + e.chance, 0);
    const warn = (s) => Math.abs(s - 1) > 0.001 ? `<em class="warn">Suman ${Math.round(s * 1000) / 10}% (deberían sumar 100%; ${s < 1 ? 'lo que falta sale como el primero' : 'los últimos salen menos'})</em>` : `<em class="ok">Suman 100%</em>`;
    return `<div class="el-page items-page">${NOTE('Probabilidad de cada rareza en las armas de los cofres y del consumible que sale con ellas.')}
        <section class="item-card"><header><b>Rarezas</b>${warn(sumR)}${resetBtn('rarities')}</header>
            <div class="fields">${RARITY_KEYS.map(r => field(`rarities.${r}.chance`, `<i style="background:${RARITIES[r].color}"></i>${RARITIES[r].name}`, { pct: 1, step: 0.5, unit: '%' })).join('')}</div></section>
        <section class="item-card"><header><b>Consumible del cofre</b>${warn(sumP)}${resetBtn('pool')}</header>
            <div class="fields">${ITEM_POOL.map(e => field(`pool.${e.name}`, `<img src="${ITEM_IMG(e.name)}" alt="">${esc(ITEMS[e.name]?.name || e.name)}`, { pct: 1, step: 0.5, unit: '%' })).join('')}</div></section></div>`;
}

// ---------- Ajustes: tormenta y Storm Surge ----------
// cfg = { storm?: [fases], surge?: { pct }, reload?: {…} } (ver stormConfig.js y reloadRules.js); lo que falte, de serie
let cfg = JSON.parse(JSON.stringify(info.edits?.config || {}));
if (cfg.surge && !cfg.surge.pct) { const p = surgePct(cfg.surge, (cfg.storm || DEFAULT_STORM).length); if (p) cfg.surge = { pct: p }; else delete cfg.surge; }
const stormNow = () => cfg.storm || DEFAULT_STORM;
const surgeNow = () => cfg.surge?.pct || surgePct({ pct: DEFAULT_SURGE }, stormNow().length);
const phaseName = (i, n) => i === 0 ? 'Salida' : i === n - 1 ? 'Final' : 'Fase ' + i;
function editCfg(fn) {
    const before = JSON.parse(JSON.stringify(cfg));
    fn();
    if (cfg.storm && JSON.stringify(cfg.storm) === JSON.stringify(DEFAULT_STORM)) delete cfg.storm;
    if (JSON.stringify(before) === JSON.stringify(cfg)) return;
    pushUndo({ config: before });
    saveSoon();
    renderPage();
}
// Campos de la tormenta: [campo, título, unidad, de los datos a lo que se ve, y al revés]
const STORM_COLS = [
    ['wait', 'Espera', 's', (v) => v / 1000, (v) => v * 1000],
    ['close', 'Cierre', 's', (v) => v / 1000, (v) => v * 1000],
    ['radius', 'Radio final', 'm', (v) => v * S, (v) => v / S],
    ['dmg', 'Daño', 'vida/s', (v) => v, (v) => v],
    ['moveDist', 'Se mueve', 'm', (v) => (v || 0) * S, (v) => v / S],
];
const r1 = (v) => Math.round(v * 10) / 10;
function stormPage() {
    const st = stormNow(), same = !cfg.storm || st.length === DEFAULT_STORM.length;
    const total = st.reduce((a, p) => a + p.wait + p.close, 0) / 1000;
    const kindSel = (p, i) => i === 0 ? '<span class="kind start">Al azar</span>'
        : `<select data-kind="${i}">${Object.entries(KINDS).map(([k, t]) => `<option value="${k}"${phaseKind(p, i) === k ? ' selected' : ''}>${t}</option>`).join('')}</select>`;
    return `<div class="storm-wrap"><div class="el-page items-page">${NOTE('Cada fase espera (zona quieta) y luego cierra hasta su radio final, quitando esa vida por segundo a quien esté fuera. «Dentro»: el nuevo círculo cae dentro del anterior; «En el borde»: su centro en el borde del anterior; «Se mueve»: el centro se desplaza lo indicado. Con + se añade una fase detrás; con la papelera se quita.')}
        <section class="item-card"><header><b>${st.length} fases</b><small>${Math.floor(total / 60)} min ${Math.round(total % 60)} s en total</small>${cfg.storm ? `<button class="btn sm ghost" id="storm-reset">${ICON('reset')}Restablecer</button>` : ''}</header>
        <table class="rar storm"><thead><tr><th>Fase</th><th>Centro</th>${STORM_COLS.map(([, t, u]) => `<th>${t} <small>${u}</small></th>`).join('')}<th></th></tr></thead><tbody>
        ${st.map((p, i) => `<tr><th><i class="dot" style="background:${PHASE_COLORS[i % PHASE_COLORS.length]}"></i>${phaseName(i, st.length)}</th><td>${kindSel(p, i)}</td>${STORM_COLS.map(([f, , , show]) => {
            const changed = cfg.storm && same && (DEFAULT_STORM[i][f] || 0) !== (p[f] || 0);
            const off = f === 'moveDist' && phaseKind(p, i) !== 'moving';
            return `<td><label class="fld${changed ? ' changed' : ''}${off ? ' off' : ''}"><input type="number" min="0" step="${f === 'radius' || f === 'moveDist' ? 4 : 1}" data-storm="${i}.${f}" value="${r1(show(p[f] || 0))}"${off ? ' disabled' : ''}></label></td>`;
        }).join('')}<td class="row-btns"><button class="ib" data-phase-add="${i}" title="Añadir una fase después de esta">${ICON('plus')}</button>${i > 0 && st.length > 2 ? `<button class="ib" data-phase-del="${i}" title="Quitar esta fase">${ICON('trash')}</button>` : ''}</td></tr>`).join('')}</tbody></table></section></div>
        <figure class="storm-map"><canvas id="storm-map" width="560" height="560"></canvas>
            <figcaption><span>Una partida al azar con estas fases</span><button class="btn sm" id="storm-roll">${ICON('reset')}Otra partida</button></figcaption></figure></div>`;
}
// Añadir (detrás de i: a medio camino entre esa fase y la siguiente) o quitar una fase; el surge, igual
function addPhase(i) {
    editCfg(() => {
        const st = cfg.storm ||= JSON.parse(JSON.stringify(DEFAULT_STORM)), a = st[i], b = st[i + 1];
        const pct = cfg.surge ? cfg.surge.pct : null;
        const mid = (x, y) => Math.round((x + y) / 2);
        const ph = b ? { wait: mid(a.wait, b.wait), close: mid(a.close || b.close, b.close), radius: Math.round((a.radius + b.radius) / 2 * 10) / 10, dmg: mid(a.dmg, b.dmg), kind: phaseKind(b, i + 1) }
            : { wait: 1, close: 30000, radius: 0, dmg: a.dmg, kind: 'moving', moveDist: 4 };
        if (ph.kind === 'moving') ph.moveDist = b?.moveDist || 4;
        st.splice(i + 1, 0, ph);
        if (cfg.reload?.cutPhase > i) cfg.reload.cutPhase++;   // (el corte sigue en la misma fase)
        if (pct) pct.splice(i + 1, 0, b ? Math.round((pct[i] + (pct[i + 1] ?? pct[i])) / 2 * 100) / 100 : pct[i]);
    });
}
function delPhase(i) {
    editCfg(() => {
        const st = cfg.storm ||= JSON.parse(JSON.stringify(DEFAULT_STORM));
        st.splice(i, 1);
        if (cfg.surge) cfg.surge.pct.splice(i, 1);
        if (cfg.reload?.cutPhase > i) cfg.reload.cutPhase--;
    });
}
// Fondo de los mapas de esta página: la foto del mundo (mapImage.js). Vale la publicada mientras el mundo no cambie; si
// ha cambiado se hace otra, que también es la que se publica
let photo = null, photoOf = null, shooting = null, stormRun = null;
const worldSig = async () => JSON.stringify({ ...(await currentWorld()), config: null });
let loadedSig = Promise.resolve(null);               // (la del mundo publicado, tal como se ha cargado; null si hay un borrador)
async function freshPhoto(force = false) {
    if (shooting) await shooting;
    const sig = await worldSig();
    if (sig === photoOf || (!force && !photo && sig === await loadedSig)) return photo;
    shooting = (async () => {
        renderer.setAnimationLoop(null);
        renderer.domElement.style.opacity = 0;
        try {
            photo = await shootMap({ renderer, scene, atm: atmosphere, info: world, hide: [ring, mark, grid, handles, gizmoObj, gizmo, selBox, eObj, egizmo, chestGroup],
                onTile: (i, n) => { if (i % 8 === 0) status(`Haciendo la foto del mapa: ${Math.round(i / n * 100)} %…`); } });
            photoOf = sig;
        } finally {
            renderer.domElement.style.opacity = '';
            renderer.setAnimationLoop(frame);
            shooting = null;
        }
    })();
    await shooting;
    return photo;
}
// Al abrir un mapa: con la foto que haya y, si el mundo ha cambiado, otra vez con la nueva
async function photoThen(draw) {
    await mapImageReady;
    draw();
    const old = photo;
    try { if (await freshPhoto() !== old) { draw(); status('Mapa al día.'); } } catch (e) { console.error(e); status('⚠ No se pudo hacer la foto del mapa.'); }
}
const drawPhoto = (g, x, y, w) => { g.fillStyle = '#0b1220'; g.fillRect(0, 0, g.canvas.width, g.canvas.height); drawMap(g, x, y, w, w, photo || undefined); };
const PHASE_COLORS = ['#f8fafc', '#7dd3fc', '#38bdf8', '#a78bfa', '#c084fc', '#f472b6', '#fb7185'];
const dryLand = (x, y) => x > 0 && x < 100 && y > 0 && y < 100 && groundAt(x, y) > 0.3;
const randomStorm = () => simulateStorm(stormNow(), dryLand, coastCircle(dryLand));   // (con la costa tal como está ahora)
function drawStormMap(reroll) {
    reroll = reroll === true;
    const cv = $('storm-map');
    if (!cv) return;
    if (!stormRun || reroll) stormRun = randomStorm();
    else if (stormRun.length !== stormNow().length || stormRun.some((z, i) => i > 0 && z.r !== stormNow()[i].radius)) stormRun = randomStorm();
    const g = cv.getContext('2d'), k = cv.width / 100;
    drawPhoto(g, 0, 0, cv.width);
    // Fuera de la última zona con espacio, oscuro (la tormenta al final)
    const last = stormRun.filter(z => z.r > 0).pop();
    if (last) {
        g.save(); g.fillStyle = 'rgba(76, 29, 149, 0.35)';
        g.beginPath(); g.rect(0, 0, cv.width, cv.height); g.arc(last.x * k, last.y * k, last.r * k, 0, Math.PI * 2, true); g.fill('evenodd'); g.restore();
    }
    stormRun.forEach((z, i) => {
        const col = PHASE_COLORS[i % PHASE_COLORS.length];
        g.setLineDash(phaseKind(stormNow()[i], i) === 'moving' ? [6, 4] : []);
        g.beginPath(); g.arc(z.x * k, z.y * k, Math.max(z.r * k, 3), 0, Math.PI * 2);
        g.lineWidth = 5; g.strokeStyle = 'rgba(10, 12, 20, 0.55)'; g.stroke();   // (borde oscuro: se ve sobre la nieve)
        g.lineWidth = i === 0 ? 2.5 : 2; g.strokeStyle = col; g.stroke();
        if (i > 0) { const p = stormRun[i - 1]; g.setLineDash([2, 3]); g.lineWidth = 1; g.beginPath(); g.moveTo(p.x * k, p.y * k); g.lineTo(z.x * k, z.y * k); g.stroke(); }
        g.setLineDash([]);
        const lx = z.x * k + (z.r * k > 18 ? z.r * k * 0.7 : 8), ly = z.y * k - (z.r * k > 18 ? z.r * k * 0.7 : 8);
        g.font = '600 12px Inter, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillStyle = 'rgba(15, 18, 26, 0.85)'; g.beginPath(); g.arc(lx, ly, 9, 0, Math.PI * 2); g.fill();
        g.fillStyle = col; g.fillText(i === 0 ? 'S' : i === stormRun.length - 1 ? 'F' : String(i), lx, ly + 0.5);
    });
}
// Las 3 cantidades de jugadores que se comparan en la tabla (solo para ver; se recuerdan)
let surgeLobbies = (() => { try { const v = JSON.parse(localStorage.getItem('stf_editor_surge_lobbies')); if (Array.isArray(v) && v.length === 3) return v; } catch { } return [16, 50, 100]; })();
function surgePage() {
    const st = stormNow(), pct = surgeNow(), mine = !!cfg.surge, LOBBIES = surgeLobbies;
    return `<div class="el-page surge-page">${NOTE('En cada fase solo puede seguir vivo este porcentaje de los jugadores de la partida. Si hay más, la tormenta quita vida a los que menos daño han hecho hasta que quede ese número. El porcentaje es el mismo para cualquier tamaño de lobby: a la derecha se ve cuántos jugadores son.')}
        <section class="item-card surge-card"><header><b>Límite de jugadores vivos</b><small>${mine ? 'los de este mapa, en todas las partidas' : 'de serie (cada torneo usa los suyos)'}</small>
            <span class="grow"></span><button class="btn sm primary" id="surge-balance" title="Calcula los porcentajes según lo que queda de zona al acabar cada fase">${ICON('chart')}Equilibrar</button>
            <button class="btn sm ghost" id="surge-reset" ${mine ? '' : 'disabled'} title="Volver a los de serie">${ICON('reset')}Restablecer</button></header>
        <table class="surge-tab"><thead><tr><th>Fase</th><th>Zona</th><th class="w">Vivos como máximo</th>${LOBBIES.map((n, k) => `<th class="num"><label class="fld lobby-fld" title="Jugadores de la partida que se comparan">Lobby <input type="number" min="2" max="200" step="1" data-lobby="${k}" value="${n}"></label></th>`).join('')}</tr></thead><tbody>
        ${st.map((p, i) => `<tr><th><i class="dot" style="background:${PHASE_COLORS[i % PHASE_COLORS.length]}"></i>${phaseName(i, st.length)}</th><td class="muted">${r1(p.radius * S)} m</td>
            <td class="w"><div class="pct"><div class="pbar"><i style="width:${Math.round(pct[i] * 100)}%"></i></div><label class="fld"><input type="number" min="0" max="100" step="1" data-surge="${i}" value="${Math.round(pct[i] * 100)}"><em>%</em></label></div></td>
            ${LOBBIES.map(n => `<td class="num">${surgeCaps(pct, n)[i]}</td>`).join('')}</tr>`).join('')}</tbody></table></section></div>`;
}

// ---------- Modo Reload (config.reload; reglas y límites en reloadRules.js) ----------
// Se edita siempre el juego de reglas completo y se guarda solo lo que no es de serie
const reloadNow = () => reloadRules(cfg.reload);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function reloadDiff(r) {
    const d = reloadRules(null), out = {};
    for (const k of ['cutPhase', 'cutClosing', 'glider', 'loot']) if (!same(r[k], d[k])) out[k] = r[k];
    for (const g of ['solo', 'duo']) for (const f in d[g]) if (r[g][f] !== d[g][f]) (out[g] ||= {})[f] = r[g][f];
    return Object.keys(out).length ? out : null;
}
function editReload(fn) {
    const r = reloadNow();
    fn(r);
    const d = reloadDiff(reloadRules(r));
    editCfg(() => { if (d) cfg.reload = d; else delete cfg.reload; });
    renderPage();   // (aunque no cambie nada: el campo vuelve a su valor si se ha salido del límite)
}
const at = (o, path) => path.split('.').reduce((q, k) => q?.[k], o);
const mmss = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
function reloadPage() {
    const r = reloadNow(), d = reloadRules(null), st = stormNow(), auto = cutPhaseOf({ cutPhase: null }, st), when = { cutClosing: r.cutClosing }, L = RELOAD_LIMITS;
    const orig = (path) => { const v = at(d, path); return v === undefined || v !== null && typeof v === 'object' ? null : v; };
    const cls = (path) => at(r, path) !== (at(d, path) ?? undefined) && !(at(r, path) == null && at(d, path) == null) ? ' changed' : '';
    const tip = (path, extra = '') => { const v = orig(path); return `title="${extra}${cls(path) && v !== null ? `${extra ? ' · ' : ''}De serie: ${esc(v)}` : ''}"`; };
    const n = (path, label, [min, max], unit = '', extra = '') => `<label class="fld${cls(path)}" ${tip(path, extra)}><span>${label}</span>
        <input type="number" min="${min}" max="${max}" step="1" data-reload="${path}" value="${at(r, path)}">${unit ? `<em>${unit}</em>` : ''}</label>`;
    const opts = (list, v) => list.map(([k, t]) => `<option value="${k}"${String(k) === String(v ?? '') ? ' selected' : ''}>${esc(t)}</option>`).join('');
    const sel = (path, label, list, v) => `<label class="fld${cls(path)}"><span>${label}</span><select data-reload="${path}">${opts(list, v)}</select></label>`;
    const phases = st.map((p, i) => [i, `${phaseName(i, st.length)} · ${mmss(cutTime({ ...when, cutPhase: i }, st))}`]);
    const starts = st.map((p, i) => [i, `${phaseName(i, st.length)} · ${mmss(cutTime({ cutPhase: i }, st))}`]);   // (el botín, desde que empieza la fase)
    const cut = cutPhaseOf(r, st);
    // (una fase elegida que la tormenta ya no tiene se sigue viendo, para poder cambiarla)
    const withPhase = (list, v) => v == null || v < st.length ? list : [...list, [v, `Fase ${v} (no existe)`]];
    const gunRow = (i, slot, type, label) => {
        const g = r.loot[i][slot], p = `loot.${i}.${slot}`;
        return `<div class="fields"><img src="${ITEM_IMG(type)}" alt="">${sel(p + '.rarity', label, [['', type === 'SHOTGUN' ? 'Ninguna' : 'Ninguno'], ...RARITY_KEYS.filter(k => WEAPONS[type].stats[k]).map(k => [k, RARITIES[k].name])], g?.rarity)}
            ${g ? n(p + '.ammo', '', L.loot.ammo, 'balas', 'Balas en total, contando las del cargador') : ''}</div>`;
    };
    const itemRow = (i, k) => {
        const it = r.loot[i].items[k], p = `loot.${i}.items.${k}`;
        return `<div class="fields">${it ? `<img src="${ITEM_IMG(it.key)}" alt="">` : '<i class="no-img"></i>'}${sel(p + '.key', '', [['', k ? 'Nada más' : 'Nada'], ...Object.keys(ITEMS).map(q => [q, ITEMS[q].name])], it?.key)}
            ${it ? n(p + '.count', '', [1, ITEMS[it.key].maxStack || 99], 'uds.') : ''}</div>`;
    };
    return `<div class="el-page items-page reload-page">${NOTE('Reglas del modo Reload: al morir se vuelve a caer del cielo hasta que llega el corte. Los valores de serie se ven al pasar el ratón por un campo cambiado.')}
        <section class="item-card wide"><header><b>Corte y regreso</b><small>Se deja de reaparecer al empezar ${r.cutClosing ? 'a cerrarse ' : ''}«${phaseName(cut, st.length)}», a los ${mmss(cutTime(r, st))}</small>
            <button class="btn sm ghost" id="reload-reset" ${cfg.reload ? '' : 'disabled'} title="Volver a todas las reglas de serie">${ICON('reset')}Restablecer</button></header>
            <div class="fields">${sel('cutPhase', 'Fase del corte', withPhase([['', `Automática: la 50/50 (${phaseName(auto, st.length)} · ${mmss(cutTime({ ...when, cutPhase: null }, st))})`], ...phases.slice(1)], r.cutPhase), r.cutPhase)}
            ${sel('cutClosing', 'Se corta', [['', 'Al empezar la fase'], ['1', 'Al empezar a cerrarse']], r.cutClosing ? '1' : '')}
            ${n('glider', 'El ala se abre sola a', L.glider, 'm', 'Metros sobre el suelo')}</div></section>
        <section class="item-card"><header><b>Solos</b></header><div class="fields">
            ${n('solo.lives', 'Vidas', L.solo.lives, '', 'Veces que se puede reaparecer. También es el máximo que se puede tener')}${n('solo.killLives', 'Vidas por eliminación', L.solo.killLives, '', 'Las que se recuperan con cada baja, sin pasar del máximo')}${n('solo.wait', 'Espera', L.solo.wait, 's')}
            ${n('solo.shield', 'Escudo extra por vida', L.solo.shield, 'pts', 'Por cada vida sin gastar al llegar el corte (100 como mucho)')}
            ${n('solo.minDist', 'Lejos de la muerte', L.solo.minDist, 'm', 'Distancia mínima entre donde muere y donde vuelve')}
            ${n('solo.edge', 'Al borde de la zona', L.solo.edge, 'm', 'Como mucho, si la zona no da para la distancia mínima')}</div></section>
        <section class="item-card"><header><b>Dúos</b></header><div class="fields">
            ${n('duo.wait', 'Espera', L.duo.wait, 's')}${n('duo.mateDist', 'Cerca del compañero', L.duo.mateDist, 'm', 'Distancia máxima al compañero')}</div>
            <h4>Lo que quita el compañero a la espera</h4><div class="fields">
            ${n('duo.knock', 'Derribar', L.duo.knock, 's')}${n('duo.kill', 'Eliminar', L.duo.kill, 's')}${n('duo.wipe', 'Dúo entero', L.duo.wipe, 's', 'Además de lo de la baja')}${n('duo.chest', 'Cofre', L.duo.chest, 's')}</div></section>
        <h4 class="wide">Botín al volver <small>vale el último tramo cuya fase ya ha empezado</small>
            <button class="btn sm" id="reload-loot-add" ${r.loot.length > st.length - 1 ? 'disabled' : ''}>${ICON('plus')}Añadir tramo</button></h4>
        ${r.loot.map((l, i) => `<section class="item-card loot-card"><header>${i ? sel(`loot.${i}.from`, 'Desde', withPhase(starts.filter(([k]) => k > 0 && (k === l.from || !r.loot.some(q => q.from === k))), l.from), l.from) : '<b>Desde el principio</b>'}
            ${i ? `<span class="row-btns"><button class="ib" data-loot-del="${i}" title="Quitar este tramo">${ICON('trash')}</button></span>` : ''}</header>
            <div class="fields">${[['wood', 'madera'], ['stone', 'piedra'], ['metal', 'metal']].map(([k, img]) => n(`loot.${i}.${k}`, `<img src="img/items/${img}.png" alt="${img}">`, L.loot.mat, '', img[0].toUpperCase() + img.slice(1))).join('')}</div>
            ${gunRow(i, 'rifle', 'RIFLE', 'Fusil')}${gunRow(i, 'shotgun', 'SHOTGUN', 'Escopeta')}
            ${Array.from({ length: Math.min(L.loot.items, l.items.length + 1) }, (_, k) => itemRow(i, k)).join('')}</section>`).join('')}</div>`;
}
function setReload(path, value) {
    editReload(r => {
        const ks = path.split('.'), k = ks.pop();
        if (path === 'cutClosing') { r.cutClosing = value === '1'; return; }
        if (path === 'cutPhase') { r.cutPhase = value === '' ? null : +value; return; }
        if (k === 'rarity') {   // (elegir «Ninguno» quita el arma)
            const slot = ks.pop(), l = at(r, ks.join('.'));
            l[slot] = value ? { rarity: value, ammo: l[slot]?.ammo ?? (slot === 'rifle' ? 80 : 20) } : null;
            return;
        }
        if (k === 'key') {
            const i = +ks.pop(), items = at(r, ks.join('.'));
            if (value) items[i] = { key: value, count: items[i]?.count || Math.min(3, ITEMS[value].maxStack || 3) }; else items.splice(i, 1);
            return;
        }
        const v = parseFloat(value);
        if (Number.isFinite(v)) (ks.length ? at(r, ks.join('.')) : r)[k] = v;
    });
}
// Tramo nuevo: copia del último, desde la primera fase libre detrás de él (o la primera libre que haya)
function addLoot() {
    editReload(r => {
        const free = stormNow().map((_, i) => i).filter(i => i && !r.loot.some(l => l.from === i)), last = r.loot[r.loot.length - 1];
        if (!free.length) return;
        const from = free.find(i => i > last.from) ?? free[0];
        r.loot.push({ ...JSON.parse(JSON.stringify(r.loot.filter(l => l.from <= from).pop() || last)), from });
    });
}

// ---------- Áreas de las ciudades (polígonos con nodos sobre el mapa en 2D) ----------
// Los lados son siempre horizontales o verticales (entre lados seguidos, 90° o 180°). Arrastrar un nodo
// mueve la esquina (y con ella los lados que salen de él); arrastrar un lado lo desplaza en paralelo (si
// sigue en línea con el de al lado, sale un escalón). Añadir nodo: en un lado (herramienta, o doble clic);
// quitar nodo: herramienta, doble clic o clic derecho. Rueda o botones para el zoom; arrastrar el fondo
// mueve la vista; pulsar dentro de otra ciudad la elige. Se guardan en config.areas (townAreas.js).
const TOWN_NAMES = Object.keys(SPOT_COORDS).filter(n => CITY_AREAS[n]).sort((a, b) => a.localeCompare(b, 'es'));
let areaSel = TOWN_NAMES[0], areaDrag = null, areaTool = null;
const areaView = { x: 0, y: 0, w: 100 };   // parte del mapa que se ve (unidades; cuadrada)
applyAreaEdits(cfg.areas);
const nodesOf = (n) => cfg.areas?.[n] || defaultArea(n);
const orient = (a, b) => Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]) ? 'h' : 'v';
const aligned = (a, b) => Math.abs(a[0] - b[0]) < 1e-6 || Math.abs(a[1] - b[1]) < 1e-6;
const isRectilinear = (P) => P.every((p, i) => aligned(p, P[(i + 1) % P.length]));
// Quita nodos repetidos seguidos
function dedupe(P) {
    const out = [];
    for (const p of P) if (!out.length || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) > 1e-6) out.push(p);
    while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 1e-6) out.pop();
    return out;
}
// Lados torcidos -> una esquina en L (sin mover los nodos que ya hay). `avoid`: esquina que no vale (la
// del nodo que se acaba de quitar)
function orthogonalize(P, avoid = null) {
    const out = [];
    const n = P.length;
    for (let i = 0; i < n; i++) {
        const a = P[i], b = P[(i + 1) % n];
        out.push(a);
        if (!aligned(a, b)) {
            let c = orient(a, b) === 'h' ? [b[0], a[1]] : [a[0], b[1]];
            if (avoid && Math.hypot(c[0] - avoid[0], c[1] - avoid[1]) < 1e-6) c = c[0] === b[0] && c[1] === a[1] ? [a[0], b[1]] : [b[0], a[1]];
            out.push(c);
        }
    }
    return dedupe(out);
}
function areasPage() {
    const P = nodesOf(areaSel), rect = isRectilinear(P);
    const tool = (id, icon, label, tip) => `<button class="btn sm ${areaTool === id ? 'primary' : 'ghost'}" data-area-tool="${id}" title="${tip}">${ICON(icon)}${label}</button>`;
    return `<div class="storm-wrap areas-wrap"><div class="el-page items-page">${NOTE('Elige una ciudad y ajusta su área sobre el mapa. Los lados van siempre en horizontal o en vertical. Arrastra un nodo para mover la esquina o un lado para desplazarlo (si está en línea con el de al lado, sale un escalón). Añade nodos en un lado y quítalos con las herramientas, con doble clic o con clic derecho. Rueda para el zoom; arrastra el fondo para moverte. La usan la IA (dónde saquea), los cofres y el suelo de las ciudades.')}
        <section class="item-card"><header><b>${esc(areaSel)}</b><small>${cfg.areas?.[areaSel] ? `${P.length} nodos · cambiada` : 'la de serie (un rectángulo)'}</small><span class="grow"></span>
            ${rect ? '' : `<button class="btn sm primary" id="area-square" title="Pone los lados torcidos en horizontal y vertical (añade esquinas)">${ICON('grid')}Escuadrar</button>`}
            ${cfg.areas?.[areaSel] ? `<button class="btn sm ghost" id="area-reset">${ICON('reset')}Restablecer</button>` : ''}</header>
        <div class="town-list">${TOWN_NAMES.map(n => `<button class="chip${n === areaSel ? ' on' : ''}" data-area="${esc(n)}">${esc(n)}${cfg.areas?.[n] ? ' •' : ''}</button>`).join('')}</div></section></div>
        <figure class="storm-map"><canvas id="area-map" width="640" height="640"></canvas><figcaption>
            <span class="row-btns">${tool('add', 'plus', 'Añadir nodo', 'Pulsa en un lado para poner un nodo')}${tool('del', 'trash', 'Quitar nodo', 'Pulsa en un nodo para quitarlo')}</span>
            <span class="row-btns"><button class="btn sm ghost" data-area-zoom="out" title="Alejar">−</button><button class="btn sm ghost" data-area-zoom="in" title="Acercar">+</button><button class="btn sm ghost" data-area-zoom="all" title="Ver todo el mapa">Todo</button></span></figcaption></figure></div>`;
}
function areaClamp() {
    areaView.w = Math.max(6, Math.min(100, areaView.w));
    areaView.x = Math.max(0, Math.min(100 - areaView.w, areaView.x));
    areaView.y = Math.max(0, Math.min(100 - areaView.w, areaView.y));
}
function areaZoomBy(f, cx, cy) {
    if (!f) { areaView.x = areaView.y = 0; areaView.w = 100; }
    else {
        const w = Math.max(6, Math.min(100, areaView.w * f));
        if (cx === 50 && cy === 50) { cx = areaView.x + areaView.w / 2; cy = areaView.y + areaView.w / 2; }
        areaView.x = cx - (cx - areaView.x) * w / areaView.w; areaView.y = cy - (cy - areaView.y) * w / areaView.w; areaView.w = w;
    }
    areaClamp(); drawAreas();
}
function areaFocus() {
    const P = nodesOf(areaSel), xs = P.map(p => p[0]), ys = P.map(p => p[1]);
    const w = Math.max(14, Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 1.8);
    areaView.w = w; areaView.x = (Math.min(...xs) + Math.max(...xs)) / 2 - w / 2; areaView.y = (Math.min(...ys) + Math.max(...ys)) / 2 - w / 2;
    areaClamp();
}
// Cuánto sube un área en la foto: lo que sube el terreno en el centro de su pueblo
const areaLift = (n) => mapHeightAt(SPOT_COORDS[n].x, SPOT_COORDS[n].y) * MAP_LIFT;
function drawAreas() {
    const cv = $('area-map');
    if (!cv) return;
    const g = cv.getContext('2d'), k = cv.width / areaView.w, X = (x) => (x - areaView.x) * k;
    let up = 0;                                           // (cada área sube con el terreno, como la foto)
    const Y = (y) => (y - up - areaView.y) * k;
    drawPhoto(g, -areaView.x * k, -areaView.y * k, 100 * k);
    for (const n of TOWN_NAMES) {
        up = areaLift(n);
        const P = nodesOf(n), on = n === areaSel;
        g.beginPath(); P.forEach(([x, y], i) => i ? g.lineTo(X(x), Y(y)) : g.moveTo(X(x), Y(y))); g.closePath();
        g.fillStyle = on ? 'rgba(255, 122, 26, 0.22)' : 'rgba(255, 255, 255, 0.08)'; g.fill();
        g.lineWidth = on ? 2.5 : 1.2; g.strokeStyle = on ? '#ff7a1a' : 'rgba(255, 255, 255, 0.55)'; g.setLineDash(cfg.areas?.[n] ? [] : [5, 4]); g.stroke(); g.setLineDash([]);
        if (!on) {
            const c = SPOT_COORDS[n];
            g.font = '600 10px Inter, system-ui, sans-serif'; g.textAlign = 'center'; g.fillStyle = 'rgba(255,255,255,0.85)';
            g.fillText(n, X(c.x), Y(c.y));
        }
    }
    up = areaLift(areaSel);
    const P = nodesOf(areaSel);
    if (areaDrag?.edge != null) {   // lado que se arrastra, resaltado
        const a = P[areaDrag.edge], b = P[(areaDrag.edge + 1) % P.length];
        g.beginPath(); g.moveTo(X(a[0]), Y(a[1])); g.lineTo(X(b[0]), Y(b[1])); g.lineWidth = 5; g.strokeStyle = '#ffd166'; g.stroke();
    }
    P.forEach(([x, y], i) => {
        const straight = orient(P[(i - 1 + P.length) % P.length], P[i]) === orient(P[i], P[(i + 1) % P.length]);
        g.beginPath();
        if (straight) g.arc(X(x), Y(y), 4.5, 0, Math.PI * 2); else g.rect(X(x) - 5, Y(y) - 5, 10, 10);   // ■ esquina (90°), ● en línea (180°)
        g.fillStyle = areaTool === 'del' ? '#ffd0d0' : '#fff'; g.fill(); g.lineWidth = 2; g.strokeStyle = areaTool === 'del' ? '#e5484d' : '#ff7a1a'; g.stroke();
    });
    const scale = cv.width / areaView.w;   // escala: 1 unidad = 8 m
    const m = [10, 20, 50, 100, 200, 400].find(v => v / S * scale > 50) || 400;
    g.fillStyle = 'rgba(15,18,26,0.75)'; g.fillRect(8, cv.height - 26, m / S * scale + 50, 18);
    g.fillStyle = '#fff'; g.fillRect(12, cv.height - 18, m / S * scale, 3);
    g.font = '600 10px Inter, system-ui, sans-serif'; g.textAlign = 'left'; g.fillText(`${m} m`, m / S * scale + 18, cv.height - 13);
}
// Punto del suelo bajo el ratón, a la altura del área seleccionada
const areaPt = (e) => { const cv = $('area-map'), r = cv.getBoundingClientRect(); return [areaView.x + (e.clientX - r.left) / r.width * areaView.w, areaView.y + (e.clientY - r.top) / r.height * areaView.w + areaLift(areaSel), areaView.w / r.width]; };
function nearNode(x, y, px) { const P = nodesOf(areaSel); let best = -1, bd = 9 * px; P.forEach(([a, b], i) => { const d = Math.hypot(a - x, b - y); if (d < bd) { bd = d; best = i; } }); return best; }
function nearEdge(x, y, px) {
    const P = nodesOf(areaSel); let best = -1, bd = 8 * px, at = null;
    for (let i = 0; i < P.length; i++) {
        const [ax, ay] = P[i], [bx, by] = P[(i + 1) % P.length], dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
        const t = l2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2)) : 0, d = Math.hypot(x - ax - dx * t, y - ay - dy * t);
        if (d < bd) { bd = d; best = i; at = [ax + dx * t, ay + dy * t]; }
    }
    return best < 0 ? -1 : Object.assign([best], { at });
}
function editArea(fn) { editCfg(() => { cfg.areas ||= {}; cfg.areas[areaSel] = nodesOf(areaSel).map(p => p.slice()); fn(cfg.areas[areaSel]); }); applyAreaEdits(cfg.areas); }
const r2 = (v) => Math.round(Math.max(0, Math.min(100, v)) * 100) / 100;
function delNode(i) {
    editArea(P => {
        if (P.length <= 4) return;
        const [gone] = P.splice(i, 1);
        const Q = orthogonalize(P, gone);
        if (Q.length >= 4) P.splice(0, P.length, ...Q); else P.splice(i, 0, gone);
    });
}
function addNode(hit) {
    const [j] = hit, at = hit.at;
    editArea(P => {
        const a = P[j], b = P[(j + 1) % P.length], h = orient(a, b) === 'h';
        P.splice(j + 1, 0, h ? [r2(at[0]), a[1]] : [a[0], r2(at[1])]);   // (sobre el lado: queda en línea, 180°)
    });
}
// Mover la esquina i a (x, y) partiendo de base: los vecinos siguen al nodo para que sus lados sigan
// rectos; si un vecino está en línea con su otro lado, ese eje no se mueve
function moveNode(base, i, x, y) {
    const n = base.length, P = base.map(p => p.slice()), prev = (i - 1 + n) % n, next = (i + 1) % n;
    const straight = (j) => orient(base[(j - 1 + n) % n], base[j]) === orient(base[j], base[(j + 1) % n]);
    const links = [[prev, orient(base[prev], base[i])], [next, orient(base[i], base[next])]];
    for (const [j, o] of links) if (straight(j) && j !== i) { if (o === 'h') y = base[i][1]; else x = base[i][0]; }
    P[i] = [r2(x), r2(y)];
    for (const [j, o] of links) { if (o === 'h') P[j][1] = P[i][1]; else P[j][0] = P[i][0]; }
    return P;
}
$('sheet-body').addEventListener('pointerdown', (e) => {
    if (e.target.id !== 'area-map' || e.button !== 0) return;
    const [x, y, px] = areaPt(e), i = nearNode(x, y, px);
    if (areaTool === 'del') { if (i >= 0) delNode(i); return; }
    if (areaTool === 'add') { const hit = nearEdge(x, y, px); if (hit !== -1) addNode(hit); return; }
    const before = JSON.parse(JSON.stringify(cfg));
    e.target.setPointerCapture(e.pointerId);
    if (i >= 0) { areaDrag = { i, before, base: nodesOf(areaSel).map(p => p.slice()) }; return; }
    const hit = nearEdge(x, y, px);
    if (hit !== -1) {
        // Lado: si un extremo sigue en línea con el lado de al lado, se duplica (el escalón)
        let base = nodesOf(areaSel).map(p => p.slice()), a = hit[0];
        const n0 = base.length, o = orient(base[a], base[(a + 1) % n0]);
        if (orient(base[(a - 1 + n0) % n0], base[a]) === o) { base.splice(a, 0, base[a].slice()); a++; }
        const b = (a + 1) % base.length;
        if (orient(base[b], base[(b + 1) % base.length]) === o) base.splice(b + 1, 0, base[b].slice());
        areaDrag = { edge: a, o, x0: x, y0: y, before, base };
        return;
    }
    areaDrag = { pan: true, cx: e.clientX, cy: e.clientY, vx: areaView.x, vy: areaView.y, moved: false, x, y };
});
$('sheet-body').addEventListener('pointermove', (e) => {
    if (!areaDrag || e.target.id !== 'area-map') return;
    if (areaDrag.pan) {
        const r = e.target.getBoundingClientRect(), f = areaView.w / r.width;
        if (Math.hypot(e.clientX - areaDrag.cx, e.clientY - areaDrag.cy) > 4) areaDrag.moved = true;
        areaView.x = areaDrag.vx - (e.clientX - areaDrag.cx) * f; areaView.y = areaDrag.vy - (e.clientY - areaDrag.cy) * f;
        areaClamp(); drawAreas(); return;
    }
    const [x, y] = areaPt(e);
    cfg.areas ||= {};
    if (areaDrag.edge != null) {
        const P = areaDrag.base.map(p => p.slice()), a = areaDrag.edge, b = (a + 1) % P.length;
        if (areaDrag.o === 'h') { const v = r2(P[a][1] + y - areaDrag.y0); P[a][1] = P[b][1] = v; }
        else { const v = r2(P[a][0] + x - areaDrag.x0); P[a][0] = P[b][0] = v; }
        cfg.areas[areaSel] = P;
    } else cfg.areas[areaSel] = moveNode(areaDrag.base, areaDrag.i, x, y);
    drawAreas();
});
$('sheet-body').addEventListener('pointerup', (e) => {
    if (!areaDrag) return;
    const d = areaDrag;
    areaDrag = null;
    if (d.pan) {
        if (!d.moved) { const other = TOWN_NAMES.find(n => n !== areaSel && inPoly(nodesOf(n), d.x, d.y - areaLift(areaSel) + areaLift(n))); if (other) { areaSel = other; renderPage(); } }
        return;
    }
    if (cfg.areas?.[areaSel]) cfg.areas[areaSel] = dedupe(cfg.areas[areaSel]);
    if (JSON.stringify(d.before) !== JSON.stringify(cfg)) { pushUndo({ config: d.before }); applyAreaEdits(cfg.areas); saveSoon(); renderPage(); }
    else drawAreas();
});
$('sheet-body').addEventListener('wheel', (e) => {
    if (e.target.id !== 'area-map') return;
    e.preventDefault();
    const [x, y] = areaPt(e);
    areaZoomBy(e.deltaY > 0 ? 1.2 : 1 / 1.2, x, y - areaLift(areaSel));
}, { passive: false });
$('sheet-body').addEventListener('dblclick', (e) => {
    if (e.target.id !== 'area-map' || areaTool) return;
    const [x, y, px] = areaPt(e), i = nearNode(x, y, px);
    if (i >= 0) { delNode(i); return; }
    const hit = nearEdge(x, y, px);
    if (hit !== -1) addNode(hit);
});
$('sheet-body').addEventListener('contextmenu', (e) => {
    if (e.target.id !== 'area-map') return;
    e.preventDefault();
    const [x, y, px] = areaPt(e), i = nearNode(x, y, px);
    if (i >= 0) delNode(i);
});

// ---------- Tamaño del panel de abajo ----------
// Se arrastra el asa de arriba: entre SHEET_MIN px y el 85% del alto de la ventana; se recuerda
const SHEET_MIN = 130, sheetMax = () => Math.round(innerHeight * 0.85) - 70;
let sheetH = +localStorage.getItem('stf_editor_panel_alto') || 0;   // 0: el de siempre (según lo que tenga dentro)
function setSheetH(h) {
    sheetH = h ? Math.round(Math.max(SHEET_MIN, Math.min(sheetMax(), h))) : 0;
    $('sheet').style.height = sheetH ? sheetH + 'px' : '';
    $('sheet').style.maxHeight = sheetH ? 'none' : '';
    if (sheetH) localStorage.setItem('stf_editor_panel_alto', sheetH); else localStorage.removeItem('stf_editor_panel_alto');
}
setSheetH(sheetH);
$('sheet-grip').addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const grip = e.currentTarget, y0 = e.clientY, h0 = $('sheet').getBoundingClientRect().height;
    grip.setPointerCapture(e.pointerId);
    grip.classList.add('on');
    const move = (ev) => setSheetH(h0 + (y0 - ev.clientY));
    const up = () => { grip.classList.remove('on'); grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up); };
    grip.addEventListener('pointermove', move);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', up);
});
$('sheet-grip').addEventListener('dblclick', () => setSheetH(0));
addEventListener('resize', () => { if (sheetH) setSheetH(sheetH); });

// ---------- Miniaturas 3D de las tarjetas ----------
// Cada elemento se monta solo (Towns3D.elementGroup, con los mismos modelos que el mapa) en una escena
// aparte y se fotografía en perspectiva; se hacen de una en una, sin parar el editor, y se guardan.
const TW = 176, TH = 132;
const thumbs = new Map(), thumbQueue = [];
// (cuando acaben de cargar los modelos de los packs, las miniaturas se rehacen con ellos)
preloadModels().then((m) => { if (m?.size) { thumbs.clear(); fillThumbs(); } });
const thumbR = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
thumbR.setPixelRatio(1);
thumbR.setSize(TW, TH);
thumbR.outputColorSpace = renderer.outputColorSpace;
thumbR.toneMapping = renderer.toneMapping;
thumbR.toneMappingExposure = renderer.toneMappingExposure;
const thumbScene = new THREE.Scene();
thumbScene.add(new THREE.HemisphereLight('#ffffff', '#8d8270', 1.5));
const thumbSun = new THREE.DirectionalLight('#fff4e0', 2.4);
thumbSun.position.set(-4, 7, 5);
thumbScene.add(thumbSun);
const thumbCam = new THREE.PerspectiveCamera(28, TW / TH, 0.1, 3000);
function makeThumb(e, only) {
    const g = elementGroup(e, only);
    const P = only ? elementParts(e) : null, box = new THREE.Box3(), v = new THREE.Vector3();
    for (const [, it] of e.items) {
        if (P && !only.has(P.of.get(it)?.id)) continue;
        const r = Math.max(it[3], it[5]) * 0.5;
        box.expandByPoint(v.set(it[0] - r, it[1], it[2] - r));
        box.expandByPoint(v.set(it[0] + r, it[1] + it[4], it[2] + r));
    }
    thumbScene.add(g);
    const c = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
    const r = Math.max(0.5, Math.hypot(size.x, size.y, size.z) / 2);
    let dist = r / Math.sin(THREE.MathUtils.degToRad(thumbCam.fov / 2)) * 0.78;
    thumbCam.position.copy(c).add(new THREE.Vector3(0.78, 0.62, 1).normalize().multiplyScalar(dist));
    const dir = new THREE.Vector3(0.78, 0.62, 1).normalize();
    // Ajuste fino: que las esquinas de la caja llenen el 85% de la foto (los objetos altos y finos no se cortan)
    for (let k = 0; k < 2; k++) {
        thumbCam.position.copy(c).addScaledVector(dir, dist);
        thumbCam.near = dist / 50; thumbCam.far = dist * 4;
        thumbCam.updateProjectionMatrix();
        thumbCam.lookAt(c);
        thumbCam.updateMatrixWorld();
        let ext = 0;
        for (let n = 0; n < 8; n++) {
            v.set(n & 1 ? box.max.x : box.min.x, n & 2 ? box.max.y : box.min.y, n & 4 ? box.max.z : box.min.z).project(thumbCam);
            ext = Math.max(ext, Math.abs(v.x), Math.abs(v.y));
        }
        dist *= ext / 0.85;
    }
    thumbCam.position.copy(c).addScaledVector(dir, dist);
    thumbCam.near = dist / 50; thumbCam.far = dist * 4;
    thumbCam.updateProjectionMatrix();
    thumbCam.lookAt(c);
    thumbR.render(thumbScene, thumbCam);
    const url = thumbR.domElement.toDataURL('image/png');
    thumbScene.remove(g);
    g.traverse(o => { if (o.isInstancedMesh) o.dispose(); });
    return url;
}
// Rellena las miniaturas que se ven en el panel (las que faltan, de una en una)
let thumbBusy = false;
function fillThumbs() {
    for (const img of document.querySelectorAll('#sheet-body img[data-thumb]')) {
        const url = thumbs.get(img.dataset.thumb + '|' + (img.dataset.only || ''));
        if (url) img.src = url; else thumbQueue.push(img);
    }
    if (!thumbBusy) nextThumb();
}
function nextThumb() {
    const img = thumbQueue.shift();
    if (!img) { thumbBusy = false; return; }
    thumbBusy = true;
    const key = img.dataset.thumb + '|' + (img.dataset.only || '');
    if (!thumbs.has(key) && img.isConnected) {
        const e = towns._orig.byId.get(img.dataset.thumb);
        if (e) try { thumbs.set(key, makeThumb(e, img.dataset.only ? new Set(img.dataset.only.split(',')) : null)); } catch (err) { console.warn('[Editor] Miniatura:', err); thumbs.set(key, ''); }
    }
    for (const im of document.querySelectorAll(`#sheet-body img[data-thumb="${img.dataset.thumb}"]`)) {
        const u = thumbs.get(im.dataset.thumb + '|' + (im.dataset.only || ''));
        if (u) im.src = u;
    }
    setTimeout(nextThumb, 0);
}
const thumbImg = (id, only = null) => `<img class="thumb" data-thumb="${id}"${only ? ` data-only="${only.join(',')}"` : ''} alt="">`;

// ---------- Piezas ----------
// Cada edificio es una carpeta con sus partes (Towns3D.elementParts): paredes, suelos y escaleras (de 4 en 4 m,
// giran de 90 en 90° dentro de su casilla), tejados, vallas y objetos (libres). Con Shift se eligen varias
// para hacer un prefabricado propio.
const plabel = (p) => p.label === p.kind ? EL_NAMES[p.kind] || p.kind : p.label;
function partInfo(s) {
    const info = elInfo(s.id);
    if (!info) return null;
    const part = elementParts(info.e).byId.get(s.pid);
    if (!part) return null;
    const holder = info.add != null ? els.add[info.add] : els.edits[s.id];
    const ed = holder?.parts?.[s.pid];
    if (ed?.del || (info.add != null && els.add[info.add].only && !els.add[info.add].only.includes(s.pid))) return null;
    return { info, part, t: ed?.t || [0, 0, 0, 0] };
}
function partHolder(info) {
    if (info.add != null) return els.add[info.add];
    els.edits[info.id] ||= {};
    return els.edits[info.id];
}
function setPartT(ps, t) {
    const h = partHolder(ps.info);
    h.parts ||= {};
    if (t.every(v => Math.abs(v) < 1e-6)) delete h.parts[ps.part.id]; else h.parts[ps.part.id] = { t };
    if (!Object.keys(h.parts).length) delete h.parts;
    if (ps.info.add == null && !h.t && !h.parts && !h.del) delete els.edits[ps.info.id];
}
// Punto de giro de la pieza en el mundo (donde va el gizmo)
function partPivot(ps) {
    const X = elementTransform(ps.info.e, ps.info.t);
    const [x, z] = X.w(ps.part.px + ps.t[0], ps.part.pz + ps.t[2]);
    return new THREE.Vector3(x, ps.part.y + ps.t[1] + ps.info.t[1] + (ps.part.grid ? 0 : 0.2), z);
}
// Desplazamiento en el mundo -> en el sistema del edificio original (si el edificio está girado)
function toSource(ps, off) {
    const a = ps.info.t[3] || 0, c = Math.cos(a), s = Math.sin(a);
    return [off.x * c - off.z * s, off.y, off.x * s + off.z * c];
}
function movePart(ps, off) {
    const [dx, dy, dz] = toSource(ps, off);
    editEls(() => setPartT(ps, [ps.t[0] + dx, ps.t[1] + dy, ps.t[2] + dz, ps.t[3]]));
}
function rotatePart(sign) {
    const ps = partSel.length === 1 && partInfo(partSel[0]);
    if (!ps) return;
    editEls(() => setPartT(ps, [ps.t[0], ps.t[1], ps.t[2], ps.t[3] + sign * (ps.part.grid ? Math.PI / 2 : Math.PI / 12)]));
}
function deleteParts() {
    const list = partSel.map(partInfo).filter(Boolean);
    if (!list.length) return;
    editEls(() => {
        const drop = new Set();
        for (const ps of list) {
            const h = partHolder(ps.info);
            if (ps.info.add != null && h.only) { h.only = h.only.filter(p => p !== ps.part.id); if (!h.only.length) drop.add(ps.info.add); continue; }
            h.parts ||= {};
            h.parts[ps.part.id] = { del: 1 };
        }
        els.add = els.add.filter((_, i) => !drop.has(i));
        partSel = [];
    });
}
function duplicatePart() {
    const ps = partSel.length === 1 && partInfo(partSel[0]);
    if (!ps) return;
    const src = ps.info.add != null ? els.add[ps.info.add].src : ps.info.id, t = ps.info.t, off = TILE_M;
    editEls(() => {
        els.add.push({ src, t: [t[0] + off, t[1], t[2] + off, t[3]], only: [ps.part.id], parts: { [ps.part.id]: { t: ps.t.slice() } } });
        partSel = [{ id: 'add:' + (els.add.length - 1), pid: ps.part.id }];
    });
}
// Prefabricado propio con las piezas elegidas (de un mismo edificio)
function makePrefab() {
    const list = partSel.map(partInfo).filter(Boolean);
    if (!list.length) return;
    const info = list[0].info, src = info.add != null ? els.add[info.add].src : info.id;
    const parts = {};
    for (const ps of list) if (ps.t.some(v => Math.abs(v) > 1e-6)) parts[ps.part.id] = { t: ps.t.slice() };
    const n = els.prefabs.filter(p => p.src === src).length + 1;
    editEls(() => els.prefabs.push({ name: `${elName(info.e)} a piezas${n > 1 ? ' ' + n : ''}`, src, only: list.map(ps => ps.part.id), parts }));
    status(`Prefabricado creado: está en Elementos › Prefabricados › Mis prefabricados.`);
}
function partBounds(sels) {
    const box = new THREE.Box3(), v = new THREE.Vector3(), want = new Set(sels.map(s => s.id + '|' + s.pid));
    for (const l of towns.kit.items.values()) for (const it of l) if (it.el && want.has(it.el + '|' + it.part)) {
        const r = Math.max(it[3], it[5]) * 0.5;
        box.expandByPoint(v.set(it[0] - r, it[1], it[2] - r));
        box.expandByPoint(v.set(it[0] + r, it[1] + it[4], it[2] + r));
    }
    return box;
}
function drawPartSel() {
    partSel = partSel.filter(s => partInfo(s));
    selBox.visible = false;
    if (!partSel.length) { if (egizmo.object === eObj) egizmo.detach(); return; }
    selBox.box.copy(partBounds(partSel));
    selBox.visible = !selBox.box.isEmpty();
    const ps = partSel.length === 1 && partInfo(partSel[0]);
    if (ps) { if (!eDrag) eObj.position.copy(partPivot(ps)); if (egizmo.object !== eObj) egizmo.attach(eObj); }
    else if (egizmo.object === eObj) egizmo.detach();
}
function partClick(e) {
    const p = pickElement(e.clientX, e.clientY);
    const s = p && p.part ? { id: p.id, pid: p.part } : null;
    if (e.shiftKey && s) {
        const i = partSel.findIndex(q => q.id === s.id && q.pid === s.pid);
        if (i >= 0) partSel.splice(i, 1);
        else if (partSel.length && partSel[0].id !== s.id) { partSel = [s]; status('Solo se pueden juntar piezas del mismo edificio.'); }
        else partSel.push(s);
    } else partSel = s ? [s] : [];
    drawPartSel();
    renderPage();
}
function piecesPage() {
    const list = elMatches(towns.elements.filter(e => e.grid || e.items.length > 6));
    return `<div class="el-page">${elToolbar()}${NOTE('Abre un edificio para ver sus piezas, o pulsa cualquier pieza del mapa: paredes, suelos y escaleras se mueven de 4 en 4 m y giran de 90 en 90°; tejados, vallas y objetos, libres. Con <kbd>Shift</kbd> eliges varias para hacer un prefabricado.')}
        <div class="cards">${list.map(e => `<div class="card"><button data-parts="${e.id}">${thumbImg(e.id)}<span><b>${elName(e)}</b><small>${e.town || ''} · ${elementParts(e).list.length} piezas</small></span></button>
        <button class="icon-btn sm" data-locate="${e.id}" title="Ver en el mapa">${ICON('locate')}</button></div>`).join('') || '<p class="empty">No hay nada con ese filtro.</p>'}</div></div>`;
}
function partsOfPage() {
    const info = elInfo(partsEl) || { id: partsEl, e: towns._orig.byId.get(partsEl), t: [0, 0, 0, 0] };
    if (!info.e) return '<p class="empty">Ese edificio ya no está.</p>';
    const P = elementParts(info.e), groups = new Map(), on = new Set(partSel.filter(s => s.id === info.id).map(s => s.pid));
    for (const part of P.list) {
        if (!partInfo({ id: info.id, pid: part.id })) continue;
        if (!groups.has(plabel(part))) groups.set(plabel(part), []);
        groups.get(plabel(part)).push(part);
    }
    const sel = partSel.length;
    return `<div class="el-page"><div class="el-tools">
        <button class="btn sm" data-locate="${info.id}">${ICON('locate')}Ver en el mapa</button>
        <button class="btn sm primary" id="pf-make" ${sel ? '' : 'disabled'}>${ICON('pieces')}Crear prefabricado${sel ? ` (${sel})` : ''}</button></div>
        ${NOTE('Pulsa una pieza para elegirla (<kbd>Shift</kbd> para añadir más). Luego muévela con las flechas, gírala, cópiala o quítala.')}
        ${[...groups].map(([label, parts]) => `<h4>${label} <small>${parts.length}</small></h4><div class="chips">${parts.map((p, n) =>
            `<button class="chip${on.has(p.id) ? ' on' : ''}" data-part="${info.id}|${p.id}">${p.grid ? `${label} ${n + 1}<small>planta ${p.lvl}</small>` : `${p.kind === 'object' ? label + ' ' + (n + 1) : label}`}</button>`).join('')}</div>`).join('')}</div>`;
}

// ---------- Cofres ----------
// chests = { pueblo: { n: cofres por partida, spots: [[x, y, z, giro]] } }. Sin spots, salen en los sitios
// de siempre (Towns3D: pegados a las paredes de dentro de las casas) y el juego elige n bien repartidos.
let chests = JSON.parse(JSON.stringify(info.edits?.chests || {}));
let chestTown = TOWNS[0], chestIdx = null, addingChest = false;
const snapChests = () => JSON.parse(JSON.stringify(chests));
const defaultCount = (t) => CITY_AREAS[t]?.chests || 5;
function inSpot(t, x, y) {
    const co = SPOT_COORDS[t], k = POI_VISUAL_SCALE || 1;
    return co && isWithinSpotArea(co.x + (x - co.x) / k, co.y + (y - co.y) / k, t);
}
function chestSpotsOf(t) {
    if (chests[t]?.spots) return chests[t].spots;
    const out = [];
    for (const r of towns.indoor) for (const s of r.slots || []) if (r.nav?.doors?.length && inSpot(t, s.x, s.y)) out.push([s.x, s.y, s.z, s.rot]);
    return out;
}
const chestSel = () => tool === 'chest' && chestIdx != null && chests[chestTown]?.spots?.[chestIdx] ? { c: chests[chestTown].spots[chestIdx] } : null;
function ownChests() { chests[chestTown] ||= {}; if (!chests[chestTown].spots) chests[chestTown].spots = chestSpotsOf(chestTown).map(s => s.slice()); return chests[chestTown].spots; }
function editChests(fn) { const snap = snapChests(); fn(); pushUndo({ chests: snap }); saveSoon(); drawChests(); renderPage(); }
const chestGroup = new THREE.Group();
scene.add(chestGroup);
const chestGeo = new THREE.BoxGeometry(1.4, 0.9, 0.9), chestMats = ['#f5b83d', '#ff7a1a'].map(color => new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.9 }));   // (se ven a través de las paredes)
function drawChests() {
    for (const c of [...chestGroup.children]) chestGroup.remove(c);
    if (tool !== 'chest') { if (egizmo.object === eObj && !elInfo(elSel)) egizmo.detach(); return; }
    chestSpotsOf(chestTown).forEach((s, i) => {
        const m = new THREE.Mesh(chestGeo, chestMats[i === chestIdx ? 1 : 0]);
        m.position.set(toWorldX(s[0]), s[2] + 0.45, toWorldZ(s[1]));
        m.rotation.y = s[3] || 0;
        m.userData.chest = i;
        m.renderOrder = 12;
        chestGroup.add(m);
    });
    const s = chestSel();
    if (s) { if (!eDrag) eObj.position.set(toWorldX(s.c[0]), s.c[2], toWorldZ(s.c[1])); if (egizmo.object !== eObj) egizmo.attach(eObj); }
    else if (egizmo.object === eObj) egizmo.detach();
}
function pickChest(cx, cy) {
    elRay.setFromCamera(new THREE.Vector2(cx / innerWidth * 2 - 1, -(cy / innerHeight) * 2 + 1), camera);
    const h = elRay.intersectObject(chestGroup, true)[0];
    return h ? h.object.userData.chest : null;
}
function rotateChest(sign) { const s = chestSel(); if (s) editChests(() => { s.c[3] = (s.c[3] || 0) + sign * Math.PI / 2; }); }
function deleteChest() { if (chestSel()) editChests(() => { ownChests().splice(chestIdx, 1); chestIdx = null; }); }
function chestClick(e) {
    const i = pickChest(e.clientX, e.clientY);
    if (i != null && !addingChest) { ownChests(); chestIdx = i; drawChests(); renderPage(); return; }
    if (addingChest && hit) {
        const p = pickElement(e.clientX, e.clientY);   // (encima de lo que haya: un suelo de una casa, una plaza...)
        const z = p ? p.point.y : groundAt(hit.mx, hit.my);
        editChests(() => { const l = ownChests(); l.push([hit.mx, hit.my, z, 0]); chestIdx = l.length - 1; });
        return;
    }
    chestIdx = null;
    drawChests();
    renderPage();
}
function chestsPage() {
    const n = chests[chestTown]?.n ?? defaultCount(chestTown), spots = chestSpotsOf(chestTown), custom = !!chests[chestTown]?.spots;
    return `<div class="opts"><label>Pueblo<select id="chest-town">${TOWNS.map(t => `<option${t === chestTown ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
        <label>Cofres por partida <output>${n}</output><input type="range" id="chest-n" min="0" max="150" step="1" value="${n}"></label>
        <p>${spots.length} sitios ${custom ? 'puestos a mano' : 'de siempre'}. En cada partida salen ${Math.min(n, spots.length) || 0}${n > spots.length ? ` (y ${n - spots.length} fuera, junto a los edificios)` : ''}, bien repartidos.</p></div>
        <div class="tiles">${[
        { water: 'chest-add', icon: 'chest', label: 'Añadir cofre', on: addingChest, title: 'Clic en el mapa para poner un sitio de cofre' },
        { water: 'chest-see', icon: 'locate', label: 'Ver el pueblo' },
        { water: 'chest-reset', icon: 'reset', label: 'Como al principio', off: !chests[chestTown], danger: true },
    ].map(tileHTML).join('')}</div>
        ${NOTE('Pulsa un cofre para moverlo con las flechas, girarlo o quitarlo. Los cofres se ven solo en esta página.')}`;
}

applyEls(false);   // (los pueblos, ya con los cambios del borrador y con cada pieza marcada con su elemento)

// ---------- Menú y panel de abajo ----------
// Cada página: título, padre (para «Atrás»), y casillas (go: otra página; tool: herramienta; toggle) o
// una función que pinta su contenido. Las que aún no están hechas salen desactivadas.
const SOON = 'Próximamente';
const NOTE = (t) => `<p class="note">${ICON('info')}<span>${t}</span></p>`;
const STIR = 99;   // (Remover: no es una textura)
const TEXTURES = [
    [1, 'Hierba', TERRAIN_LAYERS.textures.grass], [2, 'Roca', TERRAIN_LAYERS.textures.rock], [3, 'Nieve', TERRAIN_LAYERS.textures.snow],
    [4, 'Arena', TERRAIN_LAYERS.textures.sand], [5, 'Tierra', TERRAIN_LAYERS.textures.dirt],
    [6, 'Grava', TERRAIN_LAYERS.textures.gravel], [7, 'Fondo', TERRAIN_LAYERS.textures.ground], [8, 'Adoquines', TERRAIN_LAYERS.textures.paving],
    [9, 'Asfalto', TERRAIN_LAYERS.textures.asphalt], [10, 'Ladrillos', TERRAIN_LAYERS.textures.bricks],
    [STIR, 'Remover', null, 'stir'], [0, 'Quitar pintura', null],
];
const TOOL_NAMES = { pick: 'Seleccionar', part: 'Piezas', element: 'Elementos', chest: 'Cofres', river: 'Río', lake: 'Lago', raise: 'Subir', lower: 'Bajar', flatten: 'Aplanar', smooth: 'Suavizar', paint: 'Pintar', place: 'Poner', erase: 'Borrar', select: 'Mover' };
const PAGES = {
    terrain: { title: 'Terreno', tiles: [
        { go: 'water', icon: 'water', label: 'Agua' },
        { go: 'paint', icon: 'paint', label: 'Pintar' },
        { go: 'relief', icon: 'relief', label: 'Relieve' },
        { toggle: 'grid', icon: 'grid', label: 'Cuadrícula', sub: 'G' },
    ] },
    water: { title: 'Agua', parent: 'terrain', tiles: [
        { go: 'river', icon: 'river', label: 'Río' },
        { go: 'lake', icon: 'lake', label: 'Lago' },
        { go: 'sea', icon: 'sea', label: 'Nivel del mar' },
    ] },
    sea: { title: 'Nivel del mar', parent: 'water', render: seaPage },
    river: { title: 'Río', parent: 'water', render: () => bodyPage('river'), tool: 'river' },
    lake: { title: 'Lago', parent: 'water', render: () => bodyPage('lake'), tool: 'lake' },
    paint: { title: 'Pintar', parent: 'terrain', render: paintPage, tool: 'paint' },
    relief: { title: 'Relieve', parent: 'terrain', render: reliefPage, tool: 'raise' },
    elements: { title: 'Elementos', tiles: [
        { go: 'prefabs', icon: 'prefab', label: 'Prefabricados' },
        { go: 'pieces', icon: 'pieces', label: 'Piezas' },
        { go: 'extras', icon: 'folder', label: 'Extras' },
        { go: 'chests', icon: 'chest', label: 'Cofres' },
    ] },
    prefabs: { title: 'Prefabricados', parent: 'elements', render: prefabPage, tool: 'element' },
    pieces: { title: 'Piezas', parent: 'elements', render: piecesPage, tool: 'part' },
    partsOf: { get title() { const e = towns._orig.byId.get(partsEl) || elInfo(partsEl)?.e; return e ? elName(e) : 'Piezas'; }, parent: 'pieces', render: partsOfPage, tool: 'part' },
    extras: { title: 'Extras', parent: 'elements', render: extrasPage },
    folder: { get title() { return elFolder === 'other' ? 'Construcciones' : EL_FOLDERS.find(f => f[0] === elFolder)?.[1] || 'Extras'; }, parent: 'extras', render: folderPage, tool: 'element' },
    chests: { title: 'Cofres', parent: 'elements', render: chestsPage, tool: 'chest' },
    nature: { title: 'Árboles y rocas', parent: 'extras', render: naturePage, tool: 'place' },
    items: { title: 'Items', tiles: [
        { go: 'weapons', icon: 'items', label: 'Armas' },
        { go: 'heals', icon: 'plus', label: 'Curas y objetos' },
        { go: 'odds', icon: 'chart', label: 'Probabilidades' },
        { icon: 'plus', label: 'Crear', soon: true },
    ] },
    weapons: { title: 'Armas', parent: 'items', render: weaponsPage },
    heals: { title: 'Curas y objetos', parent: 'items', render: healsPage },
    odds: { title: 'Probabilidades', parent: 'items', render: oddsPage },
    config: { title: 'Ajustes', tiles: [
        { go: 'storm', icon: 'storm', label: 'Tormenta' },
        { go: 'surge', icon: 'chart', label: 'Storm Surge' },
        { go: 'reload', icon: 'reset', label: 'Reload' },
        { go: 'areas', icon: 'storm', label: 'Áreas de ciudades' },
    ] },
    storm: { title: 'Tormenta', parent: 'config', render: stormPage },
    surge: { title: 'Storm Surge', parent: 'config', render: surgePage },
    reload: { title: 'Reload', parent: 'config', render: reloadPage },
    areas: { title: 'Áreas de ciudades', parent: 'config', render: areasPage },
};
let page = null;   // página abierta (null = panel cerrado)

const tileHTML = (t) => `<button class="tile${(t.toggle === 'grid' && gridOn) || (t.tool && t.tool === tool) || t.on ? ' on' : ''}${t.danger ? ' danger' : ''}"
    ${t.go ? `data-go="${t.go}"` : ''} ${t.toggle ? `data-toggle="${t.toggle}"` : ''} ${t.tool ? `data-tool="${t.tool}"` : ''}
    ${t.type ? `data-type="${t.type}"` : ''} ${t.water ? `data-water="${t.water}"` : ''} ${t.title ? `title="${t.title}"` : ''}
    ${t.soon ? `disabled title="${SOON}"` : t.off ? 'disabled' : ''}>${ICON(t.icon)}${t.label}${t.soon ? '<em>Pronto</em>' : t.sub ? `<small>${t.sub}</small>` : ''}</button>`;
const slider = (key, label, min, max, step, unit = '') => `<label>${label} <output>${set[key]}${unit}</output>
    <input type="range" data-set="${key}" data-unit="${unit}" min="${min}" max="${max}" step="${step}" value="${set[key]}"></label>`;

function reliefPage() {
    return `<div class="tiles">${[['raise', 'raise', 'Subir', '1'], ['lower', 'lower', 'Bajar', '2'], ['flatten', 'flatten', 'Aplanar', '3'], ['smooth', 'smooth', 'Suavizar', '4']]
        .map(([t, icon, label, key]) => tileHTML({ tool: t, icon, label, sub: key })).join('')}</div>
        <div class="opts">${slider('radius', 'Tamaño del pincel', 4, 80, 1, ' m')}${slider('strength', 'Fuerza', 1, 10, 1)}</div>
        ${NOTE('En los pueblos también se puede: las casas y los objetos se quedan donde están, en su sitio de la cuadrícula.')}`;
}
const paintBrush = (mx, my) => paintIdx === STIR ? stirPaint(mx, my, set.paintRadius, stroke.paint) : paintCircle(mx, my, set.paintRadius, paintIdx, stroke.paint);
function paintPage() {
    return `<div class="tiles">${TEXTURES.map(([i, label, src, icon]) => `<button class="tex${paintIdx === i ? ' on' : ''}" data-paint="${i}"${icon === 'stir' ? ' title="Mezcla lo pintado con lo de alrededor y quita pintura suelta: bordes irregulares y más natural"' : ''}>
        ${src ? `<img src="${src}" alt="">` : `<i>${ICON(icon || 'noPaint')}</i>`}${label}</button>`).join('')}</div>
        <div class="opts">${slider('paintRadius', 'Tamaño del pincel', 2, 60, 1, ' m')}</div>
        ${NOTE('Se pinta con toda la fuerza. Lo pintado tapa también las carreteras y el suelo de los pueblos.')}`;
}
function seaPage() {
    return `<div class="opts"><label>Nivel del mar <output>${sea.toFixed(1)} m</output>
        <input type="range" id="sea" min="${SEA_MIN}" max="${SEA_MAX}" step="0.1" value="${sea}"></label>
        <button id="sea-reset" class="btn sm" ${sea === BASE_SEA ? 'disabled' : ''}>${ICON('reset')}Nivel original (${BASE_SEA} m)</button></div>
        ${NOTE('Lo que quede por debajo se llena de agua y lo que quede por encima se queda seco (salvo ríos y lagos). El fondo del mar sigue bajo el agua. Se aplica al soltar el control.')}`;
}
function bodyPage(kind) {
    const list = kind === 'river' ? water.rivers : water.lakes, name = kind === 'river' ? 'río' : 'lago';
    const b = sel && sel.kind === kind ? list[sel.i] : null, node = b && sel.node != null ? b.nodes[sel.node] : null;
    const tiles = `<div class="tiles">${[
        { water: 'new', icon: 'plus', label: `Nuevo ${name}`, on: adding && b && !b.nodes.length },
        { water: 'add', icon: 'addNode', label: 'Añadir nodos', on: adding && b && b.nodes.length, off: !b, sub: adding ? 'Enter' : '', title: 'Cada clic añade un nodo al final (Enter para terminar)' },
        { water: 'del-node', icon: 'removeNode', label: 'Borrar nodo', off: !node, danger: true, sub: node ? 'Supr' : '' },
        { water: 'del', icon: 'trash', label: `Borrar ${name}`, off: !b, danger: true, sub: b && !node ? 'Supr' : '' },
    ].map(tileHTML).join('')}</div>`;
    let opts;
    if (kind === 'river' && node) opts = `<label>Anchura <output>${node[2].toFixed(0)} m</output><input type="range" data-node="2" min="2" max="60" step="1" value="${node[2]}"></label>
        <label>Altura del agua <output>${node[3].toFixed(1)} m</output><input type="range" data-node="3" min="-2" max="60" step="0.1" value="${node[3]}"></label>`;
    else if (kind === 'lake' && b && Number.isFinite(b.level)) opts = `<label>Altura del agua <output>${b.level.toFixed(1)} m</output><input type="range" data-level min="-2" max="60" step="0.1" value="${b.level}"></label>`;
    else opts = `<p>${b ? 'Pulsa en un nodo para moverlo con las flechas, o en la línea para añadir uno.' : `Pulsa en un ${name} para ver sus nodos, o crea uno nuevo.`}</p>`;
    const help = kind === 'river'
        ? 'Cada clic añade un nodo; el cauce y las orillas se hacen solos. Cada nodo tiene su anchura y su altura del agua (el agua va bajando entre ellos).'
        : 'Los nodos marcan el borde del lago. Tiene una sola altura de agua y el terreno no cambia: lo que quede por encima son islas. Sube el terreno del borde si el agua se ve cortada.';
    return `${tiles}<div class="opts">${opts}</div>${NOTE(help)}`;
}
function naturePage() {
    const types = [['pine', 'Pino'], ['round', 'Árbol'], ['snowPine', 'Pino nevado'], ['cactus', 'Cactus'], ['rock', 'Roca'], ['bush', 'Arbusto grande']];
    const icons = { pine: 'tree', round: 'roundTree', snowPine: 'snowTree', cactus: 'cactus', rock: 'rock', bush: 'roundTree' };
    return `<div class="tiles">${[['place', 'place', 'Poner', '5'], ['erase', 'erase', 'Borrar', '6'], ['select', 'move', 'Mover', '7']]
        .map(([t, icon, label, key]) => tileHTML({ tool: t, icon, label, sub: key })).join('')}</div>
        ${tool === 'place' ? `<div class="tiles">${types.map(([t, label]) => tileHTML({ type: t, icon: icons[t], label, on: type === t })).join('')}</div>` : ''}
        <div class="opts">${tool === 'select' ? '<p>Clic en un árbol o roca y arrástralo. <kbd>R</kbd> / <kbd>Shift R</kbd> giran, <kbd>+</kbd> / <kbd>−</kbd> cambian el tamaño y <kbd>Supr</kbd> lo borra.</p>'
        : slider('radius', 'Tamaño del pincel', 4, 80, 1, ' m') + (tool === 'place' ? slider('scale', 'Escala', 0.4, 3, 0.1) +
            `<label class="check"><input type="checkbox" id="random"${set.random ? ' checked' : ''}>Variar tamaño y giro</label>` : '')}</div>`;
}

const MODAL_ROOTS = { items: 'weapons', config: 'storm' };   // (en una ventana en medio: no hace falta ver el mapa; se abre la primera pestaña)
const MODAL_TABS = { items: ['weapons', 'heals', 'odds'], config: ['storm', 'surge', 'reload', 'areas'] };
function openPage(id) {
    if (MODAL_ROOTS[id]) id = MODAL_ROOTS[id];
    page = id;
    const p = id && PAGES[id];
    if (p?.tool && !(PAGES[id].render === reliefPage && ['raise', 'lower', 'flatten', 'smooth'].includes(tool))
        && !(PAGES[id].render === naturePage && ['place', 'erase', 'select'].includes(tool))) setTool(p.tool, false);
    else if (!p?.tool && tool && !picking) setTool(null, false);   // (al salir de una herramienta, fuera el pincel)
    renderPage();
}
function renderPage() {
    const p = page && PAGES[page];
    $('sheet').hidden = !p;
    if (!p) { $('scrim').hidden = true; $('sheet').classList.remove('modal'); }
    let root = page;
    while (root && PAGES[root].parent) root = PAGES[root].parent;
    for (const b of document.querySelectorAll('#menu [data-menu]')) b.classList.toggle('on', !!p && b.dataset.menu === root);
    if (!p) return;
    const path = [];
    for (let q = p.parent; q; q = PAGES[q].parent) path.unshift(q);
    const modal = !!MODAL_TABS[root];
    $('sheet').classList.toggle('modal', modal);
    $('scrim').hidden = !modal;
    if (modal) { $('sheet').style.height = ''; $('sheet').style.maxHeight = ''; } else try { setSheetH(sheetH); } catch { /* (aún sin cargar) */ }
    $('crumbs').innerHTML = modal
        ? `<b>${PAGES[root].title}</b><span class="mtabs">${MODAL_TABS[root].map(q => `<button data-crumb="${q}" class="${q === page ? 'on' : ''}">${PAGES[q].title}</button>`).join('')}</span>`
        : path.map(q => `<button data-crumb="${q}">${PAGES[q].title}</button><span class="chev">›</span>`).join('') + `<b>${p.title}</b>`;
    $('back').hidden = !p.parent || modal;
    $('sheet-body').innerHTML = p.render ? p.render() : `<div class="tiles">${p.tiles.map(tileHTML).join('')}</div>`;
    thumbQueue.length = 0;
    fillThumbs();
    if (page === 'storm') photoThen(drawStormMap);
    if (page === 'areas') photoThen(drawAreas);
}
$('scrim').onclick = () => openPage(null);
$('sheet-body').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    if (b.dataset.place) { placing = placing === b.dataset.place ? null : b.dataset.place; elSel = null; drawElSel(); renderPage(); return; }
    if (b.id === 'storm-roll') { drawStormMap(true); return; }
    if (b.id === 'storm-reset') { editCfg(() => { delete cfg.storm; if (cfg.surge) cfg.surge.pct = surgePct(cfg.surge, DEFAULT_STORM.length); }); return; }
    if (b.id === 'surge-balance') { editCfg(() => { cfg.surge = { pct: balanceSurge(stormNow()) }; }); return; }
    if (b.dataset.area) { areaSel = b.dataset.area; areaFocus(); renderPage(); return; }
    if (b.dataset.areaTool) { areaTool = areaTool === b.dataset.areaTool ? null : b.dataset.areaTool; renderPage(); return; }
    if (b.dataset.areaZoom) { areaZoomBy(b.dataset.areaZoom === 'in' ? 0.6 : b.dataset.areaZoom === 'out' ? 1 / 0.6 : 0, 50, 50); return; }
    if (b.id === 'area-square') { editArea(P => P.splice(0, P.length, ...orthogonalize(P))); return; }
    if (b.id === 'area-reset') { editCfg(() => { delete cfg.areas[areaSel]; if (!Object.keys(cfg.areas).length) delete cfg.areas; }); applyAreaEdits(cfg.areas); drawAreas(); return; }
    if (b.id === 'surge-reset') { editCfg(() => { delete cfg.surge; }); return; }
    if (b.id === 'reload-reset') { editCfg(() => { delete cfg.reload; }); return; }
    if (b.id === 'reload-loot-add') { addLoot(); return; }
    if (b.dataset.lootDel) { editReload(r => { r.loot.splice(+b.dataset.lootDel, 1); }); return; }
    if (b.dataset.phaseAdd !== undefined) { addPhase(+b.dataset.phaseAdd); return; }
    if (b.dataset.phaseDel !== undefined) { delPhase(+b.dataset.phaseDel); return; }
    if (b.dataset.itemReset) { resetItems(b.dataset.itemReset); return; }
    if (b.dataset.locate) { locateEl(b.dataset.locate); return; }
    if (b.dataset.parts) { partsEl = b.dataset.parts; openPage('partsOf'); locateEl(partsEl); return; }
    if (b.dataset.part) {
        const [id, pid] = b.dataset.part.split('|'), s = { id, pid };
        if (e.shiftKey) { const i = partSel.findIndex(q => q.id === id && q.pid === pid); if (i >= 0) partSel.splice(i, 1); else partSel.push(s); }
        else { partSel = [s]; const ps = partInfo(s); if (ps) { const p = partPivot(ps); flyTo(p.x, p.y, p.z, 22); } }
        drawPartSel(); renderPage(); return;
    }
    if (b.id === 'pf-make') { makePrefab(); return; }
    if (b.dataset.unpf) { const i = +b.dataset.unpf; editEls(() => { els.prefabs.splice(i, 1); }); return; }   // (las copias ya puestas se quedan)
    if (b.dataset.rename) {
        const i = +b.dataset.rename, name = prompt('Nombre del prefabricado', els.prefabs[i].name);
        if (name && name.trim()) editEls(() => { els.prefabs[i].name = name.trim().slice(0, 60); });
        return;
    }
    if (b.dataset.water?.startsWith('chest-')) { chestAction(b.dataset.water); return; }
    if (b.dataset.go) { if (b.dataset.folder) elFolder = b.dataset.folder; openPage(b.dataset.go); }
    else if (b.dataset.toggle === 'grid') setGrid(!gridOn);
    else if (b.dataset.tool) setTool(b.dataset.tool);
    else if (b.dataset.type) { type = b.dataset.type; renderPage(); }
    else if (b.dataset.paint) { paintIdx = +b.dataset.paint; renderPage(); }
    else if (b.id === 'sea-reset') changeSea(BASE_SEA);
    else if (b.dataset.water) waterAction(b.dataset.water);
});
$('sheet-body').addEventListener('input', (e) => {
    const el = e.target;
    if (el.dataset.set) {
        set[el.dataset.set] = +el.value;
        el.parentElement.querySelector('output').textContent = el.value + el.dataset.unit;
    } else if (el.id === 'random') set.random = el.checked;
    else if (el.id === 'el-q') {
        elQuery.q = el.value;
        const pos = el.selectionStart;
        renderPage();
        const n = $('el-q');
        if (n) { n.focus(); n.setSelectionRange(pos, pos); }
    } else if (el.id === 'chest-n') el.parentElement.querySelector('output').textContent = el.value;
    else if (el.id === 'sea' || el.dataset.node || el.dataset.level !== undefined) {
        el.parentElement.querySelector('output').textContent = `${(+el.value).toFixed(el.dataset.node === '2' ? 0 : 1)} m`;
        if (el.id !== 'sea') liveBody(el);
    }
});
// Mientras se arrastra el control de anchura / altura del agua, el río o lago cambia en directo
let live = null;
function liveBody(el) {
    const [b, kind] = bodyOf(sel);
    if (!b) return;
    if (!live) live = { snap: cloneWater(), box: waterBodyBox(kind, b), raf: 0 };
    if (el.dataset.node) b.nodes[sel.node][+el.dataset.node] = +el.value; else b.level = +el.value;
    if (!live.raf) live.raf = requestAnimationFrame(() => {
        if (!live) return;
        live.raf = 0;
        const [nb, k] = bodyOf(sel);
        applyWater([live.box, nb && waterBodyBox(k, nb)]);
    });
}
$('sheet-body').addEventListener('change', (e) => {
    const el = e.target;
    if (el.id === 'sea') changeSea(+el.value);
    else if (el.id === 'el-town' || el.id === 'el-sort') { elQuery[el.id === 'el-town' ? 'town' : 'sort'] = el.value; renderPage(); }
    else if (el.dataset.storm) {
        const [i, f] = el.dataset.storm.split('.'), col = STORM_COLS.find(c => c[0] === f), v = +el.value;
        if (Number.isFinite(v) && v >= 0) editCfg(() => { cfg.storm ||= JSON.parse(JSON.stringify(DEFAULT_STORM)); cfg.storm[+i][f] = Math.round(col[4](v) * 1000) / 1000; });
        else renderPage();
    }
    else if (el.dataset.reload) setReload(el.dataset.reload, el.value);
    else if (el.dataset.kind) editCfg(() => { const st = cfg.storm ||= JSON.parse(JSON.stringify(DEFAULT_STORM)), ph = st[+el.dataset.kind]; ph.kind = el.value; if (el.value === 'moving' && !ph.moveDist) ph.moveDist = 4; });
    else if (el.dataset.lobby) {
        const v = Math.round(+el.value);
        if (Number.isFinite(v) && v >= 2 && v <= 200) { surgeLobbies[+el.dataset.lobby] = v; localStorage.setItem('stf_editor_surge_lobbies', JSON.stringify(surgeLobbies)); }
        renderPage();
    }
    else if (el.dataset.surge) { const v = +el.value; if (Number.isFinite(v) && v >= 0) editCfg(() => { const p = surgeNow().slice(); p[+el.dataset.surge] = Math.min(100, v) / 100; cfg.surge = { pct: p }; }); else renderPage(); }
    else if (el.dataset.item) { setItem(el.dataset.item, el.type === 'number' ? (el.dataset.pct ? +el.value / 100 : +el.value) : el.value); renderPage(); }
    else if (el.id === 'chest-town') { chestTown = el.value; chestIdx = null; addingChest = false; drawChests(); renderPage(); }
    else if (el.id === 'chest-n') editChests(() => { chests[chestTown] ||= {}; chests[chestTown].n = +el.value; });
    else if (el.dataset.node || el.dataset.level !== undefined) {
        const l = live;
        live = null;
        if (l) cancelAnimationFrame(l.raf);
        const [b, kind] = bodyOf(sel);
        if (!b) return;
        if (el.dataset.node) b.nodes[sel.node][+el.dataset.node] = +el.value; else b.level = +el.value;
        applyWater([l?.box, waterBodyBox(kind, b)]);
        pushUndo({ water: l ? l.snap : cloneWater() });
        saveSoon();
        renderPage();
    }
});
function chestAction(a) {
    if (a === 'chest-add') addingChest = !addingChest;
    else if (a === 'chest-see') {
        const co = SPOT_COORDS[chestTown];
        if (co) flyTo(toWorldX(co.x), groundAt(co.x, co.y), toWorldZ(co.y), 140);
    } else if (a === 'chest-reset') editChests(() => { delete chests[chestTown]; chestIdx = null; });
    drawChests();
    renderPage();
}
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
$('crumbs').onclick = (e) => { const b = e.target.closest('[data-crumb]'); if (b) openPage(b.dataset.crumb); };
$('back').onclick = () => openPage(PAGES[page].parent);

let picking = false;   // herramienta Seleccionar (de arriba): cada clic elige la herramienta de lo que se pulsa
function setTool(t, render = true, keepPick = false) {
    if (!keepPick) picking = false;
    $('pick').classList.toggle('on', picking);
    tool = t;
    if (t !== 'select') selected = null;
    $('tool-name').textContent = picking ? 'Seleccionar' : t ? TOOL_NAMES[t] : '';
    if (t !== 'river' && t !== 'lake') { adding = false; addPoint = null; }
    if (t !== 'element') placing = null;
    if (t !== 'part') partSel = [];
    if (t !== 'chest') { addingChest = false; chestIdx = null; }
    if (sel && sel.kind !== t) sel = null;
    drawHandles();
    drawElSel();
    drawChests();
    if (render) renderPage();
}

// ---------- Seleccionar ----------
// Edificio u objeto: un clic lo elige; otro clic en el mismo, la pieza pulsada (Shift: añade piezas)
function smartElClick(e) {
    const p = pickElement(e.clientX, e.clientY);
    if (!p) return false;
    const same = (tool === 'element' && elSel === p.id) || (tool === 'part' && partSel.length && partSel[0].id === p.id);
    if (same && p.part) {
        const s = { id: p.id, pid: p.part };
        let list = tool === 'part' ? partSel.slice() : [];
        const i = list.findIndex(q => q.id === s.id && q.pid === s.pid);
        if (e.shiftKey && tool === 'part') { if (i >= 0) list.splice(i, 1); else list.push(s); }
        else list = [s];
        if (tool !== 'part') setTool('part', false, true);
        partSel = list;
        elSel = p.id;
        drawPartSel();
    } else {
        if (tool !== 'element') setTool('element', false, true);
        elSel = p.id;
        drawElSel();
    }
    renderPage();
    return true;
}
// Seleccionar (de arriba): lo que haya en el sitio pulsado, por orden: casas y objetos, nodos del río
// o lago elegido, árboles y rocas, ríos y lagos. true si ya está resuelto (si no, sigue la herramienta)
function pickAny(e) {
    if (pickElement(e.clientX, e.clientY)) { selected = null; sel = null; drawHandles(); return smartElClick(e); }
    if ((tool === 'river' || tool === 'lake') && sel && pickHandle(e.clientX, e.clientY) != null) return false;   // (arrastrar el nodo)
    if (!hit) return true;
    let near = null, bd = 0.8;
    for (const list of Object.values(items)) for (const it of list) { const d = Math.hypot(it[0] - hit.mx, it[1] - hit.my); if (d < bd) { bd = d; near = it; } }
    const clearEls = () => { elSel = null; partSel = []; drawElSel(); };
    if (near) { if (tool !== 'select') setTool('select', false, true); clearEls(); return false; }
    for (const kind of ['river', 'lake']) {
        const s = bodyAt(kind, kind === 'river' ? water.rivers : water.lakes, hit.mx, hit.my);
        if (s) { if (tool !== kind) setTool(kind, false, true); clearEls(); sel = s; adding = false; addPoint = null; drawHandles(); renderPage(); return true; }
    }
    setTool('pick', false, true);   // (nada: se deselecciona todo)
    elSel = null; partSel = []; selected = null; sel = null;
    drawHandles(); drawElSel();
    return true;
}
$('pick').onclick = () => {
    if (picking) { setTool(null); return; }
    picking = true;
    setTool('pick', true, true);
};

// ---------- Ratón y teclado ----------
const down = new Set();
renderer.domElement.addEventListener('pointermove', (e) => {
    mouse.set(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
});
renderer.domElement.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !items || !tool || gizmo.dragging || gizmo.axis || egizmo.dragging || egizmo.axis) return;
    mouse.set(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    hit = pick();
    if (picking && pickAny(e)) return;
    if (tool === 'element') {
        if (placing && hit) { const src = placing; placing = null; placeEl(src, hit.mx, hit.my); return; }
        if (!smartElClick(e)) { elSel = null; drawElSel(); }
        return;
    }
    if (tool === 'chest') { chestClick(e); return; }
    if (tool === 'part') { if (page === 'pieces' || page === 'partsOf' || !smartElClick(e)) partClick(e); return; }
    if (!hit || tool === 'pick') return;
    renderer.domElement.setPointerCapture(e.pointerId);
    stroke = { before: new Map(), box: [NV, NV, 0, 0], veg: false, items: copy(), vegChanged, target: sculptedAt(hit.mx, hit.my), placed: false, wait: 0, paint: new Map() };
    if (tool === 'river' || tool === 'lake') waterClick(e);
    else if (tool === 'select') { select(hit.mx, hit.my); stroke.drag = !!selected; }
    else if (tool === 'place' || tool === 'erase') { paintVegetation(); stroke.wait = 0.3; }   // (un clic, un ejemplar)
    else if (tool === 'paint') paintBrush(hit.mx, hit.my);
});
function endStroke() {
    if (!stroke) return;
    const s = stroke;
    stroke = null;
    if (s.dragNode && s.moved) {
        const [b, kind] = bodyOf(sel);
        applyWater([s.oldBox, waterBodyBox(kind, b)]);
        pushUndo({ water: s.water });
        saveSoon();
        renderPage();
    } else if (s.before.size) {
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
    if ((e.target.tagName === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'checkbox') || e.target.tagName === 'SELECT') return;
    if (tool === 'part') {
        if ((e.code === 'Delete' || e.code === 'Backspace') && partSel.length) { e.preventDefault(); deleteParts(); return; }
        if (e.code === 'KeyR' && !e.ctrlKey && partSel.length === 1) { rotatePart(e.shiftKey ? -1 : 1); return; }
        if (e.code === 'KeyD' && (e.ctrlKey || e.metaKey) && partSel.length === 1) { e.preventDefault(); duplicatePart(); return; }
        if (e.code === 'Escape' && partSel.length) { partSel = []; drawPartSel(); renderPage(); return; }
    }
    if (tool === 'element' || tool === 'chest') {
        const chest = tool === 'chest';
        if ((e.code === 'Delete' || e.code === 'Backspace') && (chest ? chestSel() : elSel)) { e.preventDefault(); chest ? deleteChest() : deleteEl(); return; }
        if (e.code === 'KeyR' && !e.ctrlKey && (chest ? chestSel() : elSel)) { chest ? rotateChest(e.shiftKey ? -1 : 1) : rotateEl(e.shiftKey ? -1 : 1); return; }
        if (e.code === 'KeyD' && (e.ctrlKey || e.metaKey) && elSel && !chest) { e.preventDefault(); duplicateEl(); return; }
        if (e.code === 'Escape' && (placing || addingChest)) { placing = null; addingChest = false; renderPage(); return; }
        if (e.code === 'Escape' && (elSel || chestIdx != null)) { elSel = null; chestIdx = null; drawElSel(); drawChests(); return; }
    }
    if (e.target.tagName === 'INPUT' && e.target.type === 'range' && /^(Arrow|Page|Home|End)/.test(e.code)) return;
    if ((e.ctrlKey || e.metaKey) && (e.code === 'KeyZ' || e.code === 'KeyY')) {
        e.preventDefault();
        if (e.code === 'KeyY' || e.shiftKey) travel(redoStack, undoStack); else travel(undoStack, redoStack);
        return;
    }
    down.add(e.code);
    const n = +e.key;
    if (n >= 1 && n <= TOOL_KEYS.length) { const t = TOOL_KEYS[n - 1]; setTool(t, false); openPage(n <= 4 ? 'relief' : 'nature'); }
    if (e.code === 'KeyG') setGrid(!gridOn);
    if (e.code === 'KeyV' && !e.ctrlKey && !e.metaKey) $('pick').click();
    if (e.code === 'KeyR') editSelected(it => { it[7] += (e.shiftKey ? -1 : 1) * Math.PI / 12; });
    const grow = e.key === '+' ? 1.1 : e.key === '-' ? 1 / 1.1 : 0;
    if (grow) editSelected(it => { for (const c of [3, 4, 5]) it[c] = Math.max(0.3, Math.min(4, it[c] * grow)); });
    if (e.code === 'Delete' || e.code === 'Backspace') editSelected((it, list) => { list.splice(list.indexOf(it), 1); selected = null; });
    if ((e.code === 'Enter' || e.code === 'Escape') && (adding || addPoint)) { adding = false; addPoint = null; renderPage(); return; }
    if ((e.code === 'Delete' || e.code === 'Backspace') && sel && (tool === 'river' || tool === 'lake')) waterAction(sel.node != null ? 'del-node' : 'del');
    if (e.code === 'BracketLeft' || e.code === 'BracketRight') nodeWidth(e.code === 'BracketLeft' ? -2 : 2);
    if (e.code === 'Escape') openPage(null);
});
addEventListener('keyup', (e) => down.delete(e.code));

// ---------- Guardar ----------
async function currentWorld() {
    const delta = Float32Array.from(getSculpted(), (v, k) => v - world.baseHeights[k]);
    return {
        version: 1,
        relief: await encodeRelief(delta, NV),
        vegetation: vegChanged ? itemsToJSON(withoutTownTrees(items, towns.trees), world.vegEnv) : null,
        sea: sea === BASE_SEA ? null : sea,
        paint: await encodePaint(getPaintCells(), PAINT_RES),
        water: waterJSON(),
        elements: Object.keys(els.edits).length || els.add.length || els.prefabs.length ? els : null,
        chests: Object.keys(chests).length ? chests : null,
        items: Object.keys(itemEd).length ? itemEd : null,
        config: cfg.storm || cfg.surge || cfg.areas || cfg.reload ? cfg : null,
    };
}
let saveTimer = null;
async function saveDraft() {
    clearTimeout(saveTimer);
    saveTimer = null;
    try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...(await currentWorld()), pubStamp: publishedStamp }));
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
// Publicar: el mundo y la foto del mapa con sus alturas, los tres en nuevo_simulador/data
$('publish').onclick = async () => {
    let dir = null;
    if (window.showDirectoryPicker) {
        status('Elige la carpeta nuevo_simulador/data.');
        try {
            dir = await window.showDirectoryPicker({ id: 'stf-data', mode: 'readwrite' });
            // (vale elegir también la carpeta de encima)
            if (dir.name !== 'data') {
                dir = await dir.getDirectoryHandle('data').catch(() => null);
                if (!dir) { status('⚠ No se ha publicado: elige la carpeta data, dentro de nuevo_simulador.'); return; }
            }
        } catch (e) {
            if (e.name === 'AbortError') status('Publicación cancelada.');
            else { console.error(e); status('⚠ No se pudo abrir la carpeta.'); }
            return;
        }
    }
    try {
        await saveDraft();
        const text = JSON.stringify(await currentWorld());
        // (siempre foto nueva, salvo que ya haya una de este mismo mundo)
        const shot = await freshPhoto(true).catch(e => { console.error(e); return null; });
        const files = [['mundo.json', new Blob([text], { type: 'application/json' })]];
        const blob = shot && await new Promise(r => shot.toBlob(r, 'image/webp', 0.9));
        if (blob) files.push(['mapa.webp', blob], ['mapa_alturas.json', new Blob([encodeHeights(mapHeightAt)], { type: 'application/json' })]);
        for (const [name, data] of files) {
            if (dir) {
                const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
                await w.write(data);
                await w.close();
                continue;
            }
            const a = document.createElement('a');
            a.href = URL.createObjectURL(data);
            a.download = name;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        }
        const names = files.map(f => f[0]).join(', ');
        if (!blob) status('⚠ Publicado el mundo, pero no se pudo hacer la foto del mapa: en los mapas saldrá la anterior.');
        else status(dir ? `Publicado (${names}). El juego ya usa este mapa.` : `Descargados ${names}: muévelos a nuevo_simulador/data/.`);
    } catch (e) { console.error(e); status('⚠ No se pudieron escribir los archivos.'); }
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
    if (down.has('KeyE')) move.y += 1;
    if (down.has('KeyQ')) move.y -= 1;
    if (move.lengthSq()) {
        const speed = Math.max(25, camera.position.distanceTo(controls.target) * 0.8) * (down.has('ShiftLeft') ? 2.5 : 1);
        move.normalize().multiplyScalar(speed * dt);
        camera.position.add(move);
        controls.target.add(move);
    }
    controls.update();
    // La cámara nunca baja del suelo (ni del agua): si queda por debajo, sube con su objetivo
    {
        const cx = Math.max(0, Math.min(100, (camera.position.x + HALF) / S)), cz = Math.max(0, Math.min(100, (camera.position.z + HALF) / S));
        const floor = Math.max(groundAt(cx, cz), sea) + 1.5;
        if (camera.position.y < floor) { camera.position.y = floor; controls.update(); }
        const tx = Math.max(0, Math.min(100, (controls.target.x + HALF) / S)), tz = Math.max(0, Math.min(100, (controls.target.z + HALF) / S));
        const tg = groundAt(tx, tz) - 0.5;
        if (controls.target.y < tg) controls.target.y = tg;
    }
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
        } else if (tool === 'paint') paintBrush(hit.mx, hit.my);
        else if (tool === 'river' || tool === 'lake') {
            const n = stroke.dragNode && bodyOf(sel)[0]?.nodes[sel.node];
            if (n && Math.hypot(n[0] - hit.mx, n[1] - hit.my) > 0.02) { n[0] = hit.mx; n[1] = hit.my; stroke.moved = true; drawHandles(); }
        } else sculpt(dt);
    }
    ring.visible = !!hit && !!tool && !picking && !['select', 'river', 'lake', 'element', 'chest', 'part', 'pick'].includes(tool);
    if (ring.visible) drawCircle(ring, hit.mx, hit.my, tool === 'paint' ? set.paintRadius : set.radius);
    mark.visible = !!selected;
    if (selected) drawCircle(mark, selected[0], selected[1], 2.2 * selected[3]);
    updateGrid();
    updateFloats();
    {
        const ch = chestSel(), el = !ch && tool === 'element' && elInfo(elSel), parts = tool === 'part' && partSel.length;
        const one = parts === 1 && partInfo(partSel[0]);
        let at = null;
        if (ch) at = [toWorldX(ch.c[0]), ch.c[2] + 1.6, toWorldZ(ch.c[1])];
        else if ((el || parts) && selBox.visible) { const b = selBox.box; at = [(b.min.x + b.max.x) / 2, b.max.y + 1, (b.min.z + b.max.z) / 2]; }
        placeFloat($('el-bar'), at && !eDrag ? at : null, -70, -56);
        if (at) {
            $('el-name').textContent = ch ? 'Cofre' : one ? `${plabel(one.part)} · ${elName(one.info.e)}` : parts ? `${parts} piezas` : elName(el.e) + (el.e.town ? ` · ${el.e.town}` : '');
            $('el-dup').hidden = !!ch || (parts && !one);
            $('el-rotl').hidden = $('el-rotr').hidden = parts > 1;
            $('el-pf').hidden = !parts;
        }
    }
    // (los marcadores de los nodos, del mismo tamaño en pantalla a cualquier distancia)
    for (const c of handles.children) if (c.isMesh) c.scale.setScalar(Math.max(1, camera.position.distanceTo(c.position) / 70));
    atmosphere.update(dt, controls.target);
    atmosphere.render();
}
if (!localStorage.getItem(DRAFT_KEY)) loadedSig = worldSig();
renderer.setAnimationLoop(frame);
window.__editor = { get partSel() { return partSel; }, set partSel(v) { partSel = v; drawPartSel(); }, partInfo, elementParts, get els() { return els; }, applyEls, pickElement, placeEl, elInfo, get elSel() { return elSel; }, set elSel(v) { elSel = v; drawElSel(); }, towns, get chests() { return chests; }, scene, handles, get water() { return water; }, get sel() { return sel; }, applyWater, setWater, cloneWater, pushUndo, saveDraft, rebuildVegetation, copyVeg: copy, touchVeg: () => { vegChanged = true; }, world, get items() { return items; }, camera, controls, setTool, openPage, setGrid, setSea, get sea() { return sea; }, step: frame, currentWorld };
