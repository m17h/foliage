# The village: a die, a matchbox, a tin, a cotton reel, a thimble, a pencil stub... all lived in.
# Fronts face -Y (the player's camera). Shared palette + a "Window" / "Bulb" material the game lights up.
import math, random
P = foliage.palette({
    "ivory": "#f5e8cd", "ivory2": "#dfcba6", "ink": "#2a2138", "coral": "#dd5b4a", "coral2": "#b8433d", "cream": "#f8efdc", "teal": "#2f8f8b", "teal2": "#236d70",
    "navy": "#33497f", "plum": "#84507f", "pink": "#f0a3ad", "pink2": "#df7f92", "moss": "#7f9b45", "leaf": "#8fb14c", "leaf2": "#5f8c45", "wood": "#d9b27c", "wood2": "#b98652", "wood3": "#7a4d33",
    "steel": "#bfc6ce", "steel2": "#8d96a3", "copper": "#c9804e", "cork": "#c99a66", "cork2": "#a97a4b", "strike": "#5a3a34", "white": "#fdf8ee", "turnip": "#f1dfe6", "turnip2": "#b0588c",
    "kernel": "#e9a63a", "kernel2": "#c47a24", "corn1": "#fff6df", "corn2": "#f6dfa9", "hull": "#a8632c", "soil": "#6b4433", "gold": "#c98a2e", "black": "#2b2733", "water": "#3f9fae", "sky": "#7fb6cf", "bark": "#76513d", "bark2": "#96694c", "dry": "#b59a62",
}, roughness=0.68)
window = foliage.material("Window", "#4a4a63", roughness=.35)
bulb = foliage.material("Bulb", "#d9cfb8", roughness=.25)
metal = foliage.material("Wire", "#c3cad3", roughness=.28, metallic=.85)
def wipe():
    for o in list(bpy.data.objects): bpy.data.objects.remove(o, do_unlink=True)
def pt(o, c, f=None):
    P.apply(o, c, faces=f) if f else P.apply(o, c)
    return o
def box(size, loc, c, bevel=.03, rot=(0, 0, 0)): return pt(foliage.box("b", size=size, location=loc, rotation=rot, bevel=bevel, bevel_segments=2, material=P), c)
def cyl(r, d, loc, c, v=16, top=None, rot=(0, 0, 0), bevel=0): o = foliage.cylinder("c", radius=r, depth=d, vertices=v, radius_top=top, location=loc, rotation=rot, bevel=bevel, material=P); foliage.shade(o, "auto", 40); return pt(o, c)
def sph(r, loc, c, s=(1, 1, 1), seg=14, rot=(0, 0, 0)): return pt(foliage.uv_sphere("s", radius=r, segments=seg, rings=max(5, seg // 2), location=loc, scale=s, rotation=rot, material=P, smooth=True), c)
def lathe(prof, c, seg=24, loc=(0, 0, 0)): o = foliage.lathe("l", profile=prof, segments=seg, location=loc, material=P); foliage.shade(o, "auto", 40); return pt(o, c)
def win(size, loc, rot=(0, 0, 0)): return foliage.box("w", size=size, location=loc, rotation=rot, bevel=.02, material=window)
def disc(r, d, loc, rot, m): return foliage.cylinder("w", radius=r, depth=d, vertices=18, location=loc, rotation=rot, material=m)
def tube(pts, r, m, cyc=False, res=3, smooth=True):
    cu = bpy.data.curves.new("t", "CURVE"); cu.dimensions = "3D"; cu.bevel_depth = r; cu.bevel_resolution = res; cu.use_fill_caps = True
    sp = cu.splines.new("NURBS" if smooth else "POLY"); sp.points.add(len(pts) - 1)
    for p, q in zip(sp.points, pts): p.co = (*q, 1)
    if smooth: sp.use_endpoint_u = not cyc; sp.order_u = 3; sp.resolution_u = 6
    sp.use_cyclic_u = cyc
    o = bpy.data.objects.new("t", cu); bpy.context.collection.objects.link(o)
    for q in bpy.context.selected_objects: q.select_set(False)
    bpy.context.view_layer.objects.active = o; o.select_set(True); bpy.ops.object.convert(target="MESH"); o = bpy.context.view_layer.objects.active
    o.data.materials.clear(); o.data.materials.append(P if not isinstance(P, foliage.__class__) and False else (metal if m == "metal" else None))
    if m != "metal":
        o.data.materials.clear(); foliage.set_material(o, P); pt(o, m)
    foliage.shade(o, "smooth"); return o
def door(x, y, z, c, w=.52, h=.92, rot=0):
    return [box((w + .12, .08, h + .08), (x, y + .01, z + h / 2 + .02), "cream", .02), box((w, .1, h), (x, y - .02, z + h / 2), c, .02), sph(.045, (x + w * .32, y - .09, z + h * .48), "gold", seg=8)]
def out(name, groups):
    obs = [foliage.join(g, n) if isinstance(g, list) else g for n, g in groups]
    foliage.export_glb(name + ".glb", objects=obs); wipe()

# ---- die: pips are the windows
random.seed(1); g = [box((2.3, 2.3, 2.3), (0, 0, 1.18), "ivory", .22)]
for x in (-.62, .62):
    for z in (.95, 1.75): g += [disc(.245, .1, (x, -1.165, z), (90, 0, 0), window), pt(foliage.lathe("r", profile=[(.24, 0), (.3, .0), (.3, .06), (.24, .06)], segments=18, location=(x, -1.14, z), rotation=(90, 0, 0), material=P), "ivory2")]
g += door(0, -1.15, .04, "teal") + [box((.9, .4, .1), (0, -1.35, .05), "cork", .03)]
for a, b in ((-.5, -.5), (.5, .5), (0, 0)): g += [cyl(.22, .06, (a, b, 2.33), "ink")]
for s in (-1, 1):
    for a, b in ((-.5, .7), (.5, 1.7)): g += [disc(.22, .06, (s * 1.15, a, b), (0, 90, 0), window)]
g += [cyl(.16, .7, (.62, .55, 2.6), "coral", 12), cyl(.2, .1, (.62, .55, 2.95), "coral2", 12), box((.7, .28, .22), (-.62, -1.28, .56), "wood2", .02)]
for i in range(6): g += [sph(.1, (-.86 + i * .1, -1.3 + random.uniform(-.05, .05), .72), random.choice(["pink", "cream", "leaf", "leaf2"]), seg=8)]
out("die_house", [("House", g)])

# ---- matchbox bakery: tray slid half out as a balcony of giant matches. What could go wrong.
g = [box((2.9, 1.7, 1.9), (0, 0, .97), "coral", .04), box((2.92, .1, 1.5), (0, .82, .97), "strike", .01), box((2.94, 1.5, .14), (0, 0, 1.9), "coral2", .02),
     box((1.5, .05, 1.0), (.55, -.86, 1.15), "cream", .02), box((1.36, .06, .86), (.55, -.865, 1.15), "navy", .02)]
g += [box((.09, .07, .62), (.55, -.89, 1.08), "wood", .01, (0, 28, 0)), sph(.13, (.70, -.90, 1.40), "coral", (1, .4, 1.3), 10)] + door(-.75, -.86, .03, "teal2")
g += [win((.5, .08, .36), (1.12, -.89, .42)), win((.34, .08, .34), (.42, -.89, .42))]
v = [(-1.65, -1.12, 1.92), (1.65, -1.12, 1.92), (1.65, 1.12, 1.92), (-1.65, 1.12, 1.92), (-1.6, 0, 2.95), (1.6, 0, 2.95), (0, -.02, 2.84)]
r = foliage.mesh("roof", verts=v, faces=[(0, 1, 5, 6, 4), (2, 3, 4, 6, 5), (0, 4, 3), (1, 2, 5), (3, 2, 1, 0)], material=P); pt(r, "cream"); pt(r, "ivory2", lambda f: f.normal.y > .2); g += [r]
for i in range(5): g += [pt(foliage.box("ln", size=(3.0, .02, .02), location=(0, -.95 + i * .2, 2.10 + i * .184), material=P), "sky")]
g += [cyl(.2, .9, (.95, .35, 2.95), "wood3", 10), cyl(.25, .12, (.95, .35, 3.4), "coral2", 10)]
for i in range(4): g += [cyl(.045, 1.7, (1.62, -.45 + i * .3, .55), "wood", 6, rot=(0, 90 - 24, 0)), sph(.1, (2.41, -.45 + i * .3, .90), "coral2", (1.3, 1, 1), 8)]
g += [sph(.2, (-1.75, -.75, .16), "wood2", (1.5, .8, .7), 10), sph(.17, (-1.72, -1.05, .13), "cork", (1.5, .8, .7), 10)]
out("matchbox_bakery", [("House", g)])

# ---- tea tin with a cupcake-case roof: the town hall
prof = [(0, 0), (1.2, 0), (1.22, .08), (1.17, .12), (1.17, 1.95), (1.22, 2.0), (1.22, 2.1), (0, 2.1)]
b = lathe(prof, "teal", 32); pt(b, "teal2", lambda f: abs(f.center.z - 1.05) < .95 and int((math.atan2(f.center.y, f.center.x) + math.pi) / math.tau * 32) % 4 == 0); pt(b, "gold", lambda f: f.center.z < .1 or f.center.z > 1.97)
n = 40; v = [(0, 0, 3.2)]; f = []
for ring, (rr, zz) in enumerate(((.62, 2.92), (1.55, 2.0))):
    for i in range(n):
        a = i * math.tau / n; k = rr * (1 + (.055 if i % 2 else -.055)); v.append((k * math.cos(a), k * math.sin(a), zz))
for i in range(n): j = (i + 1) % n; f += [(0, 1 + i, 1 + j), (1 + i, 1 + n + i, 1 + n + j, 1 + j)]
r = foliage.mesh("roof", verts=v, faces=f + [tuple(reversed(q)) for q in f], material=P); pt(r, "pink"); pt(r, "white", lambda q: q.center.xy.length < .55); pt(r, "pink2", lambda q: q.index % 4 == 3 and q.center.xy.length > .55)
g = [b, r, cyl(.03, 1.0, (0, 0, 3.6), "wood", 6), box((.62, .03, .36), (.32, 0, 3.86), "coral", .01), cyl(.17, .06, (.3, -.03, 3.86), "cream", 14, rot=(90, 0, 0))] + door(0, -1.17, .04, "plum", .6, 1.05)
g += [disc(.27, .1, (math.sin(a) * 1.15, -math.cos(a) * 1.15, 1.3), (90, 0, math.degrees(a)), window) for a in (-.75, .75, -1.6, 1.6)]
g += [disc(.34, .08, (0, -1.19, 1.62), (90, 0, 0), P)]; pt(g[-1], "cream"); g += [box((.035, .05, .22), (0, -1.25, 1.70), "ink", .005), box((.16, .05, .035), (.07, -1.25, 1.62), "ink", .005)]
out("tin_hall", [("House", g)])

# ---- cotton reel cottage
prof = [(0, 0), (1.35, 0), (1.35, .22), (1.0, .42)]; k = 13
for i in range(k): z = .42 + i * (1.5 / k); prof += [(1.06, z + .03), (1.10, z + .058), (1.06, z + .09)]
prof += [(1.0, 1.95), (1.35, 2.12), (1.35, 2.32), (0, 2.32)]
b = lathe(prof, "plum", 28); pt(b, "wood", lambda q: q.center.z < .40 or q.center.z > 1.96)
g = [b, lathe([(1.5, 2.3), (1.45, 2.42), (.9, 3.0), (.3, 3.3), (0, 3.33)], "wood3", 18)] + door(0, -1.08, .2, "cream", .5, .95)
for i in range(3): g += [sph(.13, (.5 - i * .5, -1.2, 2.32), "leaf2", (1.6, .8, .6), 8)]
g += [win((.34, .1, .34), (.62, -.92, 1.28), (0, 0, 34)), win((.34, .1, .34), (-.62, -.92, 1.28), (0, 0, -34)), tube([(1.05, -.25, 1.2), (1.35, -.8, .9), (1.5, -1.2, .1), (1.9, -1.5, .05), (2.1, -1.1, .05)], .028, "plum"), cyl(.028, 2.4, (-1.15, .2, 2.7), "steel", 6, rot=(0, -18, 0))]
out("reel_cottage", [("House", g)])

# ---- thimble laboratory
b = lathe([(1.4, 0), (1.45, .06), (1.45, .18), (1.35, .24), (1.12, 1.75), (.92, 2.15), (.5, 2.36), (0, 2.42)], "steel", 28); pt(b, "steel2", lambda q: q.center.z > .6 and (int(q.center.z * 6) + int((math.atan2(q.center.y, q.center.x) + math.pi) * 28 / math.tau)) % 2 == 0)
g = [b, disc(.42, .12, (.0, -1.12, 1.5), (82, 0, 0), window)] + door(0, -1.36, .04, "navy", .56, .9)
g += [cyl(.03, 1.5, (.3, .1, 2.9), "steel2", 6, rot=(0, 10, 0)), sph(.15, (.43, .1, 3.66), "coral"), cyl(.03, 1.1, (-.35, .1, 2.75), "steel2", 6, rot=(0, -14, 0)), sph(.12, (-.49, .1, 3.3), "teal")]
g += [tube([(1.2, -.2, .7), (1.7, -.4, .9), (1.8, -.7, .3), (1.7, -1.1, .05), (1.5, -1.9, .04)], .035, "coral"), tube([(1.15, -.5, .5), (1.6, -.7, .6), (1.55, -1.0, .1), (1.2, -1.9, .04)], .035, "ink")]
g += [cyl(.18, .4, (-1.55, -.7, .2), "sky", 12), cyl(.09, .2, (-1.55, -.7, .5), "sky", 10), sph(.24, (-1.95, -.35, .24), "leaf")]
out("thimble_lab", [("House", g)])

# ---- pencil-stub lighthouse
b = pt(foliage.cylinder("p", radius=.82, depth=3.3, vertices=6, location=(0, 0, 1.65), rotation=(0, 0, 30), bevel=.05, material=P), "coral")
g = [b, box((.86, .03, .5), (0, -.72, 2.35), "gold", .01), cyl(.86, .55, (0, 0, 3.5), "steel", 24), cyl(.9, .07, (0, 0, 3.4), "steel2", 24), cyl(.9, .07, (0, 0, 3.6), "steel2", 24), lathe([(.5, 3.78), (1.25, 3.78), (1.28, 3.84), (1.25, 3.9), (.5, 3.9)], "cream", 24)]
for i in range(12): a = i * math.tau / 12; g += [cyl(.022, .36, (1.17 * math.cos(a), 1.17 * math.sin(a), 4.05), "wood3", 5)]
g += [tube([(1.17 * math.cos(i * math.tau / 24), 1.17 * math.sin(i * math.tau / 24), 4.23) for i in range(24)], .03, "wood3", cyc=True)] + door(0, -.72, .03, "navy", .5, .9) + [win((.3, .08, .3), (0, -.73, 1.55))]
g += [cyl(.42, .16, (0, 0, 3.96), "steel2", 18), lathe([(.62, 4.95), (.66, 4.98), (.3, 5.3), (0, 5.42)], "teal", 18), sph(.09, (0, 0, 5.46), "gold", seg=8)] + [cyl(.02, .95, (.52 * math.cos(i * 1.57 + .8), .52 * math.sin(i * 1.57 + .8), 4.5), "steel2", 5) for i in range(4)]
bl = foliage.lathe("Lantern", profile=[(.14, 4.0), (.3, 4.25), (.36, 4.5), (.28, 4.75), (0, 4.88)], segments=18, material=bulb); foliage.shade(bl, "smooth")
g = foliage.join(g, "House"); out("lighthouse", [("House", g), ("Lantern", bl)])

# ---- the Great Battery: nobody remembers who put it here
g = [cyl(1.35, .16, (0, 0, .08), "ivory2", 28, bevel=.04), cyl(1.12, .14, (0, 0, .22), "ivory", 28, bevel=.04)] + [cyl(.09, .04, (1.22 * math.cos(a), 1.22 * math.sin(a), .17), "ink", 10) for a in (.6, 2.3, 3.9, 5.5)]
b = lathe([(0, .28), (.72, .28), (.76, .34), (.76, 3.1), (.70, 3.17), (.34, 3.18), (.34, 3.18), (.30, 3.42), (.26, 3.46), (0, 3.46)], "navy", 30); pt(b, "copper", lambda q: 2.3 < q.center.z < 3.12); pt(b, "steel", lambda q: q.center.z > 3.15 or q.center.z < .32); g += [b]
bm = foliage.mesh("z", verts=[(-.02, 0, 1.0), (.26, 0, 1.55), (.06, 0, 1.55), (.2, 0, 2.05), (-.28, 0, 1.36), (-.05, 0, 1.36)], faces=[(0, 1, 2, 5), (2, 3, 4, 5)], material=P); pt(bm, "cream"); bm.location = (0, -.80, 0); g += [bm]
g += [box((.34, .05, .1), (0, -.76, 2.7), "cream", .01), box((.1, .05, .34), (0, -.76, 2.7), "cream", .01)]
for a in (.4, 2.9, 4.4): g += [tube([(.72 * math.cos(a), .72 * math.sin(a), .5), (1.2 * math.cos(a), 1.2 * math.sin(a), .55), (1.5 * math.cos(a), 1.5 * math.sin(a), .08), (2.0 * math.cos(a + .2), 2.0 * math.sin(a + .2), .03)], .035, "coral")]
out("battery", [("Battery", g)])

# ---- turnip bed: ten turnips, each with its own node; they have faces and nobody talks about it
random.seed(3); soil = []; groups = []
for r in range(3): soil += [sph(.3, (0, -.85 + r * .85, .0), "soil", (5.6, 1, .5), 12)]
for i in range(6): soil += [cyl(.03, .5, (-1.95 + i * .78, -1.42, .25), "wood", 5), sph(.055, (-1.95 + i * .78, -1.42, .5), "coral", seg=6)]
soil += [tube([(-1.95, -1.42, .38), (0, -1.42, .3), (1.95, -1.42, .38)], .014, "cream")]
groups.append(("Bed", soil)); idx = 0
for r in range(3):
    for i in range(4 if r != 1 else 3):
        x = -1.35 + i * .9 + (.45 if r == 1 else 0); y = .85 - r * .85; idx += 1
        t = [sph(.27, (0, 0, .2), "turnip", (1, 1, .95), 14)]; pt(t[0], "turnip2", lambda q: q.center.z > .30)
        for s in (-1, 1): t += [sph(.028, (s * .085, -.245, .22), "ink", (1, .6, 1.2 if idx % 3 else .3), 6), sph(.03, (s * .15, -.222, .16), "pink2", (1, .5, .6), 6)]
        t += [sph(.02, (0, -.262, .165), "ink", (1.4, .5, .7), 6)]
        for j in range(5): a = j * 1.257 + r; t += [sph(.1, (.1 * math.cos(a), .1 * math.sin(a), .58 + .04 * (j % 2)), "leaf" if j % 2 else "leaf2", (.55, .25, 2.0), 8, (math.degrees(-math.sin(a)) * .4, math.degrees(math.cos(a)) * .4, math.degrees(a)))]
        o = foliage.join(t, f"Turnip{idx}"); o.location = (x + random.uniform(-.06, .06), y, .1); o.rotation_euler.z = random.uniform(-.35, .35); groups.append((o.name, o))
        w = [tube([(0, 0, .08), (.03, 0, .3), (.14, -.04, .34), (.24, -.06, .16)], .022, "dry"), tube([(0, 0, .08), (-.03, 0, .24), (-.14, -.04, .26), (-.2, -.06, .1)], .02, "wood2")]
        o = foliage.join(w, f"Wilt{idx}"); o.location = (x, y, .06); o.rotation_euler.z = random.uniform(-1, 1); groups.append((o.name, o))
out("turnip_bed", groups)

# ---- bottle-cap pond
n = 21; prof = [(0, 0), (1.32, 0), (1.42, .08), (1.5, .42), (1.42, .42), (1.34, .1), (0, .07)]
b = lathe(prof, "coral", 84); rim = []; v = []; f = []
for i in range(n * 4):
    a = i * math.tau / (n * 4); w = .5 + .5 * math.cos(a * n)
    for rr, z in ((1.46, .40), (1.58 + .10 * w, .50), (1.56 + .13 * w, .30), (1.45, .02)): v.append((rr * math.cos(a), rr * math.sin(a), z))
m = n * 4
for i in range(m):
    for k in range(3): p, q = i * 4 + k, ((i + 1) % m) * 4 + k; f.append((p, p + 1, q + 1, q))
r = foliage.mesh("rim", verts=v, faces=[tuple(reversed(q)) for q in f] + f, material=P); pt(r, "coral2"); pt(r, "cream", lambda q: q.center.z > .43)
cap = foliage.join([b, r, cyl(.8, .02, (0, 0, .075), "cream", 5)], "Cap")
mud = [sph(.12, (.4, .3, .09), "cork2", (2, 1.4, .3), 8), sph(.1, (-.5, -.2, .09), "cork2", (2, 1.4, .3), 8)]
out("cap_pond", [("Cap", cap), ("Mud", mud)])

# ---- the Big Kernel on its cork, and what it wants to be
cork = [cyl(1.15, .5, (0, 0, .25), "cork", 24, top=1.05, bevel=.05)] + [sph(.07, (1.08 * math.cos(a), 1.08 * math.sin(a), .1 + .3 * ((a * 7) % 1)), "cork2", (1, 1, .7), 6) for a in [i * .5 for i in range(12)]] + [cyl(.045, .02, (.8 * math.cos(a), .8 * math.sin(a), .51), "coral", 8) for a in [i * .785 for i in range(8)]]
k = lathe([(0, .5), (.22, .52), (.5, .85), (.66, 1.3), (.63, 1.62), (.52, 1.86), (.32, 2.0), (.12, 2.06), (0, 2.07)], "kernel", 20); pt(k, "corn2", lambda q: q.center.z < .8); pt(k, "kernel2", lambda q: q.center.z > 1.93)
for vv in k.data.vertices: vv.co.y *= .72
kf = [k] + [sph(.05, (s * .16, -.44, 1.42), "ink", (1, .5, .28), 8) for s in (-1, 1)] + [sph(.06, (s * .3, -.40, 1.28), "coral", (1, .4, .6), 8) for s in (-1, 1)]
random.seed(8); pc = []
for i in range(24):
    z = 1 - (i + .5) / 24 * 1.7; r = math.sqrt(max(0, 1 - z * z)); a = i * 2.39996; q = random.uniform(.34, .56)
    pc += [sph(q, (.78 * r * math.cos(a), .72 * r * math.sin(a), 1.55 + .72 * z), "corn1" if i % 3 else "corn2", (1, 1, .9), 12)]
pc += [sph(.3, (.1, -.6, .82), "hull", (1.2, .7, .6), 10)] + [sph(.085, (s * .24, -1.16, 1.72), "ink", (1, .5, 1.25), 10) for s in (-1, 1)] + [sph(.09, (s * .46, -1.10, 1.52), "pink", (1, .4, .6), 8) for s in (-1, 1)] + [sph(.11, (0, -1.17, 1.48), "ink", (1, .5, .8), 10)]
pc = foliage.join(pc, "Popcorn"); foliage.set_origin(pc, (0, 0, .5)); kf = foliage.join(kf, "Kernel"); foliage.set_origin(kf, (0, 0, .5))
pc.data.transform(Matrix.Scale(.001, 4))   # the game swells it x1000
out("kernel", [("Cork", cork), ("Kernel", kf), ("Popcorn", pc)])

# ---- domino operating table + the paperclip fellow (stands facing -Y; the game lays him down)
g = [box((1.5, 2.7, .22), (0, 0, .62), "ink", .06), box((1.3, .04, .03), (0, 0, .735), "cream", .005)]
for y in (-.7, .7):
    for a, b_ in ((-.4, -.32), (.4, .32), (0, 0)): g += [cyl(.1, .02, (a, y + b_, .74), "cream", 12)]
for x in (-.55, .55):
    for y in (-1.1, 1.1): g += [box((.26, .26, .52), (x, y, .26), "pink", .05)]
for s in (-1, 1): g += [cyl(.035, 1.9, (s * .98, 1.0, .95), "steel", 6), sph(.17, (s * .98, 1.0, 1.98), "coral" if s < 0 else "teal"), tube([(s * .98, 1.0, 1.9), (s * .85, .9, 1.3), (s * .5, .8, .85), (s * .3, .9, .78)], .025, "copper")]
out("domino_slab", [("Slab", g)])
def mv(p, dx=0, dz=0): return [(x + dx, y, z + dz) for x, y, z in p]
body = [tube([(-.20, 0, .62), (-.20, 0, 1.35), (-.14, 0, 1.50), (.14, 0, 1.50), (.22, 0, 1.35), (.22, 0, .75), (.12, 0, .62), (0, 0, .62), (-.09, 0, .72), (-.09, 0, 1.15), (0, 0, 1.28), (.1, 0, 1.15), (.1, 0, .85)], .035, "metal")]
for s in (-1, 1): body += [foliage.cylinder("ey", radius=.115, depth=.05, vertices=18, location=(s * .125, -.07, 1.34), rotation=(90, 0, 0), material=P), ]; pt(body[-1], "white"); body += [cyl(.055, .06, (s * .125 + .02, -.085, 1.32), "ink", 12, rot=(90, 0, 0))]
body = foliage.join(body, "Body"); gs = [("Body", body)]
for s, n_ in ((1, "L"), (-1, "R")):
    a = tube([(0, 0, 0), (s * .16, 0, -.05), (s * .24, 0, -.25), (s * .22, 0, -.42), (s * .3, 0, -.44)], .03, "metal"); a.location = (s * .21, 0, 1.08); a.name = "Arm" + n_; gs.append((a.name, a))
    a = tube([(0, 0, 0), (s * .02, 0, -.3), (s * .02, 0, -.6), (s * .1, -.12, -.62)], .032, "metal"); a.location = (s * .13, 0, .64); a.name = "Leg" + n_; gs.append((a.name, a))
out("clip_man", gs)

# ---- bonsai for the hilltop
tr = [tube([(0, 0, -.2), (.15, 0, .5), (-.25, .05, 1.05), (.1, 0, 1.6), (.5, .05, 2.0)], .17, "bark"), tube([(-.15, .03, .95), (-.6, 0, 1.25), (-1.0, -.05, 1.35)], .09, "bark2"), tube([(.05, 0, 1.45), (-.3, .2, 1.9), (-.35, .3, 2.2)], .08, "bark"), tube([(.2, 0, 1.5), (.8, .1, 1.45), (1.3, .1, 1.65)], .08, "bark2"), tube([(.1, 0, .3), (.5, -.2, .05), (.75, -.3, -.15)], .09, "bark2"), tube([(0, 0, .3), (-.4, -.25, .02), (-.6, -.35, -.2)], .09, "bark")]
leafm = foliage.material("BonsaiLeaf", "#b59a62", roughness=.95); lv = []; pads = [(.55, .0, 1.98, 1.0), (-1.05, -.05, 1.30, .72), (-.38, .32, 2.14, .75), (1.3, .1, 1.55, .55)]; random.seed(6)
for x, y, z, s in pads:
    for i in range(11):
        a = i * 2.4; rr = s * .72 * math.sqrt(i / 11)
        lv.append(foliage.uv_sphere("l", radius=s * random.uniform(.32, .44), segments=10, rings=6, location=(x + rr * math.cos(a), y + rr * math.sin(a), z + s * .22 * (1 - i / 11) * 1.5), scale=(1, 1, .68), material=leafm, smooth=True))
bs = []
for x, y, z, s in pads:
    for i in range(int(17 * s) + 4):
        a = i * 2.4 + 1; rr = s * .98 * math.sqrt((i + .5) / (17 * s + 4)); zz = z + s * .33 * (1 - (rr / s) ** 2) * 1.25 + s * .26
        bs += [sph(.1, (x + rr * math.cos(a), y + rr * math.sin(a), zz), "pink" if i % 3 else "white", (1, 1, .75), 8)]
bl = foliage.join(bs, "Blooms"); foliage.set_origin(bl, (0, 0, 1.6)); bl.data.transform(Matrix.Scale(.001, 4))
out("bonsai", [("Trunk", tr), ("Leaves", foliage.join(lv, "Leaves")), ("Blooms", bl)])

# ---- laundry between two matches, pieces hang from the line
g = []
for s in (-1, 1): g += [cyl(.05, 1.75, (s * 1.5, 0, .85), "wood", 6), sph(.11, (s * 1.5, 0, 1.76), "coral2", (1, 1, 1.35), 10)]
g += [tube([(-1.5, 0, 1.6), (0, 0, 1.48), (1.5, 0, 1.6)], .014, "cream")]; gs = [("Line", g)]
def cloth(n, pts, c, x):
    v = [(p[0], -.02, p[1]) for p in pts] + [(p[0], .02, p[1]) for p in pts]; m = len(pts); f = [tuple(range(m)), tuple(reversed(range(m, 2 * m)))] + [(i, m + i, m + (i + 1) % m, (i + 1) % m) for i in range(m)]
    o = foliage.mesh(n, verts=v, faces=f, material=P); bm = bmesh.new(); bm.from_mesh(o.data); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(o.data); bm.free()
    pt(o, c); pegs = [box((.035, .07, .12), (dx, 0, .0), "wood2", .005) for dx in (-.14, .14)]; o = foliage.join([o] + pegs, n); o.location = (x, 0, 1.51); gs.append((n, o))
cloth("Cloth1", [(-.32, 0), (.32, 0), (.36, -.2), (.22, -.24), (.2, -.18), (.2, -.72), (-.2, -.72), (-.2, -.18), (-.22, -.24), (-.36, -.2)], "teal", -.95)
cloth("Cloth2", [(-.15, 0), (.15, 0), (.15, -.42), (.36, -.5), (.34, -.66), (.02, -.68), (-.13, -.55)], "coral", -.25)
cloth("Cloth3", [(-.2, 0), (.2, 0), (.24, -.64), (.03, -.64), (0, -.22), (-.03, -.64), (-.24, -.64)], "white", .35)
cloth("Cloth4", [(-.26, 0), (.26, 0), (.26, -.78), (-.26, -.78)], "pink", 1.0)
out("laundry", gs)

# ---- walnut-shell boat
b = foliage.uv_sphere("h", radius=.95, segments=20, rings=12, location=(0, 0, .42), scale=(.78, 1.25, .8), material=P, smooth=True); foliage.apply_transform(b)
bm = bmesh.new(); bm.from_mesh(b.data); bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=b.matrix_world.inverted() @ Vector((0, 0, .42)), plane_no=(0, 0, 1), clear_outer=True); bm.to_mesh(b.data); bm.free()
foliage.jitter(b, .018, 2); so = b.modifiers.new("s", "SOLIDIFY"); so.thickness = .09; bpy.context.view_layer.objects.active = b; bpy.ops.object.modifier_apply(modifier="s"); pt(b, "wood2"); pt(b, "wood3", lambda q: abs(q.center.x) < .06 or q.normal.z > .6)
g = [b, box((1.1, .3, .07), (0, .55, .32), "wood", .02), cyl(.035, 2.3, (0, .25, 1.3), "wood", 6)]
s_ = foliage.mesh("sail", verts=[(.04, .25, 2.4), (.04, .25, .85), (1.15, .32, .85), (.45, .05, 1.35)], faces=[(0, 1, 3), (1, 2, 3), (2, 0, 3), (3, 1, 0), (3, 2, 1), (3, 0, 2)], material=P); pt(s_, "cream"); g += [s_]
out("walnut_boat", [("Boat", g)])

# ---- picnic on a postage stamp
v = []; e = .14; n = 12; w, h = 1.05, .85
g = [box((2 * w, 2 * h, .03), (0, 0, .03), "cream", .005), box((1.72, 1.32, .035), (0, 0, .035), "teal", .005), sph(.3, (.35, .25, .05), "pink", (1, 1, .06), 14), box((.5, .5, .02), (-.35, -.1, .055), "coral", .005, (0, 0, 20))]
for i in range(n): x = -w + .09 + i * (2 * w - .18) / (n - 1); g += [sph(.06, (x, s * h, .03), "cream", (1, 1, .28), 8) for s in (-1, 1)]
g += [lathe([(0, .05), (.26, .06), (.3, .09), (0, .1)], "white", 14, (.3, .2, 0)), cyl(.2, .16, (.3, .2, .18), "wood2", 5, top=.22), sph(.19, (.3, .2, .3), "pink", (1, 1, .6), 10), sph(.06, (.3, .2, .43), "coral", seg=8)]
g += [box((.3, .22, .16), (-.55, .4, .13), "cork", .03, (0, 0, 25)), lathe([(0, .05), (.08, .05), (.1, .2), (.08, .2), (0, .08)], "white", 10, (-.35, -.15, 0))]
out("stamp_picnic", [("Picnic", g)])

# ---- signpost: the island's name on a price tag
g = [cyl(.05, 1.5, (0, 0, .75), "wood", 6), sph(.1, (0, 0, 1.52), "coral2", (1, 1, 1.3), 8)]
for z, d_, c_ in ((1.2, 1, "cream"), (.82, -1, "ivory2")):
    m = foliage.mesh("tag", verts=[(x * d_, y, zz + z) for y in (-.09, -.05) for x, zz in ((-.3, -.14), (.62, -.14), (.82, 0), (.62, .14), (-.3, .14))], faces=[(0, 1, 2, 3, 4), (9, 8, 7, 6, 5)] + [(i, 5 + i, 5 + (i + 1) % 5, (i + 1) % 5) for i in range(5)], material=P)
    bm = bmesh.new(); bm.from_mesh(m.data); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(m.data); bm.free(); pt(m, c_); g += [m] + [box((.5 - .1 * j, .02, .03), ((.12 - .05 * j) * d_, -.095, z + .04 - .09 * j), "ink", .003) for j in range(2)]
out("signpost", [("Sign", g)])

# ---- fairy lights around the square, in island coordinates (x, -z)
posts = [(-1.9, -2.5), (1.0, -3.3), (3.0, -.4), (2.3, 1.2), (-1.0, 1.4), (-2.7, -.6)]; g = []; bs = []
for x, z in posts: g += [cyl(.055, 2.5, (x, -z, 1.75), "wood", 6), sph(.13, (x, -z, 3.03), "coral2", (1, 1, 1.35), 10)]
for (ax, az), (bx, bz) in zip(posts, posts[1:] + posts[:1]):
    pts = []
    for i in range(11): t = i / 10; pts.append((ax + (bx - ax) * t, -(az + (bz - az) * t), 2.9 - .75 * 4 * t * (1 - t) * .8))
    g += [tube(pts, .016, "ink", smooth=False, res=1)]
    for i in range(1, 10, 2): x, y, z = pts[i]; g += [cyl(.045, .09, (x, y, z - .05), "ink", 6)]; bs += [foliage.uv_sphere("bb", radius=.085, segments=8, rings=6, location=(x, y, z - .15), scale=(1, 1, 1.3), material=bulb, smooth=True)]
out("fairy_lights", [("Posts", foliage.join(g, "Posts")), ("Bulbs", foliage.join(bs, "Bulbs"))])
