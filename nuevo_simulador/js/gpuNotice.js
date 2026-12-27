// ===================== ¿QUÉ GRÁFICA USA EL NAVEGADOR? =====================
// El juego pide siempre la gráfica potente (powerPreference en Viewer3D.js), pero en Windows los navegadores no hacen
// caso a la página: en un portátil con dos gráficas suele tocar la integrada y el juego va mucho más lento. Una web no
// puede cambiarlo, así que se mira cuál ha tocado y, si es la integrada (o ninguna), se avisa en el menú con el
// arreglo: un archivo que lo deja puesto (descargas/activar_grafica_potente.bat) o los pasos a mano.
const KEY = 'stf_gpu_aviso';

// 'soft' (sin aceleración), 'integrated' o 'ok'
export function kindOf(name) {
    if (!name) return 'ok';
    if (/swiftshader|basic render|llvmpipe|software/i.test(name)) return 'soft';
    if (/nvidia|geforce|quadro|radeon(\(tm\))? (rx|pro|r9)|\barc\b/i.test(name)) return 'ok';
    if (/intel|radeon(\(tm\))? graphics|vega \d+ graphics|radeon(\(tm\))? \d{3}m\b/i.test(name)) return 'integrated';
    return 'ok';
}

export function gpuName() {
    try {
        const gl = document.createElement('canvas').getContext('webgl2', { powerPreference: 'high-performance' });
        if (!gl) return 'software';
        const x = gl.getExtension('WEBGL_debug_renderer_info');
        const name = String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return name;
    } catch (e) { return ''; }
}

// ANGLE (Intel, Intel(R) UHD Graphics (0x0000A788) Direct3D11 vs_5_0 ps_5_0, D3D11) -> Intel UHD Graphics
const short = (n) => (/^ANGLE \([^,]+, ([^,]+)/.exec(n)?.[1] || n).replace(/\((R|TM)\)|\(0x[0-9a-f]+\)|Direct3D.*$/gi, '').replace(/\s+/g, ' ').trim();

export function gpuNotice(name) {
    if (typeof name !== 'string') name = gpuName();
    const kind = kindOf(name);
    let off = false;
    try { off = localStorage.getItem(KEY) === '1' || sessionStorage.getItem(KEY) === '1'; } catch (e) { /* sin almacenamiento */ }
    if (kind === 'ok' || off || !/Windows/.test(navigator.userAgent) || document.getElementById('gpu-aviso')) return kind;
    const box = document.createElement('div');
    box.id = 'gpu-aviso';
    box.setAttribute('role', 'status');
    box.style.cssText = 'position:fixed; right:16px; bottom:16px; z-index:900; width:min(380px, calc(100vw - 32px)); box-sizing:border-box; padding:14px 16px; border-radius:10px; background:#0f172a; color:#e2e8f0; border:1px solid #475569; box-shadow:0 10px 30px rgba(0,0,0,.45); font:14px/1.45 system-ui, sans-serif;';
    const btn = 'font:600 13px system-ui, sans-serif; padding:7px 12px; border-radius:7px; cursor:pointer; text-decoration:none; border:1px solid #475569; background:transparent; color:#e2e8f0;';
    const soft = kind === 'soft';
    box.innerHTML = `<div style="font-weight:700; margin-bottom:4px;">${soft ? 'El navegador no usa tu gráfica' : 'El juego va con la gráfica integrada'}</div>
        <div>${soft ? 'La aceleración por hardware está apagada y el 3D irá muy lento. Actívala en los ajustes del navegador (Sistema) y reinícialo.'
            : '<span data-gpu></span>. Si tu ordenador tiene otra más potente, descarga este archivo, ábrelo y reinicia el navegador.'}</div>
        <details style="margin-top:8px;${soft ? ' display:none;' : ''}"><summary style="cursor:pointer;">Prefiero hacerlo a mano</summary>
            <div style="margin-top:4px;">Configuración de Windows › Sistema › Pantalla › Gráficos. Añade tu navegador, elige <b>Alto rendimiento</b> y reinícialo.</div></details>
        <div style="display:flex; flex-wrap:wrap; gap:8px; margin-top:12px;">
            ${soft ? '' : `<a href="descargas/activar_grafica_potente.bat" download style="${btn} background:#facc15; border-color:#facc15; color:#1e293b;">Descargar arreglo</a>`}
            <button type="button" data-x="later" style="${btn}">Ahora no</button>
            <button type="button" data-x="never" style="${btn}">No avisar más</button>
        </div>`;
    const g = box.querySelector('[data-gpu]');
    if (g) g.textContent = short(name);
    box.addEventListener('click', (e) => {
        const x = e.target.closest('[data-x]');
        if (!x) return;
        try { sessionStorage.setItem(KEY, '1'); } catch (err) { /* nada */ }
        if (x.dataset.x === 'never') try { localStorage.setItem(KEY, '1'); } catch (err) { /* nada */ }
        box.remove();
    });
    document.body.appendChild(box);
    // Al empezar a jugar (o un torneo) se quita solo
    const t = setInterval(() => {
        const play = document.getElementById('play'), menu = document.getElementById('menu-ui');
        const gone = !box.isConnected || (menu ? menu.style.display === 'none' : play && play.offsetParent === null);
        if (gone) { clearInterval(t); box.remove(); }
    }, 1000);
    return kind;
}
