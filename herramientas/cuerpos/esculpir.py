# Esculpe los 7 cuerpos base y la ropa del reparto (modelos originales, hechos con volúmenes que se funden).
#   blender -b --factory-startup -P herramientas/cuerpos/esculpir.py -- <carpeta de salida> [solo estos ids…]
# Salida: nuevo_simulador/models/personajes/reparto/<id>.bin  (los lee js/Bodies3D.js)
#   7 cuerpos (CUERPOS) y un traje por personaje (REPARTO), hecho a medida de su cuerpo.
# Todo va en metros sobre la pose de reposo del maniquí: brazos en cruz, mirando a +Z, arriba +Y.
import bpy, sys, os, json, math, time
import numpy as np
import openvdb as vdb
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from formas import *
from reparto import CUERPOS, REPARTO, pelo

OUT = sys.argv[sys.argv.index('--') + 1]
ONLY = sys.argv[sys.argv.index('--') + 2:]
os.makedirs(OUT, exist_ok=True)

# ---------- Esqueleto (los dos maniquíes: solo cambia el largo de los brazos) ----------
ARM = {'m': (0.192, 0.466, 0.739), 'f': (0.152, 0.373, 0.645)}
BONES = ['pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'Head'] + [b + s for s in ('_l', '_r') for b in
    ['clavicle', 'upperarm', 'lowerarm', 'hand', 'thigh', 'calf', 'foot', 'ball'] + [f'{f}_0{i}' for f in ('index', 'middle', 'ring', 'pinky', 'thumb') for i in (1, 2, 3)]]
BI = {b: i for i, b in enumerate(BONES)}
# Dedos: distancia a la muñeca de cada articulación (x, y, z) y grosor
FING = {'index': ([(.120, 1.439, -.035), (.160, 1.439, -.035), (.195, 1.439, -.035), (.222, 1.437, -.035)], .0112),
        'middle': ([(.121, 1.441, -.060), (.164, 1.441, -.062), (.198, 1.441, -.064), (.228, 1.439, -.065)], .0115),
        'ring': ([(.119, 1.441, -.083), (.158, 1.441, -.084), (.189, 1.441, -.085), (.217, 1.439, -.086)], .0108),
        'pinky': ([(.108, 1.439, -.106), (.148, 1.439, -.109), (.175, 1.439, -.111), (.198, 1.437, -.112)], .0096),
        'thumb': ([(.027, 1.418, -.032), (.061, 1.399, -.014), (.100, 1.377, .006), (.126, 1.362, .018)], .0135)}
HC, HS = 1.56, 1.2     # la cabeza se esculpe a tamaño natural y crece desde aquí (como las piezas de Outfit3D.js)


# ---------- Cuerpo ----------
# Tronco: [y, radio x, radio z, centro z]
TM = [[.80, .10, .085, -.006], [.86, .128, .108, -.006], [.93, .139, .112, -.004], [1.02, .128, .102, .010], [1.12, .125, .100, .014], [1.2, .143, .110, .006], [1.3, .163, .130, -.010], [1.38, .165, .130, -.016], [1.44, .140, .108, -.028], [1.5, .078, .070, -.036], [1.54, .056, .057, -.034]]
TF = [[.80, .10, .085, -.008], [.86, .132, .110, -.010], [.93, .141, .112, -.008], [1.02, .124, .096, .010], [1.12, .108, .088, .018], [1.2, .112, .092, .020], [1.3, .126, .108, .010], [1.38, .127, .108, -.002], [1.44, .112, .094, -.022], [1.5, .070, .064, -.032], [1.54, .048, .050, -.032]]
LEG = [[.04, .037, .046, -.036], [.10, .037, .046, -.036], [.16, .040, .049, -.036], [.3, .053, .064, -.034], [.38, .056, .068, -.032], [.47, .049, .058, -.012], [.53, .052, .060, .0], [.6, .055, .064, .002], [.7, .067, .078, .002], [.82, .077, .091, .0], [.9, .078, .096, -.002], [.98, .06, .08, .0]]
ARMR = [[-.12, .040, .044], [0, .052, .054], [.13, .054, .056], [.26, .053, .055], [.42, .044, .047], [.5, .043, .047], [.6, .048, .050], [.72, .042, .044], [.88, .030, .034], [1, .025, .033], [1.08, .023, .035]]


class Cuerpo:
    def __init__(s, d):
        s.d = d; s.f = d['sexo'] == 'f'; s.sh, s.el, s.wr = ARM[d['sexo']]
        g = d.get
        s.T = np.array(TF if s.f else TM, float); y = s.T[:, 0]
        # (hombros, cintura y cadera de cada constitución)
        kx = np.interp(y, [.85, .95, 1.1, 1.22, 1.38, 1.5], [g('cadera', 1), g('cadera', 1), g('cintura', 1), (g('cintura', 1) + g('pecho', 1)) / 2, g('pecho', 1), 1])
        kz = np.interp(y, [.85, .95, 1.1, 1.22, 1.38, 1.5], [g('cadera', 1), g('cadera', 1), g('fondo', g('cintura', 1)), g('fondo', 1), g('pecho', 1), 1])
        s.T[:, 1] *= kx; s.T[:, 2] *= kz
        s.L = np.array(LEG, float); s.L[:, 1:3] *= np.interp(s.L[:, 0], [.3, .6, .9], [g('gemelo', 1), (g('gemelo', 1) + g('muslo', 1)) / 2, g('muslo', 1)])[:, None]
        s.L[:2, 1:3] = LEG[0][1:3]
        s.A = np.array(ARMR, float); s.A[:, 1:] *= np.interp(s.A[:, 0], [0, .3, .7, 1], [g('brazo', 1)] * 3 + [1])[:, None] * (.93 if s.f else 1)

    # Tronco + cadera. e: cuánto engorda (la ropa)
    def torso(s, G, e=0, k=.035, musc=1.0):
        d = s.d; g = d.get
        t = loft_y(G, s.T, e)
        t = smax(t, G.y - 1.545 - e * .3, .01)
        for q in (1, -1):
            t = smin(t, ell(G, (q * .068, .90, -.066), (.074 * g('cadera', 1) + e, .082 + e, .062 * g('gluteo', 1) + e)), k)
            # trapecio, deltoides
            t = smin(t, rcone(G, (q * .025, 1.525, -.045), (q * (s.sh - .01), 1.468, -.064), .030 + e, .036 * g('brazo', 1) + e), k)
            if s.f: t = smin(t, ell(G, (q * .060, 1.325, .088), (.056 * g('busto', 1) + e, .054 * g('busto', 1) + e, .042 * g('busto', 1) + e)), .032)
            else: t = smin(t, ell(G, (q * .072 * g('pecho', 1), 1.355, .078), (.074 + e, .052 + e, .040 * g('pecho', 1) + e)), .03)
            # dorsal
            t = smin(t, ell(G, (q * .105 * g('pecho', 1), 1.29, -.055), (.05 + e, .095 + e, .06 + e)), .04)
        if g('barriga'): t = smin(t, ell(G, (0, 1.115, .045), (.125 + e, .115 + e, .085 * g('barriga') + e)), .06)
        return t

    def arm(s, G, q, e=0):   # brazo entero, hasta la muñeca
        r = s.A.copy(); r[:, 0] = s.sh + (s.wr - s.sh) * r[:, 0]
        t = loft_x(G, r, q, 1.441, -.066, e)
        b = s.d.get('brazo', 1) * (.93 if s.f else 1)
        t = smin(t, ell(G, (q * (s.sh + .022), 1.446, -.066), (.075 * b + e, .061 * b + e, .063 * b + e)), .03)
        m = (s.sh + s.el) / 2
        t = smin(t, ell(G, (q * (m + .02), 1.455, -.052), (.075 + e, .045 * b + e, .042 * b + e)), .02)       # bíceps
        t = smin(t, ell(G, (q * (m - .01), 1.428, -.078), (.08 + e, .045 * b + e, .044 * b + e)), .02)       # tríceps
        return smax(t, np.abs(G.x) - (s.wr + .02), .006)

    def leg(s, G, q, e=0, k=.03):
        t = loft_y(G, s.L, e, q * .0895)
        return smax(t, G.y - .97 - e, .03)

    def hand(s, G, q, e=0):
        w = s.wr; P = lambda p: (q * (w + p[0]), p[1], p[2]); g = 1.0 if s.f else 1.1
        t = box(G, P((.066, 1.441, -.068)), (.050, .0125 * g, .036), .0125, e)
        t = smin(t, rcone(G, P((-.03, 1.441, -.066)), P((.03, 1.441, -.066)), .026 * g + e, .023 * g + e), .025)
        t = smin(t, ell(G, P((.05, 1.427, -.040)), (.036 + e, .017 + e, .018 + e)), .015)      # base del pulgar
        for n, (pts, r) in FING.items():
            r = r * g; f = None
            for i in range(3):
                a = r * (1 - .1 * i); c = rcone(G, P(pts[i]), P(pts[i + 1]), a + e, a * .9 + e)
                f = c if f is None else smin(f, c, .004)
            f = smin(f, ell(G, P(pts[0]), (r * 1.15 + e, r * 1.12 + e, r * 1.05 + e)), .006)    # nudillo
            t = smin(t, f, .010 if n == 'thumb' else .006)
        return t

    def neck(s, G, e=0):
        r = .053 * s.d.get('cuello', 1) * (.86 if s.f else 1)
        t = rcone(G, (0, 1.44, -.036), (0, 1.62, -.018), r * 1.12 + e, r + e)
        for q in (1, -1): t = smin(t, rcone(G, (q * .012, 1.49, .012), (q * .05, 1.63, -.02), .0095 + e, .014 + e), .012)
        return t


# Cabeza a tamaño natural. Devuelve piel, ojos, pestañas, cejas y labios (para pintarlos)
def cabeza(G, d):
    g = d.get; J = g('mandibula', 1); f = d['sexo'] == 'f'
    t = ell(G, (0, 1.738, -.014), (.082, .090, .099))
    t = smin(t, ell(G, (0, 1.664, .016), (.070 * g('cara', 1), .084, .076)), .04)
    y0 = 1.578 - g('barbilla', 0)
    for q in (1, -1):
        t = smin(t, rcone(G, (q * .049 * J, 1.620, .0), (q * .012, y0 + .004, .062), .024, .018), .03)
        t = smin(t, ell(G, (q * .045, 1.637, .056), (.025 * g('moflete', 1), .021, .021)), .025)
        t = smin(t, ell(G, (q * .036, 1.613, .043), (.024 * g('moflete', 1), .027, .025)), .03)
        t = smin(t, rcone(G, (q * .010, 1.694, .086), (q * .056, 1.692, .062), .0078 * g('frente', 1), .0085), .022)
        t = smax(t, -ell(G, (q * .036, 1.665, .100), (.027, .0175, .020)), .012)
    t = smin(t, ell(G, (0, y0, .071), (.020 * g('menton', 1), .016, .016)), .018)
    # nariz
    n = g('nariz', 1); nl = g('narizl', 1)
    t = smin(t, rcone(G, (0, 1.684, .083), (0, 1.644, .096 + .008 * nl), .0072 * n, .0084 * n), .014)
    t = smin(t, ell(G, (0, 1.6375, .099 + .009 * nl), (.0108 * n, .0092, .0100)), .010)
    for q in (1, -1):
        t = smin(t, ell(G, (q * .0112 * n, 1.6345, .095 + .003 * nl), (.0066 * n, .0060, .0082)), .007)
        t = smax(t, -ell(G, (q * .0058 * n, 1.6285, .1005 + .006 * nl), (.0032, .003, .0045)), .003)
    # boca
    L = g('labios', 1)
    t = smin(t, ell(G, (0, 1.606, .068), (.036, .026, .025)), .022)
    lip = None
    for q in (1, -1):
        a = smin(rcone(G, (q * .0045, 1.6105, .0935), (q * .0150, 1.6090, .0890), .0050 * L, .0044 * L), rcone(G, (q * .0150, 1.6090, .0890), (q * .0265, 1.6075, .0785), .0044 * L, .0018), .003)
        b = smin(rcone(G, (0, 1.5975, .0920), (q * .0130, 1.5990, .0885), .0064 * L, .0056 * L), rcone(G, (q * .0130, 1.5990, .0885), (q * .0250, 1.6060, .0790), .0056 * L, .0018), .003)
        lip = a if lip is None else np.minimum(lip, a); lip = np.minimum(lip, b)
    t = smin(t, lip, .005)
    for q in (1, -1): t = smax(t, -smin(rcone(G, (0, 1.6040, .0990), (q * .0130, 1.6045, .0945), .0014, .0013), rcone(G, (q * .0130, 1.6045, .0945), (q * .0225, 1.6062, .0862), .0013, .0010), .001), .0035)
    # orejas
    for q in (1, -1):
        o = ell(G, (q * .083, 1.660, -.014), (.0085, .0255, .017), (0, q * .35, q * -.1))
        o = smax(o, -ell(G, (q * .0915, 1.663, -.008), (.0065, .017, .0095), (0, q * .35, 0)), .004)
        o = smin(o, ell(G, (q * .0845, 1.655, -.001), (.004, .006, .004)), .004)
        t = smin(t, o, .006)
    # párpados alrededor del ojo
    es = g('ojos', 1) * 1.05; ojos = pest = ceja = None
    for q in (1, -1):
        c = (q * .0345, 1.6635, .0590); ax = q * G.x; R = .0262
        ox = (ax - .0355) / (.0205 * es); oy = (G.y - 1.6635 - (ax - .0355) * g('rasgado', .10)) / (.0148 * es)
        up = np.where(oy > 0, 1.0, .82); op = (np.sqrt(ox * ox + (oy / up) ** 2 + ox ** 4 * .25) - 1) * .0145
        lid = smax(sph(G, c, R + .0026), -np.where(G.z > .05, op, 1), .002)
        t = smin(smax(t, -np.where(G.z > .055, np.maximum(op, sph(G, c, R + .012)), 1), .002), lid, .005)
        o = sph(G, c, R); ojos = o if ojos is None else np.minimum(ojos, o)
        # pestañas: el borde del párpado de arriba, que se alarga hacia fuera
        p = np.maximum(np.maximum(np.abs(sph(G, c, R + .0034)) - .0014, np.abs(op) - (.0017 if f else .0011)), -(oy * .0145 - .0016 + .003 * ox * 0))
        if f: p = np.minimum(p, np.where(G.z > .04, rcone(G, (q * (.0355 + .0185 * es), 1.6660, .0715), (q * (.0355 + .0235 * es), 1.6705, .0675), .0018, .0010), 1))
        pest = p if pest is None else np.minimum(pest, p)
        w = g('ceja', 1); a = g('arco', .004)
        c = smin(rcone(G, (q * .0160, 1.6985, .0935), (q * .038, 1.7005 + a, .0865), .0033 * w, .0035 * w), rcone(G, (q * .038, 1.7005 + a, .0865), (q * .0600, 1.6905, .0670), .0035 * w, .0012), .003)
        ceja = c if ceja is None else np.minimum(ceja, c)
    return t, ojos, pest, ceja, lip


# ---------- De volumen a malla ----------
def malla(d, G, tris, sym=False):
    g = vdb.FloatGrid(background=1.0); g.copyFromArray(np.clip(d, -.05, .05).astype(np.float32))
    P, T, Q = g.convertToPolygons(isovalue=0.0, adaptivity=0.0)
    if len(P) == 0: return None
    P = np.asarray(P, float) * G.h + G.lo
    T, Q = np.asarray(T, np.int32).reshape(-1, 3), np.asarray(Q, np.int32).reshape(-1, 4)
    F = np.concatenate([T, Q[:, [0, 1, 2]], Q[:, [0, 2, 3]]])
    me = bpy.data.meshes.new('m'); me.vertices.add(len(P)); me.vertices.foreach_set('co', P.ravel().astype(np.float32))
    me.loops.add(F.size); me.loops.foreach_set('vertex_index', F.ravel()); me.polygons.add(len(F)); me.polygons.foreach_set('loop_start', np.arange(0, F.size, 3, dtype=np.int32)); me.update(calc_edges=True)
    ob = bpy.data.objects.new('m', me); bpy.context.collection.objects.link(ob)
    n = len(T) + 2 * len(Q)
    m = ob.modifiers.new('d', 'DECIMATE'); m.ratio = min(1, tris / n); m.use_collapse_triangulate = True
    ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()); em = ev.to_mesh(); em.calc_loop_triangles()
    V = np.empty(len(em.vertices) * 3); em.vertices.foreach_get('co', V); V = V.reshape(-1, 3)
    I = np.empty(len(em.loop_triangles) * 3, np.int32); em.loop_triangles.foreach_get('vertices', I)
    I = I.reshape(-1, 3)
    ev.to_mesh_clear(); bpy.data.objects.remove(ob); bpy.data.meshes.remove(me)
    used, inv = np.unique(I, return_inverse=True); V = V[used]; I = inv.reshape(-1, 3)
    N = normales(d, G, V)
    # (la cara hacia fuera, según el volumen)
    fn = np.cross(V[I[:, 1]] - V[I[:, 0]], V[I[:, 2]] - V[I[:, 0]])
    bad = (fn * N[I].sum(1)).sum(1) < 0
    I[bad] = I[bad][:, ::-1]
    return V, N, I


class Pieza:   # un trozo de malla con su zona, su peso y su sombra
    def __init__(s): s.V, s.N, s.I, s.Z, s.W, s.K, s.n, s.fields, s.hd = [], [], [], [], [], [], 0, [], []
    # zone: número o función de los vértices; peso: función V -> lista de {hueso: peso array}
    def add(s, d, G, tris, zone, peso, head=False, tint=None):
        s.fields.append((d.astype(np.float32), G, head))
        m = malla(d, G, tris)
        if m is None: return
        V, N, I = m
        s.K.append(np.zeros(len(V)) if tint is None else tint(V))
        s.Z.append(np.full(len(V), zone) if np.isscalar(zone) else zone(V)); W = peso(V)
        s.hd.append(np.full(len(V), head)); s.V.append(V); s.N.append(N); s.I.append(I + s.n); s.n += len(V); s.W.append(W)
    def save(s, name, extra, otros=()):
        V, N, I, Z, K, hd = np.concatenate(s.V), np.concatenate(s.N), np.concatenate(s.I), np.concatenate(s.Z), np.concatenate(s.K), np.concatenate(s.hd)
        W = np.concatenate(s.W)
        # Luz que llega a cada punto: cuánto hueco hay delante de él
        ao = np.ones(len(V)); real = np.where(hd[:, None], np.array([0, HC, 0]) + (V - [0, HC, 0]) * HS, V)
        for t, w in ((.006, .22), (.014, .24), (.03, .24), (.06, .22)):
            q = real + N * t; m = np.full(len(V), t)
            for d, G, h in s.fields + list(otros): m = np.minimum(m, muestra(d, G, (np.array([0, HC, 0]) + (q - [0, HC, 0]) / HS) if h else q) * (HS if h else 1))
            ao -= w * np.clip(1 - m / t, 0, 1)
        # La cabeza crece (con el cuello de transición)
        y = V[:, 1]; hk = np.clip((y - 1.50) / .06, 0, 1); hk = hk * hk * (3 - 2 * hk); hk = np.where(hd, 1.0, 0) if not extra.get('cuello') else np.where(hd, hk, 0)
        C = np.array([0, HC, 0]); V = V + (C + (V - C) * HS - V) * hk[:, None]
        top = np.argsort(-W, 1)[:, :4]; w4 = np.take_along_axis(W, top, 1); w4 /= w4.sum(1, keepdims=True)
        head = json.dumps({'v': len(V), 'i': int(I.size), 'bones': BONES, **extra}).encode(); head += b' ' * (-len(head) % 4)
        with open(os.path.join(OUT, name + '.bin'), 'wb') as f:
            f.write(np.uint32(len(head)).tobytes()); f.write(head)
            f.write(np.round(V / 2.4 * 32767).astype('<i2').tobytes()); f.write(I.astype('<u2').tobytes())
            f.write(np.round(N * 127).astype('i1').tobytes()); f.write(top.astype('u1').tobytes()); f.write(np.round(w4 * 255).astype('u1').tobytes())
            f.write(Z.astype('u1').tobytes()); f.write(np.round(np.clip(ao, 0, 1) * 255).astype('u1').tobytes()); f.write(np.round(np.clip(K, 0, 1) * 255).astype('u1').tobytes())
        assert len(V) < 65536
        print(f'== {name}: {len(I)} triángulos, {len(V)} vértices', flush=True)


# ---------- Pesos ----------
def pesos(V, *lst):
    W = np.zeros((len(V), len(BONES)))
    for b, w in lst: W[:, BI[b]] += w
    return W
def w_tronco(V):
    y = V[:, 1]; a, b, c = ss(.98, 1.10, y), ss(1.12, 1.23, y), ss(1.25, 1.36, y)
    return pesos(V, ('pelvis', 1 - a), ('spine_01', a * (1 - b)), ('spine_02', a * b * (1 - c)), ('spine_03', a * b * c))
def w_top(B):
    def f(V):
        W = w_tronco(V); ax, y = np.abs(V[:, 0]), V[:, 1]
        for q, n in ((1, '_l'), (-1, '_r')):
            on = (V[:, 0] * q > 0)
            up = ss(1.30, 1.42, y)
            cl = ss(B.sh - .10, B.sh - .02, ax) * np.maximum(up, ss(B.sh - .01, B.sh + .03, ax)) * on    # tronco -> hombro
            ua = ss(B.sh - .055, B.sh + .045, ax); la = ss(B.el - .05, B.el + .05, ax); ha = ss(B.wr - .03, B.wr + .02, ax)
            W *= (1 - cl)[:, None]
            W += pesos(V, ('clavicle' + n, cl * (1 - ua)), ('upperarm' + n, cl * ua * (1 - la)), ('lowerarm' + n, cl * ua * la * (1 - ha)), ('hand' + n, cl * ua * la * ha))
        return W
    return f
def w_pierna(V):
    y = V[:, 1]; W = np.zeros((len(V), len(BONES)))
    up = ss(.80, .86, y); side = (V[:, 0] > 0) * (1 - up) + ss(-.035, .035, V[:, 0]) * up; leg = 1 - ss(.80, .985, y) ; leg = np.where(np.abs(V[:, 0]) < .1, leg, leg)
    for q, n in ((side, '_l'), (1 - side, '_r')):
        c = 1 - ss(.475, .585, y); f = 1 - ss(.075, .15, y); b = ss(.085, .135, V[:, 2]) * f
        W += pesos(V, ('thigh' + n, q * leg * (1 - c)), ('calf' + n, q * leg * c * (1 - f)), ('foot' + n, q * leg * c * f * (1 - b)), ('ball' + n, q * leg * c * f * b))
    a = ss(.98, 1.10, y); W[:, BI['pelvis']] += (1 - leg) * (1 - a); W[:, BI['spine_01']] += (1 - leg) * a
    return W
def w_cabeza(V):
    y = V[:, 1]; h = ss(1.535, 1.60, y); n = ss(1.455, 1.515, y)
    return pesos(V, ('spine_03', 1 - n), ('neck_01', n * (1 - h)), ('Head', n * h))
def w_mano(B):
    def f(V):
        W = np.zeros((len(V), len(BONES)))
        for q, n in ((1, '_l'), (-1, '_r')):
            on = V[:, 0] * q > 0
            if not on.any(): continue
            P = V[on] * [q, 1, 1]; ds, ks = [], []
            base = np.array([B.wr, 0, 0]); lst = []
            for fn, (pts, r) in FING.items():
                for i in range(3):
                    a, b = np.array(pts[i]) + base, np.array(pts[i + 1]) + base
                    u = np.clip(((P - a) @ (b - a)) / ((b - a) @ (b - a)), 0, 1); ds.append(np.linalg.norm(P - a - u[:, None] * (b - a), axis=1) - r); lst.append(fn + '_0' + str(i + 1))
            D = np.array(ds).T; dmin = D.min(1); w = np.exp(-(D - dmin[:, None]) / .0022); w /= w.sum(1, keepdims=True)
            # palma: lo que queda por detrás de los nudillos (el pulgar nace antes)
            th = np.array([l.startswith('thumb') for l in lst]); near = D[:, th].min(1) < D[:, ~th].min(1)
            k = np.where(near, ss(.030, .055, P[:, 0] - B.wr) * ss(.012, .0, D[:, th].min(1)), ss(.100, .124, P[:, 0] - B.wr + (P[:, 2] + .06) * -.12))
            la = 1 - ss(B.wr - .03, B.wr + .02, P[:, 0])
            w0 = np.zeros((len(P), len(BONES)))
            for j, l in enumerate(lst): w0[:, BI[l + n]] += w[:, j] * k
            w0[:, BI['hand' + n]] += 1 - k
            w0 *= (1 - la)[:, None]; w0[:, BI['lowerarm' + n]] += la
            W[on] = w0
        return W
    return f


# ---------- Zonas (js/Bodies3D.js las pinta) ----------
PIEL, CARA, OJO, PESTANA, CEJA, TOP, REM, PANT, BOTA, SUELA, GUANTE, EQUIPO, CUERO, PELO, PELO2, CORDON, EXTRA = range(17)


def cuerpo_base(name, d):
    B = Cuerpo(d); s = Pieza(); t0 = time.time()
    # cabeza y cuello
    G = Grid((-.105, 1.43, -.125), (.105, 1.845, .125), .0017)
    piel, ojos, pest, ceja, lip = cabeza(G, d)
    piel = smin(piel, B.neck(G), .022); piel = smax(piel, 1.445 - G.y, .004)
    s.add(piel, G, 7000, CARA, w_cabeza, True, tint=lambda V: np.clip(1 - (muestra(lip, G, V) + .0002) / .0016, 0, 1))
    s.add(ojos, G, 500, OJO, w_cabeza, True)
    G2 = Grid((-.075, 1.64, .04), (.075, 1.71, .115), .0008)
    _, _, pest, ceja, _ = cabeza(G2, d)
    s.add(pest, G2, 700, PESTANA, w_cabeza, True); s.add(ceja, G2, 420, CEJA, w_cabeza, True)
    # tronco (con los brazos) y piernas, por si un traje los deja ver
    G = Grid((-B.wr - .03, .80, -.2), (B.wr + .03, 1.55, .2), .0042)
    t = B.torso(G)
    for q in (1, -1): t = smin(t, B.arm(G, q), .035)
    for q in (1, -1): t = smin(t, B.leg(G, q), .03)
    s.add(smax(t, .84 - G.y, .004), G, 5200, PIEL, w_top(B))
    for q in (1, -1):
        G = Grid((min(q * .0, q * .2), .02, -.16), (max(q * .0, q * .2), .86, .2), .0042)
        s.add(B.leg(G, q), G, 1300, PIEL, w_pierna)
        G = Grid((min(q * (B.wr - .05), q * (B.wr + .245)), 1.34, -.135), (max(q * (B.wr - .05), q * (B.wr + .245)), 1.485, .045), .0019)
        s.add(smax(B.hand(G, q), (B.wr - .035) - G.x * q, .003), G, 2300, PIEL, w_mano(B))
    s.save(name, {'cuello': 1, 'sexo': d['sexo']})
    print('   ', round(time.time() - t0, 1), 's')


def traje(name, c):
    d = CUERPOS[c['cuerpo']]; B = Cuerpo(d); s = Pieza(); t0 = time.time(); rng = zlib_seed(name)
    slv, glv = c['manga'] * B.wr / .739, min(c['guante'] * B.wr / .739, B.wr - .02); bt = c['bota']
    # ---- Prenda de arriba ----
    G = Grid((-min(slv + .03, B.wr + .03), .965, -.235), (min(slv + .03, B.wr + .03), 1.60, .235), .0036)
    ax = np.abs(G.x)
    e = .009 + .004 * c.get('holgura', 1)
    t = B.torso(G, e, .05)
    for q in (1, -1): t = smin(t, B.arm(G, q, e), .045)
    isarm = ss(B.sh - .01, B.sh + .05, ax + 0 * G.y)
    # pliegues: codo, axila, cintura y caída por el pecho
    al = (ax - B.sh) / (B.wr - B.sh); n1 = pliegue(G, (40, 9, 9), rng); n2 = pliegue(G, (8, 25, 8), rng + 1, tilt=.6)
    elb = np.exp(-((ax - B.el) / .055) ** 2); arrim = np.exp(-((ax - (slv - .06)) / .05) ** 2) * (slv > B.el + .1); axi = np.exp(-((ax - B.sh - .035) / .05) ** 2)
    fa = isarm * n1 * (.0016 + .0060 * elb + .0045 * arrim + .0040 * axi)
    cin = np.exp(-((G.y - 1.085) / .055) ** 2); fb = (1 - isarm) * n2 * (.0010 + .0044 * cin + .0020 * np.exp(-((G.y - 1.24) / .07) ** 2))
    blusa = (1 - isarm) * (.013 * np.exp(-((G.y - 1.073) / .030) ** 2) - .004 * ss(1.045, 1.015, G.y))
    t = t - (fa + fb + blusa) * c.get('arrugas', 1)
    if c.get('acolchado'): t = t - (.013 * np.sqrt(np.abs(np.sin(np.where(isarm > .5, (ax - B.sh) * 52, (G.y - 1.045) * 40)))) - .003) * ss(1.50, 1.46, G.y)
    # remates en relieve: puño, tapeta o peto, canesú
    puno = isarm * ss(slv - .034, slv - .030, ax) * .0062 * (slv < B.wr + 1)
    t = t - puno
    p = c['patron']; fr = G.z > 0
    if p == 2: t = t - np.where(fr, ss(.024, .019, ax) * .0042, 0)
    if p == 3: t = t - np.where(fr, ss(.108, .102, ax) * ss(1.405, 1.398, G.y + 0 * G.x), ss(.108, .102, np.abs(ax - .085) + .085)) * .0055 * (1 - isarm)
    if p == 4: dd = np.abs((G.x + (G.y - 1.24) * .75) * .8); t = t - ss(.032, .027, dd) * .0060 * (1 - isarm)
    if c.get('bolsillos'):
        for q in (1, -1):
            u, v = np.abs(q * G.x - .070), G.y - 1.315
            t = t - np.where(fr, ss(.036, .031, u) * ss(.040, .035, np.abs(v)) * (.0052 + .0040 * ss(.012, .016, v)), 0)
    # brazalete del equipo: una banda que abulta
    mid = (B.sh + .01) + (B.el - B.sh - .01) * .55
    cu = smax(t, ax - slv, .005); cu = smax(cu, .985 - G.y, .004)
    cu = smax(cu, -ell(G, (0, 1.565, -.015), (.076 * d.get('cuello', 1), .06, .078)), .008)      # escote
    s.add(cu, G, 5600, TOP, w_top(B))
    for q in (1, -1):
        g2 = Grid((min(q * (mid - .045), q * (mid + .045)), 1.34, -.17), (max(q * (mid - .045), q * (mid + .045)), 1.54, .04), .0028)
        a = B.arm(g2, q, e + .0065 + .010 * c.get('acolchado', 0)); a = smax(a, np.abs(q * g2.x - mid) - .029, .006); a = smax(a, -(np.abs(np.abs(q * g2.x - mid) - .022) * 1.0) - 1, .001)
        s.add(a, g2, 300, EQUIPO, w_top(B))
        # bies de la manga
        g3 = Grid((min(q * (slv - .02), q * (slv + .02)), 1.34, -.17), (max(q * (slv - .02), q * (slv + .02)), 1.54, .04), .0024)
        a = B.arm(g3, q, e + .0085 + .004 * c.get('acolchado', 0)); a = smax(a, np.abs(q * g3.x - slv + .004) - .0065, .005)
        s.add(a, g3, 260, REM, w_top(B))
    # cuello de la prenda
    g2 = Grid((-.13, 1.42, -.15), (.13, 1.58, .12), .0026); k = d.get('cuello', 1) * (.92 if B.f else 1); h = c.get('cuello_alto', .030)
    r = np.sqrt((g2.x / (.074 * k)) ** 2 + ((g2.z + .026) / (.074 * k)) ** 2); inc = g2.y - 1.492 + g2.z * .22
    fl = 1 + ss(0, h, inc) * .06
    col = smax(np.abs((r - fl) * .074) - .0062, np.abs(inc - h / 2 + .012) - h / 2 - .012, .006)
    s.add(col, g2, 700, REM, lambda V: pesos(V, ('spine_03', 1 - .35 * ss(1.49, 1.54, V[:, 1])), ('neck_01', .35 * ss(1.49, 1.54, V[:, 1]))))
    # ---- Lo que va al cuello y tirantes de la mochila ----
    if c.get('tirantes'):
        g2 = Grid((-.16, 1.16, -.19), (.16, 1.56, .2), .0030); a = B.torso(g2, e + .0085, .05); x0 = .098 - .030 * ss(1.40, 1.50, g2.y)
        s.add(smax(smax(a, np.abs(np.abs(g2.x) - x0) - .0165, .005), 1.185 - g2.y, .005), g2, 1100, CUERO, w_top(B))
    K = c.get('bufanda')
    if K:
        z_, n_ = {'capucha': (REM, 0), 'bufanda': (EQUIPO, 1), 'acolchado': (TOP, 0), 'pelo': (EXTRA, 0)}[K]
        g2 = Grid((-.20, 1.22, -.22), (.20, 1.60, .22), .0030); w = d.get('cuello', 1); an = np.arctan2(g2.x, g2.z + .035)
        def aro(R, y, r_, inc=.25, ov=1.0):      # rosca alrededor del cuello
            q = np.sqrt(g2.x ** 2 + ((g2.z + .032) / ov) ** 2) - R; return np.sqrt(q * q + (g2.y - y + (g2.z + .032) * inc) ** 2) - r_
        if K == 'capucha':
            a = aro(.092 * w, 1.503, .024); a = smin(a, ell(g2, (0, 1.448, -.132), (.098, .080, .042)), .05); a = smax(a, -ell(g2, (0, 1.535, -.105), (.060, .055, .030)), .02)
            a = a - pliegue(g2, (14, 14, 14), rng + 20, .3) * .0055
        elif K == 'acolchado':
            a = aro(.102 * w, 1.510, .036, .2); a = a - .0065 * np.abs(np.sin(an * 7)) + .004
        elif K == 'pelo':
            a = aro(.105 * w, 1.500, .034, .22) - (ruido(g2.x * 55, g2.y * 55, g2.z * 55, 3) + .6 * ruido(g2.x * 130, g2.y * 130, g2.z * 130, 4) - .8) * .017
        else:
            a = smin(aro(.090 * w, 1.522, .021, .15), aro(.100 * w, 1.492, .023, .35), .010)
            for x0, y1, dz in ((.052, 1.255, .0), (.008, 1.300, .010)):      # las dos puntas, que caen por el pecho
                tz = curva(np.array([[1.22, .152], [1.30, .158], [1.38, .146], [1.46, .100], [1.50, .070]]), g2.y.ravel())[:, 0][None, :, None] + .004 + dz
                u = g2.x - x0 - (1.49 - g2.y) * .10; fl = np.maximum(np.abs(u) - .034 - .010 * ss(1.45, 1.27, g2.y), 0)
                b = np.abs(g2.z - tz - .006 * np.sin(u * 95)) - .0062; b = smax(np.sqrt(np.maximum(b, 0) ** 2 + fl ** 2) + np.minimum(b, 0) - .003, y1 - g2.y, .006); b = smax(b, g2.y - 1.505, .01)
                a = smin(a, b, .012)
            a = a - pliegue(g2, (12, 30, 12), rng + 21, .8) * .0050
        s.add(a, g2, 2200, z_, w_top(B))
    # ---- Cinturón ----
    g2 = Grid((-.24, .97, -.22), (.24, 1.055, .22), .0028)
    bl = B.torso(g2, e + .009, .05); bl = smax(bl, np.abs(g2.y - 1.012) - .021, .006)
    front = float(-muestra(bl, g2, np.array([[0, 1.012, 0.0]]))[0]); s.add(bl, g2, 700, CUERO, w_tronco)
    zs = np.linspace(0, .22, 400); fz = muestra(bl, g2, np.stack([zs * 0, zs * 0 + 1.012, zs], 1)); front = float(zs[np.argmax(fz > 0)])
    # ---- Pantalón (tronco y piernas en una pieza) ----
    G = Grid((-.26, bt - .045, -.21), (.26, 1.03, .21), .0036); ax = np.abs(G.x)
    hp = c.get('pantalon', 1); eg = .011 + .006 * hp
    t = smax(B.torso(G, .009, .05), .80 - G.y, .03)
    for q in (1, -1):
        eL = eg + .010 * hp * np.exp(-((G.y - bt - .055) / .05) ** 2) - .010 * ss(bt + .02, bt - .03, G.y)       # (hace bolsa sobre la bota)
        t = smin(t, smax(loft_y(G, B.L, 0, q * .0895) - eL, G.y - .985, .03), .022)
    n1 = pliegue(G, (8, 30, 8), rng + 2, tilt=.45); n2 = pliegue(G, (15, 15, 15), rng + 3, tilt=1.0)
    kn = np.exp(-((G.y - .545) / .07) ** 2); bo = np.exp(-((G.y - bt - .06) / .06) ** 2); ing = np.exp(-((G.y - .865) / .055) ** 2)
    t = t - (n1 * (.0015 + .0050 * kn * (1 - .55 * ss(-.01, .03, G.z)) + .0070 * bo) + n2 * (.0050 * ing)) * c.get('arrugas', 1)
    t = smax(t, .0045 - ax - .2 * ss(.815, .87, G.y), .012)
    lx = ax - .0895
    if c.get('cargo', 1):       # bolsillos de fuelle con solapa
        z, y = G.z + .004, G.y - .725; m = ss(.052, .046, np.abs(z)) * ss(.062, .056, np.abs(y)) * ss(.02, .035, lx)
        t = t - m * (.0100 + .0050 * ss(.020, .025, y))
    m = ss(.050, .044, np.abs(lx)) * ss(.070, .062, np.abs(G.y - .53)) * ss(.012, .025, G.z); t = t - m * c.get('rodillera', .0045)
    rod = float(zs[np.argmax(muestra(t, G, np.stack([zs * 0 + .0895, zs * 0 + .532, zs], 1)) > 0)])      # (por dónde pasa la rodilla por delante)
    s.add(smax(smax(t, G.y - 1.012, .004), (bt - .028) - G.y, .004), G, 4800, PANT, w_pierna)
    # ---- Botas ----
    for q in (1, -1):
        cx = q * .0895; k = .95 if B.f else 1.05
        G = Grid((cx - .085, -.008, -.135), (cx + .085, bt + .02, .215), .0027); X = (G.x - cx) / k
        fz_, fy = G.z / (.95 if B.f else 1.03), G.y
        g0 = Pts(X + 0 * G.y + 0 * G.z, G.y, fz_)
        u = rcone(g0, (0, .052, -.045), (0, .044, .095), .045, .041); u = smin(u, ell(g0, (q * .003, .040, .125), (.050, .036, .058)), .02)
        u = smin(u, rcone(g0, (0, .13, -.030), (0, .062, .075), .046, .026), .035)
        sh = loft_y(G, B.L, .0125, cx); sh = smax(sh, .055 - G.y, .02); u = smin(u, sh, .035)
        nb = pliegue(G, (12, 52, 12), rng + 5 + q, tilt=.4); u = u - nb * .0050 * np.exp(-((G.y - .145) / .05) ** 2) - nb * .0020
        u = u - ss(.098, .104, fz_ + X * X * 6) * ss(.10, .09, G.y) * .0034                      # puntera
        u = u - ss(-.052, -.058, fz_) * ss(.105, .10, G.y) * .0032                               # talón
        u = u - ss(.030, .024, np.abs(X)) * ss(-.01, .01, G.z) * ss(.115, .125, G.y) * -.0030    # lengüeta hundida
        u = smax(smax(u, G.y - bt, .004), .016 - G.y, .004)
        s.add(u, G, 1500, BOTA, w_pierna)
        # remate de arriba
        g2 = Grid((cx - .13, bt - .045, -.16), (cx + .13, bt + .02, .13), .0027)
        a = loft_y(g2, B.L, .0215, cx); a = smax(a, np.abs(g2.y - bt + .012) - .017, .008); s.add(a, g2, 320, REM, w_pierna)
        # suela con dibujo
        w = .0445 + .010 * ss(.02, .11, fz_) - .003 * np.exp(-((fz_ - .01) / .03) ** 2)
        cz = np.clip(fz_, -.052, .128); r = np.sqrt(X * X + ((fz_ - cz) * np.where(fz_ > 0, .93, 1.0)) ** 2) - w - .004
        r = r + .0022 * (np.sin(fz_ * 330) > .3)
        su = smax(r, np.abs(G.y - .011) - .0125, .004); su = smax(su, -np.maximum(np.maximum(.006 - 0 - G.y * 0 - (.006 - .006), -1), np.maximum(np.abs(fz_ - .022) - .024, G.y - .006)), .002)
        s.add(su, G, 460, SUELA, w_pierna)
        # cordones cruzados
        la = None; ys = np.arange(.128, bt - .045, .026)
        g3 = Grid((cx - .035, .08, -.01), (cx + .035, bt - .02, .12), .0021)
        zf = lambda y: float(np.interp(y, B.L[:, 0], B.L[:, 3] + B.L[:, 2])) + .0125 + (.0 if y > .2 else (.2 - y) * .42)
        for y in ys:
            for a_, b_ in ((-1, 1), (1, -1)):
                L = rcone(g3, (cx + a_ * .022, y, zf(y) - .010), (cx, y + .010, zf(y + .010) + .001), .0032, .0032); L = np.minimum(L, rcone(g3, (cx, y + .010, zf(y + .010) + .001), (cx + b_ * .022, y + .020, zf(y + .02) - .010), .0032, .0032))
                la = L if la is None else np.minimum(la, L)
        if la is not None: s.add(la, g3, 420, CORDON, w_pierna)
        # ---- Guantes ----
        G = Grid((min(q * (glv - .02), q * (B.wr + .25)), 1.335, -.145), (max(q * (glv - .02), q * (B.wr + .25)), 1.545, .05), .0021)
        t = B.hand(G, q, .0022); A = B.arm(G, q, .0065 + .010 * ss(B.wr - .03, glv, G.x * q)); t = smin(t, A, .010)
        ng = pliegue(G, (60, 14, 14), rng + 9 + q); t = t - ng * .0028 * np.exp(-((q * G.x - B.wr + .015) / .03) ** 2)
        t = t - ss(.05, .056, q * G.x - B.wr) * ss(.106, .100, q * G.x - B.wr) * ss(.028, .023, np.abs(G.z + .068)) * (G.y > 1.441) * .0030   # refuerzo del dorso
        s.add(smax(t, glv - G.x * q, .004), G, 2000, GUANTE, w_mano(B))
        a = B.arm(G, q, .0190); a = smax(a, np.abs(q * G.x - glv - .006) - .0075, .005); s.add(a, G, 260, REM, w_top(B))
    # ---- Pelo y gorros ----
    G = Grid((-.17, 1.52, -.20), (.17, 2.02, .17), .0020)
    for f, z, n in pelo(name, G): s.add(f, G, int(n * .8), z, lambda V: pesos(V, ('Head', np.ones(len(V)))), True)
    s.save(name, {'cuerpo': c['cuerpo'], 'hebilla': round(front, 4), 'rodilla': round(rod, 4), 'corte': [round(slv, 4), round(glv, 4), bt]})
    print('   ', round(time.time() - t0, 1), 's')


def todo():
    for n, d in CUERPOS.items():
        if not ONLY or n in ONLY: cuerpo_base(n, d)
    for n, c in REPARTO.items():
        if not ONLY or n in ONLY: traje(n, c)
if os.environ.get('PERFIL'):
    import cProfile, pstats; pr = cProfile.Profile(); pr.runcall(todo); pstats.Stats(pr).sort_stats('tottime').print_stats(14)
else: todo()
