// Eliminación (1,6 s en total): el personaje aguanta en pie, acusando el golpe, mientras baja un farol volador (un dron
// de tres hélices, diseño propio). Le abre un haz de luz, lo convierte en holograma (rejilla de los pies a la
// cabeza, relleno y blanco) y se lo lleva a trozos, de la cabeza a los pies, hacia la lente. Vale para el jugador y
// para los bots, en todas las vistas 3D (Viewer3D lo arranca y lo mueve; PlayView lo espera antes de cambiar de cámara).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { at, box, cyl, dome, sph, tor } from './Outfit3D.js';
import { limbTo, rotateWorld } from './Skins3D.js';

const V = THREE.Vector3, Q = THREE.Quaternion, PI = Math.PI;
const MAX = 6, FAR = 220;              // a la vez, y hasta qué distancia de la cámara (m)
const N = 64;                          // cubitos de luz de cada uno
const TALL = 2.0;                      // m que mide lo que hay que convertir
export const DEATH_MS = 2000;          // lo que espera quien muere: después, su cartel o la otra cámara (el farol se ha ido un poco antes)
// Momentos de la animación, en su propio reloj (PACE lo pasa al de verdad)
const T = { drone: 0.2, here: 0.92, flash: 1, beam: 1.06, grid: 1.16, fill: 1.5, white: 1.85, gone: 2.16, cut: 2.2, cutEnd: 3.02, close: 3.22, leave: 3.4, end: 4.3 };
// [s de verdad, reloj de la animación]: el farol llega en un visto y no visto, el holograma se deja ver y la absorción es un tirón
const PACE = [[0, 0.18], [0.24, T.here], [0.3, T.beam], [0.74, T.cut], [1, T.cutEnd], [1.1, T.close], [1.6, T.end]];
const pace = (r) => { const i = PACE.findIndex(p => r < p[0]); if (i < 0) return T.end; const [a, b] = [PACE[i - 1], PACE[i]]; return a[1] + (b[1] - a[1]) * (r - a[0]) / (b[0] - a[0]); };

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const ss = (a, b, t) => { const k = clamp((t - a) / (b - a)); return k * k * (3 - 2 * k); };
const hash = (i, k) => { const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); };

// ---------- Farol ----------
const C = { cream: '#f3e6c8', navy: '#22344f', amber: '#f2a33a', steel: '#9fb0c2', dark: '#1b2430' };
const paint = (color, gs) => [].concat(gs).map(g => {
    if (g.index) g = g.toNonIndexed();
    const c = new THREE.Color(color), n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    g.setAttribute('color', new THREE.BufferAttribute(a, 3));
    return g;
});
const ARMS = [0, 1, 2].map(k => k * PI * 2 / 3 + PI);
function droneParts() {
    const g = [];
    g.push(...paint(C.cream, [sph(0.27, [0, 0, 0], [1, 0.82, 1])]));
    g.push(...paint(C.navy, [tor(0.268, 0.034, [0, 0, 0], [PI / 2, 0, 0]), cyl(0.15, 0.1, 0.12, [0, -0.23, 0])]));
    g.push(...paint(C.amber, [dome(0.235, [0, 0.055, 0], [1, 0.86, 1], null, 0.36), tor(0.105, 0.018, [0, -0.285, 0], [PI / 2, 0, 0])]));
    g.push(...paint(C.dark, [cyl(0.014, 0.014, 0.2, [0.05, 0.33, 0]), tor(0.05, 0.014, [0, 0.27, 0], [0, 0, 0])]));   // antena y asa de farol
    for (const a of ARMS) {
        const s = Math.sin(a), c = Math.cos(a);
        g.push(...paint(C.steel, [at(new THREE.BoxGeometry(0.05, 0.045, 0.3), [0, 0.03, 0.38]).rotateY(a)]));
        g.push(...paint(C.amber, [tor(0.19, 0.026, [s * 0.6, 0.05, c * 0.6], [PI / 2, 0, 0])]));
        g.push(...paint(C.navy, [cyl(0.04, 0.05, 0.1, [s * 0.6, 0.04, c * 0.6])]));
        // Patitas dobladas, entre brazo y brazo
        g.push(...paint(C.dark, [at(new THREE.BoxGeometry(0.028, 0.17, 0.028), [0, -0.27, 0.2], [-0.45, 0, 0]).rotateY(a + PI / 3), at(new THREE.BoxGeometry(0.028, 0.1, 0.028), [0, -0.39, 0.215], [0.35, 0, 0]).rotateY(a + PI / 3)]));
    }
    return mergeGeometries(g);
}

// ---------- Luces: todo suma sobre lo que hay detrás ----------
const GLSL_OUT = '\n#include <tonemapping_fragment>\n#include <colorspace_fragment>\n';   // (cada #include, en su línea)
const light = (uniforms, body, extra = {}) => new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, ...extra,
    vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vE;
        void main() { vUv = uv; vN = normalMatrix * normal; vec4 mv = modelViewMatrix * vec4(position, 1.0); vE = -mv.xyz; gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `uniform float uA, uT; varying vec2 vUv; varying vec3 vN; varying vec3 vE;
        void main() { vec3 col = vec3(0.45, 0.8, 1.0); float a = 0.0; ${body} gl_FragColor = vec4(col * a * uA, 1.0); ${GLSL_OUT} }`,
});
const U = () => ({ uA: { value: 0 }, uT: { value: 0 } });
// (el sombreado de rincones, GTAO, dibuja la escena como si todo fuera opaco menos líneas y puntos: así no cuenta la luz)
const glow = (m) => { m.isLine = true; m.castShadow = false; return m; };

// Holograma: una segunda piel encima de cada malla del personaje
function holoMaterial() {
    return new THREE.ShaderMaterial({
        uniforms: { uGrid: { value: 0 }, uFill: { value: 0 }, uWhite: { value: 0 }, uCut: { value: 0 }, uBase: { value: new V() }, uT: { value: 0 } },
        transparent: true, depthWrite: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1.5, polygonOffsetUnits: -2,
        vertexShader: /* glsl */`
            #include <common>
            #include <morphtarget_pars_vertex>
            #include <skinning_pars_vertex>
            varying vec3 vW, vN, vE;
            void main() {
                #include <beginnormal_vertex>
                #include <morphnormal_vertex>
                #include <skinbase_vertex>
                #include <skinnormal_vertex>
                #include <defaultnormal_vertex>
                #include <begin_vertex>
                #include <morphtarget_vertex>
                #include <skinning_vertex>
                #include <project_vertex>
                vN = transformedNormal; vE = -mvPosition.xyz;
                vW = (modelMatrix * vec4(transformed, 1.0)).xyz;
            }`,
        fragmentShader: /* glsl */`
            uniform float uGrid, uFill, uWhite, uCut, uT;
            uniform vec3 uBase;
            varying vec3 vW, vN, vE;
            float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
            float line(float v) { float f = abs(fract(v) - 0.5), w = fwidth(v); return smoothstep(0.5 - 0.05 - w * 1.4, 0.5 - 0.02, f); }
            void main() {
                vec3 r = vW - uBase;
                float h = r.y / ${TALL.toFixed(1)};
                // Se deshace a cuadraditos, de la cabeza a los pies
                float n = h3(floor(r / 0.07) + 7.0), n2 = h3(floor(r / 0.16) + 3.0);
                float left = uCut * 1.6 - (1.0 - h) - (n * 0.6 + n2 * 0.4) * 0.42;
                if (uCut > 0.0 && left > 0.0) discard;
                float edge = uCut > 0.0 ? smoothstep(-0.12, 0.0, left) : 0.0;
                float up = smoothstep(0.0, 0.16, uGrid * 1.3 - h - 0.04);                  // la rejilla sube desde los pies
                float front = up * (1.0 - smoothstep(0.1, 0.3, uGrid * 1.3 - h));
                float g = max(line(r.y / 0.13), max(line(r.x / 0.13), line(r.z / 0.13)));
                float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vE))), 2.0);
                float scan = 0.85 + 0.15 * sin(r.y * 90.0 - uT * 22.0);
                vec3 col = mix(vec3(0.05, 0.42, 0.55), vec3(0.35, 1.0, 1.0), clamp(g + rim * 0.7 + front, 0.0, 1.0)) * scan;
                col = mix(col, vec3(0.8, 1.35, 1.4) * (0.92 + rim * 0.5), uWhite) + vec3(0.6, 0.9, 1.0) * edge;
                float a = up * clamp(g * 0.9 + rim * 0.35 + front * 0.6 + uFill, 0.0, 1.0);
                a = max(a, uWhite);
                if (a < 0.01) discard;
                gl_FragColor = vec4(col, a);
                ${GLSL_OUT}
            }`,
    });
}

let shared = null;
function parts() {
    if (shared) return shared;
    // Destello del pecho: punto blanco con halo y una raya a lo ancho
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const c = cv.getContext('2d');
    const halo = c.createRadialGradient(64, 64, 0, 64, 64, 64);
    halo.addColorStop(0, '#fff'); halo.addColorStop(0.16, '#e3f4ff'); halo.addColorStop(0.4, 'rgba(70,150,255,0.42)'); halo.addColorStop(1, 'rgba(30,90,255,0)');
    c.fillStyle = halo; c.fillRect(0, 0, 128, 128);
    c.globalCompositeOperation = 'lighter';
    c.save(); c.translate(64, 64); c.scale(1, 0.045); const s = c.createRadialGradient(0, 0, 0, 0, 0, 64); s.addColorStop(0, 'rgba(255,255,255,0.95)'); s.addColorStop(1, 'rgba(90,160,255,0)'); c.fillStyle = s; c.fillRect(-64, -64, 128, 128); c.restore();
    const flare = new THREE.CanvasTexture(cv); flare.colorSpace = THREE.SRGBColorSpace;
    const blades = [0, 1].map(k => new THREE.BoxGeometry(0.34, 0.006, 0.034).rotateX(0.12).rotateY(k * PI / 2));
    // Lámina del haz: triángulo con la punta en la lente (uv.x de borde a borde, uv.y de la punta al suelo)
    const tri = new THREE.BufferGeometry();
    {
        const P = [], T2 = [], NN = [], I = [], R = 12;
        for (let i = 0; i <= R; i++) for (const x of [-1, 1]) { const k = i / R; P.push(x * (0.04 + 0.96 * k), -k, 0); T2.push((x + 1) / 2, k); NN.push(0, 0, 1); }
        for (let i = 0; i < R; i++) { const a = i * 2; I.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
        tri.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); tri.setAttribute('uv', new THREE.Float32BufferAttribute(T2, 2)); tri.setAttribute('normal', new THREE.Float32BufferAttribute(NN, 3)); tri.setIndex(I);
    }
    return (shared = {
        drone: droneParts(), blades: mergeGeometries(blades), tri, flare,
        body: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0.15 }),
        blade: new THREE.MeshStandardMaterial({ color: C.dark, roughness: 0.6 }),
        lens: new THREE.SphereGeometry(0.075, 16, 10), lamp: new THREE.SphereGeometry(0.024, 8, 6),
        cone: new THREE.CylinderGeometry(0.05, 1, 1, 48, 1, true).translate(0, -0.5, 0),
        ring: new THREE.RingGeometry(0.6, 1, 72, 1).rotateX(-PI / 2), disc: new THREE.PlaneGeometry(2, 2).rotateX(-PI / 2),
        card: new THREE.PlaneGeometry(1, 1), cube: new THREE.BoxGeometry(1, 1, 1),
        cubeMat: new THREE.MeshBasicMaterial({ color: new THREE.Color(1.5, 2.1, 2.3) }),
    });
}

class Rig {
    constructor(scene) {
        const P = parts(), g = this.g = new THREE.Group();
        this.scene = scene;
        g.name = 'eliminacion';
        // Farol
        const d = this.drone = new THREE.Group();
        const body = new THREE.Mesh(P.drone, P.body); body.castShadow = true;
        this.lensMat = new THREE.MeshBasicMaterial({ color: '#7fd6ff' });
        const lens = this.lens = new THREE.Mesh(P.lens, this.lensMat); lens.position.y = -0.3;
        const lamp = new THREE.Mesh(P.lamp, this.lensMat); lamp.position.set(0.05, 0.44, 0);
        this.rotors = ARMS.map(a => { const m = new THREE.Mesh(P.blades, P.blade); m.position.set(Math.sin(a) * 0.6, 0.1, Math.cos(a) * 0.6); d.add(m); return m; });
        d.add(body, lens, lamp);
        // Haz: cono con el borde vivo y tres láminas que giran dentro
        this.uCone = U(); this.uTri = U(); this.uDisc = U();
        const beam = this.beam = new THREE.Group();
        const edge = 'float f = abs(dot(normalize(vN), normalize(vE))); a = (0.10 + 0.55 * pow(1.0 - f, 3.0)) * mix(0.45, 1.5, vUv.y) * (0.94 + 0.06 * sin(uT * 31.0));';
        beam.add(glow(new THREE.Mesh(P.cone, light(this.uCone, edge))));
        const triMat = light(this.uTri, 'float e = min(vUv.x, 1.0 - vUv.x); a = (0.13 + 0.75 * (1.0 - smoothstep(0.0, 0.03, e)) + 0.2 * exp(-abs(vUv.x - 0.5) * 14.0)) * (1.25 - vUv.y); col = mix(vec3(0.42, 0.72, 1.0), vec3(0.9, 1.0, 1.0), 1.0 - smoothstep(0.0, 0.05, e));');
        this.tris = [0, 1, 2].map(k => { const m = glow(new THREE.Mesh(P.tri, triMat)); m.scale.x = 0.95 - k * 0.24; beam.add(m); return m; });
        // Aros que suben y luz en el suelo
        this.rings = [0, 1, 2].map(() => {
            const u = U(), m = glow(new THREE.Mesh(P.ring, light(u, 'vec2 q = vUv - 0.5; float r = length(q) * 2.0, an = atan(q.y, q.x); a = smoothstep(0.93, 0.955, r) * (1.0 - smoothstep(0.985, 1.0, r)) * 1.5; a += smoothstep(0.80, 0.82, r) * (1.0 - smoothstep(0.86, 0.88, r)) * step(0.0, sin(an * 3.0 + uT * 5.0)) * 0.9; a += smoothstep(0.68, 0.69, r) * (1.0 - smoothstep(0.71, 0.72, r)) * step(0.2, sin(an * 5.0 - uT * 7.0)) * 0.7; col = vec3(0.6, 0.9, 1.0);')));
            m.userData.u = u; return m;
        });
        this.disc = glow(new THREE.Mesh(P.disc, light(this.uDisc, 'float r = length(vUv - 0.5) * 2.0; a = pow(max(0.0, 1.0 - r), 1.6) * 0.9; col = vec3(0.25, 0.85, 1.0);')));
        // Destello y cubitos
        this.flare = glow(new THREE.Mesh(P.card, new THREE.MeshBasicMaterial({ map: P.flare, color: new THREE.Color(1.6, 1.8, 2), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
        this.flare.renderOrder = 5;
        this.cubes = glow(new THREE.InstancedMesh(P.cube, P.cubeMat, N)); this.cubes.frustumCulled = false; this.cubes.count = 0;
        this.fx = new THREE.Group(); this.fx.add(this.beam, ...this.rings, this.disc, this.flare, this.cubes);
        g.add(d, this.fx);
        this.holo = holoMaterial();
        // Para que la gráfica prepare el holograma antes de la primera baja (Viewer3D.warmUp lo dibuja todo una vez)
        const bone = new THREE.Bone(), geo = new THREE.BoxGeometry(0.01, 0.01, 0.01), n = geo.attributes.position.count;
        geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(n * 4), 4));
        geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(n * 4).map((_, i) => i % 4 ? 0 : 1), 4));
        const dummy = new THREE.SkinnedMesh(geo, this.holo); dummy.add(bone); dummy.bind(new THREE.Skeleton([bone]));
        this.warm = new THREE.Group(); this.warm.add(dummy, new THREE.Mesh(geo, this.holo)); this.warm.visible = false;
        g.add(this.warm);
        g.visible = false;
        scene.add(g);
        this.a = null;
    }

    // ground: suelo bajo sus pies; ceil: metros libres por encima de ese suelo (Infinity al aire libre)
    start(a, { ground, ceil, seed, from }) {
        this.a = a; a.dying = this; this.who = a.p; this.last = performance.now();
        this.t = this.r = 0; this.cues = 0;
        this.base = a.group.position.clone(); this.y0 = this.base.y; this.ground = ground;
        this.fall = this.base.y - ground > 0.15 && this.base.y - ground < 14; this.vy = 0;
        this.top = clamp(ceil - 0.45, 2.45, 3.55); this.inside = ceil < 4.6;   // bajo techo aparece allí mismo
        this.seed = seed; this.yaw = hash(seed, 1) * PI * 2;
        // Lo que lleva en la mano ya está en el suelo
        this.item = a.heldKind && a.held[a.heldKind]; this.itemOn = !!this.item && this.item.visible;
        if (this.item) this.item.visible = false;
        this.down = !!a.dn && a.dn.k > 0.5;                       // (derribado: se va tumbado, como estaba)
        // La postura en la que le han pillado
        this.bones = []; this.feet = null; this.root = a.sk && { p: a.sk.root.position.clone(), q: a.sk.root.quaternion.clone() };
        if (a.sk) for (const b of new Set([...Object.values(a.sk.bones)].filter(Boolean))) this.bones.push([b, b.quaternion.clone()]);
        a.group.updateMatrixWorld(true);
        const B = a.sk && a.sk.bones;
        if (B && B.foot_l && B.foot_r) this.feet = ['l', 'r'].map(s => B['foot_' + s].getWorldPosition(new V()).sub(this.base));
        // De dónde viene el tiro, en los ejes del cuerpo: hacia dónde le empuja
        const h = a.group.rotation.y;
        this.push = from ? new V(this.base.x - from.x, 0, this.base.z - from.z).normalize() : new V(-Math.sin(h), 0, -Math.cos(h));
        this.skins = null; this.originals = null;
        this.g.visible = true; this.fx.visible = false; this.drone.visible = false;
    }

    // La segunda piel, justo cuando hace falta
    dress() {
        const list = [];
        this.a.body.traverseVisible(o => {
            const mats = [].concat(o.material || []);
            if (!o.isMesh || !mats.length || mats.every(m => !m.visible) || o === this.a.box) return;
            list.push(o);
        });
        this.originals = list.map(o => [o, o.layers.mask]);
        this.skins = list.map(o => {
            const geo = (o.userData.cull && o.userData.cull.geo) || o.geometry;
            const m = o.isSkinnedMesh ? new THREE.SkinnedMesh(geo, this.holo) : new THREE.Mesh(geo, this.holo);
            if (o.isSkinnedMesh) { m.bindMode = o.bindMode; m.bind(o.skeleton, o.bindMatrix); }
            if (o.morphTargetInfluences) m.morphTargetInfluences = o.morphTargetInfluences;
            m.position.copy(o.position); m.quaternion.copy(o.quaternion); m.scale.copy(o.scale);
            m.frustumCulled = false; m.renderOrder = 3;
            o.parent.add(m);
            return m;
        });
    }

    // Postura: el golpe le echa hacia atrás, se le aflojan los brazos y las rodillas, y el haz lo levanta
    pose() {
        const a = this.a, sk = a.sk, t = this.t, B = sk && sk.bones;
        const lift = 0.42 * ss(T.beam + 0.2, T.cutEnd, t), r = this.r, hit = Math.exp(-r * 5) * Math.sin(Math.min(PI, r * 13 + 0.5));   // (el golpe, a su velocidad)
        const slump = this.down ? 0 : ss(0.12, 0.95, t);
        a.group.position.set(this.base.x + this.push.x * 0.16 * ss(0, 0.3, t), this.base.y + lift + Math.sin(t * 5) * 0.012 * ss(1, 1.4, t), this.base.z + this.push.z * 0.16 * ss(0, 0.3, t));
        a.pos.copy(a.group.position);
        if (!sk || !this.root) return;      // (sin root: la skin le ha llegado ya eliminado)
        sk.root.position.copy(this.root.p); sk.root.quaternion.copy(this.root.q);
        for (const [b, q] of this.bones) b.quaternion.copy(q);
        const drop = 0.17 * slump * (1 - 0.6 * ss(T.beam, T.gone, t));
        const gs = a.group.scale.y;
        sk.root.position.y -= drop / gs;
        a.group.updateMatrixWorld(true);
        if (this.down) return;
        const h = a.group.rotation.y, fwd = new V(Math.sin(h), 0, Math.cos(h)), side = new V(Math.cos(h), 0, -Math.sin(h));   // side: su izquierda
        const turn = (b, axis, ang) => { if (b && Math.abs(ang) > 1e-4) rotateWorld(b, new Q().setFromAxisAngle(axis, ang)); };
        const pushAx = new V().crossVectors(new V(0, 1, 0), this.push).normalize();
        const back = ss(T.beam, T.gone, t);        // (al subir, la cabeza y el pecho se vencen hacia atrás)
        for (const n of ['spine_01', 'spine_02', 'spine_03']) { turn(B[n], pushAx, 0.17 * hit); turn(B[n], side, 0.09 * slump - 0.15 * back); }
        turn(B.neck_01, side, 0.2 * slump - 0.34 * back); turn(B.Head, side, 0.16 * slump - 0.2 * back);
        // Brazos sueltos y separados
        const aim = (b, c, dir, k) => {
            if (!b || !c) return;
            const cur = c.getWorldPosition(new V()).sub(b.getWorldPosition(new V())).normalize();
            rotateWorld(b, new Q().setFromUnitVectors(cur, cur.clone().lerp(dir, k).normalize()));
        };
        for (const [s, m] of [['l', 1], ['r', -1]]) {
            const sway = Math.sin(t * 3.1 + (m > 0 ? 0 : 1.7)) * 0.08 * slump, open = 0.55 + 0.5 * back;
            const d = (x, y, z) => new V().addScaledVector(side, x * m).addScaledVector(fwd, z).add(new V(0, y, 0)).normalize();
            aim(B['upperarm_' + s], B['lowerarm_' + s], d(open, -1, 0.02 + sway - 0.25 * back), slump);
            aim(B['lowerarm_' + s], B['hand_' + s], d(open * 0.7, -0.9, 0.42 + sway), slump);
        }
        // Rodillas flexionadas con los pies donde estaban; al subir, una pierna se adelanta y la otra cuelga
        if (this.feet) ['l', 'r'].forEach((s, i) => {
            const foot = B['foot_' + s], q = foot.getWorldQuaternion(new Q()), target = this.feet[i].clone().add(a.group.position);
            target.y += (i ? 0.17 : -0.03) * back; target.addScaledVector(fwd, (i ? 0.14 : -0.1) * back);
            limbTo(B['thigh_' + s], B['calf_' + s], foot, target, fwd.clone().addScaledVector(side, i ? -0.25 : 0.25));
            foot.quaternion.copy(foot.parent.getWorldQuaternion(new Q()).invert().multiply(q)); foot.updateMatrixWorld(true);
        });
    }

    update(dt, camera, cue) {
        const t = (this.t = pace(this.r += dt)), a = this.a, P = this.base;
        if (this.fall) {                              // le pillaron en el aire: cae
            this.vy += 22 * dt; P.y = Math.max(this.ground, P.y - this.vy * dt);
            if (P.y <= this.ground) this.fall = false;
        }
        if (a && t < T.cutEnd + 0.1) this.pose();
        if (this.cues === 0 && t >= T.drone) { this.cues = 1; cue('drone', P); }
        if (this.cues === 1 && t >= T.flash - 0.04) { this.cues = 2; cue('beam', P); }

        // Farol: baja en curva, se queda y se marcha
        const d = this.drone, inn = ss(T.drone, T.here, t), out = clamp((t - T.leave) / (T.end - T.leave)), far = (1 - inn) ** 2.2;
        d.visible = t > T.drone && t < T.end;
        const dx = Math.sin(this.yaw), dz = Math.cos(this.yaw), o2 = out * out;
        const y = P.y + this.top + Math.sin(t * 3.4) * 0.035 + (this.inside ? 0 : far * 7 + o2 * 13);
        d.position.set(P.x + this.push.x * 0.16 + (this.inside ? 0 : dx * (far * 6 + o2 * -5)), y, P.z + this.push.z * 0.16 + (this.inside ? 0 : dz * (far * 6 + o2 * -5)));
        const tilt = this.inside ? 0 : far * 0.5 - out * 0.45;
        d.rotation.set(tilt * dz, t * 0.7 + this.yaw, -tilt * dx);
        d.scale.setScalar(this.inside ? ss(T.drone, 0.7, t) * (1 - ss(T.leave, T.leave + 0.35, t)) + 0.001 : 1 - 0.7 * o2);
        this.rotors.forEach((r, i) => { r.rotation.y = t * 48 * (i % 2 ? 1 : -1); });
        const open = ss(T.beam, T.beam + 0.28, t) * (1 - ss(T.close, T.close + 0.28, t));
        this.lensMat.color.setRGB(0.4 + 1.6 * open, 0.9 + 1.5 * open, 1.1 + 1.6 * open);

        const fx = this.fx.visible = t > T.flash - 0.2 && t < T.end - 0.3;
        if (fx) this.light(t, open, camera);

        // Holograma
        if (a && t >= T.grid && !this.skins) this.dress();
        const u = this.holo.uniforms;
        u.uBase.value.copy(a ? a.group.position : P); u.uT.value = t;
        u.uGrid.value = ss(T.grid - 0.05, T.fill + 0.25, t); u.uFill.value = 0.92 * ss(T.fill, T.white + 0.1, t); u.uWhite.value = ss(T.white, T.gone - 0.02, t);
        u.uCut.value = t < T.cut ? 0 : 0.001 + clamp((t - T.cut) / (T.cutEnd - T.cut));
        if (this.originals && t >= T.gone) for (const [o] of this.originals) o.layers.mask = 0;
        if (a && t >= T.cutEnd + 0.1) this.release(false);
        return t < T.end;
    }

    light(t, open, camera) {
        const P = this.base, lens = this.lens.getWorldPosition(new V()), len = Math.max(0.5, lens.y - P.y);
        this.beam.position.copy(lens);
        const w = 1.28 * (0.12 + 0.88 * open);
        this.beam.scale.set(w, len * Math.min(1, open * 1.35 + 0.05), w);
        this.beam.visible = open > 0.01;
        this.uCone.uA.value = open; this.uCone.uT.value = t; this.uTri.uA.value = open * 0.8;
        this.tris.forEach((m, k) => { m.rotation.y = t * (1.5 - k * 0.55) * (k % 2 ? -1 : 1) + k * 1.3 + this.yaw; });
        const floor = P.y + 0.1;
        this.disc.position.set(lens.x, floor, lens.z); this.disc.scale.setScalar(2.1);
        this.uDisc.uA.value = open * (0.35 + 0.65 * ss(T.white, T.cut + 0.3, t));
        this.rings.forEach((m, k) => {
            const r = (t - T.cut - k * 0.27) / 1.05, u = m.userData.u;
            m.visible = r > 0 && r < 1;
            if (!m.visible) return;
            m.position.set(lens.x, floor + 0.05 + 2.0 * r * r * (3 - 2 * r), lens.z);
            m.scale.setScalar(1.55 - 0.6 * r);
            u.uA.value = ss(0, 0.12, r) * (1 - ss(0.72, 1, r)); u.uT.value = t + k;
        });
        // Destello en el pecho: revienta, late mientras le abre el haz y crece al volverse blanco
        const chest = this.a && this.a.sk && this.a.sk.bones.spine_03, f = this.flare;
        if (chest) chest.getWorldPosition(f.position); else if (this.a) f.position.copy(this.a.group.position).y += 1.25;
        f.position.addScaledVector(new V().copy(camera.position).sub(f.position).normalize(), 0.6);   // (por delante del cuerpo, pero no a través de árboles y paredes)
        f.quaternion.copy(camera.quaternion);
        const pop = ss(T.flash - 0.12, T.flash, t) * (1 - 0.55 * ss(T.flash, T.flash + 0.3, t)), end = 1 - ss(T.gone, T.cut + 0.35, t);
        const s = (pop * 2.4 + 0.12 * Math.sin(t * 26) * pop + 0.9 * ss(T.white - 0.1, T.gone, t)) * end;
        f.visible = s > 0.02; f.scale.setScalar(Math.max(0.01, s)); f.material.opacity = clamp(end * 0.95);
        // Cubitos: unos cuantos asoman al empezar; los demás salen de donde se va deshaciendo y suben a la lente
        const m = this.cubes, M = this._m || (this._m = new THREE.Matrix4()), q = camera.quaternion, p = new V(), sc = new V();
        let n = 0;
        for (let i = 0; i < N; i++) {
            const early = i < 9, h = early ? 0.35 + hash(i, 2) * 1.5 : (1 - (i - 9) / (N - 9)) * 1.95;
            const born = early ? T.flash + 0.06 + hash(i, 3) * 0.55 : T.cut + (1 - h / TALL) * (T.cutEnd - T.cut) * 0.8 + hash(i, 3) * 0.12;
            const go = early ? T.white + 0.2 + hash(i, 4) * 0.5 : born, life = 0.55 + hash(i, 5) * 0.45, k = (t - go) / life;
            if (t < born || k >= 1) continue;
            const an = hash(i, 6) * PI * 2 + Math.max(0, k) * (hash(i, 7) - 0.5) * 5, rad = (early ? 0.4 + hash(i, 8) * 0.35 : 0.1 + hash(i, 8) * 0.34);
            const e = Math.max(0, k), kk = e * e * (1.6 - 0.6 * e), swell = 1 + 0.5 * Math.sin(PI * Math.min(1, e * 1.6));
            p.set(P.x + Math.cos(an) * rad * swell, P.y + 0.3 * (1 - kk) + h + (early ? Math.sin(t * 2 + i) * 0.05 : 0), P.z + Math.sin(an) * rad * swell).lerp(lens, kk);
            const z = (0.035 + hash(i, 9) * hash(i, 9) * 0.1) * ss(0, 0.1, t - born) * (1 - ss(0.75, 1, e));
            const thin = hash(i, 10) < 0.22;
            M.compose(p, q, sc.set(thin ? z * 0.3 : z, thin ? z * 1.7 : z, z)); m.setMatrixAt(n++, M);
        }
        m.count = n; m.visible = n > 0; m.instanceMatrix.needsUpdate = true;
    }
    // Devuelve el muñeco como estaba. keep: ha vuelto a la partida y se sigue viendo
    release(keep) {
        const a = this.a;
        if (!a) return;
        for (const m of this.skins || []) { m.parent && m.parent.remove(m); }
        for (const [o, mask] of this.originals || []) o.layers.mask = mask;
        if (a.sk && this.root) { for (const [b, q] of this.bones) b.quaternion.copy(q); a.sk.root.position.copy(this.root.p); a.sk.root.quaternion.copy(this.root.q); }
        if (this.item) this.item.visible = this.itemOn;
        this.skins = this.originals = null; this.bones = [];
        a.dn = null; a.dying = null; this.a = null;
        if (!keep) a.group.visible = false;
    }
    stop() { this.release(true); this.g.visible = false; }
}

export class DeathDrones {
    constructor(scene) {
        this.scene = scene;
        this.rigs = [new Rig(scene)];      // (el primero, ya: así warmUp prepara sus luces)
        this.onCue = null;                 // (kind, pos): sonidos, los pone PlayView
    }
    // Devuelve false si no toca (muy lejos o ya hay muchos): Viewer3D pone entonces la columna de luz de siempre
    start(a, opts, camera) {
        if (a.dying) a.dying.stop();
        if (!opts.own && a.group.position.distanceTo(camera.position) > FAR) return false;
        let r = this.rigs.find(q => !q.g.visible);
        if (!r && this.rigs.length < MAX) this.rigs.push(r = new Rig(this.scene));
        if (!r && opts.own) (r = this.rigs[0]).stop();
        if (!r) return false;
        r.start(a, opts);
        return true;
    }
    // Segundos que lleva la despedida de p (-1: no hay)
    timeOf(p) { const r = this.rigs.find(q => q.g.visible && q.who === p); return r ? r.r : -1; }
    update(camera) {
        const now = performance.now();
        for (const r of this.rigs) {
            if (!r.g.visible) continue;
            const dt = (now - r.last) / 1000; r.last = now;   // (reloj de verdad: el de la vista va más lento a pocos FPS)
            if (!r.update(Math.min(0.25, dt), camera, (k, p) => this.onCue && this.onCue(k, p))) { r.release(false); r.g.visible = false; }
        }
    }
    clear() { for (const r of this.rigs) if (r.g.visible) r.stop(); }
}
