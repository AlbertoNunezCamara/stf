// Estilos de los personajes del reparto: el mismo traje con otros colores (y su pico y su ala, a juego).
// { personaje: [[id, nombre, { color del original: color nuevo }], …] }. El color del equipo no cambia, y los
// acabados (metal, cuero…) salen siempre del color original. Se usan como 'brasa@escarcha' (SkinStore.js).
export const CAST_STYLES = {
    brasa: [
        ['escarcha', 'Fragua fría', { '#b8371f': '#dfeaf5', '#7a4526': '#2f4f73', '#e2711d': '#3fa7e0', '#a84d12': '#2a6fa8', '#ff9a2e': '#6fe3ff', '#ff7a1a': '#4fd0ff', '#e9dcc4': '#cfdcea', '#c98a3a': '#9fb4c8', '#4a2c1c': '#1f2f45', '#e08a1e': '#3fa7e0' }],
        ['carbon', 'Carbón', { '#b8371f': '#1c1a1f', '#7a4526': '#2b2b31', '#e2711d': '#b3202c', '#a84d12': '#7c1620', '#ff9a2e': '#ff3b3b', '#ff7a1a': '#ff2a2a', '#e9dcc4': '#6b6f78', '#c98a3a': '#5a5f69', '#3a3f4b': '#1f2127', '#4a2c1c': '#141417', '#e08a1e': '#d8303a' }]],
    marejada: [
        ['abisal', 'Abisal', { '#c9773a': '#2c3350', '#f0c070': '#7a86c9', '#7df5ee': '#c77dff', '#1f8f8a': '#3b2a6b', '#17605f': '#261b48', '#e8a33d': '#9b5de5', '#5b4a3a': '#1d1830' }],
        ['coral', 'Coral', { '#c9773a': '#f3e9dc', '#f0c070': '#ff8f70', '#7df5ee': '#ffe27a', '#1f8f8a': '#f2705f', '#17605f': '#b8433f', '#e8a33d': '#fff0c9', '#5b4a3a': '#7a3a3a' }]],
    farolero: [
        ['luna', 'Luna nueva', { '#ffd977': '#9fd0ff', '#ffb733': '#7fb8ff', '#2f6b58': '#26315e', '#275a4a': '#1c2449', '#d2a545': '#b8c4d6', '#434a5c': '#20243a' }],
        ['verbena', 'Verbena', { '#ffd977': '#ff8fb0', '#ffb733': '#ff6f91', '#2f6b58': '#8e2f5c', '#275a4a': '#6f2247', '#d2a545': '#f2c14e', '#434a5c': '#3a2140' }]],
    zumbia: [
        ['azul', 'Abejorro azul', { '#f7c62f': '#3fb6e8', '#e3a53a': '#2a7fb0', '#e8c377': '#cfe6ee', '#3a2a1e': '#142a3d', '#8a5a30': '#34506b', '#f3ead6': '#e6f1f7' }],
        ['tostada', 'Miel tostada', { '#f7c62f': '#e0701f', '#e3a53a': '#9c4a16', '#e8c377': '#4a3226', '#f3ead6': '#5b4438', '#8a5a30': '#2a1c16', '#3a2a1e': '#17100d' }]],
    estafeta: [
        ['nocturno', 'Correo nocturno', { '#8a5a34': '#23263a', '#c8d3dd': '#3b4266', '#5b6470': '#22263d', '#d6402f': '#f2b632', '#fdfcf6': '#2e3560', '#8fe3ff': '#ffd45e', '#7b4a2b': '#1a1c2b', '#9a6236': '#343a5c', '#5a351f': '#14161f' }],
        ['selva', 'Ruta de la selva', { '#8a5a34': '#4b5a2a', '#c8d3dd': '#d9cfa6', '#5b6470': '#6b5a3a', '#d6402f': '#2f8f5b', '#fdfcf6': '#cfe8b8', '#8fe3ff': '#b6ff7a', '#7b4a2b': '#4a3a22', '#9a6236': '#5d6b33' }]],
    maceta: [
        ['cactus', 'Desierto', { '#c96a3f': '#2f8fa3', '#3f6fa8': '#8a4b2d', '#f2e6c8': '#f0d9a8', '#4fa83c': '#2f7d5a', '#7cc94f': '#4aa37a', '#6fae4e': '#4f9a6e', '#3d6b3a': '#5a3420', '#ffe27a': '#ff9ecb', '#8fb7c9': '#d98a4a' }],
        ['otono', 'Otoño', { '#c96a3f': '#4a4550', '#3f6fa8': '#5a2f3a', '#4fa83c': '#d9772b', '#7cc94f': '#e8a83a', '#6fae4e': '#b5762e', '#f2e6c8': '#e6c9a0', '#3d6b3a': '#3a2328', '#ffe27a': '#fff0c0' }]],
    nimbo: [
        ['tormenta', 'Tormenta', { '#fff4fb': '#5a6172', '#f3b8e0': '#3f4556', '#4a52b8': '#2d3442', '#ffd86b': '#7fe0ff', '#363c8c': '#1d222d', '#ffe9a3': '#a8ecff', '#262a66': '#12161f', '#b98ad6': '#8fa3c4', '#f3f0ff': '#aeb8cc', '#ffd24a': '#7fe0ff' }],
        ['amanecer', 'Amanecer', { '#fff4fb': '#ffd9b0', '#f3b8e0': '#ff9e8a', '#4a52b8': '#e0607a', '#ffd86b': '#fff0a8', '#363c8c': '#8f3560', '#ffe9a3': '#ffc46b', '#262a66': '#5a1f45', '#b98ad6': '#f0a58c' }]],
    tictac: [
        ['esmeralda', 'Esmeralda y plata', { '#a32e48': '#1f7a5a', '#544a5e': '#20392f', '#2c2430': '#16251e', '#e3b54a': '#d9dee6', '#d8a840': '#c3cad6' }],
        ['pendulo', 'Reloj de pared', { '#a32e48': '#efe6d4', '#544a5e': '#8a7458', '#2c2430': '#7a4e2c', '#5a4030': '#c9c2b6', '#f4efe4': '#6b4a30' }]],
    voltio: [
        ['alta', 'Alta tensión', { '#19d3c5': '#ffe14d', '#ff4f9a': '#ff8a1f', '#4b3aa0': '#2b2b30', '#5b47b8': '#3c3c44', '#3a3658': '#1b1b1f' }],
        ['chicle', 'Chicle', { '#19d3c5': '#ff7ac6', '#ff4f9a': '#6fe8ff', '#4b3aa0': '#f1f0fa', '#5b47b8': '#cfd0ec', '#3a3658': '#8d86c9', '#26233a': '#e7e6f6', '#1c1a2b': '#6a64a8' }]],
    musgo: [
        ['hojarasca', 'Hojarasca', { '#4d7a34': '#a8431f', '#78b347': '#e08a2c', '#5d7f3a': '#8a3a22', '#c9a35f': '#f0c25a', '#6b4f35': '#4a3328' }],
        ['nevado', 'Bosque nevado', { '#4d7a34': '#8fb3b5', '#78b347': '#dcebee', '#5d7f3a': '#4f7480', '#c9a35f': '#e8eef0', '#6b4f35': '#3d4a55', '#8a6238': '#c9d3d8', '#e6d3b0': '#ffffff', '#7a4a28': '#d9dfe4' }]],
    cornisa: [
        ['neon', 'Luces de azotea', { '#ef6a5a': '#2a2d3a', '#1f6f78': '#7b3ff2', '#c9b48c': '#3b3f50', '#b39c72': '#2e3140', '#f4c95d': '#c6ff3d', '#6fe0bd': '#c6ff3d', '#27305e': '#17181f', '#f1e6d2': '#d7d9e6' }],
        ['arenisca', 'Arenisca', { '#ef6a5a': '#e6a23c', '#1f6f78': '#8a4a2b', '#c9b48c': '#efe3c8', '#b39c72': '#d9c8a2', '#f4c95d': '#3aa6a0', '#6fe0bd': '#ffd08a', '#27305e': '#6b2f1f' }]],
};
// 'brasa@escarcha' -> (color) => color del estilo. Sin estilo, o con uno que no existe: los del original
export function recolor(id) {
    const [c, s] = String(id).split('@'), map = s && CAST_STYLES[c]?.find(x => x[0] === s)?.[2];
    return map ? (k) => map[k] || k : (k) => k;
}
