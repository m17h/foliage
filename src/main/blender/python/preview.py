# SPDX-License-Identifier: GPL-3.0-or-later
# Part of Foliage. Runs inside Blender and uses its Python API, so, like Blender, it is free
# software under the GNU General Public License, version 3 or later.
# Preview sheets and facts for each exported model, rendered in the same
# Blender run. The exported file is imported again into an empty scene, so
# the pictures show exactly what the game gets (axes, applied modifiers,
# materials as exported). Cycles on the CPU: no GPU needed, deterministic.
import math
import os

import bpy
from mathutils import Vector

VIEW = 320
FRAME = 256
MAX_CLIPS = 4
FRAMES_PER_CLIP = 4


def _reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    try:
        bpy.context.preferences.filepaths.save_version = 0
    except Exception:
        pass


def _hex(c):
    def enc(v):
        v = max(0.0, min(1.0, v))
        v = v * 12.92 if v <= 0.0031308 else 1.055 * v ** (1 / 2.4) - 0.055
        return round(v * 255)
    return "#%02x%02x%02x" % (enc(c[0]), enc(c[1]), enc(c[2]))


def _facts(objs):
    deps = bpy.context.evaluated_depsgraph_get()
    tris = verts = 0
    pts = []
    meshes = [o for o in objs if o.type == "MESH"]
    for o in meshes:
        ev = o.evaluated_get(deps)
        me = ev.to_mesh()
        me.calc_loop_triangles()
        tris += len(me.loop_triangles)
        verts += len(me.vertices)
        pts.extend(ev.matrix_world @ v.co for v in me.vertices)
        ev.to_mesh_clear()
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts))) if pts else Vector()
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts))) if pts else Vector()
    mats = []
    for m in bpy.data.materials:
        if not m.users:
            continue
        entry = {"name": m.name}
        if m.use_nodes:
            bsdf = next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
            if bsdf is not None:
                base = bsdf.inputs["Base Color"]
                entry["textured"] = bool(base.is_linked)
                if not base.is_linked:
                    entry["color"] = _hex(base.default_value)
                entry["roughness"] = round(bsdf.inputs["Roughness"].default_value, 2)
                entry["metallic"] = round(bsdf.inputs["Metallic"].default_value, 2)
                es = bsdf.inputs.get("Emission Strength")
                if es is not None and es.default_value > 0:
                    em = bsdf.inputs.get("Emission Color") or bsdf.inputs.get("Emission")
                    if em is not None and (em.is_linked or max(em.default_value[:3]) > 0):
                        entry["glow"] = round(es.default_value, 2)
        mats.append(entry)
    bones = sum(len(o.data.bones) for o in objs if o.type == "ARMATURE")
    size = hi - lo
    return {
        "size": [round(size.x, 3), round(size.z, 3), round(size.y, 3)],  # width, height, depth (engine axes)
        "base": round(lo.z, 3),
        "center": [round((lo.x + hi.x) / 2, 3), round((lo.y + hi.y) / 2, 3)],
        "triangles": tris,
        "vertices": verts,
        "meshes": len(meshes),
        "materials": mats,
        "textures": len([i for i in bpy.data.images if i.users and i.size[0] > 0]),
        "bones": bones,
    }, lo, hi


def _clips():
    """Animations as imported: NLA tracks named after the glTF animations."""
    clips = {}
    for o in bpy.context.scene.objects:
        ad = o.animation_data
        if not ad:
            continue
        if ad.action and not ad.nla_tracks:
            clips.setdefault(ad.action.name, []).append((o, ad.action))
        for track in ad.nla_tracks:
            for strip in track.strips:
                if strip.action:
                    clips.setdefault(track.name, []).append((o, strip.action))
    out = []
    for name, users in clips.items():
        lo = min(a.frame_range[0] for _, a in users)
        hi = max(a.frame_range[1] for _, a in users)
        out.append({"name": name, "users": users, "start": lo, "end": hi})
    return out


def _use_clip(clip):
    for o in bpy.context.scene.objects:
        ad = o.animation_data
        if not ad:
            continue
        for track in ad.nla_tracks:
            track.mute = True
        ad.action = None
    for o, act in (clip["users"] if clip else []):
        o.animation_data.action = act
        try:
            if getattr(act, "slots", None) and len(act.slots):
                o.animation_data.action_slot = act.slots[0]
        except Exception:
            pass


def _stage(lo, hi):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    try:
        scene.cycles.device = "CPU"
        scene.cycles.samples = 16
        scene.cycles.use_adaptive_sampling = True
        scene.cycles.use_denoising = True
        scene.cycles.max_bounces = 4
        scene.cycles.seed = 1
    except Exception:
        pass
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    try:
        scene.view_settings.view_transform = "Standard"
        scene.view_settings.look = "None"
    except Exception:
        pass
    world = bpy.data.worlds.new("Preview")
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    bg.inputs[0].default_value = (0.42, 0.46, 0.52, 1)
    bg.inputs[1].default_value = 0.9
    scene.world = world
    sun = bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN"))
    sun.data.energy = 3.2
    sun.data.angle = math.radians(12)
    sun.rotation_euler = (math.radians(50), 0, math.radians(30))
    scene.collection.objects.link(sun)
    fill = bpy.data.objects.new("Fill", bpy.data.lights.new("Fill", "SUN"))
    fill.data.energy = 1.1
    fill.data.angle = math.radians(30)
    fill.rotation_euler = (math.radians(60), 0, math.radians(200))
    scene.collection.objects.link(fill)
    size = hi - lo
    reach = max(size.length, 0.1)
    floor_mat = bpy.data.materials.new("Floor")
    floor_mat.use_nodes = True
    fb = floor_mat.node_tree.nodes.get("Principled BSDF")
    fb.inputs["Base Color"].default_value = (0.18, 0.19, 0.21, 1)
    fb.inputs["Roughness"].default_value = 1.0
    me = bpy.data.meshes.new("Floor")
    r = reach * 20
    me.from_pydata([(-r, -r, 0), (r, -r, 0), (r, r, 0), (-r, r, 0)], [], [(0, 1, 2, 3)])
    me.materials.append(floor_mat)
    floor = bpy.data.objects.new("Floor", me)
    floor.location.z = min(lo.z, 0) - reach * 0.0005
    scene.collection.objects.link(floor)
    cam = bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera"))
    cam.data.clip_start = reach * 0.001
    cam.data.clip_end = reach * 100
    scene.collection.objects.link(cam)
    scene.camera = cam
    return cam


def _aim(cam, lo, hi, view):
    centre = (lo + hi) / 2
    size = hi - lo
    reach = max(size.length, 0.1)
    if view == "three-quarter":
        cam.data.type = "PERSP"
        cam.data.lens = 50
        direction = Vector((0.9, -1.3, 0.75)).normalized()
        fov = cam.data.angle
        dist = (reach / 2) / math.sin(fov / 2) * 1.08
        cam.location = centre + direction * dist
        cam.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()
        return
    cam.data.type = "ORTHO"
    if view == "front":
        cam.location = centre + Vector((0, -reach * 3, 0))
        cam.rotation_euler = (math.radians(90), 0, 0)
        span = max(size.x, size.z)
    elif view == "right":
        cam.location = centre + Vector((reach * 3, 0, 0))
        cam.rotation_euler = (math.radians(90), 0, math.radians(90))
        span = max(size.y, size.z)
    else:  # back
        cam.location = centre + Vector((0, reach * 3, 0))
        cam.rotation_euler = (math.radians(90), 0, math.radians(180))
        span = max(size.x, size.z)
    cam.data.ortho_scale = max(span, 0.05) * 1.18


def _render(path, size):
    scene = bpy.context.scene
    scene.render.resolution_x = size
    scene.render.resolution_y = size
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)


def _sheet(paths, cols, tile, out_path):
    """Lays square PNGs out in a grid with thin gutters."""
    import numpy as np

    rows = (len(paths) + cols - 1) // cols
    gap = 4
    w, h = cols * tile + (cols + 1) * gap, rows * tile + (rows + 1) * gap
    canvas = np.empty((h, w, 4), dtype=np.float32)
    canvas[:] = (0.09, 0.09, 0.1, 1.0)
    for i, p in enumerate(paths):
        img = bpy.data.images.load(p)
        px = np.empty(img.size[0] * img.size[1] * 4, dtype=np.float32)
        img.pixels.foreach_get(px)
        px = px.reshape((img.size[1], img.size[0], 4))
        r, c = divmod(i, cols)
        y0 = h - (r + 1) * (tile + gap)  # Blender images start at the bottom row
        x0 = gap + c * (tile + gap)
        canvas[y0:y0 + tile, x0:x0 + tile] = px[:tile, :tile]
        bpy.data.images.remove(img)
    out = bpy.data.images.new("sheet", w, h, alpha=False)
    out.pixels.foreach_set(canvas.ravel())
    out.filepath_raw = out_path
    out.file_format = "PNG"
    out.save()
    bpy.data.images.remove(out)
    for p in paths:
        try:
            os.remove(p)
        except OSError:
            pass


def run(cfg, report, write_report):
    folder = cfg["previewDir"]
    os.makedirs(folder, exist_ok=True)
    seen = set()
    for index, export in enumerate(report["exports"]):
        if export["file"] in seen or not os.path.isfile(export["file"]):
            continue
        seen.add(export["file"])
        _reset()
        bpy.ops.import_scene.gltf(filepath=export["file"])
        # The importer adds display shapes for bones (an icosphere): not part of the model.
        shapes = {pb.custom_shape for o in bpy.context.scene.objects if o.type == "ARMATURE" for pb in o.pose.bones if pb.custom_shape}
        for shape in shapes:
            bpy.data.objects.remove(shape, do_unlink=True)
        objs = list(bpy.context.scene.objects)
        clips = _clips()
        _use_clip(None)
        bpy.context.scene.frame_set(0)
        facts, lo, hi = _facts(objs)
        facts["path"] = export["path"]
        facts["fileBytes"] = os.path.getsize(export["file"])
        facts["clips"] = []
        fps = bpy.context.scene.render.fps or 24
        for clip in clips:
            facts["clips"].append({"name": clip["name"], "seconds": round((clip["end"] - clip["start"]) / fps, 2), "frames": int(clip["end"] - clip["start"])})
        model = {"facts": facts, "previews": []}
        report["models"].append(model)
        if not facts["triangles"]:
            write_report()
            continue
        cam = _stage(lo, hi)
        tiles = []
        for view in ("front", "right", "back", "three-quarter"):
            _aim(cam, lo, hi, view)
            p = os.path.join(folder, f"m{index}-{view}.png")
            _render(p, VIEW)
            tiles.append(p)
        sheet = os.path.join(folder, f"m{index}-views.png")
        _sheet(tiles, 2, VIEW, sheet)
        model["previews"].append({"kind": "views", "file": sheet, "label": "top row: front, side (its left); bottom row: back, three-quarter"})
        for ci, clip in enumerate(clips[:MAX_CLIPS]):
            _use_clip(clip)
            frames = []
            span = max(clip["end"] - clip["start"], 1)
            # A clip's span and the 3/4 framing can differ from rest pose: widen the shot a little.
            grow = (hi - lo) * 0.15
            _aim(cam, lo - grow, hi + grow, "three-quarter")
            for k in range(FRAMES_PER_CLIP):
                frame = clip["start"] + span * k / FRAMES_PER_CLIP
                bpy.context.scene.frame_set(int(frame), subframe=frame - int(frame))
                p = os.path.join(folder, f"m{index}-c{ci}-{k}.png")
                _render(p, FRAME)
                frames.append(p)
            strip = os.path.join(folder, f"m{index}-clip{ci}.png")
            _sheet(frames, FRAMES_PER_CLIP, FRAME, strip)
            model["previews"].append({"kind": "clip", "clip": clip["name"], "file": strip, "label": f"{clip['name']}: {FRAMES_PER_CLIP} frames across the clip"})
        write_report()
