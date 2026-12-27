# Esculpe las rocas del mapa (modelos originales, hechos con volúmenes que se funden).
#   blender -b --factory-startup -P herramientas/naturaleza/rocas.py -- <carpeta de salida> [solo estas…]
# Salida: nuevo_simulador/models/naturaleza4/<nombre>.bin  (los lee js/Rocks3D.js)
#   roca_1..6  rocas sueltas, a escala 1 (mismas medidas que las anteriores: los choques no cambian)
#   penasco    el de la mina, en la caja unidad y con el perfil de CRAG_RINGS (World.js)
#   risco_1..3 salientes para las paredes de las montañas (la cara de atrás queda enterrada)
# Cada una trae dos detalles (cerca y lejos) y, por vértice, la luz que le llega y cuánto es canto gastado.
import bpy, sys, os, json, math
import numpy as np
import openvdb as vdb
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'cuerpos'))
from formas import *

OUT = sys.argv[sys.argv.index('--') + 1]
ONLY = sys.argv[sys.argv.index('--') + 2:]
os.makedirs(OUT, exist_ok=True)


def bloque(G, c, r, n, seed, k, flat=.35):
    """Bloque tallado: caras planas al azar con los cantos redondeados. c centro, r radios."""
    R = np.random.RandomState(seed); d = None
    x, y, z = (G.x - c[0]) / r[0], (G.y - c[1]) / r[1], (G.z - c[2]) / r[2]; m = min(r)
    ga = math.pi * (3 - math.sqrt(5))
    for i in range(n):
        h = 1 - 2 * (i + .5) / n; a = i * ga + seed; q = math.sqrt(max(0, 1 - h * h))
        v = np.array([math.cos(a) * q, h, math.sin(a) * q]) + (R.rand(3) - .5) * .55; v /= np.linalg.norm(v)
        f = (x * v[0] + y * v[1] + z * v[2] - (.80 + R.rand() * .17)) * m
        d = f if d is None else smax(d, f, k)
    return d


def talla(d, G, s, esc=1., capas=.0, grietas=1, seed=0):
    """Desgaste: ondas suaves, capas de piedra, algún golpe en los cantos y una o dos grietas largas."""
    d = d + (ruido(G.x * .9 / esc, G.y * 1.1 / esc, G.z * .9 / esc, seed) - .5) * .10 * esc * s
    if capas:   # estratos: escalones a distintas alturas, algo inclinados
        y = (G.y + G.x * .12 + G.z * .08) / (.80 * esc) + ruido(G.x * .35 / esc, G.y * .35 / esc, G.z * .35 / esc, seed + 4) * .5
        f = y - np.floor(y); d = d + capas * esc * (.5 - ss(.0, .10, f) * (1 - ss(.35, 1, f)))
    d = d + np.maximum(0, ruido(G.x * 1.9 / esc, G.y * 1.9 / esc, G.z * 1.9 / esc, seed + 9) - .66) * .30 * esc * s
    R = np.random.RandomState(seed + 77)
    for i in range(grietas):
        v = R.rand(3) - .5; v[1] *= .4; v /= np.linalg.norm(v); o = (R.rand() - .5) * .7 * esc
        w = (ruido(G.x * .8 / esc, G.y * .8 / esc, G.z * .8 / esc, seed + 20 + i) - .5) * .35 * esc
        p = np.abs(G.x * v[0] + (G.y - .7 * esc) * v[1] + G.z * v[2] - o + w)
        d = smax(d, np.minimum(.05 * esc - p, d + .07 * esc), .03 * esc)
    return d


def malla(d, G, tris):
    g = vdb.FloatGrid(background=1.0); g.copyFromArray(np.clip(d, -G.h * 4, G.h * 4).astype(np.float32))
    P, T, Q = g.convertToPolygons(isovalue=0.0, adaptivity=0.0)
    P = np.asarray(P, float) * G.h + G.lo; T, Q = np.asarray(T, np.int32).reshape(-1, 3), np.asarray(Q, np.int32).reshape(-1, 4)
    F = np.concatenate([T, Q[:, [0, 1, 2]], Q[:, [0, 2, 3]]])
    me = bpy.data.meshes.new('m'); me.vertices.add(len(P)); me.vertices.foreach_set('co', P.ravel().astype(np.float32))
    me.loops.add(F.size); me.loops.foreach_set('vertex_index', F.ravel()); me.polygons.add(len(F)); me.polygons.foreach_set('loop_start', np.arange(0, F.size, 3, dtype=np.int32)); me.update(calc_edges=True)
    ob = bpy.data.objects.new('m', me); bpy.context.collection.objects.link(ob)
    m = ob.modifiers.new('d', 'DECIMATE'); m.ratio = min(1, tris / len(F)); m.use_collapse_triangulate = True
    em = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh(); em.calc_loop_triangles()
    V = np.empty(len(em.vertices) * 3); em.vertices.foreach_get('co', V); V = V.reshape(-1, 3)
    I = np.empty(len(em.loop_triangles) * 3, np.int32); em.loop_triangles.foreach_get('vertices', I); I = I.reshape(-1, 3)
    bpy.data.objects.remove(ob); bpy.data.meshes.remove(me)
    N = normales(d, G, V)
    fn = np.cross(V[I[:, 1]] - V[I[:, 0]], V[I[:, 2]] - V[I[:, 0]]); bad = (fn * N[I].sum(1)).sum(1) < 0; I[bad] = I[bad][:, ::-1]
    # (cara enterrada o partida: la normal del triángulo manda si la del volumen le lleva la contraria)
    return V, N, I


def guarda(name, d, G, tris, medida, base=True, scale=None):
    out = []
    for t in tris:
        V, N, I = malla(d, G, t)
        if base:   # sin tapa de abajo: va enterrada
            lo = V[:, 1].min(); k = ~np.all(V[I][:, :, 1] < lo + G.h * 1.2, axis=1); I = I[k]
        ao = np.ones(len(V)); e = max(medida)
        for r, w in ((.03, .30), (.07, .34), (.16, .30)):
            q = V + N * r * e; ao -= w * np.clip(1 - muestra2(d, G, q) / (r * e), 0, 1)
        # Canto: el volumen se aleja enseguida al meterse hacia dentro
        c = np.clip((muestra2(d, G, V - N * .045 * e) + .045 * e) / (.045 * e) * 1.5, 0, 1)
        used, inv = np.unique(I, return_inverse=True); out.append([V[used], N[used], inv.reshape(-1, 3), ao[used], c[used]])
    V0 = out[0][0]; lo, hi = V0.min(0), V0.max(0); s = np.array(medida) / (hi - lo); mid = (lo + hi) / 2
    head = {'lods': []}; body = b''
    for V, N, I, ao, c in out:
        V = (V - [mid[0], lo[1], mid[2]]) * s; N = N / s; N /= np.linalg.norm(N, axis=1, keepdims=True)
        head['lods'].append([len(V), int(I.size)])
        b = V.astype('<f4').tobytes() + np.round(N * 127).astype('i1').tobytes() + np.round(np.clip(ao, 0, 1) * 255).astype('u1').tobytes() + np.round(c * 255).astype('u1').tobytes()
        b += b'\0' * (-len(b) % 2) + I.astype('<u2').tobytes(); body += b + b'\0' * (-len(b) % 4)
    h = json.dumps(head).encode(); h += b' ' * (-len(h) % 4)
    with open(os.path.join(OUT, name + '.bin'), 'wb') as f: f.write(np.uint32(len(h)).tobytes()); f.write(h); f.write(body)
    print('==', name, [o[2].shape[0] for o in out], flush=True)


# nombre: medidas (ancho, alto, fondo) a escala 1 y sus bloques [centro, radios, caras]
ROCAS = {
    'roca_1': ((2.25, 1.60, 2.60), [((0, .62, 0), (1.05, .95, 1.2), 15), ((.55, .35, .75), (.55, .55, .55), 11)], .0),
    'roca_2': ((2.63, 2.38, 2.80), [((0, .95, 0), (1.15, 1.35, 1.2), 16), ((-.75, .4, .6), (.65, .7, .8), 12)], .035),
    'roca_3': ((4.20, 1.71, 3.10), [((-.75, .6, 0), (1.35, .95, 1.4), 15), ((1.0, .5, .15), (1.1, .75, 1.15), 13), ((.2, .3, 1.0), (.7, .5, .55), 11)], .05),
    'roca_4': ((3.60, 3.22, 3.01), [((-.35, 1.3, 0), (1.3, 1.8, 1.35), 17), ((1.0, .7, .2), (.9, 1.1, 1.0), 13), ((-.9, .4, .9), (.7, .7, .6), 11)], .06),
    'roca_5': ((2.37, 3.00, 2.37), [((0, 1.2, 0), (.95, 1.75, .95), 16), ((.55, .5, .4), (.65, .85, .7), 12), ((-.5, .35, -.5), (.6, .6, .6), 11)], .05),
    'roca_6': ((2.55, 1.84, 2.60), [((-.3, .6, -.2), (1.0, 1.1, 1.05), 14), ((.7, .4, .5), (.75, .7, .8), 12)], .0),
}
RISCOS = {'risco_1': (7.0, 3.4, 3.0), 'risco_2': (5.0, 5.2, 3.0), 'risco_3': (9.0, 2.4, 2.8)}


def hacer(name):
    seed = zlib_seed(name) + 3
    if name in ROCAS:
        med, bl, capas = ROCAS[name]; h = max(med) / 95
        G = Grid((-med[0] * .72, -.35, -med[2] * .72), (med[0] * .72, med[1] * 1.25, med[2] * .72), h); d = None
        for i, (c, r, n) in enumerate(bl):
            f = bloque(G, c, r, n, seed + i * 7, .09); d = f if d is None else smin(d, f, .10)
        d = talla(d, G, 1, max(med) / 3, capas, 1, seed)
        d = np.maximum(d, -G.y - .2); guarda(name, d, G, (1500, 170), med)
    elif name == 'penasco':
        E = np.array([9., 5.2, 8.]); h = .085
        G = Grid((-E[0] / 2 - .3, -.2, -E[2] / 2 - .3), (E[0] / 2 + .3, E[1] + .35, E[2] / 2 + .3), h)
        # Tres anillos que se cierran hacia arriba (CRAG_RINGS), como lomos de piedra tallada
        x, y, z = np.abs(G.x) / (E[0] / 2), G.y / E[1], np.abs(G.z) / (E[2] / 2)
        r = np.interp(y.ravel(), [0, .45, .92, 1.0, 1.06], [1, .86, .5, .28, .0]).reshape(y.shape)
        d = smax(smax((x - r) * 3.6, (z - r) * 3.4, .7), (x + z - r * 1.72) * 2.6, .35)
        d = talla(d, G, .75, 2.6, .10, 2, seed); d = np.maximum(d, -G.y - .08); guarda(name, d, G, (2600, 260), (1, 1, 1))
    else:
        w, a, f = med = RISCOS[name]; h = max(med) / 110
        G = Grid((-w * .62, -a * .25, -f * .7), (w * .62, a * 1.15, f * .75), h); d = None; R = np.random.RandomState(seed)
        n = 4 if w > a * 2 else 3
        for i in range(n):
            u = (i + .5) / n - .5; hh = a * (.50 + .16 * R.rand()) * (1 - abs(u) * .55)
            b = bloque(G, (u * w * .92, a * (.36 + .16 * R.rand()), (R.rand() - .5) * f * .22), (w * .62 / n + .5, hh, f * (.44 + .12 * R.rand())), 14, seed + i * 5, .12)
            d = b if d is None else smin(d, b, .16)
        d = talla(d, G, 1, 2.2, .06, 1, seed); guarda(name, d, G, (1700, 200), med, base=False)


for n in ONLY or [*ROCAS, 'penasco', *RISCOS]: hacer(n)
