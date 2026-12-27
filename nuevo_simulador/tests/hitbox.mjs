// Prueba de las hitbox (js/ShotLine.js): node nuevo_simulador/tests/hitbox.mjs
// Un mundo mínimo con un tejado a dos aguas, un objeto con modelo, un cristal y una pared: las balas dan en
// lo que se ve y pasan por donde no hay nada.
import { buildShots, buildMesh, shotHit, shotBlocked } from '../js/ShotLine.js';

let bad = 0;
const ok = (what, v) => { if (!v) { bad++; console.log('MAL:', what); } };
const item = (x, y, z, sx, sy, sz, extra = {}) => Object.assign([x, y, z, sx, sy, sz, '#fff', 0, 0, 0], extra);

const roof = { alive: true }, rock = { alive: true };
const hidden = item(40, 0, 0, 4, 4, 4, { _ob: rock });     // caja que no se dibuja: en su lugar, un modelo más pequeño
const parts = new Map([
    ['gable|roof', [item(0, 4, 0, 8, 4, 8, { _ob: roof })]],   // alero a 4 m, cumbrera a 8 m (x = 0)
    ['box|stone', [hidden, item(-40, 0, 0, 4, 2, 0.2)]],
    ['box|pane', [item(-40, 2, 0, 4, 2, 0.05)]],
]);
// Tetraedro de 2 m de alto, girado 90° y a escala 2 (caras hacia fuera)
const A = [-1, 0, -1], B = [1, 0, -1], C = [0, 0, 1], D = [0, 1, 0];
const mesh = buildMesh([...A, ...B, ...C, ...A, ...D, ...B, ...B, ...D, ...C, ...C, ...D, ...A].map(Number));
const m = [0, 0, -2, 0, 0, 2, 0, 0, 2, 0, 0, 0, 40, 0, 0, 1];
const W = { heightAt: () => 0, shots: buildShots(parts, {}, [{ mesh, m, ob: rock, items: [hidden] }]) };
const U = (v) => (v + 400) / 8;                               // metros de mundo -> mapa
const hit = (x0, y0, z0, x1, y1, z1) => shotHit(W, U(x0), U(z0), y0, U(x1), U(z1), y1);

// Tejado: a 3 m de la cumbrera el faldón está a 5 m
ok('bala por encima del faldón pasa', !hit(3, 5.3, -20, 3, 5.3, 20));
ok('bala dentro del faldón choca', hit(3, 4.7, -20, 3, 4.7, 20)?.ob === roof);
ok('choca en la cara del tejado', Math.abs(hit(3, 4.7, -20, 3, 4.7, 20).t * 40 - 16) < 0.01);
ok('por debajo del alero pasa', !hit(3, 3.8, -20, 3, 3.8, 20));
ok('roza la cumbrera por encima y pasa', !hit(-20, 8.1, 0, 20, 8.1, 0));
roof.alive = false;
ok('tejado roto: pasa', !hit(3, 4.7, -20, 3, 4.7, 20));

// Objeto con modelo: cuenta el modelo, no su caja
ok('la caja oculta no para', !hit(40, 3, -20, 40, 3, 20));
ok('el modelo sí', hit(40, 0.5, -20, 40, 0.5, 20)?.ob === rock);
ok('girado: la punta mira a +x', !!hit(41.5, 0.1, -20, 41.5, 0.1, 20) && !hit(38.2, 0.1, 1.95 + 0.2, 38.2, 0.1, 20));
ok('por encima de la punta pasa', !hit(20, 2.1, 0, 60, 2.1, 0));

// Pared de 2 m con un cristal transparente encima
ok('la pared para', shotBlocked(W, U(-40), U(-10), 1, U(-40), U(10), 1));
ok('el cristal transparente no', !shotBlocked(W, U(-40), U(-10), 3, U(-40), U(10), 3));

console.log(bad ? `HITBOX MAL (${bad})` : 'HITBOX OK');
process.exit(bad ? 1 : 0);
