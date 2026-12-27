# Volúmenes que se funden (distancia con signo sobre una rejilla): negativo dentro, positivo fuera.
import math, zlib
import numpy as np


class Grid:   # rejilla de puntos entre lo y hi, cada h metros (x, y, z se difunden solos)
    def __init__(s, lo, hi, h):
        s.lo, s.h = np.array(lo, float), h; s.n = [int(math.ceil((hi[i] - lo[i]) / h)) + 1 for i in range(3)]
        a = [(lo[i] + np.arange(s.n[i]) * h).astype(np.float32) for i in range(3)]
        s.x, s.y, s.z = a[0][:, None, None], a[1][None, :, None], a[2][None, None, :]
class Pts:    # lo mismo con coordenadas ya hechas
    def __init__(s, x, y, z): s.x, s.y, s.z = x, y, z


def ss(a, b, x): t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def smin(a, b, k): h = np.maximum(k - np.abs(a - b), 0) / k; return np.minimum(a, b) - h * h * k * .25
def smax(a, b, k): h = np.maximum(k - np.abs(a - b), 0) / k; return np.maximum(a, b) + h * h * k * .25
def sph(G, c, r): return np.sqrt((G.x - c[0]) ** 2 + (G.y - c[1]) ** 2 + (G.z - c[2]) ** 2) - r


def rot(G, c, r):
    x, y, z = G.x - c[0], G.y - c[1], G.z - c[2]
    if r is None: return x, y, z
    a, b, g = [-q for q in r]     # (inversa de girar en X, luego Y, luego Z)
    x, y = x * math.cos(g) - y * math.sin(g), x * math.sin(g) + y * math.cos(g)
    x, z = x * math.cos(b) + z * math.sin(b), -x * math.sin(b) + z * math.cos(b)
    y, z = y * math.cos(a) - z * math.sin(a), y * math.sin(a) + z * math.cos(a)
    return x, y, z
def ell(G, c, r, ro=None):
    x, y, z = rot(G, c, ro)
    k0 = np.sqrt((x / r[0]) ** 2 + (y / r[1]) ** 2 + (z / r[2]) ** 2); k1 = np.sqrt((x / r[0] ** 2) ** 2 + (y / r[1] ** 2) ** 2 + (z / r[2] ** 2) ** 2)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-6)
def box(G, c, h, r, e=0, ro=None):
    x, y, z = rot(G, c, ro); q = [np.abs(x) - h[0], np.abs(y) - h[1] + r, np.abs(z) - h[2]]
    o = np.sqrt(sum(np.maximum(i, 0) ** 2 for i in q)); return o + np.minimum(np.maximum(np.maximum(q[0], q[1]), q[2]), 0) - r - e
def rcone(G, a, b, ra, rb):   # cápsula de a hasta b que cambia de grosor
    a, b = np.array(a, float), np.array(b, float); d = b - a; L = d @ d
    t = np.clip(((G.x - a[0]) * d[0] + (G.y - a[1]) * d[1] + (G.z - a[2]) * d[2]) / L, 0, 1)
    return np.sqrt((G.x - a[0] - t * d[0]) ** 2 + (G.y - a[1] - t * d[1]) ** 2 + (G.z - a[2] - t * d[2]) ** 2) - (ra + (rb - ra) * t)


def curva(T, x):   # interpolación suave (Catmull-Rom con pendientes limitadas) de las filas T en x
    X, Y = T[:, 0], T[:, 1:]; d = np.diff(Y, axis=0) / np.diff(X)[:, None]; m = np.zeros_like(Y); m[0], m[-1] = d[0], d[-1]
    ok = d[:-1] * d[1:] > 0; m[1:-1] = np.where(ok, 2 * d[:-1] * d[1:] / np.where(ok, d[:-1] + d[1:], 1), 0)
    x = np.clip(x, X[0], X[-1]); i = np.clip(np.searchsorted(X, x) - 1, 0, len(X) - 2); h = (X[i + 1] - X[i])[:, None]; t = ((x - X[i]) / h[:, 0])[:, None]
    return (Y[i] * (1 + 2 * t) * (1 - t) ** 2 + m[i] * h * t * (1 - t) ** 2 + Y[i + 1] * t * t * (3 - 2 * t) + m[i + 1] * h * t * t * (t - 1)).astype(np.float32)
def _ov(u, v, a, b):
    k0 = np.sqrt((u / a) ** 2 + (v / b) ** 2); k1 = np.sqrt((u / a ** 2) ** 2 + (v / b ** 2) ** 2); return k0 * (k0 - 1) / np.maximum(k1, 1e-4)
def loft_y(G, T, e=0, cx=0):   # filas [y, radio x, radio z, centro z]
    c = curva(T, G.y.ravel()); a, b, z = (c[:, i][None, :, None] for i in range(3))
    return _ov(G.x - cx, G.z - z, a + e, b + e)
def loft_x(G, T, q, y0, z0, e=0):   # filas [x, radio y, radio z], hacia el lado q
    x = G.x.ravel() * q; c = curva(T, x); a, b = (c[:, i][:, None, None] for i in range(2))
    return np.maximum(_ov(G.y - y0, G.z - z0, a + e, b + e), (T[0, 0] - x)[:, None, None])


_R = np.random.RandomState(7).rand(64, 64, 64).astype(np.float32)
def ruido(x, y, z, s=0):
    x, y, z = np.broadcast_arrays(x + s * 7.31, y + s * 3.77, z + s * 5.13); o = 0
    i, j, k = np.floor(x).astype(np.int32), np.floor(y).astype(np.int32), np.floor(z).astype(np.int32); u, v, w = x - i, y - j, z - k
    u, v, w = (t * t * (3 - 2 * t) for t in (u, v, w))
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1): o = o + _R[(i + a) & 63, (j + b) & 63, (k + c) & 63] * (u if a else 1 - u) * (v if b else 1 - v) * (w if c else 1 - w)
    return o
# Pliegues de tela: crestas redondas y valles estrechos, más juntas en el eje de mayor frecuencia
def pliegue(G, f, s, tilt=0):
    t = np.abs(G.x) * tilt; w = ruido(G.x * 14, G.y * 14, G.z * 14, s + 3) * .9
    n = ruido(G.x * f[0] + w, (G.y + t) * f[1] + w, G.z * f[2], s); r = np.abs(2 * n - 1)
    return np.clip(r * 1.9, 0, 1) ** .8 - .45
def zlib_seed(n): return zlib.crc32(n.encode()) % 50


def muestra(d, G, P):   # valor del volumen en unos puntos (fuera de la rejilla: lejos)
    q = (P - G.lo) / G.h; n = np.array(d.shape); out = np.any((q < 0) | (q > n - 1.001), axis=1); q = np.clip(q, 0, n - 1.001)
    i = q.astype(int); f = q - i; o = 0
    for a in (0, 1):
        for b in (0, 1):
            for c in (0, 1): o = o + d[i[:, 0] + a, i[:, 1] + b, i[:, 2] + c] * np.prod(np.where([a, b, c], f, 1 - f), axis=1)
    return np.where(out, 1.0, o)
def normales(d, G, V):
    h = G.h * .9; N = np.stack([muestra2(d, G, V + np.eye(3)[i] * h) - muestra2(d, G, V - np.eye(3)[i] * h) for i in range(3)], 1)
    return N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
def muestra2(d, G, P):
    q = np.clip((P - G.lo) / G.h, 0, np.array(d.shape) - 1.001); return muestra(d, G, G.lo + q * G.h)
