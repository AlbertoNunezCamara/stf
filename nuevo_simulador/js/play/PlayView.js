// Vista del modo Jugar: el mismo mundo 3D del simulador, pero con cámara en tercera persona
// pegada al jugador humano, ratón para apuntar (pointer lock) y un HUD propio.
import { SoundRadar } from './SoundRadar.js';
import { EventSounds, HIT_WHIZ } from './EventSounds.js';
import { foreseen, vigiaFree } from '../vigias.js';
import { gliderFold } from '../Gliders3D.js';
import * as THREE from 'three';
import { Viewer3D, poseUpper, SWING_MS } from '../Viewer3D.js';
import { GUNS, isGun, poseWeapon, reloadProgress, aimedMuzzle } from '../Weapons3D.js';
import { S, HALF, groundAt, terrainAt, biomeAt, roadAt, BIOME, POI_VISUAL_SCALE, toWorldX, toWorldZ, waterSurfaceAt, SEA_LEVEL } from '../Terrain3D.js';
import { MAP_LIFT, MAP_TOP, mapPhoto } from '../mapImage.js';
import { SPOT_COORDS, SPOTS, CITY_AREAS, WEAPONS, ITEMS } from '../constants_utils.js';
import { World } from '../World.js';
import { stormClosed } from '../stormConfig.js';
import { DEATH_MS } from '../DeathDrone3D.js';
import { makeGeometries } from '../Builds3D.js';
import { TILE, DIRS, bottomOf, segmentHit, mapHit, damagedNear } from '../Builds.js';
import * as Human from './Human.js';
import * as Orders from './Orders.js';
import * as Reload from '../Reload.js';
import { badgeHtml, paintBadge } from './pointsBadge.js';
import { toastQueue } from './pointsToast.js';
import * as Sound from './Sound.js';
import { unitsLeft } from '../reloadRules.js';
import { ITEM_NAMES, ITEM_ICONS, RARITY, MAT_NAMES, itemIconHtml, itemRarity } from './names.js';
import { openLook } from '../lookPicker.js';
import * as Controls from './controls.js';
import * as Loot from '../Loot.js';
import * as Stamina from '../Stamina.js';
import * as Cloak from '../Cloak.js';
import { LoadingScreen } from './LoadingScreen.js';
import { canDrop } from '../bus.js';

const LOOK = 0.0024;          // rad por píxel (con sensibilidad 1)
const loadNum = (k, d) => { try { const v = parseFloat(localStorage.getItem(k)); return isFinite(v) ? v : d; } catch (e) { return d; } };
const saveNum = (k, v) => { try { localStorage.setItem(k, String(v)); } catch (e) { /* nada */ } };
const CAM_DIST = 3.4, CAM_DIST_AIM = 2.7, CAM_DIST_AIR = 11, CAM_DIST_BUS = 42;
const CAM_SIDE = 0.6, CAM_UP = 1.62;   // a la derecha del cuerpo y sobre los pies (m): el personaje, a la izquierda de la mira y más de medio alto de pantalla
// Campo de visión vertical (grados): 50,5 son 80° a lo ancho en 16:9
const FOV = { base: 50.5, aim: 36, sprint: 53, slide: 55, glide: 58, dive: 70, bus: 70 };
// Acciones (js/play/controls.js) -> posición de la barra (0-4, según el orden del jugador) / piqueta
const SLOT_ACTS = { rifle: 0, shotgun: 1, slot3: 2, slot4: 3, slot5: 4, pickaxe: 'PICKAXE' };
const POS_ACTS = ['rifle', 'shotgun', 'slot3', 'slot4', 'slot5'];   // acción (tecla) de cada posición
const AMMO_NAMES = { RIFLE: 'Munición de fusil y pistola', SHOTGUN: 'Munición de escopeta' };
const BUILD_ACTS = { wall: 'wall', floor: 'floor', ramp: 'ramp', cone: 'cone' };
const BUILD_NAMES = { wall: 'Muro', floor: 'Suelo', ramp: 'Rampa', cone: 'Tejado' };
const BUILD_ORDER = ['wall', 'floor', 'ramp', 'cone'];
const BUILD_ICONS = { wall: '▮', floor: '▬', ramp: '◢', cone: '▲' };
const STRIP_MATS = new Map(); // material de la franja de rareza del arma (uno por color)
// Iconos propios del HUD (SVG en línea, color con currentColor)
const svg = (body) => `<svg viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
const HUD_SVG = {
    clock: svg('<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.4"/><path d="M12 7v5l3.5 2" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>'),
    person: svg('<circle cx="12" cy="7.5" r="4" fill="currentColor"/><path d="M4 21c0-4.4 3.6-7.5 8-7.5s8 3.1 8 7.5z" fill="currentColor"/>'),
    target: svg('<circle cx="12" cy="12" r="7" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M12 1.5v6M12 16.5v6M1.5 12h6M16.5 12h6" stroke="currentColor" stroke-width="2.2"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/>'),
    surge: svg('<path d="M12 2.2 22.6 20.6H1.4z" fill="currentColor"/><path d="M13.4 7.5 8.6 14h3.2l-1.2 5 4.8-6.6h-3.2z" fill="#0f172a"/>'),
};
// Casilla de la cuadrícula del mapa (columnas A–J, filas 1–10)
const gridRef = (x, y) => 'ABCDEFGHIJ'[Math.max(0, Math.min(9, Math.floor(x / 10)))] + Math.max(1, Math.min(10, Math.floor(y / 10) + 1));
// Sitio con nombre en el que estás (dentro de su zona), o null
const placeAt = (x, y) => {
    let best = null, bd = 1e9;
    for (const [name, area] of Object.entries(CITY_AREAS)) {
        const c = SPOT_COORDS[name];
        if (!c) continue;
        const rx = (area.radius || area.w / 2) * POI_VISUAL_SCALE + 0.5, ry = (area.radius || area.h / 2) * POI_VISUAL_SCALE + 0.5;
        const dx = (x - c.x) / rx, dy = (y - c.y) / ry;
        const d = area.radius ? Math.hypot(dx, dy) : Math.max(Math.abs(dx), Math.abs(dy));
        if (d <= 1 && d < bd) { bd = d; best = name; }
    }
    return best;
};
const esc = (s) => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

// Retroceso de la cámara al disparar (rad): [hacia arriba, a cada lado como mucho]. La pistola, el de su rareza
// (WEAPONS: recoil y recoilH, en grados), igual apuntando que sin apuntar
const CAM_KICK = { RIFLE: 0.011, SHOTGUN: 0.065 };
function camKick(p) {
    const cfg = WEAPONS[p.lastWeaponUsed], w = Human.heldWeapon(p), rad = Math.PI / 180;
    const st = cfg && cfg.recoilH != null && (cfg.stats[w && w.type === cfg.type ? w.rarity : 'COMUN'] || cfg.stats.COMUN);
    if (st) return [st.recoil * rad, cfg.recoilH * rad];
    const k = (CAM_KICK[p.lastWeaponUsed] || CAM_KICK.RIFLE) * (p.ads ? 0.6 : 1);
    return [k, k * 0.4];
}
// ¿Ha sido la última bala del cargador de la pistola?
const lastRound = (p) => p.lastWeaponUsed === 'PISTOL' && !!p._ammo && p._ammo.PISTOL === 0;

// Aviso de que te han dado: un arco pequeño alrededor de la mira, hacia quien ha sido. Rojo si quita vida, azul si solo escudo
const HIT_ARC = `<svg viewBox="-30 -136 60 16" fill="none" stroke-linecap="round"><path class="o" d="M-20.3 -128.4A130 130 0 0 1 20.3 -128.4"/><path d="M-20.3 -128.4A130 130 0 0 1 20.3 -128.4"/></svg>`;

export class PlayView extends Viewer3D {
    constructor(container, getMatch, getHuman) {
        super(container, getMatch);
        this.getHuman = getHuman;
        this.cameraMode = 'free';           // el control de cámara es nuestro (no OrbitControls ni director)
        this.controls.enabled = false;
        this.look = { yaw: 0, pitch: -0.15 };
        this.firing = false;
        this.aiming = false;
        this.spectating = false;
        this.feed = [];
        this._hudCache = {};
        this.buildKind = null;           // pieza elegida en modo construcción (null = armas)
        this.lastBuildKind = 'wall';
        this.makeGhost();
        this.makeFx();
        // Órdenes al compañero y E para reanimarle / rebootearle: en toda vista jugable (partida suelta,
        // torneo, carrera y online), no solo en jugar.html
        Orders.install(getMatch, getHuman, this);
        this.kick = 0; this.kickYaw = 0;   // retroceso (rad), se recupera solo
        this.dmgNums = [];
        this.sens = loadNum('stf_play_sens', 1);       // sensibilidad del ratón
        this.adsSens = loadNum('stf_play_ads', 0.6);   // multiplicador al apuntar
        // Los impactos se calculan contra lo que se ve y las balas salen del cañón (ver Human.js)
        Human.setViewHooks({ posOf: (e) => this.visualPos(e), muzzleOf: (pl) => this.muzzleOf(pl) });
    }

    // Dónde se dibuja a un jugador ahora mismo (en coordenadas de la simulación)
    visualPos(e) {
        if (!this.running) return null;
        const a = this.actors.get(e.id);
        if (!a || !a.placed || !a.group.visible || e.isFlying) return null;
        return { x: (a.pos.x + HALF) / S, y: (a.pos.z + HALF) / S, z: a.pos.y };
    }

    // Punta del cañón del arma que lleva en la mano (metros, como los rayos de Human.js)
    muzzleOf(p) {
        if (!this.running) return null;
        const a = this.actors.get(p.id);
        const kind = a && a.heldKind;
        if (!isGun(kind) || !a.held[kind].visible) return null;
        const own = p === this.human();
        const v = aimedMuzzle(a, kind, own ? this.look.pitch : p.lookPitch, p.ads, new THREE.Vector3());
        if (own) this._muzzle = v;
        return [v.x + HALF, v.y, v.z + HALF];
    }

    // Tu muñeco (de pie y en el suelo) lo anima updateActors de aquí, no el visor
    // Los rivales invisibles no se dibujan mientras juegas (tampoco cuando miras a tu compañero o esperas a reaparecer)
    veilOf(p, now) {
        const v = super.veilOf(p, now), me = this.human();
        if (!v || !me || (this.spectating && !this.mateCam && !this.waitCam)) return v;
        return Cloak.hides(p, me, now) ? 2 : v;
    }
    posedByView(p) { return !this.spectating && p === this.human(); }

    ownActor() { const p = !this.spectating && this.human(); return p ? this.actors.get(p.id) : null; }

    // Luz de tu fogonazo (lo demás de los disparos, en Shots3D.js)
    makeFx() {
        this.flashLight = new THREE.PointLight('#ffb347', 0, 12, 2); // siempre en la escena (sin recompilar shaders)
        this.scene.add(this.flashLight);
        this.flashUntil = 0;
    }

    // Tus balas se dibujan al disparar, desde _impacts (salvo espectando)
    updateTracers(match) {
        const p = !this.spectating && this.human();
        super.updateTracers(match, p ? p.id : null);
    }

    updateFx(now) {
        const left = this.flashUntil - now;
        this.flashLight.intensity = left > 0 ? 14 * Math.min(1, left / 50) : 0;
    }

    // Pieza fantasma: muestra dónde irá la pieza (azul si cabe, roja si no), con el contorno
    // marcado y vista también a través de otras construcciones (más tenue)
    makeGhost() {
        const geos = makeGeometries();
        this.ghostOk = new THREE.MeshBasicMaterial({ color: '#56c8ff', transparent: true, opacity: 0.45, depthWrite: false });
        this.ghostBad = new THREE.MeshBasicMaterial({ color: '#f87171', transparent: true, opacity: 0.4, depthWrite: false });
        const behind = (c) => new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.16, depthWrite: false, depthTest: false });
        const edge = (c) => new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: 0.95, depthTest: false });
        this.ghostMats = { ok: [behind('#56c8ff'), edge('#d6f3ff')], bad: [behind('#f87171'), edge('#ffd0d0')] };
        this.ghost = {};
        for (const k of BUILD_ORDER) {
            const m = new THREE.Mesh(geos[k], this.ghostOk);
            m.visible = false;
            m.renderOrder = 4;
            const back = new THREE.Mesh(geos[k], this.ghostMats.ok[0]);
            back.renderOrder = 3;
            const lines = new THREE.LineSegments(new THREE.EdgesGeometry(geos[k], 20), this.ghostMats.ok[1]);
            lines.renderOrder = 6;
            m.add(back, lines);
            m.userData.parts = [back, lines];
            this.scene.add(m);
            this.ghost[k] = m;
        }
    }

    // Entrar / salir del modo construcción
    setBuild(kind) {
        const p = this.human();
        this.buildKind = kind;
        if (kind) this.lastBuildKind = kind;
        if (p) {
            if (p.buildMode && !kind) Human.drawWeapon(p);
            p.buildMode = kind;
            if (kind) Human.cancelUse(p);
            p._switchAt = Date.now();
        }
        this.firing = false;
    }

    updateGhost() {
        const p = this.human();
        for (const k of BUILD_ORDER) this.ghost[k].visible = false;
        if (!p || !this.buildKind || !this.match || !Human.canBuild(p) || this.spectating || p.editing) return;
        const kind = this.buildKind;
        // Solo se enseña donde se puede poner (en rojo, si faltan materiales)
        const q = Human.buildPreview(this.match, p, kind, this.look.yaw, this.look.pitch);
        if (!q) return;
        const ok = !!Human.buildMat(p);
        const g = this.ghost[kind];
        let mx = (q.gx + 0.5) * TILE, my = (q.gy + 0.5) * TILE, ry = 0;
        if (kind === 'wall') {
            mx += DIRS[q.dir][0] * TILE / 2;
            my += DIRS[q.dir][1] * TILE / 2;
            ry = q.dir === 1 || q.dir === 3 ? Math.PI / 2 : 0;
        } else if (kind === 'ramp') ry = [Math.PI, Math.PI / 2, 0, -Math.PI / 2][q.dir];
        g.position.set(toWorldX(mx), bottomOf(q), toWorldZ(my));
        g.rotation.set(0, ry, 0);
        g.scale.setScalar(1.02);
        g.material = ok ? this.ghostOk : this.ghostBad;
        const gm = ok ? this.ghostMats.ok : this.ghostMats.bad;
        g.userData.parts[0].material = gm[0];
        g.userData.parts[1].material = gm[1];
        g.visible = true;
    }

    // ---------- Entrada ----------
    initKeyboard() {
        this.keys = new Set();
        const el = this.renderer.domElement;
        // Pulsar / soltar una tecla o botón del ratón ('Mouse0'…), según los controles configurados
        this.press = (code, repeat = false) => {
            this.keys.add(code);
            const act = Controls.actionOf(code);
            if (!act) return;
            if (act === 'mute' && !repeat) {
                const mp = this.human();
                const muted = Sound.toggleMute();
                const k = Controls.keyOf('mute');
                if (mp) mp._note = { text: muted ? `🔇 Sonido desactivado (${k})` : `🔊 Sonido activado (${k})`, at: Date.now() };
            }
            if (act === 'map' && !repeat) { this.toggleBigMap(); return; }
            if (this.mapOpen) return;                  // con el mapa grande abierto no se juega
            const p = this.human();
            if (!p || !p.alive || this.spectating) return;
            const m = this.match;
            if (act === 'jump' && !repeat) {
                if (p.inBus) p.input.jump = true;      // saltar del dirigible
                else if (p.isFlying) Human.toggleGlider(p);   // abrir / guardar el ala delta
                else p.input.jumpAt = p.input.climbAt = Date.now();   // (climbAt, para trepar, no se renueva al mantener) salto con margen: vale pulsarlo justo antes de aterrizar
            }
            if (act === 'crouch' && !repeat) Human.crouchPress(p);   // agacharse / deslizarse esprintando
            if (repeat && !BUILD_ACTS[act]) return;
            // Con un derribado a cuestas: sacar algo o construir lo suelta
            if (p.carrying != null && m && (act in SLOT_ACTS || BUILD_ACTS[act] || act === 'build' || act === 'edit' || act === 'edit2')) Human.carry(m, p);
            // Editando, cambiar de arma o de pieza sale de la edición (y no coloca nada con esa pulsación)
            if (p.editing && (act in SLOT_ACTS || BUILD_ACTS[act] || act === 'build')) {
                Human.leaveEdit(m, p);
                if (BUILD_ACTS[act]) { if (!repeat) this.setBuild(BUILD_ACTS[act]); return; }
            }
            if (act in SLOT_ACTS) {
                if (this.buildKind) this.setBuild(null);
                const v = SLOT_ACTS[act];
                Human.selectSlot(p, typeof v === 'number' ? Human.slotAt(p, v) : v);
            }
            if (act === 'inventory') { this.toggleInventory(); if (!this.invOpen) this.relock(); }
            if (BUILD_ACTS[act]) {
                // Muro/suelo/rampa/tejado: elige la pieza (y entra en construcción). Si ya estaba elegida, la coloca.
                const k = BUILD_ACTS[act];
                if (this.buildKind === k && m) Human.build(m, p, k, this.look.yaw, this.look.pitch);
                else if (!repeat) this.setBuild(k);
            }
            if (act === 'build') this.setBuild(this.buildKind ? null : this.lastBuildKind);
            if (act === 'interact' && m) Human.interact(m, p);
            if (act === 'carry' && m) Human.carry(m, p);
            if (act === 'reload') {
                if (p.editing && m) Human.editReset(m, p);                     // edición: pieza entera
                else if (this.buildKind) p.rampRot = ((p.rampRot || 0) + 1) % 4;   // girar la rampa
                else Human.reload(p);
            }
            if (act === 'material') Human.cycleMat(p);
            if ((act === 'edit' || act === 'edit2' || act === 'editReset') && m) this.editPress(code);
            if (act === 'cancel') Human.cancelUse(p);
            if (act === 'fire') {
                this.firing = true;
                if (p.editing) { if (m) Human.editAim(m, p, this.ray(), true); }   // marca casillas (y cada frame, arrastrando)
                else if (this.buildKind && m) Human.build(m, p, this.buildKind, this.look.yaw, this.look.pitch);
                else if (m) Human.primary(m, p, this.ray());
            }
            if (act === 'aim') {
                if (this.buildKind) Human.cycleMat(p);                         // en construcción: cambia material
                else this.aiming = true;
            }
        };
        this.release = (code) => {
            this.keys.delete(code);
            const act = Controls.actionOf(code);
            if (act === 'fire') {
                // Editar al soltar: soltar el clic con el que se marcan las casillas confirma
                const p = this.human();
                if (this.firing && p && p.editing && this.match && Controls.editOnRelease()) {
                    Human.editAim(this.match, p, this.ray(), true);
                    Human.editFront(this.match, p, this.ray());
                }
                this.firing = false;
            }
            if (act === 'aim') this.aiming = false;
        };
        // Teclas de edición (editar, segunda tecla de editar, reiniciar; pueden compartir tecla).
        // Editando, reiniciar tiene prioridad: deja la pieza entera sin confirmar. Si no, la tecla
        // de editar entra en edición o la confirma (también se confirma al soltar el clic si está
        // elegido "editar al soltar").
        this.editPress = (code) => {
            const p = this.human(), m = this.match;
            if (!p || !m) return;
            const acts = Controls.actionsOf(code), g = code.startsWith('Wheel') ? this._wheelTurn : null;
            // (g.entered: invitado en red, que aún no sabe que ya está editando)
            if (acts.includes('editReset') && (p.editing || (g && g.entered && p.netSend))) {
                Human.editReset(m, p);
                if (g) g.done = true;
                return;
            }
            if (g) { if (acts.includes('editReset')) g.entered = true; else g.done = true; }
            if (acts.includes('edit') || acts.includes('edit2')) {
                // Construyendo con el clic mantenido: ese clic no marca casillas ni confirma al soltarlo
                if (!p.editing && this.buildKind) this.firing = false;
                Human.editFront(m, p, this.ray());
            }
        };
        // Rueda en las teclas de edición: el primer paso edita y el segundo reinicia, al momento y por
        // rápido que vayan (el navegador puede juntar varios pasos en un evento, o partir uno en
        // varios: se cuentan pasos de verdad). Lo que siga girando después no hace nada.
        this.wheelEdit = (code, e) => {
            const now = performance.now(), steps = Math.abs(e.wheelDeltaY || 0) / 120 || Math.abs(e.deltaY) / 100;
            let g = this._wheelTurn;
            if (!g || g.code !== code || now - g.at > 180) g = this._wheelTurn = { code, sum: 0, n: 0, entered: false, done: false };
            g.at = now;
            g.sum += steps;
            const want = Math.min(8, Math.max(1, Math.floor(g.sum + 0.05)));
            while (g.n < want && !g.done) { g.n++; this.press(code); this.release(code); }
        };
        this.onKeyDown = (e) => {
            if (!this.running || Controls.isOpen()) return;
            const t = e.target;
            if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
            Sound.unlock();
            if (e.code === 'Escape') this._relock = false;
            if (e.code === 'Escape' && this.mapOpen) { this.toggleBigMap(false); return; }
            // Con Ctrl pulsado se dejan pasar los atajos del navegador, salvo si Ctrl es una tecla del
            // juego (agacharse): entonces Ctrl+S, Ctrl+D… tampoco hacen nada (Ctrl+W no se puede
            // bloquear: main.js pide confirmación antes de cerrar la pestaña en mitad de la partida)
            const ctrlInGame = Controls.actionOf('ControlLeft') || Controls.actionOf('ControlRight');
            if (e.code === 'Tab' || (Controls.isBound(e.code) && (!e.ctrlKey || ctrlInGame) && !e.metaKey)) e.preventDefault();
            this.press(e.code, e.repeat);
        };
        this.onKeyUp = (e) => this.release(e.code);
        this.onBlur = () => { this.keys.clear(); this.firing = false; };
        window.addEventListener('keydown', this.onKeyDown);
        window.addEventListener('keyup', this.onKeyUp);
        window.addEventListener('blur', this.onBlur);

        // Ratón: clic = capturar el puntero; con él capturado, mover = mirar, botones = disparar/apuntar
        // Si el navegador no deja capturar el ratón (algunos visores embebidos), se mira arrastrando.
        this.noLock = false;
        this._hadLock = false;       // (si ya lo dejó una vez, un rechazo es pasajero: Chrome no lo permite justo después de Esc)
        const noLock = () => { if (!this._hadLock) this.noLock = true; };
        this.lockPointer = () => {
            if (this.spectating || this.noLock || document.pointerLockElement === el || !el.requestPointerLock) return;
            const plain = () => {
                try {
                    const r = el.requestPointerLock();
                    if (r && r.catch) r.catch(noLock);
                } catch (e) { noLock(); }
            };
            // Movimiento del ratón en bruto (sin la aceleración del sistema): apuntar es más fiable
            try {
                const r = el.requestPointerLock({ unadjustedMovement: true });
                if (r && r.catch) r.catch((err) => { if (err && err.name === 'NotSupportedError') plain(); else noLock(); });
            } catch (e) { plain(); }
        };
        document.addEventListener('pointerlockerror', noLock);
        // Al cerrar el inventario se sigue jugando: se captura otra vez el ratón, sin el aviso de "Haz clic para jugar"
        // (_relock lo calla hasta que se captura, o hasta que se pulsa Esc para verlo)
        this.relock = () => {
            if (!this.running || this.spectating) return;
            this._relock = true;
            this.lockPointer();
        };
        el.addEventListener('click', this.lockPointer);
        // (cualquier clic, no solo sobre el juego: si no, quien entra sin pinchar en el mapa no oye nada)
        window.addEventListener('pointerdown', () => { if (this.running) Sound.unlock(); }, true);
        const locked = () => document.pointerLockElement === el;
        document.addEventListener('mousemove', (e) => {
            if (!locked() && !(this.noLock && e.buttons)) return;
            const k = this.sens * (this.aiming ? this.adsSens : 1) * (locked() ? 1 : 1.6);
            this.look.yaw -= e.movementX * LOOK * k;
            this.look.pitch = Math.max(-1.35, Math.min(1.25, this.look.pitch - e.movementY * LOOK * k));
        });
        el.addEventListener('mousedown', (e) => {
            if ((!locked() && !this.noLock) || Controls.isOpen()) return;
            e.preventDefault();
            this.press('Mouse' + e.button);
        });
        window.addEventListener('mouseup', (e) => {
            // Los botones laterales no deben hacer "atrás / adelante" en el navegador mientras juegas
            if (this.running && (e.button === 3 || e.button === 4)) e.preventDefault();
            this.release('Mouse' + e.button);
        });
        el.addEventListener('auxclick', (e) => e.preventDefault());
        document.addEventListener('pointerlockchange', () => {
            if (locked()) {
                this._hadLock = true;
                this._relock = false;
                if (this.invOpen) document.exitPointerLock();    // (abierto otra vez antes de que llegara la captura)
            } else if (this._relock && !this.invOpen) this.lockPointer();   // (cerrado antes de que se soltara)
            if (document.pointerLockElement !== el) { this.firing = false; this.aiming = false; }
        });
        el.addEventListener('wheel', (e) => {
            if (!e.deltaY || Controls.isOpen()) return;
            // Rueda asignada a una acción en los controles: un toque de esa acción por cada paso
            const code = e.deltaY < 0 ? 'WheelUp' : 'WheelDown';
            const act = Controls.actionOf(code);
            if (act === 'edit' || act === 'edit2' || act === 'editReset') { e.preventDefault(); this.wheelEdit(code, e); return; }
            if (act) { e.preventDefault(); this.press(code); this.release(code); return; }
            const p = this.human();
            if (!p || !p.alive || this.spectating) return;
            if (p.editing) Human.leaveEdit(this.match, p);   // cambiar de pieza o arma sale de la edición
            if (this.buildKind) {
                const i = BUILD_ORDER.indexOf(this.buildKind);
                this.setBuild(BUILD_ORDER[(i + (e.deltaY > 0 ? 1 : 3)) % 4]);
            } else Human.cycleSlot(p, e.deltaY > 0 ? 1 : -1);
        });
    }

    setCameraMode(mode) {
        if (!this.spectating || this.mateCam || this.waitCam) return; // jugando (o mirando a tu dúo), la cámara está fija
        this.cameraMode = mode;
        this.controls.enabled = mode !== 'free';
    }

    // Al dejar de dibujar (salir al torneo, perder el foco...): que no siga corriendo ni disparando
    stop() {
        super.stop();
        this.stopRebootSounds();
        this.firing = this.aiming = false;
        const p = this.getHuman && this.getHuman();
        if (p && p.input) { p.input.dx = p.input.dy = 0; p.input.sprint = false; p.input.jump = false; p.input.jumpAt = 0; }
        if (p) p._vel = [0, 0];
        if (p) p.ads = false;
    }

    // Empezar a jugar (otra) partida con esta vista: deja de espectar y reinicia el estado
    playMatch() {
        Sound.unlock();               // (se llega con el clic de JUGAR: el audio, listo desde ya)
        this.setMateCam(false);
        this.waitCam = false; this.hud.classList.remove('wait-cam'); this._cutSeen = 0;
        this.spectating = false;
        this.stopRebootSounds();
        this._ev = null;
        this.cameraMode = 'free';
        this.controls.enabled = false;
        this.hudPlay.style.display = '';
        this.setBuild(null);
        this.firing = this.aiming = false;
        this.feed = [];
        this._hudCache = {};
        this._ev = null;
        this._farm = null;
        this._elimAt = 0;
        this._inv = null;
        this.picks = [];
        this.dmgMarks = [];
        this.toggleInventory(false);
        this.pin = null;
        this.toggleBigMap(false);
        const m = this.getMatch();
        if (m && m.bus) this.look.yaw = Math.atan2(-(m.bus.endX - m.bus.startX), -(m.bus.endY - m.bus.startY));
        this.look.pitch = -0.35;
        this.updateLoading();         // (ya: el primer frame puede tardar)
    }

    // Dúos: has caído pero tu compañero sigue en pie -> la cámara se queda con él hasta que caiga
    // también (o te reviva en una furgoneta, y vuelves a jugar). Siguen su tarjeta y los puntos.
    updateMateCam(p) {
        const mate = p && p.teammate, want = !!(mate && !p.alive && mate.alive && !this.dying(p));
        if (want && !this.mateCam && !this.spectating) {
            this.toggleInventory(false);
            this.setBuild(null);
            this.firing = this.aiming = false;
            this.spectate();
            this.setMateCam(true);
        } else if (!want && this.mateCam) {
            const back = !!(p && p.alive);
            if (back) this.spectating = false;   // antes de setMateCam: si no, deja el HUD de juego oculto
            this.setMateCam(false);
            if (back) {                   // reanimado: otra vez a los mandos
                this.cameraMode = 'free';
                this.controls.enabled = false;
            } else this.spectate();       // el dúo ha caído: espectador normal
        }
    }

    // De quién es el HUD: el tuyo o, si has caído en dúos, el de tu compañero (su pantalla). Es una
    // copia de lectura: a los bots se les deduce lo que no llevan (arma en la mano)
    viewed() {
        const own = this.human();
        if (!this.mateCam || !own || !own.teammate) return own;
        const mate = own.teammate, v = Object.create(mate);
        if (!mate.isHuman) {
            const a = this.actors.get(mate.id), kind = a && a.heldKind, inv = mate.inventory || {};
            const slot = ['rifle', 'shotgun', 'slot3', 'slot4', 'slot5'].find(s => inv[s] && (inv[s].type || inv[s].key) === kind);
            v.held = slot || 'PICKAXE';
        }
        if (!v.materials) v.materials = {};
        if (!v.inventory) v.inventory = {};
        return v;
    }

    setMateCam(on) {
        this._ev = null;      // (otro jugador: sin sonidos ni avisos arrastrados del anterior)
        this.mateCam = on;
        this.hud.classList.toggle('mate-cam', on);
        this._cam = this._mateYaw = null;
        if (on) { this.hudPlay.style.display = ''; this.cameraMode = 'free'; this.controls.enabled = false; }
        else this.hudPlay.style.display = this.spectating ? 'none' : '';
    }

    // ¿Acaba de caer y aún se le está llevando el farol (DeathDrone3D)? Mientras, la cámara no se mueve de su sitio
    // y ni el cartel del final ni la otra cámara salen: main.js, tournament.js y net/tourney.js lo preguntan
    dying(p = this.human()) {
        if (!p || p.alive) { this._death = null; return false; }
        const now = Date.now(), by = p.deathBy, m = this.getMatch();
        if (!this._death || this._death.p !== p || this._death.match !== m) {
            // (si cayó con la vista cerrada, no hay nada que ver)
            this._death = { p, match: m, at: by && now - by.at > DEATH_MS ? 0 : now };
            if (this._death.at) {
                this.firing = this.aiming = false;
                this.toggleInventory(false); this.toggleBigMap(false);
            }
        }
        const ms = now - this._death.at, t = this.deaths ? this.deaths.timeOf(p) : -1;
        return ms < DEATH_MS || (t >= 0 && t * 1000 < DEATH_MS && ms < DEATH_MS * 2);   // (a tirones, se espera a que acabe)
    }

    deathCue(kind, pos) {
        const own = this.human(), me = own && !own.alive && this._death && Math.hypot(toWorldX(own.x) - pos.x, toWorldZ(own.y) - pos.z) < 3, c = this.camera.position;
        const d = c.distanceTo(pos), yaw = this.look.yaw, pan = me || d < 1 ? 0 : (Math.cos(yaw) * (pos.x - c.x) - Math.sin(yaw) * (pos.z - c.z)) / d;
        const vol = me ? 0.9 : 0.6 * Math.max(0, 1 - d / 45) ** 1.5;
        if (vol > 0.02) (kind === 'drone' ? Sound.lanternIn : Sound.lanternBeam)(vol, pan);
    }

    // Quién te ha eliminado, con qué y cómo ha quedado (Match.noteDeath)
    updateDeath(own, now) {
        const on = !!own && !own.alive && !this.spectating && this.dying(own), t = on ? now - this._death.at : 0;
        this.hud.classList.toggle('dead-cam', on);
        if (!on || t < 80) { this.setHtml('death', ''); return; }
        const b = own.deathBy, mate = own.teammate;
        if (!b) { this.setHtml('death', ''); return; }
        const kind = b.weapon && ITEM_NAMES[b.weapon], r = b.rarity && RARITY[b.rarity];
        const lines = [];
        if (b.name && kind) lines.push(`<span class="dh-gun">${itemIconHtml(b.weapon, 'dh-img')}<b${r ? ` style="color:${r.color}"` : ''}>${esc(kind)}${r ? ` · ${esc(r.name)}` : ''}</b></span>`);
        const facts = [];
        if (b.name && b.dmg) facts.push(`<b>${b.dmg}</b> de daño en el último tiro${b.head ? ', <b>a la cabeza</b>' : ''}`);
        if (b.name && b.dist != null) facts.push(`desde <b>${b.dist} m</b>`);
        if (b.name && b.cause === 'storm') facts.push('te ha rematado la tormenta');
        if (b.name && b.cause === 'surge') facts.push('te ha rematado el storm surge');
        if (facts.length) lines.push(`<span>${facts.join(' · ')}</span>`);
        if (b.name && b.hp != null) lines.push(b.hp > 0 ? `<span class="dh-left">Le quedaban ${HUD_SVG.heart || '❤️'} ${b.hp} · 🛡️ ${b.shield}</span>` : '<span class="dh-left">Ha caído también</span>');
        const why = { storm: 'La tormenta', surge: 'El storm surge', bleed: 'Te has desangrado', mate: 'Has caído con tu compañero' }[b.cause] || 'Has sido eliminado';
        const alone = !b.name && (b.cause === 'bleed' || b.cause === 'mate');
        const place = b.out ? `<div class="dh-place"><small>Has quedado</small><b>#${b.rank}</b></div>`
            : own.respawn ? '<div class="dh-place dh-still"><b>Vuelves a la partida</b></div>' : mate && mate.alive ? `<div class="dh-place dh-still"><b>${esc(mate.nombre)} sigue en pie</b></div>` : '';
        this.setHtml('death', `${place}<div class="dh-card"><small>${alone ? 'Eliminado' : 'Te ha eliminado'}</small><strong>${esc(b.name || why)}</strong>${lines.length ? `<div class="dh-row">${lines.join('')}</div>` : ''}</div>`);
    }

    // Modo Reload, en solos: has muerto y vuelves. La cámara sigue a quien te mató (si vive) o se queda sobre
    // el sitio de la muerte; el ratón sigue capturado para que, al volver, estés listo para caer.
    // (En dúos la espera usa la cámara del compañero: updateMateCam.)
    updateWaitCam(p) {
        const want = !!(p && p.respawn && !p.alive && !(p.teammate && p.teammate.alive) && !this.dying(p));
        if (want && !this.waitCam && !this.spectating) {
            this.toggleInventory(false);
            this.setBuild(null);
            this.firing = this.aiming = false;
            this.toggleBigMap(false);
            this.spectating = true;
            this.waitCam = true;
            this._ev = null;
            this.hud.classList.add('wait-cam');
            this.hudPlay.style.display = '';
            this.cameraMode = 'follow';
            this.controls.enabled = true;
        } else if (!want && this.waitCam) {
            this.waitCam = false;
            this.hud.classList.remove('wait-cam');
            this._ev = null;
            if (p && p.alive) {            // de vuelta: otra vez a los mandos, cayendo
                this.spectating = false;
                this.hudPlay.style.display = '';
                this.cameraMode = 'free';
                this.controls.enabled = false;
            } else this.spectate();        // eliminado de verdad: espectador normal
        }
        if (this.waitCam) {
            const id = p.respawn.killer, k = id != null && this.match && this.match.participants.find(o => String(o.id) === String(id));
            this.followId = k && k.alive && !k.inBus ? k.id : null;
        }
    }

    // Esperando sin nadie a quien seguir: la cámara se queda sobre el sitio de la muerte
    updateCamera(match, dt, now) {
        const w = this.waitCam && this.followId == null && this.human() && this.human().respawn;
        if (w) {
            const x = toWorldX(w.x), z = toWorldZ(w.y), y = groundAt(w.x, w.y) + 2;
            this.camera.position.lerp(new THREE.Vector3(x + 9, y + 11, z + 9), 1 - Math.exp(-dt * 2));
            this.controls.target.lerp(new THREE.Vector3(x, y, z), 1 - Math.exp(-dt * 8));
            return;
        }
        super.updateCamera(match, dt, now);
    }

    spectate() {
        this.toggleBigMap(false);
        this.spectating = true;
        document.exitPointerLock?.();
        this.cameraMode = 'auto';
        this.directorTimer = 0;
        this.controls.enabled = true;
        this.hudPlay.style.display = 'none';
    }

    human() { return this.getHuman ? this.getHuman() : null; }

    // Rayo por el centro de la pantalla, en metros (X = x·8, Y = altura, Z = y·8)
    ray() {
        const c = this.camera.position;
        const d = new THREE.Vector3();
        this.camera.getWorldDirection(d);
        return { o: [c.x + HALF, c.y, c.z + HALF], d: [d.x, d.y, d.z] };
    }

    // ---------- Cámara en tercera persona + entrada continua (se llama cada frame) ----------
    updateFreeMove(dt) {
        // Caído en dúos: la misma cámara en tercera persona, pero detrás de tu compañero
        const watch = this.mateCam && this.human() && this.human().teammate;
        if (this.spectating && !watch) return super.updateFreeMove(dt); // espectando: cámara de dron normal
        const p = watch || this.human();
        if (!p) return;
        let { yaw, pitch } = this.look;
        if (watch) { yaw = this.look.yaw = this.mateYaw(p, dt); pitch = -0.22; this.kick = this.kickYaw = 0; }
        const dead = !watch && !p.alive;      // eliminado: la cámara se aparta y se centra para que se vea llegar el farol
        if (dead) pitch = this.look.pitch += (Math.max(-0.42, Math.min(0.02, pitch)) - pitch) * (1 - Math.exp(-dt * 8));
        this.updateFx(Date.now());
        // Retroceso: la mira sube un poco con cada disparo y vuelve sola
        const rec = Math.exp(-dt * 8);
        this.kick *= rec; this.kickYaw *= rec;
        if (!watch) p.ads = this.aiming && !this.buildKind;   // apuntando: más precisión
        if (!p.alive && this.buildKind) this.setBuild(null);
        if (!watch && p.editing && this.match) Human.editAim(this.match, p, this.ray(), this.firing);
        if (!watch && this.firing && this.match && p.alive && !p.editing) {
            if (this.buildKind) Human.build(this.match, p, this.buildKind, yaw, pitch); // construcción continua
            else Human.primary(this.match, p, this.ray());
        }

        const D = new THREE.Vector3(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
        const right = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
        let focus, dist;
        const a = this.actors.get(p.id);
        // Estado suavizado de la cámara: distancia, hombro, altura del foco
        const cs = this._cam || (this._cam = { dist: null, side: CAM_SIDE, up: CAM_UP, fy: null, bus: false });
        const ease = (k) => 1 - Math.exp(-dt * k);
        const aimCam = this.aiming && !p.isFlying && !p.inBus;
        // Lo rápido que se abre y se cierra la mira: el arma que lleva su tiempo (WEAPONS.ads) lo cumple; las demás, el de siempre
        const gunNow = !p.isFlying && !p.inBus ? Human.heldWeapon(p) : null, adsT = gunNow && WEAPONS[gunNow.type].ads;
        const aimRate = (k) => adsT ? 3 / adsT : k;   // (en ese tiempo hace el 95 % del recorrido)
        if (p.inBus && this.bus.visible) {
            focus = this.bus.position.clone().add(new THREE.Vector3(0, 6, 0));
            dist = CAM_DIST_BUS;
            cs.bus = true; cs.fy = null;
        } else if (a) {
            // Hombro: más centrado en el aire
            cs.side += ((dead ? 0 : p.isFlying ? 0.4 : CAM_SIDE) - cs.side) * ease(aimRate(12));
            // Agachado o deslizándose la cámara baja con el personaje
            const low = dead ? 0.1 : p.isKnocked && p.carriedBy == null ? 0.9 : p.sliding ? 0.71 : p.crouched && !p.airborne ? 0.48 : 0;
            cs.up += (CAM_UP - low - cs.up) * ease(aimRate(12));
            // Altura del foco con un poco de retraso (escalones, saltos y aterrizajes sin tirones),
            // pero sin quedarse atrás más de 1,2 m
            const ty = a.pos.y + cs.up;
            if (cs.fy == null || cs.bus) cs.fy = ty;
            cs.fy += (ty - cs.fy) * ease(p.isFlying ? 30 : 14);
            cs.fy = Math.max(ty - 1.2, Math.min(ty + 1.2, cs.fy));
            focus = new THREE.Vector3(a.pos.x, cs.fy, a.pos.z).addScaledVector(right, cs.side);
            dist = dead ? 7.6 : p.isFlying ? CAM_DIST_AIR : (aimCam ? CAM_DIST_AIM : CAM_DIST);
            // Mirando hacia arriba la cámara se acerca un poco (no se mete en el suelo)
            if (!p.isFlying && pitch > 0.2) dist *= 1 - Math.min(0.35, (pitch - 0.2) * 0.45);
            if (cs.bus) { cs.dist = null; cs.bus = false; }
        } else return;

        // Distancia deseada suavizada (apuntar / dejar de apuntar / saltar del dirigible)
        if (!p.inBus) {
            if (cs.base == null) cs.base = dist;
            cs.base += (dist - cs.base) * ease(dead ? 8 : aimRate(14));
            dist = cs.base;
        } else cs.base = null;
        // Acercar la cámara si el terreno se mete entre ella y el jugador
        let d = dist;
        for (let t = 0.15; t <= 1.001; t += 0.15) {
            const q = focus.clone().addScaledVector(D, -dist * t);
            if (q.y < groundAt((q.x + HALF) / S, (q.z + HALF) / S) + 0.4) { d = Math.max(0.8, dist * (t - 0.15)); break; }
        }
        // ...y si hay una construcción en medio (por ejemplo, dentro de una caja), también
        if (this.match && this.match.builds && this.match.builds.length && !p.inBus) {
            const b = focus.clone().addScaledVector(D, -d);
            const h = segmentHit(this.match, (focus.x + HALF) / S, (focus.z + HALF) / S, focus.y, (b.x + HALF) / S, (b.z + HALF) / S, b.y, Date.now());
            if (h) d = Math.max(0.6, d * h.t - 0.35);
        }
        // ...o una pared, suelo o techo de un edificio (dentro de las casas)
        if (!p.inBus) {
            const b = focus.clone().addScaledVector(D, -d);
            const h = mapHit((focus.x + HALF) / S, (focus.z + HALF) / S, focus.y, (b.x + HALF) / S, (b.z + HALF) / S, b.y);
            if (h) d = Math.max(0.6, d * h.t - 0.35);
        }
        // Suavizado de la distancia: si algo se mete en medio se acerca al momento (nunca atraviesa
        // paredes); al alejarse (dejar de apuntar, salir de un hueco) vuelve poco a poco
        if (!p.inBus) {
            if (cs.dist == null || d < cs.dist) cs.dist = d;
            else cs.dist += (d - cs.dist) * ease(5);
            d = cs.dist;
        }
        // Cámara pegada al personaje: se oculta para que no tape la pantalla
        if (a && d < (dead ? 0.7 : 1.6)) a.group.visible = false;
        const cam = focus.clone().addScaledVector(D, -d);
        const minY = groundAt((cam.x + HALF) / S, (cam.z + HALF) / S) + 0.4;
        if (cam.y < minY) cam.y = minY;
        this.camera.position.copy(cam);
        this.camera.rotation.set(Math.min(1.4, pitch + this.kick), yaw + this.kickYaw, 0, 'YXZ');
        // Campo de visión: cerrado al apuntar, algo más abierto en caída libre (sensación de velocidad)
        // (y un poco más al esprintar o deslizarse)
        const fov = dead ? FOV.base : p.inBus ? FOV.bus : p.isFlying ? (p.glider ? FOV.glide : FOV.dive) : aimCam ? FOV.aim : p.sliding ? FOV.slide : p.sprinting ? FOV.sprint : FOV.base;
        if (Math.abs(this.camera.fov - fov) > 0.2) {
            this.camera.fov += (fov - this.camera.fov) * (adsT ? ease(aimRate(14)) : Math.min(1, dt * 14));
            this.camera.updateProjectionMatrix();
        }
        this.controls.target.copy(focus);
        if (watch || dead) return;        // a tu compañero solo se le mira (y ya eliminado no se construye)
        p._aimRay = this.ray();   // la mira: construir donde apunta (Builds.aimTargets)
        this.updateGhost();
        // Tecla de editar en el centro de tu pieza a la que apuntas (la que se editaría)
        if (this.buildsView) this.buildsView.setEditHint(this.match && !this.spectating ? Human.editTarget(this.match, p, p._aimRay) : null, Controls.keyOf('edit'));
    }

    // Hacia dónde mira tu compañero (si es otro jugador, su cámara; si es un bot, su cuerpo), sin tirones
    mateYaw(mate, dt) {
        const a = this.actors.get(mate.id);
        const to = mate.isHuman && typeof mate.lookYaw === 'number' ? mate.lookYaw : (a ? a.heading + Math.PI : 0);
        if (this._mateYaw == null) this._mateYaw = to;
        this._mateYaw += Math.atan2(Math.sin(to - this._mateYaw), Math.cos(to - this._mateYaw)) * (1 - Math.exp(-dt * 6));
        return this._mateYaw;
    }

    // ---------- Actores: el humano mira hacia donde apunta la cámara y cae a su altura real ----------
    // Teclas -> entrada del jugador y movimiento de este frame (antes de dibujar a nadie)
    driveHuman(match, p, dt, now) {
        const yaw = this.look.yaw, k = this.keys;
        // Movimiento relativo a la cámara (en coordenadas de mapa: x = mundo X, y = mundo Z)
        if (p.input) {
            const fx = -Math.sin(yaw), fy = -Math.cos(yaw);
            const rx = Math.cos(yaw), ry = -Math.sin(yaw);
            let f = 0, r = 0;
            const B = Controls.bindOf;
            if (k.has(B('forward'))) f++;
            if (k.has(B('back'))) f--;
            if (k.has(B('right'))) r++;
            if (k.has(B('left'))) r--;
            p.input.dx = fx * f + rx * r;
            p.input.dy = fy * f + ry * r;
            p.input.sprint = k.has(B('sprint')) || (B('sprint') === 'ShiftLeft' && k.has('ShiftRight'));
        }
        // Salto mantenido: vuelve a saltar en cuanto toca el suelo
        if (p.input && k.has(Controls.bindOf('jump')) && !p.inBus) p.input.jumpAt = now;
        p.lookPitch = this.look.pitch;                  // caída libre: adelante mirando abajo = picar
        p.lookYaw = yaw;                                // la IA sabe hacia dónde miras (ver Human.awareOf); esprintar solo hacia delante
        p.ads = this.aiming && !this.buildKind;
        Human.frame(p, match, dt, now);
        if (p._slideAt && p._slideAt !== this._slideSnd) { this._slideSnd = p._slideAt; Sound.slide(); }
    }

    updateActors(match, dt, now) {
        const p = this.human();
        if (p && !this.spectating) this.driveHuman(match, p, dt, now);
        this.updateMateCam(p);
        this.updateWaitCam(p);
        super.updateActors(match, dt, now);
        // Jugando no se ven el nombre ni la vida de nadie (ni la tuya ni la de los rivales),
        // salvo tu compañero de dúo, que lleva la misma etiqueta que al espectar; espectando, todos
        const mate = p && p.teammate;
        for (const act of this.actors.values()) act.label.sprite.visible = !act.dying && (this.spectating && !this.mateCam && !this.waitCam) || (!!mate && act.p === mate && !this.mateCam);
        if (!p) return;
        const a = this.actors.get(p.id);
        if (!a || !a.group.visible || a.dying) return;
        if (!this.spectating && a.placed) {
            // Tu personaje va exactamente donde está (sin el suavizado de los demás): control directo
            const y = p.isFlying && typeof p.airZ === 'number' ? p.airZ : (typeof p.z === 'number' ? p.z : groundAt(p.x, p.y));
            a.pos.set(toWorldX(p.x), y, toWorldZ(p.y));
            a.group.position.copy(a.pos);
            a.healRing.position.set(a.pos.x, a.pos.y + 0.05, a.pos.z);
        }
        if (p.isFlying && typeof p.airZ === 'number') {
            a.pos.y = p.airZ;
            a.group.position.y = p.airZ;
        }
        if (!p.isKnocked) {
            a.heading = Math.atan2(-Math.sin(this.look.yaw), -Math.cos(this.look.yaw));
            a.group.rotation.y = a.heading;
            a.lookP = this.look.pitch;
            let sw = 0;
            if (p.airborne && !p.isFlying) {
                // En el aire (salto o caída): piernas recogidas
                a.legL.rotation.x = -0.7; a.legR.rotation.x = 0.35;
            } else if (!p.isFlying) {
                // Paso al ritmo de la velocidad real (la base lo calcula con la posición suavizada)
                const v = p._vel ? Math.hypot(p._vel[0], p._vel[1]) * S : 0;
                if (!this.spectating && !p.isShockwaving) {
                    a.walk += dt * Math.min(14, v * 2.2);
                    sw = v > 0.3 ? Math.sin(a.walk) * 0.7 : 0;
                    a.legL.rotation.x = sw; a.legR.rotation.x = -sw;
                }
            }
            if (!p.isFlying && !p.isShockwaving) {
                // Brazos: arma a dos manos que sigue la mirada, retroceso, recarga y golpes de pico
                const item = a.heldKind;
                const w = isGun(item) ? item : null;
                const swingAge = now - (p._swingAt || 0);
                poseUpper(a, {
                    item, swing: sw, dt,
                    aim: (this.aiming && !this.buildKind) || this.firing || now - (p.lastShotTime || 0) < 600 ? 1 : 0,
                    ads: !!p.ads, pitch: this.look.pitch, shotAt: p.lastShotTime,
                    swingT: item === 'PICKAXE' && swingAge >= 0 && swingAge < SWING_MS ? swingAge / SWING_MS : null,
                    healing: !!p.isHealing,
                }, now);
                if (p.airborne && !w) { a.armL.rotation.z = 0.5; a.armR.rotation.z = Math.min(a.armR.rotation.z, -0.3); }
            }
            // Agachado: cuerpo más bajo y piernas dobladas. Deslizándose: echado hacia atrás con las
            // piernas por delante. Trepando: brazos arriba.
            const crouchPose = p.crouched && !p.airborne;
            a.body.position.y = p.sliding ? -0.85 : crouchPose ? -0.5 : 0;
            if (p.sliding) {
                a.body.rotation.x = -0.5;
                a.legL.rotation.x = -1.15; a.legR.rotation.x = -0.85;
            } else if (crouchPose) {
                a.legL.rotation.x = -1.0 + sw * 0.35; a.legR.rotation.x = -1.0 - sw * 0.35;
            }
            if (p._mantle) { a.armL.rotation.set(-2.6, 0, 0.2); a.armR.rotation.set(-2.6, 0, -0.2); }
            if (!this.spectating && !p.isFlying && !p.isShockwaving) poseWeapon(a, {
                item: a.heldKind, dt, pitch: this.look.pitch, shotAt: p.lastShotTime, hide: !!p._mantle,
                sprint: !!p.sprinting, reload: reloadProgress(a, p, a.heldKind, now),
            }, now);
        }
    }

    updateHeldItem(a, p, now) {
        if (!p.isHuman) return super.updateHeldItem(a, p, now);
        let kind = null, rarity = null;
        if (!p.isFlying && !p.inBus && !p.isKnocked && p.carrying == null) {
            if (p.isHealing && p.activeHealItem) kind = p.activeHealItem.info?.key;
            else if (p.buildMode || (p.buildAction === 'Construyendo' && now - (p.buildActionAt || 0) < 700)) kind = 'BUILD';
            else if (p.held === 'PICKAXE') kind = 'PICKAXE';
            else {
                const it = p.inventory[p.held];
                if (it) { kind = it.type || it.key; rarity = it.rarity || null; }
            }
        }
        if (kind && !a.held[kind]) kind = null;
        const key = (kind || '') + '|' + (rarity || '');
        if (key === a.heldKey) return;
        a.heldKey = key;
        a.heldKind = kind;
        for (const [k, g] of Object.entries(a.held)) g.visible = k === kind;
        const g = kind && a.held[kind];
        if (g && g.userData.strip && rarity) {
            const col = (RARITY[rarity] || RARITY.COMUN).color;
            if (!STRIP_MATS.has(col)) STRIP_MATS.set(col, new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.35 }));
            g.userData.strip.material = STRIP_MATS.get(col);
        }
    }

    // ---------- HUD ----------
    initHud() {
        const hud = this.hud = document.createElement('div');
        hud.className = 'play-hud';
        hud.innerHTML = `
            <div class="ph-mapbox">
                <canvas class="ph-map" data-el="map" width="180" height="180"></canvas>
                <div class="ph-mapzone" data-el="mapzone"></div>
                <div class="ph-mapinfo" data-el="info"></div>
                <div class="ph-surge" data-el="surge"></div>
            </div>
            <div data-el="play">
                <div class="ph-vig" data-el="vig"></div>
                <div class="ph-dmg" data-el="dmg"></div>
                <div class="ph-sounds" data-el="sounds" aria-hidden="true"></div>
                <div class="ph-stormwarn" data-el="stormwarn"></div>
                <div class="ph-nums" data-el="nums"></div>
                <div class="ph-block" data-el="block">⊘</div>
                <div class="ph-cross" data-el="cross"><i></i><i></i><i></i><i></i><b></b><s></s></div>
                <div class="ph-hx" data-el="hx"><i></i><i></i><i></i><i></i></div>
                <div class="ph-reload" data-el="reload"></div>
                <div class="ph-ammo" data-el="ammo"></div>
                <div class="ph-hit" data-el="hit"></div>
                <div class="ph-farm" data-el="farm"></div>
                <div class="ph-prompt" data-el="prompt"></div>
                <div class="ph-heal" data-el="heal"><div data-el="healbar"></div><span data-el="healtxt"></span></div>
                <div class="ph-note" data-el="note"></div>
                <div class="ph-pick" data-el="pick"></div>
                <div class="ph-pts" data-el="pts"></div>
                <div class="ph-ptsfeed" data-el="ptsfeed"></div>
                <div class="ph-mate" data-el="mate"></div>
                <div class="ph-elim" data-el="elim"></div>
                <div class="ph-elimbig" data-el="elimbig"></div>
                <div class="ph-death" data-el="death"></div>
                <div class="ph-watch" data-el="watch"></div>
                <div class="ph-reboot" data-el="reboot"></div>
                <div class="ph-feed" data-el="feed"></div>
                <div class="ph-wait" data-el="wait"></div>
                <div class="ph-rnote" data-el="rnote"></div>
                <div class="ph-fin" data-el="fin"></div>
                <div class="ph-lives" data-el="lives"></div>
                <div class="ph-bars">
                    <div class="ph-bar st" data-el="st" style="display:none"><div data-el="stb"></div></div>
                    <div class="ph-bar xs" data-el="xs" style="display:none"><div data-el="xsb"></div><span data-el="xstxt"></span></div>
                    <div class="ph-bar sh"><div data-el="sh"></div><span data-el="shtxt"></span></div>
                    <div class="ph-bar hp"><div data-el="hp"></div><span data-el="hptxt"></span></div>
                </div>
                <div class="ph-mats" data-el="mats"></div>
                <div class="ph-hotbar" data-el="hotbar"></div>
                <div class="ph-pin" data-el="pinmk"></div>
                <div class="ph-bigmap" data-el="bigmap">
                    <div class="bm-box">
                        <div class="bm-top" data-el="bmtop"></div>
                        <canvas data-el="bigcv" width="760" height="760"></canvas>
                        <div class="bm-hint" data-el="bmhint"></div>
                    </div>
                </div>
                <div class="ph-lock" data-el="lock">
                    <div class="ph-lock-go" data-el="lockgo">▶ Haz clic para jugar</div>
                    <label>Sensibilidad <input type="range" min="0.2" max="3" step="0.05" data-el="sens"><span data-el="sensv"></span></label>
                    <label>Al apuntar <input type="range" min="0.2" max="1.2" step="0.05" data-el="adss"><span data-el="adsv"></span></label>
                    <div class="ph-lock-ctl" data-el="ctl">⌨️ Cambiar controles</div>
                    <div class="ph-lock-ctl" data-el="look">👕 Skin, pico y ala delta</div>
                </div>
            </div>`;
        this.container.appendChild(hud);
        const q = (n) => hud.querySelector(`[data-el="${n}"]`);
        this.hudInfo = q('info');
        this.hudPlay = q('play');
        this.el = {};
        for (const n of ['st', 'stb', 'pick', 'nums', 'block', 'hx', 'reload', 'ammo', 'vig', 'dmg', 'info', 'surge', 'cross', 'hit', 'prompt', 'heal', 'healbar', 'healtxt', 'note', 'feed', 'map', 'sh', 'shtxt', 'hp', 'hptxt', 'mats', 'hotbar', 'lock', 'pts', 'ptsfeed', 'pinmk', 'bigmap', 'bigcv', 'bmhint', 'bmtop', 'mapzone', 'stormwarn', 'mate', 'watch', 'reboot', 'farm', 'elim', 'elimbig', 'death', 'sounds', 'wait', 'rnote', 'fin', 'lives', 'xs', 'xsb', 'xstxt']) this.el[n] = q(n);
        this.mapCtx = this.el.map.getContext('2d');
        this.bigCtx = this.el.bigcv.getContext('2d');
        // Mapa grande: clic pone el marcador (o lo quita si pinchas encima); clic derecho lo quita;
        // arrastrar con el botón izquierdo mueve el mapa y la rueda acerca/aleja hacia el cursor
        const bigPos = (e) => {
            const r = this.el.bigcv.getBoundingClientRect(), { x0, y0, span } = this.bigView();
            return [x0 + (e.clientX - r.left) / r.width * span, y0 + (e.clientY - r.top) / r.height * span];
        };
        this.el.bigcv.addEventListener('mousedown', (e) => {
            e.preventDefault(); e.stopPropagation();
            if (e.button === 2) { this.pin = null; this.drawBigMap(); return; }
            if (e.button !== 0) return;
            const r = this.el.bigcv.getBoundingClientRect(), sx = e.clientX, sy = e.clientY;
            const v0 = { ...this.bmView }, { span } = this.bigView();
            let moved = false;
            const move = (ev) => {
                if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 5) return;
                moved = true;
                this.bmView.cx = v0.cx - (ev.clientX - sx) / r.width * span;
                this.bmView.cy = v0.cy - (ev.clientY - sy) / r.height * span;
                this.drawBigMap();
            };
            const up = (ev) => {
                window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
                if (moved) return;
                const [x, y] = bigPos(ev);
                if (this.pin && Math.hypot(this.pin.x - x, this.pin.y - y) < 1.8 / this.bmView.zoom) this.pin = null;
                else if (x >= 0 && x <= 100 && y >= 0 && y <= 100) this.pin = { x, y };
                this.drawBigMap();
            };
            window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
        });
        this.el.bigcv.addEventListener('wheel', (e) => {
            e.preventDefault();
            const v = this.bmView || (this.bmView = { zoom: 1, cx: 50, cy: 50 });
            const [mx, my] = bigPos(e), z0 = v.zoom;
            v.zoom = Math.max(1, Math.min(5, z0 * (e.deltaY < 0 ? 1.25 : 0.8)));
            const k = z0 / v.zoom;                                        // el punto bajo el cursor no se mueve
            v.cx = mx + (v.cx - mx) * k; v.cy = my + (v.cy - my) * k;
            this.drawBigMap();
        }, { passive: false });
        this.el.bigcv.addEventListener('contextmenu', (e) => e.preventDefault());
        this.el.bigmap.addEventListener('mousedown', (e) => { if (e.target === this.el.bigmap) this.toggleBigMap(false); });
        // Ajustes del ratón (en el panel que sale con el ratón suelto)
        if (this.sens == null) this.sens = loadNum('stf_play_sens', 1);   // (initHud va antes que el constructor)
        if (this.adsSens == null) this.adsSens = loadNum('stf_play_ads', 0.6);
        const sens = q('sens'), adss = q('adss'), sv = q('sensv'), av = q('adsv');
        const show = () => { sv.textContent = this.sens.toFixed(2); av.textContent = '×' + this.adsSens.toFixed(2); };
        sens.value = this.sens; adss.value = this.adsSens; show();
        sens.addEventListener('input', () => { this.sens = parseFloat(sens.value); saveNum('stf_play_sens', this.sens); show(); });
        adss.addEventListener('input', () => { this.adsSens = parseFloat(adss.value); saveNum('stf_play_ads', this.adsSens); show(); });
        for (const n of [sens, adss]) n.addEventListener('keydown', (e) => e.stopPropagation());
        q('lockgo').addEventListener('click', () => this.lockPointer && this.lockPointer());
        q('ctl').addEventListener('click', () => Controls.openControls());
        q('look').addEventListener('click', () => openLook());
        Controls.onChange(() => { this._hudCache = {}; });   // las teclas que enseña el HUD se redibujan
    }

    // ---------- Puntos del torneo (solo jugando un torneo) ----------
    // Abajo en el centro: puntos del torneo y lo ganado en esta partida. Las bajas suman al momento
    // (Match.js: scoring.kill) y la colocación se cobra al caer (scoring.placements[puesto]); mientras
    // sigues vivo se cuenta ya la del puesto asegurado (vivos que quedan), que es la que se te dará.
    // En dúos todo es del EQUIPO (p.teamRef): puntos, bajas de los dos y puesto entre equipos, y el
    // dúo sigue puntuando aunque hayas caído mientras tu compañero aguante.
    // Cada vez que sube, un aviso a la derecha: "Eliminación +2 pts", "Top 5 +3 pts".
    updatePoints(match, p, now) {
        const sim = window.sim;
        const gp = p && p.globalPlayer;
        const on = !!(sim && sim.human && gp === sim.human && match.scoring);
        if (!on) { this.setHtml('pts', ''); this.setHtml('ptsfeed', ''); return; }
        const sc = match.scoring, place = sc.placements || {};
        const team = p.team ? p.teamRef : null, mate = team && p.teammate;
        // (contados aquí: la copia del invitado online no tiene la lista de equipos. En Reload, un puesto no se gana hasta
        // que alguien cae del todo: quien espera para volver sigue contando, y uno mismo conserva el suyo mientras espera)
        const rank = unitsLeft(match), inGame = (q) => !!q && (q.alive || !!q.respawn);
        const alive = inGame(p) || inGame(mate);
        // (Reverse Cup: cada puesto que se gana resta más; avisa solo en unos cuantos, con lo restado desde el último aviso)
        const minus = !!sim.reverse;
        const secured = alive ? (place[rank] || 0) : 0;         // eliminado: ya está dentro de totalPoints
        const kills = (p.kills || 0) + ((mate && mate.kills) || 0);
        if (this._ptsMatch !== match) {
            this._ptsMatch = match; this._ptsBounty = p.bountyPts || 0; this._ptsKills = kills; this._ptsPlace = secured; this._ptsRank = rank; this._ptsTold = secured;
            this.ptsFeed = [];
        }
        const add = (label, points, iconType) => this.ptsFeed.push({ id: this._ptsSeq = (this._ptsSeq || 0) + 1, label, points, iconType });
        if (kills > this._ptsKills) {
            // (Bounty Cup: cada baja da lo que vale el rival, match.bounty)
            const bp = p.bountyPts || 0, kp = match.bounty ? bp - (this._ptsBounty || 0) : sc.kill;
            this._ptsBounty = bp;
            if (match.bounty) add(kills === 1 ? '1 eliminación' : `${kills} eliminaciones`, kp, 'kill');
            else for (let i = this._ptsKills; i < kills; i++) if (kp) add(i ? `${i + 1} eliminaciones` : '1 eliminación', kp, 'kill');
            this._ptsKills = kills;
        }
        if (alive && rank < this._ptsRank) {
            if (minus) {
                if ([15, 10, 5, 3, 2, 1].includes(rank) && secured < this._ptsTold) { add(rank === 1 ? '¡Victoria!' : `Top ${rank}`, secured - this._ptsTold, rank === 1 ? 'win' : 'place'); this._ptsTold = secured; }
            } else if (secured > this._ptsPlace) add(rank === 1 ? '¡Victoria!' : `Top ${rank}`, secured - this._ptsPlace, rank === 1 ? 'win' : 'place');
            this._ptsRank = rank;
            this._ptsPlace = Math.max(this._ptsPlace, secured);
        }
        const total = ((team || gp).totalPoints || 0) + secured;
        // La insignia se monta una vez y luego solo cambia el número (así puede animarse)
        this.setHtml('pts', this._badge || (this._badge = badgeHtml()));
        paintBadge(this.el.pts, total);
        this.setHtml('ptsfeed', toastQueue(this.ptsFeed, now));   // de uno en uno (js/play/pointsToast.js)
    }

    // «Espectando a X» (caído en dúos) y, si hay furgonetas, que puede devolverte
    updateWatching(match, own) {
        let html = '';
        const mate = this.mateCam && own && own.teammate;
        if (mate) {
            const van = Human.canBeRebooted(match, own) && !mate.isRebooting && !(own.cardTimer > 0 && !own.cardTaken) ? `<small>🚐 Puede devolverte en una Reboot Van</small>` : '';
            // Tu tarjeta (lo de abajo es la vida de tu compañero; la tuya es esta cuenta atrás)
            const card = this.cardHtml(own);
            html = `<div>👁️ Espectando a <b>${esc(mate.nombre)}</b>${card ? `<small>Tu tarjeta</small>${card}` : ''}${van}</div>`;
        }
        this.setHtml('watch', html);
    }

    // Reboot: temporizador (si rebooteas o te están rebooteando) y su sonido, que oye quien esté cerca
    updateReboot(match, own, ref) {
        const total = match.REBOOT_DURATION_MS || 10000;
        const mate = own && own.teammate;
        const doer = own && own.alive && own.isRebooting ? own : own && !own.alive && mate && mate.isRebooting ? mate : null;
        let html = '';
        if (doer) {
            const left = doer.rebootTimer > 0 ? doer.rebootTimer : total;
            const who = doer === own ? `Rebooteando a ${esc(mate ? mate.nombre : 'tu compañero')}` : `${esc(doer.nombre)} te está rebooteando`;
            html = `<div class="rb-ring" style="--k:${((1 - left / total) * 360).toFixed(0)}deg"><b>${Math.ceil(left / 1000)}</b></div><span>${who}</span>`;
        }
        this.setHtml('reboot', html);

        const playing = this._rbSounds || (this._rbSounds = new Map());
        for (const q of match.participants) {
            let snd = playing.get(q.id);
            if (q.alive && q.isRebooting) {
                const d = ref ? Math.hypot(q.x - ref.x, q.y - ref.y) : 0;
                const vol = q === own || q === ref ? 1 : d < 60 ? 1 / (1 + d / 12) : 0;
                if (!snd && vol > 0) playing.set(q.id, snd = Sound.reboot(vol, (total - (q.rebootTimer > 0 ? q.rebootTimer : total)) / 1000));
                else if (snd) snd.volume(vol);
            } else if (snd) {
                // Completado: se le deja acabar (el golpe de «rebooteado» cae a los 10 s); cortado: fuera
                if (!(q.teammate && q.teammate.alive && q.alive)) snd.stop();
                playing.delete(q.id);
            }
        }
    }

    stopRebootSounds() {
        for (const s of (this._rbSounds || new Map()).values()) if (s) s.stop();
        this._rbSounds = new Map();
    }

    // Compañero de dúo (arriba, a la izquierda del minimapa): nombre, bajas, escudo y vida.
    // Derribado, la barra es su vida de derribado; eliminado, la tarjeta queda atenuada.
    updateMate(p) {
        const mate = p && p.teammate;
        if (!mate || this.mapOpen) { this.setHtml('mate', ''); return; }  // con el mapa abierto estorba
        const state = mate.respawn ? 'wait' : !mate.alive ? 'dead' : mate.isKnocked ? 'knocked' : '';
        const bar = (cls, v, icon) => `<div class="ph-bar ${cls}"><div style="width:${Math.min(100, v)}%"></div><span>${icon} ${Math.ceil(v)}</span></div>`;
        const wt = mate.respawn ? `<div class="mt-state">⏳ Reaparece en ${Math.max(0, Math.ceil(mate.respawn.left / 1000))} s</div>`
            + bar('card', Math.max(0, Math.min(100, (1 - mate.respawn.left / mate.respawn.total) * 100)), '↻') : '';
        const bars = state === 'wait' ? wt : state === 'dead' ? this.cardHtml(mate) || '<div class="mt-state">Eliminado</div>'
            : state === 'knocked' ? '<div class="mt-state">Derribado</div>' + bar('ko', Math.max(0, mate.knockedHp || 0), '✚')
                : bar('sh', Math.max(0, mate.shield || 0), '🛡') + bar('hp', Math.max(0, mate.hp || 0), '❤');
        this.setHtml('mate', `<div class="mt-card ${state}"><div class="mt-head"><b>${esc(mate.nombre)}</b>`
            + `<span title="Bajas de tu compañero">${HUD_SVG.target}${mate.kills || 0}</span></div>${bars}</div>`);
    }

    // Segundos hasta el corte de Reload (null: ya pasó o aún no hay fase)
    cutLeft(match) {
        const R = match.reload, st = match.STORM_CONFIG, i = match.phaseIndex;
        if (!R || R.off || i < 0 || i >= R.cutPhase || !st[i]) return null;
        const el = Date.now() - match.lastPhaseChange;
        let t = match.phaseState === 'WAITING' ? st[i].wait - el + st[i].close : st[i].close - el;
        for (let k = i + 1; k < R.cutPhase; k++) t += st[k].wait + st[k].close;
        return Math.max(0, t / 1000);
    }

    // Modo Reload (match.reload): vidas en solos, escudo extra tras el corte, espera para reaparecer,
    // aviso del corte y rematarse estando derribado. Sin match.reload todo queda vacío (HUD normal).
    updateReload(match, own, p, now) {
        const R = match.reload;
        if (!R || !own) {
            for (const n of ['wait', 'rnote', 'fin', 'lives']) this.setHtml(n, '');
            if (this._xsOn) { this.el.xs.style.display = 'none'; this._xsOn = false; }
            return;
        }
        // Vidas (solos): escudos azules a la derecha de la vida; el gastado, rojo y tachado
        const cut = own.reloadCut, cutting = !!(cut && now - cut.at < 2600);
        const gain = own.lifeGain && !R.off && now - own.lifeGain.at < 2400;   // (vida recuperada con una baja)
        let lives = '';
        if (!match.teamsInMatch && (!R.off || cutting)) {
            const n = R.rules.solo.lives, left = cutting ? cut.lives : Math.max(0, own.lives);
            for (let i = 0; i < n; i++) {
                const ok = i >= n - left;
                lives += `<i class="lv ${ok ? (cutting ? 'merge' : gain && i === n - left ? 'gain' : 'on') : 'spent'}" style="--i:${i - (n - left)}" title="${ok ? 'Vida' : 'Vida gastada'}">`
                    + `<svg viewBox="0 0 24 28"><path d="M12 1.5 22 5.5v7.8c0 6.6-4.2 11-10 13.2C6.2 24.300 2 19.900 2 13.300V5.500z"/>${ok ? '' : '<path class="x" d="M6 7 18 21M18 7 6 21"/>'}</svg></i>`;
            }
        }
        this.setHtml('lives', lives + (lives && gain ? '<b class="lv-up">+1 vida</b>' : ''));
        // Tercera barra (escudo extra): encima del escudo; vacía no sale
        const xs = Math.max(0, p.extraShield || 0), xsOn = xs > 0;
        if (xsOn !== !!this._xsOn) { this.el.xs.style.display = xsOn ? '' : 'none'; this._xsOn = xsOn; }
        if (xsOn) {
            this.el.xsb.style.width = `${Math.min(100, xs)}%`;
            this.el.xstxt.textContent = `✦ ${Math.ceil(xs)}`;
            this.el.xs.classList.toggle('grow', cutting && p === own);
        }
        // Espera: cuenta atrás grande en el centro (y, en dúos, los segundos que te quita tu compañero)
        const w = own.respawn;
        let wait = '';
        if (w) {
            const sec = Math.max(0, Math.ceil(w.left / 1000));
            const killer = w.killer != null && match.participants.find(o => String(o.id) === String(w.killer));
            const who = own.teammate ? (own.teammate.alive ? `Tu compañero puede acelerarlo` : '')
                : killer ? `Te eliminó <b>${esc(killer.nombre)}</b>` : '';
            const WHY = { knock: 'Derribo', kill: 'Baja', wipe: 'Dúo entero', chest: 'Cofre' };
            const cuts = (w.cuts || []).filter(c => now - c.at < 3200).slice(-4).map(c => `<em style="--age:${((now - c.at) / 3200).toFixed(2)}">−${c.s} s · ${WHY[c.why] || c.why}</em>`).join('');
            const lv = !own.teammate && own.lives != null ? `<small>${own.lives > 0 ? own.lives === 1 ? 'Te queda 1 vida' : `Te quedan ${own.lives} vidas` : 'Última vida'}</small>` : '';
            wait = `<span class="wt-lab">REAPARECES EN</span><b class="wt-num">${sec}</b>${who ? `<span class="wt-who">${who}</span>` : ''}${lv}<div class="wt-cuts">${cuts}</div>`;
        }
        this.setHtml('wait', wait);
        // Aviso del corte
        let note = '';
        if (R.off) {
            if (!this._cutSeen) this._cutSeen = now;
            if (now - this._cutSeen < 9000) {
                note = cutting && cut.shield > 0 ? `<div class="rn cut">✂ CORTE · tus ${cut.lives} ${cut.lives === 1 ? 'vida pasa' : 'vidas pasan'} a +${Math.round(cut.shield)} de escudo extra</div>`
                    : `<div class="rn cut">✂ CORTE · ya no se reaparece${own.team ? ': si caes, eliminado' : ''}</div>`;
            }
        } else {
            this._cutSeen = 0;
            const t = this.cutLeft(match);
            if (t != null) note = `<div class="rn ${t <= 30 ? 'soon' : ''}">✂ Corte en ${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}${t <= 30 ? ' · última oportunidad de reaparecer' : ''}</div>`;
        }
        this.setHtml('rnote', note);
        // Derribado: rematarse para que empiece ya la cuenta atrás (mantener la tecla; la barra la pone la jugabilidad)
        let fin = '';
        if (own.alive && own.isKnocked && Reload.canFinishSelf(match, own)) {
            const key = Controls.keyOf('finish');
            fin = `<div class="fin-t">${key && key !== '—' ? `Mantén <b>${esc(key)}</b> para rematarte` : 'Rematarte (mantén la tecla)'}</div>`
                + `<div class="fin-bar"><div style="width:${Math.round(Math.max(0, Math.min(1, own._finishHold || 0)) * 100)}%"></div></div>`;
        }
        this.setHtml('fin', fin);
    }

    // Tarjeta de reboot de un eliminado: cuenta atrás y barra azul que bajan (donde iría su vida), o
    // que ya la lleva su compañero. '' = no hay tarjeta o ha caducado
    cardHtml(q) {
        if (q.cardTaken) return '<div class="ph-card taken">💳 Tarjeta recogida</div>';
        const left = q.cardTimer || 0;
        if (left <= 0) return '';
        const total = this.match?.CARD_DURATION_MS || 60000;
        return `<div class="ph-card"><div class="ph-bar card"><div style="width:${Math.max(0, Math.min(100, left / total * 100)).toFixed(1)}%"></div><span>💳 ${Math.ceil(left / 1000)} s</span></div></div>`;
    }

    // Storm surge personal (debajo del minimapa): cuánto daño te sobra (POR ENCIMA, el número
    // encima del cartel) o te falta (POR DEBAJO, el número debajo) respecto al umbral de daño.
    // En aviso (la zona aún no se cierra) sale atenuado; activo, por debajo te quita 25 cada 5 s.
    updateSurge(match, p) {
        const ss = match.stormSurge;
        if (!p || !p.alive || this.spectating || !ss || ss.status === 'INACTIVE' || !p.surgeStatus || !p.surgeDiff) {
            this.setHtml('surge', ''); return;
        }
        const below = p.surgeStatus === 'BELOW';
        const n = String(Math.abs(p.surgeDiff)).replace(/\B(?=(\d{3})+$)/g, '.');
        const num = `<div class="sg-num">${n} ${below ? 'POR DEBAJO' : 'POR ENCIMA'}</div>`;
        const tag = `<div class="sg-tag"><span class="sg-ic">${HUD_SVG.surge}</span><span>UMBRAL DE DAÑO</span></div>`;
        this.setHtml('surge', `<div class="sg ${below ? 'below' : 'above'} ${ss.status === 'ACTIVE' ? 'active' : 'warn'}">${below ? tag + num : num + tag}</div>`);
    }

    // Avisos y sonidos de la tormenta: zona que empieza/termina de cerrarse, aviso y activación
    // del storm surge, y la descarga de 25 de vida cada 5 s mientras estás por debajo del umbral.
    updateStorm(match, p, now) {
        if (this._stormMatch !== match) {
            this._stormMatch = match; this._phaseState = match.phaseState; this._phaseIdx = match.phaseIndex;
            this._surgeSt = (match.stormSurge && match.stormSurge.status) || 'INACTIVE';
            this._surgeDmgAt = match.stormSurge && match.stormSurge.lastDmgTime;
            this._warnTxt = '';
        }
        // Zona: empieza a cerrarse (WAITING -> CLOSING) y zona cerrada (cambio de fase)
        if (match.phaseState !== this._phaseState) {
            if (match.phaseState === 'CLOSING' && !this.spectating) Sound.zoneClosing();
            this._phaseState = match.phaseState;
        }
        if (match.phaseIndex !== this._phaseIdx) {
            if (!this.spectating) Sound.zoneClosed();
            this._phaseIdx = match.phaseIndex;
        }
        // Storm surge: aviso al activarse (WARNING) y al empezar a hacer daño (ACTIVE). El cartel se
        // queda fijo en pantalla: solo se quita si el surge se desactiva, o cambia de texto al pasar
        // de aviso a activo (nunca desaparece solo).
        const ss = match.stormSurge, st = ss ? ss.status : 'INACTIVE';
        if (st !== this._surgeSt) {
            if (st === 'WARNING') { this._warnTxt = 'STORM SURGE WARNING'; if (!this.spectating) Sound.surgeWarning(); }
            else if (st === 'ACTIVE') { this._warnTxt = 'STORM SURGE ACTIVE'; if (!this.spectating) Sound.surgeActive(); }
            else this._warnTxt = '';
            this._surgeSt = st;
        }
        this.setHtml('stormwarn', this._warnTxt ? `<div class="${st === 'ACTIVE' ? 'active' : 'warn'}">${esc(this._warnTxt)}</div>` : '');
        // Descarga de 25 de vida: un tictac global cada 5 s mientras el surge está activo; si a ti
        // te toca (estabas por debajo), suena el golpe
        if (ss && ss.lastDmgTime !== this._surgeDmgAt) {
            this._surgeDmgAt = ss.lastDmgTime;
            if (p && p.alive && p.surgeStatus === 'BELOW' && !p.isKnocked && !this.spectating) Sound.surgeHit();
        }
    }

    pushFeed(text) {
        this.feed.unshift({ text, at: Date.now() });
        this.feed.length = Math.min(this.feed.length, 5);
    }

    setHtml(name, html) {
        if (this._hudCache[name] === html) return;
        this._hudCache[name] = html;
        this.el[name].innerHTML = html;
    }

    // Texto del aviso de E según lo que tengas más cerca
    interactPrompt(p, t, key) {
        const k = `<b>${esc(key)}</b>`;
        if (t.kind === 'chest') return `Pulsa ${k} para abrir el cofre`;
        if (t.kind === 'door') return `Pulsa ${k} para ${t.ref.open ? 'cerrar' : 'abrir'} la puerta`;
        if (t.kind === 'vigia') return `Pulsa ${k} para leer el barómetro: verás un círculo más toda la partida`;
        const l = t.ref.loot;
        if (l.type === 'AMMO') return `Pulsa ${k} para coger ${AMMO_NAMES[l.ammo].toLowerCase()} ×${l.count}`;
        if (l.type === 'MAT') return `Pulsa ${k} para coger ${MAT_NAMES[l.mat].toLowerCase()} ×${l.count}`;
        // Con los cinco huecos llenos se cambia por lo que tengas en la mano
        const swap = (what) => {
            const to = Human.roomFor(p, l);
            if (Human.stacks(p, l) || (to && !to.swap)) return `Pulsa ${k} para coger ${what}`;
            const h = to && p.inventory[to.slot];
            if (!h) return `${what}: inventario lleno, ten en la mano lo que quieras cambiar`;
            return `Pulsa ${k} para coger ${what} (sueltas ${esc(ITEM_NAMES[h.type || h.key] || h.key)}${h.rarity ? ' ' + esc((RARITY[h.rarity] || RARITY.COMUN).name.toLowerCase()) : ''})`;
        };
        if (l.type === 'ITEM') {
            return swap(`<span style="color:${itemRarity(l.name).color}">${esc(ITEM_NAMES[l.name] || l.name)}</span> ×${l.count}`);
        }
        const r = RARITY[l.rarity] || RARITY.COMUN;
        return swap(`<span style="color:${r.color}">${esc(ITEM_NAMES[l.type])} ${esc(r.name.toLowerCase())}</span>`);
    }

    // ---------- Inventario: arrastrar para reordenar la barra, clic derecho o botón para tirar ----------
    toggleInventory(open) {
        const p = this.human();
        const on = open ?? !this.invOpen;
        if (on && (!p || !p.alive || this.spectating || p.inBus)) return;
        this.invOpen = on;
        if (!this.invEl) {
            const el = this.invEl = document.createElement('div');
            el.className = 'ph-inv';
            this.hudPlay.appendChild(el);
            // Arrastrar: de una ranura a otra las intercambia; fuera del panel, se tira al suelo entero
            const outside = (e) => !e.target.closest('.ph-inv-box');
            el.addEventListener('dragstart', (e) => {
                const c = e.target.closest('[data-pos], [data-res]');
                if (!c) return;
                this._drag = c.dataset.pos != null ? { pos: +c.dataset.pos } : { res: c.dataset.res, t: c.dataset.t };
                e.dataTransfer.effectAllowed = 'move';
                try { e.dataTransfer.setData('text/plain', 'inv'); } catch (er) { /* nada */ }
            });
            el.addEventListener('dragover', (e) => {
                if (!this._drag) return;
                const out = outside(e);
                if (out || (this._drag.pos != null && e.target.closest('[data-pos]'))) e.preventDefault();
                el.classList.toggle('dropping', out);
            });
            el.addEventListener('drop', (e) => {
                const d = this._drag, hp = this.human();
                this._drag = null;
                el.classList.remove('dropping');
                if (!d || !hp) return;
                e.preventDefault();
                const c = e.target.closest('[data-pos]');
                if (outside(e)) this.dropFromInventory(hp, d, false);
                else if (c && d.pos != null) Human.moveSlot(hp, d.pos, +c.dataset.pos);
                this.renderInventory();
            });
            el.addEventListener('dragend', () => { this._drag = null; el.classList.remove('dropping'); });
            // Sin arrastrar: clic en una ranura y luego en otra las intercambia
            el.addEventListener('click', (e) => {
                e.stopPropagation();   // (que no llegue a la ventana del torneo: sus botones de cerrar salen de la partida)
                const hp = this.human();
                if (!hp) return;
                if (e.target.closest('[data-inv-close]')) { this.toggleInventory(false); this.relock(); return; }
                const c = e.target.closest('[data-pos]');
                if (!c) return;
                const i = +c.dataset.pos;
                if (this._pickPos == null) this._pickPos = i;
                else { Human.moveSlot(hp, this._pickPos, i); this._pickPos = null; }
                this.renderInventory();
            });
            // Clic derecho: tira la mitad (un arma, entera)
            el.addEventListener('contextmenu', (e) => {
                e.preventDefault();
                const c = e.target.closest('[data-pos], [data-res]');
                const hp = this.human();
                if (!c || !hp) return;
                this.dropFromInventory(hp, c.dataset.pos != null ? { pos: +c.dataset.pos } : { res: c.dataset.res, t: c.dataset.t }, true);
                this.renderInventory();
            });
        }
        this._relock = false;
        this._pickPos = null;
        this._drag = null;
        this.invEl.classList.remove('dropping');
        this.invEl.style.display = on ? 'flex' : 'none';
        if (on) {
            this.firing = this.aiming = false;
            document.exitPointerLock?.();
            this.renderInventory();
        }
    }

    // Tira lo señalado en el inventario ({ pos } ranura, { res: 'ammo'|'mat', t }): todo, o la mitad
    dropFromInventory(p, what, half) {
        const cut = (n) => half ? Math.ceil(n / 2) : n;
        if (what.pos != null) {
            const s = Human.slotAt(p, what.pos), it = p.inventory[s];
            if (it) { Human.dropSlot(this.match, p, s, it.count ? cut(it.count) : undefined); if (p.alive && !p.isKnocked && !p.inBus && !p.isFlying) Sound.drop(); }
            return;
        }
        const have = what.res === 'ammo' ? Loot.ammoOf(p)[what.t] || 0 : Math.floor((p.materials || {})[what.t] || 0);
        if (!have) return;
        (what.res === 'ammo' ? Human.dropAmmo : Human.dropMat)(this.match, p, what.t, cut(have));
        if (p.alive && !p.isKnocked && !p.inBus && !p.isFlying) Sound.drop();
    }

    renderInventory() {
        const p = this.human();
        if (!this.invEl || !this.invOpen || !p || this._drag) return;   // (redibujar a medio arrastre lo cortaría)
        const K = Controls.keyOf;
        const res = Loot.ammoOf(p);
        const cells = POS_ACTS.map((a, i) => {
            const s = Human.slotAt(p, i), it = p.inventory[s];
            const want = Controls.SLOT_KINDS.find(k => k[0] && k[0] === Controls.slotWants()[i]);   // (hueco reservado)
            let body = `<span class="nm empty">${want ? 'Reservado:<br>' + want[1].toLowerCase() : 'Vacía'}</span>`, col = '#475569', full = false;
            if (it && (it.type || it.key)) {
                const k = it.type || it.key;
                const r = it.rarity && (RARITY[it.rarity] || RARITY.COMUN);
                col = (r || itemRarity(k)).color;
                body = `<span class="ic">${itemIconHtml(k)}</span><span class="nm">${esc(ITEM_NAMES[k] || k)}</span>`
                    + `<span class="sb">${esc((r || itemRarity(k)).name)}</span>`
                    + `<span class="qty">${r ? `${Loot.magOf(p, it)}<small>/${res[Loot.ammoType(k)] || 0}</small>` : '×' + it.count}</span>`;
                full = true;
            }
            return `<div class="ph-inv-slot ${this._pickPos === i ? 'sel' : ''} ${p.held === s ? 'on' : ''}" draggable="${full}" data-pos="${i}" style="--rar:${col}">
                <b>${esc(K(a))}</b>${body}</div>`;
        }).join('');
        // Tarjeta de munición o material: dibujo y cuánto llevas
        const card = (kind, t, icon, name, have, cap) => `<div class="ph-inv-res ${have > 0 ? '' : 'none'}" draggable="${have > 0}" data-res="${kind}" data-t="${t}">
                ${itemIconHtml(icon, 'res-img')}<span class="nm">${name}</span>
                <div class="amount"><b>${have}</b><small>/ ${cap}</small></div>
                <div class="bar"><i style="width:${Math.min(100, have / cap * 100).toFixed(0)}%"></i></div></div>`;
        const ammo = ['RIFLE', 'SHOTGUN'].map(t =>
            card('ammo', t, 'AMMO_' + t, t === 'RIFLE' ? 'Fusil y pistola' : 'Escopeta', res[t] || 0, Loot.AMMO_CAP[t])).join('');
        const mats = ['wood', 'stone', 'metal'].map(m =>
            card('mat', m, m, MAT_NAMES[m], Math.floor((p.materials || {})[m] || 0), p.maxMaterials || 500)).join('');
        const html = `<div class="ph-inv-box">
            <div class="ph-inv-head"><span>Inventario</span><button data-inv-close>✕</button></div>
            <div class="ph-inv-title">Objetos</div>
            <div class="ph-inv-row">${cells}</div>
            <div class="ph-inv-cols">
                <div><div class="ph-inv-title">Munición</div><div class="ph-inv-row">${ammo}</div></div>
                <div><div class="ph-inv-title">Materiales</div><div class="ph-inv-row">${mats}</div></div>
            </div>
            <div class="ph-inv-hint">Clic derecho: tirar la mitad (un arma, entera) · arrastrar fuera del panel: tirar todo · arrastrar a otra ranura: cambiarlas de sitio · ${esc(K('inventory'))} cerrar</div>
        </div>`;
        if (html !== this._invHtml) { this._invHtml = html; this.invEl.innerHTML = html; }   // (redibujar a medio arrastre lo cortaría)
    }

    // Pantalla de carga (torneos): tapa la vista mientras la partida espera o el mapa 3D no está
    frame() {
        this.updateLoading();
        super.frame();
    }
    updateLoading() {
        const m = this.getMatch();
        if (!this.load && !(m && m.loading !== undefined)) return;   // (jugar.html carga el mapa en su menú)
        (this.load || (this.load = new LoadingScreen(this.container))).update(this.spectating ? null : m, this.human(), this.ready);
    }

    updateHud(match) {
        if (match.loading > 0) return;
        const now = Date.now();
        const own = this.human(), p = this.viewed();
        const alive = match.alivePlayers.length;
        this.updatePoints(match, own, now);
        this.updateWatching(match, own);
        this.updateReboot(match, own, p);
        this.updateReload(match, own, p, now);
        // Debajo del minimapa: tiempo de zona, vivos y bajas
        const cfg = match.STORM_CONFIG[match.phaseIndex];
        let zone = '–:––', closing = false;
        if (cfg && match.phaseIndex >= 0) {
            const el = now - match.lastPhaseChange;
            const left = Math.max(0, Math.ceil(((match.phaseState === 'WAITING' ? cfg.wait : cfg.close) - el) / 1000));
            zone = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
            closing = match.phaseState !== 'WAITING';
        }
        this.setHtml('info',
            `<span class="mi-zone ${closing ? 'closing' : ''}" title="${closing ? 'La tormenta se está cerrando' : 'La tormenta se cierra en'}">${HUD_SVG.clock}${zone}</span>`
            + `<span title="Jugadores vivos">${HUD_SVG.person}${alive}</span>`
            + `<span title="Bajas">${HUD_SVG.target}${p ? p.kills || 0 : 0}</span>`);
        this.updateSurge(match, p);
        this.updateStorm(match, p, now);
        this.updateElim(match, now, own);
        this.updateMate(p);
        this.updateDeath(own, now);
        this._ear = p;
        if (this.el.sounds) (this.radar || (this.radar = new SoundRadar(this.el.sounds))).update(p, this.look.yaw, !!p && p.alive && !p.inBus && (!this.spectating || !!this.mateCam) && Controls.seeSounds());

        // Feed de bajas (lo rellena sim.logGlobal)
        this.setHtml('feed', this.feed.filter(f => now - f.at < 7000).map(f => `<div>${esc(f.text)}</div>`).join(''));

        this.drawMap(match, p);
        if (this.mapOpen) this.drawBigMap();
        this.updatePin(p);
        this.ownHits(match, own, now);
        if (!p || (this.spectating && !this.mateCam)) {
            Sound.setLoop('heart', 0);
            if (this.waitCam && this.evSnd) this.evSnd.reload(match);   // (Reload en solos: vida perdida y cuenta atrás)
            return;
        }
        this.updateEvents(match, p, now);

        // Los huecos reservados en Controles, a su jugador (en red los guarda el anfitrión y vuelven con su estado)
        if (p.isHuman && p.alive && !this.mateCam && now - (this._wantAt || 0) > 1000) {
            this._wantAt = now;
            if (String(p.slotWant || ',,,,') !== String(Controls.slotWants())) Human.setSlotWant(p, Controls.slotWants());
        }
        // Estamina: solo mientras se gasta o se rellena
        const en = Stamina.left(p), tired = en < Stamina.MAX && p.alive && p.isHuman;
        this.el.st.style.display = tired ? '' : 'none';
        if (tired) { this.el.stb.style.width = en.toFixed(1) + '%'; this.el.st.classList.toggle('spent', !!p._spent); }
        if (this.invOpen && (!p.alive || p.inBus)) this.toggleInventory(false);
        else if (this.invOpen && now - (this._invDrawAt || 0) > 250) { this._invDrawAt = now; this.renderInventory(); }
        this.el.lock.style.display = this.mateCam || document.pointerLockElement === this.renderer.domElement || this.noLock || this._relock || this.invOpen || this.mapOpen ? 'none' : 'block';

        // Vida y escudo
        this.el.sh.style.width = `${Math.max(0, Math.min(100, p.shield))}%`;
        const life = p.isKnocked ? (p.knockedHp || 0) : p.hp;   // derribado: la vida roja
        this.el.hp.parentElement.classList.toggle('knocked', !!p.isKnocked);
        this.el.hp.style.width = `${Math.max(0, Math.min(100, life))}%`;
        this.el.shtxt.textContent = `🛡️ ${Math.ceil(p.shield)}`;
        this.el.hptxt.textContent = `${p.isKnocked ? '🩸' : '❤️'} ${Math.max(0, Math.ceil(life))}`;

        // Materiales
        const m = p.materials || {};
        this.setHtml('mats', ['wood', 'stone', 'metal'].map(k =>
            `<div class="${p.buildMat === k ? 'on' : ''}" title="${MAT_NAMES[k]}">${itemIconHtml(k, 'mat-img')}${Math.floor(m[k] || 0)}</div>`).join(''));

        // Barra de objetos (en modo construcción, las cuatro piezas)
        const K = Controls.keyOf;
        const slots = [['PICKAXE', K('pickaxe')], ...POS_ACTS.map((a, i) => [Human.slotAt(p, i), K(a)])];
        const mat = Human.buildMat(p) || p.buildMat;
        // Invisible: cuenta atrás sobre la imagen de la bruma, en su hueco. Si era el último uso, en el hueco vacío que deja; y si
        // no hay hueco donde ponerla (construyendo, o ya lleva otra cosa), al lado de la barra
        const veil = Cloak.left(p, now), ring = '<i class="ph-veil"><u></u></i>';
        if (!veil) this._veilSlot = null;
        else {
            const at = (s) => p.inventory[s], old = this._veilSlot;
            if (!old) this._veilSlot = p.held !== 'PICKAXE' && (!at(p.held) || at(p.held).key === 'CLOAK') ? p.held : Cloak.slotOf(p);
            else if (at(old) && at(old).key !== 'CLOAK') this._veilSlot = Cloak.slotOf(p);
        }
        const alone = veil && (this.buildKind || !this._veilSlot) ? `<div class="ph-veil-alone"><span class="ic">${itemIconHtml('CLOAK')}${ring}</span></div>` : '';
        if (this.buildKind) this.setHtml('hotbar', alone + BUILD_ORDER.map(k => {
            const sub = k === 'ramp' && p.rampRot ? `girada ${p.rampRot * 90}°` : `10 ${itemIconHtml(mat, 'cost-img')}`;
            return `<div class="ph-slot build ${this.buildKind === k ? 'on' : ''}"><b>${esc(K(k))}</b><span class="ic">${BUILD_ICONS[k]}</span><span class="nm">${BUILD_NAMES[k]}</span><span class="sb">${sub}</span></div>`;
        }).join('') + `<div class="ph-buildhint">${esc(K('build'))} salir · ${esc(K('fire'))} colocar · ${esc(K('reload'))} girar · ${esc(K('aim'))} material</div>`);
        else this.setHtml('hotbar', alone + slots.map(([s, key]) => {
            let icon = '', name = '', sub = '', col = '#475569';
            if (s === 'PICKAXE') { icon = ITEM_ICONS.PICKAXE; name = ITEM_NAMES.PICKAXE; }
            else {
                const it = p.inventory[s];
                if (it && (it.type || it.key)) {
                    const k = it.type || it.key;
                    icon = itemIconHtml(k);
                    name = ITEM_NAMES[k] || k;
                    if (it.rarity) {
                        col = (RARITY[it.rarity] || RARITY.COMUN).color;
                        sub = p.held === s && Human.isReloading(p, k) && !Human.MAGS[k].shell ? '⟳ recargando' : `${Loot.magOf(p, it)} · ${Loot.ammoOf(p)[Loot.ammoType(k)] || 0}`;
                    } else { col = itemRarity(k).color; sub = `×${it.count}`; }
                }
            }
            if (veil && s === this._veilSlot) icon = itemIconHtml('CLOAK') + ring;
            return `<div class="ph-slot ${p.held === s ? 'on' : ''}" style="border-color:${col};${col !== '#475569' ? `background:linear-gradient(180deg, ${col}33, rgba(15,23,42,0.85))` : ''}">
                <b>${esc(key)}</b><span class="ic">${icon}</span><span class="sb">${sub}</span></div>`;
        }).join(''));
        const dial = veil && this.el.hotbar.querySelector('.ph-veil');
        if (dial) {   // (aparte del HTML de la barra, que así no se rehace en cada imagen)
            dial.style.setProperty('--k', (veil / ITEMS.CLOAK.duration * 360).toFixed(1) + 'deg');
            const t = String(Math.ceil(veil / 1000)), n = dial.firstChild;
            if (n.textContent !== t) n.textContent = t;
        }

        // Aviso contextual
        let prompt = '', carry = null;
        const mate = p.teammate;
        const secs = (q) => Math.ceil((q.reviveTimer > 0 ? q.reviveTimer : this.match?.REVIVE_DURATION_MS || 4000) / 1000);
        if (window.sim && window.sim.isPaused) prompt = '⏸ Torneo en pausa';
        else if (p.isKnocked) prompt = mate && mate.isReviving ? `${esc(mate.nombre)} te está reanimando… ${secs(mate)} s`
            : p.carriedBy != null ? `${esc(this.match?.participants.find(q => q.id === p.carriedBy)?.nombre || '')} te lleva a cuestas`
            : `Derribado · ${esc([K('forward'), K('left'), K('back'), K('right')].join(' '))} para arrastrarte hacia tu compañero`;
        else if (p.carrying != null) prompt = `Llevas a <b>${esc(this.match?.participants.find(q => q.id === p.carrying)?.nombre || '')}</b> · <b>${esc(K('carry'))}</b> o ${esc(K('fire'))} para soltarlo`;
        else if (p.isReviving && mate) prompt = `Reanimando a ${esc(mate.nombre)}… ${secs(p)} s`;
        else if (p.isRebooting || this.mateCam) prompt = '';   // (el reboot lleva su temporizador)
        else if (Human.reviveTarget(p)) prompt = `Pulsa <b>${esc(K('interact'))}</b> para reanimar a ${esc(mate.nombre)}` + (Human.carryTarget(this.match, p) === mate ? ` · <b>${esc(K('carry'))}</b> para llevarlo a cuestas` : '');
        else if (Human.rebootTarget(this.match, p)) prompt = `Pulsa <b>${esc(K('interact'))}</b> para devolver a ${esc(mate.nombre)} en la Reboot Van`;
        else if (p.inBus) prompt = !canDrop(this.match.bus) ? (p.autoDrop ? `Saltarás solo hacia <b>${esc(p.spot)}</b>` : 'Aún no se puede saltar: debajo solo hay mar')
            : p.autoDrop ? `Saltarás solo hacia <b>${esc(p.spot)}</b> · <b>${esc(K('jump'))}</b> para saltar ya`
            : `Pulsa <b>${esc(K('jump'))}</b> para saltar del dirigible`;
        else if (p.isFlying && p._drop && !p._manualFly) prompt = `Cayendo a <b>${esc(p.spot)}</b> · ${esc([K('forward'), K('left'), K('back'), K('right')].join(' '))} para dirigir tú`;
        else if (p.isFlying) prompt = (p.glider ? 'Planeando' : 'Caída libre') + ` · ${esc([K('forward'), K('left'), K('back'), K('right')].join(' '))} para dirigir`
            + (Human.canToggleGlider(p) ? ` · <b>${esc(K('jump'))}</b> para ${p.glider ? 'guardar' : 'abrir'} el ala delta` : '');
        else if (p.isOpeningChest) prompt = 'Abriendo cofre...';
        else if ((carry = Human.carryTarget(this.match, p))) prompt = `Pulsa <b>${esc(K('carry'))}</b> para llevar a cuestas a ${esc(carry.nombre)}`;
        else if (p.vigia) prompt = 'Leyendo el barómetro… no te muevas';
        else if (this.match && (this._near = Human.nearestInteract(this.match, p))) prompt = this.interactPrompt(p, this._near, K('interact'));
        else if (this.match && !this.buildKind && Human.canClimb(this.match, p)) prompt = `Pulsa <b>${esc(K('jump'))}</b> para trepar`;
        else if (p.inStorm) prompt = '⚠️ Estás en la tormenta';
        this.setHtml('prompt', prompt);

        // Curación en curso
        if (p.isHealing && p.activeHealItem && p._healTotal) {
            const k = p.activeHealItem.info.key;
            const done = 1 - Math.max(0, p.waitTime) / p._healTotal;
            this.el.heal.style.display = 'block';
            this.el.healbar.style.width = `${Math.round(done * 100)}%`;
            this.el.healtxt.textContent = `${ITEM_NAMES[k] || k}… (H cancela)`;
        } else this.el.heal.style.display = 'none';

        // Marcador de impacto / baja
        let hit = '';
        const K0 = p._lastKill, N0 = p._lastKnock, knock = N0 && (!K0 || N0.at > K0.at) ? N0 : null, last = knock || K0;
        if (last && now - last.at < 2200) hit = `<span class="kill">✖ Has ${knock ? 'derribado' : 'eliminado'} a ${esc(last.name)}</span>`;
        this.setHtml('hit', hit);
        this.updateCrosshair(match, p, now);
        this.updateFarm(p, now);

        // Notas (sin materiales, cura inútil...) y recogidas
        let note = '';
        if (p._note && now - p._note.at < 1800) note = p._note.text;
        this.setHtml('note', esc(note));
    }

    // Punto de mira: cruz (fusil) o cuatro esquinas (escopeta) del tamaño de la dispersión REAL del
    // próximo disparo; punto con la piqueta u objetos; marca de impacto (X), recarga y munición.
    updateCrosshair(match, p, now) {
        const w = Human.heldWeapon(p);
        const cross = this.el.cross;
        const mode = this.buildKind || p.inBus || p.isFlying || p.isKnocked || p.carrying != null ? 'none' : (w ? (w.type === 'SHOTGUN' ? 'shotgun' : 'rifle') : 'dot');
        if (cross._mode !== mode) { cross._mode = mode; cross.className = 'ph-cross ' + mode; }
        if (w) {
            const H = this.renderer.domElement.clientHeight || 600;
            const focal = (H / 2) / Math.tan(this.camera.fov * Math.PI / 360);
            const r = focal * Math.tan(Human.spreadOf(p, w, now) * Math.PI / 180);
            cross.style.setProperty('--gap', `${Math.max(mode === 'shotgun' ? 11 : 3, r).toFixed(1)}px`);
            // (la munición, por fuera de las esquinas de la escopeta)
            this.el.ammo.style.left = mode === 'shotgun' ? `calc(50% + ${Math.max(24, r + 7).toFixed(0)}px)` : '';
        }
        // X de impacto: blanca, amarilla a la cabeza, roja al eliminar
        const kill = (p._lastKill && now - p._lastKill.at < 450) || (p._lastKnock && now - p._lastKnock.at < 450);
        const hitOn = kill || (p._lastHit && now - p._lastHit.at < 160);
        const hx = this.el.hx;
        hx.style.opacity = hitOn ? '1' : '0';
        hx.className = 'ph-hx' + (kill ? ' kill' : (p._lastHit && p._lastHit.head ? ' head' : ''));
        // Recarga (anillo) y munición junto a la mira
        let ammo = '', ring = '';
        if (w) {
            const t = w.type, left = Loot.magOf(p, w);
            if (Human.isReloading(p, t)) {
                const k = Math.max(0, Math.min(1, 1 - (p._reloadUntil[t] - now) / Human.reloadMs(w)));
                ring = `conic-gradient(#fff ${(k * 360).toFixed(0)}deg, rgba(255,255,255,0.15) 0deg)`;
            }
            if (!ring || Human.MAGS[t].shell) {   // (la escopeta va cartucho a cartucho: se ve cuántos lleva)
                const low = left <= Math.ceil(Human.MAGS[t].size * 0.2);
                const res = Loot.ammoOf(p)[Loot.ammoType(t)] || 0;
                ammo = `<span class="${low ? 'low' : ''}">${left}</span><small class="${res ? '' : 'low'}"> / ${res}</small>`;
            }
        }
        this.el.reload.style.display = ring ? 'block' : 'none';
        if (ring) this.el.reload.style.background = ring;
        this.setHtml('ammo', ammo);
        // ¿Lo tapa algo? (en tercera persona la cámara ve por encima de lo que tienes delante)
        if (w && !this.buildKind && now - (this._blockAt || 0) > 100) {
            this._blockAt = now;
            const b = Human.aimCheck(match, p, this.ray(), now);
            this._blocked = b.blocked ? new THREE.Vector3(b.at[0] - HALF, b.at[1], b.at[2] - HALF) : null;
        } else if (!w || this.buildKind) this._blocked = null;
        const bl = this.el.block;
        if (this._blocked) {
            const v = this._blocked.clone().project(this.camera);
            const W = this.renderer.domElement.clientWidth, H = this.renderer.domElement.clientHeight;
            bl.style.display = v.z < 1 ? 'block' : 'none';
            bl.style.transform = `translate(${((v.x + 1) / 2 * W).toFixed(0)}px, ${((1 - v.y) / 2 * H).toFixed(0)}px) translate(-50%, -50%)`;
        } else bl.style.display = 'none';
    }

    // Sonidos, indicadores de daño y viñetas a partir de lo que ha cambiado desde el último frame
    // Material que llevas sacado de lo que estás picando, en el centro. Vuelve a 0 a los 3 s sin darle
    // o al pegarle a otra cosa. (Se cuenta con el reloj de aquí: el del anfitrión puede no coincidir)
    updateFarm(p, now) {
        const f = p._lastFarm;
        if (f === null) this._farm = null;
        else if (f && f.at !== this._farmSeen) {
            this._farmSeen = f.at;
            const c = this._farm;
            const same = c && c.key === f.key && c.mat === f.mat && now - c.at < 3000;
            this._farm = { key: f.key, mat: f.mat, at: now, total: (same ? c.total : 0) + (f.gain || 0) };
        }
        const c = this._farm;
        this.setHtml('farm', c && c.total > 0 && now - c.at < 3000 && !this.buildKind
            ? `${itemIconHtml(c.mat, 'farm-img')}<b>+${c.total}</b>` : '');
    }

    // Elimination Cup: cuántos se eliminan en esta partida. Grande los primeros 20 s y luego un
    // indicador pequeño a la izquierda del minimapa. (match.elimPerGame solo existe en ese torneo)
    // Winners Cup: victorias que faltan para llenar la final (grande y luego pequeño, siempre al día).
    // Bounty Cup: lo que vale tu baja, solo al empezar. (cupRules.js)
    updateElim(match, now, me) {
        const sim = window.sim;
        const worth = match.bounty && me ? match.bounty[me.id] : undefined;
        if (match.winsLeft != null || worth !== undefined) {
            if (!this._elimAt) this._elimAt = now;
            const start = now - this._elimAt < 20000;
            if (worth !== undefined) {
                this.setHtml('elim', '');
                this.setHtml('elimbig', start ? `<div class="gold"><b>💰 Vales ${worth} ${worth === 1 ? 'punto' : 'puntos'}</b><small>para quien te elimine en esta partida</small></div>` : '');
                return;
            }
            const left = sim && sim.winners ? Math.max(0, sim.winners.seats - sim.winners.done.length) : match.winsLeft;
            this.setHtml('elim', start ? '' : `<span class="gold" title="Victorias que faltan para completar la final">🏆 ${left}</span>`);
            this.setHtml('elimbig', !start ? '' : `<div class="gold"><b>🏆 ${left === 1 ? 'Falta 1 victoria' : left ? `Faltan ${left} victorias` : 'Final completa'}</b><small>${left ? 'para completar la final · gana esta partida y entras' : 'ya no quedan plazas'}</small></div>`);
            return;
        }
        const final = match.elimFinal ?? !!(sim && match.id != null && sim.elimFinalMatchId === match.id);
        const n = Number(match.elimPerGame) || 0;
        if (!final && n <= 0) { this.setHtml('elim', ''); this.setHtml('elimbig', ''); return; }
        if (!this._elimAt) this._elimAt = now;
        const big = now - this._elimAt < 20000;
        this.setHtml('elim', big ? '' : `<span title="${final ? 'Partida final' : 'Jugadores que se eliminan en esta partida'}">${final ? '🏁 Final' : `☠ ${n}`}</span>`);
        this.setHtml('elimbig', !big ? '' : final
            ? '<div><b>🏁 Partida final</b><small>Aquí no se elimina a nadie</small></div>'
            : `<div><b>☠ Se ${n === 1 ? 'elimina 1 jugador' : `eliminan ${n} jugadores`}</b><small>en esta partida · los últimos en caer</small></div>`);
    }

    // Lo que te pasa a ti: el golpe de cada tiro, también el que te mata, y la eliminación. Aparte de updateEvents porque
    // al caer la vista pasa a otra cámara (compañero, espera de Reload) en ese mismo frame
    ownHits(match, own, now) {
        const o = this._own;
        if (!own) { this._own = null; return; }
        const s = this._own = { match, alive: !!own.alive, ko: !!own.isKnocked, total: own.hp + own.shield + (own.extraShield || 0) };
        if (!o || o.match !== match || !o.alive) return;
        const a = own.lastAttacker && typeof own.lastAttacker === 'object' ? own.lastAttacker : null, yaw = this.look.yaw;
        const L = a ? Math.hypot(a.x - own.x, a.y - own.y) || 1 : 1, pan = a ? (Math.cos(yaw) * (a.x - own.x) - Math.sin(yaw) * (a.y - own.y)) / L : 0;
        const storm = now - (own.lastStormDamageTime || 0) < 200, down = !s.alive || s.ko && !o.ko;
        // (al caer, la vida se rellena: el daño es lo que quedaba)
        const dmg = down ? (o.ko ? 0 : o.total) : o.total - s.total;
        if (dmg > 0.5 && !storm && !(o.ko && s.ko)) Sound.hurt(pan, dmg);
        if (!s.alive) {
            if (this.spectating && a && !storm) Sound.shot(a.lastWeaponUsed, L, pan, lastRound(a));   // (con la cámara ya en otro sitio, updateEvents no llega a oír ese disparo)
            if (a && !storm && L > 0.8 && a.lastWeaponUsed) Sound.whiz(HIT_WHIZ, pan);   // (la bala que te mata, venga de donde venga: a más de 240 m el arma no se oye)
            Sound.eliminated(pan);
            // El arco hacia quien te ha dado se queda mientras te vas
            if (a && !storm) this.dmgMarks = (this.dmgMarks || []).filter(m => m.id !== a.id).concat({ id: a.id, ref: { x: a.x, y: a.y }, at: now + 500, life: true });
        }
    }

    updateEvents(match, p, now) {
        const ev = this._ev || (this._ev = { shot: p.lastShotTime || 0, hit: p._lastHit?.at || 0, kill: p._lastKill?.at || 0, build: p._buildAt || 0, swing: p._swingAt || 0, chest: false, total: p.hp + p.shield + (p.extraShield || 0), noiseT: now, hurtAt: 0, numAt: p._lastHit?.at || 0 });
        if ((p.lastShotTime || 0) !== ev.shot) {
            ev.shot = p.lastShotTime;
            Sound.shot(p.lastWeaponUsed, 0, 0, lastRound(p));
            const sg = !!(GUNS[p.lastWeaponUsed] || GUNS.RIFLE).kick.flash;   // (escopeta y pistola: fogonazo grande)
            const [up, side] = camKick(p);
            this.kick += up;
            this.kickYaw += (Math.random() * 2 - 1) * side;
            const mine = !this.spectating, from = mine && this.muzzleOf(p) ? this._muzzle : null;   // (también para el invitado online, que no simula sus disparos)
            if (from) {
                const a = this.actors.get(p.id), d = this.camera.getWorldDirection(new THREE.Vector3());
                this.shots.muzzle(from, d, sg, a.group, p.ads ? 0.55 : 0.8);   // (más pequeño que el de los demás: no tapa la mira)
                this.flashLight.position.copy(from).addScaledVector(d, 0.4);
                this.flashUntil = now + (sg ? 95 : 65);
            }
            let wallHit = false;
            for (const i of p._impacts || []) {
                if (i.at !== p.lastShotTime) continue;
                if ((i.kind === 'build' || i.kind === 'ground') && !wallHit) {
                    wallHit = true;
                    const dd = Math.hypot(i.p[0] / S - p.x, i.p[2] / S - p.y);
                    Sound.bulletHit(Math.min(0.45, 0.6 / (1 + dd * 0.8)));
                }
                if (!mine) continue;
                const pos = new THREE.Vector3(i.p[0] - HALF, i.p[1], i.p[2] - HALF);
                const m = p._lastMuzzle, A = m ? new THREE.Vector3(m[0] - HALF, m[1], m[2] - HALF) : from || this.camera.position;
                this.shots.shot(A, pos, { shotgun: sg, kind: i.kind, mat: i.mat, shield: i.shield, head: i.head });
            }
        }
        if (p._lastHit && p._lastHit.at !== ev.numAt && p._lastHit.pos) {
            ev.numAt = p._lastHit.at;
            const el = document.createElement('div');
            el.className = 'ph-num' + (p._lastHit.head ? ' head' : (p._lastHit.shield ? ' shield' : ''));
            el.textContent = p._lastHit.dmg;
            this.el.nums.appendChild(el);
            const h = p._lastHit.pos;
            this.dmgNums.push({ el, at: now, pos: new THREE.Vector3(h[0] - HALF + (Math.random() - 0.5) * 0.6, h[1], h[2] - HALF + (Math.random() - 0.5) * 0.6) });
        }
        this.updateNums(now);
        this.updateWeak(p, now);
        this.updateHpTags(match, p, now);
        this.updatePickups(p, now);
        this.updateSteps(match, p, now);
        if (p._lastHit && p._lastHit.at !== ev.hit) { ev.hit = p._lastHit.at; Sound.hit(p._lastHit.head);
            // (el escudo del rival se rompe con este disparo)
            if (p._lastHit.shield && !this.spectating) { const v = match.participants.find(o => o.nombre === p._lastHit.name); if (v && !(v.shield > 0)) Sound.enemyShieldBreak(); }
        }
        if (p._lastKill && p._lastKill.at !== ev.kill) { ev.kill = p._lastKill.at; Sound.kill(); }
        if ((p._buildAt || 0) !== ev.build) { ev.build = p._buildAt; Sound.build(Human.buildMat(p)); }
        if (p._critAt && p._critAt !== ev.crit) { ev.crit = p._critAt; Sound.weak(); }
        if ((p._swingAt || 0) !== ev.swing) {
            ev.swing = p._swingAt;
            const farm = p._lastFarm && p._lastFarm.at === p._swingAt;
            Sound.pick(!!farm || !!(p._lastHit && p._lastHit.at === p._swingAt), farm ? p._lastFarm.mat : 'metal');
        }
        if (p.isOpeningChest && !ev.chest) Sound.chest();
        ev.chest = !!p.isOpeningChest;
        // Recarga, sin munición, cambio de arma, escudo roto, planeador y aterrizaje
        const rl = p._reloadUntil || {};
        for (const t of Object.keys(GUNS)) { if (rl[t] && (Human.MAGS[t].shell ? rl[t] !== ev['rl' + t] : !ev['rl' + t])) Sound.reload(t); ev['rl' + t] = rl[t]; }   // (la escopeta, uno por cartucho)
        if ((p._dryAt || 0) !== (ev.dry ?? (p._dryAt || 0))) Sound.dryFire();
        ev.dry = p._dryAt || 0;
        if ((p._switchAt || 0) !== (ev.swap ?? (p._switchAt || 0)) && p.alive) Sound.swapWeapon();
        ev.swap = p._switchAt || 0;
        if ((ev.shieldNow || 0) > 0 && p.shield <= 0 && p.alive) Sound.shieldBreak();
        ev.shieldNow = p.shield;
        const glide = !!(p.isFlying && p.glider);
        if (glide && !ev.glide) Sound.gliderOpen(this.foldOf(p));
        else if (!glide && ev.glide && p.isFlying) Sound.gliderClose(this.foldOf(p));
        ev.glide = glide;
        if ((p._landedAt || 0) !== (ev.landAt ?? (p._landedAt || 0))) Sound.land(false);
        ev.landAt = p._landedAt || 0;
        // Autobús: cuenta atrás al empezar y bocina al llegar a la primera tierra (ya se puede saltar)
        const bus = match.bus || {};
        const overMap = p.inBus && canDrop(bus);
        if (p.inBus && !ev.countdown) { ev.countdown = true; Sound.countdown(); }
        if (p.inBus && overMap && !ev.horn) { ev.horn = true; Sound.horn(); }
        // Derribado, reanimar, golpes al escudo, salto, trepar, agacharse, tormenta y shockwave
        if (p.isKnocked && !ev.knocked) Sound.knocked();
        ev.knocked = !!p.isKnocked;
        if (p.reviveTimer > 0 && !ev.revive) Sound.revive();
        ev.revive = p.reviveTimer > 0;
        if (p.shield > 0 && p.shield < (ev.shieldHit ?? p.shield) - 0.5 && now - (p.lastStormDamageTime || 0) > 200) Sound.shieldHit();
        ev.shieldHit = p.shield;
        if (p.airborne && !ev.air && p.vz > 0 && !p.isFlying) Sound.jump();
        ev.air = !!p.airborne;
        if (p._mantle && !ev.mantle) Sound.mantle();
        ev.mantle = !!p._mantle;
        if (!!p.crouched !== !!ev.crouch && !p.sliding && ev.crouch !== undefined) Sound.crouch();
        ev.crouch = !!p.crouched;
        if (p.alive && !p.inBus && !this.spectating && ev.storm !== undefined && !!p.inStorm !== ev.storm) {
            if (p.inStorm) Sound.stormEnter(); else Sound.stormExit();
        }
        ev.storm = !!p.inStorm;
        if (Cloak.left(p) > 0 !== !!ev.veil && p.alive) Sound.cloak(Cloak.left(p) > 0);
        ev.veil = Cloak.left(p) > 0;
        if (p.isShockwaving && !ev.shock) Sound.shockwave();
        ev.shock = !!p.isShockwaving;
        // Final de la partida
        if (!ev.end && !this.spectating) {
            if (!p.alive) { if (!p.respawn) { ev.end = true; Sound.defeat(); } }   // (Reload: puede volver)
            else if (match.aliveTeamsUnits() === 1 && !match.teamsInMatch || match.alivePlayers.length === 1 && !match.reload || match.phaseIndex === -1) { ev.end = true; Sound.victory(); }
        }
        if (!this.evSnd) { this.evSnd = new EventSounds(); this.evSnd.surface = (e) => this.surfaceAt(e); this.evSnd.seen = (kind, e, x, y, vol) => this.seeSound(kind, e, x, y, vol); }
        this.evSnd.update(match, p, now, this.look.yaw);
        this.updateAmbience(match, p, now);

        // Disparos de los demás: volumen por distancia, a izquierda o derecha según de dónde vengan
        const yaw = this.look.yaw;
        const fx = -Math.sin(yaw), fy = -Math.cos(yaw), rx = Math.cos(yaw), ry = -Math.sin(yaw);
        // (cada disparo suena una vez: se reconoce por el propio ruido o, en el invitado online, por su número; por la
        // hora se saltaba o repetía alguno, porque su reloj se reajusta al del anfitrión cada segundo)
        const heard = ev.heard, seen = ev.heard = new Set();
        const shots = [];
        for (const n of match.noises || []) {
            const key = n.n || n;
            seen.add(key);
            if (heard ? heard.has(key) : n.t <= ev.noiseT) continue;
            if (n.kind !== 'shot' || n.id === p.id) continue;
            const dx = n.x - p.x, dy = n.y - p.y, d = Math.hypot(dx, dy);
            shots.push({ n, d, pan: d > 0.01 ? (rx * dx + ry * dy) / d : 0 });
        }
        // (si coinciden muchos, primero los que van a por ti y luego los más cercanos; el alcance de cada arma, en Sound.SHOT_R)
        for (const { n, d, pan } of shots.sort((a, b) => (b.n.target === p.id) - (a.n.target === p.id) || a.d - b.d).slice(0, 7)) {
            const shooter = match.participants.find(o => o.id === n.id);
            Sound.shot(n.weapon || (shooter && shooter.lastWeaponUsed), d, pan, n.last || !!shooter && lastRound(shooter));
            this.seeSound('shot', shooter, n.x, n.y, Sound.shotVolume(n.weapon || (shooter && shooter.lastWeaponUsed), d));
        }

        // Daño recibido (no de tormenta): viñeta roja y sonido
        const total = p.hp + p.shield + (p.extraShield || 0);
        if (total < ev.total - 0.5 && p.alive && now - (p.lastStormDamageTime || 0) > 200) {
            ev.hurtAt = now;
            const a = p.lastAttacker && typeof p.lastAttacker === 'object' ? p.lastAttacker : null;
            let pan = 0;
            if (a) {
                const dx = a.x - p.x, dy = a.y - p.y, L = Math.hypot(dx, dy) || 1;
                pan = (rx * dx + ry * dy) / L;
            }
            if (this.mateCam) Sound.hurt(pan, ev.total - total);   // (lo tuyo: ownHits)
        }
        ev.total = total;
        // Te ha dado otro jugador, con lo que sea (tormenta, surge y caídas no cambian lastAttackerTime): su arco, que apunta
        // a él y se recoloca al girar la cámara
        const by = p.lastAttacker && typeof p.lastAttacker === 'object' ? p.lastAttacker : null, hitT = p.lastAttackerTime || 0;
        if (by && hitT && ev.hitT !== undefined && hitT !== ev.hitT && p.alive) {
            this.dmgMarks = (this.dmgMarks || []).filter(m => m.id !== by.id);
            this.dmgMarks.push({ id: by.id, ref: by, at: now, life: !!p.isKnocked || p.hp < ev.hp - 0.5 });
            if (this.radar) this.radar.drop('shot', by.id);   // (con el arco basta)
        }
        ev.hitT = hitT; ev.hp = p.hp;
        this.dmgMarks = (this.dmgMarks || []).filter(m => now - m.at < 1400);
        this.el.dmg.innerHTML = this.dmgMarks.map(m => {
            const dx = m.ref.x - p.x, dy = m.ref.y - p.y, L = Math.hypot(dx, dy) || 1;
            const ang = Math.atan2((rx * dx + ry * dy) / L, (fx * dx + fy * dy) / L) * 180 / Math.PI;
            const op = Math.min(1, 6 * (1 - (now - m.at) / 1400)).toFixed(2);
            return `<i class="${m.life ? 'life' : 'shield'}" style="transform:rotate(${ang.toFixed(0)}deg);opacity:${op}">${HIT_ARC}</i>`;
        }).join('');
        const gone = !p.alive && this._death && this._death.at ? now - this._death.at : -1;      // (eliminado: el fogonazo rojo aguanta medio segundo)
        const hurtK = gone >= 0 ? Math.max(0, Math.min(1.15, 1.15 - (gone - 500) / 600)) : Math.max(0, 1 - (now - ev.hurtAt) / 600);
        this.el.vig.style.boxShadow = p.inStorm && p.alive
            ? `inset 0 0 160px rgba(139,92,246,${(0.55 + 0.2 * Math.sin(now / 300)).toFixed(2)})`
            : (hurtK > 0 ? `inset 0 0 140px rgba(239,68,68,${(0.7 * hurtK).toFixed(2)})` : 'none');
    }

    // Lo que acabas de conseguir (cofre, baja): arma nueva o mejor, curas y materiales
    updatePickups(p, now) {
        const inv = p.inventory || {};
        const sig = {};
        // (armas, w:tipo|rareza; consumibles, i:nombre: en cualquier hueco y aunque se repitan)
        for (const s of Loot.SLOTS) if (inv[s]) { const e = inv[s], k = e.type ? `w:${e.type}|${e.rarity}` : 'i:' + e.key; sig[k] = (sig[k] || 0) + (e.type ? 1 : e.count); }
        for (const m of ['wood', 'stone', 'metal']) sig['m:' + m] = Math.floor((p.materials || {})[m] || 0);
        const res = Loot.ammoOf(p);
        for (const t of ['RIFLE', 'SHOTGUN']) sig['a:' + t] = res[t] || 0;
        const old = this._inv;
        this._inv = sig;
        this.picks = (this.picks || []).filter(x => now - x.at < 2600);
        if (old && p.alive) {
            const add = (text, col, icon = '') => { this.picks.push({ text, col, icon, at: now }); if (this.picks.length > 4) this.picks.shift(); };
            for (const key of Object.keys(sig)) if (key.startsWith('w:') && sig[key] > (old[key] || 0)) {
                Sound.pickup();
                const [type, rarity] = key.slice(2).split('|'), r = RARITY[rarity] || RARITY.COMUN;
                // (la tecla del hueco donde ha caído; si hay dos iguales, la última de la barra)
                const pos = POS_ACTS.map((a, i) => inv[Human.slotAt(p, i)]).findLastIndex(e => e && e.type === type && e.rarity === rarity);
                add(`${ITEM_NAMES[type]} ${r.name.toLowerCase()} · ${Controls.keyOf(POS_ACTS[pos] || 'rifle')}`, r.color, itemIconHtml(type, 'pk-img'));
            }
            for (const key of Object.keys(sig)) if (key.startsWith('i:') && sig[key] > (old[key] || 0)) {
                const k = key.slice(2);
                Sound.pickup();
                add(`${ITEM_NAMES[k] || k} +${sig[key] - (old[key] || 0)}`, '#e2e8f0', itemIconHtml(k, 'pk-img'));
            }
            for (const t of ['RIFLE', 'SHOTGUN']) {
                const d = sig['a:' + t] - (old['a:' + t] || 0);
                if (d > 0) Sound.ammo();
                if (d > 0) add(`${AMMO_NAMES[t]} +${d}${sig['a:' + t] >= Loot.AMMO_CAP[t] ? ' (máx.)' : ''}`, '#a3e635', itemIconHtml('AMMO_' + t, 'pk-img'));
            }
            // Materiales: lo que llega (cofres, bajas o picando). Picando seguido del mismo
            // material se suma al aviso que ya está en pantalla en vez de apilar otro.
            for (const m of ['wood', 'stone', 'metal']) {
                const d = sig['m:' + m] - (old['m:' + m] || 0);
                if (d <= 0) continue;
                const last = this.picks[this.picks.length - 1];
                if (last && last.mat === m && now - last.at < 2000) { last.n += d; last.at = now; last.text = `${MAT_NAMES[m]} +${last.n}`; }
                else { add(`${MAT_NAMES[m]} +${d}`, '#c08a4e', itemIconHtml(m, 'pk-img')); Object.assign(this.picks[this.picks.length - 1], { mat: m, n: d }); }
            }
        }
        this.setHtml('pick', this.picks.map(x => `<div style="--c:${x.col}">${x.icon ? x.icon + ' ' : ''}${esc(x.text)}</div>`).join(''));
    }

    // Tus pasos, flojitos (los de los demás: EventSounds.steps)
    updateSteps(match, p, now) {
        const sp = Math.hypot(p.vx || 0, p.vy || 0);
        if (!p.alive || p.inBus || p.isFlying || p.airborne || sp < 0.012) { this._stepAt = 0; return; }
        if (now < (this._stepAt || 0)) return;
        this._stepAt = now + (sp > 0.042 ? 240 : 320);
        Sound.step(p.crouched ? 0.06 : 0.14, 0, this.surfaceAt(p));
    }

    // Suelo que pisa alguien (para el sonido de los pasos)
    surfaceAt(e) {
        const ws = waterSurfaceAt(e.x, e.y);
        if ((ws === ws || terrainAt(e.x, e.y) < SEA_LEVEL - 0.1) && (typeof e.z !== 'number' || e.z < (ws === ws ? ws : SEA_LEVEL + 0.4) + 0.3)) return 'water';
        if (World.isIndoor(e.x, e.y)) return 'wood';
        if (typeof e.z === 'number' && e.z > World.heightAt(e.x, e.y) + 0.6) return 'wood';   // construcciones, tejados
        if (roadAt(e.x, e.y)) return 'concrete';
        const b = biomeAt(e.x, e.y);
        return b === BIOME.SNOW ? 'snow' : b === BIOME.PAVED ? 'concrete' : 'grass';
    }

    // Ambiente en bucle (viento, río, tormenta, caída, cofres cerca) y cosas que se rompen cerca
    updateAmbience(match, p, now) {
        if (now - (this._ambAt || 0) > 200) {
            this._ambAt = now;
            const alive = p.alive && !this.spectating;
            const air = p.inBus || p.isFlying;
            // Río o lago cerca: busca agua de interior en un radio de ~25 m
            let water = 0;
            if (alive && !air) for (let r = 0.5; r <= 3; r += 0.75) {
                for (let a = 0; a < 8; a++) {
                    const x = p.x + Math.cos(a * Math.PI / 4) * r, y = p.y + Math.sin(a * Math.PI / 4) * r, ws = waterSurfaceAt(x, y);
                    if (ws === ws) { water = Math.max(water, 1 - r / 3.4); }
                }
            }
            // Tormenta: más fuerte cuanto más cerca del borde (y dentro)
            let storm = 0;
            const z = match.zone || match.storm;
            if (alive && z && typeof z.x === 'number' && typeof z.radius === 'number') {
                const dd = Math.hypot(p.x - z.x, p.y - z.y) - z.radius;
                storm = dd > 0 ? 1 : Math.max(0, 1 + dd / 6);
            }
            // Cofres cerrados cerca
            let chest = 0;
            if (alive && !air) for (const c of match.chests || []) {
                if (c.opened || c.isOpen) continue;
                const d = Math.hypot(c.x - p.x, c.y - p.y);
                if (d < 1.8) chest = Math.max(chest, (1 - d / 1.8) ** 1.5);   // (~14 m: antes zumbaba el pueblo entero)
            }
            Sound.setLoop('wind', alive ? (air ? 0 : 0.18) : 0);
            Sound.setLoop('bus', alive && p.inBus ? 0.3 : 0);
            // Caída: el viento sube de volumen y de tono con la velocidad; con el ala abierta, aletea (más al girar)
            const v = p._airV, fast = Math.max(0, Math.min(1, ((v ? Math.hypot(v.x, v.y, v.z) : 22) - 14) / 26)), fly = alive && p.isFlying;
            Sound.setLoop('freefall', fly ? (p.glider ? 0.2 : 0.28 + 0.5 * fast) : 0, p.glider ? 0.9 : 0.85 + 0.45 * fast);
            Sound.setLoop('flutter', fly && p.glider ? 0.35 + Math.min(0.35, Math.abs(this.actors.get(p.id)?.air?.roll || 0)) : 0);
            Sound.setLoop('river', water * 0.5);
            Sound.setLoop('storm', storm * 0.45);
            Sound.setLoop('chestHum', chest * 0.35);
        }
        this.updateNearSounds(match, p, now);
        // Lo que se rompe cerca (árboles, coches, rocas, paredes...)
        const brk = World.breaks || [];
        const last = this._breakAt ?? (brk.length ? brk[brk.length - 1].at : 0);
        let heard = 0;
        for (const b of brk) {
            if (b.at <= last) continue;
            const d = Math.hypot(b.x - p.x, b.y - p.y);
            if (d > (b.kind === 'build' ? 4 : 6) || heard++ > 1) continue;   // (32 m las construcciones, 48 m lo demás)
            const yaw = this.look.yaw, rx = Math.cos(yaw), ry = -Math.sin(yaw);
            const mat = /car|van|bus/i.test(b.kind || '') ? 'metal' : b.mat;
            Sound.breakObject(mat, Math.min(0.7, 0.9 / (1 + d)) * (1 - d / 8), d > 0.01 ? (rx * (b.x - p.x) + ry * (b.y - p.y)) / d : 0);
        }
        if (brk.length) this._breakAt = Math.max(last, brk[brk.length - 1].at);
        else this._breakAt = last;
    }

    foldOf(e) { const a = this.actors.get(e.id); return a && a.sk ? gliderFold(this.gliderFor(a, e)) : 'ala'; }

    // Sonido de otro, dibujado en pantalla para quien lo tenga activado en los controles (SoundRadar.js)
    seeSound(kind, e, x, y, vol) {
        const p = this._ear;
        if (!p || !this.radar || !Controls.seeSounds()) return;
        if (kind === 'shot' && e && (this.dmgMarks || []).some(m => m.id === e.id)) return;   // (te está dando: ya sale su arco)
        this.radar.heard(kind, x, y, vol, { id: e ? e.id : 0, mate: !!e && p.team != null && e.team === p.team });
    }

    // Puertas que alguien abre o cierra cerca, y rivales que abren el ala o aterrizan
    updateNearSounds(match, p, now) {
        const yaw = this.look.yaw, rx = Math.cos(yaw), ry = -Math.sin(yaw);
        const pan = (o, d) => d > 0.05 ? (rx * (o.x - p.x) + ry * (o.y - p.y)) / d * Math.min(1, d) : 0;
        const from = this._nearAt ?? now;
        this._nearAt = now;
        let n = 0;
        for (const d of World.doors?.list() || []) {
            if (!(d.at > from) || d.at > now || n > 2) continue;
            const D = Math.hypot(d.x - p.x, d.y - p.y);
            if (D > 3.5) continue;       // (hasta ~28 m)
            n++;
            Sound.door(d.open, 0.75 / (1 + D * 1.3), pan(d, D));
        }
        const st = this._airSnd || (this._airSnd = new Map()), high = (e) => e.isFlying && typeof e.airZ === 'number' ? e.airZ : (typeof e.z === 'number' ? e.z : 0);
        for (const e of match.participants) {
            if (e === p) continue;
            const was = st.get(e.id), is = !e.alive || e.inBus ? 0 : !e.isFlying ? 1 : e.glider ? 3 : 2;   // 1 suelo, 2 caída libre, 3 con ala
            if (was === is) continue;
            st.set(e.id, is);
            if (!was || !is || p.inBus) continue;
            const D = Math.hypot(e.x - p.x, e.y - p.y), m = Math.hypot(D * S, high(e) - high(p));
            if (is === 3 && m < 80) { Sound.gliderOpen(this.foldOf(e), 0.6 / (1 + m / 18), pan(e, D), m > 30); this.seeSound('glide', e, e.x, e.y, 0.6 / (1 + m / 18)); }
            else if (is === 1 && was > 1 && m < 40) { Sound.landFar(0.7 / (1 + m / 14), pan(e, D)); this.seeSound('step', e, e.x, e.y, 0.7 / (1 + m / 14)); }
        }
    }

    // Vida de lo dañado que tienes cerca (construcciones, edificios, árboles, rocas...): "150/200"
    updateHpTags(match, p, now) {
        const pool = this._hpTags || (this._hpTags = []);
        if (now - (this._hpTagAt || 0) > 150) {
            this._hpTagAt = now;
            const z = typeof p.z === 'number' ? p.z : World.heightAt(p.x, p.y);
            this._hpList = p.alive && !p.inBus && !p.isFlying ? damagedNear(match, p.x, p.y, z) : [];
        }
        const list = this._hpList || [];
        const W = this.renderer.domElement.clientWidth, H = this.renderer.domElement.clientHeight;
        const v = new THREE.Vector3();
        while (pool.length < list.length) {
            const el = document.createElement('div');
            el.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;font:700 13px/1.1 system-ui,sans-serif;color:#fff;'
                + 'background:rgba(15,23,42,.72);border-radius:4px;padding:2px 6px 3px;white-space:nowrap;text-shadow:0 1px 2px #000;';
            el.innerHTML = '<span></span><div style="height:3px;margin-top:2px;background:rgba(255,255,255,.25);border-radius:2px"><div style="height:100%;border-radius:2px"></div></div>';
            this.el.nums.appendChild(el);
            pool.push(el);
        }
        pool.forEach((el, i) => {
            const t = list[i];
            if (!t) { el.style.display = 'none'; return; }
            v.set(t.x * S - HALF, t.z, t.y * S - HALF).project(this.camera);
            if (v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) { el.style.display = 'none'; return; }
            el.style.display = '';
            el.style.transform = `translate(${((v.x + 1) / 2 * W).toFixed(0)}px, ${((1 - v.y) / 2 * H).toFixed(0)}px) translate(-50%, -50%)`;
            const hp = Math.ceil(t.hp), f = Math.max(0, Math.min(1, t.hp / t.max));
            const txt = `${hp}/${Math.round(t.max)}`;
            if (el._txt !== txt) {
                el._txt = txt;
                el.firstChild.textContent = txt;
                const bar = el.lastChild.firstChild;
                bar.style.width = (f * 100).toFixed(0) + '%';
                bar.style.background = f > 0.5 ? '#4ade80' : f > 0.25 ? '#facc15' : '#f87171';
            }
        });
    }

    // Números de daño: flotan sobre el rival, suben y se desvanecen
    updateNums(now) {
        const W = this.renderer.domElement.clientWidth, H = this.renderer.domElement.clientHeight;
        const v = new THREE.Vector3();
        this.dmgNums = this.dmgNums.filter(n => {
            const t = (now - n.at) / 900;
            if (t >= 1) { n.el.remove(); return false; }
            v.copy(n.pos); v.y += t * 1.2;
            v.project(this.camera);
            if (v.z > 1) { n.el.style.display = 'none'; return true; }
            n.el.style.display = '';
            n.el.style.transform = `translate(${((v.x + 1) / 2 * W).toFixed(0)}px, ${((1 - v.y) / 2 * H).toFixed(0)}px) translate(-50%, -50%) scale(${(1.25 - t * 0.35).toFixed(2)})`;
            n.el.style.opacity = (t < 0.6 ? 1 : 1 - (t - 0.6) / 0.4).toFixed(2);
            return true;
        });
    }

    // Punto débil del pico (Human.js): círculo sobre lo que estás picando; el aro es el tiempo que
    // queda. La cuenta va con el reloj local (el del anfitrión online puede ir distinto)
    updateWeak(p, now) {
        const w = p && p.alive && !p.isKnocked && p.held === 'PICKAXE' && !this.buildKind && !this.spectating ? p._weak : null;
        if (w && w.n !== this._weakN) { this._weakN = w.n; this._weakT = now; }
        const left = w ? 1 - (now - this._weakT) / Human.WEAK_MS : 0;
        let el = this._weakEl;
        if (!(left > 0)) { if (el) el.style.display = 'none'; return; }
        if (!el || !el.isConnected) {
            el = this._weakEl = document.createElement('div');
            el.className = 'ph-weak';
            this.el.nums.appendChild(el);
        }
        const pos = new THREE.Vector3(w.x - HALF, w.y, w.z - HALF);
        const far = pos.distanceTo(this.camera.position);
        pos.project(this.camera);
        if (pos.z > 1) { el.style.display = 'none'; return; }
        const W = this.renderer.domElement.clientWidth, H = this.renderer.domElement.clientHeight;
        const size = Math.max(0.6, Math.min(1.4, 6 / Math.max(1, far)));
        el.style.display = '';
        el.style.transform = `translate(${((pos.x + 1) / 2 * W).toFixed(0)}px, ${((1 - pos.y) / 2 * H).toFixed(0)}px) translate(-50%, -50%) scale(${size.toFixed(2)})`;
        el.style.setProperty('--left', `${(left * 360).toFixed(0)}deg`);
    }

    // ---------- Mapas ----------
    // Cuánto sube en el mapa inclinado un punto del suelo (unidades)
    mapLift(u, v) {
        if (u < 0 || v < 0 || u > 100 || v > 100) return 0;
        const w = waterSurfaceAt(u, v);
        return Math.max(0, groundAt(u, v), w === w ? w : 0) * MAP_LIFT;
    }

    // Trama de la tormenta (rayas diagonales), una por contexto
    stormFill(ctx) {
        if (ctx._storm) return ctx._storm;
        const c = document.createElement('canvas'); c.width = c.height = 12;
        const g = c.getContext('2d');
        g.fillStyle = 'rgba(124,58,237,0.42)'; g.fillRect(0, 0, 12, 12);
        g.strokeStyle = 'rgba(196,181,253,0.22)'; g.lineWidth = 3;
        g.beginPath(); g.moveTo(-3, 15); g.lineTo(15, -3); g.moveTo(-3, 3); g.lineTo(3, -3); g.moveTo(9, 15); g.lineTo(15, 9); g.stroke();
        return (ctx._storm = ctx.createPattern(c, 'repeat'));
    }

    // Vigías de tormentas: rosa de tres cazoletas; ámbar si el barómetro está libre, gris si ya no
    paintVigias(ctx, X, Y, match, big) {
        const s = big ? 1.35 : 1;
        for (const v of match.vigias || []) {
            const free = vigiaFree(v);
            ctx.save(); ctx.translate(X(v.tx), Y(v.ty, v.tx)); ctx.scale(s, s);
            ctx.fillStyle = 'rgba(20,28,38,0.85)'; ctx.strokeStyle = free ? '#ffb648' : '#94a3b8'; ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.arc(0, 0, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
            ctx.fillStyle = ctx.strokeStyle;
            for (let i = 0; i < 3; i++) {
                ctx.rotate(Math.PI * 2 / 3);
                ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -4); ctx.stroke();
                ctx.beginPath(); ctx.arc(0, -4.4, 2.2, -Math.PI / 2, Math.PI / 2); ctx.fill();
            }
            ctx.restore();
        }
    }

    // Dibuja el mapa en ctx (W px lógicos) mostrando la ventana [x0, x0+span] × [y0, y0+span] (unidades)
    paintMap(ctx, W, x0, y0, span, match, p, big) {
        const sc = W / span, X = (u) => (u - x0) * sc, Y = (v, u) => (v - y0 - (u === undefined ? 0 : this.mapLift(u, v))) * sc;
        ctx.fillStyle = '#17406b'; ctx.fillRect(0, 0, W, W);         // fuera del mapa: mar
        const bg = mapPhoto();                                      // (mapImage.js)
        if (bg) { ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(bg, X(0), Y(0) - MAP_TOP * sc, 100 * sc, (100 + MAP_TOP) * sc); }
        // Cuadrícula A–J / 1–10 (en el minimapa, muy suave y sin letras)
        ctx.strokeStyle = big ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.10)'; ctx.lineWidth = 1;
        ctx.beginPath();
        for (let k = 0; k <= 10; k++) {
            const gx = Math.round(X(k * 10)) + 0.5, gy = Math.round(Y(k * 10)) + 0.5;
            if (gx > -1 && gx < W + 1) { ctx.moveTo(gx, 0); ctx.lineTo(gx, W); }
            if (gy > -1 && gy < W + 1) { ctx.moveTo(0, gy); ctx.lineTo(W, gy); }
        }
        ctx.stroke();
        const st = match.storm;
        // Tormenta: todo lo de fuera del círculo, con trama morada
        ctx.fillStyle = this.stormFill(ctx);
        ctx.beginPath();
        ctx.rect(0, 0, W, W);
        const closed = stormClosed(st);      // (cerrada del todo: el mapa entero, sin círculos)
        if (!closed) ctx.arc(X(st.x), Y(st.y), st.radius * sc, 0, Math.PI * 2, true);
        ctx.fill('evenodd');
        if (!closed) {
            ctx.strokeStyle = 'rgba(46,16,101,0.7)'; ctx.lineWidth = 4;
            ctx.beginPath(); ctx.arc(X(st.x), Y(st.y), st.radius * sc, 0, Math.PI * 2); ctx.stroke();
            ctx.strokeStyle = '#d8b4fe'; ctx.lineWidth = 2;
            ctx.stroke();
        }
        // Próxima zona marcada (la que se está cerrando, o se cerrará dentro de un rato). En la
        // Fase 0 (bus y loot) el objetivo guardado ya es el de la Fase 1, pero todavía no hay nada
        // cerrándose de verdad: no se marca hasta la Fase 1, para no tapar casi todo el mapa sin venir a cuento.
        const hasTarget = st.targetRadius != null && match.phaseIndex > 0 && !closed;
        if (hasTarget) {
            ctx.beginPath(); ctx.arc(X(st.targetX), Y(st.targetY), Math.max(0.3, st.targetRadius) * sc, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(0,0,0,0.45)'; ctx.lineWidth = 4; ctx.stroke();
            ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
        }
        // Un círculo más, para quien ha leído el barómetro de un Vigía (vigias.js)
        const far = foreseen(match, p);
        if (far) {
            ctx.beginPath(); ctx.arc(X(far.x), Y(far.y), Math.max(0.3, far.radius) * sc, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 4; ctx.stroke();
            ctx.strokeStyle = '#5eead4'; ctx.lineWidth = 2; ctx.setLineDash([6, 4]); ctx.stroke(); ctx.setLineDash([]);
        }
        // Nombres de los sitios: todos en el mapa grande, los que caben en el minimapa
        this.paintNames(ctx, W, X, Y, sc, big, p);
        this.paintVigias(ctx, X, Y, match, big);
        this.paintVans(ctx, X, Y, match, big);       // (encima de los nombres: que no las tapen)
        const b = match.bus;
        if (b && b.progress < 1 && match.phaseIndex === 0) {
            ctx.lineCap = 'round';
            ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 4;
            ctx.beginPath(); ctx.moveTo(X(b.startX), Y(b.startY)); ctx.lineTo(X(b.endX), Y(b.endY)); ctx.stroke();
            ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 2; ctx.setLineDash([6, 5]);
            ctx.stroke();
            ctx.setLineDash([]); ctx.lineCap = 'butt';
            // Dirigible: triángulo naranja hacia donde va
            const a = Math.atan2(b.endY - b.startY, b.endX - b.startX), s = big ? 1.5 : 1.1;
            ctx.save(); ctx.translate(X(b.x), Y(b.y)); ctx.rotate(a); ctx.scale(s, s);
            ctx.fillStyle = '#f97316'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
            ctx.beginPath(); ctx.moveTo(8, 0); ctx.lineTo(-6, -6); ctx.lineTo(-3, 0); ctx.lineTo(-6, 6); ctx.closePath();
            ctx.fill(); ctx.stroke(); ctx.restore();
        }
        const me = p && p.alive && !p.inBus;
        // Fuera de la próxima zona marcada (la que se cierra o se va a cerrar): línea hasta su borde,
        // aunque ya estés a salvo de la tormenta actual (p.ej. en la zona segura pero fuera de la que viene)
        if (me && hasTarget && st.targetRadius > 0) {
            const dx = p.x - st.targetX, dy = p.y - st.targetY, dd = Math.hypot(dx, dy);
            if (dd > st.targetRadius) {
                const ex = st.targetX + dx / dd * st.targetRadius, ey = st.targetY + dy / dd * st.targetRadius;
                ctx.lineCap = 'round';
                ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = 5;
                ctx.beginPath(); ctx.moveTo(X(p.x), Y(p.y, p.x)); ctx.lineTo(X(ex), Y(ey, ex)); ctx.stroke();
                ctx.strokeStyle = '#fff'; ctx.lineWidth = 2.5; ctx.setLineDash([7, 5]);
                ctx.beginPath(); ctx.moveTo(X(p.x), Y(p.y, p.x)); ctx.lineTo(X(ex), Y(ey, ex)); ctx.stroke();
                ctx.setLineDash([]); ctx.lineCap = 'butt';
            }
        }
        // Marcador (en el minimapa, pegado al borde si queda fuera)
        if (this.pin) {
            let px = X(this.pin.x), py = Y(this.pin.y, this.pin.x);
            const m = 9;
            const out = px < m || py < m + 10 || px > W - m || py > W - m;
            if (out && !big) {
                const cx = W / 2, cy = W / 2, ang = Math.atan2(py - cy, px - cx);
                const k = Math.min((W / 2 - m) / Math.abs(Math.cos(ang) || 1e-6), (W / 2 - m - 6) / Math.abs(Math.sin(ang) || 1e-6));
                px = cx + Math.cos(ang) * k; py = cy + Math.sin(ang) * k + 6;
            }
            this.paintPin(ctx, px, py, big ? 1.4 : 1);
        }
        this.paintMate(ctx, W, X, Y, p, big);                       // debajo de tu flecha, para no taparte
        if (me) {                                                    // tú: cono de visión y flecha según la cámara
            const x = X(p.x), y = Y(p.y), yaw = this.look.yaw, s = big ? 1.4 : 1.15;
            const fx = -Math.sin(yaw), fy = -Math.cos(yaw), a = Math.atan2(fy, fx), R = big ? 46 : 38;
            const cone = ctx.createRadialGradient(x, y, 0, x, y, R);
            cone.addColorStop(0, 'rgba(255,255,255,0.38)'); cone.addColorStop(1, 'rgba(255,255,255,0)');
            ctx.fillStyle = cone;
            ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, R, a - 0.62, a + 0.62); ctx.closePath(); ctx.fill();
            this.paintArrow(ctx, x, y, fx, fy, s, '#facc15');
        }
        if (big) {                                                   // letras y números de la cuadrícula
            ctx.font = '800 12px Inter, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillStyle = 'rgba(8,12,24,0.55)'; ctx.fillRect(0, 0, W, 16); ctx.fillRect(0, 16, 16, W - 16);
            ctx.fillStyle = 'rgba(255,255,255,0.85)';
            for (let k = 0; k < 10; k++) {
                const cx = X(k * 10 + 5), cy = Y(k * 10 + 5);
                if (cx > 16 && cx < W) ctx.fillText('ABCDEFGHIJ'[k], cx, 8.5);
                if (cy > 16 && cy < W) ctx.fillText(String(k + 1), 8, cy);
            }
            ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
        } else {                                                     // norte arriba
            ctx.font = '900 11px Inter, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillStyle = 'rgba(8,12,24,0.6)'; ctx.beginPath(); ctx.arc(W / 2, 9, 8, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = '#fca5a5'; ctx.fillText('N', W / 2, 9.5);
            ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
        }
    }

    // Flecha de posición apuntando hacia (fx, fy)
    paintArrow(ctx, x, y, fx, fy, s, color) {
        ctx.fillStyle = color; ctx.strokeStyle = '#111'; ctx.lineWidth = 1.6; ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(x + fx * 8 * s, y + fy * 8 * s);
        ctx.lineTo(x - fx * 5 * s + fy * 5 * s, y - fy * 5 * s - fx * 5 * s);
        ctx.lineTo(x - fx * 2 * s, y - fy * 2 * s);
        ctx.lineTo(x - fx * 5 * s - fy * 5 * s, y - fy * 5 * s + fx * 5 * s);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.lineJoin = 'miter';
    }

    // Reboot Vans (solo en dúos)
    // Reboot Vans (dúos): chapa turquesa con una furgoneta blanca, para que no se confundan con los edificios
    paintVans(ctx, X, Y, match, big) {
        const vans = match && match.rebootVans;
        if (!vans || !vans.length) return;
        const r = big ? 11 : 10;
        for (const v of vans) {
            ctx.save();
            ctx.translate(X(v.x), Y(v.y, v.x) + (big ? 16 : 0));     // en el mapa grande, bajo el nombre del sitio
            ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2);
            ctx.fillStyle = '#06b6d4'; ctx.fill();
            ctx.lineWidth = 2; ctx.strokeStyle = '#fff'; ctx.stroke();
            ctx.scale(r / 10, r / 10);
            ctx.fillStyle = '#fff';
            ctx.beginPath();                                    // carrocería con el morro inclinado
            ctx.moveTo(-6.5, -4); ctx.lineTo(2.5, -4); ctx.lineTo(6.5, 0); ctx.lineTo(6.5, 3); ctx.lineTo(-6.5, 3);
            ctx.closePath(); ctx.fill();
            ctx.fillStyle = '#0e7490';
            ctx.fillRect(1.2, -2.6, 2.4, 2.4);                  // ventanilla
            for (const x of [-3.5, 3.5]) {                      // ruedas
                ctx.beginPath(); ctx.arc(x, 3.4, 2.1, 0, Math.PI * 2); ctx.fillStyle = '#0f172a'; ctx.fill();
            }
            ctx.restore();
        }
    }

    // Flecha del compañero de dúo, hacia donde mira (roja si está derribado). En el minimapa,
    // pegada al borde si queda fuera.
    paintMate(ctx, W, X, Y, p, big) {
        const mate = p && p.teammate;
        if (!mate || !mate.alive || mate.inBus) return;
        let h = 0;
        for (const act of this.actors.values()) if (act.p === mate) { h = act.heading || 0; break; }
        let x = X(mate.x), y = Y(mate.y, mate.x);
        const m = 9;
        if (!big && (x < m || y < m || x > W - m || y > W - m)) {
            const c = W / 2, k = (c - m) / Math.max(Math.abs(x - c), Math.abs(y - c));
            x = c + (x - c) * k; y = c + (y - c) * k;
        }
        this.paintArrow(ctx, x, y, Math.sin(h), Math.cos(h), big ? 1.4 : 1.15, mate.isKnocked ? '#ef4444' : '#38bdf8');
    }

    // Nombres de los sitios con contorno oscuro; el sitio donde estás, resaltado
    paintNames(ctx, W, X, Y, sc, big, p) {
        const here = p && p.alive && !p.inBus ? placeAt(p.x, p.y) : null;
        const small = !big && sc < 5;                                     // minimapa desde el dirigible: sin nombres
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
        const placed = [], m0 = big ? 18 : 2;                             // (en el grande, sin pisar las letras del borde)
        // Solo los sitios principales (los del spot de caída); los pequeños no llevan nombre
        for (const name of Object.keys(SPOTS)) {
            const c = SPOT_COORDS[name];
            if (!c) continue;
            let x = X(c.x), y = Y(c.y, c.x);
            if (x < -60 || x > W + 60 || y < -10 || y > W + 10) continue;
            // Minimapa: solo los cercanos; el tuyo ya sale debajo y taparía tu flecha
            if (!big && (small || name === here)) continue;
            const size = big ? 9.5 * Math.min(1.6, Math.max(1, sc / 8)) : 8.5;
            ctx.font = `800 ${size.toFixed(1)}px Inter, sans-serif`;
            const label = big ? name.toUpperCase() : name;
            const hw = ctx.measureText(label).width / 2 + 2, hh = size * 0.62;
            x = Math.max(m0 + hw, Math.min(W - hw - 2, x));                   // que no se corte por los lados
            // Si pisa otro nombre, prueba un poco más abajo o más arriba (en el minimapa, si no cabe, no sale)
            const hits = (yy) => placed.some(r => Math.abs(r.x - x) < r.hw + hw && Math.abs(r.y - yy) < r.hh + hh);
            const ty = [y, y + hh * 2.1, y - hh * 2.1].find(yy => !hits(yy));
            if (ty == null && !big) continue;
            y = ty ?? y;
            placed.push({ x, y, hw, hh });
            ctx.strokeStyle = 'rgba(6,10,22,0.85)'; ctx.lineWidth = 3;
            ctx.strokeText(label, x, y);
            ctx.fillStyle = name === here ? '#fde68a' : '#fff';
            ctx.fillText(label, x, y);
        }
        ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic'; ctx.lineJoin = 'miter';
    }

    // Chincheta del marcador con la punta en (x, y)
    paintPin(ctx, x, y, s = 1) {
        ctx.save();
        ctx.translate(x, y); ctx.scale(s, s);
        ctx.fillStyle = '#facc15'; ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.bezierCurveTo(-3, -6, -7, -9, -7, -14);
        ctx.arc(0, -14, 7, Math.PI, 0);
        ctx.bezierCurveTo(7, -9, 3, -6, 0, 0);
        ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#0f172a'; ctx.beginPath(); ctx.arc(0, -14, 2.6, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
    }

    // Ajusta el tamaño interno de un canvas a su tamaño en pantalla × devicePixelRatio (nitidez)
    fitCanvas(cv, ctx, size) {
        const dpr = Math.min(3, window.devicePixelRatio || 1), px = Math.round(size * dpr);
        if (cv.width !== px) { cv.width = cv.height = px; ctx._storm = null; }
        ctx.setTransform(px / size, 0, 0, px / size, 0, 0);
    }

    // Minimapa: con zoom, centrado en ti (o en el dirigible); debajo, dónde estás
    drawMap(match, p) {
        const W = 180, SPAN = 26;
        this.fitCanvas(this.el.map, this.mapCtx, W);
        let cx = 50, cy = 50, span = 100;
        if (p && p.alive && !p.inBus) { cx = p.x; cy = p.y; span = p.isFlying ? SPAN * 1.6 : SPAN; }
        else if (p && p.inBus && match.bus) { cx = match.bus.x; cy = match.bus.y; span = SPAN * 2.2; }
        else if (this.mateCam && p.teammate) { cx = p.teammate.x; cy = p.teammate.y; span = SPAN; }
        this.paintMap(this.mapCtx, W, cx - span / 2, cy - span / 2, span, match, p, false);
        const me = p && p.alive && !p.inBus;
        const place = me ? placeAt(p.x, p.y) : null;
        this.setHtml('mapzone', me ? `<b>${gridRef(p.x, p.y)}</b>${place ? esc(place) : ''}` : '');
    }

    // Ventana del mapa grande según el zoom (la rueda acerca hacia el cursor; arrastrar mueve)
    bigView() {
        const v = this.bmView || (this.bmView = { zoom: 1, cx: 50, cy: 50 });
        const span = 100 / v.zoom;
        v.cx = Math.max(span / 2, Math.min(100 - span / 2, v.cx));
        v.cy = Math.max(span / 2, Math.min(100 - span / 2, v.cy));
        return { x0: v.cx - span / 2, y0: v.cy - span / 2, span };
    }

    // Mapa grande (M): el mapa entero (o acercado); clic para poner/quitar el marcador
    drawBigMap() {
        const match = this.match || (this.getMatch && this.getMatch());
        if (!match) return;
        const cv = this.el.bigcv, W = cv.clientWidth || 760;
        this.fitCanvas(cv, this.bigCtx, W);
        const { x0, y0, span } = this.bigView();
        const p = this.human();
        this.paintMap(this.bigCtx, W, x0, y0, span, match, p, true);
        // Cabecera: fase, tormenta, vivos y dónde estás
        const cfg = match.STORM_CONFIG[match.phaseIndex], now = Date.now();
        let storm = '';
        if (stormClosed(match.storm)) storm = '<b class="closing">La tormenta lo cubre todo</b>';
        else if (cfg && match.phaseIndex > 0) {
            const left = Math.max(0, Math.ceil(((match.phaseState === 'WAITING' ? cfg.wait : cfg.close) - (now - match.lastPhaseChange)) / 1000));
            const t = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
            storm = match.phaseState === 'WAITING' ? `La tormenta se cierra en <b>${t}</b>` : `<b class="closing">La tormenta se está cerrando · ${t}</b>`;
        } else storm = 'Fase de caída · la tormenta aún no se mueve';
        const me = p && p.alive && !p.inBus, st = match.storm;
        let where = '';
        if (me) {
            const place = placeAt(p.x, p.y);
            where = `<span class="bm-me">${HUD_SVG.person}<b>${gridRef(p.x, p.y)}</b>${place ? ' · ' + esc(place) : ''}</span>`;
            if (st.targetRadius != null && match.phaseIndex > 0 && !stormClosed(st)) {
                const out = Math.hypot(p.x - st.targetX, p.y - st.targetY) - st.targetRadius;
                where += out > 0 ? `<span class="bm-out">A ${Math.round(out * S)} m de la zona segura</span>` : '<span class="bm-in">Dentro de la próxima zona</span>';
            }
        }
        const phase = match.phaseIndex > 0 ? `Fase ${match.phaseIndex}` : 'Inicio';
        this.setHtml('bmtop', `<span class="bm-phase">${phase}</span><span>${HUD_SVG.clock}${storm}</span><span>${HUD_SVG.person}${match.alivePlayers.length} vivos</span>${where}`);
        const K = Controls.keyOf;
        this.setHtml('bmhint', `Clic: ${this.pin ? 'mover' : 'poner'} marcador · clic derecho o encima: quitarlo · rueda: zoom · arrastrar: mover · <b>${esc(K('map'))}</b> / <b>Esc</b> cerrar`);
    }

    toggleBigMap(open = !this.mapOpen) {
        if (!this.el) return;
        if (open && (this.spectating || !this.human())) open = false;
        if (open === !!this.mapOpen) return;
        this.mapOpen = open;
        this.el.bigmap.style.display = open ? 'flex' : 'none';
        if (open) {
            this.firing = this.aiming = false;
            this.bmView = { zoom: 1, cx: 50, cy: 50 };              // se abre con el mapa entero
            document.exitPointerLock?.();
            this.drawBigMap();
        } else if (this.running && !this.spectating) this.lockPointer && this.lockPointer();
    }

    // Marcador en el mundo: haz de luz en 3D y chincheta en pantalla con la distancia
    updatePin(p) {
        const pin = this.pin;
        if (!this.pinBeam) {
            const geo = new THREE.CylinderGeometry(0.45, 0.45, 160, 10, 1, true);
            geo.translate(0, 80, 0);
            const mat = new THREE.MeshBasicMaterial({ color: 0xfacc15, transparent: true, opacity: 0.38, depthWrite: false, side: THREE.DoubleSide });
            this.pinBeam = new THREE.Mesh(geo, mat);
            this.pinBeam.renderOrder = 5;
            this.scene.add(this.pinBeam);
        }
        const show = !!(pin && p && !this.spectating);
        this.pinBeam.visible = show;
        if (!show) { this.setHtml('pinmk', ''); return; }
        const gy = groundAt(pin.x, pin.y);
        this.pinBeam.position.set(pin.x * S - HALF, gy, pin.y * S - HALF);
        // Proyección a pantalla (si queda detrás o fuera, se pega al borde)
        const v = new THREE.Vector3(pin.x * S - HALF, gy + 2.5, pin.y * S - HALF).project(this.camera);
        const el = this.renderer.domElement, Wp = el.clientWidth, Hp = el.clientHeight;
        let sx = (v.x * 0.5 + 0.5) * Wp, sy = (-v.y * 0.5 + 0.5) * Hp;
        if (v.z > 1) { sx = Wp - sx; sy = Hp - 40; }                   // detrás de ti: abajo
        const m = 30;
        sx = Math.max(m, Math.min(Wp - m, sx)); sy = Math.max(m + 20, Math.min(Hp - m, sy));
        const dist = Math.round(Math.hypot(p.x - pin.x, p.y - pin.y) * S);
        this.setHtml('pinmk', `<div style="transform:translate(${sx.toFixed(0)}px,${sy.toFixed(0)}px)"><i></i><span>${dist} m</span></div>`);
    }

}
