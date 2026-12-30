// Sombra de contacto: una mancha suave bajo los pies de cada personaje cercano. Los asienta en el suelo también donde la
// sombra del sol no se ve (a la sombra de una casa, en la nieve) y al saltar dice dónde se va a caer.
// Todas salen en un solo dibujo; la altura del suelo se vuelve a mirar solo cuando el personaje se mueve.
import * as THREE from 'three';

const MAX = 24, FAR = 45;          // cuántas como mucho y hasta qué distancia (m)
const SIZE = 1.5, DARK = 0.8;      // lado de la mancha (m) y fuerza
const HIGH = 3;                    // m sobre el suelo a los que ya no se ve
const PROBE = 0.3;                 // m a cada lado para sacar la inclinación del suelo
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _n = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);

export class ContactShadows {
    constructor(scene) {
        const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
        this.dark = new THREE.InstancedBufferAttribute(new Float32Array(MAX), 1).setUsage(THREE.DynamicDrawUsage);
        geo.setAttribute('aDark', this.dark);
        const mat = new THREE.ShaderMaterial({
            transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
            uniforms: { uColor: { value: new THREE.Color('#0a1330') } },
            vertexShader: `attribute float aDark; varying vec2 vP; varying float vDark;
                void main() { vP = position.xz * 2.0; vDark = aDark; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }`,
            fragmentShader: `uniform vec3 uColor; varying vec2 vP; varying float vDark;
                void main() { float k = max(0.0, 1.0 - dot(vP, vP)); gl_FragColor = vec4(uColor, pow(k, 1.5) * vDark); }`,
        });
        const m = this.mesh = new THREE.InstancedMesh(geo, mat, MAX);
        m.name = 'sombras-contacto'; m.frustumCulled = false; m.count = 0; m.renderOrder = 0;
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        scene.add(m);
    }

    // floor(x, z, y): altura del suelo (m) bajo un punto del mundo, con los pies a la altura y
    update(actors, camera, floor, hidden) {
        let n = 0;
        for (const a of actors) {
            if (n >= MAX) break;
            const g = a.group.position, p = a.p;
            if (!a.group.visible || a.dying || p.inBus || p.carriedBy != null || g.distanceToSquared(camera) > FAR * FAR || hidden(p)) continue;
            const c = a.contact || (a.contact = { x: NaN, y: 0, z: 0, h: 0, n: new THREE.Vector3(0, 1, 0), at: 0 });
            const moved = !(Math.abs(c.x - g.x) + Math.abs(c.z - g.z) + Math.abs(c.y - g.y) < 0.03);
            if (moved || ++c.at > 20) {   // (de vez en cuando también parado: pueden romperle el suelo)
                c.at = 0; c.x = g.x; c.y = g.y; c.z = g.z;
                c.h = floor(g.x, g.z, g.y);
                const side = (dx, dz) => { const h = floor(g.x + dx, g.z + dz, g.y); return Math.abs(h - c.h) > 0.5 ? c.h : h; };   // (un escalón o un borde no lo inclinan)
                c.n.set(side(-PROBE, 0) - side(PROBE, 0), PROBE * 2, side(0, -PROBE) - side(0, PROBE)).normalize();
            }
            const gap = Math.max(0, g.y - c.h);
            if (gap > HIGH) continue;
            const k = 1 - gap / HIGH, size = SIZE * (1 + gap * 0.25) * (p.isKnocked ? 1.35 : 1);
            _n.copy(c.n);
            _m.compose(_p.set(g.x, c.h, g.z).addScaledVector(_n, 0.035), _q.setFromUnitVectors(UP, _n), _s.set(size, 1, size));
            this.mesh.setMatrixAt(n, _m);
            this.dark.array[n++] = DARK * k * k * c.n.y * c.n.y * Math.min(1, (FAR - Math.sqrt(g.distanceToSquared(camera))) / 10);
        }
        this.mesh.count = n;
        if (n) this.mesh.instanceMatrix.needsUpdate = this.dark.needsUpdate = true;
    }
}
