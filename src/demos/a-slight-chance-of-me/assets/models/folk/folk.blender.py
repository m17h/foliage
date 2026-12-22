# The islanders: painted wooden peg dolls, ~1 m tall in game units, hats made of desk things.
# Node names the game uses: Body, Eyes, EyesX, MouthO, ArmL, ArmR, Hat, Frizz (zapped hair), Umbrella.
import math, random
P = foliage.palette({
    "wood1": "#edc99c", "wood2": "#c98d5c", "wood3": "#8d5b3d", "wood4": "#f3d9b8", "stick": "#d9b27c",
    "ink": "#241c33", "blush": "#ee8d84", "white": "#fbf3e4", "soot": "#2b2530", "ash": "#5b5260",
    "coral": "#e2604f", "teal": "#2f8f8b", "navy": "#34508a", "plum": "#8a4f86", "moss": "#7f9b45", "mustard": "#c98a2e",
    "sky": "#7fb6cf", "pink": "#f0a3ad", "cream": "#f4e5c4", "brown": "#7a4d33", "acorn": "#8f6238", "acorn2": "#6d4527",
    "steel": "#b9c0c9", "steel2": "#8b94a1", "red": "#cf3f3c", "green": "#4f8f5a", "leaf": "#6fa050", "orange": "#ec8a3a", "yellow": "#f6c945",
    "wool": "#f6efe2", "wool2": "#dcd2c4", "blackwool": "#3a3040",
}, roughness=0.72)

def paint(o, c, faces=None):
    P.apply(o, c, faces=faces) if faces else P.apply(o, c)
    return o
def sph(n, r, loc, c, scale=(1, 1, 1), seg=16, rot=(0, 0, 0)):
    o = foliage.uv_sphere(n, radius=r, segments=seg, rings=max(6, seg // 2), location=loc, scale=scale, rotation=rot, material=P, smooth=True); return paint(o, c)
def cyl(n, r, d, loc, c, v=14, top=None, rot=(0, 0, 0), bevel=0.0):
    o = foliage.cylinder(n, radius=r, depth=d, vertices=v, radius_top=top, location=loc, rotation=rot, material=P, bevel=bevel, smooth=False); foliage.shade(o, "auto"); return paint(o, c)
def lathe(n, prof, c, seg=20, loc=(0, 0, 0)):
    o = foliage.lathe(n, profile=prof, segments=seg, location=loc, material=P); foliage.shade(o, "auto", 40); return paint(o, c)

def wipe():
    # objects only: the shared palette material stays
    for o in list(bpy.data.objects): bpy.data.objects.remove(o, do_unlink=True)

# ---------------------------------------------------------------- hats
def hat_acorn():
    a = lathe("h", [(0.235, 0.80), (0.25, 0.84), (0.225, 0.93), (0.14, 1.01), (0, 1.03)], "acorn")
    paint(a, "acorn2", lambda f: (f.index % 3) == 0)
    return [a, cyl("s", 0.025, 0.11, (0.01, 0, 1.07), "acorn2", 8, rot=(0, 12, 0))]
def hat_thimble():
    a = lathe("h", [(0.235, 0.79), (0.245, 0.815), (0.215, 0.83), (0.18, 1.06), (0.15, 1.10), (0, 1.11)], "steel")
    paint(a, "steel2", lambda f: 0.86 < f.center.z < 1.05 and f.index % 2 == 0)
    return [a]
def hat_bobble(c="coral", c2="cream"):
    a = lathe("h", [(0.215, 0.76), (0.235, 0.79), (0.235, 0.85), (0.21, 0.87), (0.19, 0.95), (0.09, 1.03), (0, 1.05)], c)
    paint(a, c2, lambda f: f.center.z < 0.86)
    return [a, sph("b", 0.075, (0, 0, 1.08), c2, seg=10)]
def hat_button():
    a = lathe("h", [(0, 0.915), (0.27, 0.915), (0.30, 0.94), (0.30, 0.965), (0.25, 0.985), (0.22, 0.965), (0, 0.965)], "red", 24)
    holes = [cyl("o", 0.032, 0.02, (x, y, 0.97), "ink", 8) for x in (-0.06, 0.06) for y in (-0.06, 0.06)]
    return [a] + holes
def hat_paper():
    v = [(-0.32, 0, 0.84), (0.32, 0, 0.84), (0, 0, 1.12), (0, -0.2, 0.82), (0, 0.2, 0.82), (-0.2, -0.12, 0.90), (0.2, -0.12, 0.90)]
    m = foliage.mesh("h", verts=v, faces=[(0, 3, 2), (3, 1, 2), (1, 4, 2), (4, 0, 2), (0, 4, 3), (4, 1, 3)], material=P); paint(m, "white")
    band = foliage.mesh("h2", verts=[(-0.33, -0.012, 0.83), (0, -0.215, 0.81), (0.33, -0.012, 0.83), (0.24, -0.05, 0.90), (0, -0.175, 0.89), (-0.24, -0.05, 0.90)], faces=[(0, 1, 4, 5), (1, 2, 3, 4)], material=P); paint(band, "sky")
    return [m, band]
def hat_goggles():
    r = []
    for s in (-1, 1):
        t = cyl("g", 0.075, 0.05, (s * 0.085, -0.185, 0.86), "steel2", 14, rot=(75, 0, 0)); r.append(t)
        r.append(cyl("g2", 0.055, 0.055, (s * 0.085, -0.19, 0.862), "yellow", 14, rot=(75, 0, 0)))
    r.append(lathe("b", [(0.192, 0.80), (0.198, 0.82), (0.192, 0.85), (0.185, 0.85)], "brown"))
    random.seed(4)
    for i in range(16):
        a = i * 2.4; rr = 0.05 + 0.09 * (i / 16) ** .5 * 1.2
        x, y = rr * math.cos(a), rr * math.sin(a) + 0.03
        r.append(paint(foliage.cone("hr", radius=0.05, depth=0.17, vertices=5, location=(x * 1.1, y * 1.1, 0.95 - rr * .4), rotation=(-y * 280, x * 280, 0), material=P), "white"))
    return r
def hat_cap(c="navy"):
    a = lathe("h", [(0.20, 0.82), (0.235, 0.85), (0.25, 0.93), (0.2, 0.97), (0, 0.975)], c)
    b = cyl("p", 0.17, 0.025, (0, -0.15, 0.835), "ink", 16); return [a, b, cyl("bd", 0.035, 0.02, (0, -0.235, 0.90), "yellow", 10, rot=(80, 0, 0))]
def hat_flower():
    r = [paint(foliage.uv_sphere("p", radius=0.12, segments=10, rings=6, location=(0.17 * math.cos(i * math.tau / 6), 0.17 * math.sin(i * math.tau / 6), 0.95), scale=(1, 1, .35), material=P, smooth=True), "pink") for i in range(6)]
    return r + [sph("c", 0.10, (0, 0, 0.96), "yellow", (1, 1, .6), 12)]
def hat_chef():
    a = lathe("h", [(0.17, 0.83), (0.175, 0.97)], "white"); r = [a]
    for i in range(6):
        r.append(sph("p", 0.10, (0.11 * math.cos(i * 1.047), 0.11 * math.sin(i * 1.047), 1.02), "white", seg=10))
    return r + [sph("p", 0.13, (0, 0, 1.06), "white", seg=10)]
def hat_bun():
    a = sph("h", 0.205, (0, 0.03, 0.80), "ash", (1, 1, .95)); b = sph("b", 0.10, (0, 0.05, 1.03), "ash", seg=12)
    paint(a, "white"); paint(b, "white")
    for v in a.data.vertices:
        if v.co.y < -0.06 and v.co.z < 0.06: v.co.y = -0.02
    return [a, b, cyl("needle", 0.012, 0.42, (0, 0.05, 1.03), "coral", 6, rot=(0, 72, 20))]

# ---------------------------------------------------------------- one person
def person(fname, skin, top, bottom, hatf, umb, trim="cream", apron=None, small=1.0, scarf=None, beard=None):
    wipe()
    hat = hatf()
    body = lathe("Body", [(0, 0), (0.185, 0), (0.205, 0.03), (0.20, 0.15), (0.175, 0.30), (0.17, 0.40), (0.165, 0.48), (0.12, 0.555), (0.085, 0.58)], top)
    paint(body, bottom, lambda f: f.center.z < 0.20)
    parts = [body]
    parts.append(lathe("belt", [(0.196, 0.195), (0.202, 0.205), (0.196, 0.235), (0.188, 0.24)], trim))
    if apron:
        ap = lathe("apron", [(0.208, 0.05), (0.212, 0.10), (0.19, 0.28), (0.178, 0.42)], apron)
        bm = bmesh.new(); bm.from_mesh(ap.data)
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.calc_center_median().y > -0.09], context="FACES"); bm.to_mesh(ap.data); bm.free(); parts.append(ap)
    else:
        for z in (0.32, 0.41): parts.append(sph("btn", 0.018, (0, -0.172 + (0.41 - z) * -0.05, z), trim, seg=8))
    if scarf:
        parts.append(lathe("scarf", [(0.10, 0.50), (0.175, 0.505), (0.19, 0.545), (0.16, 0.585), (0.10, 0.59)], scarf))
        parts.append(paint(foliage.box("tail", size=(0.075, 0.03, 0.18), location=(0.09, -0.185, 0.43), rotation=(-6, 8, 0), material=P, bevel=0.01), scarf))
    head = sph("head", 0.195, (0, 0, 0.74), skin, (1, 1, 0.98), 20); parts.append(head)
    parts.append(sph("nose", 0.026, (0, -0.196, 0.725), skin, seg=8))
    for s in (-1, 1): parts.append(sph("ck", 0.036, (s * 0.115, -0.150, 0.685), "blush", (1, .45, .7), 10))
    if beard: parts += [sph("bd", 0.12, (0, -0.10, 0.625), beard, (1.15, .8, .8), 12), sph("ms", 0.05, (0.045, -0.19, 0.685), beard, (1.2, .6, .6), 8), sph("ms", 0.05, (-0.045, -0.19, 0.685), beard, (1.2, .6, .6), 8)]
    B = foliage.join(parts, "Body")
    eyes = foliage.join([sph("e", 0.030, (s * 0.075, -0.178, 0.765), "ink", (.85, .5, 1.25), 10) for s in (-1, 1)] +
                        [sph("e", 0.010, (s * 0.075 + 0.01, -0.194, 0.782), "white", seg=6) for s in (-1, 1)], "Eyes")
    foliage.set_origin(eyes, (0, -0.178, 0.765))
    xs = []
    for s in (-1, 1):
        for a in (45, -45): xs.append(paint(foliage.box("x", size=(0.085, 0.02, 0.018), location=(s * 0.078, -0.192, 0.765), rotation=(0, a, 0), material=P), "white"))
    ex = foliage.join(xs, "EyesX"); foliage.set_origin(ex, (0, -0.178, 0.765))
    mo = sph("MouthO", 0.032, (0, -0.183, 0.665), "ink", (1, .5, 1.15), 10)
    arms = []
    for s, n in ((1, "L"), (-1, "R")):
        a = cyl("a", 0.038, 0.24, (s * 0.205, 0, 0.385), top, 10, rot=(0, s * -14, 0)); h = sph("h", 0.050, (s * 0.238, 0, 0.26), skin, seg=10)
        ar = foliage.join([a, h], "Arm" + n); foliage.set_origin(ar, (s * 0.175, 0, 0.50)); arms.append(ar)
    H = foliage.join(hat, "Hat") if hat else None
    if H: foliage.set_origin(H, (0, 0, 0.86))
    random.seed(9); fz = [sph("f", 0.20, (0, 0.03, 0.84), "soot", seg=12)]
    for i in range(46):
        z = 1 - (i + .5) / 46 * 1.15; r = math.sqrt(max(0, 1 - z * z)); a = i * 2.39996
        d = Vector((r * math.cos(a), r * math.sin(a), z))
        if d.y < -0.45 and d.z < 0.55: continue
        c = foliage.cone("k", radius=0.045, depth=0.22, vertices=5, material=P); c.rotation_mode = "QUATERNION"; c.rotation_quaternion = d.to_track_quat("Z", "Y"); c.location = Vector((0, 0.02, 0.82)) + d * 0.26
        fz.append(paint(c, "soot" if i % 3 else "ash"))
    F = foliage.join(fz, "Frizz"); foliage.set_origin(F, (0, 0, 0.84))
    # cocktail umbrella: 12 paper panels
    n = 12; v = [(0, 0, 1.52)]; fs = []
    for i in range(n):
        a = i * math.tau / n; r = 0.52 if i % 2 == 0 else 0.485; v.append((r * math.cos(a), r * math.sin(a), 1.26 if i % 2 == 0 else 1.235))
    for i in range(n): fs.append((0, 1 + i, 1 + (i + 1) % n)); 
    top_ = foliage.mesh("u", verts=v, faces=fs + [(b, a_, c_) for a_, b, c_ in fs], material=P); paint(top_, umb[0]); paint(top_, umb[1], lambda f: (f.index // 2) % 2 == 0)
    ring = [paint(foliage.cylinder("k", radius=0.013, depth=1.3, vertices=6, location=(0, 0, 0.93), material=P), "stick"), sph("tip", 0.03, (0, 0, 1.545), "red", seg=8)]
    U = foliage.join([top_] + ring, "Umbrella"); foliage.place(U, location=(0.27, -0.03, 0)); foliage.apply_transform(U); foliage.set_origin(U, (0.27, -0.03, 0.30))
    obs = [B, eyes, ex, mo, F, U] + arms + ([H] if H else [])
    # shown only by the game (it scales them back x1000): tiny here so the editor shows a calm person
    for o in (ex, mo, F, U): o.data.transform(Matrix.Scale(0.001, 4))
    if small != 1:
        for o in obs:
            o.scale = (small,) * 3; o.location = o.location * small
    foliage.export_glb(fname + ".glb", objects=obs)

person("mayor", "wood1", "plum", "navy", hat_button, ("plum", "cream"), trim="yellow", scarf="red")
person("nib", "wood2", "moss", "brown", hat_thimble, ("green", "cream"), trim="cream")
person("pim", "wood4", "white", "steel2", hat_goggles, ("sky", "white"), trim="teal")
person("wick", "wood3", "navy", "ink", hat_cap, ("navy", "sky"), trim="yellow", beard="white")
person("tuft", "wood1", "pink", "plum", hat_bun, ("pink", "white"), trim="cream", scarf="teal")
person("posy", "wood2", "teal", "green", hat_flower, ("teal", "pink"), trim="pink")
person("crumb", "wood4", "coral", "brown", hat_chef, ("coral", "white"), apron="white")
person("skip", "wood3", "sky", "navy", hat_paper, ("sky", "cream"), trim="white")
person("dot", "wood1", "orange", "teal", hat_acorn, ("orange", "teal"), small=0.72, trim="cream")
person("bean", "wood3", "mustard", "moss", hat_bobble, ("red", "cream"), small=0.68, trim="cream")

# ---------------------------------------------------------------- cotton-bud sheep: Body, Head
wipe(); random.seed(2)
wool = []
for i in range(26):
    z = 1 - (i + .5) / 26 * 1.7; r = math.sqrt(max(0, 1 - z * z)); a = i * 2.39996
    wool.append(sph("w", 0.115 + random.random() * .03, (0.17 * r * math.cos(a), 0.25 * r * math.sin(a), 0.40 + 0.15 * z), "wool" if i % 4 else "wool2", seg=8))
wool.append(sph("w", 0.2, (0, 0, .4), "wool2", (1, 1.3, .9), 10))
legs = [cyl("l", 0.028, 0.26, (sx * 0.11, sy * 0.15, 0.13), "blackwool", 6) for sx in (-1, 1) for sy in (-1, 1)]
B = foliage.join(wool + legs, "Body")
hd = [sph("hd", 0.105, (0, -0.36, 0.50), "blackwool", (.85, 1.2, 1), 12), sph("tf", 0.09, (0, -0.30, 0.61), "wool", seg=8)]
for s in (-1, 1): hd += [sph("ear", 0.055, (s * 0.12, -0.31, 0.53), "blackwool", (1.3, .5, .5), 8), sph("ey", 0.026, (s * 0.05, -0.455, 0.53), "white", seg=8), sph("ep", 0.013, (s * 0.05, -0.478, 0.535), "ink", seg=6)]
H = foliage.join(hd, "Head"); foliage.set_origin(H, (0, -0.24, 0.48))
foliage.export_glb("sheep.glb", objects=[B, H])
# ---------------------------------------------------------------- rubber duck
wipe()
d = [sph("b", 0.22, (0, 0, 0.13), "yellow", (.85, 1.15, .72), 16), sph("h", 0.13, (0, -0.15, 0.36), "yellow", seg=14), paint(foliage.cone("t", radius=0.09, depth=0.2, vertices=10, location=(0, 0.26, 0.22), rotation=(-55, 0, 0), material=P, ), "yellow"),
     sph("bk", 0.06, (0, -0.29, 0.345), "orange", (1.1, 1, .45), 10)]
for s in (-1, 1): d += [sph("e", 0.02, (s * 0.06, -0.255, 0.40), "ink", seg=8), sph("w", 0.11, (s * 0.17, 0.03, 0.17), "yellow", (.35, 1.1, .7), 10)]
foliage.join(d, "Duck"); foliage.export_glb("duck.glb")
