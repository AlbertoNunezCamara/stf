"""Prepara dos packs de Sketchfab (CC-BY 4.0) para el juego: abetos y rocas, cada uno en un solo GLB.

    python -I abetos_rocas2glb.py <carpeta del pack de rocas> <carpeta del pack de abetos> <carpeta de salida>

- Abetos ("Realistic fir trees pack", LOLIPOP): de cada abeto elegido se queda la versión LOD2 (cerca) y
  el cartel LOD3 (lejos); texturas a 1024 (corteza, ramas) y 256 (carteles), sin mapas de normales.
- Rocas ("Free Pack - Rocks Stylized", PolyOne Studio): las 11 piedras con la textura a 1024.
Se hornean las transformaciones de los nodos y cada pieza queda con el pie en el origen (y = 0).
"""
import io
import json
import os
import struct
import sys

import numpy as np
from PIL import Image

ARBOLES = {1: 'abeto_1', 2: 'abeto_2', 3: 'abeto_3', 6: 'abeto_4'}   # nº en el pack -> nombre en el GLB
NCOMP = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}
DTYPE = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}


class Pack:
    def __init__(self, carpeta):
        self.dir = carpeta
        self.g = json.load(open(os.path.join(carpeta, 'scene.gltf')))
        self.bin = open(os.path.join(carpeta, self.g['buffers'][0]['uri']), 'rb').read()
        self.parent = {}
        for i, n in enumerate(self.g['nodes']):
            for c in n.get('children', []):
                self.parent[c] = i

    def nodo(self, nombre):
        return next(i for i, n in enumerate(self.g['nodes']) if n.get('name') == nombre)

    def mundo(self, i):
        n, m = self.g['nodes'][i], np.eye(4)
        if 'matrix' in n:
            m = np.array(n['matrix']).reshape(4, 4).T
        else:
            if 'scale' in n:
                m = np.diag([*n['scale'], 1.0]) @ m
            if 'rotation' in n:
                x, y, z, w = n['rotation']
                r = np.eye(4)
                r[:3, :3] = [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                             [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                             [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]]
                m = r @ m
            if 'translation' in n:
                t = np.eye(4)
                t[:3, 3] = n['translation']
                m = t @ m
        return self.mundo(self.parent[i]) @ m if i in self.parent else m

    def mallas(self, raiz):
        """Nodos con malla que cuelgan de `raiz` (o la propia)."""
        out, pila = [], [raiz]
        while pila:
            i = pila.pop()
            if 'mesh' in self.g['nodes'][i]:
                out.append(i)
            pila += self.g['nodes'][i].get('children', [])
        return sorted(out)

    def acceso(self, k):
        a = self.g['accessors'][k]
        bv = self.g['bufferViews'][a['bufferView']]
        dt, nc = np.dtype(DTYPE[a['componentType']]), NCOMP[a['type']]
        paso = bv.get('byteStride') or dt.itemsize * nc
        base = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
        return np.ndarray((a['count'], nc), dt, self.bin, base, (paso, dt.itemsize)).copy()


def trozos(pack, raiz):
    """[(posiciones, normales, uv, índices, nombre del material)] con la transformación del mundo horneada."""
    out = []
    for i in pack.mallas(raiz):
        m = pack.mundo(i)
        m3 = np.linalg.inv(m[:3, :3]).T
        for p in pack.g['meshes'][pack.g['nodes'][i]['mesh']]['primitives']:
            a = p['attributes']
            pos = pack.acceso(a['POSITION']).astype(np.float64)
            pos = pos @ m[:3, :3].T + m[:3, 3]
            nor = pack.acceso(a['NORMAL']).astype(np.float64) @ m3.T
            nor /= np.linalg.norm(nor, axis=1, keepdims=True) + 1e-12
            idx = pack.acceso(p['indices']).reshape(-1, 3).astype(np.uint32)
            if np.linalg.det(m[:3, :3]) < 0:
                idx = idx[:, ::-1]
            out.append([pos, nor, pack.acceso(a['TEXCOORD_0']), idx.reshape(-1), pack.g['materials'][p['material']]['name']])
    return out


def al_suelo(lista):
    """Pie en y = 0 y centro en x, z = 0 (todas las piezas de un mismo modelo se mueven igual)."""
    pts = np.concatenate([t[0] for t in lista])
    lo, hi = pts.min(axis=0), pts.max(axis=0)
    for t in lista:
        t[0] = t[0] - [(lo[0] + hi[0]) / 2, lo[1], (lo[2] + hi[2]) / 2]


class Salida:
    def __init__(self):
        self.bin, self.vistas, self.acc, self.mats, self.texs, self.imgs, self.mallas, self.nodos = bytearray(), [], [], [], [], [], [], []
        self.mat_id = {}

    def vista(self, datos, target=None):
        while len(self.bin) % 4:
            self.bin.append(0)
        v = {'buffer': 0, 'byteOffset': len(self.bin), 'byteLength': len(datos)}
        if target:
            v['target'] = target
        self.bin += datos
        self.vistas.append(v)
        return len(self.vistas) - 1

    def textura(self, imagen, formato):
        b = io.BytesIO()
        imagen.save(b, formato, **({'quality': 85} if formato == 'JPEG' else {'optimize': True}))
        self.imgs.append({'bufferView': self.vista(b.getvalue()), 'mimeType': 'image/jpeg' if formato == 'JPEG' else 'image/png'})
        self.texs.append({'sampler': 0, 'source': len(self.imgs) - 1})
        return len(self.texs) - 1

    def material(self, clave, crear):
        if clave not in self.mat_id:
            self.mats.append(crear())
            self.mat_id[clave] = len(self.mats) - 1
        return self.mat_id[clave]

    def pieza(self, nombre, lista, mat_de):
        prims = []
        for pos, nor, uv, idx, mat in lista:
            ids = []
            for datos, tipo, tgt, extra in ((pos.astype('<f4'), 'VEC3', 34962, True), (nor.astype('<f4'), 'VEC3', 34962, False),
                                           (uv.astype('<f4'), 'VEC2', 34962, False), (idx.astype('<u4'), 'SCALAR', 34963, False)):
                a = {'bufferView': self.vista(datos.tobytes(), tgt), 'componentType': 5125 if tipo == 'SCALAR' else 5126,
                     'count': len(datos) if tipo == 'SCALAR' else len(datos), 'type': tipo}
                if extra:
                    a['min'], a['max'] = datos.min(axis=0).tolist(), datos.max(axis=0).tolist()
                self.acc.append(a)
                ids.append(len(self.acc) - 1)
            prims.append({'attributes': {'POSITION': ids[0], 'NORMAL': ids[1], 'TEXCOORD_0': ids[2]}, 'indices': ids[3], 'material': mat_de(mat)})
        self.mallas.append({'name': nombre, 'primitives': prims})
        self.nodos.append({'name': nombre, 'mesh': len(self.mallas) - 1})

    def guardar(self, ruta):
        js = json.dumps({
            'asset': {'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': list(range(len(self.nodos)))}], 'nodes': self.nodos,
            'meshes': self.mallas, 'materials': self.mats, 'textures': self.texs, 'images': self.imgs,
            'samplers': [{'magFilter': 9729, 'minFilter': 9987, 'wrapS': 10497, 'wrapT': 10497}],
            'buffers': [{'byteLength': len(self.bin)}], 'bufferViews': self.vistas, 'accessors': self.acc,
        }, separators=(',', ':')).encode()
        js += b' ' * (-len(js) % 4)
        binario = bytes(self.bin) + b'\0' * (-len(self.bin) % 4)
        with open(ruta, 'wb') as f:
            f.write(struct.pack('<4sII', b'glTF', 2, 28 + len(js) + len(binario)))
            f.write(struct.pack('<I4s', len(js), b'JSON') + js)
            f.write(struct.pack('<I4s', len(binario), b'BIN\x00') + binario)
        print(ruta, round(os.path.getsize(ruta) / 1e6, 2), 'MB')


def material(tex, alfa=False):
    m = {'doubleSided': True, 'pbrMetallicRoughness': {'baseColorTexture': {'index': tex}, 'metallicFactor': 0, 'roughnessFactor': 0.9}}
    if alfa:
        m.update(alphaMode='MASK', alphaCutoff=0.5)
    return m


def imagen(pack, nombre, lado, modo):
    im = Image.open(os.path.join(pack.dir, 'textures', nombre)).convert(modo)
    return im.resize((lado, int(lado * im.height / im.width)), Image.LANCZOS)


def rocas(carpeta, destino):
    pack, s = Pack(carpeta), Salida()
    tex = s.textura(imagen(pack, 'RocksStylized_M_baseColor.png', 1024, 'RGB'), 'JPEG')
    for n in range(1, 12):
        lista = trozos(pack, pack.nodo('SM_Rocks_%02d' % n))
        al_suelo(lista)
        s.pieza('roca_%02d' % n, lista, lambda _: s.material('roca', lambda: material(tex)))
    s.guardar(os.path.join(destino, 'rocas.glb'))


def abetos(carpeta, destino):
    pack, s = Pack(carpeta), Salida()
    corteza = s.textura(imagen(pack, 'Bark_Mat_baseColor.png', 512, 'RGB'), 'JPEG')
    ramas = s.textura(imagen(pack, 'Brunches_Mat_baseColor.png', 1024, 'RGBA'), 'PNG')
    for n, nombre in ARBOLES.items():
        pre = 'Christmas tree' + ('' if n == 1 else '_%d' % n)
        cerca = trozos(pack, pack.nodo(pre + '_LOD2'))
        lejos = trozos(pack, pack.nodo(pre + '_LOD3'))
        al_suelo(cerca)
        al_suelo(lejos)
        cartel = s.textura(imagen(pack, 'Christmas_tree_%d_Billboard_Mat_baseColor.png' % n, 256, 'RGBA'), 'PNG')

        def mat_de(m, cartel=cartel):
            if m == 'Bark_Mat':
                return s.material('corteza', lambda: material(corteza))
            if m == 'Brunches_Mat':
                return s.material('ramas', lambda: material(ramas, True))
            return s.material(m, lambda: material(cartel, True))
        s.pieza(nombre + '_cerca', cerca, mat_de)
        s.pieza(nombre + '_lejos', lejos, mat_de)
    s.guardar(os.path.join(destino, 'abetos.glb'))


if __name__ == '__main__':
    os.makedirs(sys.argv[3], exist_ok=True)
    rocas(sys.argv[1], sys.argv[3])
    abetos(sys.argv[2], sys.argv[3])
