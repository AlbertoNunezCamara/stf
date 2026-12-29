// Prueba de las armas y el loot del jugador (js/play/Human.js, js/Loot.js): Pistola Carpetazo, cinco huecos libres,
// cargador por arma y lo mismo en red.
//     node nuevo_simulador/tests/weapons.mjs
// Sale con código 1 si algo no cuadra. Sin mundo 3D, como net.mjs.
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const js = (f) => import(pathToFileURL(path.join(ROOT, 'js', f)).href);
globalThis.window = globalThis;
globalThis.requestAnimationFrame = () => 0;
globalThis.sim = { logGlobal() { }, killLog: [], deathHeatmap: null, activeMatches: [], startTime: 0, tick: 0 };
const { World } = await js('World.js');
const { createMatch } = await js('matchFactory.js');
const { getPresetConfig } = await js('tournament-presets.js');
const { Player } = await js('Player.js');
const Human = await js('play/Human.js');
const Loot = await js('Loot.js');
const Cloak = await js('Cloak.js');
const LongGun = await js('ai/LongGun.js');
const { WEAPONS } = await js('constants_utils.js');
const { cooling, shotDone } = await js('ballistics.js');
const { HostSession, GUEST_ID } = await js('play/net/Host.js');
const { GuestSession } = await js('play/net/Guest.js');
World.ready = true;
World.isWalkable = () => true; World.isIndoor = () => false; World.heightAt = () => 0; World.shotHit = () => null;   // (llano y sin nada en medio)
const STORM = { x: 50, y: 50, radius: 200, dmgConfig: 1 };
const tick = (m, p) => { p._frameAt = now; Human.tick(p, m, 0.05, now, STORM, m.bus); };

let bad = 0;
const ok = (c, msg) => { console.log(c ? '  bien ' : '  MAL  ', msg); if (!c) bad++; };
let now = Date.now();
Date.now = () => now;

function match(ids = [1, 2, 3]) {
    const players = ids.map(id => new Player({ id, nombre: `J${id}`, microGame: 50, macroGame: 50, gameSens: 50 }));
    const m = createMatch({ id: 1, players, allPlayers: players, scoring: getPresetConfig('CASH_CUP_OPEN', 16).scoring, onReturnToQueue() { }, teams: null });
    m.phaseIndex = 1; Loot.ensure(m);
    m.participants.forEach((p, i) => { Object.assign(p, { inBus: false, isFlying: false, x: 20, y: 20 + i * 30, z: 0 }); });
    return m;
}
const give = (m, p, loot) => { const it = Loot.drop(m, p.x, p.y, 0, loot, 0); Human.pickup(m, p, it); return !m.floorLoot.includes(it); };
const gun = (type, rarity = 'COMUN', mag) => ({ type, rarity, mag });
const item = (name, count) => ({ type: 'ITEM', name, count });
const near = (a, b, e = 0.6) => Math.abs(a - b) <= e;

console.log('Cofres');
{
    const n = { RIFLE: 0, SHOTGUN: 0, PISTOL: 0 }, N = 40000;
    let ammo = true;
    for (let i = 0; i < N; i++) { const [w, , a] = Loot.rollChest(); n[w.type]++; ammo &&= a.ammo === (w.type === 'SHOTGUN' ? 'SHOTGUN' : 'RIFLE'); }
    ok(near(n.PISTOL / N, 0.3, 0.012), `pistola en el ${(n.PISTOL / N * 100).toFixed(1)} % de los cofres`);
    ok(near(n.RIFLE / N, 0.3, 0.012) && near(n.SHOTGUN / N, 0.4, 0.012), 'fusil en el 30 % y escopeta en el 40 %');
    ok(ammo, 'la pistola sale con munición de fusil');
}

console.log('Cinco huecos libres');
{
    const m = match(), p = m.participants[0];
    Human.makeHuman(p);
    ok(give(m, p, item('MINI_SHIELD', 3)) && p.inventory.rifle?.key === 'MINI_SHIELD', 'un consumible va al primer hueco');
    ok(give(m, p, gun('RIFLE', 'COMUN', 12)) && give(m, p, gun('RIFLE', 'EPICO', 30)), 'dos fusiles a la vez');
    ok(give(m, p, gun('PISTOL', 'LEGENDARIO')) && give(m, p, item('MINI_SHIELD', 2)) && p.inventory.rifle.count === 5, 'los iguales se apilan');
    ok(give(m, p, gun('SHOTGUN')), 'el quinto hueco también admite un arma');
    ok(!give(m, p, gun('SHOTGUN', 'EPICO')), 'lleno y con la piqueta: no se cambia');
    Human.selectSlot(p, 'rifle');
    ok(give(m, p, gun('SHOTGUN', 'EPICO')) && p.inventory.rifle.rarity === 'EPICO' && m.floorLoot.some(f => f.loot.name === 'MINI_SHIELD' && f.loot.count === 5), 'lleno: se cambia por lo de la mano, sea lo que sea');
    p.ammoReserve.RIFLE = 100;
    Human.selectSlot(p, 'shotgun'); Human.reload(p, now);
    now += 1000; Human.selectSlot(p, 'slot3'); now += 5000; tick(m, p);
    ok(p.inventory.shotgun.mag === 12 && p.inventory.slot3.mag === 30 && p.ammoReserve.RIFLE === 100, 'cada arma lleva sus balas y cambiar corta la recarga');
    Human.dropSlot(m, p, 'shotgun');
    ok(m.floorLoot.at(-1).loot.mag === 12 && p.held === 'slot3', 'al tirarla se va con las suyas');
    const before = m.floorLoot.length;
    p.alive = false; Loot.dropAll(m, p);
    const got = m.floorLoot.slice(before).map(f => f.loot.type).sort().join();
    ok(got === 'AMMO,PISTOL,RIFLE,SHOTGUN,SHOTGUN', `al morir cae todo (${got})`);
}

console.log('Huecos reservados');
{
    const start = (want) => { const m = match(), p = m.participants[0]; Human.makeHuman(p); Human.setSlotWant(p, want); return [m, p]; };
    const bar = (p) => [0, 1, 2, 3, 4].map(i => { const e = p.inventory[Human.slotAt(p, i)]; return e ? (e.type || e.key) + (e.rarity ? ':' + e.rarity[0] : '') : '-'; }).join(' ');
    const is = (p, want, msg) => ok(bar(p) === want, `${msg} (${bar(p)})`);
    let [m, p] = start(['', 'shotgun', '', 'heal', 'utility']);
    give(m, p, gun('SHOTGUN')); give(m, p, item('SHOCKWAVE', 2)); give(m, p, item('MEDKIT', 1)); give(m, p, gun('RIFLE'));
    is(p, 'RIFLE:C SHOTGUN:C - MEDKIT SHOCKWAVE', 'cada cosa, a su hueco');
    give(m, p, gun('SHOTGUN', 'EPICO'));
    is(p, 'RIFLE:C SHOTGUN:E SHOTGUN:C MEDKIT SHOCKWAVE', 'con un hueco libre: la escopeta nueva, a su sitio y la otra al libre');
    ok(!m.floorLoot.length, 'sin soltar nada');
    [m, p] = start(['shotgun', 'rifle', 'pistol', 'heal', 'utility']);
    give(m, p, gun('RIFLE')); give(m, p, gun('SHOTGUN')); give(m, p, gun('SHOTGUN', 'EPICO', 3));
    is(p, 'SHOTGUN:E RIFLE:C SHOTGUN:C - -', 'los libres son de otras clases: la nueva a su sitio y la vieja donde la ha cogido');
    ok(!m.floorLoot.length && p.inventory[Human.slotAt(p, 0)].mag === 3, 'sin soltar nada');
    give(m, p, item('MINI_SHIELD', 6)); give(m, p, item('MEDKIT', 1));
    is(p, 'SHOTGUN:E RIFLE:C SHOTGUN:C MEDKIT MINI_SHIELD', 'con los consumibles, igual');
    Human.selectSlot(p, Human.slotAt(p, 4)); give(m, p, gun('SHOTGUN', 'LEGENDARIO'));
    is(p, 'SHOTGUN:L RIFLE:C SHOTGUN:C MEDKIT SHOTGUN:E', 'lleno: solo se suelta lo de la mano, y la vieja va a ese hueco');
    ok(m.floorLoot.length === 1 && m.floorLoot[0].loot.name === 'MINI_SHIELD', 'nada más al suelo');
    Human.selectSlot(p, 'PICKAXE');
    ok(!give(m, p, gun('SHOTGUN', 'LEGENDARIO')), 'lleno y con la piqueta: no se suelta nada');
    [m, p] = start(['shotgun', 'shotgun', 'shotgun', 'shotgun', 'shotgun']);
    ok(give(m, p, gun('RIFLE')) && bar(p).includes('RIFLE'), 'sin hueco para su clase: ocupa uno mientras esté vacío');
    for (let i = 0; i < 4; i++) give(m, p, gun('SHOTGUN'));
    ok(!m.floorLoot.length && !bar(p).includes('-'), 'cinco llenos, nada perdido');
    // Al reaparecer (inventario nuevo) también se coloca
    [m, p] = start(['heal', '', '', 'rifle', 'shotgun']);
    p.inventory = { rifle: gun('RIFLE', 'COMUN', 30), shotgun: gun('SHOTGUN', 'COMUN', 5), slot3: { key: 'MINI_SHIELD', count: 3 }, slot4: null, slot5: null };
    tick(m, p);
    is(p, 'MINI_SHIELD - - RIFLE:C SHOTGUN:C', 'al reaparecer, cada cosa a su hueco');
    Human.moveSlot(p, 0, 1); tick(m, p);
    is(p, '- MINI_SHIELD - RIFLE:C SHOTGUN:C', 'lo que mueves a mano se queda donde lo pones');
    [m, p] = start([]);
    give(m, p, item('MEDKIT', 1)); give(m, p, gun('SHOTGUN')); is(p, 'MEDKIT SHOTGUN:C - - -', 'sin reservar nada: como siempre');
}

console.log('Pistola Carpetazo');
for (const [r, dmg, head, secs] of [['COMUN', 48, 88.8, 2.42], ['LEGENDARIO', 58, 107.3, 1.98]]) {
    const m = match(), [p, e] = m.participants;
    Human.makeHuman(p); p.held = 'rifle'; p.ads = true; p.vx = p.vy = 0;
    p.inventory = { rifle: gun('PISTOL', r, 5), shotgun: null, slot3: null, slot4: null, slot5: null };
    p.ammoReserve = { RIFLE: 8, SHOTGUN: 0 };
    let hits = [];
    m.applyHit = (a, b, d) => { hits.push(d); };
    m.alivePlayers = [p, e];
    const shot = (d, high = false) => {
        e.x = p.x + d / 8; e.y = p.y; e.z = 0;
        const eye = Human.eyeHeight(p), h = high ? 1.73 : 1.0, v = [d, h - eye, 0], L = Math.hypot(...v);
        now += 680; hits = [];
        Human.primary(m, p, { o: [p.x * 8, eye, p.y * 8], d: v.map(k => k / L) }, now);
        return hits[0];
    };
    now += 2000; p._equipAt = now + 680;
    ok(shot(20) === undefined && (now = p._equipAt + 240 - 680, shot(20) === undefined) && (now = p._equipAt + 255 - 680, shot(20) !== undefined), `${r}: se saca como el fusil (0,25 s)`);
    p.inventory.rifle.mag = 5; p._ammo.PISTOL = 5; now += 2000;
    ok(near(shot(20), dmg), `${r}: ${dmg} al cuerpo`);
    ok(near(shot(20, true), head), `${r}: ${head} a la cabeza`);
    ok(near(shot(60), dmg) && near(shot(175), dmg * 0.95), `${r}: entera a 60 m y al 95 % a 175 m`);
    ok(near(shot(20), dmg) && m.noises.at(-1).last === true && m.noises.at(-1).weapon === 'PISTOL', `${r}: la última bala pega lo mismo`);
    ok(shot(20) === undefined && Human.isReloading(p, 'PISTOL'), `${r}: vacía, se recarga sola`);
    const t0 = p._reloadUntil.PISTOL - secs * 1000;
    now = t0 + secs * 1000 - 20; tick(m, p); const early = p.inventory.rifle.mag;
    now += 40; tick(m, p);
    ok(early === 0 && p.inventory.rifle.mag === 5 && p.ammoReserve.RIFLE === 3, `${r}: recarga de ${secs} s con munición de fusil`);
}
// Cadencia: con el gatillo apretado, a la velocidad que vaya la pantalla, 1,5 tiros por segundo como mucho
for (const fps of [144, 60, 30, 16]) for (const swap of [false, true]) {
    const m = match(), [p] = m.participants;
    Human.makeHuman(p); p.held = 'rifle'; p.vx = p.vy = 0; m.alivePlayers = [p]; m.applyHit = () => { };
    p.inventory = { rifle: gun('PISTOL', 'COMUN', 5), shotgun: gun('SHOTGUN', 'COMUN', 5), slot3: null, slot4: null, slot5: null };
    p.ammoReserve = { RIFLE: 99, SHOTGUN: 99 }; now += 5000;
    const at = [];
    for (let k = 0, t0 = now, n = 0; k < fps * 30; k++) {
        now = Math.round(t0 + k * 1000 / fps); p.inventory.rifle.mag = p.inventory.shotgun.mag = 5;
        if (swap && p.lastWeaponUsed === 'PISTOL' && p.held === 'rifle') Human.selectSlot(p, 'shotgun');
        else if (swap && p.held === 'shotgun' && p.lastWeaponUsed === 'SHOTGUN') Human.selectSlot(p, 'rifle');
        Human.primary(m, p, { o: [p.x * 8, 1.6, p.y * 8], d: [1, 0, 0] }, now);
        if ((p._shotSeq || 0) > n) { n = p._shotSeq; if (p.lastWeaponUsed === 'PISTOL') at.push(now); }
    }
    const gaps = at.slice(1).map((t, k) => t - at[k]), min = Math.min(...gaps), max = Math.max(...gaps);
    ok(gaps.length > 8 && min >= 666 && max < (swap ? 2600 : 667 + 1500 / fps), `a ${fps} imágenes por segundo${swap ? ', alternando con la escopeta' : ''}: entre ${min} y ${max} ms`);
}
// El fusil, igual de rápido para el jugador (a la velocidad que vaya la pantalla) y para los bots (cada 50 ms)
for (const [who, step, isHuman] of [['jugador a 144', 1000 / 144, true], ['jugador a 60', 1000 / 60, true], ['jugador a 30', 1000 / 30, true], ['bot', 50, false]]) {
    const p = { isHuman }; let n = 0;
    for (let k = 0; k * step < 60000; k++) { const t = Math.round(1e6 + k * step); if (!cooling(p, 'RIFLE', WEAPONS.RIFLE.fireRate, t)) { shotDone(p, 'RIFLE', t); p.lastShotTime = t; n++; } }
    ok(Math.abs(n / 60 - 3.6) < 0.06, `fusil, ${who}: ${(n / 60).toFixed(2)} tiros por segundo`);
}
// Los bots miran la partida cada 50 ms; la espera de la pistola no frena a la escopeta, ni al revés
{
    const p = {}, rate = WEAPONS.PISTOL.fireRate, at = [];
    for (let t = 1000; t < 41000; t += 50) if (!cooling(p, 'PISTOL', rate, t)) { shotDone(p, 'PISTOL', t); p.lastShotTime = t; at.push(t); }
    ok(at.slice(1).every((t, k) => t - at[k] >= 666 && t - at[k] <= 720), `bots: ${at[1] - at[0]} ms`);
    const t = at.at(-1) + 400;
    ok(!cooling(p, 'SHOTGUN', 0.8, t), 'bots: tras la pistola, la escopeta sale ya');
    shotDone(p, 'SHOTGUN', t); p.lastShotTime = t;
    ok(cooling(p, 'PISTOL', rate, at.at(-1) + 660) && !cooling(p, 'PISTOL', rate, at.at(-1) + 670) && cooling(p, 'SHOTGUN', 0.8, t + 500), 'bots: y la pistola sigue contando desde su tiro');
}
ok([0, 1].every(ads => near(Human.spreadOf({ ads: !!ads, vx: 0, vy: 0 }, gun('PISTOL')), 0.1, 1e-9)), 'dispersión de 0,1 apuntando y sin apuntar');
ok(Object.values(WEAPONS.PISTOL.stats).every(s => s.build && s.reload), 'daño a construcciones y recarga en cada rareza');

console.log('Escopeta, cartucho a cartucho');
{
    const m = match(), [p] = m.participants, sg = () => p.inventory.shotgun;
    Human.makeHuman(p); m.alivePlayers = [p]; p.vx = p.vy = 0;
    p.inventory = { rifle: gun('RIFLE'), shotgun: gun('SHOTGUN', 'COMUN', 1), slot3: null, slot4: null, slot5: null };
    p.ammoReserve = { RIFLE: 0, SHOTGUN: 10 }; Human.selectSlot(p, 'shotgun'); now += 2000;
    const pull = () => Human.primary(m, p, { o: [p.x * 8, 1.6, p.y * 8], d: [1, 0, 0] }, now), run = (ms) => { for (let k = 0; k < ms; k += 20) { now += 20; tick(m, p); } };
    pull(); ok(sg().mag === 0 && Human.isReloading(p, 'SHOTGUN'), 'vacía: empieza a recargar');
    run(900); ok(sg().mag === 2 && p.ammoReserve.SHOTGUN === 8, `a los 0,9 s lleva dos cartuchos (${sg().mag})`);
    run(300); pull(); ok(sg().mag === 1, 'un clic la corta y dispara con los que lleva');
    Human.reload(p, now); run(440); Human.selectSlot(p, 'rifle'); run(1000);
    ok(sg().mag === 2 && p.ammoReserve.SHOTGUN === 7, 'cambiando de arma se queda con los metidos');
    Human.selectSlot(p, 'shotgun'); Human.reload(p, now); run(1300); ok(sg().mag === 5 && !Human.isReloading(p, 'SHOTGUN'), 'hasta llenarla');
    // Con el gatillo apretado sin soltar no se corta: la llena antes de volver a disparar
    sg().mag = 0; p.ammoReserve.SHOTGUN = 10; Human.reload(p, now); let early = 0;
    for (let k = 0; k < 2000; k += 20) { now += 20; tick(m, p); pull(); if (sg().mag < Math.floor((k + 20) / 420) - 0.5) early++; }
    ok(!early, 'con el gatillo apretado sigue recargando');
    const b = { inventory: { shotgun: gun('SHOTGUN') }, _ammo: { SHOTGUN: 0 }, ammoReserve: { RIFLE: 0, SHOTGUN: 3 } };
    let n = 0; for (b._ammo.SHOTGUN_r = 1; b._ammo.SHOTGUN_r; n++) LongGun.load(b, b.inventory.shotgun, now);
    ok(n === 3 && b._ammo.SHOTGUN === 3 && b.ammoReserve.SHOTGUN === 0, 'bots: también de uno en uno');
}

console.log('En red');
{
    const m = match([1, 2, GUEST_ID]);
    const ends = [{}, {}];
    const link = (i) => ({ onMessage: (f) => { ends[i].f = f; }, onClose() { }, close() { }, bufferedAmount: 0, send: (o) => { const s = JSON.stringify(o); ends[1 - i].f?.(JSON.parse(s)); } });
    const host = new HostSession(link(0)), guest = new GuestSession(link(1));
    guest.pong = () => { };
    host.begin(m);
    const p = host.gp, me = () => guest.me;
    Object.assign(p, { inBus: false, isFlying: false });
    give(m, p, gun('RIFLE', 'COMUN', 7)); give(m, p, gun('RIFLE', 'EPICO', 21)); give(m, p, item('MEDKIT', 1)); give(m, p, gun('PISTOL', 'COMUN', 2));
    host.tick(true);
    ok(me().inventory.rifle.mag === 7 && me().inventory.shotgun.mag === 21 && me().inventory.slot4.type === 'PISTOL', 'el invitado ve sus huecos y las balas de cada arma');
    Human.setSlotWant(me(), ['pistol', '', '', '', 'heal']); host.tick(true);
    ok([p, me()].every(q => q.inventory[Human.slotAt(q, 0)]?.type === 'PISTOL' && q.inventory[Human.slotAt(q, 4)]?.key === 'MEDKIT') && String(me().slotWant) === 'pistol,,,,heal', 'el invitado reserva huecos y se colocan en los dos lados');
    // Bruma de bolsillo: la usa el invitado, la gasta el anfitrión y a los dos lados les queda lo mismo
    p.inventory.slot5 = { key: 'CLOAK', count: 5 }; host.tick(true);
    Human.selectSlot(p, 'slot5'); me().held = 'slot5'; now += 1000;
    Human.primary(guest.match, me(), { o: [p.x * 8, 1.6, p.y * 8], d: [1, 0, 0] }, now); host.tick(true);
    ok(me().inventory.slot5?.count === 4 && Cloak.left(p) > 9000 && Math.abs(Cloak.left(me()) - Cloak.left(p)) < 200, 'el invitado se hace invisible');
    p.lastShotTime = now += 100; host.tick(true); ok(!Cloak.left(me()), 'y al disparar se le ve en los dos lados');
    p.inventory.slot5 = null;
    const before = m.floorLoot.length;
    Human.toBot(m, p);
    ok(!p.isHuman && p.inventory.rifle.rarity === 'EPICO' && p._ammo.RIFLE === 21 && !p.inventory.shotgun && p.inventory.slot3.key === 'MEDKIT', 'si se va, la IA recibe cada cosa en su hueco');
    ok(m.floorLoot.length === before + 2, 'y lo que no le cabe cae al suelo');
    p._ammo.RIFLE = 4;
    Human.toHuman(p);
    ok(p.isHuman && Loot.magOf(p, p.inventory.rifle) === 4, 'si vuelve, sigue con las balas que quedaban');
    guest.stopLoops();
}
console.log(bad ? `ARMAS MAL: ${bad}` : 'ARMAS OK');
process.exit(bad ? 1 : 0);
