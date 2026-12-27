"""Convierte las armas elegidas del "Ultimate Gun Pack" de Quaternius (OBJ+MTL) a GLB.

    python -I armas2glb.py <carpeta OBJ del pack> <carpeta de salida>

Cada GLB queda en las unidades del muñeco (sin escalar por CHAR_SCALE), con el cañón hacia +Z,
arriba +Y y el origen en la empuñadura. Un solo material con color por vértice (1 llamada de dibujo
por pieza) y las piezas que se mueven aparte: "cargador" (fusil y pistola) y "corredera" (escopeta y pistola).
Los puntos de la boca del cañón, apoyos, etc. están en js/Weapons3D.js.
"""
import json
import math
import os
import struct
import sys

# archivo de salida: (modelo, escala, ensanche, empuñadura (x, y) en el OBJ, pieza móvil (nombre, x, material, y))
ARMAS = {
    'fusil': ('AssaultRifle2_1', 0.33, 1.4, (-0.06, 0.10), ('cargador', (0.6, 1.25), None, (-0.8, 0.40))),
    'escopeta': ('Shotgun_3', 0.29, 1.7, (0.05, -0.03), ('corredera', (1.6, 2.6), 'Wood', (-0.3, 0.2))),
    'pistola': ('Pistol_6', 0.33, 1.5, (-0.08, 0.15), ('corredera', (-0.32, 2.08), None, (0.41, 0.8))),
}
# El cargador de la pistola va dentro de la empuñadura y el pack no lo trae: una caja a lo largo de su eje.
# (y de abajo, y de arriba, medio fondo, medio grosor, color)
CARGADORES = {'pistola': [(-0.44, 0.22, 0.085, 0.075, (0.42, 0.42, 0.45)), (-0.49, -0.43, 0.15, 0.1, (0.1, 0.1, 0.11))]}


def cargador(archivo, verts, mats):
    caras = []
    for n, (y0, y1, fx, fz, color) in enumerate(CARGADORES.get(archivo, [])):
        i = len(verts)
        for y in (y0, y1):
            cx = -0.13 + (y + 0.38) * 0.235
            verts += [(cx - fx, y, -fz), (cx + fx, y, -fz), (cx + fx, y, fz), (cx - fx, y, fz)]
        mats[f'cargador{n}'] = color
        for f in ((0, 1, 2, 3), (4, 7, 6, 5), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)):
            caras.append(([i + k for k in f], f'cargador{n}'))
    return caras


BRILLO = 1.6   # los colores del pack son casi negros: se aclaran un poco para que se lean en el juego


def leer(carpeta, nombre):
    mats, cur = {}, None
    for linea in open(os.path.join(carpeta, nombre + '.mtl')):
        p = linea.split()
        if not p:
            continue
        if p[0] == 'newmtl':
            cur = p[1]
        elif p[0] == 'Kd':
            mats[cur] = tuple(min(1.0, float(x) * BRILLO) for x in p[1:4])
    verts, caras, cur = [], [], None
    for linea in open(os.path.join(carpeta, nombre + '.obj')):
        p = linea.split()
        if not p:
            continue
        if p[0] == 'v':
            verts.append(tuple(float(x) for x in p[1:4]))
        elif p[0] == 'usemtl':
            cur = p[1]
        elif p[0] == 'f':
            caras.append(([int(x.split('/')[0]) - 1 for x in p[1:]], cur))
    return verts, caras, mats


def trozos(verts, caras):
    """Agrupa las caras en piezas sueltas (las que comparten vértices)."""
    par = list(range(len(verts)))

    def raiz(i):
        while par[i] != i:
            par[i] = par[par[i]]
            i = par[i]
        return i
    vistos = {}
    for i, v in enumerate(verts):
        k = tuple(round(c, 4) for c in v)
        if k in vistos:
            par[raiz(i)] = raiz(vistos[k])
        else:
            vistos[k] = i
    for f, _ in caras:
        for j in f[1:]:
            par[raiz(j)] = raiz(f[0])
    grupos = {}
    for f, m in caras:
        grupos.setdefault(raiz(f[0]), []).append((f, m))
    return list(grupos.values())


def malla(verts, caras, mats):
    """Triángulos sin indexar: posición, normal plana y color."""
    pos, nor, col = [], [], []
    for f, m in caras:
        for k in range(1, len(f) - 1):
            a, b, c = verts[f[0]], verts[f[k]], verts[f[k + 1]]
            u = [b[i] - a[i] for i in range(3)]
            v = [c[i] - a[i] for i in range(3)]
            n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
            largo = math.sqrt(sum(x * x for x in n))
            if largo < 1e-10:
                continue
            n = [x / largo for x in n]
            for p in (a, b, c):
                pos.append(p)
                nor.append(n)
                col.append(mats.get(m, (0.2, 0.2, 0.2)))
    return pos, nor, col


def escribir_glb(ruta, partes):
    binario = bytearray()
    js = {'asset': {'version': '2.0', 'generator': 'armas2glb (STF V4)', 'copyright': 'Quaternius, CC0 1.0'},
          'scene': 0, 'scenes': [{'nodes': list(range(len(partes)))}], 'nodes': [], 'meshes': [],
          'materials': [{'name': 'arma', 'pbrMetallicRoughness': {'metallicFactor': 0.35, 'roughnessFactor': 0.55}, 'doubleSided': True}],
          'accessors': [], 'bufferViews': []}

    def accesor(datos, con_limites):
        js['bufferViews'].append({'buffer': 0, 'byteOffset': len(binario), 'byteLength': len(datos) * 12, 'target': 34962})
        for v in datos:
            binario.extend(struct.pack('<3f', *v))
        a = {'bufferView': len(js['bufferViews']) - 1, 'componentType': 5126, 'count': len(datos), 'type': 'VEC3'}
        if con_limites:
            a['min'] = [min(v[i] for v in datos) for i in range(3)]
            a['max'] = [max(v[i] for v in datos) for i in range(3)]
        js['accessors'].append(a)
        return len(js['accessors']) - 1

    for nombre, (pos, nor, col) in partes:
        prim = {'attributes': {'POSITION': accesor(pos, True), 'NORMAL': accesor(nor, False), 'COLOR_0': accesor(col, False)}, 'material': 0}
        js['meshes'].append({'name': nombre, 'primitives': [prim]})
        js['nodes'].append({'name': nombre, 'mesh': len(js['meshes']) - 1})
    js['buffers'] = [{'byteLength': len(binario)}]
    texto = json.dumps(js, separators=(',', ':')).encode()
    texto += b' ' * (-len(texto) % 4)
    total = 12 + 8 + len(texto) + 8 + len(binario)
    with open(ruta, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, total))
        f.write(struct.pack('<I4s', len(texto), b'JSON') + texto)
        f.write(struct.pack('<I4s', len(binario), b'BIN\0') + binario)


def main():
    origen, salida = sys.argv[1:3]
    os.makedirs(salida, exist_ok=True)
    for archivo, (modelo, escala, ancho, (gx, gy), (movil, (x0, x1), material, (y0, y1))) in ARMAS.items():
        verts, caras, mats = leer(origen, modelo)
        cuerpo, pieza = [], []
        for grupo in trozos(verts, caras):
            ids = {i for f, _ in grupo for i in f}
            xs, ys = [verts[i][0] for i in ids], [verts[i][1] for i in ids]
            es_movil = (min(xs) >= x0 and max(xs) <= x1 and min(ys) >= y0 and max(ys) <= y1
                        and (material is None or all(m == material for _, m in grupo)))
            (pieza if es_movil else cuerpo).extend(grupo)
        mag = cargador(archivo, verts, mats)
        # OBJ: cañón +X, ancho Z  ->  juego: cañón +Z, ancho X (giro, sin espejar)
        nuevos = [(-z * escala * ancho, (y - gy) * escala, (x - gx) * escala) for x, y, z in verts]
        partes = [('cuerpo', malla(nuevos, cuerpo, mats))]
        if pieza:
            partes.append((movil, malla(nuevos, pieza, mats)))
        if mag:
            partes.append(('cargador', malla(nuevos, mag, mats)))
        ruta = os.path.join(salida, archivo + '.glb')
        escribir_glb(ruta, partes)
        todos = [v for _, (p, _, _) in partes for v in p]
        print(archivo, 'triángulos:', [(n, len(p) // 3) for n, (p, _, _) in partes],
              'cañón z:', round(max(v[2] for v in todos), 3), 'culata z:', round(min(v[2] for v in todos), 3))


main()
