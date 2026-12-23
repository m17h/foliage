# SPDX-License-Identifier: GPL-3.0-or-later
# Part of Foliage. Runs inside Blender and uses its Python API, so, like Blender, it is free
# software under the GNU General Public License, version 3 or later.
"""foliage: the engine's helper for Blender scripts (Foliage).

Already imported in every script, together with bpy, bmesh, math, random,
Vector, Euler and Matrix (also as `age`, its name before the rename to
Foliage, so scripts saved in projects earlier keep running). Conventions (the engine's, so models drop in as-is):

- 1 Blender unit = 1 meter. +Z is up in Blender (+Y up after export).
- The model faces -Y in Blender (Blender's "front" view), its left is +X.
- The model's base sits on z = 0 at the origin (feet / bottom on the ground).
- Rotations are in degrees. Colors are "#rrggbb" or (r, g, b) 0-1, as seen.

Everything here builds real geometry (no live modifiers), so what the preview
shows is what the game gets.
"""
import math
import os
import random as _random

import bmesh
import bpy
from mathutils import Euler, Matrix, Vector

_CFG = {}
_REPORT = {"warnings": [], "exports": [], "saved": [], "imports": []}
_allowed = None

PROJECT = ""
SCRIPT = ""
SCRIPT_DIR = ""
NAME = "model"
FPS = 24
inputs = []


def _init(cfg, report, allowed_write):
    global _CFG, _REPORT, _allowed, PROJECT, SCRIPT, SCRIPT_DIR, NAME
    _CFG, _REPORT, _allowed = cfg, report, allowed_write
    PROJECT = cfg["project"]
    SCRIPT = cfg["script"]
    SCRIPT_DIR = os.path.dirname(SCRIPT)
    NAME = cfg["stem"]


def warn(message):
    """Adds a warning to the run's report (the agent sees it)."""
    text = str(message)
    if text not in _REPORT["warnings"]:
        _REPORT["warnings"].append(text)
    print("WARNING:", text)


# --- scene -------------------------------------------------------------------

def clear(everything=False):
    """Empties the scene (objects, meshes, actions), for the next model of the same script. Materials, palettes and
    images stay, so the ones your script holds keep working (only what a model uses is exported); clear(True) removes
    them too. Runs automatically before your script."""
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    looks = (bpy.data.materials, bpy.data.images, bpy.data.node_groups, bpy.data.textures)
    for coll in (bpy.data.meshes, bpy.data.armatures, bpy.data.actions, bpy.data.curves, bpy.data.cameras,
                 bpy.data.lights) + (looks if everything else ()):
        for block in list(coll):
            try:
                coll.remove(block)
            except Exception:
                pass
    for c in list(bpy.data.collections):
        bpy.data.collections.remove(c)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    scene.render.fps = FPS
    scene.frame_start = 0
    scene.frame_end = 24
    scene.frame_set(0)


def _prepare_scene(open_path, imports):
    if open_path:
        bpy.ops.wm.open_mainfile(filepath=open_path, load_ui=False)
        _REPORT["imports"].append({"file": _rel(open_path), "objects": [o.name for o in bpy.data.objects]})
    else:
        clear()
    for path in imports:
        names = import_file(path)
        inputs.extend(names)


def import_file(path):
    """Imports a model file (glb, gltf, fbx, obj, stl, ply, usd*) into the scene; returns the new object names."""
    path = _abs(path)
    before = set(bpy.data.objects)
    ext = os.path.splitext(path)[1].lower()
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=path)
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=path)
    elif ext == ".obj":
        bpy.ops.wm.obj_import(filepath=path)
    elif ext == ".stl":
        bpy.ops.wm.stl_import(filepath=path)
    elif ext == ".ply":
        bpy.ops.wm.ply_import(filepath=path)
    elif ext in (".usd", ".usda", ".usdc", ".usdz"):
        bpy.ops.wm.usd_import(filepath=path)
    else:
        raise ValueError(f"foliage.import_file can't read {ext} files")
    names = [o.name for o in bpy.data.objects if o not in before]
    _REPORT["imports"].append({"file": _rel(path), "objects": names})
    return names


def objects(kind=None):
    """Objects in the scene, optionally only one type: "MESH", "ARMATURE", ..."""
    return [o for o in bpy.context.scene.objects if kind is None or o.type == kind]


def _collection():
    return bpy.context.scene.collection


def _sync():
    """Brings matrix_world up to date after locations, rotations or parents changed."""
    bpy.context.view_layer.update()


# --- paths ---------------------------------------------------------------------

def _abs(path):
    if os.path.isabs(path):
        return os.path.normpath(path)
    path = path.replace("\\", "/")
    base = PROJECT if "/" in path else SCRIPT_DIR
    return os.path.normpath(os.path.join(base, path))


def _rel(path):
    try:
        rel = os.path.relpath(os.path.abspath(path), PROJECT)
    except ValueError:
        return path
    return rel.replace("\\", "/") if not rel.startswith("..") else path


def path(name=None, ext=".glb"):
    """Where an output goes. None: next to the script with its name ("sword.glb");
    a bare file name: next to the script; a path with folders: from the project root."""
    if name is None:
        name = NAME + ext
    elif not os.path.splitext(name)[1]:
        name += ext
    return _abs(name)


# --- colors and materials --------------------------------------------------------

def _srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def rgb(color):
    """'#a0522d' or (r, g, b) as seen (sRGB, 0-1) -> (r, g, b) as seen."""
    if isinstance(color, str):
        h = color.strip().lstrip("#")
        if len(h) == 3:
            h = "".join(ch * 2 for ch in h)
        if len(h) == 8:
            h = h[:6]
        if len(h) != 6:
            raise ValueError(f"Not a color: {color!r} (use '#rrggbb')")
        return tuple(int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
    c = tuple(float(v) for v in color)
    if any(v > 1.0 for v in c[:3]):
        c = tuple(v / 255 for v in c)
    return c[:3]


def _linear(color, alpha=1.0):
    r, g, b = rgb(color)
    return (_srgb_to_linear(r), _srgb_to_linear(g), _srgb_to_linear(b), alpha)


def _principled(mat):
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    bsdf = next((n for n in nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf is None:
        nodes.clear()
        out = nodes.new("ShaderNodeOutputMaterial")
        bsdf = nodes.new("ShaderNodeBsdfPrincipled")
        mat.node_tree.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return bsdf


def _input(bsdf, *names):
    for n in names:
        if n in bsdf.inputs:
            return bsdf.inputs[n]
    return None


def material(name, color="#cccccc", roughness=0.8, metallic=0.0, emission=None, strength=1.0, alpha=1.0):
    """A simple material that survives glTF export: base color, roughness, metal,
    optional glow (emission color + strength) and transparency (alpha < 1).
    Calling it again with the same name updates and returns the same material."""
    mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    bsdf = _principled(mat)
    bsdf.inputs["Base Color"].default_value = _linear(color)
    bsdf.inputs["Roughness"].default_value = float(roughness)
    bsdf.inputs["Metallic"].default_value = float(metallic)
    em = _input(bsdf, "Emission Color", "Emission")
    es = _input(bsdf, "Emission Strength")
    if emission is not None and em is not None:
        em.default_value = _linear(emission)
        if es is not None:
            es.default_value = float(strength)
    elif es is not None:
        es.default_value = 0.0
    bsdf.inputs["Alpha"].default_value = float(alpha)
    if alpha < 1.0:
        for attr, value in (("surface_render_method", "BLENDED"), ("blend_method", "BLEND")):
            try:
                setattr(mat, attr, value)
            except Exception:
                pass
    mat.diffuse_color = _linear(color, alpha)
    mat.roughness = float(roughness)
    mat.metallic = float(metallic)
    return mat


def _as_material(m):
    if m is None or isinstance(m, bpy.types.Material):
        return m
    if isinstance(m, Palette):
        return m.material
    if isinstance(m, str) and m in bpy.data.materials:
        return bpy.data.materials[m]
    if isinstance(m, (str, tuple, list)):
        key = m if isinstance(m, str) else "#%02x%02x%02x" % tuple(round(v * 255) for v in rgb(m))
        return material("Color " + key, key)
    raise TypeError(f"Not a material: {m!r}")


def set_material(obj, mat, faces=None):
    """Gives `obj` (all faces, or only those `faces` indices / predicate(face)) a material."""
    mat = _as_material(mat)
    me = obj.data
    if mat.name not in [m.name for m in me.materials if m]:
        me.materials.append(mat)
    index = [m.name if m else None for m in me.materials].index(mat.name)
    for poly in me.polygons:
        if _face_selected(obj, poly, faces):
            poly.material_index = index
    return obj


def _face_selected(obj, poly, faces):
    if faces is None:
        return True
    if callable(faces):
        return bool(faces(_FaceView(obj, poly)))
    return poly.index in faces


class _FaceView:
    """What a face predicate sees: center and normal in object space, its index."""

    def __init__(self, obj, poly):
        self.index = poly.index
        self.center = poly.center.copy()
        self.normal = poly.normal.copy()


class Palette:
    """One small texture of color swatches shared by many objects: stylized low-poly
    art in one material. `pal.apply(obj, "bark")` paints an object (or some faces)."""

    def __init__(self, colors, name="Palette", roughness=0.85, metallic=0.0, emissive=None):
        if not colors:
            raise ValueError("A palette needs at least one color")
        self.names = list(colors.keys())
        self.cell = 4
        w, h = self.cell * len(self.names), self.cell
        img = bpy.data.images.get(name) or bpy.data.images.new(name, w, h, alpha=False)
        if tuple(img.size) != (w, h):
            img.scale(w, h)
        px = [0.0] * (w * h * 4)
        for i, key in enumerate(self.names):
            r, g, b = rgb(colors[key])
            for y in range(h):
                for x in range(i * self.cell, (i + 1) * self.cell):
                    o = (y * w + x) * 4
                    px[o:o + 4] = (r, g, b, 1.0)
        img.pixels.foreach_set(px)
        img.update()
        img.pack()
        self.image = img
        mat = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        bsdf = _principled(mat)
        tex = next((n for n in mat.node_tree.nodes if n.type == "TEX_IMAGE"), None) or mat.node_tree.nodes.new("ShaderNodeTexImage")
        tex.image = img
        tex.interpolation = "Closest"
        mat.node_tree.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        bsdf.inputs["Roughness"].default_value = float(roughness)
        bsdf.inputs["Metallic"].default_value = float(metallic)
        if emissive:
            em = _input(bsdf, "Emission Color", "Emission")
            es = _input(bsdf, "Emission Strength")
            if em is not None and es is not None:
                mat.node_tree.links.new(tex.outputs["Color"], em)
                es.default_value = float(emissive)
        mat.diffuse_color = _linear(colors[self.names[0]])
        self.material = mat

    def uv(self, key):
        if key not in self.names:
            raise KeyError(f"{key!r} is not in the palette ({', '.join(self.names)})")
        return ((self.names.index(key) + 0.5) / len(self.names), 0.5)

    def apply(self, obj, key, faces=None):
        """Paints `obj` (all faces, or `faces`: indices or predicate(face) using face.center / face.normal)."""
        set_material(obj, self.material, faces)
        me = obj.data
        if not me.uv_layers:
            me.uv_layers.new(name="UVMap")
        layer = me.uv_layers.active.data
        u, v = self.uv(key)
        for poly in me.polygons:
            if _face_selected(obj, poly, faces):
                for li in poly.loop_indices:
                    layer[li].uv = (u, v)
        return obj


def palette(colors, name="Palette", roughness=0.85, metallic=0.0, emissive=None):
    """foliage.palette({"bark": "#6b4a2b", "leaf": "#4f8f3a"}) -> Palette."""
    return Palette(colors, name, roughness, metallic, emissive)


# --- building meshes ---------------------------------------------------------------

def _finish(name, bm, location, rotation, scale, material, smooth, parent):
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    _collection().objects.link(ob)
    if parent is not None:
        ob.parent = parent
    ob.location = Vector(location)
    ob.rotation_euler = Euler([math.radians(a) for a in rotation], "XYZ")
    ob.scale = Vector(scale) if isinstance(scale, (tuple, list)) else Vector((scale, scale, scale))
    for poly in me.polygons:
        poly.use_smooth = bool(smooth)
    if material is not None:
        set_material(ob, material)
    return ob


def _bm_with_uv():
    bm = bmesh.new()
    bm.loops.layers.uv.new("UVMap")
    return bm


def _bevel_bm(bm, width, segments):
    if width and width > 0:
        bmesh.ops.bevel(bm, geom=list(bm.verts) + list(bm.edges), offset=width, segments=max(1, int(segments)),
                        profile=0.5, affect="EDGES", clamp_overlap=True)


def box(name="Box", size=(1, 1, 1), location=(0, 0, 0), rotation=(0, 0, 0), scale=1, material=None,
        bevel=0.0, bevel_segments=1, smooth=False, parent=None):
    """A box `size` = (width x, depth y, height z) meters, centered on `location`."""
    if not isinstance(size, (tuple, list)):
        size = (size, size, size)
    bm = _bm_with_uv()
    bmesh.ops.create_cube(bm, size=1.0, calc_uvs=True)
    bmesh.ops.scale(bm, vec=Vector(size), verts=bm.verts)
    _bevel_bm(bm, bevel, bevel_segments)
    return _finish(name, bm, location, rotation, scale, material, smooth, parent)


def cylinder(name="Cylinder", radius=0.5, depth=1.0, vertices=8, radius_top=None, location=(0, 0, 0),
             rotation=(0, 0, 0), scale=1, material=None, bevel=0.0, smooth=False, parent=None):
    """An upright cylinder (or a tapered one with `radius_top`), centered on `location`; few `vertices` = low-poly."""
    bm = _bm_with_uv()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=max(3, int(vertices)), radius1=radius,
                          radius2=radius if radius_top is None else radius_top, depth=depth, calc_uvs=True)
    _bevel_bm(bm, bevel, 1)
    return _finish(name, bm, location, rotation, scale, material, smooth, parent)


def cone(name="Cone", radius=0.5, depth=1.0, vertices=8, radius_top=0.0, **kw):
    """An upright cone, centered on `location` (tip at +depth/2)."""
    return cylinder(name, radius=radius, depth=depth, vertices=vertices, radius_top=radius_top, **kw)


def sphere(name="Sphere", radius=0.5, detail=1, location=(0, 0, 0), rotation=(0, 0, 0), scale=1, material=None,
           smooth=False, parent=None):
    """A low-poly ball (icosphere): detail 0 = 20 faces, 1 = 80, 2 = 320."""
    bm = _bm_with_uv()
    # bmesh counts the plain icosahedron as 1 subdivision.
    bmesh.ops.create_icosphere(bm, subdivisions=max(0, int(detail)) + 1, radius=radius, calc_uvs=True)
    return _finish(name, bm, location, rotation, scale, material, smooth, parent)


def uv_sphere(name="Sphere", radius=0.5, segments=12, rings=6, location=(0, 0, 0), rotation=(0, 0, 0), scale=1,
              material=None, smooth=True, parent=None):
    """A ball made of rings and segments (rounder silhouettes)."""
    bm = _bm_with_uv()
    bmesh.ops.create_uvsphere(bm, u_segments=max(3, int(segments)), v_segments=max(2, int(rings)), radius=radius, calc_uvs=True)
    return _finish(name, bm, location, rotation, scale, material, smooth, parent)


def plane(name="Plane", size=(1, 1), location=(0, 0, 0), rotation=(0, 0, 0), scale=1, material=None, parent=None):
    """A flat rectangle on the ground (XY), facing up."""
    if not isinstance(size, (tuple, list)):
        size = (size, size)
    bm = _bm_with_uv()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=0.5, calc_uvs=True)
    bmesh.ops.scale(bm, vec=Vector((size[0], size[1], 1)), verts=bm.verts)
    return _finish(name, bm, location, rotation, scale, material, False, parent)


def lathe(name="Lathe", profile=((0.5, 0), (0.5, 1)), segments=12, location=(0, 0, 0), rotation=(0, 0, 0), scale=1,
          material=None, smooth=False, parent=None):
    """Spins a side profile around the Z axis: `profile` = [(radius, z), ...] from bottom to top.
    Ends with radius 0 close to a point; others get a flat cap. Barrels, bottles, vases, mushrooms, columns."""
    pts = [(float(r), float(z)) for r, z in profile]
    if len(pts) < 2:
        raise ValueError("lathe needs at least two profile points")
    n = max(3, int(segments))
    bm = _bm_with_uv()
    rings = []
    for r, z in pts:
        if r <= 1e-6:
            rings.append([bm.verts.new((0, 0, z))])
        else:
            rings.append([bm.verts.new((r * math.cos(2 * math.pi * i / n), r * math.sin(2 * math.pi * i / n), z)) for i in range(n)])
    for a, b in zip(rings, rings[1:]):
        for i in range(n):
            j = (i + 1) % n
            if len(a) == 1 and len(b) == 1:
                continue
            if len(a) == 1:
                bm.faces.new((a[0], b[i], b[j]))
            elif len(b) == 1:
                bm.faces.new((a[i], a[j], b[0]))
            else:
                bm.faces.new((a[i], a[j], b[j], b[i]))
    if len(rings[0]) > 1:
        bm.faces.new(list(reversed(rings[0])))
    if len(rings[-1]) > 1:
        bm.faces.new(rings[-1])
    _simple_uvs(bm)
    return _finish(name, bm, location, rotation, scale, material, smooth, parent)


def mesh(name="Mesh", verts=(), faces=(), location=(0, 0, 0), rotation=(0, 0, 0), scale=1, material=None,
         smooth=False, parent=None):
    """A mesh from your own vertex list [(x, y, z), ...] and faces [(i, j, k, ...), ...]."""
    bm = _bm_with_uv()
    vs = [bm.verts.new(v) for v in verts]
    for f in faces:
        try:
            bm.faces.new([vs[i] for i in f])
        except ValueError:
            pass
    _simple_uvs(bm)
    return _finish(name, bm, location, rotation, scale, material, smooth, parent)


def _simple_uvs(bm):
    uv = bm.loops.layers.uv.active
    for f in bm.faces:
        for loop in f.loops:
            co = loop.vert.co
            loop[uv].uv = (co.x * 0.5 + 0.5, co.z * 0.5 + 0.5)


def rock(name="Rock", size=1.0, detail=1, roughness=0.25, seed=0, flatten=0.6, location=(0, 0, 0), rotation=(0, 0, 0),
         material=None, smooth=False, parent=None):
    """A faceted low-poly rock `size` meters across, resting on its location (base at z = location z)."""
    ob = sphere(name, radius=0.5, detail=detail, material=material, smooth=smooth, parent=parent)
    jitter(ob, roughness * 0.5, seed=seed)
    ob.data.transform(Matrix.Diagonal((size, size * (0.8 + 0.4 * _random.Random(seed).random()), size * flatten, 1)))
    _rebase(ob)
    ob.location = Vector(location)
    ob.rotation_euler = Euler([math.radians(a) for a in rotation], "XYZ")
    return ob


# --- changing meshes ---------------------------------------------------------------

def jitter(obj, amount=0.05, seed=0, scale=(1, 1, 1)):
    """Moves every vertex a random bit (deterministic `seed`): organic, hand-made low-poly look."""
    rnd = _random.Random(seed)
    for v in obj.data.vertices:
        v.co += Vector((rnd.uniform(-1, 1) * amount * scale[0], rnd.uniform(-1, 1) * amount * scale[1], rnd.uniform(-1, 1) * amount * scale[2]))
    obj.data.update()
    return obj


def bevel(obj, width=0.02, segments=1):
    """Rounds the edges a little (catches light, looks less like a placeholder)."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    _bevel_bm(bm, width, segments)
    bm.to_mesh(obj.data)
    bm.free()
    return obj


def shade(obj, mode="flat", angle=30):
    """'flat' (faceted low-poly), 'smooth', or 'auto' (smooth with sharp edges above `angle` degrees)."""
    me = obj.data
    for p in me.polygons:
        p.use_smooth = mode != "flat"
    if mode == "auto":
        try:
            me.set_sharp_from_angle(angle=math.radians(angle))
        except Exception:
            pass
    me.update()
    return obj


def place(obj, location=None, rotation=None, scale=None):
    """Sets where an object is (meters), how it is turned (degrees) and sized."""
    if location is not None:
        obj.location = Vector(location)
    if rotation is not None:
        obj.rotation_euler = Euler([math.radians(a) for a in rotation], "XYZ")
    if scale is not None:
        obj.scale = Vector(scale) if isinstance(scale, (tuple, list)) else Vector((scale, scale, scale))
    return obj


def apply_transform(obj):
    """Bakes location, rotation and scale into the mesh (the object ends at the origin, unrotated, scale 1)."""
    if obj.type != "MESH":
        return obj
    _sync()
    world = obj.matrix_world.copy()
    obj.parent = None
    obj.data.transform(world)
    obj.matrix_world = Matrix.Identity(4)
    if world.determinant() < 0:
        obj.data.flip_normals()
    obj.data.update()
    return obj


def join(objs, name=None):
    """Merges objects into one mesh (materials, UVs and bone weights are kept); returns it."""
    objs = [o for o in objs if o is not None and o.type == "MESH"]
    if not objs:
        raise ValueError("join needs mesh objects")
    rig = next((o.parent for o in objs if o.parent is not None and o.parent.type == "ARMATURE"), None)
    for o in objs:
        apply_transform(o)
        for m in [m for m in o.modifiers if m.type == "ARMATURE"]:
            o.modifiers.remove(m)
    if len(objs) > 1:
        view_layer = bpy.context.view_layer
        for o in view_layer.objects:
            o.select_set(False)
        for o in objs:
            o.select_set(True)
        view_layer.objects.active = objs[0]
        bpy.ops.object.join()
    ob = objs[0]
    if name:
        ob.name = name
        ob.data.name = name
    if rig is not None:
        _attach(ob, rig)
    return ob


def set_origin(obj, where="base"):
    """Moves the object's origin without moving its look: 'base' = center of its bottom (feet on the
    ground), 'center' = middle of its bounds, or (x, y, z) in world space."""
    me = obj.data
    if not me.vertices:
        return obj
    _sync()
    if where in ("base", "center"):
        xs, ys, zs = zip(*[(obj.matrix_world @ v.co)[:] for v in me.vertices])
        target = Vector(((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, min(zs) if where == "base" else (min(zs) + max(zs)) / 2))
    else:
        target = Vector(where)
    local = obj.matrix_world.inverted() @ target
    me.transform(Matrix.Translation(-local))
    obj.matrix_world = obj.matrix_world @ Matrix.Translation(local)
    me.update()
    return obj


def _rebase(obj):
    zs = [v.co.z for v in obj.data.vertices]
    if zs:
        obj.data.transform(Matrix.Translation((0, 0, -min(zs))))


def bounds(objs=None):
    """(min corner, max corner, size) of objects in world space, as Vectors."""
    objs = objs or objects("MESH")
    pts = []
    _sync()
    deps = bpy.context.evaluated_depsgraph_get()
    for o in objs:
        if o.type != "MESH":
            continue
        ev = o.evaluated_get(deps)
        me = ev.to_mesh()
        pts.extend(ev.matrix_world @ v.co for v in me.vertices)
        ev.to_mesh_clear()
    if not pts:
        z = Vector((0, 0, 0))
        return z, z, z
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return lo, hi, hi - lo


# --- characters ---------------------------------------------------------------------

# Old names of humanoid bones (scripts written before the engine convention keep working).
BONE_ALIASES = {
    "hips": "pelvis", "spine": "spine_01", "chest": "spine_03", "neck": "neck_01", "head": "Head",
    "upper_arm.L": "upperarm_l", "forearm.L": "lowerarm_l", "hand.L": "hand_l",
    "upper_arm.R": "upperarm_r", "forearm.R": "lowerarm_r", "hand.R": "hand_r",
    "thigh.L": "thigh_l", "shin.L": "calf_l", "foot.L": "foot_l",
    "thigh.R": "thigh_r", "shin.R": "calf_r", "foot.R": "foot_r",
}


class Rig(bpy.types.Object):
    """An armature object (Blender's own: use it wherever Blender takes an object, as a parent or a modifier's
    object) that also knows where its bones are. `rig.head("thigh_l")` / `rig.tail(...)` / `rig.mid(...)`
    are world positions to build body parts around; `rig.length(bone)`."""

    # Blender keeps its own things as this type when it is made from one: Rig(armature_object).
    __slots__ = ()

    @property
    def obj(self):
        """The armature object (the rig itself is one too; scripts from before that use this)."""
        return bpy.data.objects[self.name]

    @property
    def bones(self):
        return [b.name for b in self.obj.data.bones]

    def resolve(self, name):
        """The bone's name in this rig (old humanoid names such as "upper_arm.L" are accepted)."""
        if self.obj.data.bones.get(name) is None and name in BONE_ALIASES and self.obj.data.bones.get(BONE_ALIASES[name]) is not None:
            return BONE_ALIASES[name]
        return name

    def _bone(self, name):
        b = self.obj.data.bones.get(self.resolve(name))
        if b is None:
            raise KeyError(f"No bone {name!r}. Bones: {', '.join(self.bones)}")
        return b

    def head(self, name):
        _sync()
        return self.obj.matrix_world @ self._bone(name).head_local

    def tail(self, name):
        return self.obj.matrix_world @ self._bone(name).tail_local

    def mid(self, name):
        return (self.head(name) + self.tail(name)) / 2

    def length(self, name):
        return (self.tail(name) - self.head(name)).length


def armature(name="Rig", bones=()):
    """Your own skeleton: bones = [{"name", "head": (x,y,z), "tail": (x,y,z), "parent": name or None,
    "roll_z": optional (x,y,z) the bone's local Z should point to}, ...]."""
    arm = bpy.data.armatures.new(name)
    ob = bpy.data.objects.new(name, arm)
    _collection().objects.link(ob)
    view_layer = bpy.context.view_layer
    view_layer.objects.active = ob
    bpy.ops.object.mode_set(mode="EDIT")
    made = {}
    for spec in bones:
        eb = arm.edit_bones.new(spec["name"])
        eb.head = Vector(spec["head"])
        eb.tail = Vector(spec["tail"])
        d = eb.tail - eb.head
        if spec.get("roll_z") is not None:
            eb.align_roll(Vector(spec["roll_z"]))
        else:
            # Local +Z points forward (-Y) for upright bones and up for flat ones.
            eb.align_roll(Vector((0, 0, 1)) if abs(d.z) < 0.5 * d.length else Vector((0, -1, 0)))
        made[spec["name"]] = eb
    for spec in bones:
        if spec.get("parent"):
            made[spec["name"]].parent = made[spec["parent"]]
            made[spec["name"]].use_connect = False
    bpy.ops.object.mode_set(mode="OBJECT")
    arm.display_type = "STICK"
    for pb in ob.pose.bones:
        pb.rotation_mode = "XYZ"
    return Rig(ob)


# The engine's humanoid skeleton (the bones and rest pose of Quaternius' Universal Animation
# Library, so library clips play on it with no mapping). Per bone: parent, head (m, for a 1.8 m
# character, Blender axes: -Y forward, +Z up), the bone's direction (local +Y), its local +Z
# (roll) and length. Right-side bones mirror the left (x negated).
_HUMANOID = (
    ("root", None, (0, 0, 0), (0, 1, 0), (0, 0, 1), 0.05),
    ("pelvis", "root", (0, 0.0501, 0.9167), (0, -0.2497, 0.9683), (0, -0.9683, -0.2497), 0.1382),
    ("spine_01", "pelvis", (0, 0.0156, 1.0505), (0, -0.1225, 0.9925), (0, -0.9925, -0.1225), 0.124),
    ("spine_02", "spine_01", (0, 0.0004, 1.1736), (0, 0.0319, 0.9995), (0, -0.9995, 0.0319), 0.1413),
    ("spine_03", "spine_02", (0, 0.0049, 1.3148), (0, 0.0324, 0.9995), (0, -0.9995, 0.0324), 0.1729),
    ("neck_01", "spine_03", (0, 0.0105, 1.4876), (0, -0.1889, 0.982), (0, -0.982, -0.1889), 0.0826),
    ("Head", "neck_01", (0, -0.0051, 1.5687), (0, -0.0325, 0.9995), (0, -0.9995, -0.0325), 0.18),
    ("clavicle_l", "spine_03", (0.0188, -0.0714, 1.4579), (0.8618, 0.5073, -0.0006), (0.0006, 0.0003, 1), 0.2186),
    ("upperarm_l", "clavicle_l", (0.1919, 0.0654, 1.4408), (0.9999, 0.0171, 0), (0.0171, -0.9999, 0), 0.2744),
    ("lowerarm_l", "upperarm_l", (0.4663, 0.0701, 1.4408), (0.9999, -0.0172, 0), (-0.0172, -0.9999, 0), 0.2726),
    ("hand_l", "lowerarm_l", (0.7389, 0.0654, 1.4408), (1, 0, 0), (0, -1, 0), 0.1216),
    ("thigh_l", "pelvis", (0.089, -0.0014, 0.9321), (0, 0.007, -1), (0, 1, 0.007), 0.4003),
    ("calf_l", "thigh_l", (0.089, 0.0014, 0.5318), (0, 0.0801, -0.9968), (-0.0003, 0.9968, 0.0801), 0.4295),
    ("foot_l", "calf_l", (0.089, 0.0358, 0.1037), (0, -0.8598, -0.5107), (-0.001, 0.5107, -0.8598), 0.1733),
    ("ball_l", "foot_l", (0.089, -0.1132, 0.0152), (0, -1, 0), (0, 0, 1), 0.0789),
)
HUMANOID_BONES = tuple(b[0] for b in _HUMANOID) + tuple(b[0][:-2] + "_r" for b in _HUMANOID if b[0].endswith("_l"))


def humanoid(height=1.8, name="Rig", shoulders=None, hips_width=None, arm_length=1.0, leg_length=1.0):
    """The engine's humanoid skeleton, `height` meters tall, standing on z = 0, facing -Y, in a T-pose
    (arms straight out to the sides). Bones: root > pelvis > spine_01 > spine_02 > spine_03 > neck_01
    > Head; spine_03 > clavicle_l > upperarm_l > lowerarm_l > hand_l; pelvis > thigh_l > calf_l >
    foot_l > ball_l; and the same with _r (_l is the character's left, +X). Same names, directions
    and rolls as the engine's motion libraries, so their clips play on it as made.
    `shoulders` / `hips_width`: half-widths as a share of height (default 0.107 / 0.049);
    `arm_length` / `leg_length`: multipliers. Build body parts around rig.head()/tail()/mid(),
    then foliage.bind() (old bone names such as "upper_arm.L" still work)."""
    k = float(height) / 1.8
    table = {b[0]: b for b in _HUMANOID}
    leg = float(leg_length)
    armf = float(arm_length)
    # Where each bone's head is: its parent's head plus the table's offset, scaled.
    heads = {}
    for bname, parent, head, *_ in _HUMANOID:
        if parent is None:
            heads[bname] = Vector(head) * k
            continue
        off = (Vector(head) - Vector(table[parent][2])) * k
        if bname in ("calf_l", "foot_l"):
            off *= leg
        if bname in ("lowerarm_l", "hand_l"):
            off *= armf
        if bname == "pelvis":
            # Longer legs lift everything above them.
            off.z += (leg - 1) * (0.9321 - 0.1037) * k
        if bname == "thigh_l" and hips_width is not None:
            off.x = float(hips_width) * height - heads["pelvis"].x
        if bname == "upperarm_l" and shoulders is not None:
            off.x = float(shoulders) * height - heads["clavicle_l"].x
        heads[bname] = heads[parent] + off
    bones = []
    for bname, parent, _head, y, z, length in _HUMANOID:
        scale = k * (leg if bname in ("thigh_l", "calf_l") else armf if bname in ("upperarm_l", "lowerarm_l", "hand_l") else 1)
        h = heads[bname]
        yv, zv = Vector(y), Vector(z)
        bones.append({"name": bname, "head": tuple(h), "tail": tuple(h + yv * length * scale), "parent": parent, "roll_z": tuple(zv)})
        if bname.endswith("_l"):
            hr, yr, zr = Vector((-h.x, h.y, h.z)), Vector((-yv.x, yv.y, yv.z)), Vector((-zv.x, zv.y, zv.z))
            pr = parent[:-2] + "_r" if parent.endswith("_l") else parent
            bones.append({"name": bname[:-2] + "_r", "head": tuple(hr), "tail": tuple(hr + yr * length * scale), "parent": pr, "roll_z": tuple(zr)})
    return armature(name, bones)


def _attach(obj, rig):
    rig_obj = rig.obj if isinstance(rig, Rig) else rig
    _sync()
    world = obj.matrix_world.copy()
    obj.parent = rig_obj
    obj.matrix_parent_inverse = rig_obj.matrix_world.inverted()
    obj.matrix_world = world
    mod = next((m for m in obj.modifiers if m.type == "ARMATURE"), None) or obj.modifiers.new("Armature", "ARMATURE")
    mod.object = rig_obj


def bind(obj, rig, bone):
    """Rigidly attaches a whole body part to one bone (it moves with that bone). The most robust
    skinning for low-poly characters: build each part separately, bind it, then foliage.join() them."""
    bone = rig._bone(bone).name
    group = obj.vertex_groups.get(bone) or obj.vertex_groups.new(name=bone)
    group.add([v.index for v in obj.data.vertices], 1.0, "REPLACE")
    _attach(obj, rig)
    return obj


def skin(obj, rig, bones=None):
    """Gives each vertex of one mesh to its nearest bone (rigid, deterministic). For a body already
    modeled in one piece; `bones` limits which bones are used (default: all but root)."""
    names = [rig.resolve(b) for b in (bones or rig.bones) if b != "root"]
    segs = [(n, rig.head(n), rig.tail(n)) for n in names]
    groups = {n: (obj.vertex_groups.get(n) or obj.vertex_groups.new(name=n)) for n in names}
    _sync()
    mw = obj.matrix_world
    for v in obj.data.vertices:
        p = mw @ v.co
        best, dist = None, None
        for n, a, b in segs:
            ab = b - a
            t = max(0.0, min(1.0, (p - a).dot(ab) / max(ab.length_squared, 1e-9)))
            d = (a + ab * t - p).length
            if dist is None or d < dist:
                best, dist = n, d
        groups[best].add([v.index], 1.0, "REPLACE")
    _attach(obj, rig)
    return obj


# --- animation ------------------------------------------------------------------------

def _keyable(target):
    return target.obj if isinstance(target, Rig) else target


def _new_action(ob, name):
    ob.animation_data_create()
    old = bpy.data.actions.get(name)
    if old is not None:
        bpy.data.actions.remove(old)
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    ob.animation_data.action = act
    return act


def _stash(ob, act, name):
    ad = ob.animation_data
    track = ad.nla_tracks.new()
    track.name = name
    strip = track.strips.new(name, 0, act)
    try:
        if getattr(act, "slots", None) and len(act.slots):
            strip.action_slot = act.slots[0]
    except Exception:
        pass
    track.mute = False
    ad.action = None


def _rest(ob):
    if ob.type == "ARMATURE":
        for pb in ob.pose.bones:
            pb.location = (0, 0, 0)
            pb.rotation_euler = (0, 0, 0)
            pb.rotation_quaternion = (1, 0, 0, 0)
            pb.scale = (1, 1, 1)


def _intent_frame(direction):
    """The frame "rot" keys are given in: +Y along the bone, +Z the character's forward (-Y) made
    perpendicular to it (up for bones pointing forward or back), +X = Y x Z. Rotating about +X
    swings the bone's end forward, about +Z swings it toward the character's left side."""
    y = direction.normalized()
    fwd = Vector((0, -1, 0))
    if abs(y.dot(fwd)) > 0.9:
        fwd = Vector((0, 0, 1))
    z = (fwd - y * fwd.dot(y)).normalized()
    x = y.cross(z)
    return Matrix((x, y, z)).transposed()


def _bone_rotation(pb, rot, mirror):
    """A pose-bone quaternion from "rot" degrees in the intent frame, whatever the bone's roll."""
    x, y, z = rot
    if mirror:
        y, z = -y, -z
    rest = pb.bone.matrix_local.to_3x3()
    frame = _intent_frame(rest.col[1])
    e = Euler((math.radians(x), math.radians(y), math.radians(z)), "XYZ").to_matrix()
    return (rest.inverted() @ frame @ e @ frame.inverted() @ rest).to_quaternion()


def action(target, name, keys, length=None, loop=True, fps=None):
    """Keyframes one named clip (exported as a glTF animation with that name).

    target: a Rig (keys per bone) or an object (keys for the object itself).
    keys: {frame: {bone: {"rot": (x, y, z), "loc": (x, y, z)}}} for a rig,
          {frame: {"rot": ..., "loc": ..., "scale": ...}} for an object.
    Bone "rot" is in degrees from the rest pose: +x swings the bone forward (arms and legs
    forward, spine/neck/head bend forward, feet toes up), +z swings it away from the body
    (out to its side; -z brings T-pose arms down to the sides), y twists. The same on every
    rig, whatever its bone rolls; _r / .R bones are mirrored. Bone "loc" is an offset in meters
    from rest along the scene axes (z up). Object "rot"/"loc"/"scale" are absolute, like foliage.place.
    Frames start at 0; `length` (default: last key) ends the clip; loop=True makes the last
    frame equal the first so the clip repeats seamlessly. 24 frames = 1 second."""
    ob = _keyable(target)
    scene = bpy.context.scene
    if fps:
        scene.render.fps = int(fps)
    frames = sorted(int(f) for f in keys)
    if not frames:
        raise ValueError("action needs at least one key")
    length = int(length if length is not None else frames[-1])
    keys = {int(f): v for f, v in keys.items()}
    if loop and length not in keys and 0 in keys:
        keys[length] = keys[0]
        frames.append(length)
    act = _new_action(ob, name)
    last = {}
    for f in sorted(set(frames)):
        spec = keys[f]
        if ob.type == "ARMATURE" and isinstance(target, Rig):
            for bone, chan in spec.items():
                pb = ob.pose.bones.get(target.resolve(bone))
                if pb is None:
                    raise KeyError(f"No bone {bone!r} in {ob.name}. Bones: {', '.join(b.name for b in ob.pose.bones)}")
                if "rot" in chan:
                    pb.rotation_mode = "QUATERNION"
                    q = _bone_rotation(pb, chan["rot"], pb.name.endswith(".R") or pb.name.endswith("_r"))
                    prev = last.get(pb.name)
                    if prev is not None and prev.dot(q) < 0:
                        q.negate()
                    last[pb.name] = q.copy()
                    pb.rotation_quaternion = q
                    pb.keyframe_insert("rotation_quaternion", frame=f, group=pb.name)
                if "loc" in chan:
                    rest = pb.bone.matrix_local.to_3x3()
                    pb.location = rest.inverted() @ Vector(chan["loc"])
                    pb.keyframe_insert("location", frame=f, group=pb.name)
        else:
            if "rot" in spec:
                ob.rotation_euler = Euler([math.radians(a) for a in spec["rot"]], "XYZ")
                ob.keyframe_insert("rotation_euler", frame=f)
            if "loc" in spec:
                ob.location = Vector(spec["loc"])
                ob.keyframe_insert("location", frame=f)
            if "scale" in spec:
                s = spec["scale"]
                ob.scale = Vector(s) if isinstance(s, (tuple, list)) else Vector((s, s, s))
                ob.keyframe_insert("scale", frame=f)
    for fc in _fcurves(act):
        for kp in fc.keyframe_points:
            kp.interpolation = "BEZIER"
    _stash(ob, act, name)
    _rest(ob)
    scene.frame_end = max(scene.frame_end, length)
    scene.frame_set(0)
    return act


def _fcurves(act):
    if hasattr(act, "layers") and len(getattr(act, "layers", [])):
        out = []
        for layer in act.layers:
            for strip in layer.strips:
                for bag in getattr(strip, "channelbags", []):
                    out.extend(bag.fcurves)
        return out
    return list(getattr(act, "fcurves", []))


def _arms_down(rig):
    """How far to bring the arms down from the rest pose (T-pose rigs: about 75 degrees)."""
    try:
        d = rig.tail("upperarm_l") - rig.head("upperarm_l")
    except KeyError:
        return 0
    return -math.degrees(math.atan2(d.x, max(1e-6, -d.z))) + 12 if d.x > 0.3 * d.length else 0


def walk(rig, name="Walk", length=24, stride=1.0, arms=1.0, bob=1.0):
    """A looping walk cycle for foliage.humanoid rigs (in place: the game moves the character).
    `length` frames per two steps (24 = one second), `stride`/`arms`/`bob` scale the motion.
    For more and better motion (run, jumps, attacks, emotes), use the engine's motion libraries:
    a character built with foliage.humanoid plays their clips as is."""
    s, a = 28 * stride, 22 * arms
    h = rig.head("pelvis").z
    lift = 0.03 * h * bob
    down = _arms_down(rig)
    pose = lambda t, k: {  # noqa: E731 - t: thigh swing of the left leg, k: knee bend
        "thigh_l": {"rot": (t, 0, 0)}, "thigh_r": {"rot": (-t, 0, 0)},
        "calf_l": {"rot": (-k[0], 0, 0)}, "calf_r": {"rot": (-k[1], 0, 0)},
        "foot_l": {"rot": (k[0] * 0.3 - t * 0.2, 0, 0)}, "foot_r": {"rot": (k[1] * 0.3 + t * 0.2, 0, 0)},
        "upperarm_l": {"rot": (-t / s * a, 0, down + 4)}, "upperarm_r": {"rot": (t / s * a, 0, down + 4)},
        "lowerarm_l": {"rot": (12 + max(0, -t / s) * 14, 0, 0)}, "lowerarm_r": {"rot": (12 + max(0, t / s) * 14, 0, 0)},
    }
    q = length // 4
    keys = {
        0: pose(s, (5, 10)),
        q: pose(0, (5, 45)),
        2 * q: pose(-s, (10, 5)),
        3 * q: pose(0, (45, 5)),
    }
    for f, extra in ((0, -lift), (q, lift), (2 * q, -lift), (3 * q, lift)):
        keys[f]["pelvis"] = {"loc": (0, 0, extra), "rot": (3, 0, 0)}
        keys[f]["spine_03"] = {"rot": (2, 0, 0)}
    return action(rig, name, keys, length=length, loop=True)


def idle(rig, name="Idle", length=48, amount=1.0):
    """A calm looping idle: breathing, a slight sway of arms and head (2 seconds by default)."""
    m = amount
    h = rig.head("pelvis").z
    down = _arms_down(rig)
    keys = {
        0: {"spine_03": {"rot": (0, 0, 0)}, "Head": {"rot": (0, 0, 0)}, "pelvis": {"loc": (0, 0, 0)},
            "upperarm_l": {"rot": (0, 0, down + 3 * m)}, "upperarm_r": {"rot": (0, 0, down + 3 * m)},
            "lowerarm_l": {"rot": (8 * m, 0, 0)}, "lowerarm_r": {"rot": (8 * m, 0, 0)}},
        length // 2: {"spine_03": {"rot": (-3 * m, 0, 0)}, "Head": {"rot": (2 * m, 0, 2 * m)}, "pelvis": {"loc": (0, 0, -0.008 * h * m)},
                      "upperarm_l": {"rot": (2 * m, 0, down + 5 * m)}, "upperarm_r": {"rot": (2 * m, 0, down + 5 * m)},
                      "lowerarm_l": {"rot": (12 * m, 0, 0)}, "lowerarm_r": {"rot": (12 * m, 0, 0)}},
    }
    return action(rig, name, keys, length=length, loop=True)


def spin(obj, name="Spin", seconds=2.0, turns=1, axis="Z"):
    """A looping turn around an axis (pickups, fans, wheels). Linear speed."""
    n = int(round(seconds * bpy.context.scene.render.fps))
    i = "XYZ".index(axis.upper())
    end = [0, 0, 0]
    end[i] = 360 * turns
    base = [math.degrees(a) for a in obj.rotation_euler]
    act = action(obj, name, {0: {"rot": tuple(base)}, n: {"rot": tuple(b + e for b, e in zip(base, end))}}, length=n, loop=False)
    for fc in _fcurves(act):
        for kp in fc.keyframe_points:
            kp.interpolation = "LINEAR"
    return act


def bob(obj, name="Float", height=0.1, seconds=2.0):
    """A looping up-and-down float."""
    n = int(round(seconds * bpy.context.scene.render.fps))
    loc = tuple(obj.location)
    up = (loc[0], loc[1], loc[2] + height)
    return action(obj, name, {0: {"loc": loc}, n // 2: {"loc": up}}, length=n, loop=True)


# --- checks and output ------------------------------------------------------------------

def _export_objects(objs):
    if objs is None:
        objs = [o for o in bpy.context.scene.objects if o.type in ("MESH", "ARMATURE", "EMPTY", "CURVE")]
    out = set()
    for o in objs:
        # The helper's wrappers (a Rig from character()/humanoid()) stand for their Blender object.
        o = getattr(o, "obj", o)
        out.add(o)
        out.update(o.children_recursive)
    return [o for o in out if o.type in ("MESH", "ARMATURE", "EMPTY", "CURVE")]


def check(objs=None):
    """Warns about common mistakes: wrong scale, model not on the ground, flipped or missing parts."""
    meshes = [o for o in (objs or objects("MESH")) if o.type == "MESH"]
    if not meshes:
        warn("There is nothing to export: the scene has no meshes.")
        return
    lo, hi, size = bounds(meshes)
    tallest = max(size)
    if tallest > 30:
        warn(f"The model is {tallest:.1f} m across. 1 unit = 1 meter here (a door is about 2 m, a sword about 1 m). Is that intended?")
    elif tallest < 0.05:
        warn(f"The model is only {tallest * 100:.1f} cm across. 1 unit = 1 meter here. Is that intended?")
    if abs(lo.z) > 0.02 * max(tallest, 0.1):
        warn(f"The model's base is at z = {lo.z:.3f} m, not on the ground (z = 0). Move it so it rests on z = 0 (the origin is where it stands in the game).")
    centre = (lo + hi) / 2
    if math.hypot(centre.x, centre.y) > 0.25 * max(size.x, size.y, 0.1) + 0.05:
        warn(f"The model is off-center ({centre.x:.2f}, {centre.y:.2f}) m from the origin. Center it over the origin so it turns around its middle.")
    for o in meshes:
        if any(abs(s) < 1e-6 for s in o.scale):
            warn(f"{o.name} has a zero scale and will be invisible.")
        if not o.data.polygons:
            warn(f"{o.name} has no faces.")


def _finalize(objs):
    for o in objs:
        if o.type == "MESH" and o.parent is None and not o.children:
            apply_transform(o)
        if o.type == "MESH":
            o.data.validate(clean_customdata=False)


def _tidy_material_names(objs):
    """A second model made after clear() finds the first one's materials still there, so its own "Wood" was named
    "Wood.001": the model being exported gets the plain names back."""
    used = {m for o in objs if getattr(o, "data", None) is not None for m in (getattr(o.data, "materials", None) or ()) if m}
    names = {m.name for m in used}
    for m in used:
        base, dot, number = m.name.rpartition(".")
        if not base or len(number) != 3 or not number.isdigit() or base in names:
            continue
        other = bpy.data.materials.get(base)
        if other is not None:
            other.name = base + " (before)"
        m.name = base
        names.add(base)


def _gltf_options(op):
    try:
        return set(op.get_rna_type().properties.keys())
    except Exception:
        return set()


def _may_write(abs_path):
    if _allowed is not None and not _allowed(abs_path):
        rel = _rel(abs_path)
        raise PermissionError(f"{rel} already exists and was not made by this script (or is outside the project). Export to a new name, e.g. foliage.export_glb('{NAME}_v2.glb').")


def export_glb(path=None, objects=None, animations=True, check_model=True):
    """Exports the model as .glb with the engine's conventions (meters, +Y up, facing +Z in glTF,
    modifiers and transforms applied, every action as a named clip, materials and textures embedded).
    path: None = next to the script with its name. Returns the project-relative path."""
    target = globals()["path"](path, ".glb")
    if not target.lower().endswith((".glb", ".gltf")):
        target += ".glb"
    _may_write(target)
    objs = _export_objects(objects)
    if check_model:
        check(objs)
    _finalize(objs)
    _tidy_material_names(objs)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    view_layer = bpy.context.view_layer
    for o in view_layer.objects:
        o.select_set(False)
    for o in objs:
        try:
            o.select_set(True)
        except RuntimeError:
            pass
    op = bpy.ops.export_scene.gltf
    have = _gltf_options(op)
    wanted = {
        "filepath": target,
        "export_format": "GLB" if target.lower().endswith(".glb") else "GLTF_SEPARATE",
        "use_selection": True,
        "export_apply": True,
        "export_yup": True,
        "export_texcoords": True,
        "export_normals": True,
        "export_materials": "EXPORT",
        "export_image_format": "AUTO",
        "export_cameras": False,
        "export_lights": False,
        "export_extras": False,
        "export_skins": True,
        "export_morph": True,
        "export_animations": bool(animations),
        "export_animation_mode": "ACTIONS",
        "export_nla_strips": True,
        "export_force_sampling": True,
        "export_def_bones": False,
        "export_anim_slide_to_zero": True,
        "export_frame_range": False,
        "export_current_frame": False,
        "export_reset_pose_bones": True,
    }
    op(**{k: v for k, v in wanted.items() if not have or k in have})
    rel = _rel(target)
    _REPORT["exports"].append({"path": rel, "file": target})
    print(f"Exported {rel}")
    return rel


def save_blend(path=None):
    """Also saves the Blender file (so a person can open and tweak it). Default: next to the script."""
    target = globals()["path"](path, ".blend")
    _may_write(target)
    os.makedirs(os.path.dirname(target), exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=target, copy=True, compress=True)
    rel = _rel(target)
    _REPORT["saved"].append({"path": rel, "file": target})
    print(f"Saved {rel}")
    return rel


# --- ready-made models (builders.py) ----------------------------------------------------------
# foliage.character(...), foliage.building(...), foliage.tree(...), foliage.bush(...), foliage.rocks(...),
# foliage.fence / well / barrel / crate / table / chair / bench / shelf / bed / sign / lamp, and
# foliage.kit([...]) to make many in one run. Imported last: they are built from the functions above.
from builders import (STYLE, BUILDERS, character, building, tree, bush, rocks, fence, well, barrel, crate,  # noqa: E402,F401
                      table, chair, bench, shelf, bed, sign, lamp, kit)
