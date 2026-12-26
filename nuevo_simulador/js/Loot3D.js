// Dibujo 3D de los cofres y del loot del suelo (Loot.js). Lo usa Viewer3D (y por tanto PlayView).
//  · Cofres: madera de tablones con herrajes dorados, tapa curva y cerradura (texturas en canvas,
//    sin imágenes externas), con un brillo dorado suave en los herrajes.
//  · Suelo: cada objeto flota girando sobre el suelo con su icono, y un haz de luz del color de
//    su rareza (armas) para verlo de lejos; la munición y los materiales, su dibujo del HUD, más pequeño.
import * as THREE from 'three';
import { groundAt, toWorldX, toWorldZ } from './Terrain3D.js';

const RARITY_COL = { COMUN: '#cbd5e1', ESPECIAL: '#22c55e', SUPERESPECIAL: '#3b82f6', EPICO: '#a855f7', LEGENDARIO: '#f59e0b' };
const ITEM_IMG = {
    RIFLE: 'rifle', SHOTGUN: 'shotgun', MINI_SHIELD: 'mini_shield', BIG_SHIELD: 'big_shield',
    MEDKIT: 'medkit', BANDAGE: 'bandage', CHUG_SPLASH: 'chug_splash', SHOCKWAVE: 'shockwave',
};
// Munición y materiales: [dibujo, ancho / alto de la imagen]
const PILE_IMG = {
    RIFLE: ['municion_mediana', 154 / 237], SHOTGUN: ['cartuchos', 219 / 239],
    wood: ['madera', 381 / 384], stone: ['piedra', 372 / 384], metal: ['metal', 311 / 384],
};
const PILE_H = 0.62, PILE_Y = 0.42;   // m: alto del dibujo y altura a la que flota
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
function iconTex(f) {
    if (!texCache.has(f)) {
        const t = f ? new THREE.TextureLoader().load(`img/items/${f}.png`) : null;
        if (t) t.colorSpace = THREE.SRGBColorSpace;
        texCache.set(f, t);
    }
    return texCache.get(f);
}
let BEAM_GEO = null, RING_GEO = null;
const beamMats = new Map(), ringMats = new Map(), spriteMats = new Map();
function beamMat(col) {
    if (!beamMats.has(col)) beamMats.set(col, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.28, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
    return beamMats.get(col);
}
function ringMat(col) {
    if (!ringMats.has(col)) ringMats.set(col, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.55, depthWrite: false, side: THREE.DoubleSide }));
    return ringMats.get(col);
}
function spriteMat(f) {
    if (!spriteMats.has(f)) spriteMats.set(f, new THREE.SpriteMaterial({ map: iconTex(f), transparent: true, depthWrite: false }));
    return spriteMats.get(f);
}

export class FloorLootView {
    constructor(scene) {
        this.scene = scene;
        this.items = new Map();   // id -> { group, spin }
    }
    make(it) {
        const l = it.loot, g = new THREE.Group();
        let spin = null;
        if (l.type === 'CARD') {   // tarjeta de reboot: carné azul girando, con haz para verlo de lejos
            const card = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.36, 0.04), new THREE.MeshBasicMaterial({ color: '#38bdf8' }));
            const strip = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.08, 0.05), new THREE.MeshBasicMaterial({ color: '#f8fafc' }));
            strip.position.y = 0.07;
            card.add(strip);
            card.position.y = 0.6;
            g.add(card);
            spin = card;
            if (!BEAM_GEO) { BEAM_GEO = new THREE.CylinderGeometry(0.07, 0.16, 3.2, 8, 1, true); BEAM_GEO.translate(0, 1.6, 0); }
            g.add(new THREE.Mesh(BEAM_GEO, beamMat('#38bdf8')));
        } else if (l.type === 'AMMO' || l.type === 'MAT' || l.type === 'MATS') {
            const [img, ratio] = PILE_IMG[l.ammo || l.mat] || PILE_IMG.RIFLE;
            const sp = new THREE.Sprite(spriteMat(img));
            sp.scale.set(PILE_H * ratio, PILE_H, 1);
            g.add(sp);
            spin = sp;
        } else {
            const key = l.type === 'ITEM' ? l.name : l.type;
            const col = l.type === 'ITEM' ? '#e2e8f0' : (RARITY_COL[l.rarity] || RARITY_COL.COMUN);
            const sp = new THREE.Sprite(spriteMat(ITEM_IMG[key]));
            sp.scale.setScalar(l.type === 'ITEM' ? 0.75 : 1.1);
            sp.position.y = 0.6;
            g.add(sp);
            spin = sp;
            if (!RING_GEO) { RING_GEO = new THREE.RingGeometry(0.32, 0.42, 24); RING_GEO.rotateX(-Math.PI / 2); }
            const ring = new THREE.Mesh(RING_GEO, ringMat(col));
            ring.position.y = 0.04;
            g.add(ring);
            if (l.type !== 'ITEM') {   // haz de luz de la rareza (se ve de lejos)
                if (!BEAM_GEO) { BEAM_GEO = new THREE.CylinderGeometry(0.07, 0.16, 3.2, 8, 1, true); BEAM_GEO.translate(0, 1.6, 0); }
                g.add(new THREE.Mesh(BEAM_GEO, beamMat(col)));
            }
        }
        g.position.set(toWorldX(it.x), (typeof it.z === 'number' ? it.z : groundAt(it.x, it.y)) + 0.05, toWorldZ(it.y));
        this.scene.add(g);
        return { group: g, spin, phase: Math.random() * 6, y: l.type === 'AMMO' || l.type === 'MAT' || l.type === 'MATS' ? PILE_Y : 0.6 };
    }
    update(match, now) {
        const list = match ? (match.floorLoot || []) : [];
        const seen = new Set();
        for (const it of list) {
            seen.add(it.id);
            let v = this.items.get(it.id);
            if (!v) { v = this.make(it); this.items.set(it.id, v); }
            const t = now / 1000 + v.phase;
            v.spin.position.y = v.y + Math.sin(t * 2.2) * 0.08;
        }
        for (const [id, v] of this.items) {
            if (seen.has(id)) continue;
            this.scene.remove(v.group);
            this.items.delete(id);
        }
    }
    clear() { this.update(null, 0); }
}

// Un objeto de cada tipo y rareza, para precalentar la GPU (Viewer3D.warmUp): así el primer arma,
// botiquín o munición que cae al suelo no tiene que compilar shaders ni subir texturas en plena
// partida. También empieza a cargar los iconos, que llegan en asíncrono.
export function lootWarmGroup() {
    const g = new THREE.Group(), view = { scene: g };
    const loots = [{ type: 'AMMO', ammo: 'RIFLE' }, { type: 'AMMO', ammo: 'SHOTGUN' },
        ...['wood', 'stone', 'metal'].map(mat => ({ type: 'MAT', mat }))];
    for (const name of Object.keys(ITEM_IMG)) loots.push({ type: 'ITEM', name });
    for (const type of ['RIFLE', 'SHOTGUN']) for (const rarity of Object.keys(RARITY_COL)) loots.push({ type, rarity });
    loots.forEach((loot, k) => FloorLootView.prototype.make.call(view, { id: -1 - k, x: 50, y: 50, z: 0, loot }));
    return g;
}
