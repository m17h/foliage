# A low-poly wooden crate, 1 m on each side, resting on the ground.
wood = foliage.material("Wood", "#9a6b3f", roughness=0.85)
trim = foliage.material("Wood dark", "#6b4526", roughness=0.9)

parts = [foliage.box("Body", size=(0.9, 0.9, 0.9), location=(0, 0, 0.5), material=wood, bevel=0.01)]
# Planks around the edges (frame) on each side.
t, w = 0.06, 0.1
for x in (-0.47, 0.47):
    for y in (-0.47, 0.47):
        parts.append(foliage.box("Post", size=(w * 1.15, w * 1.15, 1.0), location=(x, y, 0.5), material=trim, bevel=0.008))
for z in (0.05, 0.95):
    for y in (-0.47, 0.47):
        parts.append(foliage.box("RailX", size=(1.0, w, w), location=(0, y, z), material=trim, bevel=0.008))
    for x in (-0.47, 0.47):
        parts.append(foliage.box("RailY", size=(w, 1.0, w), location=(x, 0, z), material=trim, bevel=0.008))
# Diagonal brace on the front and back.
for y in (-0.47, 0.47):
    parts.append(foliage.box("Brace", size=(1.2, t, w), location=(0, y, 0.5), rotation=(0, 45, 0), material=trim, bevel=0.006))

crate = foliage.join(parts, "Crate")
foliage.export_glb()
