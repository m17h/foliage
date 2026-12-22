# The player: a cotton-wool thunderstorm with a face. Radius ~1 m, origin at its centre.
# Face parts are separate named objects so the game can blink, look and pull faces.
import os

cotton = foliage.material("Cotton", "#c9c4dc", roughness=1.0)
ink = foliage.material("Eye", "#1d1830", roughness=0.12)
shine = foliage.material("Shine", "#ffffff", roughness=0.3, emission="#ffffff", strength=0.6)
blush = foliage.material("Blush", "#f08fa6", roughness=1.0)
mouthm = foliage.material("Mouth", "#3a2340", roughness=0.6)
tongue = foliage.material("Tongue", "#e8707f", roughness=0.6)

lobes = [
    (0, 0, 0.02, 0.62), (-0.52, 0.02, -0.10, 0.44), (0.54, 0.0, -0.08, 0.46),
    (-0.24, 0.05, 0.40, 0.44), (0.24, 0.10, 0.46, 0.40), (0.02, 0.22, 0.60, 0.30),
    (-0.80, 0.08, -0.20, 0.27), (0.83, 0.06, -0.20, 0.29), (0.52, 0.12, 0.27, 0.32),
    (-0.52, 0.14, 0.25, 0.31), (0.0, 0.42, 0.05, 0.46), (-0.32, -0.30, -0.18, 0.36),
    (0.32, -0.30, -0.18, 0.36), (0.0, -0.34, -0.10, 0.40), (0.42, 0.36, 0.02, 0.36), (-0.42, 0.36, 0.02, 0.36),
]
parts = [foliage.uv_sphere("lobe", radius=r, segments=24, rings=16, location=(x, y, z), material=cotton) for x, y, z, r in lobes]
cloud = foliage.join(parts, "Cloud")
bpy.context.view_layer.objects.active = cloud
m = cloud.modifiers.new("r", "REMESH"); m.mode = "VOXEL"; m.voxel_size = 0.045
bpy.ops.object.modifier_apply(modifier="r")
# flatten the belly a little: storms sit on their own rain
for v in cloud.data.vertices:
    if v.co.z < -0.30:
        v.co.z = -0.30 + (v.co.z + 0.30) * 0.45
m = cloud.modifiers.new("s", "SMOOTH"); m.factor = 0.5; m.iterations = 3
bpy.ops.object.modifier_apply(modifier="s")
m = cloud.modifiers.new("d", "DECIMATE"); m.ratio = 0.42
bpy.ops.object.modifier_apply(modifier="d")
cloud.data.materials.clear(); cloud.data.materials.append(cotton)
foliage.shade(cloud, "smooth")
print("cloud verts", len(cloud.data.vertices))

# --- face: placed on the front by casting rays from the camera side (front and above)
from mathutils.bvhtree import BVHTree
dg = bpy.context.evaluated_depsgraph_get()
bvh = BVHTree.FromObject(cloud, dg)
view = Vector((0, -1, 0.42)).normalized()
right = Vector((1, 0, 0)); up = view.cross(right) * -1
up = right.cross(view) * -1 if up.z < 0 else up
if up.z < 0: up = -up
def on_face(u, v, out=0.0):
    o = view * 4 + right * u + up * v
    hit, n, i, d = bvh.ray_cast(o, -view)
    return hit + view * out
tilt = math.degrees(math.atan2(view.z, -view.y))
def ell(name, u, v, size, mat, out=0.09, roll=0):
    ob = foliage.uv_sphere(name, radius=1.0, segments=20, rings=12, location=(0, 0, 0), material=mat, smooth=True)
    ob.scale = size
    foliage.apply_transform(ob)
    ob.rotation_euler = (math.radians(-tilt), 0, 0)
    foliage.apply_transform(ob)
    ob.location = on_face(u, v, out)
    return ob
for s, n in ((-1, "R"), (1, "L")):
    eye = ell("Eye" + n, s * 0.245, 0.07, (0.085, 0.05, 0.125), ink)
    hl = ell("hl", s * 0.245, 0.07, (0.030, 0.02, 0.036), shine)
    hl.location = eye.location + view * 0.045 + up * 0.055 + right * 0.028
    h2 = ell("hl2", s * 0.245, 0.07, (0.014, 0.012, 0.016), shine)
    h2.location = eye.location + view * 0.047 - up * 0.045 - right * 0.03
    foliage.join([eye, hl, h2], "Eye" + n)
    ck = ell("Cheek" + n, s * 0.43, -0.10, (0.085, 0.02, 0.05), blush, out=0.085)
    br = foliage.box("Brow" + n, size=(0.17, 0.035, 0.035), bevel=0.015, bevel_segments=2, material=ink)
    br.rotation_euler = (math.radians(-tilt), 0, 0)
    foliage.apply_transform(br)
    br.location = on_face(s * 0.25, 0.27, 0.10)

def tube(name, pts, r, mat, out=0.10):
    cu = bpy.data.curves.new(name, "CURVE"); cu.dimensions = "3D"; cu.bevel_depth = r; cu.bevel_resolution = 3; cu.use_fill_caps = True
    sp = cu.splines.new("POLY"); sp.points.add(len(pts) - 1)
    base = on_face(0, -0.10, out)
    for p, (u, v) in zip(sp.points, pts):
        w = right * u + up * v
        p.co = (w.x, w.y, w.z, 1)
    ob = bpy.data.objects.new(name, cu); bpy.context.collection.objects.link(ob)
    bpy.context.view_layer.objects.active = ob
    for o in bpy.context.selected_objects: o.select_set(False)
    ob.select_set(True); bpy.ops.object.convert(target="MESH")
    ob = bpy.context.view_layer.objects.active
    ob.data.materials.clear(); ob.data.materials.append(mat)
    foliage.shade(ob, "smooth"); ob.location = base
    return ob
arc = lambda w, h, n=14: [(w * math.cos(math.pi + math.pi * i / n), h * math.sin(math.pi + math.pi * i / n)) for i in range(n + 1)]
tube("MouthSmile", arc(0.085, 0.055), 0.017, ink)
tube("MouthFrown", [(u, -v - 0.05) for u, v in arc(0.075, 0.045)], 0.017, ink)
o = ell("MouthO", 0, -0.11, (0.05, 0.03, 0.062), mouthm, out=0.09)
big = ell("MouthBig", 0, -0.12, (0.115, 0.03, 0.085), mouthm, out=0.09)
tg = ell("tg", 0, -0.12, (0.07, 0.02, 0.035), tongue, out=0.09); tg.location = big.location + view * 0.022 - up * 0.04
foliage.join([big, tg], "MouthBig")
tube("MouthGrr", [(-0.10, -0.02), (-0.06, 0.02), (-0.02, -0.02), (0.02, 0.02), (0.06, -0.02), (0.10, 0.02)], 0.016, ink)
# mouths the game swaps in: tiny here so the editor shows only the smile
for n in ("MouthFrown", "MouthO", "MouthBig", "MouthGrr"): bpy.data.objects[n].data.transform(Matrix.Scale(0.001, 4))
# the pivots Storm.ts scales the face parts about
for n in ("EyeL", "EyeR", "BrowL", "BrowR", "MouthSmile", "MouthFrown", "MouthO", "MouthBig", "MouthGrr"):
    l = bpy.data.objects[n].location; print(n, "glb", [round(l.x, 4), round(l.z, 4), round(-l.y, 4)])
foliage.export_glb()
