// Mini modal de un jugador dentro de la partida (el mismo en la vista 2D y en la 3D).
// Vida/escudo, inventario y materiales, estilo, qué está pensando y por qué, con quién pelea,
// estado del storm surge, lo que sabe de los rivales y la comunicación del dúo.
import { ITEMS, RARITIES, WEAPONS } from './constants_utils.js';
import { STYLES } from './Stats.js';

// Imágenes del inventario (carpeta img/)
const RAR_FILE = { COMUN: ['Comun', 'Comun'], ESPECIAL: ['Especial', 'Especial'], SUPERESPECIAL: ['Super Especial', 'Super Especial'], EPICO: ['Epico', 'Epica'], LEGENDARIO: ['Legendario', 'Legendaria'] };
const ITEM_FILE = { MINI_SHIELD: 'Mini Escudo', BIG_SHIELD: 'Escudo Grande', MEDKIT: 'Botiquín', BANDAGE: 'Vendaje', CHUG_SPLASH: 'Salpicón Saludable', SHOCKWAVE: 'Granada de Choque' };
const weaponImg = (w) => {
    if (w.type === 'PISTOL') return 'img/items/pistola.webp';
    const f = RAR_FILE[w.rarity];
    if (!f) return null;
    return encodeURI(w.type === 'RIFLE' ? `img/armas/AR ${f[0]}.jpg` : `img/armas/Escopeta ${f[1]}.jpg`);
};
const itemImg = (key) => key === 'CLOAK' ? 'img/items/bruma.svg' : ITEM_FILE[key] ? encodeURI(`img/Consumibles/${ITEM_FILE[key]}.jpg`) : null;

const CSS = `
.pc-card{position:absolute;top:56px;right:12px;z-index:80;width:300px;max-width:calc(100% - 24px);max-height:calc(100% - 68px);overflow-y:auto;
 background:rgba(12,14,24,.94);border:1px solid rgba(255,255,255,.12);border-radius:12px;padding:12px 14px;color:#e5e7eb;
 font:12px/1.4 Inter,system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.5);backdrop-filter:blur(6px)}
.pc-card *{box-sizing:border-box}
.pc-head{display:flex;align-items:center;gap:8px;margin-bottom:8px}
.pc-name{font-weight:800;font-size:14px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pc-rank{font-weight:800;font-size:12px;background:#1f2937;border-radius:6px;padding:2px 7px;white-space:nowrap}
.pc-rank b{color:#fbbf24}
.pc-x{cursor:pointer;color:#9ca3af;border:0;background:none;font-size:16px;padding:0 2px}
.pc-x:hover{color:#fff}
.pc-style{display:inline-flex;gap:4px;align-items:center;background:rgba(139,92,246,.18);color:#c4b5fd;border-radius:999px;padding:2px 8px;font-weight:700;font-size:11px}
.pc-sec{margin-top:10px}
.pc-lbl{font-size:10px;letter-spacing:.06em;text-transform:uppercase;color:#9ca3af;font-weight:700;margin-bottom:4px}
.pc-bar{height:8px;background:#1f2937;border-radius:4px;overflow:hidden;margin:3px 0}
.pc-bar>i{display:block;height:100%}
.pc-row{display:flex;justify-content:space-between;gap:6px}
.pc-think{background:rgba(255,255,255,.05);border-radius:8px;padding:7px 9px}
.pc-think b{color:#fff;font-size:13px}
.pc-why{color:#cbd5e1;margin-top:2px}
.pc-inv{display:grid;grid-template-columns:repeat(5,1fr);gap:5px}
.pc-item{position:relative;aspect-ratio:1;background:rgba(255,255,255,.05);border-radius:7px;border:2px solid #374151;overflow:hidden}
.pc-item img{width:100%;height:100%;object-fit:cover;display:block}
.pc-item.empty{border-style:dashed;opacity:.45}
.pc-item .n{position:absolute;right:2px;bottom:1px;font-weight:800;font-size:11px;color:#fff;text-shadow:0 0 3px #000,0 0 3px #000}
.pc-mats{display:flex;gap:10px;margin-top:5px}
.pc-chip{display:inline-block;border-radius:6px;padding:2px 7px;font-weight:700}
.pc-small{color:#9ca3af;font-size:11px}
.pc-list{margin:0;padding:0;list-style:none}
.pc-list li{display:flex;justify-content:space-between;gap:6px;padding:1px 0}
`;

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SOURCE = { vista: '👁️ visto', disparo: '💥 le dispara', pasos: '👣 pasos', construcciones: '🧱 construye', 'ruido de construir': '🔨 oído', cofre: '📦 cofre', disparos: '🔊 disparos', 'compañero': '📣 compañero', 'intuición': '❓ intuición' };
const MAT = { wood: ['🪵', '#d6a46a'], stone: ['🧱', '#c4c4c4'], metal: ['⚙️', '#93c5fd'] };

export class PlayerCard {
    constructor(host, getMatch) {
        if (!document.getElementById('pc-style')) {
            const st = document.createElement('style');
            st.id = 'pc-style';
            st.textContent = CSS;
            document.head.appendChild(st);
        }
        this.getMatch = getMatch;
        this.el = document.createElement('div');
        this.el.className = 'pc-card';
        this.el.style.display = 'none';
        // Que los clics dentro de la ficha no lleguen al mapa/visor que hay debajo
        ['pointerdown', 'pointerup', 'click', 'wheel', 'mousedown'].forEach(ev => this.el.addEventListener(ev, e => e.stopPropagation()));
        this.el.addEventListener('click', (e) => { if (e.target.closest('.pc-x')) { this.hide(); if (this.onClose) this.onClose(); } });
        host.appendChild(this.el);
        this.id = null;
        this.timer = null;
    }

    show(id) {
        this.id = id;
        this._html = null;
        this.el.style.display = 'block';
        this.render();
        if (!this.timer) this.timer = setInterval(() => this.render(), 300);
    }

    hide() {
        this.id = null;
        this.el.style.display = 'none';
        if (this.timer) { clearInterval(this.timer); this.timer = null; }
    }

    render() {
        const match = this.getMatch();
        const p = match && this.id != null ? match.participants.find(q => String(q.id) === String(this.id)) : null;
        if (!p) { this.hide(); return; }
        const b = p.brain;
        const style = STYLES[p.style] || STYLES.balanced;
        // Con el torneo en pausa el reloj se queda quieto (al reanudar Match.shiftTime mueve los tiempos)
        const now = window.sim && window.sim.isPaused ? window.sim.pauseStartTime : Date.now();
        const standing = window.getTournamentStanding && p.globalPlayer ? window.getTournamentStanding(p.globalPlayer.id) : null;
        const hpPct = Math.max(0, Math.min(100, p.hp));
        const shPct = Math.max(0, Math.min(100, p.shield));
        const teamColor = p.team != null && window.getDuoTeamColor ? window.getDuoTeamColor(p.team) : null;

        let status = '';
        if (!p.alive) status = '<span class="pc-chip" style="background:#7f1d1d">Eliminado</span>';
        else if (p.isKnocked) status = `<span class="pc-chip" style="background:#7f1d1d">Derribado · ${Math.round(p.knockedHp)}</span>`;
        else if (p.inBus) status = '<span class="pc-chip" style="background:#1e3a8a">En el autobús</span>';
        else if (p.isFlying) status = '<span class="pc-chip" style="background:#1e3a8a">Cayendo</span>';

        // Inventario
        const wpn = (w, label) => {
            if (!w) return `<div class="pc-item empty" title="${label}: vacío"></div>`;
            const r = RARITIES[w.rarity] || {};
            const src = weaponImg(w);
            const name = `${WEAPONS[w.type] ? WEAPONS[w.type].name : w.type} ${r.name || ''}`;
            return `<div class="pc-item" style="border-color:${r.color || '#888'}" title="${esc(name)}">${src ? `<img src="${src}" alt="${esc(name)}">` : esc(name)}</div>`;
        };
        const slot = (s) => {
            const it = p.inventory[s];
            if (it && it.type) return wpn(it, '');   // (el jugador puede llevar cualquier cosa en cualquier hueco)
            if (!it) return '<div class="pc-item empty"></div>';
            const info = ITEMS[it.key] || {};
            const src = itemImg(it.key);
            const name = info.name || it.key;
            return `<div class="pc-item" title="${esc(name)}">${src ? `<img src="${src}" alt="${esc(name)}">` : `<span class="pc-small">${esc(name)}</span>`}<span class="n">${it.count}</span></div>`;
        };
        const mats = p.materials || {};

        // Pensamiento
        let think = '';
        if (b) {
            const g = b.goal;
            const fight = p.shootTarget ? `<div class="pc-small" style="color:#fca5a5;margin-top:3px">🔫 Disparando a <b>${esc(p.shootTarget.nombre)}</b>${p.shootMode === 'tag' ? ' (solo daño para el surge)' : p.shootMode === 'defend' ? ' (se defiende)' : ''}</div>`
                : (g && g.target ? `<div class="pc-small" style="color:#fca5a5;margin-top:3px">⚔️ Objetivo: <b>${esc(g.target.nombre)}</b></div>` : '');
            const build = p.buildAction && now - (p.buildActionAt || 0) < 1500 ? `<div class="pc-small">🔨 ${esc(p.buildAction)}</div>` : '';
            const sw = p.isShockwaving && p.sw ? `<div class="pc-small" style="color:#c084fc">🌀 En el aire con la onda de choque${p.sw.why ? ': ' + esc(p.sw.why) : ''}</div>` : '';
            const tilt = b.tilt > 0.25 ? `<div class="pc-small" style="color:#fbbf24">😤 Tilt ${Math.round(b.tilt * 100)}%</div>` : '';
            think = `<div class="pc-think"><b>${esc(b.thought)}</b><div class="pc-why">${esc(b.why)}</div>${fight}${sw}${build}${tilt}</div>`;
        } else {
            think = `<div class="pc-think"><b>${esc(p.lastDecision || '')}</b></div>`;
        }

        // Storm surge
        let surge = '';
        const ss = match.stormSurge;
        if (p.alive && ss && ss.status !== 'INACTIVE') {
            const below = p.surgeStatus === 'BELOW';
            surge = `<div class="pc-sec"><div class="pc-lbl">Storm surge ${ss.status === 'ACTIVE' ? '(activo)' : '(aviso)'}</div>
                <span class="pc-chip" style="background:${below ? '#7f1d1d' : '#14532d'}">${below ? 'Por debajo' : 'A salvo'} ${p.surgeDiff > 0 ? '+' : ''}${p.surgeDiff}</span>
                <span class="pc-small">daño: ${Math.round(p.damageDealt)} · corte ${Math.round(ss.threshold)}</span></div>`;
        } else if (p.alive && b && b.ctx && b.ctx.surge > 0.15) {
            surge = `<div class="pc-sec"><div class="pc-lbl">Storm surge</div><span class="pc-small">Viene un surge: quiere ir dando balas (${Math.round(b.ctx.surge * 100)}%)</span></div>`;
        }

        // Lo que sabe de los rivales
        let known = '';
        if (b && b.mem.size) {
            const rows = [];
            for (const m of b.mem.values()) rows.push({ n: m.ref.nombre, by: m.by, d: Math.round(Math.hypot(m.x - p.x, m.y - p.y) * 8), age: now - m.t });
            rows.sort((a, z) => a.d - z.d);
            known = `<div class="pc-sec"><div class="pc-lbl">Rivales que tiene localizados</div><ul class="pc-list">${rows.slice(0, 4).map(r =>
                `<li><span>${esc(r.n)}</span><span class="pc-small">${SOURCE[r.by] || esc(r.by)} · ${r.d} m${r.age > 2500 ? ` · hace ${Math.round(r.age / 1000)} s` : ''}</span></li>`).join('')}</ul></div>`;
        }

        // Dúo: comunicación
        let comms = '';
        const bd = p.team != null && match._boards ? match._boards[p.team] : null;
        if (bd && bd.log.length) {
            comms = `<div class="pc-sec"><div class="pc-lbl">Comunicación del dúo</div><ul class="pc-list">${bd.log.slice(0, 4).map(l =>
                `<li><span><b>${esc(l.from)}:</b> ${esc(l.text)}</span><span class="pc-small">${Math.round((now - l.t) / 1000)} s</span></li>`).join('')}</ul></div>`;
        }

        // Puntos del torneo
        let pts = '';
        if (b && b.mind) pts += `<div class="pc-small" style="margin-top:4px">${b.mind.type === 'closed' ? '🏁' : b.mind.highKill ? '🔥' : '🎯'} ${esc(b.mind.label)}</div>`;
        if (p._sit && Math.max(p._sit.risk, p._sit.safe) > 0.2) {   // (ai/Situation.js)
            pts += `<div class="pc-small" style="margin-top:4px">🏆 ${esc(p._sit.why)}</div>`;
        }


        const html = `
            <div class="pc-head">
                ${teamColor ? `<span style="width:10px;height:10px;border-radius:50%;background:${teamColor}"></span>` : ''}
                <div class="pc-name">${esc(p.nombre)}</div>
                ${standing ? `<span class="pc-rank" title="Posición en el torneo">#${standing.rank}<span class="pc-small">/${standing.total}</span> · <b>${standing.points}</b> pts</span>` : ''}
                <button class="pc-x" title="Cerrar">✕</button>
            </div>
            <div class="pc-row"><span class="pc-style" title="${esc(style.desc)}">${style.icon} ${esc(style.label)}</span>
                <span class="pc-small">💀 ${p.kills} · 💥 ${Math.round(p.matchDamageDealt || 0)}</span></div>
            ${status ? `<div style="margin-top:6px">${status}</div>` : ''}
            <div class="pc-sec">
                <div class="pc-row pc-small"><span>Escudo</span><span>${Math.round(p.shield)}</span></div>
                <div class="pc-bar"><i style="width:${shPct}%;background:#3b82f6"></i></div>
                <div class="pc-row pc-small"><span>Vida</span><span>${Math.round(p.hp)}</span></div>
                <div class="pc-bar"><i style="width:${hpPct}%;background:#22c55e"></i></div>
            </div>
            <div class="pc-sec"><div class="pc-lbl">Qué piensa</div>${think}${pts}</div>
            ${surge}
            <div class="pc-sec"><div class="pc-lbl">Inventario</div>
                <div class="pc-inv">${p.inventory.rifle ? slot('rifle') : wpn(null, 'Fusil')}${p.inventory.shotgun ? slot('shotgun') : wpn(null, 'Escopeta')}${slot('slot3')}${slot('slot4')}${slot('slot5')}</div>
                <div class="pc-mats">${['wood', 'stone', 'metal'].map(k => `<span style="color:${MAT[k][1]}">${MAT[k][0]} ${Math.round(mats[k] || 0)}</span>`).join('')}</div>
            </div>
            ${known}${comms}
        `;
        // Solo se repinta si algo ha cambiado (evita que las imágenes parpadeen)
        if (html !== this._html) { this._html = html; this.el.innerHTML = html; }
    }
}
