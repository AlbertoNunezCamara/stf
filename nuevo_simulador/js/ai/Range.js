// Alcance de las armas. En el mundo 3D los bots tienen exactamente el mismo que el jugador
// (play/Human.js: fusil 120 m, escopeta 22 m; 1 unidad = 8 m). Sin mundo 3D (simulador de
// torneos), el de constants_utils.
import { World } from '../World.js';
import { WEAPONS } from '../constants_utils.js';

export const WORLD_RANGE = { RIFLE: 120 / 8, PISTOL: 120 / 8, SHOTGUN: 22 / 8 };
export const rangeOf = (type) => (World.ready ? WORLD_RANGE[type] : WEAPONS[type].range);
