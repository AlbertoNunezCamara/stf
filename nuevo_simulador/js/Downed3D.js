// Posturas de los derribados (Carry.js): a cuatro patas, arrastrándose, colgando del hombro de quien les
// lleva, y el brazo del que carga. Van por código sobre la animación base (Skins3D), diciendo hacia dónde
// apunta cada hueso, y se funden entre ellas (caer, levantarse, coger y soltar). Lo llama
// Viewer3D.updateSkins cuando ya están colocados todos los personajes.
import * as THREE from 'three';
import { reachTo, curlFingers, rotateWorld } from './Skins3D.js';
import { S, HALF, groundAt } from './Terrain3D.js';

const V = THREE.Vector3, Q = THREE.Quaternion;
const XA = new V(1, 0, 0), MID = new V(0, 1.3, 0);
const ease = (t) => t * t * (3 - 2 * t);
const FALL_S = 0.4, RISE_S = 0.55, LIFT_S = 0.45, LOWER_S = 0.35;   // caer, levantarse, echarlo al hombro y bajarlo
const PITCH = 1.42;                      // a cuatro patas: el tronco casi horizontal, boca abajo

// Al hombro, boca abajo: la cintura en el hombro derecho, el tronco por la espalda y las piernas por
// delante. Ejes del personaje (arriba y al frente) en los de quien le lleva
const UP = new V(0, -0.35, -0.94).normalize(), FRONT = new V(0, -0.94, 0.35).normalize();
const OVER = new Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new V().crossVectors(UP, FRONT), UP, FRONT));

// Hacia dónde va cada hueso, en los ejes del muñeco (x: hacia fuera, y: arriba, z: al frente)
function crawlDirs(side, ph, go, br) {
    const c = Math.sin(ph + (side === 'l' ? 0 : Math.PI)) * go, up = Math.max(0, Math.cos(ph + (side === 'l' ? 0 : Math.PI))) * go;
    const s = -c, sup = Math.max(0, -Math.cos(ph + (side === 'l' ? 0 : Math.PI))) * go;   // (la pierna de un lado va con el brazo del otro)
    return [
        ['upperarm', 'lowerarm', [0.24, -1, 0.14 + 0.5 * c + br * 0.02]],
        ['lowerarm', 'hand', [-0.06, -1, 0.1 + 0.42 * c + 0.45 * up]],
        ['hand', 'mid', [0.05, -0.3 - 0.4 * up, 1]],
        ['thigh', 'calf', [0.16, -1, 0.12 + 0.55 * s]],
        ['calf', 'foot', [0.02, 0.05 + 0.16 * sup, -1]],
        ['foot', 'ball', [0, -0.22, -1]],
    ];
}
const CRAWL_SPINE = [['spine_01', 'spine_02', [0, 0.05, 1]], ['spine_02', 'spine_03', [0, 0.16, 1]], ['spine_03', 'neck_01', [0, 0.2, 1]], ['neck_01', 'Head', [0, 0.5, 0.9]]];
function overDirs(side, sw) {
    return [
        ['upperarm', 'lowerarm', [0.2, -1, -0.12 + sw]],
        ['lowerarm', 'hand', [0.02, -1, -0.02 + sw * 1.6]],
        ['hand', 'mid', [0, -1, 0.05 + sw * 2]],
        ['thigh', 'calf', [0.1, -0.8, 0.6]],
        ['calf', 'foot', [0.02, -0.93 , 0.42 + sw * (side === 'l' ? 0.8 : 0.5)]],
        ['foot', 'ball', [0, -0.8, 0.6]],
    ];
}
const OVER_SPINE = [['spine_01', 'spine_02', [0, -0.62, -0.78]], ['spine_02', 'spine_03', [0, -0.86, -0.5]], ['spine_03', 'neck_01', [0, -0.97, -0.22]], ['neck_01', 'Head', [0, -1, -0.02]]];

const bone = (sk, n, side) => n === 'mid' ? sk.hand[side]?.mid : sk.bones[side ? n + '_' + side : n];
const wpos = (b) => b.getWorldPosition(new V());

// Lleva cada hueso hacia su dirección: k (0 la animación, 1 la postura), w (0 a cuatro patas, 1 al hombro)
function aim(sk, list, over, side, m, gq, k, w) {
    list.forEach(([b, c, d], i) => {
        const from = bone(sk, b, side), to = bone(sk, c, side);
        if (!from || !to) return;
        const o = over[i][2], dir = new V(d[0] * m, d[1], d[2]).normalize().multiplyScalar(1 - w);
        dir.add(new V(-o[0] * m, o[1], o[2]).normalize().multiplyScalar(w));   // (al hombro va del revés: su izquierda es la derecha del otro)
        if (dir.lengthSq() < 1e-6) return;
        dir.normalize().applyQuaternion(gq);
        const cur = wpos(to).sub(wpos(from)).normalize();
        rotateWorld(from, new Q().setFromUnitVectors(cur, cur.clone().lerp(dir, k).normalize()));
    });
}

// Endereza la cadera o los hombros (la animación de base los lleva girados): el eje de lado a lado, x
function level(sk, b, l, r, x, k) {
    const B = sk.bones[b], L = sk.bones[l], R = sk.bones[r];
    if (!B || !L || !R) return;
    const cur = wpos(L).sub(wpos(R)).normalize();
    rotateWorld(B, new Q().setFromUnitVectors(cur, cur.clone().lerp(x, k).normalize()));
}

// ¿Hay que seguir animándolo a mano? (derribado, o aún levantándose)
export const isDowned = (a) => !!a.p.isKnocked || !!a.dn;

export function poseDowned(actors, dt, now) {
    for (const a of actors.values()) {
        const p = a.p, sk = a.sk;
        if (!sk || a.dying) continue;      // (eliminado: la postura la lleva DeathDrone3D)
        if (!a.group.visible || (!p.isKnocked && !a.dn)) { if (!a.group.visible) a.dn = null; continue; }
        const s = a.dn || (a.dn = { k: 0, w: 0, ph: 0, go: 0, last: a.group.position.clone() });
        const by = p.isKnocked && p.carriedBy != null ? actors.get(p.carriedBy) : null, car = by && by.sk && by.group.visible ? by : null;
        s.k = Math.max(0, Math.min(1, s.k + (p.isKnocked ? dt / FALL_S : -dt / RISE_S)));
        s.w = Math.max(0, Math.min(1, s.w + (car ? dt / LIFT_S : -dt / LOWER_S)));
        if (!p.isKnocked && s.k <= 0) { a.dn = null; continue; }
        const k = ease(s.k), w = ease(s.w);
        if (car) {   // va pegado a quien le lleva
            a.pos.copy(car.group.position); a.heading = car.heading;
            a.group.position.copy(car.group.position); a.group.rotation.y = car.group.rotation.y;
        }
        // Paso: al ritmo de lo que avanza
        const mv = Math.hypot(a.group.position.x - s.last.x, a.group.position.z - s.last.z), sp = Math.min(6, mv / Math.max(dt, 1e-3));
        s.last.copy(a.group.position);
        s.go += ((car ? 0 : Math.min(1, sp / 0.9)) - s.go) * (1 - Math.exp(-dt * 8));
        s.ph += Math.min(sp, 3) * dt * 4.2;
        s.sway = (s.sway || 0) + (Math.min(1, sp / 4) - (s.sway || 0)) * (1 - Math.exp(-dt * 4));
        const br = Math.sin(now / 520 + p.id), sw = Math.sin(now / 210) * 0.12 * s.sway + br * 0.02;

        // Inclinado como el suelo (salvo encima de una construcción o en una casa)
        const g = a.group, fx = Math.sin(g.rotation.y) * 0.6, fz = Math.cos(g.rotation.y) * 0.6, at = (x, z) => groundAt((x + HALF) / S, (z + HALF) / S);
        const flat = Math.abs(at(g.position.x, g.position.z) - g.position.y) > 0.35;
        const slope = flat ? 0 : Math.max(-0.7, Math.min(0.7, Math.atan2(at(g.position.x + fx, g.position.z + fz) - at(g.position.x - fx, g.position.z - fz), 1.2)));
        s.slope = (s.slope || 0) + (slope * (1 - w) - (s.slope || 0)) * (1 - Math.exp(-dt * 8));
        const tilt = new Q().setFromAxisAngle(XA, -s.slope * k);

        // Giro del cuerpo entero
        const root = sk.root, base = root.quaternion.clone(), p0 = root.position.clone();
        const crawl = tilt.clone().multiply(new Q().setFromAxisAngle(XA, PITCH + br * 0.015));
        root.quaternion.copy(base).slerp(crawl.slerp(OVER, w), k);
        root.position.set(0, 0, 0);
        g.updateMatrixWorld(true);
        const gq = g.getWorldQuaternion(new Q()).multiply(tilt);
        const side = new V(1, 0, 0).applyQuaternion(root.getWorldQuaternion(new Q()));
        level(sk, 'pelvis', 'thigh_l', 'thigh_r', side, k);
        aim(sk, CRAWL_SPINE, OVER_SPINE, '', 1, gq, k, w);
        level(sk, 'spine_03', 'upperarm_l', 'upperarm_r', side, k);
        aim(sk, CRAWL_SPINE.slice(3), OVER_SPINE.slice(3), '', 1, gq, k, w);
        for (const [side, m] of [['l', 1], ['r', -1]]) aim(sk, crawlDirs(side, s.ph, s.go, br), overDirs(side, sw), side, m, gq, k, w);

        // En el suelo: centrado en su sitio y apoyado en lo más bajo (rodillas, manos o pies)
        const ground = MID.clone().sub(MID.clone().applyQuaternion(root.quaternion)); ground.z -= 0.35;
        const gs = g.scale.x, normal = new V(0, 1, 0).applyQuaternion(tilt);
        let low = Infinity;
        for (const n of ['calf_l', 'calf_r', 'foot_l', 'foot_r', 'ball_l', 'ball_r', 'hand_l', 'hand_r']) if (sk.bones[n]) low = Math.min(low, g.worldToLocal(wpos(sk.bones[n])).add(ground).dot(normal));
        if (low < Infinity) ground.y += (0.09 - low) / normal.y;
        const pos = p0.lerp(ground, k);
        // Al hombro: la cintura, sobre el hombro derecho de quien le lleva
        if (car) {
            const c = car.sk.bones, sh = wpos(c.clavicle_r || c.upperarm_r).lerp(wpos(c.upperarm_r), 0.6);
            s.over = g.worldToLocal(sh).add(new V(0, 0.2, 0.02)).sub(g.worldToLocal(wpos(sk.bones.pelvis)));
        }
        if (s.over && w > 0) { pos.lerp(s.over, w); pos.y += Math.sin(Math.PI * w) * 0.15; }
        root.position.copy(pos);
        g.updateMatrixWorld(true);
        a.label.sprite.position.y = 1.9 + 1.6 * w + 1.4 * (1 - k);

        // El que carga: el brazo derecho rodea las piernas del derribado
        if (car && w > 0.05) {
            const cs = car.sk, rq = car.group.getWorldQuaternion(new Q());
            const hold = wpos(sk.bones.calf_l).add(wpos(sk.bones.calf_r)).multiplyScalar(0.5).lerp(wpos(sk.bones.pelvis), 0.25).add(new V(0.02, 0, 0.13).multiplyScalar(gs).applyQuaternion(rq));
            reachTo(cs, 'r', wpos(cs.bones.hand_r).lerp(hold, w), new V(-1, -0.9, 0.1).applyQuaternion(rq));
            if (w > 0.6) curlFingers(cs, 'r');
        }
    }
}

// Quien está cogiendo a alguien se agacha un momento a por él
export function lifting(actors, p) {
    const c = p.carrying != null && actors.get(p.carrying);
    return !!(c && c.sk && (!c.dn || c.dn.w < 0.45));
}
