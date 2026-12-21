# Furgoneta de reinicio (models/furgoneta/reinicio.glb). Delante = Blender -Y. Metros.
import bpy, sys, math
OUT, PNG = sys.argv[sys.argv.index('--') + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
def mat(name, c, rough=0.6, metal=0.0, emit=None, k=0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*c, 1); b.inputs['Roughness'].default_value = rough; b.inputs['Metallic'].default_value = metal
    if emit: b.inputs['Emission Color'].default_value = (*emit, 1); b.inputs['Emission Strength'].default_value = k
    return m
blue = mat('chapa', (0.015, 0.23, 0.42), 0.35, 0.15)
white = mat('blanco', (0.8, 0.84, 0.86), 0.45)
dark = mat('oscuro', (0.025, 0.028, 0.035), 0.8)
metal = mat('metal', (0.36, 0.39, 0.43), 0.35, 0.6)
glass = mat('cristal', (0.03, 0.07, 0.11), 0.08, 0.3)
glow = mat('luz', (0.1, 0.75, 1.0), 0.4, 0, (0.08, 0.7, 1.0), 2.2)
lamp = mat('faro', (1, 0.93, 0.75), 0.3, 0, (1, 0.85, 0.55), 1.2)
red = mat('piloto', (0.6, 0.03, 0.03), 0.4, 0, (1, 0.05, 0.03), 0.6)
def put(o, m, bev=0):
    o.data.materials.append(m)
    if bev:
        bpy.context.view_layer.objects.active = o; bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        b = o.modifiers.new('b', 'BEVEL'); b.width = bev; b.segments = 2; bpy.ops.object.modifier_apply(modifier='b')
    return o
def box(sx, sy, sz, loc, m, rot=(0, 0, 0), bev=0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot); o = bpy.context.object; o.scale = (sx, sy, sz); return put(o, m, bev)
def cyl(r, h, loc, m, rot=(0, 0, 0), v=20, r2=None):
    bpy.ops.mesh.primitive_cone_add(radius1=r, radius2=r if r2 is None else r2, depth=h, location=loc, rotation=rot, vertices=v); return put(bpy.context.object, m)
def torus(R, r, loc, m, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_torus_add(major_radius=R, minor_radius=r, location=loc, rotation=rot, major_segments=28, minor_segments=8); return put(bpy.context.object, m)
def prism(prof, w, m, bev=0):   # perfil (y, z) estirado a lo ancho
    n = len(prof); vs = [(-w / 2, y, z) for y, z in prof] + [(w / 2, y, z) for y, z in prof]
    fs = [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))] + [(i, i + n, (i + 1) % n + n, (i + 1) % n) for i in range(n)]
    me = bpy.data.meshes.new('p'); me.from_pydata(vs, [], fs); me.validate(); o = bpy.data.objects.new('p', me); bpy.context.collection.objects.link(o)
    bpy.context.view_layer.objects.active = o; o.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.mesh.normals_make_consistent(inside=False); bpy.ops.object.mode_set(mode='OBJECT')
    return put(o, m, bev)
H = math.pi / 2
W = 2.1
# Bajos y carrocería: morro corto, parabrisas inclinado y caja alta
box(1.9, 5.0, 0.3, (0, 0.05, 0.5), dark)
prism([(-2.6, 0.55), (-2.65, 1.12), (-2.45, 1.3), (-1.85, 1.42), (-1.2, 2.38), (-1.0, 2.5), (2.55, 2.5), (2.65, 2.4), (2.65, 0.55)], W, blue, 0.05)
prism([(-1.05, 2.5), (-0.85, 2.62), (2.4, 2.62), (2.5, 2.5)], W - 0.12, white, 0.02)          # techo
for x in (-1, 1): box(0.03, 5.1, 0.2, (x * (W / 2 + 0.005), 0.0, 1.0), white)                 # banda blanca
for x in (-1, 1): box(0.035, 5.1, 0.05, (x * (W / 2 + 0.008), 0.0, 1.14), glow)               # y su filo de luz
# Parabrisas y ventanillas
a = math.atan2(0.96, 0.65)
box(W - 0.3, 0.98, 0.03, (0, -1.545, 1.915), glass, (a, 0, 0))
box(0.05, 0.98, 0.04, (0, -1.55, 1.92), dark, (a, 0, 0))
for x in (-1, 1):
    s = x * (W / 2 + 0.006)
    v = [(-1.5, 1.5), (-1.02, 2.2), (-0.35, 2.2), (-0.35, 1.5)]
    o = prism(v, 0.02, glass); o.location.x = s
    for y in (-1.62, -0.25): box(0.015, 0.02, 1.4 if y > -1 else 0.7, (s, y, 1.4 if y > -1 else 1.02), dark)   # juntas de la puerta
    box(0.04, 0.2, 0.05, (s, -0.45, 1.32), metal)                                              # tirador
    box(0.2, 0.08, 0.28, (x * (W / 2 + 0.14), -1.45, 1.62), dark, bev=0.02)                    # espejo
# Costado: pantalla con un pulso de luz (el corazón que vuelve) y rejilla
for x in (-1, 1):
    s = x * (W / 2 + 0.02)
    box(0.05, 2.0, 0.92, (s, 1.2, 1.84), metal, bev=0.015)
    box(0.06, 1.86, 0.78, (s, 1.2, 1.84), dark)
    pts = [(0.36, 1.84), (0.8, 1.84), (0.97, 2.02), (1.14, 1.55), (1.32, 2.15), (1.48, 1.72), (1.6, 1.84), (2.04, 1.84)]
    for (y0, z0), (y1, z1) in zip(pts, pts[1:]):
        L = math.hypot(y1 - y0, z1 - z0)
        box(0.03, L + 0.04, 0.055, (s + x * 0.03, (y0 + y1) / 2, (z0 + z1) / 2), glow, (math.atan2(z1 - z0, y1 - y0), 0, 0))
# Morro: parrilla, faros, parachoques; defensa trasera
box(1.1, 0.05, 0.34, (0, -2.65, 0.93), dark)
for k in range(3): box(1.02, 0.04, 0.035, (0, -2.68, 0.83 + k * 0.1), metal)
for x in (-0.8, 0.8):
    cyl(0.19, 0.08, (x, -2.65, 0.95), metal, (H, 0, 0)); cyl(0.145, 0.1, (x, -2.66, 0.95), lamp, (H, 0, 0))
box(W + 0.08, 0.2, 0.24, (0, -2.7, 0.55), metal, bev=0.04)
box(W + 0.08, 0.2, 0.24, (0, 2.7, 0.55), metal, bev=0.04)
# Trasera: portón, pilotos y el lector de tarjetas
box(0.02, 0.02, 1.7, (0, 2.66, 1.5), dark)
for x in (-0.9, 0.9): box(0.14, 0.05, 0.42, (x, 2.66, 1.1), red)
for x in (-0.48, 0.48): box(0.62, 0.02, 0.5, (x, 2.66, 2.0), glass)
box(0.5, 0.16, 0.6, (0.45, 2.72, 1.28), white, bev=0.03)
box(0.36, 0.03, 0.05, (0.45, 2.81, 1.4), dark); box(0.36, 0.03, 0.16, (0.45, 2.81, 1.22), glow)
# Ruedas con aletas
for x in (-1, 1):
    for y in (-1.75, 1.7):
        cyl(0.5, 0.06, (x * (W / 2 - 0.005), y, 0.48), dark, (0, H, 0), 24)
        cyl(0.42, 0.28, (x * (W / 2 - 0.06), y, 0.42), dark, (0, H, 0), 24)
        cyl(0.24, 0.3, (x * (W / 2 - 0.055), y, 0.42), metal, (0, H, 0), 12); cyl(0.08, 0.33, (x * (W / 2 - 0.05), y, 0.42), glow, (0, H, 0), 10)
# Techo: emisor (bobina de tres anillos con el núcleo de luz), baterías y cables
Y = 1.0
cyl(0.78, 0.14, (0, Y, 2.68), metal, v=28); cyl(0.66, 0.1, (0, Y, 2.8), dark, v=28)
torus(0.62, 0.05, (0, Y, 2.86), glow)
cyl(0.2, 1.0, (0, Y, 3.25), glow, r2=0.1)
for z, R in ((3.0, 0.42), (3.25, 0.36), (3.5, 0.3)): torus(R, 0.045, (0, Y, z), metal)
for k in range(3):
    t = k * 2 * math.pi / 3 + 0.5; box(0.06, 0.06, 0.85, (0.42 * math.cos(t), Y + 0.42 * math.sin(t), 3.2), dark, (0, 0, t))
torus(0.2, 0.05, (0, Y, 3.76), white)
for x in (-0.5, 0.5): box(0.5, 0.7, 0.26, (x, -0.35, 2.74), dark, bev=0.03); box(0.36, 0.04, 0.05, (x, -0.71, 2.76), glow)
for x in (-0.3, 0.3): cyl(0.035, 0.6, (x, 0.2, 2.68), dark, (H, 0, 0), 8)
cyl(0.02, 1.1, (-0.85, 2.2, 3.15), metal, v=6); cyl(0.05, 0.08, (-0.85, 2.2, 3.72), red, v=8)
bpy.ops.object.select_all(action='SELECT'); bpy.context.view_layer.objects.active = bpy.context.selected_objects[0]; bpy.ops.object.join()
o = bpy.context.object; o.name = 'reinicio'; bpy.ops.object.transform_apply(location=True, rotation=True, scale=True); bpy.context.scene.cursor.location = (0, 0, 0); bpy.ops.object.origin_set(type='ORIGIN_CURSOR')
print('TRIS', sum(len(p.vertices) - 2 for p in o.data.polygons), 'DIM', tuple(o.dimensions))
bpy.ops.export_scene.gltf(filepath=OUT + '/reinicio.glb', export_format='GLB', use_selection=True, export_yup=True)
w = bpy.data.worlds.new('w'); bpy.context.scene.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (0.5, 0.6, 0.7, 1)
bpy.ops.object.light_add(type='SUN', rotation=(0.7, 0.2, 0.6)); bpy.context.object.data.energy = 3
bpy.ops.object.camera_add(); cam = bpy.context.object; cam.data.type = 'ORTHO'; cam.data.ortho_scale = 6.6
sc = bpy.context.scene; sc.camera = cam; sc.render.resolution_x, sc.render.resolution_y = 640, 480
for n, ang in (('a', -35), ('b', 145)):
    t = math.radians(ang); cam.rotation_euler = (math.radians(70), 0, t); cam.location = (12 * math.sin(t), -12 * math.cos(t), 1.8 + 12 * math.tan(math.radians(20)))
    cam.location = (12 * math.sin(-t) * -1, -12 * math.cos(t), 6.1); sc.render.filepath = f'{PNG}/van_{n}.png'; bpy.ops.render.render(write_still=True)
