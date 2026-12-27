// Movimiento del cuerpo por encima de las animaciones (Skins3D.js): con solo clips de correr hacia delante, los
// personajes patinaban al ir de lado o hacia atrás, giraban como una peana y el torso no seguía la mirada.
//  - Las caderas giran hacia donde se avanza (hacia atrás, la carrera va al revés) y el pecho sigue al frente.
//  - Parado, los pies se quedan donde están hasta que el giro es grande; entonces da unos pasos.
//  - Se inclina al arrancar, frenar y tomar curvas; al caer flexiona las piernas según la altura.
//  - El torso y la cabeza siguen la mirada; acusa los disparos que recibe y el retroceso de los suyos.
//  - Los pies se apoyan en cuestas, rampas y escaleras (de cerca).
// Se usa desde Viewer3D.updateSkins: restore -> (estado) -> stepMotion -> animación -> poseMotion -> plantFeet.
import * as THREE from 'three';
import { limbTo, STRIDE, STEPS } from './Skins3D.js';
import { GUNS } from './Weapons3D.js';

const V = THREE.Vector3, Q = THREE.Quaternion;
const LOCO = new Set(['walk', 'jog', 'sprint', 'crouchWalk']);
const CHAIN = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head'];
const LEGS = ['thigh_l', 'calf_l', 'foot_l', 'thigh_r', 'calf_r', 'foot_r'];
const wrap = (x) => Math.atan2(Math.sin(x), Math.cos(x));
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const damp = (k, dt) => 1 - Math.exp(-k * dt);
const UP = new V(0, 1, 0);

// Cadencia de una persona a esa velocidad (m/s): a más pasos que los del clip, zancadas más cortas (warp) para no
// patinar. Los clips dan pocos pasos y muy largos, que a la velocidad del juego parecían a cámara lenta.
const CADENCE = {
    walk: (v) => clamp(1.2 + v * 0.55, 1.2, 2.5), jog: (v) => clamp(2.35 + v * 0.115, 2.5, 3.3),
    sprint: (v) => clamp(2.3 + v * 0.2, 3.4, 4.5), crouchWalk: (v) => clamp(1.1 + v * 0.55, 1.2, 3.3),
};
export function gait(loco, v) {
    const speed = CADENCE[loco](v) / STEPS[loco];
    return { loco, speed, warp: clamp(v / (STRIDE[loco] * speed), 0.35, 1.5) };
}

// La animación no reescribe un hueso que no cambia: lo que se le suma aquí hay que quitarlo antes de la siguiente
export function restore(a) {
    const s = a.mo && a.mo.saved;
    if (!s) return;
    for (const [b, q] of s) b.quaternion.copy(q);
    s.length = 0;
}

const fresh = (a) => ({ sk: a.sk, saved: [], hip: 0, legYaw: a.heading, still: 0, turning: false, back: false, vx: 0, vz: 0, ax: 0, az: 0, vy: 0, y: null, look: 0, air: false, landAt: 0, land: 0, hitAt: 0, hitDir: 0, total: null });

// Antes de animar. vel: lo que se ha movido en este paso (m/s, mundo). Cambia st: sentido de la carrera y pasos al girar
export function stepMotion(a, p, st, vel, dt, now) {
    let m = a.mo;
    if (!m || m.sk !== a.sk) m = a.mo = fresh(a);
    const g = a.group, yaw = g.rotation.y, sn = Math.sin(yaw), cs = Math.cos(yaw), k = damp(12, dt);
    const px = m.vx, pz = m.vz;
    m.vx += (vel.x - m.vx) * k; m.vz += (vel.z - m.vz) * k;
    const sp = Math.hypot(m.vx, m.vz);
    const free = !st.tilt && !st.air && p.carrying == null && !p.isKnocked;
    // Aceleración en los ejes del cuerpo (x: a su izquierda, z: al frente)
    const wx = (m.vx - px) / dt, wz = (m.vz - pz) / dt, ka = damp(9, dt);
    m.ax += (clamp(wx * cs - wz * sn, -40, 40) - m.ax) * ka;
    m.az += (clamp(wx * sn + wz * cs, -40, 40) - m.az) * ka;

    // Salto y caída, por lo que se ve subir y bajar (así vale para bots, jugadores y online)
    const y = g.position.y, air = !!(p.airborne || p.isShockwaving);
    if (m.y != null) m.vy = air ? m.vy + (clamp((y - m.y) / dt, -40, 40) - m.vy) * damp(25, dt) : m.vy;
    m.y = y;
    if (m.air && !air && free && now - (m.airAt || 0) > 180) { m.landAt = now; m.land = clamp(-m.vy / 16, 0.22, 1); }
    if (air && !m.air) { m.airAt = now; m.vy = 0; }
    if (!air) m.vy = 0;
    m.air = air;
    if (air && st.loco === 'air' && now - m.airAt < 620 && (m.vy > 0.5 || m.jump)) { st.loco = 'jump'; m.jump = true; }
    else if (!air) m.jump = false;

    // Daño recibido
    const total = (p.hp || 0) + (p.shield || 0);
    if (m.total != null && total < m.total - 0.5 && !(now - (p.lastStormDamageTime || 0) < 200)) {
        const e = p.lastAttacker && typeof p.lastAttacker === 'object' ? p.lastAttacker : null;
        m.hitAt = now; m.hitK = clamp((m.total - total) / 60, 0.35, 1);
        m.hitDir = e && typeof e.x === 'number' ? wrap(Math.atan2(e.x - p.x, e.y - p.y) - yaw) : 0;
    }
    m.total = total;

    // Caderas: hacia dónde van las piernas respecto al frente
    const rel = sp > 0.3 ? wrap(Math.atan2(m.vx, m.vz) - yaw) : 0;
    if (!free || p._mantle) { m.hip += (0 - m.hip) * k; m.back = m.turning = false; m.legYaw = yaw + m.hip; m.still = 0; return; }
    if (LOCO.has(st.loco) && sp > 0.3 || st.loco === 'slide') {
        const r = Math.abs(rel);
        if (st.loco === 'slide') m.back = false;
        else if (r > 1.85) m.back = true;
        else if (r < 1.3) m.back = false;
        const want = clamp(m.back ? wrap(rel + Math.PI) : rel, -1.5, 1.5);
        m.hip += (want - m.hip) * k;
        if (m.back) st.speed = -(st.speed || 1);
        m.still = 0; m.turning = false;
    } else if (air) m.back = false;
    else {
        m.still += dt;
        m.hip = clamp(wrap(m.legYaw - yaw), -1.3, 1.3);
        const off = Math.abs(m.hip);
        if (off > 0.95 || (m.still > 0.2 && m.still < 0.5 && off > 0.35)) m.turning = true;
        if (m.turning) {
            m.hip *= Math.exp(-dt * 8);
            if (Math.abs(m.hip) < 0.06) m.turning = false;
            else if (st.loco === 'idle') { st.loco = 'walk'; st.speed = 1.7; if (!st.upper) st.upper = 'idle'; }
            else if (st.loco === 'crouchIdle') { st.loco = 'crouchWalk'; st.speed = 2; if (!st.upper) st.upper = 'crouchIdle'; }
        }
    }
    m.legYaw = yaw + m.hip;
}

const _b = new Q(), _o = new Q(), _n = new Q(), _i = new Q(), _t = new Q(), _y = new Q(), _e = new THREE.Euler();
const keep = (m, b) => m.saved.push([b, b.quaternion.clone()]);
const bump = (t, up, down) => t < 0 || t > up + down ? 0 : t < up ? Math.sin(t / up * Math.PI / 2) : (1 + Math.cos((t - up) / down * Math.PI)) / 2;

// Después de animar y de colocar la raíz: inclinación, caderas, torso y cabeza
export function poseMotion(a, p, st, dt, now) {
    const m = a.mo, sk = a.sk, root = sk.root, B = sk.bones;
    if (!m) return;
    const ground = !m.air && st.loco !== 'slide' && st.loco !== 'climb';
    if (ground) root.quaternion.multiply(_t.setFromEuler(_e.set(clamp(m.az * 0.008, -0.17, 0.15), 0, clamp(-m.ax * 0.008, -0.16, 0.16))));
    m.look += (clamp(a.lookP || 0, -1.1, 1.1) - m.look) * damp(14, dt);

    const land = bump(now - m.landAt, 80, 300) * m.land;
    const hit = m.hitAt ? bump(now - m.hitAt, 45, 240) * m.hitK : 0;
    const shot = now - (p.lastShotTime || 0), kick = shot >= 0 && shot < 260 && a.wpnKind ? bump(shot, 30, 230) * ((GUNS[a.wpnKind] || GUNS.RIFLE).kick.torso) : 0;
    const aim = 0.25 + 0.3 * (a.aimS || 0);
    // (x: + hacia delante, z: + hacia su derecha)
    let tx = -m.look * aim + 0.22 * land - kick - 0.4 * hit * Math.cos(m.hitDir), tz = 0.4 * hit * Math.sin(m.hitDir);
    // Corriendo: echado adelante y los hombros contra las piernas; esprintando, mucho más
    const run = ground && st.loco === 'sprint' ? 1 : ground && st.loco === 'jog' ? 0.35 : 0, calm = 1 - 0.75 * (a.aimS || 0);
    m.run = (m.run || 0) + (run - (m.run || 0)) * damp(9, dt);
    const lean = m.run * 0.2 * calm * (m.back ? -0.3 : Math.max(0, Math.cos(m.hip))), tw = (m.sw || 0) * (0.05 + 0.2 * m.run) * calm * Math.min(1, m.run * 4);
    const head = -m.look * (0.85 - aim) - lean * 0.8 - (st.loco === 'sprint' ? 0.3 * m.run * calm : 0);   // (la vista, al frente)
    if (Math.abs(lean) + Math.abs(tw) < 1e-3 && Math.abs(m.hip) < 1e-3 && Math.abs(tx) + Math.abs(tz) + Math.abs(head) < 1e-3) return;

    // Cadena de la pelvis a la cabeza, en los ejes de la raíz y sin tocar matrices: cada hueso, su giro de más
    tx += lean;
    _b.identity();
    const up = [];
    for (let o = B.pelvis.parent; o && o !== root; o = o.parent) up.push(o);
    for (let i = up.length - 1; i >= 0; i--) _b.multiply(up[i].quaternion);
    _o.copy(_b); _n.copy(_b);          // giro del padre: el de la animación y el nuevo
    let prev = B.pelvis.parent, f = 0;
    for (const name of CHAIN) {
        const b = B[name];
        if (!b) continue;
        const mid = [];
        for (let o = b.parent; o && o !== prev; o = o.parent) mid.push(o);
        for (let i = mid.length - 1; i >= 0; i--) { _o.multiply(mid[i].quaternion); _n.multiply(mid[i].quaternion); }
        if (name.startsWith('spine')) f = Math.min(1, f + 1 / 3);
        else if (name !== 'pelvis') f = 1;
        const h = name === 'neck_01' ? head * 0.4 : name === 'Head' ? head : 0;
        _t.setFromEuler(_e.set(tx * f + h, tw * f * (name === 'neck_01' || name === 'Head' ? 0.2 : 1), tz * f)).multiply(_y.setFromAxisAngle(UP, m.hip * (1 - f)));
        keep(m, b);
        _o.multiply(b.quaternion);     // como estaba
        _t.multiply(_o);               // como tiene que quedar
        b.quaternion.copy(_i.copy(_n).invert()).multiply(_t);
        _n.copy(_t);
        prev = b;
    }
}

const _v = new V(), _nm = new V(), _w = new V();
// Pies en el suelo (con las matrices al día): flexión al caer y apoyo en cuestas y rampas. height(x, z): altura del suelo ahí, en el mundo
// Zancada a la medida de la velocidad (st.warp): los pies, más cerca o más lejos de la cadera sin cambiar su altura;
// menos bote y, esprintando, rodillas más arriba. far: de lejos solo se apunta el paso
const BOUNCE = { jog: [1.21, 0.45], sprint: [1.27, 0.75], walk: [1.3, 1], crouchWalk: [0, 1] };   // [altura media de la cadera, bote que queda]
const FLAT = 0.17;                      // altura del tobillo con el pie apoyado (unidades del muñeco)
export function stridePose(a, st, dt, far) {
    const m = a.mo, sk = a.sk, B = sk.bones, sc = a.group.scale.y;
    if (!m) return;
    const on = !m.air && LOCO.has(st.loco) && st.warp;
    m.warp = (m.warp ?? 1) + ((on ? st.warp : 1) - (m.warp ?? 1)) * damp(14, dt);
    if (!on || far) { m.sw = (m.sw || 0) * Math.exp(-dt * 10); return; }
    const fx = Math.sin(m.legYaw), fz = Math.cos(m.legYaw), hip = B.pelvis.getWorldPosition(new V()), y0 = a.group.position.y;
    const feet = ['l', 'r'].map(s => { const f = B['foot_' + s], w = f.getWorldPosition(new V()); return { s, f, w, z: (w.x - hip.x) * fx + (w.z - hip.z) * fz, q: f.getWorldQuaternion(new Q()) }; });
    m.sw = clamp((feet[0].z - feet[1].z) / (1.15 * sc), -1, 1);
    const up = st.loco === 'sprint' ? 0.22 : 0, [mid, keepB] = BOUNCE[st.loco];
    for (const n of LEGS) keep(m, B[n]);
    if (mid) { sk.root.position.y -= ((hip.y - y0) / sc - mid) * (1 - keepB); sk.root.updateMatrixWorld(true); }
    for (const { s, f, w, z, q } of feet) {
        const d = z * (m.warp - 1), h = (w.y - y0) / sc - FLAT;
        w.x += fx * d; w.z += fz * d;
        if (up && z > 0 && h > 0) w.y += h * up * sc * Math.min(1, z / (0.3 * sc)) * 1.6;
        const knee = B['calf_' + s].getWorldPosition(new V()).sub(B['thigh_' + s].getWorldPosition(_v)); knee.x += fx * 0.25; knee.z += fz * 0.25;
        limbTo(B['thigh_' + s], B['calf_' + s], f, w, knee);
        f.quaternion.copy(f.parent.getWorldQuaternion(_i).invert()).multiply(q);
        f.updateMatrixWorld(true);
    }
}

export function plantFeet(a, st, dt, now, height) {
    const m = a.mo, sk = a.sk, B = sk.bones, g = a.group, sc = g.scale.y;
    if (!m) return;
    let drop = 0.42 * sc * bump(now - m.landAt, 80, 300) * m.land;
    // Pendiente bajo el cuerpo (plano, suavizado: en un escalón no pega tirones)
    const x = g.position.x, z = g.position.z, y = g.position.y, ok = !m.air && st.loco !== 'climb' && st.loco !== 'slide';
    let sx = 0, sz = 0;
    if (ok && height) {
        const D = 0.35, h = [height(x + D, z), height(x - D, z), height(x, z + D), height(x, z - D)];
        if (h.every(v => Math.abs(v - y) < 0.6)) { sx = clamp((h[0] - h[1]) / (2 * D), -1.1, 1.1); sz = clamp((h[2] - h[3]) / (2 * D), -1.1, 1.1); }
    }
    const k = damp(12, dt);
    m.sx = (m.sx || 0) + (sx - (m.sx || 0)) * k; m.sz = (m.sz || 0) + (sz - (m.sz || 0)) * k;
    const feet = [];
    let low = 0;
    for (const s of ['l', 'r']) {
        const f = B['foot_' + s], w = f.getWorldPosition(new V()), d = m.sx * (w.x - x) + m.sz * (w.z - z);
        low = Math.min(low, d);
        feet.push({ s, f, w, d, q: f.getWorldQuaternion(new Q()) });
    }
    drop -= low;
    if (drop < 0.012 && Math.abs(feet[0].d) + Math.abs(feet[1].d) < 0.02) return;
    for (const n of LEGS) keep(m, B[n]);
    sk.root.position.y -= Math.min(drop, 0.55 * sc) / sc;
    g.updateMatrixWorld(true);
    _nm.set(-m.sx, 1, -m.sz).normalize();
    _t.setFromUnitVectors(UP, _nm);
    const fwd = _w.set(Math.sin(m.legYaw), 0, Math.cos(m.legYaw)).clone();
    for (const { s, f, w, d, q } of feet) {
        const knee = B['calf_' + s].getWorldPosition(new V()).sub(B['thigh_' + s].getWorldPosition(_v)).addScaledVector(fwd, 0.12);
        w.y += d;
        limbTo(B['thigh_' + s], B['calf_' + s], f, w, knee);
        q.premultiply(_t);             // la planta, como el suelo
        f.quaternion.copy(f.parent.getWorldQuaternion(_i).invert()).multiply(q);
        f.updateMatrixWorld(true);
    }
}
