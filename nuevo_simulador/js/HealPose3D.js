// Animación de curarse del personaje con esqueleto: beber el mini escudo (escudos) y vendarse el brazo (vida).
// Los objetos son los de Viewer3D.makeHeldItems: modelados con el eje hacia +Z y el origen en su base.
import * as THREE from 'three';
import { reachTo, curlFingers, alignHand, palmOf, fistOf, rotateWorld } from './Skins3D.js';

const PI = Math.PI, V = THREE.Vector3, Q = THREE.Quaternion, UP_Z = new V(0, 0, 1);
const mix = (a, b, t) => a + (b - a) * t;
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const DRINK = { MINI_SHIELD: 1, BIG_SHIELD: 1 }, WRAP = { BANDAGE: 1, MEDKIT: 1 };
export const hasHealPose = (kind) => !!(DRINK[kind] || WRAP[kind]);

// Cuánto lleva de la cura (0..1) o null: por el reloj y, si va por delante, por lo que le falta de verdad
function progress(a, kind, now) {
    const p = a.p, info = p.isHealing && p.activeHealItem && p.activeHealItem.info;
    if (!info || info.key !== kind) { a.healT0 = 0; a.healLeft = null; return null; }
    const left = p.waitTime;
    if (!a.healT0 || a.healKey !== kind || (left != null && left > (a.healLeft ?? Infinity) + 100)) { a.healT0 = now; a.healKey = kind; }   // (encadena dos: vuelve a empezar)
    a.healLeft = left;
    return Math.min(1, Math.max((now - a.healT0) / info.timeToUse, left != null ? 1 - left / info.timeToUse : 0));
}

// Las posturas van respecto al centro de los hombros, en los ejes del personaje (+Z al frente, +X su izquierda).
// fresh: la animación acaba de mover el esqueleto (si no, no se vuelve a inclinar la cabeza)
export function poseHeal(a, kind, item, now, fresh) {
    const sk = a.sk, body = sk.root, k = progress(a, kind, now);
    const T = k == null ? 1 : a.p.activeHealItem.info.timeToUse;
    a.armR.updateWorldMatrix(true, false);
    const L = (o) => body.worldToLocal(o.getWorldPosition(new V()));
    const mid = L(sk.bones.upperarm_r).add(L(sk.bones.upperarm_l)).multiplyScalar(0.5);
    const W = (v) => body.localToWorld(v.clone().add(mid)), dir = (v) => v.clone().transformDirection(body.matrixWorld);
    const elbow = (s, out = 0.6) => dir(new V(s === 'r' ? -out : out, -1, -0.35));
    const wide = dir(new V(-1.3, -0.55, 0.75));   // codo derecho abierto: el brazo cruza por delante del pecho, no por dentro
    const reach = (s, t, pole = elbow(s)) => {     // la palma al punto t
        for (let i = 0; i < 2; i++) reachTo(sk, s, sk.bones['hand_' + s].getWorldPosition(new V()).add(t).sub(palmOf(sk, s)), pole);
    };
    // Objeto con su eje hacia u (ejes del personaje) y su punto z = grip en el puño derecho
    const scale = item.getWorldScale(new V()).x;
    const hold = (u, grip) => {
        const w = dir(u);
        item.quaternion.copy(item.parent.getWorldQuaternion(new Q()).invert()).multiply(new Q().setFromUnitVectors(UP_Z, w));
        item.position.copy(item.parent.worldToLocal(fistOf(sk, 'r').addScaledVector(w, -grip * scale)));
        item.updateMatrixWorld(true);
    };
    const nod = (x, y = 0) => {            // cabeza: + abajo
        const h = sk.bones.Head;
        if (!h || !fresh) return;
        const b = body.getWorldQuaternion(new Q());
        rotateWorld(h, b.clone().multiply(new Q().setFromEuler(new THREE.Euler(x, y, 0))).multiply(b.invert()));
    };
    const rest = new V(-0.34, -0.42, 0.34);

    if (DRINK[kind]) {                     // ---- destapar, echar la cabeza atrás, tragos y volver a tapar
        const cap = item.children[1], h = cap.userData.z ??= cap.position.z, grip = h * 0.4;
        cap.position.set(0, 0, h);
        const K = k ?? 0, up = ss(0, 0.16, K), out = ss(0.9, 1, K);
        const tip = ss(0.24, 0.38, K) * (1 - ss(0.86, 0.98, K)), gulps = Math.max(2, Math.round(T / 420));
        const g = tip * Math.max(0, Math.sin((K - 0.38) / 0.48 * gulps * PI * 2));
        const u = new V(0.05, 1, 0.12).lerp(new V(0, -0.42 - g * 0.14, -0.9), tip).normalize();
        nod(-0.3 * tip - 0.06 * g + 0.14 * up * (1 - ss(0.22, 0.3, K)));
        // En la boca manda la boquilla: el puño queda detrás, a lo largo del frasco
        const atMouth = new V(0, 0.27 + g * 0.01, 0.37).addScaledVector(u, -(h - grip) * scale / body.getWorldScale(new V()).x);
        reach('r', W(rest.clone().lerp(new V(-0.1, -0.22, 0.42), up * (1 - out)).lerp(atMouth, tip)));
        alignHand(sk, 'r', dir(u)); curlFingers(sk, 'r');
        hold(u, grip);
        if (k == null) return;
        // La izquierda quita el tapón, lo aparta y lo vuelve a poner
        const off = ss(0.17, 0.25, K) * (1 - ss(0.93, 0.99, K)), w = ss(0.04, 0.15, K) * (1 - 0.4 * ss(0.97, 1, K));
        reach('l', palmOf(sk, 'l').lerp(cap.getWorldPosition(new V()).lerp(W(new V(0.3, -0.36, 0.34)), off), w));
        curlFingers(sk, 'l');
        if (off > 0.05) cap.position.copy(item.worldToLocal(fistOf(sk, 'l')));
        return;
    }
    // ---- vendarse: el antebrazo izquierdo delante y el rollo dando vueltas a su alrededor
    const K = k ?? 0, w = ss(0, 0.14, K) * (1 - ss(0.93, 1, K)), n = Math.max(3, Math.round(T / 500)), s = ss(0.12, 0.88, K), ang = -s * n * PI * 2;
    nod(0.32 * w, -0.05 * w);
    let t = W(rest);
    if (w > 0) {
        reach('l', palmOf(sk, 'l').lerp(W(new V(-0.26, -0.24, 0.52)), w), elbow('l', 1.4));
        curlFingers(sk, 'l');
        const E = sk.bones.lowerarm_l.getWorldPosition(new V()), Hn = sk.bones.hand_l.getWorldPosition(new V());
        const ax = Hn.clone().sub(E).normalize(), up = new V(0, 1, 0).addScaledVector(ax, -ax.y).normalize(), sd = new V().crossVectors(ax, up);
        const pull = ss(0.88, 0.93, K);    // (tirón final para apretarla)
        const orb = E.lerp(Hn, mix(0.55, 0.92, s)).addScaledVector(up, Math.cos(ang) * 0.16 + 0.03 + pull * 0.08).addScaledVector(sd, Math.sin(ang) * 0.2);
        t = t.lerp(orb, w);
    }
    reach('r', t, elbow('r').lerp(wide, w)); curlFingers(sk, 'r');
    hold(new V(0.35, 0.25, 1).normalize(), 0.12);
}
