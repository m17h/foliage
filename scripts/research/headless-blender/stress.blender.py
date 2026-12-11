# Research prototype: one Foliage Blender script that touches the Blender features Claude's
# scripts and Foliage's conversion use, so headless options can be compared on all of them.
# Runs through Foliage's real bootstrap (foliage, bpy, bmesh, Vector... already imported).
import os

steel = foliage.material("Steel", "#8298b8", roughness=0.35, metallic=0.8)
wood = foliage.material("Wood", "#9a6b3f", roughness=0.85)
glow = foliage.material("Glow", "#ffcc55", emission="#ffcc55", strength=3.0)

# 1. Modifiers Claude uses: bevel, subdivision, mirror, solidify, array, boolean (exact), weld, displace-free.
body = foliage.box("Body", size=(1.0, 0.6, 0.4), location=(0, 0, 0.2), material=steel)
m = body.modifiers.new("Bevel", "BEVEL"); m.width = 0.04; m.segments = 3; m.limit_method = "ANGLE"
cutter = foliage.cylinder("Cutter", radius=0.15, depth=1.0, location=(0.2, 0, 0.3), rotation=(90, 0, 0))
b = body.modifiers.new("Hole", "BOOLEAN"); b.operation = "DIFFERENCE"; b.object = cutter; b.solver = "EXACT"
cutter.hide_set(True); cutter.hide_render = True
s = body.modifiers.new("Smooth", "SUBSURF"); s.levels = 1; s.render_levels = 1

wing = foliage.box("Wing", size=(0.5, 0.2, 0.04), location=(0.75, 0, 0.3), material=wood)
mi = wing.modifiers.new("Mirror", "MIRROR"); mi.use_axis[0] = True; mi.mirror_object = body
so = wing.modifiers.new("Shell", "SOLIDIFY"); so.thickness = 0.02

rail = foliage.box("Rail", size=(0.08, 0.08, 0.08), location=(-0.6, 0.5, 0.04), material=wood)
ar = rail.modifiers.new("Array", "ARRAY"); ar.count = 8; ar.relative_offset_displace = (1.6, 0, 0)

# 2. Geometry nodes (Claude sometimes builds node groups): a grid of instanced cubes, realized.
gn_obj = foliage.plane("Field", size=(0.6, 0.6), location=(0, -0.9, 0), material=wood)
mod = gn_obj.modifiers.new("Studs", "NODES")
tree = bpy.data.node_groups.new("Studs", "GeometryNodeTree")
tree.interface.new_socket("Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
tree.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
n_in = tree.nodes.new("NodeGroupInput"); n_out = tree.nodes.new("NodeGroupOutput")
pts = tree.nodes.new("GeometryNodeMeshToPoints")
cube = tree.nodes.new("GeometryNodeMeshCube"); cube.inputs["Size"].default_value = (0.05, 0.05, 0.05)
inst = tree.nodes.new("GeometryNodeInstanceOnPoints")
real = tree.nodes.new("GeometryNodeRealizeInstances")
join = tree.nodes.new("GeometryNodeJoinGeometry")
tree.links.new(n_in.outputs[0], pts.inputs["Mesh"])
tree.links.new(pts.outputs["Points"], inst.inputs["Points"])
tree.links.new(cube.outputs["Mesh"], inst.inputs["Instance"])
tree.links.new(inst.outputs["Instances"], real.inputs[0])
tree.links.new(n_in.outputs[0], join.inputs[0])
tree.links.new(real.outputs[0], join.inputs[0])
tree.links.new(join.outputs[0], n_out.inputs[0])
mod.node_group = tree

# 3. An image texture made in the script (pixel art style), UV mapped, packed into the .glb.
img = bpy.data.images.new("Checker", 16, 16, alpha=False)
px = []
for y in range(16):
    for x in range(16):
        c = (0.9, 0.3, 0.2, 1) if (x // 4 + y // 4) % 2 else (0.95, 0.9, 0.8, 1)
        px.extend(c)
img.pixels = px
img.pack()
tex_mat = bpy.data.materials.new("Checker"); tex_mat.use_nodes = True
bsdf = tex_mat.node_tree.nodes.get("Principled BSDF")
tn = tex_mat.node_tree.nodes.new("ShaderNodeTexImage"); tn.image = img; tn.interpolation = "Closest"
tex_mat.node_tree.links.new(tn.outputs["Color"], bsdf.inputs["Base Color"])
sign = foliage.box("Sign", size=(0.4, 0.05, 0.4), location=(-0.4, 0.9, 0.2))
bpy.context.view_layer.objects.active = sign
sign.select_set(True)
bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.smart_project(angle_limit=1.15); bpy.ops.object.mode_set(mode="OBJECT")
foliage.set_material(sign, tex_mat)

# 4. Shape keys (morph targets) with an animated value.
blob = foliage.uv_sphere("Blob", radius=0.15, segments=16, rings=8, location=(0.5, 0.9, 0.2), material=glow, smooth=True)
blob.shape_key_add(name="Basis")
sq = blob.shape_key_add(name="Squash")
for v in sq.data:
    v.co.z *= 0.5
sq.value = 0.0; sq.keyframe_insert("value", frame=1)
sq.value = 1.0; sq.keyframe_insert("value", frame=12)

foliage.export_glb("assets/models/stress_props.glb", objects=[body, wing, rail, gn_obj, sign, blob])

# 5. The builders: a dressed, rigged character with its clips, a building, a tree.
foliage.clear()
foliage.character("Knight", armour="plate", helmet="open", weapon="sword", shield="round", cloak=True)
foliage.export_glb("assets/models/stress_knight.glb")
foliage.clear()
foliage.building("Shop", kind="shop", seed=3)
foliage.export_glb("assets/models/stress_shop.glb")
foliage.clear()
foliage.tree("Oak", kind="oak", seed=2)
foliage.export_glb("assets/models/stress_oak.glb")

# 6. FBX and OBJ round trips (the importers Foliage's conversion relies on).
foliage.clear()
foliage.character("Villager", animations=True)
bpy.ops.export_scene.fbx(filepath=foliage.path("assets/models/stress_villager.fbx"), bake_anim=True)
bpy.ops.wm.obj_export(filepath=foliage.path("assets/models/stress_villager.obj"))
foliage.clear()
foliage.import_file("assets/models/stress_villager.fbx")
print("FBX objects:", sorted(o.type for o in bpy.data.objects), "actions:", len(bpy.data.actions))
foliage.clear()
foliage.import_file("assets/models/stress_villager.obj")
print("OBJ objects:", len(bpy.data.objects))
foliage.save_blend("assets/models/stress.blend")
