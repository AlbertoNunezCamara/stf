// ===================== LO COMÚN DE LOS HILOS DE PARTIDAS =====================
// Preparar un hilo para jugar partidas con el motor de siempre: sin pantalla y con una copia del mapa. Lo usan
// worker.js (torneo a cámara rápida, una partida por hilo) y liveWorker.js (torneo en directo, varias por hilo).
self.window = self;
self.document = { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() { }, createElement: () => ({ style: {} }) };

export const ready = (async () => {
    const [W, CU, Builds, M, Lessons, Loot, copy] = await Promise.all([import('../World.js'), import('../constants_utils.js'),
        import('../Builds.js'), import('../matchFactory.js'), import('../ai/Lessons.js'), import('../Loot.js'), import('./worldCopy.js')]);
    return { World: W.World, restoreWorld: W.restoreWorld, CU, Builds, createMatch: M.createMatch, Lessons, Loot, copy };
})();

export const fail = (err) => self.postMessage({ t: 'error', error: String((err && err.stack) || err) });

// El mapa llega por un canal común: se serializa una vez para todos los hilos
export function receiveWorld(L, channel) {
    const ch = new BroadcastChannel(channel);
    ch.onmessage = ({ data }) => { ch.close(); try { mount(L, data); self.postMessage({ t: 'ready' }); } catch (err) { fail(err); } };
    self.postMessage({ t: 'listening' });
}

export function mount(L, c) {
    L.copy.applyTables(L.CU, c.tables);
    Object.assign(L.Loot.MAG_SIZE, c.mag);
    const W = L.restoreWorld(c.world, L.copy.groundFrom(c.ground));
    if (W.restoreObjects) W.restoreObjects();      // (entero, aunque se hubiera roto algo jugando)
    L.Builds.restoreMap();
    // Sin puertas (como el torneo visto en 2D: los huecos quedan abiertos) y con la forma común de las piezas
    const same = new Map();
    W.mapMatch = { builds: W.mapMatch.builds.map(q => { const p = L.Builds.pieceShape(q); p.shut = undefined; same.set(q, p); return p; }) };
    if (W.shots) W.shots.ob = W.shots.ob.map(o => same.get(o) || o);   // (línea de tiro: mismas piezas)
}

// Totales que cambian durante la partida: se mandan como sumas (lo que han subido), para que dé igual
// que el jugador ya esté en otra partida cuando se apunta algo de esta
const MAXED = ['bestWinKills', 'longestKill'];
export const numbers = (o) => { const r = {}; for (const k in o) if (k !== 'id' && typeof o[k] === 'number') r[k] = o[k]; return r; };
export function changes(o, last) {
    let c = null;
    for (const k in o) {
        const v = o[k];
        if (typeof v !== 'number' || k === 'id' || v === (last.n[k] || 0)) continue;
        (c || (c = {}))[k] = MAXED.includes(k) ? v : v - (last.n[k] || 0);
        last.n[k] = v;
    }
    const add = o.matchHistory.length - last.h;
    if (add > 0) { (c || (c = {})).$h = o.matchHistory.slice(0, add); last.h = o.matchHistory.length; }
    return c;
}
