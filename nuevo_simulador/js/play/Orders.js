// Modo Jugar en dúo: órdenes rápidas al compañero bot (la IA está en ai/Duo.js).
//  · Mantener la tecla de órdenes (por defecto B) abre un menú circular en el centro de la pantalla;
//    el ratón mueve un cursor virtual (la cámara se queda quieta) y se marca la opción más cercana.
//    Al soltar la tecla se da la orden. En el centro está "Cancelar" (o clic derecho / Esc):
//    si se ha pulsado sin querer, se suelta con el cursor en el centro y no pasa nada.
//  · Además: la tecla de interactuar (E) junto al compañero derribado le reanima (o en una Reboot Van
//    si ha muerto), y lo que
//    dice el compañero (avisos de rivales, "te paso materiales"...) sale en el registro.
import * as Human from './Human.js';
import * as Controls from './controls.js';
import * as Duo from '../ai/Duo.js';
import { World } from '../World.js';

const OPTIONS = [
    { id: 'come', label: 'Ven conmigo', icon: '⇲' },
    { id: 'hold', label: 'Aguanta aquí', icon: '⚑' },
    { id: 'attack', label: 'Ataca a ese', icon: '⌖' },
    { id: 'give', label: 'Pásame materiales', icon: '▦' },
    { id: 'free', label: 'Juega libre', icon: '∞' }
];
const R = 120;          // radio del anillo (px)
const DEAD = 42;        // dentro de este radio: cancelar

const CSS = `
#orders-wheel{position:fixed;left:50%;top:50%;width:${R * 2 + 140}px;height:${R * 2 + 140}px;margin:${-(R + 70)}px 0 0 ${-(R + 70)}px;pointer-events:none;z-index:9900;display:none;font:600 13px system-ui,sans-serif;color:#fff}
#orders-wheel .ring{position:absolute;left:70px;top:70px;width:${R * 2}px;height:${R * 2}px;border-radius:50%;background:radial-gradient(circle,rgba(10,14,24,.25) 30%,rgba(10,14,24,.6) 70%);border:2px solid rgba(255,255,255,.18)}
#orders-wheel .opt{position:absolute;width:110px;margin-left:-55px;margin-top:-26px;text-align:center;padding:6px 4px;border-radius:10px;background:rgba(15,20,32,.75);border:2px solid rgba(255,255,255,.15);transition:transform .08s}
#orders-wheel .opt b{display:block;font-size:20px;line-height:22px}
#orders-wheel .opt.on{background:rgba(250,190,40,.92);color:#111;border-color:#fff;transform:scale(1.12)}
#orders-wheel .mid{position:absolute;left:50%;top:50%;width:${DEAD * 2}px;height:${DEAD * 2}px;margin:${-DEAD}px 0 0 ${-DEAD}px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:rgba(15,20,32,.8);border:2px solid rgba(255,255,255,.2);font-size:12px}
#orders-wheel .mid.on{background:rgba(230,70,70,.9);border-color:#fff}
#orders-wheel .cur{position:absolute;width:10px;height:10px;margin:-5px 0 0 -5px;border-radius:50%;background:#fff;box-shadow:0 0 6px #000}
#orders-wheel .who{position:absolute;left:0;right:0;top:22px;text-align:center;font-size:12px;opacity:.85;text-shadow:0 1px 2px #000}`;

// Puede haber más de una vista jugable en la misma página (torneo propio y online): los controles se
// montan una vez y mandan sobre la que esté en marcha
const sources = [];
export function install(matchOf, humanOf, view) {
    sources.push({ matchOf, humanOf, view });
    if (sources.length > 1) return;
    const viewOf = (s) => typeof s.view === 'function' ? s.view() : s.view;
    const active = () => sources.find(s => viewOf(s)?.running) || sources[0];
    const getMatch = () => active().matchOf(), getHuman = () => active().humanOf();
    const st = document.createElement('style');
    st.textContent = CSS;
    document.head.appendChild(st);
    const el = document.createElement('div');
    el.id = 'orders-wheel';
    el.innerHTML = `<div class="ring"></div><div class="who"></div>` + OPTIONS.map((o, i) => {
        const a = -Math.PI / 2 + i * 2 * Math.PI / OPTIONS.length;
        return `<div class="opt" data-i="${i}" style="left:${R + 70 + Math.cos(a) * R}px;top:${R + 70 + Math.sin(a) * R}px"><b>${o.icon}</b>${o.label}</div>`;
    }).join('') + `<div class="mid">Cancelar</div><div class="cur"></div>`;
    document.body.appendChild(el);
    const opts = [...el.querySelectorAll('.opt')], mid = el.querySelector('.mid'), cur = el.querySelector('.cur'), who = el.querySelector('.who');

    let open = false, vx = 0, vy = 0, sel = -1;
    const mate = () => { const h = getHuman(); return h && h.teammate ? h.teammate : null; };
    const feed = (t) => { const v = viewOf(active()); if (v && v.pushFeed) v.pushFeed(t); };

    function render() {
        const r = Math.hypot(vx, vy);
        sel = -1;
        if (r >= DEAD) {
            const a = Math.atan2(vy, vx);
            let bd = Infinity;
            OPTIONS.forEach((o, i) => {
                const oa = -Math.PI / 2 + i * 2 * Math.PI / OPTIONS.length;
                const d = Math.abs(Math.atan2(Math.sin(a - oa), Math.cos(a - oa)));
                if (d < bd) { bd = d; sel = i; }
            });
        }
        opts.forEach((o, i) => o.classList.toggle('on', i === sel));
        mid.classList.toggle('on', sel === -1);
        cur.style.left = (R + 70 + vx) + 'px';
        cur.style.top = (R + 70 + vy) + 'px';
    }
    function show() {
        const m = mate(), h = getHuman();
        if (!m || !h || !h.alive || !m.alive) return false;
        open = true; vx = 0; vy = 0;
        who.textContent = `Órdenes para ${m.nombre}`;
        el.style.display = 'block';
        render();
        return true;
    }
    function close(execute) {
        if (!open) return;
        open = false;
        el.style.display = 'none';
        if (!execute || sel < 0) return;
        const o = OPTIONS[sel], h = getHuman(), match = getMatch();
        if (!h || !match) return;
        let extra = {};
        if (o.id === 'attack') {
            const t = Duo.aimed(match, h, 0.35);
            if (!t) { feed('Apunta a un rival para marcárselo a tu compañero'); return; }
            extra.target = t;
        }
        const msg = Duo.order(match, h, o.id, extra);
        if (msg) feed(msg);
    }

    const isKey = (code, id) => code && Controls.bindOf(id) === code;
    window.addEventListener('keydown', (e) => {
        if (Controls.isOpen && Controls.isOpen()) return;
        reviveInput(e.code, e.repeat);
        if (open) {
            if (e.code === 'Escape') { sel = -1; close(false); }
            if (isKey(e.code, 'orders') || e.code === 'Escape') { e.stopPropagation(); e.preventDefault(); }
            return;
        }
        if (isKey(e.code, 'orders') && !e.repeat) {
            if (show()) { e.stopPropagation(); e.preventDefault(); }
        }
    }, true);
    window.addEventListener('keyup', (e) => {
        if (open && isKey(e.code, 'orders')) { e.stopPropagation(); close(true); }
    }, true);
    window.addEventListener('mousemove', (e) => {
        if (!open) return;
        vx += e.movementX || 0; vy += e.movementY || 0;
        const r = Math.hypot(vx, vy), mx = R + 10;
        if (r > mx) { vx *= mx / r; vy *= mx / r; }
        render();
        e.stopPropagation();
    }, true);
    window.addEventListener('wheel', (e) => {
        if (e.deltaY) reviveInput(e.deltaY < 0 ? 'WheelUp' : 'WheelDown');
    }, true);
    window.addEventListener('mousedown', (e) => {
        if (!Controls.isOpen()) reviveInput('Mouse' + e.button);
        if (!open) return;
        if (e.button === 2) { sel = -1; close(false); }
        e.stopPropagation(); e.preventDefault();
    }, true);
    window.addEventListener('blur', () => close(false));

    // Reanimar al compañero (a su lado, o en una Reboot Van si ha muerto): sigue solo hasta que
    // termina o haces otra cosa
    let reviving = false, sent = false, reviveSaid = 0;
    // Tecla, botón del ratón o rueda: el de interactuar (el que tenga puesto) lo empieza; otro lo corta
    function reviveInput(code, repeat = false) {
        if (Controls.actionOf(code) !== 'interact') return cancelRevive();
        const h = getHuman();
        if (!repeat && h && Human.helpTarget(getMatch(), h)) { reviving = true; syncRevive(); }
    }
    function cancelRevive() { if (reviving) { reviving = false; syncRevive(); } }
    function syncRevive() {
        const match = getMatch(), h = getHuman();
        if (!match || !h) { reviving = sent = false; return; }
        const i = h.input || {};
        if (reviving && (!Human.helpTarget(match, h) || i.dx || i.dy)) reviving = false;
        // (el invitado en red solo avisa al cambiar: su isReviving lo devuelve el anfitrión)
        if (reviving !== sent || (reviving && !h.netSend && !h.isReviving && !h.isRebooting)) {
            sent = reviving;
            Human.setReviving(match, h, reviving);
            if (reviving && h.teammate && Date.now() - reviveSaid > 5000) { reviveSaid = Date.now(); feed(`Reanimando a ${h.teammate.nombre}…`); }
        }
    }

    // Lo que dice el compañero, al registro
    let lastLog = Date.now();
    setInterval(() => {
        const match = getMatch(), h = getHuman();
        if (!match || !h || h.team == null) return;
        const m = h.teammate;
        // Saltar contigo: si saltas a mano, tu compañero salta a la vez y cae donde caes tú
        if (m && m.alive && !h.inBus && !h.autoDrop) {
            if (m.inBus) m.jumpProgress = 0;
            else if (m.isFlying) {
                const w = !h.isFlying && World.nearestWalkable ? World.nearestWalkable(h.x + 0.4, h.y + 0.4, 4) : null;
                m.finalTargetX = w ? w.x : h.x + 0.4; m.finalTargetY = w ? w.y : h.y + 0.4;
                m.targetX = m.finalTargetX; m.targetY = m.finalTargetY; m._landingSnapped = true;
            }
        }
        syncRevive();
        const bd = match._boards && match._boards[h.team];
        if (!bd) return;
        const fresh = bd.log.filter(l => l.t > lastLog && l.from !== h.nombre).reverse();
        if (bd.log.length) lastLog = Math.max(lastLog, bd.log[0].t);
        for (const l of fresh) feed(`${l.from}: ${l.text}`);
    }, 100);
}
