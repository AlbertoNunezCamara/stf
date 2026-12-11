// Partida en red: instantáneas del estado por diferencias (anfitrión -> invitado).
//
// El anfitrión ejecuta la partida (Match, bots, física) como siempre. Cada tick manda solo lo que ha
// cambiado desde la instantánea anterior: por jugador, por construcción, por objeto del suelo...
// campo a campo. El canal es fiable y ordenado (WebRTC DataChannel), así que no hace falta reenviar
// lo que no cambia.
//
// Codificación genérica (sin listar los ~200 campos de MatchPlayer): números, textos, booleanos,
// arrays y objetos planos (hasta 4 niveles). Las referencias a otro jugador viajan como { $p: id };
// las instancias de clases (el cerebro de la IA, Map, Set, Three.js...) y las funciones no viajan.
//
// Las marcas de tiempo (Date.now(), números entre 1e12 y 1e13) se pasan al reloj del invitado
// sumando la diferencia entre relojes medida con ping (ver Guest.js).
import { MatchPlayer } from '../../MatchPlayer.js';

const SKIP = Symbol('skip');
const MAX_DEPTH = 4;
const MAX_FIELD = 24000;   // un campo que ocupe más que esto (en JSON) es cosa de la IA: no viaja
const TS_MIN = 1e12, TS_MAX = 1e13;

export function enc(v, depth = 0) {
    if (v === null || v === undefined) return v === null ? null : SKIP;
    const t = typeof v;
    if (t === 'number') return !Number.isFinite(v) ? null : Number.isInteger(v) ? v : Math.round(v * 1000) / 1000;   // 1 mm de mapa = 8 mm
    if (t === 'string' || t === 'boolean') return v;
    if (t !== 'object') return SKIP;               // funciones, símbolos, bigint
    if (v instanceof MatchPlayer) return { $p: v.id };
    if (depth >= MAX_DEPTH) return SKIP;
    if (Array.isArray(v)) {
        const out = new Array(v.length);
        for (let i = 0; i < v.length; i++) { const e = enc(v[i], depth + 1); out[i] = e === SKIP ? null : e; }
        return out;
    }
    const proto = Object.getPrototypeOf(v);
    if (proto !== Object.prototype && proto !== null) return SKIP;   // instancias de clases
    const out = {};
    for (const k in v) {
        const e = enc(v[k], depth + 1);
        if (e !== SKIP) out[k] = e;
    }
    return out;
}

// ctx = { off: ms a sumar a las marcas de tiempo, player(id) -> jugador del invitado }
export function dec(v, ctx) {
    if (v === null || typeof v !== 'object') {
        return typeof v === 'number' && v > TS_MIN && v < TS_MAX ? v + ctx.off : v;
    }
    if (Array.isArray(v)) return v.map(x => dec(x, ctx));
    if ('$p' in v) return ctx.player(v.$p) || null;
    const out = {};
    for (const k in v) out[k] = dec(v[k], ctx);
    return out;
}

// Diferencias de una colección de objetos con clave (jugadores por id, piezas por id...).
// diff() devuelve { ch: { clave: { campo: valor, $del: [campos borrados] } }, gone: [claves] } o null.
export class KeyedDiff {
    // quant = { campo: fn } para redondear antes de comparar (p. ej. materiales a enteros)
    constructor(skip = [], quant = {}) { this.skip = new Set(skip); this.quant = quant; this.sent = new Map(); }
    reset() { this.sent.clear(); }
    diff(items, keyOf, fieldsOf = null) {
        let ch = null;
        const seen = new Set();
        for (const it of items) {
            if (!it) continue;
            const key = String(keyOf(it));
            seen.add(key);
            let prev = this.sent.get(key);
            const isNew = !prev;
            if (isNew) this.sent.set(key, prev = new Map());
            let c = null;
            const keys = fieldsOf ? fieldsOf(it) : Object.keys(it);
            for (const f of keys) {
                if (this.skip.has(f)) continue;
                const q = this.quant[f];
                const e = enc(q ? q(it[f]) : it[f], 0);
                if (e === SKIP) continue;
                const j = JSON.stringify(e);
                if (j.length > MAX_FIELD) continue;
                if (prev.get(f) !== j) { prev.set(f, j); (c || (c = {}))[f] = e; }
            }
            for (const f of prev.keys()) {
                if (it[f] === undefined) { prev.delete(f); c = c || {}; (c.$del || (c.$del = [])).push(f); }
            }
            if (c || isNew) (ch || (ch = {}))[key] = c || {};
        }
        let gone = null;
        for (const key of this.sent.keys()) if (!seen.has(key)) { (gone || (gone = [])).push(key); this.sent.delete(key); }
        return ch || gone ? { ch: ch || {}, gone: gone || [] } : null;
    }
}

// Aplica los cambios de un objeto (lo que hay en ch[clave]); skip(campo) = no tocar ese campo
export function applyFields(obj, c, ctx, skip = null) {
    for (const f in c) {
        if (f === '$del') continue;
        if (skip && skip(f)) continue;
        obj[f] = dec(c[f], ctx);
    }
    if (c.$del) for (const f of c.$del) if (!skip || !skip(f)) delete obj[f];
}

// Clave estable de una pieza de los edificios del mapa (igual en los dos navegadores: el mapa se
// genera igual en todos; el orden de World.mapMatch.builds cambia al romperse y restaurarse)
export const mapKey = (q) => `${q.kind}|${q.gx}|${q.gy}|${q.lvl}|${q.dir}|${q.base || 0}|${q.ax || ''}${q.ex ?? ''},${q.ey ?? ''}`;
