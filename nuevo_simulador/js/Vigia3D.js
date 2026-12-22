// Vigía de tormentas (vigias.js): faro meteorológico y su barómetro. Diseño original del juego, hecho por
// código. Lo fijo son dos modelos de los objetos rompibles 'vigia' y 'vigiaConsola' (Models3D), así que se
// pican, se rompen y desaparecen como todo; lo que se mueve (anemómetro, luz del faro, globo y aguja) lo
// lleva VigiasView. Metros; base en y = 0; el barómetro queda al sur (+Z).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { at, box, cyl, tor } from './Outfit3D.js';
import { groundAt, toWorldX, toWorldZ } from './Terrain3D.js';
import { vigiaObject, vigiaFree, USE_MS } from './vigias.js';

const PI = Math.PI, H = [PI / 2, 0, 0];
const C = { stone: '#b9b0a2', stone2: '#8f877b', cream: '#f4e9d2', coral: '#e8694a', copper: '#3fa08e', brass: '#d6a23f', dark: '#3a3f47', wood: '#8a5a34', ink: '#22303a' };
export const TOWER = [4.8, 19, 4.8], CONSOLE = [1.6, 1.25, 1];
const TOP = 21.2, LAMP = 17.1;

const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.05 });
function bag() {
    const list = [];
    const put = (color, gs) => {
        const c = new THREE.Color(color);
        for (let g of [].concat(gs)) {
            if (g.index) g = g.toNonIndexed();
            const n = g.attributes.position.count, a = new Float32Array(n * 3);
            for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
            g.setAttribute('color', new THREE.BufferAttribute(a, 3));
            for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'color'].includes(k)) g.deleteAttribute(k);
            list.push(g);
        }
    };
    return { put, done: () => mergeGeometries(list) };
}
const rod = (p, q, r, n = 7) => {
    const A = new THREE.Vector3(...p), d = new THREE.Vector3(...q).sub(A), l = d.length();
    return new THREE.CylinderGeometry(r, r, l, n).translate(0, l / 2, 0).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(l))).translate(...p);
};
const radius = (y) => 1.75 - 0.55 * (y - 3) / 12;           // del fuste, que se estrecha hacia arriba

function towerGeo() {
    const { put, done } = bag();
    // Zócalo de sillares (baja 2 m: el terreno no es llano) y escalón
    put(C.stone2, cyl(2.4, 2.4, 2.5, [0, -0.75, 0], null, 12));
    for (let r = 0; r < 4; r++) for (let i = 0; i < 12; i++) {
        const a = (i + (r % 2) / 2) * PI / 6, R = 2.12 - r * 0.07;
        put((i * 7 + r * 5) % 3 ? C.stone : '#a89f91', box(1.02, 0.6, 0.55, [0, 0, R], null, 0.07).rotateY(a).translate(0, 0.78 + r * 0.62, 0));
    }
    put(C.coral, cyl(1.95, 2.1, 0.22, [0, 3.1, 0], null, 28));
    // Fuste con una banda en espiral
    put(C.cream, cyl(radius(15), radius(3), 12, [0, 9.2, 0], null, 28));
    for (let i = 0; i < 72; i++) {
        const y = 3.6 + i * 11 / 72, a = i / 72 * PI * 4.5, r = radius(y) + 0.02;
        put(C.coral, box(0.5, 0.75, 0.1, [0, 0, r], null, 0.03).rotateY(a).translate(0, y, 0));
    }
    for (const [y, a] of [[5.4, 2.4], [8.6, 0.9], [11.8, -1.1], [6.8, -2]]) {
        put(C.wood, box(0.85, 1.25, 0.16, [0, y, radius(y) + 0.02], null, 0.05).rotateY(a));
        put('#ffd98a', box(0.55, 0.95, 0.2, [0, y, radius(y) + 0.03], null, 0.05).rotateY(a));
    }
    // Puerta y gran esfera de barómetro, hacia el sur
    put(C.wood, [box(1.25, 2.1, 0.25, [0, 1.35, 2.3], null, 0.08), at(new THREE.CylinderGeometry(0.625, 0.625, 0.25, 18, 1, false).rotateX(PI / 2), [0, 2.35, 2.3])]);
    put(C.brass, [tor(0.14, 0.03, [0.4, 1.35, 2.45], null), cyl(1.28, 1.28, 0.3, [0, 12.6, radius(12.6) + 0.1], H, 28)]);
    put('#fff8e6', cyl(1.1, 1.1, 0.06, [0, 12.6, radius(12.6) + 0.27], H, 28));
    for (let i = 0; i < 9; i++) { const a = (-0.75 + i * 0.1875) * PI; put(i < 3 ? C.copper : i < 6 ? C.brass : C.coral, box(0.1, 0.26, 0.04, [0, 0.88, 0], null, 0.01).rotateZ(-a).translate(0, 12.6, radius(12.6) + 0.31)); }
    // Galería con barandilla sobre ménsulas
    for (let i = 0; i < 10; i++) put(C.wood, rod([0, 14.2, 1.15], [0, 15.2, 2], 0.09).rotateY(i * PI / 5));
    put(C.wood, cyl(2.15, 2.05, 0.24, [0, 15.35, 0], null, 24));
    for (let i = 0; i < 14; i++) put(C.brass, rod([0, 15.45, 2.02], [0, 16.3, 2.02], 0.035).rotateY(i * PI / 7));
    put(C.brass, [tor(2.02, 0.05, [0, 16.3, 0], H), tor(2.02, 0.03, [0, 15.9, 0], H)]);
    // Cabina de la luz: montantes y cúpula de cobre con costillas
    for (let i = 0; i < 6; i++) put(C.dark, rod([0, 15.4, 1.08], [0, 18, 1.08], 0.06).rotateY(i * PI / 3));
    put(C.dark, [cyl(1.15, 1.15, 0.3, [0, 15.6, 0], null, 24)]);
    put(C.copper, [at(new THREE.SphereGeometry(1.45, 24, 10, 0, PI * 2, 0, PI / 2).scale(1, 0.85, 1), [0, 17.95, 0]), cyl(1.5, 1.5, 0.16, [0, 17.95, 0], null, 24)]);
    for (let i = 0; i < 8; i++) put('#2f8475', at(new THREE.TorusGeometry(1.45, 0.045, 5, 12, PI / 2).scale(1, 0.85, 1)).rotateY(i * PI / 4).translate(0, 17.97, 0));
    put(C.brass, [cyl(0.09, 0.14, 2.2, [0, 20.1, 0]), at(new THREE.SphereGeometry(0.24, 12, 8), [0, 19.25, 0])]);
    return done();
}

function consoleGeo() {
    const { put, done } = bag();
    put(C.stone2, box(1.6, 0.9, 1, [0, -0.35, 0], null, 0.05));
    put(C.wood, box(1.35, 0.95, 0.75, [0, 0.55, 0], null, 0.08));
    for (const x of [-0.66, 0.66]) for (const z of [-0.36, 0.36]) put(C.brass, cyl(0.06, 0.08, 1.05, [x, 0.55, z], null, 10));
    put(C.copper, box(1.5, 0.14, 0.92, [0, 1.08, 0], null, 0.05));
    put(C.brass, [cyl(0.42, 0.5, 0.14, [-0.22, 1.2, -0.04], null, 22), cyl(0.27, 0.27, 0.08, [0, 0.62, 0.38], H, 20), rod([0.55, 1.1, 0.1], [0.55, 1.45, 0.24], 0.03)]);
    put('#fff8e6', cyl(0.22, 0.22, 0.03, [0, 0.62, 0.43], H, 20));
    put(C.coral, [at(new THREE.SphereGeometry(0.09, 10, 8), [0.55, 1.5, 0.26]), box(0.32, 0.12, 0.05, [-0.42, 0.62, 0.39], null, 0.02), box(0.32, 0.12, 0.05, [0.42, 0.62, 0.39], null, 0.02)]);
    return done();
}
export const vigiaModels = () => new Map([
    ['@vigia', { parts: [{ geo: towerGeo(), mat }], size: new THREE.Vector3(...TOWER) }],
    ['@vigiaConsola', { parts: [{ geo: consoleGeo(), mat }], size: new THREE.Vector3(...CONSOLE) }],
]);

// ---------- Lo que se mueve ----------
let rotorGeo = null;
function makeRotor() {
    if (!rotorGeo) {
        const { put, done } = bag();
        put(C.brass, at(new THREE.SphereGeometry(0.2, 12, 8)));
        for (let i = 0; i < 3; i++) {
            const a = i * PI * 2 / 3;
            put(C.brass, rod([0, 0, 0.1], [0, 0, 2.3], 0.055).rotateY(a));
            put(i ? C.coral : C.cream, at(new THREE.SphereGeometry(0.6, 16, 8, 0, PI * 2, 0, PI / 2).rotateZ(-PI / 2)).translate(0, 0, 2.5).rotateY(a));
            put(C.dark, at(new THREE.SphereGeometry(0.54, 16, 8, 0, PI * 2, 0, PI / 2).rotateZ(-PI / 2).scale(0.2, 1, 1)).translate(0, 0, 2.5).rotateY(a));
        }
        rotorGeo = done();
    }
    const m = new THREE.Mesh(rotorGeo, rotorMat);
    m.castShadow = true;
    return m;
}
const rotorMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.15, side: THREE.DoubleSide });
const FREE = new THREE.Color('#ffb648'), USED = new THREE.Color('#58e0c4');

export class VigiasView {
    constructor(scene) { this.scene = scene; this.list = []; this.match = null; }
    clear() { for (const o of this.list) { this.scene.remove(o.top, o.desk); for (const m of o.own) m.dispose(); } this.list = []; }
    build(match) {
        this.clear();
        this.match = match;
        for (const v of match?.vigias || []) {
            const lit = new THREE.MeshBasicMaterial({ color: FREE.clone() }), glass = new THREE.MeshStandardMaterial({ color: '#d8f6ff', transparent: true, opacity: 0.28, roughness: 0.05, depthWrite: false });
            const cloudMat = new THREE.MeshStandardMaterial({ color: '#e9eef5', roughness: 1, emissive: '#6d5fb8', emissiveIntensity: 0.35 });
            const wave = new THREE.MeshBasicMaterial({ color: USED, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
            const top = new THREE.Group(), desk = new THREE.Group();
            const rotor = makeRotor(); rotor.position.y = TOP;
            const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.62, 16, 12), lit); lamp.position.y = LAMP;
            const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.05, 6, 48).rotateX(PI / 2), wave); ring.position.y = LAMP; ring.visible = false;
            top.add(rotor, lamp, ring);
            const globe = new THREE.Mesh(new THREE.SphereGeometry(0.4, 20, 14), glass); globe.position.set(-0.22, 1.6, -0.04);
            const cloud = new THREE.Group(); cloud.position.copy(globe.position);
            for (let i = 0; i < 9; i++) { const a = i * 0.9, r = 0.06 + i * 0.022, q = new THREE.Mesh(new THREE.SphereGeometry(0.055 + (i % 3) * 0.018, 8, 6), cloudMat); q.position.set(Math.cos(a) * r, (i % 4) * 0.035 - 0.05, Math.sin(a) * r); cloud.add(q); }
            const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), lit); bulb.position.set(0.28, 1.2, 0.25);
            const needle = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.17, 0.015).translate(0, 0.06, 0), new THREE.MeshBasicMaterial({ color: C.ink })); needle.position.set(0, 0.62, 0.455);
            desk.add(globe, cloud, bulb, needle);
            this.scene.add(top, desk);
            this.list.push({ v, top, desk, rotor, ring, cloud, needle, lit, wave, own: [lit, glass, cloudMat, wave, needle.material], ob: undefined, spin: 0 });
        }
    }
    // Los objetos rompibles del mapa (se buscan una vez, con el mundo ya montado)
    find(o, objects) {
        o.ob = vigiaObject(o.v) || null;
        o.tower = objects.find(b => b.name === 'vigia' && Math.hypot(b.x - o.v.tx, b.y - o.v.ty) < 0.5) || null;
        const put = (g, ob, x, y) => g.position.set(toWorldX(x), ob ? ob.items.reduce((m, it) => Math.min(m, it[1]), Infinity) : groundAt(x, y), toWorldZ(y));
        put(o.top, o.tower, o.v.tx, o.v.ty); put(o.desk, o.ob, o.v.x, o.v.y);
    }
    update(match, dt, now, World) {
        if (match !== this.match || (match?.vigias || []).length !== this.list.length) this.build(match);
        for (const o of this.list) {
            const v = o.v = match.vigias.find(q => q.id === o.v.id) || o.v;     // (en red, la lista puede ser otra)
            if (o.objects !== World.objects) { o.objects = World.objects; this.find(o, World.objects || []); }
            o.top.visible = !!o.tower && o.tower.alive !== false;
            o.desk.visible = !!o.ob && o.ob.alive !== false;
            const used = v.usedBy != null, reader = !used && match.participants.find(p => p.vigia && p.vigia.id === v.id);
            const k = reader ? Math.min(1, (now - reader.vigia.at) / USE_MS) : 0, t = now / 1000;
            o.spin += dt * (used ? 3.4 : 1.1 + k * 6);
            o.rotor.rotation.y = -o.spin;
            o.cloud.rotation.y = o.spin * 1.6;
            o.needle.rotation.z = used ? -1.9 + Math.sin(t * 7) * 0.05 : reader ? 1.9 - k * 3.8 : 1.6 + Math.sin(t * 1.3) * 0.25;
            const free = vigiaFree(v), pulse = used ? 0.75 : free ? 0.75 + 0.5 * Math.max(0, Math.sin(t * 2.4)) : 0.12;
            o.lit.color.copy(used ? USED : FREE).multiplyScalar(pulse + k);
            const w = used ? (now - v.usedAt) / 1600 : 1;                       // onda al leerlo: se ve desde lejos
            o.ring.visible = w >= 0 && w < 1;
            if (o.ring.visible) { o.ring.scale.setScalar(1.5 + w * 26); o.wave.opacity = (1 - w) * 0.7; }
        }
    }
}
