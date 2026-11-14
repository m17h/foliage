/** The `age` helper's reference, returned by the `blender_reference` tool. Keep in sync with python/age.py. */
export const BLENDER_REFERENCE = `# Blender scripts in this engine

Run with \`mcp__engine__run_blender\`. Blender runs in the background from an EMPTY
scene (factory settings, no add-ons, no network). Already imported: \`age\` (below),
\`bpy\`, \`bmesh\`, \`math\`, \`random\`, \`Vector\`, \`Euler\`, \`Matrix\`. Plain bpy works too.

## Conventions (the engine's; follow them and models drop in as-is)
- 1 unit = 1 m. Blender +Z is up (+Y up after export). A door is ~2 m, a sword ~1 m, a crate ~1 m.
- The model FACES -Y in Blender (Blender's front view); its left is +X.
- Its base rests on z = 0, centered on the origin (the origin is where it stands in the game).
- Rotations in degrees. Colors "#rrggbb" (or (r, g, b) 0-1) as you see them.
- One model per file. A kit of pieces = one \`age.export_glb("name_piece.glb", objects=[...])\`
  per piece, each built at the origin.
- Paths: a bare name ("sword_alt.glb") goes next to the script; a path with folders is from the project root.
- Low-poly first: few vertices, flat shading, a handful of colors. Hundreds to a few thousand triangles.

## Materials
- \`age.material(name, color, roughness=0.8, metallic=0.0, emission=None, strength=1.0, alpha=1.0)\`
  -> material that survives glTF export (glow: emission color + strength; glass: alpha < 1).
- \`age.palette({"bark": "#6e4a2f", "leaf": "#6fa63a"}, roughness=0.85)\` -> one tiny swatch texture shared
  by many parts (stylized low-poly). \`pal.apply(obj, "leaf")\` paints all faces;
  \`pal.apply(obj, "moss", faces=lambda f: f.normal.z > 0.7)\` paints some (f.center, f.normal, f.index).
- \`age.set_material(obj, mat, faces=None)\`. Any \`material=\` argument also takes a palette or "#rrggbb".

## Shapes (each returns a new mesh object, centered on \`location\`)
Common arguments: \`location=(x, y, z), rotation=(x, y, z) degrees, scale, material, smooth=False, parent\`.
- \`age.box(name, size=(x, y, z), bevel=0.0, bevel_segments=1)\`
- \`age.cylinder(name, radius, depth, vertices=8, radius_top=None, bevel=0.0)\` (upright along Z)
- \`age.cone(name, radius, depth, vertices=8, radius_top=0.0)\`
- \`age.sphere(name, radius, detail=1)\` low-poly icosphere: detail 0 = 20, 1 = 80, 2 = 320 faces
- \`age.uv_sphere(name, radius, segments=12, rings=6)\`
- \`age.plane(name, size=(x, y))\` flat on the ground, facing up
- \`age.lathe(name, profile=[(radius, z), ...], segments=12)\` spins a side profile around Z, bottom to top
  (barrels, bottles, vases, mushrooms, columns); a radius of 0 closes to a point
- \`age.mesh(name, verts=[(x, y, z)...], faces=[(0, 1, 2, ...)...])\`
- \`age.rock(name, size=1.0, detail=1, roughness=0.25, seed=0, flatten=0.6)\` faceted rock resting on its location

## Changing shapes
- \`age.jitter(obj, amount=0.05, seed=0)\` moves vertices randomly (organic look); deterministic by seed
- \`age.bevel(obj, width=0.02, segments=1)\`, \`age.shade(obj, "flat" | "smooth" | "auto", angle=30)\`
- \`age.place(obj, location=None, rotation=None, scale=None)\`, \`age.apply_transform(obj)\`
- \`age.join([objs], name)\` -> one mesh (keeps materials, UVs and bone weights)
- \`age.set_origin(obj, "base" | "center" | (x, y, z))\`, \`age.bounds(objs)\` -> (min, max, size)
- \`age.objects(kind=None)\`, \`age.clear()\` (done before your script), \`age.import_file(path)\`
- \`age.inputs\`: names of objects imported from the call's \`imports\`

## Characters
- \`rig = age.humanoid(height=1.8, shoulders=None, hips_width=None, arm_length=1.0, leg_length=1.0)\`
  the engine's humanoid skeleton: root > pelvis > spine_01 > spine_02 > spine_03 > neck_01 > Head;
  spine_03 > clavicle_l > upperarm_l > lowerarm_l > hand_l; pelvis > thigh_l > calf_l > foot_l > ball_l;
  same with _r (_l = character's left = +X). Standing on z = 0, facing -Y, T-pose (arms out to the sides).
  The engine's motion libraries (walk, run, jumps, attacks, emotes...) play on it as made: prefer them to
  hand-made clips (search_motion, use_motion). Old names (hips, chest, upper_arm.L, shin.R...) still work.
- \`rig.head(bone)\`, \`rig.tail(bone)\`, \`rig.mid(bone)\`, \`rig.length(bone)\`: world positions to build parts around.
- \`age.bind(part, rig, bone)\`: the part moves rigidly with that bone (robust; build parts, bind each, join).
- \`age.skin(obj, rig)\`: one mesh, each vertex to its nearest bone.
- \`age.armature(name, bones=[{"name", "head", "tail", "parent"}])\` for other creatures (humanoids: use age.humanoid).

## Animation (every action is exported as a named clip; 24 frames = 1 s)
- \`age.idle(rig, name="Idle", length=48, amount=1.0)\`, \`age.walk(rig, name="Walk", length=24, stride=1.0, arms=1.0, bob=1.0)\`
  simple ready-made loops for humanoid rigs, in place (the game moves the character).
- \`age.action(rig, "Wave", {0: {"upperarm_r": {"rot": (0, 0, -75)}}, 12: {"upperarm_r": {"rot": (0, 0, 60)}}}, length=24, loop=True)\`
  bone "rot" in degrees from the rest pose: +x swings forward (limbs forward, spine/head bend forward, feet toes-up),
  +z swings away from the body (same meaning on both sides; T-pose arms hang down at z = -75), y twists.
  Bone "loc": meters from rest, scene axes.
- Objects: \`age.action(obj, "Open", {0: {"rot": (0, 0, 0)}, 12: {"rot": (0, 0, 90)}}, loop=False)\`;
  \`age.spin(obj, "Spin", seconds=2)\`, \`age.bob(obj, "Float", height=0.1, seconds=2)\`.

## Output
- \`age.export_glb(path=None, objects=None, animations=True)\`: .glb next to the script, with modifiers and
  transforms applied, +Y up, clips, materials and textures embedded. Checks scale/ground/centering first.
- \`age.save_blend(path=None)\`: also save the .blend so a person can open it. \`age.check()\`, \`age.warn(text)\`.
- Re-running a script replaces only files it made itself. Other existing files are never overwritten.

## Example: crate
\`\`\`python
wood = age.material("Wood", "#9a6b3f", roughness=0.85)
trim = age.material("Trim", "#6b4526", roughness=0.9)
parts = [age.box("Body", size=(0.9, 0.9, 0.9), location=(0, 0, 0.5), material=wood, bevel=0.01)]
for x in (-0.47, 0.47):
    for y in (-0.47, 0.47):
        parts.append(age.box("Post", size=(0.11, 0.11, 1.0), location=(x, y, 0.5), material=trim, bevel=0.008))
age.join(parts, "Crate")
age.export_glb()
\`\`\`

## Example: character with clips
\`\`\`python
cloth, skin = age.material("Tunic", "#3d6fb0"), age.material("Skin", "#e0ac7e", roughness=0.7)
rig = age.humanoid(height=1.7)
parts = []
def limb(bone, radius, mat):
    a, b = rig.head(bone), rig.tail(bone)
    p = age.cylinder(bone, radius=radius, depth=(b - a).length, vertices=6, material=mat)
    p.rotation_mode = "QUATERNION"; p.rotation_quaternion = (b - a).to_track_quat("Z", "Y"); p.location = (a + b) / 2
    parts.append(age.bind(p, rig, bone))
for side in ("l", "r"):
    for bone, r, m in (("upperarm", 0.055, cloth), ("lowerarm", 0.045, skin), ("thigh", 0.075, cloth), ("calf", 0.06, cloth)):
        limb(f"{bone}_{side}", r, m)
bottom, top = rig.head("pelvis").z - 0.06, rig.tail("spine_03").z  # torso from the hips to the shoulders
parts.append(age.bind(age.box("Torso", size=(0.36, 0.22, top - bottom), location=(0, 0, (bottom + top) / 2), material=cloth, bevel=0.02), rig, "spine_02"))
parts.append(age.bind(age.box("Head", size=(0.22, 0.24, rig.length("Head") + 0.08), location=rig.mid("Head"), material=skin, bevel=0.04), rig, "Head"))
for side in ("l", "r"):  # feet: the lowest part, resting on z = 0
    a = rig.head(f"foot_{side}")
    parts.append(age.bind(age.box("Foot", size=(0.11, 0.22, 0.08), location=(a.x, a.y - 0.06, 0.04), material=cloth), rig, f"foot_{side}"))
age.join(parts, "Hero")
age.idle(rig); age.walk(rig)
age.export_glb()
\`\`\`

## What you get back
Text with what was made (files created / replaced), facts per model (width x height x depth in meters,
triangles, materials, bones, clips) and warnings, then images: per model a sheet (top: front, side;
bottom: back, three-quarter) and per clip 4 frames. Errors name the script line. Look, fix, run again.
`
