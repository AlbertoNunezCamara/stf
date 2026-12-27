// Sonidos en pantalla (para personas sordas o que juegan sin sonido; Controles > Accesibilidad): cada paso, disparo, obra,
// cura... de otro jugador sale como un dibujo alrededor de la mira, en la dirección de la que viene. Enseña lo mismo que se
// oye y ni un metro más: mismo alcance, más grande y más claro cuanto más fuerte suena, y apunta a donde SONÓ (no sigue al
// rival). Lo alimentan EventSounds.js y PlayView.js justo donde hacen sonar cada cosa.
const svg = (d) => `<svg viewBox="0 0 24 24" fill="currentColor" stroke="none">${d}</svg>`;
const foot = (x, y, r) => `<g transform="translate(${x} ${y}) rotate(${r})"><ellipse cx="0" cy="-2.6" rx="2.6" ry="3.7"/><ellipse cx="0.2" cy="3.7" rx="1.9" ry="2"/></g>`;
// ms: lo que tarda en apagarse · pr: si hay demasiados, quién se queda
const KINDS = {
    shot: { ms: 1500, pr: 3, color: '#ff5a4f', icon: svg('<path d="M12 1.5l2.1 6 5.3-3.4-3.2 5.5 6.3 1.4-6.1 2.2 3.6 5.2-5.7-2.5L12 22.5l-2.3-6.6L4 18.4l3.6-5.2-6.1-2.2 6.3-1.4-3.2-5.5 5.3 3.4z"/>') },
    step: { ms: 1000, pr: 2, color: '#ffd84a', icon: svg(foot(7.5, 14.5, -10) + foot(16.5, 8.5, 10)) },
    shock: { ms: 1300, pr: 2, color: '#6fe3ff', icon: svg('<path d="M12 3l6.5 7h-4v4h-5v-4h-4zM5 17h14v3H5z"/>') },
    glide: { ms: 1500, pr: 2, color: '#9bd6ff', icon: svg('<path d="M12 4C6.5 4 2.5 7.6 2 12.5c1.8-1.5 3.7-1.5 5 0 1.3-1.3 3.7-1.3 5 0 1.3-1.3 3.7-1.3 5 0 1.3-1.5 3.2-1.5 5 0C21.5 7.6 17.5 4 12 4zM11.2 13.5h1.6V21h-1.6z"/>') },
    build: { ms: 1000, pr: 1, color: '#e2e8f0', icon: svg('<path d="M3 5h8v4H3zM13 5h8v4h-8zM3 10h4v4H3zM9 10h6v4H9zM17 10h4v4h-4zM3 15h8v4H3zM13 15h8v4h-8z"/>') },
    pick: { ms: 1000, pr: 0, color: '#e2e8f0', icon: svg('<path d="M3 8.5C8 3.5 16 3.5 21 8.5l-1.3 1.3c-2-1.6-4.2-2.5-6.4-2.7V21h-2.6V7.1C8.5 7.3 6.3 8.2 4.3 9.8z"/>') },
    heal: { ms: 1500, pr: 1, color: '#7ef0a0', icon: svg('<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>') },
    reload: { ms: 1300, pr: 1, color: '#ffb35a', icon: svg('<path d="M6 21V9l2-5 2 5v12zM14 21V9l2-5 2 5v12z"/>') },
    door: { ms: 1300, pr: 1, color: '#e2b98a', icon: svg('<path fill-rule="evenodd" d="M6 2.5h12v19H6zM14.5 11v2.5h1.6V11z"/>') },
};
const MATE = '#5aa9ff', MAX = 10;
const JOIN = 14 * Math.PI / 180;      // dos del mismo tipo más juntos que esto se dibujan como uno

export class SoundRadar {
    constructor(el) { this.el = el; this.list = new Map(); this.pool = []; }
    clear() { this.list.clear(); }

    // Ha sonado algo en (x, y): vol 0..1 tal como se oye; dz: metros por encima (+) o por debajo (-); id: de quién es
    heard(kind, x, y, vol, { id = 0, dz = 0, mate = false } = {}) {
        if (!(vol > 0.004)) return;
        this.list.set(kind + id, { kind, x, y, vol, dz, mate, at: performance.now() });
    }

    // Cada frame: p, quien mira · yaw, hacia dónde · on: se ve (vivo y con la opción puesta)
    update(p, yaw, on) {
        const now = performance.now(), out = [];
        if (!on && this.list.size) this.list.clear();
        for (const [k, s] of this.list) {
            const K = KINDS[s.kind], left = 1 - (now - s.at) / K.ms;
            if (left <= 0) { this.list.delete(k); continue; }
            const dx = s.x - p.x, dy = s.y - p.y;
            const ang = Math.atan2(Math.cos(yaw) * dx - Math.sin(yaw) * dy, -Math.sin(yaw) * dx - Math.cos(yaw) * dy);
            const loud = Math.min(1, 0.25 + 0.75 * Math.sqrt(Math.min(1, s.vol / 0.7)));
            out.push({ s, K, ang, loud, op: Math.min(1, left * 2) * (0.45 + 0.55 * loud) });
        }
        out.sort((a, b) => b.K.pr - a.K.pr || b.loud - a.loud);
        const show = [];
        for (const o of out) {
            if (show.length >= MAX) break;
            const near = (q) => Math.abs(Math.atan2(Math.sin(q.ang - o.ang), Math.cos(q.ang - o.ang))) < JOIN;
            if (show.some(q => q.s.kind === o.s.kind && q.s.mate === o.s.mate && near(q))) continue;
            o.row = show.filter(near).length;      // (paso y disparo del mismo sitio: uno detrás del otro)
            if (o.row < 3) show.push(o);
        }
        show.forEach((o, i) => {
            const e = this.pool[i] || this.make(), deg = (o.ang * 180 / Math.PI).toFixed(1), size = (0.72 + 0.5 * o.loud).toFixed(2);
            if (e.kind !== o.s.kind) { e.kind = o.s.kind; e.ic.innerHTML = o.K.icon; }
            const lv = o.s.dz > 2.8 ? '▲' : o.s.dz < -2.8 ? '▼' : '';
            if (e.lv !== lv) { e.lv = lv; e.up.textContent = lv; }
            e.root.style.cssText = `opacity:${o.op.toFixed(2)};color:${o.s.mate ? MATE : o.K.color};transform:rotate(${deg}deg) translateY(calc(var(--r) * -1 - ${o.row * 46}px)) scale(${size})`;
            e.body.style.transform = `rotate(${-deg}deg)`;
        });
        for (let i = show.length; i < this.pool.length; i++) this.pool[i].root.style.display = 'none';
    }

    make() {
        const root = document.createElement('div');
        root.className = 'sr-mark';
        root.innerHTML = '<i class="sr-arc"></i><span class="sr-body"><span class="sr-ic"></span><b></b></span>';
        this.el.appendChild(root);
        const e = { root, body: root.querySelector('.sr-body'), ic: root.querySelector('.sr-ic'), up: root.querySelector('b'), kind: null, lv: '' };
        this.pool.push(e);
        return e;
    }
}
