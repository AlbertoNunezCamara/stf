// Fusil, escopeta y pistola del visor 3D: modelos (models/armas/), dónde van en el cuerpo y cómo se mueven.
// El arma cuelga del cuerpo (no del brazo): se coloca con el cañón apuntando de verdad y luego los dos
// brazos se estiran hasta la empuñadura y el guardamanos. Unidades del muñeco sin escalar, cañón +Z.
// El muñeco mira a +Z, así que su derecha es -X: el gatillo lo lleva el brazo armL (x < 0), que además
// es el lado de la cámara en tercera persona.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// muzzle: punta del cañón · support: mano de apoyo · load: por donde se recarga · strip: franja de rareza
// slide: corredera que retrocede al disparar · reach: cuánto más lejos del cuerpo se empuña (la pistola, con los brazos
// estirados) · kick: retroceso { ms, back (hacia atrás), up (rad), lean (cuerpo), flash (fogonazo grande) }
// box: los mismos puntos para el arma de cajas (la que se ve si el modelo no carga)
export const GUNS = {
    RIFLE: {
        file: 'fusil', moving: 'cargador', kick: { ms: 120, back: 0.1, up: 0.1, lean: 0.04, torso: 0.035 },
        muzzle: [0, 0.172, 1.21], support: [0, 0.1, 0.55], load: [0, -0.13, 0.32],
        strip: { pos: [0, 0.178, 0.17], size: [0.17, 0.05, 0.34] },
        box: { muzzle: [0, 0.03, 1.23], support: [0, -0.06, 0.6], load: [0, -0.22, 0.3] },
    },
    SHOTGUN: {
        file: 'escopeta', moving: 'corredera', kick: { ms: 300, back: 0.24, up: 0.38, lean: 0.13, torso: 0.15, flash: true },
        muzzle: [0, 0.071, 1.235], support: [0, -0.03, 0.59], load: [0, -0.07, 0.24],
        strip: { pos: [0, 0.062, 0.2], size: [0.155, 0.05, 0.27] },
        box: { muzzle: [0, 0.02, 0.98], support: [0, -0.1, 0.55], load: [0, -0.1, 0.2] },
    },
    PISTOL: {
        file: 'pistola', moving: 'cargador', slide: 'corredera', reach: 0.15, kick: { ms: 260, back: 0.13, up: 0.45, lean: 0.07, torso: 0.08, flash: true },
        muzzle: [0, 0.142, 0.73], support: [0.06, -0.035, 0.0], load: [0.02, -0.2, -0.05],
        strip: { pos: [0, 0.066, 0.45], size: [0.15, 0.028, 0.36] },
        box: { muzzle: [0, 0.1, 0.62], support: [0.09, -0.06, 0.04], load: [0, -0.2, 0] },
    },
};
export const isGun = (kind) => Object.hasOwn(GUNS, kind);

const models = {};
const loader = new GLTFLoader();
// Siempre se resuelve: si un modelo falla, ese arma se queda con las cajas
export const gunsReady = Promise.all(Object.entries(GUNS).map(([kind, g]) =>
    loader.loadAsync(new URL(`../models/armas/${g.file}.glb`, import.meta.url).href)
        .then((gltf) => {
            gltf.scene.traverse((o) => { if (o.isMesh) o.castShadow = true; });
            models[kind] = gltf.scene;
        })
        .catch((err) => console.warn(`No se pudo cargar el modelo ${g.file}.glb; se usa el arma de cajas`, err))));

// Cambia las cajas de un objeto-arma por el modelo (si ya está cargado). La franja de rareza se mantiene.
export function dressGun(item, kind) {
    const g = GUNS[kind], model = models[kind];
    if (!model || item.userData.model) return;
    const strip = new THREE.Mesh(new THREE.BoxGeometry(...g.strip.size), item.userData.strip.material);
    strip.position.set(...g.strip.pos);
    const copy = model.clone(true);   // comparte geometría y material entre todos los jugadores
    item.clear();
    item.add(copy, strip);
    item.userData.strip = strip;
    item.userData.model = true;
    item.userData.moving = copy.getObjectByName(g.moving) || null;
    item.userData.slide = (g.slide && copy.getObjectByName(g.slide)) || null;
}

const points = (item, kind) => (item && item.userData.model ? GUNS[kind] : GUNS[kind].box);

// ---------- Postura ----------
const ARM_LEN = 0.86;
const SHOULDER = { L: new THREE.Vector3(-0.6, 2.0, 0), R: new THREE.Vector3(0.6, 2.0, 0) };
const ARMED = { L: new THREE.Vector3(-0.52, 2.0, 0), R: new THREE.Vector3(0.45, 2.0, 0.2) };   // hombros al empuñar
const PIVOT = new THREE.Vector3(-0.3, 1.95, 0);           // alrededor de aquí sube y baja al mirar
const HIP = new THREE.Vector3(-0.17, -0.14, 0.52);       // empuñadura respecto al pivote, encarada
const ADS = new THREE.Vector3(-0.22, 0.1, 0.46);        // apuntando: a la altura de la cara
const DOWN = new THREE.Vector3(0, -1, 0);
const AXIS_X = new THREE.Vector3(1, 0, 0);
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (t) => Math.max(0, Math.min(1, t));
const smooth = (t) => { t = clamp01(t); return t * t * (3 - 2 * t); };
const _p = new THREE.Vector3(), _a = new THREE.Vector3(), _l = new THREE.Vector3(), _r = new THREE.Vector3(), _d = new THREE.Vector3();
const _e = new THREE.Euler();

// Hombros y largo normales (los cambia poseWeapon). keepPose: derribado, conserva el giro de los brazos
export function resetArms(a, keepPose) {
    if (!a.armed) return;
    a.armed = false;
    a.armL.position.copy(SHOULDER.L); a.armR.position.copy(SHOULDER.R);
    a.armL.scale.y = a.armR.scale.y = 1;
    if (!keepPose) { a.armL.rotation.set(0, 0, 0); a.armR.rotation.set(0, 0, 0); }
}

function reach(arm, shoulder, target) {
    arm.position.copy(shoulder);
    _d.copy(target).sub(shoulder);
    const len = _d.length() || 1;
    arm.quaternion.setFromUnitVectors(DOWN, _d.divideScalar(len));
    arm.scale.y = Math.max(0.7, Math.min(1.5, len / ARM_LEN));
}

// Avance de la recarga (0..1) o null. Los humanos la llevan en _reloadUntil; los bots, en _ammo.
export function reloadProgress(a, p, kind, now) {
    const until = (p._reloadUntil && p._reloadUntil[kind]) || (p._ammo && p._ammo[kind + '_r']) || 0;
    if (!isGun(kind) || until <= now) { a._rl = null; return null; }
    if (!a._rl || a._rl.until !== until) a._rl = { until, start: now };
    return (now - a._rl.start) / Math.max(1, until - a._rl.start);
}

// Llamar al final de la animación, después de poseUpper y de las posturas (agachado, deslizar...).
// st: { item, pitch, shotAt, reload, sprint, hide, dt }
export function poseWeapon(a, st, now) {
    const kind = st.item, item = isGun(kind) ? a.held[kind] : null;
    if (kind !== a.wpnKind) {           // cambio de arma: la nueva sube desde abajo
        if (a.wpnKind !== undefined) a.swapAt = now;
        a.wpnKind = kind;
    }
    if (!item) return;
    item.visible = !st.hide;            // trepando o por los aires no se ve
    if (st.hide) return;
    const pts = points(item, kind), shotgun = kind === 'SHOTGUN', pistol = kind === 'PISTOL', gun = GUNS[kind];
    const up = a.aimS || 0, ads = (a.adsS || 0) * up;
    a.runS = (a.runS || 0) + ((st.sprint && up < 0.5 ? 1 : 0) - (a.runS || 0)) * Math.min(1, (st.dt || 0.016) * 10);
    const run = a.runS * (1 - up);
    const pitch = Math.max(-1.1, Math.min(1.1, st.pitch || 0));

    // Posición de la empuñadura y giro del arma: bajada -> corriendo -> encarada (cadera o mira)
    _p.set(-0.36, 1.6, 0.46);
    let rx = -0.45, ry = 0.14, rz = 0;                      // rx: + cañón arriba · ry: + hacia dentro
    if (run > 0.001) {                                      // cruzada delante del pecho, al paso
        const s = a.mo ? a.mo.sw || 0 : Math.sin(a.walk || 0), bob = 1 - s * s;   // (al paso de las piernas)
        _a.set(-0.28 + s * 0.1, 1.38 + bob * 0.09, 0.42 - s * 0.05);
        _p.lerp(_a, run);
        rx = lerp(rx, 0.4 + bob * 0.08, run); ry = lerp(ry, 1.0 + s * 0.16, run); rz = lerp(0, -0.25 + s * 0.12, run);
    }
    if (up > 0.001) {
        _a.copy(HIP).lerp(ADS, ads);
        _a.z += gun.reach || 0;
        _a.applyAxisAngle(AXIS_X, -pitch).add(PIVOT);
        _p.lerp(_a, up);
        rx = lerp(rx, pitch, up); ry = lerp(ry, 0, up); rz = lerp(rz, 0, up);
    }

    // Retroceso: el arma va hacia atrás y sube el cañón
    const since = now - (st.shotAt || 0);
    const dur = gun.kick.ms;
    if (since >= 0 && since < dur) {
        const k = (1 - since / dur) ** 2 * (1 - 0.4 * ads);
        _p.z -= gun.kick.back * k;
        rx += gun.kick.up * k;
    }
    // Corredera de la escopeta después de disparar
    let pump = shotgun && since > 150 && since < 450 ? Math.sin((since - 150) / 300 * Math.PI) : 0;

    // La de la pistola: atrás de golpe y vuelve sola
    let slide = pistol && since >= 0 && since < 150 ? (since < 35 ? since / 35 : 1 - (since - 35) / 115) : 0;

    // Recarga: se ladea el arma; el fusil cambia el cargador y la escopeta mete cartuchos
    let handLoad = 0, drop = 0, magOut = false, shell = 0;
    const r = st.reload;
    // (la escopeta va cartucho a cartucho: r es el avance de cada uno; el arma se queda ladeada hasta el último)
    a.loadS = (a.loadS || 0) + ((shotgun && r != null ? 1 : 0) - (a.loadS || 0)) * Math.min(1, (st.dt || 0.016) * 12);
    if (r != null || (shotgun && a.loadS > 0.02)) {
        const k = shotgun ? smooth(a.loadS) : smooth(Math.min(r / 0.15, (1 - r) / 0.15));
        rx = lerp(rx, rx * 0.35 + 0.22, k); ry = lerp(ry, 0.35, k); rz = lerp(rz, 0.7, k);
        _p.y -= 0.07 * k; _p.z -= 0.05 * k;
        if (shotgun) {
            handLoad = k;
            shell = r == null ? 0 : Math.sin(clamp01(r) * Math.PI);
        } else {
            handLoad = smooth(Math.min((r - 0.05) / 0.12, (0.85 - r) / 0.1));
            drop = r < 0.5 ? smooth((r - 0.18) / 0.18) : 1 - smooth((r - 0.5) / 0.2);
            magOut = r > 0.36 && r < 0.5;
            // Pistola: corredera atrás toda la recarga; con el cargador ya dentro se suelta y da un golpe seco
            if (pistol) {
                slide = r < 0.84 ? smooth(r / 0.08) : Math.max(0, 1 - (r - 0.84) / 0.03);
                rx += 0.12 * Math.max(0, 1 - Math.abs(r - 0.88) / 0.04);
            }
        }
    }
    // Sacar el arma al cambiar
    const swap = now - (a.swapAt || 0);
    if (swap < 280) {
        const k = 1 - smooth(swap / 280);
        _p.y -= 0.4 * k; _p.z -= 0.12 * k;
        rx -= 1.0 * k;
    }

    // El cuerpo gira e inclina: se descuenta para que el cañón siga apuntando al frente
    _e.set(-(rx + a.body.rotation.x), ry - a.body.rotation.y, rz, 'YXZ');
    item.position.copy(_p);
    item.quaternion.setFromEuler(_e);

    const moving = item.userData.moving;
    if (moving) {
        // (el cargador de la pistola baja a lo largo de la empuñadura, que va inclinada)
        moving.position.set(0, shotgun ? 0 : -0.42 * drop, shotgun ? -0.17 * pump : pistol ? -0.1 * drop : 0);
        moving.visible = !magOut;
    }
    if (item.userData.slide) item.userData.slide.position.z = -0.085 * slide;

    // Manos: la del gatillo en la empuñadura; la otra en el guardamanos (o recargando)
    _r.set(0, -0.05, -0.02).applyQuaternion(item.quaternion).add(_p);
    _l.fromArray(pts.support);
    _l.z -= 0.17 * pump;
    if (handLoad > 0) {
        _a.fromArray(pts.load);
        _a.y -= shotgun ? 0.22 * shell : 0.42 * drop;
        _l.lerp(_a, handLoad);
    }
    _l.applyQuaternion(item.quaternion).add(_p);
    reach(a.armL, ARMED.L, _r);
    reach(a.armR, ARMED.R, _l);
    a.armed = true;
}

// Punta del cañón del arma ya encarada hacia donde se mira (coordenadas de la escena). Sirve en el
// momento del disparo, aunque el muñeco aún la tenga bajada.
export function aimedMuzzle(a, kind, pitch, ads, out) {
    const item = a.held[kind];
    pitch = Math.max(-1.1, Math.min(1.1, pitch || 0));
    out.copy(ads ? ADS : HIP);
    out.z += GUNS[kind].reach || 0;
    out.add(_a.fromArray(points(item, kind).muzzle)).applyAxisAngle(AXIS_X, -pitch).add(PIVOT).add(a.body.position);
    a.group.updateMatrixWorld(true);
    return out.applyMatrix4(a.group.matrixWorld);
}

// Punta del cañón tal como se está dibujando ahora (con retroceso)
export function drawnMuzzle(a, kind, out) {
    const item = a.held[kind];
    item.updateWorldMatrix(true, false);
    return out.fromArray(points(item, kind).muzzle).applyMatrix4(item.matrixWorld);
}
