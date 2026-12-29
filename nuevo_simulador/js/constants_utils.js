import { World } from './World.js';

// --- DATA ---
export let mapGrid = []; // 100x100 grid for terrain types: 'WATER', 'CITY', 'TERRAIN'
export let heightGrid = []; // 100x100 grid for altitude (0-30)

/**
 * RELIEVE_MAPA: 100x100 bloques (Cada carácter representa 1m cuadrado en la rejilla 100x100).
 * Soporta resoluciones dinámicas (ahora expandido a 100x100).
 */
export const RELIEVE_MAPA = [
    "0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000",
    "0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000",
    "0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000",
    "0000000000000000000000200000000000000000000000000000000000000000000000000000000000000000000000000000",
    "0000000000000000002222222220000000000000000000000000000000000000000000000000000000000000000000000000",
    "0000000000000022222222222222222200000000000000000000000000000000000000000000000000000000000000000000",
    "0000000000000222222223222222222222200000000000000000000000000000000000000000000000000000000000000000",
    "0000000000002222222222222222222222220000000000000000000000000000000000000000000000000000000000000000",
    "0000000000002222222222222222222222222200000000000000000000000000000000000000000000000000000000000000",
    "0000000000222222332222223222222222222220000000000000000000000000000000000000022220000000000000000000",
    "0000000000222222232222222222222222222222200000000000020000000000000002220002222222222000000000000000",
    "0000000000222222222222222222222222222222220000000002222200002000000022222222222222222200000000000000",
    "0000000000222222222222222222222222222222222220000222222222222212222222222222222222222220000000000000",
    "0000000000022222222222222222255522222222222222222222222222222212222222222222222222222220000000000000",
    "0000000000222222222222222222255222222222222222222222222222222211222222222222222222222220000000000000",
    "0000000002222222255522222222525222222332222222222222222222222221422222222222222222222220000000000000",
    "0000000002222222566652222222222222222222222222222222222222222212422222222322222222222222000000000000",
    "0000000022232222666665222222222552222222222222222222222222222214222222222222222222262222220000000000",
    "0000000222223226676665222222555555222222222222222223232222224224222222222223222222662222222000000000",
    "0000000222222225776655222222555566552222222222222222222222224124222222222222222442266622222200000000",
    "0000000222332225776622222225666666552222222222222222222222224122222222222222224442222622242200000000",
    "0000000222222226666225222225566665522222222255222222222222242122222222222222244222222222444200000000",
    "0000000222222222222222222222266655222222222225522222222222244222222222222244222222222222244220000000",
    "0000000022222222222222222222266222222222222222222222222222244142222222222224422222222222222200000000",
    "0000000222223222222222222222222222222222222222222222222222444122222222244224222222222222222200000000",
    "0000000222222225555222223233222222222222222222222222222222444142222222224422222222222222222220000000",
    "0000002222223255655552222222222222262222222222222222222224442122222222222222222222222222222220000000",
    "0000000222222225777652232223222225662222222222222222222222421222222222222222222222222222222222000000",
    "0000000222255225676552222222222225552222222222222222222222212222222222222222222222322222244222000000",
    "0000002222255225665522232223222555222222222222222222222221122222222222222222222222222222242222000000",
    "0000002222222225555222232223222565522222232222222222222112222222223222222222222222222222222222000000",
    "0000002222222222222222222222225566552222222222222222222122442222223222222222222222222244222222000000",
    "0000005522222222322222222222225666622232222222222222222222222222222222222222222222222224422242000000",
    "0000055522222222222222222222225566222232222222222242221222222222222222222222222222222224242244000000",
    "0000052222222222222222266222222552222222222222222244221222222442222222222222222222222222244244000000",
    "0000022222222222522222263222222222222223222222222224221222224442222222222222222222222222222222000000",
    "0000022222222222522222223322222222222222222222222222222222222442222444422224222222422222222222000000",
    "0000022222222255522222222222222555223232222332311112212222222442222444422224222222422222222222000000",
    "0000022222255555252222222222225566223222222322222211122222222222222454222224422224442222222222000000",
    "0000222222557755522222772222225566622222222222222222222222222222222442222322422224444222322222000000",
    "0000223322577755522227772222225562222222222222222222222222222222224422223222222222222222222222200000",
    "0002222222557555552222772222222222222222223222222222222222222222224222222222222224442223222222200000",
    "0002223222255555522222222222222222222222233222222222222222222222222222222224222224442222222222220000",
    "0022222222222252222222222222222225222222222222222222222222222222222222222444222222542222322322220000",
    "0022232222222255222222222222222555222222221222222222222222222222222222222222222222242222222222222000",
    "0022222225522225222222222222225552222222221222222222222442224422222222222222222222222222222222222000",
    "0022322255555522222222322222225652222222221222222222222422222444222222222222222222222222224422222000",
    "0022222556655522232322222222225222223322212222225555224422222224222222222222222222222224222222222000",
    "0023222566666662232223322222222622222222212222256556224222222222422222222222222222222224222222222000",
    "0022225567776666222223322222222622222232212222255555224222222222422222222222222222222224222222222000",
    "00222255677787666222222222555522222A3322122222225252224222222222422222222222222222222224222222222000",
    "0022225568888776522552222555522222222221222255522222224222222222422222232223322222222244222222222000",
    "0002225578888776522552225665522322322221222256522222224222222222422222222322223222222222222222222000",
    "0002255678888766522222225555222332255222222222222222224422222222422222222222223222222222222222222000",
    "0022255678867666522222225525222222555522222222222222222444222222422222232233323222442222222222222000",
    "0022555677666655222255552222222255566522222222222222222224444422422222222222222224422222222222220000",
    "0022555555556552222255522222222255555521222222222222222222222422422222222222222244422222222222200000",
    "0002252222555522222222222222555225555222122222222222222222222242222222222222222244422223222222200000",
    "0002222222222222222222222222555222552222212222222222222222222222222222222222222244422223222222000000",
    "0002222222222222222222222222555222222255211222222222222222222222222222222222222224222222222222000000",
    "0000222222222222222222222222522222225555222122222222222232222222222222222222222222222224222232200000",
    "0000222222222222222222222222222222255555552222222222232222222222222222222222222222222244222222200000",
    "0000222222222222222222222244422222555525552222222222222232322222222222222222222222232244222222200000",
    "0000022222222222222222222244422222555555522122222222232222222222222222222222222222222244222222000000",
    "0000022222222222222222222244422222222222221222222442222222222222222222222222266222222244222220000000",
    "0000002222222222222222222244442222222222212222222442222222222222222222222222222222222222222220000000",
    "0000002222222222222222222244442222222222122222222242222222222222222222222222222226662222224400000000",
    "0000000222222222222552222224442222222222122222222222222222222222222222222222222226662222224000000000",
    "0000000222222222555552999222222222222222222222222222222222222222222222222222224226662224220000000000",
    "0000000222222222555559999722222222552221122222225552222222222222222222222262244222622224200000000000",
    "0000002222222225555569999922222226652222122225556555222222222222222222222262422222222222200000000000",
    "0000002222222225556669999872222222552222222225566665222222222222222222222664422222222222200000000000",
    "0000002222222255556699998877522222222222222222556665522222222222222222222662222222222224222000000000",
    "0000002222225555566668888875522222222222122222225665222222222222222222222662222222323224422200000000",
    "0000222222225555555567888777522232222222122222225555222222332222222222222222222222323224422220000000",
    "0000022323325555555556777766522232322222212222222222222222222222222222222222622222222224422200000000",
    "0000002222255555555555777765522222222222221222222222222222222222222222222222222222232224222200000000",
    "0000002222555555555555556665522222222222222122222222222222222222222224222222222323222222222200000000",
    "0000002222555555555555555555522222622222222212222222222222223222222224542222222222222266222200000000",
    "0000000222555555555555555555522255665522222211222442222222222222222224444226222222222666222200000000",
    "0000000222225555555555555555222255666522222221122664222222222222222222244222262222222666222200000000",
    "0000000022222255555555555552222255666622322222112664222223322222222422224222262262222262222200000000",
    "0000000022222555555555552222222255566622222222212264222222222222224422222242222266222322222000000000",
    "0000000022222555555555522222222222566522223222211224422222222222224222224464222662223322220000000000",
    "0000000022222222255555522444222222225522223222221222422222222222222222224426222222222222200000000000",
    "0000000022222222222555522444223222222222223222221124442222222242222222222222222222222222000000000000",
    "0000000022222222222555222444222232222222222222222124542222222242222332222222222222266620000000000000",
    "0000000222222222222555224442323222222222222222222224442222222222622222222662222442267720000000000000",
    "0000000222000002222222224422222222222222222222222222225222223222662222222662222442267600000000000000",
    "0000000000000002222222224422232232222242222222222222245555222222222222422222222222266000000000000000",
    "0000000000000002222222244442222222222444222444442222554525222222222222444222222222200000000000000000",
    "0000000000000002200000044442222222222222224455552222552222222222200000022444242222200000000000000000",
    "0000000000000000000000000002222222200000000555522222522323222222000000000022444200000000000000000000",
    "0000000000000000000000000000000000000000000052222222222222222222000000000000444000000000000000000000",
    "0000000000000000000000000000000000000000000000222225222332222222000000000000000000000000000000000000",
    "0000000000000000000000000000000000000000000000022125222225655220000000000000000000000000000000000000",
    "0000000000000000000000000000000000000000000000000105222266662200000000000000000000000000000000000000",
    "0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000",
    "0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000",
    "0000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000",
]

// Mientras esté vacío, generamos 100 filas de terreno plano ('2') para evitar errores
if (RELIEVE_MAPA.length === 0) {
    for (let i = 0; i < 100; i++) RELIEVE_MAPA.push("2".repeat(100));
}

export function charToHeight(char) {
    if (char === '0' || char === '1' || char === '2') return 0;
    if (char === '3') return 8; // Casa/Edificio (Standard height)
    const code = char.charCodeAt(0);
    if (code >= 52 && code <= 57) return (code - 51) * 5; // 4-9 -> 5m to 30m
    if (code >= 65 && code <= 90) return (code - 65 + 7) * 5; // A-Z -> 35m+
    return 0;
}

export function charToType(char) {
    if (char === '0' || char === '1') return 'WATER';
    if (char === '3') return 'BUILDING';
    return 'TERRAIN';
}

export function getMapChar(x, y) {
    const size = RELIEVE_MAPA.length;
    const factor = 100 / size;
    const gx = Math.floor(Math.max(0, Math.min(size - 1, x / factor)));
    const gy = Math.floor(Math.max(0, Math.min(size - 1, y / factor)));
    return RELIEVE_MAPA[gy] ? RELIEVE_MAPA[gy][gx] : '0';
}

// Define exact city areas here. Format:
// "City Name": { radius: R } -> Circle around SPOT_COORDS
// "City Name": { x1, y1, x2, y2 } -> Rectangle in 0-100 coordinates
export const CITY_AREAS = {
    "Pisos Picados": { radius: 5, chests: 125 },
    "Ciudad Comercio": { w: 8, h: 6, chests: 59 },
    "Oasis Ostentoso": { w: 6, h: 6, chests: 37 },
    "Parque Placentero": { w: 5, h: 8, chests: 38 },
    "Señorío de la Sal": { w: 5, h: 3, chests: 29 },
    "Aldehuela Alegre": { w: 5, h: 5, chests: 64 },
    "Chiringuito Chatarra": { w: 4, h: 3, chests: 16 },
    "Túneles Tortuosos": { w: 4, h: 2, chests: 14 },
    "Ribera Repipi": { w: 4, h: 7, chests: 17 },
    "Soto Solitario": { w: 5, h: 4, chests: 16 },
    "Aterrizaje Afortunado": { w: 2, h: 2, chests: 19 },
    "Latifundio Letal": { w: 4, h: 8, chests: 20 },
    "Alameda Aullante": { w: 2, h: 2, chests: 8 },
    "Lomas Lúgubres": { w: 5, h: 8, chests: 20 },
    "Sociedad Sibarita": { w: 5, h: 4, chests: 19 },
    "Carretes Comprometidos": { w: 3, h: 3, chests: 20 },
    "Balsa Botín": { w: 9, h: 5, chests: 25 },
    "Pueblo Tomate": { w: 4, h: 2, chests: 13 },
    "Socavón Soterrado": { w: 3, h: 3, chests: 15 },
    "Aeródromo Ártico": { w: 6, h: 5, chests: 16 },
    "Circuito": { w: 6, h: 8, chests: 15 },
    "Gasolinera Desierto": { w: 2, h: 2, chests: 6 },
    "Containers": { w: 4, h: 4, chests: 12 },
    "Casa Batman": { w: 3, h: 2, chests: 15 },
    "Carabanas": { w: 2, h: 5, chests: 6 },
    "Motel": { w: 2, h: 3, chests: 14 },
    "Campo de Fútbol": { w: 3, h: 3, chests: 8 },
    "Pueblo Vikingo": { w: 3, h: 3, chests: 12 },
    "Discoteca": { w: 3, h: 4, chests: 12 },
    "Silla Madera": { w: 2, h: 3, chests: 4 },
    "Pico Polar": { w: 2, h: 2, chests: 8 },
    // (added: pueblo añadido con el mapa ya hecho: no recoloca las colinas ni la rejilla de los demás;
    //  blend: ancho, en u., de la transición de su explanada;
    //  seed: su primer nombre, del que sale su azar: sin él, el pueblo cambiaría de forma y no cuadraría con mapa.webp)
    "Caserío Colesterol": { w: 7, h: 5, chests: 18, added: true, blend: 2.2, seed: 'Cruce Crujiente' }
};

// --- LOOT DATA ---
export const RARITIES = {
    COMUN: { name: "Común", color: "#d1d1d1", chance: 0.46 },
    ESPECIAL: { name: "Especial", color: "#4ade80", chance: 0.32 },
    SUPERESPECIAL: { name: "Superespecial", color: "#3b82f6", chance: 0.16 },
    EPICO: { name: "Épico", color: "#a855f7", chance: 0.05 },
    LEGENDARIO: { name: "Legendario", color: "#eab308", chance: 0.01 }
};

// chest: parte de los cofres en la que el arma es esa (si no suman 1, se reparte en proporción)
export const WEAPONS = {
    RIFLE: {
        name: "Fusil de Asalto",
        type: "RIFLE",
        range: 7,
        fireRate: 3.6,
        chest: 0.3,
        stats: {
            COMUN: { dmg: 18, dps: 120, hs: 1.5 },
            ESPECIAL: { dmg: 22, dps: 145, hs: 1.5 },
            SUPERESPECIAL: { dmg: 26, dps: 175, hs: 1.5 },
            EPICO: { dmg: 30, dps: 205, hs: 1.5 },
            LEGENDARIO: { dmg: 34, dps: 240, hs: 1.5 }
        }
    },
    SHOTGUN: {
        name: "Escopeta de corredera",
        type: "SHOTGUN",
        range: 2,
        fireRate: 0.8,
        chest: 0.4,
        stats: {
            COMUN: { dmg: 65, dps: 80, hs: 1.75 },
            ESPECIAL: { dmg: 75, dps: 95, hs: 1.75 },
            SUPERESPECIAL: { dmg: 90, dps: 115, hs: 1.75 },
            EPICO: { dmg: 105, dps: 135, hs: 1.75 },
            LEGENDARIO: { dmg: 125, dps: 160, hs: 2.0 }
        }
    },
    // Gasta munición de fusil (Loot.ammoType). build: daño por bala a construcciones · reload: recarga (s) ·
    // recoil: lo que sube la mira con cada tiro (grados) · recoilH: lo que se va a los lados, como mucho (grados) ·
    // spread: dispersión (grados) · ads: lo que tarda en apuntar (s) · equip: lo que tarda en sacarse y poder disparar (s)
    PISTOL: {
        name: "Pistola Carpetazo",
        type: "PISTOL",
        range: 7,
        fireRate: 1.5,          // tiros por segundo
        spread: 0.1,
        recoilH: 0.65,
        ads: 0.15,
        equip: 0.25,            // (como el fusil)
        chest: 0.3,
        stats: {
            COMUN: { dmg: 48, dps: 72, hs: 1.85, build: 40, reload: 2.42, recoil: 5.5 },
            ESPECIAL: { dmg: 50, dps: 75, hs: 1.85, build: 42, reload: 2.31, recoil: 5.25 },
            SUPERESPECIAL: { dmg: 53, dps: 79.5, hs: 1.85, build: 44, reload: 2.2, recoil: 5 },
            EPICO: { dmg: 56, dps: 84, hs: 1.85, build: 46, reload: 2.09, recoil: 4.75 },
            LEGENDARIO: { dmg: 58, dps: 87, hs: 1.85, build: 48, reload: 1.98, recoil: 4.5 }
        }
    }
};

export const ITEMS = {
    MINI_SHIELD: {
        key: "MINI_SHIELD",
        rarity: "ESPECIAL",
        name: "Mini Escudo",
        type: "HEAL_SHIELD",
        healAmount: 20,
        maxCap: 100,
        maxStack: 6,
        timeToUse: 1000
    },
    BIG_SHIELD: {
        key: "BIG_SHIELD",
        rarity: "SUPERESPECIAL",
        name: "Escudo Grande",
        type: "HEAL_SHIELD",
        healAmount: 60,
        maxCap: 100,
        maxStack: 3,
        timeToUse: 2000
    },
    MEDKIT: {
        key: "MEDKIT",
        rarity: "ESPECIAL",
        name: "Botiquín",
        type: "HEAL_HP",
        healAmount: 100,
        maxCap: 100,
        maxStack: 3,
        timeToUse: 4000
    },
    BANDAGE: {
        key: "BANDAGE",
        rarity: "COMUN",
        name: "Vendaje",
        type: "HEAL_HP",
        healAmount: 30,
        maxCap: 100,
        maxStack: 4,
        timeToUse: 2000
    },
    CHUG_SPLASH: {
        key: "CHUG_SPLASH",
        rarity: "SUPERESPECIAL",
        name: "Salpicón Saludable",
        type: "HEAL_BOTH",            // 20 en total: primero vida y lo que sobre, escudo
        radius: 5,                    // m: cura igual a todo el que esté dentro, sea del equipo que sea
        healAmount: 20,
        maxCap: 100,
        maxStack: 6,
        timeToUse: 200
    },
    SHOCKWAVE: {
        key: "SHOCKWAVE",
        rarity: "EPICO",
        name: "Granada de Choque",
        type: "UTILITY",
        radius: 5,                    // m: también impulsa a todo el que esté dentro
        breakDist: 7,                 // m de vuelo en los que rompe lo que cruza; después choca
        maxStack: 6,
        timeToUse: 200
    },
    CLOAK: {                          // (Cloak.js)
        key: "CLOAK",
        rarity: "EPICO",
        name: "Bruma de Bolsillo",
        type: "UTILITY",
        duration: 10000,              // ms invisible, si no dispara ni le dan
        maxStack: 5,
        timeToUse: 0
    }
};

export const CHEST_CHANCES = [
    { type: "WEAPON", chance: 0.60 },
    { type: "ITEM", chance: 0.40 }
];

// El consumible de un cofre sale por rareza: épico 20 %, superespecial 30 %, especial 35 % y común 15 % (legendarios no hay).
// Dentro de cada rareza se lo reparten los que hay
export const ITEM_POOL = [
    { name: "MINI_SHIELD", chance: 0.25 },
    { name: "MEDKIT", chance: 0.10 },
    { name: "BANDAGE", chance: 0.15 },
    { name: "BIG_SHIELD", chance: 0.17 },
    { name: "CHUG_SPLASH", chance: 0.13 },
    { name: "CLOAK", chance: 0.10 },
    { name: "SHOCKWAVE", chance: 0.10 }
];

// Duos: nombres de los spots que tienen una Reboot Van en su centro (para reanimar a un
// compañero completamente eliminado — ver Match.js).
export const REBOOT_VAN_SPOTS = [
    "Pisos Picados", "Ciudad Comercio", "Parque Placentero", "Señorío de la Sal",
    "Oasis Ostentoso", "Sociedad Sibarita", "Soto Solitario", "Ribera Repipi",
    "Chiringuito Chatarra", "Aterrizaje Afortunado", "Aldehuela Alegre", "Aeródromo Ártico",
    "Túneles Tortuosos", "Latifundio Letal", "Carretes Comprometidos",
    "Caserío Colesterol"
];

export const SPOT_COORDS = {
    "Pisos Picados": { x: 34, y: 49 },
    "Ciudad Comercio": { x: 74, y: 53 },
    "Oasis Ostentoso": { x: 81, y: 75 },
    "Parque Placentero": { x: 26, y: 28 },
    "Señorío de la Sal": { x: 56, y: 61 },
    "Aldehuela Alegre": { x: 31, y: 88 },
    "Chiringuito Chatarra": { x: 16, y: 10 },
    "Túneles Tortuosos": { x: 35, y: 64 },
    "Ribera Repipi": { x: 5, y: 45 },
    "Soto Solitario": { x: 90, y: 40 },
    "Aterrizaje Afortunado": { x: 56, y: 93 },
    "Latifundio Letal": { x: 59, y: 78 },
    "Alameda Aullante": { x: 82, y: 28 },
    "Lomas Lúgubres": { x: 12, y: 21 },
    "Sociedad Sibarita": { x: 52, y: 19 },
    "Carretes Comprometidos": { x: 74, y: 19 },
    "Balsa Botín": { x: 40, y: 37 },
    "Pueblo Tomate": { x: 64, y: 30 },
    "Socavón Soterrado": { x: 59, y: 50 },
    "Aeródromo Ártico": { x: 9, y: 75 },
    "Circuito": { x: 90, y: 60 },
    "Gasolinera Desierto": { x: 67, y: 86 },
    "Containers": { x: 72, y: 39 },
    "Casa Batman": { x: 95, y: 50 },
    "Carabanas": { x: 84, y: 50 },
    "Motel": { x: 37, y: 16 },
    "Campo de Fútbol": { x: 21, y: 48 },
    "Pueblo Vikingo": { x: 11, y: 52 },
    "Discoteca": { x: 42, y: 83 },
    "Silla Madera": { x: 33, y: 75 },
    "Pico Polar": { x: 19, y: 72 },
    "Caserío Colesterol": { x: 21, y: 61.5 }
};

// Helper function to check if a position is within a spot's area
export function isWithinSpotArea(x, y, spotName) {
    const coords = SPOT_COORDS[spotName];
    const area = CITY_AREAS[spotName];
    if (!coords || !area) return false;

    if (area.poly) {   // (área dibujada en el editor de mundo: townAreas.js)
        let inside = false;
        for (let i = 0, j = area.poly.length - 1; i < area.poly.length; j = i++) {
            const [xi, yi] = area.poly[i], [xj, yj] = area.poly[j];
            if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
    }
    if (area.radius) {
        const dist = Math.sqrt((x - coords.x) ** 2 + (y - coords.y) ** 2);
        return dist <= area.radius;
    } else if (area.w && area.h) {
        const halfW = area.w / 2;
        const halfH = area.h / 2;
        return x >= coords.x - halfW && x <= coords.x + halfW &&
            y >= coords.y - halfH && y <= coords.y + halfH;
    }
    return false;
}

export function getMapType(x, y) {
    const gx = Math.floor(Math.max(0, Math.min(99, x)));
    const gy = Math.floor(Math.max(0, Math.min(99, y)));
    return (mapGrid[gy] && mapGrid[gy][gx]) ? mapGrid[gy][gx] : 'WATER';
}

export function getHeight(x, y) {
    // Con el mundo 3D listo, altura real del terreno (metros)
    if (World.ready) return World.heightAt(x, y);
    const gx = Math.floor(Math.max(0, Math.min(99, x)));
    const gy = Math.floor(Math.max(0, Math.min(99, y)));
    return (heightGrid[gy] && heightGrid[gy][gx]) ? heightGrid[gy][gx] : 0;
}

export function isObstructed(x1, y1, x2, y2) {
    // Con el mundo 3D listo: terreno, edificios, rocas y árboles reales
    if (World.ready) return !World.hasLineOfSight(x1, y1, x2, y2);
    const h1 = getHeight(x1, y1) + 1.5; // eye level
    const h2 = getHeight(x2, y2) + 1.0;

    const dx = x2 - x1;
    const dy = y2 - y1;
    const dist = Math.sqrt(dx * dx + dy * dy);

    if (dist < 0.3) return false;

    // PHYSICAL building check (not just city zone)
    const inBuildingStart = getMapType(x1, y1) === 'BUILDING';

    const stepSize = 0.3;
    const numSteps = Math.floor(dist / stepSize);

    for (let i = 1; i <= numSteps; i++) {
        const t = (i * stepSize) / dist;
        if (t > 0.95) break;

        const curX = x1 + dx * t;
        const curY = y1 + dy * t;

        const terrainH = getHeight(curX, curY);
        const lineH = h1 + (h2 - h1) * t;
        const curType = getMapType(curX, curY);

        // Rule: Buildings block vision from outside.
        if (curType === 'BUILDING' && !inBuildingStart) return true;
        // Rule: If inside building, cannot see outside the building.
        if (curType !== 'BUILDING' && inBuildingStart) return true;

        if (terrainH > lineH) return true;
    }

    return false;
}

export function analyzeMap() {
    // 1. Initial Empty Grids
    mapGrid = Array.from({ length: 100 }, () => Array(100).fill('TERRAIN'));
    heightGrid = Array.from({ length: 100 }, () => Array(100).fill(0));

    // 2. Populate Grids from RELIEVE_MAPA (Flexible: 50x50 or 100x100)
    const size = RELIEVE_MAPA.length;
    const factor = 100 / size;

    for (let gy = 0; gy < size; gy++) {
        const row = RELIEVE_MAPA[gy] || "0".repeat(size);
        for (let gx = 0; gx < size; gx++) {
            const char = row[gx] || "0";
            const h = charToHeight(char);
            const type = charToType(char);

            // Scale to 100x100 grid
            for (let dy = 0; dy < factor; dy++) {
                for (let dx = 0; dx < factor; dx++) {
                    const nx = Math.floor(gx * factor + dx);
                    const ny = Math.floor(gy * factor + dy);
                    if (nx < 100 && ny < 100) {
                        heightGrid[ny][nx] = h;
                        mapGrid[ny][nx] = type;
                    }
                }
            }
        }
    }

    // 3. Mark Cities based on CITY_AREAS (on top of mapGrid)
    for (let cityName in SPOT_COORDS) {
        const coords = SPOT_COORDS[cityName];
        const area = CITY_AREAS[cityName];

        if (area && area.w !== undefined && area.h !== undefined) {
            const halfW = area.w / 2;
            const halfH = area.h / 2;
            const startX = Math.floor(coords.x - halfW);
            const endX = Math.floor(coords.x + halfW);
            const startY = Math.floor(coords.y - halfH);
            const endY = Math.floor(coords.y + halfH);

            for (let y = startY; y <= endY; y++) {
                for (let x = startX; x <= endX; x++) {
                    if (x >= 0 && x < 100 && y >= 0 && y < 100) {
                        // DON'T overwrite physical buildings with the generic CITY label
                        if (mapGrid[y][x] !== 'BUILDING') mapGrid[y][x] = 'CITY';
                    }
                }
            }
        } else if (area && area.x1 !== undefined) {
            for (let y = Math.floor(area.y1); y <= Math.floor(area.y2); y++) {
                for (let x = Math.floor(area.x1); x <= Math.floor(area.x2); x++) {
                    if (x >= 0 && x < 100 && y >= 0 && y < 100) {
                        if (mapGrid[y][x] !== 'BUILDING') mapGrid[y][x] = 'CITY';
                    }
                }
            }
        } else {
            const radius = (area && area.radius) ? area.radius : 3;
            const rx = Math.floor(coords.x);
            const ry = Math.floor(coords.y);
            for (let dy = -radius; dy <= radius; dy++) {
                for (let dx = -radius; dx <= radius; dx++) {
                    const nx = rx + dx;
                    const ny = ry + dy;
                    if (nx >= 0 && nx < 100 && ny >= 0 && ny < 100) {
                        if (Math.sqrt(dx * dx + dy * dy) <= radius) {
                            if (mapGrid[ny][nx] !== 'BUILDING') mapGrid[ny][nx] = 'CITY';
                        }
                    }
                }
            }
        }
    }

    // 4. Important: Manual Relief overwrites City height if specified higher
    // (Already handled in Step 2 above)
}

export { JUGADORES_REALES as JUGADORES } from './rosterReal.js';

export const SPOTS = {
    "Pisos Picados": { types: [{ type: "Legendario", pct: 65 }, { type: "Epico", pct: 30 }, { type: "Especial", pct: 5 }] },
    "Ciudad Comercio": { types: [{ type: "Legendario", pct: 55 }, { type: "Epico", pct: 30 }, { type: "Especial", pct: 15 }] },
    "Oasis Ostentoso": { types: [{ type: "Legendario", pct: 55 }, { type: "Epico", pct: 33 }, { type: "Especial", pct: 12 }] },
    "Parque Placentero": { types: [{ type: "Legendario", pct: 50 }, { type: "Epico", pct: 35 }, { type: "Especial", pct: 15 }] },
    "Señorío de la Sal": { types: [{ type: "Legendario", pct: 40 }, { type: "Epico", pct: 35 }, { type: "Especial", pct: 25 }] },
    "Aldehuela Alegre": { types: [{ type: "Legendario", pct: 15 }, { type: "Epico", pct: 55 }, { type: "Especial", pct: 30 }] },
    "Chiringuito Chatarra": { types: [{ type: "Epico", pct: 65 }, { type: "Especial", pct: 30 }, { type: "Comun", pct: 5 }] },
    "Túneles Tortuosos": { types: [{ type: "Epico", pct: 55 }, { type: "Especial", pct: 30 }, { type: "Comun", pct: 15 }] },
    "Ribera Repipi": { types: [{ type: "Epico", pct: 50 }, { type: "Especial", pct: 35 }, { type: "Comun", pct: 15 }] },
    "Soto Solitario": { types: [{ type: "Epico", pct: 50 }, { type: "Especial", pct: 30 }, { type: "Comun", pct: 20 }] },
    "Aterrizaje Afortunado": { types: [{ type: "Epico", pct: 45 }, { type: "Especial", pct: 40 }, { type: "Comun", pct: 15 }] },
    "Latifundio Letal": { types: [{ type: "Epico", pct: 40 }, { type: "Especial", pct: 40 }, { type: "Comun", pct: 20 }] },
    "Alameda Aullante": { types: [{ type: "Epico", pct: 40 }, { type: "Especial", pct: 35 }, { type: "Comun", pct: 25 }] },
    "Lomas Lúgubres": { types: [{ type: "Epico", pct: 30 }, { type: "Especial", pct: 35 }, { type: "Comun", pct: 35 }] },
    "Sociedad Sibarita": { types: [{ type: "Legendario", pct: 40 }, { type: "Epico", pct: 40 }, { type: "Especial", pct: 20 }] },
    "Carretes Comprometidos": { types: [{ type: "Epico", pct: 50 }, { type: "Especial", pct: 30 }, { type: "Comun", pct: 20 }] },
    "Balsa Botín": { types: [{ type: "Legendario", pct: 45 }, { type: "Epico", pct: 35 }, { type: "Especial", pct: 20 }] },
    "Pueblo Tomate": { types: [{ type: "Epico", pct: 40 }, { type: "Especial", pct: 30 }, { type: "Comun", pct: 30 }] },
    "Socavón Soterrado": { types: [{ type: "Epico", pct: 60 }, { type: "Especial", pct: 30 }, { type: "Legendario", pct: 10 }] },
    "Aeródromo Ártico": { types: [{ type: "Epico", pct: 50 }, { type: "Especial", pct: 40 }, { type: "Comun", pct: 10 }] },
    "Caserío Colesterol": { types: [{ type: "Epico", pct: 50 }, { type: "Especial", pct: 35 }, { type: "Comun", pct: 15 }] }
};


// Roster antiguo (ficticio): ya no es el de por defecto, se guarda por si se quiere recuperar.
export const JUGADORES_CLASICO = [
    { id: 1, nombre: "Dani Perez", microGame: 100, macroGame: 98, gameSens: 100, spot: "Pisos Picados" },
    { id: 2, nombre: "Copito", microGame: 93, macroGame: 95, gameSens: 95, spot: "Ciudad Comercio" },
    { id: 3, nombre: "AdriFn", microGame: 95, macroGame: 90, gameSens: 90, spot: "Oasis Ostentoso" },
    { id: 4, nombre: "Jose Manuel", microGame: 95, macroGame: 90, gameSens: 85, spot: "Parque Placentero" },
    { id: 5, nombre: "Alberto", microGame: 80, macroGame: 100, gameSens: 90, spot: "Señorío de la Sal" },
    { id: 6, nombre: "Kizzr", microGame: 98, macroGame: 85, gameSens: 80, spot: "Aldehuela Alegre" },
    { id: 7, nombre: "Juancar", microGame: 98, macroGame: 83, gameSens: 80, spot: "Pisos Picados" },
    { id: 8, nombre: "Gato", microGame: 90, macroGame: 88, gameSens: 85, spot: "Túneles Tortuosos" },
    { id: 9, nombre: "Lucas", microGame: 93, macroGame: 88, gameSens: 75, spot: "Ribera Repipi" },
    { id: 10, nombre: "Diego Vara", microGame: 90, macroGame: 80, gameSens: 90, spot: "Soto Solitario" },
    { id: 11, nombre: "Pablo", microGame: 88, macroGame: 88, gameSens: 80, spot: "Señorío de la Sal" },
    { id: 12, nombre: "R1ek", microGame: 80, macroGame: 90, gameSens: 90, spot: "Sociedad Sibarita" },
    { id: 13, nombre: "Belmo", microGame: 83, macroGame: 80, gameSens: 90, spot: "Latifundio Letal" },
    { id: 14, nombre: "Hector", microGame: 90, macroGame: 75, gameSens: 70, spot: "Ciudad Comercio" },
    { id: 15, nombre: "Patrick", microGame: 80, macroGame: 80, gameSens: 75, spot: "Parque Placentero" },
    { id: 16, nombre: "Sergio11", microGame: 78, macroGame: 83, gameSens: 70, spot: "Sociedad Sibarita" },
    { id: 17, nombre: "Daniel 2º", microGame: 85, macroGame: 78, gameSens: 60, spot: "Carretes Comprometidos" },
    { id: 18, nombre: "Sacha", microGame: 85, macroGame: 75, gameSens: 60, spot: "Balsa Botín" },
    { id: 19, nombre: "Gonzalo", microGame: 80, macroGame: 73, gameSens: 70, spot: "Pueblo Tomate" },
    { id: 20, nombre: "David Paredes", microGame: 78, macroGame: 75, gameSens: 65, spot: "Socavón Soterrado" },
    { id: 21, nombre: "Bene", microGame: 75, macroGame: 70, gameSens: 60, spot: "Aeródromo Ártico" },
    { id: 22, nombre: "Sebas", microGame: 73, macroGame: 72, gameSens: 55, spot: "Ciudad Comercio" },
    { id: 23, nombre: "Aaron Nanton", microGame: 60, macroGame: 73, gameSens: 70, spot: "Oasis Ostentoso" },
    { id: 24, nombre: "Rodrigo de Andres", microGame: 80, macroGame: 73, gameSens: 64, spot: "Parque Placentero" },
    { id: 25, nombre: "Pablo I", microGame: 70, macroGame: 68, gameSens: 50, spot: "Socavón Soterrado" },
    { id: 26, nombre: "Ivan Fu", microGame: 65, macroGame: 68, gameSens: 50, spot: "Aldehuela Alegre" },
    { id: 27, nombre: "Alex Hu", microGame: 63, macroGame: 70, gameSens: 55, spot: "Chiringuito Chatarra" },
    { id: 28, nombre: "Alex", microGame: 62, macroGame: 63, gameSens: 50, spot: "Túneles Tortuosos" },
    { id: 29, nombre: "Iker Herrero", microGame: 63, macroGame: 58, gameSens: 40, spot: "Pisos Picados" },
    { id: 30, nombre: "Ruben", microGame: 58, macroGame: 53, gameSens: 40, spot: "Alameda Aullante" },
    { id: 31, nombre: "Hugo Mariscal", microGame: 58, macroGame: 50, gameSens: 35, spot: "Parque Placentero" },
    { id: 32, nombre: "Isra", microGame: 58, macroGame: 48, gameSens: 35, spot: "Aeródromo Ártico" },
    { id: 33, nombre: "Yoel", microGame: 58, macroGame: 48, gameSens: 35, spot: "Latifundio Letal" },
    { id: 34, nombre: "Diego Coca", microGame: 55, macroGame: 50, gameSens: 35, spot: "Oasis Ostentoso" },
    { id: 35, nombre: "Gonza Diaz", microGame: 58, macroGame: 45, gameSens: 30, spot: "Pisos Picados" },
    { id: 36, nombre: "Marcos Ortega", microGame: 55, macroGame: 43, gameSens: 30, spot: "Sociedad Sibarita" },
    { id: 37, nombre: "Dani Cano", microGame: 55, macroGame: 43, gameSens: 30, spot: "Ciudad Comercio" },
    { id: 38, nombre: "Mario L", microGame: 50, macroGame: 43, gameSens: 40, spot: "Balsa Botín" },
    { id: 39, nombre: "Diegopic", microGame: 53, macroGame: 40, gameSens: 25, spot: "Pueblo Tomate" },
    { id: 40, nombre: "Diego", microGame: 59, macroGame: 40, gameSens: 25, spot: "Socavón Soterrado" },
    { id: 41, nombre: "Primo Diego", microGame: 56, macroGame: 44, gameSens: 35, spot: "Pisos Picados" },
    { id: 42, nombre: "Martin", microGame: 53, macroGame: 40, gameSens: 25, spot: "Ciudad Comercio" },
    { id: 43, nombre: "Hugo Martin", microGame: 50, macroGame: 38, gameSens: 25, spot: "Oasis Ostentoso" },
    { id: 44, nombre: "Daviceitor", microGame: 50, macroGame: 38, gameSens: 25, spot: "Parque Placentero" },
    { id: 45, nombre: "Mario M", microGame: 50, macroGame: 38, gameSens: 25, spot: "Señorío de la Sal" },
    { id: 46, nombre: "Samuel Fernandez", microGame: 45, macroGame: 40, gameSens: 25, spot: "Aldehuela Alegre" },
    { id: 47, nombre: "Ivan Fdz", microGame: 38, macroGame: 38, gameSens: 45, spot: "Containers" },
    { id: 48, nombre: "Julio", microGame: 48, macroGame: 35, gameSens: 20, spot: "Túneles Tortuosos" },
    { id: 49, nombre: "Raul Trujillo", microGame: 48, macroGame: 35, gameSens: 20, spot: "Ribera Repipi" },
    { id: 50, nombre: "Marcos Cano", microGame: 45, macroGame: 33, gameSens: 20, spot: "Soto Solitario" },
    { id: 51, nombre: "Pablo G", microGame: 45, macroGame: 33, gameSens: 20, spot: "Aterrizaje Afortunado" },
    { id: 52, nombre: "Alejandro Panduro", microGame: 40, macroGame: 28, gameSens: 40, spot: "Motel" },
    { id: 53, nombre: "Nico 4º", microGame: 45, macroGame: 33, gameSens: 15, spot: "Latifundio Letal" },
    { id: 54, nombre: "Angelobby", microGame: 45, macroGame: 33, gameSens: 15, spot: "Campo de Fútbol" },
    { id: 55, nombre: "Ikerivi", microGame: 45, macroGame: 33, gameSens: 15, spot: "Discoteca" },
    { id: 56, nombre: "Hugo Pueblo", microGame: 45, macroGame: 33, gameSens: 15, spot: "Sociedad Sibarita" },
    { id: 57, nombre: "David Quesada", microGame: 45, macroGame: 33, gameSens: 15, spot: "Carretes Comprometidos" },
    { id: 58, nombre: "Guille Pueblo", microGame: 43, macroGame: 30, gameSens: 15, spot: "Balsa Botín" },
    { id: 59, nombre: "Samuel 2º", microGame: 43, macroGame: 30, gameSens: 15, spot: "Pueblo Tomate" },
    { id: 60, nombre: "Mario Pueblo", microGame: 38, macroGame: 25, gameSens: 10, spot: "Socavón Soterrado" },
    { id: 61, nombre: "Angel Salas", microGame: 38, macroGame: 25, gameSens: 10, spot: "Pisos Picados" },
    { id: 62, nombre: "Dani (her Ivan)", microGame: 38, macroGame: 25, gameSens: 10, spot: "Ciudad Comercio" },
    { id: 63, nombre: "Leo 4º (ATM)", microGame: 33, macroGame: 20, gameSens: 5, spot: "Oasis Ostentoso" },
    { id: 64, nombre: "Dani Alameda", microGame: 33, macroGame: 20, gameSens: 5, spot: "Parque Placentero" },
    { id: 65, nombre: "Izan", microGame: 33, macroGame: 20, gameSens: 5, spot: "Señorío de la Sal" },
    { id: 66, nombre: "Martin Pro0", microGame: 33, macroGame: 20, gameSens: 5, spot: "Aldehuela Alegre" },
    { id: 67, nombre: "Miguel Arribas", microGame: 30, macroGame: 18, gameSens: 5, spot: "Chiringuito Chatarra" },
    { id: 68, nombre: "Alvaro M", microGame: 30, macroGame: 18, gameSens: 5, spot: "Túneles Tortuosos" },
    { id: 69, nombre: "Roberto", microGame: 30, macroGame: 18, gameSens: 5, spot: "Containers" },
    { id: 70, nombre: "Pablo Recas", microGame: 30, macroGame: 18, gameSens: 5, spot: "Circuito" },
    { id: 71, nombre: "Alejandro Garcia", microGame: 24, macroGame: 35, gameSens: 26, spot: "Lomas Lúgubres" },
    { id: 72, nombre: "Marcos Castillo", microGame: 30, macroGame: 18, gameSens: 5, spot: "Aeródromo Ártico" },
    { id: 73, nombre: "Alvaro 4ºB", microGame: 30, macroGame: 18, gameSens: 5, spot: "Campo de Fútbol" },
    { id: 74, nombre: "Guille 2º", microGame: 30, macroGame: 18, gameSens: 5, spot: "Discoteca" },
    { id: 75, nombre: "Favio Pueblo", microGame: 28, macroGame: 15, gameSens: 5, spot: "Carabanas" },
    { id: 76, nombre: "Diego Reyes", microGame: 28, macroGame: 15, gameSens: 5, spot: "Chiringuito Chatarra" },
    { id: 77, nombre: "Guille", microGame: 25, macroGame: 18, gameSens: 5, spot: "Pueblo Vikingo" },
    { id: 78, nombre: "Mario Deza", microGame: 25, macroGame: 13, gameSens: 5, spot: "Motel" },
    { id: 79, nombre: "Marcos Vara", microGame: 25, macroGame: 13, gameSens: 5, spot: "Circuito" },
    { id: 80, nombre: "Carlos Cabezudo", microGame: 25, macroGame: 13, gameSens: 5, spot: "Casa Batman" },
    { id: 81, nombre: "Nico Estrada", microGame: 23, macroGame: 10, gameSens: 5, spot: "Containers" },
    { id: 82, nombre: "Hugo Muñoz", microGame: 3, macroGame: 10, gameSens: 5, spot: "Latifundio Letal" },
    { id: 83, nombre: "Alvaro L", microGame: 20, macroGame: 8, gameSens: 5, spot: "Gasolinera Desierto" },
    { id: 84, nombre: "Hugo Velasco", microGame: 20, macroGame: 8, gameSens: 5, spot: "Pico Polar" },
    { id: 85, nombre: "Ismael", microGame: 20, macroGame: 8, gameSens: 5, spot: "Sociedad Sibarita" },
    { id: 86, nombre: "Alvaro Trujillo", microGame: 20, macroGame: 8, gameSens: 5, spot: "Carretes Comprometidos" },
    { id: 87, nombre: "Roro", microGame: 18, macroGame: 5, gameSens: 5, spot: "Carabanas" },
    { id: 88, nombre: "Diego RG", microGame: 18, macroGame: 5, gameSens: 5, spot: "Pueblo Tomate" },
    { id: 89, nombre: "Aaron", microGame: 18, macroGame: 5, gameSens: 5, spot: "Socavón Soterrado" },
    { id: 90, nombre: "Alvaro Vizcaino", microGame: 18, macroGame: 5, gameSens: 5, spot: "Alameda Aullante" },
    { id: 91, nombre: "Marcos 5ºC", microGame: 18, macroGame: 5, gameSens: 5, spot: "Ciudad Comercio" },
    { id: 92, nombre: "Victitor", microGame: 18, macroGame: 5, gameSens: 5, spot: "Oasis Ostentoso" },
    { id: 93, nombre: "Diego Marcos", microGame: 15, macroGame: 3, gameSens: 5, spot: "Parque Placentero" },
    { id: 94, nombre: "Mateo Pueblo", microGame: 15, macroGame: 3, gameSens: 5, spot: "Señorío de la Sal" },
    { id: 95, nombre: "Hugo Saiz", microGame: 13, macroGame: 3, gameSens: 5, spot: "Aldehuela Alegre" },
    { id: 96, nombre: "Ivan 3º", microGame: 13, macroGame: 3, gameSens: 5, spot: "Chiringuito Chatarra" },
    { id: 97, nombre: "Noah", microGame: 13, macroGame: 3, gameSens: 5, spot: "Pueblo Vikingo" },
    { id: 98, nombre: "Hector Blazquez", microGame: 10, macroGame: 3, gameSens: 5, spot: "Silla Madera" },
    { id: 99, nombre: "David 3º", microGame: 8, macroGame: 3, gameSens: 5, spot: "Lomas Lúgubres" },
    { id: 100, nombre: "Dani Belinchon", microGame: 40, macroGame: 30, gameSens: 25, spot: "Aldehuela Alegre" },
    { id: 101, nombre: "Santi", microGame: 60, macroGame: 53, gameSens: 49, spot: "Containers" },
    { id: 102, nombre: "Alejandro NVL", microGame: 46, macroGame: 33, gameSens: 20, spot: "Circuito" },
    { id: 103, nombre: "Álvaro NVL", microGame: 73, macroGame: 62, gameSens: 70, spot: "Señorío de la Sal" },
    { id: 104, nombre: "Velázquez", microGame: 4, macroGame: 3, gameSens: 10, spot: "Pisos Picados" },
    { id: 105, nombre: "Asier NVL", microGame: 72, macroGame: 70, gameSens: 70, spot: "Parque Placentero" },
    { id: 106, nombre: "Sergio Muñoz", microGame: 40, macroGame: 28, gameSens: 15, spot: "Discoteca" },
    { id: 107, nombre: "Adam", microGame: 56, macroGame: 60, gameSens: 40, spot: "Motel" },
    { id: 108, nombre: "Diego Mesa", microGame: 43, macroGame: 28, gameSens: 15, spot: "Campo de Fútbol" },
    { id: 109, nombre: "Izan Zurita", microGame: 40, macroGame: 32, gameSens: 18, spot: "Containers" },
    { id: 110, nombre: "Eric", microGame: 43, macroGame: 22, gameSens: 20, spot: "Balsa Botín" },
    { id: 111, nombre: "Juan", microGame: 80, macroGame: 63, gameSens: 76, spot: "Aterrizaje Afortunado" },
    { id: 112, nombre: "Roberto Ferrari", microGame: 2, macroGame: 4, gameSens: 3, spot: "Pico Polar" },
    { id: 113, nombre: "Apejandro", microGame: 20, macroGame: 8, gameSens: 5, spot: "Pueblo Vikingo" },
    { id: 114, nombre: "Fernando", microGame: 28, macroGame: 30, gameSens: 18, spot: "Circuito" },
    { id: 115, nombre: "Iker 4°", microGame: 20, macroGame: 8, gameSens: 5, spot: "Casa Batman" },
    { id: 116, nombre: "Marta", microGame: 5, macroGame: 5, gameSens: 5, spot: "Silla Madera" },
    { id: 117, nombre: "Meco", microGame: 13, macroGame: 16, gameSens: 12, spot: "Gasolinera Desierto" },
    { id: 118, nombre: "Marco", microGame: 15, macroGame: 15, gameSens: 10, spot: "Lomas Lúgubres" },
    { id: 119, nombre: "AdriLiquids", microGame: 77, macroGame: 80, gameSens: 73, spot: "Socavón Soterrado" },
    { id: 120, nombre: "Subi", microGame: 8, macroGame: 3, gameSens: 5, spot: "Pico Polar" },
    { id: 121, nombre: "Angelua", microGame: 43, macroGame: 36, gameSens: 31, spot: "Motel" },
    { id: 122, nombre: "Ariel", microGame: 55, macroGame: 35, gameSens: 22, spot: "Balsa Botín" },
    { id: 123, nombre: "Adrián Sánchez", microGame: 20, macroGame: 8, gameSens: 5, spot: "Carabanas" },
    { id: 124, nombre: "Barroso", microGame: 8, macroGame: 3, gameSens: 5, spot: "Gasolinera Desierto" },    // Jugadores «Uni» (stats completas: el estilo de juego sale de ellas)
    { id: 125, nombre: "Pablo Uni", microGame: 74, macroGame: 82, gameSens: 75, spot: "Aeródromo Ártico", stats: { aim: 70, build: 71, movement: 72, reflexes: 83, rotation: 85, positioning: 75, resources: 89, survival: 79, perception: 79, fightPick: 81, composure: 65, aggression: 50 } },
    { id: 126, nombre: "Sergio Uni", microGame: 81, macroGame: 84, gameSens: 73, spot: "Carretes Comprometidos", stats: { aim: 80, build: 94, movement: 74, reflexes: 76, rotation: 90, positioning: 79, resources: 80, survival: 87, perception: 70, fightPick: 80, composure: 69, aggression: 59 } },
    { id: 127, nombre: "Valentin Uni", microGame: 60, macroGame: 56, gameSens: 65, spot: "Casa Batman", stats: { aim: 64, build: 64, movement: 62, reflexes: 50, rotation: 73, positioning: 59, resources: 38, survival: 54, perception: 70, fightPick: 59, composure: 66, aggression: 30 } },
    { id: 128, nombre: "Julio Uni", microGame: 69, macroGame: 64, gameSens: 54, spot: "Discoteca", stats: { aim: 76, build: 66, movement: 69, reflexes: 65, rotation: 60, positioning: 63, resources: 65, survival: 68, perception: 57, fightPick: 53, composure: 52, aggression: 50 } },
    { id: 129, nombre: "Nico Uni", microGame: 69, macroGame: 85, gameSens: 74, spot: "Aterrizaje Afortunado", stats: { aim: 66, build: 71, movement: 71, reflexes: 68, rotation: 80, positioning: 89, resources: 91, survival: 80, perception: 72, fightPick: 78, composure: 72, aggression: 30 } },
    { id: 130, nombre: "Rodri Uni", microGame: 85, macroGame: 76, gameSens: 68, spot: "Chiringuito Chatarra", stats: { aim: 86, build: 88, movement: 77, reflexes: 89, rotation: 74, positioning: 68, resources: 87, survival: 75, perception: 60, fightPick: 66, composure: 78, aggression: 75 } },
    // Segunda tanda (stats completas: el estilo de juego sale de ellas)
    { id: 131, nombre: "Ibra", microGame: 80, macroGame: 80, gameSens: 60, spot: "Circuito", stats: { aim: 86, build: 75, movement: 80, reflexes: 79, positioning: 83, preparation: 85, resources: 77, survival: 75, perception: 61, fightPick: 54, composure: 65, aggression: 70 } },
    { id: 132, nombre: "Carras", microGame: 75, macroGame: 80, gameSens: 86, spot: "Lomas Lúgubres", stats: { aim: 79, build: 76, movement: 81, reflexes: 64, positioning: 74, preparation: 89, resources: 76, survival: 81, perception: 81, fightPick: 96, composure: 81, aggression: 50 } },
    { id: 133, nombre: "Méndez", microGame: 77, macroGame: 78, gameSens: 69, spot: "Latifundio Letal", stats: { aim: 72, build: 82, movement: 74, reflexes: 80, positioning: 75, preparation: 81, resources: 75, survival: 81, perception: 61, fightPick: 67, composure: 79, aggression: 70 } },
    { id: 134, nombre: "Salama", microGame: 67, macroGame: 70, gameSens: 70, spot: "Campo de Fútbol", stats: { aim: 69, build: 72, movement: 55, reflexes: 72, positioning: 64, preparation: 77, resources: 62, survival: 77, perception: 74, fightPick: 67, composure: 69, aggression: 70 } },
    { id: 135, nombre: "Moha", microGame: 71, macroGame: 73, gameSens: 81, spot: "Ribera Repipi", stats: { aim: 61, build: 69, movement: 79, reflexes: 75, positioning: 73, preparation: 77, resources: 69, survival: 73, perception: 81, fightPick: 78, composure: 84, aggression: 50 } },
    { id: 136, nombre: "Ryan", microGame: 65, macroGame: 65, gameSens: 70, spot: "Pueblo Vikingo", stats: { aim: 69, build: 58, movement: 65, reflexes: 68, positioning: 54, preparation: 72, resources: 69, survival: 65, perception: 77, fightPick: 61, composure: 72, aggression: 30 } },
    { id: 137, nombre: "Hugo delantero", microGame: 72, macroGame: 73, gameSens: 70, spot: "Soto Solitario", stats: { aim: 76, build: 79, movement: 71, reflexes: 62, positioning: 75, preparation: 73, resources: 82, survival: 62, perception: 75, fightPick: 71, composure: 64, aggression: 70 } },
    { id: 138, nombre: "Salas NVL", microGame: 74, macroGame: 78, gameSens: 82, spot: "Balsa Botín", stats: { aim: 64, build: 77, movement: 74, reflexes: 81, positioning: 71, preparation: 78, resources: 79, survival: 84, perception: 72, fightPick: 87, composure: 87, aggression: 50 } },
    // Tanda 3: jugadores «SC» y más «Uni» (medias base dadas; sub-stats generadas sin cambiar la media)
    { id: 139, nombre: "Izan SC", microGame: 28, macroGame: 30, gameSens: 32, spot: "Alameda Aullante", stats: { aim: 32, build: 28, movement: 24, reflexes: 28, positioning: 33, preparation: 34, resources: 24, survival: 29, perception: 35, fightPick: 27, composure: 34, aggression: 20 } },
    { id: 140, nombre: "Garrix SC", microGame: 35, macroGame: 12, gameSens: 20, spot: "Silla Madera", stats: { aim: 39, build: 29, movement: 37, reflexes: 35, positioning: 6, preparation: 20, resources: 4, survival: 18, perception: 25, fightPick: 16, composure: 19, aggression: 60 } },
    { id: 141, nombre: "Adrian SC", microGame: 30, macroGame: 22, gameSens: 28, spot: "Ribera Repipi", stats: { aim: 34, build: 25, movement: 34, reflexes: 27, positioning: 26, preparation: 22, resources: 28, survival: 12, perception: 22, fightPick: 35, composure: 27, aggression: 65 } },
    { id: 142, nombre: "Aitor SC", microGame: 15, macroGame: 20, gameSens: 12, spot: "Soto Solitario", stats: { aim: 22, build: 7, movement: 23, reflexes: 8, positioning: 29, preparation: 19, resources: 15, survival: 17, perception: 14, fightPick: 9, composure: 13, aggression: 34 } },
    { id: 143, nombre: "Asier SC", microGame: 32, macroGame: 5, gameSens: 20, spot: "Aterrizaje Afortunado", stats: { aim: 32, build: 29, movement: 25, reflexes: 42, positioning: 1, preparation: 1, resources: 17, survival: 1, perception: 18, fightPick: 20, composure: 22, aggression: 20 } },
    { id: 144, nombre: "Diego SC", microGame: 2, macroGame: 5, gameSens: 4, spot: "Gasolinera Desierto", stats: { aim: 1, build: 3, movement: 4, reflexes: 0, positioning: 7, preparation: 12, resources: 1, survival: 0, perception: 4, fightPick: 6, composure: 2, aggression: 30 } },
    { id: 145, nombre: "Guille SC", microGame: 20, macroGame: 15, gameSens: 18, spot: "Casa Batman", stats: { aim: 25, build: 16, movement: 16, reflexes: 23, positioning: 28, preparation: 15, resources: 8, survival: 9, perception: 12, fightPick: 20, composure: 22, aggression: 59 } },
    { id: 146, nombre: "Marcos SC", microGame: 8, macroGame: 7, gameSens: 4, spot: "Carabanas", stats: { aim: 0, build: 13, movement: 11, reflexes: 8, positioning: 16, preparation: 1, resources: 1, survival: 10, perception: 0, fightPick: 5, composure: 7, aggression: 23 } },
    { id: 147, nombre: "Mario Uni", microGame: 40, macroGame: 34, gameSens: 40, spot: "Pico Polar", stats: { aim: 38, build: 40, movement: 39, reflexes: 43, positioning: 33, preparation: 28, resources: 30, survival: 45, perception: 37, fightPick: 43, composure: 40, aggression: 35 } },
    { id: 148, nombre: "Yoel Uni", microGame: 49, macroGame: 54, gameSens: 42, spot: "Túneles Tortuosos", stats: { aim: 43, build: 50, movement: 50, reflexes: 53, positioning: 54, preparation: 53, resources: 57, survival: 52, perception: 50, fightPick: 36, composure: 40, aggression: 40 } },
    { id: 149, nombre: "Iván Uni", microGame: 43, macroGame: 67, gameSens: 45, spot: "Lomas Lúgubres", stats: { aim: 39, build: 44, movement: 42, reflexes: 47, positioning: 61, preparation: 58, resources: 72, survival: 77, perception: 46, fightPick: 47, composure: 42, aggression: 37 } },
    { id: 150, nombre: "Dani Uni", microGame: 51, macroGame: 44, gameSens: 42, spot: "Carretes Comprometidos", stats: { aim: 58, build: 43, movement: 48, reflexes: 55, positioning: 39, preparation: 38, resources: 53, survival: 46, perception: 49, fightPick: 42, composure: 35, aggression: 67 } },
    { id: 151, nombre: "Alex Uni", microGame: 49, macroGame: 40, gameSens: 48, spot: "Pueblo Tomate", stats: { aim: 40, build: 46, movement: 53, reflexes: 57, positioning: 39, preparation: 42, resources: 49, survival: 30, perception: 37, fightPick: 56, composure: 51, aggression: 50 } },
    { id: 152, nombre: "Redondo NVL", microGame: 15, macroGame: 30, gameSens: 20, spot: "Alameda Aullante", stats: { aim: 17, build: 17, movement: 15, reflexes: 11, positioning: 33, preparation: 33, resources: 21, survival: 33, perception: 20, fightPick: 14, composure: 26, aggression: 32 } },
    { id: 153, nombre: "Mikel NVL", microGame: 56, macroGame: 34, gameSens: 40, spot: "Silla Madera", stats: { aim: 62, build: 55, movement: 45, reflexes: 62, positioning: 33, preparation: 32, resources: 32, survival: 39, perception: 38, fightPick: 41, composure: 41, aggression: 60 } },
    { id: 154, nombre: "Granado NVL", microGame: 51, macroGame: 40, gameSens: 32, spot: "Ribera Repipi", stats: { aim: 58, build: 51, movement: 39, reflexes: 56, positioning: 37, preparation: 43, resources: 37, survival: 43, perception: 25, fightPick: 41, composure: 30, aggression: 39 } },
    { id: 155, nombre: "Agustin NVL", microGame: 13, macroGame: 4, gameSens: 10, spot: "Soto Solitario", stats: { aim: 14, build: 22, movement: 10, reflexes: 6, positioning: 0, preparation: 3, resources: 12, survival: 1, perception: 14, fightPick: 5, composure: 11, aggression: 20 } },
    { id: 156, nombre: "Hector Vargas NVL", microGame: 23, macroGame: 2, gameSens: 5, spot: "Aterrizaje Afortunado", stats: { aim: 25, build: 21, movement: 29, reflexes: 17, positioning: 2, preparation: 2, resources: 4, survival: 0, perception: 6, fightPick: 0, composure: 9, aggression: 82 } },
    { id: 157, nombre: "Alvaro Lopez NVL", microGame: 59, macroGame: 49, gameSens: 48, spot: "Aeródromo Ártico", stats: { aim: 59, build: 67, movement: 56, reflexes: 54, positioning: 41, preparation: 43, resources: 57, survival: 55, perception: 44, fightPick: 57, composure: 43, aggression: 67 } },
    { id: 158, nombre: "Pulido NVL", microGame: 23, macroGame: 10, gameSens: 15, spot: "Gasolinera Desierto", stats: { aim: 25, build: 11, movement: 27, reflexes: 29, positioning: 10, preparation: 6, resources: 11, survival: 13, perception: 22, fightPick: 13, composure: 10, aggression: 34 } },
    { id: 159, nombre: "Marquez NVL", microGame: 20, macroGame: 34, gameSens: 29, spot: "Casa Batman", stats: { aim: 28, build: 17, movement: 18, reflexes: 17, positioning: 30, preparation: 44, resources: 28, survival: 34, perception: 32, fightPick: 21, composure: 34, aggression: 41 } },
    { id: 160, nombre: "Leo NVL", microGame: 12, macroGame: 14, gameSens: 18, spot: "Carabanas", stats: { aim: 19, build: 21, movement: 8, reflexes: 0, positioning: 8, preparation: 16, resources: 7, survival: 25, perception: 31, fightPick: 11, composure: 12, aggression: 59 } },
    { id: 161, nombre: "Iker Asenjo NVL", microGame: 24, macroGame: 30, gameSens: 27, spot: "Motel", stats: { aim: 38, build: 14, movement: 29, reflexes: 15, positioning: 23, preparation: 31, resources: 36, survival: 30, perception: 29, fightPick: 33, composure: 19, aggression: 28 } },
    { id: 162, nombre: "Morla NVL", microGame: 43, macroGame: 16, gameSens: 12, spot: "Campo de Fútbol", stats: { aim: 44, build: 45, movement: 44, reflexes: 39, positioning: 10, preparation: 16, resources: 18, survival: 20, perception: 16, fightPick: 11, composure: 9, aggression: 75 } },
    { id: 163, nombre: "Villa NVL", microGame: 39, macroGame: 67, gameSens: 58, spot: "Pueblo Vikingo", stats: { aim: 33, build: 43, movement: 35, reflexes: 45, positioning: 70, preparation: 63, resources: 70, survival: 65, perception: 63, fightPick: 54, composure: 57, aggression: 62 } },
    { id: 164, nombre: "Boston NVL", microGame: 12, macroGame: 15, gameSens: 9, spot: "Discoteca", stats: { aim: 14, build: 5, movement: 19, reflexes: 10, positioning: 26, preparation: 11, resources: 9, survival: 14, perception: 13, fightPick: 14, composure: 0, aggression: 20 } },
    { id: 165, nombre: "Dylan NVL", microGame: 15, macroGame: 10, gameSens: 12, spot: "Pico Polar", stats: { aim: 18, build: 10, movement: 16, reflexes: 16, positioning: 22, preparation: 5, resources: 6, survival: 7, perception: 15, fightPick: 8, composure: 13, aggression: 43 } },
    { id: 166, nombre: "Peque NVL", microGame: 45, macroGame: 5, gameSens: 3, spot: "Chiringuito Chatarra", stats: { aim: 44, build: 37, movement: 46, reflexes: 53, positioning: 3, preparation: 2, resources: 0, survival: 15, perception: 6, fightPick: 3, composure: 0, aggression: 45 } },
    { id: 167, nombre: "Javi GK NVL", microGame: 12, macroGame: 34, gameSens: 24, spot: "Túneles Tortuosos", stats: { aim: 15, build: 20, movement: 11, reflexes: 2, positioning: 34, preparation: 37, resources: 36, survival: 29, perception: 30, fightPick: 21, composure: 21, aggression: 34 } },
    { id: 168, nombre: "Jorge Pueblo", microGame: 19, macroGame: 32, gameSens: 23, spot: "Latifundio Letal", stats: { aim: 22, build: 12, movement: 28, reflexes: 14, positioning: 30, preparation: 39, resources: 22, survival: 37, perception: 16, fightPick: 27, composure: 26, aggression: 39 } },
    { id: 169, nombre: "Ivan Pueblo", microGame: 8, macroGame: 10, gameSens: 7, spot: "Lomas Lúgubres", stats: { aim: 10, build: 6, movement: 2, reflexes: 14, positioning: 8, preparation: 11, resources: 3, survival: 18, perception: 2, fightPick: 5, composure: 14, aggression: 34 } },
    { id: 170, nombre: "Dani Pueblo", microGame: 24, macroGame: 5, gameSens: 3, spot: "Sociedad Sibarita", stats: { aim: 28, build: 30, movement: 22, reflexes: 16, positioning: 2, preparation: 6, resources: 12, survival: 0, perception: 7, fightPick: 0, composure: 2, aggression: 54 } },
    { id: 171, nombre: "Juanjo Pueblo", microGame: 29, macroGame: 15, gameSens: 20, spot: "Carretes Comprometidos", stats: { aim: 27, build: 33, movement: 30, reflexes: 26, positioning: 19, preparation: 19, resources: 14, survival: 8, perception: 23, fightPick: 26, composure: 11, aggression: 41 } },
];

/** JUGADORES Y SPOTS T1
export const JUGADORES = [
    { id: 1, nombre: "Dani Perez", microGame: 100, macroGame: 98, gameSens: 100, spot: "Pisos Picados" },
    { id: 2, nombre: "Copito", microGame: 93, macroGame: 95, gameSens: 95, spot: "Ciudad Comercio" },
    { id: 3, nombre: "AdriFn", microGame: 95, macroGame: 90, gameSens: 90, spot: "Oasis Ostentoso" },
    { id: 4, nombre: "Jose Manuel", microGame: 95, macroGame: 90, gameSens: 85, spot: "Parque Placentero" },
    { id: 5, nombre: "Alberto", microGame: 80, macroGame: 100, gameSens: 90, spot: "Señorío de la Sal" },
    { id: 6, nombre: "Kizzr", microGame: 98, macroGame: 85, gameSens: 80, spot: "Aldehuela Alegre" },
    { id: 7, nombre: "Juancar", microGame: 98, macroGame: 83, gameSens: 80, spot: "Chiringuito Chatarra" },
    { id: 8, nombre: "Gato", microGame: 90, macroGame: 88, gameSens: 85, spot: "Túneles Tortuosos" },
    { id: 9, nombre: "Lucas", microGame: 93, macroGame: 88, gameSens: 75, spot: "Ribera Repipi" },
    { id: 10, nombre: "Diego Vara", microGame: 90, macroGame: 80, gameSens: 90, spot: "Soto Solitario" },
    { id: 11, nombre: "Pablo", microGame: 88, macroGame: 88, gameSens: 80, spot: "Aterrizaje Afortunado" },
    { id: 12, nombre: "R1ek", microGame: 80, macroGame: 90, gameSens: 90, spot: "Pisos Picados" },
    { id: 13, nombre: "Belmo", microGame: 83, macroGame: 80, gameSens: 90, spot: "Latifundio Letal" },
    { id: 14, nombre: "Hector", microGame: 90, macroGame: 75, gameSens: 70, spot: "Alameda Aullante" },
    { id: 15, nombre: "Patrick", microGame: 80, macroGame: 80, gameSens: 75, spot: "Lomas Lúgubres" },
    { id: 16, nombre: "Sergio11", microGame: 78, macroGame: 83, gameSens: 70, spot: "Sociedad Sibarita" },
    { id: 17, nombre: "Daniel 2º", microGame: 85, macroGame: 78, gameSens: 60, spot: "Carretes Comprometidos" },
    { id: 18, nombre: "Sacha", microGame: 85, macroGame: 75, gameSens: 60, spot: "Balsa Botín" },
    { id: 19, nombre: "Gonzalo", microGame: 80, macroGame: 73, gameSens: 70, spot: "Pueblo Tomate" },
    { id: 20, nombre: "David Paredes", microGame: 78, macroGame: 75, gameSens: 65, spot: "Socavón Soterrado" },
    { id: 21, nombre: "Bene", microGame: 75, macroGame: 70, gameSens: 60, spot: "Aeródromo Ártico" },
    { id: 22, nombre: "Sebas", microGame: 70, macroGame: 70, gameSens: 55, spot: "Ciudad Comercio" },
    { id: 23, nombre: "Aaron Nanton", microGame: 60, macroGame: 73, gameSens: 70, spot: "Oasis Ostentoso" },
    { id: 24, nombre: "Rodrigo de Andres", microGame: 65, macroGame: 73, gameSens: 55, spot: "Parque Placentero" },
    { id: 25, nombre: "Pablo I", microGame: 70, macroGame: 68, gameSens: 50, spot: "Señorío de la Sal" },
    { id: 26, nombre: "Ivan Fu", microGame: 65, macroGame: 68, gameSens: 50, spot: "Aldehuela Alegre" },
    { id: 27, nombre: "Alex Hu", microGame: 58, macroGame: 70, gameSens: 55, spot: "Chiringuito Chatarra" },
    { id: 28, nombre: "Alex", microGame: 55, macroGame: 63, gameSens: 50, spot: "Túneles Tortuosos" },
    { id: 29, nombre: "Iker Herrero", microGame: 63, macroGame: 58, gameSens: 40, spot: "Ribera Repipi" },
    { id: 30, nombre: "Ruben", microGame: 58, macroGame: 53, gameSens: 40, spot: "Soto Solitario" },
    { id: 31, nombre: "Hugo Mariscal", microGame: 58, macroGame: 50, gameSens: 35, spot: "Aterrizaje Afortunado" },
    { id: 32, nombre: "Isra", microGame: 58, macroGame: 48, gameSens: 35, spot: "Aeródromo Ártico" },
    { id: 33, nombre: "Yoel", microGame: 58, macroGame: 48, gameSens: 35, spot: "Latifundio Letal" },
    { id: 34, nombre: "Diego Coca", microGame: 55, macroGame: 50, gameSens: 35, spot: "Alameda Aullante" },
    { id: 35, nombre: "Gonza Diaz", microGame: 58, macroGame: 45, gameSens: 30, spot: "Lomas Lúgubres" },
    { id: 36, nombre: "Marcos Ortega", microGame: 55, macroGame: 43, gameSens: 30, spot: "Sociedad Sibarita" },
    { id: 37, nombre: "Dani Cano", microGame: 55, macroGame: 43, gameSens: 30, spot: "Carretes Comprometidos" },
    { id: 38, nombre: "Mario L", microGame: 50, macroGame: 43, gameSens: 40, spot: "Balsa Botín" },
    { id: 39, nombre: "Diegopic", microGame: 53, macroGame: 40, gameSens: 25, spot: "Pueblo Tomate" },
    { id: 40, nombre: "Diego", microGame: 53, macroGame: 40, gameSens: 25, spot: "Socavón Soterrado" },
    { id: 41, nombre: "Primo Diego", microGame: 50, macroGame: 38, gameSens: 35, spot: "Pisos Picados" },
    { id: 42, nombre: "Martin", microGame: 50, macroGame: 38, gameSens: 25, spot: "Ciudad Comercio" },
    { id: 43, nombre: "Hugo Martin", microGame: 50, macroGame: 38, gameSens: 25, spot: "Oasis Ostentoso" },
    { id: 44, nombre: "Daviceitor", microGame: 50, macroGame: 38, gameSens: 25, spot: "Parque Placentero" },
    { id: 45, nombre: "Mario M", microGame: 50, macroGame: 38, gameSens: 25, spot: "Señorío de la Sal" },
    { id: 46, nombre: "Samuel Fernandez", microGame: 45, macroGame: 40, gameSens: 25, spot: "Aldehuela Alegre" },
    { id: 47, nombre: "Ivan Fdz", microGame: 38, macroGame: 38, gameSens: 45, spot: "Chiringuito Chatarra" },
    { id: 48, nombre: "Julio", microGame: 48, macroGame: 35, gameSens: 20, spot: "Túneles Tortuosos" },
    { id: 49, nombre: "Raul Trujillo", microGame: 48, macroGame: 35, gameSens: 20, spot: "Ribera Repipi" },
    { id: 50, nombre: "Marcos Cano", microGame: 45, macroGame: 33, gameSens: 20, spot: "Soto Solitario" },
    { id: 51, nombre: "Pablo G", microGame: 45, macroGame: 33, gameSens: 20, spot: "Aterrizaje Afortunado" },
    { id: 52, nombre: "Alejandro Panduro", microGame: 40, macroGame: 28, gameSens: 40, spot: "Aeródromo Ártico" },
    { id: 53, nombre: "Nico 4º", microGame: 45, macroGame: 33, gameSens: 15, spot: "Latifundio Letal" },
    { id: 54, nombre: "Angelobby", microGame: 45, macroGame: 33, gameSens: 15, spot: "Alameda Aullante" },
    { id: 55, nombre: "Ikerivi", microGame: 45, macroGame: 33, gameSens: 15, spot: "Lomas Lúgubres" },
    { id: 56, nombre: "Hugo Pueblo", microGame: 45, macroGame: 33, gameSens: 15, spot: "Sociedad Sibarita" },
    { id: 57, nombre: "David Quesada", microGame: 45, macroGame: 33, gameSens: 15, spot: "Carretes Comprometidos" },
    { id: 58, nombre: "Guille Pueblo", microGame: 43, macroGame: 30, gameSens: 15, spot: "Balsa Botín" },
    { id: 59, nombre: "Samuel 2º", microGame: 43, macroGame: 30, gameSens: 15, spot: "Pueblo Tomate" },
    { id: 60, nombre: "Mario Pueblo", microGame: 38, macroGame: 25, gameSens: 10, spot: "Socavón Soterrado" },
    { id: 61, nombre: "Angel Salas", microGame: 38, macroGame: 25, gameSens: 10, spot: "Pisos Picados" },
    { id: 62, nombre: "Dani (her Ivan)", microGame: 38, macroGame: 25, gameSens: 10, spot: "Ciudad Comercio" },
    { id: 63, nombre: "Leo 4º (ATM)", microGame: 33, macroGame: 20, gameSens: 5, spot: "Oasis Ostentoso" },
    { id: 64, nombre: "Dani Alameda", microGame: 33, macroGame: 20, gameSens: 5, spot: "Parque Placentero" },
    { id: 65, nombre: "Izan", microGame: 33, macroGame: 20, gameSens: 5, spot: "Señorío de la Sal" },
    { id: 66, nombre: "Martin Pro0", microGame: 33, macroGame: 20, gameSens: 5, spot: "Aldehuela Alegre" },
    { id: 67, nombre: "Miguel Arribas", microGame: 30, macroGame: 18, gameSens: 5, spot: "Chiringuito Chatarra" },
    { id: 68, nombre: "Alvaro M", microGame: 30, macroGame: 18, gameSens: 5, spot: "Túneles Tortuosos" },
    { id: 69, nombre: "Roberto", microGame: 30, macroGame: 18, gameSens: 5, spot: "Ribera Repipi" },
    { id: 70, nombre: "Pablo Recas", microGame: 30, macroGame: 18, gameSens: 5, spot: "Soto Solitario" },
    { id: 71, nombre: "Angelo", microGame: 30, macroGame: 18, gameSens: 5, spot: "Aterrizaje Afortunado" },
    { id: 72, nombre: "Marcos Castillo", microGame: 30, macroGame: 18, gameSens: 5, spot: "Aeródromo Ártico" },
    { id: 73, nombre: "Alvaro 4ºB", microGame: 30, macroGame: 18, gameSens: 5, spot: "Parque Placentero" },
    { id: 74, nombre: "Guille 2º", microGame: 30, macroGame: 18, gameSens: 5, spot: "Señorío de la Sal" },
    { id: 75, nombre: "Favio Pueblo", microGame: 28, macroGame: 15, gameSens: 5, spot: "Aldehuela Alegre" },
    { id: 76, nombre: "Diego Reyes", microGame: 28, macroGame: 15, gameSens: 5, spot: "Chiringuito Chatarra" },
    { id: 77, nombre: "Guille", microGame: 25, macroGame: 18, gameSens: 5, spot: "Túneles Tortuosos" },
    { id: 78, nombre: "Mario Deza", microGame: 25, macroGame: 13, gameSens: 5, spot: "Ribera Repipi" },
    { id: 79, nombre: "Marcos Vara", microGame: 25, macroGame: 13, gameSens: 5, spot: "Soto Solitario" },
    { id: 80, nombre: "Carlos Cabezudo", microGame: 25, macroGame: 13, gameSens: 5, spot: "Aterrizaje Afortunado" },
    { id: 81, nombre: "Nico Estrada", microGame: 23, macroGame: 10, gameSens: 5, spot: "Aeródromo Ártico" },
    { id: 82, nombre: "Hugo Muñoz", microGame: 23, macroGame: 10, gameSens: 5, spot: "Latifundio Letal" },
    { id: 83, nombre: "Alvaro L", microGame: 20, macroGame: 8, gameSens: 5, spot: "Alameda Aullante" },
    { id: 84, nombre: "Hugo Velasco", microGame: 20, macroGame: 8, gameSens: 5, spot: "Lomas Lúgubres" },
    { id: 85, nombre: "Ismael", microGame: 20, macroGame: 8, gameSens: 5, spot: "Sociedad Sibarita" },
    { id: 86, nombre: "Alvaro Trujillo", microGame: 20, macroGame: 8, gameSens: 5, spot: "Carretes Comprometidos" },
    { id: 87, nombre: "Roro", microGame: 18, macroGame: 5, gameSens: 5, spot: "Balsa Botín" },
    { id: 88, nombre: "Diego RG", microGame: 18, macroGame: 5, gameSens: 5, spot: "Pueblo Tomate" },
    { id: 89, nombre: "Aaron", microGame: 18, macroGame: 5, gameSens: 5, spot: "Socavón Soterrado" },
    { id: 90, nombre: "Alvaro Vizcaino", microGame: 18, macroGame: 5, gameSens: 5, spot: "Pisos Picados" },
    { id: 91, nombre: "Marcos 5ºC", microGame: 18, macroGame: 5, gameSens: 5, spot: "Ciudad Comercio" },
    { id: 92, nombre: "Victitor", microGame: 18, macroGame: 5, gameSens: 5, spot: "Oasis Ostentoso" },
    { id: 93, nombre: "Diego Marcos", microGame: 15, macroGame: 3, gameSens: 5, spot: "Parque Placentero" },
    { id: 94, nombre: "Mateo Pueblo", microGame: 15, macroGame: 3, gameSens: 5, spot: "Señorío de la Sal" },
    { id: 95, nombre: "Hugo Saiz", microGame: 13, macroGame: 3, gameSens: 5, spot: "Aldehuela Alegre" },
    { id: 96, nombre: "Ivan 3º", microGame: 13, macroGame: 3, gameSens: 5, spot: "Chiringuito Chatarra" },
    { id: 97, nombre: "Noah", microGame: 13, macroGame: 3, gameSens: 5, spot: "Túneles Tortuosos" },
    { id: 98, nombre: "Hector Blazquez", microGame: 10, macroGame: 3, gameSens: 5, spot: "Ribera Repipi" },
    { id: 99, nombre: "David 3º", microGame: 8, macroGame: 3, gameSens: 5, spot: "Soto Solitario" },
    { id: 100, nombre: "Dani Belinchon", microGame: 40, macroGame: 30, gameSens: 25, spot: "Aldehuela Alegre" },
];
*/

/**
 * Global Player entity.
 * Holds persistent stats (id, name, totalStats).
 * Does NOT hold transient match state (alive, kills in match, etc).
 */




