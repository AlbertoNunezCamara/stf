// Torneo / Carrera online, invitado: la página arranca con los datos del anfitrión.
//
// Script normal (no módulo) cargado en el <head> de index.html, antes que la app: si esta pestaña es
// el invitado de una sala y ya tiene los datos del anfitrión (los guarda tourney.js en
// sessionStorage), las claves compartidas de localStorage (carrera, roster, dúos...) se leen de esa
// copia. Lo que la app escriba en ellas se queda en memoria: los datos propios del invitado en este
// navegador no se tocan y vuelven tal cual al salir de la sala.
(function () {
    var KEYS = ['stf_last_career', 'stf_last_tournament', 'stf_jugadores', 'stf_jugadores_seed_added', 'stf_duos', 'stf_career_lobby', 'stf_career_me_mode'];
    var auto = null, data = null;
    try { auto = JSON.parse(sessionStorage.getItem('stf_net_auto')); } catch (e) { /* nada */ }
    if (!auto || auto.role !== 'guest') return;
    try { data = JSON.parse(sessionStorage.getItem('stf_net_data')); } catch (e) { /* nada */ }
    if (!data || data.code !== auto.code || !data.v) return;

    var mem = new Map();
    for (var k in data.v) mem.set(k, data.v[k]);
    var P = Storage.prototype, get = P.getItem, set = P.setItem, rem = P.removeItem;
    var shared = function (store, key) { return store === window.localStorage && KEYS.indexOf(String(key)) >= 0; };
    P.getItem = function (key) { return shared(this, key) ? (mem.has(key) ? mem.get(key) : null) : get.call(this, key); };
    P.setItem = function (key, v) { if (shared(this, key)) { mem.set(key, String(v)); return; } return set.call(this, key, v); };
    P.removeItem = function (key) { if (shared(this, key)) { mem.delete(key); return; } return rem.call(this, key); };
    window.__netShared = { keys: KEYS, mem: mem, code: auto.code };
})();
