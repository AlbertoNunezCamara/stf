// Editor de mundo → «Skins»: subir personajes .glb, elegir el tuyo y qué llevan los bots.
// Las skins se guardan en este navegador (IndexedDB, SkinStore.js) y las usa el modo Jugar.
import { BUILTIN_SKINS, listSkins, putSkin, deleteSkin, mySkinId, setMySkinId, botSkinMode, setBotSkinMode } from './SkinStore.js';

const css = `
#skins-dlg{position:fixed;inset:0;z-index:50;display:flex;align-items:center;justify-content:center;background:rgba(5,10,20,.45)}
#skins-dlg[hidden]{display:none}
#skins-dlg .box{width:min(860px,94vw);max-height:88vh;overflow:auto;padding:18px 20px;border-radius:16px;color:#e5e7eb;background:rgba(17,24,39,.92);box-shadow:0 20px 60px rgba(0,0,0,.4);font:14px system-ui,sans-serif}
#skins-dlg h2{margin:0 0 6px;font-size:18px}
#skins-dlg p.hint{margin:0 0 12px;color:#9ca3af;line-height:1.4}
#skins-dlg .row{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:10px 0}
#skins-dlg .list{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px;margin-top:12px}
#skins-dlg .card{display:block;border:1px solid #374151;border-radius:12px;padding:8px;background:#0b1220}
#skins-dlg .card.on{border-color:#38bdf8;box-shadow:0 0 0 1px #38bdf8}
#skins-dlg .card img{width:100%;height:120px;object-fit:contain;background:linear-gradient(#1f2937,#111827);border-radius:8px}
#skins-dlg .card .name{font-weight:600;margin:6px 0 2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#skins-dlg .card .meta{color:#9ca3af;font-size:12px}
#skins-dlg button,#skins-dlg select,#skins-dlg label.file{background:#1f2937;color:#e5e7eb;border:1px solid #374151;border-radius:8px;padding:6px 10px;cursor:pointer;font:inherit}
#skins-dlg button.primary,#skins-dlg label.file{background:#0284c7;border-color:#0284c7}
#skins-dlg button.danger{color:#fca5a5}
#skins-dlg .msg{min-height:18px;color:#fbbf24}
#skins-dlg .x{float:right}`;

let dlg = null;
function ensure() {
    if (dlg) return dlg;
    const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    dlg = document.createElement('div');
    dlg.id = 'skins-dlg'; dlg.hidden = true;
    dlg.innerHTML = `<div class="box">
        <button class="x" data-act="close" title="Cerrar">✕</button>
        <h2>Skins</h2>
        <p class="hint">Sube personajes en <b>.glb</b> (o .gltf con todo dentro) que tengan <b>esqueleto humanoide</b>.
        Las animaciones del juego (correr, saltar, disparar, construir, caer, planear…) se adaptan solas a su esqueleto.
        Se guardan en este navegador y las usa el modo Jugar.</p>
        <div class="row">
            <label class="file">Subir skin…<input type="file" accept=".glb,.gltf" multiple hidden></label>
            <span>Bots:</span>
            <select data-act="bots">
                <option value="maniqui">Maniquíes del color de su equipo</option>
                <option value="todas">Al azar entre todas las skins</option>
            </select>
        </div>
        <div class="msg"></div>
        <div class="list"></div>
    </div>`;
    document.body.appendChild(dlg);
    dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.dataset.act === 'close') dlg.hidden = true; });
    dlg.querySelector('select').onchange = (e) => setBotSkinMode(e.target.value);
    dlg.querySelector('input[type=file]').onchange = (e) => upload([...e.target.files]).finally(() => { e.target.value = ''; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !dlg.hidden) { dlg.hidden = true; e.stopPropagation(); } }, true);
    return dlg;
}
const msg = (t) => { dlg.querySelector('.msg').textContent = t || ''; };
const fmt = (n) => n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.round(n / 1e3) + ' KB';

async function upload(files) {
    const { parseSkin } = await import('./Skins3D.js');
    for (const f of files) {
        msg(`Comprobando ${f.name}…`);
        try {
            const data = /\.gltf$/i.test(f.name) ? await f.text() : await f.arrayBuffer();
            const s = await parseSkin(data);    // lanza un error si no tiene esqueleto o le faltan huesos
            const id = 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
            const bin = typeof data === 'string' ? new TextEncoder().encode(data).buffer : data;
            await putSkin({ id, name: f.name.replace(/\.(glb|gltf)$/i, ''), data: bin, size: bin.byteLength, date: Date.now(), retarget: !s.native });
            msg(`✔ ${f.name} lista${s.native ? '' : ' (animaciones adaptadas a su esqueleto)'}`);
        } catch (err) {
            console.warn('Skin no válida', f.name, err);
            const m = String(err && err.message || err);
            msg(`✖ ${f.name}: ${/huesos|esqueleto|animaciones/.test(m) ? m : 'no se pudo leer como modelo 3D (' + m + ')'}`);
        }
    }
    render();
}

async function render() {
    const list = dlg.querySelector('.list');
    dlg.querySelector('select').value = botSkinMode();
    const skins = [...BUILTIN_SKINS, ...(await listSkins())];
    const mine = mySkinId();
    list.innerHTML = '';
    const S = await import('./Skins3D.js');
    const { renderPreview } = await import('./SkinPreview.js');
    for (const s of skins) {
        const card = document.createElement('div');
        card.className = 'card' + (s.id === mine ? ' on' : '');
        card.innerHTML = `<img alt=""><div class="name"></div><div class="meta"></div>
            <div class="row"><button class="primary" data-act="use">${s.id === mine ? 'La llevas tú' : 'Usarla yo'}</button>
            ${s.builtin ? '' : '<button class="danger" data-act="del">Borrar</button>'}</div>`;
        card.querySelector('.name').textContent = s.name;
        card.querySelector('.meta').textContent = s.builtin ? 'Del juego' : `${fmt(s.size || 0)}${s.retarget ? ' · animaciones adaptadas' : ''}`;
        card.querySelector('[data-act=use]').onclick = () => { setMySkinId(s.id); render(); };
        const del = card.querySelector('[data-act=del]');
        if (del) del.onclick = async () => {
            if (!confirm(`¿Borrar la skin «${s.name}»?`)) return;
            await deleteSkin(s.id);
            if (mySkinId() === s.id) setMySkinId('m');
            render();
        };
        list.appendChild(card);
        // Miniatura: de pie, corriendo y con el arma
        try {
            if (!s.builtin) await S.loadStoredSkin(s.id);
            card.querySelector('img').src = await renderPreview(s.id, { w: 500, h: 240, anims: ['idle', 'jog', 'gun'] });
        } catch (err) { card.querySelector('.meta').textContent += ' · no se pudo cargar'; }
    }
}

export function openSkins() { ensure().hidden = false; msg(''); render(); }

// Botón en el menú de la derecha del editor
const menu = document.getElementById('menu');
if (menu) {
    const b = document.createElement('button');
    b.id = 'skins-btn';
    b.title = 'Personajes del modo Jugar';
    b.innerHTML = '<span style="font-size:20px;line-height:1">🧍</span><span>Skins</span>';
    b.onclick = (e) => { e.stopPropagation(); openSkins(); };
    menu.appendChild(b);
}
