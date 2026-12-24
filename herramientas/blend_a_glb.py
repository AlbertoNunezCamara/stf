# Convierte un .blend con un personaje en un .glb listo para el juego. Lo normal es arrastrar el .blend
# encima de blend_a_glb.bat. A mano:
#   blender -b --disable-autoexec personaje.blend -P blend_a_glb.py -- [--salida X.glb] [--textura 1024]
#                                                                       [--rugosidad 0.8] [--clave Nombre=1]
#                                                                       [--credito "mía"] [--carpeta DIR]
# Con --credito (o la variable STF_CREDITO, que pregunta el .bat) la skin entra en el juego: el .glb va a
# models/skins con un nombre válido y su línea a skins.json. Sin él, solo sale el .glb al lado del .blend.
# El .blend no se modifica. Usa solo modelos tuyos o con licencia que lo permita.
import argparse, json, os, re, sys, unicodedata
import bpy

ap = argparse.ArgumentParser(prog='blend_a_glb')
ap.add_argument('--salida')
ap.add_argument('--textura', type=int, default=1024, help='lado máximo de las texturas')
ap.add_argument('--rugosidad', type=float, default=0.8)
ap.add_argument('--clave', action='append', default=[], help='valor de una Shape Key: Nombre=1')
ap.add_argument('--credito', default=os.environ.get('STF_CREDITO', ''), help='autor y licencia: sin esto no entra en el juego')
ap.add_argument('--carpeta', default=os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'nuevo_simulador', 'models', 'skins'))
op = ap.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
avisos = []

COLOR = re.compile(r'(^|[_\-. ])(d|diff|diffuse|albedo|basecolou?r|base_colou?r|colou?r|col|bc)$', re.I)
NORMAL = re.compile(r'(^|[_\-. ])(n|nrm|nor|norm|normal|normals|normalgl)$', re.I)
base = lambda n: re.sub(r'\.(png|jpe?g|tga|webp|exr|tiff?|bmp)$', '', re.sub(r'\.\d{3}$', '', n), flags=re.I)
palabras = lambda n: set(w for w in re.split(r'[^a-z0-9]+', re.sub(r'([a-z])([A-Z])', r'\1 \2', n).lower()) if len(w) > 2)

def parecido(a, b):      # letras en común de las palabras (body ~ treasurebody)
    return sum(len(x) for x in palabras(a) if any(x in y or y in x for y in palabras(b)))

def sigue(enchufe, visto=None):   # imagen que llega a una entrada, siguiendo los cables hacia atrás
    visto = visto if visto is not None else set()
    for l in enchufe.links:
        n = l.from_node
        if n in visto: continue
        visto.add(n)
        if n.type == 'TEX_IMAGE' and n.image: return n.image
        for i in n.inputs:
            r = sigue(i, visto)
            if r: return r
    return None

def imagenes(mat):
    nodos = mat.node_tree.nodes if mat.node_tree else []
    return list({n.image.name: n.image for n in nodos if n.type == 'TEX_IMAGE' and n.image and min(n.image.size) >= 64}.values())

def elige(mat, patron):
    c = [i for i in imagenes(mat) if patron.search(base(i.name))]
    return max(c, key=lambda i: (parecido(mat.name, base(i.name)), i.size[0] * i.size[1]), default=None)

def achica(img):
    lado = max(img.size)
    if lado > op.textura:
        k = op.textura / lado
        img.scale(max(1, round(img.size[0] * k)), max(1, round(img.size[1] * k)))

def arregla(mat):
    color = normal = None
    tinte = tuple(mat.diffuse_color)
    if mat.node_tree:
        sal = next((n for n in mat.node_tree.nodes if n.type == 'OUTPUT_MATERIAL' and n.is_active_output), None)
        bsdf = sal and sal.inputs['Surface'].links and sal.inputs['Surface'].links[0].from_node
        if bsdf and bsdf.type == 'BSDF_PRINCIPLED':      # ya usa el material estándar: se respeta lo que tenga
            directo = bsdf.inputs['Base Color'].links and bsdf.inputs['Base Color'].links[0].from_node
            if directo and directo.type == 'TEX_IMAGE': color = directo.image
            elif not directo: tinte = tuple(bsdf.inputs['Base Color'].default_value)
            normal = sigue(bsdf.inputs['Normal'])
    color = color or elige(mat, COLOR)
    normal = normal or elige(mat, NORMAL)
    if not color: avisos.append(f'{mat.name}: no encuentro su textura de color; sale con un color liso')
    if not mat.node_tree: mat.use_nodes = True
    t = mat.node_tree
    t.nodes.clear()
    out, b = t.nodes.new('ShaderNodeOutputMaterial'), t.nodes.new('ShaderNodeBsdfPrincipled')
    t.links.new(b.outputs['BSDF'], out.inputs['Surface'])
    b.inputs['Metallic'].default_value = 0
    b.inputs['Roughness'].default_value = op.rugosidad
    if color:
        n = t.nodes.new('ShaderNodeTexImage'); n.image = color; achica(color)
        t.links.new(n.outputs['Color'], b.inputs['Base Color'])
    else: b.inputs['Base Color'].default_value = tinte
    if normal:
        n, m = t.nodes.new('ShaderNodeTexImage'), t.nodes.new('ShaderNodeNormalMap')
        normal.colorspace_settings.name = 'Non-Color'; n.image = normal; achica(normal)
        t.links.new(n.outputs['Color'], m.inputs['Color']); t.links.new(m.outputs['Normal'], b.inputs['Normal'])
    print(f'  · {mat.name}: color = {color.name if color else "liso"}, relieve = {normal.name if normal else "no"}')

def fija_claves(o):      # deja la malla con la forma que tenga puesta y quita las Shape Keys
    me = o.data
    if not me.shape_keys: return
    for c in op.clave:
        n, _, v = c.partition('=')
        if n in me.shape_keys.key_blocks:
            me.shape_keys.key_blocks[n].value = float(v or 1); print(f'  · {o.name}: {n} = {v or 1}')
    o.active_shape_key_index = 0
    mezcla = o.shape_key_add(name='_final', from_mix=True)
    co = [0.0] * (len(me.vertices) * 3)
    mezcla.data.foreach_get('co', co)
    o.shape_key_clear()
    me.vertices.foreach_set('co', co)
    me.update()

def valido(nombre):      # «Mi Skin (Niño)» -> mi_skin_nino
    s = unicodedata.normalize('NFKD', nombre).encode('ascii', 'ignore').decode().lower()
    return re.sub(r'[^a-z0-9]+', '_', s).strip('_') or 'skin'

class Registro:          # models/skins/skins.json: se lee antes de exportar, para no dejar nada a medias
    def __init__(self, nombre):
        self.ruta = os.path.join(os.path.abspath(op.carpeta), 'skins.json')
        try:
            with open(self.ruta, encoding='utf-8-sig') as f: self.texto = f.read()
            self.lista = json.loads(self.texto)
            assert isinstance(self.lista, list)
        except Exception as e: sys.exit(f'✖ No puedo leer {self.ruta}, arréglalo antes: {e}')
        self.nombre = ' '.join(nombre.split())
        self.id = b = valido(nombre); n = 2
        # (la misma skin otra vez: se actualiza. Un personaje propio con ese nombre, o un archivo ajeno: mi_skin_2)
        while True:
            self.ya = next((s for s in self.lista if s.get('id') == self.id), None)
            if self.ya and self.ya.get('file'): self.archivo = self.ya['file']; break
            self.archivo = self.id + '.glb'
            if not self.ya and not any(self.archivo.lower() == str(x.get('file', '')).lower() for s in self.lista for x in [s, *s.get('styles', [])]): break
            self.id = f'{b}_{n}'; n += 1
        self.glb = os.path.join(os.path.dirname(self.ruta), self.archivo)

    def apunta(self):
        if self.ya: return f'actualizada en skins.json (id «{self.id}»; su nombre y su visible, como estaban)'
        linea = json.dumps({'id': self.id, 'name': self.nombre, 'visible': True, 'file': self.archivo, 'credit': op.credito.strip()}, ensure_ascii=False)
        i = self.texto.rindex(']')
        nuevo = self.texto[:i].rstrip() + (',' if self.lista else '') + '\n    { ' + linea[1:-1] + ' }\n' + self.texto[i:]
        assert len(json.loads(nuevo)) == len(self.lista) + 1
        with open(self.ruta + '.tmp', 'w', encoding='utf-8', newline='\n') as f: f.write(nuevo)
        os.replace(self.ruta + '.tmp', self.ruta)
        return f'añadida a skins.json (id «{self.id}», nombre «{self.nombre}», visible)'

def main():
    if not bpy.data.filepath: sys.exit('✖ No hay ningún .blend abierto')
    nombre = os.path.splitext(os.path.basename(bpy.data.filepath))[0]
    reg = Registro(nombre) if op.credito.strip() and not op.salida else None
    vl = bpy.context.view_layer
    visibles = [o for o in vl.objects if o.visible_get()]
    mallas = [o for o in visibles if o.type == 'MESH' and o.find_armature()]
    esq = {o.find_armature() for o in mallas}
    if not mallas: sys.exit('✖ No hay ninguna malla con esqueleto: ponle huesos antes (por ejemplo, en Mixamo)')
    if len(esq) > 1: avisos.append(f'hay {len(esq)} esqueletos: oculta los que sobren y repite')
    if bpy.context.object and bpy.context.object.mode != 'OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
    print('Materiales:')
    for m in {s.material.name: s.material for o in mallas for s in o.material_slots if s.material}.values(): arregla(m)
    for o in mallas:
        if o.data.users > 1: o.data = o.data.copy()
        fija_claves(o)
        for uv in [u.name for u in o.data.uv_layers if not u.active_render]: o.data.uv_layers.remove(o.data.uv_layers[uv])
    for o in vl.objects: o.select_set(o in mallas or o in esq)
    vl.objects.active = next(iter(esq))
    destino = os.path.abspath(op.salida or os.path.join(os.path.dirname(bpy.data.filepath), valido(nombre) + '.glb'))
    if reg: destino = reg.glb
    tmp = destino[:-4] + '.tmp.glb'      # (si algo falla, no se pisa el que hubiera)
    pide = dict(export_format='GLB', use_selection=True, export_skins=True, export_animations=False, export_morph=False,
                export_vertex_color='NONE', export_rest_position_armature=True, export_yup=True)
    hay = bpy.ops.export_scene.gltf.get_rna_type().properties.keys()
    bpy.ops.export_scene.gltf(filepath=tmp, **{k: v for k, v in pide.items() if k in hay})
    tris = sum(len(p.vertices) - 2 for o in mallas for p in o.data.polygons)
    os.replace(tmp, destino)
    mb = os.path.getsize(destino) / 1e6
    if tris > 20000: avisos.append(f'{tris} triángulos: para publicarla mejor menos de 20.000')
    if mb > 5: avisos.append(f'{mb:.1f} MB: para publicarla mejor menos de 5')
    print(f'\n✔ {destino}\n  {len(mallas)} mallas, {tris} triángulos, {mb:.1f} MB')
    print('  ' + reg.apunta() if reg else '  No está en el juego: solo es el archivo .glb')
    for a in avisos: print('  ⚠ ' + a)

try: main()
except SystemExit as e:
    if e.code: print(e.code)
    sys.exit(1 if e.code else 0)
except Exception as e:
    import traceback; traceback.print_exc(); print(f'✖ No se pudo convertir: {e}'); sys.exit(1)
