// Torneo / Carrera online: el invitado ve los menús del anfitrión (solo mirar).
//
// El anfitrión copia su página (lo que se ve: lo oculto no viaja) como HTML una vez por segundo si ha
// cambiado, comprimida con gzip, y el invitado la pinta encima de la suya con las mismas hojas de
// estilo (es la misma index.html). Los botones no hacen nada en el invitado: quien maneja el torneo
// o la carrera es el anfitrión. Los <canvas> (mapas, mapa de calor, vista 3D) viajan como imagen
// webp reducida.

// Lo que nunca se copia: la propia capa de red, la vista jugable del torneo y scripts
const EXCLUDE = '#net-mirror, #net-play, #net-bar, #net-badge, #net-toast, #tp-overlay, #tp-widget, script, noscript, iframe, object, embed';

const hidden = (el) => el.getClientRects().length === 0 && getComputedStyle(el).display !== 'contents';

// Lienzos: como mucho este lado (px) y esta calidad, que es una imagen por segundo
const CANVAS_MAX = 640, CANVAS_Q = 0.6;
let scratch = null;

// Foto de un <canvas> visible (2D o WebGL) como data: URL; null si está vacío o no se puede leer
function canvasShot(c) {
    const w = c.width, h = c.height;
    if (!w || !h) return null;
    const k = Math.min(1, CANVAS_MAX / Math.max(w, h));
    scratch = scratch || document.createElement('canvas');
    scratch.width = Math.max(1, Math.round(w * k));
    scratch.height = Math.max(1, Math.round(h * k));
    const g = scratch.getContext('2d');
    try {
        g.clearRect(0, 0, scratch.width, scratch.height);
        g.drawImage(c, 0, 0, scratch.width, scratch.height);
        return scratch.toDataURL('image/webp', CANVAS_Q);
    } catch (e) { return null; }   // (lienzo con imágenes de otro origen)
}

// Las vistas WebGL (visor 3D) solo tienen la imagen durante el fotograma en que se pintan: se
// copia dentro de requestAnimationFrame, justo después de su bucle (o sin esperar si la pestaña
// está en segundo plano y no hay fotogramas)
const nextFrame = () => new Promise(res => {
    let done = false;
    const go = () => { if (!done) { done = true; res(); } };
    requestAnimationFrame(go);
    setTimeout(go, 250);
});

// HTML de lo que se ve ahora en la página (con los valores actuales de los formularios)
export async function captureUI() {
    if (document.querySelector('canvas')) await nextFrame();
    const body = document.body;
    const clone = body.cloneNode(true);
    const drop = [];
    const swap = [];
    const scroll = {};
    // Recorre a la vez el original y la copia (son iguales hasta que se quite algo)
    const walk = (o, c) => {
        const oc = o.children, cc = c.children;
        for (let i = 0; i < oc.length && i < cc.length; i++) {
            const a = oc[i], b = cc[i];
            if (a.matches(EXCLUDE) || hidden(a)) { drop.push(b); continue; }
            const tag = a.tagName;
            if (tag === 'CANVAS') {
                const src = canvasShot(a);
                if (!src) { drop.push(b); continue; }
                const img = document.createElement('img');
                for (const at of ['id', 'class', 'style']) if (a.hasAttribute(at)) img.setAttribute(at, a.getAttribute(at));
                img.setAttribute('width', a.width);
                img.setAttribute('height', a.height);
                img.style.objectFit = 'contain';
                // Sin tamaño propio en CSS, el que tiene ahora en pantalla
                if (!a.style.width && !a.style.height) { const r = a.getBoundingClientRect(); img.style.width = r.width + 'px'; img.style.height = r.height + 'px'; }
                img.src = src;
                swap.push([b, img]);
                continue;
            }
            if (tag === 'INPUT') {
                if (a.type === 'checkbox' || a.type === 'radio') b.toggleAttribute('checked', a.checked);
                else if (a.type !== 'password' && a.type !== 'file') b.setAttribute('value', a.value);
            } else if (tag === 'SELECT') {
                [...b.options].forEach((op, k) => op.toggleAttribute('selected', k === a.selectedIndex));
            } else if (tag === 'TEXTAREA') b.textContent = a.value;
            if (a.id && (a.scrollTop > 0 || a.scrollLeft > 0)) scroll[a.id] = [a.scrollTop, a.scrollLeft];
            walk(a, b);
        }
    };
    walk(body, clone);
    for (const n of drop) n.remove();
    for (const [n, img] of swap) n.replaceWith(img);
    return {
        html: clone.innerHTML,
        meta: { theme: body.dataset.theme || '', bodyClass: body.className, scroll, y: window.scrollY },
    };
}

// gzip + base64 (el HTML de un torneo ocupa 10 veces menos); sin CompressionStream, tal cual
export async function pack(html) {
    if (typeof CompressionStream === 'undefined') return { raw: html };
    const buf = await new Response(new Blob([html]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return { z: btoa(bin) };
}

export async function unpack(p) {
    if (p.raw != null) return p.raw;
    const bin = atob(p.z);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}

// Pinta la página del anfitrión en el contenedor (sin scripts ni manejadores: solo mirar)
export function showUI(container, html, meta = {}) {
    const t = document.createElement('template');
    t.innerHTML = html;
    t.content.querySelectorAll('script, iframe, object, embed').forEach(n => n.remove());
    for (const el of t.content.querySelectorAll('*')) {
        for (const a of [...el.attributes]) {
            if (/^on/i.test(a.name) || ((a.name === 'href' || a.name === 'src' || a.name === 'action') && /^\s*javascript:/i.test(a.value))) el.removeAttribute(a.name);
        }
        if (el.id) el.dataset.netId = el.id;
    }
    const keepY = container.scrollTop;
    container.replaceChildren(t.content);
    container.scrollTop = keepY;
    if (meta.theme) document.body.dataset.theme = meta.theme;
    for (const [id, [top, left]] of Object.entries(meta.scroll || {})) {
        const el = container.querySelector(`[data-net-id="${CSS.escape(id)}"]`);
        if (el) { el.scrollTop = top; el.scrollLeft = left; }
    }
}

// Solo mirar: ningún clic, envío de formulario o tecla llega a la copia
export function makeReadOnly(container) {
    const stop = (e) => {
        if (e.target.closest && e.target.closest('.net-allow')) return;
        e.preventDefault();
        e.stopPropagation();
    };
    for (const ev of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'submit', 'change', 'input', 'keydown', 'contextmenu', 'dragstart']) {
        container.addEventListener(ev, stop, true);
    }
}
