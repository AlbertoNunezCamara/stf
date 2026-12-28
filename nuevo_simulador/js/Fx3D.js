// Partículas de dibujo (bolitas y trozos sólidos que encogen hasta desaparecer): polvo al correr y al
// caer, y trozos al picar o romper cosas del mapa. Todas en dos InstancedMesh de tamaño fijo.
import * as THREE from 'three';
import { toWorldX, toWorldZ } from './Terrain3D.js';
import { World } from './World.js';

const MAX = 240, NEAR = 55;   // partículas de cada clase; más lejos (m) no se crean
const COL = { wood: ['#b07a48', '#8a5a34', '#d09a62'], stone: ['#b3aea4', '#8e8a82', '#d2cdc2'], metal: ['#9fb0c2', '#6f8196', '#d5dfe8'], leaf: ['#5cb83c', '#8fdc4e', '#3b8f33'], dust: ['#e9dcc2', '#d8c8a8', '#f4ead6'], dirt: ['#8a6b48', '#a5845c', '#6f5539'], smoke: ['#c9c5bd', '#dedad2', '#b3afa8'] };
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();

class Pool {
    constructor(scene, geo, mat) {
        this.list = [];
        const m = this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
        m.frustumCulled = false; m.count = 0;
        m.setColorAt(0, _c.set('#fff'));   // (reserva los colores)
        scene.add(m);
    }
    add(o) { if (this.list.length < MAX) this.list.push(o); }
    update(dt) {
        const m = this.mesh; let n = 0;
        this.list = this.list.filter(o => (o.t += dt) < o.life);
        for (const o of this.list) {
            o.v.y -= o.g * dt; o.v.multiplyScalar(1 - Math.min(1, o.drag * dt));
            o.p.addScaledVector(o.v, dt);
            if (o.p.y < o.y0) { o.p.y = o.y0; o.v.set(o.v.x * 0.5, -o.v.y * 0.35, o.v.z * 0.5); }
            const k = o.t / o.life, s = o.size * (o.puff ? Math.sin(Math.min(1, k * 1.15 + 0.12) * Math.PI) : 1 - k * k);
            _m.compose(o.p, _q.setFromEuler(_e.set(o.t * o.spin, o.t * o.spin * 0.7, 0)), o.long ? _s.set(s * o.long, s * 0.45, s * 0.45) : _s.setScalar(Math.max(0.001, s)));
            m.setMatrixAt(n, _m); m.setColorAt(n, _c.set(o.c)); n++;
        }
        m.count = n;
        if (n) { m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; }
    }
}
const R = (a, b) => a + Math.random() * (b - a), pick = (l) => l[Math.floor(Math.random() * l.length)];

// Fogonazo de dibujo: una estrella de puntas largas y cortas (r = radio del núcleo)
export function flashGeometry(r) {
    const g = new THREE.OctahedronGeometry(r, 1), p = g.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i);
        const tip = Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)) > r * 0.95;
        v.multiplyScalar(tip ? 2 : 0.7); p.setXYZ(i, v.x, v.y, v.z);
    }
    return g;
}

export class FxView {
    constructor(scene) {
        this.puffs = new Pool(scene, new THREE.IcosahedronGeometry(0.5, 2), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.55, depthWrite: false }));
        this.chips = new Pool(scene, new THREE.BoxGeometry(1, 0.6, 0.8), new THREE.MeshStandardMaterial({ roughness: 0.9 }));
        this.lastBreak = performance.now(); this.lastHit = performance.now(); this.scanAt = 0;
    }
    dust(x, y, z, n, size, speed) {
        for (let k = 0; k < n; k++) { const a = Math.random() * 6.3; this.puffs.add({ p: new THREE.Vector3(x, y + 0.12, z), v: new THREE.Vector3(Math.cos(a) * speed * R(0.4, 1), R(0.3, 0.9), Math.sin(a) * speed * R(0.4, 1)), g: 0, drag: 3, y0: y, t: 0, life: R(0.35, 0.6), size: size * R(0.7, 1.2), spin: 0, puff: true, c: pick(COL.dust) }); }
    }
    burst(x, y, z, mat, n, floor) {
        const col = COL[mat] || COL.stone;
        for (let k = 0; k < n; k++) { const a = Math.random() * 6.3, s = R(1.5, 4.5); this.chips.add({ p: new THREE.Vector3(x + R(-0.4, 0.4), y + R(-0.4, 0.4), z + R(-0.4, 0.4)), v: new THREE.Vector3(Math.cos(a) * s, R(2, 5.5), Math.sin(a) * s), g: 14, drag: 0.4, y0: floor, t: 0, life: R(0.5, 1), size: R(0.1, 0.28), spin: R(-12, 12), c: pick(col) }); }
    }
    // Bala en madera (astillas), piedra, metal o tierra: saltan hacia dir (Shots3D.js pone las chispas)
    impact(p, dir, mat, n, floor, k = 1) {
        const col = COL[mat] || COL.dirt, wood = mat === 'wood';
        for (let i = 0; i < n; i++) this.chips.add({ p: p.clone(), v: dir.clone().multiplyScalar(R(1, 4)).add(new THREE.Vector3(R(-1.8, 1.8), R(0.3, 3), R(-1.8, 1.8))), g: 13, drag: 0.6, y0: floor, t: 0, life: R(0.35, 0.75), size: R(0.08, 0.18), long: wood ? R(1.6, 2.8) : 0, spin: R(-16, 16), c: pick(col) });
        if (mat !== 'metal') this.smoke(p, dir, 0.6 * k, mat === 'stone' ? COL.smoke : mat === 'dirt' ? ['#b79c74', '#c9b08a'] : COL.dust);
    }
    smoke(p, dir, size, col = COL.smoke) {
        this.puffs.add({ p: p.clone(), v: dir.clone().multiplyScalar(R(0.8, 1.6)).add(new THREE.Vector3(0, R(0.3, 0.7), 0)), g: -0.6, drag: 3, y0: -1e3, t: 0, life: R(0.28, 0.45), size: size * R(0.8, 1.2), spin: 0, puff: true, c: pick(col) });
    }
    // blocks: los trozos de las construcciones (BuildFx3D.js), también para las piezas de los edificios del mapa
    update(actors, dt, cam, blocks) {
        const now = performance.now(), near = (x, z, d = NEAR) => Math.hypot(x - cam.x, z - cam.z) < d;
        // Polvo: al correr por el suelo y al aterrizar
        for (const a of actors) {
            const g = a.group.position, p = a.p, f = a._fx || (a._fx = { x: g.x, z: g.z, air: false, acc: 0 });
            const v = dt > 0 ? Math.hypot(g.x - f.x, g.z - f.z) / dt : 0;
            f.x = g.x; f.z = g.z;
            const air = !!(p && (p.airborne || p.isFlying || p.inBus || p.isShockwaving));
            if (a.group.visible && p && p.alive && near(g.x, g.z)) {
                if (f.air && !air) this.dust(g.x, g.y, g.z, 7, 0.6, 2.6);
                else if (!air && !p.isKnocked && v > 4.5 && v < 25 && (f.acc += dt) > 0.2) { f.acc = 0; this.dust(g.x, g.y, g.z, 2, 0.38, 0.7); }
            }
            f.air = air;
        }
        // Lo que se rompe y lo que se pica (World.js apunta cuándo)
        for (const b of World.breaks || []) {
            if (b.at <= this.lastBreak) continue;
            const x = toWorldX(b.x), z = toWorldZ(b.y);
            if (b.kind === 'build') {
                if (near(x, z, 90)) { if (b.pieces && blocks) blocks.shatter(b.pieces, Date.now()); this.burst(x, b.z + 1.8, z, b.mat, 8, b.z - 2.5); this.dust(x, b.z + 0.3, z, 7, 1.3, 2.8); }
            } else if (near(x, z, 90)) { this.burst(x, b.z, z, b.mat, 20, b.z - 2.5); if (b.kind === 'tree') this.burst(x, b.z + 2.5, z, 'leaf', 16, b.z - 2.5); this.dust(x, b.z - 0.6, z, 6, 1.2, 2.5); }
        }
        this.lastBreak = now;
        if (now - this.scanAt > 60) {
            this.scanAt = now;
            for (const o of World.hits || []) {   // (solo los golpeados: mirar los 5.000 objetos del mapa costaba varios ms)
                if (now - o.hitAt > 2000) { World.hits.delete(o); continue; }
                if (!(o.hitAt > this.lastHit) || !o.alive) continue;
                const x = toWorldX(o.x), z = toWorldZ(o.y);
                if (!near(x, z)) continue;
                const d = Math.hypot(cam.x - x, cam.z - z) || 1, r = Math.min(o.kind === 'tree' ? 0.5 : 1, d);   // (por el lado de la cámara)
                this.burst(x + (cam.x - x) / d * r, o.g + 1.2, z + (cam.z - z) / d * r, o.mat, 6, o.g);
                if (o.kind === 'tree') this.burst(x, o.g + 3.6, z, 'leaf', 3, o.g);
            }
            this.lastHit = now;
        }
        this.puffs.update(dt); this.chips.update(dt);
    }
}
