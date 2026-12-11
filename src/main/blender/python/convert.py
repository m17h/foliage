# SPDX-License-Identifier: GPL-3.0-or-later
# Part of Foliage. Runs inside Blender and uses its Python API, so, like Blender, it is free
# software under the GNU General Public License, version 3 or later.
# Runs inside Blender (blender --background --python convert.py -- convert.json).
#
# Converts model files the engine can't show (FBX, OBJ with its MTL, Collada
# where this Blender still reads it) into .glb files with the engine's
# conventions: meters, +Y up, front +Z in glTF, every action as a named clip,
# materials and textures embedded. Each output is written into this run's own
# folder; the engine moves it into the project afterwards.
#
# The source files are treated as untrusted data: an audit hook allows writes
# only inside the run folder and the engine's empty Blender profile, and
# blocks network access and starting other programs.
import json
import os
import sys
import time
import traceback

T0 = time.time()
try:
    sys.stdout.reconfigure(line_buffering=True)
    sys.stderr.reconfigure(line_buffering=True)
except Exception:
    pass
CFG = json.load(open(sys.argv[sys.argv.index("--") + 1], encoding="utf-8"))
REPORT = {"startedAt": T0 * 1000, "endedAt": None, "blender": None, "results": [], "blocked": []}


def write_report():
    with open(CFG["report"], "w", encoding="utf-8") as f:
        json.dump(REPORT, f)


# --- guard rails -----------------------------------------------------------------

def _norm(path):
    try:
        path = os.fsdecode(path)
    except Exception:
        return None
    return os.path.normcase(os.path.realpath(os.path.abspath(path)))


ROOTS = [r for r in (_norm(p) for p in CFG["writableRoots"]) if r]


def _writable(path):
    p = _norm(path)
    return p is not None and any(p == r or p.startswith(r.rstrip(os.sep) + os.sep) for r in ROOTS)


def _refuse(what):
    REPORT["blocked"].append(str(what)[:300])
    raise PermissionError(f"Blocked by the engine: {what}")


_WRITE_FLAGS = os.O_WRONLY | os.O_RDWR | os.O_APPEND | os.O_CREAT | os.O_TRUNC


def _hook(event, args):
    if event == "open":
        path, mode, flags = (list(args) + [None, None, None])[:3]
        if isinstance(path, int) or path is None:
            return
        writes = (isinstance(mode, str) and any(c in mode for c in "wax+")) or (isinstance(flags, int) and flags & _WRITE_FLAGS)
        if writes and not _writable(path):
            _refuse(f"writing {path}")
    elif event in ("os.remove", "os.rmdir", "os.truncate", "shutil.rmtree", "os.rename", "shutil.move", "os.mkdir", "os.chmod", "os.utime"):
        path = args[0] if args else None
        if path is not None and not isinstance(path, int) and not _writable(path):
            _refuse(f"{event} {path}")
    elif event in ("socket.connect", "socket.getaddrinfo", "socket.sendto", "socket.bind", "urllib.Request"):
        _refuse("network access")
    elif event in ("subprocess.Popen", "os.system", "os.exec", "os.spawn", "os.posix_spawn", "os.startfile", "os.fork", "webbrowser.open"):
        _refuse("starting another program")


sys.dont_write_bytecode = True
sys.addaudithook(_hook)

import bpy  # noqa: E402
from mathutils import Matrix, Vector  # noqa: E402

REPORT["blender"] = bpy.app.version_string


# --- one file --------------------------------------------------------------------

def _empty_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    try:
        bpy.context.preferences.filepaths.save_version = 0
    except Exception:
        pass
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0


def _import(path, ext):
    if ext == ".fbx":
        # The file's own axes and units are applied (Maya/Unity centimeters become meters).
        bpy.ops.import_scene.fbx(filepath=path, use_anim=True, use_image_search=True, ignore_leaf_bones=True, use_custom_props=False)
    elif ext == ".obj":
        bpy.ops.wm.obj_import(filepath=path, forward_axis="NEGATIVE_Z", up_axis="Y", use_split_objects=True)
    elif ext == ".dae":
        if not hasattr(bpy.ops.wm, "collada_import"):
            raise RuntimeError(f"Blender {bpy.app.version_string} can't read Collada (.dae) files any more. Open it in an older Blender (4.x) and export glTF 2.0 (.glb), or convert it with another tool.")
        bpy.ops.wm.collada_import(filepath=path, import_units=True)
    else:
        raise RuntimeError(f"{ext} files are not converted.")


def _meshes():
    return [o for o in bpy.context.scene.objects if o.type == "MESH"]


def _bounds():
    lo = Vector((1e18, 1e18, 1e18))
    hi = Vector((-1e18, -1e18, -1e18))
    found = False
    deps = bpy.context.evaluated_depsgraph_get()
    for o in _meshes():
        ev = o.evaluated_get(deps)
        for corner in ev.bound_box:
            w = ev.matrix_world @ Vector(corner)
            lo = Vector(map(min, lo, w))
            hi = Vector(map(max, hi, w))
            found = True
    return (lo, hi) if found else (None, None)


def _rescale(factor):
    m = Matrix.Scale(factor, 4)
    for o in bpy.context.scene.objects:
        if o.parent is None:
            o.matrix_world = m @ o.matrix_world
    bpy.context.view_layer.update()


def _fix_scale(notes):
    """Files without units (most OBJ, some FBX) are often in centimeters: a 180-unit person becomes 1.8 m."""
    lo, hi = _bounds()
    if lo is None:
        return
    largest = max(hi - lo)
    if largest > 150 and 0.05 <= largest / 100 <= 60:
        _rescale(0.01)
        notes.append(f"It was {largest:.0f} units across, so it was read as centimeters and scaled to {largest / 100:.2f} m.")
    elif 0 < largest < 0.01 and 0.05 <= largest * 100 <= 60:
        _rescale(100)
        notes.append(f"It was only {largest * 100:.2f} cm across, so it was scaled up 100 times (to {largest * 100:.2f} m).")


def _bake_static_transforms():
    """Loose static meshes get their rotation and scale baked in, so the glTF node is clean (as foliage.export_glb does)."""
    for o in _meshes():
        if o.parent or o.children or o.data.users != 1 or any(m.type == "ARMATURE" for m in o.modifiers):
            continue
        if o.animation_data and o.animation_data.action:
            continue
        o.data.transform(o.matrix_basis)
        o.matrix_basis = Matrix.Identity(4)
    bpy.context.view_layer.update()


def _clean_clip_names():
    """FBX takes arrive as "Armature|Walk|BaseLayer": the clip is called "Walk"."""
    used = set()
    for action in bpy.data.actions:
        name = action.name
        parts = [p for p in name.split("|") if p]
        if len(parts) >= 3:
            name = parts[1]
        elif len(parts) == 2:
            name = parts[1]
        base, n = name, 2
        while name in used:
            name = f"{base}_{n}"
            n += 1
        used.add(name)
        if name != action.name:
            action.name = name


def _missing_textures():
    out = []
    for img in bpy.data.images:
        if img.source != "FILE" or img.packed_file:
            continue
        try:
            ok = img.has_data or os.path.isfile(bpy.path.abspath(img.filepath))
        except Exception:
            ok = False
        if not ok:
            out.append(os.path.basename(img.filepath) or img.name)
    return out


def _facts():
    lo, hi = _bounds()
    deps = bpy.context.evaluated_depsgraph_get()
    tris = 0
    for o in _meshes():
        ev = o.evaluated_get(deps)
        try:
            mesh = ev.to_mesh()
            mesh.calc_loop_triangles()
            tris += len(mesh.loop_triangles)
            ev.to_mesh_clear()
        except Exception:
            pass
    fps = bpy.context.scene.render.fps / (bpy.context.scene.render.fps_base or 1)
    clips = []
    for a in bpy.data.actions:
        start, end = a.frame_range
        clips.append({"name": a.name, "seconds": round(max(0.0, end - start) / fps, 3)})
    bones = sum(len(o.data.bones) for o in bpy.context.scene.objects if o.type == "ARMATURE")
    # Blender is Z up: the engine's size is (x, z, y).
    size = [round(hi.x - lo.x, 4), round(hi.z - lo.z, 4), round(hi.y - lo.y, 4)] if lo is not None and hi is not None else [0, 0, 0]
    return {
        "size": size,
        "base": round(lo.z, 4) if lo is not None else 0,
        "triangles": tris,
        "meshes": len(_meshes()),
        "materials": len([m for m in bpy.data.materials if m.users]),
        "textures": len([i for i in bpy.data.images if i.users and i.source == "FILE"]),
        "bones": bones,
        "clips": clips,
    }


def _gltf_options(op):
    try:
        return set(op.get_rna_type().properties.keys())
    except Exception:
        return set()


def _export(target):
    op = bpy.ops.export_scene.gltf
    have = _gltf_options(op)
    wanted = {
        "filepath": target,
        "export_format": "GLB",
        "use_selection": False,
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
        "export_animations": True,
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


def convert(job):
    started = time.time()
    notes = []
    _empty_scene()
    _import(job["source"], job["ext"])
    for o in list(bpy.context.scene.objects):
        if o.type in ("CAMERA", "LIGHT"):
            bpy.data.objects.remove(o, do_unlink=True)
    if not _meshes():
        raise RuntimeError("The file has no meshes (nothing to show).")
    _fix_scale(notes)
    _bake_static_transforms()
    _clean_clip_names()
    missing = _missing_textures()
    if missing:
        shown = ", ".join(missing[:6]) + (f" and {len(missing) - 6} more" if len(missing) > 6 else "")
        notes.append(f"Textures not found next to the file: {shown}. Put them beside it and convert again.")
    facts = _facts()
    os.makedirs(os.path.dirname(job["target"]), exist_ok=True)
    _export(job["target"])
    if not os.path.isfile(job["target"]):
        raise RuntimeError("Blender's glTF exporter wrote nothing.")
    return {"ok": True, "facts": facts, "notes": notes, "ms": round((time.time() - started) * 1000)}


for job in CFG["jobs"]:
    try:
        result = convert(job)
    except BaseException as exc:  # noqa: BLE001
        text = str(exc).strip() or type(exc).__name__
        # Blender's operators report problems as "Error: ..." lines inside RuntimeError.
        text = text.replace("Error: ", "").strip()
        result = {"ok": False, "error": text[:1500], "detail": "".join(traceback.format_exception(type(exc), exc, exc.__traceback__)[-4:])[-2000:]}
    result["id"] = job["id"]
    REPORT["results"].append(result)
    write_report()

REPORT["endedAt"] = time.time() * 1000
write_report()
sys.stdout.flush()
