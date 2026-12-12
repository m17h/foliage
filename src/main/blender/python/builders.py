# SPDX-License-Identifier: GPL-3.0-or-later
# Part of Foliage. Runs inside Blender and uses its Python API, so, like Blender, it is free
# software under the GNU General Public License, version 3 or later.
"""Ready-made models for the `foliage` helper, in one style (imported into foliage: call them as
foliage.character(...), foliage.building(...), foliage.tree(...), foliage.kit([...]) ...).

Each builder makes one finished low-poly model in the engine's conventions (meters, base on z = 0,
facing -Y) from a few named options and colors, and returns it (characters return (mesh, rig)).
foliage.kit([...]) makes many in one run and exports each as its own .glb. All builders share one
look: flat-shaded, softly beveled, a little hand-made (jitter), muted colors, so a village made of
them belongs together in 3D and bakes into clean pixel art.
"""
import math
import random as _random

from mathutils import Vector

import foliage as F

STYLE = {
    "skin": "#e0ac7e", "hair": "#4a2e1c", "cloth": "#3d6fb0", "pants": "#4a3b2e", "boots": "#2f2622", "leather": "#7a5131",
    "steel": "#a9b2bc", "gold": "#d9a93a", "wood": "#8b5a2b", "wood_dark": "#5e3d22", "plaster": "#e8dcc0", "stone": "#9a9690",
    "stone_dark": "#6f6b66", "roof": "#9c3b30", "thatch": "#c9a24f", "leaf": "#5f9a3a", "leaf_dark": "#4a7d2e", "pine": "#2f6b45",
    "bark": "#6e4a2f", "glass": "#2a3a4a", "flame": "#ffb347", "light": "#ffd27a", "water": "#3d7fc4", "cloak": "#a82f2f",
    "iron": "#3a3a40",
}


def _hex(c):
    r, g, b = F.rgb(c)
    return "#%02x%02x%02x" % (round(r * 255), round(g * 255), round(b * 255))


def _shade(color, k):
    """A darker (k < 1) or lighter (k > 1) tone of a color."""
    r, g, b = F.rgb(color)
    return _hex(tuple(max(0.0, min(1.0, v * k)) for v in (r, g, b)))


def _m(key, color, roughness=0.8, metallic=0.0, glow=None):
    """A builder material: one per name and color, so two builders never recolor each other."""
    if isinstance(color, str) and not color.startswith("#") and color in STYLE:
        color = STYLE[color]
    name = f"{key} {color if isinstance(color, str) else _hex(color)}"
    return F.material(name, color, roughness=roughness, metallic=metallic, emission=glow, strength=2.5 if glow else 1.0)


def _along(name, a, b, radius, mat, vertices=6, radius_end=None, extend=0.0):
    """A cylinder from point a to point b (limbs, branches, shafts)."""
    a, b = Vector(a), Vector(b)
    d = b - a
    part = F.cylinder(name, radius=radius, radius_top=radius if radius_end is None else radius_end,
                      depth=max(d.length + extend, 1e-3), vertices=vertices, material=mat)
    part.rotation_mode = "QUATERNION"
    part.rotation_quaternion = d.normalized().to_track_quat("Z", "Y")
    part.location = (a + b) / 2
    return part


def _slab(name, verts2d, depth, mat, location=(0, 0, 0), axis="y", scale=1):
    """An extruded flat shape: a polygon [(u, v), ...] in the XZ plane (axis y) or YZ plane (axis x), `depth` thick."""
    n = len(verts2d)
    if axis == "y":
        verts = [(u, 0, v) for u, v in verts2d] + [(u, depth, v) for u, v in verts2d]
    else:
        verts = [(0, u, v) for u, v in verts2d] + [(depth, u, v) for u, v in verts2d]
    faces = [tuple(range(n)), tuple(range(2 * n - 1, n - 1, -1))] + [(i, (i + 1) % n, (i + 1) % n + n, i + n) for i in range(n)]
    return F.mesh(name, verts, faces, location=location, scale=scale, material=mat)


def _done(parts, name):
    ob = F.join([p for p in parts if p is not None], name)
    F.set_origin(ob, "base")
    ob.location = (0, 0, 0)
    F.shade(ob, "flat")
    F._sync()
    return ob


def _pick(kind, value, allowed):
    if value not in allowed:
        raise ValueError(f"{kind}={value!r}: choose one of {', '.join(str(v) for v in allowed)}")


# --- characters ------------------------------------------------------------------------

CHARACTER_OPTIONS = {
    "body": ("average", "slim", "broad", "stout"),
    "hair": ("short", "long", "ponytail", "bun", "bald", "spiky"),
    "outfit": ("tunic", "robe", "peasant", "noble", "none"),
    "armour": (None, "plate", "leather", "chain"),
    "helmet": (None, "open", "full", "hood"),
    "weapon": (None, "sword", "axe", "spear", "staff", "dagger", "hammer", "bow"),
    "shield": (None, "round", "kite"),
}


def character(name="Character", height=1.8, body="average", skin=None, hair="short", hair_color=None, outfit="tunic",
              colors=None, armour=None, helmet=None, cloak=False, weapon=None, shield=None, beard=False, belt=True,
              animations=True):
    """A rigged humanoid on the engine's skeleton (motion-library clips play on it as made), dressed by name:
    body average|slim|broad|stout; hair short|long|ponytail|bun|bald|spiky (+ hair_color); outfit tunic|robe|
    peasant|noble|none; armour plate|leather|chain; helmet open|full|hood; cloak True or a color; weapon
    sword|axe|spear|staff|dagger|hammer|bow (right hand); shield round|kite (left arm); beard True or a color.
    colors: {"cloth", "pants", "boots", "leather", "steel", "trim", "cloak", "shield"} override the style.
    Returns (mesh, rig), with Idle and Walk clips when animations=True."""
    for key, value in (("body", body), ("hair", hair), ("outfit", outfit), ("armour", armour), ("helmet", helmet), ("weapon", weapon), ("shield", shield)):
        _pick(f"character {key}", value, CHARACTER_OPTIONS[key])
    col = dict(STYLE)
    col.update(colors or {})
    wide, thick, leg = {"average": (1.0, 1.0, 1.0), "slim": (0.88, 0.9, 1.0), "broad": (1.18, 1.08, 1.0), "stout": (1.12, 1.2, 0.92)}[body]
    rig = F.humanoid(height=height, shoulders=0.107 * wide, hips_width=0.049 * (wide * 0.6 + 0.4), leg_length=leg)
    k = height / 1.8
    skin_m = _m("Skin", skin or STYLE["skin"], 0.7)
    cloth_m = _m("Cloth", col["cloth"], 0.85)
    pants_m = _m("Pants", col["pants"], 0.9)
    boots_m = _m("Boots", col["boots"], 0.75)
    leather_m = _m("Leather", col["leather"], 0.7)
    steel_m = _m("Steel", col["steel"], 0.35, 0.85)
    trim_m = _m("Trim", col.get("trim", col["gold"]), 0.4, 0.6)
    hair_m = _m("Hair", hair_color or STYLE["hair"], 0.9)
    eye_m = _m("Eye", "#1d1d24", 0.5)
    cloak_color = cloak if isinstance(cloak, str) else col["cloak"]
    parts = []

    def add(part, bone):
        F.bind(part, rig, bone)
        parts.append(part)
        return part

    def limb(bone, r, mat, r_end=None, extend=0.0, vertices=7):
        return add(_along(bone, rig.head(bone), rig.tail(bone), r * k, mat, vertices=vertices, radius_end=(r_end or r * 0.86) * k, extend=extend * k), bone)

    # Head, face, hair, headgear.
    hz = rig.head("Head").z
    add(F.box("Head", size=(0.2 * k, 0.22 * k, 0.24 * k), location=(0, 0, hz + 0.115 * k), material=skin_m, bevel=0.045 * k, bevel_segments=2), "Head")
    add(F.box("Nose", size=(0.035 * k, 0.04 * k, 0.05 * k), location=(0, -0.115 * k, hz + 0.1 * k), material=skin_m, bevel=0.01 * k), "Head")
    for x in (-0.045, 0.045):
        add(F.box("Eye", size=(0.028 * k, 0.012 * k, 0.034 * k), location=(x * k, -0.111 * k, hz + 0.13 * k), material=eye_m), "Head")
        add(F.box("Brow", size=(0.05 * k, 0.014 * k, 0.012 * k), location=(x * k, -0.113 * k, hz + 0.16 * k), material=hair_m), "Head")
    top = hz + 0.235 * k
    if helmet != "full" and hair != "bald":
        if helmet is None:
            add(F.box("Hair", size=(0.225 * k, 0.245 * k, 0.075 * k), location=(0, 0.008 * k, top - 0.01 * k), material=hair_m, bevel=0.03 * k), "Head")
        add(F.box("HairBack", size=(0.215 * k, 0.06 * k, 0.16 * k), location=(0, 0.1 * k, hz + 0.15 * k), material=hair_m, bevel=0.02 * k), "Head")
        for x in (-0.103, 0.103):
            add(F.box("Sideburn", size=(0.022 * k, 0.12 * k, 0.1 * k), location=(x * k, 0.03 * k, hz + 0.16 * k), material=hair_m), "Head")
        if hair == "long":
            add(F.box("HairLong", size=(0.22 * k, 0.07 * k, 0.26 * k), location=(0, 0.115 * k, hz), material=hair_m, bevel=0.02 * k), "Head")
        elif hair == "ponytail":
            add(_along("Ponytail", (0, 0.13 * k, hz + 0.17 * k), (0, 0.2 * k, hz - 0.05 * k), 0.035 * k, hair_m, radius_end=0.02 * k), "Head")
        elif hair == "bun":
            add(F.sphere("Bun", radius=0.055 * k, detail=1, location=(0, 0.11 * k, hz + 0.22 * k), material=hair_m), "Head")
        elif hair == "spiky":
            for i, (x, y) in enumerate(((-0.06, -0.03), (0.0, 0.0), (0.06, -0.02), (-0.03, 0.06), (0.04, 0.07))):
                add(F.cone("Spike", radius=0.04 * k, depth=0.09 * k, vertices=4, location=(x * k, y * k, top + 0.03 * k), rotation=(0, 0, i * 30), material=hair_m), "Head")
    if beard:
        add(F.box("Beard", size=(0.17 * k, 0.06 * k, 0.1 * k), location=(0, -0.095 * k, hz + 0.04 * k), material=_m("Beard", beard if isinstance(beard, str) else hair_color or STYLE["hair"], 0.9), bevel=0.02 * k), "Head")
    if helmet == "open":
        add(F.cylinder("Helmet", radius=0.13 * k, radius_top=0.1 * k, depth=0.13 * k, vertices=10, location=(0, 0.005 * k, hz + 0.2 * k), material=steel_m), "Head")
        add(F.box("NoseGuard", size=(0.022 * k, 0.02 * k, 0.09 * k), location=(0, -0.126 * k, hz + 0.14 * k), material=steel_m), "Head")
    elif helmet == "full":
        add(F.box("Helm", size=(0.24 * k, 0.26 * k, 0.28 * k), location=(0, 0, hz + 0.13 * k), material=steel_m, bevel=0.05 * k, bevel_segments=2), "Head")
        add(F.box("Visor", size=(0.16 * k, 0.012 * k, 0.025 * k), location=(0, -0.131 * k, hz + 0.13 * k), material=eye_m), "Head")
        add(F.box("Crest", size=(0.03 * k, 0.2 * k, 0.05 * k), location=(0, 0, hz + 0.29 * k), material=trim_m), "Head")
    elif helmet == "hood":
        hood_m = _m("Hood", cloak_color if cloak else col["cloth"], 0.9)
        add(F.box("Hood", size=(0.25 * k, 0.27 * k, 0.27 * k), location=(0, 0.02 * k, hz + 0.14 * k), material=hood_m, bevel=0.06 * k, bevel_segments=2), "Head")
        add(F.box("Face", size=(0.17 * k, 0.02 * k, 0.17 * k), location=(0, -0.124 * k, hz + 0.12 * k), material=skin_m), "Head")
    add(F.cylinder("Neck", radius=0.05 * k, depth=0.1 * k, vertices=7, location=rig.mid("neck_01"), material=skin_m), "neck_01")

    # Torso and outfit.
    chest_z = (rig.head("spine_02").z + rig.tail("spine_03").z) / 2
    tw, td = 0.34 * k * wide, 0.2 * k * thick
    body_m = skin_m if outfit == "none" else cloth_m
    add(F.box("Chest", size=(tw, td, 0.36 * k), location=(0, 0, chest_z - 0.01 * k), material=body_m, bevel=0.035 * k), "spine_03")
    add(F.box("Waist", size=(tw * 0.88, td * 0.94, 0.2 * k), location=(0, 0, rig.head("spine_01").z + 0.03 * k), material=body_m, bevel=0.03 * k), "spine_01")
    hip_z = rig.head("pelvis").z
    add(F.box("Hips", size=(tw * 0.92, td, 0.14 * k), location=(0, 0, hip_z), material=pants_m, bevel=0.03 * k), "pelvis")
    if outfit in ("tunic", "noble", "peasant"):
        sl = {"tunic": 0.2, "noble": 0.26, "peasant": 0.16}[outfit] * k
        add(F.cylinder("Skirt", radius=tw * 0.55, radius_top=tw * 0.5, depth=sl, vertices=10, location=(0, 0, hip_z - sl / 2 + 0.03 * k), material=cloth_m), "pelvis")
    elif outfit == "robe":
        rl = hip_z - 0.08 * k
        add(F.cylinder("Robe", radius=tw * 0.68, radius_top=tw * 0.5, depth=rl, vertices=10, location=(0, 0, hip_z - rl / 2 + 0.04 * k), material=cloth_m), "pelvis")
    if outfit == "noble":
        add(F.box("Collar", size=(tw * 0.7, td * 1.1, 0.04 * k), location=(0, 0, rig.tail("spine_03").z - 0.01 * k), material=trim_m), "spine_03")
    if belt and outfit != "robe":
        add(F.box("Belt", size=(tw * 0.96, td * 1.06, 0.045 * k), location=(0, 0, hip_z + 0.07 * k), material=leather_m), "pelvis")
        add(F.box("Buckle", size=(0.05 * k, 0.015 * k, 0.04 * k), location=(0, -td * 0.53, hip_z + 0.07 * k), material=trim_m), "pelvis")

    # Armour over the outfit.
    if armour == "plate":
        add(F.box("Breastplate", size=(tw * 1.08, td * 1.15, 0.32 * k), location=(0, -0.005 * k, chest_z + 0.02 * k), material=steel_m, bevel=0.05 * k, bevel_segments=2), "spine_03")
        add(F.box("Fauld", size=(tw * 1.0, td * 1.12, 0.1 * k), location=(0, 0, rig.head("spine_01").z), material=steel_m, bevel=0.02 * k), "spine_01")
        for side in ("l", "r"):
            s = 1 if side == "l" else -1
            p = rig.head(f"upperarm_{side}")
            add(F.sphere("Pauldron", radius=0.085 * k, detail=1, location=(p.x + s * 0.02 * k, p.y, p.z + 0.02 * k), scale=(1.15, 1.0, 0.8), material=steel_m), f"upperarm_{side}")
    elif armour == "leather":
        add(F.box("Jerkin", size=(tw * 1.06, td * 1.12, 0.3 * k), location=(0, -0.004 * k, chest_z + 0.01 * k), material=leather_m, bevel=0.035 * k), "spine_03")
        add(F.box("Strap", size=(0.04 * k, td * 1.16, 0.36 * k), location=(0.03 * k, -0.002 * k, chest_z + 0.02 * k), rotation=(0, 28, 0), material=_m("Strap", "#4a3220", 0.7)), "spine_03")
    elif armour == "chain":
        chain_m = _m("Chain", "#8d949c", 0.55, 0.7)
        add(F.box("Hauberk", size=(tw * 1.06, td * 1.1, 0.34 * k), location=(0, 0, chest_z), material=chain_m, bevel=0.03 * k), "spine_03")
        add(F.cylinder("ChainSkirt", radius=tw * 0.56, radius_top=tw * 0.52, depth=0.2 * k, vertices=10, location=(0, 0, hip_z - 0.07 * k), material=chain_m), "pelvis")

    # Cloak: from the shoulders to the back of the knees, a little away from the back.
    if cloak:
        cloak_m = _m("Cloak", cloak_color, 0.9)
        ctop = rig.tail("spine_03").z - 0.02 * k
        cbot = rig.head("calf_l").z - 0.05 * k
        y = td * 0.5 + 0.035 * k
        lo, hi = tw * 0.55, tw * 0.8
        verts = [(-lo, y, ctop), (lo, y, ctop), (hi, y + 0.08 * k, cbot), (-hi, y + 0.08 * k, cbot)]
        verts += [(vx, vy + 0.02 * k, vz) for vx, vy, vz in verts]
        faces = [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]
        add(F.mesh("Cloak", verts, faces, material=cloak_m), "spine_03")
        add(F.box("Mantle", size=(tw * 1.12, td * 1.2, 0.07 * k), location=(0, 0.01 * k, ctop + 0.005 * k), material=cloak_m, bevel=0.025 * k), "spine_03")
        add(F.sphere("Clasp", radius=0.022 * k, detail=0, location=(0, -td * 0.6, ctop - 0.01 * k), material=trim_m), "spine_03")

    # Arms, hands, legs, boots.
    sleeve_m = steel_m if armour == "plate" else skin_m if outfit == "none" else cloth_m
    fore_m = steel_m if armour == "plate" else skin_m if outfit in ("peasant", "none") else cloth_m
    shin_m = steel_m if armour == "plate" else pants_m
    for side in ("l", "r"):
        limb(f"upperarm_{side}", 0.054 * (wide * 0.5 + 0.5), sleeve_m)
        limb(f"lowerarm_{side}", 0.047 * (wide * 0.5 + 0.5), fore_m)
        if outfit != "none" and armour != "plate":
            a, b = rig.head(f"lowerarm_{side}"), rig.tail(f"lowerarm_{side}")
            add(_along("Bracer", a + (b - a) * 0.55, a + (b - a) * 0.95, 0.052 * k, leather_m, vertices=7), f"lowerarm_{side}")
        hand = rig.head(f"hand_{side}")
        add(F.sphere("Hand", radius=0.048 * k, detail=1, location=hand + (rig.tail(f"hand_{side}") - hand) * 0.45, scale=(1.2, 0.8, 0.9), material=steel_m if armour == "plate" else skin_m), f"hand_{side}")
        limb(f"thigh_{side}", 0.074 * thick, pants_m, extend=0.04)
        limb(f"calf_{side}", 0.06 * thick, shin_m)
        foot = rig.head(f"foot_{side}")
        add(F.box("Boot", size=(0.11 * k, 0.24 * k, 0.11 * k), location=(foot.x, foot.y - 0.06 * k, 0.055 * k), material=boots_m, bevel=0.025 * k), f"foot_{side}")
        add(F.cylinder("BootTop", radius=0.067 * k, depth=0.12 * k, vertices=8, location=(foot.x, foot.y + 0.005 * k, 0.15 * k), material=boots_m), f"calf_{side}")

    # What it holds: weapons point forward (-Y) from the right fist; a shield sits on the left forearm.
    if weapon:
        g = rig.head("hand_r") + (rig.tail("hand_r") - rig.head("hand_r")) * 0.45
        haft_m = _m("Haft", col["wood"], 0.8)
        held = []
        if weapon == "sword":
            held += [F.box("Blade", size=(0.045 * k, 0.75 * k, 0.014 * k), location=(g.x, g.y - 0.48 * k, g.z), material=steel_m),
                     F.box("Guard", size=(0.2 * k, 0.035 * k, 0.035 * k), location=(g.x, g.y - 0.09 * k, g.z), material=trim_m, bevel=0.008),
                     F.cylinder("Grip", radius=0.018 * k, depth=0.14 * k, vertices=6, location=(g.x, g.y, g.z), rotation=(90, 0, 0), material=leather_m),
                     F.sphere("Pommel", radius=0.027 * k, detail=0, location=(g.x, g.y + 0.08 * k, g.z), material=trim_m)]
        elif weapon == "dagger":
            held += [F.box("Blade", size=(0.035 * k, 0.3 * k, 0.012 * k), location=(g.x, g.y - 0.21 * k, g.z), material=steel_m),
                     F.box("Guard", size=(0.12 * k, 0.025 * k, 0.025 * k), location=(g.x, g.y - 0.06 * k, g.z), material=trim_m),
                     F.cylinder("Grip", radius=0.016 * k, depth=0.1 * k, vertices=6, location=(g.x, g.y, g.z), rotation=(90, 0, 0), material=leather_m)]
        elif weapon in ("axe", "hammer"):
            held.append(F.cylinder("Haft", radius=0.02 * k, depth=0.75 * k, vertices=6, location=(g.x, g.y - 0.25 * k, g.z), rotation=(90, 0, 0), material=haft_m))
            if weapon == "axe":
                held.append(_slab("AxeHead", [(0.0, -0.02), (0.0, 0.1), (0.2, 0.16), (0.18, -0.12)], 0.016 * k, steel_m, location=(g.x - 0.008 * k, g.y - 0.56 * k, g.z), axis="x", scale=k))
            else:
                held.append(F.box("HammerHead", size=(0.1 * k, 0.1 * k, 0.2 * k), location=(g.x, g.y - 0.6 * k, g.z), material=steel_m, bevel=0.012))
        elif weapon in ("spear", "staff"):
            held.append(F.cylinder("Shaft", radius=0.018 * k, depth=1.7 * k, vertices=6, location=(g.x, g.y - 0.45 * k, g.z), rotation=(90, 0, 0), material=haft_m))
            if weapon == "spear":
                held.append(F.cone("Tip", radius=0.035 * k, depth=0.16 * k, vertices=4, location=(g.x, g.y - 1.38 * k, g.z), rotation=(90, 0, 0), material=steel_m))
            else:
                held.append(F.sphere("Orb", radius=0.06 * k, detail=1, location=(g.x, g.y - 1.33 * k, g.z), material=_m("Orb", "#7fd3ff", 0.2, glow="#7fd3ff")))
        elif weapon == "bow":
            pts = [(g.x, g.y - 0.05 * k - 0.12 * k * (1 - t * t), g.z + 0.55 * k * t) for t in (-1, -0.66, -0.33, 0, 0.33, 0.66, 1)]
            held += [_along("Limb", a, b, 0.014 * k, haft_m) for a, b in zip(pts, pts[1:])]
            held.append(_along("String", pts[0], pts[-1], 0.003 * k, _m("String", "#e8e0c8", 0.9), vertices=3))
        for h in held:
            add(h, "hand_r")
    if shield:
        a, b = rig.head("lowerarm_l"), rig.tail("lowerarm_l")
        c = a + (b - a) * 0.55
        face_m = _m("ShieldFace", col.get("shield", col["cloth"]), 0.8)
        if shield == "round":
            add(F.cylinder("Shield", radius=0.28 * k, depth=0.04 * k, vertices=12, location=(c.x, c.y, c.z + 0.07 * k), material=face_m), "lowerarm_l")
            add(F.cylinder("Rim", radius=0.3 * k, depth=0.025 * k, vertices=12, location=(c.x, c.y, c.z + 0.06 * k), material=steel_m), "lowerarm_l")
            add(F.sphere("Boss", radius=0.06 * k, detail=1, location=(c.x, c.y, c.z + 0.095 * k), material=steel_m), "lowerarm_l")
        else:
            # Point down along the arm toward the hand (+X in the T-pose), so it hangs point-down by the leg.
            shape = [(-0.32, -0.2), (-0.32, 0.2), (0.0, 0.21), (0.38, 0.0), (0.0, -0.21)]
            add(F.mesh("Shield", [(c.x + u * k, c.y + v * k, c.z + 0.05 * k) for u, v in shape] + [(c.x + u * k, c.y + v * k, c.z + 0.09 * k) for u, v in shape],
                       [(4, 3, 2, 1, 0), (5, 6, 7, 8, 9)] + [(i, (i + 1) % 5, (i + 1) % 5 + 5, i + 5) for i in range(5)], material=face_m), "lowerarm_l")
            add(F.box("Stripe", size=(0.6 * k, 0.06 * k, 0.03 * k), location=(c.x + 0.02 * k, c.y, c.z + 0.1 * k), material=trim_m), "lowerarm_l")

    ob = F.join(parts, name)
    ob.name = name
    F.shade(ob, "flat")
    if animations:
        F.idle(rig)
        F.walk(rig)
    return ob, rig


# --- buildings --------------------------------------------------------------------------

BUILDING_KINDS = ("cottage", "house", "shop", "tower", "barn", "tavern", "chapel")
_BUILDING = {
    "cottage": dict(width=4.0, depth=3.2, floors=1, walls="plaster", roof="gable", timber=True, chimney=True, windows=2),
    "house": dict(width=5.0, depth=4.0, floors=2, walls="plaster", roof="gable", timber=True, chimney=True, windows=2),
    "shop": dict(width=4.5, depth=3.5, floors=1, walls="wood", roof="gable", timber=False, chimney=False, windows=2,
                 awning=True, sign=True, counter=True, goods="produce"),
    "tower": dict(width=3.2, depth=3.2, floors=3, walls="stone", roof="cone", timber=False, chimney=False, windows=1),
    "barn": dict(width=6.0, depth=5.0, floors=1, walls="wood", roof="gable", timber=False, chimney=False, windows=0, floor_height=3.6, roof_color="#8a5a3a"),
    "tavern": dict(width=7.0, depth=5.0, floors=2, walls="plaster", roof="gable", timber=True, chimney=True, windows=3, sign=True),
    "chapel": dict(width=4.5, depth=7.0, floors=1, walls="stone", roof="gable", timber=False, chimney=False, windows=2, floor_height=4.0, steeple=True),
}
_WALLS = {"plaster": STYLE["plaster"], "stone": STYLE["stone"], "wood": STYLE["wood"], "brick": "#a0482e"}


def _gable_roof(name, w, dp, top, rh, over, mat, thick=0.16):
    hw, hd = w / 2 + over, dp / 2 + over
    verts = [(-hw, -hd, top - 0.1), (hw, -hd, top - 0.1), (hw, 0, top + rh), (-hw, 0, top + rh), (-hw, hd, top - 0.1), (hw, hd, top - 0.1)]
    verts += [(x, y, z + thick) for x, y, z in verts]
    faces = [(0, 1, 2, 3), (3, 2, 5, 4), (9, 8, 7, 6), (10, 11, 8, 9), (0, 6, 7, 1), (4, 5, 11, 10), (0, 3, 9, 6), (3, 4, 10, 9), (1, 7, 8, 2), (2, 8, 11, 5)]
    return F.mesh(name, verts, faces, material=mat)


def _counter(parts, left, right, front, goods, trim):
    """Stay between the door step and the outer post. Leave narrow porches clear."""
    width = right - left
    if width < 0.56:
        return
    mid = (left + right) / 2
    wood = _m("Counter", STYLE["wood"])
    parts.append(F.box("Counter", size=(width, 0.56, 0.92), location=(mid, front - 0.57, 0.46), material=wood, bevel=0.02))
    parts.append(F.box("CounterTop", size=(width + 0.06, 0.64, 0.1), location=(mid, front - 0.57, 0.97), material=trim))
    for x in (left + 0.07, right - 0.07):
        parts.append(F.box("Corner", size=(0.1, 0.06, 0.88), location=(x, front - 0.85, 0.45), material=trim))
    for z in (0.18, 0.42, 0.66):
        parts.append(F.box("CounterSeam", size=(width - 0.2, 0.025, 0.035), location=(mid, front - 0.85, z), material=trim))
    if goods == "parcels":
        count = max(1, min(5, int(width / 0.48)))
        pitch = width / count
        twine = _m("Ribbon", STYLE["cloak"])
        for i in range(count):
            x = left + (i + 0.5) * pitch
            size, h = min(0.5, pitch * 0.86), (0.4, 0.25, 0.33)[i % 3]
            paper = _m("Paper", STYLE["plaster" if i % 2 == 0 else "gold"])
            at = (x, front - 0.56, 1.02 + h / 2)
            parts.append(F.box("Parcel", size=(size, 0.41, h), location=at, material=paper))
            parts.append(F.box("Twine", size=(0.08, 0.43, h + 0.02), location=at, material=twine))
    elif goods == "produce":
        count = max(1, min(8, int(width / 0.31)))
        for i in range(count):
            x = left + (i + 0.5) * width / count
            fruit = _m("Fruit", STYLE[("leaf", "cloak", "gold")[i % 3]])
            for y in (0.42, 0.72):
                parts.append(F.sphere("Fruit", radius=0.15, detail=0, location=(x, front - y, 1.16), material=fruit))


def _store_sign(parts, w, front, height, trim, awning, mail):
    """Face the approach (-Y) and hang in front of the canopy, visible in a top-down bake."""
    reach = 1.08 if awning else 0.42
    x, y, z = -w * 0.29, front - reach, height - 0.45
    scale = min(1.0, 0.36 * w)
    parts.append(F.box("SignArm", size=(0.1, reach + 0.08, 0.09), location=(x, front - reach / 2, height), material=trim))
    parts.append(F.box("SignHook", size=(0.08, 0.06, 0.48), location=(x, y, height - 0.24), material=trim))
    parts.append(F.box("SignBoard", size=(1.06 * scale, 0.1, 0.76 * scale), location=(x, y, z), material=trim, bevel=0.025))
    face = _m("SignFace", STYLE["plaster" if mail else "gold"])
    if mail:
        parts.append(F.box("Envelope", size=(0.84, 0.04, 0.54), location=(x, y - 0.06, z), scale=scale, material=face))
        for s in (-1, 1):
            parts.append(F.box("Fold", size=(0.49, 0.04, 0.075), location=(x + s * 0.19 * scale, y - 0.08, z + 0.08 * scale),
                               rotation=(0, -s * 36, 0), scale=scale, material=trim))
    else:
        parts.append(F.box("Diamond", size=(0.38, 0.04, 0.38), location=(x, y - 0.06, z), rotation=(0, 45, 0), scale=scale, material=face))


def building(name="Building", kind="cottage", width=None, depth=None, floors=None, walls=None, roof=None, wall_color=None,
             roof_color=None, trim_color=None, door=True, windows=None, chimney=None, timber=None, seed=0, **extra):
    """A building by parts. kind cottage|house|shop|tower|barn|tavern|chapel sets good defaults; change any part:
    width/depth (m), floors, walls plaster|stone|wood|brick, roof gable|hip|flat|cone, wall_color, roof_color,
    trim_color (beams, frames, shutters), door, windows (per floor and side), chimney, timber (framing),
    awning (True or a hex color), sign, counter, goods (parcels|produce|none), steeple. The door is on the front (-Y)."""
    _pick("building kind", kind, BUILDING_KINDS)
    d = dict(_BUILDING[kind])
    for key, value in (("width", width), ("depth", depth), ("floors", floors), ("walls", walls), ("roof", roof), ("windows", windows),
                       ("chimney", chimney), ("timber", timber), ("roof_color", roof_color)):
        if value is not None:
            d[key] = value
    d.update(extra)
    _pick("building walls", d["walls"], tuple(_WALLS))
    _pick("building roof", d["roof"], ("gable", "hip", "flat", "cone"))
    w, dp, fl = float(d["width"]), float(d["depth"]), max(1, int(d["floors"]))
    fh = float(d.get("floor_height", 2.7))
    wall_h = fh * fl
    rnd = _random.Random(seed)
    wall_m = _m("Wall", wall_color or _WALLS[d["walls"]], 0.9)
    trim = trim_color or STYLE["wood_dark"]
    trim_m = _m("Beam", trim, 0.8)
    roof_hex = d.get("roof_color") or STYLE["roof"]
    roof_m = _m("Roof", roof_hex, 0.85)
    edge_m = _m("RoofEdge", _shade(roof_hex, 0.72), 0.85)
    stone_m = _m("Stone", STYLE["stone_dark"], 0.9)
    glass_m = _m("Glass", STYLE["glass"], 0.2, 0.1)
    lit_m = _m("Window light", STYLE["light"], 0.6, glow="#ffc86a")
    iron_m = _m("Iron", STYLE["iron"], 0.5, 0.8)
    round_plan = kind == "tower"
    parts = []
    base_z = 0.35
    if round_plan:
        r = w / 2
        parts.append(F.cylinder("Base", radius=r + 0.12, depth=base_z, vertices=12, location=(0, 0, base_z / 2), material=stone_m))
        parts.append(F.cylinder("Walls", radius=r, depth=wall_h, vertices=12, location=(0, 0, base_z + wall_h / 2), material=wall_m))
        for i in range(int(wall_h / 0.5)):
            for j in range(12):
                if (i + j) % 3 == 0:
                    a = (j + 0.5 * (i % 2)) / 12 * math.tau
                    parts.append(F.box("Block", size=(0.5, 0.06, 0.22), location=(math.cos(a) * (r + 0.01), math.sin(a) * (r + 0.01), base_z + 0.25 + i * 0.5), rotation=(0, 0, math.degrees(a) + 90), material=stone_m))
    else:
        parts.append(F.box("Base", size=(w + 0.24, dp + 0.24, base_z), location=(0, 0, base_z / 2), material=stone_m, bevel=0.04))
        parts.append(F.box("Walls", size=(w, dp, wall_h), location=(0, 0, base_z + wall_h / 2), material=wall_m, bevel=0.03))
        if d["walls"] == "wood":
            for i in range(int(wall_h / 0.32)):
                parts.append(F.box("Plank", size=(w + 0.04, dp + 0.04, 0.035), location=(0, 0, base_z + 0.16 + i * 0.32), material=_m("PlankEdge", _shade(_WALLS["wood"] if not wall_color else wall_color, 0.7), 0.85)))
        if d["walls"] in ("stone", "brick"):
            for i in range(int(wall_h / 0.45)):
                for sx in (-1, 1):
                    for sy in (-1, 1):
                        long_side = (i % 2 == 0)
                        parts.append(F.box("Quoin", size=(0.42 if long_side else 0.22, 0.22 if long_side else 0.42, 0.2),
                                           location=(sx * (w / 2 - (0.12 if long_side else 0.02)), sy * (dp / 2 - (0.02 if long_side else 0.12)), base_z + 0.2 + i * 0.45), material=stone_m, bevel=0.025))
        if d["timber"]:
            for x in (-w / 2, w / 2):
                for y in (-dp / 2, dp / 2):
                    parts.append(F.box("Post", size=(0.18, 0.18, wall_h), location=(x, y, base_z + wall_h / 2), material=trim_m))
            for f in range(fl + 1):
                z = base_z + f * fh + (0.09 if f == 0 else -0.09 if f == fl else 0)
                for y in (-dp / 2 - 0.02, dp / 2 + 0.02):
                    parts.append(F.box("BeamX", size=(w + 0.1, 0.16, 0.16), location=(0, y, z), material=trim_m))
                for x in (-w / 2 - 0.02, w / 2 + 0.02):
                    parts.append(F.box("BeamY", size=(0.16, dp + 0.1, 0.16), location=(x, 0, z), material=trim_m))
            run = min(fh * 0.55, w * 0.22)
            for f in range(fl):
                z0 = base_z + f * fh
                for sx in (-1, 1):
                    for y in (-dp / 2 - 0.04, dp / 2 + 0.04):
                        a = (sx * (w / 2 - 0.09), y, z0 + 0.12)
                        b = (sx * (w / 2 - 0.09 - run), y, z0 + fh - 0.12)
                        parts.append(_along("Brace", a, b, 0.065, trim_m, vertices=4))
    front = -(w / 2 if round_plan else dp / 2)
    door_w, door_h = (2.2, 2.6) if kind == "barn" else (1.6, 2.4) if kind == "chapel" else (1.0, 2.0)
    if door:
        parts.append(F.box("Door", size=(door_w, 0.1, door_h), location=(0, front - 0.03, base_z + door_h / 2), material=_m("Door", "#7a4b26", 0.8), bevel=0.02))
        for i in range(1, 4):
            parts.append(F.box("DoorPlank", size=(0.025, 0.11, door_h - 0.1), location=(-door_w / 2 + i * door_w / 4, front - 0.04, base_z + door_h / 2), material=_m("DoorSeam", "#5a361b", 0.8)))
        parts.append(F.box("Lintel", size=(door_w + 0.24, 0.14, 0.16), location=(0, front - 0.05, base_z + door_h + 0.08), material=trim_m))
        for x in (-(door_w / 2 + 0.06), door_w / 2 + 0.06):
            parts.append(F.box("Jamb", size=(0.12, 0.13, door_h), location=(x, front - 0.05, base_z + door_h / 2), material=trim_m))
        parts.append(F.sphere("Knob", radius=0.04, detail=0, location=(door_w * 0.32, front - 0.1, base_z + door_h * 0.48), material=iron_m))
        parts.append(F.box("Step", size=(door_w + 0.4, 0.5, 0.18), location=(0, front - 0.3, 0.09), material=stone_m, bevel=0.03))
        if kind == "barn":
            parts.append(F.box("Cross", size=(door_w * 1.2, 0.04, 0.1), location=(0, front - 0.09, base_z + door_h / 2), rotation=(0, 48, 0), material=trim_m))
    n = max(0, int(d["windows"]))
    if n:
        for f in range(fl):
            z = base_z + f * fh + fh * 0.55
            if round_plan:
                for j in range(n * 2):
                    a = (j / (n * 2)) * math.tau + f * 0.8 + math.pi / 2 + 0.6
                    x, y = math.cos(a) * (w / 2 + 0.02), math.sin(a) * (w / 2 + 0.02)
                    parts.append(F.box("Window", size=(0.35, 0.1, 0.7), location=(x, y, z), rotation=(0, 0, math.degrees(a) + 90), material=lit_m if rnd.random() < 0.4 else glass_m))
                continue
            if f == 0 and door:
                xs = [x for x in (-w * 0.3, w * 0.3)][:max(1, min(2, n))] if n >= 2 else [w * 0.3]
            else:
                xs = [-w / 2 + (i + 0.5) * w / n for i in range(n)]
            spots = [((x, front), "front") for x in xs]
            spots += [((side * w / 2, y), "side") for side in (-1, 1) for y in ([0.0] if n < 3 else [-dp / 4, dp / 4])]
            for (x, y), facing in spots:
                lit = rnd.random() < 0.35
                if facing == "front":
                    parts.append(F.box("Window", size=(0.7, 0.08, 0.8), location=(x, y - 0.04, z), material=lit_m if lit else glass_m))
                    parts.append(F.box("Sill", size=(0.9, 0.16, 0.08), location=(x, y - 0.08, z - 0.44), material=trim_m))
                    parts.append(F.box("Head", size=(0.9, 0.14, 0.08), location=(x, y - 0.07, z + 0.44), material=trim_m))
                    parts.append(F.box("Mullion", size=(0.05, 0.1, 0.8), location=(x, y - 0.06, z), material=trim_m))
                    parts.append(F.box("Transom", size=(0.7, 0.1, 0.05), location=(x, y - 0.06, z), material=trim_m))
                    for s in (-1, 1):
                        parts.append(F.box("Shutter", size=(0.36, 0.05, 0.84), location=(x + s * 0.56, y - 0.07, z), material=_m("Shutter", trim_color or "#4f6b3a", 0.8), bevel=0.01))
                else:
                    ox = 0.04 if x > 0 else -0.04
                    parts.append(F.box("Window", size=(0.08, 0.7, 0.8), location=(x + ox, y, z), material=lit_m if lit else glass_m))
                    parts.append(F.box("Sill", size=(0.16, 0.9, 0.08), location=(x + ox * 2, y, z - 0.44), material=trim_m))
                    parts.append(F.box("Head", size=(0.14, 0.9, 0.08), location=(x + ox * 1.75, y, z + 0.44), material=trim_m))
                    parts.append(F.box("Mullion", size=(0.1, 0.05, 0.8), location=(x + ox * 1.5, y, z), material=trim_m))
    top = base_z + wall_h
    over = 0.35
    if d["roof"] == "gable":
        rh = max(1.2, dp * 0.55)
        parts.append(_gable_roof("Roof", w, dp, top, rh, over, roof_m))
        for sx in (-1, 1):
            g = [(sx * w / 2, -dp / 2, top), (sx * w / 2, dp / 2, top), (sx * w / 2, 0, top + rh - 0.12)]
            gv = g + [(x - sx * 0.02, y, z) for x, y, z in g]
            gf = [(0, 1, 2), (5, 4, 3), (0, 3, 4, 1), (1, 4, 5, 2), (2, 5, 3, 0)]
            parts.append(F.mesh("Gable", gv, gf, material=_m("Gable", _shade(wall_color or _WALLS[d["walls"]], 0.93), 0.9)))
        parts.append(F.box("Ridge", size=(w + 2 * over + 0.1, 0.22, 0.2), location=(0, 0, top + rh + 0.12), material=edge_m))
        hd = dp / 2 + over
        rows = max(3, int(rh / 0.32))
        for i in range(1, rows):
            t = i / rows
            for s in (-1, 1):
                parts.append(F.box("Course", size=(w + 2 * over + 0.02, 0.06, 0.05), location=(0, s * hd * (1 - t), top - 0.1 + rh * t + 0.17), material=edge_m))
        for sx in (-1, 1):
            for s in (-1, 1):
                a = Vector((sx * (w / 2 + over), s * hd, top + 0.06))
                b = Vector((sx * (w / 2 + over), 0, top + rh + 0.16))
                parts.append(_along("Barge", a, b, 0.07, trim_m, vertices=4))
    elif d["roof"] == "hip":
        rh = max(1.0, min(w, dp) * 0.45)
        hw, hd = w / 2 + over, dp / 2 + over
        ridge = max(0.0, hw - hd)
        v = [(-hw, -hd, top - 0.1), (hw, -hd, top - 0.1), (hw, hd, top - 0.1), (-hw, hd, top - 0.1), (ridge, 0, top + rh), (-ridge, 0, top + rh)]
        parts.append(F.mesh("Roof", v, [(0, 1, 4, 5), (1, 2, 4), (2, 3, 5, 4), (3, 0, 5), (3, 2, 1, 0)], material=roof_m))
        parts.append(F.box("Ridge", size=(max(0.3, 2 * ridge + 0.2), 0.2, 0.16), location=(0, 0, top + rh + 0.05), material=edge_m))
    elif d["roof"] == "flat":
        parts.append(F.box("Roof", size=(w + 0.2, dp + 0.2, 0.2), location=(0, 0, top + 0.1), material=stone_m))
        # Butt the sides against the end caps. Coplanar overlap bakes black flecks at the corners.
        side = max(0.01, dp - 0.25)
        for x, y, sx, sy in ((0, -dp / 2, w + 0.25, 0.25), (0, dp / 2, w + 0.25, 0.25), (-w / 2, 0, 0.25, side), (w / 2, 0, 0.25, side)):
            parts.append(F.box("Parapet", size=(sx, sy, 0.5), location=(x, y, top + 0.45), material=wall_m))
    else:
        r = (w / 2 if round_plan else max(w, dp) / 2) + over
        parts.append(F.cone("Roof", radius=r, depth=r * 1.7, vertices=12, location=(0, 0, top + r * 0.85 - 0.05), material=roof_m))
        parts.append(F.cylinder("Eave", radius=r + 0.02, depth=0.12, vertices=12, location=(0, 0, top + 0.02), material=edge_m))
        parts.append(F.cone("Finial", radius=0.08, depth=0.5, vertices=6, location=(0, 0, top + r * 1.7 + 0.15), material=_m("Trim", STYLE["gold"], 0.4, 0.6)))
    if d.get("chimney") and d["roof"] in ("gable", "hip"):
        cx, cy = w * 0.28, dp * 0.2
        parts.append(F.box("Chimney", size=(0.55, 0.55, 2.0), location=(cx, cy, top + 1.0), material=stone_m, bevel=0.03))
        parts.append(F.box("ChimneyCap", size=(0.68, 0.68, 0.12), location=(cx, cy, top + 2.0), material=stone_m))
    if d.get("awning"):
        cloth = d["awning"]
        color = cloth if isinstance(cloth, str) and cloth.startswith("#") else "#c44d3a"
        parts.append(F.mesh("Awning", [(-w / 2, front - 0.05, base_z + 2.5), (w / 2, front - 0.05, base_z + 2.5), (w / 2, front - 1.0, base_z + 2.1), (-w / 2, front - 1.0, base_z + 2.1),
                                       (-w / 2, front - 0.05, base_z + 2.55), (w / 2, front - 0.05, base_z + 2.55), (w / 2, front - 1.0, base_z + 2.15), (-w / 2, front - 1.0, base_z + 2.15)],
                             [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)], material=_m("Awning", d.get("awning_color", color), 0.9)))
        for x in (-w / 2 + 0.1, w / 2 - 0.1):
            parts.append(F.box("AwningPost", size=(0.08, 0.08, base_z + 2.15), location=(x, front - 0.95, (base_z + 2.15) / 2), material=trim_m))
        parts.append(F.box("AwningHem", size=(w, 0.06, 0.1), location=(0, front - 0.99, base_z + 2.08), material=trim_m))
    goods = d.get("goods", "none")
    if d.get("counter", goods != "none"):
        _counter(parts, door_w / 2 + 0.28 if door else -w / 2 + 0.2, w / 2 - 0.2, front, goods, trim_m)
    if d.get("sign"):
        _store_sign(parts, w, front, base_z + (2.55 if d.get("awning") else fh * 0.92), trim_m, d.get("awning"), goods == "parcels")
    if d.get("steeple"):
        sy = front + 0.8
        parts.append(F.box("Steeple", size=(1.3, 1.3, 2.4), location=(0, sy, top + 1.6), material=wall_m))
        parts.append(F.box("Belfry", size=(0.7, 1.32, 0.9), location=(0, sy, top + 2.1), material=_m("Glass", STYLE["glass"], 0.2, 0.1)))
        parts.append(F.cone("Spire", radius=1.0, depth=2.6, vertices=4, location=(0, sy, top + 4.1), rotation=(0, 0, 45), material=roof_m))
    return _done(parts, name)


# --- nature -----------------------------------------------------------------------------

TREE_KINDS = ("oak", "pine", "birch", "willow", "dead", "palm", "fruit")


def tree(name="Tree", kind="oak", height=None, seed=0, leaf_color=None, trunk_color=None):
    """A tree: kind oak|pine|birch|willow|dead|palm|fruit, height in meters (default by kind), seed for variety,
    leaf_color / trunk_color to recolor."""
    _pick("tree kind", kind, TREE_KINDS)
    rnd = _random.Random(seed)
    h = float(height or {"oak": 4.5, "pine": 6.0, "birch": 5.0, "willow": 4.5, "dead": 3.5, "palm": 5.5, "fruit": 3.2}[kind])
    bark = _m("Bark", trunk_color or ("#d9d4c8" if kind == "birch" else STYLE["bark"]), 0.9)
    leaf_hex = leaf_color or {"pine": STYLE["pine"], "birch": "#8cbf4a", "willow": "#7aa84a", "palm": "#4f9a3a"}.get(kind, STYLE["leaf"])
    leaf = _m("Leaf", leaf_hex, 0.85)
    leaf2 = _m("LeafShade", _shade(leaf_hex, 0.78), 0.85)
    leaf3 = _m("LeafLight", _shade(leaf_hex, 1.15), 0.85)
    parts = []
    if kind == "pine":
        s = h / 6
        parts.append(F.cylinder("Trunk", radius=0.16 * s, radius_top=0.1 * s, depth=h * 0.3, vertices=6, location=(0, 0, h * 0.15), material=bark))
        for i in range(4):
            t = i / 4
            r = (1.3 - t * 0.95) * s
            hh = h * 0.32 * (1 - t * 0.3)
            tier = F.cone("Tier", radius=r, depth=hh, vertices=8, location=(0, 0, h * 0.22 + t * h * 0.62 + hh / 2), rotation=(0, 0, rnd.uniform(0, 45)), material=leaf if i % 2 == 0 else leaf2)
            F.jitter(tier, 0.05 * s, seed=seed + i)
            parts.append(tier)
    elif kind == "palm":
        s = h / 5.5
        prev = Vector((0, 0, 0))
        lean = rnd.uniform(0.15, 0.35) * h
        for i in range(6):
            t = (i + 1) / 6
            p = Vector((lean * t * t, 0, h * t))
            parts.append(_along("Trunk", prev, p, 0.15 * (1 - t * 0.4) * s, bark, vertices=6))
            prev = p
        for i in range(7):
            a = i / 7 * math.tau + rnd.uniform(-0.2, 0.2)
            tip = prev + Vector((math.cos(a) * 1.8, math.sin(a) * 1.8, -0.7)) * s
            mid = prev + (tip - prev) * 0.5 + Vector((0, 0, 0.35 * s))
            for a_, b_ in ((prev, mid), (mid, tip)):
                frond = _along("Frond", a_, b_, 0.2 * s, leaf if i % 2 else leaf2, vertices=4, radius_end=0.08 * s)
                parts.append(frond)
    else:
        trunk_h = h * (0.55 if kind != "dead" else 0.8)
        r0 = (0.22 if kind in ("oak", "fruit") else 0.13) * h / 4.5
        trunk = F.cylinder("Trunk", radius=r0, radius_top=r0 * 0.62, depth=trunk_h, vertices=7, location=(0, 0, trunk_h / 2), material=bark)
        F.jitter(trunk, r0 * 0.12, seed=seed)
        parts.append(trunk)
        for i in range(3):
            a = i / 3 * math.tau + rnd.uniform(0, 1)
            parts.append(_along("Root", (0, 0, 0.25 * r0 * 4), (math.cos(a) * r0 * 2.2, math.sin(a) * r0 * 2.2, -0.02), r0 * 0.45, bark, vertices=5, radius_end=r0 * 0.2))
        for i in range(3 if kind != "dead" else 5):
            a = i / 3 * math.tau + rnd.uniform(0, 1)
            z = trunk_h * rnd.uniform(0.55, 0.85)
            tip = Vector((math.cos(a) * h * 0.22, math.sin(a) * h * 0.22, z + h * rnd.uniform(0.12, 0.25)))
            parts.append(_along("Branch", (0, 0, z), tip, r0 * 0.38, bark, vertices=5, radius_end=r0 * 0.15))
        if kind == "birch":
            for i in range(5):
                parts.append(F.box("BirchMark", size=(r0 * 2.05, r0 * 0.6, 0.05), location=(0, 0, trunk_h * (0.15 + i * 0.17)), rotation=(0, 0, rnd.uniform(0, 180)), material=_m("BirchMark", "#2e2a26", 0.9)))
        if kind != "dead":
            blobs = {"oak": 5, "birch": 4, "willow": 4, "fruit": 4}[kind]
            for i in range(blobs):
                a = i / blobs * math.tau + rnd.uniform(-0.3, 0.3)
                rr = h * (0.24 if kind == "oak" else 0.2 if kind == "fruit" else 0.17) * rnd.uniform(0.85, 1.15)
                off = 0.0 if i == 0 else h * 0.17
                c = Vector((math.cos(a) * off, math.sin(a) * off, trunk_h + h * (0.14 if i == 0 else rnd.uniform(0.02, 0.1))))
                blob = F.sphere("Crown", radius=rr, detail=1, location=c, scale=(1.0, 1.0, 1.25 if kind == "willow" else 0.86), material=leaf)
                F.jitter(blob, rr * 0.12, seed=seed * 13 + i)
                F.set_material(blob, leaf2, faces=lambda f: f.normal.z < -0.25)
                F.set_material(blob, leaf3, faces=lambda f: f.normal.z > 0.75)
                parts.append(blob)
            if kind == "fruit":
                for i in range(9):
                    a = rnd.uniform(0, math.tau)
                    parts.append(F.sphere("Fruit", radius=0.07 * h / 3.2, detail=0, location=(math.cos(a) * h * 0.3, math.sin(a) * h * 0.3, trunk_h + h * rnd.uniform(0.0, 0.3)), material=_m("Fruit", "#d6402f", 0.5)))
    return _done(parts, name)


def bush(name="Bush", size=1.0, seed=0, color=None, flowers=None):
    """A round bush `size` meters across; flowers: a color (or True) for blossoms on it."""
    rnd = _random.Random(seed)
    hexc = color or STYLE["leaf"]
    leaf, leaf2, leaf3 = _m("Leaf", hexc, 0.85), _m("LeafShade", _shade(hexc, 0.78), 0.85), _m("LeafLight", _shade(hexc, 1.15), 0.85)
    parts = []
    for i in range(3 + rnd.randrange(2)):
        a = i * 2.1 + rnd.uniform(0, 0.5)
        r = size * rnd.uniform(0.3, 0.42)
        b = F.sphere("Bush", radius=r, detail=1, location=(math.cos(a) * size * 0.18, math.sin(a) * size * 0.18, r * 0.75), scale=(1, 1, 0.8), material=leaf)
        F.jitter(b, r * 0.15, seed=seed * 7 + i)
        F.set_material(b, leaf2, faces=lambda f: f.normal.z < 0.1)
        F.set_material(b, leaf3, faces=lambda f: f.normal.z > 0.8)
        parts.append(b)
    if flowers:
        fm = _m("Flower", flowers if isinstance(flowers, str) else "#f2d14b", 0.6)
        for i in range(10):
            a = rnd.uniform(0, math.tau)
            parts.append(F.sphere("Flower", radius=size * 0.045, detail=0, location=(math.cos(a) * size * 0.35, math.sin(a) * size * 0.35, size * rnd.uniform(0.3, 0.6)), material=fm))
    return _done(parts, name)


def rocks(name="Rocks", size=1.0, count=3, seed=0, color=None, moss=True):
    """A small group of rocks (count 1 = one boulder) about `size` meters across, mossy on top unless moss=False."""
    rnd = _random.Random(seed)
    stone = _m("Rock", color or STYLE["stone"], 0.9)
    moss_m = _m("Moss", "#5d8a3a", 0.9)
    dark = _m("RockShade", _shade(color or STYLE["stone"], 0.75), 0.9)
    parts = []
    for i in range(max(1, int(count))):
        s = size * (1.0 if i == 0 else rnd.uniform(0.35, 0.6))
        a = rnd.uniform(0, math.tau)
        d = 0 if i == 0 else size * rnd.uniform(0.45, 0.7)
        r = F.rock("Rock", size=s, seed=seed * 11 + i, location=(math.cos(a) * d, math.sin(a) * d, 0), rotation=(0, 0, rnd.uniform(0, 360)), material=stone)
        F.set_material(r, dark, faces=lambda f: f.normal.z < -0.3)
        if moss:
            F.set_material(r, moss_m, faces=lambda f: f.normal.z > 0.82)
        parts.append(r)
    return _done(parts, name)


# --- props ------------------------------------------------------------------------------

def fence(name="Fence", length=3.0, kind="picket", height=1.0, color=None):
    """A straight fence along X, `length` m: kind picket|rail|stone|iron."""
    _pick("fence kind", kind, ("picket", "rail", "stone", "iron"))
    mat = _m("Iron", STYLE["iron"], 0.5, 0.8) if kind == "iron" else _m("FenceWood", color or STYLE["wood"], 0.85)
    parts = []
    if kind == "stone":
        stone = _m("Rock", color or STYLE["stone"], 0.9)
        rnd = _random.Random(3)
        x = -length / 2
        while x < length / 2 - 0.1:
            w = rnd.uniform(0.35, 0.6)
            for row, z in enumerate((0.0, 0.3)):
                parts.append(F.rock("Stone", size=w, seed=int((x + 10) * 100) + row, location=(x + w / 2 + (0.15 if row else 0), rnd.uniform(-0.04, 0.04), z), material=stone))
            x += w * 0.9
        return _done(parts, name)
    posts = max(2, int(round(length / 1.5)) + 1)
    for i in range(posts):
        x = -length / 2 + i * length / (posts - 1)
        parts.append(F.box("Post", size=(0.12, 0.12, height * 1.1), location=(x, 0, height * 0.55), material=mat, bevel=0.015))
        parts.append(F.cone("PostTop", radius=0.09, depth=0.1, vertices=4, location=(x, 0, height * 1.15), rotation=(0, 0, 45), material=mat))
    for z in ((0.3, 0.6, 0.9) if kind == "rail" else (0.35, 0.75)):
        parts.append(F.box("Rail", size=(length, 0.06, 0.09), location=(0, 0.06, z * height), material=mat))
    if kind in ("picket", "iron"):
        n = int(length / 0.18)
        for i in range(n):
            x = -length / 2 + (i + 0.5) * length / n
            parts.append(F.box("Picket", size=(0.09 if kind == "picket" else 0.03, 0.03, height * 0.85), location=(x, 0.1, height * 0.48), material=mat))
            parts.append(F.cone("Point", radius=0.065 if kind == "picket" else 0.03, depth=0.1, vertices=4, location=(x, 0.1, height * 0.96), rotation=(0, 0, 45), material=mat))
    return _done(parts, name)


def well(name="Well", radius=0.8, roof=True, roof_color=None):
    """A stone well with a little roof, a crank and a bucket."""
    stone = _m("Rock", STYLE["stone"], 0.9)
    dark = _m("Stone", STYLE["stone_dark"], 0.9)
    wood = _m("Beam", STYLE["wood_dark"], 0.8)
    parts = [F.lathe("Ring", [(radius, 0), (radius, 0.75), (radius - 0.18, 0.75), (radius - 0.18, 0.1)], segments=12, material=stone)]
    for row in range(3):
        for i in range(12):
            a = (i + 0.5 * (row % 2)) / 12 * math.tau
            parts.append(F.box("Block", size=(0.4, 0.06, 0.2), location=(math.cos(a) * (radius + 0.005), math.sin(a) * (radius + 0.005), 0.13 + row * 0.24), rotation=(0, 0, math.degrees(a) + 90), material=dark if (i + row) % 3 == 0 else stone))
    parts.append(F.lathe("Cap", [(radius + 0.05, 0.74), (radius + 0.05, 0.82), (radius - 0.22, 0.82), (radius - 0.22, 0.74)], segments=12, material=dark))
    parts.append(F.cylinder("Water", radius=radius - 0.2, depth=0.05, vertices=12, location=(0, 0, 0.5), material=_m("Water", STYLE["water"], 0.1)))
    if roof:
        for x in (-radius + 0.08, radius - 0.08):
            parts.append(F.box("Post", size=(0.12, 0.12, 1.9), location=(x, 0, 1.25), material=wood))
        parts.append(F.cylinder("Axle", radius=0.05, depth=radius * 2, vertices=6, location=(0, 0, 1.55), rotation=(0, 90, 0), material=wood))
        parts.append(F.box("Crank", size=(0.06, 0.06, 0.3), location=(radius + 0.05, 0, 1.45), material=wood))
        parts.append(_gable_roof("Roof", radius * 2 - 0.1, 1.1, 1.95, 0.55, 0.25, _m("Roof", roof_color or STYLE["roof"], 0.85), thick=0.08))
        parts.append(_along("Rope", (0, 0, 1.55), (0, 0, 1.0), 0.012, _m("Rope", "#c9b08a", 0.9), vertices=3))
        parts.append(F.lathe("Bucket", [(0.1, 0.84), (0.12, 1.0), (0.0, 1.0)], segments=8, material=_m("Bucket", STYLE["wood"], 0.8)))
    return _done(parts, name)


def barrel(name="Barrel", height=0.9, color=None, open=False):
    """A wooden barrel with iron hoops (open=True: no lid, shows the inside)."""
    r = height * 0.33
    wood = _m("BarrelWood", color or STYLE["wood"], 0.85)
    iron = _m("Iron", "#4a4a50", 0.5, 0.7)
    prof = [(r * 0.85, 0), (r, height * 0.25), (r * 1.06, height * 0.5), (r, height * 0.75), (r * 0.85, height)]
    prof += [(r * 0.75, height), (r * 0.75, height * 0.95), (0, height * 0.95)] if open else [(0, height)]
    parts = [F.lathe("Barrel", prof, segments=12, material=wood)]
    for t in (0.1, 0.34, 0.66, 0.9):
        bulge = 1 - abs(t - 0.5) * 2
        parts.append(F.cylinder("Hoop", radius=r * (0.87 + 0.19 * bulge) + 0.012, depth=0.04, vertices=12, location=(0, 0, height * t), material=iron))
    for i in range(6):
        a = i / 6 * math.tau
        parts.append(F.box("Stave", size=(0.012, 0.012, height * 0.92), location=(math.cos(a) * r * 0.98, math.sin(a) * r * 0.98, height / 2), rotation=(0, 0, math.degrees(a)), material=_m("StaveSeam", _shade(color or STYLE["wood"], 0.7), 0.85)))
    return _done(parts, name)


def crate(name="Crate", size=0.8, color=None):
    """A plank crate `size` meters on a side."""
    wood = _m("CrateWood", color or "#a87a46", 0.85)
    dark = _m("CrateEdge", _shade(color or "#a87a46", 0.68), 0.85)
    s, e = size, size * 0.09
    parts = [F.box("Crate", size=(s, s, s), location=(0, 0, s / 2), material=wood, bevel=0.01)]
    for x in (-1, 1):
        for y in (-1, 1):
            parts.append(F.box("Edge", size=(e, e, s * 1.01), location=(x * (s - e) / 2, y * (s - e) / 2, s / 2), material=dark))
    for z in (e / 2, s - e / 2):
        for x in (-1, 1):
            parts.append(F.box("EdgeY", size=(e, s * 1.01, e), location=(x * (s - e) / 2, 0, z), material=dark))
        for y in (-1, 1):
            parts.append(F.box("EdgeX", size=(s * 1.01, e, e), location=(0, y * (s - e) / 2, z), material=dark))
    for y, rot in ((-s / 2 - 0.005, 45), (s / 2 + 0.005, -45)):
        parts.append(F.box("Diagonal", size=(s * 1.2, e * 0.8, e), location=(0, y, s / 2), rotation=(0, rot, 0), material=dark))
    return _done(parts, name)


def table(name="Table", width=1.4, depth=0.8, height=0.75, color=None):
    """A plank table."""
    wood = _m("Furniture", color or STYLE["wood"], 0.8)
    parts = [F.box("Top", size=(width, depth, 0.07), location=(0, 0, height - 0.035), material=wood, bevel=0.015)]
    for i in range(1, 4):
        parts.append(F.box("Seam", size=(width, 0.012, 0.072), location=(0, -depth / 2 + i * depth / 4, height - 0.034), material=_m("Seam", _shade(color or STYLE["wood"], 0.7), 0.8)))
    for x in (-1, 1):
        for y in (-1, 1):
            parts.append(F.box("Leg", size=(0.08, 0.08, height - 0.07), location=(x * (width / 2 - 0.1), y * (depth / 2 - 0.1), (height - 0.07) / 2), material=wood))
    parts.append(F.box("Stretcher", size=(width - 0.2, 0.05, 0.05), location=(0, 0, 0.18), material=wood))
    return _done(parts, name)


def chair(name="Chair", height=0.95, color=None):
    """A wooden chair facing -Y."""
    wood = _m("Furniture", color or STYLE["wood"], 0.8)
    seat = 0.45
    parts = [F.box("Seat", size=(0.45, 0.45, 0.05), location=(0, 0, seat), material=wood, bevel=0.01)]
    for x in (-0.19, 0.19):
        for y in (-0.19, 0.19):
            parts.append(F.box("Leg", size=(0.045, 0.045, seat), location=(x, y, seat / 2), material=wood))
        parts.append(F.box("BackPost", size=(0.045, 0.045, height - seat), location=(x, 0.2, seat + (height - seat) / 2), material=wood))
    for z in (0.65, 0.85):
        parts.append(F.box("BackRail", size=(0.42, 0.035, 0.07), location=(0, 0.2, z), material=wood))
    return _done(parts, name)


def bench(name="Bench", length=1.6, color=None):
    """A simple bench."""
    wood = _m("Furniture", color or STYLE["wood"], 0.8)
    parts = [F.box("Seat", size=(length, 0.36, 0.06), location=(0, 0, 0.45), material=wood, bevel=0.01)]
    for x in (-length / 2 + 0.15, length / 2 - 0.15):
        parts.append(F.box("Leg", size=(0.07, 0.32, 0.42), location=(x, 0, 0.21), material=wood))
    return _done(parts, name)


def shelf(name="Shelf", width=1.0, height=1.8, color=None, filled=True):
    """A bookshelf, filled with books unless filled=False."""
    wood = _m("Furniture", color or STYLE["wood_dark"], 0.8)
    parts = [F.box("Back", size=(width, 0.03, height), location=(0, 0.17, height / 2), material=wood)]
    for x in (-width / 2, width / 2):
        parts.append(F.box("Side", size=(0.04, 0.35, height), location=(x, 0, height / 2), material=wood))
    rnd = _random.Random(4)
    for i in range(5):
        z = 0.04 + i * (height - 0.08) / 4
        parts.append(F.box("Board", size=(width, 0.35, 0.03), location=(0, 0, z), material=wood))
        if filled and i < 4:
            x = -width / 2 + 0.06
            while x < width / 2 - 0.1:
                w, hh = rnd.uniform(0.04, 0.08), rnd.uniform(0.18, 0.3)
                parts.append(F.box("Book", size=(w, 0.24, hh), location=(x + w / 2, 0, z + 0.015 + hh / 2), material=_m("Book", rnd.choice(("#8a2f2f", "#2f4f8a", "#3e7a3a", "#a8822f", "#5a3a6e")), 0.8)))
                x += w + 0.01
    return _done(parts, name)


def bed(name="Bed", width=1.0, length=2.0, color=None, blanket=None):
    """A bed with a pillow and a blanket (head end at +Y)."""
    wood = _m("Furniture", color or STYLE["wood"], 0.8)
    linen = _m("Linen", "#ece4d4", 0.9)
    parts = [F.box("Frame", size=(width, length, 0.3), location=(0, 0, 0.25), material=wood, bevel=0.02),
             F.box("Mattress", size=(width - 0.08, length - 0.1, 0.16), location=(0, 0, 0.46), material=linen, bevel=0.04),
             F.box("Blanket", size=(width - 0.02, length * 0.62, 0.05), location=(0, -length * 0.17, 0.555), material=_m("Blanket", blanket or STYLE["cloak"], 0.9), bevel=0.02),
             F.box("Pillow", size=(width * 0.6, 0.3, 0.12), location=(0, length / 2 - 0.25, 0.6), material=linen, bevel=0.04),
             F.box("Headboard", size=(width, 0.08, 0.9), location=(0, length / 2 - 0.04, 0.45), material=wood, bevel=0.02)]
    return _done(parts, name)


def sign(name="Sign", kind="post", color=None, arrows=1):
    """A sign: kind post (a board on a post) | arrow (`arrows` direction boards) | hanging."""
    _pick("sign kind", kind, ("post", "arrow", "hanging"))
    wood = _m("SignWood", color or "#b07a3a", 0.85)
    dark = _m("Beam", STYLE["wood_dark"], 0.8)
    parts = [F.box("Post", size=(0.1, 0.1, 1.6), location=(0, 0, 0.8), material=dark)]
    if kind == "post":
        parts.append(F.box("Board", size=(0.8, 0.06, 0.45), location=(0, -0.08, 1.25), material=wood, bevel=0.02))
        for z in (1.32, 1.2):
            parts.append(F.box("Letters", size=(0.5, 0.01, 0.04), location=(0, -0.115, z), material=dark))
    elif kind == "arrow":
        for i in range(max(1, int(arrows))):
            d = 1 if i % 2 == 0 else -1
            shape = [(0, 0), (0.6 * d, 0), (0.75 * d, 0.1), (0.6 * d, 0.2), (0, 0.2)]
            if d < 0:
                shape.reverse()
            parts.append(_slab("Arrow", shape, 0.05, wood, location=(0, -0.1, 1.38 - i * 0.28)))
    else:
        parts.append(F.box("Arm", size=(0.7, 0.07, 0.07), location=(0.3, 0, 1.55), material=dark))
        parts.append(F.box("Board", size=(0.55, 0.05, 0.4), location=(0.45, 0, 1.25), material=wood, bevel=0.02))
    return _done(parts, name)


def lamp(name="Lamp", kind="post", glow=None, height=None):
    """A light that glows: kind post (street lantern) | torch | lantern (to hang or set down) | brazier. The glowing
    part is emissive; give the placed object a light in the engine for it to light the scene."""
    _pick("lamp kind", kind, ("post", "torch", "lantern", "brazier"))
    g = glow or STYLE["light"]
    lit = _m("Glow", g, 0.5, glow=g)
    flame = _m("Flame", glow or STYLE["flame"], 0.5, glow=glow or STYLE["flame"])
    iron = _m("Iron", "#2f2f34", 0.5, 0.8)
    wood = _m("Beam", STYLE["wood_dark"], 0.8)
    parts = []
    if kind == "post":
        h = height or 2.6
        parts += [F.cylinder("Post", radius=0.06, depth=h, vertices=8, location=(0, 0, h / 2), material=iron),
                  F.cylinder("Foot", radius=0.16, radius_top=0.08, depth=0.2, vertices=8, location=(0, 0, 0.1), material=iron),
                  F.box("Lantern", size=(0.24, 0.24, 0.32), location=(0, 0, h + 0.12), material=lit),
                  F.cone("Cap", radius=0.22, depth=0.18, vertices=4, location=(0, 0, h + 0.36), rotation=(0, 0, 45), material=iron),
                  F.box("Frame", size=(0.27, 0.27, 0.04), location=(0, 0, h - 0.05), material=iron)]
    elif kind == "torch":
        h = height or 1.2
        parts += [F.cylinder("Stick", radius=0.04, radius_top=0.055, depth=h, vertices=6, location=(0, 0, h / 2), material=wood),
                  F.cylinder("Wrap", radius=0.065, depth=0.12, vertices=6, location=(0, 0, h - 0.02), material=_m("Wrap", "#5a4630", 0.9)),
                  F.cone("Flame", radius=0.09, depth=0.28, vertices=6, location=(0, 0, h + 0.17), material=flame)]
    elif kind == "lantern":
        h = height or 0.35
        parts += [F.box("Lantern", size=(0.2, 0.2, h * 0.7), location=(0, 0, h * 0.35), material=lit),
                  F.cone("Cap", radius=0.17, depth=0.12, vertices=4, location=(0, 0, h * 0.76), rotation=(0, 0, 45), material=iron),
                  F.box("Base", size=(0.23, 0.23, 0.04), location=(0, 0, 0.02), material=iron),
                  F.cylinder("Ring", radius=0.04, depth=0.02, vertices=6, location=(0, 0, h * 0.9), rotation=(90, 0, 0), material=iron)]
    else:
        parts += [F.lathe("Bowl", [(0.08, 0), (0.12, 0.5), (0.35, 0.75), (0.38, 0.85), (0.0, 0.85)], segments=10, material=iron),
                  F.cone("Fire", radius=0.28, depth=0.4, vertices=7, location=(0, 0, 1.05), material=flame)]
    return _done(parts, name)


# --- many at once -------------------------------------------------------------------------

BUILDERS = {
    "character": character, "building": building, "tree": tree, "bush": bush, "rocks": rocks, "fence": fence, "well": well,
    "barrel": barrel, "crate": crate, "table": table, "chair": chair, "bench": bench, "shelf": shelf, "bed": bed, "sign": sign, "lamp": lamp,
}


def kit(items, folder=None):
    """Makes many models in one run, each exported as its own .glb named after its `name` (next to the script, or
    in `folder` from the project root): items = [{"make": "tree", "name": "oak", "kind": "oak", "seed": 2},
    {"make": "building", "name": "cottage", "roof_color": "#7a4a8a"}, ...]; every other key is the builder's
    option. Returns the exported paths."""
    out, names = [], set()
    for i, spec in enumerate(items):
        spec = dict(spec)
        make = spec.pop("make", None)
        if make not in BUILDERS:
            raise ValueError(f"kit item {i}: make={make!r}; builders: {', '.join(BUILDERS)}")
        name = str(spec.pop("name", make if make not in names else f"{make}_{i}"))
        if name in names:
            raise ValueError(f"kit item {i}: two items are named {name!r}")
        names.add(name)
        F.clear()
        made = BUILDERS[make](name="".join(p.title() for p in name.replace("-", "_").split("_")), **spec)
        objs = [getattr(o, "obj", o) for o in made] if isinstance(made, tuple) else [made]
        out.append(F.export_glb(f"{folder.rstrip('/')}/{name}.glb" if folder else f"{name}.glb", objects=objs))
    return out
