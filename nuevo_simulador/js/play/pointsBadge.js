// Insignia de puntuación del HUD: la imagen del escudo (img/insignia_puntos.webp) con los puntos
// dentro. Los números son formas propias (gruesas y compactas, de videojuego), no una tipografía.
// Solo pinta: los puntos los calcula PlayView.updatePoints.

// Cada cifra en una caja de 100 de alto: [ancho, contorno y huecos]
const GLYPHS = {
    0: [62, 'M15 0H47L62 15V85L47 100H15L0 85V15Z M27 23L25 25V75L27 77H35L37 75V25L35 23Z'],
    1: [46, 'M18 0H46V100H19V31L0 38V15Z'],
    2: [62, 'M0 15L15 0H47L62 15V43L34 76H62V100H0V74L36 34V24L34 22H27L25 24V36H0Z'],
    3: [62, 'M0 15L15 0H47L62 15V39L52 49L62 59V85L47 100H15L0 85V65H25V76L27 78H35L37 76V62L35 60H18V39H35L37 37V24L35 22H27L25 24V35H0Z'],
    4: [66, 'M31 0H58V59H66V80H58V100H32V80H0V60Z M32 32L18 59H32Z'],
    5: [62, 'M3 0H59V23H27V37H47L62 52V85L47 100H15L0 85V65H25V76L27 78H35L37 76V61L35 59H2Z'],
    6: [62, 'M15 0H47L62 15V33H37V24L35 22H27L25 24V39H47L62 54V85L47 100H15L0 85V15Z M27 59L25 61V76L27 78H35L37 76V61L35 59Z'],
    7: [62, 'M0 0H62V23L40 100H12L35 23H0Z'],
    8: [62, 'M15 0H47L62 15V39L52 49L62 59V85L47 100H15L0 85V59L10 49L0 39V15Z M27 21L25 23V37L27 39H35L37 37V23L35 21Z M27 60L25 62V76L27 78H35L37 76V62L35 60Z'],
    9: [62, 'M47 100H15L0 85V67H25V76L27 78H35L37 76V61H15L0 46V15L15 0H47L62 15V85Z M27 22L25 24V39L27 41H35L37 39V24L35 22Z'],
};
const GAP = 6;

// Medidas en los puntos de la imagen recortada (860×923); CX, CY = centro del interior verde
const CX = 430, CY = 448;
const MAX_HEIGHT = 400, STEP = 50, MAX_WIDTH = 470;   // alto con 1 cifra, lo que baja por cifra y ancho tope

let uid = 0;    // cada vista, su degradado (puede haber dos en la página, una oculta)

export function badgeHtml() {
    const id = 'pb' + (++uid);
    return `<svg class="pb" viewBox="0 0 860 923" role="img" data-grad="${id}">
  <defs>
    <linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="100">
      <stop offset="0" stop-color="#fffadc"/><stop offset="0.45" stop-color="#ffe58a"/><stop offset="1" stop-color="#eeb53a"/>
    </linearGradient>
  </defs>
  <image href="img/insignia_puntos.webp" width="860" height="923"/>
  <g class="pb-num"><g class="pb-value"></g></g>
</svg>`;
}

// Las cifras: sombra y canto (relieve) debajo, y encima la cara dorada con un filo claro
function draw(text, grad) {
    let x = 0;
    const d = [...text].map(c => {
        const g = GLYPHS[c] || GLYPHS[0], at = x;
        x += g[0] + GAP;
        return `<path transform="translate(${at} 0)" d="${g[1]}" fill-rule="evenodd"/>`;
    }).join('');
    const width = x - GAP;
    const html = `<g transform="translate(${-width / 2} -50)">
  <g fill="#1c1200" opacity="0.45" transform="translate(0 13)">${d}</g>
  <g fill="#2e1e02" stroke="#2e1e02" stroke-width="11" stroke-linejoin="round">${d}</g>
  <g fill="#2e1e02" stroke="#2e1e02" stroke-width="11" stroke-linejoin="round" transform="translate(0 7)">${d}</g>
  <g fill="#9a6b12" transform="translate(0 6)">${d}</g>
  <g fill="#fffdf0" transform="translate(0 -1.2)">${d}</g>
  <g fill="url(#${grad})" transform="translate(0 0.8)">${d}</g>
</g>`;
    return { html, width };
}

export function paintBadge(root, value) {
    const svg = root && root.querySelector('.pb');
    if (!svg) return;
    const text = String(Math.max(0, Math.round(Number(value) || 0)));
    const prev = svg.dataset.value;
    if (prev === text) return;
    const num = svg.querySelector('.pb-value');
    const { html, width } = draw(text, svg.dataset.grad);
    num.innerHTML = html;
    // Grande con una cifra, algo menor con cada una que se añade y nunca más ancho que el hueco
    const k = Math.min(Math.max(0, MAX_HEIGHT - STEP * (text.length - 1)) / 100 || Infinity, MAX_WIDTH / width);
    num.style.transform = `translate(${CX}px, ${CY}px) scale(${k.toFixed(3)})`;
    svg.dataset.value = text;
    svg.setAttribute('aria-label', `${text} puntos`);
    if (prev === undefined) return;       // recién puesta: sin animación
    svg.querySelector('.pb-num').animate(
        [{ transform: 'scale(1)' }, { transform: 'scale(1.3)', offset: 0.3 }, { transform: 'scale(0.92)', offset: 0.6 }, { transform: 'scale(1.05)', offset: 0.8 }, { transform: 'scale(1)' }],
        { duration: 520, easing: 'ease-out' });
    if (+text > +prev) {                  // puntos ganados: destello dorado
        const rest = 'drop-shadow(0 3px 3px rgba(0,0,0,0.55)) brightness(1) drop-shadow(0 0 0 rgba(255,210,70,0))';
        svg.animate([
            { filter: rest, transform: 'scale(1)' },
            { filter: 'drop-shadow(0 3px 3px rgba(0,0,0,0.55)) brightness(1.35) drop-shadow(0 0 12px rgba(255,210,70,0.95))', transform: 'scale(1.08)', offset: 0.25 },
            { filter: rest, transform: 'scale(1)' },
        ], { duration: 650, easing: 'ease-out' });
    }
}
