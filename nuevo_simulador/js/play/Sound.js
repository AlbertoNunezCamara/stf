// Sonidos del modo Jugar: muestras de sfx/ (Kenney CC0 + efectos generados con IA, ver sfx/LEEME.md)
// con respaldo sintetizado con Web Audio mientras cargan: disparos (propios y de los rivales, con
// volumen por distancia y panorámica según de dónde vienen), impactos, bajas, construcción, piqueta,
// cofres, daño, recargas, curas, pasos según el suelo y ambientes en bucle. M silencia.
let ctx = null, master = null, world = null, noiseBuf = null;   // (world: lo que hacen los demás y no es peligro; ver duck)
let muted = false;
try { muted = localStorage.getItem('stf_play_mute') === '1'; } catch (e) { /* sin almacenamiento */ }

// El navegador solo deja arrancar el audio tras un gesto del usuario (clic o tecla)
export function unlock() {
    if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = muted ? 0 : 0.35;
        // Limitador al final: con las muestras más subidas (GAIN) varios disparos a la vez no saturan
        const lim = ctx.createDynamicsCompressor();
        lim.threshold.value = -6; lim.knee.value = 4; lim.ratio.value = 12;
        lim.attack.value = 0.002; lim.release.value = 0.15;
        master.connect(lim); lim.connect(ctx.destination);
        world = ctx.createGain();
        world.connect(master);
        noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state !== 'running') ctx.resume();
    loadSamples();
}

export function toggleMute() {
    muted = !muted;
    try { localStorage.setItem('stf_play_mute', muted ? '1' : '0'); } catch (e) { /* nada */ }
    if (master) master.gain.value = muted ? 0 : 0.35;
    return muted;
}
export const isMuted = () => muted;

const ready = () => ctx && ctx.state === 'running' && !muted;

// Prioridad: al sonar algo importante (te dan, pasos de un rival pegado), las obras y roturas de alrededor bajan un momento
function duck(to = 0.35, sec = 0.5) {
    const t = ctx.currentTime, g = world.gain;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(to, t, 0.02);
    g.setTargetAtTime(1, t + sec, 0.25);
}

// ---------- Muestras de audio (sfx/): packs CC0 de Kenney y efectos generados con IA ----------
// Se cargan tras el primer gesto; mientras no estén (o si falla alguna) suena la versión sintética.
// Cada sonido puede tener variantes: se elige una al azar y se varía un poco el tono.
const SFX = new URL('../../sfx/', import.meta.url).href;
const kn = (pack, name, n, pad = 3, sep = '_') => Array.from({ length: n }, (_, i) => `kenney/${pack}/${name}${sep}${String(i).padStart(pad, '0')}.ogg`);
const kr = (name, ids) => ids.map(i => `kenney/rpg-audio/${name}${i}.ogg`);
const LIB = {
    rifle: ['ia/01_rifle.mp3'], shotgun: ['ia/03_escopeta.mp3'],
    pistol: ['ia/64_pistola.mp3'], pistolLast: ['ia/63_pistola_grave.mp3'], reloadPISTOL: ['ia/61_recarga_pistola.mp3'],
    reloadRIFLE: ['ia/04_recarga_rifle.mp3'], reloadSHOTGUN: ['ia/05_recarga_escopeta.mp3'], dry: ['ia/06_sin_balas.mp3'],
    bandage: ['ia/07_venda.mp3'], potion: ['ia/08_pocion_escudo.mp3'], shieldBreak: ['ia/09_escudo_roto.mp3'],
    hit: ['ia/10_impacto.mp3'], head: ['ia/11_impacto_cabeza.mp3'], kill: ['ia/12_baja.mp3'],
    chest: ['ia/13_abrir_cofre.mp3'], chestHum: ['ia/14_cofre_zumbido_loop.mp3'],
    freefall: ['ia/15_viento_caida_loop.mp3'], glider: ['ia/16_abrir_planeador.mp3'], land: ['ia/17_aterrizaje.mp3'],
    wind: ['ia/18_viento_ambiente_loop.mp3'], river: ['ia/19_rio_loop.mp3'], storm: ['ia/20_tormenta_loop.mp3'],
    splash: ['ia/21_chapoteo.mp3'],
    horn: ['ia/22_bocina.mp3'], countdown: ['ia/23_cuenta_atras.mp3'], victory: ['ia/24_victoria.mp3'], defeat: ['ia/25_derrota.mp3'],
    bulletHit: ['ia/26_bala_pared.mp3'], knocked: ['ia/27_derribado.mp3'], revive: ['ia/28_reanimar.mp3'],
    reboot: ['ia/35_reboot.mp3'], shieldHit: ['ia/29_escudo_golpe.mp3'], jump: ['ia/30_salto.mp3'], slide: ['ia/31_deslizar.mp3'],
    surgeZap: ['ia/32_surge_rayo.mp3'], stormIn: ['ia/33_entrar_tormenta.mp3'], stormOut: ['ia/34_salir_tormenta.mp3'],
    doorOpen: ['ia/36_puerta_abrir.mp3', 'ia/36_puerta_abrir_b.mp3'], doorClose: ['ia/37_puerta_cerrar.mp3', 'ia/37_puerta_cerrar_b.mp3'],
    flutter: ['ia/38_ala_aleteo_loop.mp3'], wingOpen: ['ia/39_ala_abrir.mp3', 'ia/39_ala_abrir_b.mp3'], wingClose: ['ia/42_ala_guardar.mp3'],
    umbOpen: ['ia/40_paraguas_abrir.mp3'], umbClose: ['ia/43_paraguas_cerrar.mp3'], cloudOpen: ['ia/41_nube_abrir.mp3'],
    editSel: ['ia/46_editar_marcar.mp3'], editOk: ['ia/47_editar_confirmar.mp3'], editBack: ['ia/48_editar_restablecer.mp3'],
    whiz: ['ia/50_bala_roza.mp3', 'ia/50_bala_roza_b.mp3'],
    foeShield: ['ia/51_escudo_rival_roto.mp3'], foeKnock: ['ia/52_rival_derribado.mp3'], healDone: ['ia/53_cura_lista.mp3'],
    heart: ['ia/54_latido_loop.mp3'], stormHit: ['ia/55_tormenta_golpe.mp3'], drop: ['ia/56_soltar_objeto.mp3'],
    ammo: ['ia/57_coger_municion.mp3'], matSwitch: ['ia/58_cambiar_material.mp3'],
    wingFar: ['ia/44_ala_rival.mp3'], landFar: ['ia/45_aterrizar_rival.mp3'],
    cloth: kr('cloth', [1, 2, 3, 4]), clothBelt: ['kenney/rpg-audio/clothBelt.ogg', 'kenney/rpg-audio/clothBelt2.ogg'],
    step_grass: kn('impact-sounds', 'footstep_grass', 5), step_concrete: kn('impact-sounds', 'footstep_concrete', 5),
    step_wood: kn('impact-sounds', 'footstep_wood', 5), step_snow: kn('impact-sounds', 'footstep_snow', 5),
    step_carpet: kn('impact-sounds', 'footstep_carpet', 5),
    pick_wood: kn('impact-sounds', 'impactWood_medium', 5), pick_stone: kn('impact-sounds', 'impactMining', 5),
    pick_metal: kn('impact-sounds', 'impactMetal_medium', 5), pick_air: kn('impact-sounds', 'impactGeneric_light', 5),
    break_wood: kn('impact-sounds', 'impactWood_heavy', 5), break_stone: kn('impact-sounds', 'impactPlate_heavy', 5),
    break_metal: kn('impact-sounds', 'impactMetal_heavy', 5), break_glass: kn('impact-sounds', 'impactGlass_heavy', 5),
    build_wood: kn('impact-sounds', 'impactPlank_medium', 5), build_stone: kn('impact-sounds', 'impactPlate_medium', 5),
    build_metal: kn('impact-sounds', 'impactTin_medium', 5), edit_foe: kn('impact-sounds', 'impactWood_light', 5),
    death: kn('impact-sounds', 'impactPunch_heavy', 5),
    hurt: kn('impact-sounds', 'impactPunch_medium', 5), fall: kn('impact-sounds', 'impactSoft_heavy', 5),
    swap: kr('drawKnife', [1, 2, 3]), swapClick: ['kenney/rpg-audio/metalClick.ogg', 'kenney/rpg-audio/metalLatch.ogg'],
    pickup: kr('cloth', [1, 2, 3, 4]).concat(['kenney/rpg-audio/handleSmallLeather.ogg', 'kenney/rpg-audio/handleSmallLeather2.ogg']),
    zone: kn('sci-fi-sounds', 'forceField', 5), surge: kn('sci-fi-sounds', 'lowFrequency_explosion', 2),
    explosion: kn('sci-fi-sounds', 'explosionCrunch', 5), bus: kn('sci-fi-sounds', 'spaceEngineLow', 5),
};
LIB.click = ['kenney/ui-audio/click1.ogg', 'kenney/ui-audio/click2.ogg', 'kenney/ui-audio/click3.ogg', 'kenney/ui-audio/click4.ogg', 'kenney/ui-audio/click5.ogg'];
// Ganancia propia de cada muestra: los ficheros vienen grabados a niveles muy distintos (la
// carabina, unos 22 dB por debajo de la escopeta; la venda o desenfundar, casi inaudibles). Medido
// con el RMS de los 100 ms más fuertes, para que suenen parejos con escopeta, cabeza o baja.
const GAIN = {
    rifle: 9, hit: 4, dry: 3.5, reloadRIFLE: 3, reloadSHOTGUN: 1.3, reloadPISTOL: 0.65,
    bandage: 15, swap: 8, swapClick: 2.5, land: 1.5, splash: 2,
    editSel: 3, editOk: 1.6, editBack: 0.6, foeShield: 0.6, foeKnock: 0.45, healDone: 3.5,
    stormHit: 0.65, drop: 3, matSwitch: 1.4,
    pick_wood: 1.5, pick_metal: 1.5, pick_air: 1.6, build_stone: 1.4, build_metal: 1.8,
    step_grass: 1.9, step_concrete: 2, step_wood: 1.1, step_snow: 1.05, step_carpet: 1.7,   // (parejos entre sí: que el suelo no esconda a nadie)
};
// …y de cada fichero, cuando las variantes de un mismo sonido no vienen parejas
const FILE_GAIN = {
    'ia/64_pistola.mp3': 0.8, 'ia/63_pistola_grave.mp3': 0.35,
    'ia/50_bala_roza.mp3': 0.45, 'ia/50_bala_roza_b.mp3': 1.7, 'ia/57_coger_municion.mp3': 4.5,
    'ia/36_puerta_abrir.mp3': 2.5, 'ia/36_puerta_abrir_b.mp3': 1.1, 'ia/37_puerta_cerrar.mp3': 0.6, 'ia/37_puerta_cerrar_b.mp3': 0.7,
    'ia/39_ala_abrir.mp3': 0.45, 'ia/39_ala_abrir_b.mp3': 0.3, 'ia/42_ala_guardar.mp3': 0.35, 'ia/40_paraguas_abrir.mp3': 0.8,
    'ia/43_paraguas_cerrar.mp3': 0.75, 'ia/41_nube_abrir.mp3': 5, 'ia/44_ala_rival.mp3': 1.8, 'ia/45_aterrizar_rival.mp3': 2.8,
};
// Lo mismo para los bucles (viento, río, tormenta, caída y cofre cerca)
const LOOP_GAIN = { wind: 4, river: 3, storm: 1.8, freefall: 1.5, chestHum: 2, flutter: 2, heart: 1.5 };
const bufs = {};      // nombre -> [AudioBuffer]
let loading = false;
function loadSamples() {
    if (loading || !ctx) return;
    loading = true;
    for (const [name, urls] of Object.entries(LIB)) {
        bufs[name] = [];
        for (const u of urls) {
            fetch(SFX + u).then(r => r.ok ? r.arrayBuffer() : Promise.reject(r.status))
                .then(a => ctx.decodeAudioData(a))
                .then(b => { b.gain = FILE_GAIN[u] || 1; bufs[name].push(b); refreshLoops(); })
                .catch(() => { /* se queda la versión sintética */ });
        }
    }
}
// Reproduce una muestra; devuelve false si aún no está cargada (y entonces se sintetiza)
function sample(name, vol = 1, pan = 0, { rate = 1, jitter = 0.06, delay = 0, lowpass = 0, bus = master, from = 0, dur = 0 } = {}) {
    const list = bufs[name];
    if (!list || !list.length) return false;
    const src = ctx.createBufferSource();
    src.buffer = list[Math.floor(Math.random() * list.length)];
    src.playbackRate.value = rate * (1 + (Math.random() * 2 - 1) * jitter);
    let node = src;
    if (lowpass) {
        const f = ctx.createBiquadFilter();
        f.type = 'lowpass'; f.frequency.value = lowpass;
        src.connect(f); node = f;
    }
    node.connect(out(vol * (GAIN[name] || 1) * (src.buffer.gain || 1), pan, bus));
    if (window.__snd) window.__snd.push({ name, vol, pan, lowpass, t: Date.now() });   // (depuración: window.__snd = [] apunta lo que suena)
    if (dur) src.start(ctx.currentTime + delay, from, dur);   // (solo un trozo)
    else src.start(ctx.currentTime + delay, from);
    return true;
}

// Sonidos en bucle (viento, río, tormenta, caída, cofre cerca): setLoop(nombre, volumen) cada frame
const loops = {};
function refreshLoops() { for (const name in loops) startLoop(name); }
function startLoop(name) {
    const L = loops[name];
    if (!L || L.src || !ctx || !bufs[name] || !bufs[name].length) return;
    L.src = ctx.createBufferSource();
    L.src.buffer = bufs[name][0];
    L.src.loop = true;
    L.src.connect(L.gain);
    L.src.start(ctx.currentTime, Math.random() * L.src.buffer.duration);
}
// (rate: velocidad de reproducción, para que el viento suba de tono al caer más deprisa)
export function setLoop(name, vol, rate = 1) {
    if (!ctx) return;
    let L = loops[name];
    if (!L) {
        if (vol <= 0.001) return;
        L = loops[name] = { gain: ctx.createGain(), src: null };
        L.gain.gain.value = 0;
        L.gain.connect(master);
    }
    startLoop(name);
    if (L.src) L.src.playbackRate.setTargetAtTime(rate, ctx.currentTime, 0.3);
    L.gain.gain.setTargetAtTime(muted ? 0 : Math.max(0, vol) * (LOOP_GAIN[name] || 1), ctx.currentTime, 0.25);
}
export function stopLoops() { for (const name in loops) setLoop(name, 0); }

function out(vol, pan, bus = master) {
    const g = ctx.createGain();
    g.gain.value = vol;
    if (ctx.createStereoPanner) {
        const p = ctx.createStereoPanner();
        p.pan.value = Math.max(-1, Math.min(1, pan || 0));
        g.connect(p); p.connect(bus);
    } else g.connect(bus);
    return g;
}

function noise(dest, t0, dur, freq, q, peak) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(peak, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    src.connect(f); f.connect(g); g.connect(dest);
    src.start(t0, Math.random() * 0.5, dur + 0.05);
}

function tone(dest, t0, dur, f0, f1, type = 'sine', peak = 0.6) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(peak, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(g); g.connect(dest);
    o.start(t0); o.stop(t0 + dur + 0.02);
}

// ---------- Disparos ----------
// Cada arma suena igual la dispare quien la dispare: lo único que cambia es el volumen, según a qué distancia
// está (d, en unidades de mapa: 1 = 8 m; 0 = la tuya). Más allá de SHOT_R no se oye.
export const SHOT_R = { RIFLE: 30, PISTOL: 26, SHOTGUN: 22 };   // 240, 208 y 176 m
export function shotVolume(type, d) {
    const R = SHOT_R[type] || SHOT_R.RIFLE;
    return d >= R ? 0 : (1 - (d / R) ** 2) / (1 + d / 5);
}
// type: 'RIFLE' | 'SHOTGUN' | 'PISTOL'; pan -1..1; last: la última bala del cargador de la pistola (suena distinta)
const SHOTS = { RIFLE: ['rifle', 1], SHOTGUN: ['shotgun', 1], PISTOL: ['pistol', 1] };
export function shot(type, d = 0, pan = 0, last = false) {
    if (!SHOTS[type]) type = 'RIFLE';
    const vol = shotVolume(type, d);
    if (vol <= 0.004 || !ready()) return;
    const [name, k] = SHOTS[type];
    if (type === 'PISTOL' && last) sample('pistolLast', vol * k, pan, { jitter: 0.03 });   // (el mismo disparo, con un golpe grave debajo)
    if (sample(name, vol * k, pan)) return;
    const t = ctx.currentTime, o = out(vol, pan);
    if (type === 'RIFLE') {
        noise(o, t, 0.09, 1800, 0.9, 0.9);
        tone(o, t, 0.08, 220, 70, 'triangle', 0.5);
    } else {
        noise(o, t, 0.28, 900, 0.7, 1.0);
        tone(o, t, 0.22, 140, 45, 'sine', 0.9);
    }
}

export function hit(head) {
    if (!ready()) return;
    if (sample(head ? 'head' : 'hit', head ? 0.6 : 0.45, 0, { jitter: 0.03 })) return;
    const t = ctx.currentTime, d = out(0.5, 0);
    tone(d, t, 0.06, head ? 1800 : 1250, head ? 1800 : 1250, 'square', 0.25);
    if (head) tone(d, t + 0.05, 0.18, 2400, 2400, 'sine', 0.35);
}

// Golpe en el punto débil del pico: campanita
export function weak() {
    if (!ready()) return;
    const t = ctx.currentTime, d = out(0.5, 0);
    tone(d, t, 0.09, 1320, 1320, 'triangle', 0.5);
    tone(d, t + 0.05, 0.2, 1980, 1980, 'sine', 0.45);
}

export function kill() {
    if (!ready()) return;
    if (sample('kill', 0.7, 0, { jitter: 0 })) return;
    const t = ctx.currentTime, d = out(0.6, 0);
    tone(d, t, 0.12, 660, 660, 'triangle', 0.5);
    tone(d, t + 0.1, 0.25, 990, 990, 'triangle', 0.5);
}

export function build(mat = 'wood') {
    if (!ready()) return;
    if (sample('build_' + (mat in { wood: 1, stone: 1, metal: 1 } ? mat : 'wood'), 0.5)) return;
    const t = ctx.currentTime, d = out(0.45, 0);
    tone(d, t, 0.12, 170, 90, 'sine', 0.8);
    noise(d, t, 0.06, 1200, 1.5, 0.4);
}

// mat: material de lo golpeado ('wood' | 'stone' | 'metal') o nada si se golpea el aire
export function pick(hitSomething, mat) {
    if (!ready()) return;
    if (sample(hitSomething ? 'pick_' + (mat in { wood: 1, stone: 1, metal: 1 } ? mat : 'wood') : 'pick_air', hitSomething ? 0.55 : 0.2)) return;
    const t = ctx.currentTime, d = out(0.35, 0);
    noise(d, t, 0.05, hitSomething ? 2500 : 3500, 2, hitSomething ? 0.8 : 0.3);
    if (hitSomething) tone(d, t, 0.08, 420, 260, 'triangle', 0.4);
}

export function chest() {
    if (!ready()) return;
    if (sample('chest', 0.6, 0, { jitter: 0.02 })) return;
    const t = ctx.currentTime, d = out(0.4, 0);
    [523, 659, 784, 1046].forEach((f, i) => tone(d, t + i * 0.07, 0.25, f, f, 'sine', 0.4));
}

// Te dan: más fuerte cuanto más daño. La muestra es casi todo graves; el chasquido hace que se oiga en cualquier altavoz
export function hurt(pan = 0, dmg = 30) {
    if (!ready()) return;
    const k = Math.min(1, dmg / 70), t0 = ctx.currentTime, c = out(0.55 + 0.45 * k, pan);
    duck();
    noise(c, t0, 0.09, 1700, 0.8, 0.75);
    tone(c, t0, 0.1, 620, 240, 'triangle', 0.45);
    if (sample('hurt', 0.65 + 0.35 * k, pan)) return;
    const t = ctx.currentTime, d = out(0.6, pan);
    tone(d, t, 0.18, 120, 60, 'sine', 0.9);
    noise(d, t, 0.1, 400, 1, 0.5);
}

// Te eliminan: golpe seco y caída de tono, antes de la música de derrota
export function eliminated(pan = 0) {
    if (!ready()) return;
    const t = ctx.currentTime, d = out(0.95, pan * 0.5);
    duck(0.15, 1.2);
    sample('death', 1, pan * 0.5, { rate: 0.85 });
    noise(d, t, 0.16, 1400, 0.7, 0.9);
    tone(d, t, 0.75, 520, 70, 'triangle', 0.55);
    tone(d, t + 0.05, 0.6, 130, 45, 'sine', 0.8);
}

// Eliminación: llega el farol volador (zumbido de hélices que baja) y abre el haz (campanilla, subida y absorción)
export function lanternIn(vol = 0.8, pan = 0) {
    if (!ready() || vol < 0.02) return;
    const t = ctx.currentTime, d = out(vol, pan);
    for (const [f, k] of [[310, 1], [317, 0.8], [622, 0.35]]) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'sawtooth'; o.frequency.setValueAtTime(f * 1.7, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.2);
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.07 * k, t + 0.16); g.gain.exponentialRampToValueAtTime(0.045 * k, t + 0.35); g.gain.setValueAtTime(0.045 * k, t + 1.1); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.55);
        o.frequency.setValueAtTime(f, t + 1.1); o.frequency.exponentialRampToValueAtTime(f * 2, t + 1.55);
        o.connect(g); g.connect(d); o.start(t); o.stop(t + 1.6);
    }
    noise(d, t, 0.25, 900, 0.8, 0.12);
}
export function lanternBeam(vol = 0.8, pan = 0) {
    if (!ready() || vol < 0.02) return;
    const t = ctx.currentTime, d = out(vol, pan);
    tone(d, t, 0.35, 1320, 1320, 'sine', 0.3); tone(d, t + 0.02, 0.3, 1980, 1980, 'sine', 0.16);
    noise(d, t, 0.25, 3200, 0.9, 0.3);
    // La rejilla sube, y luego los trozos se van hacia la lente
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'triangle'; o.frequency.setValueAtTime(180, t + 0.05); o.frequency.exponentialRampToValueAtTime(760, t + 0.48); o.frequency.exponentialRampToValueAtTime(1900, t + 0.75);
    g.gain.setValueAtTime(0.0001, t + 0.05); g.gain.exponentialRampToValueAtTime(0.22, t + 0.5); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.82);
    o.connect(g); g.connect(d); o.start(t + 0.05); o.stop(t + 0.86);
    for (let i = 0; i < 11; i++) tone(d, t + 0.47 + i * 0.026 + Math.random() * 0.015, 0.09, 900 + i * 130 + Math.random() * 200, 1200 + i * 170, 'sine', 0.13);
    tone(d, t + 0.78, 0.2, 900, 160, 'sine', 0.3);
}

// Deslizarse: roce largo que se apaga
export function slide() {
    if (!ready()) return;
    if (sample('slide', 0.6)) return;
    const t = ctx.currentTime, d = out(0.55, 0);
    noise(d, t, 0.55, 520, 0.6, 0.7);
    noise(d, t, 0.25, 1500, 1.5, 0.25);
}

// Paso: según el suelo ('grass' | 'concrete' | 'wood' | 'snow' | 'carpet' | 'water'); si no, golpe sordo
export function step(vol = 0.3, pan = 0, surface = 'grass') {
    if (!ready() || vol < 0.02) return;
    if (surface === 'water' ? sample('splash', vol * 0.8, pan, { jitter: 0.12 }) : sample('step_' + surface, vol, pan)) return;
    const t = ctx.currentTime, d = out(vol, pan);
    noise(d, t, 0.07, 260 + Math.random() * 120, 1.2, 0.9);
    tone(d, t, 0.06, 90, 60, 'sine', 0.4);
}

// Paso de un rival. Las muestras son casi todo graves (madera: 130 Hz), que en unos altavoces normales no se oyen: se
// les suma el roce de la suela, que es lo que dice de dónde viene. low: corte de agudos (otro piso, a la espalda)
const SCUFF = { grass: [2300, 0.08, 0.5], concrete: [1900, 0.045, 0.7], wood: [1100, 0.05, 0.8], snow: [3000, 0.11, 0.55], carpet: [1300, 0.05, 0.4] };
export function foeStep(vol, pan, surface = 'grass', low = 0) {
    if (!ready() || vol < 0.02) return;
    if (vol > 0.45) duck(0.5, 0.3);
    if (surface === 'water') { sample('splash', vol * 1.4, pan, { jitter: 0.12, lowpass: low }); return; }
    sample('step_' + surface, vol, pan, { jitter: 0.1, lowpass: low });
    const [f, dur, peak] = SCUFF[surface] || SCUFF.grass, t = ctx.currentTime, d = out(vol, pan);
    noise(d, t, dur, (low ? Math.min(f, low) : f) * (0.9 + Math.random() * 0.2), 0.7, peak);
    if (surface === 'wood') tone(d, t, 0.06, 430, 300, 'triangle', 0.35);
}

// Tormenta: la zona empieza a cerrarse (aviso grave que sube) y cuando termina de cerrarse (golpe seco)
export function zoneClosing() {
    if (!ready()) return;
    if (sample('zone', 0.5, 0, { rate: 0.8, jitter: 0 })) return;
    const t = ctx.currentTime, d = out(0.55, 0);
    tone(d, t, 0.9, 90, 170, 'sawtooth', 0.22);
    tone(d, t + 0.05, 0.8, 90.5, 170.5, 'sawtooth', 0.16);
    noise(d, t, 0.5, 300, 0.8, 0.18);
}
export function zoneClosed() {
    if (!ready()) return;
    const t = ctx.currentTime, d = out(0.5, 0);
    tone(d, t, 0.35, 160, 55, 'sine', 0.6);
    noise(d, t, 0.2, 200, 1.4, 0.4);
}

// Storm surge: aviso (dos pitidos) y activación (más grave e insistente)
export function surgeWarning() {
    if (!ready()) return;
    const t = ctx.currentTime, d = out(0.55, 0);
    [0, 0.22].forEach(off => {
        tone(d, t + off, 0.14, 880, 880, 'square', 0.4);
        tone(d, t + off + 0.14, 0.12, 660, 660, 'square', 0.3);
    });
}
export function surgeActive() {
    if (!ready()) return;
    const t = ctx.currentTime, d = out(0.6, 0);
    [0, 0.2, 0.4].forEach(off => tone(d, t + off, 0.16, 520, 380, 'sawtooth', 0.4));
    noise(d, t, 0.6, 220, 0.9, 0.25);
}
// Te toca la descarga de 25 de vida del surge (cada 5 s mientras estás por debajo del umbral)
export function surgeHit() {
    if (!ready()) return;
    if (sample('surgeZap', 0.65, 0) || sample('surge', 0.55, 0)) return;
    const t = ctx.currentTime, d = out(0.6, 0);
    tone(d, t, 0.22, 700, 180, 'sawtooth', 0.5);
    noise(d, t, 0.18, 350, 1, 0.5);
}

export function click() {
    if (!ready()) return;
    if (sample('click', 0.5, 0, { jitter: 0.03 })) return;
    const t = ctx.currentTime, d = out(0.3, 0);
    tone(d, t, 0.04, 900, 900, 'square', 0.2);
}

// ---------- Eventos que antes no sonaban ----------
// (la escopeta, uno por cartucho: el audio empieza con medio segundo de silencio)
export function reload(type) { if (ready()) sample('reload' + (SHOTS[type] ? type : 'RIFLE'), 0.55, 0, { jitter: 0.02, from: type === 'SHOTGUN' ? 0.48 : 0 }); }
export function dryFire() {
    if (!ready()) return;
    if (!sample('dry', 0.5)) tone(out(0.3, 0), ctx.currentTime, 0.03, 1400, 1400, 'square', 0.2);
}
export function swapWeapon() { if (ready()) sample(Math.random() < 0.5 ? 'swap' : 'swapClick', 0.35, 0, { jitter: 0.1 }); }
// Cura: 'shield' (poción) o 'hp' (venda/botiquín)
// Curándote: cada frame con lo que llevas (k, 0..1). Un tono que sube y sorbos o vueltas de venda que siguen hasta el
// final de verdad, dure lo que dure la cura; al acabar, healDone, y si se corta, healCancel
const TROZOS = { shield: [[0.45, 0.3], [1.1, 0.35], [1.45, 0.35]], hp: [[0.45, 0.45], [0.95, 0.45], [1.3, 0.35], [1.75, 0.45]] };
let healing = null;
export function heal(kind, k) {
    if (!ready()) return;
    const t = ctx.currentTime;
    if (!healing) {
        const o = ctx.createOscillator(), o2 = ctx.createOscillator(), g = ctx.createGain();
        o.type = 'triangle'; o2.type = 'sine';
        g.gain.value = 0;
        o.connect(g); o2.connect(g); g.connect(master);
        o.start(); o2.start();
        healing = { o, o2, g, next: t, n: 0, f: 0 };
    }
    const H = healing, f = (kind === 'shield' ? 262 : 220) * Math.pow(2, k * 0.8);   // (sube sin llegar a la octava: esa la da healDone)
    if (H.f) { H.o.frequency.setTargetAtTime(f, t, 0.05); H.o2.frequency.setTargetAtTime(f * 1.5, t, 0.05); }
    else { H.o.frequency.value = f; H.o2.frequency.value = f * 1.5; }
    H.f = f;
    H.g.gain.cancelScheduledValues(t);
    H.g.gain.setTargetAtTime(0.06 + 0.08 * k, t, 0.05);
    H.g.gain.setTargetAtTime(0, t + 0.6, 0.05);           // (si nadie vuelve a llamar —te matan, cambia la cámara—, se apaga sola)
    if (t < H.next) return;
    const L = TROZOS[kind] || TROZOS.hp, [from, dur] = L[H.n++ % L.length];
    H.next = t + dur + 0.12;
    sample(kind === 'shield' ? 'potion' : 'bandage', 0.5, 0, { jitter: 0.04, from, dur });
}
function healStop() {
    if (!healing) return;
    const { o, o2, g } = healing, t = ctx.currentTime;
    healing = null;
    g.gain.cancelScheduledValues(t);
    g.gain.setTargetAtTime(0, t, 0.02);
    o.stop(t + 0.2); o2.stop(t + 0.2);
}
// Cura cortada a medias: dos notas que caen, sin nada que se parezca a "listo"
export function healCancel() {
    healStop();
    if (!ready()) return;
    const t = ctx.currentTime, d = out(0.4, 0);
    tone(d, t, 0.12, 330, 300, 'triangle', 0.5);
    tone(d, t + 0.1, 0.22, 220, 165, 'triangle', 0.5);
}
// Fin de tu cura: la octava del tono y la campanita
export function healDone(kind) {
    healStop();
    if (!ready()) return;
    const t = ctx.currentTime, f = kind === 'shield' ? 523 : 440, d = out(0.5, 0);
    if (kind === 'both') sample('splash', 0.6, 0);
    tone(d, t, 0.12, f, f, 'triangle', 0.45);
    tone(d, t + 0.08, 0.4, f * 1.5, f * 1.5, 'triangle', 0.45);
    tone(d, t + 0.08, 0.4, f * 2, f * 2, 'sine', 0.3);
    sample('healDone', 0.55, 0, { jitter: 0 });
}
export function shieldBreak() { if (ready()) sample('shieldBreak', 0.65, 0, { jitter: 0.03 }); }
export function pickup() { if (ready()) sample('pickup', 0.4, 0, { jitter: 0.1 }); }
// Romper un objeto o pieza (material: wood | stone | metal | glass)
export function breakObject(mat = 'wood', vol = 0.7, pan = 0) {
    if (!ready() || vol < 0.02) return;
    if (!sample('break_' + (mat in { wood: 1, stone: 1, metal: 1, glass: 1 } ? mat : 'wood'), vol, pan, { rate: 0.85, bus: world })) noise(out(vol, pan), ctx.currentTime, 0.3, 500, 0.8, 0.8);
}
// Ala delta o paraguas. fold: cómo se pliega ('ala' | 'copa' | 'nube', Gliders3D.js); far: de un rival lejos
export function gliderOpen(fold = 'ala', vol = 0.6, pan = 0, far = false) {
    if (!ready() || vol < 0.02) return;
    if (!sample(far ? 'wingFar' : fold === 'copa' ? 'umbOpen' : fold === 'nube' ? 'cloudOpen' : 'wingOpen', vol, pan, { jitter: 0.05 })) sample('glider', vol, pan, { jitter: 0.04 });
}
export function gliderClose(fold = 'ala', vol = 0.45, pan = 0) {
    if (!ready() || vol < 0.02) return;
    if (!sample(fold === 'copa' ? 'umbClose' : 'wingClose', vol * (fold === 'nube' ? 0.5 : 1), pan, { jitter: 0.05 })) sample('glider', vol * 0.6, pan, { rate: 1.5 });
}
export function landFar(vol = 0.5, pan = 0) { if (ready() && vol > 0.02) sample('landFar', vol, pan, { jitter: 0.08 }); }
// Puertas: al cerrar, el golpe llega cuando la hoja toca el marco
export function door(open, vol = 0.6, pan = 0) { if (ready() && vol > 0.02) sample(open ? 'doorOpen' : 'doorClose', vol, pan, { jitter: 0.07, delay: open ? 0 : 0.22 }); }
export function land(hard) { if (ready()) sample(hard ? 'fall' : 'land', hard ? 0.8 : 0.6, 0, { jitter: 0.05 }); }
export function explosion(vol = 1, pan = 0) {
    if (!ready() || vol < 0.02) return;
    if (!sample('explosion', vol, pan, { rate: 0.8 })) { const d = out(vol, pan); noise(d, ctx.currentTime, 0.6, 200, 0.7, 1); tone(d, ctx.currentTime, 0.5, 90, 35, 'sine', 0.9); }
}

export function horn() { if (ready()) sample('horn', 0.6, 0, { jitter: 0 }); }
export function countdown() { if (ready()) sample('countdown', 0.5, 0, { jitter: 0 }); }
export function victory() { if (ready()) sample('victory', 0.7, 0, { jitter: 0 }); }
export function defeat() { if (ready()) sample('defeat', 0.6, 0, { jitter: 0, delay: 0.55 }); }   // (tras el golpe de eliminated)
export function bulletHit(vol = 0.3, pan = 0) { if (ready() && vol > 0.02) sample('bulletHit', vol, pan, { jitter: 0.12 }); }
export function knocked() { if (ready()) sample('knocked', 0.7, 0, { jitter: 0.02 }); }
// Reboot Van: 10 s de carga y el golpe de «rebooteado» al final (sfx/ia/35_reboot.mp3; mientras no
// exista, sintético). at = segundos que ya lleva. Devuelve { volume(v), stop() }.
export function reboot(vol = 1, at = 0) {
    if (!ready()) return null;
    const g = ctx.createGain(), t = ctx.currentTime;
    g.gain.value = vol;
    g.connect(master);
    const buf = bufs.reboot && bufs.reboot[0];
    if (buf) {
        // El fichero tiene el golpe final a los 6 s y luego se apaga: ralentizado a 0,6 el golpe cae
        // justo a los 10 s; la cola muda se corta. La subida viene muy floja, así que se realza
        const RATE = 0.6, END = 7.5, off = at * RATE;
        const boost = [[0, 8], [6.7, 4], [10, 2.5]];     // [segundo del reboot, ganancia]
        const env = ctx.createGain(), i = boost.findIndex(([s]) => s > at);
        const [s0, v0] = boost[Math.max(0, (i < 0 ? boost.length : i) - 1)], [s1, v1] = boost[i < 0 ? boost.length - 1 : i];
        env.gain.setValueAtTime(s1 > s0 ? v0 + (v1 - v0) * (at - s0) / (s1 - s0) : v1, t);
        for (const [s, v] of boost) if (s > at) env.gain.linearRampToValueAtTime(v, t + s - at);
        env.connect(g);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = RATE;
        src.connect(env);
        if (off < END) src.start(t, off, END - off);
    } else {
        for (let s = Math.ceil(at); s < 10; s++) tone(g, t + s - at, 0.45, 220 + s * 55, 330 + s * 75, 'sawtooth', 0.5);
        const end = t + Math.max(0, 10 - at);
        for (const f of [523, 659, 784, 1047]) tone(g, end, 1.2, f, f, 'triangle', 0.5);
    }
    return { volume: (v) => g.gain.setTargetAtTime(v, ctx.currentTime, 0.1), stop: () => g.disconnect() };
}
export function revive() { if (ready()) sample('revive', 0.55, 0, { jitter: 0.02 }); }
export function shieldHit(vol = 0.5) { if (ready()) sample('shieldHit', vol, 0, { jitter: 0.1 }); }
export function jump() { if (ready()) sample('jump', 0.35, 0, { jitter: 0.08 }); }
export function mantle() { if (ready()) sample('clothBelt', 0.45, 0, { jitter: 0.1 }); }
export function crouch() { if (ready()) sample('cloth', 0.2, 0, { jitter: 0.1 }); }
export function stormEnter() { if (ready()) sample('stormIn', 0.6, 0, { jitter: 0 }); }
export function stormExit() { if (ready()) sample('stormOut', 0.5, 0, { jitter: 0 }); }
// ---------- Rivales cerca y acciones propias que no se oían (EventSounds.js) ----------
const near = (name, vol, pan, low, o = {}) => { if (ready() && vol > 0.02) sample(name, vol, pan, { jitter: 0.08, lowpass: low || 0, ...o }); };
const matOf = (m) => m in { wood: 1, stone: 1, metal: 1 } ? m : 'wood';
export function buildFar(mat, vol, pan, far) { near('build_' + matOf(mat), vol, pan, far ? 1500 : 0, { bus: world }); }
export function editFar(vol, pan) { near('edit_foe', vol, pan, 1200, { bus: world }); }   // (un toque sordo de madera)
// (sec: lo que tarda esa cura; no suena más que eso)
export function healFar(kind, vol, pan, low, sec) { near(kind === 'both' ? 'splash' : kind === 'hp' ? 'bandage' : 'potion', vol, pan, low ? 1800 : 0, kind === 'both' ? {} : { dur: sec }); }
export function reloadFar(type, vol, pan, low) { near('reload' + (SHOTS[type] ? type : 'RIFLE'), vol, pan, low ? 2000 : 0, { from: type === 'SHOTGUN' ? 0.48 : 0 }); }
export function pickFar(mat, vol, pan, far) { near('pick_' + matOf(mat), vol, pan, far ? 1600 : 0, { bus: world }); }
export function shockFar(vol, pan) { if (!ready() || vol < 0.02) return; explosion(vol, pan); near('zone', vol * 0.7, pan, 0, { rate: 1.3 }); }
export function whiz(vol, pan) { near('whiz', vol, pan, 0, { jitter: 0.12 }); }
export function enemyShieldBreak() { near('foeShield', 0.6, 0, 0, { jitter: 0.03 }); }
export function enemyKnocked() { near('foeKnock', 0.65, 0, 0, { jitter: 0 }); }
export function editSelect(k = 1) { near('editSel', 0.35 * k, 0); }
export function editConfirm() { near('editOk', 0.45, 0, 0, { jitter: 0.04 }); }
export function editReset() { near('editBack', 0.45, 0, 0, { jitter: 0.04 }); }
export function stormHit() { near('stormHit', 0.35, 0); }
export function drop() { near('drop', 0.45, 0); }
export function ammo() { near('ammo', 0.4, 0); }
export function matSwitch() { near('matSwitch', 0.35, 0); }
// ---------- Modo Reload (EventSounds.reload) ----------
// Cuenta atrás para volver: un golpe por segundo; los tres últimos, más altos
export function respawnTick(left) {
    if (!ready()) return;
    const t = ctx.currentTime, last = left <= 3, d = out(last ? 0.5 : 0.28, 0), f = last ? 520 + (3 - left) * 110 : 330;
    tone(d, t, last ? 0.16 : 0.09, f, f, 'triangle', 0.55);
    tone(d, t, 0.05, f * 2, f * 2, 'sine', 0.2);
}
// Tu compañero te ha quitado segundos de espera
export function respawnCut() {
    if (!ready()) return;
    const t = ctx.currentTime, d = out(0.35, 0);
    [784, 988, 1175].forEach((f, i) => tone(d, t + i * 0.05, 0.12, f, f, 'triangle', 0.4));
}
// Vuelves a caer del cielo: soplo que sube y acorde abierto
export function respawn() {
    if (!ready()) return;
    const t = ctx.currentTime, d = out(0.55, 0);
    tone(d, t, 0.45, 180, 720, 'sawtooth', 0.14);
    [600, 1100, 1900].forEach((f, i) => noise(d, t + i * 0.11, 0.3, f, 0.8, 0.35));
    [392, 587, 784, 1175].forEach((f, i) => tone(d, t + 0.32 + i * 0.05, 0.75, f, f, 'triangle', 0.32));
}
// Caes, pero vas a volver. left: vidas que quedan (dúos: nada)
export function lifeLost(left) {
    if (!ready()) return;
    const t = ctx.currentTime, d = out(0.55, 0);
    tone(d, t, 0.3, 440, 220, 'triangle', 0.5);
    tone(d, t + 0.16, 0.5, 294, 110, 'triangle', 0.5);
    noise(d, t, 0.25, 260, 0.9, 0.4);
    for (let i = 0; i < (left || 0); i++) tone(d, t + 0.72 + i * 0.16, 0.14, 660, 660, 'sine', 0.35);   // (un toque por vida que queda)
    if (left === 0) tone(d, t + 0.72, 0.6, 98, 82, 'sawtooth', 0.25);                                    // (era la última)
}
// Vida recuperada con una eliminación: tres notas que suben
export function lifeGained() {
    if (!ready()) return;
    const t = ctx.currentTime + 0.12, d = out(0.5, 0);
    [523, 784, 1046].forEach((f, i) => tone(d, t + i * 0.09, 0.26, f, f, 'triangle', 0.4));
}
// Se acaban las reapariciones y las vidas se hacen escudo: un cristal por vida y el escudo que se cierra
export function livesToShield(lives) {
    if (!ready()) return;
    const t = ctx.currentTime, d = out(0.55, 0);
    for (let i = 0; i < lives; i++) [880, 1320, 1760].forEach((f, k) => tone(d, t + i * 0.28 + k * 0.05, 0.3, f * (1 + i * 0.12), f * (1 + i * 0.12), 'sine', 0.3));
    const e = t + lives * 0.28;
    tone(d, e, 0.5, 140, 420, 'triangle', 0.5);
    noise(d, e + 0.05, 0.4, 2400, 1.2, 0.3);
    tone(d, e + 0.3, 0.7, 1046, 1046, 'sine', 0.3);
}
// Bruma de bolsillo: soplo que sube al desaparecer y que baja al volver a verse (vol y pan: la de otro)
export function cloak(on, vol = 0.5, pan = 0) {
    if (!ready() || vol <= 0.02) return;
    const t = ctx.currentTime, d = out(vol, pan);
    noise(d, t, 0.45, on ? 1800 : 900, 0.8, 0.35);
    tone(d, t, 0.45, on ? 330 : 660, on ? 880 : 247, 'sine', 0.22);
}
export function shockwave() {
    if (!ready()) return;
    explosion(0.6, 0);
    sample('zone', 0.45, 0, { rate: 1.3 });
}
