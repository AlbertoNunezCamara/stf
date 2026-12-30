// Dibuja solo las piezas de los pueblos y los árboles y rocas que se ven (paredes, muebles, coches...), uno a uno.
//
// Las mallas de los pueblos (Towns3D.Kit.build y Models3D) y de la vegetación (Vegetation3D) son InstancedMesh de trozos grandes: la tarjeta dibujaba
// todas sus piezas, dos veces (imagen y sombras), aunque solo asomara una. Aquí esas mallas se quedan como «fuente»
// (World, las puertas y las construcciones siguen escribiendo en sus matrices) y no se dibujan; en su lugar hay, por
// cada geometría y material de todo el mapa, dos mallas con las matrices de lo que toca:
//   · imagen: las piezas dentro de lo que ve la cámara y que ocupan al menos MIN_PX píxeles (con más aumento, más lejos)
//   · sombras: las que caen dentro del cuadro de sombras del sol, se vean o no. Como la sombra no mira el material, van
//     juntas todas las de la misma forma, y un modelo de varios materiales es una sola pieza
// Los árboles pasan al modelo simple cada uno a su distancia (TREE_FAR), no por trozos de mapa.
// Antes que nada se dibuja solo la profundidad de las piezas sencillas (paredes, suelos, techos: PRE_TRIS): así lo que
// queda detrás no se pinta para luego taparlo, que era casi la mitad del trabajo de la tarjeta. No cambia ningún píxel.
// La lista de la sombra solo se rehace si cambia el cuadro de sombras o una pieza (castVer; ShadowCache.js la guarda dibujada).
// Se sabe que una fuente ha cambiado por la versión de su instanceMatrix (needsUpdate = true la sube).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PERF } from './FrameBudget.js';
import { bevelMaterial } from './KitShapes.js';

export const HIDDEN = 30;     // capa de las mallas fuente: ninguna cámara la mira; para tocarlas con un rayo, Raycaster.layers.enable
const MIN_PX = 4;             // diámetro mínimo en pantalla (a 1080 de alto) para dibujar una pieza
const FURN_FAR = 170;         // m: los muebles (dentro de las casas), hasta aquí como mucho
const TREE_FAR = 215;         // m: desde aquí, el árbol simple (es la marca: la distancia de cada calidad la da scene.userData.treeFar, Viewer3D)
const FURN_SHADOW = 60;       // m: sombra de los muebles (casi siempre a cubierto), desde el centro del cuadro de sombras
const RUN = 32;               // piezas seguidas que se descartan de una vez
const PRE_TRIS = 60;          // triángulos de una pieza que entra en la pasada previa de profundidad
const MIN_SHADOW_R = 0.1;     // m: radio de lo que ya no deja sombra visible

const SHADE = new THREE.MeshBasicMaterial();   // (las sombras solo miran la forma)
// Pasada previa: solo profundidad, un pelo por detrás de la pieza para que esta siempre la gane
const pres = {};
function preMaterial(side, bevel) {
    const k = side + (bevel ? 'b' : '');
    if (pres[k]) return pres[k];
    const m = pres[k] = new THREE.MeshBasicMaterial({ colorWrite: false, side, fog: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4 });
    m.name = 'previa';
    return bevel ? bevelMaterial(m, 'previa') : m;
}
const _m = new THREE.Matrix4(), _f = new THREE.Frustum(), _v = new THREE.Vector3(), _z = new THREE.Vector3(), _x = new THREE.Vector3(), _y = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

// Objeto que avisa a mitad del recorrido de la escena: WebGLRenderer llama a update() de los LOD al ir apuntando lo que
// se dibuja, y las sombras vienen justo después. Así el grupo de sombras no cuesta nada en la pasada de imagen.
class Cue extends THREE.Object3D {
    constructor(fn) { super(); this.isLOD = true; this.autoUpdate = true; this.update = fn; }
}

export class InstanceCull {
    constructor(scene) {
        this.scene = scene;
        this.root = new THREE.Group(); this.root.name = 'piezas';
        this.root.updateMatrixWorld = () => { };   // (todo en el origen: lo que se coloca son las piezas)
        this.shade = new THREE.Group(); this.shade.name = 'piezas-sombra';
        this.pre = new THREE.Group(); this.pre.name = 'piezas-previa';
        this.castVer = 0; this.box = new Float64Array(5);
        this.root.add(new Cue(() => { this.shade.visible = false; this.pre.visible = PERF.pre && !scene.overrideMaterial; }), this.pre, this.shade, new Cue(() => { this.shade.visible = true; }));
        this.batches = [];
        this.sig = '';
        this.stats = { pieces: 0, drawn: 0, shadow: 0 };
    }

    // Las fuentes: hijas de «towns» y, cuando llegan los modelos, de «town-models»
    adopt() {
        // (buscarlos por su nombre entre miles de mallas en cada fotograma se notaba)
        let towns = this.towns, models = this.models;
        if (!towns || towns.parent !== this.scene) towns = this.towns = this.scene.children.find(o => o.name === 'towns');
        if (!towns) return false;
        if (!models || models.parent !== towns) models = this.models = towns.children.find(o => o.name === 'town-models');
        const more = [...(this.scene.userData.pieces || [])];   // (otras mallas que se apuntan: los cofres)
        const sig = towns.uuid + '|' + (models ? models.uuid : '') + '|' + towns.children.length + '|' + more.map(m => m.uuid).join() + '|' + (this.scene.userData.vegetation?.group.uuid || '');
        if (sig === this.sig) return this.batches.length > 0;
        this.sig = sig;
        if (this.root.parent !== this.scene) this.scene.add(this.root);
        for (const b of this.batches) for (const q of [b.mesh, b.pre]) if (q) { q.removeFromParent(); q.dispose(); }
        this.box.fill(NaN);
        const view = new Map(), cast = new Map(), add = (map, key, m, o) => { if (!map.has(key)) map.set(key, { ...o, src: [] }); map.get(key).src.push(m); };
        const veg = this.scene.userData.vegetation;
        for (const m of [...towns.children, ...(models ? models.children : []), ...more, ...(veg ? veg.group.children : [])]) {
            if (!m.isInstancedMesh) continue;
            m.layers.set(HIDDEN);   // (la fuente no se dibuja)
            const furn = m.parent === models && m.userData.cullDist === 110, tree = !!veg && m.parent === veg.group, low = tree && m.name.endsWith(':lod');
            const has = tree && !low && veg.hasLod(m);
            const band = low ? [TREE_FAR, Infinity] : [0, m.userData.far || (has ? TREE_FAR : furn ? FURN_FAR : Infinity)];
            // (lo transparente, por trozos como estaba: Three ordena las mallas de lejos a cerca)
            if (m.geometry.userData.far) band[1] = Math.min(band[1], m.geometry.userData.far);
            // Con versión fina (KitShapes.js): cerca, esa; lejos, la sencilla. split: [metros, metros por cada metro de radio]
            const fine = m.geometry.userData.fine, split = fine && m.geometry.userData.split;
            for (const side of fine ? [1, 2] : [0]) add(view, [m.geometry.uuid, m.material.uuid, m.receiveShadow, !!m.instanceColor, band.join(), side, m.material.transparent ? m.uuid : ''].join('|'), m, { band, side, split, geo: side === 1 ? fine : m.geometry, mat: m.material });
            if (!m.castShadow || low) continue;
            // Sombra: una vez por modelo (su primera pieza trae las matrices; la geometría, todas juntas)
            const md = m.userData.model;
            if (md && md.parts[0].geo !== m.geometry) continue;
            const geo = md ? this.shadowGeo(md) : m.geometry, own = tree || m.material.alphaTest > 0 || m.material.side === THREE.DoubleSide ? m.material : SHADE;
            add(cast, geo.uuid + '|' + own.uuid + '|' + furn, m, { band: [0, furn ? FURN_SHADOW : Infinity], geo, mat: own });
        }
        // Un grupo en el que ya solo quedan fuentes no se enseña: así Three no las recorre una a una en cada pasada
        for (const g of [models, towns, veg && veg.group]) if (g) g.visible = g.children.some(o => o === models ? models.visible : !(o.isInstancedMesh && o.layers.mask === 1 << HIDDEN));
        this.todo = new Set();
        for (const b of this.batches) for (const m of b.src) if (m.instanceMatrix._cull) m.instanceMatrix._cull.list.length = 0;
        this.batches = [...view.values()].map(q => this.batch(q, false)).concat([...cast.values()].map(q => this.batch(q, true)));
        for (const b of this.batches) { this.todo.add(b); for (const m of b.src) this.watch(m.instanceMatrix, b); }
        this.stats.pieces = this.batches.reduce((s, b) => s + (b.cast ? 0 : b.n), 0);
        return true;
    }

    // Al escribir en una fuente (needsUpdate = true) sus lotes quedan apuntados: preguntar la versión de las casi 7.000
    // fuentes en cada fotograma costaba más que todo lo demás
    watch(at, b) {
        if (at._cull && at._cull.of === this) { if (!at._cull.list.includes(b)) at._cull.list.push(b); return; }
        const own = at._cull; at._cull = { of: this, list: [b] };
        if (!own) Object.defineProperty(at, 'needsUpdate', { configurable: true, set(v) { if (v) { this.version++; for (const q of this._cull.list) this._cull.of.todo.add(q); } } });
    }

    // Todas las piezas de un modelo en una geometría (solo posiciones)
    shadowGeo(md) {
        if (md.shade) return md.shade;
        if (md.parts.length === 1) return (md.shade = md.parts[0].geo);
        const list = md.parts.map(p => {
            const g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone(), q = new THREE.BufferGeometry();
            const at = g.attributes.position, r = g.drawRange, n = Math.min(at.count, r.count);
            const out = new Float32Array(n * 3);
            for (let i = 0; i < n; i++) { out[i * 3] = at.getX(r.start + i); out[i * 3 + 1] = at.getY(r.start + i); out[i * 3 + 2] = at.getZ(r.start + i); }
            return q.setAttribute('position', new THREE.BufferAttribute(out, 3));
        });
        return (md.shade = mergeGeometries(list));
    }

    batch({ src, band, geo, mat, side = 0, split = null }, cast) {
        const n = src.reduce((s, m) => s + m.count, 0), a = src[0];
        const p = new THREE.InstancedMesh(geo, mat, n);
        p.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        const cols = a.instanceColor && !cast ? new Float32Array(n * 3) : null;
        if (cols) { p.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3); p.instanceColor.setUsage(THREE.DynamicDrawUsage); }
        p.frustumCulled = false; p.castShadow = cast; p.receiveShadow = a.receiveShadow; p.renderOrder = a.renderOrder; p.count = 0; p.visible = false;
        p.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e4);
        (cast ? this.shade : this.root).add(p);
        const off = [];
        let o = 0;
        for (const m of src) { off.push(o); if (cols) cols.set(m.instanceColor.array.subarray(0, m.count * 3), o * 3); o += m.count; }
        if (!geo.boundingSphere) geo.computeBoundingSphere();
        // Un modelo con mucho detalle deja de dibujarse algo antes que una tabla: a ese tamaño ya no se distingue
        const tris = (geo.index ? geo.index.count : geo.attributes.position.count) / 3, px = Math.min(7, Math.max(MIN_PX, Math.sqrt(tris) * 0.2));
        const own = mat.userData.bevel ? !!geo.attributes.aStfCut : false;
        let pre = null;
        if (!cast && tris <= PRE_TRIS && !mat.transparent && !(mat.alphaTest > 0) && mat.depthWrite && mat.depthTest && mat.colorWrite && mat.visible) {
            pre = new THREE.InstancedMesh(geo, preMaterial(mat.side, own), 1);
            pre.instanceMatrix = p.instanceMatrix;   // (las mismas piezas)
            pre.frustumCulled = false; pre.renderOrder = -1000; pre.count = 0; pre.visible = false; pre.boundingSphere = p.boundingSphere;
            this.pre.add(pre);
        }
        // Tramos de piezas seguidas (vienen por zonas del mapa) con la esfera que las rodea: [x, y, z, radio, radio de la mayor]
        const runs = [], step = mat.transparent ? n : RUN;
        for (let s = 0; s < src.length; s++) for (let i = 0; i < src[s].count; i += step) runs.push(off[s] + i, off[s] + Math.min(src[s].count, i + step), s);
        return { pre, runs: new Int32Array(runs), rsph: new Float32Array(runs.length / 3 * 5), side, split, src, n, geo, cast, pxK: (MIN_PX / px) ** 2, near2: band[0] ** 2, far2: band[1] ** 2, treeN: band[0] === TREE_FAR, treeF: band[1] === TREE_FAR, mesh: p, ids: new Int32Array(n).fill(-1), count: 0, mats: new Float32Array(n * 16), cols, sph: new Float32Array(n * 4), ver: src.map(() => -1), off };
    }

    // Copia lo que haya cambiado en las fuentes (roturas, puertas) y la esfera de cada pieza
    refresh(b) {
        let any = false;
        for (let s = 0; s < b.src.length; s++) {
            const m = b.src[s], ver = m.instanceMatrix.version;
            if (ver === b.ver[s]) continue;
            b.ver[s] = ver; any = true;
            const A = m.instanceMatrix.array, o = b.off[s], c = b.geo.boundingSphere.center, r = b.geo.boundingSphere.radius, M = b.mats, S = b.sph;
            M.set(A.subarray(0, m.count * 16), o * 16);
            for (let i = 0; i < m.count; i++) {
                const k = i * 16, j = (o + i) * 4;
                const sx = Math.hypot(A[k], A[k + 1], A[k + 2]), sy = Math.hypot(A[k + 4], A[k + 5], A[k + 6]), sz = Math.hypot(A[k + 8], A[k + 9], A[k + 10]);
                S[j] = A[k] * c.x + A[k + 4] * c.y + A[k + 8] * c.z + A[k + 12];
                S[j + 1] = A[k + 1] * c.x + A[k + 5] * c.y + A[k + 9] * c.z + A[k + 13];
                S[j + 2] = A[k + 2] * c.x + A[k + 6] * c.y + A[k + 10] * c.z + A[k + 14];
                S[j + 3] = r * Math.max(sx, sy, sz);   // (0 = rota: no se dibuja)
            }
            this.wrap(b, s);
        }
        return any;
    }

    // Esferas de los tramos de la fuente s
    wrap(b, s) {
        const S = b.sph, R = b.runs, Q = b.rsph;
        for (let k = 0, q = 0; k < R.length; k += 3, q += 5) {
            if (R[k + 2] !== s) continue;
            let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity, top = 0, rad = 0;
            for (let i = R[k]; i < R[k + 1]; i++) {
                const j = i * 4, r = S[j + 3];
                if (!(r > 0)) continue;
                if (r > top) top = r;
                x0 = Math.min(x0, S[j]); x1 = Math.max(x1, S[j]); y0 = Math.min(y0, S[j + 1]); y1 = Math.max(y1, S[j + 1]); z0 = Math.min(z0, S[j + 2]); z1 = Math.max(z1, S[j + 2]);
            }
            const x = (x0 + x1) / 2, y = (y0 + y1) / 2, z = (z0 + z1) / 2;
            if (top) for (let i = R[k]; i < R[k + 1]; i++) { const j = i * 4, r = S[j + 3]; if (r > 0) rad = Math.max(rad, Math.hypot(S[j] - x, S[j + 1] - y, S[j + 2] - z) + r); }
            Q[q] = x; Q[q + 1] = y; Q[q + 2] = z; Q[q + 3] = rad * 1.0001 + 0.001; Q[q + 4] = top;   // (top 0: no queda nada en pie)
        }
    }

    // Pone en la malla las piezas de `list` (si no son las mismas que ya tenía)
    fill(b, list, n, dirty) {
        const P = b;
        let same = !dirty && n === P.count;
        if (same) for (let i = 0; i < n; i++) if (P.ids[i] !== list[i]) { same = false; break; }
        P.mesh.visible = n > 0;
        if (P.pre) P.pre.visible = n > 0;
        // (sombras: si lo que ha cambiado está fuera del cuadro, lo de dentro sigue igual)
        if (!same && dirty && b.cast && n === P.count) {
            const D = P.mesh.instanceMatrix.array, M = b.mats;
            same = true;
            for (let i = 0; same && i < n; i++) { const s = list[i] * 16, d = i * 16; if (P.ids[i] !== list[i]) same = false; else for (let k = 0; k < 16; k++) if (D[d + k] !== M[s + k] && Math.fround(M[s + k]) !== D[d + k]) { same = false; break; } }
        }
        if (same) return false;
        P.count = P.mesh.count = n;
        if (P.pre) P.pre.count = n;
        const A = P.mesh.instanceMatrix, D = A.array, M = b.mats, col = P.mesh.instanceColor;
        for (let i = 0; i < n; i++) {
            const id = P.ids[i] = list[i], s = id * 16, d = i * 16;
            for (let k = 0; k < 16; k++) D[d + k] = M[s + k];
            if (col) { const q = id * 3, e = i * 3; col.array[e] = b.cols[q]; col.array[e + 1] = b.cols[q + 1]; col.array[e + 2] = b.cols[q + 2]; }
        }
        for (const [at, size] of [[A, 16], [col, 3]]) if (at && n) { at.clearUpdateRanges(); at.addUpdateRange(0, n * size); at.needsUpdate = true; }
        return true;
    }

    // Antes de cada fotograma (scene.onBeforeRender, FpsMeter.js)
    update(camera) {
        // (cada fotograma dibuja la escena varias veces: si la cámara no se ha movido, ya está hecho)
        const now = performance.now(), e = camera.matrixWorld.elements, L = this._last || (this._last = new Float64Array(17));
        let same = L[16] === camera.projectionMatrix.elements[5] && now - this._at < 8;
        for (let i = 0; same && i < 16; i++) same = L[i] === e[i];
        if (same || !this.adopt()) return;
        L.set(e); L[16] = camera.projectionMatrix.elements[5];
        const all = !camera.isPerspectiveCamera;   // (la foto del mapa: entra todo)
        if (!this.sun || !this.sun.parent) { this.sun = null; this.scene.traverse(o => { if (o.isDirectionalLight && o.castShadow) this.sun = o; }); }
        _f.setFromProjectionMatrix(_m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse.copy(camera.matrixWorld).invert()));
        const pl = _f.planes, F = this._planes || (this._planes = new Float64Array(20));
        for (let i = 0; i < 5; i++) { const p = pl[i]; F[i * 4] = p.normal.x; F[i * 4 + 1] = p.normal.y; F[i * 4 + 2] = p.normal.z; F[i * 4 + 3] = p.constant; }   // (sin el plano cercano)
        const cam = _v.setFromMatrixPosition(camera.matrixWorld), cx = cam.x, cy = cam.y, cz = cam.z;
        // distancia² / radio² a la que una pieza mide MIN_PX (a 1080 de alto, para que no dependa de la ventana)
        const K = (1080 / Math.tan(camera.fov * Math.PI / 360) / MIN_PX) ** 2;
        const Z2 = (0.4716 / Math.tan(camera.fov * Math.PI / 360)) ** 2;   // (apuntando se ve más de cerca: los límites, más lejos)
        // Cuadro de sombras, en los ejes de la cámara del sol
        const sun = this.sun, sc = sun && sun.shadow.camera;
        let half = 0, tx = 0, ty = 0;
        if (sun) {
            _z.subVectors(sun.position, sun.target.position).normalize(); _x.crossVectors(UP, _z).normalize(); _y.crossVectors(_z, _x);
            half = sc.right; tx = _x.dot(sun.target.position); ty = _y.dot(sun.target.position);
        }
        let drawn = 0, shadow = 0;
        // Sombras: lo mismo que la última vez si no ha cambiado el cuadro ni ninguna pieza
        const box = this.box;
        let redo = all || box[0] !== half || box[1] !== tx || box[2] !== ty || box[3] !== _z.x || box[4] !== _z.y;
        for (const b of this.todo) b.dirty = this.refresh(b);
        if (redo) { box[0] = all ? NaN : half; box[1] = tx; box[2] = ty; box[3] = _z.x; box[4] = _z.y; this.castVer++; }
        const tree2 = (this.scene.userData.treeFar || TREE_FAR) ** 2;
        const near = half < 110;   // (visto desde lejos, la sombra de los muebles no se distingue)
        for (const b of this.batches) {
            if (b.cast && !redo && !b.dirty) { shadow += b.count; continue; }
            if (b.treeN) b.near2 = tree2; else if (b.treeF) b.far2 = tree2;
            const dirty = b.dirty, S = b.sph, R = b.runs, Q = b.rsph, n = b.n, near2 = b.near2 * Z2, far2 = b.far2 * Z2;
            if (!this.ids || this.ids.length < n) this.ids = new Int32Array(n);
            const ids = this.ids;
            let c = 0;
            if (all) for (let i = 0; i < n; i++) { if (!b.near2 && b.side !== 1 && S[i * 4 + 3] > 0) ids[c++] = i; }
            else if (b.cast) {
                const furn = b.far2 !== Infinity;
                if (half && (!furn || near)) for (let k = 0, q = 0; k < R.length; k += 3, q += 5) {
                    if (Q[q + 4] <= MIN_SHADOW_R || Math.abs(_x.x * Q[q] + _x.y * Q[q + 1] + _x.z * Q[q + 2] - tx) > half + Q[q + 3] || Math.abs(_y.x * Q[q] + _y.y * Q[q + 1] + _y.z * Q[q + 2] - ty) > half + Q[q + 3]) continue;
                    for (let i = R[k], j = i * 4; i < R[k + 1]; i++, j += 4) {
                        const r = S[j + 3];
                        if (r <= MIN_SHADOW_R) continue;
                        const x = S[j], y = S[j + 1], z = S[j + 2];
                        if (Math.abs(_x.x * x + _x.y * y + _x.z * z - tx) < half + r && Math.abs(_y.x * x + _y.y * y + _y.z * z - ty) < half + r
                            && (!furn || (x - sun.target.position.x) ** 2 + (y - sun.target.position.y) ** 2 + (z - sun.target.position.z) ** 2 < b.far2)) ids[c++] = i;
                    }
                }
            } else for (let k = 0, q = 0; k < R.length; k += 3, q += 5) {
                // (primero el tramo entero: si ninguna de sus piezas puede entrar, no se miran)
                const X = Q[q], Y = Q[q + 1], Z = Q[q + 2], rr = Q[q + 3], top = Q[q + 4];
                if (!top || F[0] * X + F[1] * Y + F[2] * Z + F[3] < -rr || F[4] * X + F[5] * Y + F[6] * Z + F[7] < -rr || F[8] * X + F[9] * Y + F[10] * Z + F[11] < -rr
                    || F[12] * X + F[13] * Y + F[14] * Z + F[15] < -rr || F[16] * X + F[17] * Y + F[18] * Z + F[19] < -rr) continue;
                const far = Math.sqrt((X - cx) ** 2 + (Y - cy) ** 2 + (Z - cz) ** 2), min = Math.max(0, far - rr), min2 = min * min;
                if (min2 >= K * b.pxK * top * top || min2 >= far2 || (far + rr) ** 2 < near2 || b.side === 1 && min2 >= (b.split[0] + b.split[1] * top) ** 2 * Z2) continue;
                for (let i = R[k], j = i * 4; i < R[k + 1]; i++, j += 4) {
                const r = S[j + 3];
                if (r <= 0) continue;
                const x = S[j], y = S[j + 1], z = S[j + 2], dx = x - cx, dy = y - cy, dz = z - cz, d2 = dx * dx + dy * dy + dz * dz;
                if (b.side && (d2 < (b.split[0] + b.split[1] * r) ** 2 * Z2) !== (b.side === 1)) continue;
                if (d2 < K * b.pxK * r * r && d2 < far2 && d2 >= near2
                    && F[0] * x + F[1] * y + F[2] * z + F[3] > -r && F[4] * x + F[5] * y + F[6] * z + F[7] > -r
                    && F[8] * x + F[9] * y + F[10] * z + F[11] > -r && F[12] * x + F[13] * y + F[14] * z + F[15] > -r
                    && F[16] * x + F[17] * y + F[18] * z + F[19] > -r) ids[c++] = i;
                }
            }
            if (this.fill(b, ids, c, dirty) && b.cast) this.castVer++;
            b.dirty = false;
            if (b.cast) shadow += c; else drawn += c;
        }
        this.todo.clear();
        this._at = performance.now();
        this.stats.ms = this._at - now;
        this.stats.drawn = drawn; this.stats.shadow = shadow;
    }
}
