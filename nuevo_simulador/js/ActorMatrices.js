// Las posiciones de los personajes, calculadas solo cuando cambian (Viewer3D; lo reparte ActorCull).
//
// Cada personaje son más de cien objetos y 65 huesos, y Three los recalculaba todos en cada imagen (el esqueleto, dos
// veces: para la imagen y para las sombras), también los de quien no se dibuja y los de quien conserva la postura
// (AnimPlan: a.still). Aquí:
//   · quien no se dibuja ni echa sombra no se recalcula
//   · quien conserva la postura solo se ha movido y girado entero: se lleva a su sitio lo que se dibuja y el esqueleto se
//     queda como está. La cuenta de los huesos se deshace con la inversa de cuando se calculó (bindMatrixInverse), así
//     que sale lo mismo
//   · el esqueleto, una vez por imagen
import * as THREE from 'three';
import { PERF } from './FrameBudget.js';

const base = THREE.Object3D.prototype.updateMatrixWorld, skel = THREE.Skeleton.prototype.update;
// on: se está dibujando la imagen n (la escena siempre pide el cálculo a la fuerza; fuera de ahí, quien lo pide lo necesita)
const clock = { n: 0, on: false };
export const drawing = (on) => { clock.on = on; if (on) clock.n++; };

// Un esqueleto nuevo del personaje: que espere a que su postura cambie
function adopt(a) {
    a.mxSk = a.sk; a.mxBones = [];
    if (!a.sk) return;
    const seen = new Set();
    a.sk.root.traverse(o => {
        if (!o.isSkinnedMesh || seen.has(o.skeleton)) return;
        const s = o.skeleton; seen.add(s); a.mxBones.push(s); s._new = true;
        s.update = function () {
            if (PERF.pose && !this._new && !a.dying) return;
            this._new = false; skel.call(this);
        };
    });
}

// Lo que se dibuja del personaje y dónde está respecto a él (de las matrices de cada pieza: las del mundo puede haberlas
// movido quien pregunte por la punta del arma)
function parts(a) {
    const list = [], add = (o) => {
        const m = new THREE.Matrix4().copy(o.matrix);
        for (let p = o.parent; p && p !== a.group; p = p.parent) m.premultiply(p.matrix);
        list.push({ o, m });
    };
    // (el nombre se enseña y se esconde sin cambiar de postura: siempre)
    for (const c of a.group.children) if (c.isSprite) add(c); else c.traverseVisible(o => { if (o.isMesh || o.isSprite || o.isLine || o.isPoints || o.isLight) add(o); });
    for (const s of a.mxBones) if (s.bones[0]) add(s.bones[0]);   // (ShadowCache mira dónde está la cadera)
    return list;
}

const looks = (a) => (a.sk ? a.sk.root.uuid : '') + a.body.children.length + !!a.pickDone + a.heldKey;

// a.back: fuera de la vista, pero su sombra se ve (ActorCull)
export function lightMatrices(a) {
    a.mxBones = [];
    a.group.updateMatrixWorld = function (force) {
        if (!PERF.pose || a.dying) { a.mxAt = -1; a.mxLook = null; base.call(this, force); return; }
        if (a.mxSk !== a.sk) { adopt(a); a.mxLook = null; }
        if (force && !clock.on) {   // (a mitad de colocar la postura: Viewer3D.updateSkins)
            a.mxLook = null; base.call(this, true);
            for (const s of a.mxBones) s._new = true;
            return;
        }
        if (!this.visible && !a.back) {
            if (!a.still) a.mxLook = null;
            this.updateMatrix(); this.matrixWorld.copy(this.matrix);   // (cuelga de la escena)
            a.mxAt = -1;
            return;
        }
        if (a.mxLook && a.mxAt === clock.n) return;   // (otra pasada de la misma imagen)
        a.mxAt = clock.n;
        if (a.still && a.mxLook && a.mxLook === looks(a) && !a.mxBones.some(s => s._new)) {
            this.updateMatrix(); this.matrixWorld.copy(this.matrix); this.matrixWorldNeedsUpdate = false;
            for (const q of a.mxParts || (a.mxParts = parts(a))) q.o.matrixWorld.multiplyMatrices(this.matrixWorld, q.m);
            return;
        }
        base.call(this, false);
        for (const s of a.mxBones) s._new = true;
        a.mxLook = looks(a); a.mxParts = null;
    };
}
