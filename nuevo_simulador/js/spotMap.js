// Mapa de spots: el mismo dibujo en el torneo, en el tablón de la Carrera, en el creador de dúos y al marcar los
// spots de tu dúo. Cada spot sale con la forma de su área en mundo.json (config.areas) y los dos de un dúo, unidos.
import { CITY_AREAS } from './constants_utils.js';
import { areaOf as flatArea, inPoly, applyAreaEdits } from './townAreas.js';
import { loadWorldEdits } from './WorldEdits.js';
import { drawMap, liftAt, mapImageReady } from './mapImage.js';
import { centerOf as flatCenter, closest, neighborsOf, canPair, cleanPick, isSpot, spotsText } from './spotPairs.js';

// Las áreas las pone el mundo 3D al generarse, que tarda: aquí se leen antes, para que los mapas no salgan con los
// rectángulos de serie
const areasReady = loadWorldEdits().then(e => {
    if (e?.config?.areas && !Object.values(CITY_AREAS).some(a => a.poly)) applyAreaEdits(e.config.areas);
}).catch(() => { });
export const mapReady = Promise.all([areasReady, mapImageReady]);
// El mapa está inclinado: cada área sube entera lo que sube el terreno en su centro
const centerOf = (n) => { const c = flatCenter(n); return { x: c.x, y: c.y - liftAt(c.x, c.y) }; };
const areaOf = (n) => { const c = flatCenter(n), d = liftAt(c.x, c.y); return flatArea(n).map(([x, y]) => [x, y - d]); };

const names = () => Object.keys(CITY_AREAS).filter(isSpot);

// ---------- Dibujo ----------
function hull(pts) {
    const P = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const half = (L) => { const h = []; for (const p of L) { while (h.length > 1 && cross(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
    return half(P).concat(half(P.reverse()));
}
// Franja que une dos áreas por los lados que se miran
function bridge(A, B) {
    const c = closest(A, B), r = c.d + 2, out = [];
    const near = (P, q) => { for (let i = 0; i < P.length; i++) for (let k = 0; k < 24; k++) { const a = P[i], b = P[(i + 1) % P.length], p = [a[0] + (b[0] - a[0]) * k / 24, a[1] + (b[1] - a[1]) * k / 24]; if (Math.hypot(p[0] - q[0], p[1] - q[1]) <= r) out.push(p); } };
    near(A, c.b); near(B, c.a);
    out.push(c.a, c.b);
    return { poly: hull(out), mid: { x: (c.a[0] + c.b[0]) / 2, y: (c.a[1] + c.b[1]) / 2 } };
}
const tmp = document.createElement('canvas');
// Varias áreas como una sola, con un único contorno
// (holes: áreas que se dejan sin rellenar, porque llevan otro color)
function paint(ctx, u, polys, fill, stroke, lw, holes = []) {
    tmp.width = ctx.canvas.width; tmp.height = ctx.canvas.height;
    const t = tmp.getContext('2d'), k = ctx.getTransform().a;
    const each = (fn, list = polys) => list.forEach(P => { t.beginPath(); P.forEach(([x, y], i) => t[i ? 'lineTo' : 'moveTo'](x * u * k, y * u * k)); t.closePath(); fn(); });
    const blit = () => { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(tmp, 0, 0); ctx.restore(); };
    t.lineJoin = 'round'; t.fillStyle = '#000';
    each(() => t.fill());
    t.globalCompositeOperation = 'source-in'; t.fillStyle = fill; t.fillRect(0, 0, tmp.width, tmp.height);
    t.globalCompositeOperation = 'destination-out'; t.fillStyle = '#000'; each(() => t.fill(), holes);
    blit();
    t.globalCompositeOperation = 'source-over'; t.clearRect(0, 0, tmp.width, tmp.height);
    t.lineWidth = lw * 2 * k; t.strokeStyle = '#000';
    each(() => t.stroke());
    t.globalCompositeOperation = 'destination-out'; t.fillStyle = '#000';
    each(() => t.fill());
    t.globalCompositeOperation = 'source-in'; t.fillStyle = stroke; t.fillRect(0, 0, tmp.width, tmp.height);
    blit();
}
const C = {
    free: ['rgba(255,255,255,0.2)', 'rgba(255,255,255,0.5)'], one: ['rgba(250,204,21,0.45)', 'rgba(250,204,21,0.95)'],
    many: ['rgba(239,68,68,0.52)', 'rgba(239,68,68,0.95)'], near: ['rgba(52,211,153,0.4)', '#34d399'], mine: ['rgba(139,92,246,0.6)', '#c4b5fd'],
};

// units: [{ label, spot, spot2, me }] · pick: elección que se está marcando ({ spot, spot2 }) y near: vecinos que se pueden unir
export function drawSpotMap(canvas, units, { pick = null, near = null } = {}) {
    const size = Math.max(240, Math.round(canvas.offsetWidth || 700)), dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = canvas.height = Math.round(size * dpr);
    const ctx = canvas.getContext('2d'), u = size / 100;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!drawMap(ctx, 0, 0, size)) { ctx.fillStyle = '#0c1220'; ctx.fillRect(0, 0, size, size); }
    ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.fillRect(0, 0, size, size);

    const list = units.filter(x => isSpot(x.spot)).map(x => ({ ...x, spot2: canPair(x.spot, x.spot2) ? x.spot2 : null }));
    const at = {};
    list.forEach(x => [x.spot, x.spot2].forEach(s => { if (s) (at[s] ||= []).push(x); }));
    const count = (s) => (at[s] || []).length;
    const joined = (a, b) => [areaOf(a), areaOf(b), bridge(areaOf(a), areaOf(b)).poly];

    for (const n of names()) if (!count(n)) paint(ctx, u, [areaOf(n)], ...(near?.includes(n) ? C.near : C.free), near?.includes(n) ? 2 : 1);
    for (const x of list) if (x.spot2) paint(ctx, u, joined(x.spot, x.spot2), ...C.one, 2, [x.spot, x.spot2].filter(s => count(s) > 1).map(areaOf));
    for (const n of names()) {
        const k = count(n);
        if (k > 1) paint(ctx, u, [areaOf(n)], ...C.many, 2);
        else if (k === 1 && !at[n][0].spot2) paint(ctx, u, [areaOf(n)], ...C.one, 2);
        if (k && near?.includes(n)) paint(ctx, u, [areaOf(n)], 'rgba(0,0,0,0)', C.near[1], 2.5);
    }
    if (pick?.spot) paint(ctx, u, pick.spot2 ? joined(pick.spot, pick.spot2) : [areaOf(pick.spot)], ...C.mine, 3);

    // Nombres de los spots (debajo de su área) y, encima, los de quien cae en ellos
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
    const used = [];   // (sitio que ya ocupa cada texto, para que los nombres no se tapen)
    const text = (s, x, y, font, color, h, move) => {
        ctx.font = font;
        const half = ctx.measureText(s).width / 2 + 3;
        x = Math.min(size - half, Math.max(half, x));
        if (move) {
            const free = (v) => v > h && v < size - h && used.every(r => Math.abs(r.x - x) > r.half + half - 4 || Math.abs(r.y - v) > (r.h + h) / 2);
            const d = [0, 4, 8, 12, 16, 20, 24].flatMap(k => [-k, k]).find(k => free(y + k));
            y += d || 0;
        }
        used.push({ x, y, half, h });
        ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,0.75)'; ctx.strokeText(s, x, y);
        ctx.fillStyle = color; ctx.fillText(s, x, y);
    };
    const fs = Math.max(8, Math.min(12, u * 1.05)), small = Math.max(7, fs - 2);
    for (const n of names()) {
        const P = areaOf(n), c = centerOf(n), busy = count(n) || pick?.spot === n || pick?.spot2 === n || near?.includes(n);
        text(n, c.x * u, Math.min(size - small, Math.max(...P.map(p => p[1])) * u - small * 0.8), `600 ${small}px 'Outfit', 'Inter', sans-serif`, busy ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.55)', small);
    }
    const groups = new Map();
    for (const x of list) {
        // Con dos spots, el nombre va en medio; si uno está disputado, en el que es solo suyo
        const own = x.spot2 ? [x.spot, x.spot2].filter(s => count(s) === 1) : [x.spot];
        const key = own.length === 1 ? own[0] : [x.spot, x.spot2].sort().join('|');
        if (!groups.has(key)) groups.set(key, { c: own.length === 1 ? centerOf(own[0]) : bridge(areaOf(x.spot), areaOf(x.spot2)).mid, list: [] });
        groups.get(key).list.push(x);
    }
    for (const g of groups.values()) g.list.forEach((x, i) => {
        const shared = count(x.spot) > 1 || (x.spot2 && count(x.spot2) > 1);
        text(x.label, g.c.x * u, g.c.y * u + (i - (g.list.length - 1) / 2) * (fs + 2), `bold ${fs}px 'Outfit', 'Inter', sans-serif`, x.me ? '#c4b5fd' : shared ? '#fca5a5' : '#fef08a', fs, true);
    });
}

export function spotAt(canvas, e) {
    const r = canvas.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 100, y = (e.clientY - r.top) / r.height * 100;
    return names().find(n => inPoly(areaOf(n), x, y)) || null;
}

// ---------- Elegir uno o dos spots en el mapa ----------
// Devuelve { spot, spot2 } al guardar, o null si se cierra. allow2 = false: aquí solo vale uno
export function pickSpots({ title = 'Spots del dúo', spot = null, spot2 = null, units = [], allow2 = true, note = '' } = {}) {
    document.getElementById('spot-pick')?._close(null);
    const box = document.createElement('div');
    box.id = 'spot-pick';
    box.className = 'spot-pick';
    box.innerHTML = `<div class="spot-pick-card" role="dialog" aria-modal="true">
        <header><h3><i class="fas fa-map-location-dot"></i> <span></span></h3><button type="button" class="menu-modal-close" data-x aria-label="Cerrar">&times;</button></header>
        <p class="spot-pick-msg"></p>
        <canvas></canvas>
        <footer><small></small><button type="button" class="spot-pick-btn" data-x>Cancelar</button><button type="button" class="spot-pick-btn main" data-ok>Guardar</button></footer></div>`;
    box.querySelector('h3 span').textContent = title;
    box.querySelector('footer small').textContent = note;
    document.body.appendChild(box);
    const canvas = box.querySelector('canvas'), msg = box.querySelector('.spot-pick-msg'), ok = box.querySelector('[data-ok]');
    let pick = cleanPick({ spot, spot2: allow2 ? spot2 : null }) || { spot: null, spot2: null };
    const draw = () => {
        const near = allow2 && pick.spot && !pick.spot2 ? neighborsOf(pick.spot) : null;
        drawSpotMap(canvas, units, { pick, near });
        ok.disabled = !pick.spot;
        msg.innerHTML = !pick.spot ? 'Pulsa el spot principal en el mapa.'
            : pick.spot2 ? `<b>${spotsText(pick.spot, pick.spot2)}</b>. Pulsa uno para quitarlo.`
            : `<b>${pick.spot}</b>.${allow2 ? (near.length ? ' Pulsa uno de los verdes para unirlo, o guarda así.' : ' No tiene ningún spot pegado.') : ''}`;
    };
    canvas.addEventListener('click', (e) => {
        const s = spotAt(canvas, e);
        if (!s) return;
        if (s === pick.spot) pick = { spot: pick.spot2, spot2: null };
        else if (s === pick.spot2) pick = { spot: pick.spot, spot2: null };
        else if (allow2 && pick.spot && canPair(pick.spot, s)) pick = { spot: pick.spot, spot2: s };
        else pick = { spot: s, spot2: null };
        draw();
    });
    mapReady.then(() => { if (box.isConnected) requestAnimationFrame(draw); });
    return new Promise(done => {
        const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); box._close(null); } };
        box._close = (v) => { document.removeEventListener('keydown', key, true); box.remove(); done(v); };
        document.addEventListener('keydown', key, true);
        box.addEventListener('click', (e) => {
            if (e.target === box || e.target.closest('[data-x]')) box._close(null);
            else if (e.target.closest('[data-ok]') && pick.spot) box._close({ ...pick });
        });
    });
}

// ---------- Spots de dúo del jugador en los torneos sueltos ----------
const KEY = 'stf_play_duospots';
export function loadPick() { try { return cleanPick(JSON.parse(localStorage.getItem(KEY))); } catch (e) { return null; } }
export function savePick(p) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch (e) { /* sin almacenamiento */ } }
// Botón del menú («Participar yo» y ONLINE): deja la elección hecha antes de empezar
export function wirePickButton(btn) {
    if (!btn) return;
    const paint = () => { const p = loadPick(); btn.innerHTML = `<i class="fas fa-map-location-dot"></i> Dúos: ${p ? spotsText(p.spot, p.spot2) : 'elegir spots en el mapa'}`; };
    btn.addEventListener('click', async (e) => {
        e.preventDefault();
        const p = await pickSpots({ title: 'Spots de tu dúo', ...(loadPick() || {}), note: 'El segundo solo cuenta en lobbies cerrados (finales).' });
        if (!p) return;
        savePick(p);
        window.__netDuoPicked?.(p);
        document.dispatchEvent(new Event('stf-duo-pick'));
    });
    document.addEventListener('stf-duo-pick', paint);
    mapReady.then(paint);
    paint();
}
