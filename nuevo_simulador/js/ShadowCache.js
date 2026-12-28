// Las sombras de lo que no se mueve, dibujadas una vez y guardadas (Atmosphere3D).
//
// El mapa de sombras se rehacía entero en cada imagen: casas, muebles, árboles y rocas, que son casi todo lo que hay en él
// y no se mueven. Aquí se dibujan (InstanceCull.shade) solo cuando cambia algo: el cuadro de sombras, una rotura, una
// puerta, un cofre. El resultado se copia aparte y en cada imagen se repone solo donde el fotograma anterior dejó algo que
// se mueve (casillas de TILE píxeles), antes de volver a dibujar encima a los personajes y lo demás. El mapa que leen los
// materiales es el mismo: la imagen no cambia.
//
// WebGLShadowMap vacía su mapa con renderer.clear() y dibuja con renderer.renderBufferDirect(): ahí nos enganchamos.
import * as THREE from 'three';
import { PERF } from './FrameBudget.js';

const TILE = 128;
const WAIT = 90;   // ms: si solo ha cambiado una pieza (un golpe a un árbol, una puerta que se abre), no más seguido que esto
const _v = new THREE.Vector3(), _m = new THREE.Matrix4();

// Three pinta todas las sombras corrientes con un único material de profundidad, y cada vez que cambia el tipo de malla
// (con huesos, por piezas, suelta) rehace la cuenta de qué sombreador le toca: unas 100 veces por imagen con gente.
// Aquí cada tipo tiene el suyo: el mismo dibujo sin esa cuenta.
const depth = new Map();
function depthFor(o, geo, mat) {
    if (!mat.isMeshDepthMaterial || mat === o.customDepthMaterial || mat.alphaTest > 0 || mat.displacementMap || mat.clippingPlanes) return mat;
    const at = geo.attributes, mo = geo.morphAttributes;
    if (mo.position || mo.normal || mo.color) return mat;
    const k = (o.isSkinnedMesh ? 1 : 0) + (o.isInstancedMesh ? 2 : 0) + (o.isInstancedMesh && o.instanceColor ? 4 : 0) + (at.color && at.color.itemSize === 4 ? 8 : 0) + (at.tangent ? 16 : 0);
    let m = depth.get(k);
    if (!m) depth.set(k, m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
    m.side = mat.side; m.wireframe = mat.wireframe; m.visible = mat.visible;
    return m;
}

export class ShadowCache {
    constructor(renderer, scene, sun) {
        Object.assign(this, { renderer, scene, sun, gl: renderer.getContext(), copy: null, key: [], inner: false, marking: false, tiles: new Uint8Array(0), n: 0 });
        this.stats = { rebuilt: 0, tiles: 0 };
        const clear = renderer.clear, draw = renderer.renderBufferDirect;
        renderer.clear = (...a) => { if (!this.begin(clear)) clear.apply(renderer, a); };
        renderer.renderBufferDirect = (camera, sc, geo, mat, obj, group) => {
            if (camera === sun.shadow.camera) { if (this.marking) this.mark(obj, geo); if (PERF.pose) mat = depthFor(obj, geo, mat); }
            draw.call(renderer, camera, sc, geo, mat, obj, group);
        };
    }

    // Al vaciar el mapa de sombras: deja en él lo fijo. true = ya no hay que vaciarlo
    begin(clear) {
        const { renderer, sun } = this, map = sun.shadow.map;
        if (this.inner || !map || renderer.getRenderTarget() !== map) return false;
        const cull = this.scene.userData.cull, on = PERF.shadowCache && !!cull && cull.castVer > 0;
        this.marking = on;
        if (!on) { this.key.length = 0; return false; }
        const p = sun.position, t = sun.target.position, key = [map.texture.uuid, map.width, cull.castVer, sun.shadow.camera.right, p.x, p.y, p.z, t.x, t.y, t.z];
        const now = performance.now(), old = this.key;
        const same = this.copy && key.length === old.length && key.every((v, i) => v === old[i] || i === 2 && now - this.at < WAIT);
        cull.shade.visible = false;   // (lo fijo no entra en la pasada de lo que se mueve)
        if (same) { this.restore(map); return true; }
        this.key = key; this.at = now; this.stats.rebuilt++;
        this.inner = true;
        clear.call(renderer, true, true, true);
        cull.shade.visible = true;
        const sm = renderer.shadowMap;
        sm.needsUpdate = true;
        sm.render([sun], cull.shade, sun.shadow.camera);   // (la cámara solo se usa para mirar las capas)
        cull.shade.visible = false;
        this.inner = false;
        this.save(map);
        return true;
    }

    fb(target) { return this.renderer.properties.get(target).__webglFramebuffer; }

    save(map) {
        const g = this.gl, w = map.width, h = map.height;
        if (!this.copy || this.copy.width !== w || this.copy.height !== h) {
            if (this.copy) this.copy.dispose();
            this.copy = new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
            this.renderer.setRenderTarget(this.copy); this.renderer.setRenderTarget(map);   // (que Three lo cree)
            this.n = Math.ceil(w / TILE); this.tiles = new Uint8Array(this.n * this.n);
        }
        this.tiles.fill(0);
        g.bindFramebuffer(g.DRAW_FRAMEBUFFER, this.fb(this.copy));
        g.blitFramebuffer(0, 0, w, h, 0, 0, w, h, g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT, g.NEAREST);
        g.bindFramebuffer(g.DRAW_FRAMEBUFFER, this.fb(map));
    }

    // Repone lo fijo en las casillas tocadas la última vez
    restore(map) {
        const g = this.gl, N = this.n, T = this.tiles, w = map.width, h = map.height;
        g.bindFramebuffer(g.READ_FRAMEBUFFER, this.fb(this.copy));
        let k = 0;
        for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
            if (!T[y * N + x]) continue;
            let e = x; while (e < N && T[y * N + e]) { e++; k++; }
            const x0 = x * TILE, y0 = y * TILE, x1 = Math.min(w, e * TILE), y1 = Math.min(h, y0 + TILE);
            g.blitFramebuffer(x0, y0, x1, y1, x0, y0, x1, y1, g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT, g.NEAREST);
            x = e;
        }
        g.bindFramebuffer(g.READ_FRAMEBUFFER, this.fb(map));
        T.fill(0); this.stats.tiles = k;
    }

    // Algo que se mueve se va a dibujar en el mapa: apunta las casillas que puede tocar
    mark(o, geo) {
        if (o.isSkinnedMesh) {   // (la postura no cambia la esfera de la geometría: de la cadera a las manos, 3 m de sobra)
            const b = o.skeleton.bones[0] || o;
            this.touch(_v.setFromMatrixPosition(b.matrixWorld), 3);
            this.touch(_v.setFromMatrixPosition(o.matrixWorld), 3);
            return;
        }
        if (!geo.boundingSphere) geo.computeBoundingSphere();
        const s = geo.boundingSphere;
        if (!o.isInstancedMesh) { this.touch(_v.copy(s.center).applyMatrix4(o.matrixWorld), s.radius * o.matrixWorld.getMaxScaleOnAxis()); return; }
        // Por piezas (las construcciones, más de 2.000 al final de una partida): las casillas de la última vez si ni ellas ni
        // el cuadro de sombras se han movido
        const L = this.sun.shadow.camera.matrixWorldInverse.elements, T = this.tiles, W = this.sun.shadow.map.width, half = this.sun.shadow.camera.right;
        let c = o._tiles;
        if (c && c.at === o.instanceMatrix && c.ver === o.instanceMatrix.version && c.count === o.count && c.geo === geo && c.w === W && c.half === half && c.sun.every((v, i) => v === L[i]) && c.of.equals(o.matrixWorld)) {
            for (const t of c.list) T[t] = 1;
            return;
        }
        const own = new Uint8Array(T.length);
        this.tiles = own;
        for (let i = 0; i < o.count; i++) {
            _m.fromArray(o.instanceMatrix.array, i * 16).premultiply(o.matrixWorld);
            this.touch(_v.copy(s.center).applyMatrix4(_m), s.radius * _m.getMaxScaleOnAxis());
        }
        this.tiles = T;
        c = o._tiles = { at: o.instanceMatrix, ver: o.instanceMatrix.version, count: o.count, geo, w: W, half, sun: L.slice(), of: o.matrixWorld.clone(), list: [] };
        for (let t = 0; t < own.length; t++) if (own[t]) { T[t] = 1; c.list.push(t); }
    }
    touch(p, r) {
        if (!(r > 0)) return;
        const c = this.sun.shadow.camera, half = c.right, N = this.n, W = this.sun.shadow.map.width;
        p.applyMatrix4(c.matrixWorldInverse);
        const k = W / (2 * half), cx = (p.x + half) * k, cy = (p.y + half) * k, q = r * k + 2;
        const x0 = Math.max(0, Math.floor((cx - q) / TILE)), x1 = Math.min(N - 1, Math.floor((cx + q) / TILE));
        const y0 = Math.max(0, Math.floor((cy - q) / TILE)), y1 = Math.min(N - 1, Math.floor((cy + q) / TILE));
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.tiles[y * N + x] = 1;
    }
}
