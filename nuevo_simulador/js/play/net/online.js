// Partida en red: el recuadro "Jugar online" del menú de jugar.html y el enganche con main.js.
//
// Anfitrión: "Crear sala" -> código -> el otro se une -> "Empezar partida" (como siempre, ahora
// con 14 bots + los dos humanos). Invitado: código -> "Unirse" -> espera a que el anfitrión empiece.
// net = { host, guest } lo comparte main.js (net.host / net.guest: Host.js / Guest.js).
import { openRoom, joinRoom, cleanCode, localMode } from './Link.js';
import { HostSession } from './Host.js';
import { GuestSession } from './Guest.js';

const $ = (id) => document.getElementById(id);

export function initOnline(net, api) {
    const box = $('net');
    if (!box) return;
    const status = (t, err = false) => { $('net-status').textContent = t; $('net-status').classList.toggle('err', !!err); };
    let room = null;
    if (localMode()) status('Modo de prueba local (?net=local): solo entre pestañas de este navegador');

    const busy = (on) => { $('net-host').disabled = on; $('net-join').disabled = on; $('net-code').disabled = on; };

    $('net-host').addEventListener('click', async () => {
        if (room || net.guest) return;
        busy(true);
        status('Creando la sala…');
        try {
            room = await openRoom({
                onGuest: (link) => {
                    net.host = new HostSession(link, {
                        onHello: (g) => {
                            status(`✅ ${g.name} se ha unido. Pulsa «Empezar partida».`);
                            if (api.match()) status(`${g.name} se ha unido, pero la partida ya ha empezado: empezad otra.`, true);
                        },
                        onLeave: () => {
                            const name = net.host && net.host.guest ? net.host.guest.name : 'El invitado';
                            net.host = null;
                            if (room && room.reopen) room.reopen();
                            if (api.match()) api.feed(`${name} se ha desconectado`);
                            else status(`${name} se ha ido. La sala sigue abierta: código ${room.code}`);
                        },
                    });
                    status('Alguien se está uniendo…');
                },
                onStatus: (t) => status(t, true),
            });
            $('net-code').value = room.code;
            $('net-code').readOnly = true;
            $('net-host').textContent = '📋 Copiar código';
            $('net-host').disabled = false;
            $('net-host').onclick = (e) => {
                e.stopImmediatePropagation();
                navigator.clipboard?.writeText(room.code).then(() => status(`Código ${room.code} copiado. Pásaselo a tu amigo.`), () => { });
            };
            status(`Sala creada. Código: ${room.code} — pásaselo a tu amigo y espera a que se una.`);
        } catch (e) {
            busy(false);
            status(e.message || String(e), true);
        }
    });

    $('net-join').addEventListener('click', async () => {
        if (room || net.guest) return;
        const code = cleanCode($('net-code').value);
        if (!code) { status('Escribe el código que te ha pasado el anfitrión', true); return; }
        busy(true);
        status('Conectando…');
        try {
            const link = await joinRoom(code);
            net.guest = new GuestSession(link, {
                onStart: (match, me) => api.enterGuest(match, me),
                onFeed: (t) => api.feed(t),
                onStatus: (t) => status(t, true),
                onClose: () => {
                    if (api.match()) api.guestLost();
                    else { status('Se ha cortado la conexión con el anfitrión', true); busy(false); }
                    net.guest = null;
                },
            });
            net.guest.hello(api.name(), api.spot());
            $('play').disabled = true;
            $('play').textContent = '⏳ Esperando al anfitrión';
            status('✅ Conectado. La partida empieza cuando el anfitrión pulse «Empezar partida».');
        } catch (e) {
            busy(false);
            status(e.message || String(e), true);
        }
    });
    $('net-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('net-join').click(); });
}
