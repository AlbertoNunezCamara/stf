// Editor de mundo (editor.html): relieve, árboles, cactus y rocas sobre el mapa base. Los cambios se
// guardan como borrador en el navegador y se publican en data/mundo.json (ver WorldEdits.js).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { S, HALF, groundAt, toWorldX, toWorldZ, buildWorld3D, refreshTerrainShape, refreshTerrainPaint, editableWeights } from './Terrain3D.js';
import { Atmosphere } from './Atmosphere3D.js';
import { VegetationSystem, loadDetailModels, itemsFromJSON, itemsToJSON, VEGETATION_TYPES } from './Vegetation3D.js';
import { DRAFT_KEY, setEditsSource, readPublished, encodeRelief } from './WorldEdits.js';

const $ = (id) => document.getElementById(id);
const MIN_H = -2.2, MAX_H = 90;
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
let world = null, NV = 0, K = 0, weights = null, models = null, veg = null;
let items = null;              // { tipo: [[mx, my, y, sx, sy, sz, rx, ry, rz]] }
let vegChanged = false;        // si no, mundo.json no guarda la vegetación (se sigue generando)
let tool = 'raise', type = 'pine', selected = null, stroke = null;
const undoStack = [], redoStack = [];
const opt = () => ({ radius: +$('radius').value, strength: +$('strength').value, scale: +$('scale').value, random: $('random').checked });

const info = await buildWorld3D(scene);
world = info;
NV = info.NV;
K = (NV - 1) / 100;
items = info.vegetation;
vegChanged = !!info.edits?.vegetation;
veg = info.vegetationSystem;
models = await loadDetailModels();
weights = editableWeights(info.isOccupied);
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

// ---------- Relieve ----------
function sculpt(dt) {
    const { radius, strength } = opt(), h = world.heights, r = radius / S * K, cx = hit.mx * K, cy = hit.my * K;
    const i0 = Math.max(0, Math.floor(cx - r)), i1 = Math.min(NV - 1, Math.ceil(cx + r));
    const j0 = Math.max(0, Math.floor(cy - r)), j1 = Math.min(NV - 1, Math.ceil(cy + r));
    const src = tool === 'smooth' ? h.slice() : null;
    let changed = false, blocked = false;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const d = Math.hypot(i - cx, j - cy) / r;
        if (d >= 1) continue;
        const k = j * NV + i;
        if (weights[k] <= 0) { blocked = true; continue; }
        const f = (1 - d * d) ** 2 * weights[k];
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
    if (blocked && !changed) status('Aquí no se puede: es un pueblo o hay algo construido.');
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

// ---------- Árboles y rocas ----------
function rebuildVegetation() {
    veg.dispose();
    veg = new VegetationSystem(scene, items, world.vegEnv, models);
}
const copy = () => Object.fromEntries(VEGETATION_TYPES.map(t => [t, (items[t] || []).map(it => it.slice(0, 9))]));

function placeOne(mx, my) {
    const { scale, random } = opt();
    const s = random ? scale * (0.8 + Math.random() * 0.4) : scale;
    (items[type] || (items[type] = [])).push([mx, my, groundAt(mx, my), s, s * (random ? 0.85 + Math.random() * 0.3 : 1), s, 0, random ? Math.random() * Math.PI * 2 : 0, 0]);
}

function paintVegetation() {
    const { radius } = opt(), r = radius / S;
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
    if (step.relief) {
        back.relief = new Map();
        back.box = step.box;
        for (const [k, v] of step.relief) { back.relief.set(k, world.heights[k]); world.heights[k] = v; }
        settle(step.box);
    } else rebuildVegetation();
    to.push(back);
    saveSoon();
}

// ---------- Ratón y teclado ----------
const down = new Set();
renderer.domElement.addEventListener('pointermove', (e) => {
    mouse.set(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
});
renderer.domElement.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !items) return;
    mouse.set(e.clientX / innerWidth * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
    hit = pick();
    if (!hit) return;
    renderer.domElement.setPointerCapture(e.pointerId);
    stroke = { before: new Map(), box: [NV, NV, 0, 0], veg: false, items: copy(), vegChanged, target: groundAt(hit.mx, hit.my), placed: false, wait: 0 };
    if (tool === 'select') { select(hit.mx, hit.my); stroke.drag = !!selected; }
    else if (tool === 'place' || tool === 'erase') { paintVegetation(); stroke.wait = 0.3; }   // (un clic, un ejemplar)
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
    }
}
addEventListener('pointerup', endStroke);
addEventListener('blur', () => { down.clear(); endStroke(); });
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());

function setTool(t) {
    tool = t;
    if (t !== 'select') selected = null;
    for (const b of document.querySelectorAll('[data-tool]')) b.classList.toggle('on', b.dataset.tool === t);
    for (const el of document.querySelectorAll('[data-for]')) el.hidden = !el.dataset.for.split(' ').includes(t);
}
function setType(t) {
    type = t;
    for (const b of document.querySelectorAll('[data-type]')) b.classList.toggle('on', b.dataset.type === t);
}
for (const b of document.querySelectorAll('[data-tool]')) b.onclick = () => setTool(b.dataset.tool);
for (const b of document.querySelectorAll('[data-type]')) b.onclick = () => setType(b.dataset.type);
for (const input of document.querySelectorAll('input[type=range]')) {
    const out = input.parentElement.querySelector('output');
    const show = () => { out.textContent = input.id === 'radius' ? `${input.value} m` : input.value; };
    input.oninput = show;
    show();
}
setTool(tool);
setType(type);

const TOOL_KEYS = ['raise', 'lower', 'flatten', 'smooth', 'place', 'erase', 'select'];
addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.code === 'KeyZ' || e.code === 'KeyY')) {
        e.preventDefault();
        if (e.code === 'KeyY' || e.shiftKey) travel(redoStack, undoStack); else travel(undoStack, redoStack);
        return;
    }
    down.add(e.code);
    const n = +e.key;
    if (n >= 1 && n <= TOOL_KEYS.length) setTool(TOOL_KEYS[n - 1]);
    if (e.code === 'KeyQ') editSelected(it => { it[7] -= Math.PI / 12; });
    if (e.code === 'KeyE') editSelected(it => { it[7] += Math.PI / 12; });
    const grow = e.key === '+' ? 1.1 : e.key === '-' ? 1 / 1.1 : 0;
    if (grow) editSelected(it => { for (const c of [3, 4, 5]) it[c] = Math.max(0.3, Math.min(4, it[c] * grow)); });
    if (e.code === 'Delete' || e.code === 'Backspace') editSelected((it, list) => { list.splice(list.indexOf(it), 1); selected = null; });
});
addEventListener('keyup', (e) => down.delete(e.code));

// ---------- Guardar ----------
async function currentWorld() {
    const delta = Float32Array.from(world.heights, (v, k) => v - world.baseHeights[k]);
    return { version: 1, relief: await encodeRelief(delta, NV), vegetation: vegChanged ? itemsToJSON(items, world.vegEnv) : null };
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
        } else sculpt(dt);
    }
    ring.visible = !!hit && tool !== 'select';
    if (ring.visible) drawCircle(ring, hit.mx, hit.my, opt().radius);
    mark.visible = !!selected;
    if (selected) drawCircle(mark, selected[0], selected[1], 2.2 * selected[3]);
    atmosphere.update(dt, controls.target);
    atmosphere.render();
}
renderer.setAnimationLoop(frame);
window.__editor = { world, get items() { return items; }, camera, controls, setTool, step: frame, currentWorld };
