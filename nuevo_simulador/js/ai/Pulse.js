// ===================== RITMO HUMANO =====================
// El cerebro actúa 20 veces por segundo, y una persona no. Dos ayudas para que se note:
//  · held: una duda (¿me tapo?, ¿le entro?) se decide una vez y se mantiene un rato. Tirando el dado en cada
//    tick, un "a veces no" acababa siendo "sí" en décimas, y si la respuesta movía al bot, temblaba.
//  · swing: ir a un lado y a otro (strafe, zigzag) sin compás: unos pasos largos, otros cortos y, de vez en
//    cuando, repite lado. Con un reloj fijo cualquiera le cogía el ritmo.
//
// Estado: p._pl = { [clave]: { v, u } } (solo números y sí/no: va en el guardado de la partida)
const rnd = Math.random;
const slot = (p) => p._pl || (p._pl = {});

export function held(p, key, prob, ms, now) {
    const S = slot(p), k = S[key];
    if (k && now < k.u) return k.v;
    const v = rnd() < prob;
    S[key] = { v, u: now + ms * (0.7 + rnd() * 0.6) };
    return v;
}
// -1 o 1; de media cambia cada `ms`. jolt: 0..1, probabilidad de cambiar ya (le acaban de dar)
export function swing(p, key, ms, now, jolt = 0) {
    const S = slot(p), k = S[key], hit = p.lastDamageTime || 0;
    if (k && now < k.u && !(jolt && hit > k.t && now - hit < 200 && rnd() < jolt)) { if (hit > k.t) k.t = hit; return k.v; }
    const v = !k || now - k.u > 1500 ? (rnd() < 0.5 ? -1 : 1) : rnd() < 0.82 ? -k.v : k.v;
    S[key] = { v, u: now + ms * (0.45 + rnd() * rnd() * 1.9 + rnd() * 0.3), t: now };
    return v;
}
