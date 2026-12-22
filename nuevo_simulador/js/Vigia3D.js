// Vigía de tormentas (vigias.js): torre meteorológica (tres patas en remolino con un globo de tormenta dentro) y su barómetro. Diseño original del juego, hecho por
// código. Lo fijo son dos modelos de los objetos rompibles 'vigia' y 'vigiaConsola' (Models3D), así que se
// pican, se rompen y desaparecen como todo; lo que se mueve (anemómetro, nubes, rayos y aguja) lo
// lleva VigiasView. Metros; base en y = 0; el barómetro queda al sur (+Z).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { at, box, cyl, tor } from './Outfit3D.js';
import { groundAt, toWorldX, toWorldZ } from './Terrain3D.js';
import { vigiaObject, vigiaFree, USE_MS } from './vigias.js';

const PI = Math.PI, H = [PI / 2, 0, 0];
const C = { stone: '#b9b0a2', stone2: '#8f877b', cream: '#f4e9d2', coral: '#e8694a', copper: '#3fa08e', brass: '#d6a23f', dark: '#3a3f47', wood: '#8a5a34', ink: '#22303a' };
export const TOWER = [6.6, 23, 6.6], CONSOLE = [1.6, 1.25, 1];
const TOP = 23.3, LAMP = 12.7;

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
// Tres patas retorcidas como un remolino: radio y giro de cada una según la altura
const PROFILE = [[0, 2.75], [4, 2.25], [8, 1.95], [12.5, 2.35], [17, 1.5], [19.6, 0.95]];
export function legAt(k, y) {
    let i = 0;
    while (i < PROFILE.length - 2 && y > PROFILE[i + 1][0]) i++;
    const [y0, r0] = PROFILE[i], [y1, r1] = PROFILE[i + 1], t = Math.min(1, Math.max(0, (y - y0) / (y1 - y0))), e = t * t * (3 - 2 * t);
    const r = r0 + (r1 - r0) * e, a = 0.3 + k * PI * 2 / 3 + y * 0.135;
    return [Math.sin(a) * r, y, Math.cos(a) * r];
}
function towerGeo() {
    const { put, done } = bag();
    // Plataforma de sillares (baja 2 m: el terreno no es llano)
    put(C.stone2, cyl(3.25, 3.35, 2.6, [0, -0.8, 0], null, 18));
    for (let i = 0; i < 18; i++) put(i % 3 ? C.stone : '#a89f91', box(1.12, 0.42, 0.75, [0, 0.42, 2.95], null, 0.07).rotateY(i * PI / 9));
    put(C.copper, tor(2.45, 0.07, [0, 0.52, 0], H));
    // Patas: tubo curvo con abrazaderas y pie de piedra
    for (let k = 0; k < 3; k++) {
        const pts = []; for (let y = 0; y <= 19.6; y += 0.7) pts.push(new THREE.Vector3(...legAt(k, y)));
        put(C.cream, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 56, 0.38, 10));
        const f = legAt(k, 0.6);
        put(C.stone, cyl(0.55, 0.75, 0.9, [f[0], 0.85, f[2]], null, 12));
        for (const y of [2.4, 5.2, 9.4, 15.2, 17.8]) {
            const p = new THREE.Vector3(...legAt(k, y)), q = new THREE.Vector3(...legAt(k, y + 0.45)), d = q.clone().sub(p).normalize();
            put(C.coral, new THREE.CylinderGeometry(0.49, 0.49, 0.5, 14).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d)).translate(p.x, p.y, p.z));
        }
        // Brazos curvos que sostienen la cuna del globo
        const g = legAt(k, 10.2), n = Math.hypot(g[0], g[2]);
        put(C.brass, new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(new THREE.Vector3(...g), new THREE.Vector3(g[0] / n * 1.3, 9.9, g[2] / n * 1.3), new THREE.Vector3(g[0] / n * 1.05, 11.1, g[2] / n * 1.05)), 10, 0.09, 7));
    }
    // Mástil con escalerilla, hasta la cuna
    put(C.dark, cyl(0.2, 0.3, 9.9, [0, 5.4, 0], null, 12));
    for (let y = 1.2; y < 9.6; y += 0.45) put(C.brass, rod([-0.3, y, -0.32], [0.3, y, -0.32], 0.03));
    for (const x of [-0.3, 0.3]) put(C.brass, rod([x, 0.6, -0.32], [x, 9.8, -0.32], 0.035));
    // Esfera grande, al sur, colgada entre las patas
    const D = [0, 5.6, 2.05];
    put(C.dark, rod([0, 5.6, 0], [0, 5.6, 1.9], 0.12));
    put(C.brass, cyl(1.35, 1.35, 0.34, D, H, 32));
    put('#fff8e6', cyl(1.16, 1.16, 0.06, [0, 5.6, 2.25], H, 32));
    for (let i = 0; i < 11; i++) { const a = (-0.75 + i * 0.15) * PI; put(i < 4 ? C.copper : i < 7 ? C.brass : C.coral, box(0.1, i % 5 ? 0.2 : 0.34, 0.04, [0, 0.93, 0], null, 0.01).rotateZ(-a).translate(0, 5.6, 2.3)); }
    put(C.ink, cyl(0.12, 0.12, 0.12, [0, 5.6, 2.32], H, 14));
    // Cuna del globo de tormenta y aro de encima
    put(C.brass, [cyl(0.5, 0.28, 0.5, [0, 10.45, 0], null, 18), tor(1.05, 0.08, [0, 11.1, 0], H), tor(0.8, 0.07, [0, 14.35, 0], H)]);
    for (let k = 0; k < 3; k++) { const q = legAt(k, 15.2), n = Math.hypot(q[0], q[2]); put(C.brass, rod([q[0] / n * 0.8, 14.35, q[2] / n * 0.8], q, 0.06)); }
    // Mirador entre las patas
    put(C.wood, cyl(1.75, 1.55, 0.2, [0, 16.6, 0], null, 24));
    for (let i = 0; i < 12; i++) put(C.brass, rod([0, 16.7, 1.65], [0, 17.5, 1.65], 0.035).rotateY(i * PI / 6));
    put(C.brass, tor(1.65, 0.05, [0, 17.5, 0], H));
    // Remate: caperuza de cobre con alero ondulado, y el eje del anemómetro
    put(C.copper, [cyl(0.35, 1.5, 1.5, [0, 20.2, 0], null, 24), cyl(1.6, 1.5, 0.16, [0, 19.42, 0], null, 24)]);
    for (let i = 0; i < 12; i++) put(i % 2 ? C.coral : C.cream, at(new THREE.SphereGeometry(0.3, 10, 6).scale(1, 0.8, 0.5), [0, 19.3, 1.5]).rotateY(i * PI / 6));
    put(C.brass, [cyl(0.1, 0.18, 2.6, [0, 22, 0]), at(new THREE.SphereGeometry(0.3, 12, 8), [0, 21.1, 0])]);
    // Mangas de viento, a distinta altura
    [[0.6, 18.6], [2.9, 15.6], [4.9, 17.2]].forEach(([a, y], j) => {
        const M = (g) => g.rotateY(a).translate(0, y, 0);
        put(C.brass, M(rod([0, 0, 1.2], [0, 0.35, 3], 0.05)));
        for (let i = 0; i < 4; i++) put((i + j) % 2 ? C.cream : C.coral, M(new THREE.CylinderGeometry(0.3 - i * 0.05, 0.35 - i * 0.05, 0.42, 12).rotateZ(-PI / 2 - 0.25).translate(0.25 + i * 0.4, 0.3 - i * 0.1, 3)));
    });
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
            this.list.push({ v, top, desk, rotor, storm, bolt, ring, cloud, needle, lit, wave, own: [lit, glass, orb.material, cloudMat, wave, needle.material], ob: undefined, spin: 0 });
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
