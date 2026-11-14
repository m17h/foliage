# A simple low-poly adventurer (1.7 m) on the engine's humanoid skeleton, with Idle and Walk clips
# (motion libraries play on it too).
skin = foliage.material("Skin", "#e0ac7e", roughness=0.7)
shirt = foliage.material("Tunic", "#3d6fb0", roughness=0.8)
pants = foliage.material("Pants", "#4a3b2e", roughness=0.9)
boots = foliage.material("Boots", "#2b2320", roughness=0.8)
hair = foliage.material("Hair", "#3b2416", roughness=0.9)

rig = foliage.humanoid(height=1.7)
parts = []

def limb(bone, radius, mat, vertices=6, extend=0.0):
    a, b = rig.head(bone), rig.tail(bone)
    length = (b - a).length + extend
    mid = (a + b) / 2
    part = foliage.cylinder(bone, radius=radius, radius_top=radius * 0.85, depth=length, vertices=vertices, material=mat)
    # Point the cylinder along the bone.
    part.rotation_mode = "QUATERNION"
    part.rotation_quaternion = (b - a).to_track_quat("Z", "Y")
    part.location = mid
    foliage.bind(part, rig, bone)
    parts.append(part)

# Torso, hips and head.
hips = rig.head("pelvis")
torso = foliage.box("Torso", size=(0.36, 0.22, 0.5), location=(0, 0, (rig.head("spine_01").z + rig.tail("spine_03").z) / 2 - 0.02), material=shirt, bevel=0.03)
foliage.bind(torso, rig, "spine_03")
belly = foliage.box("Belly", size=(0.34, 0.21, 0.16), location=(0, 0, hips.z + 0.05), material=pants, bevel=0.03)
foliage.bind(belly, rig, "pelvis")
neck = foliage.cylinder("Neck", radius=0.05, depth=0.1, vertices=6, location=rig.mid("neck_01"), material=skin)
foliage.bind(neck, rig, "neck_01")
head = foliage.box("Head", size=(0.22, 0.24, 0.25), location=(0, 0, rig.head("Head").z + 0.12), material=skin, bevel=0.04, bevel_segments=2)
foliage.bind(head, rig, "Head")
cap = foliage.box("Hair", size=(0.24, 0.26, 0.09), location=(0, 0.015, rig.head("Head").z + 0.235), material=hair, bevel=0.03)
foliage.bind(cap, rig, "Head")
for x in (-0.05, 0.05):
    eye = foliage.box("Eye", size=(0.03, 0.01, 0.035), location=(x, -0.121, rig.head("Head").z + 0.13), material=foliage.material("Eye", "#1d1d24"))
    foliage.bind(eye, rig, "Head")
    parts.append(eye)
parts += [torso, belly, neck, head, cap]

for side in ("l", "r"):
    limb(f"upperarm_{side}", 0.055, shirt)
    limb(f"lowerarm_{side}", 0.045, skin)
    limb(f"hand_{side}", 0.045, skin, extend=-0.02)
    limb(f"thigh_{side}", 0.075, pants, extend=0.04)
    limb(f"calf_{side}", 0.06, pants)
    a = rig.head(f"foot_{side}")
    foot = foliage.box("Foot", size=(0.11, 0.22, 0.09), location=(a.x, a.y - 0.06, 0.045), material=boots, bevel=0.02)
    foliage.bind(foot, rig, f"foot_{side}")
    parts.append(foot)

body = foliage.join(parts, "Hero")
foliage.idle(rig)
foliage.walk(rig)
foliage.export_glb()
