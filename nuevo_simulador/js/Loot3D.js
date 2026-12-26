// Dibujo 3D de los cofres y del loot del suelo (Loot.js). Lo usa Viewer3D (y por tanto PlayView).
//  · Cofres: madera de tablones con herrajes dorados, tapa curva y cerradura (texturas en canvas,
//    sin imágenes externas), con un brillo dorado suave en los herrajes.
//  · Suelo: cada objeto flota girando sobre el suelo con su icono, y un haz de luz del color de
//    su rareza (armas) para verlo de lejos; la munición es una cajita verde.
import * as THREE from 'three';
import { groundAt, toWorldX, toWorldZ } from './Terrain3D.js';

const RARITY_COL = { COMUN: '#cbd5e1', ESPECIAL: '#22c55e', SUPERESPECIAL: '#3b82f6', EPICO: '#a855f7', LEGENDARIO: '#f59e0b' };
const ITEM_IMG = {
    RIFLE: 'rifle', SHOTGUN: 'shotgun', MINI_SHIELD: 'mini_shield', BIG_SHIELD: 'big_shield',
    MEDKIT: 'medkit', BANDAGE: 'bandage', CHUG_SPLASH: 'chug_splash', SHOCKWAVE: 'shockwave',
};
const CW = 1.2, CH = 0.62, CD = 0.8, LID_R = CD / 2;   // medidas del cofre (m)

function canvas(w, h, draw) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
}

// Tablones de madera con vetas
function planks(g, w, h, n, vertical = false) {
    const L = vertical ? w : h, step = L / n;
    for (let i = 0; i < n; i++) {
        const shade = 0.82 + Math.random() * 0.25;
        g.fillStyle = `rgb(${Math.round(132 * shade)},${Math.round(78 * shade)},${Math.round(36 * shade)})`;
        if (vertical) g.fillRect(i * step, 0, step, h); else g.fillRect(0, i * step, w, step);
        g.strokeStyle = 'rgba(60,30,10,0.35)';
        g.lineWidth = 1;
        for (let k = 0; k < 6; k++) {   // vetas
            g.beginPath();
            const o = i * step + Math.random() * step;
            if (vertical) { g.moveTo(o, 0); g.bezierCurveTo(o + 3, h * 0.3, o - 3, h * 0.7, o + 1, h); }
            else { g.moveTo(0, o); g.bezierCurveTo(w * 0.3, o + 3, w * 0.7, o - 3, w, o + 1); }
            g.stroke();
        }
        g.fillStyle = 'rgba(30,14,4,0.75)';   // junta entre tablones
        if (vertical) g.fillRect(i * step, 0, 2, h); else g.fillRect(0, i * step, w, 2);
    }
}

// Herrajes dorados (bandas con remaches); emissive = solo el dibujo de las bandas en claro
function bands(g, w, h, xs, emissive = false) {
    const bw = w * 0.07;
    const gold = (x0, y0, ww, hh) => {
        if (emissive) { g.fillStyle = '#ffcc55'; g.fillRect(x0, y0, ww, hh); return; }
        const gr = g.createLinearGradient(x0, y0, x0 + ww, y0);
        gr.addColorStop(0, '#8a5a12'); gr.addColorStop(0.35, '#ffd86b'); gr.addColorStop(0.6, '#e2a52a'); gr.addColorStop(1, '#7a4c0c');
        g.fillStyle = gr; g.fillRect(x0, y0, ww, hh);
        g.fillStyle = '#5b3a08';
        for (let y = y0 + hh * 0.12; y < y0 + hh; y += hh * 0.25) { g.beginPath(); g.arc(x0 + ww / 2, y, ww * 0.16, 0, Math.PI * 2); g.fill(); }
    };
    for (const fx of xs) gold(fx * w - bw / 2, 0, bw, h);
    // marco de arriba y de abajo
    if (emissive) { g.fillStyle = '#ffcc55'; g.fillRect(0, 0, w, h * 0.07); g.fillRect(0, h * 0.93, w, h * 0.07); }
    else { g.fillStyle = '#b07a1c'; g.fillRect(0, 0, w, h * 0.07); g.fillRect(0, h * 0.93, w, h * 0.07); }
}

let CHEST_MATS = null;
function chestMaterials() {
    if (CHEST_MATS) return CHEST_MATS;
    const xs = [0.06, 0.5, 0.94];
    const side = canvas(256, 128, (g, w, h) => { planks(g, w, h, 4); bands(g, w, h, xs); });
    const sideE = canvas(64, 32, (g, w, h) => { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); bands(g, w, h, xs, true); });
    const front = canvas(256, 128, (g, w, h) => {
        planks(g, w, h, 4); bands(g, w, h, xs);
        // Cerradura
        const cx = w / 2, cy = h * 0.32;
        g.fillStyle = '#5b3a08'; g.fillRect(cx - 22, cy - 6, 44, 50);
        const gr = g.createLinearGradient(cx - 18, 0, cx + 18, 0);
        gr.addColorStop(0, '#a86f12'); gr.addColorStop(0.5, '#ffe08a'); gr.addColorStop(1, '#a86f12');
        g.fillStyle = gr; g.fillRect(cx - 18, cy - 2, 36, 42);
        g.fillStyle = '#2a1803'; g.beginPath(); g.arc(cx, cy + 14, 5, 0, Math.PI * 2); g.fill(); g.fillRect(cx - 2, cy + 14, 4, 14);
    });
    const frontE = canvas(64, 32, (g, w, h) => {
        g.fillStyle = '#000'; g.fillRect(0, 0, w, h); bands(g, w, h, xs, true);
        g.fillStyle = '#ffcc55'; g.fillRect(w / 2 - 5, h * 0.3, 10, 11);
    });
    const end = canvas(128, 128, (g, w, h) => { planks(g, w, h, 3); bands(g, w, h, [0.08, 0.92]); });
    const endE = canvas(32, 32, (g, w, h) => { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); bands(g, w, h, [0.08, 0.92], true); });
    const lid = canvas(256, 128, (g, w, h) => { planks(g, w, h, 5, true); bands(g, w, h, xs); });
    const lidE = canvas(64, 32, (g, w, h) => { g.fillStyle = '#000'; g.fillRect(0, 0, w, h); bands(g, w, h, xs, true); });
    const m = (map, emissiveMap) => new THREE.MeshStandardMaterial({ map, emissiveMap, emissive: '#ffb020', emissiveIntensity: 0.55, roughness: 0.75, metalness: 0.15 });
    const bottom = new THREE.MeshStandardMaterial({ color: '#4a2a10', roughness: 0.9 });
    // Caras de BoxGeometry: +x, -x, +y, -y, +z (frente), -z
    CHEST_MATS = {
        body: [m(end, endE), m(end, endE), bottom, bottom, m(front, frontE), m(side, sideE)],
        lid: [m(lid, lidE), m(end, endE), m(end, endE)],   // curva, tapa de un lado, tapa del otro
    };
    return CHEST_MATS;
}

function chestGeometries() {
    const body = new THREE.BoxGeometry(CW, CH, CD);
    body.translate(0, CH / 2, 0);
    // Tapa: medio cilindro tumbado a lo largo del cofre
    const lid = new THREE.CylinderGeometry(LID_R, LID_R, CW, 16, 1, false, 0, Math.PI);
    lid.rotateZ(Math.PI / 2);          // eje a lo largo de X, la media caña hacia arriba
    lid.scale(1, 0.62, 1);
    lid.translate(0, CH, 0);
    return { body, lid };
}

const hash = (v) => { const x = Math.sin(v * 12.9898 + 78.233) * 43758.5453; return x - Math.floor(x); };

export class ChestsView {
    constructor(scene, chests) {
        this.scene = scene;
        const mats = chestMaterials(), geos = chestGeometries();
        this.geos = geos;
        this.body = new THREE.InstancedMesh(geos.body, mats.body, chests.length);
        this.lid = new THREE.InstancedMesh(geos.lid, mats.lid, chests.length);
        for (const m of [this.body, this.lid]) { m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.castShadow = true; scene.add(m); }
        this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._p = new THREE.Vector3(); this._s = new THREE.Vector3(1, 1, 1);
        this._up = new THREE.Vector3(0, 1, 0);
    }
    update(chests) {
        const m = this._m, zero = new THREE.Matrix4().makeScale(0, 0, 0);
        const n = Math.min(chests.length, this.body.count);
        for (let k = 0; k < n; k++) {
            const c = chests[k];
            if (c.opened) { this.body.setMatrixAt(k, zero); this.lid.setMatrixAt(k, zero); continue; }
            // Dentro de una casa: en el suelo de su planta, de espaldas a la pared (c.z, c.rot)
            this._q.setFromAxisAngle(this._up, typeof c.rot === 'number' ? c.rot : Math.floor(hash(c.id || k) * 4) * Math.PI / 2);
            this._p.set(toWorldX(c.x), typeof c.z === 'number' ? c.z : groundAt(c.x, c.y), toWorldZ(c.y));
            m.compose(this._p, this._q, this._s);
            this.body.setMatrixAt(k, m); this.lid.setMatrixAt(k, m);
        }
        this.body.instanceMatrix.needsUpdate = true;
        this.lid.instanceMatrix.needsUpdate = true;
    }
    dispose() {
        this.scene.remove(this.body, this.lid);
        this.geos.body.dispose(); this.geos.lid.dispose();
    }
}

// ---------- Loot del suelo ----------
const texCache = new Map();
function iconTex(key) {
    if (!texCache.has(key)) {
        const f = ITEM_IMG[key];
        const t = f ? new THREE.TextureLoader().load(`img/items/${f}.png`) : null;
        if (t) t.colorSpace = THREE.SRGBColorSpace;
        texCache.set(key, t);
    }
    return texCache.get(key);
}
const MAT_BOX = { wood: ['MADERA', '#7c4f24'], stone: ['PIEDRA', '#6b7280'], metal: ['ACERO', '#475f78'] };
let AMMO_GEO = null, AMMO_MATS = null, BEAM_GEO = null, RING_GEO = null, ICON_GEO = null;
function ammoBox() {
    if (!AMMO_GEO) {
        AMMO_GEO = new THREE.BoxGeometry(0.55, 0.32, 0.36);
        AMMO_GEO.clearGroups(); AMMO_GEO.addGroup(0, 24, 0); AMMO_GEO.addGroup(24, 12, 1);   // cuatro caras lisas y dos con letrero
        const lbl = (txt) => canvas(128, 64, (g, w, h) => {
            g.fillStyle = '#3f5f2a'; g.fillRect(0, 0, w, h);
            g.fillStyle = '#2c4520'; g.fillRect(0, 0, w, 8); g.fillRect(0, h - 8, w, 8);
            g.fillStyle = '#facc15'; g.font = 'bold 26px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
            g.fillText(txt, w / 2, h / 2 + 1);
        });
        const plain = new THREE.MeshStandardMaterial({ color: '#3f5f2a', roughness: 0.8 });
        const mk = (txt) => { const l = new THREE.MeshStandardMaterial({ map: lbl(txt), roughness: 0.8 }); return [plain, l]; };
        AMMO_MATS = { RIFLE: mk('CARAB.'), SHOTGUN: mk('ESCOP.') };
        for (const [mat, [txt, col]] of Object.entries(MAT_BOX)) {
            const side = new THREE.MeshStandardMaterial({ color: col, roughness: 0.85 });
            const front = new THREE.MeshStandardMaterial({ map: canvas(128, 64, (g, w, h) => {
                g.fillStyle = col; g.fillRect(0, 0, w, h);
                g.fillStyle = '#fff'; g.font = 'bold 26px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
                g.fillText(txt, w / 2, h / 2 + 1);
            }), roughness: 0.85 });
            AMMO_MATS[mat] = [side, front];
        }
    }
    return AMMO_GEO;
}
// Todo el botín se dibuja con una InstancedMesh por clase (aro, haz, cada icono y cada caja): unas pocas órdenes de
// dibujo haya lo que haya en el suelo. Con un grupo de mallas por objeto eran 5 por arma, y al final de una partida
// (sobre todo en Reload, donde cada muerte deja otro botín) pasaban de 1.600 por fotograma.
const mats = {};
const ringMat = () => mats.ring || (mats.ring = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.55, depthWrite: false }));
// (forceSinglePass: con transparencia y dos caras, three lo dibujaría dos veces; en un haz que solo suma luz da igual)
const beamMat = () => mats.beam || (mats.beam = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.28, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true }));
// Icono que mira siempre a la cámara (como un Sprite, pero por instancias): la matriz solo lleva sitio y tamaño
function iconMat(key) {
    const k = 'icon:' + key;
    if (mats[k]) return mats[k];
    const m = mats[k] = new THREE.MeshBasicMaterial({ map: iconTex(key), transparent: true, depthWrite: false });
    m.onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader.replace('#include <project_vertex>', [
            'vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);',
            'mvPosition.xy += position.xy * length(instanceMatrix[0].xyz);',
            'gl_Position = projectionMatrix * mvPosition;'].join('\n'));
    };
    m.customProgramCacheKey = () => 'stf-loot-icon';
    return m;
}
function geos() {
    if (!RING_GEO) {
        RING_GEO = new THREE.RingGeometry(0.32, 0.42, 24); RING_GEO.rotateX(-Math.PI / 2);
        BEAM_GEO = new THREE.CylinderGeometry(0.07, 0.16, 3.2, 8, 1, true); BEAM_GEO.translate(0, 1.6, 0);
        ICON_GEO = new THREE.PlaneGeometry(1, 1);
    }
    return { ring: RING_GEO, beam: BEAM_GEO, icon: ICON_GEO };
}
const isBox = (l) => l.type === 'AMMO' || l.type === 'MAT' || l.type === 'MATS';
const COLORS = new Map();
const colorOf = (c) => COLORS.get(c) || COLORS.set(c, new THREE.Color(c)).get(c);
const START = 64;   // instancias por clase al empezar (si no caben, el doble)

export class FloorLootView {
    constructor(scene) {
        this.scene = scene;
        this.meshes = new Map();   // clase -> InstancedMesh
        this.items = new Map();    // id -> { x, y, z, phase, kind, ... }
        this.cards = new Map();    // id -> grupo (tarjetas de reboot: hay muy pocas)
        this.ids = [];
    }
    mesh(kind, need = 1) {
        const old = this.meshes.get(kind);
        if (old && old.instanceMatrix.count >= need) return old;
        const G = geos(), box = kind.startsWith('box:');
        const geo = box ? ammoBox() : kind.startsWith('icon:') ? G.icon : G[kind];
        const mat = box ? AMMO_MATS[kind.slice(4)] || AMMO_MATS.RIFLE : kind === 'ring' ? ringMat() : kind === 'beam' ? beamMat() : iconMat(kind.slice(5));
        let cap = old ? old.instanceMatrix.count : START;
        while (cap < need) cap *= 2;
        const m = new THREE.InstancedMesh(geo, mat, cap);
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        if (kind === 'ring' || kind === 'beam') m.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
        m.frustumCulled = false;   // (repartidas por todo el mapa)
        m.renderOrder = kind === 'ring' ? 0.001 : kind === 'beam' ? 0.003 : box ? 0 : 0.002;   // (siempre aro, icono y haz por encima)
        m.count = 0;
        if (old) { this.scene.remove(old); old.dispose(); }
        this.scene.add(m);
        this.meshes.set(kind, m);
        return m;
    }
    // Tarjeta de reboot: carné azul girando, con haz para verlo de lejos
    makeCard(v) {
        const g = new THREE.Group();
        const card = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.36, 0.04), new THREE.MeshBasicMaterial({ color: '#38bdf8' }));
        const strip = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.08, 0.05), new THREE.MeshBasicMaterial({ color: '#f8fafc' }));
        strip.position.y = 0.07;
        card.add(strip);
        card.position.y = 0.6;
        g.add(card);
        g.position.set(v.x, v.y, v.z);
        g.userData.spin = card;
        this.scene.add(g);
        return g;
    }
    // Datos de dibujo de un objeto (no cambia de sitio mientras está en el suelo)
    make(it) {
        const l = it.loot, v = { x: toWorldX(it.x), y: (typeof it.z === 'number' ? it.z : groundAt(it.x, it.y)) + 0.05, z: toWorldZ(it.y), phase: Math.random() * 6 };
        if (l.type === 'CARD') { v.kind = null; v.beam = '#38bdf8'; v.card = true; }
        else if (isBox(l)) v.kind = 'box:' + (l.ammo || l.mat);
        else {
            const item = l.type === 'ITEM';
            v.kind = 'icon:' + (item ? l.name : l.type);
            v.size = item ? 0.75 : 1.1;
            v.ring = item ? '#e2e8f0' : (RARITY_COL[l.rarity] || RARITY_COL.COMUN);
            if (!item) v.beam = v.ring;   // haz de luz de la rareza (se ve de lejos)
        }
        return v;
    }
    // Ha cambiado lo que hay en el suelo: quién va en cada malla, y aros y haces (que no se mueven)
    rebuild(list) {
        const items = new Map(), by = new Map(), rings = [], beams = [];
        for (const it of list) {
            const v = this.items.get(it.id) || this.make(it);
            items.set(it.id, v);
            if (v.kind) { if (!by.has(v.kind)) by.set(v.kind, []); by.get(v.kind).push(v); }
            if (v.ring) rings.push(v);
            if (v.beam) beams.push(v);
            if (v.card && !this.cards.has(it.id)) this.cards.set(it.id, this.makeCard(v));
        }
        for (const [id, g] of this.cards) if (!items.has(id)) { this.scene.remove(g); this.cards.delete(id); }
        this.items = items; this.by = by;
        for (const m of this.meshes.values()) m.count = 0;
        for (const [kind, vs, up] of [['ring', rings, 0.04], ['beam', beams, 0]]) {
            if (!vs.length) continue;
            const m = this.mesh(kind, vs.length), a = m.instanceMatrix.array;
            vs.forEach((v, i) => { place(a, i, 1, v.x, v.y + up, v.z); m.setColorAt(i, colorOf(v[kind])); });
            m.count = vs.length;
            m.instanceMatrix.needsUpdate = m.instanceColor.needsUpdate = true;
        }
        for (const [kind, vs] of by) this.mesh(kind, vs.length).count = vs.length;
    }
    update(match, now) {
        const list = match ? (match.floorLoot || []) : [], ids = this.ids;
        let same = ids.length === list.length;
        for (let i = 0; same && i < list.length; i++) same = ids[i] === list[i].id;
        if (!same) { this.ids = list.map(it => it.id); this.rebuild(list); }
        if (!list.length) return;
        for (const [kind, vs] of this.by) {
            const m = this.meshes.get(kind), a = m.instanceMatrix.array, box = kind.startsWith('box:');
            for (let i = 0; i < vs.length; i++) {
                const v = vs[i], t = now / 1000 + v.phase;
                if (box) place(a, i, 1, v.x, v.y + 0.16, v.z, t * 0.8);                      // las cajas giran
                else place(a, i, v.size, v.x, v.y + 0.6 + Math.sin(t * 2.2) * 0.08, v.z);    // lo demás flota
            }
            m.instanceMatrix.needsUpdate = true;
        }
        for (const [id, g] of this.cards) g.userData.spin.position.y = 0.6 + Math.sin((now / 1000 + this.items.get(id).phase) * 2.2) * 0.08;
    }
    clear() { this.update(null, 0); }
}
// Escribe la matriz i: tamaño s, sitio (x, y, z) y giro (alrededor de la vertical)
function place(a, i, s, x, y, z, turn = 0) {
    const o = i * 16, c = turn ? Math.cos(turn) * s : s, n = turn ? Math.sin(turn) * s : 0;
    a[o] = c; a[o + 1] = 0; a[o + 2] = -n; a[o + 3] = 0;
    a[o + 4] = 0; a[o + 5] = s; a[o + 6] = 0; a[o + 7] = 0;
    a[o + 8] = n; a[o + 9] = 0; a[o + 10] = c; a[o + 11] = 0;
    a[o + 12] = x; a[o + 13] = y; a[o + 14] = z; a[o + 15] = 1;
}

// Un objeto de cada tipo y rareza, para precalentar la GPU (Viewer3D.warmUp): así el primer arma,
// botiquín o munición que cae al suelo no tiene que compilar shaders ni subir texturas en plena
// partida. También empieza a cargar los iconos, que llegan en asíncrono.
export function lootWarmGroup() {
    const g = new THREE.Group(), view = new FloorLootView(g);
    const loots = [{ type: 'AMMO', ammo: 'RIFLE' }, { type: 'AMMO', ammo: 'SHOTGUN' }, { type: 'CARD' },
        ...Object.keys(MAT_BOX).map(mat => ({ type: 'MAT', mat }))];
    for (const name of Object.keys(ITEM_IMG)) loots.push({ type: 'ITEM', name });
    for (const type of ['RIFLE', 'SHOTGUN']) for (const rarity of Object.keys(RARITY_COL)) loots.push({ type, rarity });
    view.update({ floorLoot: loots.map((loot, k) => ({ id: -1 - k, x: 50, y: 50, z: 0, loot })) }, 0);
    return g;
}
