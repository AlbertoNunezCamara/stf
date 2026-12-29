// Nombres e iconos propios del modo Jugar (no son los del simulador ni los de ningún juego real)
import { ITEMS } from '../constants_utils.js';

export const ITEM_NAMES = {
    PICKAXE: 'Piqueta',
    RIFLE: 'Fusil de asalto',
    SHOTGUN: 'Escopeta de corredera',
    PISTOL: 'Pistola Carpetazo',
    MINI_SHIELD: 'Mini escudo',
    BIG_SHIELD: 'Escudo grande',
    MEDKIT: 'Botiquín',
    BANDAGE: 'Vendas',
    CHUG_SPLASH: 'Salpicón saludable',
    SHOCKWAVE: 'Granada de impulso',
    CLOAK: 'Bruma de bolsillo',
};

export const ITEM_ICONS = {
    PICKAXE: '⛏️', RIFLE: '🔫', SHOTGUN: '💥', PISTOL: '🔫', MINI_SHIELD: '🧪', BIG_SHIELD: '🔋',
    MEDKIT: '🩹', BANDAGE: '🩹', CHUG_SPLASH: '⚗️', SHOCKWAVE: '🌀', CLOAK: '🌫️',
};

// Dibujos propios de armas y consumibles (img/items); el pico sigue con su emoji
const ITEM_IMG = {
    RIFLE: 'rifle', SHOTGUN: 'shotgun', PISTOL: 'pistola.webp', MINI_SHIELD: 'mini_shield', BIG_SHIELD: 'big_shield',
    MEDKIT: 'medkit', BANDAGE: 'bandage', CHUG_SPLASH: 'chug_splash', SHOCKWAVE: 'shockwave', CLOAK: 'bruma.svg',
    // Munición (fusil / escopeta) y materiales
    AMMO_RIFLE: 'municion_mediana', AMMO_SHOTGUN: 'cartuchos', wood: 'madera', stone: 'piedra', metal: 'metal',
};
// HTML del icono de un objeto: <img> si tiene dibujo, si no el emoji
export function itemIconHtml(k, cls = 'it-img') {
    const f = ITEM_IMG[k];
    return f ? `<img class="${cls}" src="img/items/${f.includes('.') ? f : f + '.png'}" alt="" draggable="false">` : (ITEM_ICONS[k] || '❔');
}

// Color de rareza de un consumible
export const itemRarity = (key) => RARITY[ITEMS[key] && ITEMS[key].rarity] || RARITY.COMUN;
export const RARITY = {
    COMUN: { name: 'Común', color: '#9ca3af' },
    ESPECIAL: { name: 'Poco común', color: '#22c55e' },
    SUPERESPECIAL: { name: 'Rara', color: '#3b82f6' },
    EPICO: { name: 'Épica', color: '#a855f7' },
    LEGENDARIO: { name: 'Legendaria', color: '#f59e0b' },
};

export const MAT_NAMES = { wood: 'Madera', stone: 'Piedra', metal: 'Acero' };
export const MAT_ICONS = { wood: '🪵', stone: '🪨', metal: '🔩' };
