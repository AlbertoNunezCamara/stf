// La imagen del mapa en 2D, la misma en todos los sitios: Jugar (mapa y minimapa), partida del torneo y de la Carrera,
// mapa de calor, spots y editor. Es una foto del mundo 3D desde arriba y algo inclinada (MapShot3D.js), guardada en
// data/mapa.webp. Como lo alto sube en la foto, data/mapa_alturas.json dice cuánto, para que lo que se pinta encima
// (jugadores, cofres, áreas…) suba igual. El editor rehace los dos archivos al publicar el mundo.
export const MAP_LIFT = 0.06;   // unidades de mapa que sube cada metro de altura
export const MAP_TOP = 6;       // unidades de margen al norte, para lo alto que queda pegado al borde
const GRID = 201, HALF_M = 2;   // rejilla de alturas: cada 0,5 unidades, en medios metros

const img = new Image();
let heights = null;
const imgReady = new Promise(r => { img.onload = r; img.onerror = () => { console.warn('Falta data/mapa.webp (la foto del mapa)'); r(); }; });
img.src = 'data/mapa.webp';
const heightsReady = fetch('data/mapa_alturas.json').then(r => r.ok ? r.json() : null).then(j => {
    if (j?.n === GRID) heights = Uint8Array.from(atob(j.h), c => c.charCodeAt(0));
}).catch(() => console.warn('Falta data/mapa_alturas.json: el mapa se pinta sin alturas'));
export const mapImageReady = Promise.all([imgReady, heightsReady]);

// La foto (con su margen MAP_TOP al norte), o null si aún no ha cargado
export const mapPhoto = () => img.naturalWidth ? img : null;

// Pinta el mapa entero (100 × 100 unidades) en un cuadrado. false si la foto aún no está
export function drawMap(ctx, x, y, w, h = w, photo = mapPhoto()) {
    if (!photo) return false;
    const pw = photo.naturalWidth || photo.width, ph = photo.naturalHeight || photo.height;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(photo, 0, ph - pw, pw, pw, x, y, w, h);
    return true;
}

// Cuánto sube en la foto un punto del suelo (unidades)
export function liftAt(x, y) {
    if (!heights || !(x >= 0 && y >= 0 && x <= 100 && y <= 100)) return 0;
    const fx = x * 2, fy = y * 2, i = Math.min(GRID - 2, fx | 0), j = Math.min(GRID - 2, fy | 0), u = fx - i, v = fy - j, k = j * GRID + i;
    const h = (heights[k] * (1 - u) + heights[k + 1] * u) * (1 - v) + (heights[k + GRID] * (1 - u) + heights[k + GRID + 1] * u) * v;
    return h / HALF_M * MAP_LIFT;
}

// Contenido de data/mapa_alturas.json a partir de la altura (m) de cada punto
export function encodeHeights(heightAt) {
    let s = '';
    for (let j = 0; j < GRID; j++) for (let i = 0; i < GRID; i++) s += String.fromCharCode(Math.max(0, Math.min(255, Math.round(heightAt(i / 2, j / 2) * HALF_M))));
    return JSON.stringify({ n: GRID, h: btoa(s) });
}
