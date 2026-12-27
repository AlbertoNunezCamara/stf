// Faro giratorio de la torre de control (Towns3D.controlTower): dos haces de luz que dan vueltas sobre la
// cabina. Cuelga del objeto rompible 'controlTop': si la torre cae, se apaga.
import * as THREE from 'three';

const LEN = 34;
let geo = null, mat = null;
function beamMesh() {
    if (!geo) {
        const g = new THREE.CylinderGeometry(2.6, 0.35, LEN, 14, 1, true).translate(0, LEN / 2, 0).rotateX(Math.PI / 2).toNonIndexed();
        const p = g.attributes.position, c = new Float32Array(p.count * 3);
        for (let i = 0; i < p.count; i++) { const k = Math.pow(1 - Math.min(1, p.getZ(i) / LEN), 1.4); c.set([k, k * 0.88, k * 0.55], i * 3); }
        g.setAttribute('color', new THREE.BufferAttribute(c, 3));
        geo = g;
        mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    }
    return new THREE.Mesh(geo, mat);
}
export class BeaconsView {
    constructor(scene) { this.scene = scene; this.list = []; this.objects = null; }
    update(dt, World) {
        if (this.objects !== World.objects) {
            this.objects = World.objects;
            for (const o of this.list) this.scene.remove(o.g);
            this.list = (World.objects || []).filter(b => b.name === 'controlTop').map(ob => {
                // La lámpara es el cilindro 'lamp' del remate; it = [x, y, z, sx, sy, sz, color…]
                const lamp = ob.items.find(it => it[6] === '#ffe9a8') || ob.items[0], g = new THREE.Group();
                g.position.set(lamp[0], lamp[1] + lamp[4] / 2, lamp[2]);
                for (const r of [0, Math.PI]) { const m = beamMesh(); m.rotation.y = r; g.add(m); }
                this.scene.add(g);
                return { ob, g };
            });
        }
        for (const o of this.list) { o.g.visible = o.ob.alive !== false; o.g.rotation.y += dt * 1.1; }
    }
}
