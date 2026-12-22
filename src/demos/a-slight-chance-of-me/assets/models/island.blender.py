# The island (moss, sand, cork-coloured paths) and the glazed dish it sits in.
# Written in GAME coordinates: X right, Z toward the player, sea level 0. Blender y = -Z.
import numpy as np, random
rng = np.random.default_rng(7)
W, D, NX, NZ = 27.0, 22.0, 150, 122

def vnoise(x, z, f, seed):
    r = np.random.default_rng(seed); g = r.random((64, 64))
    x = x * f + 20.3; z = z * f + 31.7
    xi, zi = np.floor(x).astype(int), np.floor(z).astype(int); fx, fz = x - xi, z - zi
    fx = fx * fx * (3 - 2 * fx); fz = fz * fz * (3 - 2 * fz)
    a = g[xi % 64, zi % 64]; b = g[(xi + 1) % 64, zi % 64]; c = g[xi % 64, (zi + 1) % 64]; d = g[(xi + 1) % 64, (zi + 1) % 64]
    return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz
def fbm(x, z, f, seed, o=4):
    s = 0; a = .5
    for i in range(o): s = s + a * vnoise(x, z, f, seed + i); a *= .5; f *= 2.03
    return s / (1 - .5 ** o)
def ss(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)

HILL = (-5.3, -4.7)
PADS = [  # x, z, radius, height: level ground where things stand
    (0.6, -0.8, 1.7, .80), (-0.9, -4.7, 1.5, .95), (2.5, -5.2, 1.5, .95), (4.3, -1.9, 1.5, .85), (6.4, -5.9, 1.5, 1.25),
    (7.9, -3.0, 1.35, .95), (-4.3, 0.2, 1.4, .85), (10.2, 1.7, 1.25, .75), (-6.2, 3.7, 2.1, .72), (0.4, 5.7, 2.0, .62),
    (5.7, 3.5, 1.35, .80), (2.6, 2.5, 1.2, .74), (-2.3, 2.7, 1.3, .74)]
PATHS = [[(0.6, 0.6), (0.6, -0.8), (-0.4, -3.2)], [(0.6, -0.8), (1.6, -2.6), (2.4, -3.7)], [(0.6, -0.8), (2.6, -1.0), (4.0, -0.9), (6.0, -1.4), (7.4, -2.0)],
         [(6.0, -1.4), (6.0, -3.0), (6.1, -4.5)], [(0.6, -0.4), (-1.6, 0.6), (-3.2, 1.0), (-4.9, 2.0), (-6.0, 2.4)], [(0.6, 0), (0.8, 1.8), (0.5, 3.6)],
         [(0.9, 1.4), (2.6, 1.4), (4.4, 2.3), (5.6, 2.4)], [(5.6, 2.4), (7.4, 1.8), (9.2, 1.6)], [(-1.4, -3.0), (-2.6, -2.6), (-3.4, -1.9), (-3.2, -3.4), (-3.9, -4.9)]]
def pathdist(x, z):
    best = np.full(np.shape(x), 99.)
    for p in PATHS:
        for (ax, az), (bx, bz) in zip(p[:-1], p[1:]):
            dx, dz = bx - ax, bz - az
            t = np.clip(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1)
            best = np.minimum(best, np.hypot(x - ax - t * dx, z - az - t * dz))
    return best
def inland(x, z):  # metres inside the shoreline (roughly)
    th = np.arctan2(z, x); r = np.hypot(x, z)
    R = 1 / np.sqrt((np.cos(th) / 10.9) ** 2 + (np.sin(th) / 8.5) ** 2)
    R = R + .55 * np.sin(3 * th + 1.2) + .35 * np.sin(5 * th + .4) + .22 * np.sin(9 * th + 2.)
    dth = np.arctan2(np.sin(th - .165), np.cos(th - .165)); R = R + 1.0 * np.exp(-(dth / .16) ** 2)  # lighthouse point
    return R - r
def height(x, z):
    d = inland(x, z)
    h = -1.55 + 1.55 * ss(-3.2, 0.05, d) + .30 * ss(0, 1.1, d) + .42 * ss(1.0, 1.75, d) + (fbm(x, z, .35, 3) - .5) * .45 * ss(1.2, 3, d)
    for px, pz, pr, ph in PADS:
        w = 1 - ss(pr * .8, pr * 1.45, np.hypot(x - px, z - pz)); h = h * (1 - w) + ph * w
    rh = np.hypot(x - HILL[0], (z - HILL[1]) * 1.05) + (fbm(x, z, .6, 21) - .5) * 1.0
    hill = 3.7 * (1 - ss(.9, 3.35, rh))
    st = .62; k = hill / st; stepped = (np.floor(k) + ss(.45, .95, k - np.floor(k))) * st   # rock ledges
    h = h + (hill * .35 + stepped * .65) * ss(.2, 1.2, d)
    h = h - .05 * (1 - ss(.25, .5, pathdist(x, z))) * ss(.6, 1.2, d)
    pr = np.hypot(x - .4, z - 5.7); h = h - .55 * (1 - ss(1.25, 1.45, pr))                    # hollow the bottle cap sits in
    return h

xs = np.linspace(-W / 2, W / 2, NX); zs = np.linspace(-D / 2, D / 2, NZ)
X, Z = np.meshgrid(xs, zs); H = height(X, Z)
verts = [(float(X[j, i]), float(-Z[j, i]), float(H[j, i])) for j in range(NZ) for i in range(NX)]
faces = []
for j in range(NZ - 1):
    for i in range(NX - 1):
        if H[j:j + 2, i:i + 2].max() < -1.45: continue
        a = j * NX + i; faces.append((a, a + NX, a + NX + 1, a + 1))
ground = foliage.mesh("Ground", verts=verts, faces=faces)
bm = bmesh.new(); bm.from_mesh(ground.data); bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS"); bm.to_mesh(ground.data); bm.free()
foliage.shade(ground, "smooth")

# ---- painted top (one texture, straight down)
TW, TH = 2048, 1668
tx, tz = np.meshgrid((np.arange(TW) + .5) / TW * W - W / 2, (np.arange(TH) + .5) / TH * D - D / 2)
def col(h): return np.array([int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)])
def mix(a, b, t): return a * (1 - t[..., None]) + b * t[..., None]
d = inland(tx, tz); hh = height(tx, tz); e = W / TW * 3
sl = np.hypot((height(tx + e, tz) - hh) / e, (height(tx, tz + e) - hh) / e)
n1, n2, n3 = fbm(tx, tz, .45, 40), fbm(tx, tz, 1.7, 50), fbm(tx, tz, 7, 60, 3); grain = rng.random(tx.shape)
img = np.zeros(tx.shape + (3,)) + col("#7d9a4a")
img = mix(img, col("#a2b255"), ss(.46, .62, n1 + (n2 - .5) * .35)); img = mix(img, col("#5c8146"), ss(.52, .66, 1 - n1 + (n2 - .5) * .4))
img = mix(img, col("#c1bf63"), ss(.62, .74, fbm(tx, tz, .9, 77)) * .55)
img *= (0.90 + .20 * n3)[..., None]
rock = ss(.95, 1.35, sl + (n2 - .5) * .5) * ss(1.0, 1.5, hh)
rk = mix(np.zeros_like(img) + col("#8d8796"), col("#b9aeb0"), ss(.4, .65, fbm(tx, tz, 2.2, 88))); rk *= (.84 + .30 * n3)[..., None]
img = mix(img, rk, rock)
pd = pathdist(tx, tz) + (n2 - .5) * .32; pth = (1 - ss(.36, .47, pd)) * ss(.9, 1.3, d)
pc = mix(np.zeros_like(img) + col("#cfa876"), col("#b98d5e"), ss(.35, .7, n2)); pc = pc * (.92 + .16 * n3)[..., None]
img = mix(img, img * .72, (1 - ss(.45, .62, pd)) * ss(.9, 1.3, d)); img = mix(img, pc, pth)
pl = np.hypot(tx - .6, tz + .8) + (n2 - .5) * .5; img = mix(img, pc, 1 - ss(1.55, 1.7, pl))
soil = np.maximum(np.abs(tx + 6.2) / 1.95, np.abs(tz - 3.7) / 1.45) + (n2 - .5) * .18
so = mix(np.zeros_like(img) + col("#7b4f38"), col("#5d3a2e"), .5 + .5 * np.sin((tz - 3.7) * 7.2)); so = so * (.86 + .28 * n3)[..., None]
img = mix(img, so, 1 - ss(.95, 1.02, soil))
sand = 1 - ss(1.0, 1.35, d + (n2 - .5) * .7)
sc = mix(np.zeros_like(img) + col("#efd9a6"), col("#e0bd84"), ss(.4, .65, n2)); sc = sc * (.95 + .10 * n3)[..., None]
sc = mix(sc, col("#b98f63"), 1 - ss(.08, .42, d + (n2 - .5) * .22)); sc = mix(sc, col("#3f8f93"), 1 - ss(-1.4, -.05, d))
img = mix(img, sc, sand); img *= (.965 + .07 * grain)[..., None]
lin = np.clip(img, 0, 1)
im = bpy.data.images.new("IslandPaint", TW, TH); px = np.ones((TH, TW, 4), np.float32); px[..., :3] = lin[::-1]; im.pixels.foreach_set(px.ravel()); im.pack()
mat = foliage.material("IslandTop", "#ffffff", roughness=.95); nt = mat.node_tree; b = [n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"][0]
t = nt.nodes.new("ShaderNodeTexImage"); t.image = im; nt.links.new(t.outputs["Color"], b.inputs["Base Color"])
ground.data.materials.clear(); ground.data.materials.append(mat)
uv = ground.data.uv_layers.new(name="UVMap") if not ground.data.uv_layers else ground.data.uv_layers[0]
for lp in ground.data.loops:
    c = ground.data.vertices[lp.vertex_index].co; uv.data[lp.index].uv = ((c.x + W / 2) / W, 1 - ((-c.y) + D / 2) / D)

# ---- moss tufts, cushions, flowers, pebbles
G = foliage.palette({"g1": "#8fae4c", "g2": "#6d9447", "g3": "#b4bf5e", "g4": "#4e7a45", "f1": "#f7e9d0", "f2": "#ee8d84", "f3": "#b48ad0", "p1": "#b9aeb0", "p2": "#8d8796", "p3": "#e6d6c0", "stem": "#5b7d3f"}, roughness=.95)
random.seed(5)
def H1(x, z): return float(height(np.array([x]), np.array([z]))[0])
def free(x, z, m=1.0):
    if inland(np.array([x]), np.array([z]))[0] < 1.45 or pathdist(np.array([x]), np.array([z]))[0] < .55: return False
    if max(abs(x + 6.2) / 2.15, abs(z - 3.7) / 1.65) < 1: return False
    return all(math.hypot(x - p[0], z - p[1]) > p[2] * m for p in PADS if p[0] != -6.2)
v, f, c = [], [], []
def blade(x, y, z, a, h, w, k, lean):
    i = len(v); dx, dy = math.cos(a), math.sin(a)
    v.extend([(x - dy * w, y + dx * w, z - .03), (x + dy * w, y - dx * w, z - .03), (x + dx * lean, y + dy * lean, z + h)]); f.append((i, i + 1, i + 2)); c.append(k)
n = 0
while n < 620:
    x, z = random.uniform(-11, 11), random.uniform(-8.5, 8.5)
    if not free(x, z, .92) or vnoise(np.array([x]), np.array([z]), .8, 5)[0] < random.random() * .85: continue
    y = H1(x, z)
    if y > 1.6 and random.random() < .5: continue
    n += 1; k = random.choice(["g1", "g1", "g2", "g3", "g4"]); s = random.uniform(.7, 1.25)
    for j in range(6): blade(x + random.uniform(-.07, .07), -z + random.uniform(-.07, .07), y, random.random() * 6.28, .24 * s * random.uniform(.6, 1.1), .035, k, random.uniform(.03, .12))
tuft = foliage.mesh("Tufts", verts=v, faces=f + [(q, p, r) for p, q, r in f], material=G)
for k in ("g1", "g2", "g3", "g4"):
    ids = {i for i, kk in enumerate(c + c) if kk == k}; G.apply(tuft, k, faces=lambda ff: ff.index in ids)
bits = []
for i in range(46):   # moss cushions and flowers
    for _ in range(50):
        x, z = random.uniform(-10.5, 10.5), random.uniform(-8, 8)
        if free(x, z, 1.12): break
    else: continue
    y = H1(x, z); r = random.uniform(.12, .34) * (1.4 if y > 1.5 else 1)
    o = foliage.uv_sphere("m", radius=r, segments=10, rings=6, location=(x, -z, y + r * .1), scale=(1, random.uniform(.8, 1.2), .62), material=G, smooth=True); G.apply(o, random.choice(["g2", "g4", "g4", "g1"])); bits.append(o)
    if i % 3 == 0:
        fc = random.choice(["f1", "f2", "f3"])
        for j in range(4):
            fx, fz = x + random.uniform(-.55, .55), z + random.uniform(-.55, .55)
            if not free(fx, fz, 1.0): continue
            fy = H1(fx, fz); o = foliage.uv_sphere("fl", radius=.055, segments=8, rings=5, location=(fx, -fz, fy + .2), scale=(1, 1, .6), material=G); G.apply(o, fc); bits.append(o)
            o = foliage.cylinder("st", radius=.012, depth=.2, vertices=4, location=(fx, -fz, fy + .1), material=G); G.apply(o, "stem"); bits.append(o)
for i in range(60):   # beach pebbles
    a = random.random() * 6.283
    for r in np.arange(6, 13, .08):
        x, z = r * math.cos(a), r * math.sin(a)
        if inland(np.array([x]), np.array([z]))[0] < random.uniform(.0, .9): break
    s = random.uniform(.06, .2); o = foliage.uv_sphere("pb", radius=s, segments=8, rings=5, location=(x, -z, H1(x, z) + s * .15), scale=(1.2, .9, .55), rotation=(0, 0, random.random() * 180), material=G, smooth=True)
    G.apply(o, random.choice(["p1", "p2", "p3"])); bits.append(o)
bitsO = foliage.join(bits, "Bits")
foliage.export_glb("island.glb", objects=[ground, tuft, bitsO])

# ---- the dish
glaze = foliage.material("Glaze", "#2c7f86", roughness=.12); cream = foliage.material("Cream", "#f1e4cc", roughness=.22); band = foliage.material("Band", "#2f4d7c", roughness=.18)
prof = [(8.6, -2.6), (9.2, -2.6), (9.6, -2.25), (14.5, -1.75), (16.6, .35), (17.15, .95), (17.35, 1.05), (17.3, 1.18), (17.0, 1.2), (16.75, 1.08), (16.2, .45), (15.0, -1.05), (13.2, -1.6), (0, -1.7)]
dish = foliage.lathe("Dish", profile=prof, segments=96, material=cream); foliage.shade(dish, "smooth")
foliage.set_material(dish, glaze, faces=lambda f: f.center.z < .6 and f.center.xy.length < 16.55 and f.normal.z > 0)
foliage.set_material(dish, band, faces=lambda f: f.center.z > .9)
foliage.export_glb("dish.glb", objects=[dish])
