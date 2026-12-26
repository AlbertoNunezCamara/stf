// ===================== LECCIONES (memoria entre partidas) =====================
// Cada bot recuerda lo que le salió mal en otras partidas (de qué murió) para no repetirlo:
//  · Murió rotando, a tiros, al pasar por un sitio → la próxima vez lo bordea (Danger.route).
//  · Le comió la tormenta (o le mataron en el borde llegando tarde) → rota antes.
//  · Murió sin materiales → pica más.
//  · Le pillaron curándose sin la caja cerrada → se encaja del todo antes de curarse.
//  · Abrió la caja para dar al que pasaba y ese le mató → abre menos.
//  · Fue él a por una pelea y la perdió → menos ganas de peleas así.
// Según su nivel (leer la partida y prepararse):
//  · Qué ve: cada error tiene lo "evidente" que es. Los buenos ven hasta los detalles (le
//    quedaban 100 de materiales, la caja tenía 2 paredes); los flojos solo lo gordo (morir
//    atravesando una ciudad, la tormenta).
//  · Cuánto ajusta: los buenos poco y preciso (esa calle, unos segundos antes); los flojos
//    generalizan de más (toda la ciudad, mucho antes) o ni sacan la conclusión.
//  · Si se acuerda: al empezar cada partida decide qué recuerda esta vez; a veces se le olvida
//    y vuelve a caer en lo mismo (más los flojos). Si repite el error, la lección se refuerza;
//    si no, se va olvidando poco a poco.
// Se guarda en localStorage (stf_ai_lessons), por jugador (id), como mucho MAX lecciones cada uno.
import * as Builds from '../Builds.js';
import { SPOT_COORDS, CITY_AREAS } from '../constants_utils.js';
import * as Phase from './Phase.js';

const KEY = 'stf_ai_lessons';
const MAX = 8;
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const hyp = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);
const rnd = Math.random;

let store = null;
function load() {
    if (store) return store;
    try { store = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { store = {}; }
    return store;
}
function save() { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch (e) { /* sin almacenamiento */ } }

// Memoria entera por jugador ({ id: { l: [lecciones] } }) y guardarla: la simulación a cámara rápida
// (fast/) se la pasa a sus hilos y apunta lo que aprenden
export const memory = () => load();
export const keep = () => save();

// Lo que tiene de "listo" para aprender de sus errores (0..1)
const smart = (p) => clamp(Builds.stat(p, 'gameSense') * 0.6 + Builds.stat(p, 'preparation') * 0.4);

// Ciudad / sitio con nombre en (x, y), si lo hay
function placeAt(x, y) {
    let best = null, bd = Infinity;
    for (const [name, c] of Object.entries(SPOT_COORDS)) {
        const a = CITY_AREAS[name];
        if (!a) continue;
        const r = a.radius || Math.max(a.w || 4, a.h || 4) / 2 + 0.5;
        const d = hyp(x, y, c.x, c.y);
        if (d < r + 1 && d < bd) { bd = d; best = { name, x: c.x, y: c.y, r: r + 1 }; }
    }
    return best;
}

// Al empezar la partida (al crear su cerebro): se le van olvidando las lecciones viejas y decide
// cuáles recuerda esta vez. Devuelve las que tendrá en cuenta en esta partida
export function recall(p) {
    if (!p || p.isHuman || p.id == null) return [];
    const S = load(), rec = S[p.id];
    if (!rec || !rec.l || !rec.l.length) return [];
    const sk = smart(p);
    for (const L of rec.l) L.w = +(L.w * (0.9 + sk * 0.07)).toFixed(3);
    rec.l = rec.l.filter(L => L.w >= 0.15);
    save();
    return rec.l.filter(L => rnd() < L.w * (0.5 + sk * 0.5)).map(L => ({ ...L }));
}

// Lo que estaba haciendo (se guarda cada poco, para analizar la muerte)
export function snapshot(match, p, b, now) {
    if (now < (b.snapAt || 0)) return;
    b.snapAt = now + 300;
    const g = b.goal;
    b.snap = {
        goal: g ? g.type : null, target: g && g.target ? g.target.id : null,
        x: p.x, y: p.y, mats: p.totalMaterials || 0, healing: !!p.isHealing, inStorm: !!p.inStorm,
        walls: Builds.enclosure(match, p).walls, hp: p.hp + (p.shield || 0) + (p.extraShield || 0), phase: Phase.stage(match),
        peekId: b.peek && b.peek.yes && now < b.peek.until ? b.peek.id : null,
        hisHp: g && g.target ? g.target.hp + (g.target.shield || 0) + (g.target.extraShield || 0) : null
    };
}

// Repasa los muertos nuevos de la partida y cada bot saca sus conclusiones
export function sweep(match, now) {
    if (now < (match._lessonsAt || 0)) return;
    match._lessonsAt = now + 400;
    const dead = match.deadPlayers || [];
    for (let i = match._lessonsIdx || 0; i < dead.length; i++) {
        const d = dead[i];
        if (d && !d.isHuman && d.brain && d.brain.snap) learn(match, d, d.brain.snap, now);
    }
    match._lessonsIdx = dead.length;
}

function learn(match, p, s, now) {
    const killer = p.lastAttacker && p.lastAttacker !== p && now - (p.lastAttackerTime || 0) < 6000 ? p.lastAttacker : null;
    const storm = !killer && now - (p.lastStormDamageTime || 0) < 3000;
    const sk = smart(p);
    const good = sk > 0.6;
    const found = [];
    // Murió rotando a tiros por un sitio → bordearlo (los buenos: esa calle; los flojos: la ciudad entera)
    if (killer && (s.goal === 'ROTATE' || s.goal === 'STORM') && s.phase >= 1) {
        const pl = placeAt(s.x, s.y);
        const wide = pl && !good;
        const c = wide ? pl : { x: s.x, y: s.y };
        const r = wide ? pl.r : 1.6 + (1 - sk) * 3;
        found.push({ k: 'area', ev: pl ? 0.85 : 0.55, x: +c.x.toFixed(1), y: +c.y.toFixed(1), r: +r.toFixed(1), name: pl ? pl.name : null });
    }
    // La tormenta → rotar antes (los buenos unos segundos; los flojos se pasan)
    if (storm || (killer && s.inStorm)) found.push({ k: 'late', ev: storm ? 0.8 : 0.45, v: Math.round((good ? 2500 : 6000) + rnd() * 2000) });
    // Sin materiales → picar más
    if (killer && s.mats < 150) found.push({ k: 'mats', ev: s.mats < 20 ? 0.75 : s.mats < 60 ? 0.5 : 0.25, v: good ? 0.05 : 0.12 });
    // Curándose sin la caja cerrada → caja entera antes de curarse
    if (killer && (s.healing || s.goal === 'HEAL') && s.walls < 4) found.push({ k: 'heal', ev: s.walls <= 1 ? 0.7 : 0.3 });
    // Abrió para dar al que pasaba y ese le mató → abrir menos
    if (killer && s.peekId === killer.id) found.push({ k: 'peek', ev: 0.35, v: good ? 0.08 : 0.2 });
    // Fue a por la pelea y la perdió → menos ganas de peleas así (más claro si iba con menos vida)
    if (killer && (s.goal === 'FIGHT' || s.goal === 'CHASE') && s.target === killer.id) found.push({ k: 'fight', ev: s.hisHp != null && s.hisHp > s.hp ? 0.6 : 0.3, v: good ? 0.05 : 0.15 });
    if (!found.length) return;

    const S = load(), rec = S[p.id] || (S[p.id] = { l: [] });
    let changed = false;
    for (const f of found) {
        if (f.ev < 0.8 - sk * 0.65) continue;     // no lo ve (los flojos solo ven lo gordo)
        if (rnd() > 0.3 + sk * 0.6) continue;      // o lo ve pero no saca la conclusión
        const same = rec.l.find(L => L.k === f.k && (f.k !== 'area' || hyp(L.x, L.y, f.x, f.y) < Math.max(L.r, f.r)));
        if (same) {
            same.w = +clamp(same.w + 0.3).toFixed(3);
            if (f.v != null) same.v = +Math.min(f.k === 'late' ? 12000 : 0.4, (same.v || 0) + f.v * 0.5).toFixed(3);
        } else {
            const { ev, ...L } = f;
            rec.l.push({ ...L, w: +(0.6 + sk * 0.2).toFixed(3) });
        }
        changed = true;
    }
    if (!changed) return;
    rec.l.sort((a, b) => b.w - a.w);
    if (rec.l.length > MAX) rec.l.length = MAX;
    save();
}

// ---------- lo que usa la IA durante la partida (lecciones que recuerda esta vez) ----------
// Suma de un ajuste (ponderado por lo bien que lo recuerda)
export function amount(b, k) {
    let v = 0;
    for (const L of b.lessons || []) if (L.k === k) v += (L.v || 0) * L.w;
    return v;
}
export function has(b, k) { return (b.lessons || []).some(L => L.k === k && L.w >= 0.3); }
// Sitios que quiere evitar al rotar
export function areas(b) { return (b.lessons || []).filter(L => L.k === 'area'); }
// "Coste" de pasar por (x, y) por los sitios que recuerda
export function areaAt(x, y, avoid) {
    let c = 0;
    for (const L of avoid) {
        const d = hyp(x, y, L.x, L.y);
        if (d < L.r) c += L.w * (1 - d / L.r) * 1.5;
    }
    return c;
}
