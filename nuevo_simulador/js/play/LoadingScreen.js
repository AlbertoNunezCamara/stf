// Pantalla de carga al entrar en una partida de torneo (también Carrera y online). La partida espera
// mientras tanto (Match.waitLoading) y, si el mapa 3D aún no está listo, la pantalla aguanta hasta que lo esté.
import { drawMap, liftAt, mapImageReady } from '../mapImage.js';
import { SPOT_COORDS } from '../constants_utils.js';
import * as Controls from './controls.js';

const esc = (s) => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const TIPS = [
    () => 'Solo se salta con tierra, río o lago justo debajo: sobre el mar, no.',
    () => `<b>${esc(Controls.keyOf('map'))}</b> abre el mapa grande: marca ahí a dónde quieres caer.`,
    () => 'Empiezas sin materiales: pica algo en cuanto caigas.',
    () => 'Al picar, dale al círculo del punto débil: sacas más de cada golpe.',
    () => 'Agachado o deslizándote cabes por huecos por los que no pasas de pie.',
    () => 'Tardas un momento en poder disparar después de construir o editar.',
];

export class LoadingScreen {
    constructor(container) {
        const d = this.root = document.createElement('div');
        d.className = 'ph-load';
        d.style.display = 'none';
        d.innerHTML = `<div class="ld-box">
            <canvas width="520" height="520"></canvas>
            <div class="ld-side">
                <h2>Cargando la isla</h2>
                <p class="ld-info"></p>
                <div class="ld-bar"><i></i></div>
                <p class="ld-state"></p>
                <p class="ld-tip"></p>
            </div></div>`;
        container.appendChild(d);
        this.on = false;
        this.match = null;
    }

    // match.loading: ms que quedan de espera; ready: el mapa 3D ya se puede dibujar
    update(match, me, ready) {
        const left = match && match.loading > 0 ? match.loading : 0, want = !!match && (left > 0 || !ready);
        if (want && (!this.on || this.match !== match)) this.show(match, me, left);
        else if (!want && this.on) { this.on = false; this.match = null; this.root.style.display = 'none'; }
        if (this.on) this.text('.ld-state', left > 0 ? `El autocar sale en ${Math.ceil(left / 1000)} s` : 'Terminando de montar el mapa…');
    }

    text(sel, html) {
        const e = this.root.querySelector(sel);
        if (e._h !== html) { e._h = html; e.innerHTML = html; }
    }

    show(match, me, left) {
        this.on = true;
        this.match = match;
        const duo = me && me.team != null, n = duo ? new Set(match.participants.map(p => p.team)).size : match.participants.length;
        const spot = me && me.autoDrop !== false ? me.spot : null;
        this.text('.ld-info', `${n} ${duo ? 'dúos' : 'jugadores'}${spot ? ` · tu spot: <b>${esc(spot)}</b>` : ''}`);
        this.text('.ld-tip', TIPS[Math.floor(Math.random() * TIPS.length)]());
        // La barra es una animación de CSS: avanza aunque el navegador esté ocupado montando el mapa
        const bar = this.root.querySelector('.ld-bar i');
        bar.style.animation = 'none';
        void bar.offsetWidth;
        bar.style.animation = `ld-fill ${Math.max(1500, left)}ms linear forwards`;
        this.root.style.display = 'flex';
        this.draw(match, spot);
        mapImageReady.then(() => { if (this.on && this.match === match) this.draw(match, spot); });   // (la primera vez puede no haber llegado aún)
    }

    // El mapa con el recorrido del autocar y tu spot
    draw(match, spot) {
        const c = this.root.querySelector('canvas'), g = c.getContext('2d'), k = c.width / 100, b = match.bus;
        g.fillStyle = '#1d5a80';
        g.fillRect(0, 0, c.width, c.height);
        drawMap(g, 0, 0, c.width);
        if (b) {
            const x0 = b.startX * k, y0 = b.startY * k, x1 = b.endX * k, y1 = b.endY * k, a = Math.atan2(y1 - y0, x1 - x0);
            const line = (w, col, dash) => { g.lineWidth = w; g.strokeStyle = col; g.setLineDash(dash); g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); };
            line(6, 'rgba(0,0,0,0.4)', []);
            line(3, '#fff', [11, 8]);
            g.setLineDash([]);
            g.fillStyle = '#f97316'; g.strokeStyle = '#fff'; g.lineWidth = 2;
            for (const q of [0.4, 0.62, 0.84]) {          // flechas: hacia dónde va
                g.save(); g.translate(x0 + (x1 - x0) * q, y0 + (y1 - y0) * q); g.rotate(a);
                g.beginPath(); g.moveTo(12, 0); g.lineTo(-8, -9); g.lineTo(-4, 0); g.lineTo(-8, 9); g.closePath();
                g.fill(); g.stroke(); g.restore();
            }
        }
        const s = spot && SPOT_COORDS[spot];
        if (s) {
            g.fillStyle = '#facc15'; g.strokeStyle = '#000'; g.lineWidth = 3;
            g.beginPath(); g.arc(s.x * k, (s.y - liftAt(s.x, s.y)) * k, 9, 0, Math.PI * 2); g.fill(); g.stroke();
        }
    }
}
