/** The `foliage` helper's reference, returned by the `blender_reference` tool. Keep in sync with python/foliage.py. */
export const BLENDER_REFERENCE = `# Blender scripts in this engine

Run with \`mcp__engine__run_blender\`. Blender runs in the background from an EMPTY
scene (factory settings, no add-ons, no network). Already imported: \`foliage\` (below),
\`bpy\`, \`bmesh\`, \`math\`, \`random\`, \`Vector\`, \`Euler\`, \`Matrix\`. Plain bpy works too.

## Conventions (the engine's; follow them and models drop in as-is)
- 1 unit = 1 m. Blender +Z is up (+Y up after export). A door is ~2 m, a sword ~1 m, a crate ~1 m.
- The model FACES -Y in Blender (Blender's front view); its left is +X.
- Its base rests on z = 0, centered on the origin (the origin is where it stands in the game).
- Rotations in degrees. Colors "#rrggbb" (or (r, g, b) 0-1) as you see them.
- One model per file. A kit of pieces = one \`foliage.export_glb("name_piece.glb", objects=[...])\`
  per piece, each built at the origin.
- A level or a set in one file: every thing its own named object ("Crate 1", "North tower"), joining only the
  parts of one thing. The names stay in the .glb, so \`place_objects\` arrange "split" can turn each into a scene
  object a person can grab.
- Paths: a bare name ("sword_alt.glb") goes next to the script; a path with folders is from the project root.
- Detail follows the game's look and how close the player gets. Stylized props: hundreds to a few thousand
  triangles. What fills the screen (a weapon in hand, a hero, a boss) in a detailed game: 10,000-60,000, with
  beveled edges, several materials of different roughness and small parts. Far copies get simpler by themselves.

## Materials
- \`foliage.material(name, color, roughness=0.8, metallic=0.0, emission=None, strength=1.0, alpha=1.0)\`
  -> material that survives glTF export (glow: emission color + strength; glass: alpha < 1). Image textures on a
  Principled BSDF (base color, roughness, metallic, normal) are exported too: paint them with numpy / bpy.data.images,
  or bake them (Cycles works: wear, ambient occlusion) on UVs.
- \`foliage.palette({"bark": "#6e4a2f", "leaf": "#6fa63a"}, roughness=0.85)\` -> one tiny swatch texture shared
  by many parts (stylized low-poly). \`pal.apply(obj, "leaf")\` paints all faces;
  \`pal.apply(obj, "moss", faces=lambda f: f.normal.z > 0.7)\` paints some (f.center, f.normal, f.index).
- \`foliage.set_material(obj, mat, faces=None)\`. Any \`material=\` argument also takes a palette or "#rrggbb".

## Shapes (each returns a new mesh object, centered on \`location\`)
Common arguments: \`location=(x, y, z), rotation=(x, y, z) degrees, scale, material, smooth=False, parent\`.
- \`foliage.box(name, size=(x, y, z), bevel=0.0, bevel_segments=1)\`
- \`foliage.cylinder(name, radius, depth, vertices=8, radius_top=None, bevel=0.0)\` (upright along Z)
- \`foliage.cone(name, radius, depth, vertices=8, radius_top=0.0)\`
- \`foliage.sphere(name, radius, detail=1)\` low-poly icosphere: detail 0 = 20, 1 = 80, 2 = 320 faces
- \`foliage.uv_sphere(name, radius, segments=12, rings=6)\`
- \`foliage.plane(name, size=(x, y))\` flat on the ground, facing up
- \`foliage.lathe(name, profile=[(radius, z), ...], segments=12)\` spins a side profile around Z, bottom to top
  (barrels, bottles, vases, mushrooms, columns); a radius of 0 closes to a point
- \`foliage.mesh(name, verts=[(x, y, z)...], faces=[(0, 1, 2, ...)...])\`
- \`foliage.rock(name, size=1.0, detail=1, roughness=0.25, seed=0, flatten=0.6)\` faceted rock resting on its location

## Changing shapes
- \`foliage.jitter(obj, amount=0.05, seed=0)\` moves vertices randomly (organic look); deterministic by seed
- \`foliage.bevel(obj, width=0.02, segments=1)\`, \`foliage.shade(obj, "flat" | "smooth" | "auto", angle=30)\`
- \`foliage.place(obj, location=None, rotation=None, scale=None)\`, \`foliage.apply_transform(obj)\`
- \`foliage.join([objs], name)\` -> one mesh (keeps materials, UVs and bone weights)
- \`foliage.set_origin(obj, "base" | "center" | (x, y, z))\`, \`foliage.bounds(objs)\` -> (min, max, size)
- \`foliage.objects(kind=None)\`, \`foliage.clear()\` (done before your script; call it between the models of one script: materials and palettes stay), \`foliage.import_file(path)\`
- \`foliage.inputs\`: names of objects imported from the call's \`imports\`

## Characters
- \`rig = foliage.humanoid(height=1.8, shoulders=None, hips_width=None, arm_length=1.0, leg_length=1.0)\`
  the engine's humanoid skeleton: root > pelvis > spine_01 > spine_02 > spine_03 > neck_01 > Head;
  spine_03 > clavicle_l > upperarm_l > lowerarm_l > hand_l; pelvis > thigh_l > calf_l > foot_l > ball_l;
  same with _r (_l = character's left = +X). Standing on z = 0, facing -Y, T-pose (arms out to the sides).
  The engine's motion libraries (walk, run, jumps, attacks, emotes...) play on it as made: prefer them to
  hand-made clips (search_motion, use_motion). Old names (hips, chest, upper_arm.L, shin.R...) still work.
- \`rig.head(bone)\`, \`rig.tail(bone)\`, \`rig.mid(bone)\`, \`rig.length(bone)\`: world positions to build parts around.
- \`foliage.bind(part, rig, bone)\`: the part moves rigidly with that bone (robust; build parts, bind each, join).
- \`foliage.skin(obj, rig)\`: one mesh, each vertex to its nearest bone.
- \`foliage.armature(name, bones=[{"name", "head", "tail", "parent"}])\` for other creatures (humanoids: use foliage.humanoid).

## Animation (every action is exported as a named clip; 24 frames = 1 s)
- \`foliage.idle(rig, name="Idle", length=48, amount=1.0)\`, \`foliage.walk(rig, name="Walk", length=24, stride=1.0, arms=1.0, bob=1.0)\`
  simple ready-made loops for humanoid rigs, in place (the game moves the character).
- \`foliage.action(rig, "Wave", {0: {"upperarm_r": {"rot": (0, 0, -75)}}, 12: {"upperarm_r": {"rot": (0, 0, 60)}}}, length=24, loop=True)\`
  bone "rot" in degrees from the rest pose: +x swings forward (limbs forward, spine/head bend forward, feet toes-up),
  +z swings away from the body (same meaning on both sides; T-pose arms hang down at z = -75), y twists.
  Bone "loc": meters from rest, scene axes.
- Objects: \`foliage.action(obj, "Open", {0: {"rot": (0, 0, 0)}, 12: {"rot": (0, 0, 90)}}, loop=False)\`;
  \`foliage.spin(obj, "Spin", seconds=2)\`, \`foliage.bob(obj, "Float", height=0.1, seconds=2)\`.

## Output
- \`foliage.export_glb(path=None, objects=None, animations=True)\`: .glb next to the script, with modifiers and
  transforms applied, +Y up, clips, materials and textures embedded. Checks scale/ground/centering first.
- \`foliage.save_blend(path=None)\`: also save the .blend so a person can open it. \`foliage.check()\`, \`foliage.warn(text)\`.
- Re-running a script replaces only files it made itself. Other existing files are never overwritten.

## One-line builders (stand-ins)
Simple low-poly models from a few named options (colors "#rrggbb"). They come out alike in every game, so they
are for quick tests, for what stays far in the background, or when the user asks. \`foliage.character\` is also a
fair starting body: it is rigged, and your own head, clothes, gear and proportions go on it.
- \`foliage.kit([{"make": "tree", "name": "oak", "kind": "oak", "seed": 2}, {"make": "building", "name": "cottage"}, ...])\`
  makes MANY in one run, each its own \`<name>.glb\` next to the script (or \`folder="assets/models/props"\`);
  every key besides make/name is that builder's option. Returns the paths. A whole village in one call.
- \`foliage.character(name, height=1.8, body=average|slim|broad|stout, skin, hair=short|long|ponytail|bun|bald|spiky,
  hair_color, outfit=tunic|robe|peasant|noble|none, armour=plate|leather|chain, helmet=open|full|hood, cloak=True|"#color",
  weapon=sword|axe|spear|staff|dagger|hammer|bow, shield=round|kite, beard=True|"#color", colors={cloth, pants, boots,
  leather, steel, trim, cloak, shield}, animations=True)\` -> (mesh, rig): on the engine's skeleton (motion clips play on
  it: \`search_motion\` with a list and \`use: true\`), with Idle and Walk. A knight without a helmet in a red cloak:
  \`foliage.character("Knight", armour="plate", cloak="#b02a2a", weapon="sword", shield="kite")\`.
- \`foliage.building(name, kind=cottage|house|shop|tower|barn|tavern|chapel, width, depth, floors,
  walls=plaster|stone|wood|brick, roof=gable|hip|flat|cone, wall_color, roof_color, trim_color, door, windows, chimney,
  timber, awning=True|"#color", sign, counter, goods=produce|parcels|none, steeple, seed)\` door on the front (-Y),
  windows lit at random. A shop defaults to an awning, a front-facing sign and a produce stand beside the door.
  Try \`foliage.building("Post", kind="shop", goods="parcels", awning="#2a8a96")\` for tied packages and an
  envelope sign. Set counter=False for open space or goods="none" to dress the stand yourself.
- \`foliage.tree(name, kind=oak|pine|birch|willow|dead|palm|fruit, height, seed, leaf_color, trunk_color)\`,
  \`foliage.bush(name, size, seed, color, flowers="#color")\`, \`foliage.rocks(name, size, count, seed, color, moss)\`
- \`foliage.fence(name, length, kind=picket|rail|stone|iron, height, color)\` along X, \`foliage.well(name, radius, roof,
  roof_color)\`, \`foliage.barrel(name, height, color, open)\`, \`foliage.crate(name, size, color)\`
- Furniture: \`foliage.table\`, \`foliage.chair\`, \`foliage.bench\`, \`foliage.shelf(filled)\`, \`foliage.bed(blanket)\`
- \`foliage.sign(name, kind=post|arrow|hanging, arrows)\`, \`foliage.lamp(name, kind=post|torch|lantern|brazier, glow)\`
  (the glowing part is emissive; add a light component in the scene to light things)
- \`foliage.STYLE\` holds the shared colors; \`foliage.BUILDERS\` maps names to builders.
For 2D games, bake a whole kit in ONE \`model_to_pixel_art\` call with \`models: [...]\`.

## Example: crate
\`\`\`python
wood = foliage.material("Wood", "#9a6b3f", roughness=0.85)
trim = foliage.material("Trim", "#6b4526", roughness=0.9)
parts = [foliage.box("Body", size=(0.9, 0.9, 0.9), location=(0, 0, 0.5), material=wood, bevel=0.01)]
for x in (-0.47, 0.47):
    for y in (-0.47, 0.47):
        parts.append(foliage.box("Post", size=(0.11, 0.11, 1.0), location=(x, y, 0.5), material=trim, bevel=0.008))
foliage.join(parts, "Crate")
foliage.export_glb()
\`\`\`

## Example: character with clips
\`\`\`python
cloth, skin = foliage.material("Tunic", "#3d6fb0"), foliage.material("Skin", "#e0ac7e", roughness=0.7)
rig = foliage.humanoid(height=1.7)
parts = []
def limb(bone, radius, mat):
    a, b = rig.head(bone), rig.tail(bone)
    p = foliage.cylinder(bone, radius=radius, depth=(b - a).length, vertices=6, material=mat)
    p.rotation_mode = "QUATERNION"; p.rotation_quaternion = (b - a).to_track_quat("Z", "Y"); p.location = (a + b) / 2
    parts.append(foliage.bind(p, rig, bone))
for side in ("l", "r"):
    for bone, r, m in (("upperarm", 0.055, cloth), ("lowerarm", 0.045, skin), ("thigh", 0.075, cloth), ("calf", 0.06, cloth)):
        limb(f"{bone}_{side}", r, m)
bottom, top = rig.head("pelvis").z - 0.06, rig.tail("spine_03").z  # torso from the hips to the shoulders
parts.append(foliage.bind(foliage.box("Torso", size=(0.36, 0.22, top - bottom), location=(0, 0, (bottom + top) / 2), material=cloth, bevel=0.02), rig, "spine_02"))
parts.append(foliage.bind(foliage.box("Head", size=(0.22, 0.24, rig.length("Head") + 0.08), location=rig.mid("Head"), material=skin, bevel=0.04), rig, "Head"))
for side in ("l", "r"):  # feet: the lowest part, resting on z = 0
    a = rig.head(f"foot_{side}")
    parts.append(foliage.bind(foliage.box("Foot", size=(0.11, 0.22, 0.08), location=(a.x, a.y - 0.06, 0.04), material=cloth), rig, f"foot_{side}"))
foliage.join(parts, "Hero")
foliage.idle(rig); foliage.walk(rig)
foliage.export_glb()
\`\`\`

## What you get back
Text with what was made (files created / replaced), facts per model (width x height x depth in meters,
triangles, materials, bones, clips) and warnings, then images: per model a sheet (top: front, side;
bottom: back, three-quarter) and per clip 4 frames. Errors name the script line. Look, fix, run again.
`
