// Vigía de tormentas (vigias.js): torre meteorológica (tres patas de acero con un globo de tormenta dentro) y su barómetro. Diseño original del juego, hecho por
// código. Lo fijo son dos modelos de los objetos 'vigia' y 'vigiaConsola' (Models3D), indestructibles; lo que se mueve (anemómetro, nubes, rayos y aguja) lo
// lleva VigiasView. Metros; base en y = 0; el barómetro queda al sur (+Z).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { at, box, cyl, tor } from './Outfit3D.js';
import { groundAt, toWorldX, toWorldZ } from './Terrain3D.js';
import { vigiaObject, vigiaFree, USE_MS } from './vigias.js';

const PI = Math.PI, H = [PI / 2, 0, 0];
const C = { stone: '#b9b0a2', stone2: '#8f877b', cream: '#f4e9d2', coral: '#e8694a', copper: '#3fa08e', brass: '#d6a23f', dark: '#4a423b', wood: '#6b6157', steel: '#ddd3bf', steel2: '#9a8f80', ink: '#22303a' };
export const TOWER = [6.6, 23, 6.6], CONSOLE = [1.6, 1.25, 1];
const TOP = 23.3, LAMP = 12.7;

const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.05 });
const steelMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.45 });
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
// Tres patas rectas de acero: radio en cada nudo (abajo se cierran, jaula recta en el globo, y se cierran arriba)
const NODES = [[0.5, 2.7], [5.2, 2.3], [10, 1.95], [15, 1.95], [19.5, 1]];
const nodeAt = (k, i) => { const a = PI / 3 + k * PI * 2 / 3, [y, r] = NODES[i]; return new THREE.Vector3(Math.sin(a) * r, y, Math.cos(a) * r); };
// Viga de sección rectangular entre dos puntos, con su cara hacia fuera del eje de la torre
function beam(p, q, w, d, off = 0) {
    const y = q.clone().sub(p), l = y.length(); y.normalize();
    const m = p.clone().add(q).multiplyScalar(0.5), z = new THREE.Vector3(m.x, 0, m.z).addScaledVector(y, -(m.x * y.x + m.z * y.z)).normalize();
    return new THREE.BoxGeometry(w, l, d).translate(0, 0, off).applyMatrix4(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(y, z), y, z).setPosition(m));
}
function towerGeo() {
    const { put, done } = bag();          // pintado
    const M = bag(), steel = M.put;       // acero visto
    // Cimentación de hormigón (baja 2 m: el terreno no es llano) y chapa perimetral
    put(C.stone2, cyl(3.2, 3.3, 2.6, [0, -0.8, 0], null, 6));
    steel(C.steel2, cyl(3.28, 3.28, 0.16, [0, 0.46, 0], null, 6));
    for (let k = 0; k < 3; k++) {
        // Patas en H: alma y dos alas
        for (let i = 0; i < NODES.length - 1; i++) {
            const p = nodeAt(k, i), q = nodeAt(k, i + 1);
            steel(C.steel2, beam(p, q, 0.14, 0.4));
            steel(C.steel, [beam(p, q, 0.52, 0.1, 0.22), beam(p, q, 0.52, 0.1, -0.22)]);
        }
        const a = PI / 3 + k * PI * 2 / 3;
        steel(C.steel2, box(1.15, 0.14, 1.15, [0, 0.6, NODES[0][1]], null, 0.02).rotateY(a));
        for (const x of [-0.42, 0.42]) for (const z of [-0.42, 0.42]) steel(C.steel, cyl(0.07, 0.07, 0.18, [x, 0.74, NODES[0][1] + z], null, 6).rotateY(a));
        // Nudos: placa pintada con cuatro pernos
        for (let i = 1; i < 4; i++) {
            const [y, r] = NODES[i];
            put(C.coral, box(0.8, 0.8, 0.08, [0, y, r + 0.32], null, 0.02).rotateY(a));
            for (const x of [-0.27, 0.27]) for (const h of [-0.27, 0.27]) steel(C.steel, cyl(0.055, 0.055, 0.08, [x, y + h, r + 0.39], H, 6).rotateY(a));
        }
        // Marcos horizontales y una riostra por cara
        for (let i = 1; i < 4; i++) steel(C.steel, beam(nodeAt(k, i), nodeAt((k + 1) % 3, i), 0.26, 0.2));
        steel(C.steel2, [beam(nodeAt(k, 0), nodeAt((k + 1) % 3, 1), 0.16, 0.12), beam(nodeAt((k + 1) % 3, 1), nodeAt(k, 2), 0.16, 0.12), beam(nodeAt(k, 3), nodeAt((k + 1) % 3, 4), 0.14, 0.1)]);
        // Brazos rectos de la cuna y del aro de encima
        const n = nodeAt(k, 2), t = nodeAt(k, 3), u = (v, r, y) => new THREE.Vector3(v.x / 1.95 * r, y, v.z / 1.95 * r);
        steel(C.dark, [beam(n, u(n, 1, 11.05), 0.16, 0.16), beam(t, u(t, 0.8, 14.35), 0.16, 0.16)]);
    }
    // Mástil cuadrado con escalera de servicio
    steel(C.dark, box(0.42, 9.9, 0.42, [0, 5.4, 0], null, 0.02));
    for (let y = 1.2; y < 9.6; y += 0.45) steel(C.steel, rod([-0.3, y, -0.42], [0.3, y, -0.42], 0.03, 5));
    for (const x of [-0.3, 0.3]) steel(C.steel, box(0.07, 9.2, 0.07, [x, 5.2, -0.42], null, 0.01));
    // Esfera grande, al sur
    steel(C.dark, box(0.22, 0.22, 2, [0, 6.9, 1], null, 0.02));
    steel(C.steel2, cyl(1.35, 1.35, 0.34, [0, 6.9, 2.05], H, 12));
    put('#fff8e6', cyl(1.14, 1.14, 0.06, [0, 6.9, 2.25], H, 32));
    for (let i = 0; i < 11; i++) { const a = (-0.75 + i * 0.15) * PI; put(i < 4 ? C.copper : i < 7 ? C.brass : C.coral, box(0.1, i % 5 ? 0.2 : 0.34, 0.04, [0, 0.92, 0], null, 0.01).rotateZ(-a).translate(0, 6.9, 2.3)); }
    put(C.ink, [cyl(0.12, 0.12, 0.12, [0, 6.9, 2.32], H, 14), box(0.09, 0.95, 0.04, [0, 0.36, 0], null, 0.01).rotateZ(-0.7).translate(0, 6.9, 2.34)]);
    // Cuna y aro del globo
    steel(C.steel2, [cyl(0.6, 0.34, 0.5, [0, 10.45, 0], null, 12), tor(1.05, 0.1, [0, 11.1, 0], H), tor(0.8, 0.09, [0, 14.35, 0], H)]);
    // Plataforma de chapa con barandilla
    steel(C.dark, cyl(1.95, 1.95, 0.16, [0, 16.6, 0], null, 12));
    for (let i = 0; i < 12; i++) steel(C.steel, rod([0, 16.65, 1.85], [0, 17.6, 1.85], 0.04, 5).rotateY(i * PI / 6));
    for (const y of [17.1, 17.6]) steel(C.steel, new THREE.TorusGeometry(1.85, 0.045, 5, 12).rotateX(PI / 2).rotateY(PI / 6).translate(0, y, 0));
    // Remate facetado, eje del anemómetro y caja de instrumentos
    steel(C.steel2, cyl(1.45, 1.45, 0.24, [0, 19.5, 0], null, 6));
    put(C.copper, new THREE.CylinderGeometry(0.4, 1.4, 1.3, 6).toNonIndexed().translate(0, 20.27, 0));
    steel(C.steel, [cyl(0.12, 0.18, 2.6, [0, 22, 0], null, 10), cyl(0.3, 0.3, 0.3, [0, 21.1, 0], null, 6)]);
    put(C.coral, box(0.8, 1, 0.5, [0, 17.3, -1.1], null, 0.05));
    // Veleta de chapa y manga de viento
    steel(C.steel, [rod([0, 18.4, 0.6], [0, 18.4, 3.1], 0.06, 6).rotateY(2.2), rod([0, 16.4, 1.4], [0, 16.7, 3.1], 0.06, 6).rotateY(4.4)]);
    put(C.coral, box(0.06, 0.7, 0.9, [0, 18.4, 3], null, 0.02).rotateY(2.2));
    for (let i = 0; i < 4; i++) put(i % 2 ? C.cream : C.coral, new THREE.CylinderGeometry(0.3 - i * 0.05, 0.35 - i * 0.05, 0.42, 12).rotateZ(-PI / 2 - 0.25).translate(0.25 + i * 0.4, 16.65 - i * 0.1, 3.1).rotateY(4.4));
    return [{ geo: done(), mat }, { geo: M.done(), mat: steelMat }];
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
    ['@vigia', { parts: towerGeo(), size: new THREE.Vector3(...TOWER) }],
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
const PUFF = new THREE.SphereGeometry(1, 10, 8);
const BOLT = mergeGeometries([[[0.1, 0.1, 0], [0.75, -0.25, 0.1]], [[0.75, -0.25, 0.1], [0.6, -0.6, 0.15]], [[0.6, -0.6, 0.15], [1.1, -1, 0.1]]].map(([p, q]) => rod(p, q, 0.045, 5)));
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
            const rotor = makeRotor(); rotor.position.y = TOP; rotor.scale.setScalar(1.25);
            const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.42, 16, 12), lit); lamp.position.y = LAMP;
            const orb = new THREE.Mesh(new THREE.SphereGeometry(1.7, 28, 20), new THREE.MeshStandardMaterial({ color: '#8f86d8', transparent: true, opacity: 0.4, roughness: 0.05, depthWrite: false })); orb.position.y = LAMP;
            // Borrasca de dentro: tres brazos de nubes en espiral, y un rayo que parpadea
            const storm = new THREE.Group(); storm.position.y = LAMP;
            for (let k = 0; k < 3; k++) for (let i = 0; i < 7; i++) {
                const a = k * PI * 2 / 3 + i * 0.36, r = 0.55 + i * 0.12, q = new THREE.Mesh(PUFF, cloudMat);
                q.position.set(Math.cos(a) * r, Math.sin(i * 1.3 + k) * 0.16, Math.sin(a) * r); q.scale.setScalar(0.5 - i * 0.045); storm.add(q);
            }
            const bolt = new THREE.Mesh(BOLT, lit); bolt.position.y = LAMP;
            const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.05, 6, 48).rotateX(PI / 2), wave); ring.position.y = LAMP; ring.visible = false;
            top.add(rotor, storm, lamp, bolt, orb, ring);
            const globe = new THREE.Mesh(new THREE.SphereGeometry(0.4, 20, 14), glass); globe.position.set(-0.22, 1.6, -0.04);
            const cloud = new THREE.Group(); cloud.position.copy(globe.position);
            for (let i = 0; i < 9; i++) { const a = i * 0.9, r = 0.06 + i * 0.022, q = new THREE.Mesh(new THREE.SphereGeometry(0.055 + (i % 3) * 0.018, 8, 6), cloudMat); q.position.set(Math.cos(a) * r, (i % 4) * 0.035 - 0.05, Math.sin(a) * r); cloud.add(q); }
            const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), lit); bulb.position.set(0.28, 1.2, 0.25);
            const needle = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.17, 0.015).translate(0, 0.06, 0), new THREE.MeshBasicMaterial({ color: C.ink })); needle.position.set(0, 0.62, 0.455);
            desk.add(globe, cloud, bulb, needle);
            this.scene.add(top, desk);
            this.list.push({ v, top, desk, rotor, storm, bolt, ring, cloud, needle, lit, wave, own: [lit, glass, orb.material, cloudMat, wave, needle.material], ob: undefined, spin: 0, wind: v.usedBy != null ? 3.4 : 0 });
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
            // Arriba solo gira si alguien ha activado esta torre: se ve desde lejos si merece la pena acercarse
            o.wind += ((used ? 3.4 : 0) - o.wind) * Math.min(1, dt * 1.2);
            o.rotor.rotation.y -= o.wind * dt;
            o.cloud.rotation.y = o.spin * 1.6;
            o.storm.rotation.y = -o.spin * 0.8;
            o.bolt.visible = Math.sin(t * 5.3) * Math.sin(t * 2.1 + 1) > (used || reader ? 0.25 : 0.7);
            o.bolt.rotation.y = Math.floor(t * 2) * 2.4;
            o.needle.rotation.z = used ? -1.9 + Math.sin(t * 7) * 0.05 : reader ? 1.9 - k * 3.8 : 1.6 + Math.sin(t * 1.3) * 0.25;
            const free = vigiaFree(v), pulse = used ? 0.75 : free ? 0.75 + 0.5 * Math.max(0, Math.sin(t * 2.4)) : 0.12;
            o.lit.color.copy(used ? USED : FREE).multiplyScalar(pulse + k);
            const w = used ? (now - v.usedAt) / 1600 : 1;                       // onda al leerlo: se ve desde lejos
            o.ring.visible = w >= 0 && w < 1;
            if (o.ring.visible) { o.ring.scale.setScalar(1.5 + w * 26); o.wave.opacity = (1 - w) * 0.7; }
        }
    }
}
