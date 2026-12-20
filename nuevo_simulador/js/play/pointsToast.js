// Aviso de puntos del HUD: insignia con icono y dos franjas (qué ha pasado / cuántos puntos).
// Solo pinta. Salen de uno en uno: el siguiente espera a que se vaya el actual.
// Colores, tamaños y animaciones: variables --pt-* en css/play.css (.ph-ptsfeed).

export const TOAST_MS = 2600;        // lo que dura cada aviso en pantalla, contando entrada y salida

// Iconos de la insignia (en blanco). iconType: 'kill' | 'place' | 'win'
const ICONS = {
    kill: '<circle cx="12" cy="12" r="6.5" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M12 1.5V8M12 16v6.5M1.5 12H8M16 12h6.5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="12" r="1.6"/>',
    place: '<path d="M6 3h12v5a6 6 0 0 1-12 0zM10.5 13.5h3V18h-3zM7 18h10v3H7z"/><path d="M6 5H3v1.5A4 4 0 0 0 7 10.5M18 5h3v1.5a4 4 0 0 1-4 4" fill="none" stroke="currentColor" stroke-width="2"/>',
    win: '<path d="M3 7l5 4 4-7 4 7 5-4-2 11H5zM5 19.5h14V22H5z"/>',
};

const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// { id, label, points, iconType }
export function toastHtml({ id, label, points, iconType = 'kill' }) {
    return `<div class="pt" data-n="${id}" style="--pt-time:${TOAST_MS}ms">
  <div class="pt-badge"><svg viewBox="0 0 24 24" fill="currentColor">${ICONS[iconType] || ICONS.kill}</svg></div>
  <div class="pt-bands">
    <div class="pt-top">${esc(label)}</div>
    <div class="pt-bottom">${points < 0 ? '−' : '+'}${Math.abs(points)} ${Math.abs(points) === 1 ? 'punto' : 'puntos'}</div>
  </div>
</div>`;
}

// Cola: enseña el primero; cuando cumple su tiempo se va y entra el siguiente. Devuelve su HTML
export function toastQueue(queue, now) {
    if (queue[0] && queue[0].shownAt && now - queue[0].shownAt >= TOAST_MS) queue.shift();
    const t = queue[0];
    if (!t) return '';
    if (!t.shownAt) t.shownAt = now;
    return toastHtml(t);
}
