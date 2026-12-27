// Partida en red: la conexión entre los dos navegadores.
//
// WebRTC DataChannel (P2P: los datos de la partida van directos de un ordenador al otro). Para
// encontrarse hace falta un intermediario que pase la "oferta" y la "respuesta" de WebRTC: aquí lo
// hace PeerJS con su servidor público gratuito (0.peerjs.com), con un código de sala. Después de
// conectar ese servidor ya no interviene. Sin servidor propio y con la página en un hosting
// estático (GitHub Pages, por ejemplo) basta.
//
// Para probar en un mismo navegador sin red, ?net=local usa un BroadcastChannel entre pestañas.
//
// Un enlace es { send(obj), onMessage(fn), onClose(fn), close() } con mensajes JSON.
const PEERJS_URL = 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js';
const PREFIX = 'stf-v41-';
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export const localMode = () => /[?&]net=local\b/.test(location.search);

export function newCode(n = 5) {
    let s = '';
    for (let i = 0; i < n; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
    return s;
}
// Identifica a cada persona de la sala: si vuelve a entrar (recarga, corte), el anfitrión le
// devuelve su plaza. En la prueba local cada pestaña es una persona (sessionStorage)
export function deviceToken(key) {
    try {
        const store = localMode() ? sessionStorage : localStorage;
        let t = store.getItem(key);
        if (!t) { t = Math.random().toString(36).slice(2) + Date.now().toString(36); store.setItem(key, t); }
        return t;
    } catch (e) { return deviceToken.tmp || (deviceToken.tmp = Math.random().toString(36).slice(2)); }
}

export const cleanCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);

let peerJs = null;
function loadPeerJs() {
    if (window.Peer) return Promise.resolve(window.Peer);
    if (peerJs) return peerJs;
    peerJs = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = PEERJS_URL;
        s.onload = () => window.Peer ? resolve(window.Peer) : reject(new Error('PeerJS no se ha cargado'));
        s.onerror = () => { peerJs = null; reject(new Error('No se pudo descargar PeerJS (¿sin internet?)')); };
        document.head.appendChild(s);
    });
    return peerJs;
}

// PeerJS no deja mandar mensajes JSON de más de ~16 KB (en bytes: una ñ o un emoji ocupan 2-4): los
// grandes (el estado inicial de la partida, instantáneas con mucho cambio) van troceados y se juntan
// al llegar
const CHUNK = 5000;   // caracteres (≤ 15 KB aunque todos fueran de 3 bytes)
function wrapPeerConn(conn, peer) {
    const msg = [], close = [];
    let closed = false, seq = 0;
    const parts = new Map();
    const fireClose = () => { if (closed) return; closed = true; close.forEach(f => f()); };
    const deliver = (d) => { for (const f of msg) f(d); };
    conn.on('data', (d) => {
        if (d && d.t === '#') {
            let p = parts.get(d.id);
            if (!p) parts.set(d.id, p = []);
            p[d.i] = d.s;
            if (p.filter(x => x !== undefined).length === d.n) { parts.delete(d.id); deliver(JSON.parse(p.join(''))); }
            return;
        }
        deliver(d);
    });
    conn.on('close', fireClose);
    conn.on('error', (e) => console.warn('[red] error en la conexión', e));   // (la conexión sigue: si se corta llega 'close')
    return {
        send(o) {
            if (closed || !conn.open) return;
            const s = JSON.stringify(o);
            if (s.length <= CHUNK) { conn.send(o); return; }
            const id = ++seq, n = Math.ceil(s.length / CHUNK);
            for (let i = 0; i < n; i++) conn.send({ t: '#', id, i, n, s: s.slice(i * CHUNK, (i + 1) * CHUNK) });
        },
        onMessage(f) { msg.push(f); },
        onClose(f) { close.push(f); },
        close() { try { conn.close(); } catch (e) { /* nada */ } if (peer) try { peer.destroy(); } catch (e) { /* nada */ } fireClose(); },
        conn,   // (depuración)
        // Lo que queda por salir: en el canal y en la cola de PeerJS (cuando el canal va lleno, PeerJS
        // guarda los mensajes en memoria sin límite; bufferSize = mensajes en esa cola)
        get bufferedAmount() { return (conn.dataChannel ? conn.dataChannel.bufferedAmount : 0) + (conn.bufferSize || 0) * CHUNK; },
    };
}

// Enlace local entre pestañas (pruebas): mismo formato que el de PeerJS
function localLink(code, me, other) {
    const ch = new BroadcastChannel('stf-net-' + code);
    const msg = [], close = [];
    let closed = false;
    // (como en WebRTC: al cerrar o recargar la pestaña el otro se entera)
    addEventListener('pagehide', () => { if (!closed) ch.postMessage({ to: other, bye: true }); });
    ch.onmessage = (e) => {
        const d = e.data;
        if (!d || d.to !== me) return;
        if (d.bye) { if (!closed) { closed = true; close.forEach(f => f()); } return; }
        for (const f of msg) f(d.m);
    };
    return {
        ch,
        send(o) { if (!closed) ch.postMessage({ to: other, m: o }); },
        onMessage(f) { msg.push(f); },
        onClose(f) { close.push(f); },
        close() { if (closed) return; ch.postMessage({ to: other, bye: true }); closed = true; close.forEach(f => f()); ch.close(); },
        bufferedAmount: 0,
    };
}

// Anfitrión: abre la sala y avisa con onGuest(link) cada vez que entra alguien (hasta max a la vez;
// a los demás, «sala llena»).
// code: reabrir la sala con el mismo código (la página se ha recargado: los invitados reintentan con
// ese). takeover: no se rechaza ninguna conexión nueva (quien llama decide si es alguien que vuelve,
// p. ej. tras recargar su página, y cierra la vieja, o si la sala está llena).
export async function openRoom({ onGuest, onStatus = () => { }, code: wanted = null, takeover = false, max = 1 }) {
    if (localMode()) {
        const code = wanted || newCode();
        const ch = new BroadcastChannel('stf-net-' + code);
        let open = 0;
        ch.onmessage = (e) => {
            if (!e.data || e.data.to !== 'host' || !e.data.knock) return;
            // (cada conexión con su nombre: si el invitado vuelve a entrar, cerrar la vieja no corta la nueva)
            const cid = e.data.cid || 'guest';
            if (open >= max && !takeover) { ch.postMessage({ to: cid, full: true }); return; }
            open++;
            ch.postMessage({ to: cid, welcome: true });
            const link = localLink(code, 'h-' + cid, cid);
            link.onClose(() => { open--; });
            onGuest(link);
        };
        return { code, close() { ch.close(); }, reopen() { } };
    }
    const Peer = await loadPeerJs();
    // El código de antes puede tardar unos segundos en quedar libre en el servidor de salas
    for (let tries = 0; tries < (wanted ? 12 : 4); tries++) {
        const code = wanted && tries < 10 ? wanted : newCode();
        if (wanted && tries > 0 && tries < 10) { onStatus(`Recuperando la sala ${wanted}…`); await new Promise(r => setTimeout(r, 2500)); }
        const peer = new Peer(PREFIX + code, { debug: 1 });
        const ok = await new Promise((resolve, reject) => {
            peer.on('open', () => resolve(true));
            peer.on('error', (err) => {
                if (err && err.type === 'unavailable-id') resolve(false);
                else reject(new Error(peerError(err)));
            });
        });
        if (!ok) { peer.destroy(); continue; }
        const conns = new Set();
        peer.on('connection', (conn) => {
            if (conns.size >= max && !takeover) { conn.on('open', () => { conn.send({ t: 'full' }); setTimeout(() => conn.close(), 300); }); return; }
            conns.add(conn);
            conn.on('open', () => onGuest(wrapPeerConn(conn, null)));
            conn.on('close', () => conns.delete(conn));
        });
        peer.on('disconnected', () => { onStatus('Sin conexión con el servidor de salas (la partida sigue)'); try { peer.reconnect(); } catch (e) { /* nada */ } });
        return { code, close() { peer.destroy(); }, reopen() { } };
    }
    throw new Error('No se pudo crear la sala, inténtalo otra vez');
}

// Invitado: se une a la sala con el código
export async function joinRoom(code) {
    code = cleanCode(code);
    if (!code) throw new Error('Escribe el código de la sala');
    if (localMode()) {
        const ch = new BroadcastChannel('stf-net-' + code);
        return await new Promise((resolve, reject) => {
            const timer = setTimeout(() => { ch.close(); reject(new Error('No hay ninguna sala con ese código')); }, 3000);
            const cid = 'g-' + Math.random().toString(36).slice(2, 9);
            ch.onmessage = (e) => {
                if (!e.data || e.data.to !== cid) return;
                if (e.data.full) { clearTimeout(timer); ch.close(); reject(new Error('La sala está llena')); return; }
                if (!e.data.welcome) return;
                clearTimeout(timer); ch.close();
                resolve(localLink(code, cid, 'h-' + cid));
            };
            ch.postMessage({ to: 'host', knock: true, cid });
        });
    }
    const Peer = await loadPeerJs();
    const peer = new Peer({ debug: 1 });
    return await new Promise((resolve, reject) => {
        const fail = (m) => { try { peer.destroy(); } catch (e) { /* nada */ } reject(new Error(m)); };
        const timer = setTimeout(() => fail('No se ha podido conectar (tiempo agotado)'), 20000);
        peer.on('error', (err) => { clearTimeout(timer); fail(peerError(err)); });
        peer.on('open', () => {
            const conn = peer.connect(PREFIX + code, { reliable: true, serialization: 'json' });
            conn.on('open', () => {
                clearTimeout(timer);
                const link = wrapPeerConn(conn, peer);
                resolve(link);
            });
        });
    });
}

function peerError(err) {
    const t = err && err.type;
    if (t === 'peer-unavailable') return 'No hay ninguna sala con ese código';
    if (t === 'network' || t === 'server-error' || t === 'socket-error') return 'No se puede llegar al servidor de salas (¿sin internet?)';
    if (t === 'browser-incompatible') return 'Este navegador no admite WebRTC';
    return (err && err.message) || 'Error de conexión';
}
