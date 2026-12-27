// Los personajes, solo cuando se ven y con los polígonos que se distinguen (Viewer3D, justo antes de dibujar).
// · Fuera de la vista y del cuadro de sombras no se dibujan; lejos de las sombras, no las echan.
// · A partir de LOD[n].d metros usan los mismos vértices, huesos y materiales con un índice reducido: los vértices que
//   caen en la misma cuadrícula de unos centímetros (menos de un píxel a esa distancia) se juntan en uno.
import * as THREE from 'three';

const LOD = [{ d: 18, cell: 0.018 }, { d: 40, cell: 0.025 }, { d: 120, cell: 0.075 }, { d: 240, cell: 0.13 }];   // cell: m, con el personaje a su tamaño
const SHADE = LOD.push({ d: Infinity, cell: 0.05 }) - 1;   // el de las sombras de cerca (cada punto del mapa de sombras son unos 6 cm)
const _f = new THREE.Frustum(), _m = new THREE.Matrix4(), _s = new THREE.Sphere(), _v = new THREE.Vector3();
const reduced = new WeakMap();   // geometría original -> [reducidas]

function reduce(geo, cell) {
    const pos = geo.attributes.position, n = pos.count, idx = geo.index ? geo.index.array : null, len = idx ? idx.length : n;
    const norm = geo.attributes.normal, first = new Map(), to = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
        // (además de la casilla, hacia dónde mira: las dos caras de una capa fina no se juntan)
        let k = Math.round(pos.getX(i) / cell) + ',' + Math.round(pos.getY(i) / cell) + ',' + Math.round(pos.getZ(i) / cell);
        if (norm) { const x = norm.getX(i), y = norm.getY(i), z = norm.getZ(i), a = Math.abs(x), b = Math.abs(y), c = Math.abs(z); k += a > b && a > c ? (x > 0 ? 'a' : 'b') : b > c ? (y > 0 ? 'c' : 'd') : (z > 0 ? 'e' : 'f'); }
        const u = geo.attributes.uv;
        if (u) k += Math.floor(u.getX(i) * 8) + '.' + Math.floor(u.getY(i) * 8);   // (ni zonas distintas de la textura)
        if (!first.has(k)) first.set(k, i);
        to[i] = first.get(k);
    }
    const g = new THREE.BufferGeometry(), out = [], seen = new Set(), groups = geo.groups.length ? geo.groups : [{ start: 0, count: len, materialIndex: null }];
    for (const q of groups) {
        const start = out.length;
        for (let t = q.start; t + 2 < Math.min(len, q.start + q.count); t += 3) {
            const a = to[idx ? idx[t] : t], b = to[idx ? idx[t + 1] : t + 1], c = to[idx ? idx[t + 2] : t + 2];
            if (a === b || b === c || a === c) continue;
            const lo = Math.min(a, b, c), key = a === lo ? a + '_' + b + '_' + c : b === lo ? b + '_' + c + '_' + a : c + '_' + a + '_' + b;
            if (seen.has(key)) continue;
            seen.add(key); out.push(a, b, c);
        }
        if (q.materialIndex !== null) g.addGroup(start, out.length - start, q.materialIndex);
    }
    for (const [name, at] of Object.entries(geo.attributes)) g.setAttribute(name, at);   // (los mismos búferes)
    g.morphAttributes = geo.morphAttributes; g.morphTargetsRelative = geo.morphTargetsRelative;
    g.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(out, 1) : new THREE.Uint16BufferAttribute(out, 1));
    g.boundingSphere = geo.boundingSphere; g.boundingBox = geo.boundingBox;
    return g;
}
function reducedOf(geo, level, unit) {
    let l = reduced.get(geo);
    if (!l) reduced.set(geo, l = []);
    return l[level] || (l[level] = reduce(geo, LOD[level].cell / unit));
}

export class ActorCull {
    constructor(scene) {
        this.scene = scene; this.hidden = []; this.swap = [];
        // Three apunta qué geometría dibuja cada malla al recorrer la escena, y la pasada de sombras (que va después) la
        // vuelve a mirar: esta marca, la última de la escena, pone entre medias la ligera. Cada malla recupera la suya
        // en cuanto se dibuja su sombra
        this.cue = new THREE.Object3D();
        Object.assign(this.cue, { isLOD: true, autoUpdate: true, update: () => {
            for (const q of this.swap) q.o.geometry = q.shade;
        } });
        this.cue.name = 'sombra-personajes';
    }

    // Mallas del personaje (cambian al vestirlo o al cambiar de skin o de pico)
    meshes(a) {
        const key = a.sk ? a.sk.root.uuid : '';
        if (a.cullKey === key && a.cullN === a.body.children.length && a.cullP === !!a.pickDone) return a.cullMeshes;
        a.cullKey = key; a.cullN = a.body.children.length; a.cullP = !!a.pickDone; a.cullLod = -1; a.cullCast = true;
        const list = [], own = new Set();
        if (a.sk) a.sk.root.traverse(o => own.add(o));
        a.group.traverse(o => {
            if (!o.isMesh) return;
            const q = o.userData.cull || (o.userData.cull = { o, geo: o.geometry, cast: o.castShadow, body: own.has(o) });
            if (o.userData.low) o.onBeforeRender = () => { };   // (el paso a la ropa de lejos, aquí con lo demás)
            list.push(q);
        });
        return (a.cullMeshes = list);
    }

    before(actors, camera, sun) {
        camera.updateMatrixWorld();
        _f.setFromProjectionMatrix(_m.multiplyMatrices(camera.projectionMatrix, _m.copy(camera.matrixWorld).invert()));
        const half = sun.shadow.camera.right, zoom = Math.tan(camera.fov * Math.PI / 360) / 0.4716;   // (0,4716: con la vista normal)
        let made = 0;
        this.swap.length = 0;
        if (this.scene.children[this.scene.children.length - 1] !== this.cue) this.scene.add(this.cue);
        // Con mucha gente junta, el detalle entero es para los cuatro más cercanos (los que están a menos de 8 m, siempre)
        const order = [...actors].filter(a => a.group.visible).sort((a, b) => a.group.position.distanceToSquared(camera.position) - b.group.position.distanceToSquared(camera.position));
        let rank = 0;
        for (const a of order) {
            const p = a.group.position, seen = _f.intersectsSphere(_s.set(_v.set(p.x, p.y + 1.5, p.z), 6));
            const shade = Math.hypot(p.x - sun.target.position.x, p.z - sun.target.position.z) < half * 1.42 + 30;   // (la sombra puede caer algo más allá)
            if (!seen && !shade) { a.group.visible = false; this.hidden.push(a); continue; }
            const list = this.meshes(a), d = camera.position.distanceTo(p) * zoom;
            if (a.cullCast !== shade) { a.cullCast = shade; for (const q of list) if (q.cast) q.o.castShadow = shade; }
            // (con un poco de margen al acercarse, para que no baile en el límite)
            let lod = -1;
            for (let i = 0; i < SHADE; i++) if (d > LOD[i].d * (a.cullLod >= i ? 0.92 : 1)) lod = i;
            if (seen && rank++ > 3 && d > 8) lod = Math.max(lod, rank > 8 ? 1 : 0);
            if (lod === a.cullLod || made > 0) { this.shadows(a, list, shade); continue; }
            for (const q of list) {
                if (!q.body || !q.o.isSkinnedMesh && !q.geo.index) continue;
                const src = lod >= 0 && q.o.userData.low || q.geo;
                if (lod >= 0 && !(reduced.get(src) || [])[lod]) made++;
                q.o.geometry = lod < 0 ? q.geo : reducedOf(src, lod, this.unit(q));
            }
            a.cullLod = lod;
            this.shadows(a, list, shade);
        }
    }
    // De cerca, la sombra con la versión ligera
    shadows(a, list, on) {
        for (const q of list) {
            if (!q.body || !q.cast || !q.o.isSkinnedMesh) continue;
            const src = q.o.userData.low || q.geo;
            if (!on || a.cullLod > 1) continue;
            q.shade = reducedOf(src, SHADE, this.unit(q)); q.view = q.o.geometry;
            q.o.onAfterShadow = () => { q.o.geometry = q.view; };
            this.swap.push(q);
        }
    }
    // Metros de cada unidad de la geometría (los esqueletos vienen a escalas distintas)
    unit(q) {
        if (q.unit) return q.unit;
        const g = q.geo;
        if (!q.o.isSkinnedMesh) { q.o.getWorldScale(_v); return (q.unit = Math.max(_v.x, 1e-6)); }
        const i = 0, b = q.o.skeleton.bones[g.attributes.skinIndex.getX(i)];
        _m.multiplyMatrices(b.matrixWorld, q.o.skeleton.boneInverses[g.attributes.skinIndex.getX(i)]).multiply(q.o.bindMatrix);
        return (q.unit = Math.max(1e-6, _v.setFromMatrixColumn(_m, 0).length()));
    }

    after() {
        for (const a of this.hidden) a.group.visible = true;
        for (const q of this.swap) q.o.geometry = q.view;   // (por si no había sombras)
        this.hidden.length = 0;
    }
}
