"""Convierte los modelos elegidos del "Ultimate Nature Pack" de Quaternius (OBJ+MTL) a GLB.

    python -I naturaleza2glb.py <carpeta OBJ del pack> <carpeta de salida>

Cada GLB lleva un solo material con color por vértice (1 llamada de dibujo) y las normales del OBJ.
Las unidades se dejan como están: el juego escala cada modelo (Vegetation3D.js y Decor3D.js).
"""
import json
import os
import struct
import sys

MODELOS = [
    'PineTree_1', 'PineTree_2', 'PineTree_3', 'PineTree_4', 'PineTree_5',
    'PineTree_Snow_1', 'PineTree_Snow_2', 'PineTree_Snow_3',
    'CommonTree_1', 'CommonTree_2', 'CommonTree_3', 'CommonTree_4', 'BirchTree_1', 'BirchTree_3',
    'Rock_3', 'Rock_4', 'Rock_6', 'Rock_Moss_3', 'Rock_Moss_5', 'Rock_Snow_3', 'Rock_Snow_5', 'Rock_Snow_6',
    'Cactus_1', 'Cactus_2', 'Cactus_4',
    'Bush_1', 'Bush_2', 'BushBerries_1', 'Bush_Snow_1', 'Plant_1', 'Plant_3', 'Grass', 'Grass_Short', 'Flowers',
    'CactusFlower_1', 'TreeStump', 'TreeStump_Moss', 'TreeStump_Snow', 'WoodLog', 'WoodLog_Moss', 'WoodLog_Snow',
]
# Colores (lineales) retocados: los del pack son muy oscuros para la luz del juego. El resto, x2.
COLORES = {
    'Green': (0.10, 0.27, 0.05), 'DarkGreen': (0.05, 0.16, 0.04), 'Wood': (0.17, 0.09, 0.05),
    'Rock': (0.27, 0.28, 0.30), 'Snow': (0.80, 0.84, 0.90),
}


def leer(carpeta, nombre):
    mats, cur = {}, None
    with open(os.path.join(carpeta, nombre + '.mtl')) as f:
        for linea in f:
            p = linea.split()
            if p and p[0] == 'newmtl':
                cur = p[1]
            elif p and p[0] == 'Kd':
                mats[cur] = COLORES.get(cur) or tuple(min(1.0, float(x) * 2) for x in p[1:4])
    v, vn, verts, indices, vistos, cur = [], [], [], [], {}, None
    with open(os.path.join(carpeta, nombre + '.obj')) as f:
        for linea in f:
            p = linea.split()
            if not p:
                continue
            if p[0] == 'v':
                v.append(tuple(float(x) for x in p[1:4]))
            elif p[0] == 'vn':
                vn.append(tuple(float(x) for x in p[1:4]))
            elif p[0] == 'usemtl':
                cur = p[1]
            elif p[0] == 'f':
                cara = []
                for esquina in p[1:]:
                    s = esquina.split('/')
                    clave = (int(s[0]) - 1, int(s[2]) - 1, cur)
                    if clave not in vistos:
                        vistos[clave] = len(verts)
                        verts.append((v[clave[0]], vn[clave[1]], mats.get(cur, (0.5, 0.5, 0.5))))
                    cara.append(vistos[clave])
                for i in range(1, len(cara) - 1):
                    indices += [cara[0], cara[i], cara[i + 1]]
    return verts, indices


def glb(verts, indices, ruta):
    datos = [b''.join(struct.pack('<3f', *x[c]) for x in verts) for c in range(3)]
    datos.append(struct.pack('<%dI' % len(indices), *indices))
    vistas, off = [], 0
    for i, d in enumerate(datos):
        vistas.append({'buffer': 0, 'byteOffset': off, 'byteLength': len(d), 'target': 34963 if i == 3 else 34962})
        off += len(d)
    pos = [x[0] for x in verts]
    acc = [{'bufferView': i, 'componentType': 5126, 'count': len(verts), 'type': 'VEC3'} for i in range(3)]
    acc[0]['min'] = [min(p[i] for p in pos) for i in range(3)]
    acc[0]['max'] = [max(p[i] for p in pos) for i in range(3)]
    acc.append({'bufferView': 3, 'componentType': 5125, 'count': len(indices), 'type': 'SCALAR'})
    js = json.dumps({
        'asset': {'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': [0]}], 'nodes': [{'mesh': 0}],
        'meshes': [{'primitives': [{'attributes': {'POSITION': 0, 'NORMAL': 1, 'COLOR_0': 2}, 'indices': 3, 'material': 0}]}],
        'materials': [{'name': 'color', 'doubleSided': True, 'pbrMetallicRoughness': {'metallicFactor': 0, 'roughnessFactor': 0.9}}],
        'buffers': [{'byteLength': off}], 'bufferViews': vistas, 'accessors': acc,
    }, separators=(',', ':')).encode()
    js += b' ' * (-len(js) % 4)
    binario = b''.join(datos)
    with open(ruta, 'wb') as f:
        f.write(struct.pack('<4sII', b'glTF', 2, 28 + len(js) + len(binario)))
        f.write(struct.pack('<I4s', len(js), b'JSON') + js)
        f.write(struct.pack('<I4s', len(binario), b'BIN\x00') + binario)


if __name__ == '__main__':
    origen, destino = sys.argv[1], sys.argv[2]
    os.makedirs(destino, exist_ok=True)
    for nombre in MODELOS:
        glb(*leer(origen, nombre), os.path.join(destino, nombre + '.glb'))
    print(len(MODELOS), 'modelos en', destino)
