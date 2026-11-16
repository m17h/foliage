/**
 * The built-in hero's skeleton: the engine's humanoid bones (the names and
 * rest positions of the motion packs that ship with the app and of Blender's
 * `foliage.humanoid()`), so pack clips play on it as made, plus a cloak
 * chain. glTF axes: +Y up, the character faces +Z, its left is +X. A T-pose
 * (arms straight out), 1.8 m tall; every bone's rest rotation is identity,
 * so clips are rotations in the character's own axes.
 */
export type Vec3 = [number, number, number]

export interface BoneSpec {
  name: string
  parent: string | null
  /** Where the bone starts, in model space (meters). */
  head: Vec3
}

/** Blender coordinates (x left-of-character, -y forward, z up) of the engine humanoid at 1.8 m, left side. */
const HUMANOID: [string, string | null, Vec3][] = [
  ['root', null, [0, 0, 0]],
  ['pelvis', 'root', [0, 0.0501, 0.9167]],
  ['spine_01', 'pelvis', [0, 0.0156, 1.0505]],
  ['spine_02', 'spine_01', [0, 0.0004, 1.1736]],
  ['spine_03', 'spine_02', [0, 0.0049, 1.3148]],
  ['neck_01', 'spine_03', [0, 0.0105, 1.4876]],
  ['Head', 'neck_01', [0, -0.0051, 1.5687]],
  ['clavicle_l', 'spine_03', [0.0188, -0.0714, 1.4579]],
  ['upperarm_l', 'clavicle_l', [0.1919, 0.0654, 1.4408]],
  ['lowerarm_l', 'upperarm_l', [0.4663, 0.0701, 1.4408]],
  ['hand_l', 'lowerarm_l', [0.7389, 0.0654, 1.4408]],
  ['thigh_l', 'pelvis', [0.089, -0.0014, 0.9321]],
  ['calf_l', 'thigh_l', [0.089, 0.0014, 0.5318]],
  ['foot_l', 'calf_l', [0.089, 0.0358, 0.1037]],
  ['ball_l', 'foot_l', [0.089, -0.1132, 0.0152]],
]

/** Blender (x, y, z) to glTF (x, z, -y). */
const toGltf = ([x, y, z]: Vec3): Vec3 => [x, z, -y]

function build(): BoneSpec[] {
  const out: BoneSpec[] = []
  for (const [name, parent, head] of HUMANOID) {
    out.push({ name, parent, head: toGltf(head) })
    if (name.endsWith('_l')) {
      const right = name.slice(0, -2) + '_r'
      const p = parent && parent.endsWith('_l') ? parent.slice(0, -2) + '_r' : parent
      const [x, y, z] = toGltf(head)
      out.push({ name: right, parent: p, head: [-x, y, z] })
    }
  }
  // The cloak hangs from the upper back in three bones, so it can swing and flutter.
  out.push({ name: 'cloak_01', parent: 'spine_03', head: [0, 1.42, -0.17] })
  out.push({ name: 'cloak_02', parent: 'cloak_01', head: [0, 1.13, -0.2] })
  out.push({ name: 'cloak_03', parent: 'cloak_02', head: [0, 0.84, -0.23] })
  return out
}

export const HERO_BONES: readonly BoneSpec[] = build()
export const HERO_BONE_NAMES: readonly string[] = HERO_BONES.map((b) => b.name)

/** Index of a bone by name (throws on a typo: the model is built from code). */
export function boneIndex(name: string): number {
  const i = HERO_BONE_NAMES.indexOf(name)
  if (i < 0) throw new Error(`hero: no bone "${name}"`)
  return i
}

/** Head of a bone in model space. */
export function boneHead(name: string): Vec3 {
  return HERO_BONES[boneIndex(name)]!.head
}
