# The somebody's desk around the dish, at the islanders' scale (1 unit = 1.5 cm). Fronts face -Y.
import math, random, os
import numpy as np
TEX = os.path.join(os.getcwd(), "art", "textures")
P = foliage.palette({"cream": "#f1e4cc", "cream2": "#d9c7a4", "red": "#d9473d", "red2": "#a93434", "teal": "#2f8f8b", "teal2": "#236d70", "navy": "#33497f", "plum": "#84507f", "coral": "#c2573f",
    "ink": "#2a2138", "steel": "#c3cad3", "steel2": "#8d96a3", "wood": "#d9b27c", "wood2": "#b98652", "pink": "#f0a3ad", "pink2": "#d9808e", "yellow": "#f6c945", "page": "#f3e8cf", "page2": "#ddcfae",
    "fur": "#e8a566", "fur2": "#c67a42", "fur3": "#f7e3c6", "brass": "#c98a2e", "green": "#4f8f5a", "coffee": "#4a2a1c", "white": "#fdf8ee"}, roughness=.6)
wire = foliage.material("Wire", "#c3cad3", roughness=.25, metallic=.85)
def wipe():
    for o in list(bpy.data.objects): bpy.data.objects.remove(o, do_unlink=True)
def pt(o, c, f=None): P.apply(o, c, faces=f) if f else P.apply(o, c); return o
def box(s, l, c, b=.05, r=(0, 0, 0)): return pt(foliage.box("b", size=s, location=l, rotation=r, bevel=b, bevel_segments=3, material=P), c)
def cyl(r, d, l, c, v=32, top=None, rot=(0, 0, 0), b=0): o = foliage.cylinder("c", radius=r, depth=d, vertices=v, radius_top=top, location=l, rotation=rot, bevel=b, material=P); foliage.shade(o, "auto", 40); return pt(o, c)
def sph(r, l, c, s=(1, 1, 1), seg=24, rot=(0, 0, 0)): return pt(foliage.uv_sphere("s", radius=r, segments=seg, rings=seg // 2, location=l, scale=s, rotation=rot, material=P, smooth=True), c)
def lathe(p, c, seg=48, loc=(0, 0, 0)): o = foliage.lathe("l", profile=p, segments=seg, location=loc, material=P); foliage.shade(o, "auto", 40); return pt(o, c)
def tube(pts, r, c, cyc=False, smooth=True, res=4):
    cu = bpy.data.curves.new("t", "CURVE"); cu.dimensions = "3D"; cu.bevel_depth = r; cu.bevel_resolution = res; cu.use_fill_caps = True
    sp = cu.splines.new("NURBS" if smooth else "POLY"); sp.points.add(len(pts) - 1)
    for p, q in zip(sp.points, pts): p.co = (*q, 1)
    if smooth: sp.use_endpoint_u = not cyc; sp.order_u = 3; sp.resolution_u = 8
    sp.use_cyclic_u = cyc; o = bpy.data.objects.new("t", cu); bpy.context.collection.objects.link(o)
    for q in bpy.context.selected_objects: q.select_set(False)
    bpy.context.view_layer.objects.active = o; o.select_set(True); bpy.ops.object.convert(target="MESH"); o = bpy.context.view_layer.objects.active
    o.data.materials.clear()
    if c == "wire": o.data.materials.append(wire)
    else: foliage.set_material(o, P); pt(o, c)
    foliage.shade(o, "smooth"); return o
def picture(name, file, rough=.6, emission=False):
    m = foliage.material(name, "#ffffff", roughness=rough); nt = m.node_tree; b = [n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"][0]
    t = nt.nodes.new("ShaderNodeTexImage"); t.image = bpy.data.images.load(os.path.join(TEX, file)) if isinstance(file, str) else file; nt.links.new(t.outputs["Color"], b.inputs["Base Color"])
    if emission: nt.links.new(t.outputs["Color"], b.inputs["Emission Color"]); b.inputs["Emission Strength"].default_value = 1.0
    return m
def quad(name, vs, mat):
    o = foliage.mesh(name, verts=vs, faces=[(0, 1, 2, 3)], material=mat); uv = o.data.uv_layers[0] if o.data.uv_layers else o.data.uv_layers.new(name="UVMap")
    for lp, c in zip(o.data.loops, ((0, 0), (1, 0), (1, 1), (0, 1))): uv.data[lp.index].uv = c
    return o
def out(n, groups): foliage.export_glb(n + ".glb", objects=[foliage.join(g, k) if isinstance(g, list) else g for k, g in groups]); wipe()

# ---- walnut top with grain (top at z = 0)
W, H = 2048, 1152; rng = np.random.default_rng(3)
def noise(w, h, fx, fy, seed):
    r = np.random.default_rng(seed); g = r.random((fy + 2, fx + 2)); x = np.linspace(0, fx, w); y = np.linspace(0, fy, h); xi, yi = x.astype(int), y.astype(int); a, b = x - xi, (y - yi)[:, None]; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b)
    return (g[yi][:, xi] * (1 - a) + g[yi][:, xi + 1] * a) * (1 - b) + (g[yi + 1][:, xi] * (1 - a) + g[yi + 1][:, xi + 1] * a) * b
yy = np.linspace(0, 1, H)[:, None] * np.ones((1, W)); warp = noise(W, H, 5, 4, 1) * .22 + noise(W, H, 14, 9, 2) * .05
rings = .5 + .5 * np.sin((yy + warp) * 95); fine = noise(W, H, 60, 500, 4) * .6 + noise(W, H, 140, 900, 5) * .4; plank = np.floor(yy * 4.0); tone = np.array([.0, .13, -.06, .08, .0])[plank.astype(int).clip(0, 4)]
seam = np.minimum(np.abs(yy * 4 - np.round(yy * 4)) * 60, 1); t = np.clip(rings * .45 + fine * .5 + tone, 0, 1)[..., None]
A, B = np.array([.43, .265, .185]), np.array([.72, .48, .32]); im = (A * (1 - t) + B * t) * (.55 + .45 * seam[..., None])
for cx, cy, r in ((.80, .33, .052),):   # an old coffee ring
    xx = np.linspace(0, W / H, W)[None, :] * np.ones((H, 1)); dd = np.abs(np.hypot(xx - cx * W / H, yy - cy) - r); im *= (1 - .38 * np.exp(-(dd / .0035) ** 2))[..., None]
img = bpy.data.images.new("Walnut", W, H); px = np.ones((H, W, 4), np.float32); px[..., :3] = im.clip(0, 1); img.pixels.foreach_set(px.ravel()); img.pack()
wm = picture("Walnut", img, .5); top = quad("Top", [(-62, -34, 0), (62, -34, 0), (62, 34, 0), (-62, 34, 0)], wm)
edge = box((124, 1, 3), (0, -34.4, -1.45), "wood2", .4); pt(edge, "coffee"); out("desk_top", [("Top", top), ("Edge", edge)])

# ---- mug of coffee
prof = [(0, 0), (3.0, 0), (3.35, .25), (3.5, .7), (3.5, 6.3), (3.42, 6.5), (3.22, 6.5), (3.14, 6.3), (3.14, 1), (0, .9)]
g = [lathe(prof, "cream", 56), tube([(3.4, 0, 5.4), (4.8, 0, 5.5), (5.6, 0, 4.2), (5.2, 0, 2.4), (3.4, 0, 1.6)], .42, "cream")]
v = []; n = 20; a0, a1 = math.radians(-155), math.radians(-25)
for i in range(n + 1): a = a0 + (a1 - a0) * i / n; v += [(3.53 * math.cos(a), 3.53 * math.sin(a), 1.7), (3.53 * math.cos(a), 3.53 * math.sin(a), 4.9)]
lb = foliage.mesh("lb", verts=v, faces=[(2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1) for i in range(n)], material=picture("MugLabel", "mug.png", .3)); uv = lb.data.uv_layers[0] if lb.data.uv_layers else lb.data.uv_layers.new(name="UVMap")
for f in lb.data.polygons:
    for lp in f.loop_indices: vi = lb.data.loops[lp].vertex_index; uv.data[lp].uv = ((vi // 2) / n, vi % 2)
cm = foliage.material("Coffee", "#3d2114", roughness=.08); cf = foliage.cylinder("Coffee", radius=3.16, depth=.1, vertices=48, location=(0, 0, 5.6), material=cm)
out("mug", [("Mug", g), ("Label", lb), ("Coffee", cf)])

# ---- the lamp: the island's sun. Local origin = middle of its foot.
cream = foliage.material("LampEnamel", "#e9dcc0", roughness=.28); inner = foliage.material("LampInner", "#fff0cf", roughness=.5, emission="#ffd890", strength=2.2); glow = foliage.material("LampBulb", "#fff6df", roughness=.4, emission="#ffe9b8", strength=6)
def cr(o): o.data.materials.clear(); o.data.materials.append(cream); return o
foot = [cr(lathe([(0, 0), (5.2, 0), (5.4, .3), (5.2, 1.0), (4.2, 1.35), (0, 1.4)], "cream", 56)), pt(foliage.lathe("r", profile=[(1.75, 1.3), (2.0, 1.35), (2.0, 1.75), (1.7, 1.85), (0, 1.6)], segments=40, location=(1.6, -2.3, 0), material=P), "brass"), cyl(.9, 1.2, (-1.5, 1.2, 1.7), "brass", 24)]
J = [Vector((-1.5, 1.2, 2.0)), Vector((-6.5, 2.5, 18.5)), Vector((10.0, -5.5, 29.0))]
for a, b in zip(J[:-1], J[1:]):
    side = (b - a).cross(Vector((0, 1, 0))).normalized() * .0
    for k in (-.42, .42): foot.append(cr(tube([a + Vector((0, k, 0)), b + Vector((0, k, 0))], .26, "cream", smooth=False)))
for j in J[:2]: foot.append(cyl(.75, 1.7, j, "brass", 20, rot=(90, 0, 0)))
foot.append(tube([J[0] + Vector((.8, 0, 1)), (J[0] + J[1]) / 2 + Vector((1.6, 0, 0)), J[1] + Vector((.9, 0, -1.4))], .14, "wire"))
target = Vector((23, -13, 2.6)); d = (target - J[2]).normalized(); q = (-d).to_track_quat("Z", "Y")
def head(o): o.rotation_mode = "QUATERNION"; o.rotation_quaternion = q; o.location = J[2] + d * 1.0; return o
shade = foliage.lathe("s", profile=[(0, 1.4), (1.3, 1.35), (1.7, .4), (2.4, -.6), (5.6, -5.0), (5.75, -5.35), (5.5, -5.35), (2.3, -.9), (0, -.6)], segments=56); foliage.shade(shade, "auto", 40); shade.data.materials.clear(); shade.data.materials.append(cream); shade.data.materials.append(inner)
for f in shade.data.polygons:
    r = f.center.xy.length; f.material_index = 1 if (f.normal.z < 0 and f.center.z > -5.3 and r < 5.55 and f.center.z < .2 and Vector((f.center.x, f.center.y, 0)).dot(f.normal) < .01) or (r < 2.31 and f.center.z < -.55 and f.normal.z < 0) else 0
head(shade); bl = foliage.uv_sphere("Bulb", radius=1.5, segments=20, rings=12, location=(0, 0, 0), material=glow, smooth=True); bl.data.transform(Matrix.Translation((0, 0, -2.4))); head(bl); print("HEAD", J[2] + d * 3.4, "DIR", d)
foot.append(shade); bt = lathe([(0, 1.5), (1.55, 1.5), (1.55, 2.1), (1.4, 2.3), (0, 2.38)], "red", 36); bt.data.transform(Matrix.Translation((1.6, -2.3, 0)))
out("lamp", [("Lamp", foot), ("Bulb", bl), ("Button", bt)])

# ---- the fan. Faces -Y; blades turn about Y.
g = [lathe([(0, 0), (4.6, 0), (4.8, .3), (4.5, .9), (1.4, 1.5), (.7, 2.2), (.6, 8.0), (0, 8.2)], "teal", 48), cyl(1.5, 3.2, (0, 1.6, 10), "teal2", 28, rot=(90, 0, 0), b=.2)]
for yy_, r in ((-1.2, 6.2), (-1.7, 5.0), (.9, 6.0)): g.append(tube([(r * math.cos(i * math.tau / 40), yy_, 10 + r * math.sin(i * math.tau / 40)) for i in range(40)], .16, "steel", cyc=True, res=2))
for i in range(28): a = i * math.tau / 28; g.append(tube([(1.0 * math.cos(a), -2.1, 10 + 1.0 * math.sin(a)), (4.0 * math.cos(a), -2.0, 10 + 4.0 * math.sin(a)), (6.1 * math.cos(a), -1.2, 10 + 6.1 * math.sin(a)), (6.0 * math.cos(a), .9, 10 + 6 * math.sin(a))], .06, "steel", res=1))
g.append(cyl(1.15, .3, (0, -2.15, 10), "cream", 28, rot=(90, 0, 0), b=.06)); g += [sph(.16, (s * .42, -2.32, 10.15), "ink", seg=10) for s in (-1, 1)] + [box((1.1, .12, .14), (s * .5, -2.34, 10.55), "ink", .03, (0, s * 24, 0)) for s in (-1, 1)] + [tube([(-.35, -2.33, 9.6), (0, -2.33, 9.8), (.35, -2.33, 9.6)], .07, "ink", res=2)]
bd = []
for i in range(4):
    o = pt(foliage.uv_sphere("bl", radius=2.5, segments=16, rings=8, location=(0, 0, 0), material=P, smooth=True), "coral" if i % 2 else "pink"); o.data.transform(Matrix.Diagonal((.55, .06, 1, 1))); o.data.transform(Matrix.Rotation(.5, 4, "Z")); o.data.transform(Matrix.Translation((0, 0, 3.0))); o.data.transform(Matrix.Rotation(i * math.pi / 2, 4, "Y")); bd.append(o)
bl = foliage.join(bd, "Blades"); bl.location = (0, -.4, 10); out("fan", [("Fan", g), ("Blades", bl)])

# ---- the cat: a mountain range with opinions. Curled up asleep, facing -Y.
def lump(name, parts, vox=.45, dec=.5, sm=6):
    o = foliage.join(parts, name); bpy.context.view_layer.objects.active = o
    for k, s in (("REMESH", dict(mode="VOXEL", voxel_size=vox)), ("SMOOTH", dict(factor=.5, iterations=sm)), ("DECIMATE", dict(ratio=dec))):
        m = o.modifiers.new("m", k); [setattr(m, a, b) for a, b in s.items()]; bpy.ops.object.modifier_apply(modifier="m")
    foliage.set_material(o, P); foliage.shade(o, "smooth"); return o
body = lump("Body", [sph(1, (0, 2, 4.2), "fur", (10.5, 7.2, 5.4)), sph(1, (6.0, 1.0, 3.8), "fur", (5.6, 5.8, 4.8)), sph(1, (-4.5, .5, 3.6), "fur", (6.2, 6, 4.4)), sph(1, (6.5, -3.4, 1.6), "fur", (3.2, 2.2, 1.6))])
pt(body, "fur"); pt(body, "fur2", lambda f: f.center.z > 3.2 and math.sin(f.center.x * 1.15 + math.sin(f.center.y * .5) * 1.1) > .55); pt(body, "fur3", lambda f: f.center.y < -2.5 and f.center.z < 2.6)
hd = lump("Head", [sph(1, (-7.2, -4.2, 3.9), "fur", (4.0, 3.5, 3.3)), sph(1, (-8.6, -7.0, 2.9), "fur", (1.4, 1.2, 1.1)), sph(1, (-6.6, -7.2, 2.9), "fur", (1.4, 1.2, 1.1))], .32); pt(hd, "fur"); pt(hd, "fur3", lambda f: f.center.z < 3.4 and f.center.y < -6.2); pt(hd, "fur2", lambda f: f.center.z > 5.2 and abs(math.sin((f.center.x + 7.2) * 1.9)) < .35)
ears = []
for s, n_ in ((-1, "EarR"), (1, "EarL")):
    e = foliage.cone(n_, radius=1.35, depth=2.6, vertices=14, location=(0, 0, 1.0), material=P); e.scale = (1, .5, 1); foliage.apply_transform(e); pt(e, "fur2"); pt(e, "pink", lambda f: f.normal.y < -.35 and abs(f.center.x) < .7); foliage.shade(e, "smooth"); e.location = (-7.2 + s * 2.4, -3.9, 6.4); e.rotation_euler = (math.radians(-8), math.radians(s * 20), 0); ears.append(e)
face = [sph(.42, (-7.6, -8.25, 3.45), "pink2", (1.2, .6, .75), 12), tube([(-7.6, -8.4, 3.1), (-7.9, -8.35, 2.8), (-8.4, -8.2, 2.95)], .07, "ink", res=2), tube([(-7.6, -8.4, 3.1), (-7.3, -8.35, 2.8), (-6.8, -8.2, 2.95)], .07, "ink", res=2)]
for s in (-1, 1):
    for k in range(3): face.append(tube([(-7.6 + s * 1.3, -8.0, 3.0 + k * .22), (-7.6 + s * 4.6, -7.6, 2.3 + k * .95)], .035, "white", smooth=False, res=1))
closed = [tube([(-7.45 + s * 1.7 - .7, -7.35, 4.55), (-7.45 + s * 1.7, -7.62, 4.25), (-7.45 + s * 1.7 + .7, -7.35, 4.55)], .11, "ink", res=2) for s in (-1, 1)]
openE = [sph(.72, (-7.45 + s * 1.7, -7.25, 4.45), "yellow", (1, .5, 1), 18) for s in (-1, 1)] + [sph(.5, (-7.45 + s * 1.7, -7.5, 4.45), "ink", (.35, .4, 1.1), 14) for s in (-1, 1)]
openE = foliage.join(openE, "EyesOpen"); foliage.set_origin(openE, (-7.45, -7.3, 4.45)); openE.data.transform(Matrix.Scale(.001, 4))
tail = lump("Tail", [sph(1.25 - .035 * i, (8.5 - i * .92, -4.6 - 1.5 * math.sin(i * .28), 1.25), "fur", seg=14) for i in range(15)], .3); pt(tail, "fur"); pt(tail, "fur2", lambda f: math.sin(f.center.x * 2.1) > .3); foliage.set_origin(tail, (8.5, -4.6, 1.2))
out("cat", [("Body", body), ("Head", hd), ("EarL", ears[1]), ("EarR", ears[0]), ("Tail", tail), ("Face", face), ("EyesShut", closed), ("EyesOpen", openE)])

# ---- books, spines to the front
z = 0; g = []; sp = []
for i, (c, tx, w, h, dx, r) in enumerate((("teal", "spine1.png", 21, 3.2, 0, 0), ("plum", "spine2.png", 18.5, 2.7, .8, 4), ("coral", "spine3.png", 17, 2.9, -.6, -5))):
    bk = [box((w, 13, .3), (0, 0, .15), c, .08), box((w, 13, .3), (0, 0, h - .15), c, .08), box((w, .35, h), (0, -6.4, h / 2), c, .1), box((w - .8, 12.2, h - .6), (0, .1, h / 2), "page", .02)]
    bk.append(quad("sp", [(-w * .47, -6.72, h * .12), (w * .47, -6.72, h * .12), (w * .47, -6.72, h * .88), (-w * .47, -6.72, h * .88)], picture("Spine%d" % i, tx, .6)))
    o = foliage.join(bk, "Book%d" % (i + 1)); o.location = (dx, 0, z); o.rotation_euler.z = math.radians(r); g.append((o.name, o)); z += h
out("books", g)
# ---- small things
quadn = quad("Page", [(-8, -10.5, .28), (8, -10.5, .28), (8, 10.5, .28), (-8, 10.5, .28)], picture("Page", "notebook.png", .9))
out("notebook", [("Pages", [box((16.4, 21.4, .24), (0, 0, .13), "page2", .04), box((16.8, 21.8, .1), (.1, .1, .05), "navy", .03)] + [tube([(-7.6 + i * 1.17, 10.2, .2), (-7.6 + i * 1.17, 10.6, .75), (-7.6 + i * 1.17, 11.1, .2)], .1, "wire", res=2) for i in range(14)]), ("Page", quadn)])
g = [pt(foliage.cylinder("p", radius=.55, depth=15, vertices=6, location=(0, 0, .5), rotation=(0, 90, 0), bevel=.04, material=P), "teal"), pt(foliage.cone("t", radius=.55, depth=1.6, vertices=12, location=(8.3, 0, .5), rotation=(0, 90, 0), material=P), "wood"), pt(foliage.cone("l", radius=.2, depth=.6, vertices=10, location=(8.85, 0, .5), rotation=(0, 90, 0), material=P), "ink"), cyl(.56, 1.1, (-8.0, 0, .5), "steel", 18, rot=(0, 90, 0)), cyl(.53, 1.0, (-9.0, 0, .5), "pink", 18, rot=(0, 90, 0), b=.12)]
out("pencil", [("Pencil", g)])
out("clip", [("Clip", tube([(-1.5, -.45, .1), (1.3, -.45, .1), (1.75, 0, .1), (1.3, .5, .1), (-1.6, .5, .1), (-2.0, .1, .1), (-1.6, -.2, .16), (1.0, -.2, .18), (1.3, .05, .18), (1.0, .28, .16), (-.8, .28, .1)], .09, "wire"))])
g = [box((4.4, 2.6, 1.5), (0, 0, .75), "pink", .3), box((2.6, 2.75, 1.62), (.95, 0, .8), "navy", .08)] + [sph(random.uniform(.08, .2), (-2.5 - random.random() * 2.4, random.uniform(-1.6, 1.6), .08), "pink2", (1.6, 1, .7), 8) for _ in range(12)]
out("eraser", [("Eraser", g)])
g = [box((5.2, 5.2, .5), (0, 0, .25), "yellow", .04), box((5.1, 5.1, .03), (.05, .02, .53), "yellow", .01, (0, 0, 3))] + [tube([(-1.7 + i * .02, 1.2 - i * 1.0, .57), (-.6, 1.3 - i * 1.0, .57), (.5, 1.1 - i * 1.0, .57), (1.6 - i * .5, 1.25 - i * 1.0, .57)], .055, "ink", res=2) for i in range(3)]
out("sticky_pad", [("Pad", g)])
g = [lathe([(0, 0), (4.0, 0), (6.2, .55), (6.3, .7), (4.0, .3), (0, .25)], "navy", 48), lathe([(0, .3), (3.2, .3), (3.6, .6), (3.3, 1.0), (0, 1.25)], "wood2", 26)]; random.seed(2)
for i in range(16): a = i * 2.4; r = 2.8 * math.sqrt(i / 16); g.append(sph(random.uniform(.25, .42), (r * math.cos(a), r * math.sin(a), 1.2 - r * .07), "coffee", (1, 1, .55), 10))
for i in range(9): g.append(sph(random.uniform(.08, .2), (random.uniform(-5.4, 5.4), random.uniform(-4.4, -3.6), .5), "wood2", seg=8))
out("cookie", [("Cookie", g)])

# ---- wall and window at dusk (stands 34 behind the middle of the desk)
WW, HH = 512, 640; y = np.linspace(0, 1, HH)[:, None] * np.ones((1, WW)); x = np.linspace(0, 1, WW)[None, :] * np.ones((HH, 1)); st = [(0, (.36, .20, .42)), (.25, (.62, .30, .42)), (.45, (.36, .27, .52)), (1, (.07, .09, .25))]; sky = np.zeros((HH, WW, 3))
for (a, ca), (b, cb) in zip(st[:-1], st[1:]): m = (y >= a) & (y <= b); tt = ((y - a) / (b - a))[..., None]; sky = np.where(m[..., None], np.array(ca) * (1 - tt) + np.array(cb) * tt, sky)
rr = np.random.default_rng(12); sk = np.zeros(WW); xi = 0
while xi < WW: w = int(rr.integers(24, 60)); sk[xi:xi + w] = rr.uniform(.12, .33); xi += w
bld = y < sk[None, :]; sky = np.where(bld[..., None], np.array([.09, .07, .19]), sky)
for _ in range(90): cx, cy = int(rr.integers(4, WW - 8)), int(rr.integers(4, 190)); 
for _ in range(120):
    cx, cy = int(rr.integers(4, WW - 8)), int(rr.integers(4, 200))
    if bld[min(cy + 8, HH - 1), cx]: sky[cy:cy + 5, cx:cx + 4] = (1., .74, .36)
for _ in range(70): cx, cy = int(rr.integers(0, WW)), int(rr.integers(330, HH)); sky[cy:cy + 2, cx:cx + 2] = (.85, .85, 1)
sky[np.hypot((x - .72) * WW, (y - .78) * HH) < 34] = (.98, .93, .80); im2 = bpy.data.images.new("Dusk", WW, HH); px = np.ones((HH, WW, 4), np.float32); px[..., :3] = sky.clip(0, 1); im2.pixels.foreach_set(px.ravel()); im2.pack()
wall = foliage.material("Wall", "#31566a", roughness=.95); wl = foliage.mesh("Wall", verts=[(-95, 0, -20), (95, 0, -20), (95, 0, 80), (-95, 0, 80)], faces=[(0, 1, 2, 3)], material=wall)
fr = [box((30, 1.6, 1.8), (14, -.6, 7), "cream", .2), box((33, 5, 1.0), (14, -2.4, 5.8), "cream", .25), box((30, 1.6, 1.8), (14, -.6, 45), "cream", .2)] + [box((1.8, 1.6, 38), (14 + s * 14.6, -.6, 26), "cream", .2) for s in (-1, 1)] + [box((.9, 1.2, 38), (14, -.5, 26), "cream", .1), box((29, 1.2, .9), (14, -.5, 29), "cream", .1)]
fr += [lathe([(0, 0), (2.4, 0), (3.2, 4.2), (3.5, 4.3), (3.5, 5), (0, 4.6)], "coral", 30, (5, -2.6, 6.3))] + [sph(1.5, (5 + 2.2 * math.cos(a) * (1 + .3 * (i % 3)), -2.6 + 1.6 * math.sin(a), 12.5 + (i % 4) * 1.5), "green", (.45, .28, 1.7), 12, (0, 28 * math.cos(a), 0)) for i, a in enumerate([k * .7 for k in range(13)])]
out("wall", [("Wall", wl), ("Window", fr), ("Dusk", quad("Dusk", [(-.6, -.1, 7.5), (28.6, -.1, 7.5), (28.6, -.1, 44.5), (-.6, -.1, 44.5)], picture("Dusk", im2, .9, True)))])
