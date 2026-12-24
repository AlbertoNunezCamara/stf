// Editor de mundo → «Skins»: subir personajes y picos .glb, elegir los tuyos y qué llevan los bots.
// Se guardan en este navegador (IndexedDB, SkinStore.js) y los usa el modo Jugar.
import { BUILTIN_SKINS, CAST_LIST, listedSkins, baseOf, lastStyle, setStyle, listSkins, listPicks, getSkin, putSkin, deleteSkin, activeList, setActive } from './SkinStore.js';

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
#skins-dlg .x{float:right}
#skins-dlg .tabs{display:flex;gap:6px;margin:0 0 10px}
#skins-dlg .tabs button.on{background:#0284c7;border-color:#0284c7}
#skins-dlg .pane[hidden]{display:none}
#skins-dlg .act{display:flex;gap:6px;margin:6px 0 2px}
#skins-dlg .act label{flex:1;display:flex;align-items:center;justify-content:center;gap:5px;padding:5px 6px;border:1px solid #374151;border-radius:8px;background:#1f2937;cursor:pointer;font-size:13px;user-select:none}
#skins-dlg .act label.on{background:#065f46;border-color:#10b981;color:#d1fae5}
#skins-dlg .act input{margin:0}
#skins-dlg .sty{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0 2px}
#skins-dlg .sty button{padding:3px 8px;border:1px solid #374151;border-radius:99px;background:#1f2937;color:inherit;font-size:12px;cursor:pointer}
#skins-dlg .sty button.on{background:#7c3aed;border-color:#a78bfa;color:#fff}`;

let dlg = null;
function ensure() {
    if (dlg) return dlg;
    const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    dlg = document.createElement('div');
    dlg.id = 'skins-dlg'; dlg.hidden = true;
    dlg.innerHTML = `<div class="box">
        <button class="x" data-act="close" title="Cerrar">✕</button>
        <div class="tabs"><button data-tab="skins" class="on">🧍 Skins</button><button data-tab="picks">⛏️ Picos</button><button data-tab="gliders">🪂 Alas delta</button></div>
        <div class="pane" data-pane="skins">
        <p class="hint">Sube personajes en <b>.glb</b>, o con <b>Subir carpeta…</b> los que vienen en varios archivos (scene.gltf + scene.bin + texturas), que tengan <b>esqueleto humanoide</b>.
        Las animaciones del juego (correr, saltar, disparar, construir, caer, planear…) se adaptan solas a su esqueleto.
        Lo que subes aquí es un <b>borrador</b> para ver cómo queda: se guarda en este navegador y <b>no sale en el juego</b>.
        Para que salga, copia su .glb en <b>models/skins</b> y añade su línea a <b>skins.json</b> (con <b>visible: false</b> se oculta).
        De las del juego, marca cuáles llevas <b>tú</b> y cuáles los <b>bots</b>: en cada partida cada uno lleva una al azar de sus activas.</p>
        <div class="row">
            <label class="file">Subir skin…<input type="file" accept=".glb,.gltf,.bin,.png,.jpg,.jpeg,.webp" multiple hidden></label>
            <label class="file" title="Para los modelos que vienen en varios archivos (scene.gltf + scene.bin + texturas)">Subir carpeta…<input type="file" webkitdirectory multiple hidden></label>
        </div>
        <div class="msg"></div>
        <div class="list"></div>
        </div>
        <div class="pane" data-pane="picks" hidden>
        <p class="hint">Sube picos en <b>.glb</b>. Se colocan solos en la mano (mango abajo, cabeza arriba) y se ajustan al tamaño
        del pico del juego. Si alguno sale al revés o de lado, usa <b>Dar la vuelta</b> o <b>Girar 90°</b>. En cada
        partida llevas uno al azar de los que tengas activos. Los bots llevan siempre el pico de su skin.</p>
        <div class="row">
            <label class="file">Subir pico…<input type="file" accept=".glb,.gltf,.bin,.png,.jpg,.jpeg,.webp" multiple hidden></label>
            <label class="file" title="Para los modelos que vienen en varios archivos (scene.gltf + scene.bin + texturas)">Subir carpeta…<input type="file" webkitdirectory multiple hidden></label>
        </div>
        <div class="msg"></div>
        <div class="list"></div>
        </div>
        <div class="pane" data-pane="gliders" hidden>
        <p class="hint">Alas delta y paraguas para la caída. En cada partida llevas una al azar de las que tengas activas.
        Los bots llevan siempre la de su skin.</p>
        <div class="msg"></div>
        <div class="list"></div>
        </div>
    </div>`;
    document.body.appendChild(dlg);
    dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.dataset.act === 'close') dlg.hidden = true; });
    const pane = (n) => dlg.querySelector(`[data-pane=${n}]`);
    for (const inp of pane('skins').querySelectorAll('input[type=file]')) inp.onchange = (e) => upload([...e.target.files]).finally(() => { e.target.value = ''; });
    for (const inp of pane('picks').querySelectorAll('input[type=file]')) inp.onchange = (e) => uploadPicks([...e.target.files]).finally(() => { e.target.value = ''; });
    for (const b of dlg.querySelectorAll('[data-tab]')) b.onclick = () => {
        for (const o of dlg.querySelectorAll('[data-tab]')) o.classList.toggle('on', o === b);
        for (const pn of dlg.querySelectorAll('[data-pane]')) pn.hidden = pn.dataset.pane !== b.dataset.tab;
        ({ picks: renderPicks, gliders: renderGliders }[b.dataset.tab] || render)();
    };
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !dlg.hidden) { dlg.hidden = true; e.stopPropagation(); } }, true);
    return dlg;
}
const msg = (t, pn = 'skins') => { dlg.querySelector(`[data-pane=${pn}] .msg`).textContent = t || ''; };
const fmt = (n) => n > 1e6 ? (n / 1e6).toFixed(1) + ' MB' : Math.round(n / 1e3) + ' KB';

// Archivos elegidos -> modelos { name, data: ArrayBuffer }. Un .gltf con sus .bin y texturas (o una
// carpeta) se junta en un solo .glb; cada .glb suelto es un modelo.
async function modelsOf(files) {
    const { gltfOf, packGltf } = await import('./GltfPack.js');
    const out = [];
    const g = gltfOf(files);
    if (g) {
        const folder = (g.webkitRelativePath || '').split('/')[0];
        out.push({ name: folder || g.name.replace(/\.gltf$/i, ''), file: g.name, data: () => packGltf(files) });
    }
    for (const f of files) if (/\.glb$/i.test(f.name)) out.push({ name: f.name.replace(/\.glb$/i, ''), file: f.name, data: () => f.arrayBuffer() });
    if (!out.length) throw new Error('No hay ningún .glb ni .gltf entre los archivos');
    return out;
}

// of: skin de la que es un estilo (si no, una skin nueva)
async function upload(files, of = null) {
    const { parseSkin } = await import('./Skins3D.js');
    let models;
    try { models = await modelsOf(files); } catch (err) { msg('✖ ' + err.message); return; }
    for (const f of models) {
        msg(`Comprobando ${f.name}…`);
        try {
            const bin = await f.data();
            const s = await parseSkin(bin);    // lanza un error si no tiene esqueleto o le faltan huesos
            const id = (of ? of.id + '@' : '') + 'u' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
            await putSkin({ id, name: f.name, data: bin, size: bin.byteLength, date: Date.now(), retarget: !s.native, ...(of && { styleOf: of.id }) });
            msg(`✔ ${f.name} lista${s.native ? '' : ' (animaciones adaptadas a su esqueleto)'}`);
        } catch (err) {
            console.warn('Skin no válida', f.name, err);
            const m = String(err && err.message || err);
            msg(`✖ ${f.name}: ${/huesos|esqueleto|animaciones|Falta/.test(m) ? m : 'no se pudo leer como modelo 3D (' + m + ')'}`);
        }
    }
    render();
}

// Casillas «Tú» / «Bots» de una tarjeta (siempre queda al menos uno activo en cada lista)
function toggles(card, kind, id, lists, redraw) {
    const box = document.createElement('div'); box.className = 'act';
    for (const [who, label] of [['me', '🧑 Tú'], ['bots', '🤖 Bots']]) {
        if (kind !== 'skins' && who === 'bots') continue;   // (los bots llevan siempre el pico y el ala de su skin)
        const on = lists[who].some(x => baseOf(x) === baseOf(id));
        const l = document.createElement('label'); l.className = on ? 'on' : '';
        l.innerHTML = `<input type="checkbox"${on ? ' checked' : ''}> ${label}`;
        l.querySelector('input').onchange = async (e) => {
            if (!e.target.checked && lists[who].length <= 1) { e.target.checked = true; msg('Tiene que quedar al menos una activa', kind); return; }
            await setActive(kind, who, id, e.target.checked);
            redraw();
        };
        box.appendChild(l);
    }
    card.querySelector('.meta').after(box);
    if (box.querySelector('input:checked')) card.classList.add('on');
}

async function render() {
    const list = dlg.querySelector('[data-pane=skins] .list');
    const listed = await listedSkins(), cast = listed.some(s => s.visible && !s.published);
    const skins = [...BUILTIN_SKINS.map(s => ({ ...s, visible: cast })).filter(s => s.visible), ...listed, ...(await listSkins())];
    const lists = { me: await activeList('skins', 'me'), bots: await activeList('skins', 'bots') };
    list.innerHTML = '';
    const S = await import('./Skins3D.js');
    const { renderPreview } = await import('./SkinPreview.js');
    for (const s of skins) {
        const card = document.createElement('div');
        card.className = 'card';
        card.innerHTML = `<img alt=""><div class="name"></div><div class="meta"></div>
            ${s.builtin ? '' : '<div class="row"><button data-act="line" title="Para pegarla en models/skins/skins.json">Copiar línea</button><label class="file" title="El mismo personaje con otros colores u otra ropa, en otro .glb">Añadir estilo…<input type="file" accept=".glb,.gltf,.bin,.png,.jpg,.jpeg,.webp" multiple hidden></label><button class="danger" data-act="del">Borrar</button></div>'}`;
        const cur = [...lists.me, ...lists.bots].find(x => baseOf(x) === s.id) || lastStyle(s);   // (con su estilo)
        card.querySelector('.name').textContent = s.name;
        card.querySelector('.meta').textContent = s.published ? `En el juego · ${s.file}` : s.builtin ? 'En el juego · personaje propio' : `Borrador, no sale en el juego · ${fmt(s.size || 0)}${s.retarget ? ' · animaciones adaptadas' : ''}`;
        if (s.visible) toggles(card, 'skins', cur, lists, render);
        else if (s.builtin) { card.querySelector('.meta').textContent = 'Oculta · visible: false en skins.json'; card.style.opacity = 0.55; }
        if (s.styles?.length) {
            const box = document.createElement('div'); box.className = 'sty';
            for (const e of s.styles) {
                const b = document.createElement('button'); b.textContent = e.name; b.className = e.id === cur ? 'on' : '';
                b.onclick = async () => { await setStyle(e.id); render(); };
                box.appendChild(b);
                if (!s.builtin && e.id !== s.id) {
                    const x = document.createElement('button'); x.textContent = '✕'; x.title = `Borrar el estilo «${e.name}»`;
                    x.onclick = async () => { if (!confirm(`¿Borrar el estilo «${e.name}»?`)) return; if (e.id === cur) await setStyle(s.id); await deleteSkin(e.id); render(); };
                    box.appendChild(x);
                }
            }
            (card.querySelector('.act') || card.querySelector('.meta')).after(box);
        }
        const add = card.querySelector('.row input[type=file]');
        if (add) add.onchange = () => upload([...add.files], s);
        const line = card.querySelector('[data-act=line]');
        if (line) line.onclick = async () => {
            const id = s.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'mi_skin';
            const text = `{ "id": "${id}", "name": ${JSON.stringify(s.name)}, "visible": true, "file": "${id}.glb" }`;
            try { await navigator.clipboard.writeText(text); msg(`✔ Línea copiada. Llama al archivo ${id}.glb y ponlo en models/skins`); } catch (e) { msg(text); }
        };
        const del = card.querySelector('[data-act=del]');
        if (del) del.onclick = async () => {
            if (!confirm(`¿Borrar la skin «${s.name}»?`)) return;
            await deleteSkin(s.id);
            render();
        };
        list.appendChild(card);
        // Miniatura: de pie, corriendo y con el arma
        try {
            if (!S.skinLoaded(cur)) await S.loadStoredSkin(cur);
            card.querySelector('img').src = await renderPreview(cur, { w: 500, h: 240, anims: ['idle', 'jog', 'gun'] });
        } catch (err) { card.querySelector('.meta').textContent += ' · no se pudo cargar'; }
    }
}

// ---------- Picos ----------
const newId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
async function uploadPicks(files) {
    const { parsePick } = await import('./Picks3D.js');
    let models;
    try { models = await modelsOf(files); } catch (err) { msg('✖ ' + err.message, 'picks'); return; }
    for (const f of models) {
        msg(`Comprobando ${f.name}…`, 'picks');
        try {
            const bin = await f.data();
            await parsePick(bin);
            await putSkin({ id: newId('p'), kind: 'pick', name: f.name, data: bin, size: bin.byteLength, date: Date.now(), flip: false, roll: false });
            msg(`✔ ${f.name} listo`, 'picks');
        } catch (err) {
            console.warn('Pico no válido', f.name, err);
            const m = String(err && err.message || err);
            msg(`✖ ${f.name}: ${/Falta/.test(m) ? m : 'no se pudo leer como modelo 3D (' + m + ')'}`, 'picks');
        }
    }
    renderPicks();
}

async function renderPicks() {
    const pn = dlg.querySelector('[data-pane=picks]'), list = pn.querySelector('.list');
    const picks = [{ id: 'default', name: 'El de su skin', builtin: true }, ...CAST_LIST.map(c => ({ id: 'pico:' + c.id, name: `${c.pick} (${c.name})`, builtin: true })), ...(await listPicks())];
    const lists = { me: await activeList('picks', 'me'), bots: await activeList('picks', 'bots') };
    list.innerHTML = '';
    const P = await import('./Picks3D.js');
    const { renderObject } = await import('./SkinPreview.js');
    for (const s of picks) {
        const card = document.createElement('div');
        card.className = 'card';
        card.innerHTML = `<img alt=""><div class="name"></div><div class="meta"></div>
            ${s.builtin ? '' : '<div class="row"><button data-act="flip" title="Cambiar qué extremo es la cabeza">Dar la vuelta</button><button data-act="roll">Girar 90°</button><button data-act="del" class="danger">Borrar</button></div><div class="row"><span>Tamaño:</span><button data-act="smaller" title="Más pequeño">−</button><b data-act="size"></b><button data-act="bigger" title="Más grande">+</button>'}</div>`;
        card.querySelector('.name').textContent = s.name;
        card.querySelector('.meta').textContent = s.builtin ? 'Del juego' : fmt(s.size || 0);
        const sizeEl = card.querySelector('[data-act=size]');
        if (sizeEl) sizeEl.textContent = Math.round((s.scale || 1) * 100) + ' %';
        toggles(card, 'picks', s.id, lists, renderPicks);
        const fix = (key) => async () => {
            const rec = await getSkin(s.id);
            rec[key] = !rec[key];
            await putSkin(rec);
            P.forgetPick(s.id);
            renderPicks();
        };
        if (!s.builtin) {
            card.querySelector('[data-act=flip]').onclick = fix('flip');
            card.querySelector('[data-act=roll]').onclick = fix('roll');
            const resize = (d) => async () => {
                const rec = await getSkin(s.id);
                rec.scale = Math.round(Math.max(0.5, Math.min(1.6, (rec.scale || 1) + d)) * 100) / 100;
                await putSkin(rec);
                P.forgetPick(s.id);
                renderPicks();
            };
            card.querySelector('[data-act=smaller]').onclick = resize(-0.1);
            card.querySelector('[data-act=bigger]').onclick = resize(0.1);
            card.querySelector('[data-act=del]').onclick = async () => {
                if (!confirm(`¿Borrar el pico «${s.name}»?`)) return;
                await deleteSkin(s.id);
                P.forgetPick(s.id);
                for (const w of ['me', 'bots']) await setActive('picks', w, s.id, false);
                renderPicks();
            };
        }
        list.appendChild(card);
        try {
            if (s.id === 'default') card.querySelector('img').outerHTML = '<div style="height:120px;display:flex;align-items:center;justify-content:center;font-size:64px;background:linear-gradient(#1f2937,#111827);border-radius:8px">⛏️</div>';
            else card.querySelector('img').src = await renderObject((await P.loadPick(s.id)).clone(true), { w: 500, h: 240 });
        } catch (err) { card.querySelector('.meta').textContent += ' · no se pudo cargar'; }
    }
}

async function renderGliders() {
    const list = dlg.querySelector('[data-pane=gliders] .list'), { gliderChoices, gliderThumb } = await import('./SkinStore.js');
    const lists = { me: await activeList('gliders', 'me'), bots: [] };
    list.innerHTML = '';
    for (const s of await gliderChoices()) {
        const card = document.createElement('div');
        card.className = 'card';
        card.innerHTML = '<img alt=""><div class="name"></div><div class="meta">Del juego</div>';
        card.querySelector('.name').textContent = s.name;
        toggles(card, 'gliders', s.id, lists, renderGliders);
        list.appendChild(card);
        try { card.querySelector('img').src = await gliderThumb(s.id, { w: 500, h: 240 }); } catch (err) { card.querySelector('.meta').textContent += ' · no se pudo cargar'; }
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
