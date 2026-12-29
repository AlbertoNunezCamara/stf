// Sonidos de lo que hacen los demás cerca (construir, editar, curarse, recargar, picar, impulso, balas
// que rozan) y de las acciones propias que no se oían (editar, cura lista, vida baja, tormenta, munición,
// material). Solo mira el estado que ya tiene la vista (también el del invitado online), sin tocar el
// motor. PlayView.updateEvents lo llama cada frame.
//
// Para que un final con ocho personas construyendo no sea ruido: cada tipo tiene su alcance, una espera
// mínima por persona y un tope de sonidos seguidos (los más cercanos primero).

import * as Sound from './Sound.js';
import { HUMAN_ID } from './Human.js';

const hyp = Math.hypot;
// Alcances en unidades de mapa (1 = 8 m)
// (obras, ediciones y pico, cortos: que no tapen los pasos, que se oyen a 38 m; ver steps)
const R = { build: 4, edit: 1.4, heal: 2.4, reload: 2.4, pick: 3, shock: 11, whiz: 0.55 };
const STEP_M = 38, CROUCH_M = 9;   // metros a los que se oyen los pasos de un rival, y agachado
const LOW_HP = 40;

const healKind = (i) => { const t = i && i.type; return t === 'HEAL_HP' ? 'hp' : t === 'HEAL_BOTH' ? 'both' : 'shield'; };

export const HIT_WHIZ = 0.55;   // volumen del chasquido de la bala que te da

export class EventSounds {
    // seen(kind, quién, x, y, vol): lo que suena (menos obras y pico), para quien lo ve en pantalla (PlayView, SoundRadar.js)
    reset(match, p) {
        this.match = match; this.p = p;
        this.maxId = 0; this.edits = new Map(); this.st = new Map(); this.bul = new Set(); this.wait = new Map();
        this.scanAt = 0; this.first = true; this.own = {}; this.feet = new Map();
    }

    // ¿Puede sonar ya? (tipo y persona)
    can(key, now, ms) {
        if (now < (this.wait.get(key) || 0)) return false;
        this.wait.set(key, now + ms);
        return true;
    }

    update(match, p, now, yaw) {
        if (match.reload) this.reload(match);
        if (this.match !== match || this.p !== p) this.reset(match, p);
        const rx = Math.cos(yaw), ry = -Math.sin(yaw);
        const pan = (x, y) => { const dx = x - p.x, dy = y - p.y, d = hyp(dx, dy); return d > 0.05 ? (rx * dx + ry * dy) / d * Math.min(1, d) : 0; };
        const hear = p.alive && !p.inBus;
        this.pieces(match, p, now, pan, hear);
        this.people(match, p, now, pan, hear);
        this.steps(match, p, now, yaw, pan, hear);
        this.bullets(match, p, now, pan, hear);
        this.mine(match, p, now);
        this.first = false;
    }

    // Modo Reload: perder una vida, la cuenta atrás, volver y las vidas hechas escudo. Siempre lo del jugador
    // de esta pantalla (p puede ser su compañero, si le está mirando mientras espera)
    reload(match) {
        const me = match.participants.find(q => q.netSend) || match.participants.find(q => q.id === HUMAN_ID);
        if (!me) return;
        const w = me.respawn, o = this.rl;
        const s = this.rl = { match, wait: !!w, sec: w ? Math.ceil(w.left / 1000) : 0, cuts: w ? w.cuts.length : 0, back: me.respawnedAt || 0, cut: me.reloadCut ? me.reloadCut.at : 0, gain: me.lifeGain ? me.lifeGain.at : 0 };
        if (!o || o.match !== match) return;
        if (s.wait && !o.wait) Sound.lifeLost(me.team == null ? me.lives : undefined);
        else if (s.wait && s.cuts > o.cuts) Sound.respawnCut();
        else if (s.wait && s.sec < o.sec && s.sec >= 1 && s.sec <= 5) Sound.respawnTick(s.sec);
        if (s.back !== o.back) Sound.respawn();
        if (s.gain !== o.gain && s.gain) Sound.lifeGained();
        if (s.cut !== o.cut && me.reloadCut.lives > 0) Sound.livesToShield(me.reloadCut.lives);
    }

    // Piezas nuevas y editadas de otros
    pieces(match, p, now, pan, hear) {
        if (now < this.scanAt) return;
        this.scanAt = now + 80;
        const heard = [];
        let max = this.maxId;
        const seen = new Map();
        for (const q of match.builds || []) {
            if (q.static || typeof q.id !== 'number') continue;
            const x = (q.gx + 0.5) * 0.5, y = (q.gy + 0.5) * 0.5, d = hyp(x - p.x, y - p.y);
            if (q.id > max) max = q.id;
            const other = q.owner !== p.id;
            if (other && q.id > this.maxId && d < R.build) heard.push({ k: 'build', q, x, y, d });
            if (d > R.edit) continue;
            const at = q.editAt || 0, was = this.edits.get(q.id);
            seen.set(q.id, at);
            if (other && was !== undefined && at > was) heard.push({ k: 'edit', q, x, y, d });
        }
        this.maxId = max;
        this.edits = seen;
        if (this.first || !hear) return;
        heard.sort((a, b) => a.d - b.d);
        let n = 0;
        for (const h of heard) {
            // (como mucho dos a la vez y, entre todos, una cada 90 ms)
            if (n >= 2 || !this.can(h.k + h.q.owner, now, h.k === 'build' ? 160 : 900) || !this.can(h.k, now, h.k === 'build' ? 90 : 350)) continue;
            n++;
            const v = h.k === 'build' ? 0.4 / (1 + h.d * 0.9) * (1 - h.d / R.build * 0.6) : 0.3 / (1 + h.d);
            if (h.k === 'build') Sound.buildFar(h.q.mat, v, pan(h.x, h.y), h.d > 1.5);
            else Sound.editFar(v, pan(h.x, h.y));
        }
    }

    // Pasos de los demás, por lo que se mueven de verdad (así van igual bots, jugadores y online). Los cinco más
    // cercanos; por otro piso o a la espalda suenan apagados. Los del compañero, flojos
    steps(match, p, now, yaw, pan, hear) {
        const S = 8, pz = p.isFlying ? p.airZ || 0 : p.z || 0, due = [];
        for (const e of match.alivePlayers || []) {
            if (e.id === p.id) continue;
            const f = this.feet.get(e.id), z = typeof e.z === 'number' ? e.z : pz;
            if (!f || e.inBus || e.isFlying) { this.feet.set(e.id, { x: e.x, y: e.y, z, acc: 0, t: now, v: 0 }); continue; }
            const step = hyp(e.x - f.x, e.y - f.y) * S;
            if (step > 0) {
                const dt = Math.max(16, now - f.t) / 1000;
                f.v = step < 6 ? f.v * 0.6 + step / dt * 0.4 : 0;    // (m/s; más de 6 m de golpe es que se ha recolocado)
                f.acc = step < 6 ? f.acc + step : 0;
                f.x = e.x; f.y = e.y; f.z = z; f.t = now;
            } else if (now - f.t > 250) { f.v = 0; f.acc = 0; }
            const D = hyp(e.x - p.x, e.y - p.y) * S, dz = z - pz, m = hyp(D, dz), low = !!(e.crouched || e.crouch);
            if (m > (low ? CROUCH_M : STEP_M) || e.airborne || e.sliding || e._slide || e._mantle || e.isKnocked) { f.acc = Math.min(f.acc, 1); continue; }
            due.push({ e, f, D, dz, m, low });
        }
        if (this.first || !hear) return;
        due.sort((a, b) => a.m - b.m);
        for (const { e, f, D, dz, m, low } of due.slice(0, 5)) {
            if (f.acc < Math.max(1.5, Math.min(2.3, f.v * 0.33))) continue;   // (zancada)
            f.acc = 0;
            const mate = p.team != null && e.team === p.team, back = D > 2 && (-Math.sin(yaw) * (e.x - p.x) - Math.cos(yaw) * (e.y - p.y)) * S < -D * 0.4;
            const vol = 0.95 * Math.pow(1 - m / ((low ? CROUCH_M : STEP_M) + 2), 1.25) * (low ? 0.45 : 1) * (mate ? 0.3 : 1);
            Sound.foeStep(vol, pan(e.x, e.y), this.surface ? this.surface(e) : 'grass', Math.abs(dz) > 2.8 ? 1300 : back ? 2600 : 0);
            if (this.seen) this.seen('step', e, e.x, e.y, vol);
        }
    }

    // Curas, recargas, pico, granada de impulso y derribos de los demás
    people(match, p, now, pan, hear) {
        let n = 0;
        for (const e of match.alivePlayers || []) {
            if (e === p) continue;
            const a = e._ammo || {}, r = e._reloadUntil || {};
            const s = { heal: !!e.isHealing, rl: ['RIFLE', 'SHOTGUN', 'PISTOL'].map(t => [t, a[t + '_r'] || r[t] || 0]).filter(k => k[1] > now).map(k => k[0] === 'SHOTGUN' ? k[0] + k[1] : k[0])[0] || null,   // (la escopeta suena con cada cartucho)
                sw: !!e.isShockwaving, veil: e.cloakAt || 0, ko: !!e.isKnocked, swing: e._swingAt || 0 };
            const o = this.st.get(e.id);
            this.st.set(e.id, s);
            if (!o) continue;
            // (derribado por ti: suena estés donde estés)
            const h = p._lastHit;
            if (s.ko && !o.ko && h && h.name === e.nombre && now - h.at < 1200) Sound.enemyKnocked();
            if (!hear || e.inBus || e.isFlying) continue;
            const d = hyp(e.x - p.x, e.y - p.y);
            if (s.sw && !o.sw && d < R.shock) { Sound.shockFar(0.7 / (1 + d * 0.45), pan(e.x, e.y)); if (this.seen) this.seen('shock', e, e.x, e.y, 0.7 / (1 + d * 0.45)); }
            if (s.veil > o.veil && d < 2.5) { const v = 0.4 / (1 + d); Sound.cloak(true, v, pan(e.x, e.y)); if (this.seen) this.seen('shock', e, e.x, e.y, v); }
            if (d > R.pick || n >= 4) continue;
            const swing = e.isHuman ? s.swing > o.swing : e.isFarming && !e.isKnocked && this.can('pick' + e.id, now, 620);
            if (swing) {
                n++;
                const f = e.brain && e.brain.farm;
                Sound.pickFar((e._lastFarm && e._lastFarm.mat) || (f && f.mat) || 'wood', 0.4 / (1 + d * 0.9) * (1 - d / R.pick * 0.6), pan(e.x, e.y), d > 1.2);
            }
            if (d > R.heal) continue;
            const v = 0.6 / (1 + d * 1.1), low = d > 0.8;
            if (s.heal && !o.heal && this.can('heal' + e.id, now, 700)) {
                n++;
                const i = e.activeHealItem && e.activeHealItem.info;
                Sound.healFar(healKind(i), v, pan(e.x, e.y), low, ((i && i.timeToUse) || 2000) / 1000);
                if (this.seen) this.seen('heal', e, e.x, e.y, v);
            }
            if (s.rl && s.rl !== o.rl) { n++; Sound.reloadFar(s.rl.replace(/\d.*/, ''), v, pan(e.x, e.y), low); if (this.seen) this.seen('reload', e, e.x, e.y, v); }
        }
    }

    // Balas de otros que pasan rozando (las que dan ya suenan como daño)
    bullets(match, p, now, pan, hear) {
        const cur = new Set();
        for (const b of match.bullets || []) {
            const key = b.x + ',' + b.y + ',' + b.targetX + ',' + b.targetY;
            cur.add(key);
            if (this.bul.has(key) || this.first || !hear || b.own === p.id) continue;
            const dx = b.targetX - b.x, dy = b.targetY - b.y, L = hyp(dx, dy);
            if (L < 0.8 || hyp(b.x - p.x, b.y - p.y) < 0.8) continue;
            // La que te da: chasquido desde donde viene, dispare desde donde dispare (el del arma, a más de 240 m, no llega)
            if (b.hit) {
                if (hyp(b.targetX - p.x, b.targetY - p.y) < 0.45 && this.can('hit', now, 60)) Sound.whiz(HIT_WHIZ, pan(b.x, b.y));
                continue;
            }
            const t = Math.max(0, Math.min(1.15, ((p.x - b.x) * dx + (p.y - b.y) * dy) / (L * L)));   // (sigue un poco más allá del blanco)
            const x = b.x + dx * t, y = b.y + dy * t, d = hyp(x - p.x, y - p.y);
            if (d < R.whiz && this.can('whiz', now, 90)) Sound.whiz(0.6 * (1 - d / R.whiz * 0.6), pan(x, y));
        }
        this.bul = cur;
    }

    // Acciones propias
    mine(match, p, now) {
        const o = this.own, E = p.editing && p.editing.piece ? p.editing : null;
        const sel = E && E.view ? E.view.sel || 0 : 0, total = (p.hp || 0) + (p.shield || 0);
        const info = p.isHealing && p.activeHealItem && p.activeHealItem.info, heal = p.isHealing ? healKind(info) : null;
        if (!this.first) {
            if (E && (!o.edit || o.edit.id !== E.piece.id)) Sound.editSelect(0.7);
            else if (E && sel !== o.edit.sel) Sound.editSelect(1);
            else if (!E && o.edit) {
                // (confirmada o entera otra vez; si no ha cambiado —se aleja, la rompen—, nada)
                const q = (match.builds || []).find(b => b.id === o.edit.id);
                if (q && (q.editAt || 0) > o.edit.at) { if (q.edit || q.rp || o.edit.ramp && o.edit.sel) Sound.editConfirm(); else Sound.editReset(); }
            }
            // Tu cura: suena mientras dura (por lo que falta de verdad) y acaba distinto si la has terminado o cortado
            if (o.heal && !p.isHealing && p.alive) { if (total > o.total + 0.5 || o.heal === 'both') Sound.healDone(o.heal); else Sound.healCancel(); }
            else if (heal && heal !== 'both') Sound.heal(heal, info ? Math.max(0, Math.min(1, 1 - (p.waitTime || 0) / info.timeToUse)) : 0);
            const sd = p.lastStormDamageTime || 0;
            if (sd && sd !== o.storm && p.alive && p.inStorm) Sound.stormHit();
            if (p.isHuman && p.buildMat !== o.mat && o.mat && p.alive) Sound.matSwitch();
        }
        this.own = {
            edit: E ? { id: E.piece.id, sel, at: o.edit && o.edit.id === E.piece.id ? o.edit.at : E.piece.editAt || 0, ramp: E.piece.kind === 'ramp' } : null,
            heal, total, storm: p.lastStormDamageTime || 0, mat: p.buildMat
        };
        // (con la partida ganada, ya no)
        const foes = (match.alivePlayers || []).some(e => e !== p && (p.team == null || e.team !== p.team));
        const low = foes && p.alive && !p.isKnocked && !p.inBus && !p.isFlying && total > 0 && total <= LOW_HP;
        Sound.setLoop('heart', low ? 0.25 + 0.35 * (1 - total / LOW_HP) : 0, 1 + (low ? 0.3 * (1 - total / LOW_HP) : 0));
    }
}
