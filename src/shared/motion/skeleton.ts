/**
 * The engine's conventional humanoid skeleton and automatic bone mapping.
 *
 * Convention (the rig of Quaternius' Universal Animation Library, Unreal
 * mannequin style names, so its clips apply with no mapping at all):
 *
 *   root                              on the ground, at the origin
 *   └ pelvis                          about 0.92 m up for a 1.8 m character
 *     ├ spine_01 └ spine_02 └ spine_03
 *     │   ├ neck_01 └ Head
 *     │   ├ clavicle_l └ upperarm_l └ lowerarm_l └ hand_l   (fingers optional)
 *     │   └ clavicle_r └ upperarm_r └ lowerarm_r └ hand_r
 *     ├ thigh_l └ calf_l └ foot_l └ ball_l
 *     └ thigh_r └ calf_r └ foot_r └ ball_r
 *
 * Rest pose: T-pose (arms straight out to the sides, palms down), facing +Z,
 * up +Y, the character's left side at +X, meters. Optional fingers:
 * thumb|index|middle|ring|pinky _01.._03 _l|_r under the hands.
 *
 * Any other skeleton is mapped onto these slots by name (Mixamo, Blender
 * metarig and Rigify, Unreal, VRM / Unity humanoid, Quaternius, ".L/.R"
 * and "Left..." styles, three's sanitized spellings) and, where names say
 * nothing, by the shape of the hierarchy. The result says which slots were
 * found and how, and what is missing in plain words.
 */
import type { Rig } from './glb'

export const HUMANOID_BODY = [
  'root',
  'pelvis',
  'spine_01',
  'spine_02',
  'spine_03',
  'neck_01',
  'Head',
  'clavicle_l',
  'upperarm_l',
  'lowerarm_l',
  'hand_l',
  'clavicle_r',
  'upperarm_r',
  'lowerarm_r',
  'hand_r',
  'thigh_l',
  'calf_l',
  'foot_l',
  'ball_l',
  'thigh_r',
  'calf_r',
  'foot_r',
  'ball_r',
] as const

export const FINGERS = ['thumb', 'index', 'middle', 'ring', 'pinky'] as const
export const HUMANOID_FINGERS: readonly string[] = (['l', 'r'] as const).flatMap((side) => FINGERS.flatMap((f) => [1, 2, 3].map((n) => `${f}_0${n}_${side}`)))

export const HUMANOID_SLOTS: readonly string[] = [...HUMANOID_BODY, ...HUMANOID_FINGERS]

/** Parent slot of each body slot (the convention's hierarchy). */
export const HUMANOID_PARENT: Readonly<Record<string, string | null>> = {
  root: null,
  pelvis: 'root',
  spine_01: 'pelvis',
  spine_02: 'spine_01',
  spine_03: 'spine_02',
  neck_01: 'spine_03',
  Head: 'neck_01',
  clavicle_l: 'spine_03',
  upperarm_l: 'clavicle_l',
  lowerarm_l: 'upperarm_l',
  hand_l: 'lowerarm_l',
  clavicle_r: 'spine_03',
  upperarm_r: 'clavicle_r',
  lowerarm_r: 'upperarm_r',
  hand_r: 'lowerarm_r',
  thigh_l: 'pelvis',
  calf_l: 'thigh_l',
  foot_l: 'calf_l',
  ball_l: 'foot_l',
  thigh_r: 'pelvis',
  calf_r: 'thigh_r',
  foot_r: 'calf_r',
  ball_r: 'foot_r',
}

/** The child slot that gives a slot's bone direction (for rest-pose correction). */
export const HUMANOID_AIM: Readonly<Record<string, string>> = {
  pelvis: 'spine_01',
  spine_01: 'spine_02',
  spine_02: 'spine_03',
  spine_03: 'neck_01',
  neck_01: 'Head',
  clavicle_l: 'upperarm_l',
  upperarm_l: 'lowerarm_l',
  lowerarm_l: 'hand_l',
  hand_l: 'middle_01_l',
  clavicle_r: 'upperarm_r',
  upperarm_r: 'lowerarm_r',
  lowerarm_r: 'hand_r',
  hand_r: 'middle_01_r',
  thigh_l: 'calf_l',
  calf_l: 'foot_l',
  foot_l: 'ball_l',
  thigh_r: 'calf_r',
  calf_r: 'foot_r',
  foot_r: 'ball_r',
}

/** Plain names of slot groups for messages ("left arm not mapped"). */
export const SLOT_GROUPS: readonly { name: string; slots: readonly string[]; required: boolean }[] = [
  { name: 'hips', slots: ['pelvis'], required: true },
  { name: 'spine', slots: ['spine_01', 'spine_02', 'spine_03'], required: true },
  { name: 'head', slots: ['neck_01', 'Head'], required: true },
  { name: 'left arm', slots: ['upperarm_l', 'lowerarm_l', 'hand_l'], required: true },
  { name: 'right arm', slots: ['upperarm_r', 'lowerarm_r', 'hand_r'], required: true },
  { name: 'left leg', slots: ['thigh_l', 'calf_l', 'foot_l'], required: true },
  { name: 'right leg', slots: ['thigh_r', 'calf_r', 'foot_r'], required: true },
  { name: 'left shoulder', slots: ['clavicle_l'], required: false },
  { name: 'right shoulder', slots: ['clavicle_r'], required: false },
  { name: 'toes', slots: ['ball_l', 'ball_r'], required: false },
  { name: 'left fingers', slots: HUMANOID_FINGERS.filter((s) => s.endsWith('_l')), required: false },
  { name: 'right fingers', slots: HUMANOID_FINGERS.filter((s) => s.endsWith('_r')), required: false },
]

export type MapHow = 'name' | 'shape' | 'user'

export interface SlotMatch {
  slot: string
  bone: string
  how: MapHow
}

export interface HumanoidMapping {
  /** Slot -> bone name (three's spelling). */
  slots: Record<string, string>
  how: Record<string, MapHow>
  /** Which naming style the names look like ("Mixamo", "Unreal / Quaternius", ...). */
  scheme: string
  /** It is a humanoid: hips, spine, head and at least one arm and one leg were found. */
  humanoid: boolean
  /** Required body parts that were not found, in plain words ("left arm"). */
  missing: string[]
  /** Optional parts that were not found ("fingers", "toes"). */
  optionalMissing: string[]
  /** Bones that were not used (not counting leaf/end bones). */
  unused: string[]
}

// --- name parsing ------------------------------------------------------------------------

type Side = 'l' | 'r' | null

interface ParsedName {
  side: Side
  /** Lowercase words without the side marker and prefixes. */
  words: string[]
  /** Joined words. */
  key: string
  digits: number | null
}

const PREFIXES = [/^mixamorig\d*[:_]?/i, /^armature[|_:]/i, /^(def|org|mch)[-_]/i, /^j_bip_[clr]_/i, /^bip\d*[_ ]/i, /^cc_base_/i, /^b_/i, /^bone_/i, /^rig_/i, /^character\d*_/i, /^skeleton_/i]

/** Splits a bone name into a side and lowercase words. */
export function parseBoneName(raw: string): ParsedName {
  let name = raw.trim()
  let side: Side = null
  // VRM: J_Bip_L_UpperArm
  const vrm = /^j_bip_([lr])_/i.exec(name)
  if (vrm) side = vrm[1]!.toLowerCase() as Side
  for (const p of PREFIXES) name = name.replace(p, '')
  const setSide = (s: string) => {
    side = s.toLowerCase().startsWith('l') ? 'l' : 'r'
  }
  // Suffixes: ".L", "_L", " L", "-L", "_left", "Left" at the end; camelCase "UpperArmL".
  let m = /(?:[._\- ]|^)(l|r|left|right)$/i.exec(name)
  if (m) {
    setSide(m[1]!)
    name = name.slice(0, m.index)
  } else if ((m = /[a-z0-9](L|R|Left|Right)$/.exec(name))) {
    setSide(m[1]!)
    name = name.slice(0, name.length - m[1]!.length)
  }
  // Prefixes: "Left", "L_", "l_", "L ".
  if (!side) {
    if ((m = /^(left|right)(?=[A-Z_ .\-]|$)/i.exec(name)) || (m = /^(left|right)/i.exec(name))) {
      setSide(m[1]!)
      name = name.slice(m[0].length)
    } else if ((m = /^([lr])[._\- ]/i.exec(name)) || (m = /^([LR])(?=[A-Z])/.exec(name))) {
      setSide(m[1]!)
      name = name.slice(m[0].length)
    }
  }
  // Middle markers: "upperarm_l_01" style is rare; "Arm_L_Upper" handled by token scan.
  const words = name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/([A-Za-z])(\d)/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
  if (!side) {
    const i = words.findIndex((w) => w === 'l' || w === 'r' || w === 'left' || w === 'right')
    if (i >= 0) {
      side = words[i]!.startsWith('l') ? 'l' : 'r'
      words.splice(i, 1)
    }
  }
  const digitWord = words.find((w) => /^\d+$/.test(w))
  return { side, words, key: words.filter((w) => !/^\d+$/.test(w)).join(''), digits: digitWord !== undefined ? Number(digitWord) : null }
}

/** Body part of a parsed name (side-less slot stem), or null. Order matters: specific words first. */
function partOf(p: ParsedName): string | null {
  const k = p.key
  const has = (...words: string[]) => words.some((w) => k.includes(w))
  if (FINGERS.some((f) => k.includes(f)) || has('pinkie', 'little', 'indexfinger', 'f_')) return 'finger'
  if (has('toe', 'ball')) return 'ball'
  if (has('foot', 'ankle')) return 'foot'
  if (has('forearm', 'lowerarm', 'loarm', 'elbow', 'radius')) return 'lowerarm'
  if (has('upperarm', 'uparm', 'humerus') || k === 'arm' || k === 'armupper') return 'upperarm'
  if (has('hand', 'wrist', 'palm')) return 'hand'
  if (has('clavicle', 'collar', 'shoulder')) return 'clavicle'
  if (has('upleg', 'upperleg', 'thigh', 'femur') || k === 'legupper') return 'thigh'
  if (has('calf', 'shin', 'lowerleg', 'knee', 'tibia', 'loleg') || k === 'leg' || k === 'leglower') return 'calf'
  if (has('neck')) return 'neck'
  if (has('head') && !has('headtop', 'headend', 'headnub')) return 'head'
  if (has('hips', 'hip', 'pelvis')) return 'pelvis'
  if (has('spine', 'chest', 'torso', 'abdomen', 'waist', 'belly', 'back', 'upperchest')) return 'spine'
  if (k === 'root' || k === 'armature' || k === 'rootbone' || k === 'reference') return 'root'
  return null
}

function fingerOf(p: ParsedName): { finger: (typeof FINGERS)[number]; n: number } | null {
  const k = p.key
  let finger: (typeof FINGERS)[number] | null = null
  if (k.includes('thumb')) finger = 'thumb'
  else if (k.includes('index')) finger = 'index'
  else if (k.includes('middle')) finger = 'middle'
  else if (k.includes('ring')) finger = 'ring'
  else if (k.includes('pinky') || k.includes('pinkie') || k.includes('little')) finger = 'pinky'
  if (!finger || p.digits === null) return null
  return { finger, n: p.digits }
}

/** Which naming style a list of bone names follows. */
export function detectScheme(names: readonly string[]): string {
  const set = new Set(names.map((n) => n.toLowerCase()))
  const any = (re: RegExp) => names.some((n) => re.test(n))
  if (any(/^mixamorig/i)) return 'Mixamo'
  if (set.has('pelvis') && set.has('spine_01') && (set.has('upperarm_l') || set.has('thigh_l'))) return 'Unreal / Quaternius (the engine convention)'
  if (any(/^J_Bip_/i)) return 'VRM'
  if (any(/^(DEF|ORG)-/)) return 'Blender Rigify'
  if (any(/^(upper_arm|forearm|thigh|shin)[._]?[LR]$/i) || any(/^(upper_arm|forearm|thigh|shin)[LR]$/)) return 'Blender metarig'
  if (any(/^(left|right)(UpperArm|UpperLeg|LowerArm|LowerLeg|Hand|Foot)$/i)) return 'VRM / Unity humanoid'
  if (any(/^Bip0?1/i)) return '3ds Max Biped'
  if (any(/^(LeftArm|LeftUpLeg|LeftForeArm)$/)) return 'Mixamo (without prefix)'
  return 'custom names'
}

// --- mapping -----------------------------------------------------------------------------

interface BoneInfo {
  index: number
  name: string
  parsed: ParsedName
  part: string | null
  /** Rest position in model space. */
  pos: [number, number, number]
  depth: number
  children: number[]
}

/** Model-space rest positions of every rig node. */
export function restPositions(rig: Rig): [number, number, number][] {
  const out: [number, number, number][] = []
  // World transform as rotation (quat) + translation + scale per node.
  const rot: [number, number, number, number][] = []
  const scl: [number, number, number][] = []
  rig.nodes.forEach((n, i) => {
    if (n.parent < 0) {
      out[i] = [...n.t]
      rot[i] = [...n.r]
      scl[i] = [...n.s]
      return
    }
    const pq = rot[n.parent]!
    const ps = scl[n.parent]!
    const pp = out[n.parent]!
    const t = rotate(pq, [n.t[0] * ps[0], n.t[1] * ps[1], n.t[2] * ps[2]])
    out[i] = [pp[0] + t[0], pp[1] + t[1], pp[2] + t[2]]
    rot[i] = qmul(pq, n.r)
    scl[i] = [ps[0] * n.s[0], ps[1] * n.s[1], ps[2] * n.s[2]]
  })
  return out
}

function qmul(a: number[], b: number[]): [number, number, number, number] {
  const [ax, ay, az, aw] = a as [number, number, number, number]
  const [bx, by, bz, bw] = b as [number, number, number, number]
  return [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz]
}

function rotate(q: number[], v: number[]): [number, number, number] {
  const [x, y, z, w] = q as [number, number, number, number]
  const [vx, vy, vz] = v as [number, number, number]
  const ix = w * vx + y * vz - z * vy
  const iy = w * vy + z * vx - x * vz
  const iz = w * vz + x * vy - y * vx
  const iw = -x * vx - y * vy - z * vz
  return [ix * w + iw * -x + iy * -z - iz * -y, iy * w + iw * -y + iz * -x - ix * -z, iz * w + iw * -z + ix * -y - iy * -x]
}

/**
 * Maps a rig's bones onto the convention's slots. `user` overrides win
 * (slot -> bone name, or "" to leave a slot unmapped on purpose).
 */
export function mapHumanoid(rig: Rig, user: Readonly<Record<string, string>> = {}): HumanoidMapping {
  const positions = restPositions(rig)
  const bones: BoneInfo[] = []
  const byIndex = new Map<number, BoneInfo>()
  const depthOf: number[] = []
  rig.nodes.forEach((n, i) => {
    depthOf[i] = n.parent < 0 ? 0 : depthOf[n.parent]! + 1
  })
  rig.nodes.forEach((n, i) => {
    if (!n.bone) return
    const parsed = parseBoneName(n.name)
    const info: BoneInfo = { index: i, name: n.name, parsed, part: partOf(parsed), pos: positions[i]!, depth: depthOf[i]!, children: [] }
    bones.push(info)
    byIndex.set(i, info)
  })
  rig.nodes.forEach((n, i) => {
    let p = n.parent
    while (p >= 0 && !byIndex.has(p)) p = rig.nodes[p]!.parent
    if (p >= 0 && byIndex.has(i)) byIndex.get(p)!.children.push(i)
  })
  const boneParent = (b: BoneInfo): BoneInfo | null => {
    let p = rig.nodes[b.index]!.parent
    while (p >= 0 && !byIndex.has(p)) p = rig.nodes[p]!.parent
    return p >= 0 ? byIndex.get(p)! : null
  }
  const isAncestor = (a: BoneInfo, b: BoneInfo) => {
    for (let p = boneParent(b); p; p = boneParent(p)) if (p === a) return true
    return false
  }

  const slots: Record<string, string> = {}
  const how: Record<string, MapHow> = {}
  const taken = new Set<number>()
  const set = (slot: string, b: BoneInfo | null | undefined, kind: MapHow) => {
    if (!b || slots[slot] !== undefined || taken.has(b.index)) return
    slots[slot] = b.name
    how[slot] = kind
    taken.add(b.index)
  }
  const userSlots = new Set<string>()
  for (const [slot, bone] of Object.entries(user)) {
    if (!HUMANOID_SLOTS.includes(slot)) continue
    userSlots.add(slot)
    if (!bone) continue
    const b = bones.find((x) => x.name === bone) ?? bones.find((x) => x.name === bone.replace(/\s/g, '_').replace(/[[\]\.:\/]/g, ''))
    if (b) set(slot, b, 'user')
  }
  const free = (slot: string) => !userSlots.has(slot) && slots[slot] === undefined
  const shallowest = (list: BoneInfo[]) => [...list].sort((a, b) => a.depth - b.depth)[0]

  // Exact convention names first.
  for (const slot of HUMANOID_SLOTS) {
    if (!free(slot)) continue
    set(slot, bones.find((b) => b.name === slot) ?? bones.find((b) => b.name.toLowerCase() === slot.toLowerCase()), 'name')
  }

  // Hips: a bone called hips/pelvis, else the shallowest bone with two leg-like children.
  if (free('pelvis')) {
    const named = shallowest(bones.filter((b) => b.part === 'pelvis' && !taken.has(b.index)))
    if (named) set('pelvis', named, 'name')
  }
  const pelvis = bones.find((b) => b.name === slots.pelvis)
  if (free('root')) {
    const named = bones.find((b) => b.part === 'root' && !taken.has(b.index) && (!pelvis || isAncestor(b, pelvis)))
    if (named) set('root', named, 'name')
  }

  // Limbs and head by name.
  const byPart = (part: string, side: Side) => bones.filter((b) => b.part === part && b.parsed.side === side && !taken.has(b.index))
  for (const side of ['l', 'r'] as const) {
    for (const part of ['clavicle', 'upperarm', 'lowerarm', 'hand', 'thigh', 'calf', 'foot', 'ball'] as const) {
      const slot = `${part}_${side}`
      if (!free(slot)) continue
      const list = byPart(part, side)
      // Several matches ("Hand.L" and "Hand.L_end"): the one closest to the root.
      set(slot, shallowest(list), 'name')
    }
  }
  if (free('neck_01')) set('neck_01', shallowest(bones.filter((b) => b.part === 'neck' && !taken.has(b.index))), 'name')
  if (free('Head')) set('Head', shallowest(bones.filter((b) => b.part === 'head' && !taken.has(b.index))), 'name')

  // Hips by shape: the deepest common ancestor of both thighs.
  const get = (slot: string) => bones.find((b) => b.name === slots[slot]) ?? null
  if (free('pelvis')) {
    const tl = get('thigh_l')
    const tr = get('thigh_r')
    if (tl && tr) {
      for (let p = boneParent(tl); p; p = boneParent(p)) {
        if (isAncestor(p, tr)) {
          set('pelvis', p, 'shape')
          break
        }
      }
    }
  }

  // Blender metarig: the whole column is "spine", "spine.001" ... "spine.006" (hips up to the head):
  // above the bone the arms hang from come the neck and, at the top, the head.
  if (free('Head') && get('pelvis')) {
    const column: BoneInfo[] = []
    let at = get('pelvis')!
    for (;;) {
      const next = at.children.map((c) => byIndex.get(c)!).find((c) => c.part === 'spine' && !taken.has(c.index))
      if (!next) break
      column.push(next)
      at = next
    }
    const arm = get('clavicle_l') ?? get('upperarm_l') ?? get('clavicle_r') ?? get('upperarm_r')
    const armParent = arm ? boneParent(arm) : null
    const above = armParent && column.includes(armParent) ? column.slice(column.indexOf(armParent) + 1) : []
    if (above.length) {
      set('Head', above[above.length - 1], 'shape')
      if (above.length >= 2 && free('neck_01')) set('neck_01', above[0], 'shape')
    }
  }

  // Spine: the bones from the hips to the neck (or head, or the arms' common parent).
  const hips = get('pelvis')
  if (hips) {
    const top = get('neck_01') ?? get('Head') ?? get('clavicle_l') ?? get('upperarm_l')
    const chain: BoneInfo[] = []
    if (top) for (let p = boneParent(top); p && p !== hips; p = boneParent(p)) chain.unshift(p)
    else {
      // No head or arms: follow children named spine-like.
      let at: BoneInfo | undefined = hips
      for (;;) {
        const next: BoneInfo | undefined = at.children.map((c) => byIndex.get(c)!).find((c) => c.part === 'spine')
        if (!next) break
        chain.push(next)
        at = next
      }
    }
    const spineSlots = ['spine_01', 'spine_02', 'spine_03'].filter(free)
    const spineFree = chain.filter((b) => !taken.has(b.index) && b.part !== 'neck' && b.part !== 'clavicle')
    if (spineFree.length && spineSlots.length === 3) {
      if (spineFree.length === 1) set('spine_01', spineFree[0], 'name')
      else if (spineFree.length === 2) {
        set('spine_01', spineFree[0], 'name')
        set('spine_03', spineFree[1], 'name')
      } else {
        set('spine_01', spineFree[0], 'name')
        set('spine_02', spineFree[Math.floor((spineFree.length - 1) / 2)], 'name')
        set('spine_03', spineFree[spineFree.length - 1], 'name')
      }
    } else for (const [i, slot] of spineSlots.entries()) set(slot, spineFree[i], 'name')
    // Neck by shape: the bone between the top spine bone and the head.
    if (free('neck_01') && get('Head')) {
      const p = boneParent(get('Head')!)
      if (p && !taken.has(p.index) && p !== hips) set('neck_01', p, 'shape')
    }
  }

  // Arms and legs by shape when names said nothing: chains leaving the chest sideways, the hips downward.
  const chest = get('spine_03') ?? get('spine_02') ?? get('spine_01')
  const facingLeftX = 1 // glTF: the character's left is +X
  const chainFrom = (start: BoneInfo, length: number): BoneInfo[] => {
    const out = [start]
    let at = start
    while (out.length < length) {
      const kids = at.children.map((c) => byIndex.get(c)!).filter((c) => !taken.has(c.index))
      if (!kids.length) break
      // Follow the child with most descendants (the limb, not a helper bone).
      const size = (b: BoneInfo): number => 1 + b.children.reduce((n, c) => n + size(byIndex.get(c)!), 0)
      at = kids.sort((a, b) => size(b) - size(a))[0]!
      out.push(at)
    }
    return out
  }
  for (const side of ['l', 'r'] as const) {
    const sign = side === 'l' ? facingLeftX : -facingLeftX
    if (chest && free(`upperarm_${side}`) && !get(`clavicle_${side}`)) {
      const start = chest.children.map((c) => byIndex.get(c)!).filter((c) => !taken.has(c.index) && (c.pos[0] - chest.pos[0]) * sign > 0.02).sort((a, b) => (b.pos[0] - a.pos[0]) * sign)[0]
      if (start) {
        const chain = chainFrom(start, 4)
        const [c, u, l, h] = chain.length >= 4 ? chain : [undefined, ...chain]
        set(`clavicle_${side}`, c, 'shape')
        set(`upperarm_${side}`, u, 'shape')
        set(`lowerarm_${side}`, l, 'shape')
        set(`hand_${side}`, h, 'shape')
      }
    } else if (free(`upperarm_${side}`) && get(`clavicle_${side}`)) {
      const [, u, l, h] = chainFrom(get(`clavicle_${side}`)!, 4)
      set(`upperarm_${side}`, u, 'shape')
      set(`lowerarm_${side}`, l, 'shape')
      set(`hand_${side}`, h, 'shape')
    }
    const hipsBone = get('pelvis')
    if (hipsBone && free(`thigh_${side}`)) {
      const start = hipsBone.children.map((c) => byIndex.get(c)!).filter((c) => !taken.has(c.index) && (c.pos[0] - hipsBone.pos[0]) * sign > 0.02 && c.pos[1] <= hipsBone.pos[1] + 0.05)[0]
      if (start) {
        const [t, c, f, b] = chainFrom(start, 4)
        set(`thigh_${side}`, t, 'shape')
        set(`calf_${side}`, c, 'shape')
        set(`foot_${side}`, f, 'shape')
        set(`ball_${side}`, b, 'shape')
      }
    }
    // Missing middles of named chains ("UpperArm.L" and "Hand.L" known, forearm unnamed).
    const fill = (a: string, mid: string, b: string) => {
      if (!free(mid)) return
      const A = get(a)
      const B = get(b)
      if (!A || !B) return
      const p = boneParent(B)
      if (p && p !== A && boneParent(p) === A) set(mid, p, 'shape')
    }
    fill(`upperarm_${side}`, `lowerarm_${side}`, `hand_${side}`)
    fill(`thigh_${side}`, `calf_${side}`, `foot_${side}`)
    // Toes: the foot's only child.
    const foot = get(`foot_${side}`)
    if (foot && free(`ball_${side}`)) {
      const kids = foot.children.map((c) => byIndex.get(c)!).filter((c) => !taken.has(c.index))
      if (kids.length === 1 && kids[0]!.children.length <= 1 && !/end|nub|leaf|tip/i.test(kids[0]!.name)) set(`ball_${side}`, kids[0], 'shape')
    }
  }

  // Fingers: by name under each hand.
  for (const side of ['l', 'r'] as const) {
    const hand = get(`hand_${side}`)
    if (!hand) continue
    const fingers = bones.filter((b) => !taken.has(b.index) && isAncestor(hand, b) && !/end|nub|leaf|tip/i.test(b.name))
    const groups = new Map<string, BoneInfo[]>()
    for (const b of fingers) {
      const f = fingerOf(b.parsed) ?? (b.part === 'finger' ? null : null)
      const finger = f?.finger ?? FINGERS.find((x) => b.parsed.key.includes(x) || (x === 'pinky' && b.parsed.key.includes('little')))
      if (!finger) continue
      const list = groups.get(finger) ?? []
      list.push(b)
      groups.set(finger, list)
    }
    for (const [finger, list] of groups) {
      const sorted = list.sort((a, b) => a.depth - b.depth).slice(0, 3)
      sorted.forEach((b, i) => {
        const slot = `${finger}_0${i + 1}_${side}`
        if (free(slot)) set(slot, b, 'name')
      })
    }
  }

  const missing = SLOT_GROUPS.filter((g) => g.required && (g.name === 'spine' ? !g.slots.some((s) => slots[s]) : g.name === 'head' ? !slots.Head : g.slots.some((s) => !slots[s]))).map((g) => g.name)
  const optionalMissing = SLOT_GROUPS.filter((g) => !g.required && !g.slots.some((s) => slots[s])).map((g) => g.name)
  const used = new Set(Object.values(slots))
  const unused = bones.filter((b) => !used.has(b.name) && b.children.length > 0).map((b) => b.name)
  const humanoid =
    !!slots.pelvis &&
    !!(slots.spine_01 || slots.spine_02 || slots.spine_03) &&
    !!slots.Head &&
    (!!slots.upperarm_l || !!slots.upperarm_r) &&
    (!!slots.thigh_l || !!slots.thigh_r)
  return { slots, how, scheme: detectScheme(bones.map((b) => b.name)), humanoid, missing, optionalMissing, unused }
}
