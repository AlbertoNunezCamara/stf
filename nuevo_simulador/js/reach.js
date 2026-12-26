// Hasta dónde se alcanzan las cosas, en unidades de mapa (1 = 8 m). Las mismas para el jugador y para los bots:
// quien necesite una distancia la coge de aquí, sin copias propias. (La de los Vigías está en vigias.js: USE_R)
export const PICK_R = 0.25;     // 2 m: coger a mano algo del suelo
export const AUTO_R = 0.3;      // 2,4 m: lo que se coge solo al pasar (munición, materiales y consumibles que ya llevas)
export const CHEST_R = 0.3;     // 2,4 m: abrir un cofre
export const DOOR_R = 0.28;     // 2,2 m: abrir o cerrar una puerta
export const REVIVE_R = 1.2;    // 9,6 m: reanimar al compañero
export const VAN_R = 1.5;       // 12 m: usar una Reboot Van
export const PICKAXE_R = 0.35;  // 2,8 m: el pico
