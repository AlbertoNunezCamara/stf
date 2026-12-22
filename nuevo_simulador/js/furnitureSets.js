// Muebles propios de los interiores: tamaños, conjuntos por estancia y qué conjunto toca en cada sitio.
// (Las formas están en Furniture3D.js. Aquí solo hay datos: lo usa también la física, sin gráficos.)
// Todo a la escala del jugador, que mide 2,85 m: una mesa, 1,35 m; un armario, 3 m.
// FURN_DIMS: [ancho x, alto, fondo z] en m. La espalda del mueble mira a -z.
export const FURN_DIMS = {
    // cocina y comedor
    nevera: [1.15, 2.6, 1.0], horno: [1.15, 1.95, 1.0], fregadero: [1.5, 2.0, 1.0], encimera: [1.1, 2.0, 1.0], altos: [2.6, 0.8, 0.5], isla: [2.4, 1.85, 1.1],
    taburete: [0.62, 1.2, 0.62], mesa: [2.2, 1.75, 1.3], mesaRedonda: [1.7, 1.75, 1.7], silla: [0.78, 1.8, 0.78],
    // salón
    sofa: [2.8, 1.65, 1.25], sillon: [1.4, 1.75, 1.25], mesita: [1.3, 0.95, 0.8], tele: [2.6, 2.5, 0.75], lampara: [0.8, 2.7, 0.8], libreria: [1.7, 3.0, 0.6], planta: [1.0, 2.4, 1.0],
    chimenea: [2.2, 3.4, 0.85], recreativa: [1.05, 2.8, 1.1], piano: [2.2, 2.1, 0.95], relojPie: [0.85, 3.2, 0.65], pecera: [1.8, 2.3, 0.75], tocadiscos: [1.5, 2.0, 0.7], perchero: [0.8, 2.6, 0.8],
    // dormitorio
    cama: [3.3, 1.9, 1.7], litera: [3.3, 3.2, 1.5], armario: [2.0, 3.1, 0.95], tocador: [1.7, 2.9, 0.8], mesilla: [0.85, 2.0, 0.75], cohete: [0.9, 2.3, 0.9], juguetes: [1.5, 1.7, 0.8],
    // baño y lavadero
    banera: [2.7, 1.9, 1.35], vater: [0.9, 1.75, 1.15], lavabo: [1.3, 3.0, 0.8], ducha: [1.45, 3.2, 1.4], lavadora: [1.1, 1.75, 1.0], colada: [1.0, 1.6, 0.9],
    // oficina
    mesaOrdenador: [2.2, 2.3, 1.05], sillaOficina: [0.95, 2.0, 0.95], archivador: [0.85, 2.4, 0.9], pizarra: [2.2, 2.9, 0.65], impresora: [1.1, 2.0, 0.9], fuenteAgua: [0.75, 2.4, 0.75], servidor: [1.1, 3.1, 1.0],
    // tienda
    estanteTienda: [2.2, 2.7, 0.85], neveraBebidas: [1.6, 3.1, 1.0], caja: [2.4, 2.1, 1.05], ropa: [2.1, 2.2, 0.8], expendedora: [1.4, 3.1, 1.05], fruta: [2.2, 2.2, 1.15], barril: [1.05, 1.6, 1.05],
    // almacén y taller
    cajon: [1.5, 1.6, 1.4], cajas: [1.9, 2.6, 1.25], banco: [2.5, 3.0, 1.05], estanteMetal: [2.3, 3.2, 0.9], neumaticos: [1.35, 1.75, 1.35], taquillas: [1.9, 3.0, 0.8], herramientas: [1.2, 1.9, 0.8],
    // granja y ocio
    heno: [2.2, 1.6, 1.3], henoAlto: [2.3, 2.9, 1.4], barra: [2.9, 1.95, 1.0], botellero: [2.3, 3.2, 0.6], dj: [2.4, 2.3, 1.05], altavoz: [1.0, 2.8, 0.95], palomitas: [1.2, 3.0, 0.95], atril: [0.9, 1.9, 0.8], armadura: [1.0, 3.0, 0.8], vela: [0.8, 2.6, 0.8],
    // de pared y de suelo (no estorban)
    cuadro: [1.3, 1.0, 0.08], cuadroAlto: [0.8, 1.1, 0.08], relojPared: [0.75, 0.75, 0.1], balda: [1.5, 0.65, 0.32], poster: [0.9, 1.25, 0.04], neon: [1.5, 0.7, 0.1], alfombra: [3.0, 0.04, 1.9], alfombraRedonda: [2.3, 0.04, 2.3],
};
// Variantes de color de cada mueble (las demás tienen una sola)
export const FURN_COLORS = { sofa: 5, sillon: 5, cama: 5, litera: 2, silla: 3, taburete: 3, armario: 3, nevera: 3, encimera: 2, fregadero: 2, horno: 2, isla: 2, altos: 2, libreria: 2, estanteTienda: 3, neveraBebidas: 2, alfombra: 4, alfombraRedonda: 4,
    cuadro: 4, cuadroAlto: 4, poster: 4, recreativa: 3, expendedora: 2, taquillas: 2, sillaOficina: 3, planta: 3, lavadora: 1, cajas: 2, barra: 2, altavoz: 1, neon: 3, lampara: 3, mesita: 2 };

// Conjunto: muebles en fila contra la pared (`fila`) + lo que va delante (`mas`: [mueble, x, z desde la pared, giro])
// + lo que cuelga de la pared si no hay ventana (`pared`: [mueble, x, y])
const R = (fila, mas = [], pared = []) => {
    const gap = 0.08, w0 = fila.reduce((s, m) => s + FURN_DIMS[m][0], 0) + gap * Math.max(0, fila.length - 1), D = Math.max(0.5, ...fila.map(m => FURN_DIMS[m][2]));
    const p = [];
    let x = -w0 / 2, w = w0, d = D;
    for (const m of fila) { const [a, , c] = FURN_DIMS[m]; p.push({ m, x: x + a / 2, z: c / 2, y: 0, r: 0 }); x += a + gap; }
    for (const [m, mx, mz, r = 0] of mas) {
        const [a, , c] = FURN_DIMS[m], q = Math.abs(Math.sin(r)) > 0.7, ex = (q ? c : a) / 2, ez = (q ? a : c) / 2;
        p.push({ m, x: mx, z: mz, y: 0, r }); w = Math.max(w, 2 * (Math.abs(mx) + ex)); d = Math.max(d, mz + ez);
    }
    for (const [m, mx, my] of pared) p.push({ m, x: mx, z: FURN_DIMS[m][2] / 2 + 0.01, y: my, r: 0, wall: true });
    return { w, d, p: p.map(q => ({ ...q, z: q.z - d / 2 })) };   // (centrado: la espalda en -d/2)
};
const PI = Math.PI;
export const FURN_SETS = {
    cocinaA: R(['nevera', 'horno', 'fregadero'], [], [['balda', 0.55, 2.35]]),
    cocinaB: R(['fregadero', 'horno', 'encimera'], [], [['altos', 0, 2.5]]),
    cocinaC: R(['encimera', 'fregadero', 'nevera'], [], [['balda', -0.6, 2.4]]),
    cocinaIsla: R(['isla'], [['taburete', -0.6, 1.5], ['taburete', 0.4, 1.5]], [['cuadro', 0, 2.3]]),
    comedorA: R([], [['mesa', 0, 0.75], ['silla', -0.55, 1.6, PI], ['silla', 0.55, 1.6, PI], ['silla', -1.32, 0.75, PI / 2], ['silla', 1.32, 0.75, -PI / 2]], [['cuadro', 0, 2.2]]),
    comedorB: R([], [['mesaRedonda', 0, 0.9], ['silla', -1.1, 0.9, PI / 2], ['silla', 1.1, 0.9, -PI / 2], ['silla', 0, 1.85, PI]], [['cuadroAlto', 0, 2.2]]),
    salonA: R(['sofa', 'lampara'], [], [['cuadro', -0.4, 2.1]]),
    salonB: R(['planta', 'sillon', 'lampara'], [], [['cuadroAlto', 0, 2.2]]),
    salonC: R(['tele', 'planta']),
    salonD: R(['sofa'], [['mesita', 0, 1.72]], [['cuadro', 0, 2.1]]),
    chimenea: R(['chimenea', 'sillon']),
    chimenea2: R(['cajon', 'chimenea']),
    teleB: R(['altavoz', 'tele']),
    teleC: R(['recreativa', 'recreativa', 'recreativa']),
    librosA: R(['libreria', 'libreria']),
    librosB: R(['libreria', 'sillon']),
    librosC: R(['relojPie', 'libreria', 'planta']),
    pecera: R(['pecera', 'planta'], [], [['relojPared', 0.9, 2.7]]),
    musicaA: R(['piano', 'planta'], [], [['cuadro', -0.5, 2.45]]),
    musicaB: R(['tocadiscos', 'sillon'], [], [['poster', -0.75, 2.3]]),
    camaA: R(['cama'], [], [['cuadro', 0.2, 2.2]]),
    camaB: R(['cama'], [], [['balda', 0.3, 2.3]]),
    camaC: R(['cama'], [], [['poster', -0.5, 2.1], ['poster', 0.6, 2.15]]),
    literaA: R(['litera']),
    armarioA: R(['armario', 'mesilla']),
    armarioB: R(['tocador', 'armario']),
    infantilA: R(['juguetes', 'cohete'], [], [['poster', -0.3, 2.1]]),
    infantilB: R(['cohete', 'libreria']),
    banoA: R(['banera', 'vater']),
    banoB: R(['ducha', 'lavabo', 'vater']),
    banoC: R(['lavabo', 'banera'], [], []),
    lavadoA: R(['lavadora', 'lavadora', 'colada'], [], [['balda', -0.5, 2.3]]),
    lavadoB: R(['colada', 'lavadora', 'fregadero']),
    entradaA: R(['perchero', 'mesilla', 'planta'], [], [['cuadroAlto', 0, 2.3]]),
    entradaB: R(['relojPie', 'perchero', 'planta']),
    oficinaA: R(['mesaOrdenador', 'archivador'], [['sillaOficina', -0.45, 1.5, PI]]),
    oficinaB: R(['archivador', 'archivador', 'impresora'], [], [['relojPared', 0.9, 2.5]]),
    oficinaC: R(['mesaOrdenador', 'planta'], [['sillaOficina', -0.5, 1.5, PI]]),
    oficinaD: R(['pizarra', 'fuenteAgua']),
    oficinaE: R(['servidor', 'servidor', 'impresora']),
    tiendaA: R(['estanteTienda', 'barril']),
    tiendaB: R(['neveraBebidas', 'neveraBebidas']),
    tiendaC: R(['caja', 'expendedora']),
    tiendaD: R(['fruta', 'barril'], [], [['neon', 0, 2.7]]),
    tiendaE: R(['ropa', 'planta'], [], [['neon', -0.3, 2.7]]),
    tiendaF: R(['expendedora', 'estanteTienda']),
    almacenA: R(['cajas', 'cajon']),
    almacenB: R(['estanteMetal', 'neumaticos']),
    almacenC: R(['banco', 'herramientas']),
    almacenD: R(['cajon', 'cajas']),
    almacenE: R(['estanteMetal', 'barril']),
    almacenF: R(['neumaticos', 'herramientas', 'barril']),
    vestuarioA: R(['taquillas', 'colada']),
    vestuarioB: R(['taquillas', 'ducha']),
    henoA: R(['heno', 'barril']),
    henoB: R(['henoAlto', 'barril']),
    henoC: R(['henoAlto']),
    barraA: R(['barra'], [['taburete', -0.8, 1.42], ['taburete', 0.1, 1.42], ['taburete', 1.0, 1.42]], [['neon', 0, 2.6]]),
    barraB: R(['botellero', 'barril']),
    barraC: R(['palomitas', 'expendedora']),
    fiestaA: R(['altavoz', 'dj']),
    fiestaB: R(['altavoz', 'recreativa', 'altavoz']),
    templo: R(['vela', 'atril', 'vela'], [], [['cuadro', 0, 2.5]]),
    castillo: R(['armadura', 'cajon', 'armadura']),
    castilloB: R(['armadura', 'chimenea']),
    // en medio de una sala
    centroComedorA: R([], [['mesa', 0, 1.35], ['silla', -0.55, 0.5], ['silla', 0.55, 0.5], ['silla', -0.55, 2.2, PI], ['silla', 0.55, 2.2, PI]]),
    centroComedorB: R([], [['mesaRedonda', 0, 1.35], ['silla', -1.1, 1.35, PI / 2], ['silla', 1.1, 1.35, -PI / 2], ['silla', 0, 0.42], ['silla', 0, 2.28, PI]]),
    centroCajas: R([], [['cajon', -0.5, 0.75], ['cajas', 0.2, 2.1]]),
    centroSalon: R([], [['alfombraRedonda', 0, 1.15], ['mesita', 0, 1.15]]),
    centroRopa: R([], [['ropa', 0, 0.5]]),
    centroTienda: R([], [['estanteTienda', 0, 0.43], ['estanteTienda', 0, 1.3, PI]]),
    centroHeno: R([], [['henoAlto', 0, 0.7]]),
};
// Estancia que pide el plano del edificio (Towns3D.shell) → conjuntos que valen
export const FURN_ROOMS = {
    cocina: ['cocinaA', 'cocinaB', 'cocinaC'], cocinita: ['cocinaB', 'cocinaC', 'cocinaA'], barra: ['barraA', 'cocinaIsla', 'barraB'], comedor: ['comedorA', 'comedorB'],
    salon: ['salonA', 'salonD', 'chimenea'], salongrande: ['salonD', 'chimenea', 'salonA', 'pecera'], salonvintage: ['chimenea', 'musicaB', 'librosB'], tele: ['salonC', 'teleB', 'teleC', 'salonC'],
    dormitorio: ['camaA', 'camaB'], individual: ['camaC', 'camaB'], infantil: ['literaA', 'infantilA', 'infantilB'], armario: ['armarioA', 'armarioB'],
    bano: ['banoA', 'banoC'], ducha: ['banoB'], lavadero: ['lavadoA', 'lavadoB'], libreria: ['librosA', 'librosC', 'librosB'], lectura: ['librosB', 'salonB', 'pecera'],
    escritorio: ['oficinaA', 'oficinaC'], estudio: ['oficinaC', 'musicaB', 'oficinaA'], recibidor: ['entradaA', 'entradaB'], musica: ['musicaA', 'musicaB'],
    oficina: ['oficinaA', 'oficinaB', 'oficinaD', 'oficinaE', 'oficinaC'], cafeteria: ['barraA', 'comedorB', 'barraC'],
    escaparate: ['tiendaA', 'tiendaB', 'tiendaD', 'tiendaE', 'tiendaC', 'tiendaF'], trastienda: ['almacenA', 'almacenE', 'almacenB'], cajas: ['almacenD', 'almacenA', 'almacenC', 'almacenF'],
    heno: ['henoA', 'henoB', 'henoC'], table: ['comedorA'],
};
// …con el toque propio de algunos edificios
export const FURN_STYLE = {
    sport: { cajas: ['vestuarioA'], recibidor: ['vestuarioA', 'tiendaC'], ducha: ['vestuarioB', 'banoB'] },
    disco: { musica: ['fiestaA', 'fiestaB'], tele: ['teleC', 'fiestaB'], barra: ['barraA', 'barraB'] },
    cinema: { recibidor: ['tiendaC'], barra: ['barraC', 'barraA'], lectura: ['teleC'], musica: ['fiestaB'] },
    snack: { cajas: ['tiendaB', 'almacenE'], barra: ['barraA', 'barraC'] },
    gas: { cajas: ['almacenF', 'almacenC'], trastienda: ['almacenB', 'almacenF'], barra: ['barraC', 'tiendaC'] },
    junk: { cajas: ['almacenF', 'almacenC', 'almacenB'], trastienda: ['almacenB', 'almacenF'] },
    store: { oficina: ['oficinaB', 'oficinaA'], cajas: ['almacenD', 'almacenB', 'almacenA', 'almacenE'] },
    barn: { cajas: ['almacenC', 'almacenF', 'henoA'], trastienda: ['almacenC', 'henoB'], lavadero: ['almacenC'] },
    chapel: { lectura: ['templo'], comedor: ['comedorA'], recibidor: ['templo', 'entradaB'], musica: ['musicaA'] },
    castle: { salonvintage: ['castilloB', 'castillo'], lectura: ['castillo', 'librosC'], barra: ['barraB'], escritorio: ['templo', 'librosC'] },
    greenhouse: { escaparate: ['tiendaD'], cajas: ['tiendaD', 'almacenE'] },
};
// En medio de la sala
export const FURN_CENTER = { comedor: ['centroComedorA', 'centroComedorB'], heno: ['centroHeno'], cajas: ['centroCajas'], barra: ['centroSalon'], shop: ['centroTienda', 'centroRopa'] };
