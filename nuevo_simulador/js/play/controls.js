// Controles configurables del modo Jugar: cada acción va a una tecla o botón del ratón y se guarda
// en el navegador (localStorage). Los códigos son los de KeyboardEvent.code ('KeyW', 'Space'…) o
// 'Mouse0'…'Mouse4' para los botones del ratón y 'WheelUp' / 'WheelDown' para la rueda. Una tecla solo puede tener una
// acción (salvo editar + reiniciar la edición, ver canShare): al asignarla a otra, las dos se
// intercambian. Las acciones optional pueden quedarse sin tecla (Supr al asignar).
const KEY = 'stf_play_keys';
import { World } from '../World.js';

export const ACTIONS = [
    { id: 'forward', label: 'Avanzar', group: 'Movimiento', def: 'KeyW' },
    { id: 'back', label: 'Retroceder', group: 'Movimiento', def: 'KeyS' },
    { id: 'left', label: 'Izquierda', group: 'Movimiento', def: 'KeyA' },
    { id: 'right', label: 'Derecha', group: 'Movimiento', def: 'KeyD' },
    { id: 'sprint', label: 'Esprintar (mantener)', group: 'Movimiento', def: 'ShiftLeft' },
    { id: 'jump', label: 'Saltar / trepar / saltar del dirigible / ala delta', group: 'Movimiento', def: 'Space' },
    { id: 'crouch', label: 'Agacharse (esprintando: deslizarse)', group: 'Movimiento', def: 'ControlLeft' },
    { id: 'fire', label: 'Disparar / usar / colocar', group: 'Combate', def: 'Mouse0' },
    { id: 'aim', label: 'Apuntar (en construcción: material)', group: 'Combate', def: 'Mouse2' },
    { id: 'reload', label: 'Recargar (en construcción: girar rampa)', group: 'Combate', def: 'KeyR' },
    { id: 'pickaxe', label: 'Piqueta', group: 'Inventario', def: 'KeyF' },
    { id: 'rifle', label: 'Ranura 1', group: 'Inventario', def: 'Digit1' },
    { id: 'shotgun', label: 'Ranura 2', group: 'Inventario', def: 'Digit2' },
    { id: 'slot3', label: 'Ranura 3', group: 'Inventario', def: 'Digit3' },
    { id: 'slot4', label: 'Ranura 4', group: 'Inventario', def: 'Digit4' },
    { id: 'slot5', label: 'Ranura 5', group: 'Inventario', def: 'Digit5' },
    { id: 'interact', label: 'Coger objeto / abrir cofre', group: 'Inventario', def: 'KeyE' },
    { id: 'carry', label: 'Coger / soltar a un derribado', group: 'Inventario', def: 'KeyY' },
    { id: 'finish', label: 'Rematarte estando derribado (dúos de Reload, mantener)', group: 'Inventario', def: 'KeyK' },
    { id: 'inventory', label: 'Inventario (reordenar / tirar)', group: 'Inventario', def: 'Tab' },
    { id: 'cancel', label: 'Cancelar curación', group: 'Inventario', def: 'KeyH' },
    { id: 'build', label: 'Modo construcción (entrar / salir)', group: 'Construcción', def: 'KeyQ' },
    { id: 'wall', label: 'Muro', group: 'Construcción', def: 'KeyZ' },
    { id: 'floor', label: 'Suelo', group: 'Construcción', def: 'KeyX' },
    { id: 'ramp', label: 'Rampa', group: 'Construcción', def: 'KeyC' },
    { id: 'cone', label: 'Tejado', group: 'Construcción', def: 'KeyV' },
    { id: 'material', label: 'Cambiar material', group: 'Construcción', def: 'KeyG' },
    { id: 'edit', label: 'Editar pieza (entrar / confirmar)', group: 'Construcción', def: 'KeyT' },
    { id: 'edit2', label: 'Editar pieza (segunda tecla)', group: 'Construcción', def: 'WheelDown', optional: true },
    { id: 'editReset', label: 'Reiniciar edición (pieza entera, sin confirmar)', group: 'Construcción', def: 'WheelDown', optional: true },
    { id: 'map', label: 'Mapa grande (poner marcador)', group: 'Otros', def: 'KeyM' },
    { id: 'mute', label: 'Silenciar sonido', group: 'Otros', def: 'KeyN' },
    { id: 'orders', label: 'Órdenes al compañero (dúo, mantener)', group: 'Otros', def: 'KeyB' },
];
const BY_ID = Object.fromEntries(ACTIONS.map(a => [a.id, a]));
// Escape suelta el ratón (lo hace el navegador) y no se puede asignar
const RESERVED = new Set(['Escape']);
// Reiniciar la edición puede ir en la misma tecla que editar: editando reinicia, si no, edita
const canShare = (a, b) => (a === 'editReset') !== (b === 'editReset') && ['edit', 'edit2', 'editReset'].includes(a) && ['edit', 'edit2', 'editReset'].includes(b);

let binds = load();
const listeners = new Set();

function load() {
    const b = Object.fromEntries(ACTIONS.map(a => [a.id, a.def]));
    try {
        const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
        for (const [id, code] of Object.entries(saved)) if (BY_ID[id] && typeof code === 'string' && !RESERVED.has(code) && (code || BY_ID[id].optional)) b[id] = code;
    } catch (e) { /* sin almacenamiento o dato roto: por defecto */ }
    return b;
}
function save() {
    const diff = {};
    for (const a of ACTIONS) if (binds[a.id] !== a.def) diff[a.id] = binds[a.id];
    try { localStorage.setItem(KEY, JSON.stringify(diff)); } catch (e) { /* sin almacenamiento */ }
    listeners.forEach(f => f());
}

export const bindOf = (id) => binds[id];
// Acción de un código (o null). Shift / Ctrl derecho cuentan como el izquierdo si esa acción va en
// el izquierdo y el derecho no tiene otra.
export function actionOf(code) {
    if (!code) return null;
    for (const a of ACTIONS) if (binds[a.id] === code) return a.id;
    const twin = { ShiftRight: 'ShiftLeft', ControlRight: 'ControlLeft' }[code];
    if (twin) for (const a of ACTIONS) if (binds[a.id] === twin) return a.id;
    return null;
}
// Todas las acciones de un código (editar y reiniciar la edición pueden compartir tecla)
export const actionsOf = (code) => code ? ACTIONS.filter(a => binds[a.id] === code).map(a => a.id) : [];

// ¿Está pulsada ahora mismo la tecla de una acción? (para las que se mantienen: rematarse, Human.finishStep)
const down = new Set();
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    const typing = (t) => t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
    window.addEventListener('keydown', (e) => { if (!typing(e.target)) down.add(e.code); });
    window.addEventListener('keyup', (e) => down.delete(e.code));
    window.addEventListener('mousedown', (e) => down.add('Mouse' + e.button));
    window.addEventListener('mouseup', (e) => down.delete('Mouse' + e.button));
    window.addEventListener('blur', () => down.clear());
}
export const isDown = (id) => !isOpen() && [...down].some(c => actionOf(c) === id);

// Edición: confirmar al soltar el clic con el que se marcan las casillas (true) o pulsando otra
// vez la tecla de editar (false)
const EDIT_RELEASE_KEY = 'stf_play_edit_release';
let editRelease = (() => { try { return localStorage.getItem(EDIT_RELEASE_KEY) === '1'; } catch (e) { return false; } })();
export const editOnRelease = () => editRelease;
export function setEditOnRelease(v) {
    editRelease = !!v;
    try { localStorage.setItem(EDIT_RELEASE_KEY, editRelease ? '1' : '0'); } catch (e) { /* sin almacenamiento */ }
    listeners.forEach(f => f());
}
// Puertas: se abren solas al chocar con ellas (World.autoDoors: Builds.mapMoveBlocked)
const AUTO_DOOR_KEY = 'stf_play_autodoor';
let autoDoor = (() => { try { return localStorage.getItem(AUTO_DOOR_KEY) === '1'; } catch (e) { return false; } })();
World.autoDoors = autoDoor;
export function setAutoDoor(v) {
    World.autoDoors = autoDoor = !!v;
    try { localStorage.setItem(AUTO_DOOR_KEY, autoDoor ? '1' : '0'); } catch (e) { /* sin almacenamiento */ }
    listeners.forEach(f => f());
}
// Accesibilidad: los sonidos de los demás, dibujados en pantalla (SoundRadar.js)
const SEE_SOUND_KEY = 'stf_play_see_sound';
let seeSound = (() => { try { return localStorage.getItem(SEE_SOUND_KEY) === '1'; } catch (e) { return false; } })();
export const seeSounds = () => seeSound;
export function setSeeSounds(v) {
    seeSound = !!v;
    try { localStorage.setItem(SEE_SOUND_KEY, seeSound ? '1' : '0'); } catch (e) { /* sin almacenamiento */ }
    listeners.forEach(f => f());
}
// Inventario: para qué se guarda cada hueco de la barra ('' = libre). Las reglas, en Human.roomFor
const SLOT_KEY = 'stf_play_slots';
export const SLOT_KINDS = [['', 'Libre'], ['shotgun', 'Escopetas'], ['rifle', 'Fusiles'], ['pistol', 'Pistolas'], ['heal', 'Consumibles'], ['utility', 'Utilidad']];
let slotWant = (() => {
    let a = null;
    try { a = JSON.parse(localStorage.getItem(SLOT_KEY)); } catch (e) { /* sin almacenamiento */ }
    return [0, 1, 2, 3, 4].map(i => Array.isArray(a) && SLOT_KINDS.some(k => k[0] === a[i]) ? a[i] : '');
})();
export const slotWants = () => slotWant;
export function setSlotWant(i, kind) {
    slotWant = slotWant.map((k, j) => j === i ? kind : k);
    try { localStorage.setItem(SLOT_KEY, JSON.stringify(slotWant)); } catch (e) { /* sin almacenamiento */ }
    listeners.forEach(f => f());
}
export function isBound(code) { return actionOf(code) != null; }
export function onChange(f) { listeners.add(f); return () => listeners.delete(f); }

export function setBind(id, code) {
    if (!BY_ID[id] || RESERVED.has(code) || (!code && !BY_ID[id].optional)) return;
    const other = code && ACTIONS.find(a => a.id !== id && binds[a.id] === code && !canShare(a.id, id));
    if (other) {                                   // intercambio (si no se queda sin tecla una obligatoria)
        if (!binds[id] && !other.optional) return;
        binds[other.id] = binds[id];
    }
    binds[id] = code;
    save();
}
export function resetBinds() { binds = Object.fromEntries(ACTIONS.map(a => [a.id, a.def])); save(); }

// Nombre corto de una tecla para la interfaz
const NAMES = {
    Space: 'Espacio', ShiftLeft: 'Shift', ShiftRight: 'Shift dcho', ControlLeft: 'Ctrl', ControlRight: 'Ctrl dcho',
    AltLeft: 'Alt', AltRight: 'Alt Gr', Tab: 'Tab', CapsLock: 'Bloq Mayús', Enter: 'Intro', Backspace: 'Retroceso',
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Backquote: 'º', Minus: "'", Equal: '¡',
    BracketLeft: '`', BracketRight: '+', Semicolon: 'Ñ', Quote: '´', Backslash: 'Ç', Comma: ',', Period: '.', Slash: '-',
    IntlBackslash: '<', Mouse0: 'Clic izq.', Mouse1: 'Clic rueda', Mouse2: 'Clic dcho', Mouse3: 'Ratón 4', Mouse4: 'Ratón 5',
    WheelUp: 'Rueda ↑', WheelDown: 'Rueda ↓',
};
export function keyName(code) {
    if (!code) return '—';
    if (NAMES[code]) return NAMES[code];
    if (code.startsWith('Key')) return code.slice(3);
    if (code.startsWith('Digit')) return code.slice(5);
    if (code.startsWith('Numpad')) return 'Num ' + code.slice(6);
    return code;
}
export const keyOf = (id) => keyName(binds[id]);

// ---------- Ventana para cambiar los controles ----------
let modal = null, capturing = null;
export const isOpen = () => !!modal && modal.style.display !== 'none';

function css() {
    if (document.getElementById('ctl-css')) return;
    const s = document.createElement('style');
    s.id = 'ctl-css';
    s.textContent = `
.ctl-modal { position: fixed; inset: 0; z-index: 100000; background: rgba(2,6,23,0.78); display: flex; align-items: center; justify-content: center; font-family: inherit; color: #e2e8f0; }
.ctl-box { background: #0f172a; border: 1px solid #334155; border-radius: 14px; width: min(560px, 94vw); max-height: 88vh; display: flex; flex-direction: column; box-shadow: 0 20px 60px rgba(0,0,0,0.6); }
.ctl-head { display: flex; align-items: center; justify-content: space-between; padding: 14px 18px; border-bottom: 1px solid #1e293b; }
.ctl-head h2 { margin: 0; font-size: 1.1rem; }
.ctl-body { overflow-y: auto; padding: 6px 18px 12px; }
.ctl-group { font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.08em; color: #f97316; margin: 14px 0 6px; font-weight: 800; }
.ctl-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 4px 0; font-size: 0.9rem; }
.ctl-note { display: block; margin-top: 2px; color: #94a3b8; font-size: 0.76rem; }
.ctl-key { min-width: 104px; padding: 6px 10px; border-radius: 7px; border: 1px solid #475569; background: #1e293b; color: #fff; font-weight: 700; font-family: inherit; cursor: pointer; }
.ctl-key:hover { border-color: #f97316; }
.ctl-key.wait { background: #f97316; border-color: #f97316; animation: ctl-pulse 0.9s infinite alternate; }
@keyframes ctl-pulse { to { opacity: 0.6; } }
.ctl-foot { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 18px; border-top: 1px solid #1e293b; font-size: 0.78rem; color: #94a3b8; }
.ctl-btn { padding: 8px 14px; border-radius: 8px; border: 1px solid #475569; background: #1e293b; color: #fff; font-weight: 700; cursor: pointer; font-family: inherit; }
.ctl-btn.ok { background: #f97316; border-color: #f97316; }`;
    document.head.appendChild(s);
}

const slotRows = () => `<div class="ctl-group">Inventario: reservar huecos</div>
    <small class="ctl-note">Lo que cojas va solo al hueco reservado para su clase. Si ya hay un arma igual, la nueva se queda ese hueco y la otra pasa a uno libre; si solo quedan huecos reservados para otra cosa, se cambian y la vieja cae al suelo.</small>`
    + slotWant.map((w, i) => `<div class="ctl-row"><span>Hueco ${i + 1}</span><select class="ctl-key" data-slot="${i}">${SLOT_KINDS.map(([id, name]) => `<option value="${id}" ${id === w ? 'selected' : ''}>${name}</option>`).join('')}</select></div>`).join('');

function render() {
    let html = `<div class="ctl-group">Accesibilidad</div><div class="ctl-row"><span>Ver los sonidos en pantalla (para personas sordas)<small class="ctl-note">Pasos, disparos, curas, recargas... de otros jugadores, como símbolos alrededor de la mira hacia donde suenan.</small></span><button class="ctl-key" data-act="seesound">${seeSound ? 'Sí' : 'No'}</button></div>`, group = '';
    for (const a of ACTIONS) {
        if (a.group !== group) {
            if (group === 'Inventario') html += slotRows();
            group = a.group; html += `<div class="ctl-group">${group}</div>`;
        }
        const wait = capturing === a.id;
        html += `<div class="ctl-row"><span>${a.label}</span><button class="ctl-key ${wait ? 'wait' : ''}" data-id="${a.id}">${wait ? (a.optional ? 'Tecla… (Supr = ninguna)' : 'Tecla, botón o rueda…') : keyOf(a.id)}</button></div>`;
        if (a.id === 'editReset') {
            html += `<div class="ctl-row"><span>Abrir puertas al chocar</span><button class="ctl-key" data-act="autodoor">${autoDoor ? 'Sí' : 'No'}</button></div>`;
            html += `<div class="ctl-row"><span>Confirmar la edición</span><button class="ctl-key" data-act="editrelease">${editRelease ? 'Al soltar el clic' : 'Pulsando otra vez'}</button></div>`;
        }
    }
    modal.querySelector('.ctl-body').innerHTML = html;
}

// Captura de la tecla/botón (en fase de captura, para que el juego no la reciba)
function grab(code, e) {
    if (!capturing) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (code === 'Delete' && BY_ID[capturing].optional) setBind(capturing, '');
    else if (code !== 'Escape') setBind(capturing, code);
    capturing = null;
    render();
}
const onKey = (e) => {
    if (!isOpen()) return;
    if (capturing) return grab(e.code, e);
    if (e.code === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); closeControls(); return; }
    e.stopImmediatePropagation();     // con la ventana abierta el juego no recibe teclas
};
let lastGrab = 0;
const onMouse = (e) => {
    if (!isOpen()) return;
    if (e.button === 3 || e.button === 4 || e.button === 1) e.preventDefault();
    if (!capturing || e.button < 0) return;
    if (Date.now() - lastGrab < 60) return;            // pointerdown + mousedown del mismo botón
    lastGrab = Date.now();
    grab('Mouse' + e.button, e);
    // El clic izquierdo que sigue a este mousedown no debe volver a abrir la captura (los demás
    // botones no generan 'click')
    if (e.button === 0) { modal._skipClick = true; setTimeout(() => { modal._skipClick = false; }, 400); }
};

export function openControls() {
    css();
    if (!modal) {
        modal = document.createElement('div');
        modal.className = 'ctl-modal';
        modal.innerHTML = `<div class="ctl-box">
            <div class="ctl-head"><h2>⌨️ Controles</h2><button class="ctl-btn" data-act="close">✕</button></div>
            <div class="ctl-body"></div>
            <div class="ctl-foot"><span>Pulsa una casilla y luego la tecla, el botón del ratón o la rueda. Esc cancela.<br>Se guarda en este navegador.</span>
            <span style="display:flex;gap:8px"><button class="ctl-btn" data-act="reset">Restablecer</button><button class="ctl-btn ok" data-act="close">Listo</button></span></div>
        </div>`;
        document.body.appendChild(modal);
        modal.addEventListener('click', (e) => {
            if (modal._skipClick) { modal._skipClick = false; return; }
            const k = e.target.closest('.ctl-key[data-id]');
            if (k) {
                e.stopPropagation();
                capturing = k.dataset.id;
                render();
                return;
            }
            const act = e.target.closest('[data-act]')?.dataset.act;
            if (act === 'close' && !capturing) closeControls();
            if (act === 'reset' && !capturing) { resetBinds(); render(); }
            if (act === 'editrelease' && !capturing) { setEditOnRelease(!editRelease); render(); }
            if (act === 'seesound' && !capturing) { setSeeSounds(!seeSound); render(); }
            if (act === 'autodoor' && !capturing) { setAutoDoor(!autoDoor); render(); }
            if (e.target === modal && !capturing) closeControls();
        });
        modal.addEventListener('change', (e) => { const s = e.target.closest('[data-slot]'); if (s) setSlotWant(+s.dataset.slot, s.value); });
        modal.addEventListener('contextmenu', (e) => e.preventDefault());
        window.addEventListener('keydown', onKey, true);
        window.addEventListener('pointerdown', onMouse, true);
        window.addEventListener('mousedown', onMouse, true);
        // Botones laterales (atrás / adelante) y clic de rueda: sin su acción del navegador
        for (const t of ['mouseup', 'pointerup', 'auxclick']) window.addEventListener(t, (e) => {
            if (isOpen() && (e.button === 1 || e.button === 3 || e.button === 4)) { e.preventDefault(); e.stopImmediatePropagation(); }
        }, true);
        window.addEventListener('wheel', (e) => {
            if (!isOpen() || !capturing || !e.deltaY) return;
            e.preventDefault();
            grab(e.deltaY < 0 ? 'WheelUp' : 'WheelDown', e);
        }, { capture: true, passive: false });
    }
    capturing = null; modal._skipClick = false;
    if (document.pointerLockElement) document.exitPointerLock();
    modal.style.display = 'flex';
    render();
}

export function closeControls() {
    if (!modal) return;
    capturing = null;
    modal.style.display = 'none';
}
