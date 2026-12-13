// Áreas de las ciudades editables (editor de mundo › Ajustes › Áreas; mundo.json: config.areas).
//   config.areas: { "Nombre": [[x, y], ...] }   (polígono en unidades de mapa 0–100)
// Sin polígono, el área es el rectángulo de siempre (SPOT_COORDS + CITY_AREAS w/h). Con polígono,
// isWithinSpotArea (constants_utils.js) lo usa: botín de la IA, cofres del editor, spots…
import { CITY_AREAS, SPOT_COORDS } from './constants_utils.js';

// Rectángulo de serie de una ciudad, como polígono
export function defaultArea(name) {
    const c = SPOT_COORDS[name], a = CITY_AREAS[name];
    if (!c || !a) return null;
    if (a.radius) return Array.from({ length: 10 }, (_, i) => { const t = i / 10 * Math.PI * 2; return [+(c.x + Math.cos(t) * a.radius).toFixed(2), +(c.y + Math.sin(t) * a.radius).toFixed(2)]; });
    const hw = (a.w || 6) / 2, hh = (a.h || 6) / 2;
    return [[c.x - hw, c.y - hh], [c.x + hw, c.y - hh], [c.x + hw, c.y + hh], [c.x - hw, c.y + hh]];
}
export const areaOf = (name) => CITY_AREAS[name]?.poly || defaultArea(name);

export function applyAreaEdits(areas) {
    for (const a of Object.values(CITY_AREAS)) delete a.poly;
    if (!areas) return;
    for (const [name, nodes] of Object.entries(areas)) {
        if (CITY_AREAS[name] && Array.isArray(nodes) && nodes.length >= 3) CITY_AREAS[name].poly = nodes.map(n => [+n[0], +n[1]]);
    }
}

export function inPoly(nodes, x, y) {
    let inside = false;
    for (let i = 0, j = nodes.length - 1; i < nodes.length; j = i++) {
        const [xi, yi] = nodes[i], [xj, yj] = nodes[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
}
