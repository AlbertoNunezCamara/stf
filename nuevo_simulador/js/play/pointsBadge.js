// Insignia de puntuación del HUD: un escudo dorado hexagonal con los puntos dentro (dibujado en SVG).
// Solo pinta: los puntos los calcula PlayView.updatePoints.

// Contorno: hexágono algo irregular en una caja de 100×102, con las esquinas redondeadas
const POINTS = [[23, 8], [79, 6], [96, 49], [78, 94], [22, 93], [4, 47]];
const ROUND = [8, 7, 6, 8, 7, 6];
const CX = 50, CY = 50;

function shield(scale) {
    const pts = POINTS.map(([x, y]) => [CX + (x - CX) * scale, CY + (y - CY) * scale]);
    const toward = (a, b, d) => {
        const k = d / Math.hypot(b[0] - a[0], b[1] - a[1]);
        return `${(a[0] + (b[0] - a[0]) * k).toFixed(2)} ${(a[1] + (b[1] - a[1]) * k).toFixed(2)}`;
    };
    return pts.map((p, i) => {
        const prev = pts[(i + pts.length - 1) % pts.length], next = pts[(i + 1) % pts.length];
        const r = ROUND[i] * scale;
        return `${i ? 'L' : 'M'}${toward(p, prev, r)} Q${p[0].toFixed(2)} ${p[1].toFixed(2)} ${toward(p, next, r)}`;
    }).join(' ') + ' Z';
}

let uid = 0;    // cada vista, sus propios degradados (puede haber dos en la página, una oculta)

export function badgeHtml() {
    const id = 'pb' + (++uid);
    const stops = (list) => list.map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}"${a === undefined ? '' : ` stop-opacity="${a}"`}/>`).join('');
    const grad = (name, list, x2 = 0.35, y2 = 1) => `<linearGradient id="${id}-${name}" x1="0" y1="0" x2="${x2}" y2="${y2}">${stops(list)}</linearGradient>`;
    const url = (name) => `url(#${id}-${name})`;
    return `<svg class="pb" viewBox="0 0 100 102" role="img">
  <defs>
    ${grad('rim', [[0, '#fff3b0'], [0.18, '#f5c63d'], [0.42, '#a86f12'], [0.6, '#e8b32c'], [0.78, '#ffe27a'], [1, '#8a5608']])}
    ${grad('bevel', [[0, '#8f5f0c'], [0.45, '#f7d45c'], [0.55, '#fff1a8'], [1, '#b47b14']], 0.6)}
    ${grad('num', [[0, '#fffbe0'], [0.5, '#ffe793'], [1, '#f0b934']], 0)}
    ${grad('gloss', [[0, '#ffffff', 0.22], [1, '#ffffff', 0]], 0)}
    <radialGradient id="${id}-face" cx="0.5" cy="0.38" r="0.68">${stops([[0, '#7d7a22'], [0.6, '#575414'], [1, '#2f2c07']])}</radialGradient>
    <clipPath id="${id}-clip"><path d="${shield(0.77)}"/></clipPath>
  </defs>
  <path d="${shield(1)}" fill="#2b1a03" stroke="#2b1a03" stroke-width="4" stroke-linejoin="round"/>
  <path d="${shield(0.98)}" fill="${url('rim')}"/>
  <path d="${shield(0.9)}" fill="${url('bevel')}"/>
  <path d="${shield(0.82)}" fill="#4a2f04"/>
  <path d="${shield(0.77)}" fill="${url('face')}"/>
  <g clip-path="${url('clip')}">
    <path d="${shield(0.77)}" fill="none" stroke="#141200" stroke-opacity="0.6" stroke-width="7"/>
    <path d="M0 0 H100 V38 Q50 52 0 38 Z" fill="${url('gloss')}"/>
  </g>
  <g fill="none" stroke-linecap="round">
    <path d="M25 9.5 L55 8.6 M9 45 L19 21" stroke="#fffce6" stroke-width="1.6" stroke-opacity="0.95"/>
    <path d="M83 76 L77 90 M62 91.6 L40 91.4" stroke="#fff0a0" stroke-width="1.1" stroke-opacity="0.7"/>
    <path d="M87 33 l-3 2.5 M12 62 l3.5 1 M68 8.5 l2.5 3 M33 90 l1.5 -2.5 M91 52 l-2.5 .5 M17 77 l2 -1" stroke="#6b4306" stroke-width="1.1" stroke-opacity="0.8"/>
  </g>
  <circle cx="24" cy="12" r="1.8" fill="#fff"/>
  <path class="pb-flash" d="${shield(0.98)}" fill="#fff2a8"/>
  <text class="pb-ruler" x="0" y="0" aria-hidden="true">0</text>
  <g class="pb-num"><text class="pb-value" x="${CX}" y="${CY}" dy="0.36em" text-anchor="middle" fill="${url('num')}">0</text></g>
</svg>`;
}

// Tamaño de letra (en unidades del dibujo): grande con una cifra, algo menor con dos y, a partir de
// ahí, lo que quepa a lo ancho. El ancho se mide con la letra real (regla oculta a 100)
const MAX_SIZE = 56, STEP = 6, MAX_WIDTH = 60;

export function paintBadge(root, value) {
    const svg = root && root.querySelector('.pb');
    if (!svg) return;
    const num = svg.querySelector('.pb-value'), ruler = svg.querySelector('.pb-ruler');
    const text = String(value);
    if (ruler.textContent !== text) ruler.textContent = text;
    const width = ruler.getComputedTextLength();
    if (width > 0) {
        const size = Math.min(MAX_SIZE - STEP * (text.length - 1), MAX_WIDTH * 100 / width).toFixed(1) + 'px';
        if (num.style.fontSize !== size) num.style.fontSize = size;
    }
    if (num.textContent === text && svg.dataset.value === text) return;
    const prev = svg.dataset.value;
    num.textContent = text;
    svg.dataset.value = text;
    svg.setAttribute('aria-label', `${text} puntos`);
    if (prev === undefined) return;       // recién puesta: sin animación
    svg.querySelector('.pb-num').animate(
        [{ transform: 'scale(1)' }, { transform: 'scale(1.3)', offset: 0.3 }, { transform: 'scale(0.92)', offset: 0.6 }, { transform: 'scale(1.05)', offset: 0.8 }, { transform: 'scale(1)' }],
        { duration: 520, easing: 'ease-out' });
    if (+value > +prev) {                 // puntos ganados: destello dorado
        svg.querySelector('.pb-flash').animate([{ opacity: 0 }, { opacity: 0.75, offset: 0.2 }, { opacity: 0 }], { duration: 600, easing: 'ease-out' });
        svg.animate([
            { filter: 'drop-shadow(0 3px 3px rgba(0,0,0,0.55)) drop-shadow(0 0 0 rgba(255,210,70,0))', transform: 'scale(1)' },
            { filter: 'drop-shadow(0 3px 3px rgba(0,0,0,0.55)) drop-shadow(0 0 12px rgba(255,210,70,0.95))', transform: 'scale(1.08)', offset: 0.25 },
            { filter: 'drop-shadow(0 3px 3px rgba(0,0,0,0.55)) drop-shadow(0 0 0 rgba(255,210,70,0))', transform: 'scale(1)' },
        ], { duration: 650, easing: 'ease-out' });
    }
}
