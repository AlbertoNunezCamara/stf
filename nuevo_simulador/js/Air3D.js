// Caída desde el dirigible: posturas de caída libre (quieto, plano y en picado), colgado del ala delta o del
// paraguas, inclinación al girar, y abrir / guardar / soltar el ala. Lo llama Viewer3D.updateSkins después de
// la animación base. La física es de Human.dropStep; aquí solo se lee p.glider, p._airV y la altura.
import * as THREE from 'three';
import { reachTo, curlFingers, alignHand, fistOf, rotateWorld } from './Skins3D.js';
import { gliderModel, foldGlider, BAR_W } from './Gliders3D.js';

const V = THREE.Vector3, Q = THREE.Quaternion;
const lerp = (a, b, t) => a + (b - a) * t;
const ss = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const clamp = (x, m) => Math.max(-m, Math.min(m, x));
const OPEN_S = 0.42, CLOSE_S = 0.26;       // lo que tarda en abrirse y en guardarse
const MID = new V(0, 1.3, 0);              // el cuerpo gira alrededor de la cintura
const XA = new V(1, 0, 0), ZA = new V(0, 0, 1);

// Hacia dónde apunta cada parte del lado izquierdo, en los ejes del cuerpo (x: hacia fuera): brazo,
// antebrazo, muslo, pantorrilla y pie
const POSE = {
    quieto: [[0.86, 0.42, 0.2], [0.42, 0.88, 0.1], [0.34, -0.86, 0.36], [0.16, -0.78, -0.6], [0, -0.8, 0.6]],
    plano: [[0.92, 0.22, -0.3], [0.42, 0.86, -0.22], [0.34, -0.92, -0.16], [0.16, -0.7, -0.68], [0, -0.96, -0.2]],
    picado: [[0.34, -0.9, -0.26], [0.2, -0.95, -0.22], [0.09, -0.99, -0.04], [0.04, -0.99, -0.12], [0, -1, 0.05]],
    barra: [[0.5, 0.85, 0.2], [0.1, 0.98, 0.1], [0.12, -0.97, 0.02], [0.06, -0.9, -0.42], [0, -0.92, 0.35]],
    mango: [[0.4, 0.6, 0.6], [-0.2, 0.9, 0.3], [0.14, -0.93, 0.3], [0.06, -0.86, -0.48], [0, -0.92, 0.35]],
    posarse: [[0.5, 0.85, 0.2], [0.1, 0.98, 0.1], [0.16, -0.8, 0.56], [0.08, -0.98, -0.12], [0, -0.25, 0.97]],
};
const BONES = [['upperarm', 'lowerarm'], ['lowerarm', 'hand'], ['thigh', 'calf'], ['calf', 'foot'], ['foot', 'ball']];

const airOf = (a) => a.air || (a.air = { open: 0, pitch: 0.5, pv: 0, roll: 0, rv: 0, yaw: a.heading, turn: 0, v: null, last: null, flying: false });
function spring(s, k, vk, to, w, z, dt) {
    for (let left = Math.min(dt, 0.4); left > 1e-5;) {
        const h = Math.min(left, 0.02); left -= h;
        s[vk] += ((to - s[k]) * w * w - 2 * z * w * s[vk]) * h;
        s[k] += s[vk] * h;
    }
}
const spin = (sk, name, ax, ang, rq) => { const b = sk.bones[name]; if (b) rotateWorld(b, new Q().setFromAxisAngle(ax.clone().applyQuaternion(rq), ang)); };

function modelFor(a, id) {
    if (a.glId === id) return a.gl;
    a.glider.clear();
    a.glId = id; a.gl = gliderModel(id);
    if (a.gl) a.glider.add(a.gl);
    return a.gl;
}
// Abre o pliega el modelo. t: 0 guardado, 1 abierto. Primero sale de la espalda y luego se despliega
function setOpen(a, s) {
    const t = s.open, u = Math.max(0, (t - 0.3) / 0.7);
    foldGlider(a.gl, u >= 1 ? 1 + 0.09 * Math.exp(-s.since * 5) * Math.sin(s.since * 15) : u * u * (3 - 2 * u) * 1.0);
    a.glider.visible = t > 0.02;
}
const backOf = (a) => {       // plegado, a la espalda (en los ejes del muñeco)
    const r = a.sk.root;
    return { p: new V(0, 1.75, -0.42).applyQuaternion(r.quaternion).add(r.position), q: r.quaternion.clone().multiply(new Q().setFromAxisAngle(XA, -1.5)) };
};
function step(a, s, on, dt) {
    const was = s.open;
    s.open = Math.max(0, Math.min(1, s.open + (on ? dt / OPEN_S : -dt / CLOSE_S)));
    s.since = s.open >= 1 && was >= 1 ? (s.since || 0) + dt : 0;
}

// En tierra: si aún se está guardando, a la espalda. (también lo llama quien no vuela, así que sale enseguida)
export function groundGlider(a, dt) {
    const s = a.air;
    if (!s) return;
    s.flying = false;
    if (!s.open || !a.gl) { a.glider.visible = false; return; }
    step(a, s, false, dt);
    setOpen(a, s);
    const b = backOf(a), k = ss(0.3, 1, s.open);
    a.glider.position.copy(b.p).lerp(s.gp || b.p, k);
    a.glider.quaternion.copy(b.q).slerp(s.gq || b.q, k);
}

// h: altura sobre el suelo (m). far: lejos de la cámara, sin manos ni dedos
export function poseAir(a, p, id, dt, now, h, far) {
    const sk = a.sk, s = airOf(a), root = sk.root;
    if (!s.flying) { s.flying = true; s.open = 0; s.pitch = 0.5; s.pv = s.rv = s.roll = s.turn = 0; s.yaw = a.heading; s.v = s.last = null; }
    // Velocidad (m/s; y hacia arriba): la de la física o, si no llega (online), la que lleva en pantalla
    const g = a.group.position;
    if (p._airV) s.v = (s.v || new V()).set(p._airV.x, p._airV.z, p._airV.y);
    else {
        if (s.last && dt > 1e-4) {
            const w = g.clone().sub(s.last).divideScalar(dt); w.clampLength(0, 45);
            s.v = s.v ? s.v.lerp(w, 1 - Math.exp(-dt * 6)) : w;
        }
        s.last = (s.last || new V()).copy(g);
    }
    const v = s.v || new V(0, -15, 0), sh = Math.sin(a.heading), ch = Math.cos(a.heading);
    const vf = v.x * sh + v.z * ch, vs = v.x * ch - v.z * sh, hs = Math.hypot(v.x, v.z);
    const dy = Math.atan2(Math.sin(a.heading - s.yaw), Math.cos(a.heading - s.yaw)); s.yaw = a.heading;
    s.turn += (clamp(dy / Math.max(dt, 1e-3), 2.5) - s.turn) * (1 - Math.exp(-dt * 5));

    const on = p.glider !== false;
    step(a, s, on, dt);
    const gl = s.open > 0 || on ? modelFor(a, id) : a.gl, umb = gl && gl.userData.grip === 'mango';
    const o = ss(0, 0.6, s.open), dive = ss(25, 35, -v.y), run = ss(4, 24, hs) * (1 - dive), land = on ? 1 - ss(1.5, 8, h) : 0;
    // Inclinación del cuerpo (0 de pie, π/2 tumbado boca abajo, más = de cabeza) y balanceo al girar, con
    // muelle: al abrir el ala el cuerpo se columpia
    const f = clamp(vf / 16, 1), free = lerp(lerp(0.75, vf < -4 ? 1.15 : 1.42, run), 2.5, dive);
    const hang = lerp(umb ? 0.06 + 0.24 * f : 0.18 + 0.5 * Math.max(-0.4, f), -0.14, land);
    spring(s, 'pitch', 'pv', lerp(free, hang, o), lerp(6, 7.5, o), lerp(0.95, 0.5, o), dt);
    spring(s, 'roll', 'rv', clamp(o > 0.5 ? -0.4 * vs / 16 - 0.2 * s.turn : -0.65 * vs / 30 - 0.28 * s.turn, 0.8), 6, 0.7, dt);
    const rollQ = new Q().setFromAxisAngle(ZA, s.roll);
    root.quaternion.copy(rollQ).multiply(new Q().setFromAxisAngle(XA, s.pitch));
    root.position.copy(MID).sub(MID.clone().applyQuaternion(root.quaternion));
    root.position.y += (1 - o) * Math.sin(now / 420 + p.id) * 0.05;
    a.group.updateMatrixWorld(true);

    // Brazos y piernas
    const rq = root.getWorldQuaternion(new Q()), W = [['quieto', (1 - run) * (1 - dive) * (1 - o)], ['plano', run * (1 - o)], ['picado', dive * (1 - o)], [umb ? 'mango' : 'barra', o * (1 - land)], ['posarse', o * land]];
    const wind = lerp(0.05 + 0.03 * run, 0.02, o), swing = clamp(s.pv, 3) * 0.12 * o;
    spin(sk, 'spine_02', XA, -0.22 * run * (1 - o), rq);
    const look = clamp(-(s.pitch - 0.1) * 0.42, 0.62) * (1 - 0.6 * dive * (1 - o));
    spin(sk, 'neck_01', XA, look * 0.5, rq); spin(sk, 'Head', XA, look * 0.5, rq);
    for (const [side, m] of [['l', 1], ['r', -1]]) BONES.forEach(([b, c], i) => {
        const bone = sk.bones[b + '_' + side], next = sk.bones[c + '_' + side];
        if (!bone || !next || (far && i === 4)) return;
        const d = new V();
        for (const [k, w] of W) if (w > 0.001) d.addScaledVector(d.clone().set(...POSE[k][i]).normalize(), w);
        d.x *= m;
        const ph = now / 70 + i * 1.7 + m + p.id;
        d.y += Math.sin(ph) * wind * 0.5; d.z += Math.sin(ph * 0.83) * wind;
        if (i > 1) { d.z += swing + (m > 0 ? 0.1 : -0.12) * o * (1 - land) + Math.sin(now / 520 + p.id + i * 0.5) * 0.06 * o; }
        if (d.lengthSq() < 1e-6) return;
        d.normalize().applyQuaternion(rq);
        const cur = next.getWorldPosition(new V()).sub(bone.getWorldPosition(new V())).normalize();
        rotateWorld(bone, new Q().setFromUnitVectors(cur, d));
    });
    if (!gl) return;
    if (!s.open) { a.glider.visible = false; return; }

    // El ala: sale de la espalda, sube a las manos y se abre
    setOpen(a, s);
    const L = (b) => a.group.worldToLocal(b.getWorldPosition(new V()));
    const sl = L(sk.bones.upperarm_l), sr = L(sk.bones.upperarm_r), S = sl.clone().add(sr).multiplyScalar(0.5);
    const arm = sl.distanceTo(L(sk.bones.lowerarm_l)) + L(sk.bones.lowerarm_l).distanceTo(L(sk.bones.hand_l));
    const off = umb ? new V(0, arm * 0.5, arm * 0.74) : new V(0, arm * 0.93, 0.16);
    const tq = new Q().setFromAxisAngle(ZA, s.roll * 1.15).multiply(new Q().setFromAxisAngle(XA, (umb ? 0.16 : 0.06) * f - land * 0.4 + clamp(s.pv, 2) * 0.05 + Math.sin(now / 600 + p.id) * 0.02));
    const grip = S.clone().add(off.applyQuaternion(rollQ)), b = backOf(a), k = ss(0.02, 0.45, s.open);
    const pos = b.p.lerp(grip, k), quat = b.q.slerp(tq, k);
    if (!far && k > 0) {
        const gw = a.group.getWorldQuaternion(new Q()).multiply(quat), hd = {};
        const place = (side) => a.group.localToWorld(new V(umb ? 0 : (side === 'l' ? BAR_W : -BAR_W), umb ? (side === 'l' ? 0.2 : 0) : 0, 0).applyQuaternion(quat).add(pos));
        const err = new V();
        for (const side of ['l', 'r']) {
            const m = side === 'l' ? 1 : -1, pole = new V(m * 0.9, umb ? -0.8 : -0.15, umb ? -0.1 : -0.35).applyQuaternion(rq);
            const dir = hd[side] = new V(umb ? 0 : -m, umb ? 1 : 0, 0).applyQuaternion(gw), to = place(side);
            const start = sk.bones['hand_' + side].getWorldPosition(new V());
            reachTo(sk, side, start.clone().lerp(to, k), pole);
            if (k > 0.5) {
                curlFingers(sk, side); alignHand(sk, side, dir);
                for (let i = 0; i < 3; i++) {       // el puño, no la muñeca, en la barra
                    const e = to.clone().sub(fistOf(sk, side));
                    if (e.lengthSq() < 1e-4) break;
                    reachTo(sk, side, sk.bones['hand_' + side].getWorldPosition(new V()).add(e), pole);
                    alignHand(sk, side, dir);
                }
                err.add(fistOf(sk, side).sub(to));
            }
        }
        // Si no llegan del todo, el ala baja hasta las manos
        if (k > 0.5) pos.add(err.multiplyScalar(0.5 * ss(0.5, 1, k)).applyQuaternion(a.group.getWorldQuaternion(new Q()).invert()).divideScalar(a.group.scale.x));
    }
    a.glider.position.copy(pos); a.glider.quaternion.copy(quat);
    s.gp = (s.gp || new V()).copy(pos); s.gq = (s.gq || new Q()).copy(quat);
}
