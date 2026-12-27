// Lo que se ve de los disparos: fogonazo, trazo de la bala (animado cada fotograma, no a saltos de la simulación),
// lo que salta al dar (según el material) y el destello del escudo al recibir y al romperse. Todo en InstancedMesh de
// tamaño fijo. Lo usan Viewer3D (disparos de los demás) y PlayView (los tuyos); los trozos y el polvo son de Fx3D.js.
import * as THREE from 'three';
import { flashGeometry } from './Fx3D.js';
import { groundAt } from './Terrain3D.js';

const S = 8, HALF = 400;                 // metros por unidad de mapa y desfase de la escena (metros de los rayos -> escena)
const TRACERS = 200, SPARKS = 260, FLASHES = 96, SHELLS = 24;
const V = THREE.Vector3, R = (a, b) => a + Math.random() * (b - a);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _p = new V(), _s = new V(), _d = new V(), _c = new THREE.Color(), Z = new V(0, 0, 1);
const COL = { rifle: '#ffd45e', shotgun: '#ff9a4a', shield: '#4cc9ff', head: '#ffd21f', body: '#ff6b5e', spark: '#ffe08a' };

const inst = (scene, geo, mat, n, order = 0) => {
    const m = new THREE.InstancedMesh(geo, mat, n);
    m.setColorAt(0, _c.set('#fff')); m.count = 0; m.frustumCulled = false; m.renderOrder = order;
    scene.add(m);
    return m;
};
const flush = (m, n) => { m.count = n; if (n) { m.instanceMatrix.needsUpdate = true; m.instanceColor.needsUpdate = true; } };

// Trazo: tubo fino de 1 m hacia +Z, transparente por la cola y blanco en la punta
function streakGeometry() {
    const g = new THREE.CylinderGeometry(1, 0.35, 1, 6, 3); g.rotateX(Math.PI / 2); g.translate(0, 0, 0.5);
    const p = g.attributes.position, c = new Float32Array(p.count * 4);
    for (let i = 0; i < p.count; i++) { const k = p.getZ(i); c.set([1, 1, 1, Math.min(1, k * k * 1.3)], i * 4); }
    g.setAttribute('color', new THREE.BufferAttribute(c, 4));
    return g;
}

// Escudo: cáscara de paneles. instanceColor = (fuerza, rotura 0–1, semilla)
function shellMaterial() {
    return new THREE.ShaderMaterial({
        transparent: true, depthWrite: false, side: THREE.DoubleSide,
        vertexShader: `
attribute vec3 aMid; attribute vec3 aBar; attribute float aRnd;
varying vec3 vBar; varying float vRim; varying vec3 vSt; varying float vRnd;
void main() {
    float br = instanceColor.y;
    // Al romperse, cada panel sale hacia fuera, encoge y cae
    vec3 pos = mix(position, aMid, br * 0.75) + aMid * br * (0.5 + aRnd * 1.1);
    pos.y -= br * br * (0.3 + aRnd * 0.5);
    vec4 w = modelMatrix * instanceMatrix * vec4(pos, 1.0);
    vec3 n = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * aMid);
    vRim = 1.0 - abs(dot(n, normalize(cameraPosition - w.xyz)));
    vBar = aBar; vSt = instanceColor; vRnd = aRnd;
    gl_Position = projectionMatrix * viewMatrix * w;
}`,
        fragmentShader: `
varying vec3 vBar; varying float vRim; varying vec3 vSt; varying float vRnd;
void main() {
    float edge = 1.0 - smoothstep(0.02, 0.09, min(vBar.x, min(vBar.y, vBar.z)));
    float glint = step(0.72, fract(vRnd * 7.0 + vSt.z));
    float a = (0.10 + 0.55 * vRim * vRim + 0.55 * edge + 0.25 * glint + 0.35 * vSt.y) * vSt.x;
    gl_FragColor = vec4(mix(vec3(0.06, 0.48, 1.0), vec3(0.55, 0.88, 1.0), clamp(edge * 0.8 + glint * 0.3, 0.0, 1.0)), clamp(a, 0.0, 0.95));
    #include <colorspace_fragment>
}`,
    });
}
function shellGeometry() {
    const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position, n = p.count, mid = new Float32Array(n * 3), bar = new Float32Array(n * 3), rnd = new Float32Array(n);
    for (let i = 0; i < n; i += 3) {
        const r = Math.random();
        for (let k = 0; k < 3; k++) {
            for (let a = 0; a < 3; a++) mid[(i + k) * 3 + a] = (p.array[i * 3 + a] + p.array[i * 3 + 3 + a] + p.array[i * 3 + 6 + a]) / 3;
            bar[(i + k) * 3 + k] = 1; rnd[i + k] = r;
        }
    }
    g.setAttribute('aMid', new THREE.BufferAttribute(mid, 3)); g.setAttribute('aBar', new THREE.BufferAttribute(bar, 3)); g.setAttribute('aRnd', new THREE.BufferAttribute(rnd, 1));
    return g;
}

export class ShotsView {
    // cast(match, o, d, tMin, tMax): lo primero que toca un rayo sin contar jugadores (metros de los rayos; Human.castWorld)
    constructor(scene, cast) {
        this.cast = cast;
        this.cam = new V(0, 1e6, 0); this.fx = null;
        this.lines = []; this.bits = []; this.stars = []; this.shells = [];
        this.seen = new WeakSet(); this.keys = new Map();
        const flat = (o) => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, ...o });
        this.mLines = inst(scene, streakGeometry(), flat({ vertexColors: true, toneMapped: false }), TRACERS, 5);
        this.mBits = inst(scene, new THREE.BoxGeometry(1, 1, 1), flat({ toneMapped: false }), SPARKS, 5);
        this.mStars = inst(scene, flashGeometry(0.2), flat({ opacity: 0.92, toneMapped: false }), FLASHES, 6);
        this.mShells = inst(scene, shellGeometry(), shellMaterial(), SHELLS, 4);
    }

    // ---- Fogonazo: estrella naranja, núcleo blanco y lengua hacia delante; detrás, humo ----
    // follow: grupo del que dispara (el fogonazo va con él). small: el de un impacto
    star(pos, dir, size, col, life, follow, long = 1) {
        if (this.stars.length < FLASHES) this.stars.push({ p: pos.clone(), dir: dir.clone(), size, col, life, t: 0, long, roll: Math.random() * 6, f: follow || null, f0: follow ? follow.position.clone() : null });
    }
    muzzle(pos, dir, shotgun, follow, size = 1) {
        const k = (shotgun ? 1.4 : 0.9) * size, life = shotgun ? 0.085 : 0.06;
        this.star(pos, dir, 1.05 * k, '#ff9a2e', life, follow);
        this.star(pos, dir, 0.55 * k, '#fff3cf', life, follow);
        this.star(_p.copy(pos).addScaledVector(dir, 0.3 * k), dir, 0.42 * k, '#ffd873', life, follow, shotgun ? 2.6 : 3.2);
        for (let i = 0; i < (shotgun ? 5 : 1); i++) this.bit(pos, _d.copy(dir).multiplyScalar(R(7, 15)).add(_s.set(R(-3, 3), R(-2, 3), R(-3, 3))), COL.spark, 0.03, R(0.08, 0.16));
        if (this.fx && pos.distanceTo(this.cam) < 60) for (let i = 0; i < (shotgun ? 3 : 1); i++) this.fx.smoke(_p.copy(pos).addScaledVector(dir, 0.25 + i * 0.25), dir, shotgun ? 0.34 : 0.2);
    }

    // Chispa alargada en la dirección en la que vuela
    bit(pos, vel, col, w, life, g = 9) {
        if (this.bits.length < SPARKS) this.bits.push({ p: pos.clone(), v: vel.clone(), col, w, life, t: 0, g });
    }

    // ---- Bala de A a B (escena). o: { shotgun, kind, mat, shield, head, quiet (solo el trazo) } ----
    shot(A, B, o) {
        const dir = B.clone().sub(A), len = dir.length();
        if (len < 0.05) return;
        dir.divideScalar(len);
        if (len < 0.8 || this.lines.length >= TRACERS) { this.impact(B, dir, o); return; }
        this.lines.push({ A: A.clone(), B: B.clone(), dir, len, d: 0, streak: o.shotgun ? 3.5 : 9, speed: Math.max(180, Math.min(600, len / 0.08)), o, col: o.shotgun ? COL.shotgun : COL.rifle, hit: false });
    }

    // Lo que salta al dar, hacia el que dispara
    impact(pos, dir, o) {
        if (!o.kind || o.quiet) return;
        const far = pos.distanceTo(this.cam);
        if (far > 160) return;
        const n = o.shotgun ? 0.45 : 1, big = 1 + far / 35, back = _d.copy(dir).multiplyScalar(-1).clone(), at = pos.clone().addScaledVector(back, 0.06);
        const fly = (k, col, v, w, life, g) => { for (let i = 0; i < k; i++) this.bit(at, _s.copy(back).multiplyScalar(R(0.2, 1) * v).add(_p.set(R(-1, 1), R(-0.4, 1), R(-1, 1)).multiplyScalar(v * 0.6)), col, w * big, R(0.6, 1.2) * life, g); };
        const some = (k) => Math.max(1, Math.round(k * n));
        if (o.kind === 'player') {
            const col = o.shield ? COL.shield : o.head ? COL.head : COL.body;
            this.star(at, back, (o.head ? 0.75 : 0.5) * (0.7 + 0.3 * big), col, 0.09);
            fly(some(o.head ? 9 : 6), col, 6.5, 0.045, 0.22, 10);
            if (o.head) fly(some(3), '#ffffff', 8, 0.035, 0.18, 6);
            return;
        }
        const floor = Math.max(groundAt((pos.x + HALF) / S, (pos.z + HALF) / S), pos.y - 3), mat = o.mat || 'dirt', fx = far < 70 ? this.fx : null;
        this.star(at, back, (mat === 'metal' ? 0.6 : 0.45) * (0.7 + 0.3 * big), mat === 'metal' ? '#ffe9a8' : '#ffc778', 0.05);
        if (mat === 'metal') fly(some(9), COL.spark, 9, 0.03, 0.26, 16);
        else if (mat === 'stone') fly(some(3), '#ffe2ae', 6, 0.026, 0.16, 14);
        if (fx) fx.impact(at, back, mat, o.shotgun ? 3 : 8, floor, o.shotgun ? 0.7 : 1);
    }

    // ---- Balas de la simulación (bots y otros humanos); skip: el id cuyas balas dibuja otro ----
    bullets(match, now, skip, muzzleOf, actorAt) {
        let casts = 8;
        for (const b of match.bullets) {
            if (this.seen.has(b)) continue;
            this.seen.add(b);
            if (b.own != null && b.own === skip) continue;
            // El invitado online recibe objetos nuevos en cada foto: es la misma bala si ha avanzado
            const key = b.x + ',' + b.y + ',' + b.targetX + ',' + b.targetY, k = this.keys.get(key);
            const same = k && now - k.at < 500 && b.progress > k.progress;
            this.keys.set(key, { at: now, progress: b.progress });
            if (same) continue;
            const m = muzzleOf(b, now), sg = b.type === 'SHOTGUN';
            const A = m ? m.clone() : new V(b.x * S - HALF, (typeof b.za === 'number' ? b.za : groundAt(b.x, b.y)) + 1.6, b.y * S - HALF);
            const B = new V(b.targetX * S - HALF, (typeof b.zb === 'number' ? b.zb : groundAt(b.targetX, b.targetY)) + 1.3, b.targetY * S - HALF);
            const dir = B.clone().sub(A), len = dir.length() || 1; dir.divideScalar(len);
            const o = { shotgun: sg };
            if (b.hit) { const a = actorAt(b.targetX, b.targetY); o.kind = 'player'; o.shield = !!(a && a.p.shield > 0); }
            else {
                // Falla (sigue hasta dar en algo) o va contra una construcción u objeto: qué hay ahí
                const exact = b.build || b.own != null, from = Math.max(0.3, len - 1.5), to = exact ? len + 1.5 : len + 45;
                const h = casts-- > 0 && B.distanceTo(this.cam) < 160 ? this.cast(match, [A.x + HALF, A.y, A.z + HALF], [dir.x, dir.y, dir.z], from, to) : null;
                if (h && h.kind) { o.kind = h.kind; o.mat = h.mat; }
                if (h) B.copy(A).addScaledVector(dir, h.kind ? h.t : exact ? len : to); else if (!exact) B.addScaledVector(dir, 25);
            }
            this.shot(A, B, o);
            if (sg) for (let i = 0; i < 4; i++) {   // los demás perdigones
                const w = b.hit ? 0.3 : 0.035 * A.distanceTo(B);
                this.shot(A, _p.copy(B).add(_s.set(R(-w, w), R(-w, w), R(-w, w))).clone(), { ...o, quiet: i > 1 });
            }
        }
        if (this.keys.size > 400) for (const [k, v] of this.keys) if (now - v.at > 1000) this.keys.delete(k);
    }

    // ---- Escudos: se mira en cada jugador si ha perdido (también para el invitado online) ----
    watchShields(actors, now) {
        for (const a of actors) {
            const p = a.p, sh = (p.shield || 0) + (p.extraShield || 0), was = a._shield;
            a._shield = p.inBus || p.isFlying ? null : sh;
            if (was == null || a._shield == null || !(was - sh > 0.5) || !a.placed || now - (p.lastStormDamageTime || 0) < 250) continue;
            const g = a.group.position;
            if (g.distanceTo(this.cam) > 160) continue;
            const broke = sh <= 0.01;
            if (!broke) { const old = this.shells.find(s => s.a === a && !s.broke); if (old) { old.t = 0; continue; } }
            if (this.shells.length >= SHELLS) this.shells.shift();
            this.shells.push({ a, g, broke, t: 0, life: broke ? 0.5 : 0.22, low: !!(p.isKnocked || !p.alive), seed: Math.random(), at: g.clone() });
            if (broke) {
                const c = _p.copy(g).setY(g.y + 1).clone();
                this.star(c, Z, 1.3, '#58c8ff', 0.07);
                for (let i = 0; i < 16; i++) { const d = new V(R(-1, 1), R(-0.5, 1), R(-1, 1)).normalize(); this.bit(c.clone().addScaledVector(d, 0.6), d.multiplyScalar(R(4, 9)), i % 3 ? COL.shield : '#e8faff', 0.05, R(0.25, 0.5), 12); }
            }
        }
    }

    update(dt, cam, fx, me) {
        this.cam.copy(cam); this.fx = fx;
        let n = 0;
        // Trazos
        this.lines = this.lines.filter(l => {
            const first = l.d === 0;
            l.d += first ? Math.min(l.len, l.speed * dt) : l.speed * dt;
            if (!l.hit && l.d >= l.len) { l.hit = true; this.impact(l.B, l.dir, l.o); }
            const head = Math.min(l.len, l.d), tail = Math.max(0, l.d - l.streak);
            if (tail >= l.len) return false;
            _p.copy(l.A).addScaledVector(l.dir, tail);
            const w = Math.max(0.018, Math.min(0.5, _p.distanceTo(cam) * 0.0011)) * (l.o.shotgun ? 0.8 : 1);   // (de lejos, más grueso: que se vea)
            this.mLines.setMatrixAt(n, _m.compose(_p, _q.setFromUnitVectors(Z, l.dir), _s.set(w, w, Math.max(0.01, head - tail))));
            this.mLines.setColorAt(n++, _c.set(l.col));
            return true;
        });
        flush(this.mLines, n);
        // Chispas
        n = 0;
        this.bits = this.bits.filter(b => {
            if ((b.t += dt) >= b.life) return false;
            b.v.y -= b.g * dt; b.v.multiplyScalar(1 - Math.min(0.9, 3 * dt)); b.p.addScaledVector(b.v, dt);
            const k = 1 - b.t / b.life, sp = b.v.length(), w = b.w * (0.35 + 0.65 * k);
            this.mBits.setMatrixAt(n, _m.compose(b.p, _q.setFromUnitVectors(Z, _d.copy(b.v).divideScalar(sp || 1)), _s.set(w, w, w + Math.min(0.6, sp * 0.035) * k)));
            this.mBits.setColorAt(n++, _c.set(b.col));
            return true;
        });
        flush(this.mBits, n);
        // Fogonazos
        n = 0;
        this.stars = this.stars.filter(s => {
            if (s.t >= s.life) return false;
            const k = 1 - 0.55 * s.t / s.life, z = s.size * k;
            _p.copy(s.p); if (s.f) _p.add(s.f.position).sub(s.f0);
            _q.setFromUnitVectors(Z, s.dir).multiply(_q2.setFromAxisAngle(Z, s.roll));
            this.mStars.setMatrixAt(n, _m.compose(_p, _q, _s.set(z, z, z * s.long)));
            this.mStars.setColorAt(n++, _c.set(s.col));
            s.t += dt;
            return true;
        });
        flush(this.mStars, n);
        // Escudos
        n = 0;
        this.shells = this.shells.filter(s => {
            if (s.t >= s.life) return false;
            const k = s.t / s.life, own = s.a === me ? 0.6 : 1;   // (el tuyo, más flojo: no tapa la vista)
            if (!s.broke) s.at.copy(s.g);
            const h = s.low ? 0.5 : 1.08, grow = s.broke ? 1 : 1 + 0.06 * k;
            _p.set(s.at.x, s.at.y + (s.low ? 0.4 : 0.98), s.at.z);
            this.mShells.setMatrixAt(n, _m.compose(_p, _q.identity(), _s.set(0.64 * grow, h * grow, 0.64 * grow)));
            this.mShells.setColorAt(n++, _c.setRGB((s.broke ? 1 - k * k : (1 - k) * 0.6) * own, s.broke ? Math.max(0.02, 1 - (1 - k) ** 2) : 0, s.seed));
            s.t += dt;
            return true;
        });
        flush(this.mShells, n);
    }
}
