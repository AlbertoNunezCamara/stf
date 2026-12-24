// Consumibles en 3D (diseños originales del juego) y la animación de usarlos.
//  · Modelos: de pie (+Y arriba, +Z al frente), con el origen donde los coge la mano derecha. Los usan la mano
//    (Viewer3D) y el suelo (Loot3D); los iconos del HUD siguen siendo los de img/items.
//  · Partes que se mueven: 'liquid' (baja al beber), 'cap' (tapón), 'lid' (tapa del maletín), 'pad' (gasa),
//    'wrap' (vueltas de venda en el antebrazo).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { at, sph, cyl, tor, box, cone, lathe, finish, markFinish, pieceMaterial } from './Outfit3D.js';
import { reachTo, curlFingers, alignHand, palmOf, fistOf, rotateWorld } from './Skins3D.js';

const PI = Math.PI, H = [PI / 2, 0, 0], X = [0, 0, PI / 2], V = THREE.Vector3;
const ring = (n, f) => [...Array(n)].map((_, i) => f(i * PI * 2 / n, i));
function slab(pts, d) {
    const s = new THREE.Shape(pts.map(p => new THREE.Vector2(...p)));
    return new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: true, bevelSize: 0.006, bevelThickness: 0.006, bevelSegments: 2, curveSegments: 10 }).translate(0, 0, -d / 2);
}
// Muelle de n vueltas, de y0 a y1
const spring = (R, r, n, y0, y1) => {
    const c = new THREE.CatmullRomCurve3([...Array(n * 10 + 1)].map((_, i) => new V(Math.cos(i * PI / 5) * R, y0 + (y1 - y0) * i / (n * 10), Math.sin(i * PI / 5) * R)));
    return new THREE.TubeGeometry(c, n * 14, r, 7);
};
// Hoja (la marca de «vida» del juego)
const HOJA = [...Array(25)].map((_, i) => { const t = i / 24, y = -0.062 + t * 0.128, w = 0.044 * Math.sin(PI * t) ** 0.75; return [w, y]; }), HOJA2 = [...HOJA, ...HOJA.slice(1, -1).reverse().map(([x, y]) => [-x, y])];

// a(parte, color, geometrías, brillo). mouth: la boquilla, desde el agarre. base: altura de su parte de abajo
const C = {
    MINI_SHIELD: { mouth: [0, 0.185, 0], base: -0.15, liquid: -0.105, make(a) {     // ampolla de bolsillo: tubo hexagonal con jaula de latón y anilla
        a('main', '#e3b54a', [cyl(0.074, 0.08, 0.04, [0, -0.13, 0], null, 6), cyl(0.078, 0.07, 0.034, [0, 0.092, 0], null, 6), ...ring(6, t => cyl(0.0075, 0.0075, 0.2, [Math.cos(t) * 0.068, -0.018, Math.sin(t) * 0.068], null, 8))]);
        a('main', '#c9cdf5', cyl(0.047, 0.047, 0.004, [0, 0.074, 0], null, 6)); a('main', '#f4f4fa', cyl(0.026, 0.04, 0.05, [0, 0.13, 0]));
        a('liquid', '#7a6bff', cyl(0.056, 0.056, 0.178, [0, 0.089, 0], null, 6), 1.5); a('liquid', '#d8d2ff', [[0.03, 0.05, 0.047], [-0.02, 0.1, 0.05], [0.012, 0.14, 0.05]].map(p => sph(0.008, p)), 1.5);
        a('cap', '#ef6a5a', [cyl(0.031, 0.031, 0.034, [0, 0.166, 0]), tor(0.026, 0.0065, [0, 0.206, 0])]);
    } },
    BIG_SHIELD: { mouth: [0.2, 0.235, 0], base: -0.21, liquid: -0.125, make(a) {    // cantimplora de campaña: redonda y plana, con mirilla, asa y tapón
        a('main', '#3f4a8c', at(new THREE.SphereGeometry(0.19, 34, 24).scale(1, 1, 0.5), [0.2, -0.01, 0])); a('main', '#f4f4fa', tor(0.19, 0.016, [0.2, -0.01, 0]));
        a('main', '#e3b54a', [1, -1].flatMap(s => [tor(0.118, 0.014, [0.2, -0.01, s * 0.1]), ...ring(8, t => sph(0.0095, [0.2 + Math.cos(t) * 0.143, -0.01 + Math.sin(t) * 0.143, s * 0.072]))]));
        a('main', '#26233a', cyl(0.112, 0.112, 0.2, [0.2, -0.01, 0], H, 30));
        a('liquid', '#7a6bff', at(new THREE.CylinderGeometry(0.105, 0.105, 0.206, 30), [0, 0.115, 0], H).translate(0.2, 0, 0), 1.5);
        a('main', '#d8d2ff', [[0.16, -0.05], [0.24, 0.0], [0.21, 0.05]].flatMap(([x, y]) => [1, -1].map(s => sph(0.012, [x, y, s * 0.104], [1, 1, 0.5]))), 1.4);
        a('main', '#ef6a5a', [at(new THREE.TorusGeometry(0.105, 0.021, 12, 24, PI * 1.05), [0, 0, 0], [0, 0, PI * 0.475]).scale(0.62, 1.1, 1).translate(0.062, 0, 0)]);
        a('main', '#e3b54a', [cyl(0.04, 0.052, 0.05, [0.2, 0.196, 0])]); a('main', '#f4f4fa', cyl(0.032, 0.032, 0.028, [0.2, 0.226, 0]));
        a('cap', '#ef6a5a', [cyl(0.043, 0.043, 0.042, [0.2, 0.248, 0]), sph(0.02, [0.2, 0.277, 0])]); a('main', '#ef6a5a', box(0.05, 0.09, 0.012, [0.33, -0.18, 0], [0, 0, 0.5], 0.005));
    } },
    MEDKIT: { mouth: [0, 0, 0], base: -0.32, make(a) {     // fiambrera de primeros auxilios: maletín verde de tapa curva con una hoja
        a('main', '#2f8f7f', box(0.42, 0.17, 0.26, [0, -0.235, 0], null, 0.035)); a('main', '#f4ead8', box(0.428, 0.026, 0.268, [0, -0.158, 0], null, 0.012));
        a('main', '#f4ead8', [box(0.37, 0.012, 0.21, [0, -0.146, 0], null, 0.005)]); a('main', '#7cc94f', [cyl(0.022, 0.022, 0.12, [-0.12, -0.132, 0.03], X), cyl(0.022, 0.022, 0.12, [-0.12, -0.132, -0.035], X)], 1.2); a('main', '#ef6a5a', box(0.13, 0.02, 0.12, [0.09, -0.134, 0], null, 0.008));
        a('main', '#e3b54a', [-0.13, 0.13].map(x => box(0.04, 0.055, 0.016, [x, -0.18, 0.137], null, 0.006))); a('main', '#1f6f63', [-1, 1].flatMap(x => [-1, 1].map(z => sph(0.03, [x * 0.185, -0.305, z * 0.105]))));
        // (la tapa gira por la bisagra de atrás: origen en ella)
        const lid = at(new THREE.CylinderGeometry(0.13, 0.13, 0.42, 26, 1, false, 0, PI), [0, 0, 0], X).scale(1, 0.85, 1).translate(0, 0, 0.13);
        a('lid', '#2f8f7f', lid); a('lid', '#f4ead8', [-0.15, 0.15].map(x => at(new THREE.TorusGeometry(0.13, 0.009, 8, 20, PI), [0, 0, 0], [0, PI / 2, 0]).scale(1, 0.85, 1).translate(x, 0.001, 0.13)));
        a('lid', '#f4ead8', slab(HOJA2, 0.012).scale(1.15, 1.15, 1).rotateX(-0.75).translate(0, 0.084, 0.217)); a('lid', '#ef6a5a', box(0.009, 0.1, 0.012, [0, 0.088, 0.223], [-0.75, 0, 0], 0.003));
        a('lid', '#7a4526', [at(new THREE.TorusGeometry(0.07, 0.013, 10, 22, PI), [0, 0.1, 0.13]), ...[-0.07, 0.07].map(x => cyl(0.017, 0.017, 0.03, [x, 0.105, 0.13]))]);
        a('pad', '#fff4fb', box(0.1, 0.03, 0.085, [0, 0, 0], null, 0.012)); a('pad', '#7cc94f', box(0.055, 0.034, 0.045, [0, 0, 0], null, 0.01), 1.15);
    } },
    BANDAGE: { mouth: [0, 0, 0], base: -0.115, make(a) {   // carrete de madera con venda a rayas y la punta suelta
        a('main', '#b98246', [-1, 1].map(s => cyl(0.115, 0.115, 0.022, [s * 0.075, 0, 0], X, 30))); a('main', '#7a4526', [-1, 1].map(s => cyl(0.034, 0.034, 0.03, [s * 0.078, 0, 0], X, 18)));
        a('main', '#f4ead8', cyl(0.097, 0.097, 0.13, [0, 0, 0], X, 34)); a('main', '#ef6a5a', cyl(0.0985, 0.0985, 0.02, [0, 0, 0], X, 34));
        const cola = (x0, x1, z) => { const p = [], id = []; for (let i = 0; i <= 8; i++) { const t = i / 8, y = -t * 0.13, w = Math.sin(t * 5) * 0.018; p.push(x0, y, 0.098 + w + z, x1, y, 0.098 + w + z); if (i < 8) { const k = i * 2; id.push(k, k + 2, k + 1, k + 1, k + 2, k + 3); } } const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setIndex(id); g.computeVertexNormals(); return g; };
        a('main', '#f4ead8', cola(-0.064, 0.064, 0)); a('main', '#ef6a5a', cola(-0.01, 0.01, 0.0015));
        a('wrap', '#f4ead8', [0, 1, 2, 3, 4, 5].map(i => at(new THREE.TorusGeometry(0.078, 0.02, 8, 22), [0, 0, 0], [0, 0, 0.18]).translate(0, 0, i * 0.034))); a('wrap', '#ef6a5a', [0, 1, 2, 3, 4, 5].map(i => at(new THREE.TorusGeometry(0.0965, 0.0045, 6, 22), [0, 0, 0], [0, 0, 0]).translate(0, 0, i * 0.034)));
    } },
    CHUG_SPLASH: { mouth: [0, 0.2, 0], base: -0.17, make(a) {   // globo de agua en una red de cuerda, con nudo y etiqueta
        a('main', '#38cfa0', lathe([[0, -0.165], [0.06, -0.155], [0.115, -0.11], [0.138, -0.045], [0.128, 0.025], [0.09, 0.08], [0.045, 0.115], [0.018, 0.13]], [0, 0, 0]), 1.15);
        a('main', '#f4ead8', [...[[-0.1, 0.125], [-0.03, 0.142], [0.04, 0.125]].map(([y, r]) => tor(r, 0.0055, [0, y, 0], H)), ...ring(6, t => tor(0.142, 0.0055, [0, -0.028, 0], [0, t / 2, 0], [1, 0.985, 1]))]);
        a('main', '#ef6a5a', [tor(0.022, 0.012, [0, 0.132, 0], H), cone(0.036, 0.055, [0, 0.165, 0], [PI, 0, 0])]); a('main', '#f4c95d', box(0.05, 0.075, 0.008, [0.05, 0.1, 0.075], [-0.75, 0.55, -0.2], 0.004));
    } },
    SHOCKWAVE: { mouth: [0, 0.2, 0], base: -0.19, make(a) {     // muelle comprimido entre dos topes de goma, con palanca de seguro
        a('main', '#f4c95d', [cyl(0.115, 0.125, 0.05, [0, -0.15, 0]), cyl(0.125, 0.115, 0.05, [0, 0.12, 0])]); a('main', '#1f6f78', [cyl(0.095, 0.075, 0.03, [0, -0.182, 0]), cyl(0.07, 0.095, 0.03, [0, 0.155, 0]), tor(0.122, 0.011, [0, -0.15, 0], H), tor(0.122, 0.011, [0, 0.12, 0], H)]);
        a('main', '#c8d3dd', spring(0.088, 0.0135, 5, -0.125, 0.095)); a('main', '#ff7fd0', [cyl(0.05, 0.05, 0.21, [0, -0.015, 0]), sph(0.03, [0, 0.172, 0])], 1.4);
        a('main', '#ef6a5a', [box(0.03, 0.2, 0.014, [0.135, 0.03, 0], [0, 0, 0.12], 0.006), box(0.13, 0.016, 0.03, [0.07, 0.148, 0], null, 0.006)]);
    } },
};
export const CONSUMABLES = Object.keys(C);

const mat = pieceMaterial(1.2), cache = new Map();
function build(key) {
    const parts = {};
    C[key].make((part, color, geos, glow = 1) => {
        const c = new THREE.Color(color).multiplyScalar(glow), mk = finish(color, glow, [0.5, 0, 0]);
        for (let g of [].concat(geos)) {
            g.deleteAttribute('uv'); if (g.index) g = g.toNonIndexed(); g.clearGroups();
            const col = new Float32Array(g.attributes.position.count * 3);
            for (let i = 0; i < col.length; i += 3) c.toArray(col, i);
            g.setAttribute('color', new THREE.BufferAttribute(col, 3));
            (parts[part] ||= []).push(markFinish(g, mk));
        }
    });
    return Object.fromEntries(Object.entries(parts).map(([k, l]) => [k, mergeGeometries(l)]));
}
// Modelo nuevo (geometría compartida). userData.parts: sus piezas; userData.base: su punto más bajo
export function consumableModel(key) {
    const d = C[key];
    if (!d) return null;
    if (!cache.has(key)) cache.set(key, build(key));
    const g = new THREE.Group(), parts = {};
    for (const [k, geo] of Object.entries(cache.get(key))) { const m = parts[k] = new THREE.Mesh(geo, mat); m.castShadow = true; g.add(m); }
    if (parts.liquid) parts.liquid.position.y = d.liquid;
    if (parts.lid) parts.lid.position.set(0, -0.145, -0.13);
    for (const k of ['pad', 'wrap']) if (parts[k]) parts[k].visible = false;
    if (parts.wrap) { parts.wrap.matrixAutoUpdate = false; parts.wrap.frustumCulled = false; }
    g.userData = { key, parts, base: d.base };
    return g;
}

// ---------- En la mano ----------
const mix = (a, b, t) => a + (b - a) * t;
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const Q = () => new THREE.Quaternion();

// Coloca brazos, cabeza y objeto (después de la animación del cuerpo). a: el muñeco de Viewer3D; body: la raíz del
// personaje (+Z al frente, +X su izquierda). Las posturas van respecto al centro de los hombros.
// fresh: la animación acaba de mover el esqueleto (si no, no se vuelve a inclinar la cabeza)
export function poseConsumable(a, item, now, fresh) {
    const sk = a.sk, body = sk.root, p = a.p, key = item.userData.key, d = C[key], parts = item.userData.parts;
    a.armR.updateWorldMatrix(true, false);
    // Cuánto lleva: por el reloj y, si va por delante, por lo que le falta de verdad (el torneo puede ir más rápido)
    const info = p.isHealing && p.activeHealItem && p.activeHealItem.info;
    if (info && info.key === key) {
        const left = p.waitTime;
        // (encadena dos iguales: vuelve a empezar)
        if (!a.healT0 || a.healKey !== key || (left != null && left > (a.healLeft ?? Infinity) + 100)) { a.healT0 = now; a.healKey = key; }
        a.healLeft = left;
        a.healK = Math.min(1, Math.max((now - a.healT0) / info.timeToUse, left != null ? 1 - left / info.timeToUse : 0));
    } else { a.healT0 = 0; a.healLeft = null; a.healK = null; }
    const k = a.healK, T = info ? info.timeToUse : 1;

    const L = (o) => body.worldToLocal(o.getWorldPosition(new V()));
    const mid = L(sk.bones.upperarm_r).add(L(sk.bones.upperarm_l)).multiplyScalar(0.5);
    const W = (v) => body.localToWorld(v.clone().add(mid)), dir = (v) => v.clone().transformDirection(body.matrixWorld);
    const elbow = (s, out = 0.6) => dir(new V(s === 'r' ? -out : out, -1, -0.35));
    const wide = dir(new V(-1.3, -0.55, 0.75));   // codo derecho abierto y adelantado: el brazo cruza por delante del pecho, no por dentro
    const reach = (s, t, pole) => {       // la palma al punto t
        for (let i = 0; i < 2; i++) { const e = t.clone().sub(palmOf(sk, s)); if (e.lengthSq() < 1e-5) break; reachTo(sk, s, sk.bones['hand_' + s].getWorldPosition(new V()).add(e), pole || elbow(s)); }
    };
    // Objeto con el origen en g (mundo), su +Y hacia u y su frente hacia f (ejes del personaje)
    const place = (obj, g, u, f = new V(0, 0, 1)) => {
        const y = u.clone().normalize(), x = new V().crossVectors(y, f).normalize(), z = new V().crossVectors(x, y);
        const M = new THREE.Matrix4().makeBasis(x, y, z).setPosition(body.worldToLocal(g.clone()));
        M.premultiply(body.matrixWorld).premultiply(obj.parent.matrixWorld.clone().invert());
        if (!obj.matrixAutoUpdate) { obj.matrix.copy(M); obj.matrixWorldNeedsUpdate = true; } else M.decompose(obj.position, obj.quaternion, obj.scale);
        obj.updateMatrixWorld(true);
    };
    const nod = (x, y = 0) => {            // cabeza: + abajo
        const h = sk.bones.Head;
        if (!h || !fresh) return;
        const b = body.getWorldQuaternion(Q());
        rotateWorld(h, b.clone().multiply(Q().setFromEuler(new THREE.Euler(x, y, 0))).multiply(b.invert()));
    };

    // De paseo: en la mano derecha, delante de la cadera
    const box0 = key === 'MEDKIT';
    const rest = box0 ? new V(-0.38, -0.7, 0.1) : new V(-0.34, -0.42, 0.34), restU = new V(0.05, 1, 0.12);
    const parted = (n, on) => { if (parts[n]) parts[n].visible = on; };
    parted('cap', true); parted('pad', false); parted('wrap', false);
    if (parts.liquid) parts.liquid.scale.y = 1;
    if (parts.cap) { parts.cap.position.set(0, 0, 0); parts.cap.quaternion.identity(); parts.cap.scale.set(1, 1, 1); }
    if (parts.lid) parts.lid.rotation.x = 0;
    const holdR = (g, u, f) => { reach('r', W(g)); alignHand(sk, 'r', dir(u)); curlFingers(sk, 'r'); place(item, fistOf(sk, 'r'), u, f); };

    if (k == null) return holdR(rest, restU);

    if (d.liquid != null) {                // ---- beber: destapar, echarse atrás, tragos y bajar
        const up = ss(0, 0.16, k), tip = ss(0.24, 0.38, k) * (1 - ss(0.86, 0.98, k)), out = ss(0.9, 1, k);
        const gulps = Math.max(2, Math.round(T / 420)), g = tip * Math.max(0, Math.sin((k - 0.38) / 0.48 * gulps * PI * 2));
        const chest = new V(-0.1, -0.22, 0.42).lerp(rest, Math.max(1 - up, out * 0.6)), U0 = restU.clone().lerp(new V(0, 1, 0.1), up);
        const u = U0.lerp(new V(0, -0.42 - g * 0.12, -0.9), tip).normalize();
        // En la boca, la que manda es la boquilla
        const m = new V(...d.mouth), y = u, x = new V(1, 0, 0), z = new V().crossVectors(x, y);
        const lips = new V(0, 0.27 + g * 0.008, 0.36), atMouth = lips.sub(x.multiplyScalar(m.x)).sub(y.clone().multiplyScalar(m.y)).sub(z.multiplyScalar(m.z));
        nod(-0.3 * tip - 0.05 * g + 0.14 * up * (1 - ss(0.22, 0.3, k)));
        holdR(chest.lerp(atMouth, tip), u);
        // La izquierda quita el tapón, se lo queda y lo vuelve a poner
        const off = ss(0.17, 0.25, k) * (1 - ss(0.95, 1, k)), w = ss(0.05, 0.15, k) * (1 - ss(0.96, 1, k) * 0.5);
        const cap = item.localToWorld(new V(m.x, m.y + 0.02, 0));
        const t = palmOf(sk, 'l').lerp(cap.lerp(W(new V(0.3, -0.36, 0.34)), off), w);
        reach('l', t); curlFingers(sk, 'l');
        if (off > 0.05 && parts.cap) {
            const f = item.worldToLocal(fistOf(sk, 'l'));
            parts.cap.position.set(f.x - m.x, f.y - m.y, f.z);
        }
        if (parts.liquid) parts.liquid.scale.y = Math.max(0.03, 1 - ss(0.36, 0.86, k));
        return;
    }
    if (key === 'BANDAGE') {               // ---- vendarse: el antebrazo delante y el carrete dando vueltas
        const w = ss(0, 0.14, k) * (1 - ss(0.93, 1, k)), n = 5, s = ss(0.14, 0.88, k), ang = -s * n * PI * 2;
        nod(0.32 * w, -0.05 * w);
        reach('l', palmOf(sk, 'l').lerp(W(new V(-0.26, -0.24, 0.52)), w), elbow('l', 1.4));
        curlFingers(sk, 'l');
        const E = sk.bones.lowerarm_l.getWorldPosition(new V()), Hn = sk.bones.hand_l.getWorldPosition(new V());
        const ax = Hn.clone().sub(E).normalize(), up = new V(0, 1, 0).addScaledVector(ax, -ax.y).normalize(), sd = new V().crossVectors(ax, up);
        const c = E.clone().lerp(Hn, mix(0.55, 0.92, s)), r = 0.21 + 0.04 * Math.sin(s * n * PI * 2);
        const orb = c.addScaledVector(up, Math.cos(ang) * r * 0.75 + 0.03).addScaledVector(sd, Math.sin(ang) * r);
        const last = ss(0.88, 0.93, k);    // (tirón final)
        orb.addScaledVector(up, last * 0.08);
        reach('r', W(rest).lerp(orb, w), elbow('r').lerp(wide, w)); curlFingers(sk, 'r');
        const inv = body.getWorldQuaternion(Q()).invert(), axL = ax.clone().applyQuaternion(inv);
        const f = new V(0, 0, 1).lerp(new V().crossVectors(axL, new V(0, 1, 0)).normalize(), w);
        place(item, fistOf(sk, 'r'), restU, f.normalize());
        if (s > 0.01 && parts.wrap) {
            parts.wrap.visible = true;
            const at0 = E.clone().lerp(Hn, 0.42), len = E.distanceTo(Hn) * 0.46 * s;
            const zz = axL, xx = new V().crossVectors(new V(0, 1, 0), zz).normalize(), yy = new V().crossVectors(zz, xx);
            const M = new THREE.Matrix4().makeBasis(xx, yy, zz).setPosition(body.worldToLocal(at0)).scale(new V(1, 1, Math.max(0.05, len / 0.19 / body.getWorldScale(new V()).x)));
            parts.wrap.matrix.copy(M.premultiply(body.matrixWorld).premultiply(item.matrixWorld.clone().invert()));
            parts.wrap.matrixWorldNeedsUpdate = true; parts.wrap.updateMatrixWorld(true);
        }
        return;
    }
    if (box0) {                            // ---- maletín: abrirlo sobre la izquierda y curarse con gasas
        const w = ss(0, 0.1, k) * (1 - ss(0.95, 1, k)), open = ss(0.1, 0.17, k) * (1 - ss(0.88, 0.95, k));
        const base = new V(0.17, -0.5, 0.43);
        reach('l', palmOf(sk, 'l').lerp(W(base), w));
        const g = w < 1 && k < 0.1 ? W(rest).lerp(W(base.clone().add(new V(0, 0.34, 0.02))), w) : k > 0.95 ? W(rest).lerp(W(base.clone().add(new V(0, 0.34, 0.02))), w) : palmOf(sk, 'l').add(dir(new V(0, 1, 0)).multiplyScalar(0.34 * body.getWorldScale(new V()).y));
        parts.lid.rotation.x = -1.9 * open;
        // Tres gasas: cogerla del maletín y llevarla al hombro, al pecho y al costado
        const q = Math.min(2.999, Math.max(0, (k - 0.17) / 0.71 * 3)), i = Math.floor(q), t = q - i;
        const go = ss(0.22, 0.48, t) * (1 - ss(0.82, 1, t)), rub = go * Math.sin(t * PI * 10) * 0.025;
        const spot = [new V(0.25, -0.05, 0.27), new V(-0.02, -0.22, 0.31), new V(0.14, -0.34, 0.3)][i];
        const inBox = base.clone().add(new V(-0.03, 0.26, 0.03));
        const busy = open > 0.5;
        nod((0.34 - 0.12 * go) * w, (i === 0 ? 0.35 : 0) * go);
        if (busy) {
            const hand = inBox.lerp(spot, go).add(new V(rub, Math.sin(go * PI) * 0.1 + rub, 0));
            reach('r', W(hand), wide); curlFingers(sk, 'r');
        } else reach('r', g.clone());
        place(item, g, new V(0, 1, 0));
        if (busy && t > 0.14 && t < 0.86) { parts.pad.visible = true; parts.pad.position.copy(item.worldToLocal(palmOf(sk, 'r').add(dir(new V(0, -0.02, 0.05).lerp(new V(0, 0, -0.06), go)).multiplyScalar(0.05)))); }
        return;
    }
    // ---- globo: levantarlo y estrellarlo contra el suelo (0,2 s)
    const lift = ss(0, 0.45, k), slam = ss(0.5, 1, k);
    nod(0.3 * slam - 0.1 * lift);
    holdR(rest.clone().lerp(new V(-0.3, 0.42, 0.12), lift).lerp(new V(-0.12, -0.55, 0.5), slam), new V(0, 1, 0.1 - lift * 0.5 + slam * 1.4));
    reach('l', palmOf(sk, 'l').lerp(W(new V(0.4, 0.05, 0.3)), lift * (1 - slam)));
}
