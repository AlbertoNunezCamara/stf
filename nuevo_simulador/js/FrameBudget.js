// Rendimiento con mucha gente junta (Viewer3D): qué se puede dejar de hacer sin que se note.
//  - AnimPlan: a quién se anima en cada fotograma. Los más cercanos, siempre; el resto, 10-30 veces por segundo (todos
//    se siguen moviendo y girando en cada fotograma: lo que espera es la postura).
//  - Governor: si no se llega a 60 FPS, primero las sombras un fotograma sí y otro no y luego, solo si lo que va justo es
//    la gráfica, algo menos de resolución. Lo devuelve cuando vuelve a ir sobrado.
//  - freezeStatic / skipHidden: no recalcular la posición de lo que no se mueve o no se ve.
import * as THREE from 'three';

// (para comparar en pruebas: poner algo a false lo deja como si no existiera)
export const PERF = { anim: true, governor: true, matrices: true, crowd: true, pre: true, shadowCache: true, pose: true };

// ---------- A quién se anima ----------
const _f = new THREE.Frustum(), _m = new THREE.Matrix4(), _s = new THREE.Sphere(), _v = new THREE.Vector3();
const FULL = 8;            // los más cercanos que se ven: en todos los fotogramas
const LATE = 0.06;         // s: aunque vaya lento, nadie de cerca espera más que esto

export class AnimPlan {
    constructor() { this.n = 0; this.list = []; }

    // Deja en a.still si este fotograma conserva la postura, y en a.anDt lo que ha pasado desde la última vez
    // free(a): los que no pueden esperar (derribados, a cuestas, tú)
    update(actors, camera, dt, free) {
        this.n++;
        const list = this.list, cam = camera.position, zoom = Math.tan(camera.fov * Math.PI / 360) / 0.4716;   // (apuntando se ve más de cerca)
        _f.setFromProjectionMatrix(_m.multiplyMatrices(camera.projectionMatrix, _m.copy(camera.matrixWorld).invert()));
        list.length = 0;
        for (const a of actors) {
            a.anAcc = (a.anAcc || 0) + dt;
            a.anD = cam.distanceTo(a.group.position) * zoom;
            a.anSeen = _f.intersectsSphere(_s.set(_v.set(a.group.position.x, a.group.position.y + 1, a.group.position.z), 2.5));
            if (a.group.visible) list.push(a);
        }
        list.sort((a, b) => a.anD - b.anD);
        let rank = 0;
        for (const a of list) {
            const d = a.anD, near = a.anSeen && rank++ < FULL;
            // (sin verse solo cuenta para su sombra)
            const every = !a.anSeen ? (d < 70 ? 0.1 : 0.25) : near && d < 70 ? 0 : d < 40 ? 1 / 30 : d < 90 ? 1 / 20 : d < 160 ? 0.1 : 0.25;
            const wait = a.anAcc < every - 0.002 || (every > 0 && a.anSeen && a.anN === this.n - 1 && a.anAcc < LATE);
            a.still = PERF.anim && wait && !!a.sk && !!a.placed && !a.dying && !free(a);
        }
        for (const a of actors) if (!a.group.visible) a.still = false;
    }

    // Se le anima ahora: el tiempo que llevaba esperando
    take(a) {
        const t = a.anAcc || 0;
        a.anAcc = 0; a.anN = this.n; a.still = false;
        return Math.min(0.25, t);
    }
}

// ---------- Regulador ----------
const STEPS = [{ shadows: 1, scale: 1 }, { shadows: 2, scale: 1 }, { shadows: 2, scale: 0.85 }, { shadows: 2, scale: 0.72 }];
const SLOW = 18.5, OK = 17.6;    // ms por fotograma (60 FPS = 16,7)

export class Governor {
    constructor(apply) { this.apply = apply; this.level = 0; this.reset(); this.good = 0; this.hold = 8; this.upAt = -1e9; this.from = 0; this.stuck = -1e9; }
    reset() { this.n = this.sum = this.js = 0; this.bad = 0; }

    // Cada fotograma: ms desde el anterior y ms de cálculo
    frame(ms, js, now) {
        if (!PERF.governor || !(ms > 0) || ms > 250) { this.reset(); return; }   // (pestaña oculta, cargando)
        this.n++; this.sum += ms; this.js += js;
        if (this.sum < 1000) return;
        const avg = this.sum / this.n, gpu = this.js / this.n < avg * 0.65;
        this.n = this.sum = this.js = 0;
        if (avg > SLOW) {
            this.good = 0;
            if (++this.bad < 2) return;
            this.bad = 0;
            // Si acababa de devolver calidad y no aguanta, la próxima vez espera más
            if (now - this.upAt < 6000) this.hold = Math.min(120, this.hold * 2);
            if (this.level + 1 === STEPS.length) {
                // Con menos resolución va igual (pantalla de 50 Hz, FPS limitados...): no es eso, se devuelve
                if (this.from && avg > this.from * 0.93) { this.stuck = now; this.set(1); }
                this.from = 0;
            } else if (this.level === 0) this.set(1);
            else if (gpu && now - this.stuck > 60000) { if (this.level === 1) this.from = avg; this.set(this.level + 1); }
        } else {
            this.bad = 0;
            if (avg < OK && this.level > 0 && ++this.good >= this.hold) { this.good = 0; this.upAt = now; this.set(this.level - 1); }
        }
    }
    set(level) { this.level = level; this.apply(STEPS[level]); }
}

// ---------- Posiciones que no cambian ----------
const base = THREE.Object3D.prototype.updateMatrixWorld;

// Un grupo que no se mueve (terreno, pueblos, vegetación): se repasa de vez en cuando, o si le cuelgan algo nuevo
export function freezeStatic(group, every = 30) {
    let left = 0, kids = -1;
    group.updateMatrixWorld = function (force) {
        if (PERF.matrices && --left > 0 && this.children.length === kids) return;
        left = every; kids = this.children.length;
        base.call(this, force);
    };
}
// Lo que está oculto no se recalcula (al enseñarlo, sí)
export function skipHidden(group) {
    group.updateMatrixWorld = function (force) { if (this.visible || !PERF.matrices) base.call(this, force); };
}
