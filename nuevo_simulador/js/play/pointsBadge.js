// Insignia de puntuación del HUD: la imagen del escudo (img/insignia_puntos.webp) con los puntos
// dentro, en Lilita One (se carga al principio de css/play.css).
// Solo pinta: los puntos los calcula PlayView.updatePoints.

const FONT = '100px "Lilita One"';
const CAP = 70;       // alto de una cifra con la letra a 100

// Medidas en los puntos de la imagen recortada (860×923); CX, CY = centro del interior verde
const CX = 430, CY = 448;
const MAX_HEIGHT = 400, STEP = 50, MAX_WIDTH = 470;   // alto con 1 cifra, lo que baja por cifra y ancho tope

let uid = 0;    // cada vista, su degradado (puede haber dos en la página, una oculta)

export function badgeHtml() {
    const id = 'pb' + (++uid);
    return `<svg class="pb" viewBox="0 0 860 923" role="img" data-grad="${id}">
  <defs>
    <linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="-35" x2="0" y2="35">
      <stop offset="0" stop-color="#fffadc"/><stop offset="0.45" stop-color="#ffe58a"/><stop offset="1" stop-color="#eeb53a"/>
    </linearGradient>
  </defs>
  <image href="img/insignia_puntos.webp" width="860" height="923"/>
  <g class="pb-num"><g class="pb-value"></g></g>
</svg>`;
}

// Las cifras: sombra, contorno y canto (relieve) debajo, y encima la cara dorada con un filo claro
function draw(text, grad) {
    const t = (attrs) => `<text y="${CAP / 2}" text-anchor="middle" ${attrs}>${text}</text>`;
    const edge = 'fill="#2e1e02" stroke="#2e1e02" stroke-width="12" stroke-linejoin="round"';
    return t('fill="#1c1200" opacity="0.45" transform="translate(0 13)"')
        + t(edge) + t(`${edge} transform="translate(0 7)"`)
        + t('fill="#9a6b12" transform="translate(0 6)"')
        + t('fill="#fffdf0" transform="translate(0 -1.2)"')
        + t(`fill="url(#${grad})" transform="translate(0 0.8)"`);
}

export function paintBadge(root, value) {
    const svg = root && root.querySelector('.pb');
    if (!svg) return;
    const text = String(Math.max(0, Math.round(Number(value) || 0)));
    const prev = svg.dataset.value;
    const loaded = !!(document.fonts && document.fonts.check(FONT));
    if (prev === text && svg.dataset.font === String(loaded)) return;
    const num = svg.querySelector('.pb-value');
    num.innerHTML = draw(text, svg.dataset.grad);
    const width = num.querySelector('text').getComputedTextLength();
    if (!width) return;                   // aún oculta: se mide en el próximo repintado
    // Grande con una cifra, algo menor con cada una que se añade y nunca más ancho que el hueco
    const k = Math.min(Math.max(100, MAX_HEIGHT - STEP * (text.length - 1)) / CAP, MAX_WIDTH / width);
    num.style.transform = `translate(${CX}px, ${CY}px) scale(${k.toFixed(3)})`;
    svg.dataset.value = text;
    svg.dataset.font = String(loaded);
    svg.setAttribute('aria-label', `${text} puntos`);
    if (prev === text) return;            // solo se ha reajustado al llegar la letra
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
