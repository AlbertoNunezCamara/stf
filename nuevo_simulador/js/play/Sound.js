// Sonidos del modo Jugar, sintetizados con Web Audio (sin archivos): disparos (propios y de los
// rivales, con volumen por distancia y panorámica según de dónde vienen), impactos, bajas,
// construcción, piqueta, cofres y daño recibido. M silencia.
let ctx = null, master = null, noiseBuf = null;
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
        master.connect(ctx.destination);
        noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ctx.state === 'suspended') ctx.resume();
}

export function toggleMute() {
    muted = !muted;
    try { localStorage.setItem('stf_play_mute', muted ? '1' : '0'); } catch (e) { /* nada */ }
    if (master) master.gain.value = muted ? 0 : 0.35;
    return muted;
}
export const isMuted = () => muted;

const ready = () => ctx && ctx.state === 'running' && !muted;

function out(vol, pan) {
    const g = ctx.createGain();
    g.gain.value = vol;
    if (ctx.createStereoPanner) {
        const p = ctx.createStereoPanner();
        p.pan.value = Math.max(-1, Math.min(1, pan || 0));
        g.connect(p); p.connect(master);
    } else g.connect(master);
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

// type: 'RIFLE' | 'SHOTGUN'; vol 0..1; pan -1..1. Lejos suena más apagado.
export function shot(type, vol = 1, pan = 0) {
    if (!ready() || vol < 0.02) return;
    const t = ctx.currentTime, d = out(vol, pan);
    const far = vol < 0.4;
    if (type === 'SHOTGUN') {
        noise(d, t, 0.28, far ? 500 : 900, 0.7, 1.0);
        tone(d, t, 0.22, 140, 45, 'sine', 0.9);
    } else {
        noise(d, t, 0.09, far ? 900 : 1800, 0.9, 0.9);
        tone(d, t, 0.08, 220, 70, 'triangle', 0.5);
    }
}

export function hit(head) {
    if (!ready()) return;
    const t = ctx.currentTime, d = out(0.5, 0);
    tone(d, t, 0.06, head ? 1800 : 1250, head ? 1800 : 1250, 'square', 0.25);
    if (head) tone(d, t + 0.05, 0.18, 2400, 2400, 'sine', 0.35);
}

export function kill() {
    if (!ready()) return;
    const t = ctx.currentTime, d = out(0.6, 0);
    tone(d, t, 0.12, 660, 660, 'triangle', 0.5);
    tone(d, t + 0.1, 0.25, 990, 990, 'triangle', 0.5);
}

export function build() {
    if (!ready()) return;
    const t = ctx.currentTime, d = out(0.45, 0);
    tone(d, t, 0.12, 170, 90, 'sine', 0.8);
    noise(d, t, 0.06, 1200, 1.5, 0.4);
}

export function pick(hitSomething) {
    if (!ready()) return;
    const t = ctx.currentTime, d = out(0.35, 0);
    noise(d, t, 0.05, hitSomething ? 2500 : 3500, 2, hitSomething ? 0.8 : 0.3);
    if (hitSomething) tone(d, t, 0.08, 420, 260, 'triangle', 0.4);
}

export function chest() {
    if (!ready()) return;
    const t = ctx.currentTime, d = out(0.4, 0);
    [523, 659, 784, 1046].forEach((f, i) => tone(d, t + i * 0.07, 0.25, f, f, 'sine', 0.4));
}

export function hurt(pan = 0) {
    if (!ready()) return;
    const t = ctx.currentTime, d = out(0.6, pan);
    tone(d, t, 0.18, 120, 60, 'sine', 0.9);
    noise(d, t, 0.1, 400, 1, 0.5);
}

// Paso: golpe sordo y corto (lowpass)
export function step(vol = 0.3, pan = 0) {
    if (!ready() || vol < 0.02) return;
    const t = ctx.currentTime, d = out(vol, pan);
    noise(d, t, 0.07, 260 + Math.random() * 120, 1.2, 0.9);
    tone(d, t, 0.06, 90, 60, 'sine', 0.4);
}

// Tormenta: la zona empieza a cerrarse (aviso grave que sube) y cuando termina de cerrarse (golpe seco)
export function zoneClosing() {
    if (!ready()) return;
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
    const t = ctx.currentTime, d = out(0.6, 0);
    tone(d, t, 0.22, 700, 180, 'sawtooth', 0.5);
    noise(d, t, 0.18, 350, 1, 0.5);
}

// Entrar y salir de la tormenta (morada): silbido al entrar, alivio corto al salir
export function stormEnter() {
    if (!ready()) return;
    const t = ctx.currentTime, d = out(0.4, 0);
    tone(d, t, 0.4, 500, 900, 'sine', 0.3);
    noise(d, t, 0.35, 700, 0.6, 0.25);
}
export function stormExit() {
    if (!ready()) return;
    const t = ctx.currentTime, d = out(0.35, 0);
    tone(d, t, 0.18, 500, 760, 'sine', 0.3);
}

export function click() {
    if (!ready()) return;
    const t = ctx.currentTime, d = out(0.3, 0);
    tone(d, t, 0.04, 900, 900, 'square', 0.2);
}
