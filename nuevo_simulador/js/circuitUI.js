// ===================== CIRCUITO: PANTALLAS =====================
//   askCircuit()    ventana para elegir el circuito de una temporada (al crear la carrera y al empezar cada temporada)
//   circuitHtml()   resumen del circuito (anuncio del tablón y último paso de la ventana)
//   formatTabs()    pestañas de «Formatos», sacadas de los eventos de la temporada
// No hay textos con números: salen de careerFormat.js, circuit.js y los presets.
import { TOURNAMENT_PRESETS } from './tournament-presets.js';
import { qualifierRounds, semisRounds, seatList, directSeats, QUALIFIER_NAMES, SEMIS_NAMES } from './careerFormat.js';
import { CUPS, CUPS_PER_SEASON, randomCircuit, cleanCircuit } from './circuit.js';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const DAYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const range = (a, b) => a === b ? `${a}º` : `${a}º-${b}º`;
const short = (n) => String(n).replace(/^FNCS /, '');

function gamesText(preset, cfg = {}) {
    const p = { ...TOURNAMENT_PRESETS[preset], ...cfg };
    if (p.elimination || p.winners) return 'sin límite de partidas';
    return `${p.maxGames} partida${p.maxGames === 1 ? '' : 's'}`;
}

// Quién entra por su cuenta (sin venir de otra ronda)
function whoText(w) {
    if (!w) return '';
    if (w.all) return 'Todos';
    if (w.free) return 'Todos los que no tienen plaza';
    if (w.prTop) return `Top ${w.prTop} de la clasificación de PR`;
    const [a, b] = w.table, s = w.step || 1, i = a + (w.offset || 0);
    return s > 1 ? `${i}º, ${i + s}º, ${i + 2 * s}º… de la tabla acumulada` : `${range(a, b)} de la tabla acumulada`;
}

// Cortes: [{ name, n, down }] → [{ text, color, down }]
function cutPills(to, elim) {
    const out = [];
    let at = 0;
    for (const t of to) {
        if (!t.n) continue;
        const gf = t.name === 'Grand Finals';
        out.push({ text: `${range(at + 1, at + t.n)} → ${short(t.name)}`, color: gf ? '#fbbf24' : t.down ? '#f59e0b' : '#10b981', down: t.down });
        at += t.n;
    }
    if (elim && at) out.push({ text: `${at + 1}º en adelante, fuera`, color: '#ef4444', down: true });
    return out;
}
const pillsHtml = (pills) => pills.map(p => `<span class="format-pill" style="color:${p.color}; border-color:${p.color}33; background:${p.color}1a;"><i class="fas fa-arrow-${p.down ? 'down' : 'up'}"></i> ${esc(p.text)}</span>`).join('');

function card({ day, name, meta, source, pills }) {
    return `<div class="format-round-card">
        <div class="format-round-head"><span class="format-round-day">${esc(day)}</span><span class="format-round-name">${esc(name)}</span><span class="format-round-count">${esc(meta)}</span></div>
        ${source ? `<div class="format-round-source"><i class="fas fa-level-up-alt fa-rotate-90"></i> ${esc(source)}</div>` : ''}
        ${pills.length ? `<div class="format-round-outcomes">${pillsHtml(pills)}</div>` : ''}
    </div>`;
}

// Tarjetas de unas rondas de careerFormat.js (antes de que exista el calendario)
function roundCards(rounds) {
    const nameOf = new Map(rounds.map(r => [r.id, r.name.replace(/ Semana \d+$/, '')]));
    return rounds.map(r => card({
        day: DAYS[r.day], name: short(nameOf.get(r.id)), meta: gamesText(r.preset, r.cfg), source: whoText(r.who),
        pills: cutPills(r.to.map(([d, n, down]) => ({ name: d === 'GF' ? 'Grand Finals' : nameOf.get(d) || d, n, down })), false),
    })).join('');
}

const seatsText = (L, f) => seatList(L, f).map(([k, n]) => `${k}: ${n}`).join(' · ');
const directText = (d) => `${d.n} plazas directas en la Gran Final: ${d.weekTop > 1 ? `los ${d.weekTop} primeros` : 'el ganador'} de cada semana y los mejores de la tabla acumulada.`;
const DH_NAMES = { SOLO: 'DreamHack en solos', DUOS: 'DreamHack en dúos' };

// ---------------------------------------------------------------- Resumen
export function circuitHtml(circuit, lobby) {
    const item = (t, v) => `<div class="circuit-line"><span>${t}</span><b>${v}</b></div>`;
    return `<div class="circuit-summary">
        ${item('FNCS · Clasificatorios', QUALIFIER_NAMES[circuit.qualifiers])}
        ${item('FNCS · Semifinales', SEMIS_NAMES[circuit.semis])}
        ${item('DreamHack', DH_NAMES[circuit.dreamhack])}
        ${item('Entre semana', circuit.cups.map(id => `<span style="color:${CUPS[id].color}"><i class="fas ${CUPS[id].icon}"></i> ${esc(CUPS[id].name)}</span>`).join(' · '))}
        ${item('Última semana', 'PR Cup')}
        ${lobby ? item('Jugadores por partida', `${lobby.solo} en solos · ${lobby.duos} en dúos`) : ''}
    </div>`;
}

// ---------------------------------------------------------------- Elegir circuito
// previous: circuito con el que se abre. cancel: texto del botón de salir sin elegir. Devuelve el circuito o null.
export function askCircuit({ title = 'Circuito de la temporada', previous = null, lobby, cancel = 'Volver' }) {
    // (anfitrión online dedicado: no hay nadie delante de esta pantalla; sale uno al azar)
    if (previous && window.__stfDedicatedHost?.()) return Promise.resolve(randomCircuit());
    return new Promise(resolve => {
        const c = previous ? cleanCircuit(previous) : { qualifiers: 1, semis: 1, dreamhack: 'SOLO', cups: [] };
        let step = 0;
        const el = document.createElement('div');
        el.className = 'menu-modal-overlay active';
        el.id = 'circuit-modal';
        document.body.appendChild(el);

        const opt = (k, v, name, body, on, color = '') => `<button type="button" class="circuit-opt${on ? ' active' : ''}" data-k="${k}" data-v="${v}">
            <span class="circuit-opt-name"${color ? ` style="color:${color}"` : ''}>${name}</span>${body}</button>`;
        const steps = [
            { t: 'FNCS: clasificatorios (semanas 2 y 3)', html: () => Object.keys(QUALIFIER_NAMES).map(k =>
                opt('qualifiers', k, QUALIFIER_NAMES[k], roundCards(qualifierRounds(lobby.solo, k, 1, 2)), c.qualifiers === Number(k))).join('') },
            { t: 'FNCS: semifinales (semana 5)', html: () => Object.keys(SEMIS_NAMES).map(k =>
                opt('semis', k, SEMIS_NAMES[k], `<small>${directText(directSeats(lobby.solo, k))}<br>Plazas: ${seatsText(lobby.solo, k)}</small>${roundCards(semisRounds(lobby.solo, k))}`, c.semis === Number(k))).join('') },
            { t: 'DreamHack (semana 8)', html: () => Object.keys(DH_NAMES).map(k =>
                opt('dreamhack', k, DH_NAMES[k], `<small>Partidas de ${k === 'DUOS' ? `${Math.floor(lobby.duos / 2)} dúos` : `${lobby.solo} jugadores`}. Open, dos Heats y Final.</small>`, c.dreamhack === k)).join('') },
            { t: 'Torneos entre semana', cups: true, html: () => Object.entries(CUPS).map(([k, x]) =>
                opt('cups', k, `<i class="fas ${x.icon}"></i> ${esc(x.name)}${c.cups.includes(k) ? ' <i class="fas fa-check"></i>' : ''}`, `<small>${x.duos ? 'Dúos' : 'Solos'}. ${esc(x.desc)}</small>`, c.cups.includes(k), x.color)).join('') },
            { t: 'Así queda la temporada', html: () => circuitHtml(c, lobby) },
        ];
        const close = (v) => { el.remove(); resolve(v); };
        const draw = () => {
            const s = steps[step], last = step === steps.length - 1, ok = !s.cups || c.cups.length === CUPS_PER_SEASON;
            el.innerHTML = `<div class="menu-modal-card circuit-card">
                <div class="menu-modal-header"><h3><i class="fas fa-trophy"></i> ${esc(title)}</h3><button type="button" class="menu-modal-close" data-do="cancel" title="${esc(cancel)}">&times;</button></div>
                <div class="circuit-steps">${steps.map((_, i) => `<i class="${i <= step ? 'on' : ''}"></i>`).join('')}</div>
                <div class="circuit-title">${s.t}${s.cups ? ` <small>Elige ${CUPS_PER_SEASON} · llevas ${c.cups.length}</small>` : ''}</div>
                <div class="circuit-opts scroll-area">${s.html()}</div>
                <div class="circuit-foot">
                    <button type="button" data-do="random"><i class="fas fa-dice"></i> Al azar</button>
                    <button type="button" data-do="${step ? 'back' : 'cancel'}">${step ? 'Atrás' : esc(cancel)}</button>
                    <button type="button" data-do="next"${ok ? '' : ' disabled'}>${last ? 'Empezar temporada' : 'Siguiente'}</button>
                </div></div>`;
        };
        el.addEventListener('click', (ev) => {
            const o = ev.target.closest('[data-k]'), b = ev.target.closest('[data-do]');
            if (o) {
                const { k, v } = o.dataset, top = el.querySelector('.circuit-opts').scrollTop;
                if (k === 'cups') {
                    if (c.cups.includes(v)) c.cups = c.cups.filter(x => x !== v);
                    else if (c.cups.length < CUPS_PER_SEASON) c.cups.push(v);
                } else c[k] = k === 'dreamhack' ? v : Number(v);
                draw();
                el.querySelector('.circuit-opts').scrollTop = top;
            } else if (b) {
                const a = b.dataset.do;
                if (a === 'cancel') return close(null);
                if (a === 'back') step--;
                if (a === 'random') { Object.assign(c, randomCircuit()); step = steps.length - 1; }
                if (a === 'next') { if (step === steps.length - 1) return close(c); step++; }
                draw();
            }
        });
        draw();
    });
}

// ---------------------------------------------------------------- Quién pasa y cómo (tarjeta del próximo evento)
// Se escribe con los datos del evento: vale para cualquier formato y cantidad de jugadores por partida.
function destText(name) {
    const n = short(name).replace(/ Semana \d+$/, '').replace(/ #\d+$/, '');
    if (n === 'Grand Finals') return 'a la Gran Final';
    if (/DreamHack Heats$/.test(n)) return 'a los Heats (los puestos impares al Heat 1 y los pares al Heat 2)';
    if (/^R\d$/.test(n)) return `a la Ronda ${n[1]}`;
    if (/^(Upper|Lower|Heat)/.test(n)) return `al ${n}`;
    if (/Final$/.test(n) && !/LCQ/.test(n)) return 'a la Final';
    return `a la ${n}`;
}
const firsts = (n, unit) => n === 1 ? `El primer${unit === 'dúos' ? ' dúo' : 'o'}` : `Los ${n} primeros${unit === 'dúos' ? ' dúos' : ''}`;

export function passText(career, event) {
    const cfg = career.eventConfig(event);
    if (!cfg) return '';
    const cal = career.calendar, to = (event.to || []).filter(t => t.n > 0), unit = cfg.isDuos ? 'dúos' : 'jugadores', duo = cfg.isDuos;
    const games = `${cfg.maxGames} partida${cfg.maxGames === 1 ? '' : 's'}`;
    if (event.gfDay === 1) return `Juegan los ${event.lobby} clasificados y hoy no se elimina a nadie: todos vuelven mañana con los puntos que sumen.`;
    if (event.gfDay === 2) return 'Los puntos de los dos días se suman. El primero de la clasificación global es el campeón de la temporada.';
    if (cfg.winners) return `${duo ? 'Los dúos que ganen' : 'Quien gane'} una partida ${duo ? 'pasan' : 'pasa'} directo a la Final y ${duo ? 'dejan' : 'deja'} de jugar. Hay ${cfg.winners.seats} plazas: cuando se llenan, el resto queda fuera.`.replace('pasan directo', 'pasan directos');
    if (cfg.elimination) {
        const e = cfg.elimination;
        return `No hay más rondas. En cada partida quedan fuera los ${e.perGame} últimos, y uno más cada ${e.stepMin} minutos. Cuando quedan ${e.finalSize}, juegan la partida final; la clasificación se decide por puntos.`;
    }
    if (cfg.reverse) return `Empiezas con ${-cfg.scoring.placements[1] * cfg.maxGames} puntos. Ganar una partida resta ${-cfg.scoring.placements[1]}, cada puesto peor resta menos y quedar último no resta nada. Cada baja resta 1. No hay más rondas: gana quien menos puntos tenga tras ${games}.`;
    if (!to.length) {
        if (event.who?.prTop) return `Entran los ${event.who.prTop} primeros del PR. Gana quien más puntos sume en las ${games}.`;
        if (cfg.maxGames === 1) return 'Es la última ronda: el puesto en esta partida es el puesto en el torneo.';
        const win = duo ? 'el dúo que más puntos sume' : 'quien más puntos sume';
        if (event.from) return `Es la última ronda: gana ${win} en las ${games}.`;
        return /KILL_RACE/.test(event.presetId) ? `No hay más rondas: gana quien más bajas sume en ${games}.` : `No hay más rondas: gana ${win} en un máximo de ${games}.`;
    }

    // Última ronda de una semana de clasificatorios
    if (event.last) {
        const d = career.grandFinal?.direct, n = to[0].n;
        return `${n === 1 ? 'El ganador va directo' : `Los ${n} primeros van directos`} a la Gran Final. Los demás suman Series Points a la tabla acumulada, que reparte el resto de las ${d ? `${d.n} ` : ''}plazas directas y los puestos de las semifinales.`;
    }

    // Cada tramo de la clasificación y su destino
    const tail = [];
    let at = 0;
    to.forEach((t, i) => {
        const who = i ? (t.n === 1 ? 'el siguiente' : `los ${t.n} siguientes`) : '', one = t.n === 1;
        tail.push(i ? `${who} ${t.down ? (one ? 'baja' : 'bajan') : one ? 'pasa' : 'pasan'} ${destText(t.name)}` : `${one ? 'pasa' : 'pasan'} ${destText(t.name)}`);
        at += t.n;
    });
    const join = (a) => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} y ${a[a.length - 1]}`;
    let text;
    if (TOURNAMENT_PRESETS[event.presetId]?.winTakesAll) text = `Quien gana la partida pasa ${destText(to[0].name)}.`;
    else if (cfg.rebootMode && cfg.maxGames <= to[0].n) {
        text = `Quien gana una partida pasa ${destText(to[0].name)} y deja de jugar. Hay ${to[0].n} plazas: las que sobren son para los que más puntos sumen en ${games}.`;
        if (tail.length > 1) { const r = join(tail.slice(1)); text += ` ${r[0].toUpperCase()}${r.slice(1)}.`; }
    } else text = `${cfg.rebootMode ? 'Ganar una partida da 1.000 puntos y dejas de jugar. ' : ''}${firsts(to[0].n, unit)} por puntos ${join(tail)}.`;

    // ¿Qué pasa con los demás?
    const w = event.who || {};
    const inn = (w.table ? Math.ceil((w.table[1] - w.table[0] + 1 - (w.offset || 0)) / (w.step || 1)) : 0) + (event.from || []).reduce((s, f) => s + Math.ceil((f.b - f.a) / (f.step || 1)), 0);
    if (!w.all && !w.free && inn && inn <= at) return text;
    if (event.series) return `${text} El resto se queda aquí y suma sus Series Points a la tabla acumulada.`;
    if (event.fncsPhase === 'SEMI' && cal.some(e => e.rk === 'LCQO')) return `${text} El resto tendrá otra oportunidad en la LCQ.`;
    return `${text} El resto queda fuera.`;
}

// ---------------------------------------------------------------- Formatos de la temporada en marcha
// Devuelve { cashcup, fncs, dreamhack }: html de cada pestaña
export function formatTabs(career) {
    const cal = career.calendar, nameOf = (id) => cal.find(e => e.id === id)?.name || '';
    const dayOf = (e) => DAYS[(new Date(e.date.year, e.date.month - 1, e.date.day).getDay() + 6) % 7];
    const source = (e) => {
        const parts = [whoText(e.who)];
        for (const f of e.from || []) parts.push(f.step > 1 ? `${f.a + 1 + f.offset}º, ${f.a + 1 + f.offset + f.step}º… de ${short(nameOf(f.id))}` : `${range(f.a + 1, f.b)} de ${short(nameOf(f.id))}`);
        return parts.filter(Boolean).join(' + ');
    };
    const evCard = (e, name = e.name) => card({
        day: dayOf(e), name: short(name), meta: `${e.lobby} jug./partida · ${gamesText(e.presetId, e.cfg)} · PR ×${e.prMultiplier}`,
        source: source(e), pills: cutPills(e.to || [], e.fncsPhase === 'SEMI' && !e.to?.some(t => t.down)),
    });
    const sub = (t) => `<div class="format-subtitle">${t}</div>`, line = '<div class="format-divider"></div>';
    const wrap = (h) => `<div class="format-desc">${h || '<div class="format-note">Esta temporada no hay.</div>'}</div>`;

    // Copas: la primera edición de cada una
    const seen = new Set();
    const cups = cal.filter(e => !e.fncsPhase && !/DREAMHACK/.test(e.presetId)).filter(e => !seen.has(e.presetId) && seen.add(e.presetId)).map(e => {
        const days = cal.filter(x => x.presetId === e.presetId).map(x => `${x.date.day}/${x.date.month}`).join(' · ');
        return `${evCard(e, e.name.replace(/ #\d+$/, ''))}<div class="format-note">${esc(TOURNAMENT_PRESETS[e.presetId]?.description || '')} <b>Fechas: ${days}.</b></div>`;
    }).join('');

    const weeks = career.qualifierWeeks, gf = career.grandFinal, semis = cal.filter(e => e.fncsPhase === 'SEMI'), lcq = cal.filter(e => e.fncsPhase === 'LCQ');
    const fncs = gf ? `
        ${sub(`Clasificatorios (${weeks.length} semanas iguales)`)}${(weeks[0] || []).map(e => evCard(e, e.name.replace(/ Semana \d+$/, ''))).join('')}
        <div class="format-note">Cada semana sumas los Series Points de la ronda más alta a la que llegas. ${gf.direct ? directText(gf.direct) : ''}</div>
        ${line}${sub('Semifinales')}<div class="circuit-cards">${semis.map(e => evCard(e)).join('')}</div>
        ${lcq.length ? `${line}${sub('Última oportunidad (LCQ)')}${lcq.map(e => evCard(e)).join('')}` : ''}
        ${line}${sub('Gran Final')}<div class="format-note">${gf.lobby || career.lobbySize} jugadores, 12 partidas en dos días: 6 el sábado y 6 el domingo. Los puntos se conservan y gana el primero de la clasificación global. PR ×10.</div>` : '';

    return { cashcup: wrap(cups), fncs: wrap(fncs), dreamhack: wrap(cal.filter(e => /DREAMHACK/.test(e.presetId)).map(e => evCard(e)).join('')) };
}
