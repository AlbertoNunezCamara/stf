// Elegir tu skin (y su estilo), tu pico y tu ala delta. La ventana se abre desde la tarjeta "Participar yo", el
// recuadro del torneo y la pausa del modo Jugar: openLook(). Lo guarda SkinStore.js y se aplica al momento,
// también en la partida en curso. Los bots llevan siempre el pico y el ala de su skin.
import * as S from './SkinStore.js';

const esc = (s) => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SMALL = { w: 96, h: 112 }, BIG = { w: 150, h: 180 };
const KINDS = {
    skin: { list: S.skinChoices, cur: S.chosenSkin, pick: S.chooseSkin, thumb: S.skinThumb, note: 'Elige tu skin. El pico y el ala delta los eliges aparte: cualquiera con cualquier skin.' },
    pick: { list: S.pickChoices, cur: S.chosenPick, pick: S.choosePick, thumb: S.pickThumb, note: 'Elige tu pico. «El de mi skin» cambia contigo si cambias de skin o de estilo.' },
    glider: { list: S.gliderChoices, cur: S.chosenGlider, pick: S.chooseGlider, thumb: S.gliderThumb, note: 'Elige tu ala delta o paraguas para la caída.' },
};
const thumbOf = (kind, id, size) => KINDS[kind].thumb(id, size).catch(() => '');
const nameOf = async (kind, id) => {
    const x = (await KINDS[kind].list()).find(q => q.id === id || q.styles?.some(e => e.id === id));
    if (!x) return id;
    return x.id === id ? x.name : `${x.name} · ${x.styles.find(e => e.id === id).name}`;
};

function addStyle() {
    if (document.getElementById('look-style')) return;
    const st = document.createElement('style');
    st.id = 'look-style';
    st.textContent = `
.look-btn { display:flex; align-items:center; gap:8px; padding:4px 10px 4px 4px; border-radius:10px; border:1px solid rgba(148,163,184,0.4); background:rgba(15,23,42,0.6); color:inherit; cursor:pointer; font:inherit; }
.look-btn:hover { border-color:#f97316; }
.look-thumbs { display:flex; }
.look-thumbs img { width:38px; height:44px; object-fit:contain; border-radius:6px; background:rgba(255,255,255,0.05); }
.look-thumbs img + img { margin-left:-6px; }
.look-txt { display:flex; flex-direction:column; line-height:1.15; text-align:left; max-width:130px; }
.look-txt b, .look-txt small { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.look-txt small { opacity:0.75; font-size:0.75rem; }
.look-modal { position:fixed; inset:0; z-index:10050; display:flex; align-items:center; justify-content:center; background:rgba(2,6,23,0.72); padding:16px; }
.look-box { width:min(860px,100%); max-height:88vh; display:flex; flex-direction:column; border-radius:16px; border:1px solid rgba(139,92,246,0.45); background:#0f172a; color:#e2e8f0; box-shadow:0 20px 60px rgba(0,0,0,0.5); }
.look-head { display:flex; align-items:center; gap:10px; padding:14px 18px; border-bottom:1px solid rgba(148,163,184,0.2); }
.look-head h3 { margin:0; flex:1; font-size:1.1rem; }
.look-tab { padding:7px 14px; border-radius:8px; border:1px solid rgba(148,163,184,0.35); background:transparent; color:inherit; cursor:pointer; font:inherit; }
.look-tab.on { background:#8b5cf6; border-color:#8b5cf6; color:#fff; }
.look-close { background:none; border:none; color:inherit; font-size:1.5rem; cursor:pointer; padding:0 4px; }
.look-note { padding:8px 18px 0; font-size:0.82rem; opacity:0.75; }
.look-grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(130px,1fr)); gap:10px; padding:14px 18px 18px; overflow:auto; }
.look-item { display:flex; flex-direction:column; align-items:center; gap:6px; padding:8px; border-radius:12px; border:2px solid rgba(148,163,184,0.2); background:rgba(30,41,59,0.6); color:inherit; cursor:pointer; font:inherit; }
.look-item:hover { border-color:rgba(249,115,22,0.7); }
.look-item.on { border-color:#f97316; background:rgba(249,115,22,0.14); }
.look-item .ph { width:100%; aspect-ratio:5/6; display:flex; align-items:center; justify-content:center; border-radius:8px; background:rgba(255,255,255,0.04); font-size:0.75rem; opacity:0.85; }
.look-item img { width:100%; height:100%; object-fit:contain; }
.look-item span { font-size:0.82rem; text-align:center; line-height:1.2; }
.look-item small { font-size:0.7rem; opacity:0.6; }
.look-styles { display:none; gap:8px; align-items:center; flex-wrap:wrap; padding:10px 18px 0; }
.look-styles.on { display:flex; }
.look-styles > b { font-size:0.85rem; margin-right:4px; }
.look-style { display:flex; align-items:center; gap:8px; padding:4px 12px 4px 4px; border-radius:10px; border:2px solid rgba(148,163,184,0.25); background:rgba(30,41,59,0.6); color:inherit; cursor:pointer; font:inherit; font-size:0.82rem; }
.look-style:hover { border-color:rgba(249,115,22,0.7); }
.look-style.on { border-color:#f97316; background:rgba(249,115,22,0.14); }
.look-style img { width:46px; height:54px; object-fit:contain; border-radius:6px; background:rgba(255,255,255,0.05); }`;
    document.head.appendChild(st);
}

let modal = null, tab = 'skin', turn = 0;
export const lookOpen = () => !!modal;
export function closeLook() { if (modal) { modal.remove(); modal = null; turn++; } }

// Fila de estilos de la skin elegida (si tiene más de uno)
async function renderStyles(list) {
    const row = modal.querySelector('.look-styles'), cur = S.chosenSkin(), n = turn;
    const skin = tab === 'skin' && list.find(x => x.id === S.baseOf(cur));
    row.classList.toggle('on', !!(skin && skin.styles?.length));
    if (!skin || !skin.styles?.length) { row.innerHTML = ''; return; }
    row.innerHTML = `<b>Estilos de ${esc(skin.name)}</b>` + skin.styles.map(e =>
        `<button type="button" class="look-style${e.id === cur ? ' on' : ''}" data-id="${esc(e.id)}"><img alt=""><span>${esc(e.name)}</span></button>`).join('');
    for (const el of [...row.children].slice(1)) {
        const src = await thumbOf('skin', el.dataset.id, SMALL);
        if (n !== turn) return;
        if (src) el.querySelector('img').src = src;
    }
}

async function render() {
    if (!modal) return;
    const n = ++turn, want = tab, K = KINDS[tab], list = await K.list();
    if (n !== turn || !modal) return;
    const cur = K.cur();
    modal.querySelectorAll('.look-tab').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
    modal.querySelector('.look-note').textContent = K.note;
    // (cada skin se enseña con el último estilo que le pusiste)
    const shown = (x) => tab !== 'skin' ? x.id : x.id === S.baseOf(cur) ? cur : S.lastStyle(x);
    const grid = modal.querySelector('.look-grid');
    grid.innerHTML = list.map(x => `<button type="button" class="look-item${shown(x) === cur ? ' on' : ''}" data-id="${esc(shown(x))}">
        <div class="ph">Cargando…</div><span>${esc(x.name)}</span>${x.styles?.length ? `<small>${x.styles.length} estilos</small>` : ''}</button>`).join('');
    await renderStyles(list);
    // Miniaturas de una en una (WebGL, con caché en SkinStore)
    for (const el of grid.querySelectorAll('.look-item')) {
        if (n !== turn) return;
        const src = await thumbOf(want, el.dataset.id, BIG);
        if (n !== turn) return;
        el.querySelector('.ph').innerHTML = src ? `<img alt="" src="${src}">` : 'Sin vista previa';
        await new Promise(r => setTimeout(r));   // (que la partida de detrás siga)
    }
}

export function openLook(first = 'skin') {
    closeLook(); addStyle();
    tab = first;
    modal = document.createElement('div');
    modal.className = 'look-modal';
    modal.innerHTML = `<div class="look-box" role="dialog" aria-label="Tu aspecto">
        <div class="look-head"><h3>Tu aspecto</h3>
            <button type="button" class="look-tab" data-tab="skin">Skins</button>
            <button type="button" class="look-tab" data-tab="pick">Picos</button>
            <button type="button" class="look-tab" data-tab="glider">Alas delta</button>
            <button type="button" class="look-close" title="Cerrar">×</button></div>
        <div class="look-note"></div>
        <div class="look-styles"></div>
        <div class="look-grid"></div></div>`;
    document.body.appendChild(modal);
    // (sin quedarse el foco: con la partida detrás, el espacio de saltar volvería a pulsar el botón)
    modal.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
    modal.addEventListener('click', (e) => {
        if (e.target === modal || e.target.closest('.look-close')) return closeLook();
        const t = e.target.closest('.look-tab');
        if (t) { tab = t.dataset.tab; render(); return; }
        const it = e.target.closest('.look-item, .look-style');
        if (!it || it.classList.contains('on')) return;
        KINDS[tab].pick(it.dataset.id);
        if (tab === 'skin') { render(); return; }
        modal.querySelectorAll('.look-item').forEach(b => b.classList.toggle('on', b === it));
    });
    render();
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && modal) { e.stopPropagation(); closeLook(); } }, true);

// Botón de la tarjeta "Participar yo": miniaturas y nombres de lo elegido ahora
export function initLookButton() {
    const btn = document.getElementById('play-join-look');
    if (!btn) return;
    addStyle();
    let paint = 0;
    const refresh = async () => {
        await S.activeList('skins', 'me');   // (con skins.json leído)
        const n = ++paint, skin = S.chosenSkin(), pick = S.chosenPick();
        const [sName, pName, sImg, pImg] = await Promise.all([nameOf('skin', skin), nameOf('pick', pick), thumbOf('skin', skin, SMALL), thumbOf('pick', pick, SMALL)]);
        if (n !== paint) return;
        document.getElementById('play-join-look-skin-name').textContent = sName;
        document.getElementById('play-join-look-pick-name').textContent = '⛏ ' + pName;
        document.getElementById('play-join-look-skin').src = sImg || '';
        document.getElementById('play-join-look-pick').src = pImg || '';
    };
    btn.hidden = false;
    // Las miniaturas se hacen con WebGL: la del botón, cuando el navegador esté libre (no al cargar)
    (window.requestIdleCallback || ((f) => setTimeout(f, 1500)))(() => refresh());
    window.addEventListener('stf-skins', () => refresh());
    btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openLook(); });
}
