// Prueba de los apoyos al editar: lo que se queda sin contacto con el suelo (directo o por otras
// piezas) se cae, igual que al romper la pieza que lo sostenía.
// Ejecutar (desde la raíz del repo):  node nuevo_simulador/tests/edits.mjs
import { World } from '../js/World.js';
import * as Builds from '../js/Builds.js';

World._groundAt = () => 0; World.ready = false; World.breaks = [];
World.isWalkable = () => true; World.isIndoor = () => false;
let bad = 0;
const check = (name, got, want) => { const ok = got === want; if (!ok) bad++; console.log(`${ok ? 'OK  ' : 'MAL '} ${name}: quedan ${got}${ok ? '' : ` (tenían que quedar ${want})`}`); };
const P = () => ({ id: 1, team: 1, isHuman: false, x: 50, y: 50, z: 0, alive: true, materials: { wood: 9999 } });
const EDGE = [['h', 0, 0], ['v', 1, 0], ['h', 0, 1], ['v', 0, 0]];
function scene(list) {
    const m = { builds: [], alivePlayers: [] };
    list.forEach(([kind, gx, gy, lvl, dir = 0], i) => {
        const q = { id: i + 1, kind, gx: 100 + gx, gy: 100 + gy, lvl, dir, base: 0, mat: 'wood', hp: 150, max: 150, done: true, tight: true, owner: 1, team: 1 };
        if (kind === 'wall') { const [a, x, y] = EDGE[dir]; q.ax = a; q.ex = q.gx + x; q.ey = q.gy + y; }
        m.builds.push(q);
    });
    return m;
}
const edit = (m, i, sel, strokes) => { const q = m.builds[i], why = Builds.commitEdit(m, q, sel, strokes); if (why) { bad++; console.log('MAL  no deja editar:', why); } };

let m = scene([['wall', 0, 0, 0], ['floor', 0, 0, 1], ['wall', 0, 0, 1]]);
edit(m, 0, 448); check('media pared: caen el suelo y la pared de encima', m.builds.length, 1);
m = scene([['wall', 0, 0, 0], ['floor', 0, 0, 1], ['wall', 0, 0, 1]]);
edit(m, 0, 18); check('puerta: todo sigue en pie', m.builds.length, 3);
m = scene([['wall', 0, 0, 0], ['floor', 0, 0, 1], ['wall', 0, 0, 0, 2]]);
edit(m, 0, 448); check('media pared, pero el suelo sigue en la de enfrente', m.builds.length, 3);
m = scene([['wall', 0, 0, 0]]);
edit(m, 0, 38); check('triángulo del revés: sigue apoyado en su esquina', m.builds.length, 1);
m = scene([['wall', 0, 0, 0], ['wall', 1, 0, 0]]);
edit(m, 0, 11); check('triángulo del revés pegado a otra pared por su lado entero', m.builds.length, 2);
m = scene([['wall', 0, 0, 0], ['floor', 0, 0, 1], ['floor', 0, 1, 1], ['floor', 0, 2, 1]]);
edit(m, 1, 12); check('suelo: sin la mitad de fuera caen los siguientes', m.builds.length, 2);
m = scene([['wall', 0, 0, 0], ['floor', 0, 0, 1], ['ramp', 0, 1, 1, 2]]);
edit(m, 2, 0, [[2, 0], [3, 1]]); check('rampa girada: deja de tocar el suelo y se cae', m.builds.length, 2);
m = scene([['ramp', 0, 0, 0, 2]]);
edit(m, 0, 0, [[2, 0], [3, 1]]); check('rampa girada en el suelo', m.builds.length, 1);
m = scene([['wall', 0, 0, 0], ['wall', 0, 0, 1]]);
edit(m, 1, 504); check('pared baja encima de otra', m.builds.length, 2);
edit(m, 0, 438); check('pared lateral debajo: sigue tocando', m.builds.length, 2);
m = scene([['wall', 0, 0, 0], ['wall', 0, 0, 1]]);
edit(m, 1, 38); check('la de arriba, triángulo del revés: apoya en la esquina', m.builds.length, 2);
m = scene([['wall', 0, 0, 0], ['floor', 0, 0, 1], ['floor', 0, 1, 1]]);
Builds.damage(m, m.builds[1], 1e6); check('romper el suelo del medio tira el de fuera', m.builds.length, 1);
console.log(bad ? `${bad} fallos` : 'Todo bien'); process.exit(bad ? 1 : 0);
