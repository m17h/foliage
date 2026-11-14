# Stylized low-poly forest kit sharing one palette: each piece is its own model.
pal = age.palette({
    "bark": "#6e4a2f", "pine": "#2f6b45", "pine_light": "#3f8a55",
    "leaf": "#6fa63a", "leaf_dark": "#58892f", "rock": "#8c8f96", "moss": "#5d8a3a",
})

def pine():
    trunk = age.cylinder("PineTrunk", radius=0.13, radius_top=0.09, depth=1.1, vertices=6, location=(0, 0, 0.55))
    pal.apply(trunk, "bark")
    parts = [trunk]
    for i, (r, z, h) in enumerate(((0.9, 0.8, 1.1), (0.7, 1.45, 0.95), (0.5, 2.05, 0.85))):
        tier = age.cone("PineTier", radius=r, depth=h, vertices=7, location=(0, 0, z + h / 2), rotation=(0, 0, i * 20))
        age.jitter(tier, 0.04, seed=i + 1)
        pal.apply(tier, "pine" if i % 2 == 0 else "pine_light")
        parts.append(tier)
    return age.join(parts, "Pine")

def round_tree():
    trunk = age.cylinder("Trunk", radius=0.11, radius_top=0.07, depth=1.3, vertices=6, location=(0, 0, 0.65))
    pal.apply(trunk, "bark")
    crown = age.sphere("Crown", radius=0.75, detail=1, location=(0, 0, 1.8))
    age.jitter(crown, 0.1, seed=7)
    pal.apply(crown, "leaf")
    pal.apply(crown, "leaf_dark", faces=lambda f: f.normal.z < -0.2)
    return age.join([trunk, crown], "RoundTree")

def rock(name, size, seed):
    r = age.rock(name, size=size, seed=seed)
    pal.apply(r, "rock")
    pal.apply(r, "moss", faces=lambda f: f.normal.z > 0.75)
    return r

age.export_glb("forest_pine.glb", objects=[pine()])
age.export_glb("forest_tree.glb", objects=[round_tree()])
age.export_glb("forest_rock_large.glb", objects=[rock("RockLarge", 0.9, 3)])
age.export_glb("forest_rock_small.glb", objects=[rock("RockSmall", 0.45, 9)])
